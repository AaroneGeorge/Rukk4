import { createPublicClient, createWalletClient, fallback, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { config } from './config.ts';

const transport = () => fallback(config.rpcUrls.map((u) => http(u, { timeout: 20_000 })));

export const pub = createPublicClient({ chain: sepolia, transport: transport(), ccipRead: false, batch: { multicall: true } });

export const logsClient = createPublicClient({ chain: sepolia, transport: http(config.logsRpc, { timeout: 30_000 }), ccipRead: false });

export function wallet(key: Hex) {
  return createWalletClient({ account: privateKeyToAccount(key), chain: sepolia, transport: transport() });
}

export type Wallet = ReturnType<typeof wallet>;

const queues = new Map<string, Promise<unknown>>();

/** Runs one transaction at a time per key, so nonces never collide. */
export function locked<T>(w: Wallet, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(w.account.address) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  queues.set(w.account.address, next);
  return next;
}
