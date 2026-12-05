import { Link } from 'react-router';
import type { Cheque } from '@sdk/index';
import { day, money, shownStatus, statusWord } from '../lib/format';
import { useTokenSymbol } from '../chain/hooks';
import { Empty } from './ui';

export function ChequeLedger({ cheques, caption, empty }: { cheques: Cheque[]; caption: string; empty: string }) {
  const tokenSymbol = useTokenSymbol();
  return (
    <div className="ledger">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col">Payable to</th>
            <th scope="col">Dated</th>
            <th scope="col" className="r">
              Amount
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {cheques.map((c) => {
            const shown = shownStatus(c.status, c.staleAfter);
            return (
              <tr key={c.id.toString()}>
                <td className="num">
                  <Link to={`/cheque/${c.id}`}>{c.id.toString().padStart(4, '0')}</Link>
                </td>
                <td className="hand">
                  <Link to={`/name/${encodeURIComponent(c.payeeName)}`}>{c.payeeName}</Link>
                </td>
                <td className="num">{day(c.payableFrom)}</td>
                <td className="num r">
                  {money(c.amount)} <span className="muted">{tokenSymbol(c.token)}</span>
                </td>
                <td>
                  <span className={`st ${shown}`}>{statusWord[shown]}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!cheques.length && <Empty>{empty}</Empty>}
    </div>
  );
}
