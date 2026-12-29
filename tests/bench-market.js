/**
 * How much is lost by asking TCGplayer about three pages per card instead of reading everything?
 * Compares plans from the normal flow with plans that know the whole (made-up) market. Without
 * Direct sellers, so that the difference comes from the reading alone.
 * Usage: node tests/bench-market.js <cards> <sellers> <seed> [anySet] [playsets]
 */
import { FakeTCG } from './fake-tcg.js';
import { solvePlain, wholeMarket } from './helpers.js';
import { Client } from '../extension/src/tcg/client.js';
import { readCart } from '../extension/src/tcg/cart.js';
import { optimize } from '../extension/src/optimize.js';
import { solve } from '../extension/src/highs.js';

const [cards, sellers, seed] = process.argv.slice(2, 5).map(Number);
const anySet = process.argv.includes('anySet');
const playsets = process.argv.includes('playsets');
const shop = new FakeTCG({ seed, cards, sellers, printings: anySet ? 5 : 1, direct: 0 });
for (const [i, p] of shop.products.filter((x) => x.setName === 'Set 1').entries()) {
  const best = shop.listings
    .filter((l) => l.productId === p.productId && l.conditionId === 1)
    .sort((a, b) => a.price - b.price)[0];
  if (best) shop.put(best, playsets ? Math.min(best.quantity, 1 + (i % 4)) : 1);
}
const client = new Client({ fetch: shop.fetch, gapMs: 0 });
const cart = await readCart(client);
const { result } = await optimize({ client, cart, settings: { anySet }, exact: solve });

const all = await solvePlain(wholeMarket(shop, cart.items, { anySet }), { timeMs: 20_000 });
const copies = cart.items.reduce((n, i) => n + i.quantity, 0);
const money = (c) => `$${(c / 100).toFixed(2)}`;
console.log(
  `${cards} cards, ${sellers} sellers, seed ${seed}${anySet ? ', any set' : ''}${playsets ? ', playsets' : ''}: ` +
    `cart ${money(result.before.total)} -> plan ${money(result.after.total)} | whole market ${money(all.total)} ` +
    `(${(100 * (result.after.total / all.total - 1)).toFixed(1)}% apart) | ` +
    `${client.sent} requests for ${copies} cards`,
);
