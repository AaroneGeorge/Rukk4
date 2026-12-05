import { keccak256, toHex, hexToBigInt, decodeAbiParameters, type Address, type Hex } from 'viem';
import { dnsDecode } from '../../sdk/src/dns.ts';
import { logsClient } from './chain.ts';
import { accounts, addr, text } from './ens.ts';
import { readJson, writeJson } from './store.ts';

export type Candidate = {
  name: string;
  resolver: Address;
  a2a: string;
  mcp: string;
  web: string;
  context: string;
  email: string;
  payTo?: Address;
  accounts: Address[];
};

const TEXT_UPDATED = keccak256(toHex('TextUpdated(uint256,string,string,string)'));
const LINKED = keccak256(toHex('Linked(uint256,bytes32,bytes)'));
const ENDPOINT_KEYS = ['agent-endpoint[a2a]', 'agent-endpoint[mcp]'];
const STEP = BigInt(process.env.LOGS_STEP || '5000');
const FULL_SWEEP = 500_000n;

type Log = { address: Address; topics: Hex[]; data: Hex };

async function logs(filter: { address?: Address; topics: (Hex | Hex[] | null)[] }, from: bigint, to: bigint): Promise<Log[]> {
  const out: Log[] = [];
  for (let f = from; f <= to; f += STEP) {
    const t = f + STEP - 1n > to ? to : f + STEP - 1n;
    out.push(...((await logsClient.request({
      method: 'eth_getLogs',
      params: [{ ...filter, fromBlock: toHex(f), toBlock: toHex(t) }],
    } as never)) as Log[]));
  }
  return out;
}

/** (resolver, recordId) -> name, from every resolver's Linked events in one sweep. */
async function linkedNames(from: bigint, to: bigint): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const l of await logs({ topics: [LINKED] }, from, to)) {
    try {
      const [dns] = decodeAbiParameters([{ type: 'bytes' }], l.data);
      names.set(`${l.address.toLowerCase()}:${hexToBigInt(l.topics[1]!)}`, dnsDecode(dns));
    } catch {}
  }
  return names;
}

/** Names whose agent endpoint records changed in blocks [from, head], read through the Universal Resolver. */
export async function census(from: bigint, head: bigint): Promise<Candidate[]> {
  const hits = await logs({ topics: [TEXT_UPDATED, null, ENDPOINT_KEYS.map((k) => keccak256(toHex(k)))] }, from, head);
  const linked = await linkedNames(from, head);
  const found = new Map<string, Address>();
  for (const l of hits) {
    const name = linked.get(`${l.address.toLowerCase()}:${hexToBigInt(l.topics[1]!)}`);
    if (name && name.includes('.')) found.set(name, l.address.toLowerCase() as Address);
  }
  console.log(`census: ${hits.length} endpoint record updates, ${linked.size} linked records, ${found.size} names`);
  const out: Candidate[] = [];
  const all = [...found];
  for (let i = 0; i < all.length; i += 20) {
    out.push(...(await Promise.all(all.slice(i, i + 20).map(async ([name, resolver]) => {
      const [a2a, mcp, web, context, email, payTo, accts] = await Promise.all([
        text(name, 'agent-endpoint[a2a]'), text(name, 'agent-endpoint[mcp]'), text(name, 'agent-endpoint[web]'),
        text(name, 'agent-context'), text(name, 'email'), addr(name), accounts(name),
      ]);
      return { name, resolver, a2a, mcp, web, context, email, payTo, accounts: accts };
    }))));
  }
  return out;
}

export const loadCensus = () => readJson<Candidate[]>('census.json', []);

type Meta = { head: string };

/** Scans the blocks since the last census (all of the last FULL_SWEEP blocks the first time) and merges by name. */
export async function refreshCensus(): Promise<{ added: number; total: number }> {
  const head = await logsClient.getBlockNumber();
  const meta = readJson<Meta | null>('census-meta.json', null);
  const known = new Map(loadCensus().map((c) => [c.name, c]));
  const from = meta && known.size ? BigInt(meta.head) - 100n : head - FULL_SWEEP;
  let added = 0;
  for (const c of await census(from, head)) {
    if (!known.has(c.name)) added++;
    known.set(c.name, c);
  }
  writeJson('census.json', [...known.values()]);
  writeJson('census-meta.json', { head: head.toString() });
  return { added, total: known.size };
}

if (import.meta.main) {
  const r = await refreshCensus();
  const all = loadCensus();
  console.log(`census: ${r.added} new, ${r.total} names | with accounts ${all.filter((c) => c.accounts.length).length} | with addr ${all.filter((c) => c.payTo).length}`);
}
