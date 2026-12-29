/** Shared helpers: seeded random problems, an independent brute-force solver, and the real one. */
import { solveDirect } from '../extension/src/core/direct.js';
import { priceOf } from '../extension/src/core/problem.js';
import { finishInSlices } from '../extension/src/core/solver.js';
import { solve } from '../extension/src/highs.js';

/**
 * Solves a problem without TCGplayer Direct the way the extension does. Adds the parts of the total.
 * @param {{ exact?: typeof solve | null }} [options] and those of solveDirect()
 */
export async function solvePlain(problem, options) {
  const began = performance.now();
  const lines = problem.lines.map((l, id) => ({ id, ...l }));
  const packages = problem.packages.map((p, key) => ({ key, ...p }));
  const offers = problem.offers.map((o, key) => ({ key, ...o }));
  const whole = { ...problem, lines, packages, offers, hosted: new Set(), tickets: new Map(), stock: new Map(), set: [], fixed: 0 };
  // Here HiGHS runs in the same thread, so it only gets going when the search takes a break.
  const pause = () => new Promise((done) => setImmediate(done));
  const found = await finishInSlices(solveDirect(() => whole, { exact: solve, ...options }), { pause, sliceMs: 1 });
  return { ...found, ...(found.picks && priceOf(problem, found.picks)), ms: performance.now() - began };
}

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Small problem with every feature in play: quantities, stock limits, shared stock, thresholds, locked cards. */
export function smallProblem(seed) {
  const r = rng(seed);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const lines = Array.from({ length: int(1, 5) }, () => ({ demand: r() < 0.75 ? 1 : int(2, 3) }));
  const packages = Array.from({ length: int(2, 5) }, () => {
    const over = [0, 0, 0, 99, 149, 199][int(0, 5)];
    return {
      under: Math.max(149, over),
      over,
      threshold: r() < 0.15 ? 5000 : 500,
      base: r() < 0.15 ? int(20, 700) : 0,
    };
  });
  const offers = [];
  const dear = r() < 0.4; // some carts hold cards that can reach the threshold on their own
  lines.forEach((l, line) => {
    const typical = dear ? int(30, 600) : int(5, 160);
    packages.forEach((_, pkg) => {
      const listings = r() < 0.75 ? (r() < 0.25 ? 2 : 1) : 0;
      for (let k = 0; k < listings; k++) {
        offers.push({ line, pkg, price: Math.max(1, Math.round(typical * (0.6 + r() * 1.2))), cap: r() < 0.5 ? 1 : int(1, 4) });
      }
    });
  });
  // Now and then all copies of a line in one package come from the same small stock.
  if (r() < 0.4) {
    lines.forEach((l, line) => {
      const poolCap = int(0, 2);
      for (const o of offers) if (o.line === line && o.pkg === 0) Object.assign(o, { pool: 'shared', poolCap });
    });
  }
  // Keep it solvable: the last package can always fill everything, at a price.
  lines.forEach((l, line) => offers.push({ line, pkg: packages.length - 1, price: 200 + int(0, 500), cap: l.demand }));
  return { lines, packages, offers, packagePenalty: r() < 0.2 ? int(1, 100) : 0 };
}

/** The lowest score of any split, found by trying every number of copies of every offer. Shares no code with the solver. */
export function bruteForce({ lines, packages, offers, packagePenalty = 0 }) {
  const offersOf = lines.map((_, i) => offers.filter((o) => o.line === i && o.cap > 0));
  const sub = packages.map(() => 0);
  const used = packages.map(() => 0);
  const shipping = () => {
    let sum = 0;
    packages.forEach((p, g) => {
      const base = p.base || 0;
      if (!used[g] && !base) return;
      sum += base + sub[g] >= p.threshold ? p.over : p.under;
      if (!base) sum += packagePenalty;
    });
    return sum;
  };
  let best = Infinity;
  const visit = (i, k, need, cards, pooled) => {
    if (cards >= best) return;
    if (i === lines.length) {
      best = Math.min(best, cards + shipping());
      return;
    }
    if (need === 0) return visit(i + 1, 0, lines[i + 1]?.demand ?? 0, cards, {});
    if (k === offersOf[i].length) return;
    const { pkg, price, cap, pool, poolCap } = offersOf[i][k];
    const left = pool === undefined ? Infinity : poolCap - (pooled[pool] ?? 0);
    for (let n = 0; n <= Math.min(need, cap, left); n++) {
      sub[pkg] += n * price;
      used[pkg] += n;
      visit(i, k + 1, need - n, cards + n * price, pool === undefined ? pooled : { ...pooled, [pool]: (pooled[pool] ?? 0) + n });
      sub[pkg] -= n * price;
      used[pkg] -= n;
    }
  };
  visit(0, 0, lines[0].demand, 0, {});
  return best;
}

/**
 * A cart that looks like TCGplayer: a few cheap cards or many, hundreds of sellers, most of them
 * holding only a handful of the cards, a few large shops holding most of them at market price.
 */
export function marketProblem({ cards = 30, sellers = 600, seed = 1, quantity = 0.1, direct = true }) {
  const r = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const packages = [];
  const size = [];
  const level = [];
  for (let s = 0; s < sellers; s++) {
    const over = r() < 0.72 ? 0 : [99, 125, 149, 175, 199][Math.floor(r() * 5)];
    packages.push({ under: Math.max(149, over), over, threshold: 500 });
    size.push(Math.min(0.9, 0.03 + 0.5 * r() ** 5));
    level.push(Math.exp(0.12 * normal() + 0.05));
  }
  if (direct) {
    packages.push({ under: 399, over: 0, threshold: 5000 });
    size.push(0.93);
    level.push(1.25);
  }
  const lines = [];
  const offers = [];
  for (let line = 0; line < cards; line++) {
    lines.push({ demand: r() < quantity ? 2 + Math.floor(r() * 3) : 1 });
    const market = Math.max(4, Math.exp(3.6 + 1.25 * normal()));
    let supply = 0;
    packages.forEach((_, pkg) => {
      if (r() > size[pkg]) return;
      const isDirect = direct && pkg === packages.length - 1;
      const price = Math.max(isDirect ? 40 : 1, Math.round(market * level[pkg] * Math.exp(0.28 * normal())));
      const cap = 1 + Math.floor(-3 * Math.log(1 - r()));
      supply += cap;
      offers.push({ line, pkg, price, cap });
    });
    if (supply < lines[line].demand) offers.push({ line, pkg: 0, price: Math.round(market * 2), cap: 9 });
  }
  return { lines, packages, offers };
}

/** Whether every wish can have a copy of its own. Written without the extension's code. */
export function allServed(wishes, copies, suits) {
  const owner = copies.map(() => -1);
  const serve = (w, asked) =>
    copies.some((copy, i) => {
      if (asked.has(i) || !suits(wishes[w], copy)) return false;
      asked.add(i);
      if (owner[i] >= 0 && !serve(owner[i], asked)) return false;
      owner[i] = w;
      return true;
    });
  return wishes.every((_, w) => serve(w, new Set()));
}

/** Command line of the random tests: runs `check` for a range of seeds and lists what failed. */
export async function eachSeed(meta, check) {
  if (!meta.main) return;
  const [from = 1, to = 100] = process.argv.slice(2).map(Number);
  const seen = {};
  let bad = 0;
  for (let seed = from; seed <= to; seed++) {
    try {
      const end = await check(seed);
      seen[end] = (seen[end] ?? 0) + 1;
    } catch (error) {
      if (++bad > 6) continue;
      const where = error.stack.split('\n').filter((l) => /extension|tests/.test(l)).slice(0, 3);
      console.log(`seed ${seed}: ${error.message.split('\n').slice(0, 3).join(' ')}`);
      for (const line of where) console.log(`    ${line.trim().replace(/file:.*optimizer\//, '')}`);
    }
  }
  console.log(`seeds ${from} to ${to}: ${bad} failed`, seen);
  process.exitCode = bad ? 1 : 0;
}

/**
 * A cart as a problem for the solver when every listing of a made-up shop is known. Counts Near Mint
 * copies only and leaves Direct out, so use a shop without it.
 */
export function wholeMarket(shop, items, { anySet = false } = {}) {
  const cardOf = (x) => (anySet ? (x.productName ?? x.name) : x.productId);
  const products = new Map(shop.products.map((p) => [p.productId, p]));
  const cards = [...Map.groupBy(items, cardOf)];
  const at = new Map(cards.map(([card], line) => [card, line]));
  const offers = [];
  for (const l of shop.listings) {
    const line = at.get(cardOf(products.get(l.productId)));
    if (line === undefined || l.conditionId !== 1) continue;
    offers.push({ line, pkg: shop.sellers.indexOf(l.seller), price: l.price, cap: l.quantity });
  }
  return {
    lines: cards.map(([, rows]) => ({ demand: rows.reduce((n, i) => n + i.quantity, 0) })),
    packages: shop.sellers.map((s) => ({ under: s.under, over: s.over, threshold: 500 })),
    offers,
  };
}
