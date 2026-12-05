import type { Address, Hex, PrivateKeyAccount } from 'viem';
import {
  accountsKey,
  agentRegistrationKey,
  eip155Interop,
  encodeAccounts,
  encodePolicy,
  ETH_COIN_TYPE,
  namehash,
  RukkaKey,
  setter,
  signConsent,
  type Policy,
} from '../../sdk/src';
import { addresses, type NameEntry } from './chain';

export const ROOT = process.env.RUKKA_ROOT ?? 'rukka.eth';
export const PAYEE = process.env.RUKKA_PAYEE ?? 'dukaan.eth';
export const AGENTS_URL = process.env.AGENTS_URL ?? 'https://rukka-agents.tailcdec7a.ts.net';
export const SITE_URL = process.env.SITE_URL ?? 'https://rukka.pages.dev';
export const CONSENT_DAYS = 365n;
const USDC = 1_000000n;

export type AgentSpec = { label: string; role: 'cashier' | 'scout'; key: string; policy: Policy; email?: string };

export const cashierPolicy: Policy = { token: addresses.mockUSDC, maxPerCheque: 2n * USDC, maxPerDay: 60n * USDC, minStopWindow: 0 };
export const scoutPolicy: Policy = { token: addresses.mockUSDC, maxPerCheque: 2n * USDC, maxPerDay: 30n * USDC, minStopWindow: 900 };

export function scoutSpec(n: number): AgentSpec {
  return { label: `scout-${n}`, role: 'scout', key: `SCOUT_${n}_KEY`, policy: scoutPolicy };
}

export const AGENTS: AgentSpec[] = [
  { label: 'cashier', role: 'cashier', key: 'CASHIER_KEY', policy: cashierPolicy, email: process.env.CASHIER_EMAIL ?? 'cashier-rukka@agentmail.to' },
  scoutSpec(1),
  scoutSpec(2),
  scoutSpec(3),
];

const usd = (v: bigint) => `${Number(v) / 1e6} USDC`;

function context(a: AgentSpec, name: string): string {
  const p = a.policy;
  const lines =
    a.role === 'cashier'
      ? [
          `# ${name}`,
          'Rukka cashier. Writes cheques payable to ENS names (never to addresses) on Sepolia, from a float the owner funds.',
          'Ask it over A2A for the open cheques of a name and the calldata to cash them. Its public desk writes one 1 USDC test cheque per name per day.',
        ]
      : [
          `# ${name}`,
          'Rukka scout. Finds agents through their ENS records (ENSIP-26 endpoints, ENSIP-28 accounts), calls them once, and pays a good answer with a cheque made out to their ENS name.',
        ];
  return [
    ...lines,
    '',
    `Policy (data record rukka.policy, enforced by the Rukka contract): ${usd(p.maxPerCheque)} per cheque, ${usd(p.maxPerDay)} per day, stop window ${p.minStopWindow} s, token MockUSDC ${p.token}.`,
    'This agent may edit only its rukka.status record; ENS refuses its key on every other record of its name.',
    `Cash a Rukka cheque from an account your name lists with ENSIP-28 consent. More: ${SITE_URL}`,
  ].join('\n');
}

export function preferenceRecord(): Hex {
  return eip155Interop(11155111n, addresses.mockUSDC);
}

export type BuiltRecords = { calls: Hex[]; records: NameEntry['records'] };

function collect(name: string, text: Record<string, string>, data: Record<string, Hex>, addr: Record<string, Address>): BuiltRecords {
  const calls: Hex[] = [];
  for (const [k, v] of Object.entries(addr)) calls.push(setter.address(name, BigInt(k), v));
  for (const [k, v] of Object.entries(text)) calls.push(setter.text(name, k, v));
  for (const [k, v] of Object.entries(data)) calls.push(setter.data(name, k, v));
  return { calls, records: { text, data, addr } };
}

/** Every record of PLAN 2.2 for one agent subname, with the agent's own ENSIP-28 consent signed in. */
export async function agentRecords(a: AgentSpec, name: string, agent: PrivateKeyAccount, agentId: bigint | null, now: bigint): Promise<BuiltRecords> {
  const consent = await signConsent({ account: agent, node: namehash(name), expiresAt: now + CONSENT_DAYS * 86400n });
  const base = `${AGENTS_URL}/a2a/${a.label}`;
  const text: Record<string, string> = {
    [RukkaKey.context]: context(a, name),
    [RukkaKey.endpoint('a2a')]: base,
    [RukkaKey.endpoint('web')]: `${SITE_URL}/agents`,
    [RukkaKey.role]: a.role,
    [RukkaKey.status]: 'ready',
    url: SITE_URL,
    description: a.role === 'cashier' ? 'Rukka cashier agent (Sepolia test)' : `Rukka ${a.label} agent (Sepolia test)`,
  };
  if (a.role === 'cashier') text[RukkaKey.endpoint('mcp')] = `${AGENTS_URL}/mcp`;
  if (a.email) text.email = a.email;
  if (agentId !== null) text[agentRegistrationKey(agentId, addresses.erc8004IdentityRegistry)] = '1';
  const data: Record<string, Hex> = {
    [accountsKey()]: encodeAccounts([agent.address]),
    [consent.key]: consent.value,
    [RukkaKey.preference]: preferenceRecord(),
    [RukkaKey.policy]: encodePolicy(a.policy),
  };
  return collect(name, text, data, { [ETH_COIN_TYPE.toString()]: agent.address });
}

export function rootRecords(owner: Address, chequebook: Address | null): BuiltRecords {
  const text: Record<string, string> = {
    [RukkaKey.context]: [
      `# ${ROOT}`,
      'Rukka: cheques for AI agents, payable to an ENS name and never to an address. A Sepolia contract reads ENS at cash time: who may cash (ENSIP-28 consent), where the money goes (the address record), which coin (ENSIP-31).',
      `The fleet: cashier.${ROOT} and scout-N.${ROOT}. The contract address is in the rukka.chequebook text record. Site: ${SITE_URL}`,
    ].join('\n'),
    [RukkaKey.board]: JSON.stringify({ written: 0, cashed: 0, stopped: 0, by: {} }),
    url: SITE_URL,
    description: 'Rukka: cheques payable to ENS names (Sepolia test)',
  };
  if (chequebook) text[RukkaKey.chequebook] = chequebook;
  return collect(ROOT, text, {}, { [ETH_COIN_TYPE.toString()]: owner });
}

/** The fixture payee: owned by PAYEE_OWNER (paid at its address record), cashed by PAYEE_AGENT (listed with consent). */
export async function payeeRecords(payOwner: Address, payAgent: PrivateKeyAccount, now: bigint): Promise<BuiltRecords> {
  const consent = await signConsent({ account: payAgent, node: namehash(PAYEE), expiresAt: now + CONSENT_DAYS * 86400n });
  const text = {
    description: 'Rukka fixture payee (our own test name, used to show that a cheque follows the name)',
    url: SITE_URL,
  };
  const data: Record<string, Hex> = {
    [accountsKey()]: encodeAccounts([payAgent.address]),
    [consent.key]: consent.value,
    [RukkaKey.preference]: preferenceRecord(),
  };
  return collect(PAYEE, text, data, { [ETH_COIN_TYPE.toString()]: payOwner });
}

export function agentRegistrationFile(a: AgentSpec, name: string) {
  return {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name,
    description: a.role === 'cashier' ? 'Rukka cashier: writes cheques payable to ENS names.' : 'Rukka scout: finds agents by ENS and pays them by cheque to their name.',
    services: [
      { name: 'A2A', endpoint: `${AGENTS_URL}/a2a/${a.label}`, version: '0.3.0' },
      { name: 'ENS', endpoint: name },
      { name: 'web', endpoint: `${SITE_URL}/agents` },
    ],
    active: true,
    supportedTrust: [],
  };
}

export function dataUri(obj: unknown): string {
  return `data:application/json;base64,${Buffer.from(JSON.stringify(obj)).toString('base64')}`;
}

