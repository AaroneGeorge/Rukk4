import { decodeEventLog, type Hex } from 'viem';
import { accountsKey, ERC8004_REGISTRY, findResolver, keyResource, namehash, ResolverRole, RukkaKey } from '../sdk/src';
import { loadExhibits, manifest, NAMES, PROOFS, pub, RUKKA, rukka, writeJson } from './lib';

type Claim = { id: string; group: string; claim: string; kind: string; [k: string]: unknown };

export const GROUPS: Record<string, string> = {
  C0: 'The contract is verified, and its verified source is the source in this repo',
  C1: 'No function takes a payee address',
  C2: 'The contract reads ENS itself when a cheque is cashed',
  C3: 'Only an account the name lists with signed consent can cash (ENSIP-28, verified on-chain)',
  C4: "Money goes to the name's address record on the day of cashing; an uncashed cheque follows the name",
  C5: "The coin is the name's ENSIP-31 preference; the caller's index is validated",
  C6: 'The drawer can stop a cheque before its date, never after',
  C7: "Each agent's policy is on its name; the contract checks the hash and enforces the caps",
  C8: 'An agent cannot rewrite its policy: ENS refuses its key; it can edit exactly one record',
  C9: 'Agents share one record on the parent name (EAC)',
  C10: 'The fleet is a subtree; agents are spawned and pruned',
  C11: 'Agents publish ENSIP-25/26/28/31 records, and the site finds the contract through ENS',
  C12: "Our scouts wrote cheques to other teams' agents, payable to their names",
};

const statusOf = { Cashed: '2', Stopped: '3' };

async function main() {
  const ex = loadExhibits();
  const claims: Claim[] = [];
  const skipped: string[] = [];
  const add = (c: Claim) => claims.push(c);
  const need = <T>(v: T | undefined | null, why: string): v is T => {
    if (v === undefined || v === null) skipped.push(why);
    return v !== undefined && v !== null;
  };

  add({ id: 'C0', group: 'C0', claim: GROUPS.C0!, kind: 'sourcify', address: '$rukka' });
  add({ id: 'C1', group: 'C1', claim: GROUPS.C1!, kind: 'abi-no-payee-address' });

  if (need(ex?.txs.cash, 'C2/C4: no cashed exhibit yet (make demo-seed)')) {
    const payeeResolver = await findResolver(pub, NAMES.payee);
    add({
      id: 'C2', group: 'C2', claim: `The cash transaction names the resolver of ${NAMES.payee} that the contract read`, kind: 'tx', tx: ex!.txs.cash,
      expect: { events: [{ name: 'ChequeCashed', address: '$rukka', args: { id: ex!.cheques.cashed, resolver: payeeResolver } }] },
    });
    add({ id: 'C4.1', group: 'C4', claim: "The cashed exhibit paid the payee name's address record at that block", kind: 'cash', tx: ex!.txs.cash });
  }

  const payeeAgent = manifest.accounts.PAYEE_AGENT;
  const attacker = manifest.accounts.ATTACKER;
  add({
    id: 'C3.1', group: 'C3', claim: `The payee's listed account has a valid consent on ${NAMES.payee}`, kind: 'call', address: '$rukka',
    function: 'function consentOf(bytes name, address account) view returns (uint8 status, uint256 expiresAt)',
    args: [`dns:${NAMES.payee}`, payeeAgent], expect: { equals: ['0'] },
  });
  add({
    id: 'C3.2', group: 'C3', claim: `The attacker's account is not listed on ${NAMES.payee}`, kind: 'call', address: '$rukka',
    function: 'function consentOf(bytes name, address account) view returns (uint8 status, uint256 expiresAt)',
    args: [`dns:${NAMES.payee}`, attacker], expect: { equals: ['1'] },
  });

  if (need(ex?.txs.follow_cash, 'C4/C5: follows-the-name scene not run yet')) {
    add({ id: 'C4.2', group: 'C4', claim: 'The "follows the name" cheque was written before the record changed', kind: 'tx', tx: ex!.txs.follow_write, expect: { events: [{ name: 'ChequeWritten', address: '$rukka', args: { id: ex!.cheques.follow } }] } });
    add({ id: 'C4.3', group: 'C4', claim: 'The payee changed its address and coin on its own name', kind: 'tx', tx: ex!.txs.follow_records });
    add({ id: 'C4.4', group: 'C4', claim: 'The same cheque then paid the new address', kind: 'cash', tx: ex!.txs.follow_cash });
    const r = await pub.getTransactionReceipt({ hash: ex!.txs.follow_cash as Hex });
    const cashed = r.logs.find((l) => l.address.toLowerCase() === RUKKA.toLowerCase());
    if (cashed) {
      const { prefIndex, tokenPaid } = decodeEventLog({ abi: rukka.abi, data: cashed.data, topics: cashed.topics, eventName: 'ChequeCashed' }).args;
      add({
        id: 'C5', group: 'C5', claim: `Paid in the earliest payable entry of the name's payment-preference (index ${prefIndex})`, kind: 'tx', tx: ex!.txs.follow_cash,
        expect: { events: [{ name: 'ChequeCashed', address: '$rukka', args: { prefIndex: prefIndex.toString(), tokenPaid } }] },
      });
    }
  }

  if (need(ex?.txs.stop, 'C6: no stopped exhibit yet')) {
    add({ id: 'C6.1', group: 'C6', claim: 'The drawer stopped a cheque before its date', kind: 'tx', tx: ex!.txs.stop, expect: { events: [{ name: 'ChequeStopped', address: '$rukka', args: { id: ex!.cheques.stopped } }] } });
    add({
      id: 'C6.2', group: 'C6', claim: 'The stopped cheque stays stopped', kind: 'call', address: '$rukka',
      function: 'function getCheque(uint256 id) view returns ((address writer, address funder, uint64 payableFrom, uint64 staleAfter, uint8 status, address token, uint256 amount, bytes32 drawerNode, bytes32 policyHash, bytes32 memoHash, bytes payee))',
      args: [ex!.cheques.stopped], expect: { equals: { status: statusOf.Stopped } },
    });
  }

  for (const name of [NAMES.cashier, NAMES.scout]) {
    const { hash } = await rukka.policyOf(name).catch(() => ({ hash: null }));
    if (!need(hash, `C7: no policy on ${name}`)) continue;
    add({ id: `C7.${name.split('.')[0]}`, group: 'C7', claim: `The policy on ${name} is the record the contract hashes`, kind: 'record', name, record: { type: 'data', key: RukkaKey.policy }, expect: { keccak: hash } });
  }

  const proofs = (manifest as unknown as { proofs: Record<string, { tx?: Hex }> }).proofs ?? {};
  if (need(proofs.policyWriteRefused?.tx, 'C8: no policy-refusal tx in the manifest')) {
    add({ id: 'C8.1', group: 'C8', claim: "The cashier's key was refused when it wrote rukka.policy", kind: 'tx', tx: proofs.policyWriteRefused!.tx, expect: { status: 'reverted' } });
  }
  if (need(proofs.statusWriteAllowed?.tx, 'C8: no status-write tx in the manifest')) {
    add({ id: 'C8.2', group: 'C8', claim: 'The cashier key wrote its one delegated record, rukka.status', kind: 'tx', tx: proofs.statusWriteAllowed!.tx });
  }
  const cashierResolver = await findResolver(pub, NAMES.cashier);
  if (need(cashierResolver, 'C8: cashier has no resolver')) {
    const hasRoles = 'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)';
    const cashier = manifest.accounts.CASHIER;
    add({ id: 'C8.3', group: 'C8', claim: 'The cashier key holds the text role for rukka.status', kind: 'call', address: cashierResolver, function: hasRoles, args: [keyResource(RukkaKey.status).toString(), ResolverRole.SET_TEXT.toString(), cashier], expect: { equals: true } });
    add({ id: 'C8.4', group: 'C8', claim: 'The cashier key holds no data role for rukka.policy', kind: 'call', address: cashierResolver, function: hasRoles, args: [keyResource(RukkaKey.policy).toString(), ResolverRole.SET_DATA.toString(), cashier], expect: { equals: false } });
    add({
      id: 'C8.5', group: 'C8', claim: 'A policy write by the cashier key is refused today', kind: 'call', address: cashierResolver, from: cashier,
      function: 'function setData(bytes name, string key, bytes value)', args: [`dns:${NAMES.cashier}`, RukkaKey.policy, '0x'], expect: { reverts: 'EACUnauthorizedAccountRoles' },
    });
  }

  const txs = (manifest as unknown as { txs: Record<string, { hash: Hex; status: string }> }).txs ?? {};
  const txClaim = (id: string, group: string, key: string, claim: string) => {
    if (need(txs[key]?.status === 'success' ? txs[key] : undefined, `${group}: no ${key} tx in the manifest`)) {
      add({ id, group, claim, kind: 'tx', tx: txs[key]!.hash });
    }
  };
  txClaim('C9.1', 'C9', 'grant-cashier-board', `${NAMES.root}'s resolver grants the cashier key the shared rukka.board record`);
  txClaim('C9.2', 'C9', 'grant-scout-1-board', `${NAMES.root}'s resolver grants scout-1's key the same record`);
  const rootResolver = await findResolver(pub, NAMES.root);
  if (need(rootResolver, 'C9: root has no resolver')) {
    const hasRoles = 'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)';
    for (const k of ['CASHIER', 'SCOUT_1'] as const) {
      add({ id: `C9.${k.toLowerCase()}`, group: 'C9', claim: `${k.toLowerCase().replace('_', '-')} can write rukka.board on ${NAMES.root} today`, kind: 'call', address: rootResolver, function: hasRoles, args: [keyResource(RukkaKey.board).toString(), ResolverRole.SET_TEXT.toString(), manifest.accounts[k]], expect: { equals: true } });
    }
  }
  txClaim('C10.1', 'C10', 'prune-scout-4-unregister', 'scout-4 was pruned: its subname unregistered from the UserRegistry');
  txClaim('C10.2', 'C10', 'prune-scout-4-revoke-status', "scout-4's grant revoked on prune");
  txClaim('C10.3', 'C10', 'subname-scout-4', 'scout-4 spawned again under the root name');

  add({ id: 'C11.chequebook', group: 'C11', claim: `${NAMES.root} publishes the contract address in rukka.chequebook`, kind: 'record', name: NAMES.root, record: { type: 'text', key: RukkaKey.chequebook }, expect: { equals: '$rukka' } });
  add({ id: 'C11.28', group: 'C11', claim: `${NAMES.cashier} lists its accounts (ENSIP-28)`, kind: 'record', name: NAMES.cashier, record: { type: 'data', key: accountsKey() } });
  add({ id: 'C11.31', group: 'C11', claim: `${NAMES.cashier} publishes a payment preference (ENSIP-31)`, kind: 'record', name: NAMES.cashier, record: { type: 'data', key: RukkaKey.preference } });
  add({ id: 'C11.26a', group: 'C11', claim: `${NAMES.cashier} publishes what it does in agent-context (ENSIP-26)`, kind: 'record', name: NAMES.cashier, record: { type: 'text', key: RukkaKey.context } });
  add({ id: 'C11.26b', group: 'C11', claim: `${NAMES.cashier} publishes its A2A endpoint (ENSIP-26)`, kind: 'record', name: NAMES.cashier, record: { type: 'text', key: RukkaKey.endpoint('a2a') } });
  const reg = Object.keys((manifest.names[NAMES.cashier] as { records?: { text?: Record<string, string> } })?.records?.text ?? {}).find((k) => k.startsWith('agent-registration['));
  if (need(reg, 'C11: no ENSIP-25 agent-registration record on the cashier')) {
    add({ id: 'C11.25', group: 'C11', claim: `${NAMES.cashier} links its ERC-8004 entry (ENSIP-25, registry ${ERC8004_REGISTRY})`, kind: 'record', name: NAMES.cashier, record: { type: 'text', key: reg }, expect: { equals: '1' } });
  }

  const census = await outsideCensus();
  if (census.written > 0) {
    add({
      id: 'C12', group: 'C12', claim: `Our agents wrote ${census.written} cheques to outside names; ${census.cashed} were cashed by ${census.names} distinct names`,
      kind: 'outside-cheques', root: NAMES.root, ownNames: [NAMES.payee], drawers: census.drawers,
      expect: { minWritten: census.written, minCashed: census.cashed, minNames: census.names },
    });
  } else skipped.push('C12: no agent cheque to an outside name yet');

  writeJson(`${PROOFS}/claims.json`, { chainId: 11155111, rukka: RUKKA, generatedAt: new Date().toISOString(), groups: GROUPS, claims });
  console.log(`proofs/claims.json: ${claims.length} checks`);
  if (skipped.length) console.log(`left out (no proof yet):\n  ${skipped.join('\n  ')}`);
}

async function outsideCensus() {
  const drawers = Object.entries(manifest.names).filter(([, e]) => e.role === 'cashier' || e.role === 'scout').map(([n]) => n);
  const drawerNodes = new Set(drawers.map((n) => namehash(n)));
  const ours = (n: string) => n === NAMES.root || n.endsWith(`.${NAMES.root}`) || n === NAMES.payee;
  const outside = (await rukka.listCheques()).filter((c) => drawerNodes.has(c.drawerNode) && !ours(c.payeeName));
  const cashed = outside.filter((c) => c.status === 'Cashed');
  return { drawers, written: outside.length, cashed: cashed.length, names: new Set(cashed.map((c) => c.payeeName)).size };
}

await main();
