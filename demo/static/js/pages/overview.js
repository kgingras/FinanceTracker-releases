import { api, categories } from '../api.js';
import { h, add, clear, fmt, card, tile, empty, thisMonth, monthNav, linkAction, iconBtn, icon, seg, modal, select, field, categoryOptions, attempt, skeleton, later, shiftMonth, todayISO } from '../ui.js';
import { lineChart, columnChart, sparkline, hbars, legend } from '../charts.js';
import { budgetLevel, budgetMeter, LEVEL_COLOR, LEVEL_LABEL } from '../budget.js';
import { project, startingBalances } from '../plan.js';
import { go, refreshStatus } from '../app.js';
import { gettingStarted } from './welcome.js';

const recall = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;
const STALE_DAYS = 45;
const isStale = (a) => !a.estimated && a.balance_date && (Date.now() - new Date(a.balance_date + 'T12:00:00')) / 864e5 > STALE_DAYS;

function greeting() {
  const hr = new Date().getHours();
  return hr >= 5 && hr < 12 ? 'Good morning' : hr >= 12 && hr < 18 ? 'Good afternoon' : 'Good evening';
}

// "October so far: $X came in, $Y went out, $Z saved (N% of income)."
function storyLine(month, isCurrent, cf) {
  const name = fmt.month(month, true).split(' ')[0];
  const rate = cf.savings_rate === null ? '' : ` (${fmt.pct(cf.savings_rate)} of income)`;
  return isCurrent
    ? `${name} so far: ${fmt.money0(cf.income)} came in, ${fmt.money0(cf.spending)} went out, ${fmt.money0(cf.saving)} saved${rate}.`
    : `In ${name}, ${fmt.money0(cf.income)} came in, ${fmt.money0(cf.spending)} went out and ${fmt.money0(cf.saving)} was saved${rate}.`;
}

// Shown at once on the first visit, while the dashboard loads (see route() in app.js).
export function skeletonView() {
  return h('div.page',
    h('div.page-head', h('div', skeleton(12, '90px'), h('div', { style: { height: '8px' } }), skeleton(26, '180px'), h('div', { style: { height: '8px' } }), skeleton(13, '360px'))),
    h('div.grid.ov-tiles', [0, 1, 2, 3].map(() => h('div.tile', skeleton(12, '40%'), skeleton(28, '60%'), skeleton(12, '75%')))),
    h('div.grid.cols-2', [0, 1].map(() => h('div.card', skeleton(14, '30%'), h('div', { style: { height: '14px' } }), skeleton(200)))));
}

export async function render(root, params) {
  const month = params.month || thisMonth();
  // All asked for at once. The numbers show as soon as they're here; the rest fills in as it comes.
  const askChecks = () => api.get(`/dashboard?part=checks&month=${month}`);
  let checks = askChecks();
  const recurring = api.get('/recurring').catch(() => null);
  checks.catch(() => { /* its card says so */ });
  const setupAsked = api.get('/setup').catch(() => null);
  const d = await api.get(`/dashboard?part=core&month=${month}`);
  const isCurrent = month === thisMonth();
  const nav = monthNav(month, '/');
  // Getting started (welcome.js) until every step is done or it's hidden.
  const gsBox = h('div', { hidden: true });
  const gsReady = setupAsked.then((setup) => {
    const stepsLeft = setup ? ['names', 'banks', 'accounts', 'backup'].some((k) => !setup.steps[k]) : false;
    if (setup && !setup.checklist_hidden && stepsLeft) { gsBox.hidden = false; add(gsBox, gettingStarted(setup, { onHide: () => gsBox.remove() })); }
  });

  if (!d.has_data) {
    await gsReady;
    add(root, h('div.page-head', h('div', h('div.eyebrow', greeting()), h('h1', 'Overview')), nav), gsBox,
      card('Three ways to bring in your accounts', {},
        h('div.grid.cols-3',
          h('div.tile', h('div.label', '1 · Auto-sync'), h('strong', 'Connect SimpleFIN'), h('p.small.ink2', 'Read-only daily sync for most US banks, card companies and many 401(k)s.'), h('button.btn', { on: { click: () => go('/settings?show=banks') } }, 'Set up')),
          h('div.tile', h('div.label', '2 · Statements'), h('strong', 'Import CSV, OFX or PDF'), h('p.small.ink2', 'Bring in history from downloaded statements, years back if you like.'), h('button.btn', { on: { click: () => go('/import') } }, 'Import')),
          h('div.tile', h('div.label', '3 · Manual'), h('strong', 'Add balances by hand'), h('p.small.ink2', 'For accounts that won’t sync, like a pension, whole life cash value or a house.'), h('button.btn', { on: { click: () => go('/accounts') } }, 'Add account'))),
        h('p.small.muted', { style: { marginTop: '14px' } }, 'Your data stays on this computer. Turn on backup (Settings › Backup & sync) to keep an encrypted copy in Google Drive or OneDrive.')));
    return;
  }

  const cf = d.cashflow;
  const caughtUp = h('span');
  const needs = later(async () => {
    const asked = checks || askChecks(); // Try again asks again
    checks = null;
    const [c, rec] = await Promise.all([asked, recurring]);
    const el = needsYou({ ...d, ...c }, rec, month);
    if (!el) add(caughtUp, h('span.caught-up', icon('check'), 'All caught up'));
    return el;
  }, { title: 'Needs you' });
  const recapBox = h('div'), milestoneBox = h('div'); // filled in after the page shows (see extras below)
  add(root, h('div.page-head',
    h('div', h('div.eyebrow', greeting(), caughtUp), h('h1', 'Overview'), h('div.sub.story', storyLine(month, isCurrent, cf))),
    nav), gsBox, recapBox);

  // ---- tiles: net worth leads; the month's income, spending and saving beside it. Every tile opens its page.
  const nw = d.net_worth;
  const hist = d.history || [];
  const eq = d.equity;
  const monthEnd = `${month}-31`;
  add(root, h('div.grid.ov-tiles',
    tile({
      label: 'Net worth', value: fmt.money0(nw.total), num: nw.total, format: fmt.money0, hero: true, href: '/accounts', cls: '.nw-tile',
      delta: nw.change_30d !== null ? `${fmt.signed(nw.change_30d)} in the last 30 days` : null,
      deltaDir: nw.change_30d > 0 ? 'up' : nw.change_30d < 0 ? 'down' : '',
      sub: eq && eq.include_in_net_worth ? `${fmt.money0(nw.total + eq.counted)} with vested equity` : (eq ? `+ ${fmt.compact(eq.vested_value)} vested equity (not counted)` : null),
      spark: sparkline(hist.slice(-12).map((p) => p.net), 'var(--s1)', 40),
    }),
    tile({ label: `Income · ${fmt.month(month)}`, value: fmt.money0(cf.income), num: cf.income, format: fmt.money0,
      href: `/transactions?kind=income&start=${month}-01&end=${monthEnd}`,
      sub: d.income && d.income.normal_monthly
        ? `Normal month ${fmt.money0(d.income.normal_monthly)}` + (d.income.extra_total ? ` · extra payday +${fmt.money0(d.income.extra_total)}` : '')
        : (cf.payroll ? `Includes ${fmt.money0(cf.payroll)} 401(k) from paychecks` : 'Money in this month') }),
    tile({ label: `Spending · ${fmt.month(month)}`, value: fmt.money0(cf.spending), num: cf.spending, format: fmt.money0, href: '/spending',
      extra: cf.budget_total ? budgetMeter(cf.budget_spending ?? cf.spending, cf.budget_total, 'Spending vs budgets', { slim: true }) : null,
      sub: d.pace && d.pace.day >= 3 ? `On pace for ${fmt.money0(d.pace.projected)} · usually ${fmt.money0(d.pace.usual_month)}`
        : cf.budget_total ? `${fmt.pct((cf.budget_spending ?? cf.spending) / cf.budget_total)} of ${fmt.money0(cf.budget_total)} budgeted` : 'No budget set' }),
    tile({ label: `Saved · ${fmt.month(month)}`, value: fmt.money0(cf.saving), num: cf.saving, format: fmt.money0, href: '/budgets',
      sub: cf.savings_rate === null ? 'Into savings, investments and 401(k)' : `${fmt.pct(cf.savings_rate)} of income · ${fmt.signed(cf.left_over)} left over`,
      spark: sparkline(d.cash_series.filter((s) => s.savings_rate !== null).map((s) => s.savings_rate), 'var(--s3)') }),
  ));

  add(root, milestoneBox);
  add(root, needs);

  // ---- this month: cash flow + spending by category
  const cfChart = h('div');
  const series = d.cash_series;
  const anyCash = series.some((s) => s.income || s.spending || s.saving);
  const cfCard = card('Cash flow', { sub: 'By month · moves between your accounts left out' },
    anyCash ? legend([{ name: 'Income', color: 'var(--s1)' }, { name: 'Spending', color: 'var(--s2)' }, { name: 'Saved', color: 'var(--s3)' }]) : null,
    anyCash ? cfChart : empty('No transactions yet.'),
    anyCash ? h('div.small.muted', { style: { marginTop: '6px' } }, 'Click a month to see it here.') : null);
  if (anyCash) {
    columnChart(cfChart, {
      categories: series.map((s) => s.month), labelFormat: (m) => fmt.month(m), titleFormat: (m) => fmt.month(m, true),
      series: [{ name: 'Income', color: 'var(--s1)', values: series.map((s) => s.income) }, { name: 'Spending', color: 'var(--s2)', values: series.map((s) => s.spending) },
        { name: 'Saved', color: 'var(--s3)', values: series.map((s) => s.saving) }],
      extraRows: (i) => [{ name: 'left over', value: fmt.signed(series[i].income - series[i].spending - series[i].saving) }],
      onClick: (m) => go(m === thisMonth() ? '/' : '/?month=' + m), ariaLabel: 'Monthly income and spending', trimLeadingEmpty: true,
    });
  }
  add(root, h('div.grid.cols-2', cfCard, categoryCard(d, month)));

  // ---- net worth + accounts
  add(root, h('div.grid.span-main', netWorthCard(hist), accountsCard(d.accounts)));

  // ---- the detail: income and savings rate
  add(root, h('div.grid.cols-2', d.income ? incomeCard(d.income, cf, month, isCurrent) : null, savingsRateCard(d.cash_series)));

  // ---- recent transactions + emergency fund
  add(root, h('div.grid.span-main', recentCard(d), h('div.stack', emergencyCard(d.emergency), isCurrent ? later(async () => { const rec = await recurring; return rec ? upcomingCard(rec) : null; }, { title: 'Coming up' }) : null)));

  extras(d, month, isCurrent, recapBox, milestoneBox); // not awaited: the page shows first
}

// ------------------------------------------------------------ monthly recap and milestones
// Both remember what was shown in the "ui" setting, so the two computers agree.
async function extras(d, month, isCurrent, recapBox, milestoneBox) {
  let ui;
  try { ui = await api.get('/settings/ui'); } catch { return; }
  let last = JSON.stringify(ui);
  const save = () => { // only when something changed, so a visit doesn't count as an edit for the sync
    const now = JSON.stringify(ui);
    if (now === last) return;
    last = now;
    api.put('/settings/ui', ui).catch(() => { /* try again next time */ });
  };
  // The first visit in a new month: last month in review, until dismissed.
  if (isCurrent) {
    const prev = shiftMonth(month, -1);
    const had = d.cash_series.some((s) => s.month === prev && (s.income || s.spending));
    if (had && ui.recap_seen !== prev) {
      try {
        const [pd, pb] = await Promise.all([api.get('/dashboard?part=core&month=' + prev), api.get('/budgets?month=' + prev)]);
        const done = () => { ui.recap_seen = prev; save(); recapBox.replaceChildren(); };
        clear(recapBox, recapCard(prev, pd, pb, d.history || [], done));
      } catch { /* no recap this time */ }
    }
  }
  const m = await milestone(d, ui, save);
  if (m) {
    clear(milestoneBox, h('div.callout.good.milestone', { role: 'status' }, h('div.row', icon('sparkle'), h('span.grow', h('strong', m.text), m.sub ? ` ${m.sub}` : ''),
      h('button.btn.sm.ghost', { on: { click: () => milestoneBox.replaceChildren() } }, 'Nice'))));
  }
}

function recapCard(prev, pd, pb, history, dismiss) {
  const name = fmt.month(prev, true).split(' ')[0];
  const cf = pd.cashflow;
  const lines = [];
  // income vs a normal month
  const normal = pd.income && pd.income.normal_monthly;
  lines.push([icon('wallet'), h('span', h('strong', `${fmt.money0(cf.income)} came in`),
    normal ? `, ${cf.income >= normal ? 'above' : 'below'} a normal month of ${fmt.money0(normal)}.` : '.')]);
  // spending vs the average of the complete months before, with the category that rose most and fell most
  const before = pd.cash_series.filter((s) => s.complete && s.month < prev);
  const avg = before.length ? before.reduce((a, s) => a + s.spending, 0) / before.length : null;
  const moves = (pb.rows || []).filter((r) => r.avg3 > 0).map((r) => ({ name: r.name, diff: r.spent - r.avg3 }));
  const up = moves.filter((x) => x.diff > 0).sort((a, b) => b.diff - a.diff)[0];
  const down = moves.filter((x) => x.diff < 0).sort((a, b) => a.diff - b.diff)[0];
  lines.push([icon('receipt'), h('span', h('strong', `${fmt.money0(cf.spending)} went out`),
    avg ? (Math.abs(cf.spending - avg) / avg < 0.02 ? ', about your average.' : `, ${fmt.pct(Math.abs(cf.spending - avg) / avg)} ${cf.spending >= avg ? 'more' : 'less'} than your average.`) : '.',
    up ? ` ${up.name} up ${fmt.money0(up.diff)}` : '', up && down ? ',' : '', down ? ` ${down.name} down ${fmt.money0(-down.diff)}.` : (up ? '.' : ''))]);
  lines.push([icon('piggy'), h('span', h('strong', `${fmt.money0(cf.saving)} saved`), cf.savings_rate !== null ? `, ${fmt.pct(cf.savings_rate)} of income.` : '.')]);
  // net worth over the month, from the month-end history points
  const end = (ym) => { const [y, mo] = ym.split('-').map(Number); return new Date(y, mo, 0).toISOString().slice(0, 10); };
  const at = (iso) => { const p = history.filter((x) => x.date <= iso); return p.length ? p[p.length - 1].net : null; };
  const a = at(end(shiftMonth(prev, -1))), b = at(end(prev));
  if (a !== null && b !== null) lines.push([icon('trend'), h('span', 'Net worth ', h('strong', fmt.signed(b - a)), ' over the month.')]);
  // budgets: how many held, by level
  const budgeted = (pb.rows || []).filter((r) => r.budget);
  if (budgeted.length) {
    const counts = { under: 0, near: 0, hit: 0, over: 0 };
    for (const r of budgeted) counts[budgetLevel(r.spent, r.budget)] += 1;
    const held = budgeted.length - counts.over;
    lines.push([icon('pie'), h('span', h('strong', `Budgets: ${held} held, ${counts.over} over`), ' ',
      h('span.recap-dots', Object.entries(counts).filter(([, n]) => n).map(([lv, n]) => h('span.recap-dot', h('span.status-dot', { style: { background: LEVEL_COLOR[lv] } }), `${n} ${LEVEL_LABEL[lv]}`))))]);
  }
  return h('section.card.recap',
    h('div.card-head', h('h2', `${name} in review`), h('span.sub', 'Last month at a glance'),
      h('div.actions', iconBtn('x', 'Dismiss the review', dismiss))),
    h('div.recap-lines', lines.map((l) => h('div.recap-line', ...l))),
    h('div.row', { style: { marginTop: '12px' } }, h('button.btn.sm', { on: { click: () => { dismiss(); go('/?month=' + prev); } } }, 'See the month', icon('chevron-right'))));
}

// Small, rare and true: the first time something good becomes true, one line says so (and never again).
// On the very first run, whatever is already true is remembered quietly.
async function milestone(d, ui, save) {
  const seen = new Set(ui.milestones || []);
  const firstRun = !ui.milestones;
  const hits = [];
  // the retirement projection moves from "short" to "on track"
  try {
    const [plan, kids] = await Promise.all([api.get('/settings/plan'), api.get('/kids/retirement')]);
    if (plan.people && plan.people.length) {
      const onTrack = !!project(plan, startingBalances(plan, d.accounts), kids).fi;
      if (ui.ret_on_track === false && onTrack) hits.push({ key: `ret:${thisMonth()}`, text: 'Your retirement plan is on track now.', sub: 'The projection reaches your target before you retire.' });
      ui.ret_on_track = onTrack;
    }
  } catch { /* no plan yet */ }
  // a goal becomes fully funded
  try {
    for (const g of await api.get('/goals')) {
      if (!g.done && g.target > 0 && g.saved >= g.target) hits.push({ key: `goal:${g.id}`, text: `“${g.name}” is fully funded.` });
    }
  } catch { /* ignore */ }
  // the emergency fund reaches a target
  const ef = d.emergency;
  for (const t of ef.targets || []) {
    if (ef.months_covered !== null && ef.months_covered >= t.months) hits.push({ key: `ef:${t.months}`, text: `The emergency fund covers ${t.months} months now.` });
  }
  // net worth passes a round step ($50K steps under $200K, then $100K)
  const nw = d.net_worth.total, stepSize = nw < 200000 ? 50000 : 100000;
  if (nw >= stepSize) { const t = Math.floor(nw / stepSize) * stepSize; hits.push({ key: `nw:${t}`, text: `Net worth passed ${fmt.money0(t)}.` }); }
  // Clean up reaches zero
  const todo = (d.uncategorized || 0) + (d.review || 0);
  if (ui.cleanup_was > 0 && todo === 0) hits.push({ key: `cleanup:${thisMonth()}`, text: 'Everything is sorted.', sub: 'Clean up has nothing left to look at.' });
  ui.cleanup_was = todo;
  const fresh = hits.filter((x) => !seen.has(x.key));
  ui.milestones = [...seen, ...fresh.map((x) => x.key)].slice(-200);
  save();
  return firstRun ? null : fresh[0] || null;
}

// ------------------------------------------------------------ "Needs you": everything that wants a decision, in one place
function needsYou(d, rec, month) {
  const rows = [];
  const row = (ic, tone, text, label, onClick, extra) => h('div.need-row',
    h('span.need-icon.' + tone, icon(ic)), h('div.need-text', text), extra || null,
    h('button.btn.sm', { type: 'button', on: { click: onClick } }, label, icon('chevron-right')));
  const range = `start=${month}-01&end=${month}-31`;
  if (d.uncategorized) {
    rows.push(row('list', 'warn', [h('strong', plural(d.uncategorized, 'transaction')), ` need${d.uncategorized === 1 ? 's' : ''} a category.`], 'Sort them', () => go('/cleanup')));
  }
  if (d.review) {
    rows.push(row('repeat', 'warn', [h('strong', plural(d.review, 'transfer')), ' to check: the other side isn’t in the app, so it can’t tell saving from spending.'], 'Review', () => go('/transactions?review=1')));
  }
  for (const tr of d.trip_reviews || []) { // Properties v1.46: charges from a recent trip to accept or skip
    rows.push(row('flag', 'warn', [h('strong', plural(tr.count, 'charge')), ` from your ${tr.area} trip to check.`], 'Review',
      () => go(`/properties?a=${tr.area_id}&t=transactions`)));
  }
  const a = d.alerts;
  for (const c of (a && a.categories) || []) {
    rows.push(row('alert', 'warn', [h('strong', c.name), c.avg > 0 ? ` is ${fmt.money0(c.over)} above usual: ${fmt.money0(c.spent)} vs about ${fmt.money0(c.avg)} a month.`
      : `: ${fmt.money0(c.spent)}, where there’s usually nothing.`], 'See them', () => go(`/transactions?category_id=${c.category_id ?? 'none'}&${range}`)));
  }
  const p = d.pace;
  if (p && p.flag) {
    rows.push(row('trend', 'warn', [h('strong', 'Spending is running high'), `: on pace for ${fmt.money0(p.projected)} this month, ${fmt.money0(p.over)} more than usual `
      + `(${fmt.money0(p.spent)} by day ${p.day}; usually ${fmt.money0(p.usual_by_now)}).`], 'Spending', () => go('/spending')));
  }
  for (const x of d.doubles || []) {
    const short = (iso) => fmt.date(iso, { month: 'short', day: 'numeric' });
    const el = row('alert', 'warn', [h('strong', x.name), ` charged ${fmt.money(x.amount)} twice on ${x.account} (${short(x.dates[0])} and ${short(x.dates[1])}). A double charge?`],
      'See them', () => go(`/transactions?q=${encodeURIComponent(x.search)}&start=${x.dates[0]}&end=${x.dates[1]}`),
      h('button.btn.sm.ghost', { type: 'button', on: { click: async () => { el.remove(); await attempt(() => api.post('/insights/doubles/dismiss', { key: x.key })); } } }, 'Not a double'));
    rows.push(el);
  }
  const idle = d.idle;
  if (idle && idle.total > 0 && recall('ft-idle-hidden', '') !== month) {
    const sm = idle.checking.safe;
    const parts = [idle.checking.idle ? (sm ? `${fmt.money0(idle.checking.idle)} in checking is safe to move (it keeps your ${fmt.money0(sm.cushion)} cushion through ${fmt.date(sm.until, { month: 'short', day: 'numeric' })})`
      : `${fmt.money0(idle.checking.idle)} in checking past ${idle.checking.buffer_months === 1.5 ? '1½' : idle.checking.buffer_months} months of spending`) : null,
      idle.fund_surplus ? `${fmt.money0(idle.fund_surplus)} in the emergency fund past its target and goals` : null].filter(Boolean);
    const el = row('piggy', 'good', [h('strong', `${fmt.money0(idle.total)} could be working harder`), `: ${parts.join(', and ')}.`],
      idle.checking.idle && sm ? 'Month ahead' : 'Where it could go', () => go(idle.checking.idle && sm ? '/budgets?t=ahead' : '/whatif?idle=1'),
      iconBtn('x', 'Hide until next month', () => { store('ft-idle-hidden', month); el.remove(); }));
    rows.push(el);
  }
  for (const r of (a && a.price_rises) || []) {
    rows.push(row('trend', 'warn', [h('strong', r.name), ` went up ${fmt.pct(r.rise.pct)}: ${fmt.money(r.rise.from)} → ${fmt.money(r.rise.to)} on ${fmt.date(r.rise.date, { month: 'short', day: 'numeric' })}.`],
      'Subscriptions', () => go('/subscriptions')));
  }
  for (const s of (d.accounts || []).filter((x) => x.sf_stalled)) {
    rows.push(row('sync', 'warn', [h('strong', s.name), ` isn’t updating from SimpleFIN (last balance ${fmt.ago(s.sf_date)}). Reconnect it at SimpleFIN, or type the balance in for now.`],
      'Fix', () => go('/accounts?id=' + s.id)));
  }
  for (const r of d.rmd || []) { // In retirement (v1.55): from October, or a first one put off to April 1
    rows.push(row('clock', 'warn', [h('strong', `${r.name} still has to take ${fmt.money0(r.left)}`), ` out of retirement accounts for ${r.for_year} (the required withdrawal), by ${fmt.date(r.deadline, { month: 'long', day: 'numeric' })}`
      + `${r.first_year && r.deadline.slice(0, 4) !== String(r.for_year) ? ' at the latest, since it’s the first one' : ''}.`], 'In retirement', () => go('/retired')));
  }
  const stale = (d.accounts || []).filter((x) => isStale(x) && !x.sf_stalled);
  if (stale.length === 1) {
    rows.push(row('clock', 'muted', [h('strong', stale[0].name), ` balance was last updated ${fmt.ago(stale[0].balance_date)}.`], 'Update', () => go('/accounts?id=' + stale[0].id)));
  } else if (stale.length > 1) {
    rows.push(row('clock', 'muted', [h('strong', `${stale.length} balances`), ` haven’t been updated in ${STALE_DAYS}+ days (${stale.map((x) => x.name).join(', ')}).`], 'Update', () => go('/accounts')));
  }
  // The app looking after itself: the morning bank sync, the daily backup, the IRS limits (v1.52).
  const au = d.auto_sync;
  if (au && au.connected && au.problem) {
    rows.push(row('sync', 'warn', [au.problem], 'Bank sync', () => go('/settings?show=banks')));
  } else if (au && au.connected && !au.on && !au.chosen && recall('ft-autosync-hidden', '') !== '1') {
    const el = row('sync', 'muted', [h('strong', 'Banks sync only when you click.'), ' This computer can do it every morning at 6.'], 'Turn it on', async () => {
      const r = await attempt(() => api.put('/simplefin/auto', { on: true }), 'Banks will sync by themselves each morning');
      if (r) el.remove();
    }, iconBtn('x', 'No thanks', () => { store('ft-autosync-hidden', '1'); el.remove(); }));
    rows.push(el);
  }
  const bk = d.backup;
  if (bk && bk.old) {
    rows.push(row('alert', 'bad', [h('strong', bk.last ? `The last daily backup is from ${fmt.date(bk.last)}.` : 'There’s no daily backup yet.'), bk.error ? ` The app couldn’t make one: ${bk.error}` : ' The app makes one each day while it’s running.'],
      'Backups', () => go('/settings?show=backups')));
  }
  if (d.limits && d.limits.outdated) {
    rows.push(row('clock', 'warn', [h('strong', `401(k), IRA and HSA limits are still ${d.limits.year}’s.`), ' A newer version of the app should have this year’s.'], 'Updates', () => go('/settings?show=update')));
  }
  const cancel = rec && rec.items ? rec.items.filter((r) => r.mark === 'cancel') : [];
  if (cancel.length) {
    rows.push(row('x', 'bad', [h('strong', `${plural(cancel.length, 'subscription')} marked to cancel`), ` still charging ${fmt.money0(cancel.reduce((s, r) => s + r.monthly, 0))} a month.`],
      'See them', () => go('/subscriptions')));
  }
  if (!rows.length) return null;
  return card('Needs you', { sub: plural(rows.length, 'thing'), actions: iconBtn('gear', 'When alerts appear', () => go('/settings?show=insights')) },
    h('div.need-list', rows));
}

// ------------------------------------------------------------ cards
function categoryCard(d, month) {
  const cats = d.categories.slice(0, 10);
  // Categories with a budget use the Budgets page's four colors; the tick marks the budget.
  const items = cats.map((c) => ({ name: c.name, value: c.spent, marker: c.budget || null, id: c.id,
    color: c.budget ? LEVEL_COLOR[budgetLevel(c.spent, c.budget)] : 'var(--s1)', level: c.budget ? budgetLevel(c.spent, c.budget) : null }));
  return card('Spending by category', { sub: fmt.month(month, true) + (d.categories.length > 10 ? ' · top 10' : ''), actions: linkAction('Spending', () => go('/spending')) },
    cats.length ? hbars(items, { budgetColors: true, onClick: (c) => go(`/transactions?category_id=${c.id ?? 'none'}&start=${month}-01&end=${month}-31`) })
      : empty('Nothing spent this month yet.'),
    cats.some((c) => c.budget) ? h('div.small.muted', { style: { marginTop: '10px' } }, 'Bars with a budget use the budget colors (yellow, orange near, green hit, red over); the tick marks the budget.') : null);
}

function netWorthCard(hist) {
  const chart = h('div');
  const sub = h('span.sub');
  let range = recall('ft-nw-range', '1y');
  const draw = () => {
    const cut = range === 'all' ? null : new Date(Date.now() - (range === '6m' ? 182 : 365) * 864e5).toISOString().slice(0, 10);
    const pts = hist.filter((p) => !cut || p.date >= cut);
    sub.textContent = pts.length ? `${fmt.date(pts[0].date, { month: 'short', year: 'numeric' })} – today` : '';
    if (pts.length > 1) {
      lineChart(chart, {
        series: [{ name: 'Net worth', color: 'var(--s1)', area: true, points: pts.map((p) => ({ x: new Date(p.date + 'T12:00:00'), y: p.net })) }],
        height: 280, endLabel: 'Net worth', ariaLabel: 'Net worth over time',
        titleFormat: (x) => fmt.date(x.toISOString().slice(0, 10), { month: 'long', year: 'numeric' }),
      });
    }
  };
  const rangeSeg = seg([{ value: '6m', label: '6M' }, { value: '1y', label: '1Y' }, { value: 'all', label: 'All' }], range, (v) => { range = v; store('ft-nw-range', v); draw(); });
  rangeSeg.classList.add('mini');
  const c = h('section.card', h('div.card-head', h('h2', 'Net worth'), sub, h('div.actions', hist.length > 1 ? rangeSeg : null)),
    hist.length > 1 ? chart : empty('Net worth history builds up as balances are recorded. Import statements with balances or sync to fill it in.'));
  draw();
  return c;
}

function accountsCard(accounts) {
  const groups = new Map();
  for (const a of accounts) {
    if (!groups.has(a.type_label)) groups.set(a.type_label, []);
    groups.get(a.type_label).push(a);
  }
  const list = h('div.list-acct');
  for (const [label, accts] of groups) {
    const total = accts.reduce((s, a) => s + (a.balance || 0), 0);
    const latest = accts.filter((a) => !a.estimated && a.balance_date).map((a) => a.balance_date).sort().pop();
    list.appendChild(h('div.grp', h('span', label), latest ? h('span.grp-age', `updated ${fmt.ago(latest)}`) : null, h('span.spacer'), h('span.num', fmt.money0(total))));
    for (const a of accts) {
      list.appendChild(h('a.item', { href: `#/accounts?id=${a.id}` },
        h('span.name', a.name),
        isStale(a) ? h('span.chip.warn', fmt.ago(a.balance_date)) : null,
        h('span.num', a.balance === null ? '—' : fmt.money0(a.balance))));
    }
  }
  return card('Accounts', { actions: linkAction('Accounts', () => go('/accounts')) }, list);
}

// "2 paydays × your paychecks" when every employer has the same typical month, else each one spelled out.
function paydaysPhrase(inc) {
  const emps = (inc.employers || []).filter((e) => e.kind !== 'benefit');
  const counts = [...new Set(emps.map((e) => e.typical))];
  if (counts.length === 1) return `${counts[0]} payday${counts[0] === 1 ? '' : 's'} × your paycheck${emps.length === 1 ? '' : 's'}`;
  return emps.map((e) => `${e.typical} × ${e.name}`).join(' + ');
}

function incomeCard(inc, cf, month, isCurrent) {
  const m = inc.month;
  if (!inc.normal_monthly) {
    // No normal month yet: a nudge instead of a table of zeros.
    return card('Income', { sub: fmt.month(month, true) },
      h('div.row', { style: { alignItems: 'flex-start', flexWrap: 'nowrap' } }, h('span.need-icon.muted', icon('wallet')),
        h('div', h('div', h('strong', `${fmt.money0(m.total)} came in`), isCurrent ? ' so far.' : '.'),
          h('div.small.ink2', { style: { margin: '2px 0 10px' } }, 'Put your paychecks in the Paycheck category (or Social Security and pension deposits in theirs) to see a normal month: what a typical month brings in.'),
          h('button.btn.sm', { on: { click: () => go('/cleanup') } }, 'Find them in Clean up', icon('chevron-right')))));
  }
  const pays = (inc.employers || []).filter((e) => e.kind !== 'benefit'), benefits = (inc.employers || []).filter((e) => e.kind === 'benefit');
  const hasPay = pays.length > 0;
  const row = (name, value, note) => h('tr', h('td', name, note ? h('span.small.muted', ' ' + note) : null), h('td.num', fmt.money0(value)));
  const table = h('table.t.compact', h('tbody',
    hasPay || m.paychecks ? row('Paychecks', m.paychecks, `(${m.paydays} payday${m.paydays === 1 ? '' : 's'}${isCurrent ? ' so far' : ''})`) : null,
    (m.benefits || []).map((o) => row(o.name, o.amount)),
    m.other.map((o) => row(o.name, o.amount)),
    m.payroll ? row('401(k) from paychecks', m.payroll, cf.payroll_estimated ? '(estimated)' : null) : null,
    h('tr.total', h('td', h('strong', 'Total')), h('td.num', h('strong', fmt.money0(m.total))))));
  const emps = pays;
  const phrase = paydaysPhrase(inc);
  const benefitsLine = benefits.length ? `${hasPay ? 'Plus' : 'Every month:'} ${benefits.map((e) => `${fmt.money0(e.usual)} ${e.name}`).join(' + ')}.` : null;
  const how = !hasPay ? null : !phrase ? `Your usual paychecks (${inc.schedule}).`
    : `${phrase[0].toUpperCase()}${phrase.slice(1)}: ${emps.map((e) => `${fmt.money0(e.usual)} ${e.name} (${e.schedule})`).join(' + ')}.`
      + (emps.some((e) => e.per_year === 26 || e.per_year === 52) ? ' A few months a year have an extra payday; it shows separately.' : '');
  const extras = inc.extra_paydays || [];
  const normal = h('div', { style: { marginBottom: '10px' } },
    h('div.small.ink2', benefits.length ? 'Normal month' : 'Normal month from paychecks'),
    h('div.big-num', fmt.money0(inc.normal_monthly)),
    how ? h('div.small.muted', how) : null,
    benefitsLine ? h('div.small.muted', benefitsLine) : null,
    emps.filter((e) => e.after_limit).map((e) => h('div.small', { style: { marginTop: '4px' } },
      `${e.name} paychecks have been ${fmt.money0(e.after_limit.paycheck)} since the 401(k) limit was reached on ${fmt.date(e.after_limit.since)}, with nothing taken out. The normal month uses the ${fmt.money0(e.usual)} paycheck from before; it comes back in January.`)),
    extras.length ? h('div.small', { style: { marginTop: '4px' } }, h('span.chip.good', `extra payday +${fmt.money0(inc.extra_total)}`),
      ` ${fmt.month(month, true)} has ${extras.map((x) => `${x.paydays === 1 ? 'an extra' : x.paydays + ' extra'} ${x.name} paycheck${x.paydays === 1 ? '' : 's'}`).join(' and ')} on top of the normal month.`) : null);
  return card('Income', { sub: fmt.month(month, true) }, normal, h('div.table-wrap', table),
    h('p.small.muted', { style: { margin: '8px 0 0' } }, benefits.length ? 'Paychecks and regular monthly benefits count toward a normal month. Withdrawals from savings, gifts and one-off income are listed but kept out of it.'
      : 'Only paychecks (and regular monthly benefits, like Social Security or a pension) count toward a normal month. FSA reimbursements, gifts and bonuses are listed but kept out of it.'));
}

function savingsRateCard(series) {
  const pts = series.filter((s) => s.savings_rate !== null);
  if (pts.length < 2) return card('Savings rate', {}, empty('The trend shows once there are two months with income.'));
  const full = pts.filter((s) => s.complete); // the average leaves out this month and partly covered months
  const income = full.reduce((a, s) => a + s.income, 0), saved = full.reduce((a, s) => a + s.saving, 0);
  const avg = income > 0 ? saved / income : null;
  const avgName = `${full.length}-month average`;
  const x = (m) => new Date(m + '-15T12:00:00');
  const chart = h('div');
  lineChart(chart, {
    series: [
      { name: 'Savings rate', color: 'var(--s3)', points: pts.map((s) => ({ x: x(s.month), y: s.savings_rate })) },
      ...(avg === null ? [] : [{ name: avgName, color: 'var(--muted)', dash: true, width: 1.5, points: [{ x: x(pts[0].month), y: avg }, { x: x(pts[pts.length - 1].month), y: avg }] }]),
    ],
    height: 220, zero: true, yFormat: (v) => fmt.pct(v), valueFormat: (v) => fmt.pct(v, 1), ariaLabel: 'Savings rate by month',
    titleFormat: (dt) => { const m = dt.toISOString().slice(0, 7); return fmt.month(m, true) + (m === thisMonth() ? ' (so far)' : ''); },
  });
  return card('Savings rate', { sub: `Share of income saved${avg === null ? '' : ` · ${fmt.pct(avg)} over ${full.length} complete month${full.length === 1 ? '' : 's'}`}` },
    legend([{ name: 'Savings rate', color: 'var(--s3)', kind: 'line' }, ...(avg === null ? [] : [{ name: avgName, color: 'var(--muted)', kind: 'line', dash: true }])]), chart);
}

function recentCard(d) {
  const head = h('div.row.tight',
    d.uncategorized ? h('button.chip.warn.chip-btn', { type: 'button', on: { click: () => go('/cleanup') } }, `${d.uncategorized} need a category`) : null,
    linkAction('All transactions', () => go('/transactions')));
  const body = d.recent.length ? h('div.table-wrap', h('table.t.compact', h('tbody', d.recent.map((t) => {
    const catCell = h('td.small.ink2.cat-cell');
    const drawCat = () => clear(catCell, t.category ? t.category
      : h('button.chip.add-cat', { type: 'button', on: { click: () => pickCategory(t, drawCat) } }, icon('plus'), 'Add category'));
    drawCat();
    return h('tr',
      h('td.muted.small.nowrap', fmt.date(t.date, { month: 'short', day: 'numeric' })),
      h('td.desc', t.description, t.pending ? h('span.chip', { style: { marginLeft: '6px' } }, 'pending') : null),
      catCell,
      h('td.num' + (t.amount > 0 ? '.pos' : ''), fmt.money(t.amount)));
  })))) : empty('No transactions yet.');
  return card('Recent transactions', { actions: head }, body);
}

// A small dialog to give one transaction a category, right from Overview.
async function pickCategory(t, done) {
  const cats = await categories();
  const sel = select(categoryOptions(cats, { none: 'Pick a category…' }), '');
  const ok = await modal('Add a category', h('div.stack', h('div.small.ink2', `${t.description} · ${fmt.date(t.date)} · ${fmt.money(t.amount)}`), field('Category', sel)),
    { actions: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true, enter: true }] });
  if (!ok || !sel.value) return;
  await attempt(() => api.patch(`/transactions/${t.id}`, { category_id: Number(sel.value) }), 'Category saved');
  t.category = sel.selectedOptions[0].textContent;
  done();
  refreshStatus();
}

// Recurring charges due in the next two weeks, from each one's schedule (Subscriptions page).
const SOON_DAYS = 14;
function upcomingCard(rec) {
  const today = todayISO();
  const end = new Date(new Date(today + 'T12:00:00').getTime() + SOON_DAYS * 864e5).toISOString().slice(0, 10);
  const items = (rec.items || []).filter((r) => r.next >= today && r.next <= end).sort((a, b) => a.next.localeCompare(b.next));
  const total = items.reduce((s, r) => s + r.amount, 0);
  return card('Coming up', { sub: items.length ? `${fmt.money0(total)} in the next ${SOON_DAYS} days` : `Next ${SOON_DAYS} days`, actions: linkAction('Subscriptions', () => go('/subscriptions')) },
    items.length ? h('div.table-wrap', h('table.t.compact', h('tbody', items.map((r) => h('tr',
      h('td.muted.small.nowrap', fmt.date(r.next, { weekday: 'short', month: 'short', day: 'numeric' })),
      h('td', r.name, r.mark === 'cancel' ? h('span.chip.bad', { style: { marginLeft: '6px' } }, 'to cancel') : null),
      h('td.num', fmt.money(r.amount)))))))
      : empty('No recurring charges due in the next two weeks.'));
}

function emergencyCard(ef) {
  const months = ef.months_covered;
  const targets = ef.targets.length ? ef.targets.map((x) => x.months) : [3, 6];
  const goal = Math.max(...targets);
  const max = Math.max(goal, months || 0, 1) * 1.1;
  // The same coverage bar as the Emergency fund page: a fill, with a tick at each target.
  const bar = h('div.coverage', { role: 'meter', 'aria-label': 'Months of expenses covered', 'aria-valuemin': 0, 'aria-valuemax': goal, 'aria-valuenow': months || 0,
    'aria-valuetext': months === null ? 'unknown' : `${months} months covered; target ${goal}` },
  h('span.coverage-fill' + (months !== null && months >= goal ? '.good' : ''), { style: { width: `${Math.min(100, ((months || 0) / max) * 100)}%` } }),
  ...targets.map((m) => h('i.coverage-tick', { style: { left: `${(m / max) * 100}%` } })),
  ...targets.map((m) => h('span.coverage-label', { style: { left: `${(m / max) * 100}%` } }, `${m} mo`)));
  return card('Emergency fund', { actions: linkAction('Emergency fund', () => go('/emergency')) },
    ef.accounts.length ? [
      h('div.big-num', months === null ? '—' : `${months} months`),
      h('div.small.ink2', `${fmt.money0(ef.balance)} covers ${fmt.money0(ef.monthly_expenses)} a month`),
      bar,
      h('div.small.muted', `Target ${goal} months · after planned goals: ${fmt.signed(ef.surplus_after_goals)}`),
    ] : empty('Mark your savings accounts as “emergency fund” on the Accounts page.', h('button.btn.sm', { on: { click: () => go('/accounts') } }, 'Accounts')));
}
