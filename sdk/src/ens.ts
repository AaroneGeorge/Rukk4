import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  keccak256,
  size,
  stringToBytes,
  zeroAddress,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { permissionedResolverAbi, resolverProfileAbi, universalResolverAbi } from './abi';
import { dnsEncode, namehash } from './dns';
import { eip155Interop, SEPOLIA_CHAIN_ID } from './preference';

/** Universal Resolver proxy: the one ENS address fixed by ENS itself (same on mainnet and Sepolia). */
export const UNIVERSAL_RESOLVER: Address = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
/** ENSIP-11 coin type for Sepolia (0x80000000 | 11155111). */
export const SEPOLIA_COIN_TYPE = 0x80aa36a7n;
export const ETH_COIN_TYPE = 60n;
/** ERC-8004 identity registry on Sepolia. */
export const ERC8004_REGISTRY: Address = '0x8004A818BFB912233c491871b3d84c89A494BD9e';

export const ResolverRole = {
  SET_ADDRESS: 1n << 0n,
  SET_TEXT: 1n << 4n,
  SET_CONTENTHASH: 1n << 8n,
  SET_DATA: 1n << 24n,
  LINK: 1n << 28n,
  UPGRADE: 1n << 124n,
} as const;
export const ALL_ROLES = 0x1111111111111111111111111111111111111111111111111111111111111111n;

export const RukkaKey = {
  policy: 'rukka.policy',
  role: 'rukka.role',
  status: 'rukka.status',
  board: 'rukka.board',
  chequebook: 'rukka.chequebook',
  preference: 'payment-preference',
  context: 'agent-context',
  endpoint: (protocol: 'a2a' | 'mcp' | 'web' | (string & {})) => `agent-endpoint[${protocol}]`,
} as const;

/** ENSIP-25 key linking a name to an agent registry entry. */
export function agentRegistrationKey(agentId: bigint | string, registry: Address = ERC8004_REGISTRY, chainId: bigint = SEPOLIA_CHAIN_ID): string {
  return `agent-registration[${eip155Interop(chainId, registry)}][${agentId}]`;
}

/** EAC resource of a text or data key on a PermissionedResolver. */
export function keyResource(key: string): bigint {
  return BigInt(keccak256(stringToBytes(key)));
}

export const setter = {
  text: (name: string, key: string, value: string) =>
    encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setText', args: [dnsEncode(name), key, value] }),
  data: (name: string, key: string, value: Hex) =>
    encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setData', args: [dnsEncode(name), key, value] }),
  address: (name: string, coinType: bigint, address: Address) =>
    encodeFunctionData({ abi: permissionedResolverAbi, functionName: 'setAddress', args: [dnsEncode(name), coinType, address] }),
};

type Reader = Pick<PublicClient, 'readContract'>;

export type EnsRead = { ok: true; result: Hex; resolver: Address } | { ok: false; error: unknown };

/** One read through the Universal Resolver without following CCIP-read: what a contract can see on-chain. */
export async function urResolve(client: Reader, name: string, call: Hex, ur: Address = UNIVERSAL_RESOLVER): Promise<EnsRead> {
  try {
    const [result, resolver] = await client.readContract({
      address: ur,
      abi: universalResolverAbi,
      functionName: 'resolve',
      args: [dnsEncode(name), call],
    });
    return { ok: true, result, resolver };
  } catch (error) {
    return { ok: false, error };
  }
}

export async function readText(client: Reader, name: string, key: string): Promise<string | null> {
  const call = encodeFunctionData({ abi: resolverProfileAbi, functionName: 'text', args: [namehash(name), key] });
  const r = await urResolve(client, name, call);
  if (!r.ok) return null;
  return decodeFunctionResult({ abi: resolverProfileAbi, functionName: 'text', data: r.result }) as string;
}

export async function readData(client: Reader, name: string, key: string): Promise<Hex | null> {
  const call = encodeFunctionData({ abi: resolverProfileAbi, functionName: 'data', args: [namehash(name), key] });
  const r = await urResolve(client, name, call);
  if (!r.ok) return null;
  return decodeFunctionResult({ abi: resolverProfileAbi, functionName: 'data', data: r.result }) as Hex;
}

/** Sepolia address record (ENSIP-11), falling back to coin type 60, as the contract reads it. */
export async function readPayTo(client: Reader, name: string): Promise<Address | null> {
  for (const coinType of [SEPOLIA_COIN_TYPE, ETH_COIN_TYPE]) {
    const call = encodeFunctionData({ abi: resolverProfileAbi, functionName: 'addr', args: [namehash(name), coinType] });
    const r = await urResolve(client, name, call);
    if (!r.ok) return null;
    const raw = decodeFunctionResult({ abi: resolverProfileAbi, functionName: 'addr', args: [namehash(name), coinType], data: r.result }) as Hex;
    if (size(raw) === 20 && raw !== zeroAddress) return getAddress(raw);
  }
  return null;
}

/** The name's resolver as the Universal Resolver finds it, or null when the name has none. */
export async function findResolver(client: Reader, name: string, ur: Address = UNIVERSAL_RESOLVER): Promise<Address | null> {
  try {
    const [resolver] = await client.readContract({ address: ur, abi: universalResolverAbi, functionName: 'findResolver', args: [dnsEncode(name)] });
    return resolver === zeroAddress ? null : resolver;
  } catch {
    return null;
  }
}

/** The chequebook (Rukka contract) address published on the root name. */
export async function chequebookOf(client: Reader, rootName: string): Promise<Address | null> {
  const t = await readText(client, rootName, RukkaKey.chequebook);
  return t && /^0x[0-9a-fA-F]{40}$/.test(t) ? getAddress(t) : null;
}
