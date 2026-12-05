import { describe, expect, test } from 'bun:test';
import type { Address, Hex } from 'viem';
import {
  decodeInteropAddress,
  describeInterop,
  eip155Interop,
  encodePreference,
  NO_PREFERENCE,
  parsePreference,
  pickPreference,
} from '../src';

const TOKEN = '0x240b0316Df57887DBBE58b586508b19e633a14aa' as Address;
const OTHER = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as Address;
const HEDERA_NATIVE = '0x00010000020128' + '00';
const real = (`${HEDERA_NATIVE}${eip155Interop(11155111n, TOKEN).slice(2)}${eip155Interop(11155111n).slice(2)}`) as Hex;

describe('ERC-7930', () => {
  test('ENSIP-25 example encoding', () => {
    expect(eip155Interop(1n, '0x8004A169FB4a3325136EB29fA0ceB6D2e539a432')).toBe(
      '0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432',
    );
  });

  test('Sepolia token entry has the 3-byte chain reference', () => {
    expect(eip155Interop(11155111n, TOKEN)).toBe(`0x0001000003aa36a714${TOKEN.slice(2).toLowerCase()}`);
    expect(eip155Interop(11155111n)).toBe('0x0001000003aa36a700');
  });

  test('decodes a single address', () => {
    const a = decodeInteropAddress(eip155Interop(11155111n, TOKEN));
    expect(a.chainRef).toBe('0xaa36a7');
    expect(describeInterop(a)).toBe(`eip155:11155111 ${TOKEN}`);
    expect(() => decodeInteropAddress(`${eip155Interop(1n)}00`)).toThrow();
  });
});

describe('ENSIP-31', () => {
  const ctx = { chequeToken: TOKEN, amount: 1_000000n, tender: [TOKEN, OTHER], till: () => 0n };

  test('parses the record seen on oracle.aegisswarm-hq.eth (Hedera, Sepolia token, Sepolia ETH)', () => {
    const entries = parsePreference(real)!;
    expect(entries).toHaveLength(3);
    expect(entries[0]!.chainRef).toBe('0x0128');
    expect(encodePreference(entries)).toBe(real);
  });

  test('one malformed entry voids the whole record', () => {
    expect(parsePreference(`${real}0001`)).toBeNull();
    expect(parsePreference('0x0002000003aa36a700')).toBeNull();
  });

  test('picks the earliest payable entry, skipping other chains and native', () => {
    const p = pickPreference(real, ctx);
    expect(p.kind).toBe('entry');
    expect(p.prefIndex).toBe(1n);
    expect(p.tokenOut).toBe(TOKEN);
  });

  test('another tender token is payable only when the till covers it', () => {
    const rec = encodePreference([decodeInteropAddress(eip155Interop(11155111n, OTHER)), decodeInteropAddress(eip155Interop(11155111n, TOKEN))]);
    expect(pickPreference(rec, ctx).prefIndex).toBe(1n);
    const funded = pickPreference(rec, { ...ctx, till: (t) => (t === OTHER ? 5_000000n : 0n) });
    expect(funded.prefIndex).toBe(0n);
    expect(funded.tokenOut).toBe(OTHER);
  });

  test('absent, malformed or unpayable records mean NO_PREFERENCE in the cheque token', () => {
    expect(pickPreference(undefined, ctx)).toMatchObject({ prefIndex: NO_PREFERENCE, reason: 'absent' });
    expect(pickPreference('0x01', ctx)).toMatchObject({ prefIndex: NO_PREFERENCE, reason: 'malformed' });
    expect(pickPreference(HEDERA_NATIVE as Hex, ctx)).toMatchObject({ prefIndex: NO_PREFERENCE, reason: 'no-payable-entry', tokenOut: TOKEN });
  });
});
