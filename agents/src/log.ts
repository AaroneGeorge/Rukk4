import { appendLine, readLines } from './store.ts';

export type LogLine = {
  agent: string;
  event: string;
  payee?: string;
  call?: string;
  judge?: string;
  chequeId?: string;
  tx?: string;
  notice?: string;
  email?: string;
  refused?: string;
  note?: string;
};

/** Public log (served at GET /log). Failed calls are logged without the payee's name. */
export function log(line: LogLine) {
  const entry = { time: new Date().toISOString(), ...line };
  appendLine('log.jsonl', entry);
  console.log(JSON.stringify(entry));
}

export const publicLog = () => readLines('log.jsonl');
