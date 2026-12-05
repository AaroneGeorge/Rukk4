import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from './config.ts';

const path = (file: string) => {
  mkdirSync(config.dataDir, { recursive: true });
  return join(config.dataDir, file);
};

const replacer = (_: string, v: unknown) => (typeof v === 'bigint' ? v.toString() : v);

export function readJson<T>(file: string, fallback: T): T {
  const p = path(file);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as T) : fallback;
}

export function writeJson(file: string, value: unknown) {
  const p = path(file);
  writeFileSync(`${p}.tmp`, JSON.stringify(value, replacer, 1));
  renameSync(`${p}.tmp`, p);
}

export function appendLine(file: string, value: unknown) {
  appendFileSync(path(file), JSON.stringify(value, replacer) + '\n');
}

export function readLines(file: string): string {
  const p = path(file);
  return existsSync(p) ? readFileSync(p, 'utf8') : '';
}
