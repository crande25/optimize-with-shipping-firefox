# Changelog

Newest first. "For users" lists what you notice when using the extension, "Internals" is for
anyone working on the code.

## 1.0.0 (December 29, 2026)

Everything since 0.3.0. There was a 0.4.0 in between, but not on GitHub.

### For users

- The instructions and install pages show the new button, the settings with other languages, and a plan that uses
  them. They also say what happens to version 0.3.0 when you update.
- New: cards can change to other languages if you allow it. Tick "Allow other languages this time" in the settings
  and untick the languages you don't want. It is off by default and counts for one plan only, so it has to be
  ticked every time. The plan says how many cards change and into which languages. "Keep English" keeps a single
  card in its language, and "Don't change languages" works out a plan without the others. It takes no more
  requests than before. Cards keep their language where TCGplayer sells every language as a product of its own.
  Tested on TCGplayer with four cards on December 29: $119.84 before, $98.54 with "Any set", $73.69 with other
  languages as well. TCGplayer's cart showed the same total after the move, and the old cart came back.
- The extension is for all card games on TCGplayer, so the panel and the instructions no longer name one. If some
  cards keep their set with "Any set", the panel says how many and why.
- The add-on is called "Optimize TCGPlayer shipping" now, and so is its button. Before, it was "Optimize with
  shipping". Settings and the last move stay.
- The button no longer looks like a part of TCGplayer: the colour of kraft paper, a dashed edge, a parcel, and
  the line "Unofficial add-on, not by TCGplayer". It is where it was. The panel and the icon have the same
  colours.
- "Any set" works for the cards of one game only. In 0.3.0 it also worked for a second one, whose cards keep
  their set now.
- If TCGplayer refuses requests, the add-on really stops now. TCGplayer's firewall refuses in a way that browsers
  hide from add-ons: it looks like a connection that broke off. Before, such a request was sent a second time,
  and "Try again" worked at once. Now nothing is repeated, and there is a pause of a minute as after any other
  refusal. If your own connection breaks off for a moment, you have to wait for that minute as well.
- "Pay extra for fewer packages" understands "$2" and amounts with spaces. Before, those counted as $0 without
  a word. What isn't an amount is pointed out now, and the run doesn't start.
- The button no longer jumps to the corner of the window for a second when the page redraws itself. That
  could happen once TCGplayer's own button had been missing for five seconds in total.
- After "Cancel" in the very last moment of a run, the plan no longer shows up anyway.

### Internals

- `tools/make-pictures.js` (new), `npm run pictures`: takes `docs/button.png`, `docs/settings.png` and
  `docs/panel.png` from the preview. The one picture there was before had been taken by hand.
- The version went from 0.4.0 to 1.0.0 in `manifest.json` and `package.json`, because 0.4.0 is already published and
  Mozilla signs every version only once.
- Other languages: `rulesFor()` in `plan/wants.js` says which ones a card may have, from the new setting
  `languages` and the new list `keep.language`. A want has `filter.languages`, a list, instead of
  `filter.language`, and `listingTerm()` in `tcg/market.js` sends it. The `group` of a want no longer contains
  the language. `LANGUAGES` in `tcg/listing.js` are those TCGplayer has.
- `plan/wants.js`: `KINDS` names what a card can keep. `keptOf()`, `keepAfter()`, `choose()` in `ui/app.js` and the
  table in `ui/keep.js` work with any number of kinds. Settings stored by earlier versions have no
  `keep.language`, which counts as an empty list.
- `ui/app.js`: `remember()` stores the settings without `languages`, and `setup()` in `ui/views.js` never ticks
  the box. That is what makes the option count for one plan only.
- `plan/model.js`: of two copies at the same price from the same seller, the one in a language you have the card
  in comes first, before the better condition.
- `plan/describe.js`: moved copies are paired with the most similar ones they replace. Before, it was the first
  one, and two copies that only change sellers would have been said to swap their languages or sets.
- `tcg/cart.js`: stored moves name the `language` of every listing and the `languages` of every need, so that no
  copy in a wrong language stays when something sells out during a move. Those of earlier versions name none
  and still work.
- `ui/views.js`: `plan()` and `noSaving()` get the wants instead of the number of listings, to say how many of
  them are in other languages.
- With the option off, plans and requests are the same as before in 144 made-up carts. With it, the same total was
  possible with one card less in another language for 36 of 582 changed copies. Most of these carts just reach
  free shipping. The solver has no preference there, because that would cost it the proof.
- No game, set or real card is named any more, with two exceptions: `SAME_NAME_SAME_CARD` in `plan/wants.js`
  has TCGplayer's name of the game for which "Any set" works, and `GAME` in `tests/fake-tcg.js` has the same one,
  because the tests of "Any set" depend on it. The preview has made-up cards and sets, and the parameter `foreign`.
- README: the tables name no games. The results of two more games are back in the second one, which were in
  the README of 0.3.0.
- Tests: seven new ones for languages in `tests/flow.test.js` and two in `tests/panel.test.js`. `tests/fuzz.js` and
  `tests/tiny.js` try them as well, and the made-up shop has cards in two other languages. The test for keeping a
  card with a click counts lookups of prices instead of all requests: a plan on the way can have a new seller,
  whose shipping rate is checked. It had only passed because of the names the cards had before.
- `tcg/client.js`: a request that fails without an answer, although the browser is online and the time limit isn't
  reached, throws `Refused` with status 0 instead of `Failed`, with the browser's error as its `cause`. During the
  pause the same error is thrown again. Found on TCGplayer on December 29: its firewall answered the preflight
  request of a Chrome without a window with 403 and without CORS headers, so `fetch()` only said "Failed to
  fetch". `refuse()` in `tests/site.js` does the same, and `tests/extension.test.js` tries it in all browsers.
- `main.js`: `waited` starts anew whenever the site's button is there.
- `tcg/client.js`: a new answer in the cache throws out those that are too old. Six runs with 300 answers each,
  eleven minutes apart, left 34 MB before and 12 MB now.
- `ui/app.js`: `begin()` and `optimize()` look for a cancellation after the last thing they wait for.
- `ui/views.js`: `typedCents()` and the pattern `DOLLARS` for amounts. The phase `cart`, which nobody reported, is
  gone, and the form is read once per change instead of twice.
- `ui/styles.js`: the rules for the panel's buttons are only in the styles of the panel, not in those of the
  button on the page.
- `addItem()` and `setQuantity()` in `tcg/cart.js`, `toOffer()` in `tcg/market.js` and `DIRECT_RATE` in
  `tcg/shipping.js` are no longer exported, because only their own files use them. `core/exact.js` lost a
  variable without a use.
- `tools/serve.js` answers addresses it can't decode with 404 instead of ending.
- New tests: requests and moves that break off; the button after a redraw and in the corner, in all browsers; a
  cart with cards of two games; typed amounts; a run cancelled in the last moment. Each one fails when its fix or
  rule is taken out. In `tests/fake-tcg.js` a product can have a `game` of its own. Seller names in the tests are
  made up.
- `tests/fuzz.js`: a full cart no longer counts as a failure in the last part, which is about something else. That
  happened with seed 3475.
- README: signed-in carts and subscribers are "not tested", because nobody can know that "nobody has tried".
- `ui/launch.js` (new): `launchButton()` makes the button for the cart page and for the preview, which had a copy
  of its own.
- `ui/styles.js`: new colours, with `--edge` for the frames of fields, `--focus`, `--kraft` and `--kraft-deep`.
  `tools/make-icons.js` and `docs/style.css` follow them.
- `plan/wants.js`: one rule for names of versions, `VERSION`, instead of one per game.
- `manifest.json` has no `short_name` any more, the name is short enough. The id for Firefox, the names of the
  packages and the addresses of the repositories are the same as before, so updates and links keep working.

## 0.3.0 (December 29, 2026)

The first version on GitHub.

### For users

- Signed by Mozilla, so Firefox keeps it. Before, it was gone whenever Firefox closed.
- There is a package for Chrome and Edge now, without the parts that only Firefox needs. It works the same.
  If you had loaded the folder `extension` there, remove that one first, because the browser takes the new
  one for another extension. Settings have to be chosen again.
- Both have a repository and an install page of their own on GitHub. The license is MIT.
- New: "What else could I add?". Where $10 or less more from the same seller would make shipping free,
  the plan says how much is missing and what adding it does to the total, for example "Add $0.94 for
  free shipping, $0.55 less in total". These packages are listed again after the move, and also if there
  is no cheaper split. "Shop this seller" opens the seller's shop in a new tab, limited to the game of
  the package. It suggests no cards, because the extension only looks up cards that are in your cart.
  Tested on TCGplayer on December 29: its cart named the same $0.94, and one more card for $1.19 from
  this seller made the total $0.30 lower.
- New: single cards can keep their set or condition while the others may change. Choose them under "Keep
  some cards as they are" in the settings, or in the plan with a link such as "Keep Near Mint" or one that
  names the set. "Let it change" takes it back. The choice moves along with the card, and stays
  when you put the old cart back. Tested on TCGplayer with 8 cards on December 28: its cart showed the
  $7.03 the panel had promised, and the kept card had kept its set.
- Cheaper plans if the cart holds the same card in two conditions: before, copies that both could use were
  set aside for one of them, even if that one didn't need them.
- With the same card from several Direct sellers in the cart, a plan could cost more than it said. It
  counted on a seller shipping a card that TCGplayer Direct would ship once another copy was gone.
- After "Keep it there" the old plan can't be moved any more while the next one is worked out, and "Change
  settings" ends the work on it. Before, the panel jumped back to the plan a moment later. If something
  goes wrong meanwhile, there is a way back to the plan.
- The version is 0.3.0 now, because Mozilla signs every version only once.
- Works in Firefox 140 and newer. To stay installed it has to be signed by Mozilla, see README.md.
  Tested in Firefox 162 on a made-up shop and with two carts of 8 cards on TCGplayer. Both times
  TCGplayer's cart showed the total the panel had promised.
- Chrome and Edge have to be version 121 or newer, 120 before. Older ones refuse an extension that
  names a script for Firefox.
- The name is now "Optimize with Shipping for TCGplayer". Mozilla allows 45 characters, and the old one
  had 55. The description still says that it is not made by TCGplayer.
- Plans are worked out exactly. After a quick search of about a second, the open source solver HiGHS
  looks for a cheaper split or proves that there is none. For 23 carts recorded on TCGplayer it proved
  every plan (17 before), in 30 seconds altogether instead of 78, and made two of them cheaper, by
  $0.76 and $0.05. Of 23 made-up carts with 20 to 150 cards, 8 got cheaper and none dearer.
- "No cheaper split of them exists" can be relied on now. Before, it was wrong for 2 in 100 small
  made-up carts, by up to $1.29: a dearer copy from the same seller can lift an order to free
  shipping, and the extension overlooked that.
- With "Same set", fewer sellers are left out who could make the cart cheaper. In 25 made-up shops with
  thousands of sellers, plans cost 0.1% more than the best possible one, 0.7% before. It takes 15% more
  requests there. The limit of about three per card is the same as before. With "Any set" it is 0.6%
  in 11 made-up shops, 1.0% before, with as many requests as before.
- Large carts can take up to 10 seconds to work out, 6 before. If the exact solver can't run, the
  result of the search counts, and the panel says how much a perfect split could save at most.
- The extension is 4.3 MB larger and has a background worker for the solver. It needs no new
  permissions. After this update, reload the extension first and then the cart page.
- One failed request no longer stops a run. TCGplayer's servers fail about once in 2,000 requests; the
  request is then repeated once after two seconds. A move reads the cart again and goes on from there.
  A second failure within ten seconds stops with a message as before, a refusal always does.
- Trying other settings builds on the plan before: prices of the last ten minutes are used again, so
  it takes fewer requests, and a wider choice such as "Any condition" or "Any set" never leads to a
  dearer plan than the narrower one. "Let it move" never leads to a dearer plan either.
- Cheaper plans for big carts, by up to 5% in single cases, and more plans that are proven to be the
  cheapest: 7 of 8 test carts with 30 cards, 2 of 8 before.
- Cheaper plans with "Any set": in made-up shops they cost 0.7% more than the best possible plan on
  average, 2.2% before.
- Small carts with several copies of a card and "Any set" ask more sellers than before, 24 at least,
  but never send more than three requests per card in the cart.
- A request that never gets an answer ends after 30 seconds. Before, the panel waited forever.
- After an update of the extension, the button on a cart page that is still open asks to reload the
  page. Before, the panel stayed empty.
- New setting "Established sellers": 100 sales or more, at least 98% positive ratings. If a plan
  contains other sellers, the panel names them with their sales and rating and can leave them out.
- A card can turn out not to be in stock at TCGplayer Direct although TCGplayer's search says so. The
  extension now remembers this for 12 hours. Before, "Optimize again" could fall for the same
  listing again and again.
- Plans follow TCGplayer's rule for Direct: a seller's cards ship with Direct only if everything in
  the cart from this seller can, and only as long as TCGplayer has enough copies. Before, a cart
  could cost more after moving than the plan said.
- "Any set" finds all versions of a card, also those with a note in the name such as "(0245)" or
  "(Borderless)". It no longer takes art cards, tokens or other cards with a similar name.
- Cards that sold out while they were in the cart are replaced if somebody else has them. Before,
  the plan could count on them.
- A full cart is changed in rounds. If that is not possible either, the panel says so and nothing is
  lost.
- The total in the panel is worked out from the cards and the official rates. TCGplayer's own summary
  can lag behind for a while after changes.
- Subscribers in the United States pay no shipping for TCGplayer Direct in the plan either.
- The choice between same and any set is only there if the cart has cards that can change their set.
- The time estimate is based on measurements and counts the cards that can change their set.
- In narrow windows the panel no longer loses its left edge.
- After this update, choose "Verified sellers only" again if you had it on: the setting is stored in a
  new form. So are moves, which means that one made before the update can't be undone after it.
- Only one tab at a time can change the cart. Before, a second cart tab could "finish" or undo a move
  that was still running, and a card could get lost.
- Clicking the button on the page again while something is running no longer interrupts it.
- An expired sign-in now stops a move with an error message. Before, every card was reported as no
  longer for sale.
- "Put the old cart back" is also offered in the settings view, for as long as the cart is exactly as
  the last move left it. Before, closing the panel ended the chance to undo.
- A TCGplayer Direct order counts as one package, because it is charged once. TCGplayer's own summary
  counts it as two or more.
- The time estimate follows the chosen printing setting.
- "Optimize with shipping" button on the cart page, with a panel that shows the settings, the plan
  with every card that moves, and what you save.
- Settings: same or any set (for one game only), worst condition, verified sellers only,
  TCGplayer Direct, and what one package less is worth to you. They are remembered.
- "Keep it there" leaves a card with its seller and works out the rest again without new requests.
- Moving the cards changes the cart, "Put the old cart back" undoes it. A move that was interrupted
  can be finished or undone for 24 hours.
- Everything stops when TCGplayer refuses a request, and stays quiet for at least a minute.
- First version of the optimizer: finds the split of your cart across sellers with the lowest
  total including shipping, and moves cards to a slightly dearer seller when that saves a package.

### Internals

- `tools/package.js`: `pack()` also writes a package for Chrome and the same files as a folder, `dist/chrome`,
  and returns `{ firefox, chrome, unpacked }` instead of one path. For Chrome it leaves out
  `background-firefox.js`, `solver-worker.js`, `browser_specific_settings` and `background.scripts`. The
  package for Firefox is the same as before, byte for byte.
- `tests/extension.test.js` installs that folder in Chrome and Edge, `extension` before.
- Two repositories, `optimize-with-shipping-firefox` with all the source code and `optimize-with-shipping-chrome`
  with the finished extension. `tools/chrome-repo.js` (new), `npm run chrome-repo`, makes the second one from
  the first, so that nothing has to be changed twice. `chrome` (new) has its README and install page.
- `docs` (new): the install page for Firefox, for GitHub Pages. `tools/serve.js` knows stylesheets now, to look
  at it locally.
- `.gitattributes` keeps git from changing line ends, because packages are compared byte for byte.
- `tcg/shipping.js`: packages of `costOf()` have `missing`, the cents until shipping is free, 0 if it is
  already or never will be. `plan/extras.js` (new): `extraFor()` makes `{ missing, shipping, shop }` of
  it, or null if there is nothing to say, and `plan/describe.js` puts that into `extra` of every package.
  `FEW_DOLLARS`, the most that may be missing, only matters for Direct, because the limit of all other
  sellers is $5.
- The link to a shop has the seller's real name. TCGplayer finds the shop by its key and corrects a wrong
  name, but then forgets `productLineName`, which limits the shop to one game.
- Stored moves have `near`, the packages with `extra`, for the view after the move. Moves stored by the
  version before don't have it, and nothing is listed for them.
- `ui/views.js`: `whatElse()` lists the packages. In `ui/styles.js` they share the grid of a package in the
  plan.
- Tests: `flow.test.js`, `fuzz.js` and `panel.test.js` add one more card for the missing amount and compare
  what the made-up shop charges with what the plan said. For one cent less, shipping must not be free.
- Settings have a new field `keep: { printing, condition }`: two lists of SKU numbers, each of which stands
  for product, printing, language and condition. Stored settings without it get empty lists. They can only
  forbid more than the other settings do, so the cart as it is always stays a possible plan. In
  `plan/wants.js`, `rulesFor()` tells what one card allows, `keptOf()` what it keeps only because of the
  lists, and `keepAfter()` adds the copies that replace kept ones.
- `optimize.js`: `resolveWith(session, locks)` is now `adjust(session, { locks, keep })`. It returns a new
  session with the result and leaves the given one alone, so nothing is left behind if it fails or is
  cancelled. Cards that have to stay are no longer counted twice when an earlier plan is used again.
- Stored moves have `swaps`, pairs of old and new SKU. Their `needs` can have a `productId`, for cards that
  keep their set, and `group` is the same for a card in any set and condition. Moves stored by the version
  before can still be finished and undone. `toKeep()` in `tcg/cart.js` finds out which old copies to keep
  by matching instead of taking the strictest wish first, which doesn't work with two kinds of rules.
- `core/share.js` (new): `shareOut()` deals copies out so that as many needs as possible are met, and takes
  none away that was dealt out first unless there is no other way. `plan/sources.js` (new) keeps the
  books on who could use which copies.
- `plan/model.js`: `linesOf(session, locks)` prepares everything that doesn't depend on how sellers ship,
  and `buildProblem(cart, choice)` does the rest for each choice. Lines no longer reserve copies. Instead a
  problem has `limits`: offers of several lines that have only so many copies between them. The exact
  solver gets one row for each. The quick search can't count across lines, so `withoutLimits()` in
  `core/direct.js` promises every copy to one line for it (`sure` and `poolSure` of an offer).
- `core/direct.js`: a `Ticket` is `{ parts }` now, because copies of several lines can make a seller ship
  themselves together. Offers have `rivals`: listings that got TCGplayer's last copies in the present cart.
  Before, `limit` was lowered, also for plans without those listings. The search takes a break in every
  round, and leaves parts alone in which it can't plan anything.
- `core/exact.js`: only Direct listings that can make a seller ship themselves are kept whatever they cost.
  Before, ordinary ones were too, although they are looked at separately. That makes the problems smaller.
- `plan/describe.js`: `assign()` gives copies that are in the cart already to the card they are there for.
  A card of a plan has `item`, the cart item it stands for.
- `plan/gather.js`: finished lookups are in `session.read` and aren't repeated for the same cart. What is
  read for one entry also counts for others with the same card. If only a few cards can come from any set,
  one request per card asks up to 50 sellers of the plan at once. TCGplayer answers that as expected.
- `ui/keep.js` (new): the table in the settings. `ui/app.js`: `relock()` is now `choose()`, for sellers, sets
  and conditions. `ui/views.js`: what `plan()` returns has `wait()`.
- Tests: `tests/share.test.js` (new). `tests/tiny.js` has shops in which the same card is wanted with
  different rules, and also checks what the quick search claims without the exact solver. A plan that is
  only beaten by a listing nobody has asked for counts as `missed`. `tests/fuzz.js` has rules for some
  cards. New in `tests/helpers.js` is `allServed()`. In `tests/panel.test.js`, `start()` sets fields the way
  a click does.
- `manifest.json` for all browsers: Firefox takes `background.scripts`, Chrome `service_worker`. New are
  `browser_specific_settings.gecko` with the ID that signing needs (it has to stay the same, and only one
  Mozilla account can use it), and `data_collection_permissions`, which exists since Firefox 140. It says
  `websiteContent` and not `none`, because Mozilla counts everything that leaves the browser, also what
  goes back to the site it came from.
- `background-firefox.js` and `solver-worker.js` (new): in Firefox every job of the exact solver gets a
  worker of its own. All extensions share one thread there. With the solver on it and a content blocker
  installed, a request in another tab waited for 8 seconds, now 7 ms at most. `background.js` stays for
  Chrome and Edge, whose service workers have a thread of their own and can't start workers.
- `ui/lock.js` (new): `withLock()` and `isLocked()`, before in `ui/app.js`. In Firefox
  `navigator.locks` belongs to the page, which can't call functions of a content script or wait for its
  promises, so moving cards failed with "Permission denied to access property "then"".
- `main.js`: `start()` removes a button and a panel that are already there. Firefox starts a new version
  of an extension on open pages too, and what the old one left there no longer reacts.
- `tools/package.js` (new), `npm run package`: writes `dist/optimize-with-shipping-<version>.zip`, without
  another dependency. The same files always give the same package.
- `tests/firefox.js` (new) drives Firefox through WebDriver BiDi and offers the same as `launch()` in
  `tests/browser.js`. It refuses extensions with mistakes in the manifest, which Firefox only logs
  otherwise. `launch()` has the option `proxy` and returns `install()`, for updates. What `worker()`
  returns can only `end()`. If a browser refuses the extension, it is closed again.
- `tests/site.js` (new): a local proxy that answers for TCGplayer in all browsers, with a certificate made
  for the tests. It replaces the answers through Chrome's DevTools protocol, because WebDriver BiDi does
  not tell what a request sends. `tests/wait.js` (new): `wait()` and `poll()`.
- `tests/extension.test.js` also runs in Firefox, there with the package from `tools/package.js`. New parts:
  two tabs at once, and an update while the page is open. It uses 7 cards instead of 15, to save time.
  It no longer looks for WebAssembly in the worker: without an answer from the exact solver there is a
  warning, and that fails the test. `tests/panel.test.js` runs in Firefox as well as in Chrome or Edge,
  except for the frozen page, which Firefox can't be told to do.
- New dependency: HiGHS 1.16.1 as WebAssembly, in `extension/vendor/highs`. `highs.mjs`, `highs.wasm` and
  `LICENSE` are unchanged from the npm package `highs`, `THIRD_PARTY_NOTICES.md` is from the HiGHS
  repository (tag v1.16.1), because the package lacks it. To update, replace the files.
- `background.js` (new): service worker that runs the exact solver. `manifest.json` got `background` and
  a `content_security_policy` with `'wasm-unsafe-eval'`, without which WebAssembly doesn't load. A solve
  can't be interrupted, so it would freeze the page, and a content script can't start a worker from the
  extension's address. Jobs and answers travel as JSON through `chrome.runtime.sendMessage()`.
- `src/highs.js` (new): `solve({ task, start, timeMs })` returns `{ x, bound, proven }`. Never longer than
  20 seconds, because the browser ends a worker that doesn't react for about 30. Restarts and two of the
  heuristics are off: with them a proof took twice as long on the recorded carts.
- `core/exact.js` (new): `reduce()` leaves out what can't be part of a cheaper plan and gives the lower
  limit, `program()` writes the rest as an integer program. Every package has two states, below its
  free-shipping threshold and from it on, with separate numbers of copies. That is larger than one
  state with an extra rule, but much quicker to prove. The rule for Direct is part of the program, so
  parts for single sellers are hardly ever needed.
- `core/direct.js`: `solveDirect()` first searches for `searchMs` (1,000 ms; with 150 ms 5 of 20 carts
  stayed unproven, 400 to 2,000 ms hardly differ), then asks `exact`. The search goes on until the
  answer is there: with 100 cards and more the time runs out first, and without this 4 of 16 big carts
  were dearer than before. `once` ends after one search, for estimates. `PROVABLE` is gone. A plan
  counts as proven only by the limit of `reduce()` or by the one from HiGHS.
- `core/solver.js` only searches now. Gone are the branch and bound, `quickBound()`, `finishNow()`,
  `solveSync()` and the option `focus`. `solveSteps()` returns `{ picks, score, worth }`, has the option
  `stop` and keeps to its time in every stage. `finishInSlices()` waits for promises the solver yields
  and hands it the answer. `core/dual.js` lost the states for branching, `core/problem.js` lost
  `shortLines()`, because `reduce()` notices missing copies.
- `optimize({ exact })`: the exact solver, kept in the session for `resolveWith()`. `ask()` waits five
  seconds longer than agreed at most, warns in the console if there is no answer, and leaves the plan to
  the search. Time limits: 10 s for the plan, 5 s after "Keep it there". `App` takes `exact` as well.
- `gather()`: `slack` is the distance between the plan and the limit that belongs to the card values
  (`worth`). Before, it came from the branch and bound, whose limit belongs to other values. It was too
  small, so sellers were left out for a wrong reason.
- `plan/model.js`: `currentPlan()` says for every card whether its seller has to ship it (`way: 'host'`),
  so the cart itself can be the start of the exact solver. Sellers who certainly ship themselves count
  as `hosted`.
- Tests: `tests/extension.test.js` (new) installs the extension in every browser there is and lets the
  made-up shop answer for TCGplayer, also after the browser has ended the background worker.
  `tests/exact.test.js` (new) checks the program on its own. `bruteForce()` tries every number of copies
  of every offer; before, it left out the same dearer copies as the solver, which is why the wrong
  proofs went unnoticed. `solvePlain()` replaces `solveSync()`.
- `tests/browser.js` talks to the browser through a pipe, can load an extension, and cuts off every other
  computer. `errors` contains warnings too. `browserPaths()` replaces `browserPath()`.
  `tests/preview-worker.js` (new) runs `background.js` for the preview, `inexact` in the address makes it
  fail. `tools/serve.js` knows `.mjs` and `.wasm`. `tests/bench.js` shows the search alone as well.
- `Client.insist(task)`: runs a task once more, two seconds after a `Failed` with status 0, 500, 502 or
  504, unless another one happened in the ten seconds before. Used for every request with
  `cache: true` and for `reach()`, whose work is now in `bring()`; both do no harm the second time.
  503 is not repeated, because it can mean that the server wants fewer requests.
- `optimize()` takes `earlier`, the session of the plan before, and carries over `seen`, `rates` and all
  plans if it was for the same country and its oldest price (`session.at`) is younger than
  `client.cacheMs`. A move reloads the page, so nothing old survives it. `gather()` first gives the
  known listings to the cards they fit (`isCard()` in `plan/wants.js`), and its rule "60 listings are
  enough" counts new ones only.
- `session.plans`: all plans so far, by the cards that had to stay. `solveDirect()` takes them as
  `plans` and puts those that are still possible into the race (`adopt()`), so no result is worse than
  one that was already found. The search starts from the best of them.
- `solveDirect()` uses all of its time: parts without a proof are kept in `unsure` and searched again
  with other random numbers. Up to 45 cards (`PROVABLE`) the last 30% of the time belong to the proof;
  carts of 60 cards and more were never proven in tests.
- `solveSteps()`: option `focus`, `'search'` without branch and bound, `'proof'` with nothing else. The
  random changes go on from plans up to 1.5% dearer than the best (before 5 cents), because big carts
  have many nearly equal plans in between. Tried without gain: combining good plans, fresh starts,
  bigger random changes, 12 to 48 seconds instead of 6.
- Time limits: 6 s for the plan, 3 s after "Keep it there" (1.5 s gave plans that were 0.1% dearer on
  average for 60 to 80 cards), 0.35 s for the estimates between rounds of reading (0.7 s and 0.2 s
  gave the same plans).
- `tcg/client.js`: option `limitMs`, 30 seconds per request including the body. The time is counted in
  30 steps (`timeLimit()`), so time in which the browser had frozen the page doesn't count; a plain
  `AbortSignal.timeout()` gave up right after waking.
- `App.open()` catches errors of `unfinished()`: the storage is gone after an update of the extension.
- `plan/gather.js`, any set: a seller is asked about as many versions as fit into one answer of 50,
  estimated from the share of cards the seller is known to have. Asking for more hid the dearer
  cards, because TCGplayer lists cheap ones first. Interesting sellers are ranked with their real
  shipping rates (`guessSellers(lines, asked, rateOf)`, `rateFinder({ seen, rates }, other)`). Tried
  without gain: a full list for every card before asking sellers, 150 versions for everybody.
- `plan/stock.js` (new): `learnStock()` notes what a cart proves about Direct's stock, `withStock()`
  corrects listings with it, `recall()` drops what is older than 12 hours. Consignment cards prove
  nothing, they need no stock. Without this memory 20 of 240 simulated carts went in circles.
- Stored data (`chrome.storage.local`): new entry `stock`. `settings.verified` became
  `settings.sellers` (`'any'`, `'established'`, `'verified'`). `move` holds `target` and `undo` as
  `{ listings, needs }`; moves in the older form are ignored.
- `core/direct.js` (new): the Direct rule. The solver may mix Direct cards and cards shipped by the
  seller freely, which gives a limit no real plan can beat; if an answer breaks the rule for a
  seller, the problem is split into the ways this seller can ship. `core/problem.js` got `pool` and
  `poolCap` (stock shared by several offers), `inStock()` and `scoreOf()`.
- `core/solver.js`: branches on whether a package reaches the free-shipping threshold as well
  (states `REACH` and `BELOW` in `core/dual.js`), and fills up incomplete plans after random changes
  (`refill()`). Options `limit` and `worth`. `solve()` was replaced by `finishNow()` and
  `finishInSlices()`; the page breathes through a `MessageChannel`, because timers of hidden tabs run
  once a second.
- `plan/` (new folder) holds what was in `optimize.js`: `gather.js` (what to ask), `model.js` (the
  problem for the solver), `wants.js` (which cards fit), `describe.js` (the plan in words, target and
  undo). The sellers of the plan so far are asked first, because what else they have needs no further
  package.
- `tcg/listing.js` (keys, conditions, `isEstablished()`) and `tcg/shipping.js` (rates, `costOf()`) are
  new, split off `tcg/market.js`. `search(client, term, filter, options)` replaces the search for one
  name. `DIRECT_MINIMUM` became `directPrice()`.
- `tcg/cart.js`: reads the cart with `validatecart`. `reach()` works in rounds if the cart is full
  (`CartFull`, TCGplayer's `CAPI-34`). `addItem()`, `setQuantity()`, `readItems()` are new. Items have
  `consigned`.
- `loader.js` learns the cart key and the country from the page's own requests; `shownCart()` returns
  `{ key, country }`.
- Tests: `tests/panel.test.js` drives the real panel in the installed Chrome or Edge
  (`tests/browser.js`), `tests/fuzz.js` runs the whole flow in random shops with sold-out cards, server
  errors, a full cart and wrong Direct stock, `tests/tiny.js` checks plans in tiny shops against every
  possible way to buy the cards, `tests/direct.test.js` the Direct rule. `tests/bench-market.js` has the
  option `playsets`, `tests/helpers.js` has `eachSeed()` and `wholeMarket()`. The made-up shop knows
  Direct's stock, consignment, sales and ratings, and takes the median price as `value`.
- `tests/preview.html`: more situations in the address, such as `break=6&times=1` (errors while moving),
  `silent=4` (an answer that never comes), `limit`, `new`, `game`. `tools/serve.js` exports `serve()`.
- `package.json`: scripts `fuzz` and `tiny`, and `engines.node` 24.2 or newer, because the tests use
  `import.meta.main`.
- `App.change()` runs under the browser lock `optimize-with-shipping` (Web Locks, one per site and
  browser profile). `unfinished()` ignores a move while a tab holds the lock.
- `move.unseen` is reset when a move starts. An undo inherited `true` from the move before it, so a
  second tab could have announced it as finished.
- `App.attach()` empties the panel before showing it, so the last view can't be clicked while the cart
  is being read.
- `README.md` with installation, settings, limits and the rules for requests. New scripts in
  `package.json`: `preview`, `bench:market`, `icons`.
- `loader.js` runs at `document_start` instead of `document_idle` and watches the page's own requests
  to learn which cart it shows. `readCart()` takes that key as `shown` and prefers it to the one from
  the account lookup, so signed-in and signed-out carts work the same way. It has to watch live:
  the browser's list of past requests holds 250 entries and is full before the cart is read.
- `main.js`: `start()` takes `{ shownCart }`. `App` takes `shownCart` as an optional service.
- `summary.packages` from `readCart()` counts shipping charges instead of using TCGplayer's
  `packageCount`. `DIRECT` moved from `tcg/market.js` to `tcg/cart.js`, next to the new `packageKey()`.
- Stored data: the `move` entry has a new field `left`, the cart after the move. Undo from the
  settings view compares it with the current cart.
- `addItem()` throws on status 401. All other 4xx answers still mean "not available".
- `views.js` no longer uses inline `style` attributes, which a content security policy can block.
- `core/candidates.js`: picks sellers worth another look. `rankSellers()` for one set, where a request
  covers up to 50 sellers for one card, `guessSellers()` for any set, where a request covers one
  seller for the whole list. Without the second, any-set plans were 5 to 14% too expensive.
- `tcg/client.js`: the only place that sends requests. One at a time, 250 ms apart, identical reads
  are reused for ten minutes, 403 and 429 block everything for 60 seconds or `Retry-After`.
- `tcg/cart.js`: reads and changes the cart. `reach()` brings the cart to a wanted state and is used
  to apply, finish and undo. It adds first, reads the cart again, and removes only what was replaced.
- `tcg/market.js`: listings, search across sets, official shipping rates.
- `optimize.js`: which requests to send, how a cart becomes a problem for the solver, and the plan in
  words the panel can show. Shipping rates of the chosen sellers are checked against the official
  ones, and the plan is made again if one differs.
- `ui/`: panel and button in shadow roots, so styles don't leak either way. Text is always set as
  text, never as HTML.
- Stored data (`chrome.storage.local`): `settings`, and `move` with everything needed to finish or
  undo the last move. It is written before the first change to the cart.
- `manifest.json` (Manifest V3): only permission is `storage`, only site is `www.tcgplayer.com`.
  `src/*` is web accessible because the loader imports the modules from the page.
- `tools/make-icons.js` draws the icons, `tools/serve.js` serves the project on localhost for the
  preview, `.claude/launch.json` starts it.
- `tests/fake-tcg.js`: a made-up shop that answers the same requests as TCGplayer.
  `tests/flow.test.js` runs planning, moving, undoing, interruptions, refusals and sold-out cards on
  it, `tests/preview.html` the real panel, `tests/bench-market.js` compares plans with ones that know
  the whole market.
- `core/problem.js`: the cart as lines, packages and offers in whole cents, plus an independent
  price check (`priceOf`) that shares no code with the solver.
- `core/assign.js`: `Assigner` splits cards over a fixed set of sellers. `bound()` is a quick lower
  bound, `refine()` an actual split that balances all sellers around their free-shipping threshold.
  An earlier version filled one seller after another and missed plans that were 1 to 2% cheaper.
- `core/dual.js`: lower bound over all sellers (Lagrangian relaxation), used to rule sellers out
  and to prove a plan is the cheapest.
- `core/solver.js`: local search, random restarts, then branch and bound. Written as a generator so
  it runs in short slices and the page stays responsive. New sellers stay open while the ones they
  replace are closed; without that, a seller that is slightly dearer on every card was never tried.
  Packages that hold locked cards can never be closed; without that, some plans were wrongly called
  the cheapest.
- `tests/`: comparison with brute force on 4,500 small random carts, the "20 cents instead of 10"
  case, locked cards, short supply. `tests/bench.js` measures market-sized carts.
- `package.json`: no dependencies, tests run with Node's built-in runner.
