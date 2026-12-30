# Optimize TCGPlayer shipping: add-on for Chrome and Edge

An extension that adds an "Optimize TCGPlayer shipping" button to TCGplayer's cart page and finds the split
across sellers with the lowest total, shipping included. A card moves to a seller who asks 10 cents more
if that gets rid of a $1.49 package.

Not made by TCGplayer. Read [the part about their terms](#what-it-does-on-tcgplayer) before using it.

## Install

For Chrome or Edge 121 or newer. The [install page](https://crande25.github.io/optimize-with-shipping-chrome/) has the same steps.

1. Download [the ZIP file](https://github.com/crande25/optimize-with-shipping-chrome/releases/latest/download/optimize-with-shipping-chrome.zip)
   and extract it to a folder that can stay where it is.
2. Open `chrome://extensions` (in Edge `edge://extensions`) and turn on **Developer mode**.
3. Choose **Load unpacked** and pick the extracted folder, the one with `manifest.json` in it.
4. Open your TCGplayer cart, or reload it.

Leave Developer mode on: without it the browser switches the extension off. To update, replace the files in
the folder with the newest ones, press the reload button on the extension's card, and reload the cart page.
Version 0.3.0 was called "Optimize with Shipping". In the same folder, the new one keeps your settings.

For Firefox there is [a repository of its own](https://github.com/crande25/optimize-with-shipping-firefox), with
[its own install page](https://crande25.github.io/optimize-with-shipping-firefox/).

<!-- section: Use -->

<!-- section: What it does on TCGplayer -->

<!-- section: What it saves -->

<!-- section: Limits -->

## Development

The folder `extension` is the extension as it runs in the browser. It is made from the
[repository for Firefox](https://github.com/crande25/optimize-with-shipping-firefox), which has the source code of both, the tests and
the changelog. Please make changes there.

## License

[MIT](LICENSE). The included solver HiGHS has [its own MIT License](extension/vendor/highs/LICENSE).
