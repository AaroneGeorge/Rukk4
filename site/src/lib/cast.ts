import type { Address } from 'viem';
import { NO_PREFERENCE } from '@sdk/index';
import { CAST_RPC } from '../config';

export function castCashCommand(rukka: Address, id: bigint, prefIndex: bigint): string {
  const index = prefIndex === NO_PREFERENCE ? '$(cast max-uint)' : prefIndex.toString();
  return `cast send ${rukka} "cash(uint256,uint256)" ${id} ${index} --rpc-url ${CAST_RPC} --private-key $AGENT_KEY`;
}

export const CAST_INDEX_NOTE = 'The last argument is $(cast max-uint) when the name states no coin preference, or the index of the payee’s preferred coin.';
