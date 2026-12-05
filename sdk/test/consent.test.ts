import { describe, expect, test } from 'bun:test';
import { hashDomain, keccak256, stringToHex, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  accountsKey,
  CONSENT_TYPEHASH,
  consentDomain,
  ConsentStatus,
  decodeAccounts,
  decodeProof,
  encodeAccounts,
  encodeProof,
  namehash,
  proofKey,
  SEPOLIA_CONSENT_DOMAIN_SEPARATOR,
  signConsent,
  verifyConsent,
} from '../src';

const agent = privateKeyToAccount(generatePrivateKey());
const stranger = privateKeyToAccount(generatePrivateKey());
const node = namehash('cashier.rukka.eth');
const now = 1_765_000_000n;
const expiresAt = now + 365n * 86400n;

describe('ENSIP-28 constants', () => {
  test('typehash and Sepolia domain separator match the spec', () => {
    expect(keccak256(stringToHex('Consent(bytes32 node,uint256 accountChainId,address account,uint256 expiresAt)'))).toBe(CONSENT_TYPEHASH);
    expect(hashDomain({ domain: consentDomain(), types: { EIP712Domain: [
      { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' },
    ] } })).toBe(SEPOLIA_CONSENT_DOMAIN_SEPARATOR);
  });

  test('keys', () => {
    expect(accountsKey()).toBe('accounts[11155111]');
    expect(proofKey('0xAbCdEf0000000000000000000000000000000001')).toBe('accounts[11155111][0xabcdef0000000000000000000000000000000001]');
  });

  test('accounts listing round-trips and ignores dirty words', () => {
    const list = encodeAccounts([agent.address, stranger.address]);
    expect(decodeAccounts(list)).toEqual([agent.address, stranger.address]);
    expect(decodeAccounts(`0x${'ff'.repeat(12)}${agent.address.slice(2)}`)).toEqual([]);
    expect(decodeAccounts('0x1234')).toEqual([]);
  });
});

describe('ENSIP-28 sign and verify', async () => {
  const signed = await signConsent({ account: agent, node, expiresAt });
  const listing = encodeAccounts([agent.address]);
  const base = { node, account: agent.address, listing, proof: signed.value, now };

  test('a fresh proof is VALID', async () => {
    expect(signed.key).toBe(proofKey(agent.address));
    expect(decodeProof(signed.value)).toEqual({ expiresAt, signature: signed.signature });
    expect((await verifyConsent(base)).status).toBe(ConsentStatus.VALID);
  });

  test('an account the name does not list', async () => {
    expect((await verifyConsent({ ...base, account: stranger.address })).status).toBe(ConsentStatus.NOT_LISTED);
  });

  test('listed without a proof', async () => {
    expect((await verifyConsent({ ...base, proof: '0x' })).status).toBe(ConsentStatus.MISSING);
  });

  test('expired, and more than two years ahead', async () => {
    expect((await verifyConsent({ ...base, now: expiresAt })).status).toBe(ConsentStatus.EXPIRED);
    const far = await signConsent({ account: agent, node, expiresAt: now + 3n * 365n * 86400n });
    expect((await verifyConsent({ ...base, proof: far.value })).status).toBe(ConsentStatus.INVALID);
  });

  test('forged by another key', async () => {
    const forged = await stranger.signTypedData({
      domain: consentDomain(),
      types: { Consent: [
        { name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' },
        { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' },
      ] },
      primaryType: 'Consent',
      message: { node, accountChainId: 11155111n, account: agent.address, expiresAt },
    });
    const r = await verifyConsent({ ...base, proof: encodeProof(expiresAt, forged) });
    expect(r.status).toBe(ConsentStatus.INVALID);
    expect(r.reason).toContain(stranger.address);
  });

  test('copied from another name or another chain', async () => {
    expect((await verifyConsent({ ...base, node: namehash('scout-1.rukka.eth') })).status).toBe(ConsentStatus.INVALID);
    expect((await verifyConsent({ ...base, recordsChainId: 1n })).status).toBe(ConsentStatus.INVALID);
  });

  test('zero expiry, empty signature, garbage', async () => {
    expect((await verifyConsent({ ...base, proof: encodeProof(0n, signed.signature) })).status).toBe(ConsentStatus.INVALID);
    expect((await verifyConsent({ ...base, proof: encodeProof(expiresAt, '0x') })).status).toBe(ConsentStatus.INVALID);
    expect((await verifyConsent({ ...base, proof: '0xdeadbeef' as Hex })).status).toBe(ConsentStatus.INVALID);
  });

  test('contract accounts go through ERC-1271', async () => {
    const client = (ok: boolean) => ({
      getCode: async () => '0x6080' as Hex,
      call: async () => ({ data: (ok ? `0x1626ba7e${'00'.repeat(28)}` : `0x${'00'.repeat(32)}`) as Hex }),
    });
    expect((await verifyConsent({ ...base, client: client(true) as never })).status).toBe(ConsentStatus.VALID);
    expect((await verifyConsent({ ...base, client: client(false) as never })).status).toBe(ConsentStatus.INVALID);
  });
});
