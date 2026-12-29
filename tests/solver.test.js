import test from 'node:test';
import assert from 'node:assert/strict';
import { reduce } from '../extension/src/core/exact.js';
import { priceOf, scoreOf } from '../extension/src/core/problem.js';
import { bruteForce, marketProblem, smallProblem, solvePlain } from './helpers.js';

/** Options for the search alone, with a clock that counts how often it is read: every run is the same. */
const alone = (ticks) => {
  let t = 0;
  return { exact: null, timeMs: ticks, now: () => t++ };
};

test('finds and proves the cheapest split of 3000 small carts', async () => {
  for (let seed = 1; seed <= 3000; seed++) {
    const problem = smallProblem(seed);
    const want = bruteForce(problem);
    const got = await solvePlain(problem);
    assert.equal(scoreOf(problem, got.picks), want, `seed ${seed}`);
    assert.deepEqual([got.score, got.bound, got.proven], [want, want, true], `seed ${seed}`);
  }
});

test('claims nothing that is wrong when there is no time or no exact solver', async () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const problem = smallProblem(seed);
    const want = bruteForce(problem);
    for (const options of [{ timeMs: 0 }, alone(200), { ...alone(200), exact: async () => null }]) {
      const got = await solvePlain(problem, options);
      assert.ok(scoreOf(problem, got.picks) >= want, `seed ${seed}`);
      assert.ok(got.bound <= want, `seed ${seed}: bound ${got.bound} above the optimum ${want}`);
      if (got.proven) assert.equal(got.score, want, `seed ${seed}`);
    }
  }
});

test('with a limit, finds the best plan if it is below the limit and nothing otherwise', async () => {
  for (let seed = 1; seed <= 1500; seed++) {
    const problem = smallProblem(seed);
    const want = bruteForce(problem);
    const above = await solvePlain(problem, { limit: want + 1 + (seed % 40) });
    assert.deepEqual([scoreOf(problem, above.picks), above.score], [want, want], `seed ${seed}`);
    const at = await solvePlain(problem, { limit: want });
    assert.deepEqual([at.picks, at.proven, at.bound], [null, true, want], `seed ${seed}`);
    assert.ok(reduce(problem, problem.lines.map((_, i) => above.worth.get(i))).limit <= want + 1e-6, `seed ${seed}`);
  }
});

test('moves cheap cards to a slightly dearer seller when that saves a package', async () => {
  // Two 10 cent cards from a seller charging $1.79, and another seller, already in the cart and
  // past free shipping, who has them for 20 cents each.
  const problem = {
    lines: [{ demand: 1 }, { demand: 1 }, { demand: 1 }],
    packages: [{ under: 179, over: 179, threshold: 500 }, { under: 149, over: 0, threshold: 500 }],
    offers: [
      { line: 0, pkg: 0, price: 10, cap: 1 },
      { line: 1, pkg: 0, price: 10, cap: 1 },
      { line: 0, pkg: 1, price: 20, cap: 4 },
      { line: 1, pkg: 1, price: 20, cap: 4 },
      { line: 2, pkg: 1, price: 600, cap: 1 },
    ],
  };
  const got = await solvePlain(problem);
  assert.deepEqual([got.total, got.shipping, got.packages], [640, 0, 1]);
  assert.ok(got.proven);
});

test('takes a dearer copy from the same seller when that gets free shipping', async () => {
  // $4.80 and $1.49 for shipping, or a better copy for $5.05 that ships for free.
  const problem = {
    lines: [{ demand: 1 }],
    packages: [{ under: 149, over: 0, threshold: 500 }],
    offers: [{ line: 0, pkg: 0, price: 480, cap: 1 }, { line: 0, pkg: 0, price: 505, cap: 1 }],
  };
  const got = await solvePlain(problem);
  assert.deepEqual([got.picks, got.total, got.proven], [[{ offer: 1, qty: 1 }], 505, true]);
  // The search only looks at the cheapest copies, but then it must not call its plan the best one.
  const search = await solvePlain(problem, alone(200));
  assert.deepEqual([search.total, search.proven], [629, false]);
  assert.ok(search.bound <= 505);
});

test('finds a seller that is dearer on every card but replaces several, without the exact solver', async () => {
  // Ten sellers each cheapest on three cards, one broad seller 5 cents dearer on all thirty.
  const problem = { lines: [], packages: [], offers: [] };
  for (let g = 0; g < 10; g++) {
    problem.packages.push({ under: 149, over: 149, threshold: 500 });
    for (let k = 0; k < 3; k++) {
      problem.offers.push({ line: problem.lines.length, pkg: g, price: 10, cap: 1 });
      problem.lines.push({ demand: 1 });
    }
  }
  problem.packages.push({ under: 149, over: 0, threshold: 500 });
  problem.lines.forEach((_, line) => problem.offers.push({ line, pkg: 10, price: 15, cap: 1 }));
  const got = await solvePlain(problem, alone(200));
  assert.deepEqual([got.total, got.packages], [30 * 15 + 149, 1]);
});

test('counts shipping of sellers whose cards are locked', async () => {
  const problem = {
    lines: [{ demand: 1 }],
    packages: [{ under: 149, over: 0, threshold: 500, base: 450 }, { under: 149, over: 0, threshold: 500 }],
    offers: [{ line: 0, pkg: 0, price: 60, cap: 1 }, { line: 0, pkg: 1, price: 20, cap: 1 }],
  };
  const got = await solvePlain(problem);
  assert.deepEqual([got.cards, got.shipping, got.packages], [60, 0, 1]);
});

test('has no plan if nobody has enough copies of a card', async () => {
  const problem = {
    lines: [{ demand: 1 }, { demand: 3 }],
    packages: [{ under: 149, over: 0, threshold: 500 }],
    offers: [{ line: 0, pkg: 0, price: 60, cap: 1 }, { line: 1, pkg: 0, price: 20, cap: 2 }],
  };
  assert.equal((await solvePlain(problem)).picks, null);
});

test('market-sized carts: a valid plan, never worse than the search alone', async () => {
  for (let seed = 1; seed <= 4; seed++) {
    const problem = marketProblem({ cards: 25, sellers: 400, seed });
    const search = await solvePlain(problem, { exact: null, timeMs: 800 });
    const got = await solvePlain(problem, { timeMs: 6000 });
    assert.equal(priceOf(problem, got.picks).total, got.total);
    assert.ok(got.total <= search.total, `seed ${seed}: ${got.total}, search alone ${search.total}`);
    assert.ok(got.bound <= got.total && search.bound <= got.total);
  }
});
