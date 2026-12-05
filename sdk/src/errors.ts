import { decodeErrorResult, toFunctionSelector, type Abi, type Hex } from 'viem';
import { formatAbiItem } from 'viem/utils';
import { libraryErrorsAbi, permissionedResolverAbi, rukkaAbi, universalResolverAbi } from './abi';

export const knownErrorsAbi = [
  ...rukkaAbi.filter((x) => x.type === 'error'),
  ...permissionedResolverAbi.filter((x) => x.type === 'error'),
  ...universalResolverAbi.filter((x) => x.type === 'error'),
  ...libraryErrorsAbi,
] as Abi;

export type DecodedError = { name: string; args: readonly unknown[]; selector: Hex; data: Hex };

const selectors = new Map<string, string>(
  knownErrorsAbi.filter((x) => x.type === 'error').map((x) => [toFunctionSelector(formatAbiItem(x)).toLowerCase(), x.name]),
);

/** Name of a 4-byte error selector, e.g. `quoteCash`'s `refusal`. Zero selector means "would pay". */
export function errorNameOf(selector: Hex): string | null {
  if (/^0x0{8}$/.test(selector)) return null;
  return selectors.get(selector.toLowerCase()) ?? `unknown(${selector})`;
}

export function decodeRevertData(data: Hex): DecodedError | null {
  if (!data || data.length < 10) return null;
  try {
    const d = decodeErrorResult({ abi: knownErrorsAbi, data });
    return { name: d.errorName, args: d.args ?? [], selector: data.slice(0, 10) as Hex, data };
  } catch {
    return { name: `unknown(${data.slice(0, 10)})`, args: [], selector: data.slice(0, 10) as Hex, data };
  }
}

/** Walks the `cause` chain by shape, not `instanceof`, so errors from another copy of viem decode too. */
function revertDataOf(err: unknown): Hex | undefined {
  const isHex = (v: unknown): v is Hex => typeof v === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(v);
  for (let e = err as Record<string, unknown> | undefined, depth = 0; e && depth < 20; e = e.cause as never, depth++) {
    if (isHex(e.raw)) return e.raw;
    if (isHex(e.data)) return e.data;
    const nested = e.data as Record<string, unknown> | undefined;
    if (nested && typeof nested === 'object' && isHex(nested.data)) return nested.data;
  }
  return undefined;
}

/**
 * Decodes the custom error behind a failed call or simulation (viem error, RPC error or raw revert data).
 * A Universal Resolver `ResolverError(bytes)` is unwrapped to the resolver's own error.
 */
export function decodeRukkaError(err: unknown): DecodedError | null {
  const data = typeof err === 'string' ? (err as Hex) : revertDataOf(err);
  if (!data) return null;
  const d = decodeRevertData(data);
  if (d?.name === 'ResolverError' && typeof d.args[0] === 'string') return decodeRevertData(d.args[0] as Hex) ?? d;
  return d;
}

export function formatDecodedError(d: DecodedError): string {
  const args = d.args.map((a) => (typeof a === 'bigint' ? a.toString() : String(a))).join(', ');
  return `${d.name}(${args})`;
}
