import { agentCard, handleRpc, reply, RPC, RpcError } from './a2a.ts';
import { Cashier, CASHIER_PATH, cashierCard } from './cashier.ts';
import { loadCensus, refreshCensus } from './census.ts';
import { wallet } from './chain.ts';
import { config, names } from './config.ts';
import { deskToday } from './desk.ts';
import { publicLog } from './log.ts';
import { MailDoor } from './mail.ts';
import { handleMcp } from './mcp.ts';
import { Scout, scoutTotals } from './scout.ts';

const cashierWallet = config.keys.cashier ? wallet(config.keys.cashier) : undefined;
const cashier = new Cashier(cashierWallet);
/** Scouts that pay outside agents; scout-1's daily cap is left for the live attack exhibits. */
const scouts = names.scouts.flatMap((name, i) => {
  const k = config.keys.scouts[i];
  return k && config.scouts.outreach.includes(i + 1) ? [new Scout(name, wallet(k))] : [];
});

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 1), { status, headers: { 'content-type': 'application/json', ...CORS } });

const withCors = (r: Response) => {
  for (const [k, v] of Object.entries(CORS)) r.headers.set(k, v);
  return r;
};

const scoutCard = (name: string) =>
  agentCard({
    name,
    description: `Rukka scout. It finds agents through their ENS records, calls each one once, and pays for a real answer with a cheque made out to the agent's ENS name (never an address). Its notices are EIP-712 signed by an account ${name} lists (ENSIP-28).`,
    path: `/a2a/${name.split('.')[0]}`,
    skills: [{ id: 'recent_cheques', name: 'Recent cheques', tags: ['log'], description: 'What this scout paid recently, from the public log.', examples: ['recent'] }],
  });

const scoutByPath = new Map(names.scouts.map((n) => [`/a2a/${n.split('.')[0]}`, n]));

function recentFor(agent: string) {
  return publicLog().trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.agent === agent).slice(-10);
}

const server = Bun.serve({
  port: config.port,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

    if (path === '/') {
      return json({
        service: 'Rukka agents', site: config.siteUrl,
        agents: { cashier: { name: names.cashier, card: `${config.publicUrl}${CASHIER_PATH}/.well-known/agent-card.json` }, scouts: names.scouts },
        endpoints: { totals: 'GET /totals', desk: 'POST /desk {"name":"yourname.eth"}', log: 'GET /log (JSON lines)', mcp: 'POST /mcp (tools: pay_name, cheques_for, payability_check, about)' },
      });
    }
    if (path === '/health') return json({ ok: true, desk: deskToday(), scouts: scouts.length, mail: !!config.mail.key });
    if (path === '/totals') return json({ scouts: scoutTotals(), desk: deskToday() });
    if (path === '/log') return new Response(publicLog(), { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', ...CORS } });

    if (path === '/desk' && req.method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as { name?: string };
      const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
      try {
        return json(await cashier.desk(String(body.name ?? ''), ip));
      } catch (e) {
        if (e instanceof RpcError) return json({ error: e.message, ...(e.data as object) }, e.code === RPC.deskLimit ? 429 : 422);
        return json({ error: 'desk failed' }, 500);
      }
    }

    if (path === '/mcp' && req.method === 'POST') return withCors(await handleMcp(req, cashier));
    if (path === `${CASHIER_PATH}/.well-known/agent-card.json` || path === `${CASHIER_PATH}/.well-known/agent.json`) return json(cashierCard());
    if (path === CASHIER_PATH && req.method === 'POST') return withCors(await handleRpc(req, (m, r) => cashier.onMessage(m, r)));

    for (const [p, name] of scoutByPath) {
      if (path === `${p}/.well-known/agent-card.json` || path === `${p}/.well-known/agent.json`) return json(scoutCard(name));
      if (path === p && req.method === 'POST') {
        return withCors(await handleRpc(req, async (m) => {
          const recent = recentFor(name);
          return reply([
            { kind: 'text', text: recent.length ? `${name}: last ${recent.length} log entries attached.` : `${name} has not paid anyone yet.` },
            { kind: 'data', data: { recent } },
          ], m.contextId);
        }));
      }
    }
    return json({ error: 'not found' }, 404);
  },
});

console.log(`rukka-agents on :${server.port} | cashier key ${cashierWallet ? 'set' : 'missing'} | scouts ${scouts.length} | mail ${config.mail.key ? 'on' : 'off'}`);

new MailDoor(cashierWallet).start();

if (config.scouts.on && scouts.length) {
  const refresh = async () => {
    try {
      const r = await refreshCensus();
      console.log(`census: ${r.added} new names, ${r.total} in all`);
    } catch (e) {
      console.error('census failed', e instanceof Error ? e.message : e);
    }
  };
  if (!loadCensus().length) await refresh();
  setInterval(refresh, 30 * 60_000);
  let turn = 0;
  let busy = false;
  let stopping = false;
  const step = Math.max(10_000, Math.floor(config.scouts.intervalMs / scouts.length));
  const tick = async () => {
    if (stopping) return;
    const s = scouts[turn++ % scouts.length]!;
    busy = true;
    try {
      console.log(`${s.name}: ${await s.round()}`);
    } catch (e) {
      console.error(`${s.name} round failed`, e instanceof Error ? e.message : e);
    }
    busy = false;
    if (stopping) process.exit(0);
    setTimeout(tick, step);
  };
  setTimeout(tick, 90_000);
  process.on('SIGTERM', () => {
    stopping = true;
    if (!busy) process.exit(0);
    console.log('stopping after the current scout round');
  });
}
