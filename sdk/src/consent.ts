import {
  bytesToHex,
  decodeAbiParameters,
  encodeAbiParameters,
  getAddress,
  hashTypedData,
  hexToBytes,
  recoverTypedDataAddress,
  size,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
} from 'viem';
import { SEPOLIA_CHAIN_ID } from './preference';

export const CONSENT_TYPEHASH = '0x8dff32c14409d396587044aa7663b77f60b1d374ec13710f3f0acdc3a810a94d';
export const SEPOLIA_CONSENT_DOMAIN_SEPARATOR = '0x0e8de794261382cbb6e04b05bebc36d7e32e3461ee7f992d81fb7236a1419cd6';
export const MAX_CONSENT_WINDOW = 2n * 365n * 86400n;
const ERC1271_MAGIC = '0x1626ba7e';

export const consentTypes = {
  Consent: [
    { name: 'node', type: 'bytes32' },
    { name: 'accountChainId', type: 'uint256' },
    { name: 'account', type: 'address' },
    { name: 'expiresAt', type: 'uint256' },
  ],
} as const;

export function consentDomain(recordsChainId: bigint = SEPOLIA_CHAIN_ID) {
  return { name: 'ENS Name Owned Accounts', version: '1', chainId: recordsChainId } as const;
}

export type Consent = { node: Hex; accountChainId: bigint; account: Address; expiresAt: bigint };

export function consentDigest(c: Consent, recordsChainId: bigint = SEPOLIA_CHAIN_ID): Hex {
  return hashTypedData({ domain: consentDomain(recordsChainId), types: consentTypes, primaryType: 'Consent', message: c });
}

/** Data key that lists a name's accounts on a chain: `accounts[<chainId>]`. */
export function accountsKey(chainId: bigint = SEPOLIA_CHAIN_ID): string {
  return `accounts[${chainId}]`;
}

/** Data key that holds one account's proof: `accounts[<chainId>][0x<lowercase>]`. */
export function proofKey(account: Address, chainId: bigint = SEPOLIA_CHAIN_ID): string {
  return `accounts[${chainId}][${account.toLowerCase()}]`;
}

export function encodeAccounts(accounts: readonly Address[]): Hex {
  return accounts.length ? encodeAbiParameters(accounts.map(() => ({ type: 'address' })), accounts) : '0x';
}

/** Decodes the listing; a value that is not whole 32-byte words with clean high bytes yields the valid words only. */
export function decodeAccounts(value: Hex): Address[] {
  const b = hexToBytes(value);
  const out: Address[] = [];
  if (b.length % 32 !== 0) return out;
  for (let i = 0; i < b.length; i += 32) {
    if (b.subarray(i, i + 12).some((x) => x !== 0)) continue;
    out.push(getAddress(bytesToHex(b.subarray(i + 12, i + 32))));
  }
  return out;
}

export function encodeProof(expiresAt: bigint, signature: Hex): Hex {
  return encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]);
}

export function decodeProof(value: Hex): { expiresAt: bigint; signature: Hex } | null {
  if (size(value) < 96) return null;
  try {
    const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], value);
    return { expiresAt, signature };
  } catch {
    return null;
  }
}

export type SignedConsent = { key: string; value: Hex; expiresAt: bigint; signature: Hex };

/** Signs an ENSIP-28 consent with the account's own key and returns the data record to store on the name. */
export async function signConsent(args: {
  account: LocalAccount;
  node: Hex;
  expiresAt: bigint;
  accountChainId?: bigint;
  recordsChainId?: bigint;
}): Promise<SignedConsent> {
  const accountChainId = args.accountChainId ?? SEPOLIA_CHAIN_ID;
  const signature = await args.account.signTypedData({
    domain: consentDomain(args.recordsChainId),
    types: consentTypes,
    primaryType: 'Consent',
    message: { node: args.node, accountChainId, account: args.account.address, expiresAt: args.expiresAt },
  });
  return { key: proofKey(args.account.address, accountChainId), value: encodeProof(args.expiresAt, signature), expiresAt: args.expiresAt, signature };
}

/** Same codes as the contract's `consentOf`. */
export const ConsentStatus = { VALID: 0, NOT_LISTED: 1, MISSING: 2, EXPIRED: 3, INVALID: 4 } as const;
export type ConsentStatusCode = (typeof ConsentStatus)[keyof typeof ConsentStatus];
export const consentStatusName = ['VALID', 'NOT_LISTED', 'MISSING', 'EXPIRED', 'INVALID'] as const;

export type ConsentCheck = { status: ConsentStatusCode; expiresAt: bigint; reason?: string };

/**
 * ENSIP-28 verification steps 1-4 for one account, from the raw records.
 * Pass `client` to check contract accounts by ERC-1271; without it only EOAs (ecrecover) can be VALID.
 */
export async function verifyConsent(args: {
  node: Hex;
  account: Address;
  listing: Hex;
  proof: Hex;
  now: bigint;
  accountChainId?: bigint;
  recordsChainId?: bigint;
  client?: Pick<PublicClient, 'getCode' | 'call'>;
}): Promise<ConsentCheck> {
  const accountChainId = args.accountChainId ?? SEPOLIA_CHAIN_ID;
  const listed = decodeAccounts(args.listing).some((a) => a.toLowerCase() === args.account.toLowerCase());
  if (!listed) return { status: ConsentStatus.NOT_LISTED, expiresAt: 0n };
  if (args.proof === '0x') return { status: ConsentStatus.MISSING, expiresAt: 0n };
  const p = decodeProof(args.proof);
  if (!p) return { status: ConsentStatus.INVALID, expiresAt: 0n, reason: 'proof is not abi.encode(uint256,bytes)' };
  if (p.expiresAt === 0n) return { status: ConsentStatus.INVALID, expiresAt: 0n, reason: 'expiresAt is zero' };
  if (p.signature === '0x') return { status: ConsentStatus.INVALID, expiresAt: p.expiresAt, reason: 'empty signature' };
  if (args.now >= p.expiresAt) return { status: ConsentStatus.EXPIRED, expiresAt: p.expiresAt };
  if (p.expiresAt - args.now > MAX_CONSENT_WINDOW)
    return { status: ConsentStatus.INVALID, expiresAt: p.expiresAt, reason: 'expiresAt more than two years ahead' };
  const consent = { node: args.node, accountChainId, account: getAddress(args.account), expiresAt: p.expiresAt };
  const digest = consentDigest(consent, args.recordsChainId);

  const code = args.client ? await args.client.getCode({ address: consent.account }) : undefined;
  if (code && code !== '0x') {
    const ok = await isValid1271(args.client!, consent.account, digest, p.signature);
    return ok
      ? { status: ConsentStatus.VALID, expiresAt: p.expiresAt }
      : { status: ConsentStatus.INVALID, expiresAt: p.expiresAt, reason: 'ERC-1271 rejected the signature' };
  }
  try {
    const signer = await recoverTypedDataAddress({
      domain: consentDomain(args.recordsChainId),
      types: consentTypes,
      primaryType: 'Consent',
      message: consent,
      signature: p.signature,
    });
    if (signer.toLowerCase() === consent.account.toLowerCase()) return { status: ConsentStatus.VALID, expiresAt: p.expiresAt };
    return { status: ConsentStatus.INVALID, expiresAt: p.expiresAt, reason: `signed by ${signer}` };
  } catch {
    return { status: ConsentStatus.INVALID, expiresAt: p.expiresAt, reason: 'signature does not recover' };
  }
}

async function isValid1271(client: Pick<PublicClient, 'call'>, account: Address, digest: Hex, signature: Hex): Promise<boolean> {
  const data = `0x1626ba7e${encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes' }], [digest, signature]).slice(2)}` as Hex;
  try {
    const { data: ret } = await client.call({ to: account, data, gas: 200_000n });
    return !!ret && ret.slice(0, 10).toLowerCase() === ERC1271_MAGIC;
  } catch {
    return false;
  }
}
