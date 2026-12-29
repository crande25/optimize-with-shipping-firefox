/**
 * Turns "lines, packages, offers" into flat arrays the solver can scan quickly.
 *
 * Vocabulary used across the core:
 *  - line:    one card you want, with a quantity.
 *  - package: everything one seller ships together. All TCGplayer Direct cards share one package.
 *  - offer:   one listing that can fill (part of) one line, shipped in one package.
 *
 * All money is in whole cents.
 *
 * @typedef {{ demand: number }} Line
 * @typedef {{ under: number, over: number, threshold: number, base?: number }} Package
 *   `under` / `over`: shipping when the card subtotal is below / at or above `threshold`.
 *   `base`: subtotal of cards that must stay in this package (0 or missing = nothing yet).
 * @typedef {{ line: number, pkg: number, price: number, cap: number, pool?: string | number, poolCap?: number }} Offer
 *   `pool`: offers of one line that share a stock of `poolCap` copies. They are in the same package.
 * @typedef {{ offers: number[], most: number }} Limit
 *   Offers of different lines that have only `most` copies between them. The search doesn't know
 *   about it, so it must be given offers that can't break it.
 * @typedef {{ lines: Line[], packages: Package[], offers: Offer[], limits?: Limit[], packagePenalty?: number }} Problem
 */

/** @param {Problem} problem */
export function compile({ lines, packages, offers, packagePenalty = 0 }) {
  const n = lines.length;
  const G = packages.length;
  const demand = Int32Array.from(lines, (l) => l.demand);

  // Shipping seen from the cards we may still move:
  //   nothing added -> empty, subtotal below `left` -> under, otherwise -> over.
  const empty = new Float64Array(G);
  const under = new Float64Array(G);
  const over = new Float64Array(G);
  const left = new Float64Array(G);
  const hasBase = new Uint8Array(G);
  for (let g = 0; g < G; g++) {
    const p = packages[g];
    const base = p.base || 0;
    const penalty = base > 0 ? 0 : packagePenalty;
    left[g] = Math.max(0, p.threshold - base);
    hasBase[g] = base > 0 ? 1 : 0;
    const now = left[g] > 0 ? p.under : p.over;
    empty[g] = base > 0 ? now : 0;
    under[g] = now + penalty;
    over[g] = p.over + penalty;
  }

  // One entry per unit that could be bought: the k-th unit of a line from the same package
  // costs at least as much as the one before it, because offers are sorted by price. Copies beyond
  // the cheapest `demand` are left out. They can only help to reach free shipping, see exact.js.
  const buckets = new Map();
  offers.forEach((offer, index) => {
    if (!(offer.cap > 0)) return;
    const key = offer.pkg * n + offer.line;
    let list = buckets.get(key);
    if (!list) buckets.set(key, (list = []));
    list.push(index);
  });

  const keys = [...buckets.keys()].sort((a, b) => a - b);
  const eLine = [];
  const eCost = [];
  const eOffer = [];
  const start = new Int32Array(G + 1);
  let g = 0;
  for (const key of keys) {
    const pkg = Math.floor(key / n);
    const line = key % n;
    while (g < pkg) start[++g] = eLine.length;
    const list = buckets.get(key).sort((a, b) => offers[a].price - offers[b].price || a - b);
    let need = demand[line];
    const pools = new Map();
    for (const index of list) {
      const { price, cap, pool, poolCap } = offers[index];
      let k = Math.min(need, cap);
      if (pool !== undefined) {
        const rest = pools.get(pool) ?? poolCap;
        k = Math.min(k, rest);
        pools.set(pool, rest - k);
      }
      need -= k;
      for (; k > 0; k--) {
        eLine.push(line);
        eCost.push(price);
        eOffer.push(index);
      }
      if (need === 0) break;
    }
  }
  while (g < G) start[++g] = eLine.length;

  return {
    n,
    G,
    demand,
    empty,
    under,
    over,
    left,
    hasBase,
    start,
    eLine: Int32Array.from(eLine),
    eCost: Float64Array.from(eCost),
    eOffer: Int32Array.from(eOffer),
  };
}

/** Whether there are enough copies for these picks. */
export function inStock(problem, picks) {
  const taken = new Map();
  const take = (key, qty, stock) => {
    taken.set(key, (taken.get(key) ?? 0) + qty);
    return taken.get(key) <= stock;
  };
  const each = picks.every(({ offer, qty }) => {
    const { line, cap, pool, poolCap } = problem.offers[offer];
    return take(offer, qty, cap) && (pool === undefined || take(`${line}/${pool}`, qty, poolCap));
  });
  const together = ({ offers, most }) => offers.reduce((sum, offer) => sum + (taken.get(offer) ?? 0), 0) <= most;
  return each && (problem.limits ?? []).every(together);
}

/**
 * Exact price of a finished assignment, computed from the problem as given.
 * Kept separate from the solver so results can be checked independently.
 *
 * @param {Problem} problem
 * @param {{ offer: number, qty: number }[]} picks
 */
export function priceOf(problem, picks) {
  const got = new Array(problem.lines.length).fill(0);
  const added = new Array(problem.packages.length).fill(0);
  const used = new Array(problem.packages.length).fill(false);
  let cards = 0;
  if (!inStock(problem, picks)) throw new Error('more copies than there are for sale');
  for (const { offer, qty } of picks) {
    const o = problem.offers[offer];
    got[o.line] += qty;
    added[o.pkg] += o.price * qty;
    used[o.pkg] = true;
    cards += o.price * qty;
  }
  got.forEach((q, i) => {
    if (q !== problem.lines[i].demand) throw new Error(`line ${i}: wanted ${problem.lines[i].demand}, got ${q}`);
  });
  let shipping = 0;
  let packages = 0;
  problem.packages.forEach((p, g) => {
    const base = p.base || 0;
    if (!used[g] && base === 0) return;
    packages++;
    shipping += base + added[g] >= p.threshold ? p.over : p.under;
  });
  return { cards, shipping, packages, total: cards + shipping };
}

/** What the solver compares: the price plus the penalty for every package that is opened. */
export function scoreOf(problem, picks) {
  const opened = new Set(picks.map(({ offer }) => problem.offers[offer].pkg));
  const fresh = [...opened].filter((g) => !problem.packages[g].base).length;
  return priceOf(problem, picks).total + fresh * (problem.packagePenalty ?? 0);
}
