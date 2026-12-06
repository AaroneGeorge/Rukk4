import { sendMessage } from './a2a.ts';
import { loadCensus } from './census.ts';
import { config, names } from './config.ts';
import { log } from './log.ts';
import { payability, type Payability } from './payability.ts';
import { a2aTarget, isPublicUrl } from './scout.ts';
import { readJson, writeJson } from './store.ts';

const ADVISED = 'advised.json';

export function adviceText(p: Payability): string {
  return `Hello from ${names.cashier}. We wanted to pay ${p.name} with a Rukka cheque (payable to an ENS name, never to an address; Sepolia), ` +
    `but the contract's on-chain ENSIP-28 consent check would refuse every account the name lists today:\n${p.summary}\n` +
    `Check again any time: payability_check ${p.name} at ${config.publicUrl}/a2a/cashier, or ${config.siteUrl}/name/${p.name}. This is a one-time message.`;
}

/** Once per name: tells agents whose listed accounts all fail the consent check what the contract sees and how to fix it. */
async function adviseAll() {
  const advised = readJson<Record<string, string>>(ADVISED, {});
  let sent = 0;
  for (const c of loadCensus()) {
    if (advised[c.name] || c.name.endsWith(`.${names.root}`) || !c.a2a || !isPublicUrl(c.a2a) || !c.payTo || !c.accounts.length) continue;
    const p = await payability(c.name).catch(() => undefined);
    if (!p || p.payable || !p.readable || !p.payTo || !p.accounts.length) continue;
    advised[c.name] = new Date().toISOString();
    writeJson(ADVISED, advised);
    const { url } = await a2aTarget(c.a2a);
    const r = await sendMessage(url, [{ kind: 'text', text: adviceText(p) }, { kind: 'data', data: { payability: p } }]).catch(() => undefined);
    if (r && r.status < 400) sent++;
  }
  log({ agent: names.cashier, event: 'consent-advice', note: `${sent} one-time messages sent to agents whose consent proofs fail` });
}

if (import.meta.main) await adviseAll();
