import type { Address } from 'viem';
import { SOURCIFY, CHAIN_ID } from '../config';

type AbiInput = { name: string; type: string };
type AbiItem = { type: string; name?: string; inputs?: AbiInput[] };

const MONEY_PATH = ['write', 'writeAs', 'cash'];
const NOT_A_PAYEE = ['token', 'funder'];

/** Reads the ABI Sourcify verified for the chequebook and lists every address input of write, writeAs and cash. */
export async function payeeAddressInputs(rukka: Address): Promise<{ checked: string[]; payeeInputs: string[]; otherInputs: string[] }> {
  const r = await fetch(`${SOURCIFY}/v2/contract/${CHAIN_ID}/${rukka}?fields=abi`, { signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`Sourcify answered ${r.status}`);
  const { abi } = (await r.json()) as { abi: AbiItem[] };
  const fns = abi.filter((x) => x.type === 'function' && MONEY_PATH.includes(x.name ?? ''));
  const addressInputs = fns.flatMap((f) => (f.inputs ?? []).filter((i) => i.type === 'address').map((i) => `${f.name}.${i.name}`));
  return {
    checked: fns.map((f) => f.name!),
    payeeInputs: addressInputs.filter((n) => !NOT_A_PAYEE.includes(n.split('.')[1]!)),
    otherInputs: addressInputs,
  };
}
