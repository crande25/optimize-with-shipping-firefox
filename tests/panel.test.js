/**
 * The real panel in real browsers, against the made-up shop of tests/preview.html. Chrome and Edge
 * draw pages the same way, so one of them is enough, and Firefox.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { browserPaths, isFirefox, launch } from './browser.js';
import { wait } from './wait.js';
import { serve } from '../tools/serve.js';

const ROOT = 'app.host.shadowRoot';
const paths = browserPaths();
const chosen = [paths.find((path) => !isFirefox(path)), paths.find(isFirefox)].filter(Boolean);

test('panel', { concurrency: true, skip: chosen.length ? false : 'needs Chrome, Edge or Firefox, set BROWSER to its path' }, (t) =>
  Promise.all(chosen.map((path) => t.test(basename(path), { concurrency: 6 }, (t) => testPanel(t, path)))));

async function testPanel(t, path) {
  const [browser, server] = await Promise.all([launch(path), serve()]);
  t.after(() => Promise.all([browser.close(), server.close()]));

  /** Opens the preview and the panel in it. */
  const start = async (query, { settings = {}, beside } = {}) => {
    const options = new URLSearchParams({ delay: 0, ...Object.fromEntries(new URLSearchParams(query)) });
    const page = await browser.open(`${server.address}/tests/preview.html?${options}`, { beside });
    const heading = `(${ROOT}.querySelector('h3')?.innerText ?? '')`;
    const panel = {
      page,
      until: (pattern) =>
        page.until(`${pattern}.test(${heading}) && !app.busy && !${ROOT}.querySelector('main[aria-busy]')`, `the heading ${pattern}`).catch(async (error) => {
          throw new Error(`${error.message}, but there is: ${await page.run(`return ${ROOT}.querySelector('.panel').innerText`)} ${page.errors.join(' ')}`);
        }),
      text: () => page.run(`return ${ROOT}.querySelector('main').innerText.replace(/\\s+/g, ' ')`),
      buttons: () => page.run(`return [...${ROOT}.querySelectorAll('footer button')].map((b) => b.innerText)`),
      press: (label) => page.run(`
        const b = [...${ROOT}.querySelectorAll('button')].find((x) => x.innerText.startsWith(${JSON.stringify(label)}));
        if (!b?.checkVisibility()) throw new Error('No button ' + ${JSON.stringify(label)});
        b.click();`),
      /** What the shop charges for the cart right now. */
      cart: () => page.run('return shop.total()'),
      /** Ticks or unticks the first visible box whose name starts like this. */
      tick: (label) => page.run(`
        const b = [...${ROOT}.querySelectorAll('input[type=checkbox]')].find((x) => x.checkVisibility() && (x.ariaLabel ?? x.labels[0].innerText).startsWith(${JSON.stringify(label)}));
        if (!b) throw new Error('No box ' + ${JSON.stringify(label)});
        b.click();`),
      /** At a phone's width and a desktop's: nothing sticks out, nothing has to be scrolled sideways. */
      async fits() {
        for (const width of [375, 1280]) {
          await page.resize(width);
          const out = await page.run(`
            const box = ${ROOT}.querySelector('.panel').getBoundingClientRect();
            const main = ${ROOT}.querySelector('main');
            if (box.left < 0 || box.right > innerWidth || box.bottom > innerHeight + 1) return 'the panel';
            if ([main, ...main.querySelectorAll('.scroll')].some((e) => e.scrollWidth > e.clientWidth)) return 'the content of the panel';
            return [...${ROOT}.querySelectorAll('button, a, input, select, h3, p, li, th, td')]
              .filter((e) => e.checkVisibility())
              .filter((e) => { const r = e.getBoundingClientRect(); return r.left < box.left - 1 || r.right > box.right + 1; })
              .map((e) => e.outerHTML.slice(0, 80)).join() || null;`);
          assert.equal(out, null, `sticks out at ${width} px`);
        }
      },
      /** After every change the keyboard has to be somewhere useful. */
      async focused() {
        const at = await page.run(`const e = ${ROOT}.activeElement; return e && (e.innerText || e.tagName)`);
        assert.ok(at, 'the focus is in the panel');
        return at;
      },
    };
    await page.until('window.app', 'the preview');
    await page.run(`document.getElementById('button').shadowRoot.querySelector('button').click()`);
    if (Object.keys(settings).length) {
      await page.until(`${ROOT}.querySelector('form')`, 'the settings');
      await page.run(`
        const { elements } = ${ROOT}.querySelector('form');
        for (const [name, value] of Object.entries(${JSON.stringify(settings)})) {
          if (elements[name].type === 'checkbox') elements[name].checked = value;
          else elements[name].value = value;
          (elements[name][0] ?? elements[name]).dispatchEvent(new Event('change', { bubbles: true }));
        }`);
    }
    return panel;
  };
  const optimize = async (panel) => {
    await panel.until(/ in \d+ package/);
    await panel.press('Optimize');
    await panel.until(/^(Save|No cheaper|\d+ packages? less)/);
  };
  const dollars = (cents) => `$${(cents / 100).toFixed(2)}`;
  const clean = (panel) => assert.deepEqual(panel.page.errors, []);

  await Promise.all([
    t.test('plans, moves, and puts the old cart back', async () => {
      const p = await start('cards=27');
      const before = await p.cart();
      await p.until(/^\d+ cards in \d+ packages$/);
      assert.match(await p.text(), new RegExp(`^\\d+ cards in ${before.packages} packages \\${dollars(before.total)} now`));
      assert.match(await p.focused(), /^Optimize \d+ cards$/);
      await p.fits();
      await optimize(p);
      await p.focused();
      await p.press('Show cards');
      await p.fits();
      const [, after] = /After (\$[\d.]+)/.exec(await p.text());
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      await p.focused();
      await p.fits();
      const moved = await p.cart();
      assert.equal(dollars(moved.total), after);
      assert.ok(moved.total < before.total);
      assert.match(await p.text(), new RegExp(`now \\${after} in ${moved.packages} packages?, \\${dollars(before.total - moved.total)} less than before\\.$`));
      // The move can still be undone after the panel was closed, with the settings of last time.
      await p.press('Close');
      assert.equal(await p.page.run('return app.isOpen'), false);
      await p.page.run(`document.getElementById('button').shadowRoot.querySelector('button').click()`);
      await p.until(/^\d+ cards in \d+ packages$/);
      await p.press('Put the old cart back');
      await p.until(/^Old cart restored$/);
      assert.deepEqual(await p.cart(), before);
      clean(p);
    }),

    t.test('a kept card stays, and can be let go again', async () => {
      const p = await start('cards=27');
      await optimize(p);
      const saving = await p.page.run(`return ${ROOT}.querySelector('h3').innerText`);
      await p.press('Show cards');
      await p.press('Keep it there');
      await p.until(/^(Save|No cheaper|\d+ packages? less)/);
      const locks = await p.page.run('return [...app.locks]');
      assert.equal(locks.length, 1);
      assert.ok(await p.page.run(`return app.result.target.listings.length && app.cart.items.some((i) => [i.sku, i.sellerKey, i.custom].join('|') === ${JSON.stringify(locks[0])})`));
      await p.focused();
      await p.fits();
      await p.press('Let it move');
      await p.until(/^Save/);
      assert.equal(await p.page.run(`return ${ROOT}.querySelector('h3').innerText`), saving);
      clean(p);
    }),

    t.test('an amount can have a dollar sign, and one that makes no sense is pointed out', async () => {
      const p = await start('cards=6', { settings: { packageValue: 'abc' } });
      await p.until(/ in \d+ packages?$/);
      await p.press('Optimize');
      const state = () => p.page.run(`
        const { name, validity } = ${ROOT}.activeElement;
        return { name, wrong: validity.patternMismatch, runs: Boolean(app.run) };`);
      assert.deepEqual(await state(), { name: 'packageValue', wrong: true, runs: false });
      const amounts = await p.page.run(`
        const field = ${ROOT}.querySelector('[name=packageValue]');
        return ['', '0', '.5', '0,50', ' $ 2.5 ', '3.', '-1', '1,000.50', '.', '2 dollars'].filter((text) => {
          field.value = text;
          return field.checkValidity();
        });`);
      assert.deepEqual(amounts, ['', '0', '.5', '0,50', ' $ 2.5 ', '3.']);
      await p.page.run(`${ROOT}.querySelector('[name=packageValue]').value = ' $ 2,5 '`);
      await optimize(p);
      assert.equal(await p.page.run("return saved.get('settings').packageValue"), 250);
      clean(p);
    }),

    t.test('a run that is cancelled in the last moment shows no plan', async () => {
      const p = await start('cards=12');
      await p.until(/ in \d+ packages?$/);
      await p.page.run(`
        window.gate = Promise.withResolvers();
        const { set } = app.storage;
        app.storage.set = async (key, value) => {
          if (key === 'stock') await Promise.all([gate.promise, (window.late = true)]);
          return set(key, value);
        };`);
      await p.press('Optimize');
      await p.page.until('window.late', 'the end of the search');
      await p.press('Cancel');
      await p.until(/ in \d+ packages?$/);
      await p.page.run('gate.resolve()');
      await p.page.until('!app.run', 'the end of the run');
      assert.match(await p.text(), /^\d+ cards in/, 'the settings stay where they are');
      await optimize(p);
      clean(p);
    }),

    t.test('some cards keep their printing or condition, as chosen in the settings', async () => {
      const p = await start('cards=27&sets=5&notes', { settings: { anySet: 'false', condition: 0 } });
      const section = `${ROOT}.querySelector('.keep')`;
      const shown = () => p.page.run(`
        const seen = (e) => e.checkVisibility();
        return {
          summary: ${section}.querySelector('summary').innerText,
          columns: [...${section}.querySelectorAll('thead th')].filter(seen).map((e) => e.innerText),
          rows: [...${section}.querySelectorAll('tbody tr:not(.all)')].filter(seen).length,
          all: [...${section}.querySelectorAll('.all input')].filter(seen).map((e) => (e.indeterminate ? 'some' : e.checked)),
        };`);
      const set = (name, value) => p.page.run(`
        const field = ${ROOT}.querySelector('form').elements[${JSON.stringify(name)}];
        field.value = ${JSON.stringify(value)};
        (field[0] ?? field).dispatchEvent(new Event('change', { bubbles: true }));`);
      await p.page.run(`${section}.open = true`);
      assert.deepEqual(await shown(), { summary: 'Keep some cards as they are All kept', columns: [], rows: 0, all: [] });
      assert.match(await p.text(), /Allow any set, a lower condition or other languages there to choose card by card\./);
      await set('condition', '3');
      assert.deepEqual(await shown(), { summary: 'Keep some cards as they are None kept', columns: ['Card', 'Condition'], rows: 27, all: [false] });
      await set('anySet', 'true');
      assert.deepEqual((await shown()).columns, ['Card', 'Printing', 'Condition']);
      await p.tick('Keep the printing of all cards');
      assert.deepEqual(await shown(), { summary: 'Keep some cards as they are 27 of 27 kept', columns: ['Card', 'Printing', 'Condition'], rows: 27, all: [true, false] });
      await p.tick('Keep the printing of Brass Compass');
      await p.tick('Keep the condition of Brass Compass');
      await p.tick('Keep the condition of Daydream');
      assert.deepEqual((await shown()).all, ['some', 'some']);
      await p.fits();
      // What can't be seen for a while isn't forgotten.
      await set('anySet', 'false');
      assert.equal((await shown()).summary, 'Keep some cards as they are 2 of 27 kept');
      await set('anySet', 'true');
      await optimize(p);
      const { keep, cards } = await p.page.run(`return {
        keep: app.settings.keep,
        cards: app.result.after.packages.flatMap((x) => x.cards).map(({ item, offer }) => ({
          name: item.name, sku: item.sku, sameSet: item.productId === offer.productId, worse: offer.conditionId > item.conditionId,
        })),
      }`);
      assert.deepEqual([keep.printing.length, keep.condition.length], [26, 2]);
      const [free, ...others] = cards.sort((a, b) => /^Brass Compass/.test(b.name) - /^Brass Compass/.test(a.name));
      assert.ok(!keep.printing.includes(free.sku) && others.every((c) => c.sameSet && keep.printing.includes(c.sku)));
      assert.ok(cards.every((c) => !c.worse || !/^(Brass Compass|Daydream)/.test(c.name)));
      assert.ok(others.some((c) => c.worse), 'the others may be worse');
      await p.press('Show cards');
      assert.match(await p.text(), /Printing and condition kept by you Let it change/);
      await p.fits();
      clean(p);
    }),

    t.test('a card can keep its set or condition with a click in the plan', async () => {
      const p = await start('cards=27&sets=5&notes', { settings: { anySet: 'true', condition: 3 } });
      await optimize(p);
      await p.press('Show cards');
      const now = () => p.page.run(`return {
        saving: app.result.saving, sent: app.client.sent, prices: shop.requests.filter((r) => !r.includes('shippinginfo')).length, keep: app.settings.keep, stored: saved.get('settings').keep,
        focus: ${ROOT}.activeElement.innerText, row: ${ROOT}.activeElement.closest('li')?.innerText.replace(/\\s+/g, ' '),
        open: [...${ROOT}.querySelectorAll('.envelope details')].every((e) => e.open),
      }`);
      const first = await now();
      await p.press('Keep Coral Coast');
      await p.until(/^Save/);
      const second = await now();
      assert.deepEqual([second.keep.printing.length, second.keep.condition.length], [1, 0]);
      assert.deepEqual(second.stored, second.keep);
      assert.ok(second.saving <= first.saving);
      assert.ok(second.sent - first.sent <= 8, `${second.sent - first.sent} more requests`);
      assert.equal(second.focus, 'Let it change');
      assert.match(second.row, /Printing kept by you Let it change$/);
      assert.ok(second.open, 'the packages stay open');
      await p.press('Keep Near Mint');
      await p.until(/^Save/);
      const third = await now();
      assert.deepEqual([third.keep.printing.length, third.keep.condition.length], [1, 1]);
      assert.match(third.row, /ondition kept by you Let it change$/);
      await p.fits();
      for (let left = 2; left; left--) {
        await p.press('Let it change');
        await p.until(/^Save/);
      }
      const last = await now();
      assert.deepEqual(last.stored, { printing: [], condition: [], language: [] });
      assert.equal(last.saving, first.saving);
      // A plan on the way may have a new seller, whose shipping rate is checked.
      assert.equal(last.prices, third.prices, 'no price has to be asked again');
      assert.ok(last.focus);
      clean(p);
    }),

    t.test('other languages have to be allowed anew for every plan', async () => {
      const p = await start('cards=20&sets=3&foreign=0.4', { settings: { anySet: 'true' } });
      const form = () => p.page.run(`
        ${ROOT}.querySelector('.keep').open = true;
        const seen = (e) => e.checkVisibility();
        const boxes = [...${ROOT}.querySelectorAll('[name=languages]')].filter(seen);
        return {
          allowed: ${ROOT}.querySelector('[name=foreign]').checked, languages: boxes.map((b) => b.value), ticked: boxes.filter((b) => b.checked).length,
          columns: [...${ROOT}.querySelectorAll('.keep thead th')].filter(seen).map((e) => e.innerText), stored: Object.keys(saved.get('settings') ?? {}),
        };`);
      const plan = () => p.page.run(`return {
        languages: [...new Set(app.result.after.packages.flatMap((x) => x.cards).filter((c) => c.from).map((c) => c.offer.language))].sort(),
        kept: app.settings.keep.language, stored: saved.get('settings'), text: ${ROOT}.querySelector('main').innerText.replace(/\\s+/g, ' '), focus: ${ROOT}.activeElement.innerText,
      }`);
      const again = async () => {
        const { allowed, languages, columns, stored } = await form();
        assert.deepEqual({ allowed, languages, columns }, { allowed: false, languages: [], columns: ['Card', 'Printing'] });
        assert.ok(stored.includes('keep') && !stored.includes('languages'), 'the other settings are stored');
      };
      assert.equal((await form()).allowed, false);

      // All languages but the one all cards are in. Without Chinese, there is only Japanese in this shop.
      await p.tick('Allow other languages this time');
      const { languages, ticked, columns } = await form();
      assert.deepEqual([languages.length, languages.includes('English'), ticked, columns], [10, false, 10, ['Card', 'Printing', 'Language']]);
      await p.fits();
      await p.tick('Chinese (S)');
      await optimize(p);
      const first = await plan();
      assert.deepEqual(first.languages, ['English', 'Japanese']);
      assert.match(first.text, /Compared [\d,]+ listings, [\d,]+ of them in other languages\. .*\d+ cards? changes? to Japanese Don't change languages/);
      await p.press('Show cards');
      await p.fits();

      // One card stays in English, then all of them do.
      await p.press('Keep English');
      await p.until(/^Save/);
      const second = await plan();
      assert.deepEqual([second.kept.length, second.stored.keep.language, second.focus], [1, second.kept, 'Let it change']);
      assert.match(second.text, /Language kept by you Let it change/);
      assert.ok(!('languages' in second.stored));
      await p.press('Let it change');
      await p.until(/^Save/);
      assert.deepEqual((await plan()).languages, first.languages);
      await p.press("Don't change languages");
      await p.until(/^Save/);
      const third = await plan();
      assert.deepEqual(third.languages, ['English']);
      assert.doesNotMatch(third.text, /language/);

      // Back in the settings, after another plan with Japanese cards, and after closing the panel.
      await p.press('Change settings');
      await p.until(/^\d+ cards in/);
      await again();
      await p.tick('Allow other languages this time');
      await optimize(p);
      assert.match((await plan()).text, /cards? changes? language: \d+ \w+( \(S\))?, \d+ \w+/);
      await p.press('Change settings');
      await p.until(/^\d+ cards in/);
      await again();
      await p.tick('Allow other languages this time');
      await optimize(p);
      const before = await p.cart();
      const planned = await p.page.run('return app.result.after.total');
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      assert.equal((await p.cart()).total, planned);
      await p.press('Close');
      await p.page.run(`document.getElementById('button').shadowRoot.querySelector('button').click()`);
      await p.until(/^\d+ cards in/);
      await again();
      // Now that some cards are Japanese, English is another language as well.
      await p.tick('Allow other languages this time');
      assert.ok((await form()).languages.includes('English'));
      await p.fits();
      await p.press('Put the old cart back');
      await p.until(/^Old cart restored$/);
      assert.deepEqual(await p.cart(), before);
      clean(p);
    }),

    t.test('says so where there is nothing in other languages, and which cards keep their set', async () => {
      const p = await start('cards=0');
      await p.until(/empty/i);
      await p.page.run(`
        shop.products.push({ productId: 8888, productName: 'Golden Goose', setName: 'Coral Coast' }, { productId: 8889, productName: 'Silver Swan', setName: 'Coral Coast', game: 'Dice Dragons' });
        for (const productId of [8888, 8889]) {
          shop.skus.set(productId * 10 + 1, { productId, conditionId: 1, printing: 'Normal' });
          for (const [i, price] of [200, 100].entries()) shop.addListing({ sku: productId * 10 + 1, seller: shop.sellers[productId % 2 + 2 * i + 1], price, quantity: 1 });
          shop.put(shop.listings.at(-2));
        }
        app.close();
        document.getElementById('button').shadowRoot.querySelector('button').click();`);
      await p.until(/^2 cards in/);
      assert.match(await p.text(), /Any set 1 card keeps its set, because others with the same name may not be the same card\./);
      await p.tick('Allow other languages this time');
      await p.fits();
      await optimize(p);
      assert.match(await p.text(), /Compared 4 listings, none of them in another language\./);
      assert.doesNotMatch(await p.text(), /change languages/);
      clean(p);
    }),

    t.test('while the next plan is worked out, the old one can\'t be carried out', async () => {
      const p = await start('cards=27&sets=5&notes', { settings: { anySet: 'true', condition: 3 } });
      await optimize(p);
      await p.press('Show cards');
      // From now on the shop answers when it is told to.
      await p.page.run(`
        window.gate = Promise.withResolvers();
        const { request } = Object.getPrototypeOf(app.client);
        app.client.request = async function (...args) { await gate.promise; return request.apply(this, args); };`);
      const state = () => p.page.run(`
        const move = ${ROOT}.querySelector('footer .primary');
        return { move: move.innerText, disabled: move.disabled, busy: ${ROOT}.querySelector('main').ariaBusy, kept: app.settings.keep.printing.length };`);
      const waiting = { move: 'Working out the split', disabled: true, busy: 'true', kept: 0 };
      await p.press('Keep Coral Coast');
      assert.deepEqual(await state(), waiting);
      await p.press('Hide cards');
      assert.deepEqual(await state(), waiting);
      await p.fits();
      await p.press('Change settings');
      await p.until(/^\d+ cards in/);
      await p.page.run('gate.resolve()');
      await p.page.until('!app.run', 'the end of the run');
      assert.match(await p.text(), /^\d+ cards in/, 'the settings stay where they are');
      assert.equal(await p.page.run(`return ${ROOT}.querySelectorAll('[name=keepPrinting]:checked').length`), 0, 'a choice that was given up does not count');

      // Two choices in a row both count.
      await optimize(p);
      await p.press('Show cards');
      await p.page.run('window.gate = Promise.withResolvers()');
      await p.press('Keep Coral Coast');
      await p.page.run(`[...${ROOT}.querySelectorAll('button')].filter((b) => b.innerText === 'Keep Coral Coast')[1].click()`);
      assert.deepEqual(await state(), waiting);
      await p.page.run('gate.resolve()');
      await p.until(/^Save/);
      const { move, ...rest } = await state();
      assert.match(move, /^Move \d+ cards$/);
      assert.deepEqual(rest, { disabled: false, busy: null, kept: 2 });
      clean(p);
    }),

    t.test('a choice in the plan that fails leaves everything as it was', async () => {
      const p = await start('cards=27&sets=5&notes', { settings: { anySet: 'true', condition: 3 } });
      await optimize(p);
      await p.press('Show cards');
      const now = () => p.page.run(`return { keep: app.settings.keep, stored: saved.get('settings').keep, saving: app.result.saving, heading: ${ROOT}.querySelector('h3').innerText }`);
      const before = await now();
      await p.page.run('shop.intercept = () => [429, []]');
      await p.press('Keep Coral Coast');
      await p.until(/refused a request/);
      await p.press('Back to the plan');
      await p.until(/^Save/);
      assert.deepEqual(await now(), before);
      assert.deepEqual(await p.page.run(`return ${ROOT}.querySelector('footer .primary').disabled`), false);
    }),

    t.test('kept cards are still kept after the move, and with the old cart back', async () => {
      const p = await start('cards=27&sets=5&notes', { settings: { anySet: 'true', condition: 3 } });
      await p.page.run(`${ROOT}.querySelector('.keep').open = true`);
      await p.tick('Keep the condition of all cards');
      await optimize(p);
      const kept = async () => {
        await p.press('Close');
        await p.page.run(`document.getElementById('button').shadowRoot.querySelector('button').click()`);
        await p.until(/^\d+ cards in/);
        return p.page.run(`return {
          all: app.cart.items.length, skus: app.cart.items.map((i) => i.sku).sort().join(),
          ticked: [...${ROOT}.querySelectorAll('[name=keepCondition]:checked')].map((b) => Number(b.value)).sort().join(),
        }`);
      };
      const old = await p.page.run('return app.cart.items.map((i) => i.sku).sort().join()');
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      const moved = await kept();
      assert.notEqual(moved.skus, old, 'some cards are from another set now');
      assert.equal(moved.ticked, moved.skus);
      await p.press('Put the old cart back');
      await p.until(/^Old cart restored$/);
      const back = await kept();
      assert.equal(back.skus, old);
      assert.equal(back.ticked, old);
      clean(p);
    }),

    t.test('says where a few more dollars make shipping free, in the plan and after the move', async () => {
      const p = await start('cards=16&seed=33');
      await optimize(p);
      const near = () => p.page.run(`
        return [...${ROOT}.querySelectorAll('.envelope')].filter((e) => e.querySelector('.extra')).map((e) => {
          const { href, target, textContent, ariaLabel } = e.querySelector('a');
          return [e.querySelector('.name'), e.querySelector('.extra')].map((x) => x.innerText).concat(href, target, textContent, ariaLabel);
        });`);
      const planned = await near();
      assert.equal(planned.length, 2);
      const [name, text, ...link] = planned[0];
      const [, missing, less] = /^Add \$([\d.]+) for free shipping, \$([\d.]+) less in total$/.exec(text);
      assert.match(planned[1][1], /^Add \$[\d.]+ for free shipping, \$[\d.]+ more in total$/);
      const { key, game } = await p.page.run(`return { key: shop.sellers.find((s) => s.name === ${JSON.stringify(name)}).sellerKey, game: shop.game.toLowerCase() }`);
      assert.deepEqual(link, [`https://www.tcgplayer.com/sellers/${name.replaceAll(' ', '-')}/${key}?productLineName=${game}`, '_blank', 'Shop this seller', `Shop this seller: ${name}, opens in a new tab`]);
      await p.fits();
      await p.press('Show cards');
      await p.fits();
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      assert.match(await p.text(), /less than before\. What else could I add\? /);
      assert.deepEqual(await near(), planned);
      await p.fits();
      // Whoever follows the advice pays what the panel said.
      const change = await p.page.run(`
        const before = shop.total().total;
        const seller = shop.sellers.find((s) => s.sellerKey === ${JSON.stringify(key)});
        shop.put(shop.addListing({ sku: shop.products[0].productId * 10 + 5, seller, price: ${Math.round(missing * 100)}, quantity: 1 }));
        return shop.total().total - before;`);
      assert.equal(change, -Math.round(less * 100));
      clean(p);
    }),

    t.test('an empty cart', async () => {
      const p = await start('cards=0');
      await p.until(/empty/i);
      await p.fits();
      clean(p);
    }),

    t.test('a cart that is as good as it gets', async () => {
      const p = await start('cards=1');
      await optimize(p);
      assert.match(await p.text(), /^No cheaper split found/);
      await p.fits();
      assert.doesNotMatch(await p.text(), /What else/, 'this seller never ships for free');
      await p.press('Change settings');
      await p.until(/^\d+ cards? in/);
      clean(p);
      const other = await start('cards=1&seed=6');
      await optimize(other);
      assert.match(await other.text(), /^No cheaper split found.* What else could I add\? .* Add \$[\d.]+ for free shipping, \$[\d.]+ more in total Shop this seller$/);
      await other.fits();
      clean(other);
      // Direct ships for free from $50 on.
      const direct = await start('cards=0');
      await direct.until(/empty/i);
      await direct.page.run(`
        shop.products.push({ productId: 8888, productName: 'Golden Goose', setName: 'Coral Coast' });
        shop.skus.set(88881, { productId: 8888, conditionId: 1, printing: 'Normal' });
        shop.put(shop.addListing({ sku: 88881, seller: shop.sellers.find((s) => s.direct), price: 4601, quantity: 1, direct: true }));
        app.close();
        document.getElementById('button').shadowRoot.querySelector('button').click();`);
      await optimize(direct);
      assert.match(await direct.text(), /What else could I add\? TCGplayer Direct \$3\.99 shipping Add \$3\.99 for free shipping, the same in total Shop Direct$/);
      clean(direct);
    }),

    t.test('still finds a plan when the exact solver fails', async () => {
      const p = await start('cards=27&inexact');
      const before = await p.cart();
      await optimize(p);
      assert.match(await p.text(), /A perfect split of them could save \$[\d.]+ more at most\./);
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      assert.ok((await p.cart()).total < before.total);
      assert.ok(p.page.errors.length && p.page.errors.every((e) => e.startsWith('Optimize TCGPlayer shipping: no answer from the exact solver.')), p.page.errors.join());
    }),

    t.test('a refused request stops everything', async () => {
      const p = await start('cards=12&refuse=12');
      await p.until(/ in \d+ packages/);
      const before = await p.cart();
      await p.press('Optimize');
      await p.until(/refused a request/);
      assert.match(await p.text(), /Your cart is unchanged\.$/);
      const sent = await p.page.run('return shop.requests.length');
      await wait(300);
      assert.equal(await p.page.run('return shop.requests.length'), sent, 'no more requests');
      assert.deepEqual(await p.cart(), before);
      await p.focused();
      await p.fits();
    }),

    ...[['Finish moving', /^Moved \d+ cards?$/], ['Put the old cart back', /^Old cart restored$/]].map(([label, end]) =>
      t.test(`a move that broke off: ${label}`, async () => {
        const p = await start('cards=12&break=6');
        const before = await p.cart();
        await optimize(p);
        const planned = await p.page.run('return app.result.after.total');
        await p.press('Move');
        await p.until(/^Moving cards was interrupted$/);
        assert.match(await p.text(), /None are missing\./);
        await p.focused();
        await p.fits();
        // It is still there after the page has been loaded again.
        await p.page.run('app.reload(); await new Promise((done) => setTimeout(done, 400));');
        await p.until(/^Moving cards was interrupted$/);
        await p.press(label);
        await p.until(end);
        assert.equal((await p.cart()).total, label === 'Finish moving' ? planned : before.total);
      }),
    ),

    t.test('the extension was updated while the page stayed open', async () => {
      const p = await start('cards=8');
      await p.until(/ in \d+ package/);
      await p.page.run(`
        for (const name of ['get', 'set', 'remove']) app.storage[name] = async () => { throw new Error('Extension context invalidated.'); };
        app.close();
        document.getElementById('button').shadowRoot.querySelector('button').click();`);
      await p.until(/was updated/);
      assert.match(await p.text(), /Reload the page/);
      assert.ok((await p.buttons()).includes('Reload page'));
      await p.fits();
      assert.ok(p.page.errors.every((e) => e.startsWith('Optimize TCGPlayer shipping:')), 'nothing is left uncaught');
    }),

    ...[['break=6&times=1', 'an error'], ['silent=4&limit=300', 'an answer that never comes']].map(([trouble, name]) =>
      t.test(`a move goes on by itself after ${name}`, async () => {
        const p = await start(`cards=12&${trouble}`);
        await optimize(p);
        const planned = await p.page.run('return app.result.after.total');
        await p.press('Move');
        await p.until(/^Moved/);
        assert.equal((await p.cart()).total, planned);
        clean(p);
      }),
    ),

    t.test('a page that is frozen for a while goes on afterwards', { skip: isFirefox(path) && 'only Chrome and Edge freeze pages' }, async () => {
      const p = await start('cards=8&delay=80&limit=500');
      await p.until(/ in \d+ package/);
      await p.page.run('window.beats = [performance.now()]; setInterval(() => beats.push(performance.now()), 20)');
      await p.press('Optimize');
      await wait(200);
      assert.ok(await p.page.run('return Boolean(app.run)'), 'it is still at work');
      await p.page.send('Page.setWebLifecycleState', { state: 'frozen' });
      await wait(1500);
      await p.page.send('Page.setWebLifecycleState', { state: 'active' });
      await p.until(/^Save/);
      const pause = await p.page.run('return Math.max(...beats.slice(1).map((t, i) => t - beats[i]))');
      assert.ok(pause > 1000, `the page really stood still, for ${Math.round(pause)} ms`);
      clean(p);
    }),

    t.test('a card that sells out during the move', async () => {
      const p = await start('cards=12&soldout=1');
      const copies = await p.page.run('return shop.copies()');
      await optimize(p);
      await p.press('Move');
      await p.until(/^Moved \d+ cards?$/);
      assert.match(await p.text(), /No longer for sale, so these stay at the old seller/);
      assert.deepEqual(await p.page.run('return shop.copies()'), copies);
      await p.fits();
      clean(p);
    }),

    t.test('a full cart', async () => {
      const p = await start('cards=12&room=0');
      const copies = await p.page.run('return shop.copies()');
      await optimize(p);
      await p.press('Move');
      await p.until(/^Moving cards was interrupted$/);
      assert.match(await p.text(), /Your cart is full/);
      await p.fits();
      await p.page.run('shop.limit += 30');
      await p.press('Finish moving');
      await p.until(/^Moved \d+ cards?$/);
      assert.deepEqual(await p.page.run('return shop.copies()'), copies);
    }),

    t.test('a Direct listing the search does not know only surprises once', async () => {
      const p = await start('cards=20&direct=0.6');
      await p.page.run('for (const sku of shop.inventory.keys()) shop.outdated.set(sku, 0);');
      const paid = [];
      for (let round = 0; round < 6; round++) {
        await optimize(p);
        if (/^No cheaper/.test(await p.text())) break;
        await p.press('Move');
        await p.until(/^Moved \d+ cards?$/);
        paid.push((await p.cart()).total);
        const { planned, now } = await p.page.run(`return saved.get('move')`);
        assert.equal(now.total, paid.at(-1));
        const [, last] = await p.buttons();
        assert.equal(last, Math.abs(now.total - planned.total) > 1 ? 'Optimize again' : 'Close');
        if (last === 'Close') break;
        assert.match(await p.text(), /The plan said \$/);
        assert.doesNotMatch(await p.text(), /What else/, 'first things first');
        await p.fits();
        await p.press('Optimize again');
      }
      assert.ok(paid.length > 1 && paid.length < 5, `cart totals ${paid}`);
      assert.equal(paid.at(-1), Math.min(...paid));
      clean(p);
    }),

    t.test('any set, for a large cart with several versions of each card', async () => {
      const p = await start('cards=60&sets=5&notes', { settings: { anySet: 'true', condition: 3 } });
      const before = await p.cart();
      await optimize(p);
      await p.press('Show cards');
      await p.fits();
      const planned = await p.page.run('return app.result.after.total');
      await p.press('Move');
      await p.until(/^Moved \d+ cards$/);
      const after = await p.cart();
      assert.equal(after.total, planned);
      assert.ok(after.total < before.total);
      clean(p);
    }),

    t.test('only one tab at a time changes the cart', async () => {
      const first = await start('cards=12');
      const second = await start('cards=12', { beside: first.page });
      await Promise.all([optimize(first), optimize(second)]);
      // The first tab gets stuck in the middle of its move.
      await first.page.run(`
        let go;
        const gate = new Promise((done) => (go = done));
        window.go = go;
        const { request } = Object.getPrototypeOf(app.client);
        app.client.request = async function (...args) { await gate; return request.apply(this, args); };`);
      await first.press('Move');
      await second.press('Move');
      await second.until(/^Another tab is changing this cart$/);
      assert.match(await second.text(), /start over here\.$/);
      await first.page.run('go()');
      await first.until(/^Moved \d+ cards?$/);
      await second.press('Start over');
      await optimize(second);
      await second.press('Move');
      await second.until(/^Moved \d+ cards?$/);
    }),

    t.test('new sellers are named and can be left out without asking for prices again', async () => {
      const p = await start('cards=27&new=1');
      await optimize(p);
      assert.match(await p.text(), /\d+ new or low-rated sellers? in this plan/);
      assert.match(await p.text(), /\d+ sales?, (no rating yet|100% positive)/);
      await p.fits();
      const { sent, total } = await p.page.run('return { sent: app.client.sent, total: app.result.after.total }');
      await p.press('Leave');
      await p.until(/^Save/);
      assert.doesNotMatch(await p.text(), /new or low-rated/);
      const now = await p.page.run('return { sent: app.client.sent, total: app.result.after.total, sellers: app.settings.sellers }');
      assert.equal(now.sellers, 'established');
      assert.ok(now.total >= total);
      assert.ok(now.sent - sent < 30, `${now.sent - sent} more requests`);
      clean(p);
    }),

    t.test('games that keep their set offer no choice of printing', async () => {
      const p = await start('cards=12&game=Dice%20Dragons&sealed');
      await p.until(/ in \d+ packages/);
      const text = await p.text();
      assert.doesNotMatch(text, /Any set/);
      assert.match(text, /1 item stays|2 items stay/);
      await p.fits();
      await optimize(p);
      assert.equal(await p.page.run('return app.settings.anySet'), false);
      clean(p);
    }),

    t.test('the panel closes with Escape and gives the focus back', async () => {
      const p = await start('cards=6');
      await p.until(/ in \d+ packages?/);
      await p.page.run(`${ROOT}.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }))`);
      assert.equal(await p.page.run('return app.isOpen'), false);
      assert.equal(await p.page.run(`return document.getElementById('button').shadowRoot.activeElement?.innerText`), 'Optimize TCGPlayer shipping\nUnofficial add-on, not by TCGplayer');
      clean(p);
    }),
  ]);
}
