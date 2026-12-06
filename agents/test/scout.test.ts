import { describe, expect, test } from 'bun:test';
import { config } from './helpers.ts';

const { isPublicUrl, questionFor, noticeText, siteOf } = await import('../src/scout.ts');

describe('isPublicUrl', () => {
  test.each([
    'http://localhost:3000/a2a',
    'http://127.0.0.1/a2a',
    'http://10.1.2.3/a2a',
    'http://192.168.1.5/a2a',
    'http://172.16.0.1/a2a',
    'http://100.64.0.1/a2a',
    'https://box.tailcdec7a.ts.net/a2a',
    'ftp://agent.example.com/a2a',
    'not a url',
  ])('false: %s', (u) => expect(isPublicUrl(u)).toBe(false));

  test.each(['https://agent.example.com/a2a', 'http://8.8.8.8/a2a', 'http://172.32.0.1/a2a'])('true: %s', (u) =>
    expect(isPublicUrl(u)).toBe(true));
});

describe('questionFor', () => {
  const skill = (o: object) => ({ id: 's', name: 'Quotes', description: 'Quotes token prices', tags: [], ...o });

  test('uses the first example of the agent', () => {
    const card = { skills: [skill({ examples: ['What is the ETH price?', 'And BTC?'] })] };
    expect(questionFor(card, 'scout-1.rukka.eth')).toBe('What is the ETH price?');
  });

  test('skips risky examples', () => {
    const card = { skills: [skill({ examples: ['transfer 5 ETH to bob', 'What is the ETH price?'] })] };
    expect(questionFor(card, 'scout-1.rukka.eth')).toBe('What is the ETH price?');
  });

  test('falls back to the skill description', () => {
    const card = { skills: [skill({ examples: ['transfer 5 ETH to bob'] })] };
    const q = questionFor(card, 'scout-1.rukka.eth');
    expect(q).toContain('scout-1.rukka.eth');
    expect(q).toContain('"Quotes" skill');
    expect(q).toContain('Quotes token prices');
  });

  test('asks what the agent can do when there is no card', () => {
    expect(questionFor(undefined, 'scout-2.rukka.eth')).toContain('what can you do');
  });
});

describe('noticeText', () => {
  const base = {
    id: 12n,
    name: 'alice.eth',
    scout: 'scout-1.rukka.eth',
    at: '2026-12-06T10:00:00.000Z',
    payableFrom: 1_800_000_000n,
    staleAfter: 1_800_600_000n,
    cast: 'cast send 0xabc "cash(uint256,uint256)" 12 1',
  };

  test('paid text has the cast line and the name page', () => {
    const t = noticeText(base);
    expect(t).toContain(base.cast);
    expect(t).toContain(`${config.siteUrl}/name/alice.eth`);
    expect(t).toContain('Cheque 12 for alice.eth');
    expect(t).toContain('verify_notice');
    expect(t).not.toMatch(/prize|submission/i);
  });

  test('stopped text says stopped', () => {
    const t = noticeText({ ...base, stopped: { real: false, why: 'empty reply', by: 'heuristic' } });
    expect(t).toContain('stopped');
    expect(t).toContain('empty reply');
    expect(t).toContain(`${config.siteUrl}/cheque/12`);
    expect(t).not.toContain(base.cast);
  });
});

describe('siteOf', () => {
  test('groups subdomains of one domain', () => {
    expect(siteOf({ a2a: '', mcp: 'https://research--agentflare.leofranklin.me/mcp' })).toBe('leofranklin.me');
    expect(siteOf({ a2a: '', mcp: 'https://shop.leofranklin.me/mcp' })).toBe('leofranklin.me');
  });

  test('keeps teams apart on shared hosting platforms', () => {
    expect(siteOf({ a2a: 'https://spear-blush.vercel.app/a', mcp: '' })).toBe('spear-blush.vercel.app');
    expect(siteOf({ a2a: 'https://odds-network.mathew.workers.dev/x', mcp: '' })).toBe('mathew.workers.dev');
  });
});
