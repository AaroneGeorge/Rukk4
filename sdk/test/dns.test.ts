import { describe, expect, test } from 'bun:test';
import { namehash as viemNamehash } from 'viem/ens';
import { dnsDecode, dnsEncode, isNormalized, labelhash, namehash, namehashDns, NameMalformedError, normalizeName } from '../src';

describe('dns', () => {
  test('encodes a real name the way the census saw it on-chain', () => {
    expect(dnsEncode('aegisswarm-hq.eth')).toBe('0x0d6165676973737761726d2d68710365746800');
    expect(namehash('aegisswarm-hq.eth')).toBe('0xe072c72ecbd45be2222dfdedebb4aa167828c3b89843cdd17fb13ebb9a7d428e');
  });

  test('namehash matches viem for subnames', () => {
    for (const n of ['rukka.eth', 'cashier.rukka.eth', 'scout-1.rukka.eth', 'eth']) expect(namehash(n)).toBe(viemNamehash(n));
  });

  test('root name', () => {
    expect(dnsEncode('')).toBe('0x00');
    expect(namehashDns('0x00')).toBe(`0x${'00'.repeat(32)}`);
  });

  test('decode round-trips', () => {
    expect(dnsDecode(dnsEncode('scout-2.rukka.eth'))).toBe('scout-2.rukka.eth');
  });

  test('rejects malformed names', () => {
    expect(() => dnsEncode('a..eth')).toThrow(NameMalformedError);
    expect(() => dnsEncode(`${'a'.repeat(64)}.eth`)).toThrow(NameMalformedError);
    expect(() => dnsDecode('0x03657468')).toThrow(NameMalformedError);
    expect(() => dnsDecode('0x0365746800ff')).toThrow(NameMalformedError);
    expect(() => namehashDns('0x05657468')).toThrow(NameMalformedError);
  });

  test('labelhash', () => {
    expect(labelhash('eth')).toBe('0x4f5b812789fc606be1b3b16908db13fc7a9adf7ca72641f84d75b47069d3d7f0');
  });

  test('ENSIP-15 normalisation', () => {
    expect(normalizeName('Rukka.ETH')).toBe('rukka.eth');
    expect(isNormalized('rukka.eth')).toBe(true);
    expect(isNormalized('Rukka.eth')).toBe(false);
  });
});
