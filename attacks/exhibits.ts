import { concat, encodeFunctionData, keccak256, stringToHex, type Address, type Hex, type LocalAccount } from 'viem';
import {
  accountsKey,
  consentDomain,
  consentTypes,
  dnsEncode,
  encodeAccounts,
  eip155Interop,
  encodeProof,
  findResolver,
  namehash,
  NO_PREFERENCE,
  permissionedResolverAbi,
  proofKey,
  RukkaKey,
  setter,
  SEPOLIA_CHAIN_ID,
  signConsent,
} from '../sdk/src';
import {
  account,
  DAY,
  derived,
  ensureEth,
  ensureUsdc,
  EXHIBITS_FILE,
  loadExhibits,
  MOCK_USDC,
  NAMES,
  now,
  pub,
  RUKKA,
  rukka,
  rukkaCall,
  sendOk,
  USDC,
  writeJson,
  type Exhibits,
} from './lib';

export const CONSENT_FIXTURE = `consent-fixture.${NAMES.payee}`;
export const PREFERENCE_FIXTURE = `preference-fixture.${NAMES.payee}`;
const PAYABLE_2099 = 4_070_908_800n;
const LIFE = 360n * DAY;

/** The writer of every exhibit cheque: a key derived from OWNER_KEY, so exhibits never race the agents or the ENS setup for nonces. */
export const exhibitDrawer = () => derived('OWNER_KEY', 'rukka-exhibit-drawer-v1');

/** Three attacker accounts listed on the consent fixture: no proof, a forged proof, a proof copied from another name. */
export const consentAttackers = () => ({
  noProof: derived('ATTACKER_KEY', 'rukka-attacker-noproof-v1'),
  forged: derived('ATTACKER_KEY', 'rukka-attacker-forged-v1'),
  replayed: derived('ATTACKER_KEY', 'rukka-attacker-replayed-v1'),
});

async function consentSig(signer: LocalAccount, node: Hex, account: Address, expiresAt: bigint): Promise<Hex> {
  return signer.signTypedData({
    domain: consentDomain(),
    types: consentTypes,
    primaryType: 'Consent',
    message: { node, accountChainId: SEPOLIA_CHAIN_ID, account, expiresAt },
  });
}

async function setUpConsentFixture(payeeOwner: LocalAccount): Promise<Hex | undefined> {
  const a = consentAttackers();
  const status = await Promise.all(Object.values(a).map((x) => rukka.consentOf(CONSENT_FIXTURE, x.address).catch(() => null)));
  if (status.map((s) => s?.statusName).join() === 'MISSING,INVALID,INVALID') return undefined;

  const resolver = await findResolver(pub, NAMES.payee);
  if (!resolver) throw new Error(`${NAMES.payee} has no resolver`);
  const node = namehash(CONSENT_FIXTURE);
  const expiresAt = (await now()) + 365n * DAY;
  const forgedSig = await consentSig(a.replayed, node, a.forged.address, expiresAt);
  const copiedSig = await consentSig(a.replayed, namehash(NAMES.payee), a.replayed.address, expiresAt);
  const calls = [
    setter.address(CONSENT_FIXTURE, 60n, payeeOwner.address),
    setter.text(CONSENT_FIXTURE, 'description', 'Test fixture for the Rukka attack suite: listed accounts with a missing, a forged and a copied consent proof.'),
    setter.data(CONSENT_FIXTURE, accountsKey(), encodeAccounts([a.noProof.address, a.forged.address, a.replayed.address])),
    setter.data(CONSENT_FIXTURE, proofKey(a.forged.address), encodeProof(expiresAt, forgedSig)),
    setter.data(CONSENT_FIXTURE, proofKey(a.replayed.address), encodeProof(expiresAt, copiedSig)),
  ];
  const data = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] });
  return (await sendOk(payeeOwner, { to: resolver, data }, `records on ${CONSENT_FIXTURE}`)).hash;
}

async function writeCheque(drawer: LocalAccount, payee: string, payableFrom: bigint, staleAfter: bigint, memo: string) {
  const call = rukkaCall('write', [
    dnsEncode(payee),
    MOCK_USDC,
    USDC,
    payableFrom,
    staleAfter,
    keccak256(stringToHex(memo)),
  ]);
  const m = await sendOk(drawer, call, `write "${memo}" to ${payee}`);
  const id = await rukka.chequeIdFromTx(m.hash);
  if (!id) throw new Error(`no ChequeWritten in ${m.hash}`);
  return { id, hash: m.hash };
}

/** Writes the permanent exhibit cheques once per contract address; later runs reuse them. */
export async function ensureExhibits(): Promise<Exhibits> {
  const existing = loadExhibits();
  if (existing) return existing;

  const owner = account('OWNER_KEY');
  const payeeAgent = account('PAYEE_AGENT_KEY');
  const drawer = exhibitDrawer();
  const ex: Exhibits = { rukka: RUKKA, drawer: drawer.address, payee: NAMES.payee, consentName: CONSENT_FIXTURE, cheques: {}, txs: {} };
  const save = () => writeJson(EXHIBITS_FILE, ex);

  console.log(`exhibits on ${RUKKA}, drawer ${drawer.address}`);
  await ensureEth(owner, drawer.address, 10n ** 15n);
  for (const a of Object.values(consentAttackers())) await ensureEth(account('ATTACKER_KEY'), a.address, 3n * 10n ** 14n);
  await ensureUsdc(drawer, 10n * USDC);

  const fixtureTx = await setUpConsentFixture(account('PAYEE_OWNER_KEY'));
  if (fixtureTx) ex.txs.consentFixture = fixtureTx;

  const t = await now();
  const plan: [string, string, bigint, bigint][] = [
    ['open', NAMES.payee, t, t + LIFE],
    ['early', NAMES.payee, PAYABLE_2099, PAYABLE_2099 + LIFE],
    ['stopped', NAMES.payee, t + 30n * DAY, t + LIFE],
    ['cashed', NAMES.payee, t, t + LIFE],
    ['consent', CONSENT_FIXTURE, t, t + LIFE],
    ['stale', NAMES.payee, t, t + 120n],
  ];
  for (const [key, payee, from, until] of plan) {
    const w = await writeCheque(drawer, payee, from, until, `rukka exhibit: ${key}`);
    ex.cheques[key] = w.id.toString();
    ex.txs[`write_${key}`] = w.hash;
    save();
  }

  ex.txs.stop = (await sendOk(drawer, rukkaCall('stop', [BigInt(ex.cheques.stopped!)]), 'stop the "stopped" exhibit')).hash;
  save();

  const cashedId = BigInt(ex.cheques.cashed!);
  const q = await rukka.quoteCash(cashedId, payeeAgent.address);
  if (q.refusal !== '0x00000000') throw new Error(`exhibit "cashed" would be refused: ${q.refusalName}`);
  ex.txs.cash = (await sendOk(payeeAgent, rukkaCall('cash', [cashedId, q.prefIndex ?? NO_PREFERENCE]), 'cash the "cashed" exhibit')).hash;
  save();

  const staleAfter = (await rukka.getCheque(BigInt(ex.cheques.stale!))).staleAfter;
  while ((await now()) <= staleAfter) await Bun.sleep(12_000);
  console.log('  "stale" exhibit is now past its stale date');
  return ex;
}

/**
 * A payee whose ENSIP-31 record lists the cheque's own token twice (index 0 and 1), so "a later entry" is refused
 * whatever the till holds. The payee agent is its one listed account, with a valid consent.
 */
export async function ensurePreferenceExhibit(ex: Exhibits): Promise<Exhibits> {
  if (ex.cheques.preference) return ex;
  const payeeOwner = account('PAYEE_OWNER_KEY');
  const payeeAgent = account('PAYEE_AGENT_KEY');
  const resolver = await findResolver(pub, NAMES.payee);
  if (!resolver) throw new Error(`${NAMES.payee} has no resolver`);
  const consent = await signConsent({ account: payeeAgent, node: namehash(PREFERENCE_FIXTURE), expiresAt: (await now()) + 365n * DAY });
  const token = eip155Interop(SEPOLIA_CHAIN_ID, MOCK_USDC);
  const calls = [
    setter.address(PREFERENCE_FIXTURE, 60n, payeeOwner.address),
    setter.text(PREFERENCE_FIXTURE, 'description', 'Test fixture for the Rukka attack suite: a payment preference that lists the same token at index 0 and 1.'),
    setter.data(PREFERENCE_FIXTURE, accountsKey(), encodeAccounts([payeeAgent.address])),
    setter.data(PREFERENCE_FIXTURE, consent.key, consent.value),
    setter.data(PREFERENCE_FIXTURE, RukkaKey.preference, concat([token, token])),
  ];
  const data = encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'multicall', args: [calls] });
  ex.txs.preferenceFixture = (await sendOk(payeeOwner, { to: resolver, data }, `records on ${PREFERENCE_FIXTURE}`)).hash;
  const t = await now();
  const w = await writeCheque(exhibitDrawer(), PREFERENCE_FIXTURE, t, t + LIFE, 'rukka exhibit: preference');
  ex.cheques.preference = w.id.toString();
  ex.txs.write_preference = w.hash;
  writeJson(EXHIBITS_FILE, ex);
  return ex;
}

if (import.meta.main) {
  const ex = await ensureExhibits();
  console.log(JSON.stringify(ex.cheques));
}
