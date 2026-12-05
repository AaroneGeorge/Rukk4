import { loadManifest, log, saveManifest } from './lib/chain';
import { checkRecords, fleet, eacProofs, erc8004, fund, initManifest, loadKeys, payee, root, rootName, userRegistry, agent, type Ctx } from './lib/converge';

export async function converge(ctx: Ctx) {
  await fund(ctx);
  await rootName(ctx);
  await userRegistry(ctx);
  const agents = fleet(ctx.m);
  for (const a of agents) {
    await erc8004(ctx, a);
    await agent(ctx, a);
  }
  await root(ctx, agents);
  await payee(ctx);
  await eacProofs(ctx);
}

if (import.meta.main) {
  const keys = loadKeys();
  const ctx: Ctx = { m: initManifest(keys, loadManifest()?.generation ?? 0), keys, dryRun: false, plan: [] };
  saveManifest(ctx.m);
  await converge(ctx);
  const bad = await checkRecords(ctx.m);
  if (bad.length) {
    console.log('records that do not resolve as written:\n' + bad.join('\n'));
    process.exit(1);
  }
  log(`every record of ${Object.keys(ctx.m.names).length} names resolves through the Universal Resolver`);
}
