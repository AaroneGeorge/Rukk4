import { useState } from 'react';
import { decodeRukkaError } from '@sdk/index';
import type { Address } from 'viem';
import { publicClient } from '../chain/clients';
import { useRukka } from '../chain/hooks';
import { sendForgedNotice, sendRecordedNotice, type RpcOutcome } from '../lib/notice';
import { Stamp } from '../components/Stamp';
import { Empty, Tx } from '../components/ui';
import { plainReason } from '../lib/reasons';
import { payeeAddressInputs } from '../lib/abiCheck';
import { checkName } from '../components/NameField';
import { ATTACKS, type Attack } from '../repoData';

type Outcome = { state: 'running' } | { state: 'refused'; name: string; plain: string; expected: boolean } | { state: 'passed' } | { state: 'error'; message: string };

const expectedNames = (a: Attack) => a.error.split(/\s*\/\s*/).filter(Boolean);

const NOTICE_PLAIN: Record<string, string> = {
  NoticeSignerNotListed: 'The cashier recovered the signer and asked the chequebook’s consentOf: the key is not an account the scout’s name lists.',
  NoticeReplayed: 'The cashier has seen this notice’s nonce before, or it is older than ten minutes.',
};

const liveNotice = (a: Attack) => a.error === 'NoticeSignerNotListed' || !!a.notice;
const IN_BROWSER = ['abi-no-payee-address'];
const LOOKALIKE = 'Dukaan.eth';
const canRerun = (a: Attack) => !!a.simulate || liveNotice(a) || IN_BROWSER.includes(a.check ?? '') || a.error.startsWith('refused with the normalised');

function fromRpc(a: Attack, r: RpcOutcome): Outcome {
  if (r.ok) return { state: 'passed' };
  return { state: 'refused', name: r.message, plain: NOTICE_PLAIN[r.message] ?? `JSON-RPC error ${r.code}`, expected: expectedNames(a).includes(r.message) };
}

async function rerun(a: Attack, rukka: Address | undefined): Promise<Outcome> {
  if (a.check === 'abi-no-payee-address' && rukka) {
    try {
      const r = await payeeAddressInputs(rukka);
      if (r.payeeInputs.length) return { state: 'passed' };
      return {
        state: 'refused',
        name: a.error,
        plain: `Sourcify’s verified ABI: ${r.checked.join(', ')} take no payee address (their only address inputs: ${r.addressInputs.join(', ')}).`,
        expected: true,
      };
    } catch (err) {
      return { state: 'error', message: `Sourcify did not answer (${(err as Error).message})` };
    }
  }
  if (a.error.startsWith('refused with the normalised')) {
    const c = checkName(LOOKALIKE);
    if (c.kind !== 'unnormalized') return { state: 'passed' };
    return { state: 'refused', name: a.error, plain: `Typed “${c.typed}”: refused, the site shows “${c.normalized}”.`, expected: true };
  }
  try {
    if (a.notice) return fromRpc(a, await sendRecordedNotice(a.notice));
    if (a.error === 'NoticeSignerNotListed' && rukka) return fromRpc(a, await sendForgedNotice(rukka));
  } catch (err) {
    return { state: 'error', message: `the agents server did not answer (${(err as Error).message})` };
  }
  if (!a.simulate) return { state: 'error', message: 'nothing to re-run from the browser' };
  try {
    await publicClient.call({ account: a.simulate.from, to: a.simulate.to, data: a.simulate.data });
    return { state: 'passed' };
  } catch (err) {
    const d = decodeRukkaError(err);
    if (!d) return { state: 'error', message: ((err as { shortMessage?: string }).shortMessage ?? String(err)).split('\n')[0]! };
    return { state: 'refused', name: d.name, plain: plainReason(d), expected: expectedNames(a).includes(d.name) };
  }
}

function Result({ o }: { o: Outcome | undefined }) {
  if (!o) return <span className="muted">—</span>;
  if (o.state === 'running') return <span className="loading">calling</span>;
  if (o.state === 'passed') return <span className="st stopped">Not refused. This is a failure.</span>;
  if (o.state === 'error') return <span className="muted">{o.message}</span>;
  return (
    <span>
      <code className={o.expected ? 'ok' : 'bad'}>
        {o.name}
        {o.expected ? '' : ' (unexpected)'}
      </code>
      <br />
      <span className="muted" style={{ fontSize: 14 }}>
        {o.plain}
      </span>
    </span>
  );
}

export function Attacks() {
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [running, setRunning] = useState(false);
  const rukka = useRukka().data?.address;
  const list = ATTACKS ?? [];
  const runnable = list.filter(canRerun);
  const done = Object.values(outcomes).filter((o) => o.state === 'refused' && o.expected).length;

  const runAll = async () => {
    setRunning(true);
    setOutcomes(Object.fromEntries(runnable.map((a) => [a.id, { state: 'running' } as Outcome])));
    await Promise.all(
      runnable.map(async (a) => {
        const o = await rerun(a, rukka);
        setOutcomes((prev) => ({ ...prev, [a.id]: o }));
      }),
    );
    setRunning(false);
  };

  return (
    <>
      <p className="kicker">The refusal wall</p>
      <h1>What the chequebook refuses</h1>
      <p className="lede">
        Each attack with a reverted transaction was sent to Sepolia for real. The button repeats every on-chain attack now, as a read-only call from
        the attacker’s address, and prints the error the contract returns today. The no-address rule is read from the ABI Sourcify verified, and a
        forged notice goes to our live cashier agent, signed by a key made in your browser. The rest are covered by tests in the repository.
      </p>
      <div className="btn-row" style={{ margin: '18px 0 26px' }}>
        <button type="button" className="btn" disabled={running || !runnable.length} onClick={() => void runAll()}>
          {running ? 'Re-running…' : 'Re-run in my browser'}
        </button>
        {Object.keys(outcomes).length > 0 && !running && (
          <span className="num">
            {done} of {runnable.length} refused as expected
          </span>
        )}
        {done > 0 && done === runnable.length && !running && <Stamp kind="refused" line={`${done} OF ${runnable.length}`} tilt={-5} className="wall-stamp" />}
      </div>
      <div className="ledger">
        <table className="wall">
          <caption>Attacks and the refusal each one meets</caption>
          <thead>
            <tr>
              <th scope="col">No.</th>
              <th scope="col">Attack</th>
              <th scope="col">Expected</th>
              <th scope="col">Proof</th>
              <th scope="col">Re-run now</th>
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id}>
                <td className="num">{a.id}</td>
                <td className="w-attack">{a.title}</td>
                <td>
                  <code>{a.error}</code>
                </td>
                <td className="w-proof">
                  {a.tx ? <Tx hash={a.tx} label="reverted tx" /> : null}
                  {a.test && <div className="tests">{a.test}</div>}
                </td>
                <td className="w-result">{canRerun(a) ? <Result o={outcomes[a.id]} /> : <span className="muted">test only</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!ATTACKS && <Empty>The live attack run has not been published yet. The table fills from proofs/attacks.json after the run.</Empty>}
      </div>
    </>
  );
}
