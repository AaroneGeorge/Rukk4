import {
  getContract,
  parseEventLogs,
  type Account,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from 'viem';
import { rukkaAbi } from './abi';
import { consentStatusName, type ConsentStatusCode } from './consent';
import { dnsDecode, dnsEncode } from './dns';
import { decodeRukkaError, errorNameOf, type DecodedError } from './errors';
import { NO_PREFERENCE } from './preference';

export const ChequeStatus = ['None', 'Open', 'Cashed', 'Stopped', 'Reclaimed'] as const;
export type ChequeStatusName = (typeof ChequeStatus)[number];

export type Cheque = {
  id: bigint;
  writer: Address;
  funder: Address;
  payableFrom: bigint;
  staleAfter: bigint;
  status: ChequeStatusName;
  token: Address;
  amount: bigint;
  drawerNode: Hex;
  policyHash: Hex;
  memoHash: Hex;
  payee: Hex;
  payeeName: string;
};

export type WriteArgs = {
  payee: string;
  token: Address;
  amount: bigint;
  payableFrom: bigint;
  staleAfter: bigint;
  memoHash: Hex;
};

export type WriteAsArgs = Omit<WriteArgs, 'token'> & { drawer: string; funder: Address; policyHash: Hex };

export type TxResult = { ok: true; hash: Hex } | { ok: false; error: DecodedError | null; cause: unknown };

type Wallet = WalletClient<Transport, Chain, Account>;

/** Typed client for the Rukka contract. Every name argument is a plain ENS name; DNS encoding happens here. */
export function createRukka({ address, publicClient, walletClient }: { address: Address; publicClient: PublicClient; walletClient?: Wallet }) {
  const contract = getContract({ address, abi: rukkaAbi, client: { public: publicClient } });

  function toCheque(id: bigint, c: Awaited<ReturnType<typeof contract.read.getCheque>>): Cheque {
    let payeeName = '';
    try {
      payeeName = dnsDecode(c.payee);
    } catch {
      payeeName = c.payee;
    }
    return { id, ...c, payableFrom: BigInt(c.payableFrom), staleAfter: BigInt(c.staleAfter), status: ChequeStatus[c.status] ?? 'None', payeeName };
  }

  async function send(functionName: string, args: readonly unknown[], gas?: bigint): Promise<TxResult> {
    if (!walletClient) throw new Error('createRukka: walletClient required for writes');
    try {
      const { request } = await publicClient.simulateContract({
        account: walletClient.account,
        address,
        abi: rukkaAbi,
        functionName: functionName as never,
        args: args as never,
      });
      const hash = await walletClient.writeContract({ ...(request as object), gas } as never);
      return { ok: true, hash };
    } catch (cause) {
      return { ok: false, error: decodeRukkaError(cause), cause };
    }
  }

  /** Sends without simulating, with a fixed gas limit, so a refused call is mined as a reverted transaction. */
  async function sendUnchecked(functionName: string, args: readonly unknown[], gas = 400_000n): Promise<Hex> {
    if (!walletClient) throw new Error('createRukka: walletClient required for writes');
    return walletClient.writeContract({ address, abi: rukkaAbi, functionName: functionName as never, args: args as never, gas } as never);
  }

  return {
    address,
    abi: rukkaAbi,
    contract,

    chequeCount: () => contract.read.chequeCount(),
    getCheque: async (id: bigint) => toCheque(id, await contract.read.getCheque([id])),
    async listCheques(from = 1n, to?: bigint): Promise<Cheque[]> {
      const last = to ?? (await contract.read.chequeCount());
      const ids: bigint[] = [];
      for (let i = from; i <= last; i++) ids.push(i);
      if (!ids.length) return [];
      const res = await publicClient.multicall({
        contracts: ids.map((id) => ({ address, abi: rukkaAbi, functionName: 'getCheque', args: [id] }) as const),
        allowFailure: false,
      });
      return res.map((c, i) => toCheque(ids[i]!, c));
    },

    async inspect(name: string) {
      const [readable, resolver, payTo, accounts, preference, policy] = await contract.read.inspect([dnsEncode(name)]);
      return { readable, resolver, payTo, accounts, preference, policy };
    },
    async consentOf(name: string, account: Address) {
      const [status, expiresAt] = await contract.read.consentOf([dnsEncode(name), account]);
      return { status: status as ConsentStatusCode, statusName: consentStatusName[status] ?? 'INVALID', expiresAt };
    },
    async policyOf(drawer: string) {
      const [hash, p] = await contract.read.policyOf([dnsEncode(drawer)]);
      return { hash, policy: p };
    },
    async quoteCash(id: bigint, casher: Address) {
      const [refusal, payTo, tokenOut, prefIndex] = await contract.read.quoteCash([id, casher]);
      return { refusal, refusalName: errorNameOf(refusal), payTo, tokenOut, prefIndex };
    },
    floatOf: (drawerNode: Hex, funder: Address, token: Address) => contract.read.floatOf([drawerNode, funder, token]),
    till: (token: Address) => contract.read.till([token]),

    write: (a: WriteArgs) => send('write', [dnsEncode(a.payee), a.token, a.amount, a.payableFrom, a.staleAfter, a.memoHash]),
    writeAs: (a: WriteAsArgs) =>
      send('writeAs', [dnsEncode(a.drawer), a.funder, a.policyHash, dnsEncode(a.payee), a.amount, a.payableFrom, a.staleAfter, a.memoHash]),
    cash: (id: bigint, prefIndex: bigint = NO_PREFERENCE) => send('cash', [id, prefIndex]),
    stop: (id: bigint) => send('stop', [id]),
    reclaim: (id: bigint) => send('reclaim', [id]),
    fund: (drawer: string, token: Address, amount: bigint) => send('fund', [dnsEncode(drawer), token, amount]),
    defund: (drawer: string, token: Address, amount: bigint) => send('defund', [dnsEncode(drawer), token, amount]),
    stockTill: (token: Address, amount: bigint) => send('stockTill', [token, amount]),
    sendUnchecked,

    /** Cheque id from a write receipt's ChequeWritten log. */
    async chequeIdFromTx(hash: Hex): Promise<bigint | null> {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const [mine] = parseEventLogs({ abi: rukkaAbi, eventName: 'ChequeWritten', logs: receipt.logs.filter((l) => l.address.toLowerCase() === address.toLowerCase()) });
      return mine?.args.id ?? null;
    },
  };
}

export type RukkaClient = ReturnType<typeof createRukka>;
