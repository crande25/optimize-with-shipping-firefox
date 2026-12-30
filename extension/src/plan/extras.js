/** What else you could add: where a few more dollars would make shipping free. */
import { DIRECT } from '../tcg/listing.js';

const SITE = 'https://www.tcgplayer.com';
/** If more than this is missing, free shipping is too far away to mention it. */
const FEW_DOLLARS = 1000;

/** A game the way TCGplayer spells it in addresses: "dice & dragons tcg" -> "dice-and-dragons-tcg". */
const inAddress = (game) => game.replace('&', 'and').replace(/[^a-z\d]+/g, '-');

/**
 * TCGplayer's page with everything a seller has, or everything that ships with Direct. If all cards
 * of the package are from one game, it shows only that game.
 */
function shopOf({ key, name, items }) {
  const games = new Set(items.map((i) => inAddress((i.item ?? i).game)));
  const game = games.size === 1 ? [...games][0] : '';
  const only = game ? `productLineName=${game}` : '';
  if (key === DIRECT) return `${SITE}/search/${game || 'all'}/product?${['direct=true', only, 'view=grid'].filter(Boolean).join('&')}`;
  // The key alone would do, but the site forgets the game when it has to correct the name.
  return `${SITE}/sellers/${encodeURIComponent(name.replace(/\s+/g, '-'))}/${key}${only && `?${only}`}`;
}

/**
 * What it takes for a package to ship for free. Null if it already does, never will, or if more
 * than a few dollars are missing.
 * @param {{ key: string, name: string, shipping: number, missing: number, items: object[] }} p
 *   see costOf(). `items`: from the cart or from a plan.
 * @returns {{ missing: number, shipping: number, shop: string } | null}
 *   With cards for `missing` more, the `shipping` paid now is free. `shop`: where to find some.
 */
export function extraFor(p) {
  const { missing, shipping } = p;
  return missing > 0 && missing <= FEW_DOLLARS ? { missing, shipping, shop: shopOf(p) } : null;
}
