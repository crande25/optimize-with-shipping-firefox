import test from 'node:test';
import assert from 'node:assert/strict';
import { shareOut } from '../extension/src/core/share.js';
import { rng } from './helpers.js';

const amounts = (shares) => Object.fromEntries([...shares].map(([line, copies]) => [line, Object.fromEntries([...copies].filter(([, n]) => n))]));

test('a line passes a copy on when it finds another one', () => {
  const needs = new Map([['any', 1], ['fussy', 1]]);
  const sources = new Map([
    ['good', { copies: 1, takers: new Map([['any', 1], ['fussy', 1]]) }],
    ['plain', { copies: 1, takers: new Map([['any', 1]]) }],
  ]);
  assert.deepEqual(amounts(shareOut(needs, sources, [['any', 'good', 1]])), { any: { plain: 1 }, fussy: { good: 1 } });
});

test('nobody gives up a copy without need', () => {
  const needs = new Map([['new', 1], ['owner', 1]]);
  const sources = new Map(['mine', 'other'].map((key) => [key, { copies: 1, takers: new Map([['new', 1], ['owner', 1]]) }]));
  assert.deepEqual(amounts(shareOut(needs, sources, [['owner', 'mine', 1]])), { new: { other: 1 }, owner: { mine: 1 } });
  // There is only one copy, and it stays with the one who has it.
  sources.get('other').copies = 0;
  assert.deepEqual(amounts(shareOut(needs, sources, [['owner', 'mine', 1]])), { new: {}, owner: { mine: 1 } });
});

/** The most copies that can be shared out, found by trying every way. `pairs`: line, source, and how many at most. */
function most(pairs, needs, copies) {
  if (!pairs.length) return 0;
  const [[line, key, limit], ...rest] = pairs;
  let best = 0;
  for (let n = 0; n <= Math.min(needs[line], copies[key], limit); n++) {
    best = Math.max(best, n + most(rest, { ...needs, [line]: needs[line] - n }, { ...copies, [key]: copies[key] - n }));
  }
  return best;
}

test('as many needs as possible are met, without taking a copy away where that is not necessary', () => {
  let undisturbed = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed);
    const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
    const needs = Object.fromEntries(Array.from({ length: int(1, 3) }, (_, i) => [`line ${i}`, int(0, 3)]));
    const copies = Object.fromEntries(Array.from({ length: int(1, 3) }, (_, i) => [`source ${i}`, int(0, 3)]));
    const pairs = Object.keys(needs).flatMap((line) => Object.keys(copies).filter(() => r() < 0.7).map((key) => [line, key, r() < 0.5 ? Infinity : int(0, 2)]));
    const first = pairs.filter(() => r() < 0.4).map(([line, key]) => [line, key, int(1, 2)]);
    const sources = Object.entries(copies).map(([key, n]) => [key, { copies: n, takers: new Map(pairs.filter((p) => p[1] === key).map(([line, , limit]) => [line, limit])) }]);
    const shares = shareOut(new Map(Object.entries(needs)), new Map(sources), first);

    const got = (line, key) => shares.get(line).get(key) ?? 0;
    const sum = (list, amount) => list.reduce((n, x) => n + amount(x), 0);
    for (const [line, need] of Object.entries(needs)) assert.ok(sum(Object.keys(copies), (key) => got(line, key)) <= need, `seed ${seed}: too many for ${line}`);
    for (const [key, n] of Object.entries(copies)) assert.ok(sum(Object.keys(needs), (line) => got(line, key)) <= n, `seed ${seed}: ${key} is shared out twice`);
    for (const line of Object.keys(needs)) {
      for (const [key, n] of shares.get(line)) assert.ok(n >= 0 && n <= pairs.find((p) => p[0] === line && p[1] === key)[2], `seed ${seed}: ${line} may not have ${n} of ${key}`);
    }
    const total = sum(pairs, ([line, key]) => got(line, key));
    assert.equal(total, most(pairs, needs, copies), `seed ${seed}`);

    // The same with what was handed out first set aside.
    const [open, left] = [{ ...needs }, { ...copies }];
    const had = pairs.map(([line, key, limit]) => {
      const n = Math.min(first.find((f) => f[0] === line && f[1] === key)?.[2] ?? 0, open[line], left[key], limit);
      open[line] -= n;
      left[key] -= n;
      return n;
    });
    if (sum(had, Number) + most(pairs.map(([line, key, limit], i) => [line, key, limit - had[i]]), open, left) < total) continue;
    undisturbed++;
    pairs.forEach(([line, key], i) => assert.ok(got(line, key) >= had[i], `seed ${seed}: ${line} lost a copy of ${key}`));
  }
  assert.ok(undisturbed > 1000);
});
