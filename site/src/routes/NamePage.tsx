import { Link, useParams } from 'react-router';
import { cashCall, type Cheque } from '@sdk/index';
import { useCheques, usePrefIndex, useRukka, useTokenSymbol } from '../chain/hooks';
import { ChequeLedger } from '../components/ChequeLedger';
import { ContractRead } from '../components/ContractRead';
import { checkName, NameVerdict } from '../components/NameField';
import { CopyButton, ErrorNote, Loading } from '../components/ui';
import { money } from '../lib/format';
import { CAST_INDEX_NOTE, castCashCommand } from '../lib/cast';

function HowToCash({ c }: { c: Cheque }) {
  const rukka = useRukka().data!;
  const prefIndex = usePrefIndex(c);
  const symbol = useTokenSymbol()(c.token);
  const line = castCashCommand(rukka.address, c.id, prefIndex);
  const call = cashCall(rukka.address, c.id, prefIndex);
  return (
    <div className="panel">
      <h2>
        <Link to={`/cheque/${c.id}`}>Cheque No. {c.id.toString()}</Link> <span className="muted num">
          {money(c.amount)} {symbol}
        </span>
      </h2>
      <pre className="cmd">{line}</pre>
      <p className="hint">{CAST_INDEX_NOTE}</p>
      <pre className="cmd">{JSON.stringify(call)}</pre>
      <div className="btn-row">
        <CopyButton text={line} label="Copy cast" />
        <CopyButton text={JSON.stringify(call)} label="Copy {to, data}" />
      </div>
    </div>
  );
}

export function NamePage() {
  const { name: raw = '' } = useParams();
  const typed = decodeURIComponent(raw);
  const check = checkName(typed);
  const cheques = useCheques();
  const rukka = useRukka();

  if (check.kind === 'unnormalized')
    return (
      <>
        <h1>Not this spelling</h1>
        <NameVerdict check={check} />
        <p>
          <Link to={`/name/${encodeURIComponent(check.normalized)}`}>Open {check.normalized}</Link>
        </p>
      </>
    );
  if (check.kind !== 'ok') return <NameVerdict check={check.kind === 'empty' ? { kind: 'invalid', typed: '', reason: 'empty' } : check} />;

  const name = check.name;
  const mine = cheques.data?.filter((c) => c.payeeName === name) ?? [];
  const open = mine.filter((c) => c.status === 'Open' && c.staleAfter > BigInt(Math.floor(Date.now() / 1000)));

  return (
    <>
      <p className="kicker">A name</p>
      <h1 style={{ fontFamily: 'var(--hand)', fontSize: 'clamp(38px, 7vw, 56px)' }}>{name}</h1>
      <p className="lede">
        Cheques made out to this name, and what the chequebook reads for it. Only an account the name lists with signed consent (ENSIP-28) can cash;
        the money goes to the name’s address record on the day.
      </p>
      {rukka.isError && <ErrorNote title="The chequebook could not be found." error={rukka.error} />}
      <div className="grid-2 section" style={{ marginTop: 24 }}>
        <div>
          {cheques.isPending && <Loading>Reading the ledger for {name}</Loading>}
          {cheques.isError && <ErrorNote title="The ledger could not be read just now." error={cheques.error} onRetry={() => void cheques.refetch()} />}
          {cheques.data && (
            <ChequeLedger cheques={[...mine].reverse()} caption={`Cheques to ${name}`} empty="No cheque has been written to this name yet." />
          )}
        </div>
        {rukka.data && <ContractRead name={name} amount={1_000_000n} />}
      </div>
      {open.length > 0 && (
        <section className="section">
          <h2>How an agent cashes</h2>
          <p>
            Send <code>cash(id, prefIndex)</code> from an account the name lists. Gas is Sepolia ETH only. The index is the name’s earliest payable
            payment-preference entry, as the contract checks it.
          </p>
          <div className="grid-2">
            {open.slice(0, 6).map((c) => (
              <HowToCash key={c.id.toString()} c={c} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
