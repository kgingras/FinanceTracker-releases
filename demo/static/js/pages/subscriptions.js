import { api } from '../api.js';
import { h, add, clear, fmt, card, tile, empty, pageHead, seg, icon, attempt, todayISO, iconBtn, undoToast, toast } from '../ui.js';
import { hbars, withTip } from '../charts.js';
import { go } from '../app.js';

const SOON_DAYS = 45;
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };

export async function render(root) {
  const body = h('div.stack');
  add(root, pageHead('Subscriptions', 'Charges that repeat on a schedule (monthly, every 3 or 6 months, yearly), found automatically from your transactions.',
    iconBtn('gear', 'Recurring charge settings', () => go('/settings?show=insights'))), body);
  let filter = 'all';

  async function load() {
    const d = await api.get('/recurring');
    if (!d.items.length && !d.stopped.length && !d.hidden.length) {
      clear(body, card(null, {}, empty('No subscriptions found yet. They show up once the same charge has repeated a few times on a regular schedule.')));
      return;
    }
    const marked = d.items.filter((r) => r.mark === 'cancel');
    const undecided = d.items.filter((r) => !r.mark).length;
    const tiles = h('div.grid.cols-4',
      tile({ label: 'Per month', value: fmt.money0(d.monthly_total), sub: 'Yearly charges spread over 12 months' }),
      tile({ label: 'Per year', value: fmt.money0(d.yearly_total), sub: `${d.items.length} recurring charge${d.items.length === 1 ? '' : 's'}` }),
      tile({ label: 'Price rises', value: String(d.items.filter((r) => r.rise).length), sub: 'Went up more than your Settings limit' }),
      tile({ label: 'Marked to cancel', value: fmt.money0(d.cancel_monthly) + '/mo',
        sub: marked.length ? `${marked.length} charge${marked.length === 1 ? '' : 's'} · ${fmt.money0(d.cancel_monthly * 12)} a year` : `${undecided} not reviewed yet` }));

    clear(body, tiles,
      h('div.grid.span-main', upcomingCard(d.items), categoryCard(d.items)),
      listCard(d, filter, (f) => { filter = f; load(); }, load),
      d.stopped.length ? stoppedCard(d.stopped, load) : null);
  }
  await load();
}

const mark = (r, value, reload) => async (e) => {
  e.stopPropagation();
  const next = r.mark === value ? null : value; // clicking the chosen one again clears it
  await attempt(() => api.post('/recurring/mark', { key: r.key, mark: next }));
  reload();
};
// Hiding takes effect at once; the toast's Undo shows it again.
const hide = (r, hidden, reload) => async (e) => {
  e.stopPropagation();
  await attempt(() => api.post('/recurring/hide', { key: r.key, hidden }));
  reload();
  if (hidden) undoToast(`Hid ${r.name}.`, async () => { await attempt(() => api.post('/recurring/hide', { key: r.key, hidden: false })); reload(); });
  else toast(`${r.name} is back on the list`);
};
const searchUrl = (r) => `/transactions?q=${encodeURIComponent(r.search.slice(0, 30))}`;
const shortDate = (iso) => fmt.date(iso, { month: 'short', day: 'numeric' });

function upcomingCard(items) {
  const today = todayISO();
  const limit = addDays(today, SOON_DAYS);
  const soon = items.filter((r) => r.next <= limit && r.mark !== 'cancel').sort((a, b) => (a.next < b.next ? -1 : 1));
  const total30 = soon.filter((r) => r.next <= addDays(today, 30)).reduce((s, r) => s + r.amount, 0);
  const rows = soon.map((r) => h('a.alert-row', { href: '#' + searchUrl(r) },
    h('div.cal', h('div.small.muted', fmt.date(r.next, { weekday: 'short' })), h('strong', shortDate(r.next))),
    h('div', h('div', r.name), h('div.small.muted', r.next < today ? 'due, not seen yet' : r.cadence_label)),
    h('span.spacer'), h('span.num', fmt.money(r.amount))));
  return card('Coming up', { sub: soon.length ? `Next ${SOON_DAYS} days · about ${fmt.money0(total30)} in the next 30` : `Next ${SOON_DAYS} days` },
    soon.length ? strip(soon, today) : null,
    rows.length ? h('div.alert-list', rows) : empty({ icon: 'calendar', title: 'Nothing due soon', text: 'Nothing is due in the next few weeks.' }),
    h('p.small.muted', { style: { margin: '8px 0 0' } }, 'Dates are estimated from the last charge.'));
}

// The next 30 days as a line with a dot on each due date (hover or focus a dot for the charge).
function strip(items, today) {
  const t0 = new Date(today + 'T12:00:00');
  const days = (iso) => Math.round((new Date(iso + 'T12:00:00') - t0) / 864e5);
  const within = items.filter((r) => days(r.next) <= 30);
  const byDay = new Map();
  for (const r of within) { const k = Math.max(0, days(r.next)); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(r); }
  const weeks = [0, 7, 14, 21, 28].map((n) => h('span.strip-tick', { style: { left: `${(n / 30) * 100}%` } },
    h('span', n === 0 ? 'Today' : fmt.date(addDays(today, n), { month: 'short', day: 'numeric' }))));
  const dots = [...byDay].map(([k, rs]) => withTip(h('span.strip-dot' + (rs.length > 1 ? '.many' : ''), {
    tabindex: 0, role: 'img', style: { left: `${(k / 30) * 100}%` },
    'aria-label': `${fmt.date(addDays(today, k))}: ${rs.map((r) => `${r.name} ${fmt.money(r.amount)}`).join(', ')}`,
  }, rs.length > 1 ? String(rs.length) : null), fmt.date(addDays(today, k), { weekday: 'short', month: 'short', day: 'numeric' }),
  rs.map((r) => ({ name: r.name, value: fmt.money(r.amount) }))));
  return h('div.strip', { 'aria-label': 'Charges due in the next 30 days' }, h('div.strip-line'), weeks, dots);
}

function categoryCard(items) {
  const by = new Map();
  for (const r of items) by.set(r.category, (by.get(r.category) || 0) + r.monthly);
  const rows = [...by].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  return card('By category', { sub: 'Per month' }, hbars(rows, { color: 'var(--s1)' }));
}

function listCard(d, filter, setFilter, reload) {
  const shown = d.items.filter((r) => filter === 'all' || (filter === 'open' ? !r.mark : r.mark === filter));
  const table = h('table.t',
    h('thead', h('tr', h('th', 'Charge'), h('th', 'How often'), h('th.num', 'Amount'), h('th.num', 'Per month'), h('th.num', 'Per year'), h('th', 'Next'), h('th', 'Decision'), h('th'))),
    h('tbody', shown.map((r) => h('tr.clickable' + (r.mark === 'cancel' ? '.marked-cancel' : r.mark === 'keep' ? '.marked-keep' : ''), { on: { click: () => go(searchUrl(r)) } },
      h('td',
        h('div.sub-name', r.mark === 'keep' ? h('span.keep-check', { 'aria-label': 'Keeping' }, icon('check')) : null, r.name,
          r.rise ? h('span.chip.warn', { style: { marginLeft: '8px' } }, `up ${fmt.pct(r.rise.pct)}`) : null),
        h('div.small.muted', `${r.category} · ${r.account} · since ${fmt.date(r.first, { month: 'short', year: 'numeric' })}`),
        r.prices.length > 1 ? h('div.small.muted', 'Price: ' + r.prices.map((p) => `${fmt.money(p.amount)} (${fmt.date(p.since, { month: 'short', year: '2-digit' })})`).join(' → ')) : null),
      h('td.small.ink2', r.cadence_label),
      h('td.num', fmt.money(r.amount)),
      h('td.num.per-month', fmt.money0(r.monthly)),
      h('td.num.per-year', fmt.money0(r.yearly)),
      h('td.small.ink2', shortDate(r.next)),
      h('td', h('div.seg.mini', { role: 'group', 'aria-label': `Decision for ${r.name}` },
        h('button' + (r.mark === 'keep' ? '.on' : ''), { type: 'button', 'aria-pressed': String(r.mark === 'keep'), on: { click: mark(r, 'keep', reload) } }, 'Keep'),
        h('button' + (r.mark === 'cancel' ? '.on.cancel' : ''), { type: 'button', 'aria-pressed': String(r.mark === 'cancel'), on: { click: mark(r, 'cancel', reload) } }, 'Cancel'))),
      h('td', h('button.btn.sm.ghost', { 'aria-label': `Hide ${r.name}`, title: 'Not a subscription? Hide it', on: { click: hide(r, true, reload) } }, icon('x')))))));

  const hiddenBox = h('div.small.muted', { style: { marginTop: '10px' } });
  if (d.hidden.length) {
    const list = h('div.hidden', { style: { marginTop: '6px' } }, d.hidden.map((r) => h('div.row.tight', { style: { padding: '3px 0' } },
      h('span', r.name), h('span.muted', ` · ${fmt.money(r.amount)} ${r.cadence_label.toLowerCase()}`),
      h('button.btn.sm.ghost', { on: { click: hide(r, false, reload) } }, 'Show again'))));
    add(hiddenBox, h('a', { href: '#', on: { click: (e) => { e.preventDefault(); list.classList.toggle('hidden'); } } }, `${d.hidden.length} hidden`), list);
  }
  return card('All recurring charges', {
    sub: 'Mark each one Keep or Cancel to make a to-do list',
    actions: seg([{ value: 'all', label: 'All' }, { value: 'open', label: 'Not decided' }, { value: 'keep', label: 'Keep' }, { value: 'cancel', label: 'Cancel' }], filter, setFilter),
  }, shown.length ? h('div.table-wrap', table) : empty('Nothing here.'),
  h('p.small.muted', { style: { margin: '10px 0 0' } }, 'Same merchant, same price (within 2%), on a regular schedule. Click a row to see its transactions; ✕ hides something that isn’t a subscription.'),
  hiddenBox);
}

function stoppedCard(items, reload) {
  return card('Stopped', { sub: 'No charge since one was due' }, h('div.table-wrap', h('table.t',
    h('thead', h('tr', h('th', 'Charge'), h('th', 'How often'), h('th.num', 'Last amount'), h('th', 'Last charged'), h('th'))),
    h('tbody', items.map((r) => h('tr', { style: { cursor: 'pointer' }, on: { click: () => go(searchUrl(r)) } },
      h('td', r.name, h('div.small.muted', `${r.category} · ${r.account}`)),
      h('td.small.ink2', r.cadence_label),
      h('td.num', fmt.money(r.amount)),
      h('td.small.ink2', fmt.date(r.last)),
      h('td', r.mark === 'cancel' ? h('span.chip.good', 'Cancelled ✓') : h('span.chip', 'Stopped'),
        r.mark ? h('button.btn.sm.ghost', { title: 'Clear the mark', 'aria-label': `Clear the mark on ${r.name}`, on: { click: mark(r, r.mark, reload) } }, icon('x')) : null)))))));
}
