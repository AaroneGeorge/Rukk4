import { createPublicClient, fallback, http, type PublicClient } from 'viem';
import { sepolia } from 'viem/chains';
import { createConfig } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { RPC_URLS } from '../config';

const transport = () => fallback(RPC_URLS.map((url) => http(url, { batch: { batchSize: 20, wait: 16 }, timeout: 12_000 })));

export const publicClient: PublicClient = createPublicClient({
  chain: sepolia,
  transport: transport(),
  batch: { multicall: { wait: 16 } },
});

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [injected()],
  transports: { [sepolia.id]: transport() },
});

declare module 'wagmi' {
  interface Register {
    config: typeof wagmiConfig;
  }
}
