/**
 * Where copies come from, and which lines want them.
 *
 * A source is a listing, or TCGplayer's own stock of a card for Direct. The same card can be in the
 * cart twice with different rules, for example once in Near Mint and once in any condition. Then two
 * lines want copies from the same source, and together they must not take more than it has. The
 * exact solver finds out who gets them (see limits()). The quick search looks at one line at a time,
 * so for the search every copy is promised to one of them beforehand (see promise()).
 *
 * @typedef {{ demand: number, allowed: object[] }} Line `allowed`: the listings that fit
 */
import { shareOut } from '../core/share.js';

export class Sources {
  /** Copies no line can have, by source. */
  #taken = new Map();
  /** `own`: copies the line has there. `more`: whether it could get others. @type {Map<string | number, { copies: number, claims: Map<Line, { own: number, more: boolean }> }>} */
  #sources = new Map();

  /** Notes copies no line can have. */
  take(key, copies) {
    this.#taken.set(key, (this.#taken.get(key) ?? 0) + copies);
  }

  /**
   * Lets a line have as many copies as it wants and the source has. `own`: how many it has there now.
   * Returns how many that are.
   */
  claim(line, key, stock, own) {
    const copies = Math.max(own, stock - (this.#taken.get(key) ?? 0));
    if (copies > 0) this.#add(line, key, copies, { own, more: true });
    return this.most(line, key);
  }

  /** Lets a line keep copies it couldn't get anew, because they are sold out or against the settings. */
  grant(line, key, copies) {
    const { own = 0, more = false } = this.#sources.get(key)?.claims.get(line) ?? {};
    this.#add(line, key, 0, { own: Math.max(own, copies), more });
  }

  #add(line, key, stock, claim) {
    const { copies = 0, claims = new Map() } = this.#sources.get(key) ?? {};
    claims.set(line, claim);
    // What is in the cart counts even if the numbers from elsewhere say there is less.
    const inCart = [...claims.values()].reduce((sum, c) => sum + c.own, 0);
    this.#sources.set(key, { copies: Math.max(copies, stock, inCart), claims });
  }

  drop(line, key) {
    this.#sources.get(key).claims.delete(line);
  }

  /** How many copies a line can have if no other line wants any. */
  most(line, key) {
    const { copies, claims } = this.#sources.get(key) ?? {};
    const claim = claims?.get(line);
    if (!claim) return 0;
    return claim.more ? Math.min(line.demand, copies) : claim.own;
  }

  source(key) {
    const { copies, claims } = this.#sources.get(key) ?? {};
    return claims && { copies, takers: new Map([...claims.keys()].map((line) => [line, this.most(line, key)])) };
  }

  /** Every source with its copies, and the lines that want some: how many each could have. @returns {Iterable<[string | number, { copies: number, takers: Map<Line, number> }]>} */
  *[Symbol.iterator]() {
    for (const key of this.#sources.keys()) yield [key, this.source(key)];
  }

  /** Sources several lines want, and all others of these lines. */
  #contested() {
    const lines = new Set([...this.#sources.values()].filter((s) => s.claims.size > 1).flatMap((s) => [...s.claims.keys()]));
    return new Map(lines.size ? [...this].filter(([, { takers }]) => [...takers.keys()].some((line) => lines.has(line))) : []);
  }

  /**
   * Who gets which copies if as many lines as possible are to get all they want. Those that share a
   * source with another one only: the others can have everything they want.
   * @param {[Line, string | number, number][]} [booked] copies that are certain to go to some lines
   * @returns {Map<Line, Map<string | number, number>>}
   */
  share(booked = []) {
    const sources = this.#contested();
    const needs = new Map([...sources.values()].flatMap(({ takers }) => [...takers.keys()].map((line) => [line, line.demand])));
    const mine = [...sources.keys()].flatMap((key) => [...this.#sources.get(key).claims].map(([line, { own }]) => [line, key, own]));
    return shareOut(needs, sources, [...booked.filter(([line]) => needs.has(line)), ...mine]);
  }

  /**
   * How many copies of each source a line can count on if every copy is promised to one line only:
   * those it gets by share(), and what is left goes to lines with little choice first.
   * @param {[Line, string | number, number][]} [booked] as for share()
   * @returns {(line: Line, key: string | number) => number}
   */
  promise(booked) {
    const shares = this.share(booked);
    const promised = new Map();
    for (const [key, { copies, takers }] of this) {
      if (takers.size < 2) continue;
      const each = new Map([...takers.keys()].map((line) => [line, shares.get(line).get(key) ?? 0]));
      let left = [...each.values()].reduce((n, c) => n - c, copies);
      for (const [line, most] of [...takers].sort(([a], [b]) => a.allowed.length - b.allowed.length)) {
        const more = Math.min(left, most - each.get(line));
        each.set(line, each.get(line) + more);
        left -= more;
      }
      promised.set(key, each);
    }
    return (line, key) => promised.get(key)?.get(line) ?? this.most(line, key);
  }

  /** Sources that can't give all lines as much as they could take, with the number of copies there are. */
  *limits() {
    for (const [key, { copies, takers }] of this) {
      if (takers.size > 1 && [...takers.values()].reduce((sum, most) => sum + most, 0) > copies) yield [key, copies];
    }
  }
}
