import { api } from '../api.js';
import { h, add, clear, fmt, card, empty, pageHead, seg, linkAction, icon } from '../ui.js';
import { columnChart, miniColumns, withTip } from '../charts.js';
import { go } from '../app.js';

const recall = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };

export async function render(root, params) {
  let months = Number(params.months || 12);
  let selMonth = null; // a month picked on the chart: the tables below show just that month
  let rollup = recall('ft-spend-rollup', 'category'); // 'category' or 'group'
  const body = h('div.stack');
  add(root, pageHead('Spending', 'Where the money goes, month by month. Saving, card payments and moves between your accounts are left out.',
    seg([{ value: 6, label: '6 mo' }, { value: 12, label: '12 mo' }, { value: 24, label: '24 mo' }], months, (v) => { months = v; selMonth = null; load(); })), body);

  let d, rec, grown = false; // the columns grow in once; picking a month doesn't replay it
  async function load() {
    [d, rec] = await Promise.all([api.get('/trends?months=' + months), api.get('/recurring')]);
    grown = false;
    draw();
  }

  const monthChip = () => (selMonth ? h('button.chip.filter-chip', { type: 'button', 'aria-label': `Stop looking at ${fmt.month(selMonth, true)}`, on: { click: () => { selMonth = null; draw(); } } },
    fmt.month(selMonth, true), icon('x')) : null);

  function draw() {
    const anyData = d.totals.some((t) => t.spending || t.income);
    if (!anyData) { clear(body, card(null, {}, empty({ icon: 'chart', title: 'No spending yet', text: 'Import statements or sync your banks to see trends.' }))); return; }

    const chart = h('div');
    const n = d.avg_months;
    const totalCard = card('Monthly spending', {
      sub: n ? `Average ${fmt.money0(d.avg_spending)} a month over ${n} complete month${n === 1 ? '' : 's'} · click a month to look at it` : 'The average shows once a full month is in',
    }, chart);
    const selIndex = selMonth ? d.totals.findIndex((t) => t.month === selMonth) : -1;
    columnChart(chart, {
      categories: d.totals.map((t) => t.month), labelFormat: (m) => fmt.month(m), titleFormat: (m) => fmt.month(m, true),
      series: [{ name: 'Spending', color: 'var(--s2)', values: d.totals.map((t) => t.spending) }],
      extraRows: (i) => [{ name: 'income', value: fmt.money0(d.totals[i].income) }, { name: 'saved', value: fmt.money0(d.totals[i].saving) }],
      refs: n ? [{ value: d.avg_spending, label: `avg ${fmt.money0(d.avg_spending)}` }] : [],
      highlight: selIndex >= 0 ? selIndex : null,
      onClick: (m) => { selMonth = selMonth === m ? null : m; draw(); }, height: 220, ariaLabel: 'Monthly spending', trimLeadingEmpty: true, animate: !grown,
    });
    grown = true;

    const merchantsBox = h('div');
    clear(body, totalCard,
      h('div.grid.span-main', categoryCard(),
        h('div.stack', recurringCard(rec), card('Top merchants', { sub: selMonth ? fmt.month(selMonth, true) : `Last ${months} months`, actions: monthChip() }, merchantsBox))));
    drawMerchants(merchantsBox);
  }

  // By category (or group): six mini columns ending at the month being looked at, and how it compares with the average.
  function categoryCard() {
    const mi = selMonth ? d.months.indexOf(selMonth) : d.months.length - 1;
    const lastMonth = d.months[mi];
    let rows = d.categories.map((c) => ({ ...c, values: c.values.slice() }));
    if (rollup === 'group') {
      const by = new Map();
      for (const c of rows) {
        const g = by.get(c.grp) || { name: c.grp, grp: '', id: null, group: true, values: c.values.map(() => 0), total: 0, avg: 0, hasAvg: false };
        c.values.forEach((v, i) => { g.values[i] += v; });
        g.total += c.total;
        if (c.avg !== null) { g.avg += c.avg; g.hasAvg = true; }
        by.set(c.grp, g);
      }
      rows = [...by.values()].map((g) => ({ ...g, avg: g.hasAvg ? g.avg : null })).sort((a, b) => b.total - a.total);
    }
    if (selMonth) rows.sort((a, b) => (b.values[mi] || 0) - (a.values[mi] || 0));
    const from = Math.max(0, mi - 5);
    const labels = d.months.slice(from, mi + 1).map((m) => fmt.month(m));
    const vsAvg = (v, avg) => {
      if (avg === null || !avg) return h('span.muted', '—');
      const p = (v - avg) / avg;
      if (Math.abs(p) < 0.05) return h('span.muted', 'about avg');
      return h('span.vs' + (p > 0 ? '.up' : '.down'), icon(p > 0 ? 'arrow-up-right' : 'arrow-down-right'), `${p > 0 ? '+' : '−'}${fmt.pct(Math.abs(p))}`);
    };
    const tbody = h('tbody', rows.map((c) => {
      const v = c.values[mi] || 0;
      const open = () => go(`/transactions?category_id=${c.id ?? 'none'}&start=${selMonth || d.months[0]}-01${selMonth ? `&end=${selMonth}-31` : ''}`);
      return h('tr' + (c.group ? '' : '.clickable'), c.group ? null : { tabindex: 0, role: 'link', 'aria-label': `${c.name}: see its transactions`, on: { click: open, keydown: (e) => { if (e.key === 'Enter') open(); } } },
        h('td', c.name, c.grp ? h('span.muted.small', ' · ' + c.grp) : null),
        h('td', miniColumns(c.values.slice(from, mi + 1), labels, { color: 'var(--neutral-fill)', highlight: mi - from, hiColor: 'var(--s2)', title: c.name, width: 66 })),
        h('td.num', c.avg === null ? '—' : fmt.money0(c.avg)),
        h('td.num', fmt.money0(v)),
        h('td.num.small', vsAvg(v, c.avg)),
        h('td.num', fmt.money0(c.total)));
    }));
    const avgLabel = d.avg_months ? `${d.avg_months}-mo avg` : 'Average';
    const table = h('table.t',
      h('thead', h('tr', h('th', rollup === 'group' ? 'Group' : 'Category'), h('th', 'Last 6 months'),
        h('th.num', { title: 'Complete months only; the current month and any month the data only partly covers are left out' }, avgLabel),
        h('th.num', fmt.month(lastMonth)), h('th.num', 'vs avg'), h('th.num', 'Total'))), tbody);
    const toggle = seg([{ value: 'category', label: 'Category' }, { value: 'group', label: 'Group' }], rollup, (v) => { rollup = v; store('ft-spend-rollup', v); draw(); });
    toggle.classList.add('mini');
    return card(rollup === 'group' ? 'By group' : 'By category', { sub: rollup === 'group' ? 'Categories added up by their group' : 'Click a row to see its transactions', actions: h('div.row.tight', monthChip(), toggle) },
      h('div.table-wrap', table));
  }

  async function drawMerchants(box) {
    let list = d.merchants;
    if (selMonth) {
      // One month: add up that month's spending rows by description.
      clear(box, h('p.small.muted', 'Working it out…'));
      const r = await api.get(`/transactions?start=${selMonth}-01&end=${selMonth}-31&limit=1000`);
      const by = new Map();
      for (const t of r.rows) {
        if (t.bucket !== 'spending' || t.amount >= 0) continue;
        const k = (t.description || '').trim();
        const m = by.get(k) || { description: k, count: 0, spent: 0 };
        m.count += 1; m.spent += -t.amount;
        by.set(k, m);
      }
      list = [...by.values()].sort((a, b) => b.spent - a.spent).slice(0, 10);
    }
    if (!list.length) { clear(box, empty('No spending that month.')); return; }
    clear(box, h('div.table-wrap', h('table.t',
      h('thead', h('tr', h('th', 'Description'), h('th.num', 'Count'), h('th.num', 'Spent'))),
      h('tbody', list.map((m) => {
        const open = () => go(`/transactions?q=${encodeURIComponent(m.description.slice(0, 30))}${selMonth ? `&start=${selMonth}-01&end=${selMonth}-31` : ''}`);
        return h('tr.clickable', { tabindex: 0, role: 'link', 'aria-label': `${m.description}: see its transactions`, on: { click: open, keydown: (e) => { if (e.key === 'Enter') open(); } } },
          h('td', withTip(h('div.clamp-2', m.description), null, [{ value: m.description, name: '' }])), h('td.num.muted', m.count), h('td.num', fmt.money0(m.spent)));
      })))));
  }

  await load();
}

function recurringCard(rec) {
  const top = rec.items.slice(0, 5);
  const rows = top.map((r) => h('a.alert-row', { href: '#/subscriptions' },
    h('div', h('div', r.name, r.rise ? h('span.chip.warn', { style: { marginLeft: '8px' } }, `up ${fmt.pct(r.rise.pct)}`) : null),
      h('div.small.muted', `${r.cadence_label} · ${fmt.money(r.amount)}`)),
    h('span.spacer'), h('span.num', fmt.money0(r.monthly) + '/mo')));
  return card('Recurring charges', {
    sub: rec.items.length ? `${fmt.money0(rec.monthly_total)} a month · ${fmt.money0(rec.yearly_total)} a year` : '',
    actions: linkAction('Subscriptions', () => go('/subscriptions')),
  }, rows.length ? h('div.alert-list', rows) : empty('No recurring charges found yet. They show up once the same charge has repeated a few times.'),
  rec.items.length > top.length ? h('div.small.muted', { style: { marginTop: '8px' } }, `Biggest ${top.length} of ${rec.items.length}. The Subscriptions page has all of them.`) : null);
}
