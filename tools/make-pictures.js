/**
 * Takes the pictures for the install pages and the README, with the real button and panel on the made-up
 * shop of tests/preview.html: docs/button.png, docs/settings.png and docs/panel.png.
 * Needs Chrome or Edge. Usage: node tools/make-pictures.js
 */
import { writeFile } from 'node:fs/promises';
import { browserPaths, isFirefox, launch } from '../tests/browser.js';
import { serve } from './serve.js';

const SHOP = 'cards=12&seed=33&sets=5&foreign=0.12&delay=0';
const PANEL_WIDTH = 460;
// So high that the lower edge cuts nothing in half.
const SETTINGS_HEIGHT = 764;
const PLAN_HEIGHT = 780;
const MARGIN_AROUND_BUTTON = 8;

// These run in the page.
const LAUNCH_BUTTON = `document.getElementById('button')?.shadowRoot?.querySelector('button')`;
const PANEL = 'app.host.shadowRoot';
const HEADING = `${PANEL}.querySelector('h3')?.innerText`;

/** Saves a part of the page as docs/<name>.png, twice as large, so that it is sharp on every screen. */
async function takePicture(page, name, area) {
  const { data } = await page.send('Page.captureScreenshot', { clip: { ...area, scale: 2 } });
  await writeFile(new URL(`../docs/${name}.png`, import.meta.url), Buffer.from(data, 'base64'));
}

/** Saves the panel as docs/<name>.png, in a window of the given height. */
async function takePictureOfPanel(page, name, height) {
  await page.run(`${PANEL}.activeElement?.blur()`);
  await page.resize(PANEL_WIDTH, height);
  await takePicture(page, name, { x: 0, y: 0, width: PANEL_WIDTH, height });
}

/** The place of the button on the page, with a margin. */
async function areaOfButton(page) {
  const button = await page.run(`const { x, y, width, height } = ${LAUNCH_BUTTON}.getBoundingClientRect(); return { x, y, width, height }`);
  return {
    x: button.x - MARGIN_AROUND_BUTTON,
    y: button.y - MARGIN_AROUND_BUTTON,
    width: button.width + 2 * MARGIN_AROUND_BUTTON,
    height: button.height + 2 * MARGIN_AROUND_BUTTON,
  };
}

const browserPath = browserPaths().find((path) => !isFirefox(path));
if (!browserPath) throw new Error('The pictures need Chrome or Edge.');
const site = await serve();
const browser = await launch(browserPath);
try {
  const page = await browser.open(`${site.address}/tests/preview.html?${SHOP}`, { width: PANEL_WIDTH, height: PLAN_HEIGHT });
  await page.send('Emulation.setScrollbarsHidden', { hidden: true });
  await page.until(`!!${LAUNCH_BUTTON}`);
  await page.run(`document.body.style.background = '#fff'`);
  await takePicture(page, 'button', await areaOfButton(page));

  await page.run(`${LAUNCH_BUTTON}.click()`);
  await page.until(`/ in \\d+ packages/.test(${HEADING})`);
  await page.run(`${PANEL}.querySelector('[name=anySet][value=true]').click()`);
  await page.run(`${PANEL}.querySelector('[name=foreign]').click()`);
  await takePictureOfPanel(page, 'settings', SETTINGS_HEIGHT);

  await page.run(`[...${PANEL}.querySelectorAll('button')].find((button) => button.innerText.startsWith('Optimize ')).click()`);
  await page.until(`/^Save/.test(${HEADING})`, 'a plan', 20_000);
  await takePictureOfPanel(page, 'panel', PLAN_HEIGHT);
} finally {
  await browser.close();
  site.close();
}
