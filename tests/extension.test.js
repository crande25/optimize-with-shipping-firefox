/**
 * The extension as it gets installed, in every browser there is, on a page that takes the place of
 * TCGplayer's cart. A made-up shop answers all requests, so nothing reaches the real site.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from '../tools/package.js';
import { browserPaths, isFirefox, launch } from './browser.js';
import { FakeTCG } from './fake-tcg.js';
import { replaceSite, SITE } from './site.js';
import { poll, wait } from './wait.js';

const FOLDER = fileURLToPath(new URL('../extension', import.meta.url));
const OURS = `document.querySelectorAll('[data-tool^="optimize-with-shipping"]')`;
const PLACE = `document.querySelector('[data-tool="optimize-with-shipping-button"]')`;
const BUTTON = `${PLACE}?.shadowRoot.querySelector('button')`;
const PANEL = `document.querySelector('[data-tool="optimize-with-shipping"]')?.shadowRoot`;

const paths = browserPaths();
test('extension', { concurrency: true, skip: paths.length ? false : 'needs Chrome, Edge or Firefox, set BROWSER to its path' }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'tcg-package-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const packages = await pack(folder);

  await Promise.all(paths.map((path) => t.test(basename(path), async (t) => {
    const shop = new FakeTCG({ seed: 4, cards: 7, sellers: 400, direct: 0.1 });
    for (const p of shop.products) {
      const cheapest = shop.listings.filter((l) => l.productId === p.productId && l.conditionId === 1 && !l.direct).sort((a, b) => a.price - b.price)[0];
      if (cheapest) shop.put(cheapest);
    }
    const before = shop.total();
    const site = await replaceSite(shop);
    t.after(() => site.close());
    const browser = await launch(path, { extension: isFirefox(path) ? packages.firefox : packages.unpacked, proxy: site.proxy });
    t.after(() => browser.close());

    const placed = t.test('the button finds its place again when the site redraws itself', async () => {
      const page = await browser.open(`${SITE}/cart`);
      await page.until(BUTTON, 'the button');
      await page.run("window.block = document.querySelector('.optimize-btn-block')");
      const redraw = () => page.run(`block.remove(); ${PLACE}?.remove();`);
      const docked = async () => {
        await page.run('document.body.prepend(block)');
        await page.until(`block.nextElementSibling === ${PLACE} && !${PLACE}.classList.contains('floating')`, 'the button below the one of the site');
      };
      // The site's own button is gone for good: ours floats in the corner after a few seconds.
      await redraw();
      await page.until(`${PLACE}?.classList.contains('floating')`, 'the button in the corner');
      await docked();
      // Gone for a moment only: ours waits.
      await redraw();
      await wait(2500);
      assert.equal(await page.run(`return ${PLACE}`), null);
      await docked();
      assert.deepEqual(page.errors, []);
    });

    /** A tab with the cart and the panel open. */
    const open = async () => {
      const page = await browser.open(`${SITE}/cart`);
      const tab = {
        page,
        heading: (pattern) => page.until(`${pattern}.test(${PANEL}?.querySelector('h3')?.innerText)`, `the heading ${pattern}`),
        press: (label) => page.run(`[...${PANEL}.querySelectorAll('button')].find((b) => b.innerText.startsWith('${label}')).click()`),
        text: () => page.run(`return ${PANEL}.querySelector('main').innerText`),
        async start() {
          await page.until(BUTTON, 'the button');
          await page.run(`${BUTTON}.click()`);
        },
        /** Plans, and makes sure that the exact solver has proven the plan. Without its answer there is a warning. */
        async optimize() {
          await tab.heading(/ in \d+ packages$/);
          await tab.press('Optimize');
          await tab.heading(/^Save \$/);
          assert.match(await tab.text(), /No cheaper split of them exists\./);
          assert.ok(await browser.worker(), 'the background script runs');
          assert.deepEqual(page.errors, []);
        },
      };
      await tab.start();
      return tab;
    };
    const first = await open();
    await first.optimize();

    // Browsers end the background script after half a minute without work, and start it again when needed.
    await (await browser.worker()).end();
    await poll(async () => !(await browser.worker()), 'the end of the background script');
    await first.press('Change settings');
    await first.optimize();

    // Only one tab at a time changes the cart. The first one gets stuck in the middle of its move.
    const second = await open();
    await second.optimize();
    const release = site.hold();
    await first.press('Move');
    await second.press('Move');
    await second.heading(/^Another tab is changing this cart$/);
    release();
    await first.heading(/^Moved \d+ cards?$/);
    assert.ok(shop.total().total < before.total);
    assert.deepEqual(first.page.errors, []);

    await placed;
    // An update while the page is open. Only Firefox starts the new version there.
    await browser.install(isFirefox(path) ? FOLDER : packages.unpacked);
    if (isFirefox(path)) {
      await first.page.until(`${OURS}.length === 1`, 'the new button on its own');
      await first.start();
      await first.heading(/ in \d+ packages?$/);
      await first.press('Put the old cart back');
      await first.heading(/^Old cart restored$/);
      assert.deepEqual(shop.total(), before);
      assert.deepEqual(first.page.errors, []);
    } else {
      await first.press('Close');
      await first.start();
      await first.heading(/^This extension was updated$/);
    }

    // A refusal the browser doesn't let anybody read is still one: nothing is repeated.
    const refused = site.refuse();
    const third = await open();
    await third.heading(/^No answer from TCGplayer$/);
    await wait(2500);
    assert.equal(refused.filter((x) => !x.includes('/summary?')).length, 1, refused.join());
  })));
});
