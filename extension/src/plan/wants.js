/** What you want: one entry per card, however many sellers it is spread over right now. */
import { CONDITIONS, isEstablished, keyOf } from '../tcg/listing.js';

/**
 * Games where cards with the same name are the same card, by TCGplayer's name for them. "Any set" depends
 * on that: elsewhere the same name can be another card, so cards of all other games keep their set.
 */
const SAME_NAME_SAME_CARD = new Set(['magic']);
/** Printings that aren't a real replacement: not tournament legal, oversized, or no card at all. */
const NOT_THE_SAME = /world championship|collector'?s'? edition|international edition|30th anniversary|art series|oversize|token|minigame/i;

/**
 * What TCGplayer adds to a name to tell versions of a card apart: "(0245)", "(ABC)", "(Borderless)".
 * Other brackets can mean another card, as in "Old Dragon (Not the Red One)", or one that isn't legal
 * to play, so they count as part of the name.
 */
const VERSION =
  /^(\d+[a-z]?|[A-Z\d]{3}|(.+ )?(Borderless|Showcase|Extended Art|Full Art|Alternate Art|Retro Frame|Foil|Foil Etched)|Future Sight|White Border|Schematic)$/;

/** "Old Dragon (0245)" and "Old Dragon (Borderless) (Silver Foil)" -> "Old Dragon" */
export function cardName(name, game) {
  const [, short, note] = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim()) ?? [];
  return note && SAME_NAME_SAME_CARD.has(game) && VERSION.test(note) ? cardName(short, game) : name.trim();
}

/** Whether other printings of this card can stand in for it. */
export const canChangeSet = ({ movable, game, setName, name }) =>
  movable && SAME_NAME_SAME_CARD.has(game) && !NOT_THE_SAME.test(`${setName} ${name}`);

/** What a card can keep while the others may change. */
export const KINDS = ['printing', 'condition', 'language'];

/**
 * Cards in the cart that keep their printing, condition or language whatever the settings allow for the
 * others, by SKU number: the same product, printing, language and condition are one card here. Settings
 * stored by earlier versions have no list for languages.
 * @typedef {{ printing?: number[], condition?: number[], language?: number[] }} Keep
 */
export const isKept = (keep, kind, { sku }) => Boolean(keep[kind]?.includes(sku));

/**
 * What the settings allow for one card. `limit`: worst condition as TCGplayer's number.
 * `languages`: its own, and those it may change to.
 */
export const rulesFor = (item, { anySet, condition, languages, keep }) => ({
  anySet: anySet && canChangeSet(item) && !isKept(keep, 'printing', item),
  limit: Math.max(item.conditionId, isKept(keep, 'condition', item) ? 0 : condition),
  languages: [...new Set([item.language, ...(isKept(keep, 'language', item) ? [] : languages)])].sort(),
});

/** What a card keeps only because you said so: some of KINDS, or nothing. */
export function keptOf(item, settings) {
  const mine = rulesFor(item, settings);
  const others = rulesFor(item, { ...settings, keep: {} });
  const differs = {
    printing: mine.anySet !== others.anySet,
    condition: mine.limit !== others.limit,
    language: mine.languages.length !== others.languages.length,
  };
  return KINDS.filter((kind) => differs[kind]);
}

/**
 * What to keep once cards were replaced: copies that take the place of kept ones are kept as well.
 * @param {Keep} keep
 * @param {[number, number][]} swaps old and new SKU
 * @returns {Keep}
 */
export function keepAfter(keep, swaps) {
  const follow = (skus = []) => [...new Set([...skus, ...swaps.filter(([old]) => skus.includes(old)).map(([, sku]) => sku)])];
  return Object.fromEntries(KINDS.map((kind) => [kind, follow(keep[kind])]));
}

/** @param {import('../tcg/cart.js').Item[]} items */
export function makeWants(items, settings) {
  const wants = new Map();
  for (const item of items) {
    if (!item.movable) continue;
    const { anySet, limit, languages } = rulesFor(item, settings);
    const plain = cardName(item.name, item.game);
    const card = anySet ? `${item.game}/${plain}` : item.productId;
    const id = [card, item.printing, languages, limit].join('|');
    let want = wants.get(id);
    if (!want) {
      want = {
        id,
        /** The same card, whatever the set, condition and language. Not all of it has to be acceptable here. */
        group: [item.game, plain, item.printing].join('|'),
        limit,
        anySet,
        name: anySet ? plain : item.name,
        game: item.game,
        product: { productId: item.productId, productName: item.name, setName: item.setName },
        filter: {
          printing: item.printing,
          languages,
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
  want.filter.languages.includes(offer.language) &&
  want.filter.conditions.includes(offer.condition) &&
  (want.filter.sellers !== 'verified' || offer.verified) &&
  (want.filter.sellers !== 'established' || isEstablished(offer)) &&
  isCard(want, offer);

/** Whether a product is the card we want, from any set. */
export const isVersion = (want, { name, setName }) => cardName(name, want.game) === want.name && !NOT_THE_SAME.test(setName);

/** How many copies may move. `locks`: listings that have to stay where they are. */
export const demandOf = (want, locks) =>
  want.items.reduce((sum, item) => sum + (locks?.has(keyOf(item)) ? 0 : item.quantity), 0);
