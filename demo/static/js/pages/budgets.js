import { api } from '../api.js';
import { h, add, clear, fmt, card, pageHead, tile, numInput, parseNum, attempt, thisMonth, toast, monthNav, busy, adorn, modal, icon, flashSaved, confirmBox } from '../ui.js';
import { miniColumns } from '../charts.js';
import { budgetMeter as meter, budgetLevel, LEVEL_COLOR, LEVEL_LABEL } from '../budget.js';
import { setLeaveGuard, go } from '../app.js';
import { renderAhead, aheadLine } from './ahead.js';
import { shiftMonth } from '../ui.js';

// Two tabs (v1.49): Budget (the monthly budgets) and Month ahead (pages/ahead.js), sharing the month picker.
function tabs(tab, month) {
  const to = (t) => go('/budgets' + (t === 'ahead' ? '?t=ahead' : '') + (month !== thisMonth() ? (t === 'ahead' ? '&' : '?') + 'month=' + month : ''));
  return h('div.pill-tabs', { role: 'tablist', 'aria-label': 'Budgets sections' },
    [['budget', 'Budget'], ['ahead', 'Month ahead']].map(([k, label]) => h('button' + (k === tab ? '.on' : ''), { type: 'button', role: 'tab', 'aria-selected': String(k === tab),
      on: { click: () => { if (k !== tab) to(k); } } }, label)));
}

export async function render(root, params) {
  if (params.t === 'ahead') {
    let m = params.month || thisMonth();
    if (m > shiftMonth(thisMonth(), 1)) m = shiftMonth(thisMonth(), 1);
    const box = h('div.stack');
    add(root, pageHead('Budgets', 'When paychecks and other regular income land and when costs reach checking, and how much is safe to move to savings.', monthNav(m, '/budgets?t=ahead', { ahead: 1 })),
      tabs('ahead', m), box);
    await renderAhead(box, m);
    return;
  }
  const month = params.month && params.month <= thisMonth() ? params.month : thisMonth();
  const d = await api.get('/budgets?month=' + month);
  const rows = d.rows;
  const inputs = new Map();
  let showAll = false;
  let levelFilter = null; // one of under / near / hit / over: show only those rows
  const isCurrent = month === thisMonth();

  const nav = monthNav(month, '/budgets');
  const planBox = h('div');
  const aheadBox = h('div');
  const heldBox = h('div');
  const tiles = h('div.grid.cols-3');
  const chips = h('div.level-chips');
  const table = h('div.table-wrap');
  const tableFoot = h('div.row.small.muted', { style: { marginTop: '10px' } });

  // ---- unsaved changes: the Save button says so, and leaving the page asks first
  const saved = (r) => r.budget || null;
  const typed = (r) => { const inp = inputs.get(r.category_id); return inp ? (parseNum(inp.value) || null) : saved(r); };
  const dirty = () => rows.some((r) => typed(r) !== saved(r));
  const saveBtn = h('button.btn', { on: { click: () => busy(saveBtn, save) } });
  let justSaved = false; // "Saved ✓" for a moment after saving
  function markDirty() {
    const on = dirty();
    saveBtn.classList.toggle('primary', on);
    clear(saveBtn, on ? ['Save changes', h('span.dirty-dot', { 'aria-hidden': 'true' })] : justSaved ? [icon('check'), 'Saved'] : 'Save budgets');
    saveBtn.setAttribute('aria-label', on ? 'Save changes (some budgets aren’t saved yet)' : 'Save budgets');
  }
  setLeaveGuard(async () => {
    const r = await modal('Unsaved budget changes', h('p.ink2', 'You changed budgets that aren’t saved yet.'), { actions: [
      { label: 'Discard', value: 'discard' }, { label: 'Stay here', value: false },
      { label: 'Save', primary: true, enter: true, onClick: async () => { await save(); return 'save'; } }] });
    return r === 'discard' || r === 'save';
  }, dirty);

  async function save() {
    const items = rows.map((r) => ({ category_id: r.category_id, amount: parseNum(inputs.get(r.category_id).value) }));
    await attempt(() => api.put('/budgets', { items }), 'Budgets saved');
    items.forEach((it, i) => { rows[i].budget = it.amount || null; });
    justSaved = true;
    setTimeout(() => { justSaved = false; markDirty(); }, 1500);
    draw();
  }
  const avgName = `${d.avg_months}-month average`;
  function fillFromAverage() {
    let n = 0;
    for (const r of rows) {
      const inp = inputs.get(r.category_id);
      if (!parseNum(inp.value) && r.avg3 > 0) { inp.value = String(Math.ceil(r.avg3 / 10) * 10); n++; }
    }
    if (n) { showAll = true; draw(); }
    toast(n ? `Filled ${n} budget(s) from your ${avgName}s. Review, then Save.` : 'No empty budgets with spending history to fill.');
  }

  add(root, pageHead('Budgets', 'Monthly budgets apply to every month. Spending is netted against refunds.', nav,
    h('button.btn', { disabled: !d.avg_months, title: 'Averages use complete months only', on: { click: fillFromAverage } }, `Fill from ${avgName}`),
    saveBtn), tabs('budget', month), aheadBox, heldBox, planBox, tiles, card(null, {}, chips, table, tableFoot));
  aheadLine(month).then((el) => { if (el) clear(aheadBox, el); });

  // The plan as stacked figures: Normal month − Budgets = Planned saving; and this month's take-home − spending.
  function drawPlan(budgetTotal) {
    const p = d.plan;
    const fig = (label, value, cls = '') => h('div.fig', h('div.fig-label', label), h('div.fig-value' + cls, value));
    const op = (s) => h('div.fig-op', { 'aria-hidden': 'true' }, s);
    const left = h('div.plan-side',
      h('div.plan-title', 'The plan, every month'),
      h('div.plan-eq', fig('Normal month', p.normal_monthly ? fmt.money0(p.normal_monthly) : '—'), op('−'), fig('Budgets', fmt.money0(budgetTotal)), op('='),
        fig('Planned saving', p.normal_monthly ? fmt.signed(p.normal_monthly - budgetTotal) : '—', p.normal_monthly && p.normal_monthly - budgetTotal < 0 ? '.danger-text' : '')),
      h('div.small.muted', p.normal_monthly ? 'Normal month = your paychecks and other regular income in a typical month (see Overview). Spending outside budgets comes out of the planned saving too.'
        : 'The normal month shows once a few paychecks are in the Paycheck category, or Social Security or pension deposits in theirs.'));
    const right = h('div.plan-side',
      h('div.plan-title', `${fmt.month(month, true)}${isCurrent ? ' so far' : ''}`),
      h('div.plan-eq', fig('Take-home', fmt.money0(p.income)), op('−'), fig('Spending', fmt.money0(p.spending)), op('='),
        fig('Left', fmt.signed(p.left), p.left < 0 ? '.danger-text' : '')),
      h('div.small.muted', 'Take-home leaves out 401(k) money taken from paychecks, like the normal month'
        + (p.extra_total ? `; this month has an extra payday (+${fmt.money0(p.extra_total)})` : '') + '.'));
    clear(planBox, card('Plan', {}, h('div.plan-line', left, right)));
  }

  function draw() {
    const budgeted = rows.filter((r) => r.budget);
    const tb = budgeted.reduce((s, r) => s + r.budget, 0);
    const spentIn = budgeted.reduce((s, r) => s + r.spent, 0);
    const elseSpent = d.total_spent - spentIn;
    drawPlan(tb);
    clear(tiles,
      tile({ label: 'Budgeted', value: fmt.money0(tb), num: tb, format: fmt.money0, sub: `${budgeted.length} categories` }),
      tile({ label: 'Spent in budgeted categories', value: fmt.money0(spentIn), num: spentIn, format: fmt.money0, sub: `${fmt.money0(d.total_spent)} across all spending` }),
      tile({ label: tb - spentIn >= 0 ? 'Left this month' : 'Over budget', value: fmt.money0(Math.abs(tb - spentIn)), num: Math.abs(tb - spentIn), format: fmt.money0,
        extra: tb ? meter(spentIn, tb, 'All budgets', { slim: true }) : null, sub: tb ? fmt.pct(spentIn / tb) + ' used' : null }));

    // A finished month where every budget held is worth a word.
    const held = !isCurrent && budgeted.length && budgeted.every((r) => budgetLevel(r.spent, r.budget) !== 'over');
    clear(heldBox, held ? h('div.callout.good.milestone', h('div.row', icon('sparkle'), h('span', h('strong', `Every budget held in ${fmt.month(month, true).split(' ')[0]}.`),
      ` ${budgeted.length} budget${budgeted.length === 1 ? '' : 's'}, ${fmt.money0(tb - spentIn)} to spare.`))) : null);

    // Summary chips: how many budgets are on track, close, hit, over. Each one filters the table.
    const counts = { under: 0, near: 0, hit: 0, over: 0 };
    for (const r of budgeted) counts[budgetLevel(r.spent, r.budget)] += 1;
    if (levelFilter && !counts[levelFilter]) levelFilter = null;
    clear(chips, budgeted.length ? Object.entries(counts).filter(([, n]) => n).map(([lv, n]) => h('button.chip.level-chip' + (levelFilter === lv ? '.on' : ''), {
      type: 'button', 'aria-pressed': String(levelFilter === lv), title: levelFilter === lv ? 'Show every budget again' : `Show only budgets that are ${LEVEL_LABEL[lv]}`,
      on: { click: () => { levelFilter = levelFilter === lv ? null : lv; draw(); } },
    }, h('span.status-dot', { style: { background: LEVEL_COLOR[lv] } }), `${n} ${LEVEL_LABEL[lv]}`)) : null,
    levelFilter ? h('button.btn.sm.ghost', { type: 'button', on: { click: () => { levelFilter = null; draw(); } } }, 'Show all') : null);

    const labels = d.hist_months.map((m) => fmt.month(m));
    const groups = new Map();
    for (const r of rows) { if (!groups.has(r.grp)) groups.set(r.grp, []); groups.get(r.grp).push(r); }
    const tbody = h('tbody');
    let hidden = 0;
    for (const [g, rs] of groups) {
      const visible = rs.filter((r) => (levelFilter ? r.budget && budgetLevel(r.spent, r.budget) === levelFilter
        : showAll || r.active || r.budget || parseNum(inputs.get(r.category_id)?.value)));
      if (!levelFilter) hidden += rs.length - visible.length;
      if (!visible.length) continue;
      const gb = rs.filter((r) => r.budget);
      const gBudget = gb.reduce((s, r) => s + r.budget, 0), gSpent = gb.reduce((s, r) => s + r.spent, 0);
      tbody.appendChild(gb.length
        ? h('tr.group-row', h('td', g), h('td.num', fmt.money0(gBudget)), h('td.num', fmt.money0(gSpent)), h('td', meter(gSpent, gBudget, g)),
          h('td.num' + (gBudget - gSpent < 0 ? '.danger-text' : ''), fmt.money0(gBudget - gSpent)), h('td'), h('td'))
        : h('tr.group-row', h('td', { colspan: 7 }, g)));
      for (const r of visible) {
        let inp = inputs.get(r.category_id);
        if (!inp) { inp = newInput(r); }
        tbody.appendChild(h('tr',
          h('td', r.name, d.mortgage && r.category_id === d.mortgage.category_id ? mortgageSwitch() : null),
          h('td.num', inp.parentElement && inp.parentElement.classList.contains('input-wrap') ? inp.parentElement : adorn(inp, '$')),
          h('td.num', fmt.money0(r.spent)),
          h('td', { style: { width: '24%' } }, r.budget ? meter(r.spent, r.budget, r.name) : h('span.muted.small', 'no budget')),
          h('td.num' + (r.budget && r.budget - r.spent < 0 ? '.danger-text' : ''), r.budget ? fmt.money0(r.budget - r.spent) : ''),
          h('td', d.hist_months.length ? miniColumns(r.hist, labels, { marker: r.budget, title: r.name, color: 'var(--neutral-fill)' }) : null),
          h('td.num.muted', r.avg3 ? fmt.money0(r.avg3) : '')));
      }
    }
    const foot = levelFilter ? null : h('tfoot', h('tr',
      h('td', { colspan: 2 }, 'Everything else', h('div.small.muted', { style: { fontWeight: 400 } }, 'Spending in categories without a budget, plus anything uncategorized')),
      h('td.num', fmt.money0(elseSpent)), h('td'), h('td'), h('td'), h('td')));
    // Inputs for hidden rows still exist, so Save keeps their budgets.
    for (const r of rows) if (!inputs.has(r.category_id)) newInput(r);
    clear(table, h('table.t', h('thead', h('tr', h('th', 'Category'), h('th.num', 'Monthly budget'), h('th.num', 'Spent'), h('th', 'Progress'), h('th.num', 'Left'),
      h('th', { title: d.hist_months.length ? `Complete months: ${labels.join(', ')}` : 'No complete months yet' }, 'Last 3 months'),
      h('th.num', `${d.avg_months}-mo avg`))), tbody, foot));
    clear(tableFoot,
      h('span', levelFilter ? `Showing budgets that are ${LEVEL_LABEL[levelFilter]}.` : hidden ? `${hidden} categories with no budget and no recent spending are hidden.` : 'Showing every category.'),
      h('span.spacer'),
      !levelFilter && (hidden || showAll) ? h('button.btn.sm', { on: { click: () => { showAll = !showAll; draw(); } } }, showAll ? 'Hide unused' : 'Show all') : null);
    markDirty();
  }
  // Housing splits each mortgage payment; principal pays down the loan, so it counts as saving unless this is on.
  function mortgageSwitch() {
    const m = d.mortgage;
    const box = h('input', { type: 'checkbox', checked: m.full });
    box.addEventListener('change', async () => {
      if (dirty() && !(await confirmBox('Unsaved budget changes', 'Changing this redraws the page, and budgets you haven’t saved will go back.', 'Continue', { danger: false }))) {
        box.checked = m.full;
        return;
      }
      await attempt(() => api.put('/settings/budget', { mortgage_full: box.checked }),
        box.checked ? 'Budgets now count the whole mortgage payment' : 'Budgets now count interest and escrow only');
      render(clear(root), params);
    });
    return h('div.small.muted', { style: { fontWeight: 400, marginTop: '4px' } },
      h('label.row', { style: { gap: '6px' } }, box, 'Count the whole payment'),
      m.full ? `Includes ${fmt.money0(m.principal)} principal this month.`
        : m.principal ? `${fmt.money0(m.principal)} principal this month counts as saving.` : 'Principal counts as saving.');
  }
  function newInput(r) {
    const inp = numInput(r.budget ?? '', { class: 'input num sm', kind: 'money', style: { width: '104px' }, 'aria-label': `Budget for ${r.name}` });
    inp.addEventListener('input', markDirty);
    inputs.set(r.category_id, inp);
    return inp;
  }
  draw();
}
