import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { dnsEncode } from '@sdk/index';
import { DESK_URL, ROOT_NAME } from '../config';
import { useRukka } from '../chain/hooks';
import { Addr, CopyButton } from '../components/ui';
import { CLAIM_GROUPS, EXHIBITS } from '../repoData';

const EXHIBIT_WORDS: Record<string, string> = {
  open: 'Open and long-dated. Press Cash from your wallet: unless your account is one the name lists, it is refused.',
  early: 'Dated far ahead. Cashing it now is refused with NotYetPayable.',
  stopped: 'Stopped by the drawer before its date. Cashing it is refused with ChequeStopped.',
  cashed: 'Cashed once, to the name’s address record. A second cash is refused with AlreadyCashed.',
  consent: 'Made out to a name whose listed account has no consent that verifies. Cashing it is refused.',
  stale: 'Past its stale date. It cannot be cashed; the drawer may take it back.',
  follow: 'Follows the name: the payee changed its address record after the cheque was written, and the cash paid the new address.',
};

const LIMITS = [
  'The contract cannot normalise names (ENSIP-15). This site refuses a name that is not in normalised form and shows the normalised spelling; an agent calling the contract directly must normalise for itself.',
  'Names whose records live off-chain (CCIP-read) cannot be paid: a contract cannot follow an OffchainLookup. Such a cheque is refused at writing with NameNotReadableOnChain.',
  'The contract cannot know whether work was done. A cheque is escrow until its date; the drawer decides whether to stop it.',
  'Mail checks prove a domain, not an agent. The worst a spoofed owner mail can do is one capped cheque to a name, stoppable before its date.',
  'ERC-20 only. Native-coin entries in a payment-preference record are skipped.',
  'All accepted test tokens count as one asset, the test dollar, when the contract reads a payment preference. ENSIP-31 leaves “same asset” to the sender; this is our choice.',
  'The desk is a demo tap: one small cheque per name per day, bounded by the cashier’s on-chain caps whatever the server does.',
  'MetaMask currently warns that this site may be unsafe when you connect. It is a reputation check on new web addresses: it flags our mirror the same way, and it does not flag example.com. Everything here is on Sepolia with test tokens; read each request before you sign.',
  'Sepolia only. Test dollars only.',
];

type Totals = { scouts?: { called?: number; paid?: number; stopped?: number; noAnswer?: number }; desk?: { written?: number } };

function AgentsHealth() {
  const q = useQuery({
    queryKey: ['totals'],
    queryFn: async (): Promise<Totals> => {
      const r = await fetch(`${DESK_URL}/totals`, { signal: AbortSignal.timeout(8_000) });
      if (!r.ok) throw new Error(`answered ${r.status}`);
      return (await r.json()) as Totals;
    },
    retry: 0,
    refetchInterval: 60_000,
  });
  const s = q.data?.scouts;
  return (
    <p className="health">
      <span className={`st ${q.isError ? 'stopped' : q.data ? 'paid' : 'open'}`}>{q.isError ? 'not answering' : q.data ? 'up' : 'checking'}</span>{' '}
      Agents host <span className="num">{new URL(DESK_URL).host}</span>
      {s && (
        <span className="muted">
          {' '}
          · scouts called {s.called ?? 0} agents, paid {s.paid ?? 0}, stopped {s.stopped ?? 0} · desk cheques today {q.data?.desk?.written ?? 0}
        </span>
      )}
      {q.isError && <span className="muted"> · {(q.error as Error).message}</span>}
    </p>
  );
}

const SAMPLE_NAME = `cashier.${ROOT_NAME}`;
const SAMPLE_DNS = dnsEncode(SAMPLE_NAME);

export function Judges() {
  const rukka = useRukka();
  return (
    <>
      <p className="kicker">For judges</p>
      <h1>Five minutes with Rukka</h1>
      <AgentsHealth />
      <ol className="steps">
        <li>
          <strong>Refusals, live.</strong> Open <Link to="/attacks">the refusal wall</Link> and press “Re-run in my browser”. Every on-chain attack is
          called again against Sepolia from your browser, and the contract’s own error is printed.
        </li>
        <li>
          <strong>Any name.</strong> Open <Link to="/write">Write</Link> and type any Sepolia ENS name. The panel is the contract’s own{' '}
          <code>inspect</code> and <code>consentOf</code>: resolver, where it pays today, who may cash. Press “Ask the desk” (no wallet) or write
          your own cheque with MetaMask; test USDC can be minted on the page.
        </li>
        <li>
          <strong>Try to cash it.</strong> Open the cheque. On Etherscan the write call carries a name and no address. Press Cash from your
          wallet: unless your account is one the name lists, the contract refuses, and the page shows why.
        </li>
        <li>
          <strong>Check every claim without keys.</strong> From a clone of the repository: <code>make verify</code> (Node 20). It re-checks each
          claim and each refusal from public chain data.
        </li>
        <li>
          <strong>Read it yourself.</strong> On Etherscan, call <code>inspect</code> on the chequebook{' '}
          {rukka.data ? <Addr a={rukka.data.address} /> : null} with a DNS-encoded name: the same read the contract makes when it pays. The
          chequebook’s address is published as the <code>rukka.chequebook</code> record on <span className="num">{ROOT_NAME}</span>. For{' '}
          <span className="num">{SAMPLE_NAME}</span> paste:
          <pre className="cmd">{SAMPLE_DNS}</pre>
          <CopyButton text={SAMPLE_DNS} label="Copy the encoded name" />
        </li>
      </ol>

      {EXHIBITS.length > 0 && (
        <section className="section">
          <h2>Exhibits that stay put</h2>
          <p>Cheques written on the frozen contract and never touched again, so every refusal can be checked against the chain today.</p>
          <div className="ledger">
            <table>
              <caption>Permanent exhibits</caption>
              <thead>
                <tr>
                  <th scope="col">No.</th>
                  <th scope="col">What it shows</th>
                </tr>
              </thead>
              <tbody>
                {EXHIBITS.map((e) => (
                  <tr key={e.label}>
                    <td className="num">
                      <Link to={`/cheque/${e.id}`}>{e.id.padStart(4, '0')}</Link>
                    </td>
                    <td style={{ whiteSpace: 'normal' }}>{EXHIBIT_WORDS[e.label] ?? e.label}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {CLAIM_GROUPS.length > 0 && (
        <section className="section">
          <h2>What we claim</h2>
          <p>
            Each line is re-checked from public chain data by <code>make verify</code>, with no keys.
          </p>
          <ol className="claims">
            {CLAIM_GROUPS.map(([id, text]) => (
              <li key={id}>
                <span className="num muted">{id}</span> {text}
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="section">
        <h2>Honest limits</h2>
        <ul className="limits">
          {LIMITS.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
    </>
  );
}
