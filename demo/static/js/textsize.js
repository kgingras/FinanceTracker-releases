// Text size (Default / Big / Large): makes the text and numbers bigger, not the layout. Every font-size in app.css is
// calc(<n>px * var(--text)), so icons, spacing and buttons keep their size. Charts are drawn in JS: they read
// textScale() for the room their labels need and redraw (`_redraw`, set in charts.js / projchart.js). Remembered per PC.
export const TEXT_SIZES = { default: { label: 'Default', scale: 1, next: 'big' }, big: { label: 'Big', scale: 1.15, next: 'large' }, large: { label: 'Large', scale: 1.3, next: 'default' } };

let current = 'default';
export const textScale = () => TEXT_SIZES[current].scale;

export function applyTextSize(size) {
  current = TEXT_SIZES[size] ? size : 'default';
  document.documentElement.style.setProperty('--text', String(textScale()));
  for (const el of document.querySelectorAll('.chart, .spark')) if (el._redraw) el._redraw();
}
