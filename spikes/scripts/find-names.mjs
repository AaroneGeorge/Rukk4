// Read-only census: find real Sepolia ENSv2 names that carry ENSIP-31 payment-preference,
// ENSIP-28 accounts[11155111] and an agent-endpoint text record, then resolve each one
// through the Universal Resolver proxy with a plain eth_call.
// Usage: bun find-names.mjs [blocks=20000]  -> writes ../out/names.json
import { createPublicClient, http, keccak256, toHex, parseAbiItem, namehash, hexToString } from 'viem';
import { sepolia } from 'viem/chains';
import { writeFileSync, mkdirSync } from 'fs';

const LOGS_RPC = process.env.LOGS_RPC || 'https://sepolia.gateway.tenderly.co';
const c = createPublicClient({ chain: sepolia, transport: http(LOGS_RPC, { timeout: 30_000 }) });
const span = BigInt(process.argv[2] || 20000);
const head = await c.getBlockNumber();
const ev = {
  data: parseAbiItem('event DataUpdated(uint256 indexed recordId, string indexed keyHash, string key, bytes value)'),
  text: parseAbiItem('event TextUpdated(uint256 indexed recordId, string indexed keyHash, string key, string value)'),
  linked: parseAbiItem('event Linked(uint256 indexed recordId, bytes32 indexed node, bytes name)'),
};
const kh = (s) => keccak256(toHex(s));

async function scan(event, key) {
  const out = [];
  for (let f = head - span; f <= head; f += 5000n) {
    const t = f + 4999n > head ? head : f + 4999n;
    const logs = await c.request({ method: 'eth_getLogs', params: [{ fromBlock: toHex(f), toBlock: toHex(t),
      topics: [keccak256(toHex(event === 'data' ? 'DataUpdated(uint256,string,string,bytes)' : 'TextUpdated(uint256,string,string,string)')), null, kh(key)] }] });
    out.push(...logs);
  }
  // latest per (resolver, recordId)
  const latest = new Map();
  for (const l of out) latest.set(`${l.address.toLowerCase()}:${BigInt(l.topics[1])}`, l);
  return latest;
}

const pay = await scan('data', 'payment-preference');
const acc = await scan('data', 'accounts[11155111]');
const a2a = await scan('text', 'agent-endpoint[a2a]');
console.log('head', head, '| latest payment-preference records', pay.size, '| accounts[11155111]', acc.size, '| a2a', a2a.size);

// records that have both payment-preference and accounts
const both = [...pay.keys()].filter((k) => acc.has(k));
console.log('records with both', both.length);

function dnsDecode(hex) {
  const b = Buffer.from(hex.slice(2), 'hex'); const parts = []; let i = 0;
  while (i < b.length && b[i] !== 0) { parts.push(b.subarray(i + 1, i + 1 + b[i]).toString()); i += 1 + b[i]; }
  return parts.join('.');
}

const results = [];
for (const k of both.slice(0, 40)) {
  const [resolver, rid] = k.split(':');
  const linked = await c.request({ method: 'eth_getLogs', params: [{ fromBlock: toHex(head - 200000n), toBlock: toHex(head), address: resolver,
    topics: [keccak256(toHex('Linked(uint256,bytes32,bytes)')), toHex(BigInt(rid), { size: 32 })] }] }).catch((e) => []);
  if (!linked.length) continue;
  // name is ABI-encoded bytes in data
  const data = linked[linked.length - 1].data;
  const len = Number(BigInt('0x' + data.slice(66, 130)));
  const dns = '0x' + data.slice(130, 130 + len * 2);
  const name = dnsDecode(dns);
  if (!name) continue;
  results.push({ name, dns, node: namehash(name), resolver, recordId: rid, hasA2A: a2a.has(k) });
}
mkdirSync(new URL('../out/', import.meta.url), { recursive: true });
writeFileSync(new URL('../out/names.json', import.meta.url), JSON.stringify(results, null, 1));
console.log(results.map((r) => `${r.name} ${r.resolver} a2a=${r.hasA2A}`).join('\n'));
