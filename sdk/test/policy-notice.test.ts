import { describe, expect, test } from 'bun:test';
import { decodeFunctionData, keccak256, size } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  castCashLine,
  decodePolicy,
  encodePolicy,
  NO_PREFERENCE,
  noticeFromJson,
  noticeIsFresh,
  noticeToJson,
  policyHash,
  recoverNoticeSigner,
  rukkaAbi,
  signNotice,
} from '../src';

const TOKEN = '0x240b0316Df57887DBBE58b586508b19e633a14aa';
const RUKKA = '0x000000000000000000000000000000000000dEaD';

describe('policy record', () => {
  const p = { token: TOKEN, maxPerCheque: 2_000000n, maxPerDay: 60_000000n, minStopWindow: 0 } as const;
  test('is exactly four words and round-trips', () => {
    const rec = encodePolicy(p);
    expect(size(rec)).toBe(128);
    expect(decodePolicy(rec)).toEqual(p);
    expect(policyHash(p)).toBe(keccak256(rec));
    expect(policyHash(rec)).toBe(keccak256(rec));
  });
  test('rejects other lengths', () => {
    expect(decodePolicy(`${encodePolicy(p)}00`)).toBeNull();
    expect(decodePolicy('0x')).toBeNull();
  });
});

describe('signed notice', async () => {
  const scout = privateKeyToAccount(generatePrivateKey());
  const message = { from: 'scout-1.rukka.eth', to: 'oracle.aegisswarm-hq.eth', chequeId: 7n, nonce: 1n, issuedAt: 1_765_000_000n };
  const n = await signNotice({ account: scout, rukka: RUKKA, message });

  test('recovers the signer', async () => {
    expect(await recoverNoticeSigner({ rukka: RUKKA, message, signature: n.signature })).toBe(scout.address);
  });

  test('a changed field or another contract recovers someone else', async () => {
    expect(await recoverNoticeSigner({ rukka: RUKKA, message: { ...message, chequeId: 8n }, signature: n.signature })).not.toBe(scout.address);
    expect(await recoverNoticeSigner({ rukka: TOKEN, message, signature: n.signature })).not.toBe(scout.address);
  });

  test('carries the cash call and cast line', () => {
    const d = decodeFunctionData({ abi: rukkaAbi, data: n.cash.data });
    expect(d.functionName).toBe('cash');
    expect(d.args).toEqual([7n, NO_PREFERENCE]);
    expect(n.cast).toBe(castCashLine(RUKKA, 7n));
  });

  test('JSON round-trip', () => {
    expect(noticeFromJson(JSON.parse(JSON.stringify(noticeToJson(n))))).toEqual(n);
  });

  test('freshness window', () => {
    expect(noticeIsFresh(message.issuedAt, message.issuedAt + 599n)).toBe(true);
    expect(noticeIsFresh(message.issuedAt, message.issuedAt + 601n)).toBe(false);
    expect(noticeIsFresh(message.issuedAt + 3600n, message.issuedAt)).toBe(false);
  });
});
