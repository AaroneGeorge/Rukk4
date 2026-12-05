import { describe, expect, test } from 'bun:test';
import './helpers.ts';
import { heuristic, judge } from '../src/judge.ts';

describe('heuristic', () => {
  test('empty reply is not real', () => {
    expect(heuristic('   ')).toMatchObject({ real: false, by: 'heuristic', why: 'empty reply' });
  });

  test('error replies are not real', () => {
    expect(heuristic('error: upstream failed and so on and so on, long enough text').real).toBe(false);
    expect(heuristic('{"error": "something went wrong with your request, please retry later"}').real).toBe(false);
  });

  test('40 characters or less is not real', () => {
    expect(heuristic('x'.repeat(40)).real).toBe(false);
    expect(heuristic('x'.repeat(41)).real).toBe(true);
  });

  test('a real answer', () => {
    const v = heuristic('The current ETH price is about 3,100 USD according to the latest feed.');
    expect(v).toMatchObject({ real: true, by: 'heuristic' });
  });
});

describe('judge without a key', () => {
  test('returns the heuristic verdict', async () => {
    const reply = 'A concrete and detailed answer that is clearly longer than forty characters.';
    expect(await judge('question', reply)).toEqual(heuristic(reply));
    expect(await judge('question', '')).toEqual(heuristic(''));
  });
});
