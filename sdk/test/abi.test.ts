import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import type { Abi, AbiParameter } from 'viem';
import { formatAbiItem } from 'viem/utils';
import { rukkaAbi } from '../src';

const published = new URL('../../contracts/abi/Rukka.json', import.meta.url).pathname;

type Param = AbiParameter & { components?: readonly Param[] };
const types = (ps: readonly Param[]): string => ps.map((p) => (p.components ? `(${types(p.components)})` : p.type)).join(',');

function signatures(abi: Abi): string[] {
  return abi
    .filter((x) => x.type === 'function' || x.type === 'event' || x.type === 'error')
    .map((x) => {
      const outputs = 'outputs' in x ? ` -> (${types(x.outputs)}) ${x.stateMutability}` : '';
      const indexed = x.type === 'event' ? ` [${x.inputs.map((i) => (i.indexed ? 1 : 0)).join('')}]` : '';
      return `${x.type} ${formatAbiItem(x as never)}${outputs}${indexed}`;
    })
    .sort();
}

describe('ABI', () => {
  test('no write function takes a payee address', () => {
    for (const name of ['write', 'writeAs', 'cash'] as const) {
      const f = rukkaAbi.find((x) => x.type === 'function' && x.name === name)!;
      const addrs = (f as unknown as { inputs: { name?: string; type: string }[] }).inputs.filter((i) => i.type === 'address').map((i) => i.name);
      expect(addrs.every((n) => n === 'token' || n === 'funder')).toBe(true);
    }
  });

  test.skipIf(!existsSync(published))('matches contracts/abi/Rukka.json', () => {
    const raw = JSON.parse(readFileSync(published, 'utf8'));
    const abi = (Array.isArray(raw) ? raw : raw.abi) as Abi;
    expect(signatures(rukkaAbi as Abi)).toEqual(signatures(abi));
  });
});
