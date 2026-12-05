import { useState } from 'react';
import { toast } from 'sonner';
import type { Hex, TransactionReceipt } from 'viem';
import { decodeRukkaError, formatDecodedError } from '@sdk/index';
import { publicClient } from '../chain/clients';
import { plainReason } from './reasons';

export type Refusal = { name: string; plain: string; raw: string };

export function refusalOf(err: unknown): Refusal | null {
  const d = decodeRukkaError(err);
  if (!d) return null;
  return { name: d.name, plain: plainReason(d), raw: formatDecodedError(d) };
}

function walletMessage(err: unknown): string {
  const e = err as { shortMessage?: string; message?: string; name?: string };
  if (e?.name === 'UserRejectedRequestError' || /reject|denied/i.test(e?.shortMessage ?? e?.message ?? '')) return 'You declined in the wallet.';
  return (e?.shortMessage ?? e?.message ?? String(err)).split('\n')[0]!;
}

export type Step = { busy: string | null; refusal: Refusal | null };

/** Runs one wallet transaction: simulate (decoded refusal), send, wait. */
export function useTxRunner() {
  const [state, setState] = useState<Step>({ busy: null, refusal: null });

  async function run(label: string, send: () => Promise<Hex>, onMined?: (r: TransactionReceipt) => void | Promise<void>) {
    setState({ busy: label, refusal: null });
    try {
      const hash = await send();
      const t = toast.loading(`${label}: waiting for Sepolia`, { description: hash });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      toast.dismiss(t);
      if (receipt.status !== 'success') {
        toast.error(`${label}: the transaction reverted`, { description: hash });
      } else {
        toast.success(`${label}: done`, { description: hash });
        await onMined?.(receipt);
      }
      setState({ busy: null, refusal: null });
      return receipt;
    } catch (err) {
      const refusal = refusalOf(err);
      if (refusal) {
        setState({ busy: null, refusal });
        toast.error(`Refused: ${refusal.name}`, { description: refusal.plain });
      } else {
        setState({ busy: null, refusal: null });
        toast.error(`${label} did not go through`, { description: walletMessage(err) });
      }
      return null;
    }
  }

  return { ...state, run, clear: () => setState({ busy: null, refusal: null }) };
}
