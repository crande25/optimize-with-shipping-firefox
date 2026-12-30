/** The panel: opens on a click, runs the optimizer, changes the cart, and can put it back. */
import { Failed, Refused } from '../tcg/client.js';
import { CartFull, reach, readCart, readItems } from '../tcg/cart.js';
import { keyOf } from '../tcg/listing.js';
import { DEFAULTS, adjust, optimize } from '../optimize.js';
import { learnStock, recall } from '../plan/stock.js';
import { KINDS, keepAfter, keptOf } from '../plan/wants.js';
import { count, h, money, svg } from './dom.js';
import { isLocked, withLock } from './lock.js';
import { panelStyles } from './styles.js';
import * as views from './views.js';

/** How long an interrupted move can still be finished or undone. */
const KEEP_MOVE = 24 * 60 * 60_000;

class CartChanged extends Error {}
class OtherTab extends Error {}

/** What a cart holds, in a form that can be stored and compared. */
const linesOf = (items) => items.map((i) => [keyOf(i), i.quantity]);

function sameLines(a = [], b = []) {
  const there = new Map(b);
  return a.length === b.length && a.every(([key, quantity]) => there.get(key) === quantity);
}

export class App {
  /**
   * @param {{ client: import('../tcg/client.js').Client, reload: () => void, shownCart?: () => { key?: string, country?: string }, exact?: import('../optimize.js').Exact,
   *   storage: { get(key: string): Promise<any>, set(key: string, value: any): Promise<void>, remove(key: string): Promise<void> } }} services
   */
  constructor({ client, storage, reload, exact, shownCart = () => ({}) }) {
    Object.assign(this, { client, storage, reload, exact, shownCart });
    this.title = 'Optimize TCGPlayer shipping';
    this.main = h('main', { tabindex: '-1' });
    this.footer = h('footer');
    this.live = h('div', { class: 'hush', 'aria-live': 'polite' });
    this.closeButton = h(
      'button',
      { type: 'button', class: 'close', 'aria-label': 'Close', onclick: () => this.close() },
      svg('svg', { width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, svg('path', { d: 'M2 2l12 12M14 2L2 14', stroke: 'currentColor', 'stroke-width': 2 })),
    );
    this.host = h('div', { 'data-tool': 'optimize-with-shipping' });
    this.host.attachShadow({ mode: 'open' }).append(
      h('style', {}, panelStyles),
      h(
        'section',
        { class: 'panel', role: 'dialog', 'aria-labelledby': 'title' },
        h('header', {}, h('h2', { id: 'title' }, this.title), this.closeButton),
        this.main,
        this.footer,
        this.live,
      ),
    );
    // The site has keyboard handlers of its own; typing in the panel is none of their business.
    this.host.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Escape') this.close();
    });
    /** True while the cart is being changed. The panel can't be closed then. */
    this.busy = false;
  }

  get isOpen() {
    return this.host.isConnected;
  }

  /** @param {HTMLElement} [trigger] gets the focus back when the panel closes */
  attach(trigger) {
    if (trigger) this.trigger = trigger;
    if (this.isOpen) return;
    // Nothing of last time may be seen or clicked while the cart is read.
    this.main.replaceChildren();
    this.footer.replaceChildren();
    document.body.append(this.host);
  }

  close() {
    if (this.busy) return;
    this.run?.abort();
    this.host.remove();
    this.trigger?.focus();
  }

  /** Opened by the button on the cart page. Another click reads the cart again, unless something is running. */
  async open(trigger) {
    if (this.isOpen && (this.busy || this.run)) return;
    this.attach(trigger);
    let move;
    try {
      move = await this.unfinished();
    } catch (error) {
      // The storage is gone if the extension was updated while this page was open.
      this.showProblem(error, () => this.open(trigger));
      return;
    }
    if (move) this.showInterrupted(move);
    else await this.begin();
  }

  show(view, { announce } = {}) {
    this.view = view;
    this.main.replaceChildren(...view.body.flat(Infinity).filter(Boolean));
    this.footer.replaceChildren(...view.actions.filter(Boolean));
    this.main.scrollTop = 0;
    this.main.removeAttribute('aria-busy');
    this.closeButton.hidden = this.busy;
    const heading = this.main.querySelector('h3');
    heading?.setAttribute('tabindex', '-1');
    const target = (view.focus && this.host.shadowRoot.querySelector(view.focus)) || heading;
    target?.focus({ preventScroll: true });
    this.live.textContent = announce ?? '';
  }

  /** Runs a cancellable task and turns every failure into a message with a way out: `retry`, called `label`. */
  async guard(task, retry, label) {
    this.run?.abort();
    const run = (this.run = new AbortController());
    try {
      await task(run.signal);
    } catch (error) {
      if (run.signal.aborted) return;
      this.showProblem(error, retry, label);
    } finally {
      if (this.run === run) this.run = null;
    }
  }

  // --- Planning ---------------------------------------------------------------------------------

  /** Reads the cart and shows the settings. */
  begin() {
    return this.guard(async (signal) => {
      const view = views.running({ onCancel: () => this.close() });
      this.show(view);
      this.cart = await readCart(this.client, { shown: this.shownCart(), signal });
      this.settings = { ...DEFAULTS, ...(await this.storage.get('settings')) };
      const move = await this.stored();
      signal.throwIfAborted();
      // The last move can be undone for as long as the cart is exactly as it left it.
      this.last = move?.status === 'moved' && this.cart.items.length && sameLines(move.left, linesOf(this.cart.items)) ? move : null;
      this.showSetup();
    }, () => this.begin());
  }

  showSetup() {
    this.choice = null;
    const { cart, settings, last } = this;
    const onUndo = () => this.undo({ ...last, cart: { key: cart.key, country: cart.country } });
    if (!cart.items.length) this.show(views.emptyCart());
    else if (!cart.items.some((i) => i.movable)) this.show(views.nothingToMove());
    else this.show(views.setup({ cart, settings, last, onUndo, onStart: (chosen) => this.optimize(chosen) }));
  }

  /** Stores the settings for next time. Other languages are allowed for one plan only, so they are left out. */
  remember({ languages, ...settings }) {
    return this.storage.set('settings', settings);
  }

  optimize(settings) {
    return this.guard(async (signal) => {
      this.settings = settings;
      await this.remember(settings);
      const view = views.running({
        onCancel: () => {
          this.run?.abort();
          this.showSetup();
        },
      });
      this.show(view);
      const { session, result } = await optimize({
        client: this.client,
        cart: this.cart,
        settings,
        exact: this.exact,
        earlier: this.session,
        stock: recall(await this.storage.get('stock')),
        signal,
        onProgress: (progress) => {
          const phase = view.update(progress);
          if (phase) this.live.textContent = phase;
        },
      });
      await this.storage.set('stock', [...session.stock]);
      signal.throwIfAborted();
      Object.assign(this, { session, locks: new Set(), opened: new Set(), choice: null, adjusted: false });
      this.showPlan(result);
    }, () => this.optimize(settings));
  }

  /** `home`: a card, by its place in the cart (see keyOf), that was just changed. It gets the focus. */
  showPlan(result, { home, keepPlace = Boolean(home) } = {}) {
    const { session, settings, locks, opened } = this;
    this.result = result;
    const { wants } = session;
    const fewer = result.before.packages.length - result.after.packages.length;
    const useful = result.moved > 0 && (result.saving > 0 || fewer > 0);
    const onSettings = () => {
      this.run?.abort();
      this.showSetup();
    };
    if (!useful && !this.adjusted) {
      this.show(views.noSaving({ result, wants, settings, onSettings }));
      return;
    }
    const place = this.main.scrollTop;
    this.show(
      views.plan({
        result,
        wants,
        useful,
        kept: locks.size > 0 || session.items.some((i) => i.movable && keptOf(i, settings).length),
        settings,
        opened,
        onOpenAll: (all) => {
          opened.clear();
          if (all) for (const p of result.after.packages) opened.add(p.key);
          this.showPlan(result, { keepPlace: true });
        },
        onEstablished: () => this.optimize({ ...settings, sellers: 'established' }),
        onSameLanguages: () => this.optimize({ ...settings, languages: [] }),
        onLock: (item) => this.choose(item, (choice) => choice.locks.add(keyOf(item))),
        onUnlock: (item) => this.choose(item, (choice) => choice.locks.delete(keyOf(item))),
        onKeep: (kind, item) => this.choose(item, (choice) => choice[kind].add(item.sku)),
        onRelease: (kinds, item) => this.choose(item, (choice) => kinds.forEach((kind) => choice[kind].delete(item.sku))),
        onSettings,
        onMove: () => this.move(),
      }),
      { announce: useful && result.saving > 0 ? `Plan ready. Save ${money(result.saving)}.` : 'Plan ready.' },
    );
    if (this.choice) this.waitForPlan();
    if (!keepPlace) return;
    this.main.scrollTop = place;
    const row = home && [...this.main.querySelectorAll('[data-home]')].find((e) => e.dataset.home === home);
    const target = row ? (row.querySelector('[data-release]') ?? row.querySelector('button') ?? row) : this.main;
    if (target === row) row.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest' });
  }

  waitForPlan() {
    this.main.setAttribute('aria-busy', 'true');
    this.view.wait();
    this.live.textContent = 'Working out the cheapest split';
  }

  /**
   * Keeps a card at its seller, in its printing, condition or language, or lets go of it, and works
   * out the rest once more. The plan on screen stays until the next one is there. More choices in the
   * meantime add up.
   * @param {import('../tcg/cart.js').Item} item the card as it is in the cart
   * @param {(choice: { locks: Set<string>, printing: Set<number>, condition: Set<number>, language: Set<number> }) => void} change
   */
  choose(item, change) {
    const eachKind = (make) => Object.fromEntries(KINDS.map((kind) => [kind, make(kind)]));
    this.choice ??= { locks: new Set(this.locks), ...eachKind((kind) => new Set(this.settings.keep[kind])) };
    change(this.choice);
    const locks = new Set(this.choice.locks);
    const keep = eachKind((kind) => [...this.choice[kind]]);
    return this.guard(async (signal) => {
      this.waitForPlan();
      const { session, result } = await adjust(this.session, { locks, keep }, { signal });
      const settings = { ...this.settings, keep };
      signal.throwIfAborted();
      await this.remember(settings);
      signal.throwIfAborted();
      Object.assign(this, { session, settings, locks, choice: null, adjusted: true });
      const allOpen = this.result.after.packages.every((p) => this.opened.has(p.key));
      const home = keyOf(item);
      for (const p of result.after.packages) {
        if (allOpen || p.cards.some((c) => keyOf(c.item) === home)) this.opened.add(p.key);
      }
      this.showPlan(result, { home });
    }, () => {
      this.choice = null;
      this.showPlan(this.result);
    }, 'Back to the plan');
  }

  // --- Changing the cart ------------------------------------------------------------------------

  /** Applies the plan. Everything needed to finish or undo it is stored first. */
  async move() {
    const { cart, result } = this;
    const size = ({ total, packages }) => ({ total, packages: packages.length });
    await this.change({
      status: 'moving',
      cart: { key: cart.key, country: cart.country },
      target: result.target,
      undo: result.undo,
      expected: linesOf(cart.items),
      before: size(result.before),
      planned: size(result.after),
      moved: result.moved,
      swaps: result.swaps,
      near: result.after.packages.filter((p) => p.extra).map(({ key, name, extra }) => ({ key, name, extra })),
    });
  }

  finish(move) {
    return this.change({ ...move, expected: null });
  }

  undo(move) {
    return this.change({ ...move, status: 'restoring', expected: null });
  }

  async change(move) {
    const restoring = move.status === 'restoring';
    this.run?.abort();
    this.busy = true;
    const view = views.moving({ title: restoring ? 'Putting the old cart back' : `Moving ${count(move.moved, 'card')}` });
    this.show(view, { announce: restoring ? 'Putting the old cart back' : 'Moving cards' });
    let started = false;
    const apply = async (lock) => {
      if (!lock) throw new OtherTab();
      if (move.expected) await this.checkUnchanged(move);
      await this.storage.set('move', { ...move, at: Date.now(), unseen: false });
      started = true;
      const { notAdded } = await reach(this.client, move.cart, restoring ? move.undo : move.target, { onStep: view.update });
      const { summary: now, items } = await readCart(this.client, { shown: move.cart });
      const stock = recall(await this.storage.get('stock'));
      learnStock(stock, items, this.session?.seen);
      await this.storage.set('stock', [...stock]);
      await this.follow(restoring ? move.swaps?.map(([old, sku]) => [sku, old]) : move.swaps);
      await this.storage.set('move', {
        ...move,
        status: restoring ? 'restored' : 'moved',
        now: { total: now.total, packages: now.packages },
        left: linesOf(items),
        notAdded,
        at: Date.now(),
        unseen: true,
      });
    };
    try {
      // Two tabs at once could each remove the copies the other one relies on.
      await withLock(apply);
      this.busy = false;
      this.reload(); // The page still shows the old cart. resume() continues after the reload.
    } catch (error) {
      this.busy = false;
      const { title, text } = describeError(error);
      if (started) this.showInterrupted(move, `${title}. ${text}`);
      else this.showProblem(error, () => this.begin());
    }
  }

  /** Cards that took the place of kept ones are kept from now on. */
  async follow(swaps = []) {
    const settings = await this.storage.get('settings');
    if (settings?.keep) await this.storage.set('settings', { ...settings, keep: keepAfter(settings.keep, swaps) });
  }

  /** The plan only fits the cart it was made for. */
  async checkUnchanged({ cart, expected }) {
    if (!sameLines(expected, linesOf(await readItems(this.client, cart)))) throw new CartChanged();
  }

  /** The last move, or null. Early versions stored moves in a form that can't be used any more. */
  async stored() {
    const move = await this.storage.get('move');
    return move?.target?.listings ? move : null;
  }

  /** A move that stopped halfway, or null. One that another tab is busy with doesn't count. */
  async unfinished() {
    const move = await this.stored();
    if (!move || !['moving', 'restoring'].includes(move.status)) return null;
    if (await isLocked()) return null;
    if (Date.now() - move.at < KEEP_MOVE) return move;
    await this.storage.remove('move');
    return null;
  }

  /** After the page loads: shows how a move ended, or offers to finish one. Sends no requests. */
  async resume() {
    const move = await this.stored();
    if (!move) return;
    if (await this.unfinished()) {
      this.attach();
      this.showInterrupted(move);
    } else if (move.unseen) {
      await this.storage.set('move', { ...move, unseen: false });
      this.attach();
      const onClose = () => this.close();
      if (move.status === 'restored') this.show(views.restored({ move, onClose }));
      else this.show(views.moved({ move, onClose, onUndo: () => this.undo(move), onAgain: () => this.begin() }));
    }
  }

  showInterrupted(move, reason) {
    this.show(views.interrupted({ move, reason, onFinish: () => this.finish(move), onUndo: () => this.undo(move) }));
  }

  showProblem(error, onRetry, label) {
    console.error('Optimize TCGPlayer shipping:', error);
    const { title, text, retry = label, reload, changed } = describeError(error);
    this.show(views.problem({ title, text: changed ? text : `${text} Your cart is unchanged.`, retry, onRetry: reload ? this.reload : onRetry }));
  }
}

/** What went wrong, in words that help. `changed`: the cart isn't what it was, but not because of us. */
function describeError(error) {
  if (error instanceof CartChanged) {
    return { title: 'Your cart changed', text: 'This plan was made for a different cart, so no card was moved.', retry: 'Start over', changed: true };
  }
  if (error instanceof OtherTab) {
    return { title: 'Another tab is changing this cart', text: 'Wait until it is done, then start over here.', retry: 'Start over', changed: true };
  }
  if (error instanceof CartFull) {
    return { title: 'Your cart is full', text: 'TCGplayer allows no more items in it, and new copies go in before old ones leave. Move a few items to "Saved for later", then go on.' };
  }
  if (error instanceof Refused) {
    const time = new Date(error.retryAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    return error.status
      ? { title: 'TCGplayer refused a request', text: `This can happen after many requests in a short time. Try again after ${time}.` }
      : { title: 'No answer from TCGplayer', text: `It may have refused the request, or the connection broke off. Try again after ${time}.` };
  }
  if (error instanceof Failed) {
    return error.status
      ? { title: 'TCGplayer had a problem', text: `It answered with error ${error.status}. Waiting a minute often helps.` }
      : { title: 'TCGplayer could not be reached', text: 'Check your internet connection.' };
  }
  if (/context invalidated/i.test(error?.message ?? '')) {
    return { title: 'This extension was updated', text: 'Reload the page to use the new version.', retry: 'Reload page', reload: true };
  }
  return { title: 'Unexpected answer from TCGplayer', text: 'The site may have changed since this extension was made.' };
}
