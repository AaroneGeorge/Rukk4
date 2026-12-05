import { getAddress, isAddress, type Address, type Hex } from 'viem';
import { ROOT_NAME } from './config';

type Json = Record<string, unknown>;

const deployments = import.meta.glob<Json>('../../contracts/deployments/11155111.json', { eager: true, import: 'default' });
const manifests = import.meta.glob<Json>('../../ens/manifest.json', { eager: true, import: 'default' });
const attackFiles = import.meta.glob<unknown>('../../proofs/attacks.json', { eager: true, import: 'default' });
const claimFiles = import.meta.glob<Json>('../../proofs/claims.json', { eager: true, import: 'default' });
const exhibitFiles = import.meta.glob<Json>('../../proofs/exhibits.json', { eager: true, import: 'default' });

const deployment: Json = Object.values(deployments)[0] ?? {};
const manifest: Json = Object.values(manifests)[0] ?? {};

const asAddress = (v: unknown): Address | null => (typeof v === 'string' && isAddress(v) ? getAddress(v) : null);

export const DEPLOYED_AT: Address | null = asAddress(deployment.Rukka);

export const DEPLOY_BLOCK: bigint | null = (() => {
  const b = deployment.blockNumber ?? deployment.block ?? deployment.deployBlock;
  return typeof b === 'number' || typeof b === 'string' ? BigInt(b) : null;
})();

export type AgentEntry = { name: string; role: string; resolver: Address | null; key: Address | null; agentId: string | null };

export const AGENTS: AgentEntry[] = (() => {
  const raw = manifest.names ?? manifest.agents;
  const out: AgentEntry[] = [];
  const add = (name: unknown, entry: Json) => {
    if (typeof name !== 'string' || !name.endsWith(`.${ROOT_NAME}`)) return;
    const erc8004 = (entry.erc8004 ?? {}) as Json;
    const id = entry.agentId ?? entry.erc8004Id ?? erc8004.agentId ?? erc8004.id;
    out.push({
      name,
      role: typeof entry.role === 'string' ? entry.role : name.split('.')[0]!.replace(/-\d+$/, ''),
      resolver: asAddress(entry.resolver),
      key: asAddress(entry.key) ?? asAddress(entry.address) ?? asAddress(entry.account),
      agentId: typeof id === 'string' || typeof id === 'number' ? String(id) : null,
    });
  };
  if (Array.isArray(raw)) for (const a of raw) add(typeof a === 'string' ? a : (a as Json)?.name, typeof a === 'object' && a ? (a as Json) : {});
  else if (raw && typeof raw === 'object') for (const [k, a] of Object.entries(raw)) add((a as Json)?.name ?? k, typeof a === 'object' && a ? (a as Json) : {});
  if (out.length) return out;
  return ['cashier', 'scout-1', 'scout-2', 'scout-3'].map((l) => ({
    name: `${l}.${ROOT_NAME}`,
    role: l.replace(/-\d+$/, ''),
    resolver: null,
    key: null,
    agentId: null,
  }));
})();

export const FIXTURE_NAMES: string[] = (() => {
  const raw = manifest.fixtures ?? manifest.fixture ?? manifest.payee;
  const names = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out = names.map((n) => (typeof n === 'string' ? n : (n as Json)?.name)).filter((n): n is string => typeof n === 'string');
  return out.length ? out : ['dukaan.eth'];
})();

export function isOwnName(name: string): boolean {
  return [ROOT_NAME, ...FIXTURE_NAMES].some((own) => name === own || name.endsWith(`.${own}`));
}

export type Attack = {
  id: string;
  title: string;
  error: string;
  layer?: string;
  test?: string;
  tx?: Hex;
  simulate?: { from: Address; to: Address; data: Hex };
  notice?: Json;
  check?: string;
};

export const ATTACKS: Attack[] | null = (() => {
  const raw = Object.values(attackFiles)[0];
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as Json).attacks : null;
  if (!Array.isArray(list)) return null;
  return list
    .filter((a): a is Json => !!a && typeof a === 'object')
    .map((a) => ({
      id: String(a.id),
      title: String(a.title ?? ''),
      error: String(a.error ?? ''),
      layer: typeof a.layer === 'string' ? a.layer : undefined,
      test: Array.isArray(a.test) ? a.test.map(String).join(' · ') : typeof a.test === 'string' ? a.test : undefined,
      check: typeof a.check === 'string' ? a.check : undefined,
      tx: typeof a.tx === 'string' && a.tx.startsWith('0x') ? (a.tx as Hex) : undefined,
      simulate:
        a.simulate && typeof a.simulate === 'object' && asAddress((a.simulate as Json).to)
          ? {
              from: asAddress((a.simulate as Json).from) ?? '0x0000000000000000000000000000000000000000',
              to: asAddress((a.simulate as Json).to)!,
              data: String((a.simulate as Json).data) as Hex,
            }
          : undefined,
      notice: a.notice && typeof a.notice === 'object' ? (a.notice as Json) : undefined,
    }));
})();

export const CLAIM_GROUPS: [string, string][] = (() => {
  const groups = (Object.values(claimFiles)[0]?.groups ?? {}) as Json;
  return Object.entries(groups)
    .filter((e): e is [string, string] => typeof e[1] === 'string')
    .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)));
})();

export const EXHIBITS: { label: string; id: string }[] = (() => {
  const cheques = (Object.values(exhibitFiles)[0]?.cheques ?? {}) as Json;
  return Object.entries(cheques)
    .filter(([, id]) => typeof id === 'string' || typeof id === 'number')
    .map(([label, id]) => ({ label, id: String(id) }));
})();
