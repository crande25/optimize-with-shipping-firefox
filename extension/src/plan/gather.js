/** Decides what to ask TCGplayer: at most about three requests per card in the cart. */
import { guessSellers, rankSellers } from '../core/candidates.js';
import { keyOf } from '../tcg/listing.js';
import { PAGE, listings, search } from '../tcg/market.js';
import { rateFinder } from './model.js';
import { demandOf, fits, isCard, isVersion } from './wants.js';

/** How often the list of interesting sellers is worked out again in any-set mode, before the last few. */
const ROUNDS = 3;
/** Requests kept back for sellers who only become part of the plan at the end. */
const RESERVE = 6;
/** Small carts need to hear from this many sellers as well. */
const SELLERS = 24;
/** Shipping of an average seller: about half of them charge nothing from $5 on, most others $1.49. */
const USUAL = { under: 149, over: 75 };

/**
 * Cards in the cart that may be Direct listings although their seller ships them. That matters once
 * other cards of this seller leave the cart (see core/direct.js), so it is worth asking about.
 */
function unclear({ items, seen }) {
  const copies = new Map();
  for (const i of items) if (!i.direct) copies.set(i.sellerKey, (copies.get(i.sellerKey) ?? 0) + i.quantity);
  // A single card that can ship with Direct does so. Two or more can hold each other back.
  return items.filter((i) => i.movable && !i.direct && copies.get(i.sellerKey) > 1 && !seen.has(keyOf(i)));
}

/**
 * Reads prices for all wanted cards into `want.offers`, and everything seen into `session.seen`.
 * What `session.read` already has for a card with the same settings isn't asked for again.
 * @param {{ onProgress: (p: object) => void, valueCards: () => Promise<{ worth: Map<string, number>, slack: number, sellers: Set<string> }> }} options
 *   `worth`: what one copy of each want costs in the best plan so far, shipping included.
 *   `slack`: how much cheaper another plan could be at best. `sellers`: who ships in this plan.
 */
export async function gather(session, { onProgress, valueCards }) {
  const { client, wants, seen, read, settings, country, signal } = session;
  const options = { country, signal };
  const learn = (want, offers) => {
    for (const offer of offers) {
      seen.set(keyOf(offer), offer);
      if (!fits(want, offer)) continue;
      want.offers.set(keyOf(offer), offer);
    }
    // A seller with too few copies may have more in another condition or language, dearer than those shown.
    const copies = new Map();
    for (const o of want.offers.values()) if (!o.eligible) copies.set(o.sellerKey, (copies.get(o.sellerKey) ?? 0) + o.stock);
    for (const [seller, n] of copies) if (n >= demandOf(want)) want.holders.delete(seller);
  };
  /** The same card can be wanted twice, for example once in a certain printing and once in any. */
  const share = (want, offers) => {
    for (const w of wants) if (w.group === want.group) learn(w, offers);
  };
  const readListings = async (want, product) => {
    const found = await listings(client, product, want.filter, options);
    want.floor = found.floor;
    want.holders = new Set(found.floor < Infinity ? found.holders : []);
    share(want, found.offers);
  };

  // What was read for another plan a moment ago.
  const idOf = (want) => JSON.stringify([want.id, want.filter, settings.direct]);
  const shelves = [...Map.groupBy(seen.values(), (o) => o.productId).values()];
  const todo = [];
  for (const want of wants) {
    const { offers, holders, floor, versions } = read.get(idOf(want)) ?? {};
    if (offers) {
      Object.assign(want, { offers: new Map(offers), holders: new Set(holders), floor, versions: new Map(versions) });
    } else {
      todo.push(want);
      learn(want, shelves.filter(([first]) => isCard(want, first)).flat());
    }
  }

  // 1. The cheapest listings of every card.
  let asked = 0; // requests spent on cards that can come from any set
  const readVersions = async (want, term, how) => {
    asked++;
    const found = await search(client, { productLineName: [want.game], ...term }, want.filter, { ...options, ...how });
    const mine = found.products.filter((p) => isVersion(want, p));
    for (const p of mine) want.versions.set(p.productId, p.floor);
    share(want, found.offers);
    return { all: found.total <= PAGE, crowded: mine.length < 0.8 * PAGE };
  };
  for (const [i, want] of todo.entries()) {
    onProgress({ phase: 'prices', done: i, total: todo.length, name: want.name });
    if (!want.anySet) {
      await readListings(want, want.product);
      continue;
    }
    const before = want.offers.size;
    const { all, crowded } = await readVersions(want, {}, { text: want.name });
    // Cards with similar names may have taken the place of the right ones.
    if (!all && crowded) await readVersions(want, {}, { text: want.name, bestFirst: true });
    if (!want.versions.size) await readVersions(want, { productName: [...new Set(want.items.map((x) => x.name))] });
    // Few printings show few sellers. The full list of the cheapest one makes up for that.
    if (want.offers.size - before >= 60) continue;
    asked++;
    const cheapest = [...want.offers.values()].filter((o) => !o.eligible).sort((a, b) => a.price - b.price)[0] ?? want.product;
    const { productId, name, setName } = cheapest;
    await readListings(want, { productId, productName: name ?? want.product.productName, setName });
    want.versions.set(productId, want.floor);
  }

  // 2. Everything TCGplayer Direct has. Any-set searches above already list it.
  if (settings.direct) {
    const groups = Map.groupBy(
      todo.filter((w) => !w.anySet),
      (w) => JSON.stringify(w.filter),
    );
    for (const group of groups.values()) {
      const ids = [...new Set(group.map((w) => w.product.productId))];
      for (let from = 0; from < ids.length; from += PAGE) {
        onProgress({ phase: 'direct', done: from, total: ids.length });
        const term = { productId: ids.slice(from, from + PAGE) };
        const found = await search(client, term, group[0].filter, { ...options, listing: { directListing: true } });
        for (const want of group) share(want, found.offers);
      }
    }
  }

  // 3. Sellers we don't know enough about but who could replace others. The solver tells what each
  //    card is worth at the moment, which shows who is interesting.
  const facts = async () => {
    const { worth, slack, sellers } = await valueCards();
    // Direct listings only count for sellers who have an ordinary one as well: without it, they
    // can't ship the cards themselves.
    const ships = new Set(wants.flatMap((w) => [...w.offers.values()].filter((o) => !o.eligible).map((o) => o.sellerKey)));
    const lines = wants.map((want) => {
      const prices = new Map();
      for (const o of want.offers.values()) {
        if (ships.has(o.sellerKey)) prices.set(o.sellerKey, Math.min(o.own, prices.get(o.sellerKey) ?? Infinity));
      }
      const holders = [...want.holders].filter((s) => !prices.has(s));
      return { want, worth: worth.get(want.id) ?? 0, demand: demandOf(want), floor: want.floor, holders: new Set(holders), prices };
    });
    return { lines, slack, sellers };
  };

  // Same set: one request shows what up to 50 chosen sellers want for a card.
  if (todo.some((w) => !w.anySet)) {
    for (let round = 0; round < 2; round++) {
      onProgress({ phase: 'compare' });
      const { lines, slack } = await facts();
      const ranked = rankSellers(lines, slack);
      const open = [];
      for (const { want, floor, worth } of lines) {
        if (want.anySet || !todo.includes(want)) continue;
        const own = round ? [] : unclear(session).filter((i) => want.items.includes(i)).map((i) => i.sellerKey);
        const others = floor < worth + slack ? ranked.filter((s) => want.holders.has(s) && !own.includes(s)) : [];
        if (own.length + others.length) open.push({ want, own, sellerKeys: [...own, ...others].slice(0, PAGE) });
      }
      if (!open.length) break;
      for (const [i, { want, own, sellerKeys }] of open.entries()) {
        onProgress({ phase: 'sellers', done: i, total: open.length, name: want.name });
        const filter = own.length ? { ...want.filter, sellers: 'any' } : want.filter;
        share(want, (await listings(client, want.product, filter, { ...options, sellerKeys })).offers);
        for (const s of sellerKeys) want.holders.delete(s);
      }
    }
  }

  // Any set: one request shows everything a seller has of the whole list.
  const free = todo.filter((w) => w.anySet);
  const known = new Set(); // sellers who have been asked
  // Three requests per different card, and for playsets more if needed, but never over three per
  // copy. Cards that need none this time leave some to the others.
  const copies = free.reduce((n, w) => n + demandOf(w), 0);
  const spare = todo.length < wants.length ? 2 * free.length : 0;
  const budget = Math.max(spare, 3 * free.length - asked, Math.min(SELLERS, 3 * copies - asked));
  const perRound = Math.ceil((budget - Math.min(RESERVE, budget / 4)) / ROUNDS);
  for (let round = 0, sent = 0; sent < budget; ) {
    onProgress({ phase: 'compare' });
    const { lines: all, sellers } = await facts();
    const lines = all.filter((l) => free.includes(l.want));
    const own = round ? [] : unclear(session).filter((i) => free.some((w) => w.items.includes(i))).map((i) => i.sellerKey);
    // What else the sellers of the plan have matters most, because it needs no further package.
    const chosen = [...sellers].filter((s) => !known.has(s));
    const rateOf = rateFinder(session, USUAL);
    const others = round >= ROUNDS && chosen.length ? [] : guessSellers(lines, known, (sellerKey) => rateOf({ sellerKey }));
    // Versions of which there can be more copies, by their price in relation to what the card is worth.
    const dear = new Map();
    for (const { want, worth } of lines) {
      for (const [id, floor] of want.versions) {
        if (floor < Infinity) dear.set(id, Math.min(dear.get(id) ?? Infinity, floor / Math.max(1, worth)));
      }
    }
    const versions = [...dear].sort((a, b) => a[1] - b[1]).map(([id]) => id);
    // For a few cards among many it is quicker to ask the other way round: one request per card
    // shows the three cheapest copies of every version at all sellers of the plan.
    const inPlan = chosen.filter((s) => !own.includes(s)).slice(0, PAGE);
    if (free.length < inPlan.length) {
      for (const [i, { want }] of lines.entries()) {
        const productId = versions.filter((id) => want.versions.has(id)).slice(0, PAGE);
        if (!productId.length || sent === budget) continue;
        onProgress({ phase: 'sellers', done: i, total: lines.length, name: want.name });
        sent++;
        share(want, (await search(client, { productId }, want.filter, { ...options, listing: { sellerKey: inPlan } })).offers);
      }
      for (const s of inPlan) known.add(s);
      continue;
    }
    // An answer shows 50 versions, cheap ones first. Asking for more than that would hide the dear cards,
    // so the question gets shorter the more of the cards a seller has.
    const versionsFor = (sellerKey) => {
      const has = lines.filter((l) => l.prices.has(sellerKey) || l.holders.has(sellerKey)).length / lines.length;
      return versions.slice(0, Math.ceil(PAGE / Math.max(0.1, has)));
    };
    const next = [...new Set([...own, ...(versions.length ? [...chosen, ...others] : [])])].slice(0, Math.min(perRound, budget - sent));
    if (!next.length) break;
    round++;
    for (const [i, sellerKey] of next.entries()) {
      onProgress({ phase: 'sellers', done: i, total: next.length });
      const mine = own.includes(sellerKey) ? free.flatMap((w) => w.items).filter((x) => x.sellerKey === sellerKey) : [];
      const term = { productId: [...new Set([...mine.map((x) => x.productId), ...versionsFor(sellerKey)])] };
      const filter = { sellers: mine.length ? 'any' : settings.sellers };
      sent++;
      const found = await search(client, term, filter, { ...options, listing: { sellerKey: [sellerKey] } });
      known.add(sellerKey);
      for (const want of free) {
        share(want, found.offers);
        want.holders.delete(sellerKey);
      }
    }
  }
  for (const want of wants) read.set(idOf(want), want);
}
