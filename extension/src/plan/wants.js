/** What you want: one entry per card, however many sellers it is spread over right now. */
import { CONDITIONS, isEstablished, keyOf } from '../tcg/listing.js';

/** Games where cards with the same name are the same card. In Pokémon, for example, they aren't. */
const SAME_NAME_SAME_CARD = new Set(['magic', 'yugioh']);
/** Printings that aren't a real replacement: not tournament legal, oversized, or no card at all. */
const NOT_THE_SAME = /world championship|collector'?s'? edition|international edition|30th anniversary|art series|oversize|token|minigame/i;

/**
 * What TCGplayer adds to a name to tell versions of a card apart: "(0245)", "(ELD)", "(Borderless)",
 * "(L5DD-ENC09)", "(Secret Rare)". Other brackets can mean another card, as in "Erase (Not the
 * Urza's Legacy One)", or one that isn't legal to play, so they count as part of the name.
 */
const VERSION = {
  magic: /^(\d+[a-z]?|[A-Z\d]{3}|(.+ )?(Borderless|Showcase|Extended Art|Full Art|Alternate Art|Retro Frame|Foil|Foil Etched)|Future Sight|White Border|Schematic)$/,
  yugioh: /^([A-Z\d]+-[A-Z\d]+|[A-Z]{1,4}|(.+ )?(Rare|Art|Stamp|Misprint)|Common|Secret|Starfoil|Shatterfoil|Duel Terminal|Red|Blue|Green|Purple|Bronze|Silver)$/,
};

/** "Sol Ring (0245)" and "Sol Ring (Borderless) (Surge Foil)" -> "Sol Ring" */
export function cardName(name, game) {
  const [, short, note] = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim()) ?? [];
  return note && VERSION[game]?.test(note) ? cardName(short, game) : name.trim();
}

/** Whether other printings of this card can stand in for it. */
export const canChangeSet = ({ movable, game, setName, name }) =>
  movable && SAME_NAME_SAME_CARD.has(game) && !NOT_THE_SAME.test(`${setName} ${name}`);

/**
 * Cards in the cart that keep their printing or condition whatever the settings allow for the
 * others, by SKU number: the same product, printing, language and condition are one card here.
 * @typedef {{ printing: number[], condition: number[] }} Keep
 */

/** What the settings allow for one card. `limit`: worst condition as TCGplayer's number. */
export const rulesFor = (item, { anySet, condition, keep }) => ({
  anySet: anySet && canChangeSet(item) && !keep.printing.includes(item.sku),
  limit: Math.max(item.conditionId, keep.condition.includes(item.sku) ? 0 : condition),
});

/** What a card keeps only because you said so: 'printing', 'condition', both or nothing. */
export function keptOf(item, settings) {
  const mine = rulesFor(item, settings);
  const others = rulesFor(item, { ...settings, keep: { printing: [], condition: [] } });
  return [mine.anySet !== others.anySet && 'printing', mine.limit !== others.limit && 'condition'].filter(Boolean);
}

/**
 * What to keep once cards were replaced: copies that take the place of kept ones are kept as well.
 * @param {Keep} keep
 * @param {[number, number][]} swaps old and new SKU
 * @returns {Keep}
 */
export function keepAfter(keep, swaps) {
  const follow = (skus) => [...new Set([...skus, ...swaps.filter(([old]) => skus.includes(old)).map(([, sku]) => sku)])];
  return { printing: follow(keep.printing), condition: follow(keep.condition) };
}

/** @param {import('../tcg/cart.js').Item[]} items */
export function makeWants(items, settings) {
  const wants = new Map();
  for (const item of items) {
    if (!item.movable) continue;
    const { anySet, limit } = rulesFor(item, settings);
    const plain = cardName(item.name, item.game);
    const card = anySet ? `${item.game}/${plain}` : item.productId;
    const id = [card, item.printing, item.language, limit].join('|');
    let want = wants.get(id);
    if (!want) {
      want = {
        id,
        /** The same card, whatever the set and condition. Not all of it has to be acceptable here. */
        group: [item.game, plain, item.printing, item.language].join('|'),
        limit,
        anySet,
        name: anySet ? plain : item.name,
        game: item.game,
        product: { productId: item.productId, productName: item.name, setName: item.setName },
        filter: {
          printing: item.printing,
          language: item.language,
          conditions: CONDITIONS.slice(0, limit),
          sellers: settings.sellers,
        },
        items: [],
        /** Listings that fit, by keyOf(). */
        offers: new Map(),
        /** Sellers who have the card at a price we don't know. It is at least `floor`. */
        holders: new Set(),
        floor: Infinity,
        /** Any set: versions of the card by product number, with the price from which there can be more copies than we know. */
        versions: new Map(),
      };
      wants.set(id, want);
    }
    want.items.push(item);
  }
  return [...wants.values()];
}

/** Whether a listing or product is the card we want. */
export const isCard = (want, x) => (want.anySet ? isVersion(want, x) : x.productId === want.product.productId);

/** Whether a listing is an acceptable copy of the card. */
export const fits = (want, offer) =>
  offer.printing === want.filter.printing &&
  offer.language === want.filter.language &&
  want.filter.conditions.includes(offer.condition) &&
  (want.filter.sellers !== 'verified' || offer.verified) &&
  (want.filter.sellers !== 'established' || isEstablished(offer)) &&
  isCard(want, offer);

/** Whether a product is the card we want, from any set. */
export const isVersion = (want, { name, setName }) => cardName(name, want.game) === want.name && !NOT_THE_SAME.test(setName);

/** How many copies may move. `locks`: listings that have to stay where they are. */
export const demandOf = (want, locks) =>
  want.items.reduce((sum, item) => sum + (locks?.has(keyOf(item)) ? 0 : item.quantity), 0);
