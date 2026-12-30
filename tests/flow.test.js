import test from 'node:test';
import assert from 'node:assert/strict';
import { FakeTCG, GAME } from './fake-tcg.js';
import { solvePlain, wholeMarket } from './helpers.js';
import { Client, Failed, Refused } from '../extension/src/tcg/client.js';
import { CartFull, readCart, reach } from '../extension/src/tcg/cart.js';
import { keyOf, parseCondition } from '../extension/src/tcg/listing.js';
import { adjust, optimize as plan } from '../extension/src/optimize.js';
import { solve } from '../extension/src/highs.js';
import { extraFor } from '../extension/src/plan/extras.js';
import { buildProblem, linesOf } from '../extension/src/plan/model.js';
import { learnStock, recall } from '../extension/src/plan/stock.js';
import { cardName, keepAfter } from '../extension/src/plan/wants.js';

const optimize = (options) => plan({ exact: solve, ...options });
const clientFor = (shop, options) => new Client({ fetch: shop.fetch, gapMs: 0, wait: async () => {}, ...options });

/** A cart as people build it: every card from the cheapest listing. */
function fill(shop, { quantity = () => 1, cards = Infinity } = {}) {
  let n = 0;
  for (const p of shop.products.filter((x) => x.setName === 'Set 1' && !x.sealed)) {
    if (n++ >= cards) break;
    const best = shop.listings.filter((l) => l.productId === p.productId && l.conditionId === 1 && !l.direct).sort((a, b) => a.price - b.price)[0];
    if (best) shop.put(best, Math.min(best.quantity, quantity(n)));
  }
}

/**
 * A shop that sells just these listings, all for $1.49 shipping. Card 1 is number 5000 in set 1 and
 * 5001 in set 2, card 2 is 5100 and 5101. The last digit of a SKU is the condition.
 * @param {object} options of FakeTCG
 * @param {{ sku: number, seller: number, price: number, quantity?: number, inCart?: number, direct?: boolean }[]} listings
 */
function smallShop(options, listings) {
  const shop = new FakeTCG({ cards: 2, sellers: 6, printings: 2, direct: 0, ...options });
  shop.listings.length = 0;
  for (const s of shop.sellers) Object.assign(s, { under: 149, over: 0, consignment: false });
  for (const { seller, inCart, quantity = 1, ...l } of listings) {
    const listing = shop.addListing({ ...l, seller: shop.sellers[seller], quantity });
    if (inCart) shop.put(listing, inCart);
  }
  return shop;
}

/** What is in the cart, as SKU and number of the seller. */
const held = (shop) => shop.cart.map(({ listing: l }) => [l.sku, shop.sellers.indexOf(l.seller)]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);

test('reads condition and language from the SKU text', () => {
  assert.deepEqual(parseCondition('Near Mint Foil - Japanese'), { condition: 'Near Mint', conditionId: 1, language: 'Japanese' });
  assert.deepEqual(parseCondition('Heavily Played 1st Edition'), { condition: 'Heavily Played', conditionId: 4, language: 'English' });
  assert.equal(parseCondition('Unopened').conditionId, 0);
});

test('tells notes about a version from names of other cards', () => {
  const plain = (name) => cardName(name, GAME.toLowerCase());
  for (const note of ['(0245)', '(249)', '(ABC)', '(Borderless)', '(Extended Art) (Silver Foil)', '(JP Alternate Art) (Foil Etched)']) {
    assert.equal(plain(`Old Dragon ${note}`), 'Old Dragon');
  }
  for (const other of ['Old Dragon (Not the Red One)', 'O.D. (Old Dragon)', 'Dragon Suit (Used)', 'Very Old Dragon (A)', 'Old Dragon Art Card (Gold-Stamped Signature)', 'Old Dragon (Display Copy)']) {
    assert.equal(plain(other), other);
  }
  assert.equal(cardName('Old Dragon (Borderless)', 'dice dragons'), 'Old Dragon (Borderless)', 'in other games it may be another card');
});

test('any set finds versions with a note in their name, but no other cards', async () => {
  const shop = new FakeTCG({ seed: 12, cards: 1, sellers: 6, printings: 5, direct: 0 });
  shop.listings.length = 0;
  const names = ['Old Dragon (249)', 'Old Dragon', 'Old Dragon (Borderless)', 'Old Dragon Art Card', 'Old Dragon (Not the Red One)'];
  names.forEach((name, i) => (shop.products[i].productName = name));
  const prices = [200, 150, 90, 5, 5];
  prices.forEach((price, i) => shop.addListing({ sku: (5000 + i) * 10 + 1, seller: shop.sellers[i], price, quantity: 1 }));
  Object.assign(shop.sellers[2], { under: 149, over: 0 });
  shop.put(shop.listings[0]);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: { anySet: true }, timeMs: 300 });
  assert.deepEqual(result.after.packages.flatMap((p) => p.cards.map((c) => c.offer.name)), ['Old Dragon (Borderless)']);
});

test('plans, applies and undoes a whole cart', async () => {
  const shop = new FakeTCG({ seed: 3, cards: 20 });
  fill(shop, { quantity: (n) => (n % 7 === 0 ? 3 : 1) });
  const client = clientFor(shop);
  const start = shop.total();
  const copies = shop.copies();
  const cart = await readCart(client);
  assert.equal(cart.summary.total, start.total);

  const { result } = await optimize({ client, cart, settings: {}, timeMs: 1500 });
  assert.equal(result.before.total, start.total, 'our price of the current cart matches the shop');
  assert.ok(result.saving > 0);
  assert.ok(result.after.packages.length < start.packages);
  assert.ok(client.sent <= 20 * 3 + 10, `${client.sent} requests for 20 cards`);

  const { notAdded } = await reach(client, cart, result.target);
  assert.deepEqual(notAdded, []);
  assert.deepEqual(shop.copies(), copies, 'same cards as before');
  assert.equal(shop.total().total, result.after.total, 'the shop charges what the plan says');

  await reach(client, cart, result.undo);
  assert.deepEqual(shop.total(), start);
  assert.deepEqual(shop.copies(), copies);
});

test('reads the cart the page shows and counts its shipping charges', async () => {
  const shop = new FakeTCG({ seed: 11, cards: 6 });
  fill(shop, { cards: 4 });
  for (const l of shop.listings.filter((x) => x.direct).slice(0, 2)) shop.put(l);
  shop.intercept = (method, path) => (path === '/v2/user' ? [200, [{ cartKey: 'other', shippingCountry: 'US' }]] : undefined);
  const cart = await readCart(clientFor(shop), { shown: { key: 'abc123' } });
  assert.equal(cart.key, 'abc123');
  assert.equal(cart.items.length, 6);
  assert.equal(cart.summary.packages, shop.total().packages, 'Direct is one charge');

  // Nothing seen on the page: the account's cart, and for visitors the one in the cookie.
  shop.intercept = undefined;
  assert.equal((await readCart(clientFor(shop))).key, 'abc123');
  shop.intercept = (method, path) => (path === '/v2/user' ? [200, [{ cartKey: null }]] : undefined);
  assert.equal((await readCart(clientFor(shop), { cookie: 'a=1; StoreCart_PRODUCTION=CK=abc123&Ignore=false' })).key, 'abc123');
  assert.deepEqual((await readCart(clientFor(shop), { cookie: '' })).items, []);
});

test('a card that sells out while applying stays with its old seller', async () => {
  const shop = new FakeTCG({ seed: 5, cards: 12 });
  fill(shop);
  const client = clientFor(shop);
  const copies = shop.copies();
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 800 });
  const victim = result.target.listings.find((t) => t.quantity > 0 && !cart.items.some((i) => keyOf(i) === keyOf(t)));
  shop.listings.find((l) => l.sku === victim.sku && l.seller.sellerKey === victim.sellerKey && l.direct === victim.direct).quantity = 0;
  const { notAdded } = await reach(client, cart, result.target);
  assert.deepEqual(notAdded, [{ name: victim.name, quantity: victim.quantity }]);
  assert.deepEqual(shop.copies(), copies, 'no card is lost');
});

test('the same wrong Direct stock in the search only surprises once', async () => {
  const empty = () => {
    const shop = new FakeTCG({ seed: 1, cards: 3, sellers: 8, direct: 0 });
    shop.listings.length = 0;
    for (const s of shop.sellers) Object.assign(s, { under: 149, over: 0, consignment: false });
    return shop;
  };
  const sell = (shop, card, seller, price, direct) => shop.addListing({ sku: (5000 + card * 100) * 10 + 1, seller: shop.sellers[seller], price, quantity: 9, direct });
  const again = async (shop, stored) => {
    const client = clientFor(shop);
    const cart = await readCart(client);
    const stock = recall(stored);
    const { session, result } = await optimize({ client, cart, settings: {}, stock, timeMs: 200 });
    await reach(client, cart, result.target);
    learnStock(stock, (await readCart(client)).items, session.seen);
    const sellers = [...new Set(shop.cart.map((x) => shop.sellers.indexOf(x.listing.seller)))];
    return { planned: result.after.total, paid: shop.total().total, sellers, stored: JSON.parse(JSON.stringify([...stock])) };
  };

  // Two cards at two sellers. Sellers 2 and 4 look as if they shipped both themselves, but Direct has them.
  const hidden = empty();
  for (const card of [0, 1]) {
    hidden.put(sell(hidden, card, card, 100));
    sell(hidden, card, 2, 80, true);
    sell(hidden, card, 3, 110);
    sell(hidden, card, 4, 90, true);
  }
  for (const sku of hidden.inventory.keys()) hidden.outdated.set(sku, 0);
  let run = await again(hidden, []);
  assert.deepEqual([run.planned, run.paid, ...run.sellers], [309, 559, 2]);
  run = await again(hidden, run.stored);
  assert.deepEqual([run.planned, run.paid, ...run.sellers], [369, 369, 3]);
  run = await again(hidden, run.stored);
  assert.deepEqual([run.planned, run.paid, ...run.sellers], [369, 369, 3]);

  // One card ships with Direct. Sellers 2 and 4 look as if the other one could as well.
  const missing = empty();
  missing.put(sell(missing, 0, 0, 100));
  missing.put(sell(missing, 1, 1, 100, true));
  const { sku } = sell(missing, 0, 2, 90, true);
  sell(missing, 0, 4, 95, true);
  missing.inventory.set(sku, 0);
  missing.outdated.set(sku, 9);
  run = await again(missing, []);
  assert.deepEqual([run.planned, run.paid, ...run.sellers], [589, 738, 1, 2]);
  run = await again(missing, run.stored);
  assert.deepEqual([run.planned, run.paid, ...run.sellers], [738, 738, 1, 2]);
});

test('an interrupted apply never loses a card and can be finished', async () => {
  const shop = new FakeTCG({ seed: 6, cards: 12 });
  fill(shop);
  const copies = shop.copies();
  const cart = await readCart(clientFor(shop));
  const { result } = await optimize({ client: clientFor(shop), cart, settings: {}, timeMs: 800 });
  for (let stopAt = 1; ; stopAt++) {
    let n = 0;
    // One failure alone wouldn't stop it.
    shop.intercept = (method, path) => (/item/.test(path) && method !== 'GET' && ++n >= stopAt && n < stopAt + 2 ? [500, []] : undefined);
    let failed = false;
    await reach(clientFor(shop), cart, result.target).catch(() => (failed = true));
    for (const [id, count] of Object.entries(copies)) assert.ok(shop.copies()[id] >= count, `card ${id} lost after step ${stopAt}`);
    shop.intercept = undefined;
    await reach(clientFor(shop), cart, result.target);
    assert.equal(shop.total().total, result.after.total);
    if (!failed) break;
    // Back to the start for the next round.
    await reach(clientFor(shop), cart, result.undo);
  }
});

test('a server error is passed over once, and no change is made twice', async () => {
  const shop = new FakeTCG({ seed: 6, cards: 12 });
  fill(shop);
  const cart = await readCart(clientFor(shop));
  const calm = clientFor(shop);
  const { result } = await optimize({ client: calm, cart, settings: {} });

  // Reading prices: asked again, a second error in a short time ends it.
  let now = 1e12;
  const waits = [];
  const shaky = (errors, status = 500) => {
    let n = 0;
    shop.intercept = (method, path) => (/listings|search/.test(path) && errors.includes(++n) ? [status, []] : undefined);
    return clientFor(shop, { now: () => now, wait: async (ms) => void (waits.push(ms), (now += ms)) });
  };
  const again = shaky([5]);
  assert.equal((await optimize({ client: again, cart, settings: {} })).result.after.total, result.after.total);
  assert.equal(again.sent, calm.sent + 1);
  assert.deepEqual(waits, [2000]);
  await assert.rejects(optimize({ client: shaky([5, 6]), cart, settings: {} }), { status: 500 });
  await assert.rejects(optimize({ client: shaky([5, 8]), cart, settings: {} }), { status: 500 });
  await assert.rejects(optimize({ client: shaky([5], 503), cart, settings: {} }), { status: 503 });

  // Moving: the answer to a change gets lost, whether it was made or not.
  for (const made of [false, true]) {
    for (let at = 1, failed = true; failed; at++) {
      let n = 0;
      failed = false;
      shop.intercept = (method, path, data) => {
        if (!/item/.test(path) || ++n !== at) return undefined;
        failed = true;
        if (made) shop.answer(method, path, data);
        return [500, []];
      };
      assert.deepEqual((await reach(clientFor(shop), cart, result.target)).notAdded, []);
      assert.equal(shop.total().total, result.after.total);
      shop.intercept = undefined;
      await reach(clientFor(shop), cart, result.undo);
      assert.equal(shop.total().total, result.before.total);
    }
  }
});

test('an expired sign-in stops the move instead of passing for sold cards', async () => {
  const shop = new FakeTCG({ seed: 6, cards: 8 });
  fill(shop);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const start = shop.total();
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 500 });
  shop.intercept = (method, path) => (path.endsWith('/item/add') ? [401, []] : undefined);
  await assert.rejects(reach(client, cart, result.target), { status: 401 });
  assert.deepEqual(shop.total(), start);
});

test('stops at once when TCGplayer refuses, and stays quiet for a minute', async () => {
  const shop = new FakeTCG({ seed: 2, cards: 10 });
  fill(shop);
  let now = 0;
  const client = clientFor(shop, { now: () => now });
  const cart = await readCart(client);
  shop.intercept = (method, path) => (path.endsWith('/listings') && shop.requests.length > 8 ? [429, []] : undefined);
  await assert.rejects(optimize({ client, cart, settings: {} }), Refused);
  const sent = shop.requests.length;
  shop.intercept = undefined;
  await assert.rejects(optimize({ client, cart, settings: {} }), Refused);
  assert.equal(shop.requests.length, sent, 'nothing is sent during the pause');
  now += 61_000;
  await optimize({ client, cart, settings: {}, timeMs: 300 });
});

test('a request that breaks off counts as refused, unless there is no connection at all', async (t) => {
  const shop = new FakeTCG({ seed: 7, cards: 3 });
  fill(shop);
  let now = 0;
  let asked = 0;
  let broken = true;
  const fetch = async (...request) => {
    asked++;
    if (broken) throw new TypeError('Failed to fetch');
    return shop.fetch(...request);
  };
  const client = new Client({ fetch, gapMs: 0, now: () => now, wait: async (ms) => void (now += ms) });
  const refused = (error) => error instanceof Refused && error.status === 0 && error.retryAt === 60_000;
  await assert.rejects(client.post('https://example.com', {}, { cache: true }), refused);
  broken = false;
  now = 59_999;
  await assert.rejects(readCart(client), refused);
  assert.equal(asked, 1, 'it is not repeated, and nothing else is sent during the pause');
  now = 60_000;
  assert.equal((await readCart(client)).items.length, 3);

  Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
  t.after(() => delete navigator.onLine);
  broken = true;
  await assert.rejects(readCart(client), (error) => error instanceof Failed && error.status === 0);
  broken = false;
  assert.equal((await readCart(client)).items.length, 3, 'no pause');
});

test('a move that breaks off can be finished or undone a minute later', async () => {
  const shop = new FakeTCG({ seed: 6, cards: 8 });
  fill(shop);
  const cart = await readCart(clientFor(shop));
  const { result } = await optimize({ client: clientFor(shop), cart, settings: {}, timeMs: 500 });
  for (const made of [false, true]) {
    for (const next of ['target', 'undo']) {
      for (let at = 1, broken = true; broken; at++) {
        let now = 0;
        let changes = 0;
        let after = 0;
        broken = false;
        const fetch = async (url, options) => {
          if (broken) after++;
          if (/\/item\//.test(url) && ++changes === at) {
            broken = true;
            if (made) await shop.fetch(url, options); // The change was made, only its answer got lost.
            throw new TypeError('Failed to fetch');
          }
          return shop.fetch(url, options);
        };
        const client = new Client({ fetch, gapMs: 0, now: () => now, wait: async (ms) => void (now += ms) });
        const move = reach(client, cart, result.target);
        if (await move.then(() => false, (error) => error instanceof Refused || Promise.reject(error))) {
          assert.equal(after, 0, 'nothing is sent after that');
          now += 60_000;
          assert.deepEqual((await reach(client, cart, result[next])).notAdded, []);
        }
        assert.equal(shop.total().total, (broken && next === 'undo' ? result.before : result.after).total);
        await reach(clientFor(shop), cart, result.undo);
        assert.equal(shop.total().total, result.before.total);
        assert.ok(broken || at > 5, 'several changes broke off');
      }
    }
  }
});

test('a request without an answer fails after a while, and the next one goes through', async () => {
  const shop = new FakeTCG({ seed: 7, cards: 3 });
  fill(shop);
  let silent = true;
  const never = (signal) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)));
  const fetch = (url, options) => (silent ? never(options.signal) : shop.fetch(url, options));
  const client = new Client({ fetch, gapMs: 0, limitMs: 30 });
  await assert.rejects(readCart(client), (error) => error instanceof Failed && error.status === 0);
  const run = new AbortController();
  const cancelled = readCart(client, { signal: run.signal });
  run.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  silent = false;
  assert.equal((await readCart(client)).items.length, 3);
});

test('requests are spaced out and can be cancelled', async () => {
  const shop = new FakeTCG({ seed: 2, cards: 6 });
  fill(shop);
  let now = 0;
  const times = [];
  const client = new Client({ now: () => now, wait: async (ms) => void (now += ms), fetch: (...a) => (times.push(now), shop.fetch(...a)) });
  const cart = await readCart(client);
  await optimize({ client, cart, settings: {}, timeMs: 300 });
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 250);

  const stop = new AbortController();
  const again = clientFor(shop);
  const run = optimize({ client: again, cart, settings: {}, signal: stop.signal, onProgress: () => again.sent > 4 && stop.abort() });
  await assert.rejects(run, { name: 'AbortError' });
  assert.ok(again.sent <= 6);
});

test('a full cart is changed in rounds, or not at all if nothing can make room', async () => {
  const shop = new FakeTCG({ seed: 3, cards: 20, direct: 0 });
  fill(shop);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 1000 });
  const copies = shop.copies();
  const start = shop.total();
  shop.limit = shop.cart.length;
  await assert.rejects(reach(client, cart, result.target), CartFull);
  assert.deepEqual(shop.total(), start, 'nothing has changed');
  shop.limit = shop.cart.length + 2;
  const steps = [];
  await reach(client, cart, result.target, { onStep: ({ done, steps: all }) => steps.push(done / all) });
  assert.ok(steps.every((x, i) => x <= 1 && (!i || x >= steps[i - 1])), 'progress never goes back');
  assert.equal(shop.total().total, result.after.total);
  assert.deepEqual(shop.copies(), copies);
});

test('copies that sold out in the cart are replaced, or stay if nobody else has one', async () => {
  const shop = new FakeTCG({ seed: 4, cards: 2, sellers: 4, direct: 0 });
  shop.listings.length = 0;
  const [a, b] = shop.sellers;
  const sold = shop.addListing({ sku: 50001, seller: a, price: 100, quantity: 3 });
  shop.put(sold, 3);
  shop.addListing({ sku: 50001, seller: b, price: 900, quantity: 1 });
  sold.quantity = 1;
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 300 });
  await reach(client, cart, result.target);
  assert.deepEqual(shop.cart.map((x) => [x.listing.seller, x.quantity]), [[a, 2], [b, 1]]);
});

test('sealed products, photo listings and locked cards stay where they are', async () => {
  const shop = new FakeTCG({ seed: 8, cards: 14 });
  fill(shop);
  shop.products.push({ productId: 9999, productName: 'Booster Box', setName: 'Set 1', sealed: true });
  shop.skus.set(99990, { productId: 9999, conditionId: 1, printing: 'Normal' });
  shop.put(shop.addListing({ sku: 99990, seller: shop.sellers[0], price: 9900, quantity: 2 }));
  shop.put(shop.addListing({ sku: shop.listings[0].sku, seller: shop.sellers[1], price: 77, quantity: 1, custom: 'photo-1' }));
  const client = clientFor(shop);
  const cart = await readCart(client);
  assert.equal(cart.items.filter((i) => !i.movable).length, 2);
  const { session, result } = await optimize({ client, cart, settings: {}, timeMs: 800 });
  const names = (r) => r.after.packages.flatMap((p) => p.cards.filter((c) => c.locked).map((c) => `${p.key}:${c.offer.name}`)).sort();
  assert.equal(names(result).length, 2);
  assert.ok(!result.target.listings.some((t) => t.sku === 99990));

  // Lock the first card that moved: it stays, and nothing new is requested.
  const moved = result.after.packages.flatMap((p) => p.cards).find((c) => c.from);
  const locks = new Set([keyOf(moved.from)]);
  const base = (sellerKey) => buildProblem(linesOf(session, locks)).packages.find((p) => p.key === sellerKey).base;
  const stuck = cart.items.filter((i) => !i.movable || locks.has(keyOf(i)));
  for (const { sellerKey } of stuck) {
    const inCart = stuck.filter((i) => i.sellerKey === sellerKey).reduce((n, i) => n + i.price * i.quantity, 0);
    assert.equal(base(sellerKey), inCart, 'cards that stay count towards free shipping');
  }
  const sent = client.sent;
  const { result: locked } = await adjust(session, { locks }, { timeMs: 800 });
  assert.ok(client.sent - sent <= 1, 'at most one lookup of shipping rates');
  assert.ok(locked.after.packages.some((p) => p.cards.some((c) => c.locked === 'user' && c.key === keyOf(moved.from))));
  assert.ok(locked.after.total >= result.after.total);
  await reach(client, cart, locked.target);
  assert.equal(shop.total().total, locked.after.total);
});

test('settings are respected', async () => {
  const shop = new FakeTCG({ seed: 9, cards: 12, printings: 4 });
  fill(shop);
  const cart = await readCart(clientFor(shop));
  const plan = async (settings) => (await optimize({ client: clientFor(shop), cart, settings, timeMs: 800 })).result;
  const cardsOf = (r) => r.after.packages.flatMap((p) => p.cards.map((c) => c.offer));
  const same = await plan({ direct: false });
  assert.ok(cardsOf(same).every((o) => o.conditionId === 1 && o.setName === 'Set 1'));
  assert.ok(same.after.packages.every((p) => p.key !== 'direct'));
  const sellersOf = (result) => cardsOf(result).map((o) => shop.sellers.find((s) => s.sellerKey === o.sellerKey));
  const verified = await plan({ sellers: 'verified', direct: false });
  assert.ok(sellersOf(verified).every((s) => s.verified));
  const established = await plan({ sellers: 'established', direct: false });
  assert.ok(sellersOf(established).every((s) => s.sales >= 100 && s.rating >= 98));
  const played = await plan({ condition: 3 });
  assert.ok(cardsOf(played).some((o) => o.conditionId > 1));
  assert.ok(played.after.total <= same.after.total);
  const anySet = await plan({ anySet: true, condition: 3 });
  assert.ok(cardsOf(anySet).some((o) => o.setName !== 'Set 1'));
  assert.ok(anySet.after.total <= played.after.total + 25, `${anySet.after.total} vs ${played.after.total}`);
  const fewer = await plan({ packageValue: 300 });
  assert.ok(fewer.after.packages.length <= same.after.packages.length);
});

test('small carts with playsets come close to the best plan there is', async () => {
  let paid = 0;
  let best = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const shop = new FakeTCG({ seed, cards: 10, sellers: 500, printings: 5, direct: 0 });
    fill(shop, { quantity: (n) => 1 + (n % 4) });
    const client = clientFor(shop);
    const cart = await readCart(client);
    const { result } = await optimize({ client, cart, settings: { anySet: true }, timeMs: 1000 });
    assert.ok(client.sent <= 3 * 10 + 24, `${client.sent} requests`);
    paid += result.after.total;
    best += (await solvePlain(wholeMarket(shop, cart.items, { anySet: true }), { timeMs: 3000 })).total;
  }
  assert.ok(paid <= 1.01 * best, `${((paid / best - 1) * 100).toFixed(1)}% more than necessary`);
});

test('a wider choice never leads to a dearer plan when it builds on the one before', async () => {
  const chains = [
    [{ sellers: 'established' }, {}],
    [{ anySet: true, condition: 3 }, { anySet: true, condition: 4 }, { anySet: true, condition: 5 }],
  ];
  for (const seed of [9, 17]) {
    for (const chain of chains) {
      const shop = new FakeTCG({ seed, cards: 30, sellers: 400, printings: 4, direct: 0.15 });
      fill(shop);
      const client = clientFor(shop);
      const cart = await readCart(client);
      let earlier;
      let total = Infinity;
      for (const settings of chain) {
        // Only the first plan gets time to be good.
        const { session, result } = await optimize({ client, cart, settings, earlier, timeMs: earlier ? 0 : 2000 });
        assert.ok(result.after.total <= total, `seed ${seed}, ${JSON.stringify(settings)}: ${result.after.total} after ${total}`);
        ({ total } = result.after);
        earlier = session;
      }
    }
  }
});

test('a wider choice also works after a plan that found nothing cheaper', async () => {
  const shop = new FakeTCG({ seed: 4, cards: 12, printings: 4 });
  fill(shop);
  const client = clientFor(shop);
  const first = await readCart(client);
  await reach(client, first, (await optimize({ client, cart: first, settings: {} })).result.target);
  const cart = await readCart(client);
  const { session: earlier, result: same } = await optimize({ client, cart, settings: {} });
  assert.equal(same.moved, 0);
  assert.equal(earlier.plans.size, 0);
  const { result: any } = await optimize({ client, cart, settings: { anySet: true }, earlier });
  assert.ok(any.saving > 0);
});

test('releasing a kept card leads back to a plan at least as good, even without time to search', async () => {
  for (let seed = 1; seed <= 3; seed++) {
    const shop = new FakeTCG({ seed, cards: 40, sellers: 400, direct: 0.2 });
    fill(shop);
    const client = clientFor(shop);
    const cart = await readCart(client);
    const { session, result } = await optimize({ client, cart, settings: {}, timeMs: 1500 });
    const moved = result.after.packages.flatMap((p) => p.cards).filter((c) => c.from).slice(0, 2);
    const locks = moved.map((c) => keyOf(c.from));
    let now = { session, result };
    const total = async (some, timeMs) => {
      now = await adjust(now.session, { locks: new Set(some) }, { timeMs });
      return now.result.after.total;
    };
    const one = await total(locks.slice(0, 1), 200);
    const two = await total(locks, 200);
    assert.ok((await total(locks.slice(0, 1), 0)) <= one);
    assert.ok((await total([], 0)) <= result.after.total);
    assert.ok((await total([...locks].reverse(), 0)) <= two);
  }
});

test('prices of the plan before are only used while they are fresh, and for the same country', async () => {
  let now = 1e12;
  const shop = new FakeTCG({ seed: 3, cards: 8 });
  fill(shop);
  const client = clientFor(shop, { now: () => now });
  const cart = await readCart(client);
  const { session: first } = await optimize({ client, cart, settings: {} });
  now += 6 * 60_000;
  const { session: second } = await optimize({ client, cart, settings: { condition: 3 }, earlier: first });
  assert.equal(second.at, first.at, 'as old as the oldest price in it');
  assert.ok(second.plans.has('earlier '));
  now += 6 * 60_000;
  const { session: third } = await optimize({ client, cart, settings: {}, earlier: second });
  assert.equal(third.at, now);
  assert.equal(third.plans.has('earlier '), false);
  const { session: abroad } = await optimize({ client, cart: { ...cart, country: 'CA' }, settings: {}, earlier: third });
  assert.equal(abroad.plans.has('earlier '), false);
});

test('without an answer from the exact solver there is still a plan', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const shop = new FakeTCG({ seed: 6, cards: 20 });
  fill(shop);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const best = (await optimize({ client, cart, settings: {} })).result.after.total;
  for (const exact of [undefined, () => Promise.reject(new Error('made up')), () => { throw new Error('made up'); }]) {
    const { result } = await optimize({ client, cart, settings: {}, exact, timeMs: 600 });
    assert.ok(result.after.total < result.before.total && result.after.total <= best * 1.02, `${result.after.total} instead of ${best}`);
    assert.ok(result.after.total - result.gap <= best);
  }
  assert.ok(warn.mock.callCount() >= 2, 'it says so in the console');
  // Cancelling while the exact solver is at work ends the wait for it.
  const stop = new AbortController();
  const slow = () => new Promise(() => setTimeout(() => stop.abort(), 50));
  await assert.rejects(optimize({ client, cart, settings: {}, exact: slow, signal: stop.signal }), { name: 'AbortError' });
});

test('two lines never buy the same copy twice', async () => {
  // Near Mint and Lightly Played copies of one card are separate lines but can use the same listing.
  const shop = new FakeTCG({ seed: 4, cards: 1, sellers: 3, direct: 0 });
  shop.listings.length = 0;
  const [a, b, c] = shop.sellers;
  const nm = 50001;
  const lp = 50002;
  shop.put(shop.addListing({ sku: nm, seller: a, price: 300, quantity: 1 }));
  shop.put(shop.addListing({ sku: lp, seller: b, price: 290, quantity: 1 }));
  shop.addListing({ sku: nm, seller: c, price: 200, quantity: 1 });
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 300 });
  const { notAdded } = await reach(client, cart, result.target);
  assert.deepEqual(notAdded, []);
  assert.equal(shop.total().total, result.after.total);
  assert.equal(shop.copies()[5000], 2);
});

test('a copy in the cart is never promised to another line', async () => {
  // The Lightly Played line would like the Near Mint copy, which is the only one there is.
  const shop = new FakeTCG({ seed: 4, cards: 1, sellers: 2, direct: 0 });
  shop.listings.length = 0;
  const [a, b] = shop.sellers;
  shop.put(shop.addListing({ sku: 50002, seller: b, price: 290, quantity: 1 }));
  shop.put(shop.addListing({ sku: 50001, seller: a, price: 100, quantity: 1 }));
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: {}, timeMs: 300 });
  assert.equal(result.after.total, shop.total().total);
  assert.ok(result.target.listings.every((t) => t.quantity === 1));
});

test('in a cart with cards of two games, only those change their set for which that is safe', async () => {
  const shop = smallShop({}, [
    { sku: 50001, seller: 0, price: 200, inCart: 1 },
    { sku: 51001, seller: 1, price: 200, inCart: 1 },
    { sku: 50011, seller: 2, price: 100 },
    { sku: 51001, seller: 2, price: 150 },
    { sku: 51011, seller: 2, price: 100 },
  ]);
  for (const p of shop.products) if (p.productName === 'Card 2') p.game = 'Dice Dragons';
  const client = clientFor(shop);
  const cart = await readCart(client);
  assert.deepEqual(cart.items.map((i) => i.game), [GAME.toLowerCase(), 'dice dragons']);
  const { result } = await optimize({ client, cart, settings: { anySet: true } });
  assert.equal(result.after.total, 100 + 150 + 149);
  await reach(client, cart, result.target);
  assert.deepEqual(held(shop), [[50011, 2], [51001, 2]]);
});

// --- Rules for some of the cards ------------------------------------------------------------------

const loose = { anySet: true, condition: 2 };
/** Two cards from two sellers, and a third who has card 1 in every version, the farther from the one in the cart the cheaper. */
const versions = [
  { sku: 50001, seller: 0, price: 200, inCart: 1 },
  { sku: 51001, seller: 1, price: 200, inCart: 1 },
  { sku: 50001, seller: 2, price: 150 },
  { sku: 50002, seller: 2, price: 110 },
  { sku: 50011, seller: 2, price: 100 },
  { sku: 50012, seller: 2, price: 80 },
  { sku: 51012, seller: 2, price: 80 },
];

test('a card keeps its printing or condition while the others may change', async () => {
  for (const [printing, condition, sku, price] of [
    [[], [], 50012, 80],
    [[], [50001], 50011, 100],
    [[50001], [], 50002, 110],
    [[50001], [50001], 50001, 150],
  ]) {
    const shop = smallShop({}, versions);
    const client = clientFor(shop);
    const cart = await readCart(client);
    const keep = { printing, condition };
    const { session, result } = await optimize({ client, cart, settings: { ...loose, keep } });
    assert.equal(result.after.total, price + 80 + 149, JSON.stringify(keep));
    // The same rules chosen afterwards lead to the same plan.
    const free = await optimize({ client, cart, settings: loose });
    assert.deepEqual((await adjust(free.session, { keep })).result.target, result.target);
    assert.deepEqual((await adjust(session, { keep: { printing: [], condition: [] } })).result.target, free.result.target);
    assert.deepEqual(session.settings.keep, keep, 'the session given stays as it is');
    assert.deepEqual((await reach(client, cart, result.target)).notAdded, []);
    assert.deepEqual(held(shop), [[sku, 2], [51012, 2]]);
    assert.equal(shop.total().total, result.after.total);
    await reach(client, cart, result.undo);
    assert.deepEqual(held(shop), [[50001, 0], [51001, 1]]);
  }
});

test('a copy that takes the place of a kept one is kept as well', async () => {
  const shop = smallShop({}, versions);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const keep = { printing: [], condition: [50001] };
  const { result } = await optimize({ client, cart, settings: { ...loose, keep } });
  await reach(client, cart, result.target);
  assert.deepEqual(result.swaps, [[50001, 50011], [51001, 51012]]);
  const after = keepAfter(keep, result.swaps);
  assert.deepEqual(after, { printing: [], condition: [50001, 50011], language: [] });
  const now = await readCart(client);
  assert.equal((await optimize({ client, cart: now, settings: { ...loose, keep: after } })).result.moved, 0);
  assert.equal((await optimize({ client, cart: now, settings: { ...loose, keep } })).result.moved, 1, 'without it the condition would get worse');
});

test('a kept card and a free one of the same name never count on the same copy', async () => {
  for (const [first, second] of [[0, 1], [1, 0]]) {
    // Card 1 from both sets. The one from set 1 stays in its set, the other one can be any.
    const inCart = [{ sku: 50001, seller: 0, price: 300, inCart: 1 }, { sku: 50011, seller: 1, price: 300, inCart: 1 }];
    const shop = smallShop({ cards: 1 }, [inCart[first], inCart[second], { sku: 50001, seller: 2, price: 100 }]);
    const client = clientFor(shop);
    const cart = await readCart(client);
    const settings = { anySet: true, keep: { printing: [50001], condition: [] } };
    const { result } = await optimize({ client, cart, settings });
    assert.equal(result.after.total, 100 + 300 + 2 * 149);
    assert.deepEqual((await reach(client, cart, result.target)).notAdded, []);
    assert.equal(shop.total().total, result.after.total);
    assert.ok(held(shop).some(([sku]) => sku === 50001));
  }
});

test('a copy in the cart stays with the card it is there for', async () => {
  for (const [first, second] of [[0, 1], [1, 0]]) {
    for (const price of [90, 100, 110]) {
      // Both cards could be the copy of seller 0, which is part of the plan, or the one of seller 2.
      const inCart = [{ sku: 50001, seller: 0, price: 100, inCart: 1 }, { sku: 50011, seller: 1, price: 300, inCart: 1 }];
      const shop = smallShop({ cards: 1 }, [inCart[first], inCart[second], { sku: 50001, seller: 2, price }]);
      const client = clientFor(shop);
      const settings = { anySet: true, keep: { printing: [50001], condition: [] } };
      const { result } = await optimize({ client, cart: await readCart(client), settings });
      assert.equal(result.after.total, 100 + price + 2 * 149);
      const cards = result.after.packages.flatMap((p) => p.cards).map((c) => [c.item.sku, c.from?.sku, c.offer.sku, c.offer.sellerKey]);
      assert.deepEqual(cards.sort(), [[50001, undefined, 50001, shop.sellers[0].sellerKey], [50011, 50011, 50001, shop.sellers[2].sellerKey]]);
      assert.equal(result.moved, 1);
    }
  }
});

test('when a kept printing sells out during the move, no other one takes its place', async () => {
  const shop = smallShop({}, [
    { sku: 50001, seller: 0, price: 300, inCart: 1 },
    { sku: 50011, seller: 1, price: 250, inCart: 1 },
    { sku: 50001, seller: 2, price: 100 },
    { sku: 50011, seller: 2, price: 100 },
  ]);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: { anySet: true, keep: { printing: [50001], condition: [] } } });
  assert.equal(result.moved, 2);
  shop.listings[2].quantity = 0;
  const { notAdded } = await reach(client, cart, result.target);
  assert.equal(notAdded.length, 1);
  assert.deepEqual(held(shop), [[50001, 0], [50011, 2]]);
});

test("who got TCGplayer's last copy in the cart keeps it, and without that row the other seller gets it", async () => {
  // One copy for two rows at the same price: the first row ships with Direct, seller 1 ships the other one.
  for (const [price, ofCard1] of [[55, 50 + 399 + 50 + 149], [40, 50 + 399 + 40 + 149]]) {
    const shop = smallShop({}, [
      { sku: 50001, seller: 0, price: 50, inCart: 1, direct: true },
      { sku: 50001, seller: 1, price: 50, inCart: 1, direct: true },
      { sku: 50001, seller: 2, price },
      { sku: 51001, seller: 3, price: 200, inCart: 1 },
      { sku: 51001, seller: 4, price: 100 },
    ]);
    shop.inventory.set(50001, 1);
    const client = clientFor(shop);
    const cart = await readCart(client);
    assert.equal(cart.summary.total, 50 + 399 + 50 + 149 + 200 + 149);
    const { result } = await optimize({ client, cart, settings: {} });
    assert.equal(result.after.total, ofCard1 + 100 + 149);
    await reach(client, cart, result.target);
    assert.equal(shop.total().total, result.after.total);
  }
});

test('where the quick search can plan nothing, it does not keep the exact solver waiting', async () => {
  const shop = smallShop({ cards: 1 }, [
    { sku: 50001, seller: 0, price: 50, inCart: 1, direct: true },
    { sku: 50001, seller: 1, price: 60, inCart: 1, direct: true },
    { sku: 50001, seller: 2, price: 55 },
  ]);
  shop.inventory.set(50001, 1);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { session } = await optimize({ client, cart, settings: {} });
  const start = performance.now();
  // Without the copy of seller 0, Direct would ship the one that stays, for more than seller 1.
  const { result } = await adjust(session, { locks: new Set([keyOf(cart.items[1])]) });
  assert.equal(result.after.total, cart.summary.total);
  assert.ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`);
});

test('the same choice again leads to the same plan, even without time to search', async () => {
  // Seller 0 has to stay and has one more copy. The plan doesn't use it, because seller 2 is cheaper.
  const shop = smallShop({}, [
    { sku: 50001, seller: 0, price: 121, quantity: 2, inCart: 1, direct: true },
    { sku: 50001, seller: 1, price: 100, inCart: 1 },
    { sku: 50001, seller: 2, price: 50 },
    { sku: 51001, seller: 2, price: 100, inCart: 1 },
  ]);
  shop.inventory.set(50001, 5);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const locks = new Set([keyOf(cart.items[0])]);
  const { session } = await optimize({ client, cart, settings: {} });
  const first = await adjust(session, { locks });
  assert.equal(first.result.after.total, 121 + 399 + 50 + 100 + 149);
  const second = await adjust(first.session, { locks }, { timeMs: 0 });
  assert.equal(second.result.after.total, first.result.after.total);
});

test('keeping a card asks for little, and letting it go for nothing', async () => {
  const shop = new FakeTCG({ seed: 12, cards: 30, sellers: 400, printings: 4 });
  fill(shop);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { session, result } = await optimize({ client, cart, settings: { anySet: true, condition: 3 } });
  const changed = result.after.packages.flatMap((p) => p.cards).find((c) => c.from && c.from.productId !== c.offer.productId);
  const start = client.sent;
  const kept = await adjust(session, { keep: { printing: [changed.from.sku], condition: [] } });
  assert.ok(client.sent - start <= 8, `${client.sent - start} requests to keep a printing`);
  assert.ok(kept.result.after.total >= result.after.total);
  assert.ok(kept.result.after.packages.flatMap((p) => p.cards).every((c) => c.item.sku !== changed.from.sku || c.offer.productId === changed.from.productId));
  const sent = client.sent;
  const { result: again } = await adjust(kept.session, { keep: { printing: [], condition: [] } });
  assert.equal(client.sent, sent);
  assert.equal(again.after.total, result.after.total);
});

// --- Other languages -----------------------------------------------------------------------------

/** The SKU of the same card in another language, see FakeTCG. */
const japanese = (sku) => 2e6 + sku;
const chinese = (sku) => 3e6 + sku;
/** Two cards from two sellers. A third has both in English, and card 1 for less in two other languages. */
const spoken = [
  { sku: 50001, seller: 0, price: 200, inCart: 1 },
  { sku: 51001, seller: 1, price: 200, inCart: 1 },
  { sku: 50001, seller: 2, price: 150 },
  { sku: chinese(50001), seller: 2, price: 120 },
  { sku: japanese(50001), seller: 2, price: 100 },
  { sku: japanese(50011), seller: 2, price: 80 },
  { sku: 51001, seller: 2, price: 150 },
];

test('without permission no other language is asked for or bought', async () => {
  for (const anySet of [false, true]) {
    const shop = smallShop({ foreign: 1 }, spoken);
    const asked = new Set();
    shop.intercept = (method, path, data) => {
      const { language } = data?.filters?.term.sellerStatus ? data.filters.term : (data?.listingSearch?.filters.term ?? {});
      if (language) asked.add(language.join());
      return undefined;
    };
    const client = clientFor(shop);
    const { result } = await optimize({ client, cart: await readCart(client), settings: { anySet } });
    assert.equal(result.after.total, 150 + 150 + 149);
    assert.deepEqual([...asked], ['English']);
  }
});

test('other languages count if they are allowed, and only those', async () => {
  for (const [settings, sku, price] of [
    [{ languages: ['Japanese'] }, japanese(50001), 100],
    [{ languages: ['Chinese (S)'] }, chinese(50001), 120],
    [{ languages: ['Chinese (S)', 'Japanese'] }, japanese(50001), 100],
    [{ languages: ['Japanese'], anySet: true }, japanese(50011), 80],
    [{ languages: ['Korean'] }, 50001, 150],
    [{ languages: ['Chinese (S)', 'Japanese'], keep: { language: [50001] } }, 50001, 150],
    [{ languages: ['Japanese'], anySet: true, keep: { printing: [50001] } }, japanese(50001), 100],
  ]) {
    const what = JSON.stringify(settings);
    const shop = smallShop({ foreign: 1 }, spoken);
    const client = clientFor(shop);
    const cart = await readCart(client);
    const { session, result } = await optimize({ client, cart, settings });
    assert.equal(result.after.total, price + 150 + 149, what);
    assert.deepEqual((await reach(client, cart, result.target)).notAdded, []);
    assert.deepEqual(held(shop), [[51001, 2], [sku, 2]].sort((a, b) => a[0] - b[0]), what);
    assert.equal(shop.total().total, result.after.total);
    await reach(client, cart, result.undo);
    assert.deepEqual(held(shop), [[50001, 0], [51001, 1]]);
    // Whoever changes their mind about a single card gets the plan with this card in English.
    const english = await adjust(session, { keep: { language: [50001] } });
    assert.equal(english.result.after.total, 150 + 150 + 149);
    assert.equal((await adjust(english.session, { keep: settings.keep ?? {} })).result.after.total, result.after.total);
  }
});

test('a card in another language stays what it is, unless it may change to English', async () => {
  const inCart = { sku: japanese(50001), seller: 0, price: 300, inCart: 1 };
  for (const [languages, sku] of [[[], japanese(50001)], [['English'], 50001]]) {
    const shop = smallShop({ cards: 1, foreign: 1 }, [inCart, { sku: 50001, seller: 1, price: 100 }, { sku: japanese(50001), seller: 2, price: 150 }]);
    const client = clientFor(shop);
    const cart = await readCart(client);
    assert.equal(cart.items[0].language, 'Japanese');
    const { result } = await optimize({ client, cart, settings: { languages } });
    await reach(client, cart, result.target);
    assert.deepEqual(held(shop).map(([held]) => held), [sku]);
  }
});

test('for the same price a card stays in its language, even if the other copy is in a better condition', async () => {
  const shop = smallShop({ cards: 1, foreign: 1 }, [
    { sku: 50002, seller: 0, price: 300, inCart: 1 },
    { sku: japanese(50001), seller: 1, price: 100 },
    { sku: 50002, seller: 1, price: 100 },
  ]);
  const client = clientFor(shop);
  const { result } = await optimize({ client, cart: await readCart(client), settings: { languages: ['Japanese'] } });
  assert.deepEqual(result.swaps, []);
  assert.equal(result.after.total, 100 + 149);
});

test('two copies that only change sellers are not said to swap their languages', async () => {
  for (const order of [[0, 1, 2, 3], [1, 0, 2, 3], [0, 1, 3, 2]]) {
    const listings = [
      { sku: 50001, seller: 0, price: 300, inCart: 1 },
      { sku: japanese(50001), seller: 1, price: 300, inCart: 1 },
      { sku: 50001, seller: 2, price: 100 },
      { sku: japanese(50001), seller: 2, price: 110 },
    ];
    const shop = smallShop({ cards: 1, foreign: 1 }, order.map((i) => listings[i]));
    const client = clientFor(shop);
    const { result } = await optimize({ client, cart: await readCart(client), settings: { languages: ['English', 'Japanese'] } });
    assert.equal(result.moved, 2);
    assert.deepEqual(result.swaps, []);
  }
});

test('when a card kept in its language sells out during the move, no copy in another one takes its place', async () => {
  const shop = smallShop({ cards: 1, foreign: 1 }, [
    { sku: 50001, seller: 0, price: 300, inCart: 1 },
    { sku: japanese(50001), seller: 1, price: 250, inCart: 1 },
    { sku: 50001, seller: 2, price: 100 },
    { sku: japanese(50001), seller: 2, price: 100 },
  ]);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: { languages: ['English'], keep: { language: [50001] } } });
  assert.equal(result.moved, 2);
  shop.listings[2].quantity = 0;
  assert.equal((await reach(client, cart, result.target)).notAdded.length, 1);
  assert.deepEqual(held(shop), [[50001, 0], [japanese(50001), 2]]);
});

test('settings and moves stored by an earlier version, without languages, still work', async () => {
  assert.deepEqual(keepAfter({ printing: [50001], condition: [] }, [[50001, 50002]]), { printing: [50001, 50002], condition: [], language: [] });
  const shop = smallShop({}, versions);
  const client = clientFor(shop);
  const cart = await readCart(client);
  const { result } = await optimize({ client, cart, settings: { ...loose, keep: { printing: [50001], condition: [] } } });
  const before = ({ listings, needs }) => ({ listings: listings.map(({ language, ...x }) => x), needs: needs.map(({ languages, ...x }) => x) });
  assert.deepEqual((await reach(client, cart, before(result.target))).notAdded, []);
  assert.equal(shop.total().total, result.after.total);
  await reach(client, cart, before(result.undo));
  assert.deepEqual(held(shop), [[50001, 0], [51001, 1]]);
});

// --- What else could I add? ----------------------------------------------------------------------

test('says where a few more dollars make shipping free, and the shop agrees', async () => {
  for (const [direct, options, expected] of [
    [4000, {}, { 0: [142, 149], direct: [1000, 399] }],
    [3999, {}, { 0: [142, 149] }], // more than ten dollars away
    [4000, { subscriber: true }, { 0: [142, 149] }],
  ]) {
    const shop = smallShop({ cards: 4, ...options }, [
      { sku: 50001, seller: 0, price: 358, inCart: 1 },
      { sku: 51001, seller: 1, price: 358, inCart: 1 },
      { sku: 52001, seller: 2, price: 500, inCart: 1 },
      { sku: 53001, seller: 3, price: direct, inCart: 1, direct: true },
    ]);
    shop.sellers[1].over = 99; // cheaper from $5 on, but never free
    const client = clientFor(shop);
    const cart = await readCart(client);
    const { result } = await optimize({ client, cart, settings: {} });
    for (const { packages } of [result.before, result.after]) {
      const said = packages.filter((p) => p.extra).map((p) => [p.key === 'direct' ? p.key : shop.sellers.findIndex((s) => s.sellerKey === p.key), [p.extra.missing, p.extra.shipping]]);
      assert.deepEqual(Object.fromEntries(said), expected);
    }
    for (const [seller, [missing, shipping]] of Object.entries(expected)) {
      const isDirect = seller === 'direct';
      const bill = (price) => {
        const before = shop.total().total;
        shop.put(shop.addListing({ sku: 50011, seller: shop.sellers[isDirect ? 4 : seller], price, quantity: 1, direct: isDirect }));
        const after = shop.total().total;
        shop.cart.pop();
        return after - before;
      };
      assert.equal(bill(missing), missing - shipping);
      assert.equal(bill(missing - 1), missing - 1, 'a cent less is not enough');
    }
  }
});

test('links to the shop of a seller, in the game of the package', () => {
  const shop = (key, name, ...games) => extraFor({ key, name, missing: 142, shipping: 149, items: games.map((game) => ({ game })) }).shop;
  const site = 'https://www.tcgplayer.com';
  assert.equal(shop('a1b2', "Zoë's Dice & Cards", 'space pirates', 'space pirates'), `${site}/sellers/Zo%C3%AB's-Dice-%26-Cards/a1b2?productLineName=space-pirates`);
  assert.equal(shop('a1b2', 'Odd Games', 'dice & dragons tcg'), `${site}/sellers/Odd-Games/a1b2?productLineName=dice-and-dragons-tcg`);
  assert.equal(shop('a1b2', 'Odd Games', 'space pirates', 'dice dragons'), `${site}/sellers/Odd-Games/a1b2`);
  assert.equal(shop('direct', 'TCGplayer Direct', 'dice dragons'), `${site}/search/dice-dragons/product?direct=true&productLineName=dice-dragons&view=grid`);
  assert.equal(shop('direct', 'TCGplayer Direct', 'space pirates', 'dice dragons'), `${site}/search/all/product?direct=true&view=grid`);
});
