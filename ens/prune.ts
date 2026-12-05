import { keyResource, labelhash, permissionedResolverAbi, ResolverRole, RukkaKey } from '../sdk/src';
import { loadKey, loadManifest, log, pub, saveManifest, send } from './lib/chain';
import { ROOT } from './lib/fleet';
import { setFloat } from './lib/float';
import { registryAbi, registryState } from './lib/v2';

/** bun prune.ts scout-3: unregister the subname, revoke its two grants, take back its float. */
const lbl = process.argv[2];
if (!lbl?.match(/^scout-\d+$/)) throw new Error('usage: bun prune.ts scout-<n>');
const m = loadManifest();
if (!m) throw new Error('no manifest.json');
const name = `${lbl}.${ROOT}`;
const e = m.names[name];
const root = m.names[ROOT];
if (!e || !root) throw new Error(`${name} is not in the manifest`);
const owner = loadKey('OWNER_KEY');
const agent = e.address;

if ((await registryState(m.registries.user!, lbl)).statusName === 'REGISTERED')
  await send(m, `prune-${lbl}-unregister`, owner, { address: m.registries.user!, abi: registryAbi, functionName: 'unregister', args: [BigInt(labelhash(lbl))] });

for (const [resolver, key, tag] of [
  [e.resolver!, RukkaKey.status, 'status'],
  [root.resolver!, RukkaKey.board, 'board'],
] as const) {
  const resource = keyResource(key);
  const has = await pub.readContract({ address: resolver, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [resource, ResolverRole.SET_TEXT, agent] });
  if (has)
    await send(m, `prune-${lbl}-revoke-${tag}`, owner, {
      address: resolver,
      abi: permissionedResolverAbi,
      functionName: 'revokeRoles',
      args: [resource, ResolverRole.SET_TEXT, agent],
    });
}

await setFloat(m, owner, name, 0n, `${lbl}-prune`);
e.pruned = true;
root.grants = root.grants.filter((g) => g.account.toLowerCase() !== agent.toLowerCase());
e.grants = [];
saveManifest(m);

const roles = async (resolver: `0x${string}`, key: string) =>
  pub.readContract({ address: resolver, abi: permissionedResolverAbi, functionName: 'roles', args: [keyResource(key), agent] });
/** roleCount packs one 4-bit holder count per role bit; ROLE_SET_TEXT is bit 4. */
const count = async (resolver: `0x${string}`, key: string) =>
  ((await pub.readContract({ address: resolver, abi: permissionedResolverAbi, functionName: 'roleCount', args: [keyResource(key)] })) >> 4n) & 15n;
log(`${name} pruned. ${lbl} roles: status ${await roles(e.resolver!, RukkaKey.status)}, board ${await roles(root.resolver!, RukkaKey.board)}`);
log(`setText holders now: R-${lbl} rukka.status ${await count(e.resolver!, RukkaKey.status)}; R-root rukka.board ${await count(root.resolver!, RukkaKey.board)}`);
