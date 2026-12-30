/** Reads and changes the TCGplayer cart. Money is in whole cents. */
import { Failed } from './client.js';
import { cents, keyOf, parseCondition } from './listing.js';
import { DIRECT_ID, FREE, GUESS, costOf, knownRate, largestCategories, shippingRates } from './shipping.js';

const GATEWAY = 'https://mpgateway.tcgplayer.com/v1/cart';
const USER = 'https://mpapi.tcgplayer.com/v2/user';
const SKUS = 'https://mp-search-api.tcgplayer.com/v1/product/getProductForSkus';

/**
 * @typedef {{ id: number, sku: number, sellerKey: string, sellerId: number, direct: boolean, consigned: boolean, custom: string,
 *   quantity: number, available: number, price: number, own: number, name: string, setName: string,
 *   productId: number, printing: string, condition: string, conditionId: number, language: string,
 *   game: string, category: number, movable: boolean }} Item
 *   `direct`: ships with TCGplayer Direct as things are, which other cards in the cart can change.
 *   `consigned`: lies in TCGplayer's warehouse for its seller, apart from Direct's own stock.
 *   `price`: right now. `own`: what the seller charges outside of Direct.
 * @typedef {{ key: string, country: string, items: Item[], rates: Map<number, import('./shipping.js').Rate>,
 *   summary: { cards: number, shipping: number, total: number, packages: number } }} Cart
 */

/**
 * Reads the cart you see: the one the page has loaded if that is known, else the one of your
 * account, else the one this browser has for visitors. The total is worked out from the cards and
 * the official shipping rates, as the cart page does. TCGplayer also offers a finished summary, but
 * that lags behind when cards switch between Direct and their seller.
 * @param {{ shown?: { key?: string, country?: string }, cookie?: string, signal?: AbortSignal }} [options]
 * @returns {Promise<Cart>}
 */
export async function readCart(client, { shown = {}, cookie = globalThis.document?.cookie ?? '', signal } = {}) {
  const user = (await client.get(USER, { signal }))?.results?.[0] ?? {};
  const key = shown.key || user.cartKey || /(?:^|;\s*)StoreCart_PRODUCTION=CK=([0-9a-f]+)/i.exec(cookie)?.[1] || '';
  const cart = { key, country: shown.country || user.shippingCountry || 'US', items: [], rates: new Map() };
  if (key) {
    cart.items = await readItems(client, cart, { signal }).catch((error) => {
      if (error instanceof Failed && error.status === 404) return []; // this cart no longer exists
      throw error;
    });
  }
  if (cart.items.length) {
    const sellers = new Map([[DIRECT_ID, 1], ...largestCategories(cart.items)]);
    cart.rates = await shippingRates(client, sellers, { country: cart.country, signal });
    if (user.isSubscriber && cart.country === 'US') cart.rates.set(DIRECT_ID, FREE);
  }
  const { packages, ...sums } = costOf(cart.items, (item) => knownRate(cart.rates, item) ?? GUESS);
  cart.summary = { ...sums, packages: packages.length };
  return cart;
}

/**
 * The lines of the cart with the card each one stands for. Only looks: the request the page makes
 * would also move sold-out cards to "Saved for later".
 */
export async function readItems(client, { key, country }, { signal } = {}) {
  const query = `validateForCheckout=false&countryCode=${encodeURIComponent(country)}`;
  const answer = await client.post(`${GATEWAY}/${key}/validatecart?${query}`, undefined, { signal });
  const rows = answer?.results?.[0]?.cartItems ?? [];
  const products = new Map();
  const skus = [...new Set(rows.map((r) => r.sku).filter(Boolean))];
  if (skus.length) {
    const found = await client.post(SKUS, skus, { signal, cache: true });
    for (const p of (found?.results ?? []).flat()) products.set(p.sku, p);
  }
  return rows.map((r) => {
    const p = products.get(r.sku) ?? {};
    const grade = parseCondition(p.condition);
    const custom = r.customListingKey || '';
    return {
      id: r.cartItemId,
      sku: r.sku,
      sellerKey: r.sellerKey,
      sellerId: r.sellerId,
      direct: Boolean(r.isDirect),
      consigned: Boolean(r.isConsignment),
      custom,
      quantity: r.quantity,
      available: r.sellerQuantityAvailable ?? r.quantity,
      price: cents(r.currentPrice ?? r.savedPrice ?? 0),
      own: cents(r.sellerOriginalPrice ?? r.currentPrice ?? r.savedPrice ?? 0),
      name: p.productName ?? 'Unknown item',
      setName: p.setName ?? '',
      productId: p.productId ?? 0,
      printing: p.printing ?? '',
      ...grade,
      game: String(p.productLineUrlName ?? '').toLowerCase(),
      category: p.shippingCategoryId ?? 1,
      // Sealed products, photo listings and gift cards stay where they are.
      movable: Boolean(p.productId && p.isSingle && !p.isSealed && grade.conditionId && !custom && !r.giftCardKey),
    };
  });
}

/** The cart holds as many different items as TCGplayer allows, so nothing can be added. */
export class CartFull extends Error {}

const TOO_MANY_ITEMS = 'CAPI-34';

/** Adds copies of a listing. Returns false if TCGplayer turned that down, usually because it sold. */
async function addItem(client, { key, country }, { sku, sellerKey, direct, price, quantity }, { signal } = {}) {
  const body = {
    sku,
    sellerKey,
    channelId: 0,
    requestedQuantity: quantity,
    price: price / 100,
    isDirect: direct,
    countryCode: country,
  };
  try {
    await client.post(`${GATEWAY}/${key}/item/add`, body, { signal });
    return true;
  } catch (error) {
    if (error.body?.errors?.[0]?.code === TOO_MANY_ITEMS) throw new CartFull('The cart is full.');
    // 401 means the sign-in has expired, which has nothing to do with this card.
    if (error instanceof Failed && error.status >= 400 && error.status < 500 && error.status !== 401) return false;
    throw error;
  }
}

async function setQuantity(client, { key }, id, quantity, { signal } = {}) {
  if (quantity > 0) {
    await client.post(`${GATEWAY}/${key}/item/${id}/update`, { requestedQuantity: quantity, channelId: 0 }, { signal });
  } else {
    await client.request('DELETE', `${GATEWAY}/${key}/item/${id}`, undefined, { signal });
  }
}

/**
 * What the cart should hold, for the cards a plan touches.
 * @typedef {{ sku: number, sellerKey: string, sellerId: number, direct: boolean, price: number,
 *   productId: number, conditionId: number, language: string, group: string, name: string, quantity: number }} Holding
 *   `quantity`: copies of this listing that should be in the cart, 0 = none.
 *   `group`: listings of the same card, from any set, in any condition and language.
 *   `direct`, `price`: as the shop lists it. In the cart both can differ, see core/direct.js.
 * @typedef {{ group: string, productId?: number, limit: number, languages?: string[], quantity: number }} Need
 *   How many copies of a card are wanted, the worst condition and the languages that are acceptable for
 *   them, and the only product, if it has to be a certain one. Moves stored by earlier versions name no
 *   languages: their groups have only one.
 * @typedef {{ listings: Holding[], needs: Need[] }} Target
 *   Every listing appears once.
 */

/**
 * Old copies that have to stay because a new one didn't make it into the cart: as few as possible,
 * the cheapest first, and none in another printing or language or a worse condition than asked for.
 * @param {(x: Holding) => { quantity: number, ready: number }} here copies in the cart, and those of
 *   them the seller can still deliver
 * @returns {Map<string, number>} listing -> copies
 */
function toKeep({ listings, needs }, here) {
  const keep = new Map();
  const stay = (x) => keep.set(keyOf(x), (keep.get(keyOf(x)) ?? 0) + 1);
  const copies = (x, n) => Array(Math.max(0, n)).fill(x);
  for (const [group, wanted] of Map.groupBy(needs, (n) => n.group)) {
    const mine = listings.filter((x) => x.group === group).sort((a, b) => a.price - b.price);
    const wishes = wanted.flatMap((n) => copies(n, n.quantity));
    const isCard = (wish, x) => (!wish.productId || wish.productId === x.productId) && (wish.languages?.includes(x.language) ?? true);
    const filled = [];
    /** Finds a wish for one more copy. Others may have to swap for it, but none of them goes without again. */
    const place = (x, tried = new Set()) => {
      const good = [...wishes.keys()].filter((i) => !tried.has(i) && isCard(wishes[i], x) && x.conditionId <= wishes[i].limit);
      const at = good.find((i) => !filled[i]) ?? good.find((i) => !tried.has(i) && tried.add(i) && place(filled[i], tried));
      if (at === undefined) return false;
      filled[at] = x;
      return true;
    };
    let open = wishes.length;
    const fill = (x) => open > 0 && place(x) && open-- > 0;
    for (const x of mine) copies(x, Math.min(x.quantity, here(x).ready)).forEach(fill);
    const spare = [];
    for (const x of [
      ...mine.flatMap((x) => copies(x, here(x).ready - x.quantity)),
      // Copies the seller has run out of come last: TCGplayer will say so and save them for later.
      ...mine.flatMap((x) => copies(x, here(x).quantity - Math.max(x.quantity, here(x).ready))),
    ]) {
      if (fill(x)) stay(x);
      else spare.push(x);
    }
    // Better a copy in a worse condition than none.
    wishes.forEach((wish, i) => {
      const at = filled[i] ? -1 : spare.findIndex((x) => isCard(wish, x));
      if (at >= 0) stay(...spare.splice(at, 1));
    });
  }
  return keep;
}

/**
 * Brings the listings named in `target` to the wanted quantities and leaves everything else alone.
 * Used to apply a plan, to finish one that was interrupted, and to undo it.
 *
 * New copies are added before old ones are removed, so an interruption can leave extra cards in
 * the cart but never lose one. Before anything is removed the cart is read again: old copies of a
 * card stay as long as the new ones aren't really there. If the cart gets full on the way, old
 * copies that are replaced already make room for the next ones. If a request fails, the cart is
 * read again and the rest is done from there.
 *
 * @param {Target} target
 * @returns {Promise<{ notAdded: { name: string, quantity: number }[] }>}
 */
export const reach = (client, cart, target, options) => client.insist(() => bring(client, cart, target, options));

async function bring(client, cart, target, { signal, onStep = () => {} } = {}) {
  const read = async () => new Map((await readItems(client, cart, { signal })).map((i) => [keyOf(i), i]));
  let items = await read();
  const here = (x) => {
    const { quantity = 0, available = 0 } = items.get(keyOf(x)) ?? {};
    return { quantity, ready: Math.min(quantity, available) };
  };
  const adds = target.listings.filter((x) => x.quantity > here(x).quantity);
  const cuts = target.listings.filter((x) => x.quantity < here(x).quantity);
  const steps = adds.length + cuts.length;
  const cut = new Set();
  for (let next = 0, full = null; ; full = null) {
    for (; next < adds.length && !full; full ?? next++) {
      const want = adds[next];
      onStep({ done: next + cut.size, steps, name: want.name, adding: true });
      await addItem(client, cart, { ...want, quantity: want.quantity - here(want).quantity }, { signal }).catch((error) => {
        if (!(error instanceof CartFull)) throw error;
        full = error;
      });
    }
    if (adds.length) items = await read();
    const keep = toKeep(target, here);
    let room = false;
    for (const old of cuts) {
      const item = items.get(keyOf(old));
      const quantity = old.quantity + (keep.get(keyOf(old)) ?? 0);
      if (!item || quantity >= item.quantity) continue;
      cut.add(old);
      onStep({ done: next + cut.size - 1, steps, name: old.name, adding: false });
      await setQuantity(client, cart, item.id, quantity, { signal });
      room ||= quantity === 0;
    }
    if (!full) break;
    if (!room) throw full;
  }
  onStep({ done: steps, steps, name: '', adding: false });
  return { notAdded: adds.map((x) => ({ name: x.name, quantity: x.quantity - here(x).ready })).filter((x) => x.quantity > 0) };
}
