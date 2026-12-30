/** Turns the solver's answer into packages, card moves and the listings the cart should hold. */
import { shareOut } from '../core/share.js';
import { keyOf } from '../tcg/listing.js';
import { costOf } from '../tcg/shipping.js';
import { extraFor } from './extras.js';
import { rateFinder } from './model.js';
import { demandOf } from './wants.js';

/**
 * One row of a package.
 * @typedef {{ key: string, offer: object, direct: boolean, sellerKey: string, sellerId: number,
 *   price: number, quantity: number, item: object, from: object | null, was: object | null, locked?: 'user' | 'fixed' }} Card
 *   `item`: the cart item it stands for. `from`: the same if the copy replaces it, null if it is the
 *   very copy. `was`: the same if the copy stays but ships with another package. `locked`: why it
 *   can't move.
 */
const card = ({ listing, key, way, price }, quantity, item, more) => ({
  key,
  offer: listing,
  direct: way === 'direct',
  sellerKey: listing.sellerKey,
  sellerId: listing.sellerId,
  price,
  quantity,
  item,
  from: null,
  was: null,
  ...more,
});

/**
 * Who gets which copies of a plan. The same card can be wanted twice with different rules. Then the
 * solver doesn't care which copy is for whom, but you do: a copy that is in the cart already stays
 * what it is, as long as the other one can do with what is left.
 * @param {object[]} wants all of one group
 * @param {Map<object, object[]>} picks by want
 * @returns {Map<object, object[]>} the same, but every listing at most once per want
 */
function assign(wants, picks, locks) {
  const found = new Map();
  for (const want of wants) {
    for (const p of picks.get(want) ?? []) {
      const { copies = 0 } = found.get(p.key) ?? {};
      const good = wants.filter((w) => w === want || w.offers.has(p.key) || w.items.some((i) => keyOf(i) === p.key));
      const takers = new Map([...(found.get(p.key)?.takers ?? []), ...good.map((w) => [w, Infinity])]);
      found.set(p.key, { pick: p, copies: copies + p.quantity, takers });
    }
  }
  const mine = wants.flatMap((w) => w.items.filter((i) => !locks.has(keyOf(i)) && found.get(keyOf(i))?.takers.has(w)).map((i) => [w, keyOf(i), i.quantity]));
  const shares = shareOut(new Map(wants.map((w) => [w, demandOf(w, locks)])), found, mine);
  return new Map([...shares].map(([want, copies]) => [want, [...copies].filter(([, n]) => n).map(([key, quantity]) => ({ ...found.get(key).pick, quantity }))]));
}

/** How much a moved copy differs from the one it replaces. The language counts most, then the set. */
const distance = (a, b) => 4 * (a.language !== b.language) + 2 * (a.productId !== b.productId) + (a.conditionId !== b.conditionId);

/** Copies a plan leaves in place come first, then moved copies are paired with where they were, the most similar ones first. */
function pair(want, picks, locks) {
  const old = want.items.filter((i) => !locks.has(keyOf(i))).map((item) => ({ item, left: item.quantity }));
  const cards = [];
  const rest = [];
  for (const pick of picks) {
    const same = old.find((o) => keyOf(o.item) === pick.key);
    const stay = Math.min(pick.quantity, same?.left ?? 0);
    if (stay) {
      same.left -= stay;
      cards.push(card(pick, stay, same.item, { was: same.item.direct === (pick.way === 'direct') ? null : same.item }));
    }
    if (pick.quantity > stay) rest.push({ pick, left: pick.quantity - stay });
  }
  const pairs = rest.flatMap((to) => old.map((from) => ({ from, to, apart: distance(from.item, to.pick.listing) })));
  for (const { from, to } of pairs.sort((a, b) => a.apart - b.apart)) {
    const quantity = Math.min(from.left, to.left);
    if (!quantity) continue;
    from.left -= quantity;
    to.left -= quantity;
    cards.push(card(to.pick, quantity, from.item, { from: from.item }));
  }
  return cards;
}

/**
 * @param {{ picks: object[], score: number, bound: number, proven: boolean }} plan
 * @param {Set<string>} locks listings (see keyOf) that stay where they are
 */
export function describe(session, plan, locks = new Set()) {
  const { items, wants, rates } = session;
  const rateOf = rateFinder(session);
  const nameOf = (x) => (x.direct ? 'TCGplayer Direct' : rates.get(x.sellerId)?.name || x.offer?.sellerName || 'Unnamed seller');
  const priced = (list) => {
    const cost = costOf(list, rateOf);
    const named = cost.packages.map((p) => ({ ...p, name: nameOf(p.items[0]) }));
    return { ...cost, packages: named.map((p) => ({ ...p, extra: extraFor(p) })).sort((a, b) => b.subtotal - a.subtotal) };
  };

  const cards = [];
  const fixedBy = (item) => (item.movable ? 'user' : 'fixed');
  const lines = Map.groupBy(plan.picks, (p) => p.wish.want ?? p.wish.item);
  for (const item of items) {
    if (item.movable && !locks.has(keyOf(item))) continue;
    const picks = lines.get(item) ?? [{ listing: item, key: keyOf(item), way: 'host', price: item.price, quantity: item.quantity }];
    for (const p of picks) {
      const moved = item.direct !== (p.way === 'direct');
      cards.push(card(p, p.quantity, item, { locked: fixedBy(item), was: moved ? item : null }));
    }
  }
  const shares = new Map([...Map.groupBy(wants, (w) => w.group).values()].flatMap((some) => [...assign(some, lines, locks)]));
  for (const want of wants) cards.push(...pair(want, shares.get(want), locks));

  // Counted per listing: the same card wanted in two conditions, once in a certain printing and once
  // in any, or a copy that stays next to one that moves, can share a listing.
  const holdings = new Map();
  const holding = (x, key, want) => {
    if (!holdings.has(key)) {
      const { sku, sellerKey, sellerId, price, productId, conditionId, language } = x;
      const direct = Boolean(x.eligible ?? x.direct);
      holdings.set(key, { sku, sellerKey, sellerId, direct, price, productId, conditionId, language, group: want.group, name: want.name, old: 0, quantity: 0 });
    }
    return holdings.get(key);
  };
  for (const want of wants) {
    for (const item of want.items) {
      const hold = holding(item, keyOf(item), want);
      hold.old += item.quantity;
      if (locks.has(keyOf(item))) hold.quantity += item.quantity;
    }
    for (const p of lines.get(want) ?? []) holding(p.listing, p.key, want).quantity += p.quantity;
  }
  // Sold-out copies the plan leaves in the cart, for lack of others, must not hold back old ones.
  const soldOut = (want) => want.items.reduce((n, i) => n + Math.max(0, holdings.get(keyOf(i)).quantity - i.available), 0);
  const target = (field) => ({
    needs: wants.map((w) => ({
      group: w.group,
      limit: w.limit,
      languages: w.filter.languages,
      ...(w.anySet ? {} : { productId: w.product.productId }),
      quantity: demandOf(w) - (field === 'old' ? 0 : soldOut(w)),
    })),
    listings: [...holdings.values()].map(({ old, quantity, ...x }) => ({ ...x, quantity: { old, quantity }[field] })),
  });

  const before = priced(items);
  const after = priced(cards);
  return {
    before,
    after: { ...after, packages: after.packages.map(({ items: list, ...p }) => ({ ...p, cards: list })) },
    dropped: before.packages.filter((b) => !after.packages.some((p) => p.key === b.key)),
    saving: before.total - after.total,
    moved: cards.reduce((n, c) => n + (c.from ? c.quantity : 0), 0),
    /** Old and new SKU of cards that aren't quite the same afterwards. */
    swaps: cards.filter((c) => c.from && c.from.sku !== c.offer.sku).map((c) => [c.from.sku, c.offer.sku]),
    proven: plan.proven,
    /** At most this much could still be saved with the prices we read. */
    gap: Math.max(0, plan.score - plan.bound),
    /** What reach() needs to apply the plan, and to go back to the cart as it is now. */
    target: target('quantity'),
    undo: target('old'),
  };
}
