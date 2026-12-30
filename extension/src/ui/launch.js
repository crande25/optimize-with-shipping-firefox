/** The button on the cart page. It says and shows that it doesn't belong to TCGplayer. */
import { h, svg } from './dom.js';
import { buttonStyles } from './styles.js';

/** A parcel, drawn in lines. */
const parcel = () =>
  svg(
    'svg',
    { viewBox: '0 0 24 24', width: 28, height: 28, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    svg('path', { d: 'M12 2.5 21 7v10l-9 4.5L3 17V7z M3 7l9 4.5L21 7 M12 11.5v10 M7.5 4.75l9 4.5v4' }),
  );

/** @returns {[HTMLStyleElement, HTMLButtonElement]} what goes into a shadow root of its own */
export function launchButton(title, onclick) {
  const label = h('span', {}, h('strong', {}, title), h('small', {}, 'Unofficial add-on, not by TCGplayer'));
  return [h('style', {}, buttonStyles), h('button', { type: 'button', class: 'launch', onclick }, parcel(), label)];
}
