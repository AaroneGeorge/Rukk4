import { beforeEach, describe, expect, test } from 'bun:test';
import { freshData } from './helpers.ts';

const { reserve, DeskLimit, deskToday } = await import('../src/desk.ts');

beforeEach(freshData);

describe('reserve', () => {
  test('the same name twice in a day is refused', () => {
    reserve('alice.eth', '1.1.1.1', 40);
    expect(() => reserve('alice.eth', '2.2.2.2', 40)).toThrow(DeskLimit);
  });

  test('the per-day total is capped', () => {
    reserve('a.eth', '1.1.1.1', 2);
    reserve('b.eth', '2.2.2.2', 2);
    expect(() => reserve('c.eth', '3.3.3.3', 2)).toThrow(DeskLimit);
    expect(deskToday().written).toBe(2);
  });

  test('a caller gets at most 5', () => {
    for (let i = 0; i < 5; i++) reserve(`n${i}.eth`, '1.1.1.1', 40);
    expect(() => reserve('n5.eth', '1.1.1.1', 40)).toThrow(DeskLimit);
    reserve('n5.eth', '2.2.2.2', 40);
  });

  test('release frees the name and the slots', () => {
    const release = reserve('alice.eth', '1.1.1.1', 1);
    expect(() => reserve('bob.eth', '2.2.2.2', 1)).toThrow(DeskLimit);
    release();
    expect(deskToday().written).toBe(0);
    reserve('alice.eth', '1.1.1.1', 1);
  });

  test('release frees a caller slot', () => {
    const releases = Array.from({ length: 5 }, (_, i) => reserve(`n${i}.eth`, '1.1.1.1', 40));
    releases[0]!();
    reserve('more.eth', '1.1.1.1', 40);
  });

  test('releasing twice frees only once', () => {
    const release = reserve('a.eth', '1.1.1.1', 40);
    reserve('b.eth', '1.1.1.1', 40);
    release();
    release();
    expect(deskToday().written).toBe(1);
  });
});
