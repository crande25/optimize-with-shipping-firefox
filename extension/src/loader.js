/**
 * Runs on every TCGplayer page, because the site moves between pages without reloading. All it does
 * is note which cart the page shows, and load the tool once the cart page is open.
 */
(() => {
  // The page's own request names the cart you are looking at, signed in or not. The list of past
  // requests holds 250 entries and is full before the cart is read, so it has to be watched live.
  const shownCart = { key: '', country: '' };
  new PerformanceObserver((list) => {
    for (const { name } of list.getEntries()) {
      const key = /^https:\/\/mpgateway\.tcgplayer\.com\/v1\/cart\/([^/?]+)\//.exec(name)?.[1];
      if (!key) continue;
      shownCart.key = key;
      shownCart.country = /[?&]countryCode=([A-Z]{2})\b/.exec(name)?.[1] ?? shownCart.country;
    }
  }).observe({ type: 'resource', buffered: true });

  const check = () => {
    if (document.readyState === 'loading' || !/^\/cart\/?$/.test(location.pathname)) return;
    clearInterval(timer);
    import(chrome.runtime.getURL('src/main.js')).then((main) => main.start({ shownCart: () => ({ ...shownCart }) }));
  };
  const timer = setInterval(check, 500);
})();
