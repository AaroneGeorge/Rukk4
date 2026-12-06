import {
  createPublicClient,
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  fallback,
  hexToBytes,
  http,
  keccak256,
  parseAbi,
  parseAbiItem,
  stringToHex,
  toHex,
} from 'viem';
import { namehash, packetToBytes } from 'viem/ens';
import { sepolia } from 'viem/chains';

export const DEFAULT_RPCS = [
  'https://sepolia.gateway.tenderly.co',
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.drpc.org',
];
export const UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
export const NO_PREFERENCE = (1n << 256n) - 1n;
const SEPOLIA_COIN_TYPE = 0x80000000n | 11155111n;
const SOURCIFY = 'https://sourcify.dev/server';

const PAYEE_SAFE_ADDRESS_INPUTS = new Set(['token', 'funder']);

const UR_ABI = parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)']);
const PROFILE_ABI = parseAbi([
  'function addr(bytes32 node) view returns (address)',
  'function addr(bytes32 node, uint256 coinType) view returns (bytes)',
  'function text(bytes32 node, string key) view returns (string)',
  'function data(bytes32 node, string key) view returns (bytes)',
]);
const OUTSIDE_ABI = parseAbi([
  'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
  'error ReentrancyGuardReentrantCall()',
  'error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)',
  'error SafeERC20FailedOperation(address token)',
  'error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)',
  'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event TextUpdated(uint256 indexed recordId, string indexed keyHash, string key, string value)',
  'event DataUpdated(uint256 indexed recordId, string indexed keyHash, string key, bytes value)',
  'event AddressUpdated(uint256 indexed recordId, uint256 coinType, bytes addressBytes)',
  'event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)',
  'event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)',
  'event LabelUnregistered(uint256 indexed tokenId, address indexed sender)',
]);
const ERC8004_ABI = parseAbi([
  'function tokenURI(uint256 agentId) view returns (string)',
  'function ownerOf(uint256 agentId) view returns (address)',
]);

export function dnsEncode(name) {
  return toHex(packetToBytes(name));
}

export function makeClient(rpcUrls = DEFAULT_RPCS) {
  return createPublicClient({
    chain: sepolia,
    transport: fallback(rpcUrls.map((u) => http(u, { timeout: 20_000, retryCount: 1 })), { retryCount: 2 }),
  });
}

function revertData(err) {
  let e = err;
  while (e) {
    if (typeof e.data === 'string' && e.data.startsWith('0x')) return e.data;
    if (typeof e.data?.data === 'string') return e.data.data;
    e = e.cause;
  }
  return undefined;
}

export function decodeRevert(abi, data) {
  if (!data || data === '0x') return { name: '(empty revert)', args: [] };
  try {
    const r = decodeErrorResult({ abi: [...abi, ...OUTSIDE_ABI], data });
    return { name: r.errorName, args: r.args ?? [] };
  } catch {
    return { name: data.slice(0, 10), args: [] };
  }
}

function plain(v) {
  if (typeof v === 'bigint') return v.toString();
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

export function matches(actual, expected) {
  if (expected === undefined) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.every((e, i) => matches(actual[i], e));
  }
  if (expected && typeof expected === 'object') {
    return actual != null && Object.entries(expected).every(([k, e]) => matches(actual[k], e));
  }
  if (actual == null) return expected == null;
  if (typeof expected === 'string' && expected.startsWith('label:')) {
    return BigInt(actual) >> 32n === BigInt(keccak256(stringToHex(expected.slice(6)))) >> 32n;
  }
  const a = String(plain(actual));
  const e = String(expected);
  return a.startsWith('0x') || e.startsWith('0x') ? a.toLowerCase() === e.toLowerCase() : a === e;
}

function short(v) {
  const s = typeof v === 'string' ? v : JSON.stringify(plain(v));
  return s.length > 90 ? `${s.slice(0, 87)}...` : s;
}

function substitute(value, vars) {
  if (typeof value === 'string') return value.replace(/\$(\w+)/g, (m, k) => (k in vars ? vars[k] : m));
  if (Array.isArray(value)) return value.map((v) => substitute(v, vars));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, vars)]));
  }
  return value;
}

function encodeArg(a) {
  return typeof a === 'string' && a.startsWith('dns:') ? dnsEncode(a.slice(4)) : a;
}

function callData(spec) {
  if (spec.data) return spec.data;
  const fn = parseAbiItem(spec.function);
  return encodeFunctionData({ abi: [fn], functionName: fn.name, args: (spec.args ?? []).map(encodeArg) });
}

export function payeeAddressInputs(abi) {
  const offending = [];
  const walk = (fn, inputs, path) => {
    for (const p of inputs) {
      if (p.type.startsWith('address') && !PAYEE_SAFE_ADDRESS_INPUTS.has(p.name)) {
        offending.push(`${fn}(${path}${p.name || '?'})`);
      }
      if (p.components) walk(fn, p.components, `${path}${p.name}.`);
    }
  };
  for (const item of abi) {
    if (item.type === 'function' && item.stateMutability !== 'view' && item.stateMutability !== 'pure') {
      walk(item.name, item.inputs ?? [], '');
    }
  }
  return offending;
}

export async function ensRead(client, name, record, blockNumber) {
  const node = namehash(name);
  let inner;
  if (record.type === 'addr') {
    inner = record.coinType === undefined
      ? encodeFunctionData({ abi: PROFILE_ABI, functionName: 'addr', args: [node] })
      : encodeFunctionData({ abi: PROFILE_ABI, functionName: 'addr', args: [node, BigInt(record.coinType)] });
  } else {
    inner = encodeFunctionData({ abi: PROFILE_ABI, functionName: record.type, args: [node, record.key] });
  }
  const [result, resolver] = await client.readContract({
    address: UNIVERSAL_RESOLVER,
    abi: UR_ABI,
    functionName: 'resolve',
    args: [dnsEncode(name), inner],
    blockNumber,
  });
  const fn = record.type === 'addr' && record.coinType === undefined
    ? PROFILE_ABI[0]
    : PROFILE_ABI.find((f) => f.name === record.type && (record.type !== 'addr' || f.inputs.length === 2));
  const value = decodeFunctionResult({ abi: [fn], functionName: fn.name, data: result });
  return { value, resolver };
}

async function payToAt(client, name, blockNumber) {
  const { value } = await ensRead(client, name, { type: 'addr', coinType: SEPOLIA_COIN_TYPE }, blockNumber);
  if (value && value !== '0x' && value.length === 42) return value;
  return (await ensRead(client, name, { type: 'addr' }, blockNumber)).value;
}

function dnsDecode(hex) {
  const b = hexToBytes(hex);
  const labels = [];
  for (let i = 0; b[i] !== 0 && i < b.length; i += b[i] + 1) {
    labels.push(new TextDecoder().decode(b.slice(i + 1, i + 1 + b[i])));
  }
  return labels.join('.');
}

async function simulate(client, abi, { from, to, data }) {
  try {
    const r = await client.call({ account: from, to, data });
    return { reverted: false, data: r.data };
  } catch (err) {
    const raw = revertData(err);
    if (raw === undefined) throw err;
    return { reverted: true, ...decodeRevert(abi, raw) };
  }
}

async function fetchJson(fetchFn, url) {
  const r = await fetchFn(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

function decodeLogs(abi, logs) {
  const out = [];
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: [...abi, ...OUTSIDE_ABI], data: log.data, topics: log.topics });
      out.push({ name: ev.eventName, args: ev.args, address: log.address });
    } catch {
      out.push({ name: log.topics[0], args: {}, address: log.address });
    }
  }
  return out;
}

export function createChecks(ctx) {
  const { client, abi, fetchFn } = ctx;

  return {
    async 'abi-no-payee-address'(c) {
      const repo = payeeAddressInputs(abi);
      if (repo.length) return { ok: false, detail: `repo ABI takes addresses: ${repo.join(', ')}` };
      const fns = abi.filter((f) => f.type === 'function' && f.stateMutability !== 'view').length;
      if (!ctx.verifiedAbi) return { ok: true, detail: `${fns} state-changing functions; only token/funder addresses` };
      const verified = payeeAddressInputs(ctx.verifiedAbi);
      if (verified.length) return { ok: false, detail: `verified ABI takes addresses: ${verified.join(', ')}` };
      return { ok: true, detail: `verified ABI: ${fns} state-changing functions, no payee address input` };
    },

    async sourcify(c) {
      const url = `${SOURCIFY}/v2/contract/${ctx.chainId}/${c.address}?fields=sources,abi`;
      const r = await fetchJson(fetchFn, url);
      if (r.match !== 'exact_match') return { ok: false, detail: `Sourcify match is ${r.match ?? 'none'}, not exact_match (${url})` };
      ctx.verifiedAbi = r.abi;
      if (!ctx.repoSources) return { ok: true, detail: `Sourcify ${r.match}` };
      const diffs = [];
      let compared = 0;
      for (const [path, { content }] of Object.entries(r.sources ?? {})) {
        const local = ctx.repoSources[path];
        if (local === undefined) {
          if (path.startsWith('src/')) diffs.push(`${path} (missing in the repo)`);
          continue;
        }
        compared++;
        if (keccak256(stringToHex(local)) !== keccak256(stringToHex(content))) diffs.push(path);
      }
      if (!compared) return { ok: false, detail: 'no verified source file found in the repo' };
      if (diffs.length) return { ok: false, detail: `repo differs from verified source: ${diffs.join(', ')}` };
      return { ok: true, detail: `Sourcify ${r.match}; ${compared} source files identical to the repo` };
    },

    async code(c) {
      const code = await client.getCode({ address: c.address });
      if (!code || code === '0x') return { ok: false, detail: 'no code at address' };
      if (c.expect?.keccak && keccak256(code) !== c.expect.keccak) {
        return { ok: false, detail: `runtime code hash ${keccak256(code)}` };
      }
      return { ok: true, detail: `runtime code ${keccak256(code).slice(0, 18)}...` };
    },

    async record(c) {
      const { value, resolver } = await ensRead(client, c.name, c.record);
      const e = c.expect ?? { nonEmpty: true };
      const empty = value == null || value === '' || value === '0x' || /^0x0{40}$/i.test(value);
      let ok = true;
      if (e.nonEmpty) ok = !empty;
      if (e.equals !== undefined) ok = ok && matches(value, e.equals);
      if (e.keccak) ok = ok && keccak256(value) === e.keccak.toLowerCase();
      return { ok, detail: `${c.name} ${c.record.key ?? 'addr'} = ${short(value)} (resolver ${resolver.slice(0, 10)})` };
    },

    async call(c) {
      const data = callData(c);
      const res = await simulate(client, abi, { from: c.from, to: c.address, data });
      if (c.expect?.reverts) {
        if (!res.reverted) return { ok: false, detail: `expected ${c.expect.reverts}, call succeeded` };
        return { ok: res.name === c.expect.reverts, detail: `reverts ${res.name}${res.args.length ? short(res.args) : ''}` };
      }
      if (res.reverted) return { ok: false, detail: `reverted ${res.name}` };
      const fn = c.function ? parseAbiItem(c.function) : undefined;
      const value = fn ? decodeFunctionResult({ abi: [fn], functionName: fn.name, data: res.data }) : res.data;
      return { ok: matches(value, c.expect?.equals), detail: short(value) };
    },

    async tx(c) {
      const receipt = await client.getTransactionReceipt({ hash: c.tx });
      const want = c.expect?.status ?? 'success';
      if (receipt.status !== want) return { ok: false, detail: `status ${receipt.status}, expected ${want}` };
      for (const side of ['from', 'to']) {
        const w = c.expect?.[side];
        if (w && receipt[side]?.toLowerCase() !== w.toLowerCase()) return { ok: false, detail: `${side} ${receipt[side]}, expected ${w}` };
      }
      if (want === 'reverted' || c.expect?.call) {
        const tx = await client.getTransaction({ hash: c.tx });
        if (want === 'reverted' && receipt.gasUsed >= tx.gas) return { ok: false, detail: `ran out of gas (${receipt.gasUsed}/${tx.gas})` };
        if (c.expect?.call) {
          const fn = parseAbiItem(c.expect.call.function);
          let decoded;
          try {
            decoded = decodeFunctionData({ abi: [fn], data: tx.input });
          } catch {
            return { ok: false, detail: `calldata is not ${fn.name}` };
          }
          if (!matches(decoded.args, c.expect.call.args.map(encodeArg))) return { ok: false, detail: `${fn.name} called with ${short(decoded.args)}` };
        }
      }
      const events = decodeLogs(abi, receipt.logs);
      for (const w of c.expect?.events ?? []) {
        const hit = events.find((e) => e.name === w.name
          && (!w.address || e.address.toLowerCase() === w.address.toLowerCase())
          && matches(e.args, w.args));
        if (!hit) return { ok: false, detail: `no ${w.name} event matching ${short(w.args ?? {})}` };
      }
      return { ok: true, detail: `${receipt.status} in block ${receipt.blockNumber}; ${(c.expect?.events ?? []).map((e) => e.name).join(', ') || 'no events checked'}` };
    },

    async ensip25(c) {
      const registry7930 = `0x0001000003aa36a714${c.registry.slice(2).toLowerCase()}`;
      const key = `agent-registration[${registry7930}][${c.agentId}]`;
      const { value } = await ensRead(client, c.name, { type: 'text', key });
      if (value !== '1') return { ok: false, detail: `${c.name} ${key} = ${short(value)}` };
      const uri = await client.readContract({ address: c.registry, abi: ERC8004_ABI, functionName: 'tokenURI', args: [BigInt(c.agentId)] });
      const prefix = 'data:application/json;base64,';
      const file = uri.startsWith(prefix) ? JSON.parse(atob(uri.slice(prefix.length))) : await fetchJson(fetchFn, uri);
      const ens = (file.services ?? []).find((x) => x.name === 'ENS');
      if (ens?.endpoint !== c.name) return { ok: false, detail: `entry ${c.agentId} names ${ens?.endpoint ?? 'no ENS service'}` };
      const owner = await client.readContract({ address: c.registry, abi: ERC8004_ABI, functionName: 'ownerOf', args: [BigInt(c.agentId)] });
      if (c.expect?.owner && owner.toLowerCase() !== c.expect.owner.toLowerCase()) return { ok: false, detail: `entry ${c.agentId} owned by ${owner}` };
      return { ok: true, detail: `${c.name} -> ERC-8004 #${c.agentId} -> ${ens.endpoint}, owner ${owner}` };
    },

    async cash(c) {
      const receipt = await client.getTransactionReceipt({ hash: c.tx });
      if (receipt.status !== 'success') return { ok: false, detail: `status ${receipt.status}` };
      const events = decodeLogs(abi, receipt.logs);
      const cashed = events.find((e) => e.name === 'ChequeCashed' && e.address.toLowerCase() === ctx.rukka.toLowerCase());
      if (!cashed) return { ok: false, detail: 'no ChequeCashed event from Rukka' };
      const { payTo, tokenPaid, id } = cashed.args;
      const cheque = await client.readContract({ address: ctx.rukka, abi, functionName: 'getCheque', args: [id] });
      const transfer = events.find((e) => e.name === 'Transfer'
        && e.address.toLowerCase() === tokenPaid.toLowerCase()
        && e.args.from.toLowerCase() === ctx.rukka.toLowerCase());
      if (!transfer) return { ok: false, detail: 'no token Transfer out of Rukka' };
      if (transfer.args.to.toLowerCase() !== payTo.toLowerCase()) {
        return { ok: false, detail: `Transfer to ${transfer.args.to}, event says ${payTo}` };
      }
      if (transfer.args.value !== cheque.amount) return { ok: false, detail: `paid ${transfer.args.value}, cheque ${cheque.amount}` };
      const name = dnsDecode(cheque.payee);
      const resolved = await payToAt(client, name, receipt.blockNumber);
      if (resolved.toLowerCase() !== payTo.toLowerCase()) {
        return { ok: false, detail: `${name} resolved to ${resolved} at block ${receipt.blockNumber}, paid ${payTo}` };
      }
      return { ok: true, detail: `cheque ${id}: ${cheque.amount} to ${payTo} = addr(${name}) at block ${receipt.blockNumber}` };
    },
  };
}

async function checkAttack(ctx, a) {
  const parts = [];
  let ok = true;
  if (a.test && ctx.testSources) {
    const sources = Object.values(ctx.testSources);
    const missing = [a.test].flat().filter((t) => !sources.some((src) => src.includes(t)));
    ok &&= missing.length === 0;
    parts.push(missing.length ? `test not found: ${missing.join(', ')}` : `tests: ${[a.test].flat().join(', ')}`);
  }
  if (a.check) {
    const r = await ctx.checks[a.check](a);
    ok &&= r.ok;
    parts.push(r.detail);
  }
  if (a.simulate) {
    const res = await simulate(ctx.client, ctx.abi, a.simulate);
    const hit = res.reverted && res.name === a.error;
    ok &&= hit;
    parts.push(res.reverted ? `now: ${res.name}` : 'now: call SUCCEEDS');
  }
  if (a.tx) {
    const [receipt, tx] = await Promise.all([
      ctx.client.getTransactionReceipt({ hash: a.tx }),
      ctx.client.getTransaction({ hash: a.tx }),
    ]);
    const mined = receipt.status === 'reverted' && receipt.gasUsed < tx.gas;
    const same = !a.simulate || (
      tx.from.toLowerCase() === a.simulate.from.toLowerCase()
      && tx.to?.toLowerCase() === a.simulate.to.toLowerCase()
      && tx.input.toLowerCase() === a.simulate.data.toLowerCase());
    ok &&= mined && same;
    parts.push(mined ? `tx reverted in block ${receipt.blockNumber}` : `tx ${receipt.status}, gas ${receipt.gasUsed}/${tx.gas}`);
    if (!same) parts.push('tx differs from the simulated call');
  }
  if (a.http) {
    const r = await ctx.fetchFn(a.http.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(a.http.body),
    });
    const text = await r.text();
    const hit = text.includes(a.error);
    ok &&= hit;
    parts.push(hit ? `agent answered ${a.error}` : `agent answered HTTP ${r.status}: ${short(text)}`);
  }
  if (!parts.length) return { ok: false, detail: 'nothing to check' };
  return { ok, detail: parts.join('; ') };
}

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function runVerify({
  abi,
  rukka,
  claims = [],
  attacks = [],
  chainId = 11155111,
  rpcUrls = DEFAULT_RPCS,
  fetchFn = globalThis.fetch.bind(globalThis),
  repoSources,
  testSources,
  client = makeClient(rpcUrls),
  concurrency = 4,
  onResult,
}) {
  const vars = { rukka, ur: UNIVERSAL_RESOLVER };
  const ctx = { client, abi, fetchFn, chainId, rukka, repoSources, testSources };
  ctx.checks = createChecks(ctx);

  const guard = async (section, item, fn) => {
    let r;
    try {
      r = await fn();
    } catch (err) {
      r = { ok: false, detail: `error: ${short(err.shortMessage ?? err.message)}` };
    }
    const row = { section, id: item.id, title: item.claim ?? item.title, ...r };
    onResult?.(row);
    return row;
  };

  const results = [];
  for (const c of claims.filter((x) => x.kind === 'sourcify')) {
    results.push(await guard('claim', c, () => ctx.checks.sourcify(substitute(c, vars))));
  }
  results.push(...await pool(claims.filter((c) => c.kind !== 'sourcify'), concurrency, (c) => guard('claim', c, () => {
    const check = ctx.checks[c.kind];
    if (!check) throw new Error(`unknown claim kind ${c.kind}`);
    return check(substitute(c, vars));
  })));
  results.push(...await pool(attacks, concurrency, (a) => guard('attack', a, () => checkAttack(ctx, substitute(a, vars)))));
  return results;
}
