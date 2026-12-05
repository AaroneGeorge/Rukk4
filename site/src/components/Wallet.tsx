import { sepolia } from 'viem/chains';
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { toast } from 'sonner';
import { short } from '../lib/format';

export const hasInjectedWallet = () => typeof window !== 'undefined' && !!(window as { ethereum?: unknown }).ethereum;

export function useWallet() {
  const { address, chainId, isConnected } = useAccount();
  return { address, isConnected, onSepolia: chainId === sepolia.id, ready: isConnected && chainId === sepolia.id };
}

export function WalletButton({ compact = false }: { compact?: boolean }) {
  const { address, isConnected, onSepolia } = useWallet();
  const { connectAsync, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain, isPending: switching } = useSwitchChain();

  if (!isConnected) {
    return (
      <button
        type="button"
        className={`btn ${compact ? 'ghost' : ''}`}
        disabled={isPending}
        onClick={() => {
          if (!hasInjectedWallet()) {
            toast.error('No browser wallet found', { description: 'Install MetaMask, or use “Ask the desk” on the write page.' });
            return;
          }
          const c = connectors.find((x) => x.id === 'io.metamask') ?? connectors.find((x) => x.id !== 'injected') ?? connectors[0];
          if (c) connectAsync({ connector: c, chainId: sepolia.id }).catch((e: Error) => toast.error('Wallet did not connect', { description: e.message.split('\n')[0] }));
        }}
      >
        {isPending ? 'Opening wallet…' : 'Connect wallet'}
      </button>
    );
  }
  if (!onSepolia) {
    return (
      <button type="button" className="btn red" disabled={switching} onClick={() => switchChain({ chainId: sepolia.id })}>
        {switching ? 'Switching…' : 'Switch to Sepolia'}
      </button>
    );
  }
  return (
    <button type="button" className="btn ghost" title="Disconnect" onClick={() => disconnect()}>
      <span className="num">{short(address!)}</span>
    </button>
  );
}
