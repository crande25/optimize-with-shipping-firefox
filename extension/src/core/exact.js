/**
 * The cart as an integer program, for the exact solver HiGHS (see ../highs.js).
 *
 * The search in solver.js finds good plans quickly but can't tell whether there is a better one.
 * HiGHS can. This file leaves out everything that can't be part of a cheaper plan, writes the rest
 * down for HiGHS, and reads the answer.
 *
 * It knows two things the search doesn't:
 *  - A dearer copy from the same seller can be worth it, because it lifts the package over the
 *    free-shipping threshold.
 *  - The rule of TCGplayer Direct (see direct.js), if the offers say who sells them.
 */
const EPS = 1e-6;

/** The cheapest `demand` copies: how many of each offer, the price of the last one, and how many are missing. */
function cheapestCopies(list, demand) {
  const pools = new Map();
  const copies = new Map();
  let missing = demand;
  let last = -Infinity;
  for (const o of list) {
    let k = Math.min(missing, o.cap);
    if (o.pool !== undefined) {
      const rest = pools.get(o.pool) ?? o.poolCap;
      k = Math.min(k, rest);
      pools.set(o.pool, rest - k);
    }
    if (k <= 0) continue;
    missing -= k;
    last = o.price;
    copies.set(o, k);
  }
  return { copies, missing, last: missing ? Infinity : last };
}

/**
 * What is left of the problem if only plans that score `cutoff` or less count.
 *
 * `worth` says what one copy of each line is worth. At these values every package can be judged on
 * its own, and the sum of the best decisions is a limit no plan can beat, whatever the values are.
 * What pushes this limit over the cutoff can't be in the plan: whole packages, one of their two
 * shipping rates, or offers.
 *
 * @param {import('./problem.js').Problem} problem
 * @param {number[]} worth
 * @param {{ offer: number, qty: number }[]} [start] a plan within the cutoff that has to stay possible
 * @returns {{ limit: number, packs: object[] }} `limit`: Infinity if some line can't be filled.
 */
export function reduce(problem, worth, cutoff = Infinity, start = []) {
  const { lines, packages, offers, limits = [], packagePenalty = 0, hosted = new Set(), tickets = new Map() } = problem;
  const contested = new Set(limits.flatMap((l) => l.offers)); // other lines may get these copies
  // Direct listings that can make a seller ship themselves. Ordinary cards are looked at below.
  const vouching = new Set([...tickets.values()].flatMap((list) => list.flatMap((t) => t.parts.map((p) => `${p.way} ${p.key}`))));
  const inStart = new Set(start.map((p) => p.offer));
  const byPackage = packages.map(() => new Map());
  const shipsItself = new Set(); // sellers who ship cards themselves in some plan
  offers.forEach((offer, index) => {
    const { line, pkg, cap, way, seller } = offer;
    if (!(cap > 0) || (way === 'direct' && hosted.has(seller))) return;
    if (way !== 'direct') shipsItself.add(seller);
    const at = byPackage[pkg];
    if (!at.has(line)) at.set(line, []);
    at.get(line).push({ ...offer, index });
  });

  let limit = lines.reduce((sum, l, i) => sum + l.demand * worth[i], 0);
  const supply = lines.map(() => 0);
  const packs = packages.map((p, g) => {
    const base = p.base || 0;
    const penalty = base > 0 ? 0 : packagePenalty;
    const left = Math.max(0, p.threshold - base);
    const now = left > 0 ? p.under : p.over;
    const empty = base > 0 ? now : 0;
    const under = now + penalty;
    const over = p.over + penalty;
    const saving = left > 0 ? Math.max(0, p.under - p.over) : 0;
    const guests = [...byPackage[g].values()].some((list) => list.some((o) => o.way === 'guest'));
    const rows = [];
    let gain = 0; // what the cards bring that pay off on their own
    let sub = 0; // and their price
    let least = Infinity; // the best single card if none does
    let extra = 0; // what dearer copies can add to the subtotal
    const fill = []; // cards that only help to reach the threshold: cost per cent, and cents
    for (const [line, list] of byPackage[g]) {
      const { demand } = lines[line];
      list.sort((a, b) => a.price - b.price || a.index - b.index);
      const first = cheapestCopies(list, demand);
      supply[line] += demand - first.missing;
      let taken = 0;
      let dearest = 0;
      for (const [o, n] of first.copies) {
        const net = o.price - worth[line];
        least = Math.min(least, net);
        if (net < 0) {
          gain += n * net;
          sub += n * o.price;
          taken += n;
          dearest = net;
        } else {
          fill.push([net / o.price, n * o.price]);
        }
      }
      let top = 0;
      let need = demand;
      for (const o of list.toReversed()) {
        const k = Math.min(need, o.cap);
        top += k * o.price;
        need -= k;
      }
      for (const [o, n] of first.copies) top -= n * o.price;
      extra += Math.max(0, top);

      // A copy that isn't among the cheapest can still be needed. In the Direct package, because a
      // cheaper one may not ship with Direct in the end: only those of sellers who never ship
      // themselves can always take its place. In a seller's own package, because it is a host. And
      // anywhere, because another line gets the cheaper one.
      const open = list.filter((o) => !contested.has(o.index));
      const safe = cheapestCopies(open.filter((o) => o.way !== 'direct' || !shipsItself.has(o.seller)), demand);
      const hosts = guests ? cheapestCopies(open.filter((o) => o.way === 'host'), demand) : safe;
      for (const o of list) {
        const { copies, last } = o.way === 'host' && hosts.last > safe.last ? hosts : safe;
        const usual =
          first.copies.has(o) || safe.copies.has(o) || hosts.copies.has(o) || o.price < last || inStart.has(o.index) ||
          (o.way !== 'host' && vouching.has(`${o.way} ${o.key}`));
        // All others only pay off if they save shipping.
        if (!usual && o.price >= last + saving) continue;
        const net = o.price - worth[line];
        // What it costs at least to have one copy of this offer among the cards.
        const change = net < 0 && first.copies.has(o) ? 0 : taken < demand ? Math.max(0, net) : net - dearest;
        rows.push({ ...o, most: Math.min(o.cap, demand, o.pool === undefined ? demand : o.poolCap), usual, change });
      }
    }

    // The least this package adds with cards below the threshold, and with enough to reach it.
    const below = under + (sub > 0 ? gain : least);
    let reach = Infinity;
    if (saving) {
      let missing = left - sub;
      reach = over + gain;
      fill.push([1, extra]);
      fill.sort((a, b) => a[0] - b[0]);
      for (const [ratio, cents] of fill) {
        if (missing <= 0) break;
        const part = Math.min(missing, cents);
        reach += ratio * part;
        missing -= part;
      }
      if (missing > EPS) reach = Infinity;
    }
    const value = Math.min(empty, below, reach);
    limit += value;
    return { fixed: base > 0, left, empty, under, over, below, reach, gain, value, offers: rows };
  });
  if (supply.some((n, i) => n < lines[i].demand)) return { limit: Infinity, packs: [] };

  for (const p of packs) {
    const room = cutoff - (limit - p.value) + EPS;
    for (const o of p.offers) {
      o.below = o.usual && p.below <= room && p.under + p.gain + o.change <= room;
      o.reach = p.reach <= room && p.over + p.gain + o.change <= room;
    }
    p.offers = p.offers.filter((o) => o.below || o.reach);
  }
  return { limit, packs: packs.filter((p) => p.offers.length || p.fixed) };
}

/** Rows and columns of an integer program. Rows are stored one after the other, zeros left out. */
class Program {
  task = { offset: 0, cost: [], most: [], lower: [], upper: [], starts: [0], indices: [], values: [] };

  /** A whole number between 0 and `most`. Returns its column. */
  number(cost, most) {
    this.task.cost.push(cost);
    return this.task.most.push(most) - 1;
  }

  /** `lower` ≤ sum ≤ `upper`, null for no limit. @param {[number, number][]} terms column and factor */
  row(lower, terms, upper) {
    const { task } = this;
    for (const [column, factor] of terms) {
      task.indices.push(column);
      task.values.push(factor);
    }
    task.starts.push(task.indices.length);
    task.lower.push(lower);
    task.upper.push(upper);
  }
}

/**
 * What reduce() left over, as an integer program.
 *
 * Every package has two states, below its threshold and from it on, and every offer a number of
 * copies for each of them. That is more to write down than one state with an extra rule for free
 * shipping, but it rules out fractional answers far better, which makes it much quicker to solve.
 *
 * @returns {{ task: object, read: (x: number[]) => { offer: number, qty: number }[], write: (picks: { offer: number, qty: number }[]) => number[] | null }}
 *   `task`: see solve() in ../highs.js. `read` and `write` translate its answers and starts.
 */
export function program({ packs }, { lines, limits = [], hosted = new Set() }) {
  const m = new Program();
  const parts = []; // what each column of copies stands for
  const wanted = lines.map(() => []);
  const sellers = new Map(); // those who fall under the rule for Direct, and their columns by way
  for (const p of packs) {
    m.task.offset += p.empty;
    const states = [];
    for (const [name, fee] of [['below', p.under], ['reach', p.over]]) {
      const offers = p.offers.filter((o) => o[name]);
      // A package that ships anyway is below its threshold unless it reaches it.
      const column = offers.length && !(p.fixed && name === 'below') ? m.number(fee - p.empty, 1) : -1;
      states.push({ name, offers, column });
    }
    const [below, reach] = states;
    if (below.column >= 0 && reach.column >= 0) m.row(null, [[below.column, 1], [reach.column, 1]], 1);
    for (const { name, offers, column } of states) {
      /** At most `n` copies, and none unless the package is in this state. */
      const atMost = (n, terms) => {
        if (column >= 0) m.row(null, [...terms, [column, -n]], 0);
        else if (reach.column >= 0) m.row(null, [...terms, [reach.column, n]], n);
        else if (terms.length > 1) m.row(null, terms, n);
      };
      const subtotal = [];
      for (const [line, list] of Map.groupBy(offers, (o) => o.line)) {
        const copies = list.map((o) => {
          const at = m.number(o.price, o.most);
          parts.push({ at, offer: o.index, price: o.price, pack: p, state: name });
          wanted[line].push([at, 1]);
          subtotal.push([at, o.price]);
          atMost(o.most, [[at, 1]]);
          if (o.way && !hosted.has(o.seller)) {
            if (!sellers.has(o.seller)) sellers.set(o.seller, { direct: [], guest: [], host: [] });
            sellers.get(o.seller)[o.way].push({ at, most: o.most, key: o.key, limit: o.limit, rivals: o.rivals });
          }
          return { at, ...o };
        });
        const together = (some, n) => {
          if (some.length > 1 && some.reduce((sum, o) => sum + o.most, 0) > n) atMost(n, some.map((o) => [o.at, 1]));
        };
        together(copies, lines[line].demand);
        for (const [pool, some] of Map.groupBy(copies, (o) => o.pool)) if (pool !== undefined) together(some, some[0].poolCap);
      }
      if (name === 'reach' && column >= 0) m.row(0, [...subtotal, [column, -p.left]], null);
    }
    p.columns = { below: below.column, reach: reach.column };
  }
  lines.forEach(({ demand }, i) => m.row(demand, wanted[i], demand));
  for (const { offers, most } of limits) {
    const some = new Set(offers);
    m.row(null, parts.filter((x) => some.has(x.offer)).map((x) => [x.at, 1]), most);
  }

  // The rule for Direct: a seller's cards ship with Direct, or the seller ships all of them. The
  // latter takes a host: a card that can't go with Direct, or more copies of one than TCGplayer has.
  const ruled = [];
  const withDirect = Map.groupBy([...sellers.values()].flatMap((s) => s.direct), (x) => x.key);
  for (const { direct, guest, host } of sellers.values()) {
    if (!guest.length && !(direct.length && host.length)) continue;
    const own = m.number(0, 1);
    for (const x of direct) m.row(null, [[x.at, 1], [own, x.most]], x.most);
    for (const x of direct.length ? [...guest, ...host] : guest) m.row(null, [[x.at, 1], [own, -x.most]], 0);
    const proofs = [];
    if (guest.length) {
      for (const some of Map.groupBy(guest, (x) => x.key).values()) {
        const [{ limit, rivals = [] }] = some;
        const all = [...some, ...rivals.flatMap((key) => withDirect.get(key) ?? [])];
        if (all.reduce((sum, x) => sum + x.most, 0) <= limit) continue;
        const proof = m.number(0, 1);
        const least = rivals.length ? [[all, limit + 1], [some, 1]] : [[all, limit + 1]];
        for (const [list, copies] of least) m.row(0, [...list.map((x) => [x.at, 1]), [proof, -copies]], null);
        proofs.push({ proof, least });
      }
      m.row(0, [...host.map((x) => [x.at, 1]), ...proofs.map((x) => [x.proof, 1]), [own, -1]], null);
    }
    ruled.push({ own, direct, guest, host, proofs });
  }

  return {
    task: m.task,
    read(x) {
      const copies = new Map();
      for (const { at, offer } of parts) {
        const n = Math.round(x[at]);
        if (n > 0) copies.set(offer, (copies.get(offer) ?? 0) + n);
      }
      return [...copies].map(([offer, qty]) => ({ offer, qty }));
    },
    /** Null if something in the plan was left out. */
    write(picks) {
      const x = m.task.cost.map(() => 0);
      const copies = new Map(picks.map(({ offer, qty }) => [offer, qty]));
      const subtotals = new Map();
      const priced = new Set();
      for (const { offer, price, pack } of parts) {
        if (!copies.has(offer) || priced.has(offer)) continue;
        priced.add(offer);
        subtotals.set(pack, (subtotals.get(pack) ?? 0) + price * copies.get(offer));
      }
      for (const { at, offer, pack, state } of parts) {
        const reaches = pack.columns.reach >= 0 && subtotals.get(pack) >= pack.left;
        if (!copies.has(offer) || state !== (reaches ? 'reach' : 'below')) continue;
        x[at] = copies.get(offer);
        copies.delete(offer);
        if (pack.columns[state] >= 0) x[pack.columns[state]] = 1;
      }
      if (copies.size) return null;
      for (const { own, direct, guest, host, proofs } of ruled) {
        const used = (list) => list.some((c) => x[c.at] > 0);
        if (used(host) || used(guest)) x[own] = 1;
        if (x[own] && used(direct)) return null;
        for (const { proof, least } of proofs) if (least.every(([list, n]) => list.reduce((sum, c) => sum + x[c.at], 0) >= n)) x[proof] = 1;
      }
      return x;
    },
  };
}
