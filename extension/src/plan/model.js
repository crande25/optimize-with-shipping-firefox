/** Turns the cart and the prices read so far into a problem for the solver. */
import { UNDECIDED } from '../core/direct.js';
import { keyOf, packageKey } from '../tcg/listing.js';
import { GUESS, THRESHOLD, costOf, knownRate } from '../tcg/shipping.js';
import { Sources } from './sources.js';
import { demandOf } from './wants.js';

/** Shipping rate per package: the official one if known, otherwise what the listings say, or else `other`. */
export function rateFinder({ seen, rates }, other = GUESS) {
  const shown = new Map();
  for (const o of seen.values()) {
    // Ordinary cards under $5 show the exact small-order rate, others only a minimum.
    const exact = !o.eligible && o.price < THRESHOLD;
    if (exact || !shown.has(o.sellerKey)) shown.set(o.sellerKey, o.rate);
  }
  return (x) => knownRate(rates, x) ?? shown.get(x.sellerKey) ?? other;
}

/**
 * What the cart and the market together say about each listing in the cart. Same shape as an Offer.
 * `rivals`: listings in the cart that ship with Direct while this one can't for lack of copies.
 * @returns {Map<string, import('../tcg/market.js').Offer & { rivals?: string[] }>}
 */
function cartListings({ items, seen }) {
  const list = new Map();
  for (const item of items) {
    const offer = seen.get(keyOf(item));
    const eligible = item.direct || Boolean(offer?.eligible);
    list.set(keyOf(item), {
      ...offer,
      ...item,
      eligible,
      price: item.direct || !eligible ? item.price : offer.price,
      own: item.direct ? item.own : item.price,
      stock: Math.max(offer?.stock ?? 0, item.available),
      limit: Math.max(eligible ? (offer?.limit ?? 0) : 0, item.direct ? item.quantity : 0),
    });
  }
  // Nothing but a lack of copies can keep these cards from shipping with Direct: other sellers got
  // TCGplayer's last ones. It can stay so, but only as long as those copies stay as well.
  const hosted = new Set(items.filter((i) => i.quantity > list.get(keyOf(i)).limit).map((i) => i.sellerKey));
  const winners = Map.groupBy(items.filter((i) => i.direct), (i) => i.sku);
  for (const item of items) {
    const listing = list.get(keyOf(item));
    const others = winners.get(item.sku) ?? [];
    if (item.direct || hosted.has(item.sellerKey) || others.reduce((n, i) => n - i.quantity, listing.limit) >= item.quantity) continue;
    listing.rivals = others.map(keyOf);
  }
  return list;
}

/**
 * One card to buy. `options`: listings that can fill the line, by key. `viaDirect`: whether they may
 * ship with Direct. `allowed`: all listings that fit. A line is for a `want`, or for an `item` that stays.
 * @typedef {{ id: string, demand: number, want?: object, item?: object, items: object[], allowed: object[],
 *   options: Map<string, { key: string, listing: object, viaDirect: boolean }> }} Line
 */

/**
 * The lines, and how many copies there are for them. This part is the same however sellers ship.
 *
 * Any copy in the cart can go to any line whose rules it fits, unless it has to stay, but only to
 * one: see sources.js. So the cart as it is always remains possible. TCGplayer's own stock for
 * Direct is counted the same way, per card, not per seller.
 *
 * @param {Set<string>} locks listings (see keyOf) that have to stay where they are
 */
export function linesOf(session, locks = new Set()) {
  const { items, wants, settings } = session;
  const inCart = cartListings(session);
  const stock = new Map(); // TCGplayer's own copies, by card
  for (const { sku, limit } of [...session.seen.values(), ...inCart.values()]) {
    if (limit > 0 && limit < Infinity) stock.set(sku, Math.max(limit, stock.get(sku) ?? 0));
  }
  const listed = new Sources(); // copies for sale, by listing
  const pooled = new Sources(); // TCGplayer's own copies, by card
  const listings = new Map(); // all that are an option, by key
  const ready = (item) => Math.min(item.quantity, item.available);

  // Cards that stay put. Ordinary ones fill their seller's package. Direct ones are lines that only
  // their own listing can fill, because what else is in the cart decides how they ship.
  const fixed = [];
  const hosted = new Set(); // sellers who ship themselves in every plan
  const lines = [];
  for (const item of items) {
    const key = keyOf(item);
    if (item.movable && !locks.has(key)) continue;
    const listing = inCart.get(key);
    if (item.quantity > listing.limit) hosted.add(item.sellerKey);
    if (!listing.eligible) {
      fixed.push(item);
      listed.take(key, item.quantity);
      continue;
    }
    const line = { id: `stays|${key}`, item, demand: item.quantity, items: [item], allowed: [], options: new Map([[key, { key, listing, viaDirect: true }]]) };
    lines.push(line);
    listings.set(key, listing);
    listed.grant(line, key, item.quantity);
    if (listing.limit < Infinity) pooled.claim(line, item.sku, stock.get(item.sku), item.direct ? item.quantity : 0);
  }

  // Cards that may move, with the listings that fit.
  const moving = [];
  for (const want of wants) {
    const demand = demandOf(want, locks);
    if (!demand) continue;
    const mine = want.items.filter((i) => !locks.has(keyOf(i)));
    const allowed = new Map(want.offers);
    // The cart knows its own prices best. The settings apply to it as well.
    if (settings.sellers === 'any') for (const item of want.items) allowed.set(keyOf(item), item);
    for (const [key, listing] of inCart) if (allowed.has(key)) allowed.set(key, listing);
    // For the same price at the same seller: the copy you have, then one in your language, then the better condition.
    const kept = new Set(mine.map(keyOf));
    const spoken = new Set(want.items.map((i) => i.language));
    const order = (a, b) =>
      a.price - b.price || kept.has(keyOf(b)) - kept.has(keyOf(a)) || spoken.has(b.language) - spoken.has(a.language) || a.conditionId - b.conditionId;
    moving.push({ id: want.id, want, demand, items: mine, allowed: [...allowed.values()].sort(order), options: new Map() });
  }
  lines.push(...moving);
  for (const line of moving) {
    for (const listing of line.allowed) {
      const key = keyOf(listing);
      const { sku, limit } = listing;
      const item = line.items.find((i) => keyOf(i) === key);
      if (!listed.claim(line, key, listing.stock, item ? ready(item) : 0)) continue;
      line.options.set(key, { key, listing, viaDirect: settings.direct });
      listings.set(key, listing);
      if (limit > 0 && limit < Infinity && !pooled.most(line, sku)) {
        const now = line.items.reduce((n, i) => n + (i.direct && i.sku === sku ? i.quantity : 0), 0);
        pooled.claim(line, sku, stock.get(sku), now);
      }
    }
  }

  // Without Direct its cards are only an option if their seller ships them, which takes a host.
  let tickets = findTickets(listed, listings);
  if (!settings.direct) {
    for (const line of moving) {
      for (const { key, listing } of line.options.values()) {
        if (!listing.eligible || hosted.has(listing.sellerKey) || tickets.has(listing.sellerKey)) continue;
        line.options.delete(key);
        listed.drop(line, key);
      }
    }
  }

  // Too few copies for sale that fit the settings: those in the cart stay an option as they are.
  const shares = listed.share();
  let short = false;
  for (const line of moving) {
    const got = shares.has(line) ? [...shares.get(line).values()] : [...line.options.keys()].map((key) => listed.most(line, key));
    let missing = got.reduce((n, copies) => n - copies, line.demand);
    if (missing <= 0) continue;
    short = true;
    const keep = (item, copies) => {
      const key = keyOf(item);
      const listing = inCart.get(key);
      listed.grant(line, key, listed.most(line, key) + copies);
      line.options.set(key, { key, listing, viaDirect: true });
      listings.set(key, listing);
      if (item.direct) pooled.grant(line, item.sku, item.quantity);
      missing -= copies;
    };
    for (const item of line.items) if (!line.options.has(keyOf(item)) && ready(item)) keep(item, ready(item));
    // Even with them too few. Copies that are sold out stay in the cart, but no more than necessary.
    for (const item of line.items) {
      const copies = Math.min(missing, item.quantity - ready(item));
      if (copies > 0) keep(item, copies);
    }
  }
  if (short) tickets = findTickets(listed, listings);
  return { lines, listed, pooled, listings, tickets, stock, hosted, fixed, rateOf: rateFinder(session), packageValue: settings.packageValue };
}

/**
 * What could make sellers of Direct listings ship them themselves: an ordinary card, or more copies
 * of a Direct listing than can ship with Direct. If several lines want that listing, every way to
 * share these copies counts.
 * @param {Sources} listed
 * @param {Map<string, import('../tcg/market.js').Offer>} listings by key
 * @returns {Map<string, import('../core/direct.js').Ticket[]>} by seller
 */
function findTickets(listed, listings) {
  const sellers = new Set([...listings.values()].filter((l) => l.eligible).map((l) => l.sellerKey));
  const tickets = new Map();
  for (const [key, { copies, takers }] of listed) {
    const { sellerKey, eligible, limit, rivals = [] } = listings.get(key);
    if (!sellers.has(sellerKey)) continue;
    const add = (parts) => {
      const here = parts.reduce((n, p) => n + (p.key === key ? p.copies : 0), 0);
      if (!here || here > copies) return;
      if (!tickets.has(sellerKey)) tickets.set(sellerKey, []);
      tickets.get(sellerKey).push({ parts });
    };
    const divide = (options, left, parts) => {
      if (!left) return add(parts);
      if (options.reduce((sum, o) => sum + o.most, 0) < left) return;
      const [{ most, ...part }, ...rest] = options;
      for (let n = Math.min(most, left); n >= 0; n--) divide(rest, left - n, n ? [...parts, { ...part, copies: n }] : parts);
    };
    const options = (k, way, lines) => [...lines].map(([line, most]) => ({ line: line.id, key: k, way, most }));
    const others = rivals.flatMap((k) => options(k, 'direct', listed.source(k)?.takers ?? []));
    divide([...options(key, eligible ? 'guest' : 'host', takers), ...others], limit + 1, []);
  }
  return tickets;
}

/**
 * The cart as lines, packages and offers, if some sellers ship as `choice` says.
 * @param {ReturnType<typeof linesOf>} cart
 * @param {import('../core/direct.js').Choice} choice
 * @returns {import('../core/direct.js').Mixed | null} null if it can't be
 */
export function buildProblem(cart, choice = UNDECIDED) {
  const { listed, pooled, listings, tickets, rateOf, packageValue } = cart;
  const packages = [];
  const at = new Map();
  const open = ({ sellerKey, sellerId }, direct) => {
    const key = packageKey({ direct, sellerKey });
    if (!at.has(key)) {
      const { under, over, threshold } = rateOf({ direct, sellerKey, sellerId });
      at.set(key, packages.length);
      packages.push({ under, over, threshold, base: 0, key });
    }
    return at.get(key);
  };
  for (const item of cart.fixed) packages[open(item, false)].base += item.price * item.quantity;

  // What the tickets put into the plan. Two of them can count on the same copies.
  const certain = new Map();
  for (const part of [...choice.own.values()].flatMap((ticket) => ticket?.parts ?? [])) {
    const id = [part.line, part.key, part.way].join(' ');
    if (!(certain.get(id)?.copies >= part.copies)) certain.set(id, part);
  }
  const spent = []; // copies of a source that are certain to go to a line
  for (const { line: id, key, way, copies } of certain.values()) {
    const line = cart.lines.find((l) => l.id === id);
    const { sku, limit } = listings.get(key);
    spent.push([line, key, copies]);
    if (way === 'direct' && limit < Infinity) spent.push([line, sku, copies]);
  }
  const gone = (source, line) => spent.reduce((n, [l, s, copies]) => n + (s === source && (!line || l === line) ? copies : 0), 0);
  if (spent.some(([, source]) => gone(source) > (listed.source(source) ?? pooled.source(source)).copies)) return null;
  const promised = listed.promise(spent.filter(([, source]) => listed.source(source)));
  const promisedPool = pooled.promise(spent.filter(([, source]) => pooled.source(source)));

  const alone = new Set([...cart.hosted, ...choice.own.keys()]); // sellers who ship themselves
  const lines = [];
  const offers = [];
  const set = [];
  const uses = new Map(); // offers by source
  for (const wish of cart.lines) {
    const mine = [...certain.values()].filter((part) => part.line === wish.id);
    const demand = mine.reduce((n, { copies }) => n - copies, wish.demand);
    if (demand < 0) return null;
    if (demand) lines.push({ id: wish.id, demand });
    for (const { key, listing, viaDirect } of wish.options.values()) {
      const { sellerKey: seller, eligible, sku, limit, rivals } = listing;
      const offer = { line: lines.length - 1, wish, listing, key, seller, card: sku, listed: listing.price, limit, rivals };
      const ways = [];
      if (eligible && viaDirect && !alone.has(seller) && limit > 0) ways.push('direct');
      if (!choice.direct.has(seller) && (!eligible || alone.has(seller) || tickets.has(seller))) ways.push(eligible ? 'guest' : 'host');
      const here = mine.filter((part) => part.key === key);
      if (here.some((part) => !ways.includes(part.way))) return null;
      const cap = Math.min(demand, listed.most(wish, key) - gone(key, wish));
      const sure = Math.min(demand, promised(wish, key) - gone(key, wish));
      for (const way of ways) {
        const direct = way === 'direct';
        const own = { ...offer, way, price: direct ? listing.price : listing.own, pkg: open(listing, direct) };
        for (const { copies } of here.filter((part) => part.way === way)) {
          set.push({ ...own, quantity: copies });
          packages[own.pkg].base += own.price * copies;
        }
        if (cap <= 0) continue;
        const sources = direct && limit < Infinity ? [key, sku] : [key];
        for (const source of sources) uses.set(source, [...(uses.get(source) ?? []), offers.length]);
        const left = direct ? limit - gone(key, wish) : Infinity;
        const pool = sources.length > 1 && { pool: sku, poolCap: pooled.most(wish, sku) - gone(sku, wish), poolSure: promisedPool(wish, sku) - gone(sku, wish) };
        offers.push({ ...own, cap: Math.min(cap, left), sure: Math.min(sure, left), ...pool });
      }
    }
  }
  const limits = [];
  for (const [source, copies] of [...listed.limits(), ...pooled.limits()]) {
    if (uses.has(source)) limits.push({ offers: uses.get(source), most: copies - gone(source) });
  }
  const occupied = packages.filter((p) => p.base > 0);
  return {
    lines,
    packages,
    offers,
    limits,
    packagePenalty: packageValue,
    hosted: new Set([...cart.hosted, ...[...choice.own].filter(([, ticket]) => ticket).map(([seller]) => seller)]),
    tickets,
    stock: cart.stock,
    set,
    fixed: occupied.reduce((sum, p) => sum + p.base + packageValue, 0),
  };
}

/**
 * The cart as it is, as a plan. `allowed` tells if it can be delivered and the settings permit it.
 * @returns {{ picks: object[], score: number, allowed: boolean }}
 */
export function currentPlan(session, locks = new Set()) {
  const { items, wants, settings } = session;
  const inCart = cartListings(session);
  const { total, packages } = costOf(items, rateFinder(session));
  const picks = [];
  let allowed = true;
  for (const item of items) {
    const key = keyOf(item);
    const listing = inCart.get(key);
    const want = item.movable && !locks.has(key) ? wants.find((w) => w.items.includes(item)) : null;
    if (want) allowed &&= item.available >= item.quantity && (settings.direct || !item.direct) && (settings.sellers === 'any' || want.offers.has(key));
    // Ordinary cards that stay put are in every plan anyway.
    if (!want && !listing.eligible) continue;
    const way = item.direct ? 'direct' : listing.eligible ? 'guest' : 'host';
    picks.push({ wish: want ? { want } : { item }, listing, key, way, price: item.price, quantity: item.quantity });
  }
  return { picks, score: total + settings.packageValue * packages.length, allowed };
}
