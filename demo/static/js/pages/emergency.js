import { api, accounts as loadAccounts, invalidate } from '../api.js';
import { h, add, clear, fmt, card, pageHead, tile, input, numInput, field, toast, attempt, parseNum, seg, icon, empty, confirmBox, adorn, flashSaved } from '../ui.js';
import { timelineChart } from '../charts.js';
import { go } from '../app.js';

const monthsText = (n) => (n === 1 ? 'complete month' : `${n} complete months`);
const monthDate = (ym, endOfMonth = false) => { const [y, m] = ym.split('-').map(Number); return endOfMonth ? new Date(y, m, 0) : new Date(y, m - 1, 1); };
const offsetDate = (thisMonth, n) => { const d = monthDate(thisMonth); return new Date(d.getFullYear(), d.getMonth() + n, 1); };
const inMonths = (n) => (n === 0 ? 'now' : n === 1 ? 'in 1 month' : `in ${n} months`);

// "Funded by May 2027 (in 7 months) · target Jun 2027 · 1 month to spare", or why it isn't.
function fundedText(g) {
  if (g.month === null) return h('span.danger-text', 'Not funded at this rate');
  const parts = [g.month === 0 ? 'Funded now' : `Funded by ${fmt.month(g.funded, true)} (${inMonths(g.month)})`];
  if (g.target_date) parts.push(`target ${fmt.month(g.target_date.slice(0, 7), true)}`);
  if (g.spare === null) return h('span', parts.join(' · '));
  const n = Math.abs(g.spare);
  return h('span', parts.join(' · ') + ' · ',
    g.spare >= 0 ? h('span', `${n} month${n === 1 ? '' : 's'} to spare`) : h('span.chip.warn', `${n} month${n === 1 ? '' : 's'} late`));
}

export async function render(root) {
  const [dash, cfg, goals, accts, ep] = await Promise.all([api.get('/dashboard?part=core'), api.get('/settings/emergency'), api.get('/goals'), loadAccounts(true), api.get('/emergency/plan')]);
  const ef = dash.emergency;
  cfg.target_months = cfg.target_months || [3, 6];
  const monthly = ef.monthly_expenses || 0;

  add(root, pageHead('Emergency fund & goals', 'Your Emergency Fund sheet, fed by live balances and real spending.'));
  if (cfg.source_note) {
    add(root, h('div.callout', h('div.row', h('span', { style: { flex: '1 1 300px' } }, cfg.source_note),
      h('button.btn.sm.ghost', { on: { click: async (e) => {
        const box = e.currentTarget.closest('.callout');
        delete cfg.source_note;
        await attempt(() => api.put('/settings/emergency', cfg));
        box.remove();
      } } }, 'Dismiss'))));
  }

  add(root, h('div.grid.cols-4',
    tile({ label: 'Emergency fund', value: fmt.money0(ef.balance), sub: `${ef.accounts.length} account(s)` }),
    tile({ label: 'Monthly expenses', value: fmt.money0(monthly), sub: ef.expense_mode === 'actual' && ef.actual_monthly ? `Average of the last ${monthsText(ef.actual_months)}` : (ef.actual_monthly ? `Manual · actual ${ef.actual_months}-month average ${fmt.money0(ef.actual_monthly)}` : 'Manual estimate') }),
    tile({ label: 'Months covered', value: ef.months_covered === null ? '—' : `${ef.months_covered}`, sub: `Target ${Math.max(...cfg.target_months)} months`,
      deltaDir: ef.months_covered !== null && ef.months_covered < Math.min(...cfg.target_months) ? 'down' : '' }),
    tile({ label: 'Free after reserve & goals', value: fmt.money0(ef.surplus_after_goals), deltaDir: ef.surplus_after_goals < 0 ? 'down' : 'up',
      sub: ef.surplus_after_goals < 0
        ? `Short by ${fmt.money0(-ef.surplus_after_goals)} after keeping ${Math.max(...cfg.target_months)} months and planned goals`
        : `Keeps ${Math.max(...cfg.target_months)} months + ${fmt.money0(ef.goals_total)} in goals` })));

  // ---- coverage bar with month ticks
  const maxMonths = Math.max(...cfg.target_months, ef.months_covered || 0, 1) * 1.1;
  const goalMonths = Math.max(...cfg.target_months);
  const cov = h('div.coverage.big', { role: 'meter', 'aria-label': 'Months of expenses covered', 'aria-valuemin': 0, 'aria-valuemax': goalMonths, 'aria-valuenow': ef.months_covered || 0 },
    h('span.coverage-fill' + (ef.months_covered !== null && ef.months_covered >= goalMonths ? '.good' : ''), { style: { width: `${Math.min(100, ((ef.months_covered || 0) / maxMonths) * 100)}%` } }),
    ...cfg.target_months.map((m) => h('i.coverage-tick', { style: { left: `${(m / maxMonths) * 100}%` } })),
    ...cfg.target_months.map((m) => h('span.coverage-label', { style: { left: `${(m / maxMonths) * 100}%` } }, `${m} mo · ${fmt.compact(m * monthly)}`)));

  // ---- the sheet's two-column table
  const cols = cfg.target_months;
  const open = goals.filter((g) => !g.done && g.from_emergency);
  const goalsTotal = open.reduce((s, g) => s + Math.max(0, g.target - g.saved), 0);
  const sheet = h('table.t', h('thead', h('tr', h('th'), ...cols.map((c) => h('th.num', `Keep ${c} months`)))),
    h('tbody',
      h('tr', h('td', 'Emergency fund total'), ...cols.map(() => h('td.num', fmt.money0(ef.balance)))),
      h('tr', h('td', 'Reserve'), ...cols.map((c) => h('td.num', '−' + fmt.money0(c * monthly)))),
      h('tr', h('td', 'Available'), ...cols.map((c) => h('td.num', fmt.money0(ef.balance - c * monthly)))),
      h('tr', h('td', 'Planned purchases'), ...cols.map(() => h('td.num', '−' + fmt.money0(goalsTotal))))),
    h('tfoot', h('tr', h('td', 'Left over'), ...cols.map((c) => { const v = ef.balance - c * monthly - goalsTotal; return h('td.num' + (v < 0 ? '.danger-text' : ''), fmt.money0(v)); }))));

  // ---- settings
  const mode = seg([{ value: 'manual', label: 'Manual' }, { value: 'actual', label: 'Actual spending' }], cfg.expense_mode || 'manual', (v) => { cfg.expense_mode = v; });
  const manual = numInput(cfg.monthly_expenses ?? '', { kind: 'money', style: { width: '130px' }, 'aria-label': 'Manual monthly expenses' });
  // Target months as chips: "3 mo ✕", "6 mo ✕", plus a small box to add one.
  let tmList = [...cfg.target_months];
  const tm = h('div.chip-input', { role: 'group', 'aria-label': 'Target months' });
  const drawTm = () => {
    const addBox = numInput('', { class: 'input num sm', kind: 'int', placeholder: 'months', style: { width: '76px' }, 'aria-label': 'Add a target (months)' });
    const addIt = () => { const n = parseNum(addBox.value); if (n && n > 0 && !tmList.includes(n) && tmList.length < 4) { tmList = [...tmList, n].sort((a, b) => a - b); drawTm(); } };
    addBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addIt(); } });
    clear(tm, tmList.map((m) => h('button.chip.filter-chip', { type: 'button', 'aria-label': `Remove the ${m}-month target`, on: { click: () => { if (tmList.length > 1) { tmList = tmList.filter((x) => x !== m); drawTm(); } } } }, `${m} mo`, icon('x'))),
      tmList.length < 4 ? [addBox, h('button.btn.sm', { type: 'button', on: { click: addIt } }, icon('plus'), 'Add')] : null);
  };
  drawTm();
  const settings = h('div.stack',
    h('div.row', h('span.ink2', 'Monthly expenses from'), mode),
    h('div.form-grid', field('Manual monthly expenses', adorn(manual, '$'), ef.actual_monthly ? `Your actual ${ef.actual_months}-month average: ${fmt.money0(ef.actual_monthly)}` : 'Your sheet used $7,000'), h('div.field', 'Target months', tm)),
    h('div', h('button.btn.primary.sm', { on: { click: async () => {
      cfg.monthly_expenses = parseNum(manual.value);
      cfg.target_months = tmList.filter((n) => n && n > 0).slice(0, 4);
      if (!cfg.target_months.length) cfg.target_months = [3, 6];
      await attempt(() => api.put('/settings/emergency', cfg), 'Saved');
      go('/emergency');
    } } }, 'Save')));

  // ---- which accounts count
  const candidates = accts.filter((a) => !a.is_liability && ['checking', 'savings', 'cash', 'insurance', 'investment', 'other_asset'].includes(a.type));
  const acctList = candidates.length ? h('div.list-acct', candidates.map((a) => {
    const cb = h('input', { type: 'checkbox', checked: !!a.emergency_fund, 'aria-label': `Count ${a.name}` });
    cb.addEventListener('change', async () => { await attempt(() => api.patch(`/accounts/${a.id}`, { emergency_fund: cb.checked })); invalidate(); go('/emergency'); });
    return h('label.item', { style: { cursor: 'pointer' } }, cb, h('span.name', a.name, h('span.muted.small', ' · ' + a.type_label)), h('span.num', a.balance === null ? '—' : fmt.money0(a.balance)));
  })) : empty('Add your savings accounts (and any whole life cash value) on the Accounts page, then tick “Part of emergency fund”.', h('button.btn.sm', { on: { click: () => go('/accounts') } }, 'Accounts'));

  add(root, h('div.grid.cols-2',
    card('Coverage', { sub: 'Ticks mark your targets' }, cov, h('div', { style: { marginTop: '14px' } }, sheet)),
    card('What counts', { sub: 'Tick the accounts that make up the fund' }, acctList, h('hr', { style: { border: 0, borderTop: '1px solid var(--grid)', margin: '14px 0' } }), settings)));

  const planBox = h('div');
  add(root, h('div', card('Saving plan', { sub: 'Refill the fund to its higher target, then the goals by date' }, planBox)));
  const plan = { data: ep };
  async function refreshPlan() { plan.data = await api.get('/emergency/plan'); drawPlan(); if (redrawGoals) redrawGoals(); }
  let redrawGoals = null;
  function drawPlan() {
    const p = plan.data;
    const f = p.fund;
    const ovr = numInput(p.override ?? '', { class: 'input num sm', kind: 'money', style: { width: '116px' }, 'aria-label': 'Monthly saving', placeholder: p.estimate !== null ? Math.round(p.estimate).toLocaleString('en-US') : '0' });
    const saveOvr = async (value) => {
      cfg.monthly_saving = value; // the settings form below saves this same object
      await attempt(() => api.put('/settings/emergency', cfg), value === null ? 'Using the estimate' : 'Saved');
      refreshPlan();
    };
    const how = p.override !== null
      ? `You set this.${p.estimate !== null ? ` The estimate from your fund accounts is ${fmt.money0(p.estimate)} (${p.estimate_months}-month average).` : ''}`
      : p.estimate !== null ? `Estimated: the average net flow into your emergency fund accounts over the last ${monthsText(p.estimate_months)}.`
        : 'No estimate yet: the fund accounts need a complete month of transactions. Type an amount.';
    const fundLine = !f.below ? h('div', h('strong', 'The fund is at its target'), ` (${fmt.money0(f.target_hi)}).`)
      : f.hi_month === null ? h('div', h('strong.danger-text', 'Not refilled at this rate'), ` · ${fmt.money0(f.target_hi - f.balance)} short of ${fmt.money0(f.target_hi)}.`)
        : h('div', h('strong', `Fully funded by ${fmt.month(f.hi_date, true)}`), ` (${inMonths(f.hi_month)}) · ${fmt.money0(f.target_hi - f.balance)} to go`,
          f.lo_month ? ` · lower target (${fmt.money0(f.target_lo)}) by ${fmt.month(f.lo_date, true)}` : '');

    // timeline: the fund refill, then each goal
    const horizonN = Math.max(12, ...p.goals.map((g) => (g.month ?? 0) + 2), (f.hi_month ?? 0) + 2,
      ...p.goals.filter((g) => g.target_date).map((g) => { const t = monthDate(g.target_date.slice(0, 7)), c = monthDate(p.this_month); return (t.getFullYear() - c.getFullYear()) * 12 + t.getMonth() - c.getMonth() + 2; }));
    const end = offsetDate(p.this_month, Math.min(horizonN, 120));
    const span = (start, month) => ({ from: offsetDate(p.this_month, Math.max((start ?? 0) - 1, 0)), to: month === null ? null : offsetDate(p.this_month, month) });
    const rows = [];
    if (f.below) {
      rows.push({ name: 'Emergency fund', ...span(f.start, f.hi_month), color: 'var(--s1)', milestone: f.lo_month ? offsetDate(p.this_month, f.lo_month) : null,
        tip: [{ name: 'to reach the higher target', value: f.hi_date ? fmt.month(f.hi_date, true) : 'not at this rate' }] });
    }
    for (const g of p.goals) {
      rows.push({ name: g.name, ...span(g.start, g.month), color: 'var(--s1)',
        tick: g.target_date ? monthDate(g.target_date.slice(0, 7), true) : null,
        tip: [{ name: 'funded', value: g.funded ? fmt.month(g.funded, true) : 'not at this rate' }, ...(g.target_date ? [{ name: 'target', value: fmt.month(g.target_date.slice(0, 7), true) }] : [])] });
    }
    const chart = h('div');
    const lg = rows.length ? timelineChart(chart, rows, { end, milestoneLabel: 'Lower target' }) : null;
    const list = p.goals.length ? h('div.table-wrap', h('table.t.compact', h('tbody', p.goals.map((g) => h('tr',
      h('td', h('strong', g.name), h('div.small.muted', `${fmt.money0(g.need)} to go of ${fmt.money0(g.target)}`)), h('td.small', fundedText(g))))))) : null;
    clear(planBox,
      h('div.row', { style: { marginBottom: '8px' } },
        h('span.ink2', 'Monthly saving'), h('strong', { style: { fontSize: '20px' } }, fmt.money0(p.monthly_saving)), h('span.spacer'),
        h('span.small.ink2', 'Set it:'), adorn(ovr, '$'),
        h('button.btn.sm', { on: { click: () => { const v = parseNum(ovr.value); if (v === null) { toast('Type an amount, or use the estimate', 'error'); return; } saveOvr(v); } } }, 'Save'),
        p.override !== null ? h('button.btn.sm.ghost', { on: { click: () => saveOvr(null) } }, 'Use the estimate') : null),
      h('p.small.muted', { style: { marginTop: 0 } }, how),
      h('div', { style: { marginBottom: '12px' } }, fundLine),
      rows.length ? [lg, chart] : empty('Nothing to fund: the fund is at its target and there are no open goals from it.'),
      list ? h('div', { style: { marginTop: '12px' } }, list) : null,
      p.goals.length ? h('p.small.muted', { style: { marginTop: '8px' } }, 'Goals with the earliest date get the money first; goals without a date go last, in list order. Only goals marked “from fund” are in this plan.') : null);
  }
  drawPlan();

  const gc = goalsCard(goals, refreshPlan, () => plan.data);
  redrawGoals = gc._redraw;
  add(root, gc);
}

function goalsCard(goals, onChange = () => {}, planData = () => null) {
  const box = h('div');
  let justDone = null;
  const draw = () => {
    if (!goals.length) { clear(box, empty({ icon: 'flag', title: 'No goals yet', text: 'Add something you’re saving for, with a target and a date.' })); return; }
    const pg = new Map(((planData() || {}).goals || []).map((x) => [x.id, x]));
    // Open goals first, then a "Done" group.
    const ordered = [...goals.filter((g) => !g.done), ...goals.filter((g) => g.done)];
    const firstDone = ordered.find((g) => g.done);
    const tb = h('tbody', ordered.flatMap((g) => {
      const save = async (patch) => { Object.assign(g, patch); await attempt(() => api.patch(`/goals/${g.id}`, patch)); onChange(); };
      const name = input({ value: g.name, class: 'inline-edit', 'aria-label': 'Goal name' });
      name.addEventListener('change', async () => { await save({ name: name.value }); flashSaved(name); });
      const target = numInput(g.target, { class: 'input num sm', kind: 'money', style: { width: '104px' }, 'aria-label': `Target for ${g.name}` });
      target.addEventListener('change', () => { save({ target: parseNum(target.value) || 0 }); draw(); });
      const saved = numInput(g.saved, { class: 'input num sm', kind: 'money', style: { width: '104px' }, 'aria-label': `Saved for ${g.name}` });
      saved.addEventListener('change', () => { save({ saved: parseNum(saved.value) || 0 }); draw(); });
      const date = h('input.input.sm', { type: 'date', value: g.target_date || '' });
      date.addEventListener('change', () => save({ target_date: date.value || null }));
      const fromEf = h('input', { type: 'checkbox', checked: !!g.from_emergency });
      fromEf.addEventListener('change', () => save({ from_emergency: fromEf.checked }));
      const done = h('input', { type: 'checkbox', checked: !!g.done });
      done.addEventListener('change', () => { justDone = done.checked ? g.id : null; save({ done: done.checked }); draw(); });
      const pct = g.target ? Math.min(1, g.saved / g.target) : 0;
      const p = pg.get(g.id);
      const by = g.done ? 'Done' : pct >= 1 ? 'Funded' : p ? (p.month === null ? 'Not funded at this rate' : `Funded by ${fmt.month(p.funded, true)}`) : (g.from_emergency ? '' : 'Not from the fund');
      const row = h('tr' + (g.done ? '.dim' : '') + (justDone === g.id ? '.just-done' : ''), h('td', name), h('td.num', target), h('td.num', saved),
        h('td', { style: { width: '20%' } }, h('div.goal-meter', h('div.meter.goal' + (pct >= 1 ? '.good' : ''), { role: 'meter', 'aria-label': `${g.name}: saved`, 'aria-valuemin': 0, 'aria-valuemax': g.target || 0, 'aria-valuenow': g.saved || 0 },
          h('span', { style: { width: pct * 100 + '%' } })), h('span.small' + (p && p.month === null && !g.done ? '.danger-text' : '.muted'), by))),
        h('td', date), h('td', h('label.check', fromEf, 'from fund')), h('td', h('label.check', done, 'done')),
        h('td', h('button.btn.sm.ghost', { 'aria-label': 'Delete goal', on: { click: async () => {
          if (!(await confirmBox('Delete goal?', g.name))) return;
          await attempt(() => api.del(`/goals/${g.id}`)); goals.splice(goals.indexOf(g), 1); draw(); onChange();
        } } }, icon('trash'))));
      return g === firstDone ? [h('tr.group-row', h('td', { colspan: 8 }, 'Done')), row] : [row];
    }));
    justDone = null;
    clear(box, h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Goal'), h('th.num', 'Target'), h('th.num', 'Saved'), h('th', 'Progress'), h('th', 'By'), h('th', 'Funding'), h('th'), h('th'))), tb)));
  };
  draw();
  const add = h('button.btn.sm', { on: { click: async () => {
    const r = await attempt(() => api.post('/goals', { name: 'New goal', target: 0, from_emergency: true }));
    goals.push({ id: r.id, name: 'New goal', target: 0, saved: 0, from_emergency: 1, done: 0, target_date: null });
    draw(); onChange();
  } } }, icon('plus'), 'Add goal');
  const c = card('Planned purchases & goals', { sub: 'Goals marked “from fund” are subtracted from what’s free', actions: add }, box);
  c._redraw = draw; // the page redraws the goals when the saving plan changes
  return c;
}
