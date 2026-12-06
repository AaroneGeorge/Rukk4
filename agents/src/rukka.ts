import { BaseError, ContractFunctionRevertedError, keccak256, parseEventLogs, type Address, type Hex } from 'viem';
import { rukkaAbi } from '../../sdk/src/abi.ts';
import { consentStatusName } from '../../sdk/src/consent.ts';
import { pickPreference } from '../../sdk/src/preference.ts';
import { dnsEncode } from '../../sdk/src/dns.ts';
import { locked, pub, type Wallet } from './chain.ts';
import { config } from './config.ts';
import { addr, data, text } from './ens.ts';

export const STATUS = ['None', 'Open', 'Cashed', 'Stopped', 'Reclaimed'] as const;

let resolved: { address: Address; at: number } | undefined;

/** The contract address: env, else the `rukka.chequebook` text on the root name (re-read every 10 minutes). */
export async function rukkaAddress(): Promise<Address> {
  if (config.rukka) return config.rukka;
  if (resolved && Date.now() - resolved.at < 600_000) return resolved.address;
  const t = await text(config.rootName, 'rukka.chequebook');
  if (!/^0x[0-9a-fA-F]{40}$/.test(t)) throw new Error('contract address unknown: set RUKKA_ADDRESS or rukka.chequebook');
  resolved = { address: t as Address, at: Date.now() };
  return resolved.address;
}

let funder: Address | undefined = config.funder;

/** Whose float backs our agents' cheques: env, else the root name's address record (OWNER). */
async function funderAddress(): Promise<Address> {
  if (funder) return funder;
  const a = await addr(config.rootName);
  if (!a) throw new Error('funder unknown: set FUNDER_ADDRESS or the root name address');
  return (funder = a);
}

const read = async <T>(functionName: string, args: unknown[]): Promise<T> =>
  (await pub.readContract({ address: await rukkaAddress(), abi: rukkaAbi, functionName: functionName as never, args: args as never })) as T;

export async function consentOf(name: string, account: Address) {
  const [status, expiresAt] = await read<[number, bigint]>('consentOf', [dnsEncode(name), account]);
  return { status: consentStatusName[status] ?? 'INVALID', expiresAt };
}

export async function inspect(name: string) {
  const [readable, resolver, payTo, accounts, preference, policy] = await read<[boolean, Address, Address, Address[], Hex, Hex]>('inspect', [dnsEncode(name)]);
  return { readable, resolver, payTo, accounts, preference, policy };
}

export type Cheque = {
  writer: Address; funder: Address; payableFrom: bigint; staleAfter: bigint; status: number;
  token: Address; amount: bigint; drawerNode: Hex; policyHash: Hex; memoHash: Hex; payee: Hex;
};

export const getCheque = (id: bigint) => read<Cheque>('getCheque', [id]);

export const chequeCount = () => read<bigint>('chequeCount', []);

/** keccak256 of the drawer's `rukka.policy` record, the hash a cheque must present. */
export async function policyHash(drawer: string): Promise<Hex> {
  const record = await data(drawer, 'rukka.policy');
  if (record === '0x') throw new Error(`PolicyMissing on ${drawer}`);
  return keccak256(record);
}

/** A write makes several bounded ENS reads (1.1M to 1.5M gas seen); estimates can come in short of the inner read budgets. */
const WRITE_GAS = 3_000_000n;

export type WriteOrder = { drawer: string; payee: string; amount: bigint; payableFrom: bigint; staleAfter: bigint; memoHash: Hex };

async function writeAsCall(w: Wallet, o: WriteOrder) {
  const args = [dnsEncode(o.drawer), await funderAddress(), await policyHash(o.drawer), dnsEncode(o.payee), o.amount, o.payableFrom, o.staleAfter, o.memoHash] as const;
  return { account: w.account, address: await rukkaAddress(), abi: rukkaAbi, functionName: 'writeAs', args } as const;
}

/** Why the contract would refuse this cheque now (error name), or null if it would write it. */
export async function writeRefusal(w: Wallet, o: WriteOrder): Promise<string | null> {
  try {
    await pub.simulateContract(await writeAsCall(w, o));
    return null;
  } catch (e) {
    return revertName(e);
  }
}

export async function writeAs(w: Wallet, o: WriteOrder): Promise<{ id: bigint; tx: Hex }> {
  const call = await writeAsCall(w, o);
  return locked(w, async () => {
    const { request } = await pub.simulateContract(call);
    const tx = await w.writeContract({ ...request, gas: WRITE_GAS });
    const receipt = await pub.waitForTransactionReceipt({ hash: tx });
    const [written] = parseEventLogs({ abi: rukkaAbi, eventName: 'ChequeWritten', logs: receipt.logs });
    if (receipt.status !== 'success' || !written) throw new Error(`writeAs reverted in ${tx}`);
    return { id: written.args.id, tx };
  });
}

export async function stopCheque(w: Wallet, id: bigint): Promise<Hex> {
  const address = await rukkaAddress();
  return locked(w, async () => {
    const { request } = await pub.simulateContract({ account: w.account, address, abi: rukkaAbi, functionName: 'stop', args: [id] });
    const tx = await w.writeContract(request);
    await pub.waitForTransactionReceipt({ hash: tx });
    return tx;
  });
}

/** The custom error name of a reverted call, e.g. `OverDailyCap`, or the plain message. */
export function revertName(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError && r.data?.errorName) return r.data.errorName;
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}

/** The coin a cash would pay in for this preference record, under the contract's ENSIP-31 rule. */
export async function coinPick(preference: Hex, chequeToken: Address, amount: bigint) {
  const tender = await read<Address[]>('tender', []);
  const tills = new Map(await Promise.all(tender.map(async (t) => [t.toLowerCase(), await read<bigint>('till', [t])] as const)));
  return pickPreference(preference, { chequeToken, amount, tender, till: (t) => tills.get(t.toLowerCase()) ?? 0n });
}

export async function tenderTokens(): Promise<Address[]> {
  return read<Address[]>('tender', []);
}

/** The `prefIndex` a cash of this cheque must pass: the payee's earliest payable ENSIP-31 entry, as the contract picks it. */
export async function prefIndexFor(name: string, id: bigint): Promise<bigint> {
  const [view, c] = await Promise.all([inspect(name), getCheque(id)]);
  return (await coinPick(view.preference, c.token, c.amount)).prefIndex;
}
