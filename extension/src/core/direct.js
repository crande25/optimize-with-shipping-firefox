/**
 * TCGplayer Direct, and the rule that decides which cards ship with it.
 *
 * Direct cards of all sellers go into one shared package, but only while everything the cart holds
 * from their seller can ship with Direct. A single card that can't sends all cards of that seller
 * into the seller's own package, at the seller's own price, which may be below Direct's $0.40
 * minimum. Such a card is called a "host" here, and the Direct cards that travel with it "guests":
 *  - an ordinary listing is a host,
 *  - and so is a Direct listing if TCGplayer's own stock can't cover all copies of it. That stock is
 *    counted per card and goes to the cheapest listing first.
 *
 * The search in solver.js doesn't know this rule. It is offered every Direct listing both ways and
 * may mix them. When an answer breaks the rule for some seller, the problem is split into the ways
 * this seller could ship, and each of them is searched. The exact solver knows the rule, apart from
 * who gets TCGplayer's last copies, so its answer hardly ever has to be split.
 */
import { program, reduce } from './exact.js';
import { inStock, scoreOf } from './problem.js';
import { shareOut } from './share.js';
import { solveSteps } from './solver.js';

const EPS = 1e-6;

/**
 * @typedef {{ parts: { line: string, key: string, way: string, copies: number }[] }} Ticket
 *   Copies of a listing that are in the plan for certain and make their seller ship themselves. If
 *   they do so because others got TCGplayer's last copies, those are among the `parts`, with Direct.
 * @typedef {{ direct: Set<string>, own: Map<string, Ticket | null> }} Choice
 *   `direct`: sellers whose cards may only ship with Direct. `own`: sellers who ship themselves,
 *   with the ticket that makes sure of it, or null if the solver has to find a host.
 * @typedef {import('./problem.js').Problem & { hosted: Set<string>, tickets: Map<string, Ticket[]>,
 *   stock: Map<number, number>, set: object[], fixed: number }} Mixed
 *   `hosted`: sellers who ship themselves in every plan. `tickets`: what else could make a seller do
 *   so, by seller. `stock`: TCGplayer's own copies, by card. `set`: offers with a `quantity`
 *   that the choice puts into every plan. `fixed`: what every plan costs on top of the solver's
 *   score. Lines have an `id`, packages a `key`, and offers `{ seller, key, card, listed, way,
 *   limit, rivals, sure, poolSure }`: `way` is 'direct', 'guest' or 'host', `listed` the price with
 *   Direct, `limit` how many copies of this listing could ship with Direct, `rivals` the keys of
 *   listings whose copies count towards that limit, because the cart shows that they come first.
 *   `sure` and `poolSure` are what `cap` and `poolCap` come down to if other lines want the same copies.
 */

/** @type {Choice} */
export const UNDECIDED = { direct: new Set(), own: new Map() };

/** The sellers TCGplayer would let ship their cards themselves if the cart held these picks. */
function selfShipping(problem, picks) {
  const own = new Set(problem.hosted);
  const rows = new Map();
  const add = (o, copies) => {
    if (o.way === 'host') own.add(o.seller);
    else rows.set(o.key, { ...o, copies: (rows.get(o.key)?.copies ?? 0) + copies });
  };
  for (const o of problem.set) add(o, o.quantity);
  for (const { offer, qty } of picks) add(problem.offers[offer], qty);
  const waiting = [...rows.values()].filter((o) => !own.has(o.seller) && o.limit < Infinity);
  const ahead = ({ rivals = [] }) => waiting.reduce((n, o) => n + (rivals.includes(o.key) ? o.copies : 0), 0);
  const left = new Map(problem.stock);
  const prices = [...Map.groupBy(waiting, (o) => o.listed)].sort((a, b) => a[0] - b[0]);
  for (const [, list] of prices) {
    // Among equal prices nobody knows who comes first, unless the cart shows it. So each is judged as if it did.
    const served = list.filter((o) => o.copies <= Math.min(o.limit - ahead(o), left.get(o.card)));
    for (const o of list) if (!served.includes(o)) own.add(o.seller);
    for (const o of served) left.set(o.card, left.get(o.card) - o.copies);
  }
  return own;
}

/** Sellers whose cards don't follow the rule in this plan, most money first. */
function breaches(problem, picks) {
  const own = selfShipping(problem, picks);
  const sellers = new Map();
  for (const { offer, qty } of picks) {
    const { seller, way, price } = problem.offers[offer];
    const host = own.has(seller);
    if (way !== (host ? 'direct' : 'guest')) continue;
    if (!sellers.has(seller)) sellers.set(seller, { seller, host, money: 0 });
    sellers.get(seller).money += price * qty;
  }
  return [...sellers.values()].sort((a, b) => b.money - a.money);
}

/** What TCGplayer would make of such a plan, or null if that doesn't work out either. */
function repair(problem, picks, broken) {
  const way = new Map(broken.map((s) => [s.seller, s.host ? 'guest' : 'direct']));
  const id = (o, w) => `${o.line} ${w} ${o.key}`;
  const index = new Map(problem.offers.map((o, i) => [id(o, o.way), i]));
  const copies = new Map();
  for (const { offer, qty } of picks) {
    const o = problem.offers[offer];
    const to = index.get(id(o, o.way === 'host' ? 'host' : (way.get(o.seller) ?? o.way)));
    if (to === undefined) return null;
    copies.set(to, (copies.get(to) ?? 0) + qty);
  }
  const repaired = [...copies].map(([offer, qty]) => ({ offer, qty }));
  return inStock(problem, repaired) && !breaches(problem, repaired).length ? repaired : null;
}

/**
 * The ways a seller could ship, as far as that is still open. A seller could also become a host
 * because a cheaper listing gets TCGplayer's last copies. No plan should count on losing that race
 * if it hasn't been lost already, so it isn't among them.
 */
function split({ direct, own }, problem, { seller, host }) {
  if (direct.has(seller)) return [];
  const ship = (ticket) => ({ direct, own: new Map([...own, [seller, ticket]]) });
  const ways = host ? [ship(null)] : (problem.tickets.get(seller) ?? []).map(ship);
  if (!own.has(seller)) ways.push({ direct: new Set([...direct, seller]), own });
  return ways;
}

/** A plan in a form that also fits similar problems: which copies come from where. */
export const copiesOf = (problem, picks) => [...problem.set, ...picks.map(({ offer, qty }) => ({ ...problem.offers[offer], quantity: qty }))];

/** Picks for those of the plans, made for similar problems, that are possible here. Copies nobody wants here are left out. */
function adopt(problem, plans) {
  const { lines, offers } = problem;
  const byListing = Map.groupBy(offers.keys(), (i) => `${offers[i].way} ${offers[i].key}`);
  const needs = new Map(lines.map((l, i) => [i, l.demand]));
  const possible = [];
  for (const plan of plans) {
    const sources = new Map();
    for (const { key, way, quantity } of plan) {
      const id = `${way} ${key}`;
      if (!byListing.has(id)) continue;
      const takers = new Map(byListing.get(id).map((i) => [offers[i].line, offers[i].cap]));
      sources.set(id, { copies: quantity + (sources.get(id)?.copies ?? 0), takers });
    }
    const got = [...shareOut(needs, sources)];
    if (got.some(([line, copies]) => [...copies.values()].reduce((n, c) => n - c, lines[line].demand))) continue;
    const picks = got.flatMap(([line, copies]) => [...copies].filter(([, qty]) => qty).map(([id, qty]) => ({ offer: byListing.get(id).find((i) => offers[i].line === line), qty })));
    if (inStock(problem, picks) && !breaches(problem, picks).length) possible.push(picks);
  }
  return possible;
}

/** The same problem for the search, which would sell copies twice if several lines want them. */
const withoutLimits = (problem) =>
  problem.limits?.length ? { ...problem, limits: [], offers: problem.offers.map((o) => ({ ...o, cap: o.sure, poolCap: o.poolSure })) } : problem;

/** The packages these picks come in, by key. */
const packagesOf = (problem, picks) => [...new Set(picks.map(({ offer }) => problem.packages[problem.offers[offer].pkg].key))];

/**
 * Finds the cheapest plan that follows the rule: a quick search first, then the exact solver, which
 * starts from its result.
 * @param {(choice: Choice) => Mixed | null} build the problem for a choice, null if it can't work
 * @param {{ exact?: ((job: object) => any) | null, limit?: number, starts?: string[][], plans?: { key: string, way: string, quantity: number }[][],
 *   timeMs?: number, searchMs?: number, once?: boolean, now?: () => number }} [options]
 *   `exact`: solve() in ../highs.js, or null instead of an answer if it failed. Without an exact
 *   solver the search takes all the time and rarely proves anything. `once`: end after one search.
 *   `limit`: only plans with a lower score count. `starts`: packages of good first guesses, by key.
 *   `plans`: earlier plans. The result is never worse than one of them that is still possible.
 *   `searchMs`: how long the search may take if the exact solver comes after it.
 * @returns {Generator<any, { problem: Mixed | null, picks: { offer: number, qty: number }[] | null,
 *   score: number, bound: number, proven: boolean, worth: Map<string, number> }>}
 *   `picks` is null if nothing beats `limit`. Scores include `fixed`. `bound`: no plan scores less.
 *   `worth`: value of one copy of each line.
 */
export function* solveDirect(build, { exact = null, limit = Infinity, starts = [], plans = [], timeMs = 5000, searchMs = 1000, once = false, now = () => performance.now() } = {}) {
  const began = now();
  const spent = () => now() - began;
  const best = { problem: null, picks: null, score: limit };
  const hopeless = (bound) => bound === Infinity || bound > best.score - 1 + EPS;
  const valuesOf = (problem, worth) => problem.lines.map((l) => worth?.get(l.id) ?? 0);
  /** What a plan for this problem scores at least, Infinity if there is none. */
  const least = (problem, worth) => reduce(problem, valuesOf(problem, worth)).limit + problem.fixed;
  let home = null; // the part the best plan comes from
  /** Notes a plan if it is the best so far. */
  const keep = (problem, picks, node) => {
    const score = picks ? scoreOf(problem, picks) + problem.fixed : Infinity;
    if (score > best.score - EPS) return;
    Object.assign(best, { problem, picks, score });
    home = node;
  };

  /** One go at a part: the search, or the exact solver. Returns picks, or null, and what the part scores at least. */
  function* search(problem, node, until) {
    const share = node.worth ? Math.max(until * 0.05, Math.min(until - spent(), until * 0.2)) : until * (exact ? 1 : 0.6);
    const simple = withoutLimits(problem);
    if (simple !== problem && least(simple) === Infinity) {
      node.stuck = true;
      return { picks: null, bound: least(problem, node.worth) };
    }
    const { picks, worth } = yield* solveSteps(simple, {
      timeMs: share,
      seed: ++node.tries,
      start: node.starts.map((keys) => [...new Set(keys)].map((key) => problem.packages.findIndex((p) => p.key === key)).filter((g) => g >= 0)),
      limit: best.score - problem.fixed,
      worth: node.worth && valuesOf(problem, node.worth),
      stop: answered,
      now,
    });
    node.worth = new Map([...(node.worth ?? []), ...problem.lines.map((l, i) => [l.id, worth[i]])]);
    if (picks) node.starts = [packagesOf(problem, picks)];
    return { picks, bound: least(problem, node.worth) };
  }
  let answer; // of the exact solver, undefined while there is none
  let failed = false;
  const answered = () => answer !== undefined;
  function* prove(problem, node, until) {
    const cutoff = best.score - problem.fixed;
    const known = best.picks ? [copiesOf(best.problem, best.picks), ...plans] : plans;
    const start = adopt(problem, known).find((picks) => scoreOf(problem, picks) < cutoff + EPS);
    const rest = reduce(problem, valuesOf(problem, node.worth), cutoff, start);
    const { task, read, write } = program(rest, problem);
    const job = { task, start: start ? write(start) : null, timeMs: Math.round(Math.max(100, until - spent())) };
    const asked = Promise.resolve(exact(job)).then((a) => (answer = a));
    asked.catch(() => {}); // whoever waits for it below gets the error
    // Meanwhile the search goes on. With very many cards time runs out before the exact solver is
    // done, and either of them may have found the better plan by then.
    yield* explore(search, until, true);
    if (!answered()) yield asked;
    const { x, bound, proven } = answer ?? {};
    failed ||= !answer;
    answer = undefined;
    return { picks: x ? read(x) : null, bound: proven && !x ? Infinity : Math.max(rest.limit, bound ?? 0) + problem.fixed };
  }

  /**
   * Has a go at the whole problem and, where an answer breaks the rule for some seller, at every way
   * this seller could ship, as long as a better plan is possible. Returns what every plan scores at
   * least. `again`: a search can get stuck, so time that is left over goes into the same parts once more.
   */
  function* explore(go, until, again = false) {
    const open = [root];
    const unsure = []; // parts whose best plan isn't known for certain
    const next = () => {
      open.sort((a, b) => b.bound - a.bound);
      if (open.length || !again || spent() > until * 0.95 || answered()) return open.pop();
      unsure.sort((a, b) => (a === home) - (b === home) || b.bound - a.bound);
      const at = unsure.findLastIndex((node) => !node.stuck);
      return at < 0 ? undefined : unsure.splice(at, 1)[0];
    };
    for (let node = next(); node; node = next()) {
      yield; // whatever happens below: the page gets a break, and an answer can come in
      if (hopeless(node.bound)) continue;
      if (answered() || (spent() >= until && best.score < Infinity)) {
        unsure.push(node);
        continue;
      }
      const problem = build(node.choice);
      const { picks, bound } = yield* go(problem, node, until);
      node.bound = Math.max(node.bound, bound);
      const broken = picks ? breaches(problem, picks) : [];
      if (picks) keep(problem, broken.length ? repair(problem, picks, broken) : picks, node);
      const ways = broken.length ? split(node.choice, problem, broken[0]) : [];
      if (!ways.length) unsure.push(node); // if the rule is broken: two sellers after the same stock, very rare
      for (const choice of ways) {
        const part = build(choice);
        const low = part ? Math.max(node.bound, least(part, node.worth)) : Infinity;
        if (!hopeless(low)) open.push({ choice, bound: low, worth: node.worth, starts: node.starts, tries: 0 });
        yield;
      }
    }
    return Math.min(Infinity, ...unsure.map((n) => n.bound));
  }

  const whole = build(UNDECIDED);
  const root = { choice: UNDECIDED, bound: least(whole, null), worth: null, starts, tries: 0 };
  for (const picks of adopt(whole, plans)) keep(whole, picks, root);
  if (best.picks) root.starts = [packagesOf(whole, best.picks), ...starts];

  /** Raises what every plan scores at least, until there can't be a better one. */
  function* raise(go, until, again) {
    if (!hopeless(root.bound)) root.bound = Math.max(root.bound, yield* explore(go, until, again));
  }
  yield* raise(search, exact ? Math.min(searchMs, timeMs * 0.3) : timeMs, !exact && !once);
  if (exact) yield* raise(prove, timeMs);
  if (failed) yield* raise(search, timeMs, true);
  const proven = hopeless(root.bound);
  return { ...best, bound: proven ? best.score : Math.max(0, Math.ceil(root.bound - EPS)), proven, worth: (home ?? root).worth ?? new Map() };
}
