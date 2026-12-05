import { describe, expect, test } from 'bun:test';
import './helpers.ts';
import { addressOf, decide, isOwnerMail, mentionsAddress, parseByRules, type MailIntent, type MailMessage } from '../src/mail.ts';

const OWNER = ['owner@example.com'];
const ownerMail = (extra: Partial<MailMessage> = {}): MailMessage => ({
  message_id: 'm1',
  from: 'Owner <owner@example.com>',
  subject: 'cheque',
  authentication_results: { dmarc: 'pass' },
  ...extra,
});
const intent = (o: Partial<MailIntent> = {}): MailIntent => ({ intent: 'pay', payeeName: 'bob.eth', amount: 2, memo: null, asksAboutAddress: false, ...o });

describe('mentionsAddress', () => {
  test.each([
    'send it to 0x1111111111111111111111111111111111111111',
    'our details changed, pay this address instead',
    'please use our new wallet address',
  ])('true: %s', (t) => expect(mentionsAddress(t)).toBe(true));

  test('false for a plain payment request', () => {
    expect(mentionsAddress('pay alice.eth 1 USDC')).toBe(false);
  });
});

describe('parseByRules', () => {
  test('reads a payment request', () => {
    expect(parseByRules('pay bob.eth 2 USDC memo: lunch')).toEqual({
      intent: 'pay', payeeName: 'bob.eth', amount: 2, memo: 'lunch', asksAboutAddress: false,
    });
  });

  test('other mail has no intent', () => {
    expect(parseByRules('hello there')).toEqual({ intent: 'other', payeeName: null, amount: null, memo: null, asksAboutAddress: false });
  });

  test('lowercases the name and flags addresses', () => {
    const p = parseByRules('send 1.5 usdc to Alice.ETH at 0x1111111111111111111111111111111111111111');
    expect(p.payeeName).toBe('alice.eth');
    expect(p.amount).toBe(1.5);
    expect(p.asksAboutAddress).toBe(true);
  });
});

describe('addressOf', () => {
  test('takes the bracketed address, lowercased', () => {
    expect(addressOf('Owner <Owner@Example.com>')).toBe('owner@example.com');
    expect(addressOf('plain@example.com')).toBe('plain@example.com');
  });
});

describe('isOwnerMail', () => {
  test('from mismatch is not the owner', () => {
    expect(isOwnerMail(ownerMail({ from: 'eve@example.com' }), OWNER)).toBe(false);
  });

  test('any address on the allow-list is the owner', () => {
    expect(isOwnerMail(ownerMail(), ['other@example.org', 'owner@example.com'])).toBe(true);
  });

  test('no owner configured is never the owner', () => {
    expect(isOwnerMail(ownerMail(), [])).toBe(false);
  });

  test('the unauthenticated label is refused', () => {
    expect(isOwnerMail(ownerMail({ labels: ['unauthenticated'] }), OWNER)).toBe(false);
  });

  test('dmarc pass is accepted', () => {
    expect(isOwnerMail(ownerMail(), OWNER)).toBe(true);
  });

  test('dkim pass with an aligned domain is accepted', () => {
    const m = ownerMail({ authentication_results: { dkim: 'pass', dkim_domain: 'example.com' } });
    expect(isOwnerMail(m, OWNER)).toBe(true);
  });

  test('dkim pass with another domain is refused', () => {
    const m = ownerMail({ authentication_results: { dkim: 'pass', dkim_domain: 'evil.com' } });
    expect(isOwnerMail(m, OWNER)).toBe(false);
  });

  test('no passing check is refused', () => {
    expect(isOwnerMail(ownerMail({ authentication_results: { spf: 'pass' } }), OWNER)).toBe(false);
  });
});

describe('decide', () => {
  test('an address mail gets no-address, even from the owner', () => {
    expect(decide(ownerMail(), intent({ asksAboutAddress: true }), OWNER)).toEqual({ kind: 'no-address' });
  });

  test('a stranger gets a polite reply', () => {
    expect(decide(ownerMail({ from: 'eve@example.com' }), intent(), OWNER)).toEqual({ kind: 'polite' });
  });

  test('the owner without a name is asked for one', () => {
    expect(decide(ownerMail(), intent({ payeeName: null }), OWNER)).toEqual({ kind: 'ask-name' });
    expect(decide(ownerMail(), intent({ intent: 'other' }), OWNER)).toEqual({ kind: 'ask-name' });
    expect(decide(ownerMail(), intent({ payeeName: 'Not Normal.eth' }), OWNER)).toEqual({ kind: 'ask-name' });
  });

  test('the owner paying a name writes a cheque', () => {
    const d = decide(ownerMail(), parseByRules('pay bob.eth 2 USDC'), OWNER);
    expect(d).toEqual({ kind: 'write', payee: 'bob.eth', amount: 2_000_000n, memo: 'cheque' });
  });

  test('no amount defaults to 1 USDC', () => {
    const d = decide(ownerMail(), intent({ amount: null, memo: 'rent' }), OWNER);
    expect(d).toEqual({ kind: 'write', payee: 'bob.eth', amount: 1_000_000n, memo: 'rent' });
  });
});
