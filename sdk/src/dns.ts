import { bytesToHex, concat, hexToBytes, keccak256, stringToBytes, toHex, type Hex } from 'viem';
import { normalize } from 'viem/ens';

export class NameMalformedError extends Error {
  constructor(reason: string) {
    super(`NameMalformed: ${reason}`);
    this.name = 'NameMalformedError';
  }
}

const MAX_DNS_LENGTH = 255;

/** DNS wire format (RFC 1035) of an ENS name, as ENSv2 setters and the Universal Resolver take it. */
export function dnsEncode(name: string): Hex {
  if (name === '') return '0x00';
  const parts: Uint8Array[] = [];
  for (const label of name.split('.')) {
    const bytes = stringToBytes(label);
    if (bytes.length === 0) throw new NameMalformedError(`empty label in "${name}"`);
    if (bytes.length > 63) throw new NameMalformedError(`label longer than 63 bytes in "${name}"`);
    parts.push(Uint8Array.of(bytes.length), bytes);
  }
  parts.push(Uint8Array.of(0));
  const out = concat(parts);
  if (out.length > MAX_DNS_LENGTH) throw new NameMalformedError(`longer than ${MAX_DNS_LENGTH} bytes`);
  return bytesToHex(out);
}

export function dnsDecode(dns: Hex): string {
  const b = hexToBytes(dns);
  if (b.length === 0 || b.length > MAX_DNS_LENGTH) throw new NameMalformedError('bad length');
  const labels: string[] = [];
  let i = 0;
  while (true) {
    if (i >= b.length) throw new NameMalformedError('missing terminator');
    const len = b[i]!;
    if (len === 0) {
      if (i !== b.length - 1) throw new NameMalformedError('trailing bytes');
      return labels.join('.');
    }
    if (i + 1 + len > b.length) throw new NameMalformedError('label overruns');
    labels.push(new TextDecoder().decode(b.subarray(i + 1, i + 1 + len)));
    i += 1 + len;
  }
}

export function labelhash(label: string): Hex {
  return keccak256(stringToBytes(label));
}

/** namehash computed from DNS bytes, the same way the contract derives a cheque's node. */
export function namehashDns(dns: Hex): Hex {
  const b = hexToBytes(dns);
  const labels: Uint8Array[] = [];
  let i = 0;
  while (b[i] !== 0) {
    const len = b[i]!;
    if (len === 0 || i + 1 + len >= b.length) throw new NameMalformedError('label overruns');
    labels.push(b.subarray(i + 1, i + 1 + len));
    i += 1 + len;
  }
  if (i !== b.length - 1) throw new NameMalformedError('trailing bytes');
  let node: Hex = toHex(0n, { size: 32 });
  for (let j = labels.length - 1; j >= 0; j--) node = keccak256(concat([node, keccak256(labels[j]!)]));
  return node;
}

export function namehash(name: string): Hex {
  return namehashDns(dnsEncode(name));
}

/** ENSIP-15 normalisation; returns the normalised spelling, or throws when the name cannot be normalised. */
export function normalizeName(name: string): string {
  return normalize(name);
}

export function isNormalized(name: string): boolean {
  try {
    return normalize(name) === name;
  } catch {
    return false;
  }
}
