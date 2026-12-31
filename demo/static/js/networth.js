// The net worth chart, on Overview and on Accounts, and the range they share (6M / 1Y / All, remembered on this PC).
import { h, fmt, seg, empty } from './ui.js';
import { lineChart } from './charts.js';

const KEY = 'ft-nw-range';
export const RANGE_LABEL = { '6m': 'Last 6 months', '1y': 'Last year', all: 'All' };
export function nwRange() { try { return RANGE_LABEL[localStorage.getItem(KEY)] ? localStorage.getItem(KEY) : '1y'; } catch { return '1y'; } }
// The first date a range shows, or null for all of it.
export const rangeStart = (range) => (range === 'all' ? null : new Date(Date.now() - (range === '6m' ? 182 : 365) * 864e5).toISOString().slice(0, 10));

// hist: [{ date, net }]. `note(range)` = a line under the chart; `onRange(range)` hears when another range is picked.
export function netWorthCard(hist, { onRange = null, note = null, height = 280 } = {}) {
  const chart = h('div');
  const sub = h('span.sub');
  const foot = h('div.small.muted', { style: { marginTop: '6px' }, hidden: true });
  let range = nwRange();
  const draw = () => {
    const cut = rangeStart(range);
    const pts = hist.filter((p) => !cut || p.date >= cut);
    sub.textContent = pts.length ? `${fmt.date(pts[0].date, { month: 'short', year: 'numeric' })} – today` : '';
    if (pts.length > 1) {
      lineChart(chart, {
        series: [{ name: 'Net worth', color: 'var(--s1)', area: true, points: pts.map((p) => ({ x: new Date(p.date + 'T12:00:00'), y: p.net })) }],
        height, endLabel: 'Net worth', ariaLabel: 'Net worth over time',
        titleFormat: (x) => fmt.date(x.toISOString().slice(0, 10), { month: 'long', year: 'numeric' }),
      });
    }
    const text = note ? note(range) : null;
    foot.hidden = !text;
    foot.replaceChildren(...(text ? [text].flat() : []));
  };
  const rangeSeg = seg([{ value: '6m', label: '6M' }, { value: '1y', label: '1Y' }, { value: 'all', label: 'All' }], range, (v) => {
    range = v;
    try { localStorage.setItem(KEY, v); } catch { /* storage unavailable */ }
    draw();
    if (onRange) onRange(v);
  });
  rangeSeg.classList.add('mini');
  const c = h('section.card', h('div.card-head', h('h2', 'Net worth'), sub, h('div.actions', hist.length > 1 ? rangeSeg : null)),
    hist.length > 1 ? [chart, foot] : empty('Net worth history builds up as balances are recorded. Import statements with balances or sync to fill it in.'));
  draw();
  return c;
}
