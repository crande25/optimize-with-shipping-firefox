/**
 * Random shops, carts, settings, languages, rules for single cards, locks and failures, run through the
 * whole flow. After every step no card may be missing or in a state its rules don't allow, every total has
 * to be what the shop charges, and undo has to lead back.
 * A plan must not get dearer when the settings before allowed less. Where the search is wrong about
 * Direct, planning again and again has to come to an end. What the plan says about free shipping is
 * tried out with one more card.
 * Usage: node tests/fuzz.js [first seed] [last seed]
 */
import assert from 'node:assert/strict';
import { FakeTCG } from './fake-tcg.js';
import { allServed, eachSeed, rng } from './helpers.js';
import { Client } from '../extension/src/tcg/client.js';
import { CartFull, reach, readCart } from '../extension/src/tcg/cart.js';
import { keyOf } from '../extension/src/tcg/listing.js';
import { adjust, optimize } from '../extension/src/optimize.js';
import { solve } from '../extension/src/highs.js';
import { learnStock, recall } from '../extension/src/plan/stock.js';
import { keepAfter } from '../extension/src/plan/wants.js';

const change = (path) => /\/item\//.test(path);

export async function run(seed, { timeMs = 250 } = {}) {
  const r = rng(seed * 7919);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const pick = (list) => list[Math.floor(r() * list.length)];
  const l = rng(seed * 86028121); // for languages, so that everything else stays the same for a seed
  const shop = new FakeTCG({
    seed,
    cards: int(1, 14),
    sellers: int(4, 160),
    printings: r() < 0.5 ? 1 : int(2, 4),
    direct: pick([0, 0.1, 0.3, 0.6]),
    subscriber: r() < 0.1,
    foils: r() < 0.4 ? 0.4 : 0,
    foreign: r() < 0.3 || l() < 0.3 ? 0.4 : 0,
    notes: r() < 0.5,
  });

  // Sometimes the search has old numbers for what Direct has in stock.
  if (r() < 0.25) {
    for (const [sku, copies] of shop.inventory) {
      if (r() < 0.5) continue;
      shop.outdated.set(sku, r() < 0.6 ? 0 : copies);
      if (shop.outdated.get(sku)) shop.inventory.set(sku, int(0, copies - 1));
    }
  }

  // --- A cart, with playsets, cards from two sellers at once, and things that can't move.
  const inCart = new Set();
  for (const p of shop.products.filter((x) => x.setName === 'Set 1' || r() < 0.2)) {
    for (let k = r() < 0.15 ? 2 : 1; k > 0; k--) {
      const all = shop.listings.filter((l) => l.productId === p.productId && !inCart.has(l)).sort((a, b) => a.price - b.price);
      const l = r() < 0.6 ? all[0] : pick(all);
      if (!l) continue;
      inCart.add(l);
      shop.put(l, Math.min(l.quantity, r() < 0.75 ? 1 : int(2, 4)));
    }
  }
  if (r() < 0.2) {
    shop.products.push({ productId: 9999, productName: 'Booster Box', setName: 'Set 1', sealed: true });
    shop.skus.set(99990, { productId: 9999, conditionId: 1, printing: 'Normal' });
    shop.put(shop.addListing({ sku: 99990, seller: pick(shop.sellers), price: int(300, 9900), quantity: 2 }), int(1, 2));
  }
  if (r() < 0.2 && shop.listings.length) {
    shop.put(shop.addListing({ sku: shop.listings[0].sku, seller: pick(shop.sellers), price: int(20, 900), quantity: 1, custom: 'photo-1' }));
  }
  if (!shop.cart.length) return 'empty';
  // Sometimes copies in the cart are sold to somebody else, or TCGplayer lets no more items in.
  const short = r() < 0.15 ? pick(shop.cart) : null;
  if (short) short.listing.quantity = int(0, short.quantity - 1);
  if (r() < 0.2) shop.limit = shop.cart.length + int(0, 3);

  // What the buyer wants to end up with: the same cards by name and printing, and by language if that may not change.
  const plain = (name) => name.replace(/( \((0245|ABC|Borderless|Extended Art|Silver Foil)\))+$/, '');
  const wanted = (settings) => {
    const by = {};
    for (const { listing: l, quantity } of shop.cart) {
      const p = shop.products.find((x) => x.productId === l.productId);
      const id = [settings.anySet ? plain(p.productName) : p.productId, l.printing, settings.languages.length ? 'any' : l.language, l.custom].join('/');
      by[id] = (by[id] ?? 0) + quantity;
    }
    return Object.entries(by).sort();
  };
  const settings = {
    anySet: r() < 0.35,
    condition: r() < 0.5 ? 0 : int(1, 5),
    sellers: r() < 0.7 ? 'any' : pick(['established', 'verified']),
    direct: r() < 0.8,
    packageValue: r() < 0.2 ? int(1, 250) : 0,
    languages: l() < 0.6 ? ['English', 'Japanese', 'Chinese (S)'].filter(() => l() < 0.7) : [],
  };
  // Some cards keep their printing, condition or language.
  const k = rng(seed * 32452843);
  const some = (random = k) => {
    const share = random() < 0.5 ? 0 : random();
    return [...new Set(shop.cart.filter(() => random() < share).map((x) => x.listing.sku))];
  };
  settings.keep = { printing: some(), condition: some(), language: some(l) };
  const languagesFor = ({ sku, language }) => [language, ...(settings.keep.language.includes(sku) ? [] : settings.languages)];
  // What every copy in the cart asks of the one that takes its place.
  const rows = () =>
    shop.cart.flatMap(({ listing: l, quantity }) => {
      const p = shop.products.find((x) => x.productId === l.productId);
      return Array(quantity).fill({ ...l, stays: l.custom || p.sealed ? l.listingId : 0, name: plain(p.productName) });
    });
  const wishes = rows().map((x) => ({
    ...x,
    anySet: settings.anySet && !settings.keep.printing.includes(x.sku),
    limit: settings.keep.condition.includes(x.sku) ? x.conditionId : Math.max(x.conditionId, settings.condition),
    languages: languagesFor(x),
  }));
  const suits = (wish, x) =>
    wish.stays === x.stays &&
    wish.printing === x.printing &&
    wish.languages.includes(x.language) &&
    (wish.anySet ? wish.name === x.name : wish.productId === x.productId) &&
    x.conditionId <= wish.limit;
  // Sometimes the exact solver is missing or fails.
  const x = rng(seed * 15485863)();
  const exact = x < 0.1 ? undefined : x < 0.2 ? async () => null : solve;
  const client = new Client({ fetch: shop.fetch, gapMs: 0, wait: async () => {} });
  const start = shop.total();
  const lines = JSON.stringify(shop.cart.map((x) => [x.listing.listingId, x.quantity]).sort((a, b) => a[0] - b[0]));
  const goal = wanted(settings);
  const cart = await readCart(client);
  assert.equal(cart.summary.total, start.total);
  assert.equal(cart.summary.packages, start.packages);
  if (!cart.items.some((i) => i.movable)) return 'nothing to move';

  // --- The plan, sometimes after one with settings that allow less.
  /** The kept cards and some more. */
  const more = () => {
    const { printing, condition, language } = settings.keep;
    return { printing: [...printing, ...some()], condition: [...condition, ...some()], language: [...language, ...some(l)] };
  };
  const known = new Map();
  const score = (x) => x.total + settings.packageValue * x.packages.length;
  let first;
  const s = rng(seed * 104729);
  if (s() < 0.4) {
    const narrow = {
      ...settings,
      anySet: settings.anySet && s() < 0.5,
      keep: s() < 0.5 ? settings.keep : more(),
      languages: l() < 0.5 ? settings.languages : settings.languages.filter(() => l() < 0.5),
      condition: Math.min(settings.condition, Math.floor(s() * 6)),
      sellers: settings.sellers === 'any' && s() < 0.5 ? 'established' : settings.sellers,
      direct: settings.direct && s() < 0.7,
    };
    first = await optimize({ client, cart, settings: narrow, exact, stock: known, timeMs });
  }
  const sent = client.sent;
  // Sometimes TCGplayer has a hiccup while prices are read.
  let hiccup = s() < 0.2 ? Math.floor(s() * 20) : -1;
  shop.intercept = (method, path) => (/listings|search/.test(path) && hiccup-- === 0 ? [500, []] : undefined);
  let { session, result } = await optimize({ client, cart, settings, exact, earlier: first?.session, stock: known, timeMs });
  // With the other choices a card may have stayed only because nobody acceptable had it.
  if (first && settings.sellers === 'any') assert.ok(score(result.after) <= score(first.result.after), `plan ${score(result.after)} is worse than ${score(first.result.after)} with settings that allow less`);
  // The same card in two conditions is two lines in the cart and counts twice.
  const cards = new Set(cart.items.filter((i) => i.movable).map((i) => `${i.productId}/${i.printing}/${i.language}/${i.conditionId}`)).size;
  const copies = cart.items.reduce((n, i) => n + (i.movable ? i.quantity : 0), 0);
  shop.intercept = undefined;
  const most = Math.max(3 * cards, Math.min(3 * cards + 24, 3 * copies)) + 12;
  assert.ok(client.sent - sent <= most, `${client.sent - sent} requests for ${copies} copies of ${cards} cards`);
  let locks = new Set();
  if (r() < 0.3) {
    locks = new Set(cart.items.filter((i) => i.movable && r() < 0.4).map(keyOf));
    ({ session, result } = await adjust(session, { locks }, { timeMs }));
  }
  // Sometimes more cards are kept for a while. Without them the plan is as good as before.
  if (k() < 0.4) {
    const sent = client.sent;
    const { keep } = settings;
    const tight = await adjust(session, { locks, keep: more() }, { timeMs });
    const again = await adjust(tight.session, { locks, keep }, { timeMs: k() < 0.5 ? 0 : timeMs });
    assert.ok(score(again.result.after) <= Math.min(score(result.after), settings.sellers === 'any' ? score(tight.result.after) : Infinity), 'releasing cards leads back');
    assert.ok(client.sent - sent <= most, `${client.sent - sent} requests for a change`);
    ({ session, result } = again);
  }
  assert.equal(result.before.total, start.total);
  const fits = !short && cart.items.every((i) => settings.direct || !i.direct) && settings.sellers === 'any';
  if (fits) assert.ok(score(result.after) <= score(result.before), `plan ${score(result.after)} is worse than the cart ${score(result.before)}`);
  const stock = new Map(cart.items.map((i) => [keyOf(i), i]));
  for (const p of result.after.packages) {
    for (const { offer, direct, from, locked } of p.cards) {
      if (!from) assert.ok(stock.has(keyOf(offer)), 'a card that did not move was in the cart');
      if (!from || locked) continue;
      const seller = shop.sellers.find((s) => s.sellerKey === offer.sellerKey);
      assert.ok(offer.conditionId <= (settings.keep.condition.includes(from.sku) ? from.conditionId : Math.max(from.conditionId, settings.condition)), 'condition');
      assert.equal(offer.printing, from.printing);
      assert.ok(languagesFor(from).includes(offer.language), 'language');
      assert.equal(plain(offer.name), plain(from.name));
      if (!settings.anySet || settings.keep.printing.includes(from.sku)) assert.equal(offer.productId, from.productId);
      if (settings.sellers === 'verified' && !stock.has(keyOf(offer))) assert.ok(seller.verified, 'verified');
      if (settings.sellers === 'established' && !stock.has(keyOf(offer))) assert.ok(seller.sales >= 100 && seller.rating >= 98, 'established');
      if (!settings.direct && !stock.has(keyOf(offer))) assert.ok(!direct, 'direct');
    }
  }
  for (const key of locks) assert.ok(result.after.packages.some((p) => p.cards.some((c) => c.key === key && c.locked === 'user')), 'locked card stays');

  // --- Moving, sometimes with a failure before or after TCGplayer has done what we asked.
  const enough = () => {
    const now = new Map(wanted(settings));
    for (const [id, n] of goal) assert.ok((now.get(id) ?? 0) >= n, `lost ${id}: ${now.get(id) ?? 0} of ${n}`);
    assert.ok(allServed(wishes, rows(), suits), 'a copy is not what its rules ask for');
  };
  const flaky = r() < 0.5;
  let full = false;
  const settle = async (target) => {
    if (flaky) {
      const failAt = int(1, 2 * target.listings.length);
      const done = r() < 0.5;
      const errors = s() < 0.5 ? 1 : 2; // it gets over one, but not over two
      let n = 0;
      shop.intercept = (method, path, data) => {
        if (!change(path) || ++n < failAt || n >= failAt + errors) return undefined;
        if (done) shop.answer(method, path, data);
        return [500, []];
      };
      await reach(client, cart, target).catch(() => {});
      shop.intercept = undefined;
      enough();
    }
    return reach(client, cart, target).catch((error) => {
      if (!(error instanceof CartFull)) throw error;
      full = true;
      enough();
      shop.limit = Infinity;
      return reach(client, cart, target);
    });
  };
  const soldOut = r() < 0.2 ? result.target.listings.find((t) => t.quantity && !stock.has(keyOf(t))) : null;
  if (soldOut) shop.listings.find((l) => l.sku === soldOut.sku && l.seller.sellerKey === soldOut.sellerKey && !l.custom).quantity = 0;
  const { notAdded } = await settle(result.target);
  assert.deepEqual(wanted(settings), goal, 'same cards after moving');
  enough();
  const surprise = shop.total().total !== result.after.total;
  learnStock(known, (await readCart(client)).items, session.seen);
  if (soldOut) assert.ok(notAdded.length);
  else {
    assert.deepEqual(notAdded, []);
    if (!shop.outdated.size) {
      assert.equal(shop.total().total, result.after.total, 'the shop charges what the plan says');
      assert.equal(shop.total().packages, result.after.packages.length);
      for (const { key, name, shipping, extra } of result.after.packages) {
        // Consignment sellers always have copies at Direct, where a card costs $0.40 at least.
        const direct = key === 'direct';
        const seller = direct ? { sellerKey: 'new', consignment: true } : shop.sellers.find((s) => s.sellerKey === key);
        const shippingWith = (price) => {
          const before = shop.total().shipping;
          shop.put({ seller, price, direct });
          const after = shop.total().shipping;
          shop.cart.pop();
          return shipping + after - before;
        };
        if (!extra) assert.ok(!shipping || shippingWith(1000) > 0, `${name}: ten dollars more would ship for free`);
        else if (!direct || extra.missing > 40) {
          assert.equal(extra.shipping, shipping);
          assert.deepEqual([shippingWith(extra.missing - 1), shippingWith(extra.missing)], [shipping, 0], `${name}: free shipping`);
        }
      }
    }
  }
  await settle(result.undo);
  enough();
  if (short) return 'short';
  assert.equal(JSON.stringify(shop.cart.map((x) => [x.listing.listingId, x.quantity]).sort((a, b) => a[0] - b[0])), lines, 'undo leads back');
  if (surprise && !soldOut) {
    shop.limit = Infinity; // Full carts had their turn above.
    let { keep } = settings;
    for (let round = 1; ; round++) {
      assert.ok(round <= 8, 'never comes to an end');
      const again = new Client({ fetch: shop.fetch, gapMs: 0 });
      const at = await readCart(again);
      const stock = recall(JSON.parse(JSON.stringify([...known])));
      const next = await optimize({ client: again, cart: at, settings: { ...settings, keep }, exact, stock, timeMs });
      if (!next.result.moved) {
        assert.equal(next.result.after.total, shop.total().total);
        return `surprised ${round - 1}`;
      }
      await reach(again, at, next.result.target);
      keep = keepAfter(keep, next.result.swaps);
      learnStock(stock, (await readCart(again)).items, next.session.seen);
      known.clear();
      for (const [sku, fact] of stock) known.set(sku, fact);
      enough();
    }
  }
  return full ? 'full' : soldOut ? 'sold out' : result.moved ? 'moved' : 'kept';
}

await eachSeed(import.meta, run);
