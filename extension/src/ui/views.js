/** What the panel shows. Each function returns { body, actions } for one state. */
import { count, h, money, svg } from './dom.js';
import { keepFields, readKeep } from './keep.js';
import { canChangeSet, keptOf, makeWants } from '../plan/wants.js';
import { CONDITIONS, DIRECT, LANGUAGES, isEstablished, keyOf, packageKey } from '../tcg/listing.js';

const WAVE = 'c4 -5 8 -5 12 0 s8 5 12 0 s8 -5 12 0 s8 5 12 0';

/** `shipping` in cents. Cancelled: this package is gone from the plan. */
function stamp(shipping, { cancelled = false, tag = 'span' } = {}) {
  const label = shipping ? money(shipping) : 'Free';
  return h(
    tag,
    { class: `stamp${cancelled ? ' cancelled' : shipping ? '' : ' free'}` },
    label,
    h('span', { class: 'hush' }, cancelled ? ' shipping, no longer needed' : ' shipping'),
    cancelled &&
      svg(
        'svg',
        { viewBox: '0 0 48 30', preserveAspectRatio: 'none', 'aria-hidden': 'true' },
        svg('path', { d: `M0 6${WAVE}M0 15${WAVE}M0 24${WAVE}`, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4' }),
      ),
  );
}

const button = (label, onclick, kind = 'secondary') => h('button', { type: 'button', class: kind, onclick }, label);

/** What free shipping takes, and what it does to the total: see extraFor(). */
function extraText({ missing, shipping }) {
  const more = missing - shipping;
  return h(
    'span',
    { class: 'extra' },
    `Add ${money(missing)} for free shipping, `,
    more < 0 ? h('span', { class: 'saved' }, `${money(-more)} less in total`) : `${more ? `${money(more)} more` : 'the same'} in total`,
  );
}

/** The words are TCGplayer's. */
function shopLink({ key, name, extra }) {
  const label = key === DIRECT ? 'Shop Direct' : 'Shop this seller';
  return h('a', { class: 'link', href: extra.shop, target: '_blank', rel: 'noopener', 'aria-label': `${label}: ${name}, opens in a new tab` }, label);
}

/** The packages that a few more dollars would ship for free. */
function whatElse(packages) {
  const near = packages.filter((p) => p.extra);
  return near.length > 0 && [
    h('h4', {}, 'What else could I add?'),
    h(
      'ul',
      { class: 'envelopes' },
      near.map((p) => h('li', { class: 'envelope near' }, h('span', { class: 'name' }, p.name), stamp(p.extra.shipping), extraText(p.extra), shopLink(p))),
    ),
  ];
}

const copies = (cards) => cards.reduce((n, c) => n + c.quantity, 0);
const capital = (text) => text[0].toUpperCase() + text.slice(1);

/** Dollars as people type them, in cents: "0.50", "0,5", "$2" or nothing. NaN for anything else. */
const typedCents = (text) => Math.round(100 * Number(text.replace(/[$\s]/g, '').replace(',', '.')));
/** The same as a pattern, so that the browser can point out what makes no sense. */
const DOLLARS = String.raw`\s*\$?\s*(\d+([.,]\d*)?|[.,]\d+)?\s*`;

// --- Before a run -------------------------------------------------------------------------------

/** `last`: the move that led to this cart, if it can still be undone. */
export function setup({ cart, settings, last, onUndo, onStart }) {
  const movable = cart.items.filter((i) => i.movable);
  const cards = copies(movable);
  const fixed = copies(cart.items) - cards;
  const flexible = movable.some(canChangeSet);
  const bound = copies(movable.filter((i) => !canChangeSet(i)));
  // Measured on the site: up to 2.5 requests of 0.28 s per card for one set, 3 of 0.46 s across sets.
  const duration = (chosen) => {
    const wants = makeWants(movable, chosen);
    const across = wants.filter((w) => w.anySet).length;
    const seconds = 4 + 1.4 * across + 0.7 * (wants.length - across);
    return `Takes about ${Math.max(5, Math.round(seconds / 5) * 5)} seconds`;
  };
  const estimate = h('p', { class: 'soft estimate' });
  const keep = keepFields(movable, settings.keep);
  const radio = (name, value, label, hint) =>
    h(
      'label',
      { class: 'choice' },
      h('input', { type: 'radio', name, value: String(value), checked: String(settings[name]) === String(value) }),
      h('span', {}, label, hint && h('span', { class: 'hint' }, hint)),
    );
  /** The settings as they are in the form. */
  const read = () => {
    const data = new FormData(form);
    const extra = typedCents(data.get('packageValue'));
    return {
      anySet: flexible ? data.get('anySet') === 'true' : settings.anySet,
      condition: Number(data.get('condition')),
      languages: data.has('foreign') ? data.getAll('languages') : [],
      keep: readKeep(data),
      sellers: data.get('sellers'),
      direct: data.has('direct'),
      packageValue: extra > 0 ? Math.min(10_000, extra) : 0,
    };
  };
  const update = () => {
    const chosen = read();
    languages.hidden = !form.elements.foreign.checked;
    keep.update(chosen);
    estimate.textContent = duration(chosen);
  };
  // All that some card could change to. They only count while the box above them is ticked, and that
  // has to be done anew for every plan.
  const languages = h(
    'div',
    { class: 'languages', role: 'group', 'aria-label': 'Languages to allow' },
    LANGUAGES.filter((name) => movable.some((i) => i.language !== name)).map((value) =>
      h('label', { class: 'choice' }, h('input', { type: 'checkbox', name: 'languages', value, checked: true }), h('span', {}, value)),
    ),
  );
  const form = h(
    'form',
    {
      id: 'settings',
      onchange: update,
      onsubmit: (event) => {
        event.preventDefault();
        onStart(read());
      },
    },
    flexible &&
      h(
        'fieldset',
        {},
        h('legend', {}, 'Printing'),
        radio('anySet', false, 'Same set as in the cart'),
        radio('anySet', true, 'Any set', bound > 0 && `${count(bound, 'card keeps its set', 'cards keep their set')}, because others with the same name may not be the same card.`),
      ),
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'label' }, 'Condition'),
      h(
        'select',
        { name: 'condition' },
        [
          [0, 'Same as in the cart or better'],
          [2, `${CONDITIONS[1]} or better`],
          [3, `${CONDITIONS[2]} or better`],
          [4, `${CONDITIONS[3]} or better`],
          [5, 'Any condition'],
        ].map(([value, label]) => h('option', { value, selected: settings.condition === value }, label)),
      ),
    ),
    h(
      'fieldset',
      {},
      h('legend', {}, 'Language'),
      h(
        'label',
        { class: 'choice' },
        h('input', { type: 'checkbox', name: 'foreign' }),
        h('span', {}, 'Allow other languages this time', h('span', { class: 'hint' }, `Not every card is sold in other languages.${flexible ? ' Works best with any set.' : ''}`)),
      ),
      languages,
    ),
    keep.element,
    h(
      'fieldset',
      {},
      h('legend', {}, 'Sellers'),
      radio('sellers', 'any', 'Any seller'),
      radio('sellers', 'established', 'Established sellers', '100 sales or more, at least 98% positive'),
      radio('sellers', 'verified', 'Verified sellers only'),
      h(
        'label',
        { class: 'choice' },
        h('input', { type: 'checkbox', name: 'direct', checked: settings.direct }),
        h('span', {}, 'Include TCGplayer Direct'),
      ),
    ),
    h(
      'label',
      { class: 'field' },
      h('span', { class: 'label' }, 'Pay extra for fewer packages'),
      h('span', { class: 'hint' }, 'How much one package less is worth to you'),
      h(
        'span',
        { class: 'money' },
        '$',
        h('input', {
          name: 'packageValue',
          inputmode: 'decimal',
          autocomplete: 'off',
          pattern: DOLLARS,
          title: 'An amount in dollars, for example 0.50',
          value: (settings.packageValue / 100).toFixed(2),
        }),
      ),
    ),
  );
  update();
  return {
    focus: '[type=submit]',
    body: [
      h('h3', {}, `${count(cards, 'card')} in ${count(cart.summary.packages, 'package')}`),
      h('p', {}, `${money(cart.summary.total)} now, of which ${money(cart.summary.shipping)} is shipping.`),
      last &&
        h(
          'div',
          { class: 'note offer' },
          last.before.total > last.now.total ? `Your last move saved ${money(last.before.total - last.now.total)}` : `Your last move changed ${count(last.moved, 'card')}`,
          button('Put the old cart back', onUndo, 'link'),
        ),
      fixed > 0 &&
        h('p', { class: 'soft' }, `${count(fixed, 'item stays', 'items stay')} with the current seller: sealed products, gift cards and photo listings.`),
      form,
      h(
        'details',
        { class: 'about' },
        h('summary', {}, 'What happens on TCGplayer'),
        h('p', {}, 'Prices are read one request at a time, up to about three per card, and only when you start it. If TCGplayer refuses a request, everything stops.'),
        h('p', {}, 'Your cart stays as it is until you choose to move cards. New copies are added before old ones are removed, and you can put the old cart back.'),
        h('p', {}, 'This tool is not made by TCGplayer. Their terms do not allow automated reading without permission, so use it at your own risk.'),
      ),
    ],
    actions: [
      h('button', { type: 'submit', form: 'settings', class: 'primary' }, `Optimize ${count(cards, 'card')}`),
      estimate,
    ],
  };
}

export const emptyCart = () => ({
  body: [h('h3', {}, 'Your cart is empty'), h('p', {}, 'Add cards on TCGplayer, then open this again.')],
  actions: [],
});

export const nothingToMove = () => ({
  body: [
    h('h3', {}, 'No cards to move'),
    h('p', {}, 'Your cart only holds items that stay with their seller: sealed products, gift cards or photo listings.'),
  ],
  actions: [],
});

// --- During a run -------------------------------------------------------------------------------

const PHASES = {
  prices: (p) => ['Reading prices', `Card ${p.done + 1} of ${p.total}: ${p.name}`],
  direct: () => ['Reading prices', 'TCGplayer Direct'],
  compare: () => ['Comparing sellers', ''],
  sellers: (p) => ['Checking sellers that could replace others', p.name ? `Card ${p.done + 1} of ${p.total}: ${p.name}` : `Seller ${p.done + 1} of ${p.total}`],
  solve: () => ['Working out the cheapest split', 'A few seconds'],
  shipping: () => ['Checking shipping rates', ''],
};

/** Returns the view plus update(progress), which changes it in place. */
export function running({ onCancel }) {
  const title = h('h3', {}, 'Reading your cart');
  const detail = h('p', { class: 'soft' }, '\u00a0');
  const bar = h('progress', { max: 1, 'aria-label': 'Progress' });
  return {
    body: [title, detail, bar],
    actions: [button('Cancel', onCancel)],
    /** @returns {string | null} text to announce when a new phase starts */
    update(progress) {
      const [name, text] = PHASES[progress.phase](progress);
      const isNew = title.textContent !== name;
      title.textContent = name;
      detail.textContent = text || '\u00a0';
      if (progress.total) bar.value = progress.done / progress.total;
      else bar.removeAttribute('value');
      return isNew ? name : null;
    },
  };
}

// --- The plan -----------------------------------------------------------------------------------

/** How many listings a plan is based on. If other languages were allowed, it also says how many of them that brought. */
function basis(wants, { languages }) {
  const sum = (list) => list.reduce((n, x) => n + x, 0);
  const all = sum(wants.map((w) => w.offers.size));
  const foreign = sum(wants.map((w) => [...w.offers.values()].filter((o) => !w.items.some((i) => i.language === o.language)).length));
  const others = foreign ? `${foreign.toLocaleString('en-US')} of them in other languages` : 'none of them in another language';
  return `Compared ${count(all, 'listing')}${languages.length ? `, ${others}` : ''}.`;
}

/** `kept`: whether some cards may not move or change because the user said so. */
function headline({ saving, before, after }, { useful, kept }) {
  const fewer = before.packages.length - after.packages.length;
  if (!useful) return h('h3', {}, kept ? 'Nothing left to save with the cards you keep' : 'No cheaper split found');
  if (saving > 0) return h('h3', {}, 'Save ', h('span', { class: 'saved' }, money(saving)));
  if (saving === 0) return h('h3', {}, `${count(fewer, 'package')} less for the same price`);
  return h('h3', {}, `${count(fewer, 'package')} less for ${money(-saving)} more`);
}

function side(label, { cards, shipping, total, packages }, isGone) {
  return h(
    'div',
    {},
    h('div', { class: 'row' }, h('strong', {}, `${label} ${money(total)}`), h('span', { class: 'soft' }, `${money(cards)} cards, ${money(shipping)} shipping`)),
    h(
      'ul',
      { class: 'stamps', 'aria-label': `${label}: ${count(packages.length, 'package')}` },
      packages.map((p) => h('li', { title: p.name }, stamp(p.shipping, { cancelled: isGone(p), tag: 'div' }))),
    ),
  );
}

/** How the copy that takes the place of another one differs. `worse`: whether you might mind. */
function changesOf(from, offer) {
  return [
    from.productId !== offer.productId && { kind: 'printing', field: from.setName === offer.setName ? 'name' : 'setName', worse: true },
    from.condition !== offer.condition && { kind: 'condition', field: 'condition', worse: offer.conditionId > from.conditionId },
    from.language !== offer.language && { kind: 'language', field: 'language', worse: true },
  ].filter(Boolean);
}

/** Cards that change their language, and into which one, the most common one first. */
function languageNote(packages, onSameLanguages) {
  const changed = packages.flatMap((p) => p.cards).filter((c) => c.from && c.from.language !== c.offer.language);
  const into = [...Map.groupBy(changed, (c) => c.offer.language)].map(([name, some]) => [name, copies(some)]).sort((a, b) => b[1] - a[1]);
  if (!into.length) return null;
  const text = into.length > 1 ? `language: ${into.map(([name, n]) => `${n} ${name}`).join(', ')}` : `to ${into[0][0]}`;
  return h('div', { class: 'note offer' }, `${count(copies(changed), 'card changes', 'cards change')} ${text}`, button("Don't change languages", onSameLanguages, 'link'));
}

function cardRow(card, { onLock, onUnlock, onKeep, onRelease, nameOf, settings }) {
  const { offer, price, quantity, item, from, was, locked } = card;
  const many = quantity > 1;
  const changes = from ? changesOf(from, offer) : [];
  const old = [money(from?.price ?? 0), ...changes.map((c) => from[c.field])].join(', ');
  const kept = locked === 'fixed' ? [] : keptOf(item, settings);
  const link = (label, about, onclick, more) => h('button', { type: 'button', class: 'link', 'aria-label': `${label}: ${about}`, onclick, ...more }, label);
  const release = { 'data-release': true };
  return h(
    'li',
    { 'data-home': keyOf(item) },
    h('span', { class: 'what' }, many ? `${quantity} × ${offer.name}` : offer.name),
    h('span', { class: 'price' }, `${money(price)}${many ? ' each' : ''}`),
    changes.length > 0 &&
      h(
        'span',
        { class: 'was' },
        `Now ${changes.map((c) => offer[c.field]).join(', ')}`,
        h('span', { class: 'links' }, changes.filter((c) => c.worse).map((c) => link(`Keep ${from[c.field]}`, offer.name, () => onKeep(c.kind, item)))),
      ),
    was && h('span', { class: 'was' }, `Same copy, was ${money(was.price)} at ${nameOf(was)}`),
    locked === 'fixed' && h('span', { class: 'was' }, 'Stays with this seller'),
    from && h('span', { class: 'was' }, `Was ${old} at ${nameOf(from)}`, link('Keep it there', `${offer.name} at ${nameOf(from)}`, () => onLock(item))),
    locked === 'user' && h('span', { class: 'was' }, 'Kept here by you', link('Let it move', offer.name, () => onUnlock(item), release)),
    kept.length > 0 &&
      h(
        'span',
        { class: 'was' },
        `${capital(new Intl.ListFormat('en').format(kept))} kept by you`,
        link('Let it change', offer.name, () => onRelease(kept, item), release),
      ),
  );
}

/** What is known about the seller of a package: a listing of theirs, or null. TCGplayer checks Direct cards itself. */
const sellerOf = (p) => (p.key === DIRECT ? null : (p.cards.find((c) => c.offer.sales !== undefined)?.offer ?? null));

function standing({ sales, rating }) {
  const sold = sales ? `${sales.toLocaleString('en-US')}${sales >= 10_000 ? '+' : ''} ${sales === 1 ? 'sale' : 'sales'}` : 'No sales yet';
  return `${sold}, ${rating ? `${rating}% positive` : 'no rating yet'}`;
}

function envelope(p, handlers, opened) {
  const total = copies(p.cards);
  const moved = copies(p.cards.filter((c) => c.from));
  const text = moved === total ? count(total, 'card') : moved ? `${count(total, 'card')}, ${moved} moved here` : `${count(total, 'card')}, unchanged`;
  const order = [...p.cards].sort((a, b) => Boolean(b.from) - Boolean(a.from) || a.offer.name.localeCompare(b.offer.name));
  const seller = sellerOf(p);
  const unusual = seller && !isEstablished(seller);
  return h(
    'li',
    { class: 'envelope' },
    h(
      'details',
      { open: opened.has(p.key), ontoggle: (event) => (event.target.open ? opened.add(p.key) : opened.delete(p.key)) },
      h(
        'summary',
        {},
        h('span', { class: 'name' }, p.name),
        stamp(p.shipping),
        h('span', { class: 'soft' }, `${text}, ${money(p.subtotal)}`),
        unusual && h('span', { class: 'standing' }, standing(seller)),
        p.extra && extraText(p.extra),
      ),
      h('p', { class: 'soft' }, seller && !unusual && h('span', {}, standing(seller)), p.extra && shopLink(p)),
      h('ul', { class: 'cards' }, order.map((c) => cardRow(c, handlers))),
    ),
  );
}

/**
 * `opened`: packages whose cards are shown; kept up to date as they are opened and closed.
 * `kept`: whether some cards may not move or change because the user said so.
 */
export function plan({ result, wants, useful, kept, opened, onOpenAll, onEstablished, onSameLanguages, onMove, onSettings, ...rest }) {
  const { before, after, dropped, moved, proven, gap } = result;
  const gone = new Set(dropped.map((p) => p.key));
  const names = new Map(before.packages.map((p) => [p.key, p.name]));
  const nameOf = (item) => names.get(packageKey(item)) ?? 'the old seller';
  const allOpen = after.packages.every((p) => opened.has(p.key));
  const unusual = after.packages.filter((p) => p.cards.some((c) => c.from) && sellerOf(p) && !isEstablished(sellerOf(p)));
  const move = useful && button(`Move ${count(moved, 'card')}`, onMove, 'primary');
  const progress = h('progress', { max: 1, hidden: true, 'aria-label': 'Working out the cheapest split' });
  return {
    focus: 'h3',
    body: [
      headline(result, { useful, kept }),
      h(
        'div',
        { class: 'compare' },
        side('Now', before, (p) => gone.has(p.key)),
        side('After', after, () => false),
      ),
      h(
        'p',
        { class: 'soft verdict' },
        proven || gap === 0
          ? `${basis(wants, rest.settings)} No cheaper split of them exists.`
          : `${basis(wants, rest.settings)} A perfect split of them could save ${money(gap)} more at most.`,
      ),
      languageNote(after.packages, onSameLanguages),
      unusual.length > 0 &&
        h('div', { class: 'note offer' }, `${count(unusual.length, 'new or low-rated seller')} in this plan`, button(unusual.length > 1 ? 'Leave them out' : 'Leave this one out', onEstablished, 'link')),
      h(
        'div',
        { class: 'listhead' },
        h('h4', {}, `${count(after.packages.length, 'package')} after moving`),
        h('button', { type: 'button', class: 'link', onclick: () => onOpenAll(!allOpen) }, allOpen ? 'Hide cards' : 'Show cards'),
      ),
      h('ul', { class: 'envelopes' }, after.packages.map((p) => envelope(p, { ...rest, nameOf }, opened))),
      dropped.length > 0 && [
        h('h4', {}, `${count(dropped.length, 'package')} no longer needed`),
        h(
          'ul',
          { class: 'envelopes' },
          dropped.map((p) =>
            h(
              'li',
              { class: 'envelope gone' },
              h('div', {}, h('span', {}, h('span', { class: 'name' }, p.name), h('span', { class: 'hint' }, `${count(copies(p.items), 'card')} moved away`)), stamp(p.shipping, { cancelled: true })),
            ),
          ),
        ),
      ],
    ],
    actions: [progress, button('Change settings', onSettings), move],
    /** Shows that the next plan is on its way, so this one can't be carried out any more. */
    wait() {
      progress.hidden = false;
      if (move) Object.assign(move, { disabled: true, textContent: 'Working out the split' });
    },
  };
}

export function noSaving({ result, wants, settings, onSettings }) {
  const flexible = result.before.packages.some((p) => p.items.some(canChangeSet));
  const ideas = [
    flexible && (settings.anySet ? !settings.languages.length && 'other languages' : 'any set'),
    settings.condition < 3 && 'more conditions',
    settings.sellers !== 'any' && 'all sellers',
    !settings.direct && 'TCGplayer Direct',
    result.before.packages.some((p) => p.items.some((i) => i.movable && keptOf(i, settings).length)) && 'changes to the cards you keep',
  ].filter(Boolean);
  return {
    focus: 'h3',
    body: [
      h('h3', {}, 'No cheaper split found'),
      h('p', {}, `Your cart costs ${money(result.before.total)} in ${count(result.before.packages.length, 'package')}. ${basis(wants, settings)}`),
      ideas.length > 0 && h('p', {}, `Allowing ${new Intl.ListFormat('en', { type: 'disjunction' }).format(ideas)} may open up savings.`),
      whatElse(result.before.packages),
    ],
    actions: [button('Change settings', onSettings, 'primary')],
  };
}

// --- Changing the cart --------------------------------------------------------------------------

export function moving({ title }) {
  const detail = h('p', { class: 'soft' }, 'Keep this tab open');
  const bar = h('progress', { max: 1, 'aria-label': 'Progress' });
  return {
    body: [h('h3', {}, title), detail, bar],
    actions: [],
    update({ done, steps, name, adding }) {
      if (steps) bar.value = done / steps;
      detail.textContent = name ? `${adding ? 'Adding' : 'Removing'} ${name}. Keep this tab open.` : 'Checking the cart';
    },
  };
}

function leftovers(notAdded, restored) {
  if (!notAdded?.length) return null;
  return h(
    'div',
    { class: 'note' },
    restored ? 'No longer for sale at the old seller, so the moved copy stays:' : 'No longer for sale, so these stay at the old seller:',
    h('ul', {}, notAdded.map((c) => h('li', {}, c.quantity > 1 ? `${c.quantity} × ${c.name}` : c.name))),
  );
}

export function moved({ move, onUndo, onAgain, onClose }) {
  const { before, planned, now, moved: n, notAdded, near = [] } = move;
  const saved = before.total - now.total;
  const off = now.total - planned.total;
  const again = Math.abs(off) > 1 || notAdded?.length > 0;
  return {
    focus: 'h3',
    body: [
      h('h3', {}, `Moved ${count(n - copies(notAdded ?? []), 'card')}`),
      h(
        'p',
        {},
        `Your cart is now ${money(now.total)} in ${count(now.packages, 'package')}`,
        saved > 0 ? `, ${money(saved)} less than before.` : '.',
      ),
      leftovers(notAdded),
      Math.abs(off) > 1 &&
        h('div', { class: 'note' }, `The plan said ${money(planned.total)}. Prices or stock changed in the meantime, so optimizing again may help.`),
      !again && whatElse(near),
    ],
    actions: [button('Put the old cart back', onUndo), again ? button('Optimize again', onAgain, 'primary') : button('Close', onClose, 'primary')],
  };
}

export const restored = ({ move, onClose }) => ({
  focus: 'h3',
  body: [
    h('h3', {}, move.notAdded?.length ? 'Old cart mostly restored' : 'Old cart restored'),
    h('p', {}, `Your cart is now ${money(move.now.total)} in ${count(move.now.packages, 'package')}.`),
    leftovers(move.notAdded, true),
  ],
  actions: [button('Close', onClose, 'primary')],
});

export function interrupted({ move, reason, onFinish, onUndo }) {
  const restoring = move.status === 'restoring';
  return {
    focus: 'h3',
    body: [
      h('h3', {}, restoring ? 'Putting the old cart back was interrupted' : 'Moving cards was interrupted'),
      h('p', {}, 'Some cards may be in your cart twice right now. None are missing.'),
      reason && h('div', { class: 'note alert' }, reason),
    ],
    actions: restoring
      ? [button('Finish putting it back', onFinish, 'primary')]
      : [button('Put the old cart back', onUndo), button('Finish moving', onFinish, 'primary')],
  };
}

// --- When something goes wrong ------------------------------------------------------------------

export function problem({ title, text, onRetry, retry = 'Try again' }) {
  return {
    focus: 'h3',
    body: [h('h3', {}, title), h('p', {}, text)],
    actions: [button(retry, onRetry, 'primary')],
  };
}
