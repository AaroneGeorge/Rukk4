import { Link } from 'react-router';
import { zeroHash } from 'viem';
import { ROOT_NAME } from '../config';
import { useCheques, useRukka, useTender } from '../chain/hooks';
import { Cheque } from '../components/Cheque';
import { shownStatus } from '../lib/format';
import { drawerLabel } from '../lib/drawer';
import { ChequeLedger } from '../components/ChequeLedger';
import { ErrorNote, Loading } from '../components/ui';
import { AGENTS, ATTACKS, FIXTURE_NAMES, isOwnName } from '../repoData';

function Counters() {
  const cheques = useCheques();
  if (cheques.isError)
    return <ErrorNote title="The ledger could not be read from Sepolia just now." error={cheques.error} onRetry={() => void cheques.refetch()} />;
  const list = cheques.data ?? [];
  const by = (s: string) => list.filter((c) => c.status === s).length;
  const outside = new Set(list.filter((c) => c.status === 'Cashed' && !isOwnName(c.payeeName)).map((c) => c.payeeName));
  const counting = cheques.isPending;
  const rows: [string, number | string][] = [
    ['written', counting ? '·' : list.length],
    ['cashed', counting ? '·' : by('Cashed')],
    ['stopped', counting ? '·' : by('Stopped')],
    ['reclaimed', counting ? '·' : by('Reclaimed')],
    ['outside names paid', counting ? '·' : outside.size],
    ['refusals on the wall', ATTACKS ? ATTACKS.length : '—'],
  ];
  return (
    <div className="counters" role="list" aria-busy={counting} aria-label={counting ? 'Counting the ledger' : 'Ledger totals'}>
      {rows.map(([l, n]) => (
        <div className="counter" role="listitem" key={l}>
          <div className="n">{n}</div>
          <div className="l">{l}</div>
        </div>
      ))}
    </div>
  );
}

function Latest() {
  const cheques = useCheques();
  if (cheques.isPending) return <Loading>Reading the latest cheques</Loading>;
  if (cheques.isError) return null;

  const latest = [...cheques.data].reverse().slice(0, 12);
  return <ChequeLedger cheques={latest} caption="Latest cheques" empty="No cheque has been written yet. The first one could be yours." />;
}

const BLANK = {
  payeeName: '',
  amount: 0n,
  symbol: 'USDC',
  decimals: 6,
  payableFrom: BigInt(Math.floor(Date.now() / 1000)),
  staleAfter: BigInt(Math.floor(Date.now() / 1000)),
  memoHash: zeroHash,
  drawer: '',
};

function LatestCheque() {
  const cheques = useCheques();
  const rukka = useRukka();
  const tender = useTender().data;
  const c = cheques.data?.at(-1);
  if (!c || !rukka.data)
    return (
      <div className="hero-cheque" aria-hidden="true">
        <Cheque face={BLANK} />
      </div>
    );
  const token = tender?.find((t) => t.address.toLowerCase() === c.token.toLowerCase());
  return (
    <Link to={`/cheque/${c.id}`} className="hero-cheque" aria-label={`Latest cheque, No. ${c.id}`}>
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
          shown: shownStatus(c.status, c.staleAfter),
        }}
      />
    </Link>
  );
}

function Fleet() {
  return (
    <ul className="tree" aria-label="Fleet of agent names">
      <li>
        <Link to={`/name/${ROOT_NAME}`}>{ROOT_NAME}</Link> <span className="muted">root · publishes the chequebook</span>
      </li>
      {AGENTS.map((a, i) => (
        <li key={a.name}>
          <span className="branch">{i === AGENTS.length - 1 ? '└─ ' : '├─ '}</span>
          <Link to="/agents">{a.name}</Link> <span className="muted">{a.role}</span>
        </li>
      ))}
      {FIXTURE_NAMES.map((n) => (
        <li key={n} className="muted">
          <Link to={`/name/${n}`}>{n}</Link> fixture payee, ours
        </li>
      ))}
    </ul>
  );
}

export function Board() {
  const rukka = useRukka();
  return (
    <>
      <p className="kicker">The board</p>
      <h1>A cheque for agents, made out to a name</h1>
      <p className="lede">
        Rukka cheques are payable to an ENS name and never to an address. The money moves only if the casher is an account that name lists with
        signed consent, and it goes to the name’s address record on that day. The contract on Sepolia reads ENS and enforces this itself.
      </p>
      <div className="btn-row">
        <Link className="btn" to="/write">
          Write a cheque
        </Link>
        <Link className="btn ghost" to="/attacks">
          See what it refuses
        </Link>
      </div>
      <LatestCheque />

      <section className="section" aria-labelledby="ledger-h">
        <h2 id="ledger-h">The ledger, read from the chain</h2>
        {rukka.isError && <ErrorNote title="The chequebook could not be found." error={rukka.error} onRetry={() => void rukka.refetch()} />}
        {!rukka.isError && (
          <>
            <Counters />
            <div style={{ marginTop: 22 }}>
              <Latest />
            </div>
          </>
        )}
      </section>

      <section className="section grid-2" aria-labelledby="fleet-h">
        <div>
          <h2 id="fleet-h">The fleet</h2>
          <p className="muted">
            Our agents are subnames. Each one’s spending policy sits on its own name; the contract reads it and enforces the caps. An agent’s key
            cannot edit its policy: ENS refuses it.
          </p>
          <Fleet />
        </div>
        <div>
          <h2>Why a cheque, when transfers are instant</h2>
          <p>
            <strong>It can be stopped</strong> until its date. <strong>It is escrow</strong> for work you cannot check at once.{' '}
            <strong>It follows the name</strong>: if the payee changes its address record, an uncashed cheque pays the new one.
          </p>
        </div>
      </section>
    </>
  );
}
