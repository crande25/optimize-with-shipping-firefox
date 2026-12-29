/**
 * Lower bound on the total: what a plan costs at least if every seller sells their cheapest copies.
 *
 * Every line gets a value (its multiplier): what one copy is worth at the moment. Each package
 * then decides on its own whether shipping pays off at those values. The sum of these separate
 * decisions can never exceed the cost of a real plan, whatever the values are. The same numbers
 * show which packages can't be part of a better plan.
 */
export class Dual {
  /** @param {ReturnType<typeof import('./problem.js').compile>} c */
  constructor(c) {
    this.c = c;
    this.start = c.start.slice(0, c.G);
    this.end = c.start.slice(1);
    this.eLine = c.eLine.slice();
    this.eCost = c.eCost.slice();
    this.eOffer = c.eOffer.slice();
    this.groups = [];
    for (let g = 0; g < c.G; g++) if (this.end[g] > this.start[g] || c.hasBase[g]) this.groups.push(g);
    this.value = new Float64Array(c.G); // cost of the package's best decision
    this.use = new Float64Array(c.G); // cost if it has to ship at least one card
    this.taken = new Float64Array(c.G); // 1 when the best decision is to use it
    this.slack = new Float64Array(c.n); // copies still missing per line at the current values
    this.part = new Float64Array(c.eLine.length); // share of each offer in the best decision
  }

  /**
   * Sum of the separate decisions for multipliers `mu`. Fills value / use / taken / slack / part.
   * `exact`: takes longer and gives a slightly higher bound.
   */
  evaluate(mu, exact = false) {
    const { demand, empty, under, over, left } = this.c;
    const { eLine, eCost, start, end, slack, part } = this;
    let total = 0;
    for (let i = 0; i < mu.length; i++) {
      total += demand[i] * mu[i];
      slack[i] = demand[i];
    }
    for (const g of this.groups) {
      let gain = 0;
      let sub = 0;
      let cheapest = Infinity;
      let cheapestAt = -1;
      let any = false;
      for (let e = start[g]; e < end[g]; e++) {
        part[e] = 0;
        const rc = eCost[e] - mu[eLine[e]];
        if (rc < 0) {
          gain += rc;
          sub += eCost[e];
          part[e] = 1;
          any = true;
        } else if (rc < cheapest) {
          cheapest = rc;
          cheapestAt = e;
        }
      }
      let use = under[g] + gain + (any ? 0 : cheapest);
      let cover = null;
      if (over[g] < under[g]) {
        if (sub >= left[g]) {
          use = over[g] + gain + (any ? 0 : cheapest);
        } else {
          const floor = over[g] + gain;
          if (floor < use) {
            if (exact || floor < empty[g]) {
              cover = this.#cover(g, mu, left[g] - sub, use - floor);
              if (cover) use = floor + cover.cost;
            } else {
              use = floor; // Cheap, slightly weaker, still a valid limit.
            }
          }
        }
      }
      this.use[g] = use;
      const chosen = use < empty[g];
      this.taken[g] = chosen ? 1 : 0;
      this.value[g] = chosen ? use : empty[g];
      total += this.value[g];
      if (!chosen) {
        for (let e = start[g]; e < end[g]; e++) part[e] = 0;
        continue;
      }
      if (cover) for (const [e, share] of cover.parts) part[e] = share;
      else if (!any && cheapestAt >= 0) part[cheapestAt] = 1;
      for (let e = start[g]; e < end[g]; e++) if (part[e]) slack[eLine[e]] -= part[e];
    }
    return total;
  }

  /**
   * Cheapest way (fractions allowed) to add `missing` cents of cards that aren't worth buying on
   * their own, or null if it costs `limit` or more.
   */
  #cover(g, mu, missing, limit) {
    const { eLine, eCost, start, end, part } = this;
    const pool = [];
    for (let e = start[g]; e < end[g]; e++) {
      if (part[e]) continue;
      const rc = eCost[e] - mu[eLine[e]];
      pool.push([rc / eCost[e], e, rc]);
    }
    pool.sort((a, b) => a[0] - b[0]);
    const parts = [];
    let cost = 0;
    for (const [ratio, e, rc] of pool) {
      if (eCost[e] >= missing) {
        cost += ratio * missing;
        parts.push([e, missing / eCost[e]]);
        return cost < limit ? { cost, parts } : null;
      }
      cost += rc;
      missing -= eCost[e];
      parts.push([e, 1]);
      if (cost >= limit) return null;
    }
    return null;
  }

  /**
   * Drops packages and offers that cannot appear in any plan costing `cutoff` or less, using the
   * values of the last exact evaluate call.
   */
  prune(mu, total, cutoff) {
    const { under, over, left, hasBase } = this.c;
    const { eLine, eCost, eOffer, start, end } = this;
    const limit = cutoff + 1e-6;
    const keep = [];
    for (const g of this.groups) {
      const others = total - this.value[g];
      let gain = 0;
      let sub = 0;
      for (let e = start[g]; e < end[g]; e++) {
        const rc = eCost[e] - mu[eLine[e]];
        if (rc < 0) {
          gain += rc;
          sub += eCost[e];
        }
      }
      let w = start[g];
      if (others + this.use[g] <= limit) {
        for (let e = start[g]; e < end[g]; e++) {
          const rc = eCost[e] - mu[eLine[e]];
          if (rc > 0) {
            // Cheapest this package can get when it has to include this very offer.
            let forced = under[g] + gain + rc;
            if (over[g] < under[g]) {
              const viaOver = over[g] + gain + rc;
              forced = Math.min(forced, sub + eCost[e] >= left[g] ? viaOver : Math.max(viaOver, this.use[g]));
            }
            if (others + forced > limit) continue;
          }
          eLine[w] = eLine[e];
          eCost[w] = eCost[e];
          eOffer[w] = eOffer[e];
          w++;
        }
      }
      end[g] = w;
      if (w > start[g] || hasBase[g]) keep.push(g);
    }
    this.groups = keep;
  }

  /** True when the remaining offers can still fill every line. */
  feasible() {
    const have = new Int32Array(this.c.n);
    for (const g of this.groups) for (let e = this.start[g]; e < this.end[g]; e++) have[this.eLine[e]]++;
    return have.every((n, i) => n >= this.c.demand[i]);
  }

  /** A smaller compiled problem with only what survived pruning. `ids` maps back to old packages. */
  shrink() {
    const { n, demand, empty, under, over, left, hasBase } = this.c;
    const ids = this.groups.slice();
    const G = ids.length;
    const pick = (src, Type) => Type.from(ids, (g) => src[g]);
    const start = new Int32Array(G + 1);
    const eLine = [];
    const eCost = [];
    const eOffer = [];
    ids.forEach((g, k) => {
      for (let e = this.start[g]; e < this.end[g]; e++) {
        eLine.push(this.eLine[e]);
        eCost.push(this.eCost[e]);
        eOffer.push(this.eOffer[e]);
      }
      start[k + 1] = eLine.length;
    });
    return {
      ids,
      c: {
        n,
        G,
        demand,
        empty: pick(empty, Float64Array),
        under: pick(under, Float64Array),
        over: pick(over, Float64Array),
        left: pick(left, Float64Array),
        hasBase: pick(hasBase, Uint8Array),
        start,
        eLine: Int32Array.from(eLine),
        eCost: Float64Array.from(eCost),
        eOffer: Int32Array.from(eOffer),
      },
    };
  }
}

/**
 * Moves the multipliers towards the highest bound (subgradient steps with momentum).
 * Yields once per round so the caller can pause. Returns the best bound and its multipliers.
 */
export function* climb(dual, mu0, { goal, rounds, step = 1.2, patience = 12, minStep = 0.004 }) {
  const n = mu0.length;
  let mu = mu0.slice();
  let bestMu = mu0.slice();
  let best = -Infinity;
  let stale = 0;
  const dir = new Float64Array(n);
  for (let r = 0; r < rounds; r++) {
    const value = dual.evaluate(mu);
    if (value > best + 0.02) stale = 0;
    else stale++;
    if (value > best) {
      best = value;
      bestMu = mu.slice();
    }
    const target = goal();
    if (best > target - 1 + 1e-6) break;
    if (stale >= patience) {
      step *= 0.6;
      if (step < minStep) break;
      stale = 0;
      mu = bestMu.slice();
      dir.fill(0);
      dual.evaluate(mu);
    }
    let norm = 0;
    for (let i = 0; i < n; i++) {
      dir[i] = dual.slack[i] + 0.45 * dir[i];
      norm += dir[i] * dir[i];
    }
    if (norm < 1e-12) break;
    const size = (step * Math.max(1, target - best)) / norm;
    for (let i = 0; i < n; i++) mu[i] += size * dir[i];
    yield;
  }
  return { bound: best, mu: bestMu };
}
