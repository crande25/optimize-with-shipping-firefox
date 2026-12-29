/**
 * Speed and quality on market-sized random carts: the cheapest listing for every card, the search
 * alone, and the search followed by the exact solver.
 * Usage: node tests/bench.js [seconds per cart] [cards sellers]
 * Give cards and sellers to run one size only, so several sizes can run side by side.
 */
import { priceOf } from '../extension/src/core/problem.js';
import { marketProblem, solvePlain } from './helpers.js';

const timeMs = 1000 * Number(process.argv[2] || 10);
const only = process.argv.length > 4 ? [process.argv.slice(3, 5).map(Number)] : null;
const money = (c) => `$${(c / 100).toFixed(2)}`.padStart(8);

/** What picking the cheapest listing for every card costs. */
function naive(problem) {
  const picks = [];
  problem.lines.forEach((l, i) => {
    let need = l.demand;
    const list = problem.offers.map((o, k) => [k, o]).filter(([, o]) => o.line === i);
    for (const [k, o] of list.sort((a, b) => a[1].price - b[1].price)) {
      const qty = Math.min(need, o.cap);
      if (qty) picks.push({ offer: k, qty });
      need -= qty;
    }
  });
  return priceOf(problem, picks);
}

console.log('cards sellers offers |  cheapest cards |   search |     plan  pkgs |    limit      gap | proven     ms');
for (const [cards, sellers] of only || [[10, 300], [20, 500], [30, 700], [45, 900], [60, 1000], [100, 1500]]) {
  for (const seed of [1, 2, 3]) {
    const problem = marketProblem({ cards, sellers, seed });
    const n = naive(problem);
    const search = await solvePlain(problem, { timeMs, exact: null });
    const s = await solvePlain(problem, { timeMs });
    console.log(
      `${String(cards).padStart(5)} ${String(sellers).padStart(7)} ${String(problem.offers.length).padStart(6)} |` +
        ` ${money(n.total)} (${String(n.packages).padStart(2)}) | ${money(search.total)} | ${money(s.total)}  ${String(s.packages).padStart(4)} |` +
        ` ${money(s.bound)} ${money(s.total - s.bound)} | ${String(s.proven).padStart(6)} ${String(Math.round(s.ms)).padStart(6)}`,
    );
  }
}
