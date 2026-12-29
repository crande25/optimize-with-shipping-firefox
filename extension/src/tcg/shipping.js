/** What TCGplayer charges for shipping, by the same rules as its cart page. Money is in whole cents. */
import { cents, packageKey } from './listing.js';

const SHIPPING = 'https://mpapi.tcgplayer.com/v2/seller/shippinginfo';
const PAGE = 50;

/** TCGplayer Direct's seller number in the shipping tables. The rate is only used if that lookup fails. */
export const DIRECT_ID = -1;
export const DIRECT_RATE = { under: 399, over: 0, threshold: 5000 };
/** Subscribers pay nothing for Direct orders within the US, however small. */
export const FREE = { under: 0, over: 0, threshold: 0 };
/** Normal orders below this pay at least the small-order charge, at or above it the seller's own rate. */
export const THRESHOLD = 500;
export const SMALL_ORDER = 149;

/** @typedef {{ under: number, over: number, threshold: number, name?: string }} Rate */

/** Used when TCGplayer gives no rate for a seller. */
export const GUESS = { under: SMALL_ORDER, over: SMALL_ORDER, threshold: THRESHOLD };

/** Official rate of the package an item ships in, undefined if unknown. */
export const knownRate = (rates, { direct, sellerId }) => (direct ? (rates.get(DIRECT_ID) ?? DIRECT_RATE) : rates.get(sellerId));

/**
 * Official shipping rates.
 * @param {Map<number, number>} sellers sellerId -> shipping category of the largest item
 * @returns {Promise<Map<number, Rate>>}
 */
export async function shippingRates(client, sellers, { country = 'US', signal } = {}) {
  const rates = new Map();
  const list = [...sellers].map(([sellerId, category]) => ({ sellerId, largestShippingCategoryId: category }));
  for (let i = 0; i < list.length; i += PAGE) {
    const answer = await client.post(
      `${SHIPPING}?countryCode=${encodeURIComponent(country)}`,
      list.slice(i, i + PAGE),
      { signal, cache: true },
    );
    for (const s of (answer?.results ?? []).flat()) {
      const options = s.sellerShippingOptions ?? [];
      const o = options.find((x) => x.name === 'Standard') ?? options[0];
      if (!o) continue;
      rates.set(Number(s.sellerId), {
        under: cents(o.shippingPriceUnderThreshold),
        over: cents(o.shippingPriceOverThreshold),
        threshold: cents(o.thresholdPrice),
        name: s.displayName ?? '',
      });
    }
  }
  return rates;
}

/** The largest item of a seller decides the rate class. */
export function largestCategories(items) {
  const largest = new Map();
  for (const { sellerId, category, direct } of items) {
    const id = direct ? DIRECT_ID : sellerId;
    largest.set(id, Math.max(1, category, largest.get(id) ?? 1));
  }
  return largest;
}

/**
 * What a set of cart items costs, package by package. `missing`: how much more a package would have
 * to hold to ship for free, 0 if it does already or never will.
 * @param {(item: object) => Rate} rateOf
 */
export function costOf(items, rateOf) {
  const packages = [...Map.groupBy(items, packageKey)].map(([key, list]) => {
    const subtotal = list.reduce((sum, i) => sum + i.price * i.quantity, 0);
    const { under, over, threshold } = rateOf(list[0]);
    const shipping = subtotal >= threshold ? over : under;
    return { key, items: list, subtotal, shipping, missing: shipping && !over ? threshold - subtotal : 0 };
  });
  const sum = (field) => packages.reduce((n, p) => n + p[field], 0);
  const cards = sum('subtotal');
  const shipping = sum('shipping');
  return { cards, shipping, total: cards + shipping, packages };
}
