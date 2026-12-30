/** From a cart to a plan: reads prices, solves, and checks the shipping rates of the result. */
import { copiesOf, solveDirect } from './core/direct.js';
import { finishInSlices } from './core/solver.js';
import { describe } from './plan/describe.js';
import { gather } from './plan/gather.js';
import { buildProblem, currentPlan, linesOf, rateFinder } from './plan/model.js';
import { learnStock, withStock } from './plan/stock.js';
import { makeWants } from './plan/wants.js';
import { keyOf, packageKey } from './tcg/listing.js';
import { shippingRates } from './tcg/shipping.js';

export const DEFAULTS = {
  /** Other printings of the same card are fine, for games where they can be told: see plan/wants.js. */
  anySet: false,
  /** Worst acceptable condition as TCGplayer's number, 0 = same as in the cart or better. */
  condition: 0,
  /** Languages a card may change to (see LANGUAGES in tcg/listing.js). For one plan only: the panel never stores them. */
  languages: [],
  /** Cards that keep their printing, condition or language whatever the settings above allow: see Keep in plan/wants.js. */
  keep: { printing: [], condition: [], language: [] },
  /** Who may sell: 'any', 'established' (see isEstablished) or 'verified' by TCGplayer. */
  sellers: 'any',
  /** Allow cards shipped by TCGplayer Direct. */
  direct: true,
  /** What one package less is worth to you, in cents. */
  packageValue: 0,
};

/** How much longer than agreed an answer of the exact solver may take: it could be busy for another tab. */
const PATIENCE = 5000;

/** Lets the page breathe between slices of work, also in a background tab. */
const pause = () =>
  new Promise((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      done();
    };
    port2.postMessage(0);
  });

/**
 * Reads prices and finds the best plan.
 * @param {{ client: import('./tcg/client.js').Client, cart: import('./tcg/cart.js').Cart, settings: Partial<typeof DEFAULTS>,
 *   exact?: Exact, earlier?: object, stock?: import('./plan/stock.js').Stock, signal?: AbortSignal, onProgress?: (progress: object) => void, timeMs?: number }} options
 *   `exact`: finds out whether there is a cheaper plan than the quick search has found.
 *   `earlier`: the session of the plan before this one. Its prices are used again while they are fresh,
 *   and if it was made for the very same `cart`, cards with the same settings aren't looked up again.
 *   `stock`: what earlier carts have shown. New findings are added.
 * @returns {Promise<{ session: object, result: ReturnType<typeof describe> }>}
 *
 * @typedef {typeof import('./highs.js').solve} Exact
 */
export async function optimize({ client, cart, settings, exact, earlier, stock = new Map(), signal, onProgress = () => {}, timeMs = 10_000 }) {
  const fresh = earlier?.country === cart.country && client.now() - earlier.at < client.cacheMs ? earlier : null;
  const session = {
    client,
    exact,
    signal,
    settings: { ...DEFAULTS, ...settings },
    country: cart.country,
    items: cart.items,
    wants: [],
    /** When the oldest prices were read. */
    at: fresh?.at ?? client.now(),
    /** Every listing read so far, by keyOf(), whether it fits the settings or not. */
    seen: new Map(fresh?.seen),
    /** Finished lookups for this cart, see gather(). */
    read: new Map(fresh?.items === cart.items ? fresh.read : []),
    /** Official shipping rates by seller number. */
    rates: new Map([...(fresh?.rates ?? []), ...cart.rates]),
    stock,
    /** Plans so far, by the cards that had to stay, latest last. The next one is mostly similar and never worse. */
    plans: earlierPlans(fresh),
  };
  return plan(session, new Set(), onProgress, timeMs);
}

/**
 * Plans once more after a choice for single cards, using the prices already read. Only cards that
 * may now change more or less than before are looked up. The session given stays as it is.
 * @param {{ locks?: Set<string>, keep?: import('./plan/wants.js').Keep }} choice
 *   `locks`: listings (see keyOf) that stay where they are. `keep`: as in the settings.
 * @returns {ReturnType<typeof optimize>}
 */
export function adjust(session, { locks = new Set(), keep = session.settings.keep }, { signal, onProgress = () => {}, timeMs = 5000 } = {}) {
  const { settings, seen, read, rates } = session;
  const next = { ...session, signal, settings: { ...settings, keep }, seen: new Map(seen), read: new Map(read), rates: new Map(rates), plans: earlierPlans(session) };
  return plan(next, locks, onProgress, timeMs);
}

const earlierPlans = (session) => new Map([...(session?.plans ?? [])].map(([id, plan]) => [`earlier ${id}`, plan]));

/** Reads what isn't known yet and finds the best plan. */
async function plan(session, locks, onProgress, timeMs) {
  session.wants = makeWants(session.items, session.settings);
  const valueCards = async () => {
    const { worth, score, bound, picks } = await findPlan(session, locks, { timeMs: 350, once: true });
    const sellers = new Set(picks.filter((p) => p.way !== 'direct').map((p) => p.listing.sellerKey));
    return { worth, slack: score - bound, sellers };
  };
  await gather(session, { onProgress, valueCards });
  return { session, result: await settle(session, locks, onProgress, timeMs) };
}

/** Corrects the listings where the cart shows that the search is wrong about Direct. */
function checkStock({ items, seen, wants, stock }) {
  learnStock(stock, items, seen);
  for (const offers of [seen, ...wants.map((w) => w.offers)]) {
    for (const [key, offer] of offers) offers.set(key, withStock(offer, stock));
  }
}

/**
 * Asks the exact solver. Null if it fails or doesn't answer: the plan then comes from the search
 * alone, which is hardly ever much dearer.
 */
async function ask(exact, job, signal) {
  try {
    return await new Promise((done, failed) => {
      const end = AbortSignal.any([AbortSignal.timeout(job.timeMs + PATIENCE), ...(signal ? [signal] : [])]);
      end.addEventListener('abort', () => failed(end.reason));
      exact(job).then(done, failed);
    });
  } catch (error) {
    signal?.throwIfAborted();
    console.warn('Optimize TCGPlayer shipping: no answer from the exact solver.', error);
    return null;
  }
}

/** An earlier plan plus the copies that have to stay now, as far as it doesn't hold them anyway. */
function holding(plan, staying) {
  const held = (key) => plan.reduce((n, copy) => n + (copy.key === key ? copy.quantity : 0), 0);
  const missing = staying.map((i) => ({ ...i, key: keyOf(i), way: i.direct ? 'direct' : 'guest', quantity: i.quantity - held(keyOf(i)) }));
  return [...plan, ...missing.filter((copy) => copy.quantity > 0)];
}

/** The best plan with the prices and shipping rates known so far. Falls back to the cart as it is. */
async function findPlan(session, locks, { exact, ...options }) {
  const { items, plans } = session;
  const id = [...locks].sort().join();
  const staying = items.filter((i) => locks.has(keyOf(i)));
  const known = [...plans.values()].map((plan) => holding(plan, staying));
  checkStock(session);
  const now = currentPlan(session, locks);
  const cart = linesOf(session, locks);
  const run = solveDirect((choice) => buildProblem(cart, choice), {
    limit: now.allowed ? now.score : Infinity,
    starts: [items, ...known.slice(-1)].map((list) => list.map(packageKey)),
    plans: now.allowed ? [...known, now.picks] : known,
    exact: exact && ((job) => ask(exact, job, session.signal)),
    ...options,
  });
  const { problem, picks, ...found } = await finishInSlices(run, { pause, signal: session.signal });
  if (!picks) return { ...found, picks: now.picks, score: now.score, bound: Math.min(now.score, found.bound) };
  const all = copiesOf(problem, picks);
  plans.delete(id);
  plans.set(id, all.map(({ key, way, seller, quantity }) => ({ key, way, quantity, sellerKey: seller, direct: way === 'direct' })));
  return { ...found, picks: all };
}

/** Finds a plan, checks the official shipping rates of its sellers, and repeats if one differs. */
async function settle(session, locks, onProgress, timeMs) {
  for (let round = 0; ; round++) {
    onProgress({ phase: 'solve' });
    const plan = await findPlan(session, locks, { timeMs, exact: session.exact });
    const guessed = new Map();
    const rateOf = rateFinder(session);
    for (const { listing, way } of plan.picks) {
      const { sellerId, sellerKey } = listing;
      if (way !== 'direct' && !session.rates.has(sellerId)) guessed.set(sellerId, rateOf({ sellerId, sellerKey }));
    }
    if (guessed.size) {
      onProgress({ phase: 'shipping' });
      const ask = new Map([...guessed.keys()].map((id) => [id, 1])); // single cards are the smallest class
      const { country, signal } = session;
      for (const [id, rate] of await shippingRates(session.client, ask, { country, signal })) session.rates.set(id, rate);
    }
    const same = [...guessed].every(([id, g]) => {
      const r = session.rates.get(id) ?? g;
      return r.under === g.under && r.over === g.over && r.threshold === g.threshold;
    });
    if (same || round === 3) return describe(session, plan, locks);
  }
}
