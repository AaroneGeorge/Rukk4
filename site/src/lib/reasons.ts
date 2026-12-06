import { zeroAddress, type Address } from 'viem';
import type { Cheque, DecodedError } from '@sdk/index';
import { day, dayTime, money, short } from './format';

const s = (v: unknown) => String(v);
const ts = (v: unknown) => (typeof v === 'bigint' ? dayTime(v) : s(v));

const PLAIN: Record<string, (a: readonly unknown[]) => string> = {
  NameMalformed: () => 'The name is not a valid DNS-encoded ENS name.',
  NameNotReadableOnChain: () => 'A contract cannot read this name on-chain (it has no resolver, or its records live off-chain).',
  AmountZero: () => 'The amount is zero.',
  DatesInvalid: () => 'The dates do not fit: the stale date must fall after the pay date and within a year of it.',
  NotAListedAccount: (a) => `${short(s(a[0]))} is not an account this name lists, so it may not cash.`,
  ConsentMissing: (a) => `${short(s(a[0]))} is listed, but the name holds no signed consent for it.`,
  ConsentExpired: (a) => `The account's signed consent expired on ${ts(a[0])}.`,
  ConsentInvalid: (a) => `The consent signature for ${short(s(a[0]))} does not check out (wrong signer, name or chain).`,
  PolicyMissing: () => 'The drawer name has no rukka.policy record.',
  PolicyMismatch: () => 'The policy hash presented is not the policy on the drawer’s name.',
  OverChequeCap: (a) => `${money(a[0] as bigint)} is over the policy’s cap of ${money(a[1] as bigint)} per cheque.`,
  OverDailyCap: (a) => `This would bring today’s total to ${money(a[0] as bigint)}, over the daily cap of ${money(a[1] as bigint)}.`,
  StopWindowTooShort: (a) => `The pay date leaves no time to stop it; the earliest allowed is ${ts(a[1])}.`,
  FloatTooLow: (a) => `The float holds ${money(a[0] as bigint)}; the cheque needs ${money(a[1] as bigint)}.`,
  NoSuchCheque: (a) => `There is no cheque number ${s(a[0])}.`,
  AlreadyCashed: () => 'This cheque has already been paid.',
  ChequeStopped: () => 'The drawer stopped this cheque.',
  ChequeReclaimed: () => 'The drawer took the money back after the cheque went stale.',
  NotYetPayable: (a) => `The cheque is dated ${ts(a[0])}; it cannot be cashed before then.`,
  ChequeStale: (a) => `The cheque went stale on ${ts(a[0])}.`,
  NoAddressRecord: () => 'The name has no Sepolia address record, so there is nowhere to pay.',
  PreferenceMalformed: () => 'The name’s payment-preference record is malformed, so no index may be given.',
  CoinNotHeld: (a) => `Preference entry ${s(a[0])} is a coin this cheque cannot pay.`,
  NotEarliestPreference: (a) => `Entry ${s(a[0])} was given; the name prefers entry ${s(a[1])}.`,
  PreferenceIgnored: (a) => `The name states a preference (entry ${s(a[0])}); it may not be skipped.`,
  NotTheDrawer: (a) => `${short(s(a[0]))} did not draw this cheque.`,
  TooLateToStop: (a) => `The cheque became payable on ${ts(a[0])}; it can no longer be stopped.`,
  NotStaleYet: (a) => `The cheque is good until ${ts(a[0])}; it can be taken back only after that.`,
  NotTender: () => 'This token is not accepted by the chequebook.',
  EACUnauthorizedAccountRoles: (a) => `ENS refused: ${short(s(a[2]))} holds no role to edit this record.`,
  ReentrancyGuardReentrantCall: () => 'A token tried to call back into the chequebook mid-payment; the guard refused it.',
  ERC20InsufficientBalance: (a) => `Not enough test USDC: the wallet holds ${money(a[1] as bigint)}, needs ${money(a[2] as bigint)}.`,
  ERC20InsufficientAllowance: (a) => `The chequebook may draw ${money(a[1] as bigint)}; it needs ${money(a[2] as bigint)}. Approve first.`,
};

export function plainReason(d: DecodedError): string {
  const f = PLAIN[d.name];
  return f ? f(d.args) : d.name;
}

export const consentWords: Record<string, string> = {
  VALID: 'may cash',
  NOT_LISTED: 'not listed',
  MISSING: 'listed, no signed consent',
  EXPIRED: 'consent expired',
  INVALID: 'consent signature fails',
};

export function consentSentence(status: string, expiresAt: bigint): string {
  if (status === 'VALID') return `Signed consent, good until ${day(expiresAt)}.`;
  if (status === 'EXPIRED') return `Signed consent expired on ${day(expiresAt)}.`;
  return consentWords[status] ?? status;
}

/** Plain words for a `quoteCash` refusal, which carries only the error selector. */
export function quoteSentence(refusal: string, c: Cheque, account: Address | undefined): string {
  const args: Record<string, readonly unknown[]> = {
    NotAListedAccount: [account ?? zeroAddress],
    ConsentMissing: [account ?? zeroAddress],
    ConsentInvalid: [account ?? zeroAddress],
    NotYetPayable: [c.payableFrom],
    ChequeStale: [c.staleAfter],
    NoSuchCheque: [c.id],
  };
  if (refusal === 'ConsentExpired') return 'Your account’s signed consent on this name has expired.';
  return plainReason({ name: refusal, args: args[refusal] ?? [], selector: '0x', data: '0x' });
}
