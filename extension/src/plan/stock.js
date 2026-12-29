/**
 * How many copies TCGplayer Direct has of a card. The search can be hours behind with this, the cart
 * never is. So what the cart shows counts for every seller of the card, and is remembered for a
 * while: otherwise the next plan would fall for the same listing again.
 */
import { keyOf } from '../tcg/listing.js';
import { directPrice } from '../tcg/market.js';

const REMEMBER = 12 * 60 * 60_000;

/** @typedef {Map<number, { least: number, most?: number, at: number }>} Stock by SKU: at least and at most so many copies */

/** @param {[number, object][]} [stored] the entries of an earlier Stock @returns {Stock} */
export const recall = (stored = [], now = Date.now()) => new Map(stored.filter(([, fact]) => now - fact.at < REMEMBER));

/**
 * Notes what a cart proves. A card that ships with Direct is in stock. If nothing from a seller ships
 * with Direct although all of it should, a card is missing, most likely the one with the fewest copies.
 * @param {Stock} stock is changed
 * @param {import('../tcg/cart.js').Item[]} items
 * @param {Map<string, import('../tcg/market.js').Offer>} [seen] listings by keyOf()
 */
export function learnStock(stock, items, seen = new Map(), now = Date.now()) {
  const used = new Map();
  for (const i of items) if (i.direct && !i.consigned) used.set(i.sku, (used.get(i.sku) ?? 0) + i.quantity);
  for (const [sku, copies] of used) {
    const { least = 0, most } = stock.get(sku) ?? {};
    stock.set(sku, { least: Math.max(least, copies), ...(most >= copies ? { most } : {}), at: now });
  }
  for (const rows of Map.groupBy(items.filter((i) => !i.direct), (i) => i.sellerKey).values()) {
    const spare = rows.map((i) => {
      const offer = seen.get(keyOf(i));
      return offer ? withStock(offer, stock).limit - (used.get(i.sku) ?? 0) - i.quantity : -1;
    });
    const fewest = Math.min(...spare);
    // Below 0 it is no surprise. Consignment cards, with a limit of Infinity, need no stock.
    if (fewest < 0 || fewest === Infinity) continue;
    for (const [i, { sku, quantity }] of rows.entries()) {
      if (spare[i] > fewest) continue;
      const most = (used.get(sku) ?? 0) + quantity - 1;
      stock.set(sku, { least: Math.min(most, stock.get(sku)?.least ?? 0), most, at: now });
    }
  }
}

/** A listing as the cart would treat it. */
export function withStock(offer, stock) {
  const fact = stock.get(offer.sku);
  if (!fact || !offer.program) return offer;
  const limit = Math.min(fact.most ?? Infinity, Math.max(fact.least, offer.limit));
  const eligible = limit > 0;
  return { ...offer, limit, eligible, price: eligible ? directPrice(offer.own) : offer.own };
}
