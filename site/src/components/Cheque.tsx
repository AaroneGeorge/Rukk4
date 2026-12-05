import type { Address, Hex } from 'viem';
import { CHAIN_ID } from '../config';
import { amountInWords, day, money, short, type Shown } from '../lib/format';
import { GuillocheFrame, Rosette } from './Guilloche';
import { Stamp, type StampKind } from './Stamp';

export type ChequeFace = {
  id?: bigint;
  payeeName: string;
  amount: bigint;
  symbol: string;
  decimals: number;
  payableFrom: bigint;
  staleAfter: bigint;
  memoHash: Hex;
  drawer: string;
  chequebook?: Address;
  shown?: Shown;
  stampLine?: string;
};

const STAMP: Partial<Record<Shown, StampKind>> = { paid: 'paid', stopped: 'stopped', stale: 'stale', reclaimed: 'stale' };

function Transit() {
  return (
    <svg className="micr-sym" viewBox="0 0 12 16" aria-hidden="true">
      <rect x="1" y="1" width="2.4" height="14" />
      <rect x="6" y="2" width="5" height="4.6" />
      <rect x="6" y="9.4" width="5" height="4.6" />
    </svg>
  );
}

function OnUs() {
  return (
    <svg className="micr-sym" viewBox="0 0 14 16" aria-hidden="true">
      <rect x="1" y="2" width="3.2" height="12" />
      <rect x="5.4" y="2" width="3.2" height="12" />
      <rect x="9.8" y="2" width="3.2" height="7" />
    </svg>
  );
}

export function Cheque({ face, children }: { face: ChequeFace; children?: React.ReactNode }) {
  const number = face.id !== undefined ? face.id.toString().padStart(6, '0') : '······';
  const stamp = face.shown ? STAMP[face.shown] : undefined;
  const amount = face.amount > 0n ? money(face.amount, face.decimals) : '';
  const book = face.chequebook ? face.chequebook.slice(2).toLowerCase() : '0'.repeat(40);
  return (
    <article className="cheque" aria-label={`Cheque ${face.id ?? 'draft'} payable to ${face.payeeName || 'a name'}`}>
      <aside className="stub">
        <div className="stub-no num">No. {number}</div>
        <dl>
          <dt>Date</dt>
          <dd className="num">{day(face.payableFrom)}</dd>
          <dt>To</dt>
          <dd className="hand">{face.payeeName || '—'}</dd>
          <dt>Amount</dt>
          <dd className="num">
            {amount || '—'} <span className="muted">{face.symbol}</span>
          </dd>
          <dt>Memo</dt>
          <dd className="num">{/^0x0+$/.test(face.memoHash) ? '—' : short(face.memoHash, 8, 4)}</dd>
          <dt>Stale</dt>
          <dd className="num">{day(face.staleAfter)}</dd>
        </dl>
      </aside>
      <div className="perf" aria-hidden="true" />
      <div className="face">
        <GuillocheFrame />
        <Rosette />
        <header className="face-head">
          <div>
            <div className="bank">Rukka Chequebook</div>
            <div className="bank-sub">Sepolia · payable to an ENS name, never an address</div>
          </div>
          <div className="face-meta">
            <div className="num">No. {number}</div>
            <div className="date">
              <span className="smallcaps">Date</span> <span className="hand">{day(face.payableFrom)}</span>
            </div>
          </div>
        </header>
        <div className="pay-row">
          <span className="pay-label">Pay</span>
          <span className="pay-line hand">{face.payeeName}</span>
          <span className="amount-box num">
            <span className="cur">{face.symbol}</span>
            {amount || '0.00'}
          </span>
        </div>
        <div className="words-row">
          <span className="hand">{face.amount > 0n ? amountInWords(face.amount, face.decimals) : ''}</span>
          <span className="words-unit smallcaps">test dollars</span>
        </div>
        <div className="foot-row">
          <div className="memo">
            <span className="smallcaps">Memo</span> <span className="num">{short(face.memoHash, 10, 6)}</span>
            <div className="small muted">
              Good until <span className="num">{day(face.staleAfter)}</span>
            </div>
          </div>
          <div className="sign">
            <span className="hand">{face.drawer}</span>
            <span className="smallcaps sign-label">Drawer</span>
          </div>
        </div>
        <div className="micr num" aria-label={`Cheque ${number}, chain ${CHAIN_ID}, chequebook ${face.chequebook ?? 'unknown'}`}>
          <OnUs />
          {number}
          <OnUs />
          <span className="gap" />
          <Transit />
          {CHAIN_ID}
          <Transit />
          <span className="gap" />
          {book.slice(0, 10)} {book.slice(-6)}
          <OnUs />
        </div>
        {stamp && <Stamp kind={stamp} line={face.stampLine} className="face-stamp" />}
        {children}
      </div>
    </article>
  );
}
