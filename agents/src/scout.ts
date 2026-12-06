import { concat, keccak256, stringToHex, zeroHash, type Address, type Hex } from 'viem';
import { noticeToJson, signNotice } from '../../sdk/src/notice.ts';
import { NO_PREFERENCE } from '../../sdk/src/preference.ts';
import { politeFetch, replyText, sendMessage, sseData, type AgentCard } from './a2a.ts';
import { loadCensus, type Candidate } from './census.ts';
import type { Wallet } from './chain.ts';
import { config, fleet, names, USDC } from './config.ts';
import { clearFailure, judge, type Verdict } from './judge.ts';
import { log } from './log.ts';
import { sendMail } from './mail.ts';
import { scheduleBoard, setText } from './records.ts';
import { consentOf, inspect, prefIndexFor, revertName, rukkaAddress, stopCheque, writeAs, writeRefusal } from './rukka.ts';
import { appendLine, readJson, writeJson } from './store.ts';

type Visit = { scout: string; at: string; result: string; chequeId?: string };
const VISITS = 'visited.json';
/** A site whose agents gave this many more non-answers than answers is not called again. */
const SILENT_SITE_LIMIT = 2;
const PLATFORMS = /\.(vercel\.app|pages\.dev|workers\.dev|run\.app|railway\.app|sslip\.io|cloudfront\.net|netlify\.app|onrender\.com|fly\.dev|herokuapp\.com|ngrok-free\.app|ngrok\.app|trycloudflare\.com)$/;
const RISKY = /\b(send|pay|transfer|withdraw|swap|buy|sell|mint|burn|deploy|delete|remove|create|post|execute|approve|sign|bet|order|trade)\b/i;

/** Counts only: the names of agents that did not answer are never published. */
export function scoutTotals() {
  const visits = Object.values(readJson<Record<string, Visit>>(VISITS, {}));
  const count = (prefix: string) => visits.filter((v) => v.result.startsWith(prefix)).length;
  return {
    called: visits.filter((v) => !v.result.startsWith('skipped')).length,
    paid: count('paid'),
    stopped: count('stopped'),
    noAnswer: count('no answer'),
    refusedByContract: count('write refused'),
    skippedByContractFilter: count('skipped'),
  };
}

/** No calls to private, local or tailnet hosts, and only http(s). */
export function isPublicUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.ts.net') || h.startsWith('[')) return false;
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  return true;
}

export type Call = { kind: 'a2a' | 'mcp'; request: string; response: string; ok: boolean; a2aUrl?: string; raw?: string };

function cardUrl(endpoint: string) {
  return /\.json($|\?)/.test(endpoint) ? endpoint : `${endpoint.replace(/\/+$/, '')}/.well-known/agent-card.json`;
}

/** The question we ask: the agent's own first safe example, else its first skill described back to it. */
export function questionFor(card: Partial<AgentCard> | undefined, scout: string): string {
  const skills = card?.skills ?? [];
  const example = skills.flatMap((s) => s.examples ?? []).find((e) => typeof e === 'string' && e.length < 300 && !RISKY.test(e));
  if (example) return example;
  const s = skills[0];
  if (s) return `Hello from ${scout}. Please answer with your "${s.name}" skill (${s.description.slice(0, 200)}): give one short, concrete example answer.`;
  return `Hello from ${scout}. In two sentences: what can you do, with one concrete example answer?`;
}

/** The agent's card, and the JSON-RPC address to send to: the card's url, else the published endpoint. */
export async function a2aTarget(endpoint: string): Promise<{ card?: Partial<AgentCard>; url: string }> {
  let card: Partial<AgentCard> | undefined;
  try {
    const r = await politeFetch(cardUrl(endpoint));
    if (r.status < 400) card = JSON.parse(r.body);
  } catch {}
  return { card, url: card?.url && isPublicUrl(card.url) ? card.url : endpoint };
}

async function callA2a(endpoint: string, scout: string): Promise<Call> {
  const { card, url } = await a2aTarget(endpoint);
  if ((card as { preferredTransport?: string } | undefined)?.preferredTransport === 'MCP') return callMcp(url);
  const request = questionFor(card, scout);
  try {
    const r = await sendMessage(url, [{ kind: 'text', text: request }]);
    return { kind: 'a2a', request, response: replyText(r.body), ok: r.status < 400, a2aUrl: url, raw: `HTTP ${r.status} ${r.body.slice(0, 200)}` };
  } catch (e) {
    return { kind: 'a2a', request, response: e instanceof Error ? e.message : 'no answer', ok: false };
  }
}

async function callMcp(endpoint: string): Promise<Call> {
  let session: string | undefined;
  const rpc = async (method: string, params: unknown, id?: number) => {
    const r = await politeFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, ...(id === undefined ? {} : { id }) }),
    });
    session ??= r.headers.get('mcp-session-id') ?? undefined;
    if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
    return id === undefined ? undefined : JSON.parse(sseData(r.body));
  };
  try {
    await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'rukka-scout', version: '1.0.0' } }, 1);
    await rpc('notifications/initialized', {});
    const list = await rpc('tools/list', {}, 2);
    type Tool = { name: string; description?: string; inputSchema?: { required?: string[] }; annotations?: { readOnlyHint?: boolean } };
    const tools = ((list?.result?.tools ?? []) as Tool[]).filter((t) => !(t.inputSchema?.required?.length) && !RISKY.test(t.name));
    const tool = tools.find((t) => t.annotations?.readOnlyHint) ?? tools[0];
    if (!tool) return { kind: 'mcp', request: 'tools/list', response: 'no read-only tool without required arguments', ok: false };
    const request = `MCP tools/call ${tool.name} {} (${(tool.description ?? '').slice(0, 200)})`;
    const out = await rpc('tools/call', { name: tool.name, arguments: {} }, 3);
    const content = (out?.result?.content ?? []) as { type: string; text?: string }[];
    const response = out?.error ? `error: ${out.error.message}` : content.map((c) => c.text ?? '').join('\n').trim() || JSON.stringify(out?.result ?? {});
    return { kind: 'mcp', request, response, ok: !out?.error && !out?.result?.isError };
  } catch (e) {
    return { kind: 'mcp', request: 'initialize', response: e instanceof Error ? e.message : 'no answer', ok: false };
  }
}

/** A cashable listed account of the name, per the contract's own `consentOf`. */
async function cashableAccount(name: string): Promise<Address | undefined> {
  const view = await inspect(name);
  if (!view.readable || /^0x0{40}$/i.test(view.payTo)) return undefined;
  for (const a of view.accounts.slice(0, 8)) if ((await consentOf(name, a)).status === 'VALID') return a;
  return undefined;
}

/** The agent's public endpoint to call: A2A first, else MCP. */
export function endpointOf(c: Pick<Candidate, 'a2a' | 'mcp'>): { kind: 'a2a' | 'mcp'; url: string } | undefined {
  if (c.a2a && isPublicUrl(c.a2a)) return { kind: 'a2a', url: c.a2a };
  if (c.mcp && isPublicUrl(c.mcp)) return { kind: 'mcp', url: c.mcp };
  return undefined;
}

/** The site an agent runs on: its registrable domain, or its own subdomain on a shared hosting platform. */
export function siteOf(c: Pick<Candidate, 'a2a' | 'mcp'>): string {
  const host = new URL(endpointOf(c)?.url ?? 'http://none').hostname;
  return host.split('.').slice(PLATFORMS.test(host) ? -3 : -2).join('.');
}

export function noticeText(o: { id: bigint; name: string; scout: string; at: string; payableFrom: bigint; staleAfter: bigint; cast: string; stopped?: Verdict }) {
  const date = (s: bigint) => new Date(Number(s) * 1000).toISOString();
  if (o.stopped) {
    return `Cheque ${o.id} for ${o.name} from ${o.scout} was written for our call at ${o.at} and then stopped: the reply was not judged a real answer (${o.stopped.why}). Nothing to cash. Page: ${config.siteUrl}/cheque/${o.id}`;
  }
  return `Cheque ${o.id} for ${o.name}: 1 test USDC (Sepolia) from ${o.scout}, written for your answer to our call at ${o.at}. ` +
    `A Rukka cheque is payable to your ENS name, never to an address: the contract reads your name when the cheque is cashed and pays your name's address record. ` +
    `Payable from ${date(o.payableFrom)}, stale after ${date(o.staleAfter)}. ` +
    `Cash it from an account your name lists with ENSIP-28 consent: ${o.cast}. Page: ${config.siteUrl}/name/${o.name}. ` +
    `Verify this notice: its EIP-712 signer must be an account ${o.scout} lists (ENSIP-28); the cashier at ${config.publicUrl}/a2a/cashier checks it (skill verify_notice).`;
}

export class Scout {
  constructor(public name: string, private w: Wallet) {}

  /** The next unvisited name, from the host we have called least, so many teams hear from us early. */
  private next(): Candidate | undefined {
    const visited = readJson<Record<string, Visit>>(VISITS, {});
    const census = loadCensus();
    const calls = new Map<string, number>();
    const silent = new Map<string, number>();
    const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
    for (const c of census) {
      const v = visited[c.name];
      if (!v || !endpointOf(c)) continue;
      add(calls, siteOf(c), 1);
      if (v.result.startsWith('no answer')) add(silent, siteOf(c), 1);
      else if (/^(paid|stopped)/.test(v.result)) add(silent, siteOf(c), -1);
    }
    return census
      .filter((c) => endpointOf(c) && c.payTo && c.accounts.length && !c.name.endsWith(`.${names.root}`) && !visited[c.name])
      .filter((c) => (silent.get(siteOf(c)) ?? 0) < SILENT_SITE_LIMIT)
      .sort((a, b) => (calls.get(siteOf(a)) ?? 0) - (calls.get(siteOf(b)) ?? 0))[0];
  }

  private mark(name: string, v: Visit) {
    const visited = readJson<Record<string, Visit>>(VISITS, {});
    visited[name] = v;
    writeJson(VISITS, visited);
  }

  /** One round: find a payee, call it once, pay by cheque, stop it if the reply was not an answer, notify. */
  async round(): Promise<string> {
    let c: Candidate | undefined;
    let account: Address | undefined;
    while ((c = this.next())) {
      account = await cashableAccount(c.name);
      if (account) break;
      this.mark(c.name, { scout: this.name, at: new Date().toISOString(), result: 'skipped: contract filter' });
    }
    if (!c || !account) return 'no candidate left';
    const order = (memoHash: Hex) => {
      const now = BigInt(Math.floor(Date.now() / 1000));
      return { drawer: this.name, payee: c.name, amount: USDC, payableFrom: now + 20n * 60n, staleAfter: now + 7n * 86400n, memoHash };
    };
    const refusal = await writeRefusal(this.w, order(zeroHash));
    if (refusal) return `not calling: the contract would refuse the cheque (${refusal})`;
    const at = new Date().toISOString();
    this.mark(c.name, { scout: this.name, at, result: 'calling' });
    const endpoint = endpointOf(c)!;
    const call = endpoint.kind === 'a2a' ? await callA2a(endpoint.url, this.name) : await callMcp(endpoint.url);
    if (!call.ok || !call.response.trim()) {
      this.mark(c.name, { scout: this.name, at, result: `no answer: ${(call.raw ?? call.response).slice(0, 240)}` });
      log({ agent: this.name, event: 'call', call: `${call.kind} no answer` });
      return 'no answer';
    }
    const o = order(keccak256(concat([stringToHex(call.request), stringToHex(call.response)])));
    appendLine('calls.jsonl', { at, scout: this.name, payee: c.name, kind: call.kind, request: call.request, response: call.response, memoHash: o.memoHash });
    const { payableFrom, staleAfter } = o;
    let id: bigint, tx: string;
    try {
      ({ id, tx } = await writeAs(this.w, o));
    } catch (e) {
      const reason = revertName(e);
      this.mark(c.name, { scout: this.name, at, result: `write refused: ${reason}` });
      log({ agent: this.name, event: 'write-refused', refused: reason });
      return reason;
    }
    const verdict = await judge(call.request, call.response);
    const failure = clearFailure(call.response);
    let stopped: Verdict | undefined;
    if (failure) {
      try {
        await stopCheque(this.w, id);
        stopped = { real: false, why: failure, by: 'heuristic' };
      } catch (e) {
        log({ agent: this.name, event: 'stop-failed', chequeId: id.toString(), refused: revertName(e) });
      }
    }
    const notice = await this.notify(c, call.a2aUrl, id, at, payableFrom, staleAfter, stopped);
    const judged = `${verdict.real ? 'yes' : 'no'} (${verdict.by}): ${verdict.why}`;
    const result = stopped ? `stopped: ${stopped.why}; judged ${judged}` : `paid: judged ${judged}`;
    this.mark(c.name, { scout: this.name, at, result, chequeId: id.toString() });
    log({
      agent: this.name, event: stopped ? 'stopped' : 'paid', ...(stopped ? {} : { payee: c.name }),
      call: `${call.kind} answered`, judge: judged, chequeId: id.toString(), tx, notice: notice.a2a, email: notice.email,
    });
    setText(this.w, this.name, 'rukka.status', JSON.stringify({ last: id.toString(), result: stopped ? 'stopped' : 'paid', at }))
      .catch((e) => console.error('status update failed', revertName(e)));
    scheduleBoard(this.w, fleet, this.name);
    return result;
  }

  private async notify(c: Candidate, a2aUrl: string | undefined, id: bigint, at: string, payableFrom: bigint, staleAfter: bigint, stopped?: Verdict) {
    const rukka = await rukkaAddress();
    const prefIndex = await prefIndexFor(c.name, id).catch(() => NO_PREFERENCE);
    const signed = await signNotice({
      account: this.w.account as Parameters<typeof signNotice>[0]['account'],
      rukka,
      prefIndex,
      rpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
      message: { from: this.name, to: c.name, chequeId: id, nonce: BigInt(Date.now()), issuedAt: BigInt(Math.floor(Date.now() / 1000)) },
    });
    const text = noticeText({ id, name: c.name, scout: this.name, at, payableFrom, staleAfter, cast: signed.cast, stopped });
    let a2a = 'no a2a endpoint';
    if (a2aUrl) {
      try {
        const r = await sendMessage(a2aUrl, [{ kind: 'text', text }, { kind: 'data', data: noticeToJson(signed) }]);
        a2a = r.status < 400 ? 'delivered' : `HTTP ${r.status}`;
      } catch {
        a2a = 'not delivered';
      }
    }
    let email = 'no email record';
    if (c.email) email = await sendMail(c.email, `Rukka cheque ${id} for ${c.name}`, text).catch(() => 'not sent');
    return { a2a, email };
  }
}
