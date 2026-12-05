import { useQuery } from '@tanstack/react-query';
import { erc20Abi, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import {
  chequebookOf,
  NO_PREFERENCE,
  pickPreference,
  createRukka,
  dnsEncode,
  readText,
  rukkaAbi,
  type Cheque,
  type ConsentStatusCode,
  type RukkaClient,
} from '@sdk/index';
import { ROOT_NAME } from '../config';
import { DEPLOY_BLOCK, DEPLOYED_AT } from '../repoData';
import { publicClient } from './clients';

const tenderAbi = parseAbi(['function tender() view returns (address[])']);

/** Public nodes sometimes hang; a read that takes longer than this fails into a "retry" state instead of spinning. */
function within<T>(ms: number, what: string, p: Promise<T>): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} s`)), ms))]);
}

export function useRukka() {
  return useQuery({
    queryKey: ['chequebook', ROOT_NAME],
    queryFn: async (): Promise<RukkaClient> => {
      const address = (await within(15_000, `Reading ${ROOT_NAME}`, chequebookOf(publicClient, ROOT_NAME))) ?? (import.meta.env.DEV ? DEPLOYED_AT : null);
      if (!address) throw new Error(`${ROOT_NAME} has no rukka.chequebook record on Sepolia yet.`);
      return createRukka({ address, publicClient });
    },
    staleTime: Infinity,
    retry: 2,
  });
}

export type Token = { address: Address; symbol: string; decimals: number };

export function useTender() {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['tender', rukka?.address],
    enabled: !!rukka,
    queryFn: async (): Promise<Token[]> => {
      const list = await publicClient.readContract({ address: rukka!.address, abi: tenderAbi, functionName: 'tender' });
      return Promise.all(
        list.map(async (address) => {
          const [symbol, decimals] = await Promise.all([
            publicClient.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
            publicClient.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
          ]);
          return { address, symbol, decimals };
        }),
      );
    },
    staleTime: Infinity,
  });
}

export function useTokenSymbol() {
  const tender = useTender().data;
  return (a: Address) => tender?.find((t) => t.address.toLowerCase() === a.toLowerCase())?.symbol ?? 'token';
}

export function useCheques() {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['cheques', rukka?.address],
    enabled: !!rukka,
    queryFn: () => within(20_000, 'Reading the ledger', rukka!.listCheques()),
    refetchInterval: 30_000,
    retry: 2,
  });
}

export function useCheque(id: bigint | null) {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['cheque', rukka?.address, id?.toString()],
    enabled: !!rukka && id !== null,
    queryFn: async (): Promise<Cheque | null> => {
      const c = await within(15_000, 'Reading the cheque', rukka!.getCheque(id!));
      return c.status === 'None' ? null : c;
    },
    refetchInterval: 20_000,
  });
}

export type Inspection = Awaited<ReturnType<RukkaClient['inspect']>> & {
  consents: { account: Address; status: ConsentStatusCode; statusName: string; expiresAt: bigint }[];
};

export function useInspect(name: string | null) {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['inspect', rukka?.address, name],
    enabled: !!rukka && !!name,
    queryFn: async (): Promise<Inspection> => {
      const view = await within(20_000, 'The contract read', rukka!.inspect(name!));
      const consents = await Promise.all(view.accounts.map(async (account) => ({ account, ...(await rukka!.consentOf(name!, account)) })));
      return { ...view, consents };
    },
    staleTime: 15_000,
    retry: 1,
  });
}

export function useQuote(id: bigint | null, casher: Address | undefined) {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['quote', rukka?.address, id?.toString(), casher],
    enabled: !!rukka && id !== null,
    queryFn: () => rukka!.quoteCash(id!, casher ?? zeroAddress),
    refetchInterval: 20_000,
  });
}

export function usePolicy(name: string) {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['policy', rukka?.address, name],
    enabled: !!rukka,
    queryFn: async () => {
      const [hash, p] = await publicClient.readContract({ address: rukka!.address, abi: rukkaAbi, functionName: 'policyOf', args: [dnsEncode(name)] });
      return { hash, policy: p };
    },
    retry: 0,
  });
}

export function useTexts(name: string, keys: string[]) {
  return useQuery({
    queryKey: ['texts', name, keys.join('|')],
    queryFn: async () => Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await readText(publicClient, name, k)] as const))),
    staleTime: 60_000,
  });
}

export function useTills() {
  const rukka = useRukka().data;
  const tender = useTender().data;
  return useQuery({
    queryKey: ['tills', rukka?.address, tender?.length],
    enabled: !!rukka && !!tender,
    queryFn: async () => new Map(await Promise.all(tender!.map(async (t) => [t.address.toLowerCase(), await rukka!.till(t.address)] as const))),
    staleTime: 30_000,
  });
}

export type ChequeTxs = { written?: Hex; cashed?: Hex; stopped?: Hex; reclaimed?: Hex; paidTo?: Address; tokenPaid?: Address; casher?: Address };

const LOG_WINDOW = 49_000n;

export function useChequeTxs(id: bigint | null) {
  const rukka = useRukka().data;
  return useQuery({
    queryKey: ['chequeTxs', rukka?.address, id?.toString()],
    enabled: !!rukka && id !== null,
    queryFn: async (): Promise<ChequeTxs> => {
      const latest = await within(10_000, 'Reading the block number', publicClient.getBlockNumber());
      const floor = latest > LOG_WINDOW ? latest - LOG_WINDOW : 0n;
      const fromBlock = DEPLOY_BLOCK && DEPLOY_BLOCK > floor ? DEPLOY_BLOCK : floor;
      const logs = await within(
        15_000,
        'Searching the logs',
        publicClient.getContractEvents({ address: rukka!.address, abi: rukkaAbi, args: { id: id! }, fromBlock, toBlock: latest }),
      );
      const out: ChequeTxs = {};
      for (const l of logs) {
        if (l.eventName === 'ChequeWritten') out.written = l.transactionHash;
        if (l.eventName === 'ChequeCashed') Object.assign(out, { cashed: l.transactionHash, paidTo: l.args.payTo, tokenPaid: l.args.tokenPaid, casher: l.args.casher });
        if (l.eventName === 'ChequeStopped') out.stopped = l.transactionHash;
        if (l.eventName === 'ChequeReclaimed') out.reclaimed = l.transactionHash;
      }
      return out;
    },
    staleTime: 20_000,
    retry: 2,
  });
}

/** The prefIndex `cash` needs for this cheque: the contract's own quote for a listed account, else the same rule applied in the browser. */
export function usePrefIndex(c: Cheque): bigint {
  const view = useInspect(c.payeeName).data;
  const valid = view?.consents.find((x) => x.statusName === 'VALID')?.account;
  const quote = useQuote(valid ? c.id : null, valid).data;
  const tender = useTender().data;
  const tills = useTills().data;
  if (quote?.refusalName === null) return quote.prefIndex;
  if (!view || !tender) return NO_PREFERENCE;
  return pickPreference(view.preference, {
    chequeToken: c.token,
    amount: c.amount,
    tender: tender.map((t) => t.address),
    till: (t) => tills?.get(t.toLowerCase()) ?? 0n,
  }).prefIndex;
}
