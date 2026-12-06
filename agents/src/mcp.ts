import { RPC, RpcError } from './a2a.ts';
import { chequesFor, type Cashier } from './cashier.ts';
import { config, names } from './config.ts';
import { payability } from './payability.ts';

const PROTOCOL = '2025-06-18';

const tools = [
  {
    name: 'pay_name',
    description: 'Write a 1 test USDC Rukka cheque (Sepolia) payable to an ENS name, never to an address. The public desk: once per name per day, 40 a day. Cash it from an account the name lists (ENSIP-28); the money goes to the name\'s address record.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'ENS name readable on-chain on Sepolia, e.g. yourname.eth' },
        amount: { type: 'number', description: 'Test USDC; the desk writes 1' },
        memo: { type: 'string', description: 'Optional memo; its hash goes on the cheque' },
      },
      required: ['name'],
    },
  },
  {
    name: 'cheques_for',
    description: 'Open Rukka cheques payable to an ENS name, with calldata and a cast line to cash each one.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'payability_check',
    description: 'Whether the Rukka contract can pay an ENS name today: readable on-chain, address record, ENSIP-28 consent status of each listed account with how to fix it, and the ENSIP-31 coin it would pick.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'about',
    description: 'What Rukka is and how to cash a cheque.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
];

const ABOUT =
  `Rukka is a cheque for AI agents, payable to an ENS name and never to an address. The contract reads the name when the cheque is cashed: ` +
  `only an account the name lists with signed ENSIP-28 consent may cash, and the money goes to the name's address record that day. ` +
  `Site: ${config.siteUrl}. Cashier: ${names.cashier}.`;

const text = (t: string, isError = false) => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError: true } : {}) });

/** Minimal MCP server over streamable HTTP (JSON responses, no sessions). */
export async function handleMcp(req: Request, cashier: Cashier): Promise<Response> {
  let body: { id?: string | number | null; method?: string; params?: { name?: string; arguments?: Record<string, unknown> } };
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: '2.0', id: null, error: { code: RPC.parse, message: 'Parse error' } });
  }
  if (body.id === undefined) return new Response(null, { status: 202 });
  const ok = (result: unknown) => Response.json({ jsonrpc: '2.0', id: body.id, result });
  switch (body.method) {
    case 'initialize':
      return ok({ protocolVersion: PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: names.cashier, version: '1.0.0' }, instructions: ABOUT });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools });
    case 'tools/call': {
      const args = body.params?.arguments ?? {};
      const name = String(args.name ?? '').trim().toLowerCase();
      try {
        if (body.params?.name === 'about') return ok(text(ABOUT));
        if (body.params?.name === 'cheques_for') {
          const open = await chequesFor(name);
          return ok({ ...text(open.length ? JSON.stringify(open) : `No open cheques for ${name}.`), structuredContent: { name, cheques: open } });
        }
        if (body.params?.name === 'payability_check') {
          const p = await payability(name);
          return ok({ ...text(p.summary), structuredContent: p });
        }
        if (body.params?.name === 'pay_name') {
          const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'mcp';
          const r = await cashier.desk(name, ip, typeof args.memo === 'string' ? args.memo.slice(0, 500) : '');
          return ok({ ...text(`Wrote cheque ${r.chequeId}: 1 test USDC payable to ${r.name}. ${r.page}`), structuredContent: r });
        }
        return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: RPC.invalidParams, message: `Unknown tool: ${body.params?.name}` } });
      } catch (e) {
        const reason = e instanceof RpcError ? `${e.message}${(e.data as { reason?: string })?.reason ? `: ${(e.data as { reason: string }).reason}` : ''}` : e instanceof Error ? e.message : 'failed';
        return ok(text(reason, true));
      }
    }
    default:
      return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: RPC.methodNotFound, message: `Method not found: ${body.method}` } });
  }
}
