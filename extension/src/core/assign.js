/**
 * Given a fixed set of open packages, decides which package each card comes from.
 *
 * Without shipping thresholds the answer is simply "the cheapest open package". Thresholds
 * ("free shipping from $5") make it worth paying a little more per card to push a package over
 * the line, and good plans fill several packages to just over $5 at once.
 *
 * bound()  - quick estimate for a set of packages. Never higher than the true cost.
 * refine() - an actual split of the cards, slower and close to the best one for that set.
 *
 * Both use the same idea: a package that is short of its threshold gets a discount when prices
 * are compared, so it attracts cards. A discount above (shipping saved / threshold) never pays.
 */
const EPS = 1e-6;

export class Assigner {
  /** @param {ReturnType<typeof import('./problem.js').compile>} c */
  constructor(c) {
    this.c = c;
    const { n, G, start, eLine, eCost, under, over, left } = c;
    // first[line * G + package] = index of the cheapest unit, count = units available there.
    this.first = new Int32Array(n * G).fill(-1);
    this.count = new Int32Array(n * G);
    const most = new Float64Array(G); // the most this package could ever hold
    for (let g = 0; g < G; g++) {
      for (let e = start[g]; e < start[g + 1]; e++) {
        const key = eLine[e] * G + g;
        if (this.first[key] < 0) this.first[key] = e;
        this.count[key]++;
        most[g] += eCost[e];
      }
    }
    // Highest useful discount per package, and shipping once the threshold is reached.
    // Packages that can never reach theirs simply cost `under`.
    this.cap = new Float64Array(G);
    this.fixed = new Float64Array(G);
    for (let g = 0; g < G; g++) {
      const reachable = most[g] >= left[g];
      this.cap[g] = reachable && left[g] > 0 ? Math.max(0, under[g] - over[g]) / left[g] : 0;
      this.fixed[g] = reachable ? over[g] : under[g];
    }
    /** Discount per package, remembered between calls so the next estimate starts close. */
    this.discount = this.cap.map((x) => x / 2);
    this.width = 0;
    this.#grow(16);
    /** Packages of the last run, in column order. */
    this.S = [];
  }

  #grow(width) {
    if (width <= this.width) return;
    this.width = Math.max(width, this.width * 2);
    const w = this.width;
    this.units = new Int32Array(this.c.n * w);
    this.sub = new Float64Array(w);
    this.used = new Int32Array(w);
    this.saved = { units: this.units.slice(), sub: this.sub.slice(), used: this.used.slice() };
    this.raw = new Float64Array(w); // subtotals before cards are moved for a threshold
    this.factor = new Float64Array(w);
    this.price = new Float64Array(this.c.n * w);
    this.taken = new Int32Array(w);
    this.gap = new Float64Array(w);
    /** Change of the last bound() if a package were closed; negative means closing may pay. */
    this.loss = new Float64Array(w);
  }

  // --- Quick estimate ---------------------------------------------------------------------------

  /**
   * Lower bound on the cost of opening exactly the packages in S (each one's shipping counts, used
   * or not). Infinity if they can't fill the cart. Fills `loss` per column.
   */
  bound(S, rounds = 5, step = 0.35) {
    const m = S.length;
    this.#grow(m);
    const { n, G, demand, eCost, left } = this.c;
    const { first, count, cap, fixed, discount, price, factor, raw, gap, loss, taken } = this;
    for (let i = 0; i < n; i++) {
      for (let s = 0; s < m; s++) {
        const e = first[i * G + S[s]];
        price[i * m + s] = e < 0 ? Infinity : eCost[e];
      }
    }
    let best = -Infinity;
    const now = S.map((g) => discount[g]);
    for (let r = 0; r < rounds; r++) {
      let total = 0;
      for (let s = 0; s < m; s++) {
        const g = S[s];
        factor[s] = 1 - now[s];
        raw[s] = 0;
        gap[s] = 0;
        total += fixed[g] + now[s] * left[g] * (cap[g] > 0 ? 1 : 0);
      }
      for (let i = 0; i < n; i++) {
        const row = i * m;
        if (demand[i] === 1) {
          let low = Infinity;
          let next = Infinity;
          let at = -1;
          for (let s = 0; s < m; s++) {
            const v = price[row + s] * factor[s];
            if (v < low) {
              next = low;
              low = v;
              at = s;
            } else if (v < next) {
              next = v;
            }
          }
          if (at < 0) return Infinity;
          total += low;
          raw[at] += price[row + at];
          gap[at] += next - low;
          continue;
        }
        // Several copies: take the cheapest units one by one.
        for (let s = 0; s < m; s++) taken[s] = 0;
        for (let need = demand[i]; need > 0; need--) {
          let low = Infinity;
          let at = -1;
          for (let s = 0; s < m; s++) {
            const key = i * G + S[s];
            if (taken[s] >= count[key]) continue;
            const v = eCost[first[key] + taken[s]] * factor[s];
            if (v < low) {
              low = v;
              at = s;
            }
          }
          if (at < 0) return Infinity;
          raw[at] += eCost[first[i * G + S[at]] + taken[at]++];
          total += low;
        }
        for (let s = 0; s < m; s++) {
          if (taken[s] === 0) continue;
          let next = Infinity;
          for (let t = 0; t < m; t++) {
            const key = i * G + S[t];
            if (t !== s && taken[t] < count[key]) next = Math.min(next, eCost[first[key] + taken[t]] * factor[t]);
          }
          for (let k = 0; k < taken[s]; k++) gap[s] += next - eCost[first[i * G + S[s]] + k] * factor[s];
        }
      }
      if (total > best) {
        best = total;
        for (let s = 0; s < m; s++) {
          const g = S[s];
          loss[s] = gap[s] - fixed[g] - (cap[g] > 0 ? now[s] * left[g] : 0);
          discount[g] = now[s];
        }
      }
      for (let s = 0; s < m; s++) {
        const g = S[s];
        if (cap[g] === 0) continue;
        const short = Math.max(-1, 1 - raw[s] / left[g]);
        now[s] = Math.min(cap[g], Math.max(0, now[s] + step * cap[g] * short));
      }
      step *= 0.75;
    }
    return best;
  }

  // --- Actual split -----------------------------------------------------------------------------

  #fee(s, sub, used) {
    const g = this.S[s];
    const { empty, under, over, left } = this.c;
    if (used === 0) return empty[g];
    return sub >= left[g] ? over[g] : under[g];
  }

  /** Every card at its cheapest package after discounts, then thresholds. Returns the cost. */
  #split(discount) {
    const { S, first, count, units, sub, used, width } = this;
    const m = S.length;
    const { n, G, demand, eCost } = this.c;
    sub.fill(0, 0, m);
    used.fill(0, 0, m);
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const row = i * G;
      const col = i * width;
      for (let s = 0; s < m; s++) units[col + s] = 0;
      for (let need = demand[i]; need > 0; need--) {
        let low = Infinity;
        let at = -1;
        for (let s = 0; s < m; s++) {
          const key = row + S[s];
          const k = units[col + s];
          if (k >= count[key]) continue;
          const v = eCost[first[key] + k] * (1 - discount[s]);
          if (v < low) {
            low = v;
            at = s;
          }
        }
        if (at < 0) return Infinity;
        const price = eCost[first[row + S[at]] + units[col + at]];
        units[col + at]++;
        used[at]++;
        sub[at] += price;
        cost += price;
      }
    }
    for (let s = 0; s < m; s++) {
      this.raw[s] = sub[s];
      cost += this.#fee(s, sub[s], used[s]);
    }
    return this.#reachThresholds(cost);
  }

  /**
   * Total cost of a good split over the packages in S, or Infinity if they can't fill the cart.
   * The split stays available to usedSet(), shares() and picks() until the next call.
   * `deep` also tries moving pairs of cards at the end.
   */
  refine(S, deep = false) {
    this.S = S;
    if (this.bound(S, 12) === Infinity) return Infinity;
    const m = S.length;
    const { left } = this.c;
    const discount = Float64Array.from(S, (g) => this.discount[g]);
    let best = Infinity;
    const attempt = () => {
      let cost = this.#split(discount);
      if (cost > best + 40) return;
      cost = this.polish(cost, false);
      if (cost < best - EPS) {
        best = cost;
        this.#save();
      }
    };
    let step = 0.35;
    for (let k = 0; k < 9; k++) {
      attempt();
      let moved = false;
      for (let s = 0; s < m; s++) {
        const cap = this.cap[S[s]];
        if (cap === 0) continue;
        const short = Math.max(-1, 1 - this.raw[s] / left[S[s]]);
        const next = Math.min(1.5 * cap, Math.max(0, discount[s] + step * cap * short));
        if (Math.abs(next - discount[s]) > 1e-4) moved = true;
        discount[s] = next;
      }
      if (!moved) break;
      step *= 0.85;
    }
    discount.fill(0);
    attempt();
    this.#restore();
    return deep ? this.polish(best, true) : best;
  }

  #save() {
    this.saved.units.set(this.units);
    this.saved.sub.set(this.sub);
    this.saved.used.set(this.used);
  }

  #restore() {
    this.units.set(this.saved.units);
    this.sub.set(this.saved.sub);
    this.used.set(this.saved.used);
  }

  /** Price of the next unit of line i in column s, or Infinity when sold out. */
  #next(i, s) {
    const key = i * this.c.G + this.S[s];
    const k = this.units[i * this.width + s];
    return k < this.count[key] ? this.c.eCost[this.first[key] + k] : Infinity;
  }

  /** Price of the dearest unit of line i currently taken in column s. */
  #last(i, s) {
    const key = i * this.c.G + this.S[s];
    return this.c.eCost[this.first[key] + this.units[i * this.width + s] - 1];
  }

  #move(i, from, to) {
    const out = this.#last(i, from);
    const into = this.#next(i, to);
    const col = i * this.width;
    this.units[col + from]--;
    this.units[col + to]++;
    this.used[from]--;
    this.used[to]++;
    this.sub[from] -= out;
    this.sub[to] += into;
  }

  /** Cost change of taking one unit of line i out of column s. */
  #leave(i, s) {
    const out = this.#last(i, s);
    const { sub, used } = this;
    return this.#fee(s, sub[s] - out, used[s] - 1) - this.#fee(s, sub[s], used[s]) - out;
  }

  /** Cost change of adding one more unit of line i to column t. */
  #enter(i, t) {
    const into = this.#next(i, t);
    if (into === Infinity) return Infinity;
    const { sub, used } = this;
    return into + this.#fee(t, sub[t] + into, used[t] + 1) - this.#fee(t, sub[t], used[t]);
  }

  #reachThresholds(cost) {
    const { under, over, left, hasBase } = this.c;
    const m = this.S.length;
    for (let pass = 0; pass < 2; pass++) {
      let changed = false;
      for (let s = 0; s < m; s++) {
        const g = this.S[s];
        if (this.cap[g] === 0 || under[g] <= over[g] || this.sub[s] >= left[g]) continue;
        if (this.used[s] === 0 && !hasBase[g]) continue;
        const delta = this.#fill(s);
        if (delta < 0) {
          cost += delta;
          changed = true;
        }
      }
      if (!changed) break;
    }
    return cost;
  }

  /** Tries to lift column t to its threshold. Returns the saving (negative) or 0 if it doesn't pay. */
  #fill(t) {
    const { n, left, over } = this.c;
    const goal = left[this.S[t]];
    const m = this.S.length;
    const saving = this.#fee(t, this.sub[t], this.used[t]) - over[this.S[t]];
    const moves = [];
    let delta = 0;
    while (this.sub[t] < goal) {
      const missing = goal - this.sub[t];
      let bestScore = Infinity;
      let bi = -1;
      let bs = -1;
      let bd = 0;
      for (let i = 0; i < n; i++) {
        const into = this.#next(i, t);
        if (into === Infinity) continue;
        const col = i * this.width;
        for (let s = 0; s < m; s++) {
          if (s === t || this.units[col + s] === 0) continue;
          const d = into + this.#leave(i, s);
          if (delta + d >= saving) continue;
          const score = d <= 0 ? d : d / Math.min(into, missing);
          if (score < bestScore) {
            bestScore = score;
            bi = i;
            bs = s;
            bd = d;
          }
        }
      }
      if (bi < 0) break;
      this.#move(bi, bs, t);
      moves.push([bi, bs]);
      delta += bd;
    }
    if (this.sub[t] >= goal && delta < saving) return delta - saving;
    for (let k = moves.length - 1; k >= 0; k--) this.#move(moves[k][0], t, moves[k][1]);
    return 0;
  }

  /**
   * Improves the current split by moving single cards, and with `pairs` two cards at a time.
   * Returns the new cost.
   */
  polish(cost, pairs = true) {
    const { n } = this.c;
    const m = this.S.length;
    if (m < 2) return cost;
    for (;;) {
      let gained = 0;
      for (let i = 0; i < n; i++) {
        for (let s = 0; s < m; s++) {
          if (this.units[i * this.width + s] === 0) continue;
          const leave = this.#leave(i, s);
          let best = -EPS;
          let to = -1;
          for (let t = 0; t < m; t++) {
            if (t === s) continue;
            const d = leave + this.#enter(i, t);
            if (d < best) {
              best = d;
              to = t;
            }
          }
          if (to >= 0) {
            this.#move(i, s, to);
            gained += best;
          }
        }
      }
      if (gained === 0 && pairs && n * m <= 1200) gained = this.#pair();
      if (gained === 0) return cost;
      cost += gained;
    }
  }

  /** Finds two moves that only pay off together, for example swapping two cards. */
  #pair() {
    const { n, under, over } = this.c;
    const { units, width } = this;
    const m = this.S.length;
    // The second move can win back at most the shipping the first one cost.
    let slack = 40;
    for (const g of this.S) slack = Math.max(slack, 40 + under[g], 40 + over[g]);
    for (let i = 0; i < n; i++) {
      for (let s = 0; s < m; s++) {
        if (units[i * width + s] === 0) continue;
        for (let t = 0; t < m; t++) {
          if (t === s) continue;
          const d1 = this.#leave(i, s) + this.#enter(i, t);
          if (!(d1 < slack)) continue;
          this.#move(i, s, t);
          for (let j = 0; j < n; j++) {
            for (let a = 0; a < m; a++) {
              if (units[j * width + a] === 0) continue;
              const leave = d1 + this.#leave(j, a);
              const near = a === s || a === t;
              for (let b = 0; b < m; b++) {
                if (b === a || !(near || b === s || b === t)) continue;
                const d = leave + this.#enter(j, b);
                if (d < -EPS) {
                  this.#move(j, a, b);
                  return d;
                }
              }
            }
          }
          this.#move(i, t, s);
        }
      }
    }
    return 0;
  }

  // --- Reading the current split ----------------------------------------------------------------

  /** Packages of the last split that actually ship something. */
  usedSet() {
    return this.S.filter((g, s) => this.used[s] > 0 || this.c.hasBase[g]);
  }

  /** What one copy of each line costs, with shipping spread over its package. */
  shares() {
    const { n, G, demand, eCost } = this.c;
    const per = this.S.map((g, s) => (this.used[s] ? this.#fee(s, this.sub[s], this.used[s]) / this.used[s] : 0));
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      this.S.forEach((g, s) => {
        const from = this.first[i * G + g];
        for (let k = 0; k < this.units[i * this.width + s]; k++) out[i] += (eCost[from + k] + per[s]) / demand[i];
      });
    }
    return out;
  }

  /** The split as a list of offers and quantities. */
  picks() {
    const { n, G, eOffer } = this.c;
    const byOffer = new Map();
    for (let i = 0; i < n; i++) {
      this.S.forEach((g, s) => {
        const from = this.first[i * G + g];
        for (let k = 0; k < this.units[i * this.width + s]; k++) {
          const offer = eOffer[from + k];
          byOffer.set(offer, (byOffer.get(offer) || 0) + 1);
        }
      });
    }
    return [...byOffer].map(([offer, qty]) => ({ offer, qty }));
  }
}
