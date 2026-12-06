import { zeroAddress, type Address } from 'viem';
import { decodePolicy, describeInterop, parsePreference, pickPreference } from '@sdk/index';
import { useInspect, useTender, useTills, type Inspection } from '../chain/hooks';
import { consentSentence, consentWords } from '../lib/reasons';
import { money } from '../lib/format';
import { Addr, ErrorNote, Loading } from './ui';

type Verdict = { ok: boolean; because: string };

export function payableVerdict(v: Inspection): Verdict {
  if (!v.readable)
    return { ok: false, because: 'a contract cannot read this name: it has no resolver, or its records live off-chain. The chequebook refuses to write to it.' };
  if (v.payTo === zeroAddress)
    return { ok: false, because: 'the name has no Sepolia address, so there is nowhere to send the money. A cheque can still be written and waits until the name sets one.' };
  if (!v.consents.some((c) => c.statusName === 'VALID'))
    return {
      ok: false,
      because: v.consents.length
        ? 'no account the name lists has a signature that checks out, so nobody could cash it yet. A cheque can still be written and waits.'
        : 'the name lists no account that may cash for it, so nobody could cash it yet. A cheque can still be written and waits.',
    };
  return { ok: true, because: 'the contract can read the name, it has an address to pay, and at least one account it lists has signed consent to cash.' };
}

export function VerdictLine({ verdict }: { verdict: Verdict }) {
  return (
    <div className={`verdict ${verdict.ok ? 'yes' : 'no'}`} role="status">
      <div className="verdict-head">
        <span className="smallcaps">Payable by contract</span> <strong>{verdict.ok ? 'YES' : 'NO'}</strong>
      </div>
      <p>Because {verdict.because}</p>
    </div>
  );
}

export function ContractRead({ name, chequeToken, amount }: { name: string; chequeToken?: Address; amount: bigint }) {
  const view = useInspect(name);
  const tender = useTender().data ?? [];
  const tills = useTills().data;
  const symbol = (a: Address) => tender.find((t) => t.address.toLowerCase() === a.toLowerCase())?.symbol ?? 'token';

  if (view.isPending) return <Loading>Asking the contract what it reads for {name}</Loading>;
  if (view.isError) return <ErrorNote title={`The contract’s inspect(${name}) call failed.`} error={view.error} onRetry={() => void view.refetch()} />;
  const v = view.data;

  if (!v.readable)
    return (
      <div className="panel">
        <VerdictLine verdict={payableVerdict(v)} />
        <p className="hint">
          Writing to it is refused with <code>NameNotReadableOnChain</code>.
        </p>
      </div>
    );

  const token = chequeToken ?? tender[0]?.address;
  const pick = token
    ? pickPreference(v.preference, {
        chequeToken: token,
        amount,
        tender: tender.map((t) => t.address),
        till: (t) => tills?.get(t.toLowerCase()) ?? 0n,
      })
    : null;
  const entries = v.preference !== '0x' ? parsePreference(v.preference) : null;
  const policy = v.policy !== '0x' ? decodePolicy(v.policy) : null;
  const validCount = v.consents.filter((c) => c.statusName === 'VALID').length;

  return (
    <div className="panel">
      <VerdictLine verdict={payableVerdict(v)} />
      <h2 className="readout-title">What the contract reads, now</h2>
      <dl className="readout">
        <dt>Resolver</dt>
        <dd>
          <Addr a={v.resolver} />
        </dd>
        <dt>Pays to today</dt>
        <dd>
          {v.payTo !== zeroAddress ? (
            <Addr a={v.payTo} full />
          ) : (
            <span className="st stopped">No address record yet. A cheque can be written; it cannot be cashed until the name sets one.</span>
          )}
        </dd>
        <dt>May cash</dt>
        <dd>
          {v.consents.length === 0 && <span>No accounts listed. Nobody can cash a cheque to this name yet.</span>}
          {v.consents.map((c) => (
            <div key={c.account}>
              <Addr a={c.account} />{' '}
              <span className={`st ${c.statusName === 'VALID' ? 'paid' : 'stopped'}`}>{consentWords[c.statusName] ?? c.statusName}</span>{' '}
              <span className="muted">{consentSentence(c.statusName, c.expiresAt)}</span>
            </div>
          ))}
          {v.consents.length > 0 && validCount === 0 && <div className="muted">No listed account has a consent that verifies, so no one can cash yet.</div>}
        </dd>
        <dt>Coin it will pick</dt>
        <dd>
          {!pick && '—'}
          {pick?.kind === 'entry' && (
            <>
              {symbol(pick.tokenOut)} on Sepolia, the name’s first payable choice
            </>
          )}
          {pick?.kind === 'none' && (
            <>
              {pick.reason === 'absent' && 'The name states no coin preference: pays the cheque’s own token.'}
              {pick.reason === 'malformed' && 'The name’s coin preference is malformed, so it is ignored: pays the cheque’s own token.'}
              {pick.reason === 'no-payable-entry' && 'None of the name’s preferred coins can be paid on Sepolia: pays the cheque’s own token.'}
            </>
          )}
          {entries && entries.length > 0 && (
            <ol className="muted num" start={0} style={{ margin: '4px 0 0', paddingLeft: 22, fontSize: 13 }}>
              {entries.map((e, i) => (
                <li key={i}>{describeInterop(e)}</li>
              ))}
            </ol>
          )}
        </dd>
        {policy && (
          <>
            <dt>Agent policy</dt>
            <dd className="num">
              {money(policy.maxPerCheque)} per cheque, {money(policy.maxPerDay)} per day, stop window {policy.minStopWindow} s
            </dd>
          </>
        )}
      </dl>
      <details className="fine">
        <summary>How this is read</summary>
        <p>
          Every line above comes from the chequebook’s own <code>inspect</code> and <code>consentOf</code> views by <code>eth_call</code>: the same reads
          it makes when a cheque is cashed. Accounts and signed consent follow ENSIP-28; the coin preference follows ENSIP-31
          {pick?.kind === 'entry' ? ` (entry ${pick.prefIndex}, passed to cash as prefIndex)` : ''}.
        </p>
      </details>
    </div>
  );
}
