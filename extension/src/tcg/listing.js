/** What the cart and the market data have in common: money, conditions, listings and packages. */

/** Money is in whole cents everywhere except in TCGplayer's own answers. */
export const cents = (dollars) => Math.round(Number(dollars) * 100);

/** Best first. TCGplayer numbers them 1 to 5 in this order. */
export const CONDITIONS = ['Near Mint', 'Lightly Played', 'Moderately Played', 'Heavily Played', 'Damaged'];

/** What TCGplayer sells cards in, the way it spells them. English first, then the most common ones. */
export const LANGUAGES = ['English', 'Japanese', 'Chinese (S)', 'Chinese (T)', 'Korean', 'Russian', 'German', 'French', 'Italian', 'Spanish', 'Portuguese'];

/**
 * "Near Mint Foil - Japanese" -> { condition: 'Near Mint', conditionId: 1, language: 'Japanese' }.
 * `conditionId` is 0 for anything that isn't a graded single, such as "Unopened".
 */
export function parseCondition(text = '') {
  const index = CONDITIONS.findIndex((c) => text.startsWith(c));
  const dash = text.lastIndexOf(' - ');
  return {
    condition: index < 0 ? text : CONDITIONS[index],
    conditionId: index + 1,
    language: dash < 0 ? 'English' : text.slice(dash + 3),
  };
}

/**
 * Same listing = same key, in the cart and in the market data. Whether it ships with TCGplayer
 * Direct is left out on purpose: that depends on what else is in the cart (see core/direct.js).
 */
export const keyOf = ({ sku, sellerKey, custom }) => [sku, sellerKey, custom || ''].join('|');

/** Whether many others have bought from this seller and were happy with it. */
export const isEstablished = ({ sales, rating }) => sales >= 100 && rating >= 98;

/** All TCGplayer Direct cards share one shipping charge, whoever sells them. */
export const DIRECT = 'direct';
/** Cards with the same package key share one shipping charge. */
export const packageKey = ({ direct, sellerKey }) => (direct ? DIRECT : sellerKey);
