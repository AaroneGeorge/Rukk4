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
const DATA_UPDATED = keccak256(toHex('DataUpdated(uint256,string,string,bytes)'));
const LINKED = keccak256(toHex('Linked(uint256,bytes32,bytes)'));
const KEYS = ['agent-endpoint[a2a]', 'agent-endpoint[mcp]', 'agent-context', 'accounts[11155111]'];
const STEP = 5000n;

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

export async function census(blocks: bigint): Promise<Candidate[]> {
  const head = await logsClient.getBlockNumber();
  const from = head - blocks;
  const hits = await logs({ topics: [[TEXT_UPDATED, DATA_UPDATED], null, KEYS.map((k) => keccak256(toHex(k)))] }, from, head);
  const linked = await linkedNames(from, head);
  const found = new Map<string, Address>();
  for (const l of hits) {
    const name = linked.get(`${l.address.toLowerCase()}:${hexToBigInt(l.topics[1]!)}`);
    if (name && name.includes('.')) found.set(name, l.address.toLowerCase() as Address);
  }
  console.log(`census: ${hits.length} record updates, ${linked.size} linked records, ${found.size} names`);
  const out: Candidate[] = [];
  for (const [name, resolver] of found) {
    const [a2a, mcp, web, context, email, payTo, accts] = await Promise.all([
      text(name, 'agent-endpoint[a2a]'), text(name, 'agent-endpoint[mcp]'), text(name, 'agent-endpoint[web]'),
      text(name, 'agent-context'), text(name, 'email'), addr(name), accounts(name),
    ]);
    out.push({ name, resolver, a2a, mcp, web, context, email, payTo, accounts: accts });
  }
  return out;
}

export const loadCensus = () => readJson<Candidate[]>('census.json', []);

if (import.meta.main) {
  const blocks = BigInt(process.argv[2] ?? '150000');
  const found = await census(blocks);
  writeJson('census.json', found);
  const reachable = found.filter((c) => c.a2a || c.mcp);
  console.log(`names ${found.length} | with endpoint ${reachable.length} | with accounts ${found.filter((c) => c.accounts.length).length} | with addr ${found.filter((c) => c.payTo).length}`);
}
