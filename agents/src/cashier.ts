import { keccak256, stringToHex, type Address } from 'viem';
import { dnsDecode, dnsEncode, isNormalized } from '../../sdk/src/dns.ts';
import { castCashLine, cashCall } from '../../sdk/src/notice.ts';
import { NO_PREFERENCE } from '../../sdk/src/preference.ts';
import { agentCard, dataOf, reply, RPC, RpcError, textOf, type Message } from './a2a.ts';
import type { Wallet } from './chain.ts';
import { config, fleet, names, USDC } from './config.ts';
import { DeskLimit, reserve } from './desk.ts';
import { log } from './log.ts';
import { payability } from './payability.ts';
import { verifyNotice } from './notices.ts';
import { scheduleBoard, setText } from './records.ts';
import { chequeCount, consentOf, getCheque, prefIndexFor, revertName, rukkaAddress, STATUS, writeAs } from './rukka.ts';

export const CASHIER_PATH = '/a2a/cashier';

export const cashierCard = () =>
  agentCard({
    name: names.cashier,
    description:
      'Rukka cashier. Rukka cheques are payable to an ENS name, never to an address: the contract reads the name when the cheque is cashed. ' +
      'Ask which cheques wait for a name, verify a signed Rukka notice, or get a 1 test USDC desk cheque (Sepolia, once per name per day).',
    path: CASHIER_PATH,
    skills: [
      {
        id: 'cheques_for', name: 'Cheques for a name', tags: ['ens', 'cheque', 'cash'],
        description: 'Open cheques payable to an ENS name, each with ready calldata and a cast line to cash it from an account the name lists (ENSIP-28).',
        examples: ['cheques_for yourname.eth', '{"skill":"cheques_for","name":"yourname.eth"}'],
      },
      {
        id: 'verify_notice', name: 'Verify a Rukka notice', tags: ['eip-712', 'ensip-28'],
        description: 'Checks a signed notice: the EIP-712 signer must be an account the sending name lists with valid consent, and the notice must be fresh and unseen. Send the notice as a data part {message, signature}.',
        examples: ['{"message":{"from":"scout-1.rukka.eth","to":"you.eth","chequeId":"1","nonce":"1","issuedAt":"1765000000"},"signature":"0x..."}'],
      },
      {
        id: 'payability_check', name: 'Payability check', tags: ['ens', 'ensip-28', 'ensip-31'],
        description: 'Whether the Rukka contract can pay an ENS name today, from its own views: readable on-chain, address record, consent status of each listed account (VALID, MISSING, EXPIRED, INVALID, with how to fix it), and the coin it would pick.',
        examples: ['payability_check yourname.eth', '{"skill":"payability_check","name":"yourname.eth"}'],
      },
      {
        id: 'desk_cheque', name: 'Desk cheque', tags: ['faucet', 'demo'],
        description: 'A demo tap: writes a 1 test USDC cheque to any ENS name readable on-chain on Sepolia, once per name per day, 40 a day.',
        examples: ['desk_cheque yourname.eth'],
      },
    ],
  });

const NAME = /\b((?:[a-z0-9-]+\.)+eth)\b/i;
const nowSec = () => BigInt(Math.floor(Date.now() / 1000));

export type OpenCheque = { id: string; amount: string; token: Address; payableFrom: string; staleAfter: string; cash: { to: Address; data: string }; cast: string };

export async function chequesFor(name: string): Promise<OpenCheque[]> {
  const dns = dnsEncode(name).toLowerCase();
  const n = Number(await chequeCount());
  const all = await Promise.all(Array.from({ length: n }, (_, i) => getCheque(BigInt(i + 1)).then((c) => ({ id: BigInt(i + 1), c }))));
  const mine = all.filter(({ c }) => c.payee.toLowerCase() === dns && STATUS[c.status] === 'Open');
  const rukka = await rukkaAddress();
  return Promise.all(
    mine.map(async ({ id, c }) => {
      const prefIndex = await prefIndexFor(name, id).catch(() => NO_PREFERENCE);
      return {
        id: id.toString(), amount: (Number(c.amount) / 1e6).toString(), token: c.token,
        payableFrom: new Date(Number(c.payableFrom) * 1000).toISOString(), staleAfter: new Date(Number(c.staleAfter) * 1000).toISOString(),
        cash: cashCall(rukka, id, prefIndex), cast: castCashLine(rukka, id, prefIndex),
      };
    }),
  );
}

export class Cashier {
  constructor(private w: Wallet | undefined) {}

  async desk(raw: string, ip: string, memo = '') {
    const name = raw.trim().toLowerCase();
    if (!NAME.test(name) || !isNormalized(name)) throw new RpcError(RPC.invalidParams, 'NameMalformed', { reason: 'give a normalised ENS name such as yourname.eth' });
    if (!this.w) throw new RpcError(RPC.internal, 'the desk has no key configured');
    let release: () => void;
    try {
      release = reserve(name, ip, config.desk.perDay);
    } catch (e) {
      if (e instanceof DeskLimit) throw new RpcError(RPC.deskLimit, 'DeskLimit', { reason: e.reason });
      throw e;
    }
    const now = nowSec();
    try {
      const { id, tx } = await writeAs(this.w, {
        drawer: names.cashier, payee: name, amount: USDC,
        payableFrom: now + 120n, staleAfter: now + 7n * 86400n,
        memoHash: keccak256(stringToHex(memo || `rukka desk cheque for ${name} on ${new Date().toISOString().slice(0, 10)}`)),
      });
      log({ agent: names.cashier, event: 'desk', payee: name, chequeId: id.toString(), tx });
      this.after(id);
      return { chequeId: id.toString(), tx, name, amount: '1', page: `${config.siteUrl}/cheque/${id}` };
    } catch (e) {
      release();
      const reason = revertName(e);
      log({ agent: names.cashier, event: 'desk-refused', refused: reason });
      throw new RpcError(RPC.invalidParams, reason);
    }
  }

  private after(id: bigint) {
    const w = this.w!;
    setText(w, names.cashier, 'rukka.status', JSON.stringify({ last: id.toString(), at: new Date().toISOString() }))
      .catch((e) => console.error('status update failed', revertName(e)));
    scheduleBoard(w, fleet, names.cashier);
  }

  async onMessage(m: Message, req: Request): Promise<Message> {
    const text = textOf(m);
    const data = dataOf(m);
    const notice = data.find((d) => 'signature' in d && 'message' in d);
    if (notice || /\bverify_notice\b/.test(text)) {
      if (!notice) throw new RpcError(RPC.invalidParams, 'send the notice as a data part {message, signature}');
      const ok = await verifyNotice(notice, { rukka: rukkaAddress, consentOf, now: nowSec });
      const c = await getCheque(ok.chequeId).catch(() => undefined);
      const payee = c && c.payee !== '0x' ? dnsDecode(c.payee) : undefined;
      log({ agent: names.cashier, event: 'notice-verified', note: `from ${ok.from}, cheque ${ok.chequeId}` });
      return reply([
        { kind: 'text', text: `Notice verified: ${ok.signer} is an account ${ok.from} lists with valid ENSIP-28 consent. Cheque ${ok.chequeId}${payee ? ` is ${STATUS[c!.status]}, payable to ${payee}` : ' was not found'}.` },
        { kind: 'data', data: { valid: true, signer: ok.signer, from: ok.from, to: ok.to, chequeId: ok.chequeId.toString(), chequeStatus: c ? STATUS[c.status] : null, payee: payee ?? null } },
      ], m.contextId);
    }
    const asked = data.find((d) => typeof d.skill === 'string');
    const skill = (asked?.skill as string) ?? text.match(/\b(cheques_for|desk_cheque|payability_check)\b/)?.[1] ?? 'cheques_for';
    const name = (asked?.name as string) ?? text.match(NAME)?.[1];
    if (!name) {
      return reply([{ kind: 'text', text: 'Name an ENS name, for example "cheques_for yourname.eth" or "desk_cheque yourname.eth". A signed notice goes as a data part {message, signature}.' }], m.contextId);
    }
    if (skill === 'payability_check') {
      const p = await payability(name);
      return reply([{ kind: 'text', text: p.summary }, { kind: 'data', data: p }], m.contextId);
    }
    if (skill === 'desk_cheque') {
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'a2a';
      const r = await this.desk(name, ip);
      return reply([
        { kind: 'text', text: `Wrote cheque ${r.chequeId}: 1 test USDC payable to ${r.name}, cashable in about two minutes by an account the name lists. ${r.page}` },
        { kind: 'data', data: r },
      ], m.contextId);
    }
    const open = await chequesFor(name.toLowerCase());
    return reply([
      { kind: 'text', text: open.length ? `${open.length} open cheque(s) for ${name}: ${open.map((c) => `#${c.id} ${c.amount} USDC`).join(', ')}. Cash from an account the name lists; the money goes to the name's address record.` : `No open cheques for ${name}.` },
      { kind: 'data', data: { name, cheques: open } },
    ], m.contextId);
  }
}
