import type { Address, Hex } from 'viem';

const env = (k: string, d = '') => process.env[k]?.trim() || d;
const key = (k: string) => {
  const v = env(k);
  if (!v) return undefined;
  return (v.startsWith('0x') ? v : `0x${v}`) as Hex;
};

export const config = {
  port: Number(env('PORT', '8080')),
  rpcUrls: env('RPC_URLS', 'https://ethereum-sepolia.publicnode.com,https://1rpc.io/sepolia,https://ethereum-sepolia-rpc.publicnode.com').split(','),
  logsRpc: env('LOGS_RPC', 'https://sepolia.gateway.tenderly.co'),
  rootName: env('ROOT_NAME', 'rukka.eth'),
  rukka: (env('RUKKA_ADDRESS') || undefined) as Address | undefined,
  funder: (env('FUNDER_ADDRESS') || undefined) as Address | undefined,
  publicUrl: env('PUBLIC_URL', 'https://rukka-agents.tailcdec7a.ts.net'),
  siteUrl: env('SITE_URL', 'https://rukka.pages.dev'),
  dataDir: env('DATA_DIR', './data'),
  keys: {
    cashier: key('CASHIER_KEY'),
    scouts: [1, 2, 3, 4].map((n) => key(`SCOUT_${n}_KEY`)),
  },
  scouts: {
    on: env('SCOUTS_ON') === '1',
    outreach: env('OUTREACH_SCOUTS', '2,3,4').split(',').map(Number),
    intervalMs: Number(env('SCOUT_INTERVAL_S', '180')) * 1000,
    callTimeoutMs: 10_000,
  },
  desk: { perDay: Number(env('DESK_PER_DAY', '40')) },
  anthropicKey: env('ANTHROPIC_API_KEY'),
  judgeModel: env('JUDGE_MODEL', 'claude-haiku-5-5'),
  mail: {
    key: env('AGENTMAIL_API_KEY'),
    inbox: env('AGENTMAIL_INBOX'),
    ownerEmails: env('OWNER_EMAIL').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean),
    pollMs: 20_000,
  },
};

export const names = {
  root: config.rootName,
  cashier: `cashier.${config.rootName}`,
  scouts: [1, 2, 3, 4].map((n) => `scout-${n}.${config.rootName}`),
};
export const fleet = [names.cashier, ...names.scouts];

export const userAgent = `rukka-scout (+${config.siteUrl})`;

export const USDC = 1_000_000n;
