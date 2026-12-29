/** Reads what is for sale. Money is in whole cents. */
import { CONDITIONS, cents } from './listing.js';
import { SMALL_ORDER, THRESHOLD } from './shipping.js';

const SEARCH = 'https://mp-search-api.tcgplayer.com/v1';
/** Through Direct every card costs at least this much. */
export const directPrice = (price) => Math.max(40, price);
export const PAGE = 50;
/** Listings the search shows of each product, at most. */
const SHOWN = 3;

/**
 * @typedef {{ sku: number, productId: number, name: string, setName: string, sellerKey: string, sellerId: number,
 *   sellerName: string, program: boolean, eligible: boolean, price: number, own: number, stock: number, limit: number,
 *   condition: string, conditionId: number, printing: string, language: string, verified: boolean,
 *   sales: number, rating: number,
 *   rate: import('./shipping.js').Rate }} Offer
 *   `program`: ships with TCGplayer Direct as soon as that has stock of the card (see plan/stock.js).
 *   `eligible`: a Direct listing right now. `price`: as listed, for those with Direct's minimum.
 *   `own`: the seller's own price, which counts outside of Direct. `limit`: how many copies could
 *   ship with Direct. `rate`: shipping in the seller's own package as far as the listing tells.
 *   `sales`: of this seller, from 10,000 on rounded down. `rating`: positive feedback in percent, 0 = none yet.
 */

/** One listing as the optimizer sees it, or null for kinds it must not touch. */
export function toOffer(row, product = {}) {
  if (row.listingType && row.listingType !== 'standard') return null; // photo listings are one of a kind
  if (row.channelId) return null; // other sales channels fail silently when added
  const eligible = Boolean(row.directListing);
  const own = cents(row.sellerPrice ?? row.price);
  const price = eligible ? directPrice(cents(row.price)) : cents(row.price);
  const over = cents(row.sellerShippingPrice ?? 0);
  // `shippingPrice` is what this card alone would cost to ship: exact for ordinary cards below
  // the threshold, no help for dearer ones and Direct.
  const under = !eligible && price < THRESHOLD ? cents(row.shippingPrice ?? 0) : Math.max(SMALL_ORDER, over);
  const conditionId = CONDITIONS.indexOf(row.condition) + 1;
  if (!(price > 0) || !conditionId) return null;
  return {
    sku: Number(row.productConditionId),
    productId: Number(row.productId ?? product.productId),
    name: product.productName ?? '',
    setName: product.setName ?? '',
    sellerKey: row.sellerKey,
    sellerId: Number(row.sellerId),
    sellerName: row.sellerName ?? '',
    program: Boolean(row.directSeller && row.directProduct),
    eligible,
    price,
    own: eligible ? Math.min(price, own || price) : price,
    stock: Number(row.quantity) || 0,
    // TCGplayer counts its Direct stock per card, for all sellers together. Consignment listings
    // are in its warehouse anyway.
    limit: !eligible ? 0 : (row.sellerPrograms ?? []).includes('Consignment') ? Infinity : Number(row.directInventory) || 0,
    condition: row.condition,
    conditionId,
    printing: row.printing ?? '',
    language: row.language ?? 'English',
    verified: Boolean(row.verifiedSeller),
    sales: parseInt(row.sellerSales, 10) || 0, // "50000+", or "NA" for new sellers
    rating: Number(row.sellerRating) || 0,
    rate: { under, over, threshold: THRESHOLD },
  };
}

const listingTerm = ({ printing, language, conditions, sellers }) => ({
  sellerStatus: 'Live',
  channelId: 0,
  ...(printing ? { printing: [printing] } : {}),
  ...(language ? { language: [language] } : {}),
  ...(conditions ? { condition: conditions } : {}),
  ...(sellers === 'verified' ? { verifiedSeller: true } : {}),
});

/**
 * The 50 cheapest listings of one product, plus every seller who has it.
 * With `sellerKeys`, only listings of those sellers.
 */
export async function listings(client, product, filter, { sellerKeys = [], country = 'US', signal } = {}) {
  const answer = await client.post(
    `${SEARCH}/product/${product.productId}/listings`,
    {
      filters: {
        term: { ...listingTerm(filter), ...(sellerKeys.length ? { sellerKey: sellerKeys } : {}) },
        range: { quantity: { gte: 1 } },
        exclude: { channelExclusion: 0 },
      },
      from: 0,
      size: PAGE,
      sort: { field: 'price', order: 'asc' },
      context: { shippingCountry: country, cart: {} },
      aggregations: ['sellerKey'],
    },
    { signal, cache: true },
  );
  const page = answer?.results?.[0] ?? {};
  const rows = page.results ?? [];
  const last = rows.at(-1);
  return {
    offers: rows.map((r) => toOffer(r, product)).filter(Boolean),
    holders: (page.aggregations?.sellerKey ?? []).map((x) => x.value),
    // Everything not shown costs at least this much.
    floor: last && (page.totalResults ?? 0) > rows.length ? cents(last.price) : Infinity,
  };
}

/**
 * Products matching `term` with up to three listings each: the cheapest one from Direct, if there is
 * any, then the cheapest others including their shipping. One call covers a whole cart at one
 * seller, or every Direct price.
 * @param {{ text?: string, bestFirst?: boolean, listing?: object, country?: string, from?: number, signal?: AbortSignal }} [options]
 *   `text`: a card name. Also finds cards with similar names. `bestFirst`: best matches first
 *   instead of cheapest cards first.
 */
export async function search(client, term, filter, { text = '', bestFirst = false, listing = {}, country = 'US', from = 0, signal } = {}) {
  const answer = await client.post(
    `${SEARCH}/search/request?q=${encodeURIComponent(text)}&isList=true`,
    {
      algorithm: 'sales_dismax',
      from,
      size: PAGE,
      filters: { term, range: {}, match: text ? { productName: text } : {} },
      listingSearch: {
        context: { cart: {} },
        filters: {
          term: { ...listingTerm(filter), ...listing },
          range: { quantity: { gte: 1 } },
          exclude: { channelExclusion: 0 },
        },
      },
      context: { cart: {}, shippingCountry: country, userProfile: {} },
      settings: { useFuzzySearch: false, didYouMean: {} },
      sort: bestFirst ? {} : { field: 'market-price', order: 'asc' },
    },
    { signal, cache: true },
  );
  const page = answer?.results?.[0] ?? {};
  const products = (page.results ?? []).map(({ listings: rows = [], ...p }) => ({
    productId: Number(p.productId),
    name: p.productName ?? '',
    setName: p.setName ?? '',
    offers: rows.map((r) => toOffer(r, p)).filter(Boolean),
    // Copies that aren't shown cost at least this much, going by sellers with the lowest shipping.
    floor: rows.length < SHOWN ? Infinity : cents(rows.at(-1).price + (rows.at(-1).shippingPrice ?? 0)) - SMALL_ORDER,
  }));
  return { total: page.totalResults ?? 0, products, offers: products.flatMap((p) => p.offers) };
}
