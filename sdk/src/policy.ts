import { decodeAbiParameters, encodeAbiParameters, keccak256, size, type Address, type Hex } from 'viem';

export const POLICY_KEY = 'rukka.policy';

export type Policy = { token: Address; maxPerCheque: bigint; maxPerDay: bigint; minStopWindow: number };

const policyParams = [
  { name: 'token', type: 'address' },
  { name: 'maxPerCheque', type: 'uint128' },
  { name: 'maxPerDay', type: 'uint128' },
  { name: 'minStopWindow', type: 'uint32' },
] as const;

/** The `rukka.policy` data record: `abi.encode(Policy)`, exactly four words. */
export function encodePolicy(p: Policy): Hex {
  return encodeAbiParameters(policyParams, [p.token, p.maxPerCheque, p.maxPerDay, p.minStopWindow]);
}

export function decodePolicy(record: Hex): Policy | null {
  if (size(record) !== 128) return null;
  try {
    const [token, maxPerCheque, maxPerDay, minStopWindow] = decodeAbiParameters(policyParams, record);
    return { token, maxPerCheque, maxPerDay, minStopWindow };
  } catch {
    return null;
  }
}

/** The hash a cheque must carry: keccak256 of the raw record bytes. */
export function policyHash(recordOrPolicy: Hex | Policy): Hex {
  return keccak256(typeof recordOrPolicy === 'string' ? recordOrPolicy : encodePolicy(recordOrPolicy));
}
