import { describe, expect, test } from 'bun:test';
import './helpers.ts';
import { handleRpc, replyText, RpcError, sseData, type Message } from '../src/a2a.ts';

const post = (body: unknown) =>
  new Request('http://x/rpc', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) });
const send = (params: unknown, method = 'message/send') => post({ jsonrpc: '2.0', id: 7, method, params });
const msg = { kind: 'message', role: 'user', messageId: 'm1', parts: [{ kind: 'text', text: 'hi' }] };
const echo = async (m: Message): Promise<Message> => ({ ...m, role: 'agent' });

describe('handleRpc', () => {
  test('invalid JSON is a parse error', async () => {
    const j = await (await handleRpc(post('{nope'), echo)).json();
    expect(j.error.code).toBe(-32700);
    expect(j.id).toBeNull();
  });

  test('another method is not found', async () => {
    const j = await (await handleRpc(send({ message: msg }, 'tasks/get'), echo)).json();
    expect(j.error.code).toBe(-32601);
    expect(j.id).toBe(7);
  });

  test('missing message parts is invalid params', async () => {
    for (const params of [{}, { message: { kind: 'message' } }]) {
      const j = await (await handleRpc(send(params), echo)).json();
      expect(j.error.code).toBe(-32602);
    }
  });

  test('a body that is not JSON-RPC 2.0 is an invalid request', async () => {
    const j = await (await handleRpc(post({ id: 1, method: 'message/send' }), echo)).json();
    expect(j.error.code).toBe(-32600);
  });

  test('a thrown RpcError surfaces code, message and data', async () => {
    const boom = async () => { throw new RpcError(-32012, 'DeskLimit', { reason: 'full' }); };
    const j = await (await handleRpc(send({ message: msg }), boom)).json();
    expect(j.error).toEqual({ code: -32012, message: 'DeskLimit', data: { reason: 'full' } });
  });

  test('another thrown error is an internal error', async () => {
    const j = await (await handleRpc(send({ message: msg }), async () => { throw new Error('bad'); })).json();
    expect(j.error).toEqual({ code: -32603, message: 'bad' });
  });

  test('success returns the handler result', async () => {
    const j = await (await handleRpc(send({ message: msg }), echo)).json();
    expect(j.jsonrpc).toBe('2.0');
    expect(j.id).toBe(7);
    expect(j.result.role).toBe('agent');
    expect(j.result.parts).toEqual(msg.parts);
  });
});

describe('replyText', () => {
  test('a Message result', () => {
    const body = JSON.stringify({ result: { kind: 'message', parts: [{ kind: 'text', text: 'hello' }, { kind: 'text', text: 'world' }] } });
    expect(replyText(body)).toBe('hello\nworld');
  });

  test('a Task with status message and artifacts', () => {
    const body = JSON.stringify({
      result: {
        kind: 'task',
        status: { state: 'completed', message: { parts: [{ kind: 'text', text: 'done' }] } },
        artifacts: [{ parts: [{ kind: 'text', text: 'art' }, { kind: 'data', data: { a: 1 } }] }],
      },
    });
    expect(replyText(body)).toBe('done\nart\n{"a":1}');
  });

  test('a JSON-RPC error body', () => {
    expect(replyText(JSON.stringify({ error: { code: -1, message: 'nope' } }))).toBe('error: nope');
    expect(replyText(JSON.stringify({ error: { code: -1 } }))).toBe('error: {"code":-1}');
  });

  test('an SSE body', () => {
    const body = 'event: message\ndata: {"result":{"parts":[{"kind":"text","text":"first"}]}}\n\ndata: {"result":{"parts":[{"kind":"text","text":"last"}]}}\n\n';
    expect(replyText(body)).toBe('last');
  });

  test('a non-JSON body is returned as is', () => {
    expect(replyText('plain text')).toBe('plain text');
  });
});

describe('sseData', () => {
  test('returns the last data payload', () => {
    expect(sseData('data: one\ndata:  two \n')).toBe('two');
  });

  test('returns a body without data lines unchanged', () => {
    expect(sseData('{"a":1}')).toBe('{"a":1}');
  });
});
