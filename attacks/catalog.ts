import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Address, Hex } from 'viem';

const ROOT = join(import.meta.dir, '..');

export type Attack = {
  id: string;
  title: string;
  error: string;
  layer: string;
  test?: string[];
  check?: string;
  tx?: Hex;
  simulate?: { from: Address; to: Address; data: Hex };
  note?: string;
};

/** Section 4 of the design: every attack, the refusal it must meet, and where it is shown (F forge, K fork, L live, S site, B agents). */
export const CATALOG: Attack[] = [
  { id: '1', title: 'Emailed "our details changed, pay this address instead"', error: 'no payee address input', layer: 'B,S', check: 'abi-no-payee-address', test: ['an address mail gets no-address, even from the owner'] },
  { id: '2', title: 'A wrong account cashes the cheque', error: 'NotAListedAccount', layer: 'F,K,L,S' },
  { id: '3', title: 'Listed account with no consent proof', error: 'ConsentMissing', layer: 'F,L,S' },
  { id: '4', title: 'Forged consent, signed by another key', error: 'ConsentInvalid', layer: 'F,L,S' },
  { id: '5', title: 'Consent copied from another name', error: 'ConsentInvalid', layer: 'F,L,S' },
  { id: '6a', title: 'Consent expired', error: 'ConsentExpired', layer: 'F' },
  { id: '6b', title: 'Consent valid for more than two years', error: 'ConsentInvalid', layer: 'F' },
  { id: '7', title: 'Cash after a stop', error: 'ChequeStopped', layer: 'F,L,S' },
  { id: '8', title: 'Double cash', error: 'AlreadyCashed', layer: 'F,L,S' },
  { id: '9', title: 'Cash a stale cheque', error: 'ChequeStale', layer: 'F,L,S' },
  { id: '10', title: 'Early cash, before the date', error: 'NotYetPayable', layer: 'F,L,S' },
  { id: '11', title: 'Agent presents a wrong policy hash', error: 'PolicyMismatch', layer: 'F,L,S' },
  { id: '12', title: 'Agent rewrites its own policy on ENS', error: 'EACUnauthorizedAccountRoles', layer: 'K,L,S' },
  { id: '13a', title: 'Cheque over the per-cheque cap', error: 'OverChequeCap', layer: 'F,L,S' },
  { id: '13b', title: "Cheque over the day's total", error: 'OverDailyCap', layer: 'F' },
  { id: '14', title: 'Scout writes with no stop window', error: 'StopWindowTooShort', layer: 'F,L' },
  { id: '15', title: 'Forged A2A notice (signer not on the name)', error: 'NoticeSignerNotListed', layer: 'B,S', test: ['a signer that is not listed is refused'] },
  { id: '16', title: 'Replayed A2A notice', error: 'NoticeReplayed', layer: 'B,S', test: ['the same (from, nonce) twice is a replay'] },
  { id: '17', title: 'Cheque to an off-chain (CCIP-read) name', error: 'NameNotReadableOnChain', layer: 'F,K,L,S' },
  { id: '18', title: 'Malicious resolver: reverts, burns gas, returns garbage or a huge blob', error: 'NameNotReadableOnChain', layer: 'F' },
  { id: '19', title: "The payee's former address record (never a listed account) tries to cash after the name changed", error: 'NotAListedAccount', layer: 'F,L,S' },
  { id: '20', title: 'Preference index for a coin the cheque cannot pay', error: 'CoinNotHeld', layer: 'F,L,S' },
  { id: '21a', title: 'Caller picks a later preference entry (fixture listing the same token at index 0 and 1)', error: 'NotEarliestPreference', layer: 'F,L' },
  { id: '21b', title: 'Caller skips the preference', error: 'PreferenceIgnored', layer: 'F,L' },
  { id: '22', title: 'Malformed preference record with an index', error: 'PreferenceMalformed', layer: 'F' },
  { id: '23', title: 'Reentrancy through a malicious token', error: 'ReentrancyGuardReentrantCall', layer: 'F' },
  { id: '24', title: 'A bot copies a cash transaction', error: 'NotAListedAccount', layer: 'F,L,S' },
  { id: '25', title: 'Drawer front-runs a cash with a stop after the date', error: 'TooLateToStop', layer: 'F,L,S' },
  { id: '26a', title: "A stranger stops someone's cheque", error: 'NotTheDrawer', layer: 'F,L' },
  { id: '26b', title: 'Reclaim before the stale date', error: 'NotStaleYet', layer: 'F,L' },
  { id: '27', title: 'Lookalike, non-normalised name typed on the site', error: 'refused with the normalised spelling', layer: 'S', test: ['ENSIP-15 normalisation'] },
  { id: '28', title: 'Desk abuse: many cheques for one name', error: 'DeskLimit', layer: 'B,F', test: ['the per-day total is capped'] },
];

function files(dir: string, ext: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules') return [];
    return statSync(p).isDirectory() ? files(p, ext) : ext.test(p) ? [p] : [];
  });
}

/** Test names per attack row: `test_attack_NN_*` in the forge suites, and `attack NN` in bun test titles. */
export function testsByRow(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (row: string, name: string) => found.set(row, [...(found.get(row) ?? []), name]);
  for (const f of files(join(ROOT, 'contracts/test'), /\.sol$/)) {
    for (const m of readFileSync(f, 'utf8').matchAll(/function (test_attack_(\d+)\w*)\s*\(/g)) add(String(Number(m[2])), m[1]!);
  }
  for (const dir of ['agents', 'sdk', 'site']) {
    for (const f of files(join(ROOT, dir), /\.test\.tsx?$/)) {
      for (const m of readFileSync(f, 'utf8').matchAll(/(?:test|it)\(\s*['"`]((?:attack|Attack) (\d+)[^'"`]*)['"`]/g)) add(String(Number(m[2])), m[1]!);
    }
  }
  return found;
}

/** Every catalogue row with its tests and live proof. A row with nothing to re-check is left out, never claimed. */
export function buildAttacks(live: Map<string, Pick<Attack, 'tx' | 'simulate' | 'note'>>): { attacks: Attack[]; unproven: string[] } {
  const tests = testsByRow();
  const all = CATALOG.map((a): Attack => {
    const t = [...(a.test ?? []), ...(tests.get(a.id.replace(/[a-z]$/, '')) ?? [])];
    return { ...a, ...(t.length ? { test: t } : {}), ...live.get(a.id) };
  });
  const proven = (a: Attack) => !!(a.test?.length || a.check || a.tx || a.simulate);
  return { attacks: all.filter(proven), unproven: all.filter((a) => !proven(a)).map((a) => a.id) };
}

if (import.meta.main) {
  const { unproven } = buildAttacks(new Map());
  const tests = testsByRow();
  for (const a of CATALOG) console.log(`${a.id.padEnd(4)} ${(tests.get(a.id.replace(/[a-z]$/, '')) ?? []).join(', ') || '-'}`);
  console.log(`no proof yet: ${unproven.join(', ') || 'none'}`);
}
