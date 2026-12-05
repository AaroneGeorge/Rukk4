import type { ReactNode } from 'react';
import { sepolia } from 'viem/chains';
import { createConfig, injected, WagmiProvider } from 'wagmi';
import { transport } from './clients';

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

/** Wallet state lives in `wagmiConfig`, so every provider below shares one connection. Loaded only where a wallet is used. */
export function WithWallet({ children }: { children: ReactNode }) {
  return <WagmiProvider config={wagmiConfig}>{children}</WagmiProvider>;
}
