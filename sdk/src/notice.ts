import { encodeFunctionData, recoverTypedDataAddress, type Address, type Hex, type LocalAccount } from 'viem';
import { rukkaAbi } from './abi';
import { NO_PREFERENCE, SEPOLIA_CHAIN_ID } from './preference';

export const NOTICE_MAX_AGE = 600n;

export const noticeTypes = {
  Notice: [
    { name: 'from', type: 'string' },
    { name: 'to', type: 'string' },
    { name: 'chequeId', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'issuedAt', type: 'uint64' },
  ],
} as const;

export function noticeDomain(rukka: Address, chainId: bigint = SEPOLIA_CHAIN_ID) {
  return { name: 'Rukka Notice', version: '1', chainId, verifyingContract: rukka } as const;
}

export type NoticeMessage = { from: string; to: string; chequeId: bigint; nonce: bigint; issuedAt: bigint };

/** What travels to the payee: the signed message plus, unsigned, how to cash. */
export type SignedNotice = {
  message: NoticeMessage;
  signature: Hex;
  signer: Address;
  cash: { to: Address; data: Hex };
  cast: string;
};

export function cashCall(rukka: Address, chequeId: bigint, prefIndex: bigint = NO_PREFERENCE): { to: Address; data: Hex } {
  return { to: rukka, data: encodeFunctionData({ abi: rukkaAbi, functionName: 'cash', args: [chequeId, prefIndex] }) };
}

export function castCashLine(rukka: Address, chequeId: bigint, prefIndex: bigint = NO_PREFERENCE, rpcUrl = '$SEPOLIA_RPC'): string {
  return `cast send ${rukka} "cash(uint256,uint256)" ${chequeId} ${prefIndex} --rpc-url ${rpcUrl} --private-key $AGENT_KEY`;
}

export async function signNotice(args: {
  account: LocalAccount;
  rukka: Address;
  message: NoticeMessage;
  prefIndex?: bigint;
  chainId?: bigint;
  rpcUrl?: string;
}): Promise<SignedNotice> {
  const signature = await args.account.signTypedData({
    domain: noticeDomain(args.rukka, args.chainId),
    types: noticeTypes,
    primaryType: 'Notice',
    message: args.message,
  });
  return {
    message: args.message,
    signature,
    signer: args.account.address,
    cash: cashCall(args.rukka, args.message.chequeId, args.prefIndex),
    cast: castCashLine(args.rukka, args.message.chequeId, args.prefIndex, args.rpcUrl),
  };
}

export async function recoverNoticeSigner(args: { rukka: Address; message: NoticeMessage; signature: Hex; chainId?: bigint }): Promise<Address> {
  return recoverTypedDataAddress({
    domain: noticeDomain(args.rukka, args.chainId),
    types: noticeTypes,
    primaryType: 'Notice',
    message: args.message,
    signature: args.signature,
  });
}

export function noticeIsFresh(issuedAt: bigint, now: bigint, maxAge: bigint = NOTICE_MAX_AGE): boolean {
  return issuedAt <= now + 60n && now - issuedAt <= maxAge;
}

/** JSON-safe form (bigints as decimal strings) for A2A data parts. */
export function noticeToJson(n: SignedNotice) {
  return {
    ...n,
    message: { ...n.message, chequeId: n.message.chequeId.toString(), nonce: n.message.nonce.toString(), issuedAt: n.message.issuedAt.toString() },
  };
}

export function noticeFromJson(j: ReturnType<typeof noticeToJson>): SignedNotice {
  return {
    ...j,
    message: { ...j.message, chequeId: BigInt(j.message.chequeId), nonce: BigInt(j.message.nonce), issuedAt: BigInt(j.message.issuedAt) },
  };
}
