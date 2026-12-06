import { useQuery } from '@tanstack/react-query';
import { parseAbi, zeroAddress, zeroHash, type Address } from 'viem';
import {
  agentRegistrationKey,
  ERC8004_REGISTRY,
  decodePolicy,
  keyResource,
  permissionedResolverAbi,
  pickPreference,
  readText,
  ResolverRole,
  RukkaKey,
} from '@sdk/index';
import { ROOT_NAME } from '../config';
import { publicClient } from '../chain/clients';
import { useInspect, usePolicy, useRukka, useTender, useTexts, useTills } from '../chain/hooks';
import { Addr, ErrorNote, Loading } from '../components/ui';
import { money, short } from '../lib/format';
import { AGENTS, type AgentEntry } from '../repoData';

const TEXT_KEYS = [RukkaKey.role, RukkaKey.status, RukkaKey.context, RukkaKey.endpoint('a2a'), RukkaKey.endpoint('mcp'), 'email'];

function Check({ ok, label, children }: { ok: boolean | null; label: string; children: React.ReactNode }) {
  return (
    <div className="check-row">
      <span className={`st ${ok === null ? 'open' : ok ? 'paid' : 'stopped'}`}>{ok === null ? 'checking' : ok ? 'holds' : 'fails'}</span>
      <span className="num">{label}</span>
      <span className="muted">{children}</span>
    </div>
  );
}

function useGrants(resolver: Address | undefined, key: Address | undefined) {
  return useQuery({
    queryKey: ['grants', resolver, key],
    enabled: !!resolver && !!key && resolver !== zeroAddress,
    queryFn: async () => {
      const read = (functionName: 'roles' | 'roleCount', k: string) =>
        functionName === 'roles'
          ? publicClient.readContract({ address: resolver!, abi: permissionedResolverAbi, functionName: 'roles', args: [keyResource(k), key!] })
          : publicClient.readContract({ address: resolver!, abi: permissionedResolverAbi, functionName: 'roleCount', args: [keyResource(k)] });
      const [statusRoles, statusCount, policyRoles] = await Promise.all([read('roles', RukkaKey.status), read('roleCount', RukkaKey.status), read('roles', RukkaKey.policy)]);
      return {
        statusEdit: (statusRoles & ResolverRole.SET_TEXT) !== 0n,
        statusHolders: (statusCount / ResolverRole.SET_TEXT) & 0xfn,
        policyEdit: (policyRoles & ResolverRole.SET_DATA) !== 0n,
      };
    },
    retry: 0,
  });
}

const registryAbi = parseAbi(['function tokenURI(uint256 agentId) view returns (string)']);

type RegistrationFile = { name?: string; services?: { name?: string; endpoint?: string }[]; endpoints?: { name?: string; endpoint?: string }[] };

async function readRegistration(agentId: string): Promise<RegistrationFile> {
  const uri = await publicClient.readContract({ address: ERC8004_REGISTRY, abi: registryAbi, functionName: 'tokenURI', args: [BigInt(agentId)] });
  const b64 = uri.match(/^data:application\/json;base64,(.*)$/)?.[1];
  if (b64) return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)))) as RegistrationFile;
  if (uri.startsWith('data:application/json,')) return JSON.parse(decodeURIComponent(uri.slice('data:application/json,'.length))) as RegistrationFile;
  throw new Error('the entry is not stored on-chain');
}

/** ENSIP-25 read both ways: the name's agent-registration record points at the entry, and the entry's file names the ENS name back. */
function useRegistryLink(agent: AgentEntry) {
  return useQuery({
    queryKey: ['registry-link', agent.name, agent.agentId],
    enabled: !!agent.agentId,
    queryFn: async () => {
      const [record, file] = await Promise.all([readText(publicClient, agent.name, agentRegistrationKey(agent.agentId!)), readRegistration(agent.agentId!)]);
      const entryNames = [...(file.services ?? []), ...(file.endpoints ?? [])]
        .filter((x) => x.name?.toUpperCase() === 'ENS' && typeof x.endpoint === 'string')
        .map((x) => x.endpoint!);
      return { nameToEntry: !!record && record !== '0', entryToName: entryNames.includes(agent.name), entryNames };
    },
    retry: 1,
  });
}

function AgentCard({ agent }: { agent: AgentEntry }) {
  const view = useInspect(agent.name);
  const policy = usePolicy(agent.name);
  const texts = useTexts(agent.name, TEXT_KEYS);
  const tender = useTender().data ?? [];
  const tills = useTills().data;
  const key = agent.key ?? view.data?.accounts[0];
  const grants = useGrants(agent.resolver ?? view.data?.resolver, key);
  const link = useRegistryLink(agent);

  const t = texts.data ?? {};
  const context = t[RukkaKey.context];
  const decoded = view.data && view.data.policy !== '0x' ? decodePolicy(view.data.policy) : null;
  const valid = view.data?.consents.filter((c) => c.statusName === 'VALID') ?? [];
  const pick =
    view.data && tender[0]
      ? pickPreference(view.data.preference, { chequeToken: tender[0].address, amount: 1_000_000n, tender: tender.map((x) => x.address), till: (a) => tills?.get(a.toLowerCase()) ?? 0n })
      : null;

  return (
    <article className="panel agent">
      <header className="agent-head">
        <h2 className="hand-name">{agent.name}</h2>
        <span className="st open">{t[RukkaKey.role] ?? agent.role}</span>
      </header>
      {view.isPending && <Loading>Reading {agent.name} through the chequebook</Loading>}
      {view.isError && <ErrorNote title={`inspect(${agent.name}) failed.`} error={view.error} />}
      {view.data && !view.data.readable && <ErrorNote title={`${agent.name} is not readable on-chain yet.`} />}
      {view.data?.readable && (
        <dl className="readout">
          <dt>Status record</dt>
          <dd>{t[RukkaKey.status] || <span className="muted">empty</span>}</dd>
          <dt>Says of itself</dt>
          <dd>
            {context ? (
              <details className="context">
                <summary>{context.replace(/^#.*\n/, '').split('\n')[0]}</summary>
                <pre className="cmd">{context}</pre>
              </details>
            ) : (
              <span className="muted">no agent-context</span>
            )}
          </dd>
          <dt>Pays to</dt>
          <dd>{view.data.payTo !== zeroAddress ? <Addr a={view.data.payTo} /> : <span className="muted">no address record</span>}</dd>
          <dt>Policy on its name</dt>
          <dd>
            {decoded ? (
              <span className="num">
                {money(decoded.maxPerCheque)} per cheque · {money(decoded.maxPerDay)} per day · stop window {decoded.minStopWindow} s
              </span>
            ) : (
              <span className="muted">no rukka.policy record</span>
            )}
            {policy.data && policy.data.hash !== zeroHash && <div className="num muted">hash {short(policy.data.hash, 10, 6)}</div>}
          </dd>
          <dt>Edit rights</dt>
          <dd>
            {!key && <span className="muted">agent key unknown</span>}
            {grants.isPending && key && <span className="loading">reading roles</span>}
            {grants.isError && <span className="muted">roles could not be read</span>}
            {grants.data && (
              <>
                <div>
                  <span className="num">rukka.status</span>: key <Addr a={key!} /> {grants.data.statusEdit ? 'may edit' : 'may not edit'}
                  <span className="muted">
                    {' '}
                    ({grants.data.statusHolders.toString()} holder{grants.data.statusHolders === 1n ? '' : 's'} of this edit right)
                  </span>
                </div>
                <div>
                  <span className="num">rukka.policy</span>: key {grants.data.policyEdit ? 'may edit (unexpected)' : 'refused by ENS'}
                </div>
              </>
            )}
          </dd>
          <dt>Standards</dt>
          <dd>
            <Check ok={!agent.agentId ? false : link.data ? link.data.nameToEntry && link.data.entryToName : link.isError ? false : null} label="ENSIP-25">
              {!agent.agentId && 'no registry entry listed'}
              {agent.agentId && !link.data && `ERC-8004 entry ${agent.agentId}`}
              {link.data && (
                <>
                  {link.data.nameToEntry ? `name → entry ${agent.agentId}` : `name does not point to entry ${agent.agentId}`}
                  {' · '}
                  {link.data.entryToName ? `entry → ${agent.name}` : `entry names ${link.data.entryNames.join(', ') || 'no ENS name'}`}
                  {link.data.nameToEntry && link.data.entryToName ? ' (both ways)' : ' (one way only)'}
                </>
              )}
            </Check>
            <Check ok={!!t[RukkaKey.context] && !!(t[RukkaKey.endpoint('a2a')] || t[RukkaKey.endpoint('mcp')])} label="ENSIP-26">
              context and endpoint records
            </Check>
            <Check ok={valid.length > 0} label="ENSIP-28">
              {valid.length} of {view.data.accounts.length} listed account{view.data.accounts.length === 1 ? '' : 's'} verify on-chain
            </Check>
            <Check ok={pick ? pick.kind === 'entry' : null} label="ENSIP-31">
              {pick?.kind === 'entry' ? `entry ${pick.prefIndex} payable` : 'no payable preference entry'}
            </Check>
          </dd>
        </dl>
      )}
    </article>
  );
}

function SharedBoard() {
  const q = useTexts(ROOT_NAME, [RukkaKey.board]);
  const raw = q.data?.[RukkaKey.board];
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  return (
    <div className="panel">
      <h2>
        The shared record: <span className="num">rukka.board</span> on {ROOT_NAME}
      </h2>
      <p className="hint">Every agent holds a grant to write this one record on the parent name, and nothing else there.</p>
      {q.isPending && <Loading>Reading the shared record</Loading>}
      {q.data && !raw && <p className="muted">The record is empty so far.</p>}
      {raw && <pre className="cmd">{parsed ? JSON.stringify(parsed, null, 2) : raw}</pre>}
    </div>
  );
}

export function Agents() {
  const rukka = useRukka();
  return (
    <>
      <p className="kicker">The fleet</p>
      <h1>Agents are names</h1>
      <p className="lede">
        Each agent is a subname of {ROOT_NAME} with its own resolver. Its spending policy sits on its name as a record its own key cannot change; the
        contract reads it, checks the hash every cheque carries, and enforces the caps.
      </p>
      {rukka.isPending && <Loading>Finding the chequebook</Loading>}
      {rukka.isError && <ErrorNote title="The chequebook could not be found." error={rukka.error} />}
      {rukka.data && (
        <div className="agents-list section" style={{ marginTop: 24 }}>
          {AGENTS.map((a) => (
            <AgentCard key={a.name} agent={a} />
          ))}
          <SharedBoard />
        </div>
      )}
    </>
  );
}
