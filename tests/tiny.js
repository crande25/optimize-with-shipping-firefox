/**
 * Plans in tiny shops with many Direct sellers, compared with every possible way to buy the cards.
 * Every other shop sells few cards in several sets, half of these also in other languages, and the cart
 * holds versions of them with different rules, so that they compete for the same copies.
 * Usage: node tests/tiny.js [first seed] [last seed]
 */
import assert from 'node:assert/strict';
import { FakeTCG } from './fake-tcg.js';
import { eachSeed, rng } from './helpers.js';
import { Client } from '../extension/src/tcg/client.js';
import { readCart, reach } from '../extension/src/tcg/cart.js';
import { keyOf } from '../extension/src/tcg/listing.js';
import { adjust, optimize } from '../extension/src/optimize.js';
import { solve } from '../extension/src/highs.js';

/** A shop with a handful of listings per card, and a cart of random copies. */
function tinyShop(seed) {
  const r = rng(seed * 104729);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const shop = new FakeTCG({ seed, cards: int(2, 4), sellers: int(3, 6), stocked: 0.75, direct: 0.6, subscriber: r() < 0.15 });
  shop.products.forEach((p, i) => {
    const all = shop.listings.filter((l) => l.productId === p.productId);
    if (!all.length) return;
    const l = all[int(0, all.length - 1)];
    shop.put(l, Math.min(l.quantity, i ? int(1, 2) : int(1, 3)));
  });
  return { shop, rules: { anySet: false, condition: 0, languages: [], keep: {} } };
}

/** One or two cards in two sets, wanted several times: in a certain set or any, in a certain condition or worse, in one language or more. */
function mixedShop(seed) {
  const r = rng(seed * 15485863);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const foreign = seed % 4 === 1 ? 0.5 : 0;
  const cards = foreign ? 1 : int(1, 2);
  const shop = new FakeTCG({ seed, cards, sellers: cards > 1 || foreign ? 3 : int(3, 5), printings: 2, stocked: 0.8, direct: r() < 0.5 ? 0 : 0.6, foreign });
  for (const l of shop.listings) if (r() < 0.6) l.quantity = 1;
  const rows = [];
  for (let left = cards > 1 ? 3 : int(2, 3); left > 0 && rows.length < shop.listings.length; left--) {
    const rest = shop.listings.filter((l) => !rows.includes(l));
    rows.push(rest[int(0, rest.length - 1)]);
  }
  for (const l of rows) shop.put(l, Math.min(l.quantity, r() < 0.7 ? 1 : 2));
  const some = () => [...new Set(rows.filter(() => r() < 0.5).map((l) => l.sku))];
  const rules = { anySet: r() < 0.8, condition: [0, 2, 3, 5][int(0, 3)], languages: [], keep: { printing: some(), condition: some() } };
  if (foreign) Object.assign(rules.keep, { language: some() });
  if (foreign) rules.languages = ['English', 'Japanese', 'Chinese (S)'].filter(() => r() < 0.7);
  return { shop, rules };
}

/**
 * Whether the cart depends on which of two sellers gets TCGplayer's last copies. Then a seller
 * ships their cards although all of them could go with Direct, or would if the rows were swapped.
 */
function isRace(shop) {
  const withDirect = shop.shipsWithDirect();
  return shop.cart.some((x) => {
    const { seller } = x.listing;
    if (withDirect.has(x) || seller.consignment) return false;
    return shop.cart.filter((y) => y.listing.seller === seller).every((y) => y.listing.direct && y.quantity <= shop.inventory.get(y.listing.sku));
  });
}

/** The lowest score of any way to buy cards that follow the rules from these listings. */
function cheapest(shop, { direct, packageValue, anySet, condition, languages, keep }, listings = shop.listings) {
  const start = shop.cart;
  const nameOf = (l) => shop.products.find((p) => p.productId === l.productId).productName;
  const lines = start.map(({ listing: l, quantity }) => {
    const sameCard = anySet && !keep.printing?.includes(l.sku) ? (x) => nameOf(x) === nameOf(l) : (x) => x.productId === l.productId;
    const limit = keep.condition?.includes(l.sku) ? l.conditionId : Math.max(l.conditionId, condition);
    const spoken = keep.language?.includes(l.sku) ? [l.language] : [l.language, ...languages];
    return { quantity, list: listings.filter((x) => sameCard(x) && x.conditionId <= limit && spoken.includes(x.language)).sort((a, b) => a.price - b.price) };
  });
  let best = Infinity;
  const taken = new Map();
  const visit = (line, at, need, cost) => {
    if (cost >= best) return;
    if (line === lines.length) {
      shop.cart = [...taken].filter(([, quantity]) => quantity).map(([listing, quantity]) => ({ listing, quantity }));
      const { total, packages } = shop.total();
      const score = total + packages * packageValue;
      if (score < best && !isRace(shop) && (direct || !shop.shipsWithDirect().size)) best = score;
      return;
    }
    const { list } = lines[line];
    if (need === 0) return visit(line + 1, 0, lines[line + 1]?.quantity, cost);
    if (at === list.length) return;
    const l = list[at];
    const before = taken.get(l) ?? 0;
    for (let n = 0; n <= Math.min(need, l.quantity - before); n++) {
      taken.set(l, before + n);
      visit(line, at + 1, need - n, cost + n * l.price);
    }
    taken.set(l, before);
  };
  visit(0, 0, lines[0].quantity, 0);
  shop.cart = start;
  return best;
}

export async function check(seed) {
  const { shop, rules } = seed % 2 ? mixedShop(seed) : tinyShop(seed);
  if (!shop.cart.length) return 'empty';
  const settings = { ...rules, direct: seed % 4 > 0, packageValue: seed % 5 ? 0 : 60 };
  const client = new Client({ fetch: shop.fetch, gapMs: 0 });
  const start = shop.total();
  const cart = await readCart(client);
  assert.equal(cart.summary.total, start.total, 'price of the cart');
  const { session, result } = await optimize({ client, cart, settings, exact: solve, timeMs: 1500 });
  // With any set, answers show only three copies per version, so not every listing gets read.
  const best = cheapest(shop, settings, shop.listings.filter((l) => session.seen.has(keyOf({ sellerKey: l.seller.sellerKey, sku: l.sku }))));
  const missed = cheapest(shop, settings) < best;
  const allowed = settings.direct || !shop.shipsWithDirect().size;
  await reach(client, cart, result.target);
  assert.equal(shop.total().total, result.after.total, 'the shop charges what the plan says');
  if (best === Infinity) return 'impossible'; // no way without Direct, so it stays an option
  const score = (x) => x.total + x.packages.length * settings.packageValue;
  // The search alone can miss the best plan, but it mustn't claim anything that is wrong either.
  const { result: quick } = await adjust({ ...session, exact: null, plans: new Map() }, {}, { timeMs: 40 });
  for (const { after, gap, proven } of [result, quick]) {
    const plan = score(after);
    if (allowed) assert.ok(plan <= score(result.before), 'never worse than the cart');
    assert.ok(plan - gap <= best, `limit ${plan - gap} above ${best}`);
    if (proven) assert.ok(plan <= best, `plan ${plan}, possible ${best}`);
  }
  return !result.proven ? 'open' : missed ? 'missed' : 'proven';
}

await eachSeed(import.meta, check);
