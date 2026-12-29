/** Runs the real panel against the made-up shop. Open tests/preview.html through tools/serve.js. */
import { FakeTCG } from './fake-tcg.js';
import { Client } from '../extension/src/tcg/client.js';
import { App } from '../extension/src/ui/app.js';
import { h } from '../extension/src/ui/dom.js';
import { buttonStyles } from '../extension/src/ui/styles.js';

const query = new URLSearchParams(location.search);
const number = (name, other) => Number(query.get(name) ?? other);
const names = ['Arcane Signet', 'Swords to Plowshares', 'Counterspell', 'Llanowar Elves', 'Cultivate', "Kodama's Reach", 'Ponder', 'Preordain', 'Lightning Bolt', 'Dark Ritual', 'Swiftfoot Boots', "Commander's Sphere", 'Mind Stone', 'Thought Vessel', 'Evolving Wilds', 'Terramorphic Expanse', "Night's Whisper", 'Read the Bones', 'Beast Within', 'Generous Gift', 'Path to Exile', 'Blasphemous Act', 'Chaos Warp', 'Negate', 'Elvish Mystic', 'Sol Ring', 'Asmoranomardicadaistinaculdacar'];
const sellerNames = ['Harbor Street Games', 'Second Breakfast Cards', 'Tidewater Collectibles', 'The Long Box', 'Old Mill Hobbies', 'Quarter Bin Cards', 'North Fork Trading', 'Paper Lantern Games', 'Copper Kettle TCG', 'Sideboard Supply', 'Wandering Fox Hobby Shop and Coffee', 'Basement Boosters'];
const sets = ['Commander Masters', 'Dominaria Remastered', 'Foundations', 'Double Masters 2022', 'Modern Horizons 3'];

const shop = new FakeTCG({ seed: number('seed', 3), cards: Math.max(1, number('cards', 27)), sellers: 700, printings: number('sets', 1), direct: number('direct', 0.1), notes: query.has('notes'), game: query.get('game') ?? 'Magic', names, sellerNames, sets });
if (number('cards', 27)) {
  shop.products.filter((p) => p.setName === sets[0]).forEach((p, i) => {
    const best = shop.listings.filter((l) => l.productId === p.productId && l.conditionId === 1 && !l.direct).sort((a, b) => a.price - b.price)[0];
    if (best) shop.put(best, Math.min(best.quantity, i === 5 ? 3 : 1));
  });
}
shop.products.push({ productId: 9999, productName: 'Commander Masters Set Booster Box', setName: sets[0], sealed: true });
shop.skus.set(99990, { productId: 9999, conditionId: 1, printing: 'Normal' });
if (query.has('sealed')) shop.put(shop.addListing({ sku: 99990, seller: shop.sellers[0], price: 28999, quantity: 2 }));

if (query.has('room')) shop.limit = shop.cart.length + number('room');
if (query.has('new')) shop.sellers.forEach((s, i) => i % 3 === 0 && Object.assign(s, { sales: i % 60, rating: i % 2 ? 0 : 100 }));

let changes = 0;
shop.intercept = (method, path) => {
  if (query.has('refuse') && shop.requests.length > number('refuse')) return [429, []];
  if (/\/item\//.test(path)) {
    changes++;
    if (query.has('break') && changes >= number('break') && changes < number('break') + number('times', 2)) return [500, []];
    if (query.has('soldout') && changes === 2) return [422, []];
  }
  return undefined;
};
const delay = number('delay', 25);
let asked = 0;
const fetch = async (url, options) => {
  if (/\/item\//.test(url) && ++asked === number('silent')) {
    await shop.fetch(url, options); // The cart changes, only the answer gets lost.
    return new Promise((_, failed) => options.signal.addEventListener('abort', () => failed(options.signal.reason)));
  }
  // In two parts: an answer that is on its way when the page is frozen still takes a moment afterwards.
  for (let part = 0; part < 2; part++) await new Promise((done) => setTimeout(done, delay / 2));
  options.signal?.throwIfAborted();
  return shop.fetch(url, options);
};

const worker = new Worker('./preview-worker.js', { type: 'module' });
const jobs = new Map();
worker.onmessage = ({ data: { id, answer } }) => jobs.get(id)(JSON.parse(answer));
let solved = 0;
const exact = async (job) => {
  if (query.has('inexact')) throw new Error('made up');
  const answer = await new Promise((done) => {
    jobs.set(++solved, done);
    worker.postMessage({ id: solved, job: JSON.stringify(job) });
  });
  if (answer.error) throw new Error(answer.error);
  return answer;
};

const saved = new Map();
const storage = {
  get: async (key) => structuredClone(saved.get(key)),
  set: async (key, value) => void saved.set(key, structuredClone(value)),
  remove: async (key) => void saved.delete(key),
};
const list = () => {
  const t = shop.total();
  const direct = shop.shipsWithDirect();
  document.getElementById('cart').textContent = `${JSON.stringify(t)}\n${shop.cart.map((x) => `${x.quantity} x ${shop.products.find((p) => p.productId === x.listing.productId).productName} at ${x.listing.seller.name}${direct.has(x) ? ' (Direct)' : ''}`).join('\n')}`;
};
const slot = document.getElementById('button').attachShadow({ mode: 'open' });
let app;
function load() {
  app?.host.remove();
  list();
  const client = new Client({ fetch, gapMs: number('gap', 0), limitMs: number('limit', 30_000) });
  app = new App({ client, storage, exact, reload: () => setTimeout(load, 150) });
  const button = h('button', { type: 'button', class: 'primary', onclick: () => app.open(button) }, app.title);
  slot.replaceChildren(h('style', {}, buttonStyles), button);
  app.resume();
  Object.assign(window, { app, shop, saved });
}
load();
