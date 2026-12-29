import test from 'node:test';
import assert from 'node:assert/strict';
import { program, reduce } from '../extension/src/core/exact.js';
import { inStock, scoreOf } from '../extension/src/core/problem.js';
import { solve } from '../extension/src/highs.js';
import { bruteForce, marketProblem, rng, smallProblem, solvePlain } from './helpers.js';

/** Tasks and answers travel as JSON between the page and the background worker. */
const ask = async (job) => JSON.parse(JSON.stringify(await solve(JSON.parse(JSON.stringify(job)))));
const timeMs = 5000;

/** Two numbers from 0 to 5, 3a + 2b as cheap as possible with a + b >= `least`. */
const twoNumbers = (least) => ({ offset: 7, cost: [3, 2], most: [5, 5], lower: [least], upper: [null], starts: [0, 2], indices: [0, 1], values: [1, 1] });

test('the exact solver: best numbers, no numbers, nothing to find', async () => {
  assert.deepEqual(await ask({ task: twoNumbers(7), timeMs }), { x: [2, 5], bound: 23, proven: true });
  const none = await ask({ task: twoNumbers(11), timeMs });
  assert.deepEqual([none.x, none.proven], [null, true]);
  const empty = { offset: 4, cost: [], most: [], lower: [0], upper: [null], starts: [0, 0], indices: [], values: [] };
  assert.deepEqual(await ask({ task: empty, timeMs }), { x: [], bound: 4, proven: true });
  assert.deepEqual(await ask({ task: { ...empty, lower: [1] }, timeMs }), { x: null, bound: null, proven: true });
});

test('the exact solver keeps to the time and never gives back less than it got', async () => {
  const problem = marketProblem({ cards: 60, sellers: 1000, seed: 1 }); // takes it more than 40 seconds
  const { picks, score, worth } = await solvePlain(problem, { exact: null, timeMs: 700 });
  const { task, read, write } = program(reduce(problem, problem.lines.map((_, i) => worth.get(i)), score, picks), problem);
  for (const timeMs of [1, 100, 800]) {
    const began = performance.now();
    const { x, bound, proven } = await ask({ task, start: write(picks), timeMs });
    assert.ok(performance.now() - began < 5000, `${Math.round(performance.now() - began)} ms`);
    assert.equal(proven, false);
    assert.ok(scoreOf(problem, read(x)) <= score);
    assert.ok(bound === null || bound <= score); // in a very short time it finds out nothing
  }
});

test('the best plan is never left out, whatever the cards are said to be worth', async () => {
  for (let seed = 1; seed <= 600; seed++) {
    const problem = smallProblem(seed);
    const want = bruteForce(problem);
    const r = rng(seed);
    const guesses = [problem.lines.map(() => 0), problem.lines.map(() => Math.round(600 * r())), problem.lines.map(() => 5000)];
    for (const [i, worth] of guesses.entries()) {
      const cutoff = [Infinity, want, want + 30][(seed + i) % 3];
      const rest = reduce(problem, worth, cutoff);
      assert.ok(rest.limit <= want + 1e-6, `seed ${seed}: limit ${rest.limit} above the optimum ${want}`);
      const { task, read } = program(rest, problem);
      const { x, proven } = await solve({ task, timeMs });
      assert.ok(proven, `seed ${seed}`);
      const picks = read(x);
      assert.ok(inStock(problem, picks));
      assert.equal(scoreOf(problem, picks), want, `seed ${seed}, cutoff ${cutoff}`);
      const nothing = program(reduce(problem, worth, want - 1), problem);
      const less = await solve({ task: nothing.task, timeMs });
      assert.ok(!less.x || scoreOf(problem, nothing.read(less.x)) >= want, `seed ${seed}`);
    }
  }
});

test('a plan survives being written down and read again', async () => {
  for (let seed = 1; seed <= 600; seed++) {
    const problem = smallProblem(seed);
    const { picks } = await solvePlain(problem);
    const { task, read, write } = program(reduce(problem, problem.lines.map(() => 0)), problem);
    const x = write(picks);
    const sorted = (list) => list.toSorted((a, b) => a.offer - b.offer);
    assert.deepEqual(sorted(read(x)), sorted(picks), `seed ${seed}`);
    const cost = task.offset + x.reduce((sum, n, i) => sum + n * task.cost[i], 0);
    assert.equal(cost, scoreOf(problem, picks), `seed ${seed}`);
    task.lower.forEach((lower, r) => {
      let sum = 0;
      for (let k = task.starts[r]; k < task.starts[r + 1]; k++) sum += task.values[k] * x[task.indices[k]];
      assert.ok(sum >= (lower ?? -Infinity) && sum <= (task.upper[r] ?? Infinity), `seed ${seed}, row ${r}`);
    });
  }
});
