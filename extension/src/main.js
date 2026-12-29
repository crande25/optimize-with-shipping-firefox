/** Puts the button on the cart page and keeps it there while the site redraws itself. */
import { Client } from './tcg/client.js';
import { App } from './ui/app.js';
import { h } from './ui/dom.js';
import { buttonStyles } from './ui/styles.js';

const storage = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value }),
  remove: (key) => chrome.storage.local.remove(key),
};

/** Asks the exact solver, which runs in the background: ../background.js or ../background-firefox.js. */
async function exact(job) {
  const answer = await chrome.runtime.sendMessage(job);
  if (answer.error) throw new Error(answer.error);
  return answer;
}

const onCartPage = () => /^\/cart\/?$/.test(location.pathname);

/** @param {{ shownCart: () => { key: string, country: string } }} page tells which cart the page has loaded, '' if unknown */
export function start({ shownCart }) {
  // Firefox also starts a new version on pages that are open. What the old one left there is dead.
  for (const old of document.querySelectorAll('[data-tool^="optimize-with-shipping"]')) old.remove();
  const app = new App({ client: new Client(), storage, exact, shownCart, reload: () => location.reload() });
  const button = h('button', { type: 'button', class: 'primary', onclick: () => app.open(button) }, app.title);
  const host = h('div', { 'data-tool': 'optimize-with-shipping-button' });
  host.attachShadow({ mode: 'open' }).append(h('style', {}, buttonStyles), button);
  let waited = 0;
  const place = () => {
    if (!onCartPage()) {
      host.remove();
      waited = 0;
      return;
    }
    const own = document.querySelector('[data-testid="btnOptimize"]');
    const anchor = own?.closest('.optimize-btn-block') ?? own;
    if (anchor) {
      host.classList.remove('floating');
      if (anchor.nextElementSibling !== host) anchor.after(host);
    } else if (++waited > 5 && !host.isConnected) {
      // In case TCGplayer renames its own button or drops it.
      host.classList.add('floating');
      document.body.append(host);
    }
  };
  place();
  setInterval(place, 1000);
  if (onCartPage()) app.resume();
}
