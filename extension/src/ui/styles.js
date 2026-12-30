/**
 * Styles of the button and the panel. Both live in shadow roots, so nothing leaks either way. The colours
 * are those of kraft paper and parcels, to look nothing like TCGplayer's own blue and white.
 */

const tokens = `
:host {
  all: initial;
  --ink: #2c2218;
  --ink-soft: #675844;
  --paper: #ffffff;
  --mist: #f6efe2;
  --line: #dccfb8;
  --edge: #97866b;
  --kraft: #e3cb9b;
  --kraft-deep: #d8bb82;
  --post: #7b4a16;
  --post-deep: #5a340c;
  --focus: #b8741a;
  --saved: #0a6b45;
  --alert: #a32015;
  color-scheme: light;
  font: 400 14px/1.45 "Segoe UI Variable Text", "SF Pro Text", system-ui, sans-serif;
  color: var(--ink);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, select, input { font: inherit; color: inherit; }
button { cursor: pointer; }
:focus-visible { outline: 3px solid var(--focus); outline-offset: 2px; }
`;

export const buttonStyles = `${tokens}
:host { display: block; }
:host(.floating) { position: fixed; right: 24px; bottom: 24px; z-index: 2147483000; }
/* A parcel label: square, dashed, set to the left. TCGplayer's buttons are round, plain and centred. */
.launch {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  margin-top: 12px;
  padding: 8px 14px;
  border: 2px dashed var(--post);
  border-radius: 0;
  background: var(--kraft);
  text-align: left;
}
.launch:hover { background: var(--kraft-deep); }
.launch svg { flex: none; }
.launch strong { display: block; font-size: 15px; font-weight: 700; line-height: 1.3; }
.launch small { display: block; font-size: 12px; line-height: 1.35; }
`;

export const panelStyles = `${tokens}
.primary, .secondary {
  min-height: 44px;
  padding: 8px 16px;
  border-radius: 6px;
  font-weight: 600;
}
.primary { border: 1px solid var(--post); background: var(--post); color: #fff; }
.primary:hover { background: var(--post-deep); border-color: var(--post-deep); }
.secondary { border: 1px solid var(--line); background: var(--paper); }
.secondary:hover { border-color: var(--ink-soft); }
.primary:disabled { border-color: var(--line); background: var(--mist); color: var(--ink-soft); cursor: default; }
.panel {
  position: fixed;
  inset: 0 0 0 auto;
  z-index: 2147483001;
  width: min(460px, 100%);
  display: grid;
  grid-template-rows: auto 1fr auto;
  background: var(--paper);
  border-left: 1px solid var(--line);
  box-shadow: -12px 0 32px rgb(44 34 24 / 0.16);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 8px 8px 24px;
  border-bottom: 1px solid var(--line);
}
header h2 { margin: 0; font-size: 14px; font-weight: 600; }
.close { width: 44px; height: 44px; border: 0; border-radius: 6px; background: none; }
.close:hover { background: var(--mist); }
.close svg { display: block; margin: auto; }
main { overflow: auto; padding: 24px; overscroll-behavior: contain; }
main:focus { outline: none; }
footer {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 12px 24px;
  border-top: 1px solid var(--line);
}
footer:empty { display: none; }
footer .primary { flex: 1 1 auto; order: 2; }
.estimate { flex: 1 1 100%; order: 3; margin: 0; }
h3 {
  margin: 0;
  font: 650 28px/1.15 "Segoe UI Variable Display", "SF Pro Display", system-ui, sans-serif;
  letter-spacing: -0.01em;
  text-wrap: balance;
}
/* Gets the focus when a view opens so that it is read out, but is nothing to operate. */
h3:focus { outline: none; }
h4 { margin: 32px 0 8px; font-size: 16px; font-weight: 600; }
p { margin: 8px 0 0; max-width: 60ch; }
.soft { color: var(--ink-soft); }
.saved { color: var(--saved); }

/* Setup */
fieldset { margin: 24px 0 0; padding: 0; border: 0; }
legend, .label { padding: 0; font-weight: 600; }
.choice { display: flex; gap: 10px; align-items: baseline; padding: 6px 0; }
.choice input { width: 16px; height: 16px; margin: 0; accent-color: var(--post); translate: 0 2px; }
.hint { display: block; color: var(--ink-soft); }
/* In line with the text of the choice they belong to. */
.languages { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 0 12px; padding-left: 26px; }
select, .money {
  width: 100%;
  min-height: 44px;
  margin-top: 6px;
  padding: 0 12px;
  border: 1px solid var(--edge);
  border-radius: 6px;
  background: var(--paper);
}
.money { display: flex; align-items: center; gap: 4px; width: 120px; }
.money:focus-within { outline: 3px solid var(--focus); outline-offset: 2px; }
.money input { width: 100%; height: 42px; padding: 0; border: 0; background: none; outline: none; }
.field { display: block; margin-top: 24px; }
.keep { margin-top: 12px; }
.keep summary { padding: 12px 0; cursor: pointer; }
.keep p { margin: 0; }
/* What gets the focus must not end up under the column titles. */
.scroll { max-height: 336px; margin-top: 8px; overflow: auto; scroll-padding-top: 44px; border: 1px solid var(--edge); border-radius: 6px; }
table { width: 100%; border-spacing: 0; }
th { padding: 8px 12px; font-weight: 400; text-align: left; overflow-wrap: anywhere; }
thead th { position: sticky; top: 0; z-index: 1; background: var(--mist); font-weight: 600; }
thead th + th, td { width: 76px; padding: 0 4px; text-align: center; }
tbody th, td { border-top: 1px solid var(--line); }
.all th { font-weight: 600; }
.tick { display: grid; place-items: center; min-height: 44px; cursor: pointer; }
.tick input { width: 16px; height: 16px; margin: 0; accent-color: var(--post); }
.about { margin-top: 32px; padding-top: 16px; border-top: 1px solid var(--line); }
.about summary { font-weight: 600; cursor: pointer; }

/* Progress */
progress {
  appearance: none;
  display: block;
  width: 100%;
  height: 8px;
  margin-top: 24px;
  border: 0;
  border-radius: 4px;
  overflow: hidden;
  background: var(--mist);
}
progress::-webkit-progress-bar { background: var(--mist); }
progress::-webkit-progress-value { background: var(--post); transition: width 200ms; }
progress::-moz-progress-bar { background: var(--post); }
/* Nobody knows how long this takes. */
progress:indeterminate { background: linear-gradient(90deg, var(--mist) 25%, var(--post) 50%, var(--mist) 75%) 50% 0 / 200% 100%; }
progress:indeterminate::-webkit-progress-bar { background: none; }
progress:indeterminate::-moz-progress-bar { background: none; }
footer progress { flex: 1 1 100%; height: 4px; margin: 0; }

/* A stamp is what you pay to ship one package. */
.stamp {
  position: relative;
  flex: none;
  min-width: 48px;
  padding: 7px 9px;
  text-align: center;
  font-size: 13px;
  font-weight: 650;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  background: var(--post);
  color: #fff;
  mask:
    linear-gradient(#000 0 0) center / calc(100% - 5px) calc(100% - 5px) no-repeat,
    radial-gradient(farthest-side, #000 96%, #0000) 0 0 / 5px 5px round;
}
.stamp.free { background: #efe0c2; color: var(--ink); }
.stamp.cancelled { background: #ece6da; color: #5f5547; }
.stamp svg { position: absolute; inset: 0; width: 100%; height: 100%; color: var(--ink); opacity: 0.24; }
.stamps { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0; padding: 0; list-style: none; }

/* Now and after */
.compare { margin: 20px 0 0; display: grid; gap: 20px; }
.row { display: flex; justify-content: space-between; gap: 16px; align-items: baseline; }
.row strong { font-size: 18px; font-variant-numeric: tabular-nums; }
.row .soft { font-variant-numeric: tabular-nums; }
.verdict { margin-top: 16px; }

/* Packages */
.listhead { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; margin-top: 32px; }
.listhead h4 { margin: 0; }
.link { padding: 4px 0; border: 0; background: none; color: var(--post); text-decoration: underline; text-underline-offset: 3px; text-align: left; }
.link:hover { color: var(--post-deep); }
.envelopes { margin: 12px 0 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.envelope { border: 1px solid var(--line); background: var(--paper); }
.envelope summary, .envelope.near { display: grid; grid-template-columns: 1fr auto; gap: 2px 16px; align-items: start; padding: 12px; }
.envelope summary { cursor: pointer; list-style: none; }
.envelope summary::-webkit-details-marker { display: none; }
.envelope summary:hover { background: var(--mist); }
.envelope .name { font-weight: 600; overflow-wrap: anywhere; }
.envelope .stamp { grid-row: span 2; }
.envelope .standing { grid-column: 1; }
.envelope .extra { grid-column: 1 / -1; }
.envelope.near .extra { grid-column: 1; }
.envelope.near .link { justify-self: start; }
.envelope details > p { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 16px; margin: 0; padding: 0 12px 8px; }
.envelope details > p:empty { display: none; }
.envelope.gone { border-style: dashed; }
.envelope.gone > div { display: flex; justify-content: space-between; gap: 16px; align-items: center; padding: 10px 12px; }
.cards { margin: 0; padding: 0 12px 8px; list-style: none; }
.cards li { display: grid; grid-template-columns: 1fr auto; gap: 0 16px; padding: 8px 0; border-top: 1px solid var(--mist); }
.cards .price { text-align: right; font-variant-numeric: tabular-nums; }
.cards .was { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 16px; color: var(--ink-soft); }
.cards .links { display: flex; flex-wrap: wrap; gap: 0 16px; }
.cards .what { overflow-wrap: anywhere; }
[aria-busy="true"] .compare, [aria-busy="true"] .envelopes { opacity: 0.5; }

.note { margin-top: 16px; padding: 12px; background: var(--mist); }
.note.alert { background: #fbeceb; color: var(--alert); }
/* Text with a link next to it. */
.note.offer { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 16px; }
.note ul { margin: 4px 0 0; padding-left: 18px; }
.hush { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

@media (max-width: 480px) {
  .panel { border-left: 0; }
  main { padding: 16px; }
  header { padding-left: 16px; }
  footer { padding: 12px 16px; }
  footer button { flex: 1 1 100%; }
}
@media (prefers-reduced-motion: no-preference) {
  .panel { animation: open 180ms ease-out; }
  @keyframes open { from { translate: 24px 0; opacity: 0; } }
  progress:indeterminate { animation: wait 1.6s linear infinite; }
  @keyframes wait { from { background-position: 150% 0; } to { background-position: -50% 0; } }
}
`;
