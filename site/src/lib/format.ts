import { formatUnits, type Address, type Hex } from 'viem';
import type { ChequeStatusName } from '@sdk/index';
import { ETHERSCAN } from '../config';

export const short = (a: string, head = 6, tail = 4) => (a.length <= head + tail + 1 ? a : `${a.slice(0, head)}…${a.slice(-tail)}`);

export const txUrl = (hash: Hex) => `${ETHERSCAN}/tx/${hash}`;
export const addressUrl = (a: Address) => `${ETHERSCAN}/address/${a}`;

export function money(amount: bigint, decimals = 6): string {
  const s = formatUnits(amount, decimals);
  const [whole, frac = ''] = s.split('.');
  const grouped = Number(whole).toLocaleString('en-GB');
  return `${grouped}.${frac.padEnd(2, '0').slice(0, Math.max(2, frac.replace(/0+$/, '').length))}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function day(ts: bigint | number): string {
  const d = new Date(Number(ts) * 1000);
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function dayTime(ts: bigint | number): string {
  const d = new Date(Number(ts) * 1000);
  return `${day(ts)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function under1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const rest = r < 20 ? ONES[r]! : `${TENS[Math.floor(r / 10)]}${r % 10 ? `-${ONES[r % 10]}` : ''}`;
  if (!h) return rest;
  return r ? `${ONES[h]} hundred and ${rest}` : `${ONES[h]} hundred`;
}

export function amountInWords(amount: bigint, decimals = 6): string {
  const unit = 10n ** BigInt(decimals);
  const whole = amount / unit;
  const cents = Number(((amount % unit) * 100n) / unit);
  let words: string;
  if (whole >= 1_000_000_000n) words = whole.toLocaleString('en-GB');
  else {
    const n = Number(whole);
    const parts: string[] = [];
    if (n >= 1_000_000) parts.push(`${under1000(Math.floor(n / 1_000_000))} million`);
    if (n % 1_000_000 >= 1000) parts.push(`${under1000(Math.floor((n % 1_000_000) / 1000))} thousand`);
    if (n % 1000 || !parts.length) parts.push(under1000(n % 1000));
    words = parts.join(' ');
  }
  return `${words[0]!.toUpperCase()}${words.slice(1)} and ${String(cents).padStart(2, '0')}/100`;
}

export type Shown = 'open' | 'paid' | 'stopped' | 'stale' | 'reclaimed';

export function shownStatus(status: ChequeStatusName, staleAfter: bigint, now = BigInt(Math.floor(Date.now() / 1000))): Shown {
  if (status === 'Cashed') return 'paid';
  if (status === 'Stopped') return 'stopped';
  if (status === 'Reclaimed') return 'reclaimed';
  return now > staleAfter ? 'stale' : 'open';
}

export const statusWord: Record<Shown, string> = {
  open: 'Open',
  paid: 'Paid',
  stopped: 'Stopped',
  stale: 'Stale',
  reclaimed: 'Reclaimed',
};
