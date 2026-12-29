// Month ahead (v1.49): the Budgets page's second tab. When paychecks land and when costs reach checking, the
// tightest point, and how much is safe to move to savings before the next payday (v1.49.1: this month's view runs to
// 45 days from today). The math is in ahead.py; this only draws it.
import { api } from '../api.js';
import { h, add, clear, fmt, card, empty, icon, attempt, numInput, parseNum, adorn, modal, toast, busy, linkAction, todayISO } from '../ui.js';
import { lineChart } from '../charts.js';

const short = (iso) => fmt.date(iso, { month: 'short', day: 'numeric' });
const wday = (iso) => fmt.date(iso, { weekday: 'short' });
const money = (v) => (v > 0 ? '+' : '') + fmt.money(v);
// "until payday Jan 1" when there is a payday to wait for, else "through Jan 31"
// 'paycheck', 'Social Security', 'pension': what the next regular deposit is called in a sentence
const payWord = (l) => (!l || /^Paycheck/.test(l) ? 'paycheck' : l === 'Social Security' ? l : l.toLowerCase());
const keepsUntil = (f) => (f.safe.next_payday ? `until your ${short(f.safe.next_payday)} ${payWord(f.safe.next_label)}` : `through ${short(f.safe.until)}`);

export async function renderAhead(box, month) {
  const f = await api.get('/ahead?month=' + month);
  const reload = () => renderAhead(box, month);
  if (f.empty) {
    clear(box, card(null, {}, empty({ icon: 'bank', title: 'No checking account yet', text: 'Month ahead follows a checking account. Add one or connect your bank on Accounts.' })));
    return;
  }
  clear(box, f.checking.stale ? staleNote(f) : null, summaryCard(f, month, reload), ...f.periods.map((p) => periodCard(p, f, reload)), footCard(f, month, reload));
}

function staleNote(f) {
  return h('div.callout.warn', h('b', 'Bank data is behind. '),
    `${f.checking.accounts.join(', ')} was last updated ${short(f.checking.stale)}. Sync your banks, or fix the connection at SimpleFIN, before trusting these numbers.`);
}

function summaryCard(f, month, reload) {
  const chart = h('div');
  const cur = f.mode === 'current';
  const s = f.safe;
  const cushion = numInput(f.cushion, { kind: 'money', 'aria-label': 'Cushion to keep in checking', style: { width: '90px' } });
  cushion.addEventListener('change', async () => {
    const v = parseNum(cushion.value);
    if (v === null || v < 0) return;
    await attempt(() => api.put('/ahead/settings', { cushion: v }));
    reload();
  });
  const fig = (label, value, sub) => h('div.fig', h('div.fig-label', label), h('div.fig-value', value), sub ? h('div.small.muted', sub) : null);
  const top = h('div.ahead-figs',
    fig('Checking today', fmt.money0(f.checking.balance), f.checking.accounts.join(', ')),
    f.low ? fig(f.mode === 'past' ? 'Lowest point' : 'Tightest point ahead', fmt.money0(f.low.balance), short(f.low.date)) : null,
    f.mode !== 'past' ? fig('Safe to move now', h('span' + (s.uncertain ? '.muted' : ''), fmt.money0(s.amount) + (s.uncertain ? '?' : '')),
      `keeps ${fmt.money0(f.cushion)} ${keepsUntil(f)}`) : null);
  const moveBtn = h('button.btn.primary', { type: 'button', disabled: !f.savings.length, on: { click: () => moveDialog(f, reload) } }, icon('piggy'), 'Move to savings…');
  const actions = f.mode !== 'past' ? h('div.row.wrap', { style: { gap: '10px', alignItems: 'center' } }, moveBtn,
    h('label.row.tight.small.ink2', { style: { alignItems: 'center', gap: '6px' } }, 'Cushion', adorn(cushion, '$'))) : null;
  const legend = h('div.legend', h('span.key', h('span.ln', { style: { background: 'var(--s1)' } }), 'Checking so far'),
    f.mode !== 'past' ? h('span.key', h('span.ln.dash'), 'Expected') : null,
    f.mode !== 'past' ? h('span.key', h('span.ln', { style: { background: 'var(--muted)' } }), 'Cushion') : null);
  const el = card(fmt.month(month, true) + (cur ? ' ahead' : ''), {
    sub: f.mode === 'past' ? 'What happened in checking'
      : `${f.safe.next_label && !/^Paycheck/.test(f.safe.next_label) ? 'Regular income' : 'Paychecks'} and costs as they reach checking${cur ? `, through ${short(f.view_end)} (45 days from today)` : ''}. The app never moves money.`,
  }, top, legend, chart, actions,
  s.uncertain && f.mode !== 'past' ? h('p.small.muted', { style: { margin: 0 } }, 'Marked with ? because the bank data is behind.') : null);
  requestAnimationFrame(() => {
    const pt = (p) => ({ x: new Date(p.date + 'T12:00:00'), y: p.balance });
    const done = f.series.filter((p) => !p.expected).map(pt);
    const exp = f.series.filter((p, i, a) => p.expected || (a[i + 1] && a[i + 1].expected)).map(pt);
    const paydays = f.periods.filter((p) => p.payday).map((p) => ({ x: new Date(p.payday.date + 'T12:00:00'), label: 'Pay' }));
    lineChart(chart, {
      series: [{ name: 'Checking', color: 'var(--s1)', points: done }, { name: 'Expected', color: 'var(--s1)', dash: true, points: exp }].filter((x) => x.points.length),
      height: 150, titleFormat: (x) => fmt.date(x.toISOString().slice(0, 10), { weekday: 'short', month: 'short', day: 'numeric' }),
      refs: f.mode !== 'past' ? [{ value: f.cushion, label: `cushion ${fmt.money0(f.cushion)}` }] : [], annotations: paydays,
    });
  });
  return el;
}

function periodCard(p, f, reload) {
  const title = p.payday ? `${wday(p.payday.date)} ${short(p.payday.date)} · ${p.payday.label} ${money(p.payday.amount)}${p.payday.expected ? ' expected' : ''}`
    : `${short(p.start)}–${short(p.end)}`;
  const list = h('div.ahead-list');
  if (p.payday) for (const r of p.payday.rows) add(list, row(r, f, reload));
  for (const r of p.rows) add(list, row(r, f, reload));
  if (p.spent) {
    const inner = h('div.ahead-list.hidden', p.spent.rows.map((r) => row(r, f, reload)));
    const btn = h('button.ahead-row.ahead-sum', { type: 'button', 'aria-expanded': 'false', on: { click: () => {
      inner.classList.toggle('hidden'); btn.setAttribute('aria-expanded', String(!inner.classList.contains('hidden')));
    } } },
    h('span.ahead-date', ''), h('span.ahead-name', `Spent so far: ${p.spent.count} purchase${p.spent.count === 1 ? '' : 's'}`, h('span.small.muted', ' · show')), h('span.ahead-amt', fmt.money(-p.spent.amount)));
    add(list, btn, inner);
  }
  if (p.everyday) {
    add(list, h('div.ahead-row.expected', { role: 'button', tabindex: 0, on: { click: () => editDialog({ key: p.everyday.key, date: p.everyday.date, amount: p.everyday.amount, orig_amount: p.everyday.orig_amount,
      name: 'Everyday spending', source: 'everyday', edited: p.everyday.edited }, f, reload) } },
    h('span.ahead-date', ''), h('span.ahead-name', 'Everyday spending', h('span.small.muted', ` · groceries, gas, eating out… ~${fmt.money0(p.everyday.per_day * 7)}/week for ${p.everyday.days} day${p.everyday.days === 1 ? '' : 's'}${p.everyday.edited ? ' · changed' : ''}`)),
    h('span.ahead-amt', '~' + fmt.money(p.everyday.amount))));
  }
  if (!list.children.length) add(list, h('p.small.muted', { style: { margin: '4px 0' } }, 'Nothing expected.'));
  const low = p.low ? h('div.ahead-low', icon('arrow-down-right'), `Lowest ${p.payday || p.end < f.today ? 'in this stretch' : `before the next ${payWord(f.safe.next_label)}`}: `,
    h('strong' + (p.low.balance < f.cushion ? '.danger-text' : ''), fmt.money0(p.low.balance)), ` on ${short(p.low.date)}`) : null;
  return card(title, { sub: p.start_balance !== null ? `Checking at the start: ${fmt.money0(p.start_balance)}` : null }, list, low);
}

function row(r, f, reload) {
  const exp = r.status === 'expected' || r.status === 'late';
  const sub = [];
  if (r.account) sub.push(r.account);
  if (exp && r.via_card && r.hits) sub.push(`from checking ~${short(r.hits)}`);
  if (r.source === 'plan') sub.push('planned');
  else if (r.status === 'expected' && r.date <= f.today) sub.push(r.amount > 0 ? 'not in yet' : 'not seen yet');
  if (r.varies) sub.push('varies');
  if (r.edited) sub.push('changed');
  if (r.source === 'cards') sub.push('your usual few days');
  const chip = r.skipped ? h('span.chip', 'skipped') : r.status === 'late' ? h('span.chip.warn', 'Late?') : r.status === 'pending' ? h('span.chip', 'pending')
    : exp ? null : null;
  const amt = (exp && (r.varies || r.source === 'cards') ? '~' : '') + money(r.amount);
  const el = h('div.ahead-row' + (exp ? '.expected' : '') + (r.skipped ? '.skipped' : ''),
    exp ? { role: 'button', tabindex: 0, title: 'Change or skip', on: { click: () => editDialog(r, f, reload), keydown: (e) => { if (e.key === 'Enter') editDialog(r, f, reload); } } } : null,
    h('span.ahead-date', short(r.date)),
    h('span.ahead-name', r.name, chip ? [' ', chip] : null, sub.length ? h('span.small.muted', ' · ' + sub.join(' · ')) : null),
    h('span.ahead-amt' + (r.amount > 0 ? '.ahead-in' : ''), amt));
  return el;
}

async function editDialog(r, f, reload) {
  const amt = numInput(Math.abs(r.amount), { kind: 'money', 'aria-label': 'Amount' });
  const body = h('div.stack', h('p.ink2', { style: { margin: 0 } }, `${r.name} · ${fmt.date(r.date)}${r.orig_amount !== undefined && r.edited ? ` · estimated ${fmt.money(Math.abs(r.orig_amount))}` : ''}`),
    h('label.field', h('span', 'Amount this time'), adorn(amt, '$')));
  const post = (b) => attempt(() => api.post('/ahead/edit', { key: r.key, date: r.date, ...b }));
  const actions = [];
  if (r.source === 'plan') actions.push({ label: 'Remove', danger: true, value: 'remove' });
  else actions.push({ label: r.skipped ? 'Count it again' : 'Skip this time', value: r.skipped ? 'unskip' : 'skip' });
  if (r.source === 'bill') actions.push({ label: 'Not a bill', value: 'ignore' });
  if (r.edited) actions.push({ label: 'Use the estimate', value: 'reset' });
  actions.push({ label: 'Cancel', value: null }, { label: 'Save', primary: true, enter: true, value: 'save' });
  const v = await modal('Change this one', body, { actions });
  if (!v) return;
  if (v === 'remove') await attempt(() => api.del('/ahead/planned/' + r.planned_id));
  else if (v === 'skip') await post({ skip: true });
  else if (v === 'unskip' || v === 'reset') await post({});
  else if (v === 'ignore') { await post({ ignore: true }); toast(`${r.name} is left out from now on. Its spending counts in everyday spending instead.`); }
  else if (v === 'save') {
    const n = parseNum(amt.value);
    if (n === null || n < 0) { toast('Type an amount', 'error'); return; }
    if (r.source === 'plan') { await attempt(() => api.del('/ahead/planned/' + r.planned_id)); await attempt(() => api.post('/ahead/planned', { date: r.date, amount: n, name: r.name, kind: r.kind })); }
    else await post({ amount: n });
  }
  reload();
}

async function moveDialog(f, reload) {
  const amt = numInput(f.safe.amount ? Math.floor(f.safe.amount / 50) * 50 : '', { kind: 'money', 'aria-label': 'Amount to move' });
  const to = h('select.input', f.savings.map((a) => h('option', { value: a.id, selected: a.id === f.save_to }, a.name)));
  const when = h('input.input', { type: 'date', value: todayISO() });
  const body = h('div.stack',
    h('p.ink2', { style: { margin: 0 } }, `Safe to move: ${fmt.money0(f.safe.amount)}. That keeps checking at or above your ${fmt.money0(f.cushion)} cushion ${keepsUntil(f)}.`),
    h('label.field', h('span', 'Amount'), adorn(amt, '$')), h('label.field', h('span', 'To'), to), h('label.field', h('span', 'On'), when),
    h('p.small.muted', { style: { margin: 0 } }, 'This only plans it here. Make the transfer at your bank; it turns into the real one once it syncs.'));
  const v = await modal('Move to savings', body, { actions: [{ label: 'Cancel', value: null }, { label: 'Plan it', primary: true, enter: true, value: 'ok' }] });
  if (v !== 'ok') return;
  const n = parseNum(amt.value);
  if (!n || n <= 0) { toast('Type an amount', 'error'); return; }
  const name = 'Move to ' + (f.savings.find((a) => String(a.id) === to.value) || {}).name;
  await attempt(() => api.post('/ahead/planned', { date: when.value || todayISO(), amount: n, kind: 'move', to: Number(to.value), name }));
  toast(`Planned: ${fmt.money0(n)} to savings. Make the transfer at your bank.`);
  reload();
}

function footCard(f, month, reload) {
  if (f.mode === 'past') return null;
  const add1 = h('button.btn', { type: 'button', on: { click: async () => {
    const name = h('input.input', { type: 'text', placeholder: 'Property tax' });
    const amt = numInput('', { kind: 'money', 'aria-label': 'Amount' });
    const first = month + '-01';
    const when = h('input.input', { type: 'date', value: f.today > first ? f.today : first });
    const v = await modal('Add a planned expense', h('div.stack', h('label.field', h('span', 'What'), name), h('label.field', h('span', 'Amount'), adorn(amt, '$')), h('label.field', h('span', 'When'), when)),
      { actions: [{ label: 'Cancel', value: null }, { label: 'Add', primary: true, enter: true, value: 'ok' }] });
    if (v !== 'ok') return;
    const n = parseNum(amt.value);
    if (!n || !when.value) { toast('Type an amount and a date', 'error'); return; }
    await attempt(() => api.post('/ahead/planned', { date: when.value, amount: n, name: name.value.trim() || null, kind: 'expense' }));
    reload();
  } } }, icon('plus'), 'Add a planned expense');
  return h('div.row.wrap', { style: { gap: '12px', alignItems: 'center' } }, add1,
    h('span.small.muted', `Card purchases reach checking about ${f.card_lag} day${f.card_lag === 1 ? '' : 's'} later (how you usually pay). Click an expected row to change or skip it.`));
}

// One line for the Budget tab: checking's tightest point this month.
export async function aheadLine(month) {
  try {
    const f = await api.get('/ahead?month=' + month);
    if (f.empty || !f.low || f.mode === 'past') return null;
    return h('div.row.small.ink2', { style: { gap: '6px', alignItems: 'center' } }, icon('arrow-down-right'),
      `Checking’s tightest point ${f.mode === 'current' ? 'in the next 45 days' : 'that month'}: `, h('strong', fmt.money0(f.low.balance)), ` on ${short(f.low.date)}`,
      f.mode === 'current' ? ` · safe to move ${fmt.money0(f.safe.amount)}` : '', linkAction('Month ahead', () => { location.hash = `#/budgets?t=ahead${month === todayISO().slice(0, 7) ? '' : '&month=' + month}`; }));
  } catch { return null; }
}
