import { keccak256, stringToHex, type Address, type Hex, type LocalAccount } from 'viem';
import {
  dnsEncode,
  encodePolicy,
  findResolver,
  NO_PREFERENCE,
  parsePreference,
  payableToken,
  RukkaKey,
  setter,
} from '../sdk/src';
import { buildAttacks, type Attack } from './catalog';
import { consentAttackers, ensureExhibits, exhibitDrawer } from './exhibits';
import { resolve } from 'node:path';
import { account, DAY, MOCK_USDC, NAMES, now, PROOFS, pub, REFUSAL_GAS, ROOT, RUKKA, rukka, rukkaCall, send, simulate, USDC, writeJson, type Call } from './lib';

type Plan = { id: string; from: () => LocalAccount; call: () => Promise<Call> };

async function preferenceIndexes(record: Hex) {
  const entries = record && record !== '0x' ? parsePreference(record) : null;
  const tender = (await rukka.contract.read.tender()) as readonly Address[];
  const tills = new Map(await Promise.all(tender.map(async (t) => [t.toLowerCase(), await rukka.till(t)] as const)));
  const ctx = { chequeToken: MOCK_USDC, amount: USDC, tender, till: (t: Address) => tills.get(t.toLowerCase()) ?? 0n };
  const payable = (entries ?? []).map((e) => payableToken(e, ctx) !== null);
  const earliest = payable.indexOf(true);
  return {
    earliest: earliest < 0 ? undefined : BigInt(earliest),
    later: earliest < 0 ? undefined : (() => {
      const i = payable.indexOf(true, earliest + 1);
      return i < 0 ? undefined : BigInt(i);
    })(),
    notPayable: BigInt(payable.indexOf(false) >= 0 ? payable.indexOf(false) : payable.length),
  };
}

async function main() {
  const ex = await ensureExhibits();
  const id = (k: string) => BigInt(ex.cheques[k]!);
  const t = await now();
  const memo = (s: string) => keccak256(stringToHex(`rukka attack: ${s}`));

  const attacker = () => account('ATTACKER_KEY');
  const payeeAgent = () => account('PAYEE_AGENT_KEY');
  const drawer = exhibitDrawer;
  const scoutKey = process.env.SCOUT_KEY_NAME ?? 'SCOUT_1_KEY';
  const scout = () => account(scoutKey);
  const fixture = consentAttackers();

  const open = await rukka.inspect(NAMES.payee);
  const pref = await preferenceIndexes(open.preference);
  const earliestOrNone = pref.earliest ?? NO_PREFERENCE;
  const { hash: scoutPolicyHash, policy: scoutPolicy } = await rukka.policyOf(NAMES.scout);
  const owner = account('OWNER_KEY').address;
  const writeAs = (hash: Hex, amount: bigint, payableFrom: bigint, why: string) =>
    rukkaCall('writeAs', [dnsEncode(NAMES.scout), owner, hash, dnsEncode(NAMES.payee), amount, payableFrom, t + 300n * DAY, memo(why)]);

  const plans: Plan[] = [
    { id: '2', from: attacker, call: async () => rukkaCall('cash', [id('open'), NO_PREFERENCE]) },
    { id: '3', from: () => fixture.noProof, call: async () => rukkaCall('cash', [id('consent'), NO_PREFERENCE]) },
    { id: '4', from: () => fixture.forged, call: async () => rukkaCall('cash', [id('consent'), NO_PREFERENCE]) },
    { id: '5', from: () => fixture.replayed, call: async () => rukkaCall('cash', [id('consent'), NO_PREFERENCE]) },
    { id: '7', from: payeeAgent, call: async () => rukkaCall('cash', [id('stopped'), earliestOrNone]) },
    { id: '8', from: payeeAgent, call: async () => rukkaCall('cash', [id('cashed'), earliestOrNone]) },
    { id: '9', from: payeeAgent, call: async () => rukkaCall('cash', [id('stale'), earliestOrNone]) },
    { id: '10', from: payeeAgent, call: async () => rukkaCall('cash', [id('early'), earliestOrNone]) },
    {
      id: '11',
      from: scout,
      call: async () => writeAs(keccak256(encodePolicy({ ...scoutPolicy, maxPerCheque: scoutPolicy.maxPerCheque * 10n })), USDC, t + 30n * DAY, 'outdated policy'),
    },
    {
      id: '12',
      from: () => account('CASHIER_KEY'),
      call: async () => {
        const resolver = await findResolver(pub, NAMES.cashier);
        if (!resolver) throw new Error(`${NAMES.cashier} has no resolver`);
        const { policy } = await rukka.policyOf(NAMES.cashier);
        const looser = encodePolicy({ ...policy, maxPerCheque: policy.maxPerCheque * 1000n, maxPerDay: policy.maxPerDay * 1000n });
        return { to: resolver, data: setter.data(NAMES.cashier, RukkaKey.policy, looser) };
      },
    },
    { id: '13a', from: scout, call: async () => writeAs(scoutPolicyHash, scoutPolicy.maxPerCheque + USDC, t + 30n * DAY, 'over the cap') },
    { id: '14', from: scout, call: async () => writeAs(scoutPolicyHash, 1n, t, 'no stop window') },
    {
      id: '17',
      from: attacker,
      call: async () => rukkaCall('write', [dnsEncode(NAMES.offchain), MOCK_USDC, USDC, t, t + 300n * DAY, memo('off-chain name')]),
    },
    ...(ex.formerPayTo?.toLowerCase() === account('PAYEE_OWNER_KEY').address.toLowerCase()
      ? [{ id: '19', from: () => account('PAYEE_OWNER_KEY'), call: async () => rukkaCall('cash', [id('open'), earliestOrNone]) }]
      : []),
    { id: '20', from: payeeAgent, call: async () => rukkaCall('cash', [id('open'), pref.notPayable]) },
    ...(pref.later !== undefined
      ? [{ id: '21a', from: payeeAgent, call: async () => rukkaCall('cash', [id('open'), pref.later!]) }]
      : []),
    ...(pref.earliest !== undefined
      ? [{ id: '21b', from: payeeAgent, call: async () => rukkaCall('cash', [id('open'), NO_PREFERENCE]) }]
      : []),
    { id: '24', from: attacker, call: async () => rukkaCall('cash', [id('open'), earliestOrNone]) },
    { id: '25', from: drawer, call: async () => rukkaCall('stop', [id('open')]) },
    { id: '26a', from: attacker, call: async () => rukkaCall('stop', [id('early')]) },
    { id: '26b', from: drawer, call: async () => rukkaCall('reclaim', [id('open')]) },
  ];

  const only = process.argv.slice(2);
  const live = new Map<string, Pick<Attack, 'tx' | 'simulate' | 'note'>>();
  const failures: string[] = [];
  const expected = (pid: string) => buildAttacks(new Map()).attacks.find((a) => a.id === pid)?.error;

  for (const p of plans) {
    if (only.length && !only.includes(p.id)) continue;
    const want = expected(p.id);
    try {
      const from = p.from();
      const call = await p.call();
      const sim = await simulate(from.address, call);
      if (sim.ok || sim.error !== want) {
        failures.push(`${p.id}: expected ${want}, simulation gave ${sim.ok ? 'SUCCESS' : sim.error}; not sent`);
        console.log(`FAIL ${p.id.padEnd(4)} ${failures.at(-1)}`);
        continue;
      }
      const mined = await send(from, call, REFUSAL_GAS);
      if (mined.status !== 'reverted') throw new Error(`mined as ${mined.status}: ${mined.hash}`);
      if (mined.gasUsed >= mined.gasLimit) throw new Error(`ran out of gas, so the refusal is not proven: ${mined.hash}`);
      live.set(p.id, { tx: mined.hash, simulate: { from: from.address, to: call.to, data: call.data } });
      console.log(`ok   ${p.id.padEnd(4)} ${want.padEnd(28)} ${mined.hash}`);
    } catch (err) {
      failures.push(`${p.id}: ${(err as Error).message.split('\n')[0]}`);
      console.log(`FAIL ${failures.at(-1)}`);
    }
  }

  const previous = only.length ? await previousLive() : new Map();
  for (const [k, v] of previous) if (!live.has(k)) live.set(k, v);
  const { attacks, unproven } = buildAttacks(live);
  writeJson(`${PROOFS}/attacks.json`, { chainId: 11155111, rukka: RUKKA, exhibits: ex.cheques, generatedAt: new Date().toISOString(), attacks });
  console.log(`\n${PROOFS}/attacks.json: ${attacks.length} attacks, ${attacks.filter((a) => a.tx).length} with a mined reverted tx`);
  if (unproven.length) console.log(`left out (no proof): ${unproven.join(', ')}`);
  if (failures.length) {
    console.log(`\n${failures.length} live attack(s) failed:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
}

async function previousLive() {
  const file = Bun.file(resolve(ROOT, PROOFS, 'attacks.json'));
  if (!(await file.exists())) return new Map();
  const j = await file.json();
  if (j.rukka?.toLowerCase() !== RUKKA.toLowerCase()) return new Map();
  return new Map<string, Pick<Attack, 'tx' | 'simulate'>>(
    j.attacks.filter((a: Attack) => a.tx).map((a: Attack) => [a.id, { tx: a.tx, simulate: a.simulate }]),
  );
}

await main();
