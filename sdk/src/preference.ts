import { bytesToHex, concat, getAddress, hexToBigInt, hexToBytes, numberToHex, size, type Address, type Hex } from 'viem';

export const CHAIN_TYPE_EIP155 = 0;
export const SEPOLIA_CHAIN_ID = 11155111n;
export const NO_PREFERENCE = (1n << 256n) - 1n;

/** One ERC-7930 v1 interoperable address. Empty `address` means the chain's native asset. */
export type InteropAddress = {
  chainType: number;
  chainRef: Hex;
  address: Hex;
};

export type Eip155Entry = InteropAddress & { chainId: bigint };

export class InteropAddressError extends Error {
  constructor(reason: string) {
    super(`ERC-7930: ${reason}`);
    this.name = 'InteropAddressError';
  }
}

function minimalBigEndian(n: bigint): Hex {
  if (n === 0n) return '0x';
  const hex = n.toString(16);
  return `0x${hex.length % 2 ? '0' : ''}${hex}`;
}

export function encodeInteropAddress(a: InteropAddress): Hex {
  const refLen = size(a.chainRef);
  const addrLen = size(a.address);
  if (refLen > 255 || addrLen > 255) throw new InteropAddressError('field longer than 255 bytes');
  return concat([
    '0x0001',
    numberToHex(a.chainType, { size: 2 }),
    numberToHex(refLen, { size: 1 }),
    a.chainRef,
    numberToHex(addrLen, { size: 1 }),
    a.address,
  ]);
}

/** ERC-7930 for an EVM address (or the native asset when `address` is omitted) on an eip155 chain. */
export function eip155Interop(chainId: bigint | number, address?: Address): Hex {
  return encodeInteropAddress({
    chainType: CHAIN_TYPE_EIP155,
    chainRef: minimalBigEndian(BigInt(chainId)),
    address: address ? (address.toLowerCase() as Hex) : '0x',
  });
}

function readOne(b: Uint8Array, at: number): { entry: InteropAddress; next: number } {
  if (at + 6 > b.length) throw new InteropAddressError(`truncated header at byte ${at}`);
  if (b[at] !== 0x00 || b[at + 1] !== 0x01) throw new InteropAddressError(`unknown version at byte ${at}`);
  const chainType = (b[at + 2]! << 8) | b[at + 3]!;
  const refLen = b[at + 4]!;
  const refEnd = at + 5 + refLen;
  if (refEnd + 1 > b.length) throw new InteropAddressError(`truncated chain reference at byte ${at}`);
  const addrLen = b[refEnd]!;
  const end = refEnd + 1 + addrLen;
  if (end > b.length) throw new InteropAddressError(`truncated address at byte ${at}`);
  return {
    entry: {
      chainType,
      chainRef: bytesToHex(b.subarray(at + 5, refEnd)),
      address: bytesToHex(b.subarray(refEnd + 1, end)),
    },
    next: end,
  };
}

export function decodeInteropAddress(hex: Hex): InteropAddress {
  const b = hexToBytes(hex);
  const { entry, next } = readOne(b, 0);
  if (next !== b.length) throw new InteropAddressError('trailing bytes');
  return entry;
}

/** ENSIP-31: a record is the concatenation of ERC-7930 entries. One malformed entry voids the record (returns null). */
export function parsePreference(record: Hex): InteropAddress[] | null {
  const b = hexToBytes(record);
  const out: InteropAddress[] = [];
  try {
    for (let at = 0; at < b.length; ) {
      const { entry, next } = readOne(b, at);
      out.push(entry);
      at = next;
    }
  } catch {
    return null;
  }
  return out;
}

export function encodePreference(entries: InteropAddress[]): Hex {
  return entries.length ? concat(entries.map(encodeInteropAddress)) : '0x';
}

export function asEip155(e: InteropAddress): Eip155Entry | null {
  if (e.chainType !== CHAIN_TYPE_EIP155 || e.chainRef === '0x') return null;
  return { ...e, chainId: hexToBigInt(e.chainRef) };
}

export type PayableContext = {
  chainId?: bigint;
  chequeToken: Address;
  amount: bigint;
  tender: readonly Address[];
  till: (token: Address) => bigint;
};

/** Token the entry would pay in, under the contract's rule (2.1 "Coin"), or null when the entry is not payable. */
export function payableToken(e: InteropAddress, ctx: PayableContext): Address | null {
  const evm = asEip155(e);
  if (!evm || evm.chainId !== (ctx.chainId ?? SEPOLIA_CHAIN_ID) || size(evm.address) !== 20) return null;
  const token = getAddress(evm.address);
  const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();
  if (same(token, ctx.chequeToken)) return token;
  const isTender = (t: Address) => ctx.tender.some((x) => same(x, t));
  if (isTender(token) && isTender(ctx.chequeToken) && ctx.till(token) >= ctx.amount) return token;
  return null;
}

export type PreferencePick =
  | { kind: 'none'; prefIndex: bigint; tokenOut: Address; reason: 'absent' | 'malformed' | 'no-payable-entry' }
  | { kind: 'entry'; prefIndex: bigint; tokenOut: Address; entries: InteropAddress[] };

/** The prefIndex `cash` must be called with: the earliest payable entry, else NO_PREFERENCE. */
export function pickPreference(record: Hex | undefined, ctx: PayableContext): PreferencePick {
  if (!record || record === '0x') return { kind: 'none', prefIndex: NO_PREFERENCE, tokenOut: ctx.chequeToken, reason: 'absent' };
  const entries = parsePreference(record);
  if (!entries) return { kind: 'none', prefIndex: NO_PREFERENCE, tokenOut: ctx.chequeToken, reason: 'malformed' };
  for (let i = 0; i < entries.length; i++) {
    const token = payableToken(entries[i]!, ctx);
    if (token) return { kind: 'entry', prefIndex: BigInt(i), tokenOut: token, entries };
  }
  return { kind: 'none', prefIndex: NO_PREFERENCE, tokenOut: ctx.chequeToken, reason: 'no-payable-entry' };
}

export function describeInterop(e: InteropAddress): string {
  const evm = asEip155(e);
  if (!evm) return `chainType ${e.chainType} ref ${e.chainRef} ${e.address === '0x' ? 'native' : e.address}`;
  const target = e.address === '0x' ? 'native' : size(e.address) === 20 ? getAddress(e.address) : e.address;
  return `eip155:${evm.chainId} ${target}`;
}
