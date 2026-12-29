/**
 * Finds good ways to split a cart across sellers once shipping is counted, quickly.
 *
 * 1. Local search builds plans: open a package, then close every package that no longer earns its
 *    shipping (the "move two 10 cent cards and drop the seller" step, done for all sellers at once).
 * 2. A lower bound (dual.js) shows what each card is worth and which sellers can be left out.
 * 3. Random changes to the best plan use up the rest of the time.
 *
 * It takes a seller's cheapest copies only and proves nothing. That is up to exact.js, which starts
 * from the plan and the values found here.
 *
 * The work is written as a generator so it can run in slices without freezing the page.
 */
import { compile, scoreOf } from './problem.js';
import { Assigner } from './assign.js';
import { Dual, climb } from './dual.js';

const EPS = 1e-6;

/** Small seeded random generator, so the same cart always gives the same plan. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Local search over sets of open packages. Sets are compared by a quick lower bound first; only
 * sets that could beat the current plan get their cards split for real.
 */
class Search {
  /**
   * @param best shared record: { cost, picks } of the best plan, { near, S } of the best package set
   * @param {() => boolean} late whether to stop looking for more
   */
  constructor(c, best, late) {
    this.c = c;
    this.best = best;
    this.late = late;
    this.a = new Assigner(c);
    this.base = [];
    for (let g = 0; g < c.G; g++) if (c.hasBase[g]) this.base.push(g);
    /** Packages worth opening, most promising first. */
    this.order = [];
    /** Plans by package set, so no set is split twice. */
    this.known = new Map();
  }

  /** Splits the cart over S for real. Returns { S, cost } without packages that stayed empty. */
  plan(S) {
    const key = S.slice().sort((a, b) => a - b).join();
    let plan = this.known.get(key);
    if (!plan) {
      let cost = this.a.refine(S);
      if (cost < this.best.cost + 25) cost = this.a.polish(cost);
      plan = { S: cost === Infinity ? S : this.a.usedSet(), cost };
      this.known.set(key, plan);
      if (cost < this.best.near - EPS) {
        this.best.near = cost;
        this.best.S = plan.S;
      }
      if (cost < this.best.cost - EPS) {
        this.best.cost = cost;
        this.best.picks = this.a.picks();
      }
    }
    return plan;
  }

  /**
   * Closes packages one by one while that lowers the bound. Those in `spare` stay open: a new
   * seller that is slightly dearer on every card only pays off once the ones it replaces are gone.
   * Packages with cards that can't move are always part of the set, because they always ship.
   */
  close(from, spare = []) {
    const { a, c } = this;
    let S = [...new Set([...this.base, ...from])];
    let low = a.bound(S);
    let loss = Array.from(a.loss.subarray(0, S.length));
    while (low < Infinity) {
      const order = S.map((g, s) => [loss[s], g])
        .filter(([d, g]) => d < 0 && !spare.includes(g) && !c.hasBase[g])
        .sort((x, y) => x[0] - y[0])
        .slice(0, 3);
      let next = null;
      for (const [, g] of order) {
        const T = S.filter((x) => x !== g);
        const value = a.bound(T);
        if (value < (next ? next.low : low) - EPS) next = { S: T, low: value, loss: Array.from(a.loss.subarray(0, T.length)) };
      }
      if (!next) break;
      ({ S, low, loss } = next);
    }
    return { S, low };
  }

  /** The plan for S + extra after closing what they replace, or null if it can't beat `cost`. */
  open(S, extra, cost) {
    const next = this.close([...S, ...extra], extra);
    if (next.low > cost - 1 + EPS) return null;
    const plan = this.plan(next.S);
    return plan.cost < cost - EPS ? plan : null;
  }

  /** Improves S by opening single packages until none helps. Returns { S, cost } or null. */
  *improve(S, width = Infinity) {
    const from = this.close(S);
    if (from.low === Infinity) return null;
    let state = this.plan(from.S);
    const pool = this.order.slice(0, width);
    for (let at = 0, since = 0; since < pool.length && !this.late(); at = (at + 1) % pool.length, since++) {
      if (state.S.includes(pool[at])) continue;
      const next = this.open(state.S, [pool[at]], state.cost);
      yield;
      if (next) {
        state = next;
        since = 0;
      }
    }
    return state;
  }

  /** Looks for two packages that only pay off together. Returns the better plan or null. */
  *pairs(state, width) {
    const pool = this.order.slice(0, width).filter((g) => !state.S.includes(g));
    for (let j = 1; j < pool.length; j++) {
      for (let i = 0; i < j; i++) {
        if (this.late()) return null;
        const next = this.open(state.S, [pool[i], pool[j]], state.cost);
        if (next) return next;
        yield;
      }
    }
    return null;
  }
}

/**
 * @param {import('./problem.js').Problem} problem with enough copies of every card
 * @param {{ seed?: number, start?: number[][], limit?: number, worth?: number[], timeMs?: number, stop?: () => boolean, now?: () => number }} [options]
 *   `start`: package sets to begin from, for example the sellers in the current cart.
 *   `limit`: only plans with a lower score than this count. `worth`: a first guess, see Solution.
 *   `stop`: whether to end before the time is up.
 * @returns {Generator<undefined, Solution>}
 *
 * @typedef {{ picks: { offer: number, qty: number }[] | null, score: number, worth: number[] }} Solution
 *   `picks`: null if nothing beats `limit`. `score`: see scoreOf(). `worth`: value of one copy of
 *   each line.
 */
export function* solveSteps(problem, { seed = 1, start = [], limit = Infinity, worth, timeMs = 5000, stop = () => false, now = () => performance.now() } = {}) {
  const began = now();
  const spent = () => now() - began;
  const full = compile(problem);
  const best = { cost: limit, picks: null, near: Infinity, S: [] };
  const rand = random(seed);
  let mu = new Float64Array(full.n);
  const cutoff = () => best.cost - 1;
  /** The first plans get only part of the time, because the values of the cards matter as well. */
  let until = timeMs * 0.4;
  const late = () => spent() > until || stop();
  const finish = () => ({ picks: best.picks, score: best.picks ? best.cost : Infinity, worth: Array.from(mu) });
  if (full.n === 0) {
    best.picks = [];
    best.cost = scoreOf(problem, []);
    return finish();
  }

  // --- 1. First plans -------------------------------------------------------------------------
  let search = new Search(full, best, late);
  const lines = new Map(); // package -> how many different lines it can fill
  for (let g = 0; g < full.G; g++) {
    const size = new Set(full.eLine.subarray(full.start[g], full.start[g + 1])).size;
    if (size) lines.set(g, size);
  }
  search.order = [...lines.keys()].sort((a, b) => lines.get(b) - lines.get(a));
  const cheapest = new Set();
  for (let i = 0; i < full.n; i++) {
    let price = Infinity;
    let from = -1;
    for (const g of lines.keys()) {
      const e = search.a.first[i * full.G + g];
      if (e >= 0 && full.eCost[e] < price) {
        price = full.eCost[e];
        from = g;
      }
    }
    cheapest.add(from);
  }
  for (const S of [...start, [...cheapest], search.order.slice(0, 25)]) {
    yield* search.improve(S, 60);
    yield;
  }
  // Large quantities can need more sellers than those sets have: open everything, then close.
  if (best.near === Infinity) search.plan(search.close(search.order).S);

  // --- 2. Lower bound, and dropping sellers that can't matter -----------------------------------
  let dual = new Dual(full);
  if (worth) {
    mu = Float64Array.from(worth);
  } else {
    search.a.refine(best.S);
    mu = search.a.shares();
  }
  until = timeMs * 0.7;
  let tried = '';
  for (let round = 0; round < 5; round++) {
    const res = yield* climb(dual, mu, {
      goal: () => best.cost,
      rounds: round === 0 ? 400 : 200,
      step: round === 0 ? 1.4 : 0.5,
    });
    mu = res.mu;
    const total = dual.evaluate(mu, true);
    // The packages the bound likes are a strong starting point for the local search.
    search.order = dual.groups.slice().sort((a, b) => dual.use[a] - dual.use[b]);
    const liked = dual.groups.filter((g) => dual.taken[g]);
    if (liked.join() !== tried) {
      tried = liked.join();
      yield* search.improve([...liked, ...best.S], 120);
      yield* search.improve(best.S, 120);
    }
    const before = dual.groups.length;
    dual.prune(mu, total, cutoff());
    yield;
    if (total > cutoff() + EPS || !dual.feasible()) return finish();
    if (late() || dual.groups.length > before * 0.8) break;
  }

  // Everything from here on works with the few sellers that are left.
  const { ids, c } = dual.shrink();
  const small = new Map(ids.map((g, k) => [g, k]));
  best.S = best.S.map((g) => small.get(g)).filter((g) => g !== undefined);
  search = new Search(c, best, late);
  dual = new Dual(c);
  dual.evaluate(mu, true);
  search.order = dual.groups.slice().sort((a, b) => dual.use[a] - dual.use[b]);

  // --- 3. Search harder among them ---------------------------------------------------------------
  const pool = search.order.slice(0, 120);
  until = timeMs * 0.8;
  yield* shake(100);
  until = timeMs * 0.9;
  for (let state = { S: best.S, cost: best.near }; state && !late(); ) {
    state = yield* search.pairs(state, 70);
    if (state) yield* search.improve(state.S, 120);
    yield;
  }
  until = timeMs;
  yield* shake(400);
  return finish();

  /** Makes random changes to the best plan and repairs them, until it is late or for `patience` misses. */
  function* shake(patience) {
    let current = { S: best.S, cost: best.near };
    for (let misses = 0; pool.length && misses < patience && !late(); ) {
      if (misses % 60 === 59) current = { S: best.S, cost: best.near };
      const S = new Set(current.S);
      for (let k = 1 + Math.floor(rand() * 3); k > 0; k--) {
        const open = [...S].filter((g) => !c.hasBase[g]);
        if (open.length) S.delete(open[Math.floor(rand() * open.length)]);
        S.add(pool[Math.floor(rand() ** 2 * pool.length)]);
      }
      refill(S);
      const before = best.near;
      const state = yield* search.improve([...S], 50);
      misses = best.near < before - EPS ? 0 : misses + 1;
      // Slightly dearer plans are fine on the way: many plans that are nearly equal lie in between.
      if (state && state.cost <= current.cost * 1.015) current = state;
      yield;
    }
  }

  /** Adds promising packages to S until it can fill every line. */
  function refill(S) {
    const { count } = search.a;
    for (let i = 0; i < c.n; i++) {
      let have = 0;
      for (const g of S) have += count[i * c.G + g];
      while (have < c.demand[i]) {
        const sellers = search.order.filter((g) => count[i * c.G + g] > 0 && !S.has(g));
        if (!sellers.length) return;
        const g = sellers[Math.floor(rand() ** 2 * sellers.length)];
        S.add(g);
        have += count[i * c.G + g];
      }
    }
  }
}

/**
 * Runs a solver in short slices and awaits `pause` between them, so a page stays responsive. When
 * the solver yields a promise, it goes on with the answer.
 */
export async function finishInSlices(run, { pause, signal, sliceMs = 12 }) {
  let answer;
  let sliceStart = performance.now();
  for (;;) {
    const { done, value } = run.next(answer);
    if (done) return value;
    answer = value === undefined ? undefined : await value;
    if (performance.now() - sliceStart > sliceMs) {
      await pause();
      signal?.throwIfAborted();
      sliceStart = performance.now();
    }
  }
}
