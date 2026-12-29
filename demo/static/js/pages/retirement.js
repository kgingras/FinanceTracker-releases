import { api, accounts as loadAccounts } from '../api.js';
import { h, add, clear, fmt, card, pageHead, linkAction, tile, input, numInput, field, toast, attempt, parseNum, seg, icon, confirmBox, select, saveStatus, undoToast, iconBtn, adorn, setNum, limitRows, skeleton, reduceMotion, countUp } from '../ui.js';
import { legend } from '../charts.js';
import { projectionChart } from '../projchart.js';
import { K401_LIMITS, isIrsLimit } from '../limits.js';
import { project, leftoverInvestPct, leftoverEffect, startingBalances, snapshotPayload, employerText, k401ModeText, kidsChange, plansSpending, benefitsAt } from '../plan.js';
import { go } from '../app.js';
import { retiredCheck } from './retired.js';

const KIND_LABEL = { manual: 'Snapshot', annual: 'Yearly', whatif: 'Before What-if', spreadsheet: 'Spreadsheet' };

// Shown while the plan loads (see route() in app.js).
export function skeletonView() {
  return h('div.page',
    h('div.page-head', h('div', skeleton(26, '220px'), h('div', { style: { height: '8px' } }), skeleton(13, '420px'))),
    h('div.ret-layout', h('div.ret-top', h('div.grid.cols-4', [0, 1, 2, 3].map(() => h('div.tile', skeleton(12, '50%'), skeleton(28, '60%'), skeleton(12, '70%')))),
      h('div.card', { style: { marginTop: '16px' } }, skeleton(14, '30%'), h('div', { style: { height: '14px' } }), skeleton(280))),
    h('aside.ret-levers', h('div.card', skeleton(14, '40%'), ...[0, 1, 2, 3, 4, 5].map(() => h('div', { style: { marginTop: '14px' } }, skeleton(12, '80%'), h('div', { style: { height: '6px' } }), skeleton(6)))))));
}

// The extra a month that closes the gap: spend Y less and save it (into taxable savings, whatever share of the
// leftover is invested). Binary search on Y until the target is reached before retiring. Null when even a lot doesn't close it.
function closeGap(plan, sb, kids) {
  const reached = (y) => {
    const p = { ...plan, expenses: [...(plan.expenses || []), { name: 'gap', monthly: -y, inflates: true, savings: false, end_year: null },
      { name: 'gap saved', monthly: y, inflates: true, savings: true, end_year: null }] };
    return !!project(p, sb, kids).fi;
  };
  if (!reached(50000)) return null;
  let lo = 0, hi = 50000;
  for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (reached(mid)) hi = mid; else lo = mid; }
  return Math.ceil(hi / 10) * 10;
}


export async function render(root) {
  const [plan, accts, history, actuals, snapData, kids, setup] = await Promise.all([
    api.get('/settings/plan'), loadAccounts(true), api.get('/income-history'), api.get('/retirement/actuals'), api.get('/snapshots'),
    api.get('/kids/retirement'), api.get('/setup').catch(() => ({ names: [] })),
  ]);
  if (!plan.people) Object.assign(plan, defaultPlan(setup.names));
  plan.returns = plan.returns || { pretax: 7, roth: 7, taxable: 4 };
  plan.retirement = plan.retirement || { replace_pct: 75, multiple: 25, withdrawal_pct: 4 };
  plan.leftover_invest_pct = leftoverInvestPct(plan); // older plans: all of it
  if (isIrsLimit(plan.k401_limit)) plan.k401_limit = null; // the IRS figure typed in (before v1.52) = automatic
  let snaps = snapData.snapshots || [];
  let sheetAvailable = !!snapData.spreadsheet_available;
  let compareId = '';
  let real = !!plan.real_dollars;
  let saveTimer = null;
  const status = saveStatus();
  const yearRows = {}, snapRows = {}; // "Show all" choices survive redraws

  const tiles = h('div.grid.cols-4');
  const leftoverSays = h('div.small.ink2'); // under the Leftover invested lever: what it adds up to
  const chartBox = h('div');
  // What the chart shows and the stretch of years, remembered on this PC. Only the projection and its target are on at first.
  const RANGES = [{ key: '10', label: '10Y', range: { years: 10 } }, { key: '20', label: '20Y', range: { years: 20 } },
    { key: 'retire', label: 'To retirement', range: { retire: true } }, { key: 'max', label: 'Max', range: null }];
  const chartView = { show: { target: true, markers: true, actual: false, split: false, past: false, strip: true }, range: null };
  let rangeKey = 'max'; // null after a drag: a stretch of your own
  try {
    const saved = JSON.parse(localStorage.getItem('ft-ret-chart') || '{}');
    for (const k of Object.keys(chartView.show)) if (typeof (saved.show || {})[k] === 'boolean') chartView.show[k] = saved.show[k];
    if (RANGES.some((r) => r.key === saved.range)) rangeKey = saved.range;
  } catch { /* storage unavailable */ }
  const saveView = () => { try { localStorage.setItem('ft-ret-chart', JSON.stringify({ show: chartView.show, range: rangeKey || 'max' })); } catch { /* storage unavailable */ } };
  const rangeChips = h('div.seg.mini', { role: 'group', 'aria-label': 'Years shown' });
  const drawChips = () => clear(rangeChips, RANGES.map((r) => h('button' + (r.key === rangeKey ? '.on' : ''), { type: 'button', 'aria-pressed': String(r.key === rangeKey),
    on: { click: () => { rangeKey = r.key; saveView(); drawChips(); recalc(); } } }, r.label)));
  drawChips();
  // The gear: switches for what's drawn. It stays open while you tick things.
  const gear = (() => {
    const wrap = h('div.menu-wrap');
    let list = null;
    const onDoc = (e) => { if (!wrap.contains(e.target)) close(); };
    const onKey = (e) => { if (e.key === 'Escape' && list) { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); } };
    const close = () => {
      if (!list) return;
      list.remove(); list = null; btn.setAttribute('aria-expanded', 'false');
      document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true);
    };
    const item = (key, label, note) => {
      const cb = h('input', { type: 'checkbox', checked: chartView.show[key] });
      cb.addEventListener('change', () => { chartView.show[key] = cb.checked; saveView(); recalc(); if (key === 'past') drawSnaps(); });
      return h('label.check.menu-check', cb, h('span', label, note ? h('span.small.muted', ` ${note}`) : null));
    };
    const open = () => {
      list = h('div.menu.chart-menu', { role: 'group', 'aria-label': 'Chart settings' },
        h('div.menu-title', 'Show on the chart'),
        item('target', 'Target line'),
        item('markers', 'Retirement and target markers'),
        item('split', 'Account types', '(pre-tax, Roth, taxable)'),
        item('actual', 'Actual balances', '(history and accounts)'),
        item('past', 'Past projections', snaps.length ? `(${snaps.length})` : '(none yet)'),
        h('div.menu-sep'),
        item('strip', 'Overview strip under the chart'));
      add(wrap, list);
      btn.setAttribute('aria-expanded', 'true');
      document.addEventListener('mousedown', onDoc); document.addEventListener('keydown', onKey, true);
    };
    const btn = iconBtn('gear', 'Chart settings', () => (list ? close() : open()));
    btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
    add(wrap, btn);
    return wrap;
  })();
  // The readout: the big number that follows the pointer over the chart.
  const readNum = h('div.proj-num'), readSub = h('div.proj-sub'), readParts = h('div.proj-parts');
  const readout = h('div.proj-read', readNum, readSub, readParts);
  const chartLegend = h('div');
  const chartHint = h('div.small.muted', { style: { marginTop: '6px' } });
  const chartCard = card('Portfolio projection', { sub: ' ', actions: [rangeChips, gear] }, readout, chartLegend, chartBox, chartHint);
  const tableBox = h('div');
  const inputs = h('div.stack');
  const budgetBox = h('div.stack');
  const levers = h('div.stack.tight');
  const snapBox = h('div');
  const headline = h('div.headline', { 'aria-live': 'polite' });
  const leftoverNote = h('div'), shortNote = h('div');
  let yearStep = 1; // every year, or every 5 years
  const yearSeg = seg([{ value: 1, label: 'Every year' }, { value: 5, label: 'Every 5 years' }], yearStep, (v) => { yearStep = v; recalc(); });
  yearSeg.classList.add('mini');
  chartCard.id = 'ret-projection';
  const section = (id, el) => { el.id = id; return el; };

  // In-page tabs that jump to each section and light up the one in view.
  const SECTIONS = [['ret-projection', 'Projection'], ['ret-snapshots', 'Snapshots'], ['ret-assumptions', 'Assumptions'], ['ret-budget', 'Budget'], ['ret-years', 'Year by year'], ['ret-history', 'History']];
  const subnav = h('nav.subnav', { 'aria-label': 'Sections' }, SECTIONS.map(([id, label]) => h('button', { type: 'button', dataset: { target: id },
    on: { click: () => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); } } }, label)));

  add(root,
    pageHead('Retirement plan', 'Your Big Picture and Primary savings sheets as a live projection. Edit any number and it recalculates.',
      status.el, seg([{ value: false, label: 'Future $' }, { value: true, label: 'Today’s $' }], real, (v) => { real = v; plan.real_dollars = v; recalc(); queueSave(); })),
    plan.source_note ? h('div.callout', h('div.row', h('span.grow', plan.source_note),
      h('button.btn.sm.ghost', { on: { click: (e) => { delete plan.source_note; e.currentTarget.closest('.callout').remove(); queueSave(); } } }, 'Dismiss'))) : null,
    subnav,
    headline,
    shortNote,
    leftoverNote,
    h('div.ret-layout',
      h('div.ret-top', tiles, chartCard),
      h('aside.ret-levers', card('Levers', { sub: 'Drag or type: the chart redraws at once' }, levers)),
      h('div.ret-rest.stack',
        section('ret-snapshots', card('Snapshots', { sub: 'Your plan and its projection at a moment in time' }, snapBox)),
        section('ret-assumptions', card('Assumptions', { sub: 'Saved automatically · salary, raise, 401(k), retirement age and returns are set in Levers' }, inputs)),
        section('ret-budget', card('Monthly budget', { sub: 'The Big Picture sheet’s monthly items' }, budgetBox)),
        section('ret-years', card('Year by year', { sub: 'End-of-year balances', actions: yearSeg }, tableBox)),
        section('ret-history', historyCard(history)))));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      subnav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.target === e.target.id));
    }
  }, { rootMargin: '-120px 0px -60% 0px' });
  setTimeout(() => SECTIONS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el); }));

  // ------------------------------------------------------------ inputs
  function num(obj, key, opts = {}) {
    const money = obj !== plan.returns && /^(salary|bonus|k401_limit|roth_annual|monthly|ss_monthly|pension_monthly|spend_monthly|pretax|roth|taxable)$/.test(key);
    const el = numInput(obj[key] ?? '', { class: 'input num sm', kind: money ? 'money' : undefined, style: { width: opts.w || '110px' }, 'aria-label': opts.label || key, ...(opts.placeholder ? { placeholder: opts.placeholder } : {}) });
    el.addEventListener('input', () => { obj[key] = parseNum(el.value); recalc(); queueSave(); });
    el.addEventListener('change', () => drawLevers()); // keep the Levers panel in step
    return el;
  }

  // One lever: a label, a number box and a slider, both editing obj[key].
  function lever(obj, key, label, { min, max, step, unit = '' }) {
    const cur = Number(obj[key]) || 0;
    const money = unit.startsWith('$');
    const box = numInput(obj[key] ?? '', { class: 'input num sm', kind: money ? 'money' : undefined, style: { width: '108px' }, 'aria-label': label });
    const range = h('input.range', { type: 'range', min, max: Math.max(max, cur), step, value: cur, 'aria-label': label });
    const set = (v, from) => {
      obj[key] = v;
      if (from !== box) setNum(box, v);
      if (from !== range && v !== null) { range.max = Math.max(Number(range.max), v); range.value = v; }
      recalc(); queueSave();
    };
    // A small bubble over the thumb shows the value while dragging.
    const bubble = h('span.range-bubble', { 'aria-hidden': 'true' });
    const moveBubble = () => {
      const lo = Number(range.min), hi = Number(range.max), val = Number(range.value);
      const f = hi > lo ? (val - lo) / (hi - lo) : 0;
      bubble.style.left = `calc(${f * 100}% + ${(0.5 - f) * 14}px)`;
      bubble.textContent = money ? fmt.money0(val) : `${val}${unit === 'age' ? '' : unit}`;
    };
    box.addEventListener('input', () => set(parseNum(box.value), box));
    range.addEventListener('input', () => { set(Number(range.value), range); moveBubble(); });
    range.addEventListener('pointerdown', () => { moveBubble(); wrap.classList.add('dragging'); });
    range.addEventListener('pointerup', () => wrap.classList.remove('dragging'));
    range.addEventListener('blur', () => wrap.classList.remove('dragging'));
    for (const el of [box, range]) el.addEventListener('change', () => { wrap.classList.remove('dragging'); drawInputs(); }); // keep the Assumptions card in step
    const suffix = money ? unit.slice(1) || null : unit || null;
    const wrap = h('div.range-wrap', range, bubble);
    return h('div.lever', h('div.row.tight', h('label.small.ink2', label), h('span.spacer'), adorn(box, money ? '$' : null, suffix)), wrap);
  }

  function drawLevers() {
    const ppl = plan.people.map((p) => h('div.stack.tight',
      h('div.lever-head', p.name || 'Person'),
      lever(p, 'salary', 'Salary', { min: 0, max: Math.max(300000, (Number(p.salary) || 0) * 2), step: 1000, unit: '$' }),
      lever(p, 'salary_growth', 'Yearly raise', { min: 0, max: 10, step: 0.25, unit: '%' }),
      k401ModeText(p) ? h('div.lever', h('div.row.tight', h('label.small.ink2', '401(k)'), h('span.spacer'), h('span.small', k401ModeText(p))),
        linkAction('Change on Advisor', () => go('/advisor'))) : lever(p, 'k401_pct', p.k401_roth === true ? 'Roth 401(k)' : '401(k)', { min: 0, max: 50, step: 0.5, unit: '%' }),
      lever(p, 'retire_age', 'Retire at', { min: 45, max: 75, step: 1, unit: 'age' })));
    clear(levers, ...ppl,
      h('div.lever-head', 'Returns & inflation'),
      lever(plan.returns, 'pretax', 'Pre-tax return', { min: 0, max: 12, step: 0.25, unit: '%' }),
      lever(plan.returns, 'roth', 'Roth return', { min: 0, max: 12, step: 0.25, unit: '%' }),
      lever(plan.returns, 'taxable', 'Taxable return', { min: 0, max: 12, step: 0.25, unit: '%' }),
      lever(plan, 'inflation', 'Inflation', { min: 0, max: 8, step: 0.1, unit: '%' }),
      h('div.lever-head', 'Saving & spending'),
      lever(plan, 'roth_annual', 'Roth contribution', { min: 0, max: 30000, step: 500, unit: '$/yr' }),
      lever(plan, 'leftover_invest_pct', 'Leftover invested', { min: 0, max: 100, step: 5, unit: '%' }),
      h('div.small.muted', 'Take-home left after the budget, savings and Roth. 100% = all of it is invested; 0% = it’s spent and only the savings you list count.'),
      leftoverSays,
      lever(plan.retirement, 'replace_pct', 'Retirement spending (of salary)', { min: 30, max: 120, step: 1, unit: '%' }));
  }
  function txt(obj, key, w = '120px') {
    const el = input({ value: obj[key] ?? '', class: 'input sm', style: { width: w } });
    el.addEventListener('input', () => { obj[key] = el.value; recalc(); queueSave(); });
    el.addEventListener('change', () => drawLevers());
    return el;
  }
  function chk(obj, key, label) {
    const el = h('input', { type: 'checkbox', checked: obj[key] !== false && !!(obj[key] ?? true) });
    el.addEventListener('change', () => { obj[key] = el.checked; recalc(); queueSave(); });
    return h('label.check', el, label);
  }

  function drawInputs() {
    const ppl = h('table.t', h('thead', h('tr', h('th', 'Person'), h('th', 'Birth year'), h('th.num', 'Bonus'),
      h('th', 'Employer 401(k) money'), h('th', 'In target'), h('th'))),
    h('tbody', plan.people.map((p, i) => h('tr',
      h('td', txt(p, 'name', '100px')), h('td', num(p, 'birth_year', { w: '80px' })), h('td', adorn(num(p, 'bonus', { w: '100px' }), '$')),
      h('td', employerText(p) ? h('div.row.tight', h('span.small', employerText(p)), linkAction('Change', () => go('/advisor')))
        : h('div.row.tight', adorn(num(p, 'match_pct', { w: '72px' }), null, '% of pay'), linkAction('How it works', () => go('/advisor')))),
      h('td', chk(p, 'in_target', '')),
      h('td', plan.people.length > 1 ? iconBtn('x', `Remove ${p.name || 'person'}`, () => {
        plan.people.splice(i, 1); drawInputs(); drawLevers(); recalc(); queueSave();
        undoToast(`Removed ${p.name || 'the person'}.`, () => { plan.people.splice(Math.min(i, plan.people.length), 0, p); drawInputs(); drawLevers(); recalc(); queueSave(); });
      }) : null)))));
    const ben = h('table.t', h('thead', h('tr', h('th', 'Person'), h('th', 'Social Security a month'), h('th', 'From age'), h('th', 'Pension a month'), h('th', 'From age'), h('th', 'Pension grows w/ inflation'))),
      h('tbody', plan.people.map((p) => h('tr', h('td', p.name || 'Person'),
        h('td', adorn(num(p, 'ss_monthly', { w: '100px', label: `${p.name} Social Security a month` }), '$')), h('td', num(p, 'ss_age', { w: '72px', placeholder: '67', label: `${p.name} Social Security from age` })),
        h('td', adorn(num(p, 'pension_monthly', { w: '100px', label: `${p.name} pension a month` }), '$')), h('td', num(p, 'pension_age', { w: '72px', placeholder: String(p.retire_age || 65), label: `${p.name} pension from age` })),
        h('td', (() => { const el = h('input', { type: 'checkbox', checked: !!p.pension_inflates, 'aria-label': `${p.name} pension grows with inflation` }); el.addEventListener('change', () => { p.pension_inflates = el.checked; recalc(); queueSave(); }); return el; })())))));
    const addP = h('button.btn.sm', { on: { click: () => { plan.people.push({ id: 'p' + Date.now(), name: 'Person', birth_year: plan.people[0]?.birth_year, salary: 0, bonus: 0, salary_growth: 3, k401_pct: 10, match_pct: 0, retire_age: 65, in_target: true }); drawInputs(); drawLevers(); recalc(); queueSave(); } } }, icon('plus'), 'Add person');

    const sb = startingBalances(plan, accts);
    plan.balances = plan.balances || { use_accounts: true, pretax: 0, roth: 0, taxable: 0 };
    const balRow = (key, label) => h('tr', h('td', label),
      h('td.num', sb.source[key] === 'accounts' ? h('span', fmt.money0(sb[key]), h('div.small.muted', sb.accounts[key].join(', '))) : num(plan.balances, key)),
      h('td.small.muted', sb.source[key] === 'accounts' ? 'from Accounts' : 'manual'), h('td', chk(plan.include = plan.include || {}, key, 'count toward target')));
    const balances = h('div', h('div.row', { style: { marginBottom: '6px' } }, chk(plan.balances, 'use_accounts', 'Use live balances from my Accounts when available')),
      h('table.t', h('tbody', balRow('pretax', 'Pre-tax 401(k) / IRA'), balRow('roth', 'Roth'), balRow('taxable', 'Taxable & cash savings'))),
      h('div.small.muted', { style: { marginTop: '6px' } }, 'Retirement accounts with “Roth” in the name count as Roth, and one that holds both is split by the Roth part set on the Accounts page; Brokerage accounts count as taxable.'));
    if (plan.balances.use_accounts) plan.balances.use_accounts = true;

    const pctF = (obj, key, w = '96px') => adorn(num(obj, key, { w }), null, '%');
    const irsLimits = Object.entries(K401_LIMITS).map(([y, l]) => `${fmt.money0(l.limit)} for ${y}`).join(', ');
    const assum = h('div.form-grid',
      field('Tax rate (on take-home)', pctF(plan, 'tax_rate')),
      field('401(k) limit', adorn(num(plan, 'k401_limit', { w: '120px', placeholder: 'Automatic' }), '$'), `Blank = the IRS limit each year (${irsLimits}), then it grows. Type an amount to use your own.`), field('Limit growth per year', pctF(plan, 'limit_growth')),
      field('Roth growth per year', pctF(plan, 'roth_growth')),
      field('Plan starts', num(plan, 'start_year')), field('Show through age', num(plan, 'horizon_age')));
    const rule = h('div.form-grid',
      field('Target multiple (×)', num(plan.retirement, 'multiple'), '25× = the 4% rule'),
      field('Withdrawal in retirement', pctF(plan.retirement, 'withdrawal_pct'), 'Used when there’s no Social Security, pension or monthly spending here'),
      field('Spending in retirement', adorn(num(plan.retirement, 'spend_monthly', { placeholder: 'Automatic' }), '$', '/mo'), 'In today’s dollars. Blank = the share of salary set in Levers'));

    for (const e of plan.expenses || []) { e.inflates = !!e.inflates; e.savings = !!e.savings; }
    const exp = h('table.t', h('thead', h('tr', h('th', 'Monthly item'), h('th.num', '$ / month'), h('th', 'Grows w/ inflation'), h('th', 'Is savings'), h('th.num', 'Ends after'), h('th'))),
      h('tbody', (plan.expenses || []).map((e, i) => h('tr',
        h('td', txt(e, 'name', '200px')), h('td', adorn(num(e, 'monthly', { w: '100px' }), '$')), h('td', chk(e, 'inflates', '')), h('td', chk(e, 'savings', '')),
        h('td', num(e, 'end_year', { w: '70px' })),
        h('td', iconBtn('x', `Remove ${e.name || 'item'}`, () => {
          plan.expenses.splice(i, 1); drawInputs(); recalc(); queueSave();
          undoToast(`Removed ${e.name || 'the item'}.`, () => { plan.expenses.splice(Math.min(i, plan.expenses.length), 0, e); drawInputs(); recalc(); queueSave(); });
        }))))));
    const addE = h('button.btn.sm', { on: { click: () => { (plan.expenses = plan.expenses || []).push({ name: 'New item', monthly: 0, inflates: true, savings: false, end_year: null }); drawInputs(); queueSave(); } } }, icon('plus'), 'Add item');
    const planSpend = (plan.expenses || []).filter((e) => !e.savings && (!e.end_year || e.end_year >= (plan.start_year || 0))).reduce((s, e) => s + (Number(e.monthly) || 0), 0);
    const actual = actuals.avg_monthly_spending;
    const gap = actual ? actual - planSpend : 0;
    const reality = actual ? h('div.callout' + (gap > 100 ? '.warn' : ''), { style: { margin: '0 0 8px' } },
      `Your actual spending averages ${fmt.money0(actual)}/month over the last ${actuals.avg_months === 1 ? 'complete month' : `${actuals.avg_months} complete months`}; the items below (excluding savings) total ${fmt.money0(planSpend)}/month.`,
      gap > 100 ? h('button.btn.sm', { style: { marginLeft: '8px' }, on: { click: () => {
        plan.expenses.push({ name: 'Spending not in the items above (from actuals)', monthly: Math.round(gap), inflates: true, savings: false, end_year: null });
        drawInputs(); recalc(); queueSave();
      } } }, `Add the ${fmt.money0(gap)} difference`) : null) : null;

    clear(budgetBox,
      h('div.small.muted', `Take-home minus these items and Roth contributions is the yearly leftover. ${leftoverInvestPct(plan)}% of it is invested in taxable & cash savings (set in Levers); the rest counts as spent. Items marked “Is savings” are always invested.`),
      reality,
      h('div', h('div.table-wrap', exp), addE),
      kidsLine());
    clear(inputs,
      retiredCheck(!!setup.retired, (on) => { setup.retired = on; }),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Household'), h('div.table-wrap', ppl), addP),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Social Security & pensions'),
        h('div.small.muted', { style: { marginBottom: '6px' } }, 'In today’s dollars; your estimate is on your my Social Security account at ssa.gov. Once filled in, savings only have to cover what these don’t: the target gets smaller, and in retirement the projection takes out what your spending needs instead of a fixed %.'),
        h('div.table-wrap', ben)),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Starting balances'), balances),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Taxes, limits & dates'), assum),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Retirement rule'), h('div.small.muted', { style: { marginBottom: '6px' } }, 'Retirement spending (the share of salary to replace) is in Levers.'), rule),
      (plan.events || []).length ? h('div', h('h3', { style: { marginBottom: '6px' } }, 'One-time amounts'),
        h('div.small.muted', { style: { marginBottom: '6px' } }, 'Added to (or taken from) taxable savings at the start of the year. Applied What-if scenarios put them here.'),
        h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Year'), h('th', 'What'), h('th.num', 'Amount'), h('th'))),
          h('tbody', plan.events.map((ev, i) => h('tr', h('td', ev.year), h('td', ev.label || ''), h('td.num' + (ev.taxable < 0 ? '.danger-text' : ''), fmt.money0(ev.taxable)),
            h('td', iconBtn('x', `Remove ${ev.label || 'amount'}`, () => {
              plan.events.splice(i, 1); drawInputs(); recalc(); queueSave();
              undoToast(`Removed ${ev.label || 'the amount'}.`, () => { plan.events.splice(Math.min(i, plan.events.length), 0, ev); drawInputs(); recalc(); queueSave(); });
            })))))))) : null);
  }

  function queueSave() {
    status.saving();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => status.track(api.put('/settings/plan', plan), queueSave), 700);
  }

  // Kids & school: what the projection adds each year (the change from this year's cost).
  function kidsLine() {
    const years = Object.keys(kids.by_year || {}).map(Number);
    if (!years.length || !kids.base && years.every((y) => !kids.by_year[y])) return null;
    const infl = (Number(plan.inflation) || 0) / 100;
    const ch = years.map((y) => ({ y, d: kidsChange({ ...kids, on: true }, y, infl) }));
    const up = ch.reduce((a, b) => (b.d > a.d ? b : a), { y: null, d: 0 });
    const end = Math.max(...years) + 1;
    const text = kids.on
      ? `Kids & school: this year’s ${fmt.money0(kids.base)} is in your spending above. The projection adds the change each year`
        + (up.d > 1 ? ` (the most: ${fmt.signed(up.d)} in ${up.y})` : '') + `, and from ${end} on, the kids costs are gone and that money is left over (${leftoverInvestPct(plan)}% of it is invested).`
      : 'Kids & school costs aren’t used in this projection (switched off on the Kids & school page).';
    return h('div.callout', { style: { marginTop: '10px' } }, h('div.row.tight', icon('kids'), h('span', text)), linkAction('Kids & school', () => go('/kids')));
  }

  // ------------------------------------------------------------ outputs
  function recalc() {
    const sb = startingBalances(plan, accts);
    const res = project(plan, sb, kids);
    const v = (row, val) => (real ? val / row.deflator : val);
    const yrs = res.years;
    if (!yrs.length) return;
    const le = leftoverEffect(plan, sb, kids);
    clear(leftoverSays, le.fromLeftover > 0 && le.total > 0
      ? `At ${leftoverInvestPct(plan)}%, leftover money is ${fmt.compact(v(res.retireRow, le.fromLeftover))} of the ${fmt.compact(v(res.retireRow, le.total))} at retirement (${fmt.pct(le.fromLeftover / le.total)}).` : null);
    const fi = res.fi;
    const rr = res.retireRow;
    const retireAgeNow = Number(plan.people[0]?.retire_age) || 65;
    if (fi) {
      const early = retireAgeNow - fi.age;
      clear(headline, h('span.headline-dot.good'), h('span', h('strong', 'On track: '), `you reach your target at ${fi.age}`,
        early > 0 ? `, ${early} year${early === 1 ? '' : 's'} before you plan to retire.` : early === 0 ? ', the year you plan to retire.' : '.'));
    } else if (rr && rr.target) {
      const gap = closeGap(plan, sb, kids);
      clear(headline, h('span.headline-dot.bad'), h('span', h('strong', `Short by ${fmt.compact(v(rr, rr.target - rr.portfolio))}`), ` at ${rr.age + 1}`,
        gap ? `; saving ${fmt.money0(gap)} more a month (or spending that much less) closes it.` : '.'));
    } else clear(headline);
    // Everyone past their retirement age when the plan starts: there's no target to reach, so say how long savings last.
    const already = res.already;
    const startTotal = ['pretax', 'roth', 'taxable'].reduce((t, k) => t + ((plan.include || {})[k] !== false ? Number(sb[k]) || 0 : 0), 0);
    const bySpending = plansSpending(plan);
    const spendIs = Number(plan.retirement.spend_monthly) > 0 ? `${fmt.money0(plan.retirement.spend_monthly)} a month` : `${plan.retirement.replace_pct}% of salary`;
    const anyBenefits = benefitsAt(plan, yrs[0].year).all > 0;
    const targetOf = spendIs + (anyBenefits ? ', less Social Security and pensions' : '');
    clear(tiles,
      already ? tile({ label: 'Savings last', value: res.ranOut ? `To age ${res.ranOut.age}` : `Past age ${yrs[yrs.length - 1].age}`, sub: res.ranOut ? `Until ${res.ranOut.year}` : 'As far as this plan shows' })
        : tile({ label: 'Reach your target', value: fi ? `Age ${fi.age}` : 'Not before retiring', num: fi ? fi.age : null, format: (n) => `Age ${Math.round(n)}`, sub: fi ? `${fi.year} · ${fmt.compact(v(fi, fi.portfolio))} vs ${fmt.compact(v(fi, fi.target))} target` : `Target is ${plan.retirement.multiple}× ${targetOf}` }),
      already ? tile({ label: 'Portfolio at the start', value: fmt.compact(startTotal), num: startTotal, format: fmt.compact, sub: 'Today’s balances' })
        : tile({ label: res.retired ? `Portfolio when you retire (age ${rr.age + 1})` : `Portfolio at age ${rr.age}`, value: fmt.compact(v(rr, rr.portfolio)), num: v(rr, rr.portfolio), format: fmt.compact, sub: res.retired ? `Start of ${rr.year + 1}` : `${rr.year} · extend “Show through age” to see retirement` }),
      tile({ label: `${plan.retirement.withdrawal_pct}% withdrawal income`, value: fmt.compact(v(rr, rr.portfolio * (plan.retirement.withdrawal_pct / 100))) + '/yr', num: v(rr, rr.portfolio * (plan.retirement.withdrawal_pct / 100)), format: (n) => fmt.compact(n) + '/yr', sub: rr.targetIncome ? `Goal: ${fmt.compact(v(rr, rr.targetIncome))}/yr (${spendIs})${anyBenefits ? `, with ${fmt.compact(v(rr, benefitsAt(plan, rr.year).all))} of it from Social Security and pensions` : ''}` : null }),
      tile({ label: `Leftover invested · ${yrs[0].year}`, value: fmt.compact(yrs[0].invested) + '/yr', num: yrs[0].invested, format: (n) => fmt.compact(n) + '/yr',
        sub: yrs[0].leftover < 0 ? `Short ${fmt.compact(-yrs[0].leftover)}: taken from taxable savings`
          : `${leftoverInvestPct(plan)}% of ${fmt.compact(yrs[0].leftover)} left over · ${fmt.compact(yrs[0].unspent)} spent`, deltaDir: yrs[0].leftover < 0 ? 'down' : '' }),
    );

    // Say so when unplanned leftover is a big part of the projection: it's assumed, not something on the budget.
    const y0r = yrs[0];
    // Big now, or big later: raises outpace spending and the mortgage ends, so a small leftover can grow many times over.
    const share = le.total > 0 ? le.fromLeftover / le.total : 0;
    const top = yrs.filter((y) => y.working).reduce((a, y) => (v(y, y.invested) > v(a, a.invested) ? y : a), y0r);
    const grows = v(top, top.invested) > 1.5 * Math.max(v(y0r, y0r.invested), 0);
    const bigLeftover = y0r.working && (y0r.invested > 0.1 * y0r.takeHome || share > 0.15);
    clear(shortNote, res.ranOut ? h('div.callout.warn', h('span', h('strong', `Savings run out at ${res.ranOut.age} (${res.ranOut.year})`), ` at this spending: ${fmt.money0(v(res.ranOut, res.ranOut.need || res.ranOut.withdrawal))} a year${real ? '' : ' by then'}.`)) : null);
    shortNote.hidden = !res.ranOut;
    leftoverNote.hidden = !bigLeftover; // hidden, so the empty box adds no gap to the page
    clear(leftoverNote, bigLeftover
      ? h('div.callout.warn', h('span', `The projection assumes leftover take-home gets invested, on top of the savings you list (${fmt.money0(y0r.saved)} a year) and your 401(k)s: ${fmt.money0(Math.max(y0r.invested, 0))} in ${y0r.year}`
        + (grows ? `, growing to ${fmt.money0(v(top, top.invested))} a year by ${top.year} as pay rises faster than spending and bills end` : '')
        + `. That’s ${fmt.pct(share)} of the money at retirement. If some of it gets spent, lower “Leftover invested” in Levers.`))
      : null);

    countUp(tiles, { duration: 250 }); // the numbers slide as the levers move

    // chart
    const X = (yr) => +new Date(`${yr}-12-31T12:00:00`);
    const inc = plan.include || { pretax: true, roth: true, taxable: true };
    const bands = [{ key: 'pretax', name: 'Pre-tax', color: 'var(--s7)' }, { key: 'roth', name: 'Roth', color: 'var(--s5)' }, { key: 'taxable', name: 'Taxable', color: 'var(--s3)' }].filter((bd) => inc[bd.key]);
    const rows = yrs.map((y) => ({ x: X(y.year), year: y.year, age: y.age, total: v(y, y.portfolio), target: y.target ? v(y, y.target) : null, working: y.working,
      withdrawal: v(y, y.withdrawal || 0), parts: { pretax: v(y, y.pretax), roth: v(y, y.rothBal), taxable: v(y, y.taxable) } }));
    // The line starts from today's balances, at the start of the plan's first year.
    rows.unshift({ x: +new Date(`${yrs[0].year}-01-01T12:00:00`), year: yrs[0].year, age: yrs[0].age, start: true, total: bands.reduce((t, bd) => t + (Number(sb[bd.key]) || 0), 0),
      target: null, working: true, withdrawal: 0, parts: { pretax: sb.pretax, roth: sb.roth, taxable: sb.taxable } });
    const histPts = history.filter((r) => r.retirement_balance).map((r) => ({ x: X(r.year), y: r.retirement_balance }));
    const acctPts = (actuals.points || []).filter((p) => p.balance).map((p) => ({ x: +new Date(p.date + 'T12:00:00'), y: p.balance }));
    const actual = [...histPts, ...acctPts].sort((a, b) => a.x - b.x);
    // Past projections: faint lines behind today's curve. Spreadsheet blocks project the 401(k) only, so
    // they come with today's pre-tax line to compare against.
    const defl = (year) => (real ? (1 + (Number(plan.inflation) || 0) / 100) ** (year - yrs[0].year + 1) : 1);
    const snapLine = (s) => (s.projection || []).filter((p) => p.year && (s.kind === 'spreadsheet' ? p.pretax : p.portfolio) !== null)
      .map((p) => ({ x: X(p.year), y: (s.kind === 'spreadsheet' ? p.pretax : p.portfolio) / defl(p.year) }));
    const compared = snaps.find((s) => String(s.id) === String(compareId));
    const faint = chartView.show.past ? snaps.filter((s) => s !== compared) : [];
    const sheetShown = [...faint, ...(compared ? [compared] : [])].some((s) => s.kind === 'spreadsheet');
    const extra = [
      ...(compared ? [{ name: compared.label || 'Compared snapshot', color: 'var(--s8)', dash: true, points: snapLine(compared) }] : []),
      ...(sheetShown ? [{ name: 'Pre-tax (today’s plan)', color: 'var(--s4)', points: yrs.map((y) => ({ x: X(y.year), y: v(y, y.pretax) })) }] : []),
    ];
    const model = { rows, bands, actual, past: faint.map(snapLine), lines: extra,
      fiX: fi ? X(fi.year) : null, fiY: fi ? v(fi, fi.portfolio) : null, fiLabel: fi ? `Target at ${fi.age}` : '',
      retireX: res.retired && !already ? X(rr.year) : null, retireLabel: res.retired && !already ? `Retire at ${rr.age + 1}` : '' };
    if (rangeKey) chartView.range = RANGES.find((r) => r.key === rangeKey).range;

    chartCard.querySelector('.card-head .sub').textContent = (real ? 'In today’s dollars' : 'In future dollars') + (chartView.show.actual && actual.length && real ? ' · actuals not adjusted' : '');
    chartHint.textContent = 'Move over the chart to read any year. Drag across it to zoom in'
      + (chartView.show.strip ? ', or drag the strip below to move through the years.' : '; double-click to see the whole plan again.');
    const show = chartView.show;
    clear(chartLegend, legend([
      { name: 'Projected portfolio', color: 'var(--accent)', kind: 'line' },
      ...(fi ? [{ name: 'Above your target', color: 'var(--good)', kind: 'line' }] : []),
      ...(show.target ? [{ name: `Target (${plan.retirement.multiple}× ${targetOf})`, color: 'var(--ink-2)', kind: 'line', dash: true }] : []),
      ...(show.split ? bands.map((bd) => ({ name: bd.name, color: bd.color })) : []),
      ...(show.actual && actual.length ? [{ name: 'Actual 401(k) / retirement', color: 'var(--s2)', kind: 'dot' }] : []),
      ...extra.map((l) => ({ name: l.name, color: l.color, kind: 'line', dash: l.dash })),
      ...(faint.length ? [{ name: `Past projections (${faint.length})`, color: 'var(--neutral-fill)', kind: 'line' }] : [])]));

    // The readout shows the hovered year; with the pointer away, the day you retire (or the plan's last year).
    const retireAt = (res.retired && rows.find((r) => r.x === model.retireX)) || rows[rows.length - 1];
    const goal = fi ? rows.find((q) => q.x === model.fiX) : null;
    const setReadout = (r) => {
      const rest = !r;
      r = r || retireAt;
      if (r.actual) {
        readNum.textContent = fmt.money0(r.y);
        clear(readSub, h('span', `Actual 401(k) / retirement balance · ${fmt.date(new Date(r.x).toISOString().slice(0, 10))}`));
        clear(readParts);
        return;
      }
      readNum.textContent = fmt.money0(r.total);
      const when = r.start ? `Start of ${r.year} · today’s balances`
        : rest && res.retired && !already ? `When you retire at ${rr.age + 1} · start of ${rr.year + 1}`
          : `Age ${r.age} · end of ${r.year}`;
      const i = rows.indexOf(r);
      const status = r.target !== null && show.target
        ? (r.total >= r.target ? h('span.chip.good', `${fmt.compact(r.total - r.target)} above target`) : h('span.chip', `${fmt.compact(r.target - r.total)} below target`))
        : !r.working ? h('span.chip', `Withdrawing ${fmt.compact(r.withdrawal)} a year`) : null;
      clear(readSub, h('span', when), status,
        rest && goal ? h('span.muted', `Target reached at ${goal.age}`) : null,
        i > 0 && !rest ? h('span.muted', `${fmt.signed(r.total - rows[i - 1].total)} ${rows[i - 1].start ? 'in the first year' : 'vs the year before'}`) : null);
      clear(readParts, show.split ? bands.map((bd) => h('span.proj-part', h('span.sw', { style: { background: bd.color } }), `${bd.name} `, h('b', fmt.compact(r.parts[bd.key])))) : null);
    };
    setReadout(null);
    projectionChart(chartBox, model, chartView, {
      hover: setReadout,
      range: (r) => { rangeKey = r ? null : 'max'; drawChips(); },
    });

    // table
    const tb = h('tbody');
    const last = yrs[yrs.length - 1];
    for (const y of yrs) {
      const isRetire = res.retired && !already && y.year === rr.year, isFi = fi && y.year === fi.year;
      if (yearStep > 1 && (y.year - yrs[0].year) % yearStep !== 0 && !isRetire && !isFi && y !== last) continue;
      tb.append(h('tr' + (isRetire ? '.retire-row' : ''),
        h('td', y.year, isRetire ? h('span.chip.accent.row-chip', 'last working year') : null, isFi ? h('span.chip.good.row-chip', 'target reached') : null), h('td', y.age),
        h('td.num', y.working || y.benefits ? fmt.money0(v(y, y.gross + y.benefits)) : '—'),
        h('td.num', y.working ? fmt.money0(v(y, y.pretaxC + y.match)) : '—'),
        h('td.num', y.working ? fmt.money0(v(y, y.takeHome)) : '—'),
        h('td.num', y.working ? fmt.money0(v(y, y.spend + y.unspent)) : bySpending && y.need ? fmt.money0(v(y, y.need)) : '—'),
        h('td.num' + (y.leftover < 0 ? '.danger-text' : ''), y.working ? fmt.money0(v(y, y.saved + y.invested)) : fmt.money0(-v(y, y.withdrawal))),
        h('td.num', fmt.money0(v(y, y.pretax))), h('td.num', fmt.money0(v(y, y.rothBal))), h('td.num', fmt.money0(v(y, y.taxable))),
        h('td.num', h('b', fmt.money0(v(y, y.portfolio)))), h('td.num.muted', y.target ? fmt.money0(v(y, y.target)) : '')));
    }
    clear(tableBox, h('div.table-wrap', h('table.t.sticky-col', h('thead', h('tr', h('th', 'Year'), h('th', 'Age'), h('th.num', 'Income'), h('th.num', '401(k) + match'), h('th.num', 'Take-home'),
      h('th.num', { title: 'The budget’s spending items plus the leftover that isn’t invested.' }, 'Spent'), h('th.num', { title: 'Working years: into taxable savings (the savings items plus the invested share of the leftover). Retired: what’s withdrawn.' }, 'Saved (or taken out)'),
      h('th.num', '401(k) & IRA'), h('th.num', 'Roth'), h('th.num', 'Taxable'), h('th.num', 'Total'), h('th.num', 'Target'))), tb)),
    limitRows(tb, 12, yearRows));
    if (compareId) drawCompare();
  }

  // ------------------------------------------------------------ snapshots
  const retireAge = () => Number(plan.people[0]?.retire_age) || 65;
  // A projection's value at the end of the last working year (the "portfolio when you retire" point).
  function atRetirement(rows, key) {
    const r = (rows || []).find((p) => p.age === retireAge() - 1);
    return r ? r[key] : null;
  }
  const nowRows = () => snapshotPayload(plan, accts, kids).projection;
  const compareBox = h('div');

  async function reloadSnaps() {
    const d = await api.get('/snapshots');
    snaps = d.snapshots || [];
    sheetAvailable = !!d.spreadsheet_available;
    if (!snaps.some((s) => String(s.id) === String(compareId))) compareId = '';
    drawSnaps(); recalc();
  }

  function returnLine(s) {
    const a = s.actual_return;
    if (!a) return null;
    const to = a.to_label === 'today' ? 'today' : (a.to_label || fmt.date(a.to.slice(0, 10)));
    const assumed = a.assumed === null ? '' : `Assumed ${fmt.pct(a.assumed, 1)} · `;
    if (a.actual === null) return h('div.small.muted', `${assumed}actual return can’t be measured to ${to}`);
    return h('div.small', h('span.ink2', assumed), h('span' + (a.assumed !== null && a.actual < a.assumed ? '.danger-text' : ''), `actually earned ${fmt.pct(a.actual, 1)}/yr`),
      h('span.muted', ` to ${to}`));
  }

  function drawSnaps() {
    const note = input({ placeholder: 'Note (optional)', class: 'input sm', style: { width: '220px' }, 'aria-label': 'Snapshot note' });
    const take = h('button.btn.sm.primary', { on: { click: async () => {
      await attempt(() => api.post('/snapshots', { kind: 'manual', label: note.value.trim() || `Snapshot ${fmt.date(new Date().toISOString().slice(0, 10))}`, ...snapshotPayload(plan, accts, kids) }), 'Snapshot saved');
      reloadSnaps();
    } } }, icon('plus'), 'Take snapshot');
    const show = h('input', { type: 'checkbox', checked: chartView.show.past });
    show.addEventListener('change', () => { chartView.show.past = show.checked; saveView(); recalc(); });
    const cmp = select([{ value: '', label: 'Compare with…' }, ...[...snaps].reverse().map((s) => ({ value: s.id, label: `${s.label || KIND_LABEL[s.kind]} · ${fmt.date(s.created_at.slice(0, 10))}` }))], compareId, { class: 'select sm', 'aria-label': 'Compare with a snapshot' });
    cmp.addEventListener('change', () => { compareId = cmp.value; recalc(); drawCompare(); });

    const rows = [...snaps].reverse().map((s) => {
      const name = input({ value: s.label || '', class: 'inline-edit', 'aria-label': 'Snapshot name' });
      name.addEventListener('change', async () => { await attempt(() => api.patch(`/snapshots/${s.id}`, { label: name.value }), 'Snapshot renamed'); s.label = name.value; drawSnaps(); recalc(); });
      const key = s.kind === 'spreadsheet' ? 'pretax' : 'portfolio';
      const val = atRetirement(s.projection, key);
      return h('tr',
        h('td.small.muted', { style: { whiteSpace: 'nowrap' } }, fmt.date(s.created_at.slice(0, 10))),
        h('td', name, returnLine(s)),
        h('td', h('span.chip', KIND_LABEL[s.kind] || s.kind)),
        h('td.num', { title: `${key === 'pretax' ? '401(k)' : 'Portfolio'} at the end of age ${retireAge() - 1}` }, val === null ? '—' : fmt.compact(val)),
        h('td', h('button.btn.sm.ghost', { 'aria-label': 'Delete snapshot', on: { click: async () => {
          if (!(await confirmBox('Delete snapshot?', s.label || 'This snapshot'))) return;
          await attempt(() => api.del(`/snapshots/${s.id}`)); reloadSnaps();
        } } }, icon('trash'))));
    });
    const importSheet = sheetAvailable ? h('div.callout', { style: { marginBottom: '12px' } }, h('div.row',
      h('span', 'Bring in the history from the Primary savings tab of ', h('strong', 'Retirement Calculator.xlsx'),
        ': each block becomes a snapshot, so you can see how the 401(k) did against what the sheet assumed. The app backs up your data first.'),
      h('span.spacer'),
      h('button.btn.sm.primary', { on: { click: async (e) => {
        e.target.disabled = true;
        try {
          await attempt(() => api.post('/snapshots/import-spreadsheet'), (r) => `Imported ${r.imported} spreadsheet snapshots`);
          reloadSnaps();
        } catch { e.target.disabled = false; }
      } } }, 'Import spreadsheet history'))) : null;
    clear(snapBox,
      importSheet,
      h('div.row', { style: { marginBottom: '10px' } }, note, take, h('span.spacer'), h('label.check', show, 'Show past projections on the chart'), cmp),
      compareBox,
      snaps.length ? (() => {
        const tbody = h('tbody', rows);
        return [h('div.table-wrap', h('table.t',
          h('thead', h('tr', h('th', 'Taken'), h('th', 'Name · actual return'), h('th', 'Kind'), h('th.num', { title: 'Projected value at the end of the year before you retire' }, `At ${retireAge()}`), h('th'))),
          tbody)), limitRows(tbody, 8, snapRows)];
      })()
        : h('p.small.muted', 'No snapshots yet. One is taken automatically at the start of each year; take one now to compare with later.'));
    drawCompare();
  }

  // Which inputs changed between a snapshot and now, and the projection at retirement then and now.
  function drawCompare() {
    const s = snaps.find((x) => String(x.id) === String(compareId));
    if (!s) { compareBox.replaceChildren(); return; }
    const now = nowRows();
    const key = s.kind === 'spreadsheet' ? 'pretax' : 'portfolio';
    const then = atRetirement(s.projection, key), cur = atRetirement(now, key);
    const changes = s.kind === 'spreadsheet' ? sheetChanges(s.plan, plan) : planChanges(s.plan || {}, plan);
    clear(compareBox, h('div.callout', { style: { marginBottom: '12px' } },
      h('div.row', h('strong', `Compared with ${s.label || KIND_LABEL[s.kind]} (${fmt.date(s.created_at.slice(0, 10))})`), h('span.spacer'),
        h('button.btn.sm.ghost', { on: { click: () => { compareId = ''; drawSnaps(); recalc(); } } }, 'Close')),
      h('dl.kv', { style: { marginTop: '8px' } },
        h('dt', `${key === 'pretax' ? '401(k)' : 'Portfolio'} at the end of age ${retireAge() - 1}`),
        h('dd', then === null || cur === null ? 'not in both projections'
          : h('span', `${fmt.money0(then)} then → ${fmt.money0(cur)} now `, h('span' + (cur < then ? '.danger-text' : ''), `(${fmt.signed(cur - then)})`))),
        ...(changes.length ? changes.flatMap((c) => [h('dt', c.label), h('dd', `${c.from} → ${c.to}`)]) : [h('dt', 'Inputs'), h('dd', 'Nothing changed')])),
      s.kind === 'spreadsheet' ? h('div.small.muted', { style: { marginTop: '6px' } }, 'The spreadsheet projected your 401(k) only, so it’s compared with the pre-tax line.') : null));
  }

  drawInputs();
  drawLevers();
  drawSnaps();
  recalc();
}

// ------------------------------------------------------------ compare helpers
const FIELD_LABEL = {
  salary: 'salary', bonus: 'bonus', salary_growth: 'raise %/yr', ss_monthly: 'Social Security $/month', ss_age: 'Social Security from age', pension_monthly: 'pension $/month', pension_age: 'pension from age', pension_inflates: 'pension grows with inflation',
  k401_pct: '401(k) %', match_pct: 'match %', retire_age: 'retirement age',
  birth_year: 'birth year', in_target: 'in target', 'returns.pretax': 'Pre-tax return %', 'returns.roth': 'Roth return %', 'returns.taxable': 'Taxable return %',
  tax_rate: 'Tax rate %', inflation: 'Inflation %', k401_limit: '401(k) limit', limit_growth: 'Limit growth %/yr', roth_annual: 'Roth contributions $/yr',
  roth_growth: 'Roth growth %/yr', start_year: 'Plan starts', horizon_age: 'Show through age', 'retirement.replace_pct': 'Retirement spending (replace %)',
  'retirement.multiple': 'Target multiple', 'retirement.withdrawal_pct': 'Withdrawal %', 'retirement.spend_monthly': 'Spending in retirement $/month', 'balances.pretax': 'Manual pre-tax balance',
  'balances.roth': 'Manual Roth balance', 'balances.taxable': 'Manual taxable balance', 'balances.use_accounts': 'Use live balances',
  monthly: '$/month', end_year: 'ends after', inflates: 'grows with inflation', savings: 'is savings',
  k401_mode: '401(k) setup', employer: 'employer money', match_rate: 'match rate %', match_cap: 'match on up to % of pay', flat_needs: 'employer needs %',
};
const SKIP = new Set(['id', 'source_note', 'real_dollars', 'name']);
const MONEY = /(^|\.)(ss_monthly|pension_monthly|spend_monthly|salary|bonus|k401_limit|roth_annual|pretax|roth|taxable|monthly|starting_salary|current_401k)$/;
const show = (v, k = '') => (v === null || v === undefined || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'yes' : 'no')
  : typeof v === 'number' && MONEY.test(k) && !k.startsWith('returns.') ? fmt.money0(v) : String(v));

function flat(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj || {})) {
    if (SKIP.has(k) || Array.isArray(v)) continue;
    if (v && typeof v === 'object') flat(v, prefix + k + '.', out);
    else out[prefix + k] = v;
  }
  return out;
}

function planChanges(then, now) {
  // A blank 401(k) limit and the IRS figure typed in (older snapshots) both mean automatic: not a change.
  const auto = (p) => ({ ...p, k401_limit: isIrsLimit(p.k401_limit) ? null : p.k401_limit });
  then = auto(then); now = auto(now);
  const out = [];
  const cmp = (a, b, label) => {
    const fa = flat(a), fb = flat(b);
    for (const k of new Set([...Object.keys(fa), ...Object.keys(fb)])) {
      const x = fa[k], y = fb[k];
      if ((x ?? null) === (y ?? null) || (Number(x) === Number(y) && x !== '' && y !== '' && x !== null && y !== null && typeof x !== 'boolean')) continue;
      out.push({ label: label(k), from: show(x, k), to: show(y, k) });
    }
  };
  cmp(then, now, (k) => FIELD_LABEL[k] || k);
  const byName = (arr, i) => (arr || [])[i];
  const people = Math.max((then.people || []).length, (now.people || []).length);
  for (let i = 0; i < people; i++) {
    const a = byName(then.people, i), b = byName(now.people, i);
    const who = (b || a).name || `Person ${i + 1}`;
    if (!a || !b) { out.push({ label: who, from: a ? 'in the plan' : '—', to: b ? 'in the plan' : 'removed' }); continue; }
    cmp(a, b, (k) => `${who} · ${FIELD_LABEL[k] || k}`);
  }
  const ex = (p) => Object.fromEntries((p.expenses || []).map((e) => [e.name, e]));
  const ea = ex(then), eb = ex(now);
  for (const n of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
    if (!ea[n] || !eb[n]) { out.push({ label: `Budget item “${n}”`, from: ea[n] ? fmt.money0(ea[n].monthly) + '/mo' : '—', to: eb[n] ? fmt.money0(eb[n].monthly) + '/mo' : 'removed' }); continue; }
    cmp(ea[n], eb[n], (k) => `“${n}” · ${FIELD_LABEL[k] || k}`);
  }
  return out;
}

// A spreadsheet block's inputs next to the matching numbers in today's plan (first person).
function sheetChanges(block, now) {
  const p = (now.people || [])[0] || {};
  const pairs = [['Starting salary → salary', block.starting_salary, p.salary], ['Salary growth % → raise %/yr', block.salary_growth, p.salary_growth],
    ['Contribution % → 401(k) %', block.contribution_pct, p.k401_pct], ['401(k) growth % → pre-tax return %', block.growth_rate, (now.returns || {}).pretax],
    ['Current 401(k) → today’s pre-tax', block.current_401k, null]];
  const money = (v, label) => (typeof v === 'number' && /salary|401\(k\)$|pre-tax$/i.test(label) && !/%/.test(label) ? fmt.money0(v) : show(v));
  return pairs.filter(([, a]) => a !== null && a !== undefined).map(([label, a, b]) => ({ label, from: money(a, label), to: b === null || b === undefined ? 'see Starting balances' : money(b, label) }));
}

function historyCard(history) {
  const rows = history.map((r) => ({ ...r }));
  const box = h('div');
  const draw = () => {
    const tb = h('tbody', rows.map((r, i) => {
      const cell = (k, w = '110px') => {
        const el = numInput(r[k] ?? '', { class: 'input num sm', style: { width: w } });
        el.addEventListener('input', () => { r[k] = parseNum(el.value); });
        return h('td', el);
      };
      const person = input({ value: r.person || '', class: 'input sm', style: { width: '90px' } });
      person.addEventListener('input', () => { r.person = person.value; });
      return h('tr', cell('year', '70px'), h('td', person), cell('base'), cell('bonus', '90px'), cell('retirement_contrib'), cell('retirement_balance'),
        h('td', h('button.btn.sm.ghost', { 'aria-label': 'Remove', on: { click: () => { rows.splice(i, 1); draw(); } } }, icon('x'))));
    }));
    clear(box, h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Year'), h('th', 'Person'), h('th.num', 'Base salary'), h('th.num', 'Bonus'),
      h('th.num', '401(k) contributions'), h('th.num', '401(k) year-end balance'), h('th'))), tb)),
    h('div.row', { style: { marginTop: '10px' } },
      h('button.btn.sm', { on: { click: () => { const last = rows[rows.length - 1]; rows.push({ year: (last?.year || new Date().getFullYear()) + 1, person: last?.person || '' }); draw(); } } }, icon('plus'), 'Add year'),
      h('span.spacer'),
      h('button.btn.sm.primary', { on: { click: () => attempt(() => api.put('/income-history', { rows }), 'History saved') } }, 'Save history')));
  };
  draw();
  return card('Salary & 401(k) history', { sub: 'From your Primary savings sheet (ages mapped to years assuming age 26 in 2019). Balances show as actual points on the chart.' }, box);
}

// A new household's plan: one person per name from the Welcome page (setup), with placeholder numbers to edit.
function defaultPlan(names = []) {
  const y = new Date().getFullYear();
  const person = (name, i) => ({ id: `p${i + 1}`, name, birth_year: y - 35, salary: i ? 0 : 100000, bonus: 0, salary_growth: 3, k401_pct: 10, match_pct: 3, retire_age: 65, in_target: true });
  return {
    start_year: y, people: (names.length ? names : ['Me']).map(person),
    balances: { use_accounts: true, pretax: 0, roth: 0, taxable: 0 }, roth_annual: 7500, roth_growth: 0,
    returns: { pretax: 7, roth: 7, taxable: 4 }, tax_rate: 22, inflation: 2, k401_limit: null, limit_growth: 2,
    expenses: [], retirement: { replace_pct: 75, multiple: 25, withdrawal_pct: 4 }, include: { pretax: true, roth: true, taxable: true }, horizon_age: 75,
  };
}
