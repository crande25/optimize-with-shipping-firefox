/**
 * Shares copies out so that the lines get as many of those they need as possible (a maximum flow).
 * Where copies are short, a line can take one from another that finds a replacement elsewhere. So
 * nobody loses a copy without getting another one for it, and nobody loses one of the `first` as
 * long as everybody else can do without it.
 *
 * @template Line, Key
 * @param {Map<Line, number>} needs copies every line needs
 * @param {Map<Key, { copies: number, takers: Map<Line, number> }>} sources `takers`: the lines that
 *   can use these copies, and how many of them at most
 * @param {Iterable<[Line, Key, number]>} [first] copies that are handed out before all others
 * @returns {Map<Line, Map<Key, number>>} what every line gets
 */
export function shareOut(needs, sources, first = []) {
  const got = new Map();
  const options = new Map();
  for (const line of needs.keys()) {
    got.set(line, new Map());
    options.set(line, []);
  }
  const left = new Map();
  for (const [key, { copies, takers }] of sources) {
    left.set(key, copies);
    for (const line of takers.keys()) options.get(line).push(key);
  }
  const has = (line, key) => got.get(line).get(key) ?? 0;
  const room = (line, key) => sources.get(key).takers.get(line) - has(line, key);
  const give = (line, key, copies) => {
    if (!copies) return;
    got.get(line).set(key, has(line, key) + copies);
    left.set(key, left.get(key) - copies);
  };

  const firm = new Map();
  /** Copies another line could pass on. */
  const spare = (line, key) => has(line, key) - (firm.get(line)?.get(key) ?? 0);

  /** Looks for up to `copies` more for a line. Returns how many it got. */
  const find = (line, copies, tried = new Set()) => {
    let found = 0;
    for (const key of options.get(line)) {
      const wanted = () => Math.min(copies - found, room(line, key));
      if (tried.has(key) || wanted() <= 0) continue;
      tried.add(key);
      const free = Math.min(wanted(), left.get(key));
      give(line, key, free);
      found += free;
      for (const other of sources.get(key).takers.keys()) {
        if (wanted() <= 0) break;
        if (other === line || spare(other, key) <= 0) continue;
        const passed = find(other, Math.min(wanted(), spare(other, key)), tried);
        give(other, key, -passed);
        give(line, key, passed);
        found += passed;
      }
    }
    return found;
  };

  const open = new Map(needs);
  for (const [line, key, copies] of first) {
    const n = Math.max(0, Math.min(copies, open.get(line), left.get(key), room(line, key)));
    give(line, key, n);
    open.set(line, open.get(line) - n);
  }
  const fill = () => {
    for (const [line, need] of open) {
      let rest = need;
      for (let n = 1; rest > 0 && n > 0; rest -= n) n = find(line, rest);
      open.set(line, rest);
    }
  };
  for (const [line, copies] of got) firm.set(line, new Map(copies));
  fill();
  firm.clear();
  fill();
  return got;
}
