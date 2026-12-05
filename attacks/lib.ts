import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  fallback,
  http,
  keccak256,
  parseAbi,
  stringToHex,
  type Address,
  type Hex,
  type LocalAccount,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { createRukka, decodeRevertData, rukkaAbi } from '../sdk/src';

export const ROOT = join(import.meta.dir, '..');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
export const writeJson = (p: string, v: unknown) =>
  writeFileSync(join(ROOT, p), `${JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x), 2)}\n`);

const ens = readJson<{ mockUSDC: Address }>('ens/addresses.sepolia.json');
export const MOCK_USDC = ens.mockUSDC;
export const USDC = 1_000_000n;
export const DAY = 86_400n;

function deployedRukka(): Address {
  const d = readJson<Record<string, any>>('contracts/deployments/11155111.json');
  return d.Rukka?.address ?? d.Rukka ?? d.address;
}
export const RUKKA = (process.env.RUKKA_ADDRESS as Address | undefined) ?? deployedRukka();

export const manifest = readJson<{ root: string; accounts: Record<string, Address>; names: Record<string, { role?: string; pruned?: boolean }> }>(
  'ens/manifest.json',
);
const root = process.env.RUKKA_ROOT ?? manifest.root;
export const NAMES = {
  root,
  payee: process.env.RUKKA_PAYEE ?? 'dukaan.eth',
  scout: process.env.SCOUT_NAME ?? `scout-1.${root}`,
  cashier: `cashier.${root}`,
  offchain: 'offchaindemo.eth',
};

/** Live agent names from the ENS manifest: the drawers that get a float. */
export function agentNames(): { name: string; role: string }[] {
  return Object.entries(manifest.names)
    .filter(([, e]) => (e.role === 'cashier' || e.role === 'scout') && !e.pruned)
    .map(([name, e]) => ({ name, role: e.role! }));
}

const rpcs = [
  process.env.SEPOLIA_RPC_URL,
  'https://sepolia.gateway.tenderly.co',
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.drpc.org',
].filter((u): u is string => !!u);

export const pub = createPublicClient({ chain: sepolia, transport: fallback(rpcs.map((u) => http(u, { timeout: 30_000 }))) });
export const rukka = createRukka({ address: RUKKA, publicClient: pub as never });

/** A private key from the environment, else from the server's secret store. Never printed. */
function privateKey(name: string): Hex {
  let raw = process.env[name];
  if (!raw) {
    const r = Bun.spawnSync(['sudo', '-n', 'lechu-secret', 'show', 'rukka', name]);
    if (r.exitCode !== 0) throw new Error(`key ${name} is not available`);
    raw = r.stdout.toString().trim();
  }
  return (raw.startsWith('0x') ? raw : `0x${raw}`) as Hex;
}

export const account = (name: string): LocalAccount => privateKeyToAccount(privateKey(name));

/** A key derived from one of ours, so no new secret has to be stored: keccak256(key || label). */
export const derived = (name: string, label: string): LocalAccount =>
  privateKeyToAccount(keccak256(concat([privateKey(name), stringToHex(label)])));

export type Call = { to: Address; data: Hex };
export type Mined = { hash: Hex; status: 'success' | 'reverted'; block: bigint };

/** Sends with a fixed gas limit, so a call the contract refuses is still mined (as a reverted transaction). */
export async function send(from: LocalAccount, call: Call & { value?: bigint }, gas = 600_000n): Promise<Mined> {
  const wallet = createWalletClient({ account: from, chain: sepolia, transport: http(rpcs[0]) });
  const nonce = await pub.getTransactionCount({ address: from.address, blockTag: 'pending' });
  const hash = await wallet.sendTransaction({ ...call, gas, nonce });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
  return { hash, status: r.status, block: r.blockNumber };
}

export async function sendOk(from: LocalAccount, call: Call & { value?: bigint }, what: string, gas?: bigint): Promise<Mined> {
  const sim = await simulate(from.address, call);
  if (!sim.ok) throw new Error(`${what}: would revert ${sim.error}`);
  const m = await send(from, call, gas);
  if (m.status !== 'success') throw new Error(`${what}: reverted on chain, ${m.hash}`);
  console.log(`  ${what}: ${m.hash}`);
  return m;
}

export async function simulate(from: Address, call: Call): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await pub.call({ account: from, to: call.to, data: call.data });
    return { ok: true };
  } catch (err) {
    let e: any = err;
    while (e && typeof e.data !== 'string') e = e.cause;
    const decoded = e ? decodeRevertData(e.data) : null;
    return { ok: false, error: decoded?.name ?? (e?.data ?? String((err as Error).message)).slice(0, 80) };
  }
}

export const rukkaCall = (functionName: string, args: readonly unknown[]): Call => ({
  to: RUKKA,
  data: encodeFunctionData({ abi: rukkaAbi, functionName: functionName as never, args: args as never }),
});

export const tokenCall = (token: Address, functionName: 'approve' | 'transfer', args: readonly [Address, bigint]): Call => ({
  to: token,
  data: encodeFunctionData({ abi: erc20Abi, functionName, args }),
});

export const mintCall = (to: Address, amount: bigint): Call => ({
  to: MOCK_USDC,
  data: encodeFunctionData({ abi: parseAbi(['function mint(address to, uint256 amount)']), functionName: 'mint', args: [to, amount] }),
});

export async function ensureEth(funder: LocalAccount, who: Address, min: bigint) {
  const have = await pub.getBalance({ address: who });
  if (have >= min) return;
  await sendOk(funder, { to: who, data: '0x', value: min * 2n - have }, `fund ${who} with ETH`, 21_000n);
}

export async function ensureUsdc(holder: LocalAccount, need: bigint) {
  const have = await pub.readContract({ address: MOCK_USDC, abi: erc20Abi, functionName: 'balanceOf', args: [holder.address] });
  if (have < need) await sendOk(holder, mintCall(holder.address, need - have + 100n * USDC), 'mint MockUSDC', 150_000n);
  const allowance = await pub.readContract({ address: MOCK_USDC, abi: erc20Abi, functionName: 'allowance', args: [holder.address, RUKKA] });
  if (allowance < need) await sendOk(holder, tokenCall(MOCK_USDC, 'approve', [RUKKA, 2n ** 255n]), 'approve Rukka', 80_000n);
}

export async function now(): Promise<bigint> {
  return (await pub.getBlock()).timestamp;
}

export type Exhibits = {
  rukka: Address;
  drawer: Address;
  payee: string;
  consentName: string;
  formerPayTo?: Address;
  cheques: Record<string, string>;
  txs: Record<string, Hex>;
};
export const EXHIBITS_FILE = 'proofs/exhibits.json';

export function loadExhibits(): Exhibits | null {
  if (!existsSync(join(ROOT, EXHIBITS_FILE))) return null;
  const e = readJson<Exhibits>(EXHIBITS_FILE);
  return e.rukka.toLowerCase() === RUKKA.toLowerCase() ? e : null;
}
