import { config, userAgent } from './config.ts';

export type Part = { kind: 'text'; text: string } | { kind: 'data'; data: Record<string, unknown> };
export type Message = { kind: 'message'; role: 'user' | 'agent'; messageId: string; parts: Part[]; contextId?: string };
export type Skill = { id: string; name: string; description: string; tags: string[]; examples?: string[] };
export type AgentCard = {
  protocolVersion: string;
  name: string;
  description: string;
  url: string;
  preferredTransport: 'JSONRPC';
  version: string;
  provider: { organization: string; url: string };
  capabilities: { streaming: boolean; pushNotifications: boolean };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: Skill[];
};

export class RpcError extends Error {
  constructor(public code: number, message: string, public data?: unknown) {
    super(message);
  }
}

export const RPC = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  noticeSignerNotListed: -32010,
  noticeReplayed: -32011,
  deskLimit: -32012,
} as const;

export function agentCard(o: { name: string; description: string; path: string; skills: Skill[] }): AgentCard {
  return {
    protocolVersion: '0.3.0',
    name: o.name,
    description: o.description,
    url: `${config.publicUrl}${o.path}`,
    preferredTransport: 'JSONRPC',
    version: '1.0.0',
    provider: { organization: 'Rukka', url: config.siteUrl },
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ['text/plain', 'application/json'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills: o.skills,
  };
}

export const reply = (parts: Part[], contextId?: string): Message => ({
  kind: 'message', role: 'agent', messageId: crypto.randomUUID(), parts, ...(contextId ? { contextId } : {}),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v)), {
    status, headers: { 'content-type': 'application/json' },
  });

/** JSON-RPC 2.0 endpoint for A2A `message/send`. */
export async function handleRpc(req: Request, onMessage: (m: Message, req: Request) => Promise<Message>): Promise<Response> {
  let body: { jsonrpc?: string; id?: string | number | null; method?: string; params?: { message?: Message } };
  try {
    body = await req.json();
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: RPC.parse, message: 'Parse error' } });
  }
  const id = body?.id ?? null;
  const fail = (code: number, message: string, data?: unknown) => json({ jsonrpc: '2.0', id, error: { code, message, ...(data === undefined ? {} : { data }) } });
  if (body?.jsonrpc !== '2.0' || typeof body.method !== 'string') return fail(RPC.invalidRequest, 'Invalid Request');
  if (body.method !== 'message/send') return fail(RPC.methodNotFound, `Method not found: ${body.method}`);
  const m = body.params?.message;
  if (!m || !Array.isArray(m.parts)) return fail(RPC.invalidParams, 'params.message.parts is required');
  try {
    return json({ jsonrpc: '2.0', id, result: await onMessage(m, req) });
  } catch (e) {
    if (e instanceof RpcError) return fail(e.code, e.message, e.data);
    return fail(RPC.internal, e instanceof Error ? e.message : 'Internal error');
  }
}

export const textOf = (m: Message) => m.parts.filter((p) => p.kind === 'text').map((p) => (p as { text: string }).text).join('\n');
export const dataOf = (m: Message) => m.parts.filter((p) => p.kind === 'data').map((p) => (p as { data: Record<string, unknown> }).data);

/** One outbound HTTP request with our manners: 10 s limit, our User-Agent, no retries. */
export async function politeFetch(url: string, init: RequestInit = {}): Promise<{ status: number; body: string; headers: Headers }> {
  const res = await fetch(url, {
    ...init,
    redirect: 'follow',
    signal: AbortSignal.timeout(config.scouts.callTimeoutMs),
    headers: { 'user-agent': userAgent, accept: 'application/json, text/event-stream', ...(init.headers ?? {}) },
  });
  const body = (await res.text()).slice(0, 64_000);
  return { status: res.status, body, headers: res.headers };
}

export async function sendMessage(url: string, parts: Part[]) {
  const payload = {
    jsonrpc: '2.0', id: crypto.randomUUID(), method: 'message/send',
    params: { message: { kind: 'message', role: 'user', messageId: crypto.randomUUID(), parts } },
  };
  return politeFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
}

/** The visible text of an A2A reply (a Message, or a Task's status message and artifacts). */
export function replyText(body: string): string {
  let j: { result?: Record<string, unknown>; error?: { message?: string } };
  try {
    j = JSON.parse(sseData(body));
  } catch {
    return body;
  }
  if (j.error) return `error: ${j.error.message ?? JSON.stringify(j.error)}`;
  const r = j.result ?? {};
  type AnyPart = { kind?: string; type?: string; text?: string; data?: unknown };
  const parts: AnyPart[] = [
    ...((r.parts as AnyPart[]) ?? []),
    ...(((r.status as { message?: { parts?: AnyPart[] } })?.message?.parts) ?? []),
    ...(((r.artifacts as { parts?: AnyPart[] }[]) ?? []).flatMap((a) => a.parts ?? [])),
  ];
  const text = parts
    .map((p) => ((p.kind ?? p.type) === 'text' ? p.text ?? '' : (p.kind ?? p.type) === 'data' ? JSON.stringify(p.data) : ''))
    .join('\n')
    .trim();
  return text || (j.result === undefined ? '' : JSON.stringify(j.result).slice(0, 8000));
}

/** A response that came back as server-sent events: the last `data:` payload. */
export function sseData(body: string): string {
  if (!body.includes('data:')) return body;
  const lines = body.split('\n').filter((l) => l.startsWith('data:'));
  return lines.length ? lines[lines.length - 1]!.slice(5).trim() : body;
}
