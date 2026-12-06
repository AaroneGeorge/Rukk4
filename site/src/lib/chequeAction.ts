import { useQueryClient } from '@tanstack/react-query';
import { useWriteContract } from 'wagmi';
import { rukkaAbi } from '@sdk/index';
import { publicClient } from '../chain/clients';
import { useRukka } from '../chain/hooks';
import { useWallet } from '../components/Wallet';
import type { useTxRunner } from './tx';

type Runner = ReturnType<typeof useTxRunner>;

/** Simulates cash, stop or reclaim (so a refusal is decoded before the wallet opens), then sends it and refreshes the ledger. */
export function useChequeAction(tx: Runner) {
  const rukka = useRukka().data;
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const { writeContractAsync } = useWriteContract();
  const after = () => queryClient.invalidateQueries({ predicate: (q) => ['cheque', 'cheques', 'quote', 'chequeTxs'].includes(String(q.queryKey[0])) });

  return (label: string, functionName: 'cash' | 'stop' | 'reclaim', args: readonly [bigint] | readonly [bigint, bigint]) =>
    tx.run(
      label,
      async () => {
        const { request } = await publicClient.simulateContract({
          account: wallet.address!,
          address: rukka!.address,
          abi: rukkaAbi,
          functionName,
          args: args as never,
        });
        return writeContractAsync(request as never);
      },
      after,
    );
}
