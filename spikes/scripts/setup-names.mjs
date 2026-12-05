// Spike 4 (live): register rukka.eth on ENSv2 Sepolia, deploy a PermissionedResolver, write records for
// rukka.eth + cashier.rukka.eth + scout-1.rukka.eth (resolver-record subnames), then prove a per-key EAC grant.
// Env: PK (funded key, never printed), RPC (default publicnode), OUT (state file), DRY=1 for an anvil fork.
// Usage: PK=... RPC=... bun setup-names.mjs
import {
  createPublicClient, createWalletClient, http, parseAbi, encodeFunctionData, encodeAbiParameters,
  keccak256, toHex, stringToHex, decodeAbiParameters, namehash, parseEventLogs, decodeErrorResult, concat, formatEther,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { readFileSync, writeFileSync, existsSync } from 'fs';

const RPC = process.env.RPC || 'https://ethereum-sepolia-rpc.publicnode.com';
const OUT = process.env.OUT || new URL('../out/live.json', import.meta.url).pathname;
const DRY = process.env.DRY === '1';
let pk = process.env.PK; if (!pk) throw new Error('PK missing');
if (!pk.startsWith('0x')) pk = '0x' + pk;
const me = privateKeyToAccount(pk);
// delegate key derived from the main key; never printed, reproducible without storing a new secret
const delegate = privateKeyToAccount(keccak256(concat([pk, stringToHex('rukka-spike-delegate-v1')])));
pk = undefined;

const A = {
  registrar: '0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3',
  ethRegistry: '0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4',
  factory: '0xda70306c98e97ece36f997a21368e53298572991',
  resolverImpl: '0x115eb53f0c60696633855f90b138178fb40b2b2c',
  mockUSDC: '0x240b0316Df57887DBBE58b586508b19e633a14aa',
  ur: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
};
const LABEL = process.env.LABEL || 'rukka';
const NAME = `${LABEL}.eth`;
const SUBS = ['cashier', 'scout-1'].map((s) => `${s}.${NAME}`);
const ONE_YEAR = 31536000n;
const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;
const ROLE_SET_TEXT = 1n << 4n;
const DELEGATED_KEY = 'rukka.root';

const pub = createPublicClient({ chain: sepolia, transport: http(RPC, { timeout: 60_000 }) });
const w = createWalletClient({ account: me, chain: sepolia, transport: http(RPC) });
const wd = createWalletClient({ account: delegate, chain: sepolia, transport: http(RPC) });

const abi = {
  erc20: parseAbi(['function mint(address,uint256)', 'function approve(address,uint256) returns (bool)', 'function balanceOf(address) view returns (uint256)']),
  registrar: parseAbi([
    'function isAvailable(string) view returns (bool)',
    'function getRegisterPrice(string,uint64,address) view returns (uint256,uint256)',
    'function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) pure returns (bytes32)',
    'function commit(bytes32)',
    'function commitmentAt(bytes32) view returns (uint64)',
    'function register(string,address,bytes32,address,address,uint64,address,bytes32) returns (uint256)',
  ]),
  registry: parseAbi(['function getResolver(string) view returns (address)', 'function ownerOf(uint256) view returns (address)']),
  factory: parseAbi([
    'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
    'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
  ]),
  resolver: parseAbi([
    'function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)',
    'function multicall(bytes[] calls) returns (bytes[])',
    'function setText(bytes name, string key, string value)',
    'function setData(bytes name, string key, bytes value)',
    'function setAddress(bytes name, uint256 coinType, bytes addressBytes)',
    'function grantSetterRoles(bytes setter, address account) returns (bool)',
    'function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)',
    'function roleCount(uint256 resource) view returns (uint256)',
    'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)',
    'function roles(uint256 resource, address account) view returns (uint256)',
    'function text(bytes32 node, string key) view returns (string)',
    'function data(bytes32 node, string key) view returns (bytes)',
    'error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)',
    'error EACCannotGrantRoles(uint256 resource, uint256 roleBitmap, address account)',
  ]),
  ur: parseAbi(['function resolve(bytes name, bytes data) view returns (bytes, address)']),
};

const dns = (name) => concat([...name.split('.').map((l) => concat([toHex(l.length, { size: 1 }), stringToHex(l)])), '0x00']);
const state = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const save = () => writeFileSync(OUT, JSON.stringify(state, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 1));
const tx = async (label, client, req) => {
  const hash = await client.writeContract(req);
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(`${label}: ${hash} status=${r.status} gas=${r.gasUsed}`);
  (state.txs ||= {})[label] = { hash, status: r.status, gasUsed: r.gasUsed.toString() };
  save();
  if (r.status !== 'success') throw new Error(label + ' failed');
  return r;
};

console.log('network', DRY ? 'anvil fork' : 'sepolia', '| me', me.address, '| delegate', delegate.address, '| name', NAME);
console.log('ETH', formatEther(await pub.getBalance({ address: me.address })));
state.me = me.address; state.delegate = delegate.address; state.name = NAME; save();

// 1. MockUSDC for the fee (open mint)
const price = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'getRegisterPrice', args: [LABEL, ONE_YEAR, A.mockUSDC] }).catch(() => null);
console.log('price 1y in MockUSDC (6 dp)', price);
const bal = await pub.readContract({ address: A.mockUSDC, abi: abi.erc20, functionName: 'balanceOf', args: [me.address] });
if (bal < 100_000000n) await tx('mint-mockusdc', w, { address: A.mockUSDC, abi: abi.erc20, functionName: 'mint', args: [me.address, 100_000000n] });

// 2. Our PermissionedResolver proxy (salt per docs: keccak256("OwnedResolver"), owner, version)
if (!state.resolver) {
  const version = BigInt(process.env.RESOLVER_VERSION || 0);
  const salt = BigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }],
    [keccak256(stringToHex('OwnedResolver')), me.address, version])));
  const init = encodeFunctionData({ abi: abi.resolver, functionName: 'initialize', args: [[{ account: me.address, roleBitmap: ALL_ROLES }], []] });
  const r = await tx('deploy-resolver', w, { address: A.factory, abi: abi.factory, functionName: 'deployProxy', args: [A.resolverImpl, salt, init] });
  const [log] = parseEventLogs({ abi: abi.factory, eventName: 'ProxyDeployed', logs: r.logs });
  state.resolver = log.args.proxyAddress; save();
}
const RES = state.resolver;
console.log('resolver', RES);

// 3. Register the name (commit, wait > MIN_COMMITMENT_AGE, register)
const available = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'isAvailable', args: [LABEL] });
if (available) {
  state.secret ||= keccak256(stringToHex(`rukka-secret-${Date.now()}`)); save();
  const ZERO = '0x0000000000000000000000000000000000000000';
  const REF = '0x' + '00'.repeat(32);
  const c = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'makeCommitment',
    args: [LABEL, me.address, state.secret, ZERO, RES, ONE_YEAR, REF] });
  const at = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'commitmentAt', args: [c] });
  if (at === 0n) await tx('commit', w, { address: A.registrar, abi: abi.registrar, functionName: 'commit', args: [c] });
  const commitTs = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'commitmentAt', args: [c] });
  if (DRY) { await pub.request({ method: 'evm_increaseTime', params: [70] }); await pub.request({ method: 'evm_mine', params: [] }); }
  while (true) {
    const b = await pub.getBlock();
    if (b.timestamp > commitTs + 61n) break;
    await new Promise((r) => setTimeout(r, 6000));
  }
  const [base, prem] = await pub.readContract({ address: A.registrar, abi: abi.registrar, functionName: 'getRegisterPrice', args: [LABEL, ONE_YEAR, A.mockUSDC] });
  await tx('approve-mockusdc', w, { address: A.mockUSDC, abi: abi.erc20, functionName: 'approve', args: [A.registrar, base + prem] });
  await tx('register', w, { address: A.registrar, abi: abi.registrar, functionName: 'register',
    args: [LABEL, me.address, state.secret, ZERO, RES, ONE_YEAR, A.mockUSDC, REF] });
  state.paid = (base + prem).toString(); save();
}
console.log('registry resolver for', LABEL, await pub.readContract({ address: A.ethRegistry, abi: abi.registry, functionName: 'getResolver', args: [LABEL] }));

// 4. Records (one multicall): addr(60), texts, data payment-preference (ENSIP-31: MockUSDC on Sepolia)
if (!state.txs?.records) {
  const pay = concat(['0x0001000003aa36a714', A.mockUSDC]);
  const calls = [];
  for (const n of [NAME, ...SUBS]) {
    calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setAddress', args: [dns(n), 60n, me.address] }));
    calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setData', args: [dns(n), 'payment-preference', pay] }));
  }
  calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setText', args: [dns(NAME), 'description', 'Rukka: cheques for agents, payable to ENS names (hackathon test, Sepolia)'] }));
  calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), 'description', 'Rukka cashier agent (test)'] }));
  calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[1]), 'description', 'Rukka scout agent 1 (test)'] }));
  calls.push(encodeFunctionData({ abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), 'rukka.policy', 'v0'] }));
  await tx('records', w, { address: RES, abi: abi.resolver, functionName: 'multicall', args: [calls] });
}

// 5. EAC: grant the delegate ROLE_SET_TEXT for ONE text key, then prove allow / refuse / scope / revoke
const resource = BigInt(keccak256(stringToHex(DELEGATED_KEY)));
const delBal = await pub.getBalance({ address: delegate.address });
if (delBal < 1_000_000_000_000_000n) {
  const hash = await w.sendTransaction({ to: delegate.address, value: 3_000_000_000_000_000n });
  await pub.waitForTransactionReceipt({ hash });
  console.log('fund-delegate:', hash); (state.txs ||= {})['fund-delegate'] = { hash }; save();
}
const setter = encodeFunctionData({ abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), DELEGATED_KEY, ''] });
if (!state.txs?.['grant-one-key']) await tx('grant-one-key', w, { address: RES, abi: abi.resolver, functionName: 'grantSetterRoles', args: [setter, delegate.address] });
console.log('roleCount(resource) after grant', await pub.readContract({ address: RES, abi: abi.resolver, functionName: 'roleCount', args: [resource] }));

// 5a. allowed key on cashier
await tx('delegate-writes-allowed-key', wd, { address: RES, abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), DELEGATED_KEY, 'cheques:v0:' + Date.now()] });
// 5b. other key: refused. Simulate for the revert name, then send one real failing tx (fixed gas) as on-chain evidence.
try {
  await pub.simulateContract({ account: delegate, address: RES, abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), 'description', 'hijack'] });
  console.log('!! other key NOT refused');
  state.otherKeyRefused = false;
} catch (e) {
  const name = e?.cause?.data?.errorName || e?.shortMessage;
  console.log('other key refused with', name, e?.cause?.data?.args);
  state.otherKeyRefused = name; save();
}
{
  const hash = await wd.writeContract({ address: RES, abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), 'description', 'hijack'], gas: 120000n });
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log('delegate-writes-other-key (expected revert):', hash, r.status);
  state.txs['delegate-writes-other-key-reverts'] = { hash, status: r.status }; save();
}
// 5c. same key, another name on the same resolver: is the grant per-name or resolver-wide?
try {
  await tx('delegate-writes-allowed-key-on-parent-name', wd, { address: RES, abi: abi.resolver, functionName: 'setText', args: [dns(NAME), DELEGATED_KEY, 'written-by-delegate'] });
  state.grantScope = 'resolver-wide (same key accepted on another name)';
} catch (e) { state.grantScope = 'per-name? ' + (e.shortMessage || e.message); }
save();
// 5d. revoke, then the delegate is refused on the key too
await tx('revoke', w, { address: RES, abi: abi.resolver, functionName: 'revokeRoles', args: [resource, ROLE_SET_TEXT, delegate.address] });
state.roleCountAfterRevoke = (await pub.readContract({ address: RES, abi: abi.resolver, functionName: 'roleCount', args: [resource] })).toString();
state.hasRoleAfterRevoke = await pub.readContract({ address: RES, abi: abi.resolver, functionName: 'hasRoles', args: [resource, ROLE_SET_TEXT, delegate.address] });
try {
  await pub.simulateContract({ account: delegate, address: RES, abi: abi.resolver, functionName: 'setText', args: [dns(SUBS[0]), DELEGATED_KEY, 'after-revoke'] });
  state.afterRevoke = 'NOT refused';
} catch (e) { state.afterRevoke = 'refused: ' + (e?.cause?.data?.errorName || e.shortMessage); }
console.log('after revoke: roleCount', state.roleCountAfterRevoke, 'hasRoles', state.hasRoleAfterRevoke, state.afterRevoke);
save();

// 6. Resolve back through the Universal Resolver
for (const n of [NAME, ...SUBS]) {
  const [ret, r] = await pub.readContract({ address: A.ur, abi: abi.ur, functionName: 'resolve',
    args: [dns(n), encodeFunctionData({ abi: abi.resolver, functionName: 'data', args: [namehash(n), 'payment-preference'] })] });
  // PermissionedResolver has no direct text(node,key) getter in this build: read via resolve(name, data) (UR here)
  const [tr] = await pub.readContract({ address: A.ur, abi: abi.ur, functionName: 'resolve',
    args: [dns(n), encodeFunctionData({ abi: abi.resolver, functionName: 'text', args: [namehash(n), DELEGATED_KEY] })] });
  const t = decodeAbiParameters([{ type: 'string' }], tr)[0];
  console.log('UR', n, 'resolver', r, 'payment-preference', ret.slice(0, 200), '| rukka.root =', JSON.stringify(t));
}
console.log('state ->', OUT);
