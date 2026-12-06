import { decodeEventLog, keccak256, type Hex } from 'viem';
import { accountsKey, ERC8004_REGISTRY, findResolver, keyResource, ResolverRole, RukkaKey } from '../sdk/src';
import { agentNames, loadExhibits, manifest, NAMES, PROOFS, pub, RUKKA, rukka, writeJson } from './lib';

type Claim = { id: string; group: string; claim: string; kind: string; [k: string]: unknown };

export const GROUPS: Record<string, string> = {
  C0: 'The contract is verified with an exact match, its verified source is the source in this repo, and its code has not changed',
  C1: 'No function takes a payee address',
  C2: 'The contract reads ENS itself when a cheque is cashed',
  C3: 'Only an account the name lists with signed consent can cash (ENSIP-28, verified on-chain)',
  C4: "Money goes to the name's address record on the day of cashing; an uncashed cheque follows the name",
  C5: "The coin is the name's ENSIP-31 preference; the caller's index is validated",
  C6: 'The drawer can stop a cheque before its date, never after',
  C7: "Each agent's policy is on its name; the contract checks the hash and enforces the caps",
  C8: 'An agent cannot rewrite its policy: ENS refuses its key; it holds the role for its rukka.status record',
  C9: 'Agent keys are granted one shared record on the parent name (EAC)',
  C10: 'The fleet is a subtree; agents are spawned and pruned',
  C11: 'Agents publish ENSIP-25/26/28/31 records, and the site finds the contract through ENS',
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

  add({ id: 'C0.1', group: 'C0', claim: 'Sourcify exact match; every verified source file is identical to contracts/src/', kind: 'sourcify', address: '$rukka' });
  const code = await pub.getCode({ address: RUKKA });
  add({ id: 'C0.2', group: 'C0', claim: 'The runtime code hash is the one recorded here', kind: 'code', address: '$rukka', expect: { keccak: keccak256(code!) } });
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
    const r = await pub.getTransactionReceipt({ hash: ex!.txs.follow_cash as Hex });
    const log = r.logs.find((l) => l.address.toLowerCase() === RUKKA.toLowerCase())!;
    const { payTo, prefIndex, tokenPaid } = decodeEventLog({ abi: rukka.abi, data: log.data, topics: log.topics, eventName: 'ChequeCashed' }).args;
    const payeeResolver = await findResolver(pub, NAMES.payee);
    const preference = (await rukka.inspect(NAMES.payee)).preference;
    add({ id: 'C4.2', group: 'C4', claim: 'The "follows the name" cheque was written before the record changed', kind: 'tx', tx: ex!.txs.follow_write, expect: { to: '$rukka', events: [{ name: 'ChequeWritten', address: '$rukka', args: { id: ex!.cheques.follow } }] } });
    add({
      id: 'C4.3', group: 'C4', claim: `${NAMES.payee} changed its address record and its coin preference on its own resolver`, kind: 'tx', tx: ex!.txs.follow_records,
      expect: {
        to: payeeResolver, from: manifest.accounts.PAYEE_OWNER,
        events: [
          { name: 'AddressUpdated', address: payeeResolver, args: { coinType: '60', addressBytes: payTo.toLowerCase() } },
          { name: 'DataUpdated', address: payeeResolver, args: { key: RukkaKey.preference, value: preference } },
        ],
      },
    });
    add({ id: 'C4.4', group: 'C4', claim: 'The same cheque then paid the new address', kind: 'cash', tx: ex!.txs.follow_cash });
    add({
      id: 'C4.5', group: 'C4', claim: `Cheque ${ex!.cheques.follow} was cashed to the new address ${payTo}`, kind: 'tx', tx: ex!.txs.follow_cash,
      expect: { to: '$rukka', events: [{ name: 'ChequeCashed', address: '$rukka', args: { id: ex!.cheques.follow, payTo } }] },
    });
    add({ id: 'C5.1', group: 'C5', claim: `${NAMES.payee}'s payment-preference today is the record written in C4.3`, kind: 'record', name: NAMES.payee, record: { type: 'data', key: RukkaKey.preference }, expect: { equals: preference } });
    add({
      id: 'C5.2', group: 'C5', claim: `Paid in the earliest payable entry of the name's payment-preference (index ${prefIndex})`, kind: 'tx', tx: ex!.txs.follow_cash,
      expect: { events: [{ name: 'ChequeCashed', address: '$rukka', args: { prefIndex: prefIndex.toString(), tokenPaid } }] },
    });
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
    add({
      id: 'C8.1', group: 'C8', claim: "The cashier's key was refused when it wrote rukka.policy on its own name", kind: 'tx', tx: proofs.policyWriteRefused!.tx, expect: {
        status: 'reverted', from: manifest.accounts.CASHIER, to: manifest.names[NAMES.cashier]?.resolver,
        call: { function: 'function setData(bytes name, string key, bytes value)', args: [`dns:${NAMES.cashier}`, RukkaKey.policy] },
      },
    });
  }
  if (need(proofs.statusWriteAllowed?.tx, 'C8: no status-write tx in the manifest')) {
    add({
      id: 'C8.2', group: 'C8', claim: 'The cashier key wrote its delegated record, rukka.status', kind: 'tx', tx: proofs.statusWriteAllowed!.tx,
      expect: { from: manifest.accounts.CASHIER, events: [{ name: 'TextUpdated', address: manifest.names[NAMES.cashier]?.resolver, args: { key: RukkaKey.status } }] },
    });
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
  const txClaim = (id: string, group: string, key: string, claim: string, expect: Record<string, unknown>) => {
    if (need(txs[key]?.status === 'success' ? txs[key] : undefined, `${group}: no ${key} tx in the manifest`)) {
      add({ id, group, claim, kind: 'tx', tx: txs[key]!.hash, expect });
    }
  };
  const rootResolver = await findResolver(pub, NAMES.root);
  const board = keyResource(RukkaKey.board).toString();
  const grant = (account: string) => ({ to: rootResolver, events: [{ name: 'EACRolesChanged', address: rootResolver, args: { resource: board, account, newRoleBitmap: ResolverRole.SET_TEXT.toString() } }] });
  txClaim('C9.1', 'C9', 'grant-cashier-board', `${NAMES.root}'s resolver grants the cashier key the shared rukka.board record`, grant(manifest.accounts.CASHIER!));
  txClaim('C9.2', 'C9', 'grant-scout-1-board', `${NAMES.root}'s resolver grants scout-1's key the same record`, grant(manifest.accounts.SCOUT_1!));
  if (need(rootResolver, 'C9: root has no resolver')) {
    const hasRoles = 'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)';
    for (const k of ['CASHIER', 'SCOUT_1'] as const) {
      add({ id: `C9.${k.toLowerCase()}`, group: 'C9', claim: `${k.toLowerCase().replace('_', '-')} holds the rukka.board role on ${NAMES.root} today`, kind: 'call', address: rootResolver, function: hasRoles, args: [board, ResolverRole.SET_TEXT.toString(), manifest.accounts[k]], expect: { equals: true } });
    }
  }
  const userRegistry = (manifest as unknown as { registries: { user: string } }).registries.user;
  txClaim('C10.1', 'C10', 'prune-scout-4-unregister', 'scout-4 was pruned: its label unregistered from our UserRegistry', { to: userRegistry, events: [{ name: 'LabelUnregistered', address: userRegistry, args: { tokenId: 'label:scout-4' } }] });
  txClaim('C10.2', 'C10', 'prune-scout-4-revoke-status', "scout-4's key lost its rukka.status role on prune", {
    events: [{ name: 'EACRolesChanged', args: { resource: keyResource(RukkaKey.status).toString(), account: manifest.accounts.SCOUT_4, newRoleBitmap: '0' } }],
  });
  txClaim('C10.3', 'C10', 'subname-scout-4', 'scout-4 was spawned again under the root name', { to: userRegistry, events: [{ name: 'LabelRegistered', address: userRegistry, args: { label: 'scout-4', tokenId: 'label:scout-4' } }] });

  add({ id: 'C11.chequebook', group: 'C11', claim: `${NAMES.root} publishes the contract address in rukka.chequebook`, kind: 'record', name: NAMES.root, record: { type: 'text', key: RukkaKey.chequebook }, expect: { equals: '$rukka' } });
  for (const { name } of agentNames()) {
    const label = name.split('.')[0];
    add({ id: `C11.${label}.28`, group: 'C11', claim: `${name} lists its accounts (ENSIP-28)`, kind: 'record', name, record: { type: 'data', key: accountsKey() } });
    add({ id: `C11.${label}.31`, group: 'C11', claim: `${name} publishes a payment preference (ENSIP-31)`, kind: 'record', name, record: { type: 'data', key: RukkaKey.preference } });
    add({ id: `C11.${label}.26a`, group: 'C11', claim: `${name} says what it does in agent-context (ENSIP-26)`, kind: 'record', name, record: { type: 'text', key: RukkaKey.context } });
    add({ id: `C11.${label}.26b`, group: 'C11', claim: `${name} publishes its A2A endpoint (ENSIP-26)`, kind: 'record', name, record: { type: 'text', key: RukkaKey.endpoint('a2a') } });
    const reg = Object.keys((manifest.names[name] as { records?: { text?: Record<string, string> } })?.records?.text ?? {}).find((k) => k.startsWith('agent-registration['));
    const agentId = reg?.match(/\]\[(\d+)\]$/)?.[1];
    const key = (manifest as unknown as { names: Record<string, { key?: string }> }).names[name]?.key;
    if (need(agentId, `C11: no ENSIP-25 agent-registration record on ${name}`)) {
      add({
        id: `C11.${label}.25`, group: 'C11', claim: `${name} and ERC-8004 entry #${agentId} name each other (ENSIP-25, registry ${ERC8004_REGISTRY})`,
        kind: 'ensip25', name, registry: ERC8004_REGISTRY, agentId, expect: { owner: key ? manifest.accounts[key] : undefined },
      });
    }
  }

  writeJson(`${PROOFS}/claims.json`, { chainId: 11155111, rukka: RUKKA, generatedAt: new Date().toISOString(), groups: GROUPS, claims });
  console.log(`proofs/claims.json: ${claims.length} checks`);
  if (skipped.length) console.log(`left out (no proof yet):\n  ${skipped.join('\n  ')}`);
}

await main();
