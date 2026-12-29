// Properties (v1.40; tabs, bills and details v1.44): places whose costs are tracked on their own (home, cabin, camp).
// Called areas in the code, the database and the API (areas.py); bills are `area_lines`. Words follow GLOSSARY.md.
// Transactions are tagged to a property and optionally one of its bills. Each property has tabs: Overview (tiles, coming
// up, next 12 months), Costs (bills, spending by month), Transactions (search what's tagged here, not tagged or anywhere,
// then tag, move or remove) and Details (address, insurer, contacts, purchase, home flag, accounts, tag rules, sold).
// Tags never change categories or what a transaction counts as elsewhere. Plan: docs/PLAN-v1.44.md.
// Shared properties (v1.45, docs/adr/0001): the server gives every row its `whole` cost and the household's `share`;
// totals use the share (a switch shows whole costs), bills are entered whole and scaled by today's household share. The
// Owners tab holds owners, dated shares, balances, costs others paid and year-end statements.
// v1.46: Trips (Overview tab; planned / live "I'm here now" / after the fact), Suggestions (Transactions tab: Accept /
// Skip, remembered), suggest-only rules, Nearby towns (Details), and Divide into parts (one purchase across properties).
// v1.57: rules can name one card or account, or a whole bank (rulesCard).
// v1.47: bills have a type (KIND_OPTIONS; income bills hold money coming in) and an amount per year (`l.years`, else the
// nearest earlier year grown by the yearly increase: `amountFor`), a monthly set-aside, Save for it (a goal), and a
// Taxes and cost basis card (GET /api/areas/<id>/tax-summary).
import { api } from '../api.js';
import { h, add, clear, fmt, card, pageHead, tile, input, numInput, parseNum, icon, select, iconBtn, undoToast, modal, field,
  confirmBox, todayISO, toast, attempt, busy, empty, limitRows, flashSaved } from '../ui.js';
import { columnChart, legend, withTip, hideTip } from '../charts.js';
import { go } from '../app.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pad = (n) => String(n).padStart(2, '0');
const m0 = (v) => fmt.money0(v);
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const addMonths = (ym, n) => { let [y, m] = ym.split('-').map(Number); m += n; while (m > 12) { m -= 12; y += 1; } return `${y}-${pad(m)}`; };
const lastDay = (ym) => `${ym}-${pad(new Date(+ym.slice(0, 4), +ym.slice(5, 7), 0).getDate())}`;
const monthIdx = (iso) => +iso.slice(0, 4) * 12 + +iso.slice(5, 7) - 1;
const dot = (color) => h('span', { style: { display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', marginRight: '8px', background: `var(--s${color})`, flex: 'none' } });
const spentOf = (t) => -t.amount; // spending is money out (negative); a refund tagged to the property lowers it

// ------------------------------------------------------------------ how often a bill comes
// every: 'month' | 'year' (repeating every `every_n` months / years from its first bill), 'once', 'asneeded'.
const SCHEDULES = [['month:1', 'Monthly'], ['month:3', 'Every 3 months'], ['month:6', 'Twice a year'], ['year:1', 'Yearly'],
  ['year:2', 'Every 2 years'], ['year:3', 'Every 3 years'], ['year:5', 'Every 5 years'], ['year:10', 'Every 10 years'],
  ['once', 'One time'], ['asneeded', 'As needed']];
const schedKey = (l) => (l.every === 'month' || l.every === 'year' ? `${l.every}:${l.every_n || 1}` : l.every);
function everyLabel(l) {
  const n = l.every_n || 1;
  if (l.every === 'once') return 'One time';
  if (l.every === 'asneeded') return 'As needed';
  if (l.every === 'month') return n === 1 ? 'Monthly' : n === 6 ? 'Twice a year' : `Every ${n} months`;
  return n === 1 ? 'Yearly' : `Every ${n} years`;
}
const scheduleOptions = (l) => {
  const opts = SCHEDULES.map(([value, label]) => ({ value, label }));
  if (l && !SCHEDULES.some(([v]) => v === schedKey(l))) opts.push({ value: schedKey(l), label: everyLabel(l) });
  return opts;
};
const readSchedule = (v) => (v.includes(':') ? { every: v.split(':')[0], every_n: +v.split(':')[1] } : { every: v, every_n: 1 });

// ------------------------------------------------------------------ budget math
const KIND_OPTIONS = [['cost', 'Upkeep and other'], ['property_tax', 'Property tax'], ['insurance', 'Insurance'], ['interest', 'Mortgage interest'],
  ['improvement', 'Improvement (adds to cost basis)'], ['income', 'Income']];
const KIND_SHORT = { property_tax: 'Property tax', insurance: 'Insurance', interest: 'Interest', improvement: 'Improvement', income: 'Income' };
const guessKind = (name) => (/tax/i.test(name) ? 'property_tax' : /insurance/i.test(name) ? 'insurance' : /income|sale|lease|rent/i.test(name) ? 'income' : 'cost');
// A bill's amount in a year: the amount typed for that year, else the nearest earlier year's grown by the yearly increase
// (the bill's own, else the property's, else 3%); before its first typed year, that first amount.
function amountFor(l, y, area) {
  const yrs = l.years || {};
  if (yrs[y] !== undefined) return Number(yrs[y]);
  const keys = Object.keys(yrs).map(Number).sort((p, q) => p - q);
  if (!keys.length) return Number(l.amount) || 0;
  if (l.every === 'once') return Number(yrs[keys[keys.length - 1]]); // a one-time job costs what was typed, whenever it is
  const before = keys.filter((k) => k < y);
  if (!before.length) return Number(yrs[keys[0]]);
  const k = before[before.length - 1];
  const inc = (l.increase_pct ?? area?.increase_pct ?? 3) / 100;
  return Math.round(Number(yrs[k]) * (1 + inc) ** (y - k) * 100) / 100;
}
const costLines = (a) => a.lines.filter((l) => l.kind !== 'income');
// A bill's date is its first (or next) bill; repeating bills come every N months on that day, or every N years on that date.
function lineAnnual(l, y, area) {
  const a = amountFor(l, y, area), n = l.every_n || 1, start = l.due ? +l.due.slice(0, 4) : 0;
  if (l.every === 'once') return start === y ? a : 0;
  if (l.every === 'asneeded') return a;
  if (!l.due || start > y) return 0;
  if (l.every === 'year') return (y - start) % n === 0 ? a : 0;
  const first = monthIdx(l.due);
  let count = 0;
  for (let m = y * 12; m < y * 12 + 12; m++) if (m >= first && (m - first) % n === 0) count += 1;
  return a * count;
}
// Bills due from `from` to `to` (ISO dates), never before the bill's own first date.
function dueBetween(lines, from, to) {
  const out = [];
  for (const l of lines) {
    if (!l.due || l.every === 'asneeded') continue;
    if (l.every === 'once') { if (l.due >= from && l.due <= to) out.push({ l, date: l.due }); continue; }
    const n = l.every_n || 1, md = l.due.slice(5), day = +l.due.slice(8, 10), start = +l.due.slice(0, 4);
    if (l.every === 'year') {
      for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
        if (y < start || (y - start) % n) continue;
        const d = md === '02-29' ? lastDay(`${y}-02`) : `${y}-${md}`;
        if (d >= from && d <= to && d >= l.due) out.push({ l, date: d });
      }
      continue;
    }
    const first = monthIdx(l.due);
    for (let ym = from.slice(0, 7); ym <= to.slice(0, 7); ym = addMonths(ym, 1)) {
      const i = monthIdx(ym + '-01');
      if (i < first || (i - first) % n) continue;
      const d = `${ym}-${pad(Math.min(day, +lastDay(ym).slice(8)))}`;
      if (d >= from && d <= to && d >= l.due) out.push({ l, date: d });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ------------------------------------------------------------------ starter templates (optional; amounts left to fill in)
// [name, schedule, month-day of the first bill this year (or null)]
const TEMPLATES = {
  home: { label: 'Home', bills: [['Property tax (summer)', 'year:1', '09-14'], ['Property tax (winter)', 'year:1', '02-14'], ['Home insurance', 'year:1', '06-01'],
    ['Electric', 'month:1', '01-15'], ['Gas or heat', 'month:1', '01-15'], ['Water and sewer', 'month:3', '01-15'], ['Internet', 'month:1', '01-10'],
    ['Trash pickup', 'month:1', '01-05'], ['Lawn and snow', 'asneeded', null], ['Furnace service', 'year:1', '10-01'], ['Chimney sweep', 'year:2', '09-15'],
    ['Repairs and upkeep', 'asneeded', null]] },
  cottage: { label: 'Cottage or cabin', bills: [['Property tax (summer)', 'year:1', '09-14'], ['Property tax (winter)', 'year:1', '02-14'], ['Insurance', 'year:1', '06-01'],
    ['Electric', 'month:1', '01-20'], ['Propane fill', 'year:1', '10-15'], ['Internet', 'month:1', '01-08'], ['Plowing', 'asneeded', null],
    ['Dock in and out', 'year:1', '05-01'], ['Opening and closing', 'year:1', '04-15'], ['Association dues', 'year:1', '01-31'],
    ['Septic pumping', 'year:3', '06-15'], ['Repairs and upkeep', 'asneeded', null]] },
  camp: { label: 'Camp membership', bills: [['Membership dues', 'year:1', '01-15'], ['Special assessments', 'asneeded', null], ['Work weekend supplies', 'asneeded', null],
    ['Food and supplies', 'asneeded', null], ['Gear', 'asneeded', null]] },
  land: { label: 'Land with a cabin', bills: [['Property tax (summer)', 'year:1', '09-14'], ['Property tax (winter)', 'year:1', '02-14'], ['Insurance', 'year:1', '06-01'],
    ['Electric', 'month:1', '01-20'], ['Propane fill', 'year:1', '10-15'], ['Food plots', 'year:1', '05-15'], ['Equipment fuel and upkeep', 'asneeded', null],
    ['Stands and trail cameras', 'asneeded', null], ['Road and gate upkeep', 'asneeded', null], ['Septic pumping', 'year:3', '06-15'], ['Repairs and upkeep', 'asneeded', null]] },
};
const GUESS = { home: 'home', house: 'home', cabin: 'cottage', cottage: 'cottage', lake: 'cottage', camp: 'camp', club: 'camp', land: 'land', hunting: 'land' };
const guessTemplate = (name) => { const w = (name || '').toLowerCase(); const k = Object.keys(GUESS).find((x) => w.includes(x)); return k ? GUESS[k] : ''; };

// ------------------------------------------------------------------ reports (a tailored table for each card's Share menu, report.js)
function seriesReport(title, sub, rowLabels, series, { chart, legendEl, budgetRow = false } = {}) {
  const n = rowLabels.length;
  const rowTot = (i) => series.reduce((a, x) => a + (x.values[i] || 0), 0);
  const colTot = (x) => x.values.slice(0, n).reduce((a, v) => a + (v || 0), 0);
  const all = series.reduce((a, x) => a + colTot(x), 0), budget = series.reduce((a, x) => a + (x.budget || 0), 0);
  const foot = [['Total', ...series.map((x) => m0(colTot(x))), m0(all)], ['Monthly average', ...series.map((x) => m0(colTot(x) / n)), m0(all / n)]];
  if (budgetRow) foot.push(['Budget for the year', ...series.map((x) => (x.budget === null || x.budget === undefined ? '—' : m0(x.budget))), m0(budget)]);
  return { title, sub, chart, legend: legendEl,
    cols: [{ label: 'Month' }, ...series.map((x) => ({ label: x.label, num: 1 })), { label: 'Total', num: 1 }],
    rows: rowLabels.map((m, i) => ({ cells: [m, ...series.map((x) => (x.values[i] ? m0(x.values[i]) : '—')), m0(rowTot(i))] })), foot };
}

const TABS = [['overview', 'Overview'], ['costs', 'Costs'], ['transactions', 'Transactions'], ['owners', 'Owners'], ['details', 'Details']];
const ROLE_LABEL = { paid_back: 'Paid back by', paid_out: 'Paid to' };

// ------------------------------------------------------------------ page
export async function render(root, params = {}) {
  const today = todayISO(), thisYear = +today.slice(0, 4);
  let year = +params.year || thisYear;
  let [d, accts] = await Promise.all([api.get(`/areas?year=${year}`), api.get('/accounts')]);
  let current = params.a ? Number(params.a) : 'all';
  let tab = TABS.some(([k]) => k === params.t) ? params.t : 'overview';
  let editing = false, showPast = false, viewWhole = false;
  const ownersOpen = new Set(); // properties whose Owners tab was opened before anyone was added
  const normalize = () => { for (const c of d.costs || []) { c.area_line_id = c.line_id; c.account = c.owner ? `Paid by ${c.owner}` : 'Paid by another owner'; } };
  normalize();
  const isShared = (a) => !!(a.sharing && a.sharing.shared);
  // what a row counts as: the household's share, or its whole cost when the switch says so
  const val = (t) => (viewWhole ? (t.whole ?? -t.amount) : (t.share ?? -t.amount));
  const factor = (a) => (viewWhole || !a.sharing ? 1 : a.sharing.household_now);
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--gap, 20px)' } });
  const tabs = h('div.pill-tabs');
  const yearBox = h('span');

  add(root,
    pageHead('Properties', 'Places whose costs you track on their own: the home, a cabin, a hunting camp',
      yearBox, h('button.btn.primary', { type: 'button', on: { click: () => newArea() } }, icon('plus'), 'New property')),
    tabs, body);

  const active = () => d.areas.filter((a) => !a.archived);
  const past = () => d.areas.filter((a) => a.archived);
  const setUrl = () => {
    const q = new URLSearchParams();
    if (current !== 'all') q.set('a', current);
    if (current !== 'all' && tab !== 'overview') q.set('t', tab);
    if (year !== thisYear) q.set('year', year);
    history.replaceState(null, '', '#/properties' + (q.toString() ? '?' + q : ''));
  };
  async function reload() { [d, accts] = await Promise.all([api.get(`/areas?year=${year}`), api.get('/accounts')]); normalize(); draw(); }
  const show = (id, t = 'overview') => { current = id; tab = t; editing = false; viewWhole = false; setUrl(); draw(); }; // totals are always our share outside one property
  const areaById = (id) => d.areas.find((x) => x.id === id);

  // ---------------- numbers for the shown year
  const isPast = () => year < thisYear;
  const monthsGone = () => (isPast() ? 12 : year > thisYear ? 0 : +today.slice(5, 7));
  const yearGone = () => (isPast() ? 1 : year > thisYear ? 0 : (+today.slice(5, 7) - 1 + +today.slice(8, 10) / 31) / 12);
  // A bill counts as paid when a payment tagged to it came in the same month (monthly-type bills) or within 75 days before.
  function paid(x) {
    const from = x.l.every === 'month' ? x.date.slice(0, 7) + '-01' : addDays(x.date, -75);
    return d.recent.some((t) => t.area_line_id === x.l.id && t.date >= from && t.date <= (x.l.every === 'month' ? lastDay(x.date.slice(0, 7)) : x.date) && spentOf(t) > 0);
  }
  function summary(a) {
    const ex = [...d.transactions.filter((t) => t.area_id === a.id), ...(d.costs || []).filter((c) => c.area_id === a.id)]
      .sort((p, q) => q.date.localeCompare(p.date));
    const f = factor(a);
    const incomeIds = new Set(a.lines.filter((l) => l.kind === 'income').map((l) => l.id));
    const income = -ex.filter((t) => incomeIds.has(t.area_line_id)).reduce((s, t) => s + val(t), 0);
    const exCost = ex.filter((t) => !incomeIds.has(t.area_line_id));
    const budget = costLines(a).reduce((s, l) => s + lineAnnual(l, year, a), 0) * f;
    const spent = exCost.reduce((s, t) => s + val(t), 0);
    const byMonth = MONTHS.map((_, i) => exCost.filter((t) => +t.date.slice(5, 7) === i + 1).reduce((s, t) => s + val(t), 0));
    const soon = [...dueBetween(costLines(a), today, addDays(today, 91)).map((x) => ({ ...x, a, paid: paid(x), amt: amountFor(x.l, +x.date.slice(0, 4), a) * f })),
      ...plannedTrips(a, today, addDays(today, 91)).map((tr) => ({ l: { name: `Trip: ${tr.note || fmt.date(tr.start)}`, every: 'once' }, date: tr.start, a, paid: false, amt: tr.estimate }))]
      .sort((p, q) => p.date.localeCompare(q.date));
    const due = soon.filter((x) => !x.paid);
    return { ex, budget, spent, income, hasIncome: incomeIds.size > 0 || income > 0, byMonth, monthlyAvg: monthsGone() ? spent / monthsGone() : 0, soon,
      soonTotal: due.reduce((s, x) => s + x.amt, 0), soonCount: due.length, setAside: plan12(a).setAside };
  }
  // The next 12 months, this month first: bills on their dates (not ones already paid) + as-needed amounts spread evenly.
  const planMonths = () => Array.from({ length: 12 }, (_, i) => addMonths(today.slice(0, 7), i));
  function plan12(a) {
    const months = planMonths();
    const bills = dueBetween(costLines(a), today, lastDay(months[11])).filter((x) => !paid(x));
    const f = factor(a);
    const asNeeded = costLines(a).filter((l) => l.every === 'asneeded').reduce((s, l) => s + amountFor(l, thisYear, a), 0) / 12 * f;
    const trips = plannedTrips(a, today, lastDay(months[11]));
    const onlyBills = months.map((m) => bills.filter((x) => x.date.startsWith(m)).reduce((s, x) => s + amountFor(x.l, +x.date.slice(0, 4), a), 0) * f);
    const billsBy = onlyBills.map((v, i) => v + trips.filter((tr) => tr.start.startsWith(months[i])).reduce((s, tr) => s + tr.estimate, 0));
    // set aside each month: the next 12 months of bills (our share) plus the as-needed amounts, spread evenly
    const setAside = (onlyBills.reduce((s, v) => s + v, 0) + asNeeded * 12) / 12;
    return { months, bills: billsBy, asNeeded: months.map(() => asNeeded), total: billsBy.map((v) => v + asNeeded), setAside };
  }
  const monthLabel = (ym) => (ym.endsWith('-01') || ym === today.slice(0, 7) ? fmt.month(ym) : MONTHS[+ym.slice(5, 7) - 1]);
  const monthsSub = () => (isPast() ? `${year}` : `${year}, January to ${new Date(year, Math.max(0, monthsGone() - 1), 1).toLocaleString('en-US', { month: 'long' })}`);

  function draw() {
    clear(yearBox, d.years.length > 1 ? select(d.years.slice().reverse().map((y) => ({ value: y, label: String(y) })), year, {
      class: 'select', 'aria-label': 'Year', on: { change: async (e) => { year = +e.target.value; setUrl(); await reload(); } } }) : null);
    const list = active(), old = past();
    const viewing = areaById(current);
    const shown = [...list, ...(showPast || (viewing && viewing.archived) ? old : [])];
    clear(tabs, list.length || old.length ? [
      ...[{ id: 'all', name: 'All properties' }, ...shown].map((a) => h('button' + (a.id === current ? '.on' : '') + (a.archived ? '.muted' : ''), {
        type: 'button', on: { click: () => show(a.id) } }, a.color ? dot(a.color) : null, a.name)),
      old.length ? h('button.small', { type: 'button', title: 'Properties marked as sold or no longer yours', on: { click: () => { showPast = !showPast; draw(); } } },
        showPast ? 'Hide past properties' : `Show past properties (${old.length})`) : null] : null);
    tabs.classList.toggle('hidden', !list.length && !old.length);
    if (!list.length && !old.length) { drawEmpty(); return; }
    if (!viewing) { current = 'all'; drawAll(); } else drawArea(viewing);
  }

  function drawEmpty() {
    clear(body, card(null, {}, empty({ icon: 'flag', title: 'No properties yet',
      text: 'A property is a place you want to see the costs of on its own, like the home, a cabin or a hunting camp. Give it its bills, '
        + 'then tag transactions to it (or let a rule tag them), and see this year’s spending, what’s coming up and the next 12 months.',
      action: h('div.row.tight', { style: { justifyContent: 'center', flexWrap: 'wrap' } },
        ['Home', 'Cabin', 'Hunting camp'].map((name) => h('button.btn.sm', { type: 'button', on: { click: () => newArea(name) } }, icon('plus'), name)),
        h('button.btn.sm.primary', { type: 'button', on: { click: () => newArea() } }, 'Another…')) })));
  }

  // ---------------- all properties
  function drawAll() {
    const list = active();
    if (!list.length) { clear(body, card(null, {}, empty({ icon: 'flag', title: 'No current properties', text: 'Past properties are listed above; add a new one with New property.' }))); return; }
    const sums = list.map((a) => ({ a, ...summary(a), plan: plan12(a) }));
    const tot = (k) => sums.reduce((s, x) => s + x[k], 0);
    const budget = tot('budget'), spent = tot('spent'), last = list.reduce((s, a) => s + a.spent_last_year, 0);
    const chartEl = h('div'), planEl = h('div');
    const soon = sums.flatMap((x) => x.soon).sort((p, q) => p.date.localeCompare(q.date));
    const lg = () => legend(list.map((a) => ({ name: a.name, color: `var(--s${a.color})` })));
    const months = planMonths();
    const planTotal = sums.reduce((s, x) => s + x.plan.total.reduce((p, v) => p + v, 0), 0);
    clear(body,
      !d.transactions.length ? h('div.callout', icon('info'), h('span', h('strong', 'Nothing is tagged yet. '),
        'Open a property and use its Transactions tab, or on the Transactions page select rows and pick a property in the bar at the bottom. Or link a card used only for one place.')) : null,
      h('div.grid.cols-4',
        tile({ label: `Budget for ${year}`, value: m0(budget), sub: `${list.length} ${list.length === 1 ? 'property' : 'properties'}` }),
        tile({ label: isPast() ? `Spent in ${year}` : 'Spent so far', value: m0(spent), sub: `${fmt.pct(budget ? spent / budget : 0)} of the budget` + (isPast() ? '' : ` · ${fmt.pct(yearGone())} of the year gone`) }),
        tile({ label: 'Set aside each month', value: m0(tot('setAside')), sub: `covers the next 12 months of bills · spent ${m0(tot('monthlyAvg'))} a month on average` }),
        tile({ label: 'Due in the next 3 months', value: m0(tot('soonTotal')), sub: `${plural(tot('soonCount'), 'bill')} · ${m0(planTotal)} planned over 12 months` })),
      card('By property', { sub: String(year), report: (() => ({ title: 'Properties: budget vs spending', sub: isPast() ? String(year) : `${year} so far`,
        cols: [{ label: 'Property' }, { label: 'Budget / year', num: 1 }, { label: 'Spent', num: 1 }, { label: 'Used', num: 1 }, { label: 'Monthly avg', num: 1 }, { label: `${year - 1}`, num: 1 }, { label: 'Next 3 months', num: 1 }],
        rows: sums.map((x) => ({ cells: [x.a.name, m0(x.budget), m0(x.spent), x.budget ? fmt.pct(x.spent / x.budget) : '—', m0(x.monthlyAvg), m0(x.a.spent_last_year), m0(x.soonTotal)] })),
        foot: [['All properties', m0(budget), m0(spent), budget ? fmt.pct(spent / budget) : '—', m0(tot('monthlyAvg')), m0(last), m0(tot('soonTotal'))]] })) },
      h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Property'), h('th.num', 'Budget / year'), h('th.num', 'Spent'), h('th', { style: { width: '24%' } }, 'Used'),
        h('th.num', 'Monthly avg'), h('th.num', { title: `Spent in ${year - 1}` }, String(year - 1)), h('th.num', 'Next 3 months'))),
      h('tbody', sums.map((x) => h('tr', { style: { cursor: 'pointer' }, on: { click: () => show(x.a.id) } },
        h('td', h('span.row.tight', { style: { flexWrap: 'nowrap' } }, dot(x.a.color), h('strong', x.a.name))),
        h('td.num', m0(x.budget)), h('td.num', m0(x.spent)), h('td', usedMeter(x.spent, x.budget, yearGone())),
        h('td.num', m0(x.monthlyAvg)), h('td.num.ink2', m0(x.a.spent_last_year)), h('td.num', m0(x.soonTotal))))),
      h('tfoot', h('tr', h('td', 'All properties'), h('td.num', m0(budget)), h('td.num', m0(spent)), h('td', usedMeter(spent, budget, yearGone())),
        h('td.num', m0(tot('monthlyAvg'))), h('td.num', m0(last)), h('td.num', m0(tot('soonTotal')))))))),
      card('Coming up', { sub: 'Bills due in the next 3 months', report: (() => upcomingReport('Coming up: all properties', soon, true)) }, upcomingTable(soon, true)),
      card('Spending by month', { sub: `${year}, by property`, report: (() => seriesReport('Spending by month, all properties', monthsSub(),
        MONTHS.slice(0, monthsGone() || 12), sums.map((x) => ({ label: x.a.name, values: x.byMonth, budget: x.budget })), { chart: chartEl, legendEl: lg(), budgetRow: true })) },
      lg(), chartEl),
      card('Next 12 months', { sub: 'Planned: bills on their dates plus as-needed amounts spread evenly', report: (() => seriesReport('Next 12 months, all properties',
        `Planned from ${fmt.month(months[0], true)} to ${fmt.month(months[11], true)}`, months.map((m) => fmt.month(m, true)),
        sums.map((x) => ({ label: x.a.name, values: x.plan.total })), { chart: planEl, legendEl: lg() })) }, lg(), planEl));
    requestAnimationFrame(() => {
      columnChart(chartEl, { categories: MONTHS, stacked: true, height: 220,
        series: sums.map((x) => ({ name: x.a.name, color: `var(--s${x.a.color})`, values: x.byMonth.map((v) => Math.max(0, v)) })) });
      columnChart(planEl, { categories: months, stacked: true, height: 200, labelFormat: monthLabel, titleFormat: (m) => fmt.month(m, true),
        series: sums.map((x) => ({ name: x.a.name, color: `var(--s${x.a.color})`, values: x.plan.total })) });
    });
  }

  function upcomingReport(title, rows, showArea) {
    const amt = (x) => (x.paid ? 0 : x.amt), out = [];
    for (const m of [...new Set(rows.map((x) => x.date.slice(0, 7)))]) {
      const inMonth = rows.filter((x) => x.date.startsWith(m));
      out.push({ bold: true, cells: [fmt.month(m, true), ...(showArea ? [''] : []), '', '', m0(inMonth.reduce((a, x) => a + amt(x), 0))] });
      for (const x of inMonth) out.push({ cells: [fmt.date(x.date), ...(showArea ? [x.a.name] : []), x.l.name, x.paid ? 'Paid' : everyLabel(x.l), x.paid ? `(${m0(x.amt)})` : m0(amt(x))] });
    }
    return { title, sub: `Bills due ${fmt.date(today)} to ${fmt.date(addDays(today, 91))}`,
      cols: [{ label: 'Next due' }, ...(showArea ? [{ label: 'Property' }] : []), { label: 'Bill' }, { label: 'How often' }, { label: 'Amount', num: 1 }],
      rows: out, foot: [['Still to pay', ...(showArea ? [''] : []), '', '', m0(rows.reduce((a, x) => a + amt(x), 0))]] };
  }

  // spent vs the year's budget; the tick marks how much of the year has gone by
  // (a yearly or one-time bill paid within 10% of its amount reads as done, not over)
  function usedMeter(spent, budget, gone, paidOnce = false) {
    if (!budget) return h('span.small.muted', spent ? 'no budget' : '—');
    const f = spent / budget;
    const cls = paidOnce && f >= 0.9 && f <= 1.1 ? '.good' : f > (paidOnce ? 1.1 : 1) ? '.bad' : !paidOnce && f > gone + 0.1 ? '.warn' : '';
    return h('div.row.tight', { style: { flexWrap: 'nowrap' } },
      h('div.meter' + cls, { style: { flex: '1', position: 'relative', minWidth: '60px' }, role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(f * 100), 'aria-label': 'Budget used' },
        h('span', { style: { width: `${Math.max(0, Math.min(100, f * 100))}%` } }),
        gone && gone < 1 ? h('i', { style: { position: 'absolute', left: `${gone * 100}%`, top: '-3px', bottom: '-3px', width: '2px', background: 'var(--ink-2)' }, title: 'How much of the year has gone by' }) : null),
      h('span.small.ink2', { style: { minWidth: '38px', textAlign: 'right' } }, fmt.pct(f)));
  }

  function upcomingTable(rows, showArea) {
    if (!rows.length) return h('p.muted', 'Nothing due in the next 3 months. Bills with a date (Costs tab) show here.');
    const cols = showArea ? 4 : 3, amt = (x) => (x.paid ? 0 : x.amt);
    const months = [...new Set(rows.map((x) => x.date.slice(0, 7)))];
    return h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Next due'), showArea ? h('th', 'Property') : null, h('th', 'Bill'), h('th', 'How often'), h('th.num', 'Amount'))),
      months.map((m) => {
        const inMonth = rows.filter((x) => x.date.startsWith(m));
        return h('tbody',
          h('tr', h('td', { colspan: cols, style: { paddingTop: '14px' } }, h('strong', fmt.month(m, true))),
            h('td.num', { style: { paddingTop: '14px' } }, h('strong', m0(inMonth.reduce((s, x) => s + amt(x), 0))))),
          inMonth.map((x) => h('tr' + (x.paid ? '.muted' : ''), h('td.ink2', fmt.date(x.date)),
            showArea ? h('td', h('span.row.tight', { style: { flexWrap: 'nowrap' } }, dot(x.a.color), x.a.name)) : null,
            h('td', x.l.name), h('td', x.paid ? h('span.chip.good', icon('check'), 'Paid') : h('span.muted', everyLabel(x.l))),
            h('td.num.ink2', x.paid ? h('s', m0(x.amt)) : m0(amt(x))))));
      }),
      h('tfoot', h('tr', h('td', { colspan: cols }, 'Still to pay'), h('td.num', m0(rows.reduce((s, x) => s + amt(x), 0)))))));
  }

  // ---------------- one property: a header, its tabs, and the chosen tab
  function drawArea(a) {
    const sub = h('div.pill-tabs.sub-tabs', { role: 'tablist', 'aria-label': `${a.name} sections` },
      tabsFor(a).map(([k, label]) => h('button' + (k === tab ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(k === tab),
        on: { click: () => { tab = k; editing = false; setUrl(); draw(); } } }, label, k === 'transactions' && a.suggestions ? h('span.badge', { title: `${a.suggestions} suggestion${a.suggestions === 1 ? '' : 's'} to review` }, String(a.suggestions)) : null)));
    if (!tabsFor(a).some(([k]) => k === tab)) tab = 'overview';
    const s = summary(a);
    const content = tab === 'costs' ? costsTab(a, s) : tab === 'transactions' ? transactionsTab(a, s) : tab === 'owners' ? ownersTab(a)
      : tab === 'details' ? detailsTab(a) : overviewTab(a, s);
    const shareSwitch = isShared(a) && tab !== 'owners' && tab !== 'details' ? h('div.seg', { role: 'group', 'aria-label': 'Show amounts as' },
      [[false, `Our share (${fmt.pct(a.sharing.household_now, a.sharing.household_now * 100 % 1 ? 1 : 0)})`], [true, 'Whole cost']].map(([w, label]) => h('button' + (viewWhole === w ? '.on' : ''),
        { type: 'button', 'aria-pressed': String(viewWhole === w), on: { click: () => { viewWhole = w; draw(); } } }, label))) : null;
    clear(body,
      h('div.row', h('h2', { style: { margin: 0, fontSize: '18px' } }, a.name), a.details.is_home ? h('span.chip', icon('home'), 'Our home') : null,
        a.archived ? h('span.chip', 'Past property') : null, h('span.spacer', { style: { flex: 1 } }),
        shareSwitch, h('button.btn.sm', { type: 'button', on: { click: () => renameArea(a) } }, icon('edit'), 'Rename')),
      a.archived ? h('div.callout', icon('info'), h('span.grow', 'Marked as sold or no longer yours. Its history is kept; it’s left out of the totals.'),
        h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => { await attempt(() => api.patch(`/areas/${a.id}`, { archived: 0 })); await reload(); }) } }, 'Bring it back')) : null,
      sub, ...[].concat(content));
  }

  const plannedTrips = (a, from, to) => (a.trips || []).filter((tr) => tr.status === 'planned' && tr.estimate && tr.start >= from && tr.start <= to);
  const tripDates = (tr) => (tr.end && tr.end !== tr.start ? `${fmt.date(tr.start, { month: 'short', day: 'numeric' })} – ${fmt.date(tr.end, { month: 'short', day: 'numeric', year: 'numeric' })}` : fmt.date(tr.start));
  const tabsFor = (a) => TABS.filter(([k]) => k !== 'owners' || isShared(a) || ownersOpen.has(a.id));
  // "Sue owes you $340 · You owe Tom $225"
  const balanceText = (o) => (Math.abs(o.balance) < 0.5 ? `${o.name}: settled` : o.balance > 0 ? `${o.name} owes you ${m0(o.balance)}` : o.kind === 'account' ? `You owe the ${o.name} ${m0(-o.balance)}` : `You owe ${o.name} ${m0(-o.balance)}`);

  function overviewTab(a, s) {
    const plan = plan12(a), planEl = h('div');
    requestAnimationFrame(() => columnChart(planEl, { categories: plan.months, stacked: true, height: 200, labelFormat: monthLabel, titleFormat: (m) => fmt.month(m, true),
      series: [{ name: 'Bills due', color: `var(--s${a.color})`, values: plan.bills }, { name: 'As needed', color: 'var(--neutral-fill)', values: plan.asNeeded }] }));
    return [
      h('div.grid.cols-4',
        tile({ label: `Budget for ${year}`, value: m0(s.budget), sub: plural(a.lines.length, 'bill') + (isShared(a) && !viewWhole ? ' · our share' : '') }),
        tile({ label: isPast() ? `Spent in ${year}` : 'Spent so far', value: m0(s.spent), sub: (isShared(a) && !viewWhole ? `our share · ${m0(a.whole_spent)} whole cost` : `${fmt.pct(s.budget ? s.spent / s.budget : 0)} of the budget · ${m0(a.spent_last_year)} in ${year - 1}`)
          + (s.hasIncome ? ` · income ${m0(s.income)} · net cost ${m0(s.spent - s.income)}` : '') }),
        tile({ label: 'Set aside each month', value: m0(s.setAside), sub: `covers the next 12 months of bills · spent ${m0(s.monthlyAvg)} a month on average` }),
        tile({ label: 'Due in the next 3 months', value: m0(s.soonTotal), sub: plural(s.soonCount, 'bill') })),
      isShared(a) && a.sharing.owners.some((o) => Math.abs(o.balance) >= 0.5) ? h('div.callout', icon('info'),
        h('span.grow', a.sharing.owners.filter((o) => Math.abs(o.balance) >= 0.5).map(balanceText).join(' · ')),
        h('button.btn.sm', { type: 'button', on: { click: () => { tab = 'owners'; setUrl(); draw(); } } }, 'Owners')) : null,
      !a.lines.length ? h('div.callout', icon('info'), h('span.grow', h('strong', 'No bills yet. '), 'Add what this place costs (taxes, insurance, utilities, upkeep) on the Costs tab.'),
        h('button.btn.sm', { type: 'button', on: { click: () => { tab = 'costs'; editing = true; setUrl(); draw(); } } }, 'Add bills')) : null,
      a.suggestions ? h('div.callout', icon('sparkle'), h('span.grow', h('strong', plural(a.suggestions, 'transaction')), ` might be for ${a.name}.`),
        h('button.btn.sm', { type: 'button', on: { click: () => { tab = 'transactions'; setUrl(); draw(); } } }, 'Review')) : null,
      tripsCard(a),
      card('Coming up', { sub: 'Next 3 months', report: (() => upcomingReport(`${a.name}: coming up`, s.soon, false)) }, upcomingTable(s.soon, false)),
      card('Next 12 months', { sub: 'Planned: bills on their dates plus as-needed amounts spread evenly', report: (() => seriesReport(`${a.name}: next 12 months`,
        `Planned from ${fmt.month(plan.months[0], true)} to ${fmt.month(plan.months[11], true)}`, plan.months.map((m) => fmt.month(m, true)),
        [{ label: 'Bills due', values: plan.bills }, { label: 'As needed (spread)', values: plan.asNeeded }], { chart: planEl })) },
      legend([{ name: 'Bills due', color: `var(--s${a.color})` }, { name: 'As needed (spread evenly)', color: 'var(--neutral-fill)' }]), planEl)];
  }

  // ---------------- Costs: bills (read / edit) and spending by month
  function costsTab(a, s) {
    const chartEl = h('div');
    const spentBy = (lid) => s.ex.filter((t) => t.area_line_id === lid).reduce((x, t) => x + val(t), 0);
    const f = factor(a), yearAmt = (l) => lineAnnual(l, year, a) * f;
    const incomeLines = a.lines.filter((l) => l.kind === 'income');
    const other = spentBy(null), otherCount = s.ex.filter((t) => !t.area_line_id).length;
    const nextDue = (l) => dueBetween([l], today, addDays(today, 3700))[0];
    const paidOnce = (l) => l.every === 'year' || l.every === 'once';
    const lineGone = (l) => (l.every === 'asneeded' || (l.every === 'month' && (l.every_n || 1) === 1) ? yearGone() : 0);

    const saveFor = (l, next) => h('button.btn.sm.ghost', { type: 'button', title: 'Make a savings goal for it on Emergency fund & goals', on: { click: (e) => busy(e.currentTarget, async () => {
      const name = `${a.name}: ${l.name}`;
      const goals = await api.get('/goals').catch(() => []);
      if (goals.some((g) => g.name === name)) { toast('It’s already in your goals.'); return; }
      if (await attempt(() => api.post('/goals', { name, target: Math.round(amountFor(l, +next.date.slice(0, 4), a) * f), target_date: next.date, from_emergency: false }))) {
        toast(`Added “${name}” to your goals.`, { action: { label: 'See goals', onClick: () => go('/emergency') } });
      }
    }) } }, icon('target'), 'Save for it');
    const billsRead = () => (a.lines.length || other ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Bill'), h('th', 'How often'), h('th.num', `Amount ${year}`),
      h('th', 'Next due'), h('th.num', `For ${year}`), h('th.num', 'Spent'), h('th', { style: { width: '22%' } }, 'Used'))),
    h('tbody', costLines(a).map((l) => {
      const next = nextDue(l);
      const big = l.every === 'once' && next && next.date > today && amountFor(l, +next.date.slice(0, 4), a) >= 500;
      return h('tr', h('td', h('strong', l.name), KIND_SHORT[l.kind] && !l.name.toLowerCase().includes(KIND_SHORT[l.kind].toLowerCase()) ? h('span.chip', { style: { marginLeft: '6px' } }, KIND_SHORT[l.kind]) : null, big ? h('div', saveFor(l, next)) : null),
        h('td.muted', everyLabel(l)), h('td.num', m0(amountFor(l, year, a))),
        h('td', next ? fmt.date(next.date) : h('span.muted', l.every === 'asneeded' ? '—' : 'done')),
        h('td.num', m0(yearAmt(l))), h('td.num', m0(spentBy(l.id))), h('td', usedMeter(spentBy(l.id), yearAmt(l), lineGone(l), paidOnce(l))));
    }), other || otherCount ? h('tr', h('td', h('em', 'Other costs')), h('td.muted', '—'), h('td.num', '—'), h('td'), h('td.num', '—'), h('td.num', m0(other)), h('td')) : null),
    h('tfoot', h('tr', h('td', { colspan: 4 }, 'Total'), h('td.num', m0(s.budget)), h('td.num', m0(s.spent)), h('td', usedMeter(s.spent, s.budget, yearGone())))),
    incomeLines.length ? h('tbody', h('tr', h('td', { colspan: 7, style: { paddingTop: '16px' } }, h('strong', 'Income'))),
      incomeLines.map((l) => h('tr', h('td', l.name), h('td.muted', everyLabel(l)), h('td.num', m0(amountFor(l, year, a))), h('td'),
        h('td.num', m0(yearAmt(l))), h('td.num.pos', m0(-spentBy(l.id))), h('td.small.muted', 'received'))),
      h('tr', h('td', { colspan: 5 }, h('strong', 'Net cost (costs minus income)')), h('td.num', h('strong', m0(s.spent - s.income))), h('td'))) : null))
      : h('p.muted', 'No bills yet. Use Edit bills to add what this place costs: monthly bills, yearly ones, every few years, one-time jobs and as-needed amounts.'));

    const billsEdit = () => h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Bill'), h('th', 'Type'), h('th', 'How often'), h('th', `Amount ${year}`),
      h('th', { title: 'The date of the first (or next) bill. Repeating bills come every month or year from then.' }, 'First bill'),
      h('th', { title: 'How much it goes up each year; blank = the property’s' }, 'Up a year'), h('th'))),
    h('tbody', a.lines.map((l) => {
      // One save at a time, in order: typing a date fires a change per keystroke, and an older one must not land last.
      let queue = Promise.resolve();
      const save = async (el, patch) => {
        const run = queue.then(() => attempt(() => api.patch(`/area-lines/${l.id}`, patch)));
        queue = run.catch(() => {});
        await run; Object.assign(l, patch); flashSaved(el);
      };
      const name = input({ value: l.name, class: 'input sm', style: { width: '190px' }, 'aria-label': 'Bill name' });
      name.addEventListener('change', () => { if (name.value.trim()) save(name, { name: name.value.trim() }); });
      const ev = select(scheduleOptions(l), schedKey(l), { class: 'select sm', 'aria-label': 'How often' });
      const due = h('input.input.sm', { type: 'date', value: l.due || '', 'aria-label': 'First bill' });
      // As-needed bills have no date: greyed out, and hovering says what to change (the wrapper takes the hover, a disabled input can't).
      const dueCell = h('td');
      const drawDue = () => {
        due.disabled = l.every === 'asneeded';
        hideTip();
        clear(dueCell, due.disabled ? withTip(h('span.off-wrap', { tabindex: '0', role: 'note', 'aria-label': 'First bill is off. As-needed bills have no date. To set one, change How often to Monthly, Yearly or One time.' }, due),
          'As-needed bills have no date', [{ value: '', name: 'To set one, change How often to Monthly, Yearly or One time.' }]) : due);
      };
      drawDue();
      ev.addEventListener('change', async () => {
        const patch = readSchedule(ev.value);
        if (patch.every !== 'asneeded' && !l.due) patch.due = today;
        await save(ev, patch); ev.value = schedKey(l); due.value = l.due || ''; drawDue();
      });
      const amt = numInput(amountFor(l, year, a), { kind: 'money', class: 'input num sm', style: { width: '100px' }, 'aria-label': `Amount for ${year}` });
      amt.addEventListener('change', async () => {
        const v = parseNum(amt.value) ?? 0;
        if (await attempt(() => api.patch(`/area-lines/${l.id}`, { amount: v, year }))) { l.years = { ...(l.years || {}), [year]: v }; if (year === thisYear) l.amount = v; flashSaved(amt); }
      });
      due.addEventListener('change', () => { if (!due.value || due.value >= '1900') save(due, { due: due.value || null }); }); // 0002, 0020...: the year is still being typed
      const kind = select(KIND_OPTIONS.map(([value, label]) => ({ value, label })), l.kind || 'cost', { class: 'select sm', 'aria-label': 'Type' });
      kind.addEventListener('change', () => save(kind, { kind: kind.value }));
      const inc = numInput(l.increase_pct ?? '', { class: 'input num sm', style: { width: '64px' }, placeholder: String(a.increase_pct ?? 3), 'aria-label': 'Yearly increase' });
      inc.addEventListener('change', () => save(inc, { increase_pct: parseNum(inc.value) }));
      return h('tr', h('td', name), h('td', kind), h('td', ev), h('td', amt), dueCell, h('td', h('span.row.tight', { style: { flexWrap: 'nowrap' } }, inc, h('span.muted', '%'))),
        h('td', iconBtn('x', `Remove ${l.name}`, () => removeLine(a, l, spentBy(l.id)))));
    }))));

    const incAll = numInput(a.increase_pct ?? 3, { class: 'input num sm', style: { width: '60px' }, 'aria-label': 'Yearly increase for this property' });
    incAll.addEventListener('change', async () => { if (await attempt(() => api.patch(`/areas/${a.id}`, { increase_pct: parseNum(incAll.value) }))) { a.increase_pct = parseNum(incAll.value); flashSaved(incAll); } });
    const billHead = h('div.row.tight',
      editing ? h('span.row.tight.small', { style: { flexWrap: 'nowrap' }, title: 'Next year’s amounts start from this year’s, plus this much' }, 'Bills go up', incAll, '% a year') : null,
      editing ? h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
        await attempt(() => api.post(`/areas/${a.id}/lines`, { name: 'New bill', every: 'year', every_n: 1, amount: 0, due: today })); await reload();
      }) } }, icon('plus'), 'Add bill') : null,
      h('button.btn.sm' + (editing ? '.primary' : ''), { type: 'button', on: { click: async () => { editing = !editing; if (!editing) await reload(); else draw(); } } },
        editing ? [icon('check'), 'Done'] : [icon('edit'), 'Edit bills']));

    const lineSeries = () => {
      const lines = costLines(a).filter((l) => spentBy(l.id) || yearAmt(l));
      const by = (pred) => MONTHS.map((_, i) => s.ex.filter((t) => pred(t) && +t.date.slice(5, 7) === i + 1).reduce((x, t) => x + val(t), 0));
      const out = lines.map((l) => ({ label: l.name, budget: yearAmt(l), values: by((t) => t.area_line_id === l.id) }));
      if (otherCount) out.push({ label: 'Other costs', budget: null, values: by((t) => !t.area_line_id) });
      return out;
    };
    const taxBox = h('div');
    taxCard(a, taxBox);
    requestAnimationFrame(() => columnChart(chartEl, { categories: MONTHS, height: 200, series: [{ name: a.name, color: `var(--s${a.color})`, values: s.byMonth }] }));
    return [
      card('Bills', { sub: isShared(a) && !viewWhole ? `Amounts are whole bills; “For ${year}” and spent are our share` : `What this place costs; spent is ${year}`, report: editing ? null : (() => ({
        title: `${a.name}: bills`, sub: isPast() ? String(year) : `${year}, spent so far`,
        cols: [{ label: 'Bill' }, { label: 'How often' }, { label: 'Amount', num: 1 }, { label: 'Next due' }, { label: `For ${year}`, num: 1 }, { label: 'Spent', num: 1 }, { label: 'Used', num: 1 }],
        rows: [...a.lines.map((l) => {
          const next = nextDue(l), ann = yearAmt(l);
          return { cells: [l.name, everyLabel(l), m0(Number(l.amount) || 0), next ? fmt.date(next.date) : l.every === 'asneeded' ? '—' : 'done', m0(ann), m0(spentBy(l.id)), ann ? fmt.pct(spentBy(l.id) / ann) : '—'] };
        }), ...(otherCount ? [{ cells: ['Other costs', '—', '—', '', '—', m0(other), '—'] }] : [])],
        foot: [['Total', '', '', '', m0(s.budget), m0(s.spent), s.budget ? fmt.pct(s.spent / s.budget) : '—']] })), actions: billHead }, editing ? billsEdit() : billsRead()),
      card('Spending by month', { sub: String(year), report: (() => seriesReport(`${a.name}: spending by month`, monthsSub(),
        MONTHS.slice(0, monthsGone() || 12), lineSeries(), { chart: chartEl, budgetRow: true })) }, chartEl), taxBox];
  }

  // ---------------- Transactions: search tagged here / not tagged / anywhere, then tag, move or remove
  const billOptions = (a, none = 'Other costs') => [...a.lines.map((l) => ({ value: l.id, label: l.name })), { value: '', label: none }];
  // Another property, or one of its bills: '' | 'a<id>' | 'l<id>'
  const moveOptions = (a) => [{ value: '', label: 'Move to…' }, ...active().filter((x) => x.id !== a.id).map((x) => ({ group: x.name,
    options: [{ value: `a${x.id}`, label: `${x.name} (other costs)` }, ...x.lines.map((l) => ({ value: `l${l.id}`, label: l.name }))] }))];
  const readMove = (v) => (v[0] === 'l' ? { area_id: null, area_line_id: Number(v.slice(1)) } : { area_id: Number(v.slice(1)), area_line_id: null });

  function transactionsTab(a, s) {
    const f = { scope: 'here', q: '', start: `${year}-01-01`, end: `${year}-12-31`, min: '', max: '', bill: '' };
    const scopeSel = select([{ value: 'here', label: `Tagged to ${a.name}` }, { value: 'none', label: 'Not tagged yet' }, { value: 'any', label: 'All transactions' }], f.scope, { class: 'select', 'aria-label': 'Which transactions' });
    const q = input({ placeholder: 'Search descriptions and notes', class: 'input', style: { flex: '1', minWidth: '200px' }, 'aria-label': 'Search' });
    const start = h('input.input', { type: 'date', value: f.start, 'aria-label': 'From' });
    const end = h('input.input', { type: 'date', value: f.end, 'aria-label': 'To' });
    const min = numInput('', { kind: 'money', class: 'input num', style: { width: '90px' }, placeholder: 'min', 'aria-label': 'Smallest amount' });
    const max = numInput('', { kind: 'money', class: 'input num', style: { width: '90px' }, placeholder: 'max', 'aria-label': 'Largest amount' });
    const billSel = select([{ value: '', label: 'Any bill' }, ...a.lines.map((l) => ({ value: l.id, label: l.name })), { value: 'none', label: 'Other costs' }], '', { class: 'select', 'aria-label': 'Bill' });
    const out = h('div');
    const selected = new Set();
    let rows = [];
    let tmr;
    const later = () => { clearTimeout(tmr); tmr = setTimeout(search, 300); };
    q.addEventListener('input', later);
    for (const el of [start, end, min, max]) el.addEventListener('change', search);
    billSel.addEventListener('change', search);
    scopeSel.addEventListener('change', () => {
      f.scope = scopeSel.value;
      billSel.classList.toggle('hidden', f.scope !== 'here');
      if (f.scope !== 'here' && start.value === `${year}-01-01`) { start.value = addDays(today, -365); end.value = ''; }
      search();
    });

    async function search() {
      const qs = new URLSearchParams({ limit: 500 });
      if (q.value.trim()) qs.set('q', q.value.trim());
      if (scopeSel.value === 'here') qs.set('area_id', a.id); else if (scopeSel.value === 'none') qs.set('area_id', 'none');
      if (start.value) qs.set('start', start.value);
      if (end.value) qs.set('end', end.value);
      if (parseNum(min.value) !== null) qs.set('min', parseNum(min.value));
      if (parseNum(max.value) !== null) qs.set('max', parseNum(max.value));
      if (scopeSel.value === 'here' && billSel.value) qs.set('area_line_id', billSel.value);
      const r = await api.get('/transactions?' + qs);
      rows = r.rows; selected.clear();
      drawRows(r.total);
    }

    function drawRows(total) {
      const here = scopeSel.value === 'here';
      if (!rows.length) { clear(out, h('p.muted', here ? `Nothing tagged to ${a.name} matches.` : 'No transactions match.')); return; }
      const spentSum = rows.reduce((x, t) => x + spentOf(t), 0);
      const bar = h('div.bulk-bar-slot');
      const all = h('input', { type: 'checkbox', 'aria-label': 'Select all' });
      const boxes = [];
      all.addEventListener('change', () => { boxes.forEach(([cb, t]) => { cb.checked = all.checked; if (all.checked) selected.add(t.id); else selected.delete(t.id); }); drawBar(); });
      const tbody = h('tbody', rows.map((t) => {
        const cb = h('input', { type: 'checkbox', 'aria-label': `Select ${t.description}` });
        boxes.push([cb, t]);
        cb.addEventListener('change', () => { if (cb.checked) selected.add(t.id); else selected.delete(t.id); drawBar(); });
        let where;
        if (t.parts) {
          where = h('span.chip', { title: 'Divided between properties' }, 'Parts: ', t.parts.map((p) => `${p.area} ${m0(p.amount)}`).join(' · '));
        } else if (here) {
          where = select(billOptions(a), t.area_line_id ?? '', { class: 'select inline', 'aria-label': `Bill for ${t.description}` });
          where.addEventListener('change', async () => {
            await attempt(() => api.patch(`/transactions/${t.id}`, { area_id: a.id, area_line_id: where.value ? Number(where.value) : null }));
            t.area_line_id = where.value ? Number(where.value) : null; flashSaved(where);
          });
        } else {
          where = t.area_id === a.id ? h('span.chip', dot(a.color), 'Here', t.area_line ? ` · ${t.area_line}` : '')
            : t.area ? h('span.chip', dot(t.area_color || 1), t.area, t.area_line ? ` · ${t.area_line}` : '') : h('span.muted.small', 'not tagged');
        }
        const shareMark = here && isShared(a) ? h('button.chip.share-mark', { type: 'button', title: 'Who paid, and how it’s split', on: { click: () => shareDialog(a, t) } },
          t.area_role ? `${ROLE_LABEL[t.area_role]} ${a.sharing.owners.find((o) => o.id === t.area_owner_id)?.name || 'an owner'}`
            : t.area_split_n ? `Split among ${t.area_split_n}` : 'Shared cost') : null;
        return h('tr', h('td.cb', cb), h('td.ink2', { style: { whiteSpace: 'nowrap' } }, fmt.date(t.date)),
          h('td.desc', h('div', t.description || '(no description)', t.pending ? h('span.chip', { style: { marginLeft: '6px' } }, 'pending') : null),
            h('div.small.muted', [t.account, t.category].filter(Boolean).join(' · ')), shareMark),
          h('td', where, t.amount < 0 && !t.area_role ? h('button.btn.sm.ghost.divide-btn', { type: 'button', title: 'Divide this purchase between properties or bills', on: { click: () => partsDialog(a, t) } }, t.parts ? 'Change parts' : 'Divide…') : null),
          h('td.num' + (t.amount > 0 ? '.pos' : ''), fmt.money(t.amount)),
          h('td.row-actions', here
            ? iconBtn('x', `Remove from ${a.name}`, async () => {
              await attempt(() => api.patch(`/transactions/${t.id}`, { area_id: null, area_line_id: null }));
              await reload();
              undoToast(`Removed from ${a.name}.`, async () => { await api.patch(`/transactions/${t.id}`, { area_id: a.id, area_line_id: t.area_line_id }); await reload(); });
            })
            : t.area_id === a.id ? null : h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => tagHere([t.id])) } }, icon('plus'), 'Tag here')));
      }));

      function drawBar() {
        all.checked = selected.size === rows.length;
        if (!selected.size) { bar.replaceChildren(); return; }
        if (here) {
          const bill = select([{ value: 'x', label: 'Set bill…' }, ...billOptions(a)], 'x', { class: 'select sm', 'aria-label': 'Bill for the selected' });
          const move = select(moveOptions(a), '', { class: 'select sm', 'aria-label': 'Move the selected to' });
          clear(bar, h('div.bulk-bar', h('strong', `${selected.size} selected`),
            bill, h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
              if (bill.value === 'x') { toast('Pick a bill first.', { kind: 'warn' }); return; }
              await attempt(() => api.post('/transactions/bulk', { ids: [...selected], action: 'area', area_id: a.id, area_line_id: bill.value ? Number(bill.value) : null }), `Updated ${selected.size}`);
              await reload();
            }) } }, 'Apply'),
            move, h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
              if (!move.value) { toast('Pick where to move them.', { kind: 'warn' }); return; }
              const n = selected.size;
              await attempt(() => api.post('/transactions/bulk', { ids: [...selected], action: 'area', ...readMove(move.value) }), `Moved ${plural(n, 'transaction')}`);
              await reload();
            }) } }, 'Move'),
            h('span.spacer'),
            h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
              const ids = [...selected], keep = rows.filter((t) => selected.has(t.id)).map((t) => [t.id, t.area_line_id]);
              await attempt(() => api.post('/transactions/bulk', { ids, action: 'area', area_id: null, area_line_id: null }));
              await reload();
              undoToast(`Removed ${plural(ids.length, 'transaction')} from ${a.name}.`, async () => {
                for (const [id, lid] of keep) await api.patch(`/transactions/${id}`, { area_id: a.id, area_line_id: lid });
                await reload();
              });
            }) } }, icon('x'), `Remove from ${a.name}`)));
        } else {
          clear(bar, h('div.bulk-bar', h('strong', `${selected.size} selected`),
            h('button.btn.sm.primary', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => tagHere([...selected])) } }, icon('check'), `Tag to ${a.name}…`)));
        }
      }
      const more = limitRows(tbody, 30);
      clear(out,
        h('p.small.muted', { style: { marginTop: 0 } }, `${plural(total, 'transaction')}` + (total > rows.length ? ` (newest ${rows.length} shown)` : '') + (here ? ` · ${m0(spentSum)}${isShared(a) ? ' whole cost (bank amounts)' : ' spent'}` : '')),
        h('div.table-wrap', h('table.t', h('thead', h('tr', h('th.cb', all), h('th', 'Date'), h('th', 'Description'), h('th', here ? 'Bill' : 'Property'), h('th.num', 'Amount'), h('th'))), tbody)),
        more, bar);
    }

    // Tag to this property: pick the bill, and optionally remember the text as a tag rule (unticked; with a preview).
    async function tagHere(ids) {
      const picked = rows.filter((t) => ids.includes(t.id));
      const bill = select(billOptions(a), '', { class: 'select', 'aria-label': 'Bill' });
      const remember = h('input', { type: 'checkbox' });
      const guess = suggestPattern(picked[0]?.description);
      const pat = input({ value: guess.length >= 3 && picked.every((t) => (t.description || '').toUpperCase().includes(guess)) ? guess : '', class: 'input', 'aria-label': 'Text to remember' });
      const preview = h('div.small');
      const ruleBox = h('div.stack.tight.hidden', field('Description contains', pat), preview);
      let pt;
      const showPreview = () => { clearTimeout(pt); pt = setTimeout(async () => clear(preview, await previewLine(pat.value, a)), 250); };
      remember.addEventListener('change', () => { ruleBox.classList.toggle('hidden', !remember.checked); if (remember.checked) showPreview(); });
      pat.addEventListener('input', showPreview);
      const moving = picked.filter((t) => t.area_id && t.area_id !== a.id).length;
      const ok = await modal(`Tag ${plural(ids.length, 'transaction')} to ${a.name}`, h('div.stack',
        field('Bill', bill),
        moving ? h('div.callout.warn', `${moving === 1 ? 'One of them is' : `${moving} of them are`} tagged to another property now and will move here.`) : null,
        h('label.check', remember, 'Also tag new transactions with this description to ', a.name), ruleBox),
      { actions: [{ label: 'Cancel', value: false }, { label: 'Tag', primary: true, value: true, enter: true }] });
      if (!ok) return;
      const lid = bill.value ? Number(bill.value) : null;
      await attempt(() => api.post('/transactions/bulk', { ids, action: 'area', area_id: a.id, area_line_id: lid }));
      let msg = `Tagged ${plural(ids.length, 'transaction')} to ${a.name}.`;
      if (remember.checked && pat.value.trim()) {
        const rr = await attempt(() => api.post('/area-rules', { pattern: pat.value.trim(), area_id: a.id, area_line_id: lid, apply_existing: false }));
        if (rr) msg += ` New ones containing “${pat.value.trim()}” will be tagged too.`;
      }
      toast(msg);
      await reload();
    }

    setTimeout(search);
    return [suggestionsCard(a), card('Transactions', { sub: 'Find what’s tagged here, or tag more', report: () => ({ title: `${a.name}: transactions`, sub: `${year}, newest first`,
      cols: [{ label: 'Date' }, { label: 'Description' }, { label: 'Account' }, { label: 'Bill' }, { label: 'Spent', num: 1 }],
      rows: s.ex.map((t) => ({ cells: [fmt.date(t.date), t.description, t.account, a.lines.find((l) => l.id === t.area_line_id)?.name || 'Other costs', fmt.money(spentOf(t))] })),
      foot: [[plural(s.ex.length, 'transaction'), '', '', '', fmt.money(s.spent)]] }),
    actions: h('button.btn.sm', { type: 'button', on: { click: () => addExpense(a) } }, icon('plus'), 'Add a cost') },
    h('div.row.tight', { style: { flexWrap: 'wrap', marginBottom: '10px' } }, scopeSel, q),
    h('div.row.tight', { style: { flexWrap: 'wrap', marginBottom: '12px' } }, h('span.small.muted', 'From'), start, h('span.small.muted', 'to'), end,
      h('span.small.muted', 'Amount'), min, h('span.small.muted', '–'), max, billSel),
    out)];
  }

  // "So far this text matches 23: 4 here, 15 not tagged, 4 tagged elsewhere" (+ a warning for stores used for many places)
  // `scope`: {account_id} or {institution} for a rule about one card or a bank; the text may then be blank.
  async function previewLine(pattern, a, scope = {}) {
    const text = (pattern || '').trim(), whole = !text && (scope.account_id || scope.institution);
    if (!whole && text.length < 3) return h('span.muted', 'Type at least 3 letters.');
    const p = await api.get(`/area-rules/preview?${new URLSearchParams({ pattern: text, area_id: a.id, ...scope })}`);
    const line = h('span.ink2', `So far this matches ${plural(p.total, 'transaction')}: ${p.here} here, ${p.untagged} not tagged, ${p.elsewhere} tagged to other properties.${p.skipped ? ` Left out: ${p.skipped} (card payments, transfers, paychecks).` : ''}`);
    if (whole) return line;
    return p.elsewhere ? h('div.callout.warn', { style: { margin: 0 } }, line, h('div', 'Looks like a store you use for more than one place. A rule would tag every new purchase there to ', a.name, '.')) : line;
  }

  // ---------------- Taxes and cost basis (v1.47): by bill type, our share and the whole; not tax advice
  async function taxCard(a, box) {
    let t;
    try { t = await api.get(`/areas/${a.id}/tax-summary?year=${year}`); } catch { return; }
    const shared = isShared(a);
    const rows = [['Property tax', 'property_tax'], ['Insurance', 'insurance'], ['Mortgage interest', 'interest'], ['Improvements', 'improvement'], ['Income', 'income']]
      .map(([label, k]) => [label, t.by_kind[k]]).filter(([, v]) => v.share || v.whole);
    const b = t.basis;
    const rep = () => ({ title: `${a.name}: ${year} for taxes`, sub: 'From the bills’ types. For your tax preparer; not tax advice.',
      cols: [{ label: 'Item' }, { label: shared ? 'Our share' : 'Amount', num: 1 }, ...(shared ? [{ label: 'Whole', num: 1 }] : [])],
      rows: [...rows.map(([label, v]) => ({ cells: [label, m0(v.share), ...(shared ? [m0(v.whole)] : [])] })),
        ...(t.interest_from_housing ? [{ cells: ['(mortgage interest from the Housing page)', m0(t.interest_from_housing), ...(shared ? [''] : [])] }] : []),
        { bold: true, cells: ['Cost basis so far', b.total ? m0(b.total) : '—', ...(shared ? [''] : [])] },
        { cells: [b.purchase_price ? `Purchase ${b.purchase_date ? fmt.date(b.purchase_date) : ''}` : 'Purchase price (add it in Details)', b.purchase_share ? m0(b.purchase_share) : '—', ...(shared ? [''] : [])] },
        { cells: ['Improvements, all years', m0(b.improvements), ...(shared ? [''] : [])] }] });
    const r = rep();
    clear(box, card('Taxes and cost basis', { sub: `${year}, from each bill’s type (set it in Edit bills). For your tax preparer; not tax advice.`, report: rep },
      rows.length || b.total ? h('div.table-wrap', h('table.t', h('thead', h('tr', r.cols.map((c) => h(c.num ? 'th.num' : 'th', c.label)))),
        h('tbody', r.rows.map((x) => h('tr' + (x.bold ? '.b' : ''), x.cells.map((c, i) => h(i ? 'td.num' : 'td', x.bold && !i ? h('strong', c) : c)))))))
        : h('p.muted', 'Give bills a type in Edit bills (property tax, insurance, improvement, income) and add the purchase price in Details to see this.')));
  }

  // ---------------- Trips (v1.46): planned ahead, live ("I'm here now" / "Back home"), or after the fact
  const TRIP_STATUS = { planned: 'Planned', underway: 'Under way', done: 'Done' };
  function tripsCard(a) {
    const list = a.trips || [];
    const live = list.find((tr) => tr.status === 'underway' && !tr.end);
    const action = live
      ? h('button.btn.sm.primary', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
        if (await attempt(() => api.patch(`/area-trips/${live.id}`, { end: today }))) { toast(`Welcome back. Charges from the trip will show as suggestions as they post.`); await reload(); }
      }) } }, icon('home'), 'Back home')
      : h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
        if (await attempt(() => api.post(`/areas/${a.id}/trips`, { start: today, end: null }))) { toast(`Trip started. Purchases from today on will be suggested for ${a.name}.`); await reload(); }
      }) } }, icon('flag'), `I’m at ${a.name} now`);
    const shown = list.filter((tr) => tr.status !== 'done').concat(list.filter((tr) => tr.status === 'done').slice(0, 5));
    return card('Trips', { sub: 'Stays here; purchases around them are suggested for this property',
      actions: h('div.row.tight', action, h('button.btn.sm', { type: 'button', on: { click: () => tripDialog(a) } }, icon('plus'), 'Add a trip')) },
    shown.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'When'), h('th', ''), h('th.num', 'Spent'), h('th'))),
      h('tbody', shown.map((tr) => h('tr',
        h('td', h('div', tripDates(tr), tr.note ? h('span.muted', ` · ${tr.note}`) : null), h('div.small.muted', `${plural(tr.days, 'day')}${tr.end ? '' : ' so far'}`)),
        h('td', h('span.chip' + (tr.status === 'underway' ? '.good' : ''), TRIP_STATUS[tr.status])),
        h('td.num', tr.status === 'planned' ? (tr.estimate ? h('span.muted', `about ${m0(tr.estimate)}`) : '—') : h('span', m0(tr.spent), h('div.small.muted', plural(tr.tagged, 'charge')))),
        h('td.row-actions', h('div.row.tight', { style: { justifyContent: 'flex-end' } },
          iconBtn('edit', 'Edit the trip', () => tripDialog(a, tr)),
          iconBtn('x', 'Remove the trip', async () => {
            await attempt(() => api.del(`/area-trips/${tr.id}`)); await reload();
            undoToast('Trip removed.', async () => { await api.post(`/areas/${a.id}/trips`, tr); await reload(); });
          }))))))))
      : h('p.muted', `No trips yet. Press “I’m at ${a.name} now” when you arrive (and “Back home” when you leave), or add one before or after.`));
  }

  async function tripDialog(a, tr = null) {
    const start = h('input.input', { type: 'date', value: tr?.start || today });
    const end = h('input.input', { type: 'date', value: tr?.end || '' });
    const before = numInput(tr?.days_before ?? 1, { kind: 'int', style: { width: '70px' }, 'aria-label': 'Days before' });
    const after = numInput(tr?.days_after ?? 1, { kind: 'int', style: { width: '70px' }, 'aria-label': 'Days after' });
    const note = input({ value: tr?.note || '', placeholder: 'e.g. Opening weekend' });
    const est = numInput(tr?.estimate ?? '', { kind: 'money', placeholder: 'optional' });
    await modal(tr ? 'Edit the trip' : `A trip to ${a.name}`, h('div.form-grid', field('Arrive', start), field('Leave', end, 'Blank if you’re there now'),
      field('Note', note), field('Expected cost', est, 'Gas, food and supplies; shows in Coming up while it’s planned'),
      h('label.field', { style: { gridColumn: '1 / -1' } }, 'Also look at', h('span.row.tight', before, h('span', 'days before and'), after, h('span', 'days after')),
        h('span.small.muted', 'For gas and groceries on the way, and charges that post late'))),
    { actions: [{ label: 'Cancel' }, { label: tr ? 'Save' : 'Add', primary: true, onClick: async () => {
      const body = { start: start.value, end: end.value || null, days_before: parseNum(before.value) ?? 1, days_after: parseNum(after.value) ?? 1, note: note.value, estimate: parseNum(est.value) };
      try { if (tr) await api.patch(`/area-trips/${tr.id}`, body); else await api.post(`/areas/${a.id}/trips`, body); } catch (e) { toast(e.message, 'error'); return false; }
      await reload(); return true;
    } }] });
  }

  // ---------------- Suggestions (v1.46): Accept (optionally choosing the bill) or Skip; both remembered
  function suggestionsCard(a) {
    const box = card('Might be for ' + a.name, { sub: 'From your trips, stores and towns you’ve tagged here, rules and bills' }, h('p.muted', 'Looking…'));
    if (!a.suggestions) return null;
    (async () => {
      const list = await api.get(`/areas/${a.id}/suggestions`);
      const body = [...box.children].slice(1);
      body.forEach((x) => x.remove());
      if (!list.length) { add(box, h('p.muted', 'Nothing to review.')); return; }
      const rows = list.map((sg) => ({ sg, cb: h('input', { type: 'checkbox', checked: sg.likely, 'aria-label': `Tick ${sg.description}` }),
        bill: select(billOptions(a), sg.line_id ?? '', { class: 'select inline', 'aria-label': `Bill for ${sg.description}` }) }));
      const accept = async (items) => {
        if (!items.length) { toast('Tick some first.', { kind: 'warn' }); return; }
        await attempt(() => api.post(`/areas/${a.id}/suggestions/accept`, { items: items.map((r) => ({ id: r.sg.id, line_id: r.bill.value ? Number(r.bill.value) : null })) }),
          `Tagged ${plural(items.length, 'transaction')} to ${a.name}`);
        await reload();
      };
      const skipIt = async (items) => {
        await attempt(() => api.post(`/areas/${a.id}/suggestions/skip`, { ids: items.map((r) => r.sg.id) }));
        await reload();
        undoToast(`Skipped ${plural(items.length, 'transaction')}; ${items.length === 1 ? 'it won’t' : 'they won’t'} be offered for ${a.name} again.`, async () => {
          await api.post(`/areas/${a.id}/suggestions/unskip`, { ids: items.map((r) => r.sg.id) }).catch(() => {});
          await reload();
        });
      };
      const tbody = h('tbody', rows.map((r) => h('tr', h('td.cb', r.cb), h('td.ink2', { style: { whiteSpace: 'nowrap' } }, fmt.date(r.sg.date)),
        h('td.desc', h('div', r.sg.description), h('div.small.muted', [r.sg.account, r.sg.category].filter(Boolean).join(' · ')),
          h('div.small.ink2', 'Why: ', r.sg.reasons.join('; '))),
        h('td', r.bill), h('td.num', fmt.money(r.sg.amount)),
        h('td.row-actions', h('div.row.tight', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } },
          h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => accept([r])) } }, icon('check'), 'Accept'),
          h('button.btn.sm.ghost', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => skipIt([r])) } }, 'Skip'))))));
      add(box, h('div.table-wrap', h('table.t', h('thead', h('tr', h('th.cb'), h('th', 'Date'), h('th', 'Description'), h('th', 'Bill'), h('th.num', 'Amount'), h('th'))), tbody)),
        limitRows(tbody, 15),
        h('div.row.tight', { style: { marginTop: '10px', flexWrap: 'wrap' } },
          h('button.btn.sm.primary', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => accept(rows.filter((r) => r.cb.checked))) } }, icon('check'), 'Accept the ticked ones'),
          h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => skipIt(rows.filter((r) => !r.cb.checked))) } }, 'Skip the unticked ones'),
          h('span.small.muted', 'Ticked ones are the likeliest.')));
    })();
    return box;
  }

  // ---------------- Parts (v1.46): one purchase divided between properties or bills; the last part fills itself in
  async function partsDialog(a, t) {
    const total = Math.abs(t.amount);
    const choices = active().map((x) => ({ group: x.name, options: [{ value: `a${x.id}`, label: `${x.name} (other costs)` }, ...x.lines.map((l) => ({ value: `l${l.id}:${x.id}`, label: l.name }))] }));
    const start = t.parts ? t.parts.map((p) => [p.line_id ? `l${p.line_id}:${p.area_id}` : `a${p.area_id}`, p.amount])
      : [[t.area_line_id && t.area_id ? `l${t.area_line_id}:${t.area_id}` : `a${t.area_id || a.id}`, total], [`a${active().find((x) => x.id !== (t.area_id || a.id))?.id || a.id}`, 0]];
    const list = h('div.stack.tight');
    const rows = [];
    const left = h('div.small');
    const sync = (changed) => { // the last part = the purchase minus the others, unless the last is the one being typed
      const lastIdx = rows.length - 1;
      const target = changed === lastIdx ? rows.length - 2 : lastIdx;
      const others = rows.reduce((x, r, i) => x + (i === target ? 0 : parseNum(r.amt.value) || 0), 0);
      const rest = Math.round((total - others) * 100) / 100;
      if (target >= 0) rows[target].amt.value = rest > 0 ? rest.toFixed(2) : '0.00';
      const sum = rows.reduce((x, r) => x + (parseNum(r.amt.value) || 0), 0);
      left.textContent = Math.abs(sum - total) < 0.01 ? `Adds up to ${fmt.money(total)}.` : `The parts add up to ${fmt.money(sum)}, not ${fmt.money(total)}.`;
      left.style.color = Math.abs(sum - total) < 0.01 ? '' : 'var(--critical-ink)';
    };
    const addRow = (v, amt) => {
      const sel = select(choices, v, { class: 'select', 'aria-label': 'Property and bill' });
      const box = numInput(amt ? Number(amt).toFixed(2) : '', { kind: 'money', class: 'input num', style: { width: '110px' }, 'aria-label': 'Amount' });
      const r = { sel, amt: box };
      box.addEventListener('input', () => sync(rows.indexOf(r)));
      const del = iconBtn('x', 'Remove this part', () => { if (rows.length <= 2) return; rows.splice(rows.indexOf(r), 1); el.remove(); sync(-1); });
      const el = h('div.row.tight', { style: { flexWrap: 'nowrap' } }, sel, box, del);
      rows.push(r); add(list, el);
    };
    start.forEach(([v, amt]) => addRow(v, amt));
    sync(-1);
    const actions = [{ label: 'Cancel' }];
    if (t.parts) actions.unshift({ label: 'Don’t divide', onClick: async () => { await attempt(() => api.del(`/transactions/${t.id}/parts`)); await reload(); return true; } });
    actions.push({ label: 'Save', primary: true, onClick: async () => {
      const parts = rows.map((r) => {
        const v = r.sel.value;
        return v[0] === 'l' ? { line_id: Number(v.slice(1).split(':')[0]), area_id: Number(v.split(':')[1]), amount: parseNum(r.amt.value) } : { area_id: Number(v.slice(1)), amount: parseNum(r.amt.value) };
      });
      try { await api.put(`/transactions/${t.id}/parts`, { parts }); } catch (e) { toast(e.message, 'error'); return false; }
      toast('Divided.'); await reload(); return true;
    } });
    await modal('Divide into parts', h('div.stack', h('p.small.ink2', { style: { margin: 0 } }, `${fmt.date(t.date)} · ${t.description} · ${fmt.money(t.amount)}. Type all but one amount; the last fills itself in.`),
      list, h('button.btn.sm.ghost', { type: 'button', style: { alignSelf: 'flex-start' }, on: { click: () => { addRow(`a${a.id}`, 0); sync(-1); } } }, icon('plus'), 'Add a part'), left), { actions });
  }

  // ---------------- Owners (shared properties, docs/adr/0001): who, their dated shares, balances, costs others paid, statements
  function ownersTab(a) {
    const sh = a.sharing;
    const persons = sh.owners.filter((o) => o.kind === 'person'), sharedAccts = sh.owners.filter((o) => o.kind === 'account');
    const pctOf = (o) => (o.now_pct === null || o.now_pct === undefined ? '—' : `${+o.now_pct.toFixed(2)}%`);
    const addOwner = async (name, kind = 'person') => {
      if (!name.trim()) { toast('Type a name first.', { kind: 'warn' }); return; }
      if (await attempt(() => api.post(`/areas/${a.id}/owners`, { name, kind }))) { ownersOpen.add(a.id); await reload(); }
    };
    const newName = input({ placeholder: 'Name, e.g. Sue', class: 'input sm', style: { width: '180px' }, 'aria-label': 'Owner name' });
    const addBtn = h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, () => addOwner(newName.value)) } }, icon('plus'), 'Add owner');
    newName.addEventListener('keydown', (e) => { if (e.key === 'Enter') addBtn.click(); });
    const acctBtn = h('button.btn.sm.ghost', { type: 'button', on: { click: async () => {
      const nm = input({ value: `${a.name} account` });
      const ok = await modal('A shared account', h('div.stack', h('p.small.ink2', { style: { margin: 0 } }, 'A bank account the owners pay into and the bills are paid from. Bills paid from it are split by ownership; what you put in counts toward your share.'), field('Name', nm)),
        { actions: [{ label: 'Cancel', value: false }, { label: 'Add', primary: true, value: true, enter: true }] });
      if (ok) await addOwner(nm.value, 'account');
    } } }, icon('plus'), 'Add a shared account');
    const removeOwner = async (o) => {
      if (!(await confirmBox(`Remove ${o.name}?`, 'Their shares go too. (Owners named on payments or costs can’t be removed until those are changed.)', 'Remove'))) return;
      await attempt(() => api.del(`/area-owners/${o.id}`)); await reload();
    };
    const renameOwner = (o) => {
      const el = input({ value: o.name, class: 'input sm', style: { width: '170px' }, 'aria-label': `Name of ${o.name}` });
      el.addEventListener('change', async () => { if (el.value.trim() && await attempt(() => api.patch(`/area-owners/${o.id}`, { name: el.value.trim() }))) { o.name = el.value.trim(); flashSaved(el); } });
      return el;
    };

    // who shares it
    let who;
    if (!persons.length) {
      const n = numInput(sh.split_n, { kind: 'int', class: 'input num', style: { width: '80px' }, 'aria-label': 'Number of owners, counting you' });
      n.addEventListener('change', async () => { await attempt(() => api.patch(`/areas/${a.id}`, { split_n: parseNum(n.value) || 1 })); ownersOpen.add(a.id); await reload(); });
      who = card('Who shares it', { sub: 'Costs are entered whole; your share is what counts' },
        h('div.row.tight', { style: { flexWrap: 'wrap' } }, h('span', 'How many owners or members, counting you?'), n,
          sh.split_n > 1 ? h('span.small.muted', `Your share: ${fmt.pct(1 / sh.split_n, 1)} of each cost`) : null),
        h('p.small.ink2', 'Or name them, to see who owes whom and print a statement for each (shares are equal unless you set them):'),
        h('div.row.tight', { style: { flexWrap: 'wrap' } }, newName, addBtn, acctBtn));
    } else {
      who = card('Who shares it', { sub: 'You count as one owner (“Us”)' },
        h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Owner'), h('th.num', 'Share today'), h('th', 'Balance'), h('th'))),
          h('tbody',
            h('tr', h('td', h('strong', 'Us')), h('td.num', fmt.pct(sh.household_now, 2).replace('.00', '')), h('td.muted', '—'), h('td')),
            persons.map((o) => h('tr', h('td', renameOwner(o)), h('td.num', pctOf(o)), h('td', balanceText(o)), h('td', iconBtn('x', `Remove ${o.name}`, () => removeOwner(o))))),
            sharedAccts.map((o) => h('tr', h('td', renameOwner(o), h('div.small.muted', 'Shared account')), h('td.num.muted', '—'), h('td', balanceText(o)), h('td', iconBtn('x', `Remove ${o.name}`, () => removeOwner(o)))))))),
        h('div.row.tight', { style: { flexWrap: 'wrap', marginTop: '10px' } }, newName, addBtn, sharedAccts.length ? null : acctBtn));
    }

    // dated shares
    const sharesCard = persons.length ? card('Ownership shares', { sub: 'Each cost uses the shares in force on its date' },
      sh.sets.length ? h('ul.plain-list', sh.sets.slice().reverse().map((set) => h('li.row.tight', { style: { flexWrap: 'nowrap' } },
        h('span.grow', h('strong', `From ${fmt.date(set.effective)}: `), Object.entries(set.shares).map(([k, v]) => `${k === 'us' ? 'Us' : persons.find((p) => String(p.id) === k)?.name || '?'} ${+v.toFixed(2)}%`).join(', ')),
        iconBtn('x', `Remove the shares from ${fmt.date(set.effective)}`, async () => {
          await attempt(() => api.del(`/areas/${a.id}/shares?effective=${set.effective}`)); await reload();
        }))))
        : h('p.small.ink2', { style: { marginTop: 0 } }, `Equal shares: ${fmt.pct(sh.household_now, 1)} each. Set different shares if they aren’t equal, or when they change (for example, when children take over a parent’s share).`),
      h('button.btn.sm', { style: { marginTop: '8px' }, type: 'button', on: { click: () => sharesDialog(a, persons) } }, icon('edit'), sh.sets.length ? 'Change shares from a date…' : 'Set shares…')) : null;

    // balances
    const others = sh.split_n > 1 && !persons.length;
    const bal = card('Balances', { sub: 'Between you and each owner: positive = they owe you' },
      persons.length || sharedAccts.length ? h('div.table-wrap', h('table.t', h('tbody', [...persons, ...sharedAccts].map((o) => h('tr',
        h('td', balanceText(o)),
        h('td.row-actions', h('div.row.tight', { style: { justifyContent: 'flex-end' } },
          h('button.btn.sm', { type: 'button', on: { click: () => moneyDialog(a, o, 'paid_back') } }, `Money from ${o.kind === 'account' ? 'the account' : o.name}`),
          h('button.btn.sm', { type: 'button', on: { click: () => moneyDialog(a, o, 'paid_out') } }, `Money to ${o.kind === 'account' ? 'the account' : o.name}`)))))))) : null,
      others ? h('p', Math.abs(sh.others_balance) < 0.5 ? 'Nothing owed.' : sh.others_balance > 0 ? `The other owners owe you ${m0(sh.others_balance)} for costs you paid.` : `You owe the other owners ${m0(-sh.others_balance)}.`,
        h('span.small.muted', ' Name them above to see each one.')) : null,
      h('p.small.muted', 'Money that shows up in your bank (a Zelle, a check you deposit, a transfer into the shared account): mark it on the Transactions tab by clicking its “Shared cost” label. Use these buttons for cash and anything the bank won’t show.'));

    // costs another owner paid
    const mine = (d.costs || []).filter((c) => c.area_id === a.id);
    const kindText = (c) => (c.kind === 'paid_back' ? `Money from ${c.owner || '?'}` : c.kind === 'paid_out' ? `Money to ${c.owner || '?'}` : c.description || 'Cost');
    const costs = card('Costs others paid', { sub: `Bills another owner or the shared account paid (${year}); they never touch your accounts`,
      actions: h('button.btn.sm', { type: 'button', on: { click: () => costDialog(a) } }, icon('plus'), 'Add a cost they paid') },
    mine.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Date'), h('th', 'What'), h('th', 'Bill'), h('th', 'Paid by'), h('th.num', 'Whole'), h('th.num', 'Our share'), h('th'))),
      h('tbody', mine.map((c) => h('tr', h('td.ink2', fmt.date(c.date)), h('td', kindText(c), c.split_n ? h('span.small.muted', ` · split among ${c.split_n}`) : null),
        h('td.muted', c.kind === 'cost' ? (c.line || 'Other costs') : '—'), h('td', c.kind === 'cost' ? (c.owner || '?') : '—'),
        h('td.num', c.kind === 'cost' ? m0(c.whole) : m0(c.amount)), h('td.num', c.kind === 'cost' ? m0(c.share) : '—'),
        h('td.row-actions', h('div.row.tight', { style: { justifyContent: 'flex-end' } },
          c.kind === 'cost' ? iconBtn('edit', `Edit ${kindText(c)}`, () => costDialog(a, c)) : null,
          iconBtn('x', `Remove ${kindText(c)}`, async () => {
            await attempt(() => api.del(`/area-costs/${c.id}`)); await reload();
            undoToast('Removed.', async () => { await api.post(`/areas/${a.id}/costs`, { kind: c.kind, date: c.date, amount: c.amount, description: c.description, owner_id: c.owner_id, line_id: c.line_id, split_n: c.split_n }); await reload(); });
          })))))))) : h('p.muted', 'None yet. When another owner pays a bill (Tom pays the propane), add it here: your share counts, and you’ll see what you owe them.'));

    // year-end statements, filled in when they arrive
    const stBox = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 'var(--gap, 20px)' } }, h('p.muted', 'Getting the statements…'));
    if (persons.length || sharedAccts.length || others) statementsInto(a, stBox);
    else stBox.replaceChildren();
    return [who, sharesCard, bal, costs, stBox];
  }

  async function statementsInto(a, box) {
    const st = await api.get(`/areas/${a.id}/statement?year=${year}`);
    const bills = [...new Set(st.owners.flatMap((o) => Object.keys(o.by_bill)))];
    const balWord = (o) => (o.balance_after === null ? '—' : Math.abs(o.balance_after) < 0.5 ? 'Settled' : o.balance_after > 0 ? `Owes us ${m0(o.balance_after)}` : `We owe ${m0(-o.balance_after)}`);
    const summaryRows = st.owners.map((o) => [o.name, m0(o.share_total), m0(o.paid), o.household ? '—' : m0(o.paid_back), o.household ? '—' : m0(o.paid_out), balWord(o)]);
    const sumReport = () => ({ title: `${a.name}: ${year} statement, all owners`, sub: `Whole cost ${m0(st.whole_total)}`,
      cols: [{ label: 'Owner' }, { label: 'Their share', num: 1 }, { label: 'They paid', num: 1 }, { label: 'Paid us', num: 1 }, { label: 'We paid them', num: 1 }, { label: `End of ${year}` }],
      rows: summaryRows.map((cells) => ({ cells })) });
    const cards = [card(`${year} statement: everyone`, { sub: `Whole cost ${m0(st.whole_total)}; each owner’s share by the shares on each cost’s date`, report: sumReport },
      h('div.table-wrap', h('table.t', h('thead', h('tr', sumReport().cols.map((c) => h(c.num ? 'th.num' : 'th', c.label)))),
        h('tbody', summaryRows.map((cells) => h('tr', cells.map((t, i) => h(i && i < 5 ? 'td.num' : 'td', t))))))))];
    for (const o of st.owners.filter((x) => !x.household && x.name !== 'Other owners')) {
      const rep = () => ({ title: `${a.name}: ${year} statement for ${o.name}`, sub: `Balance at the start of ${year}: ${o.balance_before > 0 ? `owed us ${m0(o.balance_before)}` : o.balance_before < 0 ? `we owed ${m0(-o.balance_before)}` : 'settled'}`,
        cols: [{ label: 'Item' }, { label: 'Amount', num: 1 }],
        rows: [...bills.filter((b) => o.by_bill[b]).map((b) => ({ cells: [`Share of ${b}`, m0(o.by_bill[b])] })),
          { bold: true, cells: ['Their share of the costs', m0(o.share_total)] },
          { cells: ['Bills they paid', m0(o.paid)] }, { cells: ['Paid to us', m0(o.paid_back)] }, { cells: ['We paid them', m0(o.paid_out)] }],
        foot: [[`End of ${year}`, balWord(o)]] });
      const r = rep();
      cards.push(card(`Statement for ${o.name}`, { sub: r.sub, report: rep },
        h('div.table-wrap', h('table.t', h('tbody', r.rows.map((x) => h('tr' + (x.bold ? '.b' : ''), h('td', x.cells[0]), h('td.num', x.cells[1])))),
          h('tfoot', h('tr', h('td', r.foot[0][0]), h('td.num', r.foot[0][1])))))));
    }
    clear(box, cards, h('p.small.muted', 'Print one with its Share button, or all of them with Share › Print › This whole page.'));
  }

  async function sharesDialog(a, persons) {
    const cur = a.sharing.sets.length ? a.sharing.sets[a.sharing.sets.length - 1].shares : null;
    const eq = 100 / (persons.length + 1);
    const when = h('input.input', { type: 'date', value: today });
    const rows = [['us', 'Us'], ...persons.map((p) => [String(p.id), p.name])].map(([k, label]) => [k, label,
      numInput(cur ? (cur[k] ?? 0) : +eq.toFixed(2), { class: 'input num', style: { width: '90px' }, 'aria-label': `${label}'s share` })]);
    const total = h('strong');
    const sum = () => { const t = rows.reduce((x, [, , el]) => x + (parseNum(el.value) || 0), 0); total.textContent = `Total ${+t.toFixed(2)}%`; total.style.color = Math.abs(t - 100) < 0.01 ? '' : 'var(--critical-ink)'; return t; };
    rows.forEach(([, , el]) => el.addEventListener('input', sum)); sum();
    await modal('Ownership shares', h('div.stack',
      field('From', when, 'Costs on and after this date use these shares; earlier ones keep the shares they had'),
      h('div.table-wrap', h('table.t', h('tbody', rows.map(([, label, el]) => h('tr', h('td', label), h('td', adornPct(el))))))), total),
    { actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => {
      if (Math.abs(sum() - 100) > 0.01) { toast('The shares must add up to 100%.', 'error'); return false; }
      try { await api.put(`/areas/${a.id}/shares`, { effective: when.value, shares: Object.fromEntries(rows.map(([k, , el]) => [k, parseNum(el.value) || 0])) }); }
      catch (e) { toast(e.message, 'error'); return false; }
      await reload(); return true;
    } }] });
  }
  const adornPct = (el) => h('span.row.tight', { style: { flexWrap: 'nowrap' } }, el, h('span.muted', '%'));

  // A bill another owner (or the shared account) paid: whole amount, who paid, which bill, and its split.
  async function costDialog(a, c = null) {
    const payers = a.sharing.owners;
    if (!payers.length) { toast('Name the other owners first (Owners tab), so you can say who paid.', { kind: 'warn' }); return; }
    const date = h('input.input', { type: 'date', value: c?.date || today });
    const amt = numInput(c?.amount ?? '', { kind: 'money', placeholder: 'the whole bill' });
    const what = input({ value: c?.description || '', placeholder: 'e.g. Propane fill' });
    const bill = select(billOptions(a), c?.line_id ?? '');
    const who = select(payers.map((o) => ({ value: o.id, label: o.kind === 'account' ? `${o.name} (shared account)` : o.name })), c?.owner_id ?? payers[0].id);
    const split = numInput(c?.split_n ?? '', { kind: 'int', placeholder: 'by ownership', style: { width: '120px' } });
    await modal(c ? 'Edit a cost they paid' : `A cost another owner paid: ${a.name}`, h('div.form-grid', field('Date', date), field('Whole amount', amt), field('What for', what), field('Bill', bill),
      field('Paid by', who), field('Split among', split, 'Blank = by ownership shares; a number for a one-off split')),
    { actions: [{ label: 'Cancel' }, { label: c ? 'Save' : 'Add', primary: true, onClick: async () => {
      const body = { kind: 'cost', date: date.value, amount: parseNum(amt.value), description: what.value, line_id: bill.value ? Number(bill.value) : null,
        owner_id: Number(who.value), split_n: parseNum(split.value) || null };
      try { if (c) await api.patch(`/area-costs/${c.id}`, body); else await api.post(`/areas/${a.id}/costs`, body); } catch (e) { toast(e.message, 'error'); return false; }
      await reload(); return true;
    } }] });
  }

  // Money between the household and an owner outside the bank (cash, a check not deposited here).
  async function moneyDialog(a, o, kind) {
    const date = h('input.input', { type: 'date', value: today });
    const amt = numInput('', { kind: 'money', placeholder: '0.00' });
    const note = input({ placeholder: 'optional' });
    const title = kind === 'paid_back' ? `Money from ${o.name}` : `Money to ${o.name}`;
    await modal(title, h('div.stack', h('p.small.ink2', { style: { margin: 0 } }, 'For cash or anything your bank won’t show. A Zelle or check that does show up: mark it on the Transactions tab instead.'),
      h('div.form-grid', field('Date', date), field('Amount', amt), field('Note', note))),
    { actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => {
      try { await api.post(`/areas/${a.id}/costs`, { kind, date: date.value, amount: parseNum(amt.value), description: note.value, owner_id: o.id }); } catch (e) { toast(e.message, 'error'); return false; }
      await reload(); return true;
    } }] });
  }

  // On a tagged bank transaction: a cost split by ownership / among N, or money paid back by / paid to an owner.
  async function shareDialog(a, t) {
    const owners = a.sharing.owners;
    const radios = [];
    const opt = (value, label, extra) => { const r = h('input', { type: 'radio', name: 'share-kind', value, checked: (t.area_role || (t.area_split_n ? 'split' : 'cost')) === value }); radios.push(r); return h('label.check', { style: { alignItems: 'center', flexWrap: 'wrap' } }, r, label, extra || null); };
    const n = numInput(t.area_split_n || '', { kind: 'int', style: { width: '70px' }, 'aria-label': 'Split among' });
    const from = select(owners.map((o) => ({ value: o.id, label: o.name })), t.area_role === 'paid_back' ? t.area_owner_id : owners[0]?.id);
    const to = select(owners.map((o) => ({ value: o.id, label: o.kind === 'account' ? `${o.name} (shared account)` : o.name })), t.area_role === 'paid_out' ? t.area_owner_id : owners[0]?.id);
    const body = h('div.stack', h('p.small.ink2', { style: { margin: 0 } }, `${fmt.date(t.date)} · ${t.description} · ${fmt.money(t.amount)}`),
      opt('cost', 'A cost we paid, split by ownership'),
      opt('split', 'A cost we paid, split among', [n, h('span', 'people (counting us)')]),
      owners.length ? opt('paid_back', 'Money paid back to us by', from) : null,
      owners.length ? opt('paid_out', 'Money we paid to', to) : null,
      owners.length ? null : h('p.small.muted', 'Name the owners on the Owners tab to record money paid back or paid to them.'));
    await modal('Who paid, and how it’s split', body, { actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => {
      const k = radios.find((r) => r.checked)?.value || 'cost';
      const payload = k === 'paid_back' ? { role: 'paid_back', owner_id: Number(from.value) } : k === 'paid_out' ? { role: 'paid_out', owner_id: Number(to.value) }
        : { role: null, split_n: k === 'split' ? parseNum(n.value) : null };
      if (k === 'split' && !(parseNum(n.value) >= 1)) { toast('Type how many people share it.', 'error'); return false; }
      try { await api.patch(`/transactions/${t.id}/share`, payload); } catch (e) { toast(e.message, 'error'); return false; }
      await reload(); return true;
    } }] });
  }

  // ---------------- Details: the property's facts, its accounts, tag rules, and sold / delete
  const DETAIL_FIELDS = [['towns', 'Nearby towns', 'text'], ['address', 'Address', 'text'], ['parcel', 'Parcel or tax ID', 'text'], ['insurer', 'Insurance company', 'text'], ['policy', 'Policy number', 'text'],
    ['purchase_price', 'Purchase price', 'money'], ['purchase_date', 'Purchase date', 'date'], ['contacts', 'Contacts', 'area']];
  function detailsTab(a) {
    const save = async (el, patch) => { if (await attempt(() => api.patch(`/areas/${a.id}`, patch))) { flashSaved(el); Object.assign(a.details, patch.details || {}); } };
    const inputs = DETAIL_FIELDS.map(([k, label, kind]) => {
      const v = a.details[k];
      const el = kind === 'money' ? numInput(v ?? '', { kind: 'money', placeholder: 'optional' })
        : kind === 'date' ? h('input.input', { type: 'date', value: v || '' })
          : kind === 'area' ? h('textarea.input', { rows: 3, placeholder: 'Caretaker, plowing, propane company, neighbors: names and phone numbers' }, v || '')
            : input({ value: v || '', placeholder: k === 'towns' ? 'e.g. Gaylord, Vanderbilt' : '' });
      el.addEventListener('change', () => save(el, { details: { [k]: kind === 'money' ? parseNum(el.value) : el.value } }));
      if (k === 'towns') {
        // towns seen in what's already tagged here ("... GAYLORD MI"), offered with one click
        const have = (v || '').toUpperCase().split(',').map((x) => x.trim());
        const seen = {};
        for (const t of d.transactions.filter((x) => x.area_id === a.id)) {
          const m = (t.description || '').toUpperCase().match(/([A-Z][A-Z .']{2,20}?)\s+(MI|WI|MN|OH|IN|IL|NY|PA|FL|TX|CA|ON)\s*$/);
          if (m) { const town = m[1].trim().split(' ').slice(-2).join(' '); if (!have.includes(town)) seen[town] = (seen[town] || 0) + 1; }
        }
        const offers = Object.entries(seen).sort((p, q) => q[1] - p[1]).slice(0, 4).map(([town]) => h('button.chip', { type: 'button', on: { click: async () => {
          const next = [...have.filter(Boolean), town].map((x) => x.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\B\w/g, (c) => c.toLowerCase())).join(', ');
          if (await attempt(() => api.patch(`/areas/${a.id}`, { details: { towns: next } }))) await reload();
        } } }, icon('plus'), town.replace(/\b(\w)(\w*)/g, (_, f, r) => f + r.toLowerCase())));
        return h('label.field', { style: { gridColumn: '1 / -1' } }, label, el,
          h('span.small.muted', 'Purchases in these towns are suggested for this property.', offers.length ? ' Seen in what’s tagged here: ' : ''), offers.length ? h('span.row.tight', offers) : null);
      }
      return h('label.field' + (kind === 'area' ? '.wide' : ''), { style: kind === 'area' ? { gridColumn: '1 / -1' } : null }, label, el);
    });
    const notes = h('textarea.input', { rows: 3, placeholder: 'Anything else worth keeping: where the deed is, gate code, shut-off valve…' }, a.notes || '');
    notes.addEventListener('change', async () => { if (await attempt(() => api.patch(`/areas/${a.id}`, { notes: notes.value }))) { a.notes = notes.value; flashSaved(notes); } });
    const isHome = h('input', { type: 'checkbox', checked: !!a.details.is_home });
    isHome.addEventListener('change', async () => { await attempt(() => api.patch(`/areas/${a.id}`, { details: { is_home: isHome.checked } })); await reload(); });
    return [
      card('Details', { sub: 'Kept here so you, or your family, can find them' },
        h('div.form-grid', inputs, h('label.field', { style: { gridColumn: '1 / -1' } }, 'Notes', notes)),
        h('label.check', { style: { marginTop: '12px' } }, isHome, 'This is our home: show the Housing page’s value and mortgage here'),
        a.details.is_home ? h('p.small.muted', 'The value, mortgage and escrow are kept on the ', h('a', { href: '#/housing' }, 'Housing page'), '.') : null),
      accountsCard(a),
      rulesCard(a),
      isShared(a) ? null : card('Shared with others?', { sub: 'A family cottage, a camp with members' },
        h('p.small.ink2', { style: { marginTop: 0 } }, 'If others share its costs, set up its owners: costs stay whole, and the totals show your share and who owes whom.'),
        h('button.btn.sm', { type: 'button', on: { click: () => { ownersOpen.add(a.id); tab = 'owners'; setUrl(); draw(); } } }, icon('plus'), 'Set up owners')),
      card('Sold or no longer ours', { sub: 'Keep its history, take it out of the totals' },
        h('p.small.ink2', { style: { marginTop: 0 } }, 'Marking it as past keeps every tagged transaction and its bills; it’s just hidden from the list and the totals. Deleting removes its bills, rules and details for good (the transactions stay, untagged).'),
        h('div.row.tight',
          a.archived
            ? h('button.btn', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => { await attempt(() => api.patch(`/areas/${a.id}`, { archived: 0 })); await reload(); }) } }, 'Bring it back')
            : h('button.btn', { type: 'button', on: { click: async () => {
              if (!(await confirmBox(`Mark ${a.name} as sold or no longer yours?`, 'Its history stays, and you can bring it back any time.', 'Mark as past', { danger: false }))) return;
              await attempt(() => api.patch(`/areas/${a.id}`, { archived: 1 }), `${a.name} moved to past properties`);
              current = 'all'; setUrl(); await reload();
            } } }, 'Mark as sold or no longer ours'),
          h('button.btn.ghost.danger', { type: 'button', on: { click: () => deleteArea(a) } }, icon('trash'), 'Delete property')))];
  }

  // Accounts that belong to this property: the home's value and loan (also straight from Housing for the home), and a card
  // or checking account used only for this place (it tags its transactions here as they sync).
  const TAGS = ['checking', 'cash', 'credit_card'];
  function accountsCard(a) {
    const mine = a.accounts.filter((x) => !x.archived);
    const value = mine.filter((x) => !x.is_liability && !TAGS.includes(x.type)).reduce((s, x) => s + (x.balance || 0), 0);
    const owed = -mine.filter((x) => x.is_liability && !TAGS.includes(x.type)).reduce((s, x) => s + (x.balance || 0), 0);
    const hasValue = mine.some((x) => !x.is_liability && !TAGS.includes(x.type)), hasLoan = mine.some((x) => x.is_liability && !TAGS.includes(x.type));
    const others = accts.filter((x) => !x.archived && x.area_id !== a.id && !mine.some((m) => m.id === x.id));
    const pick = select([{ value: '', label: 'Link an account…' }, ...others.map((x) => ({ value: x.id,
      label: `${x.name} (${x.type_label})${x.area_id ? ' · now ' + (areaById(x.area_id)?.name || 'another property') : ''}` }))], '', { class: 'select sm', 'aria-label': 'Account to link' });
    const link = h('button.btn.sm', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
      const x = accts.find((y) => String(y.id) === pick.value);
      if (!x) { toast('Pick an account first.', { kind: 'warn' }); return; }
      if (x.area_id && !(await confirmBox(`Move ${x.name} here?`, `It’s linked to ${areaById(x.area_id)?.name || 'another property'} now.`, 'Move it here', { danger: false }))) return;
      let tagExisting = false;
      if (TAGS.includes(x.type)) {
        const cb = h('input', { type: 'checkbox', checked: true });
        const ok = await modal(`Link ${x.name} to ${a.name}?`, h('div.stack',
          h('p', `From now on, every new transaction in ${x.name} is tagged to ${a.name} as it syncs (a rule with text still wins). Card payments, transfers and paychecks are left out. Use this for a card or account kept just for this place.`),
          h('label.check', cb, `Also tag its ${x.tx_count ? x.tx_count.toLocaleString('en-US') + ' ' : ''}existing transactions that aren’t tagged yet`)),
        { actions: [{ label: 'Cancel', value: false }, { label: 'Link', primary: true, value: true, enter: true }] });
        if (!ok) return;
        tagExisting = cb.checked;
      }
      const r = await attempt(() => api.patch(`/accounts/${x.id}`, { area_id: a.id, tag_existing: tagExisting }));
      if (r) { toast(r.tagged ? `Linked; ${plural(r.tagged, 'transaction')} tagged to ${a.name}.` : `Linked ${x.name} to ${a.name}.`); await reload(); }
    }) } }, icon('plus'), 'Link');
    const role = (x) => (TAGS.includes(x.type) ? 'Its new transactions are tagged here' : x.is_liability ? 'Owed on this property' : x.estimated ? 'Value (estimated on Housing)' : 'Value');
    return card('Accounts', { sub: 'Its value and loans, and any card or account used only for this place' },
      hasValue || hasLoan ? h('div.row', { style: { gap: '28px', marginBottom: '12px', flexWrap: 'wrap' } },
        hasValue ? h('div', h('div.small.muted', 'Value'), h('strong', m0(value))) : null,
        hasLoan ? h('div', h('div.small.muted', 'Owed'), h('strong', m0(owed))) : null,
        hasValue && hasLoan ? h('div', h('div.small.muted', 'Equity'), h('strong', m0(value - owed)), h('span.small.muted', ` · ${value ? fmt.pct((value - owed) / value) : '—'} of the value`)) : null) : null,
      mine.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Account'), h('th', 'Type'), h('th', 'Here it’s'), h('th.num', 'Balance'), h('th'))),
        h('tbody', mine.map((x) => h('tr', h('td', h('strong', x.name)), h('td.muted', x.type_label), h('td.small.ink2', role(x), x.from_housing ? h('span.muted', ' · from Housing') : null),
          h('td.num', x.balance === null ? '—' : m0(x.balance)),
          h('td', x.from_housing ? null : iconBtn('x', `Unlink ${x.name}`, async () => {
            await attempt(() => api.patch(`/accounts/${x.id}`, { area_id: null })); await reload();
            undoToast(`Unlinked ${x.name}. Its transactions keep their tags.`, async () => { await api.patch(`/accounts/${x.id}`, { area_id: a.id }); await reload(); });
          }))))))) : h('p.muted', 'No accounts linked. Link the value and its mortgage to see the equity here, or a card used only for this place to tag its spending automatically.'),
      h('div.row.tight', { style: { marginTop: '10px', flexWrap: 'wrap' } }, pick, link));
  }

  // Rules (v1.57): text in the description, one card or account, or a whole bank; text can go with either of those.
  function rulesCard(a) {
    const rs = d.rules.filter((r) => r.area_id === a.id);
    const cards = accts.filter((x) => !x.archived && TAGS.includes(x.type));
    const banks = [...new Map(cards.filter((x) => (x.institution || '').trim()).map((x) => [x.institution.trim().replace(/\s+/g, ' ').toUpperCase(), x.institution.trim()])).values()].sort();
    const acctLabel = (x) => `${x.name}${x.type === 'checking' ? ' (checking, debit card)' : ` (${x.type_label.toLowerCase()})`}`;
    const from = select([{ value: '', label: 'Any card or account' },
      ...(cards.length ? [{ group: 'One card or account', options: cards.map((x) => ({ value: `a:${x.id}`, label: acctLabel(x) })) }] : []),
      ...(banks.length ? [{ group: 'Everything at a bank', options: banks.map((b) => ({ value: `b:${b}`, label: `All ${b} cards and checking` })) }] : [])],
    '', { class: 'select', 'aria-label': 'Card, account or bank' });
    const pat = input({ class: 'input', 'aria-label': 'Text in the description' });
    const line = select(billOptions(a), '', { class: 'select', 'aria-label': 'Bill' });
    const mode = select([{ value: 'tag', label: 'Tag them' }, { value: 'suggest', label: 'Suggest them' }], 'tag', { class: 'select', 'aria-label': 'What the rule does' });
    const old = h('input', { type: 'checkbox', checked: true });
    const oldRow = h('label.check.hidden', old, 'Also tag the ones already here that aren’t tagged yet');
    const preview = h('div.small');
    const scope = () => (from.value.startsWith('a:') ? { account_id: Number(from.value.slice(2)) } : from.value.startsWith('b:') ? { institution: from.value.slice(2) } : {});
    let pt, turn = 0;
    const show = () => {
      pat.placeholder = from.value ? 'Blank = everything there' : 'e.g. HOME DEPOT';
      const on = !!(from.value || pat.value.trim());
      oldRow.classList.toggle('hidden', !on || mode.value !== 'tag');
      clearTimeout(pt);
      const mine = ++turn;
      pt = setTimeout(async () => {
        const el = on ? await previewLine(pat.value, a, scope()) : null;
        if (mine === turn) clear(preview, el);
      }, 250);
    };
    from.addEventListener('change', show); pat.addEventListener('input', show); mode.addEventListener('change', show);
    show();
    const addBtn = h('button.btn', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
      if (!from.value && !pat.value.trim()) { toast('Pick a card or bank, or type some text.', { kind: 'warn' }); return; }
      const r = await attempt(() => api.post('/area-rules', { pattern: pat.value, ...scope(), area_id: a.id, area_line_id: line.value ? Number(line.value) : null, apply_existing: old.checked, mode: mode.value }));
      if (r) { toast(r.applied ? `Rule saved; ${plural(r.applied, 'not-yet-tagged transaction')} tagged now.` : mode.value === 'suggest' ? 'Rule saved. Matching purchases will show as suggestions.' : 'Rule saved. New ones will be tagged as they come in.'); await reload(); }
    }) } }, icon('plus'), 'Add rule');
    const where = (r) => r.account || (r.institution ? `All ${r.institution} cards and checking` : null);
    return card('Rules', { sub: 'Tag new transactions here by card, bank or description' },
      rs.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Card, account or bank'), h('th', 'Description contains'), h('th', 'Does'), h('th', 'Bill'), h('th'))),
        h('tbody', rs.map((r) => h('tr', h('td', where(r) || h('span.muted', 'Any')), h('td', r.pattern ? h('code', r.pattern) : h('span.muted', 'Anything')), h('td', r.mode === 'suggest' ? 'Suggests' : 'Tags'), h('td', r.line || h('span.muted', 'Other costs')),
          h('td', iconBtn('x', `Remove the rule for ${[r.pattern, where(r)].filter(Boolean).join(', ')}`, async () => {
            await attempt(() => api.del(`/area-rules/${r.id}`)); await reload();
            undoToast('Rule removed. What it tagged stays tagged.', async () => { await api.post('/area-rules', { pattern: r.pattern, account_id: r.account_id, institution: r.institution, area_id: r.area_id, area_line_id: r.line_id, apply_existing: false, mode: r.mode }); await reload(); });
          }))))))) : h('p.muted', 'No rules yet. Pick a card used only for this place, or type a store’s name.'),
      h('div.form-grid', { style: { marginTop: '14px' } }, field('Card, account or bank', from), field('Description contains', pat), field('What to do', mode), field('Bill', line)),
      h('div.stack.tight', { style: { marginTop: '10px' } }, preview, oldRow, h('div', addBtn)),
      h('p.small.muted', { style: { marginBottom: 0 } }, 'If several rules fit, the most exact one wins: text first, then one card, then a whole bank. Rules for a whole card or bank skip card payments, transfers between your accounts and paychecks. Changing a tag by hand always sticks.'));
  }

  // ---------------- dialogs
  async function newArea(prefill = '') {
    const name = input({ value: prefill, placeholder: 'e.g. Cabin, Lake lot, Hunting camp' });
    const tpl = select([{ value: '', label: 'Blank: I’ll add bills myself' }, ...Object.entries(TEMPLATES).map(([value, t]) => ({ value, label: t.label }))], guessTemplate(prefill), { 'aria-label': 'Start from' });
    const list = h('div.stack.tight');
    let ticks = [];
    const homeBox = h('input', { type: 'checkbox', checked: true });
    const homeRow = h('label.check.hidden', homeBox, 'This is our home (show the Housing page’s value and mortgage)');
    const drawTpl = () => {
      const t = TEMPLATES[tpl.value];
      homeRow.classList.toggle('hidden', tpl.value !== 'home');
      if (!t) { ticks = []; clear(list, h('p.small.muted', { style: { margin: 0 } }, 'Starts with no bills. You can add them on the Costs tab.')); return; }
      ticks = t.bills.map((b) => [b, h('input', { type: 'checkbox', checked: true })]);
      clear(list, h('div.row.tight', h('span.small.ink2.grow', 'Bills to start with (amounts left blank for you to fill in):'),
        h('button.btn.sm.ghost', { type: 'button', on: { click: () => ticks.forEach(([, cb]) => { cb.checked = true; }) } }, 'All'),
        h('button.btn.sm.ghost', { type: 'button', on: { click: () => ticks.forEach(([, cb]) => { cb.checked = false; }) } }, 'None')),
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))', gap: '2px 14px' } },
        ticks.map(([[bn, sched], cb]) => h('label.check.small', cb, bn, h('span.muted', ` · ${everyLabel(readSchedule(sched))}`)))));
    };
    tpl.addEventListener('change', drawTpl);
    name.addEventListener('change', () => { if (!tpl.value && guessTemplate(name.value)) { tpl.value = guessTemplate(name.value); drawTpl(); } });
    drawTpl();
    const ok = await modal('New property', h('div.stack', field('Name', name), field('Start from', tpl, 'Optional: a list of the usual bills for that kind of place'), list, homeRow),
      { wide: true, actions: [{ label: 'Cancel', value: false }, { label: 'Create', primary: true, value: true, enter: true }] });
    if (!ok || !name.value.trim()) return;
    const lines = ticks.filter(([, cb]) => cb.checked).map(([[bn, sched, md]]) => ({ name: bn, ...readSchedule(sched), amount: 0, due: md ? `${thisYear}-${md}` : null, kind: guessKind(bn) }));
    const r = await attempt(() => api.post('/areas', { name: name.value.trim(), lines }));
    if (!r) return;
    if (tpl.value === 'home' && homeBox.checked) await api.patch(`/areas/${r.id}`, { details: { is_home: true } }).catch(() => {});
    current = r.id; tab = 'costs'; editing = lines.length > 0; setUrl(); await reload();
    if (lines.length) toast(`Added ${plural(lines.length, 'bill')}. Fill in the amounts you know.`);
  }
  async function renameArea(a) {
    const name = input({ value: a.name });
    const colors = h('div.row.tight', { role: 'radiogroup', 'aria-label': 'Color' });
    let color = a.color;
    const drawColors = () => clear(colors, [1, 2, 3, 4, 5, 6, 7, 8].map((c) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(c === color), 'aria-label': `Color ${c}`,
      style: { width: '24px', height: '24px', borderRadius: '50%', background: `var(--s${c})`, border: c === color ? '3px solid var(--ink)' : '1px solid var(--border)', cursor: 'pointer' },
      on: { click: () => { color = c; drawColors(); } } })));
    drawColors();
    const ok = await modal('Edit property', h('div.stack', field('Name', name), h('div.field', h('span', 'Color'), colors)),
      { actions: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true, enter: true }] });
    if (ok && name.value.trim()) { await attempt(() => api.patch(`/areas/${a.id}`, { name: name.value.trim(), color })); await reload(); }
  }
  async function deleteArea(a) {
    const n = d.transactions.filter((t) => t.area_id === a.id).length;
    if (!(await confirmBox(`Delete ${a.name}?`, `Its bills, details and tag rules go too. Its transactions stay where they are, just no longer tagged${n ? ` (${n} this year)` : ''}. If you sold it, “Mark as sold” keeps its history instead. Recent changes can put a delete back.`, 'Delete property'))) return;
    await attempt(() => api.del(`/areas/${a.id}`), `Deleted ${a.name}`);
    current = 'all'; setUrl(); await reload();
  }
  async function removeLine(a, l, spent) {
    const n = d.transactions.filter((t) => t.area_line_id === l.id).length;
    if (n && !(await confirmBox(`Remove ${l.name}?`, `${plural(n, 'transaction')} (${m0(spent)}) stay in ${a.name} under Other costs.`, 'Remove'))) return;
    await attempt(() => api.del(`/area-lines/${l.id}`));
    await reload();
    if (!n) undoToast(`Removed ${l.name}.`, async () => { await api.post(`/areas/${a.id}/lines`, { name: l.name, every: l.every, every_n: l.every_n, amount: l.amount, due: l.due }); await reload(); });
  }
  // A cost the bank won't send: paid in cash (into the household's Cash account, made the first time) or from an account.
  async function addExpense(a) {
    const usable = accts.filter((x) => !x.archived && ['checking', 'credit_card', 'savings'].includes(x.type));
    const acct = select([{ value: 'cash', label: 'Cash' }, ...usable.map((x) => ({ value: x.id, label: x.name }))], 'cash');
    const date = h('input.input', { type: 'date', value: today });
    const desc = input({ placeholder: 'What for' });
    const amt = numInput('', { kind: 'money', placeholder: '0.00' });
    const line = select(billOptions(a), '');
    const hint = h('span.muted.small');
    const showHint = () => { hint.textContent = acct.value === 'cash' ? 'Goes into a Cash account the app keeps (made the first time), so your checking stays as the bank shows it.' : 'Only for a payment the bank won’t send; synced ones show up by themselves.'; };
    acct.addEventListener('change', showHint); showHint();
    await modal(`Add a cost to ${a.name}`, h('div.form-grid', field('Date', date), field('Amount', amt), field('What for', desc), field('Bill', line),
      h('label.field', { style: { gridColumn: '1 / -1' } }, 'Paid with', acct, hint)), { actions: [{ label: 'Cancel' }, { label: 'Add', primary: true, onClick: async () => {
      const v = parseNum(amt.value);
      if (!v || !date.value) { toast('Add a date and an amount.', 'error'); return false; }
      try {
        await api.post('/transactions', { account_id: acct.value === 'cash' ? 'cash' : Number(acct.value), date: date.value,
          description: desc.value.trim() || (a.lines.find((l) => String(l.id) === line.value)?.name || a.name),
          amount: -Math.abs(v), area_id: a.id, area_line_id: line.value ? Number(line.value) : null });
      } catch (e) { toast(e.message, 'error'); return false; }
      toast('Added'); await reload(); return true;
    } }] });
  }

  draw();
}

function suggestPattern(desc) {
  let s = (desc || '').toUpperCase().replace(/^(SQ \*|TST\* |SP |PP\*|PAYPAL \*)/, '');
  s = s.replace(/[#*]?\d[\d\-/.]*.*$/, '').replace(/\s+(CA|NY|MA|TX|FL|NJ|CT|NH|RI|WA|MI|WI|MN)$/, '').trim();
  return (s || (desc || '')).slice(0, 40).trim();
}
