import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { namehash } from '../sdk/src';
import { manifest, rukka as chequebook } from './lib';

const ROOT = join(import.meta.dir, '..');
const read = (p: string) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));

type Claim = { id: string; group: string; claim: string; kind: string; tx?: string; address?: string; name?: string };
type Attack = { id: string; title: string; error: string; layer: string; test?: string[]; tx?: string; check?: string };

const links = read('proofs/links.json') as { site: string; mirror: string; agents: string; repo: string | null; video: string | null };
const deployment = read('contracts/deployments/11155111.json');
const rukka: string = deployment.Rukka?.address ?? deployment.Rukka ?? deployment.address;
const claimsFile = existsSync(join(ROOT, 'proofs/claims.json')) ? read('proofs/claims.json') : { groups: {}, claims: [] };
const claims: Claim[] = claimsFile.claims;
const groups: Record<string, string> = claimsFile.groups;
const attacks: Attack[] = existsSync(join(ROOT, 'proofs/attacks.json')) ? read('proofs/attacks.json').attacks : [];
const root = read('ens/manifest.json').root as string;

const ES = 'https://sepolia.etherscan.io';
const txLink = (h: string, label = `${h.slice(0, 10)}…`) => `[${label}](${ES}/tx/${h})`;
const addrLink = (a: string, label = `${a.slice(0, 8)}…${a.slice(-4)}`) => `[${label}](${ES}/address/${a})`;

function header() {
  const lines = [
    `**Live:** ${links.site} (mirror: ${links.mirror}) · **Contract:** ${addrLink(rukka, rukka)} ([Etherscan](${ES}/address/${rukka}#code), [Sourcify](https://repo.sourcify.dev/11155111/${rukka})) · **Root name:** \`${root}\` (Sepolia)`,
    `**Agents:** ${links.agents} (cashier A2A card at \`/a2a/cashier/.well-known/agent-card.json\`, public log at \`/log\`)`,
  ];
  if (links.video) lines.push(`**Demo video:** ${links.video}`);
  return lines.join('  \n');
}

const ENSIP_LABEL: Record<string, string> = { '25': 'ENSIP-25 both ways', '26a': 'agent-context', '26b': 'A2A endpoint', '28': 'ENSIP-28 accounts', '31': 'ENSIP-31 preference' };

function proofCell(cs: Claim[]) {
  const perName = new Map<string, string[]>();
  const rest = cs.filter((c) => {
    const m = c.id.match(/^C11\.([\w-]+)\.(25|26a|26b|28|31)$/);
    if (!m || !c.name) return true;
    perName.set(c.name, [...(perName.get(c.name) ?? []), ENSIP_LABEL[m[2]!]!]);
    return false;
  });
  const records = [...perName.entries()].map(([n, ks]) => `\`${n}\`: ${ks.join(', ')} (read through the Universal Resolver)`);
  return [...rest.map(proofLine), ...records].join('<br>');
}

function proofLine(c: Claim) {
  if (c.kind === 'sourcify') return `[Sourcify](https://repo.sourcify.dev/11155111/${rukka}) exact match, [Etherscan](${ES}/address/${rukka}#code); source files compared with \`contracts/src/\``;
  if (c.kind === 'abi-no-payee-address') return `the verified ABI ([Etherscan](${ES}/address/${rukka}#code)): no state-changing function takes an address other than \`token\` or \`funder\``;
  if (c.tx) return `${c.claim}: ${txLink(c.tx)}`;
  if (c.kind === 'record') return `${c.claim} (record read through the Universal Resolver)`;
  if (c.kind === 'call') return `${c.claim} (\`eth_call\`)`;
  return c.claim;
}

function claimsTable() {
  const byGroup = new Map<string, Claim[]>();
  for (const c of claims) byGroup.set(c.group, [...(byGroup.get(c.group) ?? []), c]);
  const order = (g: string) => Number(g.slice(1));
  const rows = [...byGroup.entries()].sort(([a], [b]) => order(a) - order(b)).map(([g, cs]) => {
    const related = attacks.filter((a) => attackGroups[a.id.replace(/[a-z]$/, '')]?.includes(g)).map((a) => a.id);
    const recheck = [`\`make verify\` (${cs.map((c) => c.id).join(', ')})`, ...(related.length ? [`attacks ${related.join(', ')}`] : [])].join('; ');
    return `| ${g} | ${groups[g] ?? cs[0]!.claim} | ${proofCell(cs)} | ${recheck} |`;
  });
  const distinct = new Set(attacks.map((a) => a.id.replace(/[a-z]$/, ''))).size;
  rows.push(`| A | ${distinct} attacks (${attacks.length} refusals), each refused | [docs/ATTACKS.md](docs/ATTACKS.md), [proofs/attacks.json](proofs/attacks.json) | \`make attack\` |`);
  return ['| # | Claim | Proof | Re-check |', '|---|---|---|---|', ...rows].join('\n');
}

const attackGroups: Record<string, string[]> = {
  '1': ['C1'], '2': ['C3'], '3': ['C3'], '4': ['C3'], '5': ['C3'], '6': ['C3'], '7': ['C6'], '11': ['C7'], '12': ['C8'],
  '13': ['C7'], '19': ['C4'], '20': ['C5'], '21': ['C5'], '22': ['C5'], '25': ['C6'],
};

function attacksTable() {
  const rows = attacks.map((a) => {
    const live = a.tx ? txLink(a.tx, 'reverted tx') : '';
    const tests = (a.test ?? []).map((t) => `\`${t}\``).join(', ');
    return `| ${a.id} | ${a.title} | \`${a.error}\` | ${a.layer} | ${tests} | ${live} |`;
  });
  return ['| # | Attack | Refusal | Shown as | Test | Live on Sepolia |', '|---|---|---|---|---|---|', ...rows].join('\n');
}

const CHECKLIST: { phrase: string; where: string; groups: string[]; proof?: string }[] = [
  { phrase: 'a name others can find', where: 'Scouts find other teams\' agents from their ENS records (`agent-endpoint[a2a]`, `agent-context`), then filter with the contract\'s own `inspect` and `consentOf`', groups: [], proof: 'the counts below the claims table; the public scout log' },
  { phrase: 'verify', where: 'ENSIP-28 consent is verified on-chain at cash time', groups: ['C3'] },
  { phrase: 'and pay', where: 'A cheque is payable to a name; the contract pays the name\'s address record when cashed', groups: ['C2', 'C4'] },
  { phrase: 'fleet as a subtree … spawn … prune', where: '`cashier.` and `scout-N.` under the root name; `ens/spawn.ts`, `ens/prune.ts`', groups: ['C10'] },
  { phrase: 'Enhanced Access Control: delegate the rights to edit specific records', where: 'The cashier key may write `rukka.status` on its own name, and is refused on `rukka.policy`', groups: ['C8'] },
  { phrase: 'let agents share them with each other', where: 'The agent keys are granted one shared record, `rukka.board`, on the root name', groups: ['C9'] },
  { phrase: 'how to reach it over MCP or A2A (ENSIP-26)', where: '`agent-context`, `agent-endpoint[a2a]` on every agent name; live A2A server', groups: ['C11'] },
  { phrase: 'link its name to its entry in an onchain agent registry (ENSIP-25)', where: '`agent-registration[<ERC-8004 registry>][<id>]` on the agent names', groups: ['C11'] },
  { phrase: 'list the accounts it operates with each account\'s signed consent (ENSIP-28)', where: '`accounts[11155111]` + proof records; checked by the contract for every cash and every agent write', groups: ['C3', 'C11'] },
  { phrase: 'which assets and chains it prefers to be paid in (ENSIP-31)', where: '`payment-preference` read and validated on-chain at cash time', groups: ['C5', 'C11'] },
  { phrase: 'not just a cosmetic add-on', where: 'The cheque has no address field; without an on-chain ENS read nothing can be paid', groups: ['C1', 'C2'] },
  { phrase: 'registered on Sepolia … and resolve', where: 'Every record above is read through the Universal Resolver by `make verify`', groups: ['C11'] },
  { phrase: 'no hard-coded values', where: 'The site finds the contract through `rukka.chequebook` on the root name, and `make verify` checks that record; the payout address is read at cash time', groups: ['C11'] },
];

function checklist() {
  const have = new Set(claims.map((c) => c.group));
  const rows = CHECKLIST.filter((r) => r.groups.every((g) => have.has(g))).map((r) => `| ${r.phrase} | ${r.where} | ${r.proof ?? r.groups.join(', ')} |`);
  return [`| Prize text | Where it lives | Proof |`, '|---|---|---|', ...rows, `| live demo | ${links.site} | the site reads Sepolia directly |`].join('\n');
}

function replaceBlock(text: string, tag: string, body: string) {
  const re = new RegExp(`(<!-- ${tag}:start -->)[\\s\\S]*?(<!-- ${tag}:end -->)`);
  if (!re.test(text)) throw new Error(`README has no ${tag} block`);
  return text.replace(re, `$1\n${body}\n$2`);
}

/** A snapshot of the scouts' cheques to other teams' names, read from the chain now; the board shows the live count. */
async function outsideCounts() {
  const scouts = new Set(Object.entries(manifest.names).filter(([, e]) => e.role === 'scout').map(([n]) => namehash(n)));
  const own = [manifest.root, 'dukaan.eth'];
  const ours = (n: string) => own.some((o) => n === o || n.endsWith(`.${o}`));
  const outside = (await chequebook.listCheques()).filter((c) => scouts.has(c.drawerNode) && !ours(c.payeeName));
  const cashed = outside.filter((c) => c.status === 'Cashed');
  const names = (cs: typeof outside) => new Set(cs.map((c) => c.payeeName)).size;
  const when = new Date().toISOString().slice(0, 16).replace('T', ' ');
  return `Outside teams, counted from the chain at ${when} UTC: our scouts wrote **${outside.length}** cheques to **${names(outside)}** other teams' names; **${cashed.length}** were cashed, by **${names(cashed)}** names. The live count is on the board at ${links.site}.`;
}

let readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
readme = replaceBlock(readme, 'outside', await outsideCounts());
readme = replaceBlock(readme, 'links', header());
readme = replaceBlock(readme, 'claims', claimsTable());
readme = replaceBlock(readme, 'checklist', checklist());
readme = replaceBlock(readme, 'clone', ['```sh', `git clone ${links.repo ?? '<this repository>'} rukka && cd rukka && make verify`, '```'].join('\n'));
writeFileSync(join(ROOT, 'README.md'), readme);

let doc = readFileSync(join(ROOT, 'docs/ATTACKS.md'), 'utf8');
doc = replaceBlock(doc, 'attacks', attacksTable());
writeFileSync(join(ROOT, 'docs/ATTACKS.md'), doc);
console.log(`README: ${claims.length} checks in ${new Set(claims.map((c) => c.group)).size} claims; ATTACKS.md: ${attacks.length} attacks`);
