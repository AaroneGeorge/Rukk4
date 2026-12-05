#!/usr/bin/env node
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_RPCS, runVerify } from './core.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const option = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};

const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

function files(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (f === 'node_modules') return [];
    if (statSync(p).isDirectory()) return files(p, ext);
    return ext.test(p) ? [p] : [];
  });
}

const sourcesUnder = (base, dirs, ext) => Object.fromEntries(
  dirs.flatMap((d) => files(join(ROOT, base, d), ext)).map((p) => [relative(join(ROOT, base), p), readFileSync(p, 'utf8')]),
);

export function loadRepo() {
  const artifact = readJson('contracts/abi/Rukka.json');
  const abi = Array.isArray(artifact) ? artifact : artifact.abi;
  const deployment = readJson('contracts/deployments/11155111.json');
  const rukka = deployment.Rukka?.address ?? deployment.Rukka ?? deployment.address;
  const dir = resolve(ROOT, option('--proofs') ?? 'proofs');
  const proofs = (f, key) => (existsSync(join(dir, f)) ? JSON.parse(readFileSync(join(dir, f), 'utf8'))[key] : []);
  return {
    abi,
    rukka,
    claims: proofs('claims.json', 'claims'),
    attacks: proofs('attacks.json', 'attacks'),
    repoSources: sourcesUnder('contracts', ['src'], /\.sol$/),
    testSources: {
      ...sourcesUnder('contracts', ['test'], /\.sol$/),
      ...sourcesUnder('', ['agents', 'sdk', 'site'], /\.test\.tsx?$/),
    },
  };
}

const pad = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));

async function main() {
  let repo;
  try {
    repo = loadRepo();
  } catch (err) {
    console.error(`FAIL  cannot load the deployment or ABI from the repo: ${err.message}`);
    process.exit(1);
  }
  const rpcUrls = (option('--rpc') ?? process.env.RUKKA_RPC)?.split(',') ?? DEFAULT_RPCS;
  const only = flag('--attacks') ? 'attacks' : flag('--claims') ? 'claims' : undefined;

  console.log(`Rukka ${repo.rukka} on Sepolia, read through ${rpcUrls.map((u) => new URL(u).host).join(', ')}\n`);
  console.log(`${pad('ID', 6)}  ${pad('RESULT', 6)}  ${pad('WHAT', 58)}  DETAIL`);
  const results = await runVerify({
    ...repo,
    claims: only === 'attacks' ? [] : repo.claims,
    attacks: only === 'claims' ? [] : repo.attacks,
    rpcUrls,
  });
  for (const r of results) {
    const id = r.section === 'attack' ? `A${r.id}` : String(r.id);
    console.log(`${pad(id, 6)}  ${r.ok ? 'PASS  ' : 'FAIL  '}  ${pad(r.title ?? '', 58)}  ${r.detail}`);
  }

  const failed = results.filter((r) => !r.ok);
  if (!results.length) {
    console.log('\nFAIL  nothing to check: proofs/claims.json and proofs/attacks.json are empty');
    process.exit(1);
  }
  console.log(`\n${results.length - failed.length} PASS, ${failed.length} FAIL`);
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();
