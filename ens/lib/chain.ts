import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import {
  createPublicClient,
  createWalletClient,
  fallback,
  http,
  type Abi,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type TransactionReceipt,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { decodeRukkaError, formatDecodedError } from '../../sdk/src';

const here = (p: string) => new URL(`../${p}`, import.meta.url).pathname;

export const addresses = JSON.parse(readFileSync(here('addresses.sepolia.json'), 'utf8')) as {
  chainId: number;
  universalResolver: Address;
  ethRegistry: Address;
  ethRegistrar: Address;
  verifiableFactory: Address;
  permissionedResolverImpl: Address;
  userRegistryImpl: Address;
  mockUSDC: Address;
  circleUSDC: Address;
  erc8004IdentityRegistry: Address;
};

const rpcs = (process.env.SEPOLIA_RPC?.split(',') ?? []).concat([
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.drpc.org',
  'https://rpc.sepolia.org',
]);

export const pub = createPublicClient({
  chain: sepolia,
  transport: fallback(rpcs.map((u) => http(u, { timeout: 60_000 }))),
});

export const KEY_NAMES = [
  'OWNER_KEY',
  'CASHIER_KEY',
  'SCOUT_1_KEY',
  'SCOUT_2_KEY',
  'SCOUT_3_KEY',
  'PAYEE_OWNER_KEY',
  'PAYEE_AGENT_KEY',
  'ATTACKER_KEY',
] as const;

/** Reads a key from the environment, else from lechu-secret. Never printed. */
export function loadKey(name: string, stack = 'rukka'): PrivateKeyAccount {
  let pk = process.env[name];
  if (!pk) {
    const r = spawnSync('sudo', ['-n', 'lechu-secret', 'show', stack, name], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`key ${stack}/${name} not available`);
    pk = r.stdout.trim();
  }
  if (!pk.startsWith('0x')) pk = `0x${pk}`;
  return privateKeyToAccount(pk as Hex);
}

export function storeKey(name: string, pk: Hex, stack = 'rukka') {
  const r = spawnSync('sudo', ['-n', 'lechu-secret', 'set', stack, name], { input: pk, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`could not store ${stack}/${name}`);
}

export const wallet = (account: PrivateKeyAccount) =>
  createWalletClient({ account, chain: sepolia, transport: fallback(rpcs.map((u) => http(u, { timeout: 60_000 }))) });

export type TxRecord = { hash: Hex; status: 'success' | 'reverted'; gasUsed: string; block: string; from: Address; to: Address | null };

export type Manifest = {
  chainId: number;
  root: string;
  generation: number;
  universalResolver: Address;
  chequebook: Address | null;
  accounts: Record<string, Address>;
  registries: { eth: Address; user: Address | null };
  names: Record<string, NameEntry>;
  proofs: Record<string, { tx: Hex; status: string; note: string; error?: string }>;
  txs: Record<string, TxRecord>;
};

export type NameEntry = {
  role: 'root' | 'cashier' | 'scout' | 'payee';
  key: string;
  address: Address;
  resolver: Address | null;
  registry: Address | null;
  node: Hex;
  agentId?: string;
  records: { text: Record<string, string>; data: Record<string, Hex>; addr: Record<string, Address> };
  grants: { key: string; kind: 'text' | 'data'; account: Address; holder: string }[];
  pruned?: boolean;
};

export const MANIFEST_PATH = here('manifest.json');

export function loadManifest(): Manifest | null {
  return existsSync(MANIFEST_PATH) ? (JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest) : null;
}

export function saveManifest(m: Manifest) {
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(m, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
}

export function log(...a: unknown[]) {
  console.log(new Date().toISOString().slice(11, 19), ...a);
}

type WriteReq = { address: Address; abi: Abi; functionName: string; args?: readonly unknown[]; value?: bigint; gas?: bigint };

/**
 * Sends one contract call and records it under `label` in the manifest.
 * `expectRevert` skips simulation and uses a fixed gas limit so the refusal is mined as a reverted transaction.
 */
export async function send(
  m: Manifest,
  label: string,
  account: PrivateKeyAccount,
  req: WriteReq,
  opts: { expectRevert?: boolean } = {},
): Promise<TransactionReceipt> {
  const w = wallet(account);
  let hash: Hex;
  if (opts.expectRevert) {
    hash = await w.writeContract({ ...req, gas: req.gas ?? 200_000n } as never);
  } else {
    try {
      const { request } = await pub.simulateContract({ ...req, account } as never);
      hash = await w.writeContract({ ...(request as object), gas: req.gas } as never);
    } catch (e) {
      const d = decodeRukkaError(e);
      throw new Error(`${label}: ${d ? formatDecodedError(d) : (e as Error).message.split('\n')[0]}`);
    }
  }
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 900_000, pollingInterval: 4_000 });
  m.txs[label] = { hash, status: r.status, gasUsed: r.gasUsed.toString(), block: r.blockNumber.toString(), from: account.address, to: r.to };
  saveManifest(m);
  log(`${label}: ${hash} ${r.status}`);
  if (r.status !== 'success' && !opts.expectRevert) throw new Error(`${label} reverted`);
  return r;
}

export async function sendValue(m: Manifest, label: string, account: PrivateKeyAccount, to: Address, value: bigint) {
  const hash = await wallet(account).sendTransaction({ to, value });
  const r = await pub.waitForTransactionReceipt({ hash, timeout: 900_000, pollingInterval: 4_000 });
  m.txs[label] = { hash, status: r.status, gasUsed: r.gasUsed.toString(), block: r.blockNumber.toString(), from: account.address, to };
  saveManifest(m);
  log(`${label}: ${hash} ${r.status}`);
  return r;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
