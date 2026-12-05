import { useParams, Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { decodeFunctionData, zeroAddress, zeroHash, type Address, type Hex } from 'viem';
import { useWriteContract } from 'wagmi';
import { dnsDecode, NO_PREFERENCE, rukkaAbi, type Cheque as ChequeData } from '@sdk/index';
import { publicClient } from '../chain/clients';
import { WithWallet } from '../chain/wallet';
import { useCheque, useChequeTxs, usePrefIndex, useQuote, useRukka, useTender } from '../chain/hooks';
import { Cheque } from '../components/Cheque';
import { Stamp } from '../components/Stamp';
import { Addr, CopyButton, ErrorNote, Loading, Tx } from '../components/ui';
import { useWallet, WalletButton } from '../components/Wallet';
import { dayTime, money, short, shownStatus } from '../lib/format';
import { plainReason } from '../lib/reasons';
import { useTxRunner } from '../lib/tx';
import { drawerLabel } from '../lib/drawer';
import { CAST_INDEX_NOTE, castCashCommand } from '../lib/cast';

function quoteSentence(refusal: string, c: ChequeData, account: Address | undefined): string {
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

function WriteInput({ hash }: { hash: Hex }) {
  const q = useQuery({
    queryKey: ['txInput', hash],
    queryFn: async () => {
      const t = await publicClient.getTransaction({ hash });
      return decodeFunctionData({ abi: rukkaAbi, data: t.input });
    },
    staleTime: Infinity,
  });
  if (q.isPending) return <Loading>Decoding the write transaction</Loading>;
  if (q.isError) return <ErrorNote title="The write transaction could not be decoded." error={q.error} />;
  const fn = rukkaAbi.find((x) => x.type === 'function' && x.name === q.data.functionName);
  const inputs = fn && 'inputs' in fn ? fn.inputs : [];
  return (
    <div className="ledger">
      <table>
        <caption>
          The call that wrote it: <code>{q.data.functionName}</code>
        </caption>
        <thead>
          <tr>
            <th scope="col">Argument</th>
            <th scope="col">Value</th>
          </tr>
        </thead>
        <tbody>
          {inputs.map((input, i) => {
            const v = (q.data.args ?? [])[i];
            const isName = input.name === 'payee' || input.name === 'drawer';
            return (
              <tr key={input.name}>
                <td className="num">
                  {input.name} <span className="muted">{input.type}</span>
                </td>
                <td className="num" style={{ overflowWrap: 'anywhere', whiteSpace: 'normal' }}>
                  {isName ? (
                    <>
                      <span className="hand" style={{ fontFamily: 'var(--hand)', fontSize: 22 }}>
                        {dnsDecode(v as Hex)}
                      </span>{' '}
                      <span className="muted">{String(v)}</span>
                    </>
                  ) : (
                    String(v)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="hint" style={{ padding: '8px 12px 12px 0' }}>
        The payee is a DNS-encoded name. No argument of this call is a payee address.
      </p>
    </div>
  );
}

function Actions({ c }: { c: ChequeData }) {
  const rukka = useRukka().data!;
  const wallet = useWallet();
  const queryClient = useQueryClient();
  const quote = useQuote(c.id, wallet.address);
  const tx = useTxRunner();
  const { writeContractAsync } = useWriteContract();
  const symbol = useTender().data?.find((t) => t.address.toLowerCase() === quote.data?.tokenOut.toLowerCase())?.symbol ?? 'token';

  const isDrawer = !!wallet.address && [c.writer, c.funder].some((a) => a.toLowerCase() === wallet.address!.toLowerCase());
  const now = BigInt(Math.floor(Date.now() / 1000));
  const after = () => queryClient.invalidateQueries({ predicate: (q) => ['cheque', 'cheques', 'quote', 'chequeTxs'].includes(String(q.queryKey[0])) });

  const send = (label: string, functionName: 'cash' | 'stop' | 'reclaim', args: readonly [bigint] | readonly [bigint, bigint]) =>
    tx.run(
      label,
      async () => {
        const { request } = await publicClient.simulateContract({
          account: wallet.address!,
          address: rukka.address,
          abi: rukkaAbi,
          functionName,
          args: args as never,
        });
        return writeContractAsync(request as never);
      },
      after,
    );

  if (c.status !== 'Open') return null;

  return (
    <div className="panel">
      <h2>Cash, stop or take back</h2>
      {!wallet.ready && (
        <>
          <p>Connect the wallet of an account this name lists to cash it; the drawer’s wallet to stop or reclaim it.</p>
          <WalletButton />
        </>
      )}
      {wallet.ready && (
        <>
          {quote.isPending && <Loading>Asking the contract what would happen if you cashed</Loading>}
          {quote.isError && <ErrorNote title="quoteCash could not be read." error={quote.error} />}
          {quote.data && quote.data.refusalName === null && (
            <div className="note good">
              <p>
                You are an account <strong>{c.payeeName}</strong> lists, with signed consent. Cashing pays{' '}
                <strong className="num">
                  {money(c.amount)} {symbol}
                </strong>{' '}
                to <Addr a={quote.data.payTo} full />, the address the name gives today
                {quote.data.payTo.toLowerCase() !== wallet.address!.toLowerCase() ? ', not to your wallet' : ''}.
              </p>
            </div>
          )}
          {quote.data && quote.data.refusalName !== null && (
            <div className="note bad">
              <p>
                If you cashed now, the contract would refuse: <code>{quote.data.refusalName}</code>. {quoteSentence(quote.data.refusalName, c, wallet.address)}
              </p>
            </div>
          )}
          <div className="btn-row">
            <button
              type="button"
              className="btn green"
              disabled={!!tx.busy}
              onClick={() => void send('Cash', 'cash', [c.id, quote.data?.refusalName === null ? quote.data.prefIndex : NO_PREFERENCE])}
            >
              {tx.busy === 'Cash' ? 'Cashing…' : 'Cash'}
            </button>
            {isDrawer && now < c.payableFrom && (
              <button type="button" className="btn red" disabled={!!tx.busy} onClick={() => void send('Stop', 'stop', [c.id])}>
                {tx.busy === 'Stop' ? 'Stopping…' : 'Stop'}
              </button>
            )}
            {isDrawer && now > c.staleAfter && (
              <button type="button" className="btn ghost" disabled={!!tx.busy} onClick={() => void send('Reclaim', 'reclaim', [c.id])}>
                {tx.busy === 'Reclaim' ? 'Reclaiming…' : 'Reclaim'}
              </button>
            )}
          </div>
          {isDrawer && now >= c.payableFrom && now <= c.staleAfter && (
            <p className="hint">
              It became payable on {dayTime(c.payableFrom)}, so it can no longer be stopped. If nobody cashes it by {dayTime(c.staleAfter)}, you can take
              the money back.
            </p>
          )}
          {tx.busy && <Loading>{tx.busy}: confirm in your wallet</Loading>}
        </>
      )}
      {tx.refusal && (
        <div className="refusal">
          <Stamp kind="refused" line={tx.refusal.name} tilt={-4} />
          <p>
            <strong>{tx.refusal.plain}</strong>
          </p>
          <p className="hint num">{tx.refusal.raw}</p>
        </div>
      )}
    </div>
  );
}

function CastLine({ c }: { c: ChequeData }) {
  const rukka = useRukka().data!;
  const prefIndex = usePrefIndex(c);
  if (c.status !== 'Open') return null;
  const line = castCashCommand(rukka.address, c.id, prefIndex);
  return (
    <div className="panel">
      <h2>Cash it from an agent</h2>
      <p className="hint">Send from an account the name lists. The money goes to the name’s address record, not to the sender.</p>
      <pre className="cmd">{line}</pre>
      <p className="hint">{CAST_INDEX_NOTE}</p>
      <CopyButton text={line} label="Copy the cast command" />
    </div>
  );
}

export function ChequePage() {
  return (
    <WithWallet>
      <ChequePageBody />
    </WithWallet>
  );
}

function ChequePageBody() {
  const { id: raw } = useParams();
  const id = raw && /^\d{1,12}$/.test(raw) ? BigInt(raw) : null;
  const rukka = useRukka();
  const cheque = useCheque(id);
  const txs = useChequeTxs(cheque.data ? id : null);
  const tender = useTender().data;

  if (id === null) return <ErrorNote title={`“${raw}” is not a cheque number.`} />;
  if (rukka.isError) return <ErrorNote title="The chequebook could not be found." error={rukka.error} onRetry={() => void rukka.refetch()} />;
  if (rukka.isPending || cheque.isPending) return <Loading>Fetching cheque No. {id.toString()} from Sepolia</Loading>;
  if (cheque.isError) return <ErrorNote title={`Cheque No. ${id} could not be read just now.`} error={cheque.error} onRetry={() => void cheque.refetch()} />;
  if (!cheque.data)
    return (
      <ErrorNote title={`There is no cheque No. ${id} in this chequebook.`}>
        <p>
          <Link to="/">Back to the board</Link>
        </p>
      </ErrorNote>
    );

  const c = cheque.data;
  const shown = shownStatus(c.status, c.staleAfter);
  const token = tender?.find((t) => t.address.toLowerCase() === c.token.toLowerCase());
  const t = txs.data;

  return (
    <>
      <p className="kicker">Cheque No. {c.id.toString()}</p>
      <h1>
        Payable to <span style={{ fontFamily: 'var(--hand)', fontSize: '1.15em' }}>{c.payeeName}</span>
      </h1>
      <Cheque
        face={{
          id: c.id,
          payeeName: c.payeeName,
          amount: c.amount,
          symbol: token?.symbol ?? 'USDC',
          decimals: token?.decimals ?? 6,
          payableFrom: c.payableFrom,
          staleAfter: c.staleAfter,
          memoHash: c.memoHash,
          drawer: drawerLabel(c),
          chequebook: rukka.data.address,
          shown,
          stampLine: shown === 'paid' && t?.paidTo ? `TO ${short(t.paidTo)}` : shown === 'reclaimed' ? 'RECLAIMED' : undefined,
        }}
      />

      <div className="grid-2 section" style={{ marginTop: 28 }}>
        <div>
          <Actions c={c} />
          <CastLine c={c} />
          {shown === 'paid' && (
            <div className="panel">
              <h2>Paid</h2>
              <p>
                Paid to {t?.paidTo ? <Addr a={t.paidTo} full /> : 'the name’s address record'}
                {t?.casher && (
                  <>
                    , cashed by <Addr a={t.casher} />
                  </>
                )}
                {t?.cashed && (
                  <>
                    {' '}
                    in <Tx hash={t.cashed} />
                  </>
                )}
                .
              </p>
            </div>
          )}
          {shown === 'stopped' && (
            <div className="panel">
              <h2>Stopped</h2>
              <p>
                The drawer stopped this cheque before its date{t?.stopped && <> in <Tx hash={t.stopped} /></>}. The money went back to the drawer
                {c.drawerNode !== zeroHash ? '’s float' : ''}; nobody can cash it now.
              </p>
            </div>
          )}
          {shown === 'reclaimed' && (
            <div className="panel">
              <h2>Taken back</h2>
              <p>
                Nobody cashed it before {dayTime(c.staleAfter)}, so the drawer took the money back{t?.reclaimed && <> in <Tx hash={t.reclaimed} /></>}.
              </p>
            </div>
          )}
        </div>
        <div className="panel">
          <h2>On the record</h2>
          <dl className="readout">
            <dt>Status</dt>
            <dd>
              <span className={`st ${shown}`}>{shown}</span>
            </dd>
            <dt>Drawn by</dt>
            <dd>
              {c.drawerNode === zeroHash ? <Addr a={c.writer} /> : drawerLabel(c)}
              {c.drawerNode !== zeroHash && (
                <span className="muted">
                  {' '}
                  (agent key <Addr a={c.writer} />, float of <Addr a={c.funder} />)
                </span>
              )}
            </dd>
            <dt>Payable</dt>
            <dd className="num">{dayTime(c.payableFrom)}</dd>
            <dt>Stale after</dt>
            <dd className="num">{dayTime(c.staleAfter)}</dd>
            {c.policyHash !== zeroHash && (
              <>
                <dt>Policy hash</dt>
                <dd className="num">{short(c.policyHash, 10, 6)}</dd>
              </>
            )}
            <dt>Memo hash</dt>
            <dd className="num">{c.memoHash === zeroHash ? 'none' : short(c.memoHash, 10, 6)}</dd>
            <dt>Transactions</dt>
            <dd>
              {txs.isPending && <span className="loading">Searching logs</span>}
              {txs.isError && (
                <span className="muted">
                  The public nodes did not return the logs.{' '}
                  <button type="button" className="linkish" onClick={() => void txs.refetch()}>
                    Try again
                  </button>
                </span>
              )}
              {t?.written && (
                <div>
                  written <Tx hash={t.written} />
                </div>
              )}
              {t?.cashed && (
                <div>
                  cashed <Tx hash={t.cashed} />
                </div>
              )}
              {t?.stopped && (
                <div>
                  stopped <Tx hash={t.stopped} />
                </div>
              )}
              {t?.reclaimed && (
                <div>
                  reclaimed <Tx hash={t.reclaimed} />
                </div>
              )}
            </dd>
            <dt>Payee page</dt>
            <dd>
              <Link to={`/name/${encodeURIComponent(c.payeeName)}`}>{c.payeeName}</Link>
            </dd>
          </dl>
        </div>
      </div>

      {t?.written && (
        <section className="section">
          <WriteInput hash={t.written} />
        </section>
      )}
    </>
  );
}
