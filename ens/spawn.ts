import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { parseEther } from 'viem';
import { keyResource, permissionedResolverAbi, ResolverRole, RukkaKey, setter } from '../sdk/src';
import { loadKey, loadManifest, log, pub, saveManifest, send, sendValue, storeKey } from './lib/chain';
import { agent, checkRecords, erc8004, initManifest, loadKeys, type Ctx } from './lib/converge';
import { ROOT, scoutSpec } from './lib/fleet';
import { setFloat } from './lib/float';

/** bun spawn.ts scout-4: new key, resolver, subname, records, consent, grants, ERC-8004 entry, float. */
const lbl = process.argv[2];
const n = Number(lbl?.match(/^scout-(\d+)$/)?.[1]);
if (!n) throw new Error('usage: bun spawn.ts scout-<n>');
const spec = scoutSpec(n);

let key;
try {
  key = loadKey(spec.key);
} catch {
  const pk = generatePrivateKey();
  storeKey(spec.key, pk);
  key = privateKeyToAccount(pk);
  log(`new key ${spec.key} ${key.address} stored in lechu-secret rukka`);
}
const keys = { ...loadKeys(), [spec.key]: key };
const prev = loadManifest();
if (!prev) throw new Error('no manifest.json; run setup.ts first');
const ctx: Ctx = { m: initManifest(keys, prev.generation), keys, dryRun: false, plan: [] };
const owner = keys.OWNER_KEY!;
const name = `${spec.label}.${ROOT}`;

if ((await pub.getBalance({ address: key.address })) < parseEther('0.01')) await sendValue(ctx.m, `fund-${spec.key}`, owner, key.address, parseEther('0.02'));
await erc8004(ctx, spec);
await agent(ctx, spec);
const root = ctx.m.names[ROOT]!;
const has = await pub.readContract({ address: root.resolver!, abi: permissionedResolverAbi, functionName: 'hasRoles', args: [keyResource(RukkaKey.board), ResolverRole.SET_TEXT, key.address] });
if (!has) {
  await send(ctx.m, `grant-${spec.label}-board`, owner, { address: root.resolver!, abi: permissionedResolverAbi, functionName: 'grantSetterRoles', args: [setter.text(ROOT, RukkaKey.board, ''), key.address] });
  root.grants.push({ key: RukkaKey.board, kind: 'text', account: key.address, holder: spec.key.replace(/_KEY$/, '') });
}
ctx.m.names[name]!.pruned = false;
await setFloat(ctx.m, owner, name, 40_000000n, spec.label);
saveManifest(ctx.m);
const bad = (await checkRecords(ctx.m)).filter((b) => b.startsWith(name));
if (bad.length) {
  console.log(bad.join('\n'));
  process.exit(1);
}
log(`${name} spawned: key ${key.address}, resolver ${ctx.m.names[name]!.resolver}, agentId ${ctx.m.names[name]!.agentId}`);
