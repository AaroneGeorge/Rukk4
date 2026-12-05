import {
  encodeAbiParameters,
  encodeFunctionData,
  keccak256,
  parseAbi,
  parseEventLogs,
  stringToHex,
  type Address,
  type Hex,
  type PrivateKeyAccount,
} from 'viem';
import { ALL_ROLES, labelhash, namehash, permissionedResolverAbi } from '../../sdk/src';
import { addresses, pub, send, type Manifest } from './chain';

export const registryAbi = parseAbi([
  'struct State { uint8 status; uint64 expiry; address latestOwner; uint256 tokenId; uint256 resource; }',
  'function initialize((address account, uint256 roleBitmap)[] grants)',
  'function getState(uint256 anyId) view returns (State)',
  'function getResolver(string label) view returns (address)',
  'function getSubregistry(string label) view returns (address)',
  'function setResolver(uint256 anyId, address resolver)',
  'function setSubregistry(uint256 anyId, address registry)',
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function unregister(uint256 anyId)',
  'function ownerOf(uint256 tokenId) view returns (address)',
  'function safeTransferFrom(address from, address to, uint256 id, uint256 value, bytes data)',
  'function roles(uint256 resource, address account) view returns (uint256)',
  'error TransferDisallowed(uint256 tokenId, address from)',
  'error LabelAlreadyRegistered(string label)',
]);

export const registrarAbi = parseAbi([
  'function isAvailable(string) view returns (bool)',
  'function getRegisterPrice(string,uint64,address) view returns (uint256,uint256)',
  'function makeCommitment(string,address,bytes32,address,address,uint64,bytes32) pure returns (bytes32)',
  'function commit(bytes32)',
  'function commitmentAt(bytes32) view returns (uint64)',
  'function register(string,address,bytes32,address,address,uint64,address,bytes32) returns (uint256)',
]);

export const factoryAbi = parseAbi([
  'function deployProxy(address implementation, uint256 salt, bytes data) returns (address)',
  'event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)',
]);

export const erc20Abi = parseAbi([
  'function mint(address,uint256)',
  'function approve(address,uint256) returns (bool)',
  'function transfer(address,uint256) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
]);

export const erc8004Abi = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)',
  'function setAgentURI(uint256 agentId, string agentURI)',
  'function tokenURI(uint256 agentId) view returns (string)',
  'function ownerOf(uint256 agentId) view returns (address)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);

export const RegistryRole = {
  REGISTRAR: 1n << 0n,
  UNREGISTER: 1n << 12n,
  RENEW: 1n << 16n,
  SET_SUBREGISTRY: 1n << 20n,
  SET_RESOLVER: 1n << 24n,
  CAN_TRANSFER_ADMIN: (1n << 28n) << 128n,
} as const;

/** Roles the OWNER keeps on each agent's subname token. */
export const SUBNAME_TOKEN_ROLES = RegistryRole.SET_RESOLVER | RegistryRole.RENEW | RegistryRole.UNREGISTER | RegistryRole.CAN_TRANSFER_ADMIN;

const STATUS = ['AVAILABLE', 'RESERVED', 'REGISTERED'] as const;

export async function registryState(registry: Address, label: string) {
  const s = await pub.readContract({ address: registry, abi: registryAbi, functionName: 'getState', args: [BigInt(labelhash(label))] });
  return { ...s, statusName: STATUS[s.status] ?? 'UNKNOWN' };
}

/** One PermissionedResolver per name: salt binds owner, name and generation, so a rebuild gets fresh addresses. */
export function resolverSalt(owner: Address, name: string, generation: number): bigint {
  const version = BigInt(keccak256(stringToHex(`${name}#${generation}`)));
  return BigInt(
    keccak256(
      encodeAbiParameters([{ type: 'bytes32' }, { type: 'address' }, { type: 'uint256' }], [keccak256(stringToHex('OwnedResolver')), owner, version]),
    ),
  );
}

export function userRegistrySalt(parent: string, generation: number): bigint {
  return BigInt(
    keccak256(
      encodeAbiParameters(
        [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }],
        [keccak256(stringToHex('UserRegistry')), namehash(parent), BigInt(generation)],
      ),
    ),
  );
}

async function deployProxy(m: Manifest, label: string, account: PrivateKeyAccount, impl: Address, salt: bigint, init: Hex): Promise<Address> {
  const r = await send(m, label, account, { address: addresses.verifiableFactory, abi: factoryAbi, functionName: 'deployProxy', args: [impl, salt, init] });
  const [ev] = parseEventLogs({ abi: factoryAbi, eventName: 'ProxyDeployed', logs: r.logs });
  if (!ev) throw new Error(`${label}: no ProxyDeployed`);
  return ev.args.proxyAddress;
}

/** Deploys a resolver whose initial records are written in the same transaction (initialize runs `calls` unchecked). */
export function deployResolver(m: Manifest, label: string, owner: PrivateKeyAccount, name: string, generation: number, calls: Hex[]) {
  const init = encodeFunctionData({
    abi: permissionedResolverAbi,
    functionName: 'initialize',
    args: [[{ account: owner.address, roleBitmap: ALL_ROLES }], calls],
  });
  return deployProxy(m, label, owner, addresses.permissionedResolverImpl, resolverSalt(owner.address, name, generation), init);
}

export function deployUserRegistry(m: Manifest, label: string, owner: PrivateKeyAccount, parent: string, generation: number) {
  const init = encodeFunctionData({ abi: registryAbi, functionName: 'initialize', args: [[{ account: owner.address, roleBitmap: ALL_ROLES }]] });
  return deployProxy(m, label, owner, addresses.userRegistryImpl, userRegistrySalt(parent, generation), init);
}

export async function hasCode(a: Address | null | undefined): Promise<boolean> {
  if (!a) return false;
  const c = await pub.getCode({ address: a });
  return !!c && c !== '0x';
}
