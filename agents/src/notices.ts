import { isHex, type Address, type Hex } from 'viem';
import { noticeIsFresh, recoverNoticeSigner, type NoticeMessage } from '../../sdk/src/notice.ts';
import { RPC, RpcError } from './a2a.ts';
import { readJson, writeJson } from './store.ts';

export type NoticeCheck = { signer: Address; from: string; to: string; chequeId: bigint };

type Deps = {
  rukka: () => Promise<Address>;
  consentOf: (name: string, account: Address) => Promise<{ status: string }>;
  now: () => bigint;
};

const SEEN = 'notice-nonces.json';

function parse(d: Record<string, unknown>): { message: NoticeMessage; signature: Hex } {
  const m = d.message as Record<string, unknown> | undefined;
  const sig = d.signature;
  if (!m || typeof m.from !== 'string' || typeof m.to !== 'string' || !isHex(sig)) {
    throw new RpcError(RPC.invalidParams, 'A notice needs message {from,to,chequeId,nonce,issuedAt} and signature');
  }
  try {
    return {
      message: { from: m.from, to: m.to, chequeId: BigInt(m.chequeId as string), nonce: BigInt(m.nonce as string), issuedAt: BigInt(m.issuedAt as string) },
      signature: sig,
    };
  } catch {
    throw new RpcError(RPC.invalidParams, 'chequeId, nonce and issuedAt must be integers');
  }
}

/**
 * A notice is accepted when its EIP-712 signer is a VALID ENSIP-28 account of `from` (read by the contract's
 * `consentOf`), it is under 10 minutes old, and its (from, nonce) was not seen before.
 */
export async function verifyNotice(d: Record<string, unknown>, deps: Deps): Promise<NoticeCheck> {
  const { message, signature } = parse(d);
  const rukka = await deps.rukka();
  let signer: Address;
  try {
    signer = await recoverNoticeSigner({ rukka, message, signature });
  } catch {
    throw new RpcError(RPC.noticeSignerNotListed, 'NoticeSignerNotListed', { reason: 'signature does not recover' });
  }
  const consent = await deps.consentOf(message.from, signer);
  if (consent.status !== 'VALID') {
    throw new RpcError(RPC.noticeSignerNotListed, 'NoticeSignerNotListed', { signer, from: message.from, consent: consent.status });
  }
  const now = deps.now();
  const seen = readJson<Record<string, string>>(SEEN, {});
  const key = `${message.from}:${message.nonce}`;
  if (!noticeIsFresh(message.issuedAt, now) || key in seen) {
    throw new RpcError(RPC.noticeReplayed, 'NoticeReplayed', { from: message.from, nonce: message.nonce.toString() });
  }
  for (const [k, at] of Object.entries(seen)) if (now - BigInt(at) > 3600n) delete seen[k];
  seen[key] = message.issuedAt.toString();
  writeJson(SEEN, seen);
  return { signer, from: message.from, to: message.to, chequeId: message.chequeId };
}
