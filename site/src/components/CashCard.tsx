import { Link } from 'react-router';
import { zeroAddress } from 'viem';
import { NO_PREFERENCE, type Cheque } from '@sdk/index';
import { useInspect, useQuote, useTokenSymbol } from '../chain/hooks';
import { useChequeAction } from '../lib/chequeAction';
import { money } from '../lib/format';
import { consentSentence, consentWords, quoteSentence } from '../lib/reasons';
import { useTxRunner } from '../lib/tx';
import { Stamp } from './Stamp';
import { Addr, Loading } from './ui';
import { useWallet, WalletButton } from './Wallet';

function CashRow({ c }: { c: Cheque }) {
  const wallet = useWallet();
  const quote = useQuote(c.id, wallet.address);
  const tx = useTxRunner();
  const send = useChequeAction(tx);
  const symbol = useTokenSymbol()(c.token);
  const ok = quote.data?.refusalName === null;
  return (
    <li className="cash-row">
      <div className="cash-row-head">
        <Link to={`/cheque/${c.id}`} className="num">
          No. {c.id.toString().padStart(4, '0')}
        </Link>
        <span className="num">
          {money(c.amount)} {symbol}
        </span>
        <button
          type="button"
          className="btn green"
          disabled={!!tx.busy}
          onClick={() => void send('Cash', 'cash', [c.id, ok ? quote.data!.prefIndex : NO_PREFERENCE])}
        >
          {tx.busy ? 'Cashing…' : 'Cash'}
        </button>
      </div>
      {quote.isPending && <Loading>Asking the contract</Loading>}
      {quote.data && ok && (
        <p className="hint">
          Your account may cash this. The money goes to <Addr a={quote.data.payTo} />, the name’s address today.
        </p>
      )}
      {quote.data && !ok && <p className="hint st-line">The contract would refuse you: {quoteSentence(quote.data.refusalName!, c, wallet.address)}</p>}
      {tx.busy && <Loading>{tx.busy}: confirm in your wallet</Loading>}
      {tx.refusal && (
        <div className="refusal">
          <Stamp kind="refused" line={tx.refusal.name} tilt={-4} />
          <p>
            <strong>{tx.refusal.plain}</strong>
          </p>
        </div>
      )}
    </li>
  );
}

/** The first thing a payee sees: who may cash, where the money goes, and one button per waiting cheque. */
export function CashCard({ name, waiting }: { name: string; waiting: Cheque[] }) {
  const view = useInspect(name);
  const wallet = useWallet();
  const symbol = useTokenSymbol();
  const total = waiting.reduce((s, c) => s + c.amount, 0n);
  const v = view.data;
  return (
    <section className="panel cash-card" aria-labelledby="cash-h">
      <h2 id="cash-h">
        {waiting.length === 1 ? 'One cheque is' : `${waiting.length} cheques are`} waiting for {name}:{' '}
        <span className="num">
          {money(total)} {waiting[0] ? symbol(waiting[0].token) : ''}
        </span>
      </h2>
      {view.isPending && <Loading>Reading who may cash</Loading>}
      {v && (
        <dl className="readout">
          <dt>May cash</dt>
          <dd>
            {v.consents.length === 0 && <span>No account is listed on this name yet, so nobody can cash.</span>}
            {v.consents.map((x) => (
              <div key={x.account}>
                <Addr a={x.account} /> <span className={`st ${x.statusName === 'VALID' ? 'paid' : 'stopped'}`}>{consentWords[x.statusName] ?? x.statusName}</span>{' '}
                <span className="muted">{consentSentence(x.statusName, x.expiresAt)}</span>
              </div>
            ))}
          </dd>
          <dt>Money goes to</dt>
          <dd>{v.payTo !== zeroAddress ? <Addr a={v.payTo} full /> : <span className="st stopped">No address on the name yet: nothing can be paid until it sets one.</span>}</dd>
        </dl>
      )}
      {!wallet.ready && (
        <div className="btn-row">
          <WalletButton />
          <span className="hint">Connect the wallet of an account listed above. The money goes to the name’s address, not to the wallet that cashes.</span>
        </div>
      )}
      {wallet.ready && (
        <ul className="cash-list">
          {waiting.slice(0, 6).map((c) => (
            <CashRow key={c.id.toString()} c={c} />
          ))}
        </ul>
      )}
    </section>
  );
}
