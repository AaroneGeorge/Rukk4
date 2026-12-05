import { loadManifest, log, saveManifest } from './lib/chain';
import { checkRecords, initManifest, loadKeys, type Ctx } from './lib/converge';
import { converge } from './setup';

/**
 * Recreates every name, record, proof and grant from the manifest and the stored keys, with fresh resolvers and
 * registry (next generation). For an ENS redeploy, update addresses.sepolia.json first.
 */
const dryRun = process.argv.includes('--dry-run');
const prev = loadManifest();
const generation = (prev?.generation ?? 0) + 1;

if (dryRun) {
  console.log(`rebuild plan, generation ${generation}${prev ? ` (manifest has generation ${prev.generation})` : ''}:`);
  const keys = Object.fromEntries(Object.entries(prev?.accounts ?? {}).map(([k, a]) => [`${k}_KEY`, { address: a }])) as never;
  const ctx: Ctx = { m: structuredClone(prev ?? initManifest({}, generation)), keys, dryRun: true, plan: [] };
  if (!prev) throw new Error('no manifest.json; run setup.ts first');
  await converge(ctx);
  console.log(`${ctx.plan.length} steps. Nothing was sent.`);
} else {
  const keys = loadKeys();
  const m = initManifest(keys, generation);
  m.registries.user = null;
  for (const e of Object.values(m.names)) {
    e.resolver = null;
    e.grants = [];
  }
  m.proofs = {};
  saveManifest(m);
  const ctx: Ctx = { m, keys, dryRun: false, plan: [] };
  await converge(ctx);
  const bad = await checkRecords(m);
  if (bad.length) {
    console.log(bad.join('\n'));
    process.exit(1);
  }
  log(`rebuilt generation ${generation}`);
}
