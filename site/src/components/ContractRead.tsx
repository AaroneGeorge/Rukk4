import { zeroAddress, type Address } from 'viem';
import { decodePolicy, describeInterop, parsePreference, pickPreference } from '@sdk/index';
import { useInspect, useTender, useTills } from '../chain/hooks';
import { consentSentence, consentWords } from '../lib/reasons';
import { money } from '../lib/format';
import { Addr, ErrorNote, Loading } from './ui';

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
        <h2>What the contract reads</h2>
        <div className="note bad">
          <p>
            A contract cannot read <strong>{name}</strong> on-chain: it has no resolver, or its records live off-chain. A cheque to it is refused with{' '}
            <code>NameNotReadableOnChain</code>.
          </p>
        </div>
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
      <h2>What the contract reads, now</h2>
      <p className="hint">
        From the chequebook’s own <code>inspect</code> and <code>consentOf</code> views, the same reads it makes when a cheque is cashed.
      </p>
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
          {v.consents.length === 0 && <span>No accounts listed (ENSIP-28). Nobody can cash a cheque to this name yet.</span>}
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
              Preference entry {pick.prefIndex.toString()}: {symbol(pick.tokenOut)} on Sepolia (ENSIP-31)
            </>
          )}
          {pick?.kind === 'none' && (
            <>
              {pick.reason === 'absent' && 'No payment-preference record: pays the cheque’s own token.'}
              {pick.reason === 'malformed' && 'The payment-preference record is malformed, so it is ignored: pays the cheque’s own token.'}
              {pick.reason === 'no-payable-entry' && 'No entry this cheque can pay on Sepolia: pays the cheque’s own token.'}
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
    </div>
  );
}
