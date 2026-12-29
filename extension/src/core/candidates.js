/**
 * Which sellers are worth asking about? TCGplayer shows the 50 cheapest listings of a card and the
 * names of everyone else who has it. Reading every price would take hundreds of requests, so this
 * picks the sellers that could still make the cart cheaper.
 *
 * @typedef {{ worth: number, demand: number, floor: number, holders: Set<string>, prices: Map<string, number> }} Line
 *   `worth`: value of one copy in the best plan so far (from the solver, shipping included).
 *   `floor`: unknown prices are at least this. `holders`: sellers who have the card at an unknown
 *   price. `prices`: cheapest known price per seller.
 */

const FEE = 149; // what a small order costs to ship at least
const THRESHOLD = 500;

function tally(lines) {
  const sellers = new Map();
  const add = (seller, line, price) => {
    let s = sellers.get(seller);
    if (!s) sellers.set(seller, (s = { gain: 0, cards: 0, has: new Set() }));
    s.has.add(line);
    if (price >= line.worth) return;
    s.gain += (line.worth - price) * line.demand;
    s.cards += price * line.demand;
  };
  for (const line of lines) {
    for (const [seller, price] of line.prices) add(seller, line, price);
    for (const seller of line.holders) add(seller, line, line.floor);
  }
  return sellers;
}

/** Best first. @param {[string, number][]} list */
const sorted = (list) => list.sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1)).map(([seller]) => seller);

/**
 * For cards of a fixed printing. Sellers left out can't improve the plan even if every price we
 * don't know were as low as it could possibly be.
 * @param {Line[]} lines
 * @param {number} slack how much cheaper than the plan so far another one could be at best
 * @returns {string[]} most promising first
 */
export function rankSellers(lines, slack) {
  const list = [...tally(lines)].map(([seller, s]) => [seller, s.gain - (s.cards >= THRESHOLD ? 0 : FEE)]);
  return sorted(list.filter(([, net]) => net > -slack));
}

/**
 * For cards of any printing, where nobody tells us who has what. A seller seen with many of the
 * cards probably has more of them, at prices somewhat above the cheapest.
 * @param {Line[]} lines
 * @param {Set<string>} asked sellers whose stock is known already
 * @param {(seller: string) => { under: number, over: number }} rateOf shipping below and from $5
 */
export function guessSellers(lines, asked, rateOf) {
  const hope = new Map(
    lines.map((line) => {
      const cheapest = Math.min(line.floor, ...line.prices.values());
      const usual = Math.min(line.worth, cheapest * 1.15);
      return [line, { gain: (line.worth - usual) * line.demand, cards: usual * line.demand }];
    }),
  );
  const list = [];
  for (const [seller, s] of tally(lines)) {
    if (asked.has(seller)) continue;
    const share = s.has.size / lines.length;
    for (const [line, h] of hope) {
      if (s.has.has(line)) continue;
      s.gain += share * h.gain;
      s.cards += share * h.cards;
    }
    if (!(s.gain > 0)) continue;
    // Just below $5, a card more to get there can be cheaper than the higher rate.
    const { under, over } = rateOf(seller);
    list.push([seller, s.gain - (s.cards >= THRESHOLD ? over : Math.min(under, over + THRESHOLD - s.cards))]);
  }
  return sorted(list);
}
