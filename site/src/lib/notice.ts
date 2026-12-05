import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Address } from 'viem';
import { noticeDomain, noticeTypes, type NoticeMessage } from '@sdk/index';
import { DESK_URL, ROOT_NAME } from '../config';

export type RpcOutcome = { ok: boolean; code?: number; message: string };

async function sendToCashier(data: Record<string, unknown>): Promise<RpcOutcome> {
  const r = await fetch(`${DESK_URL}/a2a/cashier`, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: crypto.randomUUID(),
      method: 'message/send',
      params: { message: { kind: 'message', role: 'user', messageId: crypto.randomUUID(), parts: [{ kind: 'data', data }] } },
    }),
  });
  const body = (await r.json()) as { error?: { code: number; message: string }; result?: unknown };
  if (body.error) return { ok: false, code: body.error.code, message: body.error.message };
  return { ok: true, message: 'accepted' };
}

/** Signs a notice "from" a scout with a fresh random key, which no Rukka name lists, and sends it to the cashier. */
export async function sendForgedNotice(rukka: Address): Promise<RpcOutcome> {
  const account = privateKeyToAccount(generatePrivateKey());
  const message: NoticeMessage = {
    from: `scout-1.${ROOT_NAME}`,
    to: `cashier.${ROOT_NAME}`,
    chequeId: 1n,
    nonce: BigInt(Math.floor(Math.random() * 1e12)),
    issuedAt: BigInt(Math.floor(Date.now() / 1000)),
  };
  const signature = await account.signTypedData({ domain: noticeDomain(rukka), types: noticeTypes, primaryType: 'Notice', message });
  const json = { ...message, chequeId: message.chequeId.toString(), nonce: message.nonce.toString(), issuedAt: message.issuedAt.toString() };
  return sendToCashier({ message: json, signature });
}

export const sendRecordedNotice = (notice: Record<string, unknown>) => sendToCashier(notice);
