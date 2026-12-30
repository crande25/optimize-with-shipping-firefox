/**
 * A small in-memory TCGplayer with made-up cards and sellers. It answers the same requests as the
 * real one, in the same shapes, so the whole flow can be tested without touching the site.
 */
import { rng } from './helpers.js';
import { CONDITIONS } from '../extension/src/tcg/listing.js';

const dollars = (c) => c / 100;
const WEAR = [1, 0.88, 0.72, 0.55, 0.4];
/** The last two mean a different card. */
const NOTES = [' (0245)', ' (ABC)', ' (Borderless)', ' (Extended Art) (Silver Foil)', ' Art Card', ' (Not the Real One)'];

/** The way TCGplayer spells the game for which "Any set" works. That depends on the real name, so this can't be a made-up one. */
export const GAME = 'Magic';

export class FakeTCG {
  /**
   * `stocked`: how likely a seller has a card, at least.
   * `direct`: how many of the sellers sell most of their cards through TCGplayer Direct.
   * `foils`, `foreign`: how often a seller also has a foil, or a copy in Japanese or Chinese.
   * `value`: what a card is worth in cents, half of them less, half of them more.
   * `notes`: whether some versions of a card carry a note in their name, as in "Card 1 (Borderless)".
   * `game`: of all products that don't name one of their own.
   */
  constructor({ seed = 1, cards = 20, sellers = 400, printings = 1, stocked = 0, direct = 0.1, foils = 0, foreign = 0, notes = false, value = 36.6, game = GAME, subscriber = false, names = [], sellerNames = [], sets = [] } = {}) {
    Object.assign(this, { game, subscriber });
    /** TCGplayer's own copies for Direct, by SKU. */
    this.inventory = new Map();
    /** What the search says about them where it is behind, by SKU. */
    this.outdated = new Map();
    const r = (this.random = rng(seed));
    const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
    const pick = (list) => list[Math.floor(r() * list.length)];
    this.requests = [];
    this.cart = [];
    /** Rows the cart can hold. */
    this.limit = Infinity;
    this.nextId = 1;
    this.products = [];
    this.skus = new Map();
    this.listings = [];
    this.sellers = Array.from({ length: sellers }, (_, i) => {
      const over = r() < 0.7 ? 0 : [99, 125, 149, 199][Math.floor(r() * 4)];
      return {
        sellerId: 1000 + i,
        sellerKey: `s${(1000 + i).toString(16)}`,
        name: sellerNames[i % sellerNames.length] ? `${sellerNames[i % sellerNames.length]}${i >= sellerNames.length ? ` ${1 + Math.floor(i / sellerNames.length)}` : ''}` : `Seller ${i + 1}`,
        under: Math.max(149, over),
        over,
        verified: r() < 0.85,
        sales: i % 13 ? 100 + 37 * i : i, // some are new
        rating: i % 13 ? 98 + (i % 3) : i % 2 ? 100 : 0,
        size: Math.max(stocked, Math.min(0.9, 0.03 + 0.5 * r() ** 5)),
        level: Math.exp(0.12 * normal() + 0.05),
        direct: r() < direct,
        consignment: r() < 0.1,
      };
    });
    for (let c = 0; c < cards; c++) {
      const market = Math.max(4, value * Math.exp(1.25 * normal()));
      for (let p = 0; p < printings; p++) {
        const productId = 5000 + c * 100 + p;
        const note = notes && r() < 0.5 ? pick(NOTES) : '';
        this.products.push({ productId, productName: `${names[c] ?? `Card ${c + 1}`}${note}`, setName: sets[p] ?? `Set ${p + 1}` });
        const value = market * (p ? 0.7 + r() * 1.5 : 1);
        const sku = (condition) => productId * 10 + condition;
        for (let k = 1; k <= 5; k++) {
          this.skus.set(sku(k), { productId, conditionId: k, printing: 'Normal' });
          if (foils) this.skus.set(1e6 + sku(k), { productId, conditionId: k, printing: 'Foil' });
          if (foreign) this.skus.set(2e6 + sku(k), { productId, conditionId: k, printing: 'Normal', language: 'Japanese' });
          if (foreign) this.skus.set(3e6 + sku(k), { productId, conditionId: k, printing: 'Normal', language: 'Chinese (S)' });
        }
        for (const s of this.sellers) {
          if (r() > s.size) continue;
          const conditionId = r() < 0.65 ? 1 : r() < 0.7 ? 2 : 3;
          const price = Math.max(1, Math.round(value * WEAR[conditionId - 1] * s.level * Math.exp(0.28 * normal())));
          this.addListing({ sku: sku(conditionId), seller: s, price, quantity: 1 + Math.floor(-3 * Math.log(1 - r())), direct: s.direct && r() < 0.8 });
          if (foils && r() < foils) this.addListing({ sku: 1e6 + sku(conditionId), seller: s, price: Math.round(price * (0.8 + r())), quantity: 1 + Math.floor(r() * 3) });
          if (foreign && r() < foreign) this.addListing({ sku: (r() < 0.7 ? 2e6 : 3e6) + sku(conditionId), seller: s, price: Math.max(1, Math.round(price * (0.5 + r()))), quantity: 1 + Math.floor(r() * 3), direct: s.direct && r() < 0.4 });
        }
      }
    }
  }

  /** `price`: what the seller asks. Through Direct a card costs at least $0.40. */
  addListing({ sku, seller, price, quantity, direct = false, custom = '' }) {
    const { productId, conditionId, printing, language = 'English' } = this.skus.get(sku);
    if (direct && !this.inventory.has(sku)) this.inventory.set(sku, 1 + Math.floor(this.random() ** 2 * 12));
    const listing = { listingId: this.listings.length + 1, sku, productId, conditionId, printing, language, seller, price, quantity, direct, custom };
    this.listings.push(listing);
    return listing;
  }

  /** What a card costs through Direct. */
  directPrice(listing) {
    return Math.max(40, listing.price);
  }

  /** Whether the search calls it a Direct listing. */
  listedDirect({ direct, seller, sku }) {
    return direct && (seller.consignment || (this.outdated.get(sku) ?? this.inventory.get(sku)) > 0);
  }

  /** What a listing costs in the search results. */
  shown(listing) {
    return this.listedDirect(listing) ? this.directPrice(listing) : listing.price;
  }

  /** Puts a listing into the cart as a visitor would. */
  put(listing, quantity = 1) {
    this.cart.push({ id: this.nextId++, listing, quantity });
  }

  /**
   * Which rows of the cart ship with Direct, by TCGplayer's rule as tested on the site: sellers with
   * an ordinary card in the cart are out, then the Direct stock goes to the cheapest rows, all copies
   * of a row or none. Whoever has a row left over ships everything themselves.
   */
  shipsWithDirect() {
    const out = new Set(this.cart.filter((x) => !x.listing.direct).map((x) => x.listing.seller));
    const rows = this.cart.filter((x) => !out.has(x.listing.seller) && !x.listing.seller.consignment);
    const left = new Map(this.inventory);
    for (const { listing, quantity } of rows.sort((a, b) => this.directPrice(a.listing) - this.directPrice(b.listing))) {
      if (quantity <= left.get(listing.sku)) left.set(listing.sku, left.get(listing.sku) - quantity);
      else out.add(listing.seller);
    }
    return new Set(this.cart.filter((x) => !out.has(x.listing.seller)));
  }

  /** What the cart costs by TCGplayer's rules. Written without the extension's code. */
  total() {
    const packages = new Map();
    const withDirect = this.shipsWithDirect();
    for (const row of this.cart) {
      const { listing: l, quantity } = row;
      const direct = withDirect.has(row);
      const key = direct ? 'direct' : l.seller.sellerKey;
      const p = packages.get(key) ?? { sum: 0, under: direct ? this.directFee : l.seller.under, over: direct ? 0 : l.seller.over, limit: direct ? 5000 : 500 };
      p.sum += (direct ? this.directPrice(l) : l.price) * quantity;
      packages.set(key, p);
    }
    const all = [...packages.values()];
    const cards = all.reduce((n, p) => n + p.sum, 0);
    const shipping = all.reduce((n, p) => n + (p.sum >= p.limit ? p.over : p.under), 0);
    return { cards, shipping, total: cards + shipping, packages: all.length };
  }

  get directFee() {
    return this.subscriber ? 0 : 399;
  }

  copies() {
    const by = {};
    for (const { listing, quantity } of this.cart) by[listing.productId] = (by[listing.productId] ?? 0) + quantity;
    return by;
  }

  row(l) {
    const direct = this.listedDirect(l);
    const { consignment } = l.seller;
    return {
      listingId: l.listingId,
      productId: l.productId,
      productConditionId: l.sku,
      sellerKey: l.seller.sellerKey,
      sellerId: String(l.seller.sellerId),
      sellerName: l.seller.name,
      price: dollars(this.shown(l)),
      sellerPrice: dollars(l.price),
      quantity: l.quantity,
      shippingPrice: direct ? 3.99 : dollars(l.price < 500 ? l.seller.under : l.seller.over),
      sellerShippingPrice: dollars(l.seller.over),
      condition: CONDITIONS[l.conditionId - 1],
      printing: l.printing,
      language: l.language,
      directListing: direct,
      directSeller: l.direct && !consignment,
      directProduct: true,
      directInventory: l.direct && !consignment ? (this.outdated.get(l.sku) ?? this.inventory.get(l.sku)) : 0,
      verifiedSeller: l.seller.verified,
      sellerSales: l.seller.sales < 10_000 ? String(l.seller.sales) : '10000+',
      sellerRating: l.seller.rating,
      sellerPrograms: consignment ? ['Consignment'] : [],
      listingType: l.custom ? 'custom' : 'standard',
      channelId: 0,
    };
  }

  matches(l, term) {
    const inside = (list, value) => !list?.length || list.includes(value);
    return (
      l.quantity > 0 &&
      inside(term.printing, l.printing) &&
      inside(term.language, l.language) &&
      inside(term.condition, CONDITIONS[l.conditionId - 1]) &&
      inside(term.sellerKey, l.seller.sellerKey) &&
      (term.verifiedSeller === undefined || l.seller.verified === term.verifiedSeller) &&
      (term.directListing === undefined || this.listedDirect(l) === term.directListing)
    );
  }

  /** What the search shows of a product: the cheapest Direct listing, then the cheapest others with shipping. */
  threeOf(listings) {
    const direct = listings.filter((l) => this.listedDirect(l)).sort((a, b) => this.shown(a) - this.shown(b));
    const cost = (l) => l.price + (l.price < 500 ? l.seller.under : l.seller.over);
    const others = listings.filter((l) => l !== direct[0]).sort((a, b) => cost(a) - cost(b));
    return [...direct.slice(0, 1), ...others].slice(0, 3);
  }

  /** Stands in for window.fetch. */
  fetch = async (url, { method, body }) => {
    const { pathname, searchParams } = new URL(url);
    const data = body === undefined ? undefined : JSON.parse(body);
    if (searchParams.get('q')) data.text = searchParams.get('q');
    this.requests.push(`${method} ${pathname}`);
    const [status, results, errors = []] = this.intercept?.(method, pathname, data) ?? this.answer(method, pathname, data);
    const text = results === undefined ? '' : JSON.stringify({ errors, results });
    return { ok: status < 400, status, headers: new Headers(), text: async () => text };
  };

  answer(method, path, data) {
    if (path === '/v2/user') return [200, [{ cartKey: 'abc123', shippingCountry: 'US', isSubscriber: this.subscriber }]];
    if (path === '/v2/seller/shippinginfo') {
      return [200, data.map(({ sellerId }) => {
        const s = sellerId === -1 ? { name: 'TCGplayer Direct', under: 399, over: 0 } : this.sellers.find((x) => x.sellerId === sellerId);
        return [{
          sellerId,
          displayName: s.name,
          sellerShippingOptions: [{ name: 'Standard', thresholdPrice: sellerId === -1 ? 50 : 5, shippingPriceUnderThreshold: dollars(s.under), shippingPriceOverThreshold: dollars(s.over) }],
        }];
      })];
    }
    if (path === '/v1/product/getProductForSkus') {
      return [200, [data.map((sku) => {
        const s = this.skus.get(sku);
        const p = this.products.find((x) => x.productId === s.productId);
        const sealed = Boolean(p.sealed);
        const text = `${CONDITIONS[s.conditionId - 1]}${s.printing === 'Normal' ? '' : ` ${s.printing}`}${s.language ? ` - ${s.language}` : ''}`;
        return { ...p, sku, condition: sealed ? 'Unopened' : text, printing: s.printing, productLineUrlName: p.game ?? this.game, shippingCategoryId: sealed ? 4 : 1, isSealed: sealed, isSingle: !sealed };
      })]];
    }
    const product = /^\/v1\/product\/(\d+)\/listings$/.exec(path);
    if (product) {
      if (data.size > 50) return [400, []];
      const found = this.listings
        .filter((l) => l.productId === Number(product[1]) && this.matches(l, data.filters.term))
        .sort((a, b) => this.shown(a) - this.shown(b) || a.listingId - b.listingId);
      const sellerKey = [...new Set(found.map((l) => l.seller.sellerKey))].map((value) => ({ value, count: 1 }));
      return [200, [{ totalResults: found.length, aggregations: { sellerKey }, results: found.slice(data.from, data.from + data.size).map((l) => this.row(l)) }]];
    }
    if (path === '/v1/search/request') {
      const { productId, productName } = data.filters.term;
      const term = data.listingSearch.filters.term;
      const words = (text) => text.toLowerCase().match(/[a-z0-9]+/g);
      // All words of the text have to be there, and at least one of those in `match`.
      const fits = (name) =>
        (!data.text || words(data.text).every((w) => words(name).includes(w))) &&
        (!data.filters.match.productName || words(data.filters.match.productName).some((w) => words(name).includes(w)));
      const found = this.products
        .filter((p) => (!productId || productId.includes(p.productId)) && (!productName || productName.includes(p.productName)) && fits(p.productName))
        .map((p) => ({ ...p, listings: this.threeOf(this.listings.filter((l) => l.productId === p.productId && this.matches(l, term))).map((l) => this.row(l)) }))
        .filter((p) => !term.sellerKey || p.listings.length)
        .sort((a, b) => (data.sort.field ? (a.listings[0]?.price ?? 1e9) - (b.listings[0]?.price ?? 1e9) : a.productName.length - b.productName.length));
      return [200, [{ totalResults: found.length, results: found.slice(data.from, data.from + data.size) }]];
    }
    if (/^\/v1\/cart\/\w+\/validatecart$/.test(path)) {
      if (!path.includes('/abc123/')) return [404, []];
      const withDirect = this.shipsWithDirect();
      return [200, [{ cartItems: this.cart.map((row) => {
        const { id, listing: l, quantity } = row;
        const isDirect = withDirect.has(row);
        return {
          status: l.quantity < quantity ? 'CAPI-9' : 'CAPI-0', cartItemId: id, sku: l.sku, customListingKey: l.custom || null, quantity,
          resultingQuantity: Math.min(quantity, l.quantity), sellerQuantityAvailable: l.quantity,
          currentPrice: dollars(isDirect ? this.directPrice(l) : l.price), sellerOriginalPrice: dollars(l.price),
          sellerId: l.seller.sellerId, sellerKey: l.seller.sellerKey, isDirect, isConsignment: l.direct && l.seller.consignment, giftCardKey: null,
        };
      }) }]];
    }
    if (path === '/v1/cart/abc123/item/add') {
      // `isDirect` in the request makes no difference on the site.
      const listing = this.listings.find((l) => l.sku === data.sku && l.seller.sellerKey === data.sellerKey && !l.custom);
      const line = this.cart.find((x) => x.listing === listing);
      if (!line && this.cart.length >= this.limit) return [422, [], [{ code: 'CAPI-34', message: 'Too many items' }]];
      if (!listing || (line?.quantity ?? 0) + data.requestedQuantity > listing.quantity) return [422, [], [{ code: 'CAPI-9' }]];
      if (line) line.quantity += data.requestedQuantity;
      else this.put(listing, data.requestedQuantity);
      return [200, [{ status: 0 }]];
    }
    const item = /^\/v1\/cart\/abc123\/item\/(\d+)(\/update)?$/.exec(path);
    if (item) {
      const line = this.cart.find((x) => x.id === Number(item[1]));
      if (!line) return [404, []];
      if (item[2]) line.quantity = data.requestedQuantity;
      else this.cart.splice(this.cart.indexOf(line), 1);
      return [200, undefined];
    }
    throw new Error(`Unexpected request: ${method} ${path}`);
  }
}
