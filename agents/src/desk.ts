import { readJson, writeJson } from './store.ts';

type DeskDay = { day: string; total: number; names: Record<string, number>; ips: Record<string, number> };

const FILE = 'desk.json';
const PER_IP = 5;

export class DeskLimit extends Error {
  constructor(public reason: string) {
    super('DeskLimit');
  }
}

const today = () => new Date().toISOString().slice(0, 10);

function load(): DeskDay {
  const d = readJson<DeskDay>(FILE, { day: today(), total: 0, names: {}, ips: {} });
  return d.day === today() ? d : { day: today(), total: 0, names: {}, ips: {} };
}

/**
 * Reserves one desk cheque for `name` today: once per name, `perDay` in all, a few per caller.
 * Returns a release function for when the cheque was not written after all.
 */
export function reserve(name: string, ip: string, perDay: number): () => void {
  const d = load();
  if (d.names[name]) throw new DeskLimit(`${name} already had a desk cheque today`);
  if (d.total >= perDay) throw new DeskLimit(`the desk wrote its ${perDay} cheques for today`);
  if ((d.ips[ip] ?? 0) >= PER_IP) throw new DeskLimit(`at most ${PER_IP} desk cheques per caller a day`);
  d.names[name] = 1;
  d.total++;
  d.ips[ip] = (d.ips[ip] ?? 0) + 1;
  writeJson(FILE, d);
  return () => {
    const now = load();
    if (!now.names[name]) return;
    delete now.names[name];
    now.total--;
    now.ips[ip] = Math.max(0, (now.ips[ip] ?? 1) - 1);
    writeJson(FILE, now);
  };
}

export const deskToday = () => {
  const d = load();
  return { day: d.day, written: d.total };
};
