/** The part of the settings that lets single cards keep their printing, condition or language. */
import { h } from './dom.js';
import { canChangeSet, isKept, rulesFor } from '../plan/wants.js';

/** `free`: whether the other settings let a card change in this respect. */
const COLUMNS = [
  { kind: 'printing', name: 'keepPrinting', title: 'Printing', free: (rules) => rules.anySet },
  { kind: 'condition', name: 'keepCondition', title: 'Condition', free: (rules, item) => rules.limit > item.conditionId },
  { kind: 'language', name: 'keepLanguage', title: 'Language', free: (rules) => rules.languages.length > 1 },
];

/** @param {FormData} data of the form with these fields @returns {import('../plan/wants.js').Keep} */
export const readKeep = (data) => Object.fromEntries(COLUMNS.map(({ kind, name }) => [kind, data.getAll(name).map(Number)]));

/** What tells a copy from others with the same name. */
const versionOf = ({ setName, condition, printing, language }) =>
  [setName, condition, printing !== 'Normal' && printing, language !== 'English' && language].filter(Boolean).join(', ');

/**
 * Form fields: a table with one row per different card, as far as the other settings let it change.
 * What is ticked stays ticked while it can't be seen.
 * @param {import('../tcg/cart.js').Item[]} items cards that can move
 * @param {import('../plan/wants.js').Keep} keep
 * @returns {{ element: HTMLElement, update: (settings: object) => void }} call `update` with the
 *   settings in the form at first and after every change
 */
export function keepFields(items, keep) {
  const box = (label, more) => h('input', { type: 'checkbox', 'aria-label': label, ...more });
  const tick = (input) => h('label', { class: 'tick' }, input);
  const cards = [...new Map(items.map((i) => [i.sku, i])).values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.setName.localeCompare(b.setName) || a.conditionId - b.conditionId,
  );
  const rows = cards.map((item) => {
    const cells = COLUMNS.map(({ kind, name }) => {
      const input = box(`Keep the ${kind} of ${item.name}, ${versionOf(item)}`, { name, value: item.sku, checked: isKept(keep, kind, item) });
      const parts = { input, label: tick(input), always: h('span', { class: 'soft' }, 'Always') };
      return { ...parts, cell: h('td', {}, parts.label, parts.always) };
    });
    const element = h('tr', {}, h('th', { scope: 'row' }, item.name, h('span', { class: 'hint' }, versionOf(item))), cells.map((c) => c.cell));
    return { item, cells, element };
  });
  const heads = COLUMNS.map(({ title }) => h('th', { scope: 'col' }, title));
  const inUse = (column) => rows.map((r) => r.cells[column]).filter((c) => c.free);
  const all = COLUMNS.map(({ kind }, column) =>
    box(`Keep the ${kind} of all cards`, {
      onchange: (event) => {
        for (const { input } of inUse(column)) input.checked = event.target.checked;
      },
    }),
  );
  const allCells = all.map((input) => h('td', {}, tick(input)));
  const allRow = h('tr', { class: 'all' }, h('th', { scope: 'row' }, 'All cards'), allCells);
  const state = h('span', { class: 'soft' });
  const hint = h('p', { class: 'hint' });
  const table = h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Card'), heads)), h('tbody', {}, allRow, rows.map((r) => r.element))));
  const element = h('details', { class: 'keep' }, h('summary', {}, h('span', { class: 'label' }, 'Keep some cards as they are'), ' ', state), hint, table);
  const wider = `${items.some(canChangeSet) ? 'any set, ' : ''}a lower condition or other languages`;

  return {
    element,
    update(settings) {
      for (const { item, cells, element } of rows) {
        const rules = rulesFor(item, { ...settings, keep: {} });
        COLUMNS.forEach(({ free }, i) => {
          cells[i].free = free(rules, item);
          cells[i].label.hidden = !cells[i].free;
          cells[i].always.hidden = cells[i].free;
        });
        element.hidden = !cells.some((c) => c.free);
      }
      COLUMNS.forEach((_, i) => {
        const some = inUse(i);
        for (const cell of [heads[i], allCells[i], ...rows.map((r) => r.cells[i].cell)]) cell.hidden = !some.length;
        const kept = some.filter((c) => c.input.checked).length;
        all[i].checked = some.length > 0 && kept === some.length;
        all[i].indeterminate = kept > 0 && kept < some.length;
      });
      const shown = rows.filter((r) => !r.element.hidden);
      const kept = shown.filter((r) => r.cells.some((c) => c.free && c.input.checked)).length;
      table.hidden = !shown.length;
      allRow.hidden = shown.length < 2;
      hint.textContent = shown.length
        ? 'Tick what must not change. A better condition is always fine.'
        : `With the settings above, no card changes its set or language or gets worse. Allow ${wider} there to choose card by card.`;
      state.textContent = !shown.length ? 'All kept' : kept ? `${kept} of ${shown.length} kept` : 'None kept';
    },
  };
}
