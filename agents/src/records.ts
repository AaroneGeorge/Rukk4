import type { Address, Hex } from 'viem';
import { permissionedResolverAbi, universalResolverAbi } from '../../sdk/src/abi.ts';
import { dnsEncode, namehashDns } from '../../sdk/src/dns.ts';
import { UNIVERSAL_RESOLVER } from '../../sdk/src/ens.ts';
import { locked, pub, type Wallet } from './chain.ts';
import { config } from './config.ts';
import { chequeCount, getCheque, STATUS } from './rukka.ts';

async function resolverOf(name: string): Promise<Address> {
  const [resolver] = await pub.readContract({ address: UNIVERSAL_RESOLVER, abi: universalResolverAbi, functionName: 'findResolver', args: [dnsEncode(name)] });
  return resolver;
}

/** Writes one text record with the agent's own key; the resolver's EAC decides whether the key may. */
export async function setText(w: Wallet, name: string, key: string, value: string): Promise<Hex> {
  const address = await resolverOf(name);
  return locked(w, async () => {
    const { request } = await pub.simulateContract({
      account: w.account, address, abi: permissionedResolverAbi, functionName: 'setText', args: [dnsEncode(name), key, value],
    });
    const tx = await w.writeContract(request);
    await pub.waitForTransactionReceipt({ hash: tx });
    return tx;
  });
}

export type Tally = { written: number; open: number; cashed: number; stopped: number; reclaimed: number; usdc: string };

/** Fleet tally from the chain: every cheque drawn on one of our agents' names, by agent. */
async function fleetTally(agents: string[]): Promise<Record<string, Tally>> {
  const byNode = new Map(agents.map((a) => [namehashDns(dnsEncode(a)), a]));
  const out: Record<string, Tally> = Object.fromEntries(agents.map((a) => [a, { written: 0, open: 0, cashed: 0, stopped: 0, reclaimed: 0, usdc: '0' }]));
  const n = Number(await chequeCount());
  const cheques = await Promise.all(Array.from({ length: n }, (_, i) => getCheque(BigInt(i + 1))));
  const sums = new Map<string, bigint>();
  for (const c of cheques) {
    const agent = byNode.get(c.drawerNode);
    if (!agent) continue;
    const t = out[agent]!;
    t.written++;
    const s = STATUS[c.status];
    if (s === 'Open') t.open++;
    if (s === 'Cashed') { t.cashed++; sums.set(agent, (sums.get(agent) ?? 0n) + c.amount); }
    if (s === 'Stopped') t.stopped++;
    if (s === 'Reclaimed') t.reclaimed++;
  }
  for (const [a, v] of sums) out[a]!.usdc = (Number(v) / 1e6).toString();
  return out;
}

let boardTimer: ReturnType<typeof setTimeout> | undefined;

/** Rewrites the shared `rukka.board` on the root name, at most once a minute, from the chain tally. */
export function scheduleBoard(w: Wallet, agents: string[], by: string) {
  if (boardTimer) return;
  boardTimer = setTimeout(async () => {
    boardTimer = undefined;
    try {
      const tally = await fleetTally(agents);
      await setText(w, config.rootName, 'rukka.board', JSON.stringify({ updatedAt: new Date().toISOString(), by, agents: tally }));
    } catch (e) {
      console.error('board update failed', e instanceof Error ? e.message : e);
    }
  }, 60_000);
}
