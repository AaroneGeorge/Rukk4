import { beforeEach, describe, expect, test } from 'bun:test';
import { privateKeyToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import { freshData } from './helpers.ts';
import { RpcError } from '../src/a2a.ts';
import { noticeToJson, signNotice } from '../../sdk/src/notice.ts';

type SdkAccount = Parameters<typeof signNotice>[0]['account'];

const { verifyNotice } = await import('../src/notices.ts');

const ADDR = '0x1111111111111111111111111111111111111111' as Address;
const NOW = 1_800_000_000n;
const acct = privateKeyToAccount('0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d');

const deps = (status = 'VALID') => ({
  rukka: async () => ADDR,
  consentOf: async () => ({ status }),
  now: () => NOW,
});

const notice = async (o: { nonce?: bigint; issuedAt?: bigint } = {}) =>
  noticeToJson(await signNotice({
    account: acct as SdkAccount,
    rukka: ADDR,
    message: { from: 'scout-1.rukka.eth', to: 'alice.eth', chequeId: 5n, nonce: o.nonce ?? 1n, issuedAt: o.issuedAt ?? NOW },
  })) as unknown as Record<string, unknown>;

const code = async (p: Promise<unknown>) => {
  const e = await p.then(() => undefined, (x) => x);
  expect(e).toBeInstanceOf(RpcError);
  return e as RpcError;
};

beforeEach(freshData);

describe('verifyNotice', () => {
  test('accepts a valid notice and returns the signer', async () => {
    const r = await verifyNotice(await notice(), deps());
    expect(r).toEqual({ signer: acct.address, from: 'scout-1.rukka.eth', to: 'alice.eth', chequeId: 5n });
  });

  test('a signer that is not listed is refused', async () => {
    const e = await code(verifyNotice(await notice(), deps('NOT_LISTED')));
    expect(e.code).toBe(-32010);
    expect(e.message).toBe('NoticeSignerNotListed');
  });

  test('a garbage signature is refused', async () => {
    const d = { ...deps(), consentOf: async (_: string, a: Address) => ({ status: a === acct.address ? 'VALID' : 'NOT_LISTED' }) };
    const bad = { ...(await notice()), signature: `0x${'ab'.repeat(65)}` };
    expect((await code(verifyNotice(bad, d))).code).toBe(-32010);
  });

  test('the same (from, nonce) twice is a replay', async () => {
    await verifyNotice(await notice({ nonce: 9n }), deps());
    const e = await code(verifyNotice(await notice({ nonce: 9n }), deps()));
    expect(e.code).toBe(-32011);
    expect(e.message).toBe('NoticeReplayed');
  });

  test('another nonce is not a replay', async () => {
    await verifyNotice(await notice({ nonce: 1n }), deps());
    await verifyNotice(await notice({ nonce: 2n }), deps());
  });

  test('a notice older than 600 s is refused', async () => {
    const e = await code(verifyNotice(await notice({ issuedAt: NOW - 601n }), deps()));
    expect(e.code).toBe(-32011);
  });

  test('a notice just inside the window is accepted', async () => {
    await verifyNotice(await notice({ issuedAt: NOW - 600n }), deps());
  });

  test('a malformed payload is invalid params', async () => {
    for (const bad of [{}, { message: { from: 'a', to: 'b' }, signature: 'nope' }]) {
      expect((await code(verifyNotice(bad, deps()))).code).toBe(-32602);
    }
    const n = await notice();
    const nonInt = { ...n, message: { ...(n.message as object), nonce: 'abc' } };
    expect((await code(verifyNotice(nonInt, deps()))).code).toBe(-32602);
  });
});
