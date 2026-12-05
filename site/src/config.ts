import type { Address } from 'viem';

export const ROOT_NAME: string = import.meta.env.VITE_ROOT_NAME || 'rukka.eth';
export const DESK_URL: string = import.meta.env.VITE_DESK_URL || 'https://rukka-agents.tailcdec7a.ts.net';

export const CHAIN_ID = 11155111;
export const UNIVERSAL_RESOLVER: Address = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';

export const RPC_URLS = [
  'https://sepolia.gateway.tenderly.co',
  'https://ethereum-sepolia-rpc.publicnode.com',
  'https://sepolia.drpc.org',
];
export const CAST_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';

export const ETHERSCAN = 'https://sepolia.etherscan.io';

export const MINT_AMOUNT = 10_000_000n;
