import { decodeFunctionResult, encodeFunctionData, getAddress, size, type Address, type Hex } from 'viem';
import { resolverProfileAbi as profile, universalResolverAbi as urAbi } from '../../sdk/src/abi.ts';
import { decodeAccounts } from '../../sdk/src/consent.ts';
import { dnsEncode, namehash } from '../../sdk/src/dns.ts';
import { pub } from './chain.ts';

export const UNIVERSAL_RESOLVER = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' as const;
const SEPOLIA_COIN = 0x80000000n | 11155111n;

async function resolve(name: string, data: Hex): Promise<Hex | undefined> {
  try {
    const [out] = await pub.readContract({ address: UNIVERSAL_RESOLVER, abi: urAbi, functionName: 'resolve', args: [dnsEncode(name), data] });
    return out;
  } catch {
    return undefined;
  }
}

export async function text(name: string, key: string): Promise<string> {
  const out = await resolve(name, encodeFunctionData({ abi: profile, functionName: 'text', args: [namehash(name), key] }));
  return out ? decodeFunctionResult({ abi: profile, functionName: 'text', data: out }) : '';
}

export async function data(name: string, key: string): Promise<Hex> {
  const out = await resolve(name, encodeFunctionData({ abi: profile, functionName: 'data', args: [namehash(name), key] }));
  return out ? decodeFunctionResult({ abi: profile, functionName: 'data', data: out }) : '0x';
}

export async function addr(name: string): Promise<Address | undefined> {
  const node = namehash(name);
  const coin = await resolve(name, encodeFunctionData({ abi: profile, functionName: 'addr', args: [node, SEPOLIA_COIN] }));
  if (coin) {
    const raw = decodeFunctionResult({ abi: profile, functionName: 'addr', args: [node, SEPOLIA_COIN], data: coin }) as Hex;
    if (size(raw) === 20) return getAddress(raw);
  }
  const eth = await resolve(name, encodeFunctionData({ abi: profile, functionName: 'addr', args: [node] }));
  if (!eth) return undefined;
  const a = decodeFunctionResult({ abi: profile, functionName: 'addr', args: [node], data: eth }) as Address;
  return /^0x0{40}$/i.test(a) ? undefined : getAddress(a);
}

export async function accounts(name: string): Promise<Address[]> {
  return decodeAccounts(await data(name, 'accounts[11155111]'));
}
