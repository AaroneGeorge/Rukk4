import { existsSync, readFileSync } from 'node:fs';
import { formatEther, getAddress, keccak256, parseEther, parseEventLogs, stringToHex, zeroAddress, type Address, type PrivateKeyAccount } from 'viem';
import {
  decodeRukkaError,
  dnsEncode,
  encodePolicy,
  formatDecodedError,
  keyResource,
  labelhash,
  namehash,
  permissionedResolverAbi,
  readData,
  readPayTo,
  readText,
  ResolverRole,
  RukkaKey,
  setter,
} from '../../sdk/src';
import { addresses, KEY_NAMES, loadKey, loadManifest, log, pub, saveManifest, send, sendValue, sleep, type Manifest, type NameEntry } from './chain';
import { AGENTS, agentRecords, agentRegistrationFile, dataUri, PAYEE, payeeRecords, ROOT, rootRecords, scoutSpec, type AgentSpec } from './fleet';
import {
  deployResolver,
  deployUserRegistry,
  erc20Abi,
  erc8004Abi,
  hasCode,
  registrarAbi,
  registryAbi,
  registryState,
  SUBNAME_TOKEN_ROLES,
} from './v2';

/** ETH each key should hold (PLAN 2.3); topped up when below half. */
export const FUNDING: Record<string, bigint> = {
  OWNER_KEY: parseEther('0.15'),
  CASHIER_KEY: parseEther('0.05'),
  SCOUT_1_KEY: parseEther('0.04'),
  SCOUT_2_KEY: parseEther('0.04'),
  SCOUT_3_KEY: parseEther('0.04'),
  PAYEE_OWNER_KEY: parseEther('0.03'),
  PAYEE_AGENT_KEY: parseEther('0.02'),
  ATTACKER_KEY: parseEther('0.03'),
};

const ONE_YEAR = 31_536_000n;
const label = (name: string) => name.split('.')[0]!;
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export type Ctx = { m: Manifest; keys: Record<string, PrivateKeyAccount>; dryRun: boolean; plan: string[] };

export function initManifest(keys: Record<string, PrivateKeyAccount>, generation: number): Manifest {
  const prev = loadManifest();
  const m: Manifest = prev ?? {
    chainId: addresses.chainId,
    root: ROOT,
    generation,
    universalResolver: addresses.universalResolver,
    chequebook: null,
    accounts: {},
    registries: { eth: addresses.ethRegistry, user: null },
    names: {},
    proofs: {},
    txs: {},
  };
  m.generation = generation;
  for (const [k, a] of Object.entries(keys)) m.accounts[k.replace(/_KEY$/, '')] = a.address;
  return m;
}

/** The base fleet plus every live scout spawned later (from the manifest). */
export function fleet(m: Manifest | null): AgentSpec[] {
  const extra = Object.entries(m?.names ?? {})
    .filter(([n, e]) => e.role === 'scout' && !e.pruned && !AGENTS.some((a) => `${a.label}.${ROOT}` === n))
    .map(([n]) => scoutSpec(Number(n.match(/^scout-(\d+)\./)![1])));
  return [...AGENTS, ...extra];
}

export function loadKeys(m: Manifest | null = loadManifest()): Record<string, PrivateKeyAccount> {
  const names = new Set<string>([...KEY_NAMES, ...fleet(m).map((a) => a.key)]);
  return Object.fromEntries([...names].map((k) => [k, loadKey(k)]));
}

async function step(ctx: Ctx, desc: string, needed: () => Promise<boolean>, run: () => Promise<void>) {
  if (ctx.dryRun) {
    ctx.plan.push(desc);
    console.log(`  - ${desc}`);
    return;
  }
  if (!(await needed())) {
    log(`ok   ${desc}`);
    return;
  }
  log(`do   ${desc}`);
  await run();
}

export async function fund(ctx: Ctx) {
  const funder = ctx.dryRun ? null : loadKey('EVM_TEST', 'signer');
  for (const [k, target] of Object.entries(FUNDING)) {
    const a = ctx.keys[k]!;
    await step(
      ctx,
      `fund ${k} ${a.address} to ${formatEther(target)} ETH from EVM_TEST`,
      async () => (await pub.getBalance({ address: a.address })) < target / 2n,
      async () => {
        const have = await pub.getBalance({ address: a.address });
        await sendValue(ctx.m, `fund-${k}`, funder!, a.address, target - have);
      },
    );
  }
  const owner = ctx.keys.OWNER_KEY!;
  const circle = addresses.circleUSDC;
  await step(
    ctx,
    `move EVM_TEST's Circle test USDC (${circle}) to OWNER for the till`,
    async () => (await pub.readContract({ address: circle, abi: erc20Abi, functionName: 'balanceOf', args: [funder!.address] })) > 0n,
    async () => {
      const bal = await pub.readContract({ address: circle, abi: erc20Abi, functionName: 'balanceOf', args: [funder!.address] });
      await send(ctx.m, 'circle-usdc-to-owner', funder!, { address: circle, abi: erc20Abi, functionName: 'transfer', args: [owner.address, bal] });
    },
  );
}

/** rukka.eth is held by OWNER: moved from the spike's funder key, or registered fresh after an ENS redeploy. */
export async function rootName(ctx: Ctx) {
  const owner = ctx.keys.OWNER_KEY!;
  await step(
    ctx,
    `${ROOT} held by OWNER ${owner.address} in ETHRegistry (transfer from EVM_TEST, or register for 1 year)`,
    async () => !same((await registryState(addresses.ethRegistry, label(ROOT))).latestOwner, owner.address),
    async () => {
      const s = await registryState(addresses.ethRegistry, label(ROOT));
      if (s.statusName === 'AVAILABLE') return registerEth(ctx, owner, label(ROOT), zeroAddress);
      const funder = loadKey('EVM_TEST', 'signer');
      if (!same(s.latestOwner, funder.address)) throw new Error(`${ROOT} is held by ${s.latestOwner}; set RUKKA_ROOT to a free name`);
      await send(ctx.m, 'root-transfer-to-owner', funder, {
        address: addresses.ethRegistry,
        abi: registryAbi,
        functionName: 'safeTransferFrom',
        args: [funder.address, owner.address, s.tokenId, 1n, '0x'],
      });
    },
  );
}

async function registerEth(ctx: Ctx, who: PrivateKeyAccount, lbl: string, resolver: Address) {
  const secret = keccak256(stringToHex(`rukka-${lbl}-${who.address}-${ctx.m.generation}`));
  const ref = `0x${'00'.repeat(32)}` as const;
  const commitment = await pub.readContract({
    address: addresses.ethRegistrar,
    abi: registrarAbi,
    functionName: 'makeCommitment',
    args: [lbl, who.address, secret, zeroAddress, resolver, ONE_YEAR, ref],
  });
  if ((await pub.readContract({ address: addresses.ethRegistrar, abi: registrarAbi, functionName: 'commitmentAt', args: [commitment] })) === 0n)
    await send(ctx.m, `commit-${lbl}`, who, { address: addresses.ethRegistrar, abi: registrarAbi, functionName: 'commit', args: [commitment] });
  const at = await pub.readContract({ address: addresses.ethRegistrar, abi: registrarAbi, functionName: 'commitmentAt', args: [commitment] });
  while ((await pub.getBlock()).timestamp <= at + 61n) await sleep(6000);
  const [base, premium] = await pub.readContract({
    address: addresses.ethRegistrar,
    abi: registrarAbi,
    functionName: 'getRegisterPrice',
    args: [lbl, ONE_YEAR, addresses.mockUSDC],
  });
  const price = base + premium;
  if ((await pub.readContract({ address: addresses.mockUSDC, abi: erc20Abi, functionName: 'balanceOf', args: [who.address] })) < price)
    await send(ctx.m, `mint-fee-${lbl}`, who, { address: addresses.mockUSDC, abi: erc20Abi, functionName: 'mint', args: [who.address, price] });
  await send(ctx.m, `approve-fee-${lbl}`, who, { address: addresses.mockUSDC, abi: erc20Abi, functionName: 'approve', args: [addresses.ethRegistrar, price] });
  await send(ctx.m, `register-${lbl}`, who, {
    address: addresses.ethRegistrar,
    abi: registrarAbi,
    functionName: 'register',
    args: [lbl, who.address, secret, zeroAddress, resolver, ONE_YEAR, addresses.mockUSDC, ref],
  });
}

export async function userRegistry(ctx: Ctx) {
  const owner = ctx.keys.OWNER_KEY!;
  await step(
    ctx,
    `UserRegistry for ${ROOT} (VerifiableFactory proxy of UserRegistryImpl), attached with setSubregistry`,
    async () => {
      const sub = await pub.readContract({ address: addresses.ethRegistry, abi: registryAbi, functionName: 'getSubregistry', args: [label(ROOT)] });
      return !(await hasCode(ctx.m.registries.user)) || !same(sub, ctx.m.registries.user);
    },
    async () => {
      if (!(await hasCode(ctx.m.registries.user)) || ctx.m.registries.user === null) {
        ctx.m.registries.user = await deployUserRegistry(ctx.m, `user-registry-g${ctx.m.generation}`, owner, ROOT, ctx.m.generation);
        saveManifest(ctx.m);
      }
      await send(ctx.m, 'root-set-subregistry', owner, {
        address: addresses.ethRegistry,
        abi: registryAbi,
        functionName: 'setSubregistry',
        args: [BigInt(labelhash(label(ROOT))), ctx.m.registries.user!],
      });
    },
  );
}

function entry(ctx: Ctx, name: string, init: Omit<NameEntry, 'records' | 'grants' | 'node' | 'resolver'>): NameEntry {
  const e = (ctx.m.names[name] ??= { ...init, node: namehash(name), resolver: null, records: { text: {}, data: {}, addr: {} }, grants: [] });
  Object.assign(e, init, { node: namehash(name) });
  if (!ctx.dryRun) saveManifest(ctx.m);
  return e;
}

export async function erc8004(ctx: Ctx, a: AgentSpec) {
  const name = `${a.label}.${ROOT}`;
  const agent = ctx.keys[a.key]!;
  const e = entry(ctx, name, { role: a.role, key: a.key.replace(/_KEY$/, ''), address: agent.address, registry: ctx.m.registries.user });
  await step(
    ctx,
    `ERC-8004 identity for ${name}: register(agentURI) on ${addresses.erc8004IdentityRegistry} from the agent key`,
    async () => !e.agentId,
    async () => {
      const r = await send(ctx.m, `erc8004-${a.label}`, agent, {
        address: addresses.erc8004IdentityRegistry,
        abi: erc8004Abi,
        functionName: 'register',
        args: [dataUri(agentRegistrationFile(a, name))],
      });
      const [t] = parseEventLogs({ abi: erc8004Abi, eventName: 'Transfer', logs: r.logs }).filter((l) => l.args.from === zeroAddress);
      if (!t) throw new Error(`erc8004-${a.label}: no mint`);
      e.agentId = t.args.tokenId.toString();
      saveManifest(ctx.m);
    },
  );
}

export async function agent(ctx: Ctx, a: AgentSpec) {
  const name = `${a.label}.${ROOT}`;
  const owner = ctx.keys.OWNER_KEY!;
  const agentKey = ctx.keys[a.key]!;
  const e = entry(ctx, name, { role: a.role, key: a.key.replace(/_KEY$/, ''), address: agentKey.address, registry: ctx.m.registries.user });

  await step(
    ctx,
    `resolver R-${a.label} for ${name} with every record (addr, ENSIP-26 context/endpoints, ENSIP-25 link, ENSIP-28 accounts + proof, ENSIP-31 preference, rukka.policy/role/status)`,
    async () => !(await hasCode(e.resolver)),
    async () => {
      const now = (await pub.getBlock()).timestamp;
      const built = await agentRecords(a, name, agentKey, e.agentId ? BigInt(e.agentId) : null, now);
      e.resolver = await deployResolver(ctx.m, `resolver-${a.label}-g${ctx.m.generation}`, owner, name, ctx.m.generation, built.calls);
      e.records = built.records;
      saveManifest(ctx.m);
    },
  );

  await step(
    ctx,
    `register subname ${name} in the UserRegistry, owner OWNER, resolver R-${a.label}`,
    async () => {
      const s = await registryState(ctx.m.registries.user!, a.label);
      const res = await pub.readContract({ address: ctx.m.registries.user!, abi: registryAbi, functionName: 'getResolver', args: [a.label] });
      return s.statusName !== 'REGISTERED' || !same(res, e.resolver);
    },
    async () => {
      const reg = ctx.m.registries.user!;
      const s = await registryState(reg, a.label);
      if (s.statusName === 'REGISTERED') {
        await send(ctx.m, `subname-${a.label}-set-resolver`, owner, {
          address: reg,
          abi: registryAbi,
          functionName: 'setResolver',
          args: [BigInt(labelhash(a.label)), e.resolver!],
        });
        return;
      }
      const ethState = await registryState(addresses.ethRegistry, label(ROOT));
      await send(ctx.m, `subname-${a.label}`, owner, {
        address: reg,
        abi: registryAbi,
        functionName: 'register',
        args: [a.label, owner.address, zeroAddress, e.resolver!, SUBNAME_TOKEN_ROLES, ethState.expiry],
      });
    },
  );

  await grant(ctx, e, name, RukkaKey.status, agentKey.address, a.key.replace(/_KEY$/, ''), `${a.label}-status`);
}

async function grant(ctx: Ctx, e: NameEntry, name: string, key: string, account: Address, holder: string, tag: string) {
  const owner = ctx.keys.OWNER_KEY!;
  await step(
    ctx,
    `EAC: grantSetterRoles(setText("${key}")) on ${name}'s resolver to ${holder} ${account}`,
    async () =>
      !(await pub.readContract({
        address: e.resolver!,
        abi: permissionedResolverAbi,
        functionName: 'hasRoles',
        args: [keyResource(key), ResolverRole.SET_TEXT, account],
      })),
    async () => {
      await send(ctx.m, `grant-${tag}`, owner, {
        address: e.resolver!,
        abi: permissionedResolverAbi,
        functionName: 'grantSetterRoles',
        args: [setter.text(name, key, ''), account],
      });
    },
  );
  if (!ctx.dryRun && !e.grants.some((g) => g.key === key && same(g.account, account))) {
    e.grants.push({ key, kind: 'text', account, holder });
    saveManifest(ctx.m);
  }
}

export function chequebookAddress(): Address | null {
  if (process.env.CHEQUEBOOK) return getAddress(process.env.CHEQUEBOOK);
  const p = new URL('../../contracts/deployments/11155111.json', import.meta.url).pathname;
  if (!existsSync(p)) return null;
  const d = JSON.parse(readFileSync(p, 'utf8'));
  const a = typeof d.Rukka === 'string' ? d.Rukka : d.Rukka?.address;
  return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a) ? getAddress(a) : null;
}

export async function root(ctx: Ctx, agents: AgentSpec[]) {
  const owner = ctx.keys.OWNER_KEY!;
  const e = entry(ctx, ROOT, { role: 'root', key: 'OWNER', address: owner.address, registry: addresses.ethRegistry });
  ctx.m.chequebook = chequebookAddress() ?? ctx.m.chequebook;

  await step(
    ctx,
    `resolver R-root for ${ROOT} (addr, agent-context, url, rukka.board, rukka.chequebook when deployed)`,
    async () => !(await hasCode(e.resolver)),
    async () => {
      const built = rootRecords(owner.address, ctx.m.chequebook);
      e.resolver = await deployResolver(ctx.m, `resolver-root-g${ctx.m.generation}`, owner, ROOT, ctx.m.generation, built.calls);
      e.records = built.records;
      saveManifest(ctx.m);
    },
  );

  await step(
    ctx,
    `point ${ROOT} at R-root (setResolver on ETHRegistry)`,
    async () => !same(await pub.readContract({ address: addresses.ethRegistry, abi: registryAbi, functionName: 'getResolver', args: [label(ROOT)] }), e.resolver),
    async () => {
      await send(ctx.m, 'root-set-resolver', owner, {
        address: addresses.ethRegistry,
        abi: registryAbi,
        functionName: 'setResolver',
        args: [BigInt(labelhash(label(ROOT))), e.resolver!],
      });
    },
  );

  for (const a of agents) await grant(ctx, e, ROOT, RukkaKey.board, ctx.keys[a.key]!.address, a.key.replace(/_KEY$/, ''), `${a.label}-board`);

  await step(
    ctx,
    `text rukka.chequebook on ${ROOT} = the Rukka contract (from contracts/deployments/11155111.json or CHEQUEBOOK)`,
    async () => !!ctx.m.chequebook && !same(await readText(pub, ROOT, RukkaKey.chequebook), ctx.m.chequebook),
    async () => {
      await send(ctx.m, 'root-chequebook', owner, {
        address: e.resolver!,
        abi: permissionedResolverAbi,
        functionName: 'setText',
        args: [dnsEncode(ROOT), RukkaKey.chequebook, ctx.m.chequebook!],
      });
      e.records.text[RukkaKey.chequebook] = ctx.m.chequebook!;
      saveManifest(ctx.m);
    },
  );
}

export async function payee(ctx: Ctx) {
  const po = ctx.keys.PAYEE_OWNER_KEY!;
  const pa = ctx.keys.PAYEE_AGENT_KEY!;
  const e = entry(ctx, PAYEE, { role: 'payee', key: 'PAYEE_OWNER', address: po.address, registry: addresses.ethRegistry });
  await step(
    ctx,
    `resolver R-payee for fixture ${PAYEE} (addr PAYEE_OWNER, accounts [PAYEE_AGENT] + proof, payment-preference), deployed by PAYEE_OWNER`,
    async () => !(await hasCode(e.resolver)),
    async () => {
      const built = await payeeRecords(po.address, pa, (await pub.getBlock()).timestamp);
      e.resolver = await deployResolver(ctx.m, `resolver-payee-g${ctx.m.generation}`, po, PAYEE, ctx.m.generation, built.calls);
      e.records = built.records;
      saveManifest(ctx.m);
    },
  );
  await step(
    ctx,
    `register ${PAYEE} for PAYEE_OWNER through the ETHRegistrar (commit, wait 60 s, register with R-payee)`,
    async () => !same((await registryState(addresses.ethRegistry, label(PAYEE))).latestOwner, po.address),
    async () => {
      const s = await registryState(addresses.ethRegistry, label(PAYEE));
      if (s.statusName !== 'AVAILABLE') throw new Error(`${PAYEE} is taken by ${s.latestOwner}; set RUKKA_PAYEE=rukka-payee.eth`);
      await registerEth(ctx, po, label(PAYEE), e.resolver!);
    },
  );
}

/** The two EAC proofs: the cashier key writes rukka.status (allowed), then rukka.policy (refused, mined as a revert). */
export async function eacProofs(ctx: Ctx) {
  const name = `cashier.${ROOT}`;
  const cashier = ctx.keys.CASHIER_KEY!;
  const e = ctx.m.names[name];
  await step(
    ctx,
    `proof: CASHIER writes rukka.status on ${name} (expected success)`,
    async () => !ctx.m.proofs.statusWriteAllowed,
    async () => {
      const r = await send(ctx.m, 'proof-status-write', cashier, {
        address: e!.resolver!,
        abi: permissionedResolverAbi,
        functionName: 'setText',
        args: [dnsEncode(name), RukkaKey.status, `ready; set by its own key at ${new Date().toISOString()}`],
      });
      ctx.m.proofs.statusWriteAllowed = { tx: r.transactionHash, status: r.status, note: 'cashier key setText(rukka.status) on its own name: allowed by its one EAC grant' };
      saveManifest(ctx.m);
    },
  );
  await step(
    ctx,
    `proof: CASHIER writes rukka.policy on ${name} with a fixed gas limit (expected revert EACUnauthorizedAccountRoles)`,
    async () => !ctx.m.proofs.policyWriteRefused,
    async () => {
      const loose = encodePolicy({ token: addresses.mockUSDC, maxPerCheque: 1_000_000_000000n, maxPerDay: 1_000_000_000000n, minStopWindow: 0 });
      const req = {
        address: e!.resolver!,
        abi: permissionedResolverAbi,
        functionName: 'setData',
        args: [dnsEncode(name), RukkaKey.policy, loose],
        gas: 150_000n,
      } as const;
      let error = 'not refused';
      try {
        await pub.simulateContract({ ...req, account: cashier });
      } catch (err) {
        const d = decodeRukkaError(err);
        error = d ? formatDecodedError(d) : String(err);
      }
      if (!error.startsWith('EACUnauthorizedAccountRoles')) throw new Error(`policy write was not refused as expected: ${error}`);
      const r = await send(ctx.m, 'proof-policy-write-refused', cashier, req, { expectRevert: true });
      ctx.m.proofs.policyWriteRefused = {
        tx: r.transactionHash,
        status: r.status,
        error,
        note: 'cashier key setData(rukka.policy) on its own name: ENS refuses it (no grant for that key)',
      };
      saveManifest(ctx.m);
    },
  );
}

/** Reads every manifest record back through the Universal Resolver; returns the mismatches. */
export async function checkRecords(m: Manifest): Promise<string[]> {
  const bad: string[] = [];
  for (const [name, e] of Object.entries(m.names)) {
    if (e.pruned) continue;
    for (const [k, v] of Object.entries(e.records.text)) {
      if (k === RukkaKey.status || k === RukkaKey.board) continue;
      const got = await readText(pub, name, k);
      if (got !== v) bad.push(`${name} text ${k}: ${JSON.stringify(got)?.slice(0, 60)}`);
    }
    for (const [k, v] of Object.entries(e.records.data)) {
      const got = await readData(pub, name, k);
      if (got?.toLowerCase() !== v.toLowerCase()) bad.push(`${name} data ${k}: ${got?.slice(0, 40)}`);
    }
    const payTo = await readPayTo(pub, name);
    if (!same(payTo, e.records.addr['60'])) bad.push(`${name} addr: ${payTo}`);
  }
  return bad;
}

