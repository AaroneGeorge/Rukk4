import { createPublicClient, fallback, http, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { RPC_URLS } from '../config';

export const transport = () =>
  fallback(RPC_URLS.map((url) => http(url, { batch: { batchSize: 20, wait: 16 }, timeout: 8_000, retryCount: 1 })), { retryCount: 1 });

export const publicClient: PublicClient = createPublicClient({
  chain: sepolia,
  transport: transport(),
  batch: { multicall: { wait: 16 } },
});
