import { api, accounts as loadAccounts } from '../api.js';
import { h, add, clear, fmt, card, pageHead, linkAction, input, numInput, field, toast, attempt, parseNum, icon, select, empty, confirmBox, saveStatus, undoToast, iconBtn, adorn, menuButton, reduceMotion, setNum, busy } from '../ui.js';
import { go } from '../app.js';
import { project, startingBalances, applyEffects, snapshotPayload } from '../plan.js';

const KINDS = {
  payoff_now: { name: 'Pay off the house now', icon: 'house', blurb: 'Use savings to clear the mortgage today and see what the freed payment does.', make: () => ({ source: 'savings' }) },
  options: { name: 'Options pay out', icon: 'target', blurb: 'A payout at a share price: tax per lot, and how much goes to the house or brokerage.', make: (eq) => ({ date: `${new Date().getFullYear() + 1}-06-30`, price: currentPrice(eq), house_pct: 0, selection: null }) },
  extra_vs_invest: { name: 'Extra on the mortgage vs invest it', icon: 'trend', blurb: 'Pay a bit extra each month or invest it instead, with the break-even return.', make: (ws) => ({ extra: 500, return: ws.invest_return ?? 7 }) },
  purchase: { name: 'A big purchase', icon: 'receipt', blurb: 'A car, a roof, a trip: pay cash or finance it, and what each does to retirement.', make: () => ({ what: 'Car', amount: 30000, date: `${new Date().getFullYear() + 1}-03-01`, source: 'savings', finance_rate: 7, finance_years: 5 }) },
  monthly_change: { name: 'Spend more or less each month', icon: 'wallet', blurb: 'What a monthly cost, or a cut, is worth by the time you retire.', make: () => ({ what: 'Cut subscriptions', monthly: -150, start_year: new Date().getFullYear(), years: null }) },
};
const MORTGAGE_KINDS = new Set(['payoff_now', 'options', 'extra_vs_invest']);
const LINK_LABEL = { '/retirement': 'Retirement', '/emergency': 'Emergency fund', '/accounts': 'Accounts', '/housing': 'Housing', '/kids': 'Kids & school' };
const SOURCES = [{ value: 'savings', label: 'Savings' }, { value: 'emergency', label: 'The emergency fund' }, { value: 'brokerage', label: 'Brokerage' }];
const DEFAULT_RATES = { ltcg: 23.05, federal: 24, state: 4.25, fica: 1.45 };

function currentPrice(eq) {
  const s = (eq.scenarios || []).find((x) => x.id === eq.current_scenario) || (eq.scenarios || []).slice(-1)[0];
  return s ? Number(s.price) || 0 : 0;
}
const monthText = (iso) => (iso ? fmt.month(iso.slice(0, 7), true) : '—');
// 'Pay off Card' -> 'Card'; 'Alex: 401(k) up to the limit' -> 'Alex: 401(k) to the limit'.
const shortTitle = (t) => t.replace(/^Pay off /, '').replace(/ up to the (full match|limit)$/, (m, w) => (w === 'limit' ? ' to the limit' : ' match'));
const n0 = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

export async function render(root, params = {}) {
  const [ws, planIn, accts, lotList, eq, kids] = await Promise.all([api.get('/settings/whatif'), api.get('/settings/plan'), loadAccounts(true), api.get('/equity/lots'),
    api.get('/settings/equity'), api.get('/kids/retirement')]);
  let plan = planIn;
  const ratesSet = !!ws.rates; // once the assumptions have been saved, they start folded away
  ws.rates = { ...DEFAULT_RATES, ...(ws.rates || {}) };
  ws.scenarios = ws.scenarios || [];
  if (ws.invest_return === undefined) ws.invest_return = 7;
  const expenses = (plan.expenses || []).map((e) => e.name);
  if (ws.mortgage_expense === undefined) ws.mortgage_expense = expenses.find((n) => /mortgage/i.test(n)) || null;
  const status = saveStatus();
  const saveWs = () => status.track(api.put('/settings/whatif', ws), saveWs);

  const list = h('div.scenario-list');
  const headActions = h('div.row.tight');
  const assumeText = () => `Capital gains ${ws.rates.ltcg}% · federal ${ws.rates.federal}% · Michigan ${ws.rates.state}% · FICA ${ws.rates.fica}% · return ${ws.invest_return}%`
    + (ws.mortgage_expense ? ` · mortgage = “${ws.mortgage_expense}”` : '');
  // A new scenario scrolls into view and flashes, so it's clear where it went.
  async function addScenario(kind) {
    const k = KINDS[kind];
    const sc = { id: 'w' + Date.now(), kind, name: k.name, ...k.make(kind === 'options' ? eq : ws) };
    ws.scenarios.push(sc);
    drawAll();
    const el = list.querySelector(`[data-id="${sc.id}"]`);
    if (el) { el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); el.classList.add('flash-card'); }
    await saveWs();
  }
  let rerunLadder = () => {}; // set once the ladder card is built
  ws.extra = { monthly: null, lump: 0, use_checking: false, use_fund: false, cushion_months: null, ...(ws.extra || {}) };
  ws.lump_split = ws.lump_split || {};
  ws.debt_rates = ws.debt_rates || {};
  if (params.lump) ws.extra.lump = Math.max(parseNum(params.lump) || 0, 0);
  if (params.idle) Object.assign(ws.extra, { use_checking: true, use_fund: true }); // from the Overview's idle-cash line
  add(root,
    pageHead('What if', 'Where extra money goes, and moves to try against your current plan. Nothing in your plan changes until you apply a scenario.', status.el, headActions),
    ladderCard(),
    settingsCard(),
    list);

  // ------------------------------------------------------------ where extra money goes
  // A common order of steps filled with the household's numbers: a one-time amount (from idle cash and new money,
  // split by you or in order, made as a to-do list) and a monthly amount month by month.
  function ladderCard() {
    const lumpOut = h('div.stack.tight'), monthOut = h('div.stack.tight'), stepsOut = h('div.stack.tight', h('p.small.muted', 'Working it out…'));
    const monthly = numInput(ws.extra.monthly ?? '', { kind: 'money', class: 'input num sm', style: { width: '120px' }, 'aria-label': 'Extra each month', placeholder: 'left over' });
    const monthlyHint = h('span');
    const saveExtra = async () => { run(); await saveWs(); };
    monthly.addEventListener('change', () => { ws.extra.monthly = parseNum(monthly.value); saveExtra(); });
    const use = (el, v) => h('button.chip.suggest', { type: 'button', on: { click: () => { setNum(el, Math.round(v)); ws.extra.monthly = Math.round(v); saveExtra(); } } }, `Use ${fmt.money0(v)}`);
    let seq = 0;

    async function run() {
      const mine = ++seq;
      let r;
      try { r = await api.post('/whatif/ladder', { extra: ws.extra, split: ws.lump_split }); } catch (e) { clear(stepsOut, h('div.callout.warn', e.message)); return; }
      if (mine !== seq) return; // a newer run is on its way
      ws.todo = r.todo;
      clear(monthlyHint, r.leftover === null ? 'Money you can set aside each month.'
        : [`About ${fmt.money0(r.leftover)} a month was left over (${r.leftover_months}-month average). `, r.leftover > 0 && ws.extra.monthly !== null ? use(monthly, r.leftover) : null]);
      clear(lumpOut, r.todo ? todoView(r) : lumpView(r));
      clear(monthOut, monthView(r));
      clear(stepsOut, stepsView(r));
    }
    rerunLadder = run;
    run();
    return h('section.card.ladder-card',
      h('div.card-head', h('h2', 'Where extra money goes'), h('span.sub', 'A common order of steps, with your numbers')),
      h('div.ladder-part', h('h3', 'One-time amount'), lumpOut),
      h('div.ladder-part', h('h3', 'Each month'), h('div.form-grid', field('Extra each month', adorn(monthly, '$'), monthlyHint)), monthOut),
      h('div.ladder-part', h('h3', 'The order'), stepsOut));
  }

  // The sources, where the money goes (with −/+ to change it) and the moves to make.
  function lumpView(r) {
    const src = Object.fromEntries(r.sources.map((s) => [s.key, s]));
    const names = (list, fallback) => (list.length ? list.join(', ') : fallback);
    const changed = async () => { rerunLadder(); await saveWs(); };
    // Checking and the emergency fund: a switch, and an amount that starts at the suggested extra and can be changed
    // to anything up to the balance.
    const sourceRow = (key, flag, field, label, note) => {
      const s = src[key];
      const box = h('input', { type: 'checkbox', checked: !!ws.extra[flag], 'aria-label': `Use money ${label.toLowerCase()}`,
        on: { change: (e) => { ws.extra[flag] = e.target.checked; changed(); } } });
      const amt = numInput(s.amount, { kind: 'money', class: 'input num sm', style: { width: '120px' }, 'aria-label': `Amount ${label.toLowerCase()}` });
      amt.addEventListener('change', () => { const v = parseNum(amt.value); ws.extra[field] = v === null ? null : Math.max(v, 0); ws.extra[flag] = true; changed(); });
      const back = s.typed && Math.round(s.amount) !== Math.round(s.suggested)
        ? h('button.chip.suggest', { type: 'button', on: { click: () => { ws.extra[field] = null; changed(); } } }, `Use the suggested ${fmt.money0(s.suggested)}`) : null;
      const dips = s.keep !== null && s.amount > 0.5 && s.balance - s.amount < s.keep - 0.5
        ? h('div.small.lump-warn', `This leaves ${fmt.money0(Math.max(s.balance - s.amount, 0))}, below the ${fmt.money0(s.keep)} it’s meant to keep.`) : null;
      return h('div.lump-source' + (ws.extra[flag] ? '' : '.off'), h('label.check', box, label), adorn(amt, '$'),
        h('div.small.muted.lump-src-note', note(s), back), dips);
    };
    const cushion = numInput(r.cushion, { class: 'input num sm', style: { width: '112px' }, 'aria-label': 'Months of spending to keep in checking' });
    cushion.addEventListener('change', () => { const v = parseNum(cushion.value); ws.extra.cushion_months = v === null ? null : Math.max(v, 0); changed(); });
    const newMoney = numInput(ws.extra.lump || '', { kind: 'money', class: 'input num sm', style: { width: '120px' }, 'aria-label': 'New money', placeholder: '0' });
    newMoney.addEventListener('change', () => { ws.extra.lump = Math.max(parseNum(newMoney.value) || 0, 0); changed(); });
    const chkNote = (s) => [`${names(s.accounts, 'Checking')} has ${fmt.money0(s.balance)}. `,
      s.keep === null ? 'With no spending history yet there’s no suggestion; type an amount. '
        : `Keeping ${fmt.money0(s.keep)} (`, s.keep === null ? null : adorn(cushion, null, 'months'),
      s.keep === null ? null : ` of spending${s.owed_cards ? ` + ${fmt.money0(s.owed_cards)} on cards` : ''}) leaves `
        + (s.suggested > 0 ? `${fmt.money0(s.suggested)} extra. ` : s.balance - s.keep > 0.5 ? `${fmt.money0(s.balance - s.keep)}, too little to suggest (under $2,000). ` : 'nothing extra. ')];
    const fundNote = (s) => s.accounts.length
      ? `${names(s.accounts, 'The emergency fund')} has ${fmt.money0(s.balance)}. Its full target plus your goals is ${fmt.money0(s.keep)}, so ${s.suggested > 0 ? `${fmt.money0(s.suggested)} is extra` : 'nothing is extra'}. `
      : 'No account is marked as the emergency fund (Accounts page). ';
    const sources = h('div.lump-sources',
      sourceRow('checking', 'use_checking', 'checking_amount', 'From checking', chkNote),
      sourceRow('fund', 'use_fund', 'fund_amount', 'From the emergency fund', fundNote),
      h('div.lump-source', h('span.lump-src-name', 'New money'), adorn(newMoney, '$'), h('div.small.muted.lump-src-note', 'A bonus, a tax refund, a gift')),
      h('div.lump-source.total', h('span.lump-src-name', 'To place'), h('strong.num', fmt.money0(r.lump))));
    if (r.lump <= 0) return [sources, h('p.small.muted', 'Switch on a source or type in new money to see where it goes.')];

    // Where it goes: each step that can take one-time money, with what's left after it.
    const rows = r.steps.filter((s) => s.status === 'open' && s.lump);
    const setSplit = async (key, v) => { ws.lump_split = { ...ws.lump_split, [key]: Math.max(Math.round(v || 0), 0) }; rerunLadder(); await saveWs(); };
    const body = rows.map((s) => {
      const last = s.key === 'brokerage';
      const freeElse = r.lump_free - (s.lump_fixed ? 0 : s.lump_amount);
      const full = s.lump_room !== null && s.lump_amount >= s.lump_room - 0.5;
      const amt = numInput(s.lump_amount, { kind: 'money', class: 'input num sm', style: { width: '96px' }, 'aria-label': `One-time amount for ${s.title}` });
      amt.addEventListener('change', () => setSplit(s.key, parseNum(amt.value)));
      const minus = iconBtn('minus', `$1,000 less for ${s.title}`, () => setSplit(s.key, s.lump_amount - 1000));
      const plus = iconBtn('plus', `$1,000 more for ${s.title}`, () => setSplit(s.key, s.lump_amount + 1000));
      minus.disabled = s.lump_amount <= 0.5;
      plus.disabled = full || freeElse <= 0.5;
      return h('tr' + (s.lump_amount > 0 ? '' : '.dim'),
        h('td', s.title, s.lump_fixed && !last ? h('span.chip.accent', 'Your amount') : null,
          s.lump_room !== null ? h('div.small.muted', full ? 'Takes all it can' : `Can take up to ${fmt.money0(s.lump_room)}`) : null),
        h('td.num', last ? h('span', fmt.money0(s.lump_amount), h('div.small.muted', 'what’s left')) : h('span.stepper', minus, adorn(amt, '$'), plus)),
        h('td.num', fmt.money0(s.lump_left)));
    });
    const trimmed = r.trimmed.length ? h('div.callout.small', r.trimmed.map((t) =>
      h('div', `${t.title} only needs ${fmt.money0(t.got)} now, not the ${fmt.money0(t.wanted)} you set; the rest went on down the list.`))) : null;
    const adjusted = Object.keys(ws.lump_split).length
      ? linkAction('Back to the suggested order', async () => { ws.lump_split = {}; rerunLadder(); await saveWs(); }) : null;
    return [sources,
      h('div.row.tight', h('h4', 'Where it goes'), h('span.small.muted', 'Use − and + to move $1,000 at a time; what you take or give back comes from the steps below, brokerage first.'), adjusted),
      trimmed,
      h('div.table-wrap', h('table.t.compact.lump-split', h('thead', h('tr', h('th', 'Step'), h('th.num', 'One-time amount'), h('th.num', 'Left after'))), h('tbody', body))),
      movesList(r.moves, null)];
  }

  // A move as a sentence: "Move $4,000 from Chase checking to Marcus".
  function moveText(m) {
    const amt = fmt.money0(m.amount);
    const to = m.to || (m.step === 'roth' ? 'your Roth IRAs' : 'it');
    const what = m.no_move ? `Keep ${amt} in ${m.from} for it`
      : m.source === 'new' ? (m.step.startsWith('debt:') ? `Pay ${amt} of the new money on ${to}` : `Put ${amt} of the new money into ${to}`)
        : m.step.startsWith('debt:') || m.step === 'pmi' || m.step === 'mortgage' ? `Pay ${amt} on ${to} from ${m.from || 'checking'}`
          : `Move ${amt} from ${m.from || 'checking'} to ${to}`;
    return h('span.move-text', h('strong', what), h('span.small.muted', ` · ${m.title}`),
      m.no_move ? h('div.small.muted', `No move needed: it’s already in ${m.from}.`) : null);
  }

  // The moves: before a to-do starts, ticking the first line starts it (the moves are frozen as they are).
  function movesList(lines, todo) {
    if (!lines.length) return null;
    const tick = async (m, box) => {
      box.disabled = true;
      try {
        if (!todo) {
          await api.put('/settings/whatif', ws); // the to-do is made from the saved inputs
          ws.todo = (await api.post('/whatif/todo')).todo;
        }
        const r = await api.post('/whatif/todo/tick', { key: m.key, done: box.checked });
        Object.assign(ws, { todo: r.todo, extra: { ...ws.extra, ...(r.extra || {}) }, lump_split: r.lump_split || {} });
        if (r.finished) toast('All the moves are made. The one-time amount is back to $0.');
        else if (box.checked && m.kind === 'goal') toast(`Added ${fmt.money0(m.amount)} to ${m.title.replace(/^Goal: /, '')}.`);
      } catch (e) { toast(e.message, { kind: 'error' }); }
      rerunLadder();
    };
    const items = lines.map((m) => {
      const box = h('input', { type: 'checkbox', checked: !!m.done, 'aria-label': `Done: ${m.title}, ${fmt.money0(m.amount)}` });
      box.addEventListener('change', () => tick(m, box));
      const after = m.done ? h('div.small.ladder-got', m.kind === 'goal' ? 'Added to the goal’s saved amount.'
        : m.kind === 'account' ? `Added to ${m.to}’s balance (it’s kept by hand).` : 'Done. The balance shows after the next bank sync.') : null;
      return h('li.move' + (m.done ? '.done' : ''), h('label.check', box, h('span', moveText(m), after)));
    });
    return h('div.stack.tight',
      h('div.row.tight', h('h4', 'Moves to make'), todo ? null : h('span.small.muted', 'Tick each one once you’ve made it.')),
      h('ul.move-list', items));
  }

  // A to-do in progress: the frozen moves, how far along, and a way to stop.
  function todoView(r) {
    const lines = r.todo.lines, done = lines.filter((m) => m.done);
    const left = lines.filter((m) => !m.done).reduce((a, m) => a + m.amount, 0);
    const from = {};
    for (const m of lines) from[m.source] = (from[m.source] || 0) + m.amount;
    const fromText = [['new', 'new money'], ['checking', 'checking'], ['fund', 'the emergency fund']]
      .filter(([k]) => from[k]).map(([k, label]) => `${fmt.money0(from[k])} from ${label}`).join(', ');
    const edit = h('button.btn.sm', { type: 'button', on: { click: async () => {
      if (!(await confirmBox('Change the amounts?', 'Moves you’ve ticked stay done (goals keep what was added). The rest of the list goes away, and you’re back to the amounts and where they go, to change and make a new list. Money you’ve already moved out of checking or the emergency fund shows in those amounts after the next bank sync.', 'Change the amounts', { danger: false }))) return;
      const res = await api.del('/whatif/todo');
      Object.assign(ws, { todo: null, extra: { ...ws.extra, ...(res.extra || {}) }, lump_split: res.lump_split || {} });
      rerunLadder();
    } } }, icon('edit'), 'Change the amounts');
    return [
      h('div.callout.todo-head',
        h('div.row.tight', h('strong', `In progress: ${done.length} of ${lines.length} moves made`), h('span.spacer'), edit),
        h('div.small.ink2', `${fmt.money0(left)} still to go, from a list made ${fmt.date(r.todo.made)} (${fromText}). The amounts are locked while you make these moves; “Change the amounts” goes back to editing them.`)),
      movesList(lines, r.todo),
      h('p.small.muted', { style: { margin: 0 } }, 'Goals update the moment you tick them; accounts kept by hand update too; bank accounts show the change after the next sync. When every move is ticked, the one-time amount resets to $0.')];
  }

  function monthView(r) {
    const when = (p) => (p.start === 1 && p.end === 1 ? 'This month' : p.start === 1 && p.end === null ? 'Every month'
      : p.end === null ? `From ${fmt.month(p.from, true)}` : p.start === p.end ? fmt.month(p.from, true) : `${fmt.month(p.from)} – ${fmt.month(p.to)}`);
    const lines = r.monthly > 0 ? r.phases.filter((p) => p.alloc.length).map((p) => h('div.plan-line', h('span.plan-when', when(p)),
      h('span.plan-alloc', p.alloc.map((a) => h('span.plan-bit', h('strong', fmt.money0(a.amount)), ` ${shortTitle(a.title)}`))))) : [];
    return lines.length ? h('div.plan-lines', lines) : h('p.small.muted', 'Type in an amount above to see where it goes each month.');
  }

  function stepsView(r) {
    const steps = h('ol.ladder', r.steps.map((s, i) => ladderStep(s, i, r)));
    const debtsBox = r.debts.length ? debtsEditor(r.debts) : null;
    return [steps, debtsBox,
      h('p.small.muted', { style: { margin: '4px 0 0' } }, `A common order of operations filled in with your numbers, not personal advice. Limits are ${r.limits_year} IRS figures and tax figures are estimates; check with a fee-only planner or a tax pro before a big move. The 401(k) steps are in take-home dollars: pre-tax money costs less take-home than it puts in.`)];
  }

  function ladderStep(s, i, r) {
    const chip = s.late ? h('span.chip.warn', 'Not ready in time')
      : { done: h('span.chip.good', icon('check'), 'Done'), check: h('span.chip.warn', 'Check'), skip: h('span.chip', 'Skip') }[s.status] || null;
    const got = [];
    if (s.lump_amount > 0) got.push(`${fmt.money0(s.lump_amount)} from the one-time amount${r.todo ? ' (on the to-do list)' : ''}, ${fmt.money0(s.lump_left)} left after`);
    if (s.first) got.push(`${fmt.money0(s.monthly)} a month from ${fmt.month(s.first, true)}`);
    if (s.done && s.need !== null) got.push(s.done_month === 0 ? 'done right away' : `done by ${fmt.month(s.done, true)}`);
    const act = s.key === 'mortgage' && s.status !== 'check' ? linkAction('Compare', () => addScenario('extra_vs_invest'))
      : s.link && s.status !== 'done' ? linkAction(LINK_LABEL[s.link.split('?')[0]] || 'Open', () => go(s.link)) : null;
    const body = h('div.ladder-body',
      h('div.row.tight', h('strong', s.title), chip, s.status !== 'done' ? h('span.small.muted', s.gain) : null),
      s.status !== 'done' ? h('div.small.ink2', s.why) : null,
      s.detail ? h('div.small.muted', s.detail) : null,
      got.length ? h('div.small.ladder-got', got.join(' · ')) : s.status === 'open' ? h('div.small.muted', 'Nothing reaches this step at these amounts.') : null);
    if (s.goal) add(body, goalEditor(s.goal));
    return h('li.ladder-step.' + s.status, h('span.ladder-num', s.status === 'done' ? icon('check') : String(i + 1)), body, act);
  }

  // A goal's target and date, changed in place (the goals page still adds and removes goals).
  function goalEditor(g) {
    const wrap = h('div.goal-edit');
    const closed = () => clear(wrap, h('button.btn.sm.ghost', { type: 'button', on: { click: open } }, icon('edit'), `Target ${fmt.money0(g.target)}${g.target_date ? `, by ${fmt.month(g.target_date.slice(0, 7), true)}` : ''}`));
    function open() {
      const target = numInput(g.target, { kind: 'money', class: 'input num sm', style: { width: '110px' }, 'aria-label': `${g.name} target` });
      const when = h('input.input.sm', { type: 'month', value: (g.target_date || '').slice(0, 7), 'aria-label': `${g.name} target month` });
      const save = h('button.btn.sm.primary', { type: 'button' }, 'Save');
      save.addEventListener('click', () => busy(save, async () => {
        await api.patch(`/goals/${g.id}`, { target: parseNum(target.value) || 0, target_date: when.value ? `${when.value}-01` : null });
        toast(`${g.name} updated.`);
        rerunLadder();
      }));
      clear(wrap, h('div.row.tight', field('Target', adorn(target, '$')), field('By', when), save,
        h('button.btn.sm.ghost', { type: 'button', on: { click: closed } }, 'Cancel')));
      target.focus();
    }
    closed();
    return wrap;
  }

  function debtsEditor(debts) {
    const rows = debts.map((d) => {
      const el = numInput(ws.debt_rates[d.id] ?? '', { class: 'input num sm', style: { width: '80px' }, 'aria-label': `${d.name} interest rate`, placeholder: d.type === 'credit_card' ? 'paid off' : '' });
      el.addEventListener('change', async () => {
        const v = parseNum(el.value);
        if (v === null) delete ws.debt_rates[d.id]; else ws.debt_rates[d.id] = v;
        await saveWs();
        rerunLadder();
      });
      return h('tr', h('td', d.name), h('td.num', fmt.money0(d.owed)), h('td', adorn(el, null, '%')));
    });
    return h('details.help', { open: debts.some((d) => d.rate === null && d.type !== 'credit_card') },
      h('summary', 'Debts and their rates'),
      h('div.table-wrap', h('table.t.compact', h('thead', h('tr', h('th', 'Debt'), h('th.num', 'Owed'), h('th', 'Rate (APR)'))), h('tbody', rows))),
      h('p.small.muted', 'Leave a credit card blank if you pay it in full every month. The mortgage comes from the Housing tab.'));
  }

  // ------------------------------------------------------------ settings shared by every scenario
  function settingsCard() {
    const rate = (key, label, hint) => {
      const el = numInput(ws.rates[key], { class: 'input num sm', style: { width: '96px' }, 'aria-label': label });
      el.addEventListener('change', async () => { ws.rates[key] = parseNum(el.value) ?? DEFAULT_RATES[key]; await saveWs(); drawAll(); });
      return field(label, adorn(el, null, '%'), hint);
    };
    const ret = numInput(ws.invest_return, { class: 'input num sm', style: { width: '96px' } });
    ret.addEventListener('change', async () => { ws.invest_return = parseNum(ret.value) ?? 7; await saveWs(); drawAll(); });
    const mexp = select([{ value: '', label: 'None of them' }, ...expenses.map((n) => ({ value: n, label: n }))], ws.mortgage_expense || '', { class: 'select sm' });
    mexp.addEventListener('change', async () => { ws.mortgage_expense = mexp.value || null; await saveWs(); drawAll(); });
    // Folded into one line once set: each field's short label and value.
    const summary = h('span.small.muted.assume-sum', assumeText());
    return h('details.card.assume', { open: !ratesSet },
      h('summary', h('span.assume-title', 'Tax & return assumptions'), summary, icon('chevron-down')),
      h('div.small.muted', { style: { margin: '10px 0' } }, 'Tax figures are estimates; check with a tax pro before selling.'),
      h('div.form-grid',
        rate('ltcg', 'Long-term capital gains', '15% federal + 3.8% investment income + 4.25% Michigan'),
        rate('federal', 'Ordinary income: federal'), rate('state', 'Ordinary income: Michigan'),
        rate('fica', 'Ordinary income: FICA', 'Medicare 1.45% once pay is past the Social Security wage base; 7.65% below it'),
        field('Investment return (default)', adorn(ret, null, '%'), 'Used by new “extra vs invest” scenarios'),
        field('Which Retirement plan expense is the mortgage?', mexp, 'It ends in the payoff year when a scenario is applied')),
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'Mortgage interest gets no deduction here (standard deduction assumed). AMT isn’t calculated.'));
  }

  // ------------------------------------------------------------ retirement-age numbers (the projection runs here)
  // Net worth here = the plan's portfolio + home equity, less any cash a scenario spends that the plan doesn't
  // track (savings or the emergency fund), grown at the plan's taxable return as it would have been.
  function stats(p, sched, mg, cashOut = 0) {
    const res = project(p, startingBalances(p, accts), kids);
    const rr = res.retireRow;
    if (!rr) return null;
    const yearsAhead = rr.year - new Date().getFullYear() + 1;
    const home = mg.value ? mg.value * (1 + (Number(mg.appreciation) || 0) / 100) ** yearsAhead : 0;
    let owed = 0;
    if (mg.owed) {
      const byYear = (sched && sched.owed_by_year) || {};
      owed = byYear[rr.year] ?? (sched && Number(sched.payoff.slice(0, 4)) <= rr.year ? 0 : mg.owed);
    }
    const lost = cashOut * (1 + (Number((p.returns || {}).taxable) || 0) / 100) ** yearsAhead;
    return { age: rr.age, year: rr.year, portfolio: rr.portfolio, nw: rr.portfolio + home - owed - lost };
  }

  // ------------------------------------------------------------ scenarios
  function drawAll() {
    const sum = root.querySelector('.assume-sum');
    if (sum) sum.textContent = assumeText();
    if (!ws.scenarios.length) {
      // Empty: a gallery of the three kinds, each with a "Try it" button.
      clear(headActions);
      clear(list, h('div.gallery', Object.entries(KINDS).map(([kind, k]) => h('div.card.gallery-card',
        h('div.empty-icon', icon(k.icon)), h('h2', k.name), h('p.small.ink2', k.blurb),
        h('button.btn.sm.primary', { on: { click: () => addScenario(kind) } }, 'Try it', icon('chevron-right'))))));
      return;
    }
    clear(headActions, menuButton('New scenario', Object.entries(KINDS).map(([kind, k]) => ({ label: k.name, icon: k.icon, onClick: () => addScenario(kind) })), { primary: true }));
    list.classList.toggle('multi', ws.scenarios.length > 1); // side by side on wide screens once there are two
    clear(list, ...ws.scenarios.map((sc) => scenarioCard(sc)));
  }

  function scenarioCard(sc) {
    const out = h('div', h('p.small.muted', 'Working it out…'));
    const changed = async () => { await saveWs(); run(); };
    const name = input({ value: sc.name, class: 'inline-edit', style: { fontWeight: 650, fontSize: '15px', maxWidth: '360px' }, 'aria-label': 'Scenario name' });
    name.addEventListener('change', () => { sc.name = name.value || KINDS[sc.kind].name; saveWs(); });
    const del = iconBtn('trash', `Delete ${sc.name}`, async () => {
      const i = ws.scenarios.indexOf(sc);
      ws.scenarios.splice(i, 1); drawAll(); await saveWs();
      undoToast(`Deleted ${sc.name}.`, async () => { ws.scenarios.splice(Math.min(i, ws.scenarios.length), 0, sc); drawAll(); await saveWs(); });
    });
    const box = h('div.card.scenario', { dataset: { id: sc.id } }, h('div.row', { style: { marginBottom: '10px' } }, h('span.scen-icon', icon(KINDS[sc.kind].icon)), name, h('span.spacer'), del), editor(sc, changed), out);

    async function run() {
      let r;
      try { r = await api.post('/whatif/compute', { scenario: sc }); } catch (e) { clear(out, h('div.callout.warn', e.message)); return; }
      clear(out, results(sc, r));
    }
    run();
    return box;
  }

  function editor(sc, changed) {
    const num = (key, label, w = '110px', hint) => {
      const el = numInput(sc[key] ?? '', { class: 'input num sm', style: { width: w }, 'aria-label': label });
      el.addEventListener('change', () => { sc[key] = parseNum(el.value); changed(); });
      return field(label, el, hint);
    };
    if (sc.kind === 'payoff_now') {
      const src = select(SOURCES, sc.source || 'savings', { class: 'select sm' });
      src.addEventListener('change', () => { sc.source = src.value; changed(); });
      return h('div.form-grid', field('Pay the lump sum from', src));
    }
    if (sc.kind === 'extra_vs_invest') {
      return h('div.form-grid', num('extra', 'Extra each month ($)'), num('return', 'Investment return (%/yr)', '80px', 'Gains taxed at the long-term rate when sold'));
    }
    const what = input({ value: sc.what || '', class: 'input sm', 'aria-label': 'What it is' });
    what.addEventListener('change', () => { sc.what = what.value; changed(); });
    if (sc.kind === 'purchase') {
      const d = h('input.input.sm', { type: 'date', value: sc.date || '' });
      d.addEventListener('change', () => { sc.date = d.value || null; changed(); });
      const src = select(SOURCES, sc.source || 'savings', { class: 'select sm' });
      src.addEventListener('change', () => { sc.source = src.value; changed(); });
      return h('div.form-grid', field('What', what), num('amount', 'Cost ($)'), field('When', d), field('Cash comes from', src),
        num('finance_rate', 'Loan rate (%/yr)', '80px', 'Blank: cash only'), num('finance_years', 'Loan length (years)', '80px'));
    }
    if (sc.kind === 'monthly_change') {
      return h('div.form-grid', field('What', what), num('monthly', 'Each month ($)', '110px', 'More spending; a minus for a cut'),
        num('start_year', 'Starting in (year)', '80px'), num('years', 'For how many years', '80px', 'Blank: until you retire'));
    }
    // options
    const d = h('input.input.sm', { type: 'date', value: sc.date || '' });
    d.addEventListener('change', () => { sc.date = d.value || null; changed(); });
    const pct = h('input.range', { type: 'range', min: 0, max: 100, step: 5, value: sc.house_pct || 0, 'aria-label': 'Share of the proceeds to the house' });
    const pctLabel = h('span.small.ink2', `${sc.house_pct || 0}% to the house · ${100 - (sc.house_pct || 0)}% to brokerage`);
    pct.addEventListener('input', () => { pctLabel.textContent = `${pct.value}% to the house · ${100 - pct.value}% to brokerage`; });
    pct.addEventListener('change', () => { sc.house_pct = Number(pct.value); changed(); });
    // which lots and unexercised options are in the payout (default: everything)
    const picks = [];
    for (const g of lotList) {
      for (const l of (g.lots || []).filter((x) => x.remaining > 0)) {
        const on = !sc.selection || !sc.selection.lots || sc.selection.lots.includes(l.id);
        const cb = h('input', { type: 'checkbox', checked: on });
        cb.addEventListener('change', () => {
          const sel = sc.selection || { lots: null, unexercised: null };
          const all = lotList.flatMap((x) => (x.lots || []).filter((y) => y.remaining > 0).map((y) => y.id));
          const cur = new Set(sel.lots || all);
          if (cb.checked) cur.add(l.id); else cur.delete(l.id);
          sc.selection = { ...sel, lots: [...cur] };
          changed();
        });
        picks.push(h('label.check', cb, `${g.name} · ${n0(l.remaining)} shares exercised ${l.date ? fmt.date(l.date) : '(date unknown)'}`));
      }
      const maxUnex = g.type === 'RSU' ? g.exercised_held : g.unexercised;
      if (maxUnex > 0) {
        const cur = sc.selection && sc.selection.unexercised && sc.selection.unexercised[g.grant_id] !== undefined ? sc.selection.unexercised[g.grant_id] : maxUnex;
        const el = numInput(cur, { class: 'input num sm', style: { width: '90px' }, 'aria-label': `${g.name} shares` });
        el.addEventListener('change', () => {
          const sel = sc.selection || { lots: null, unexercised: null };
          const all = Object.fromEntries(lotList.map((x) => [x.grant_id, x.type === 'RSU' ? x.exercised_held : x.unexercised]));
          sc.selection = { ...sel, unexercised: { ...(sel.unexercised || all), [g.grant_id]: Math.min(Math.max(parseNum(el.value) || 0, 0), maxUnex) } };
          changed();
        });
        picks.push(h('div.row.tight', h('span.small', `${g.name} · ${g.type === 'RSU' ? 'vested RSUs' : 'unexercised vested options'}:`), el, h('span.small.muted', `of ${n0(maxUnex)}`)));
      }
    }
    return h('div.stack.tight',
      h('div.form-grid', field('Payout date', d), num('price', 'Share price ($)', '100px'),
        field('After-tax proceeds go', h('div', pct, pctLabel))),
      picks.length ? h('details.help', { open: true }, h('summary', 'Shares in the payout'), h('div.stack.tight', { style: { marginTop: '8px' } }, picks))
        : h('p.small.muted', h('span', 'No vested shares or options on the Equity page yet. '), h('a', { href: '#/equity' }, 'Add grants and exercises')));
  }

  function results(sc, r) {
    const mg = r.mortgage;
    const base = stats(plan, r.base, mg);
    const cols = [{ name: 'Current plan', payoff: r.base ? r.base.payoff : null, interest_saved: null, monthly_freed: null, st: base }]
      .concat(r.sides.map((s) => ({ ...s, st: stats(applyEffects(plan, s.effects, ws.mortgage_expense), s.schedule, mg,
        s.lump && s.source !== 'brokerage' ? s.lump : 0) })));
    const delta = (v, b) => (b === null || b === undefined || v === b ? null : h('div.small' + (v < b ? '.danger-text' : ''), fmt.signed(v - b)));
    // The verdict: the table's answer in one line, with each change as a chip (green better, red worse).
    const chip = (text, good) => h('span.chip.delta-chip' + (good ? '.good' : '.bad'), icon(good ? 'arrow-up-right' : 'arrow-down-right'), text);
    const verdicts = cols.slice(1).filter((c) => c.st && base).map((c) => {
      const parts = [];
      if (mg.owed && c.payoff && r.base && r.base.payoff && c.payoff < r.base.payoff) {
        const yrs = Number(r.base.payoff.slice(0, 4)) - Number(c.payoff.slice(0, 4));
        parts.push(h('span.chip.delta-chip.good', icon('house'), yrs > 0 ? `mortgage-free ${yrs} yr${yrs === 1 ? '' : 's'} sooner` : `mortgage-free by ${monthText(c.payoff)}`));
      }
      const dp = c.st.portfolio - base.portfolio, dn = c.st.nw - base.nw;
      if (Math.round(dp)) parts.push(chip(`portfolio at retirement ${fmt.signed(dp)}`, dp > 0));
      if (Math.round(dn)) parts.push(chip(`net worth at retirement ${fmt.signed(dn)}`, dn > 0));
      return parts.length ? h('div.verdict', r.sides.length > 1 ? h('strong', `${c.name}:`) : null, ...parts) : null;
    });
    const row = (label, f) => h('tr', h('td', label), ...cols.map((c, i) => h('td.num', f(c, i))));
    const age = base ? base.age + 1 : null;
    const kindRows = MORTGAGE_KINDS.has(sc.kind) ? [
      row('Mortgage-free', (c) => (mg.owed ? monthText(c.payoff) : 'no mortgage')),
      row('Interest saved', (c, i) => (i === 0 ? '—' : c.interest_saved === null ? '—' : fmt.money0(c.interest_saved))),
      row('Monthly cash freed', (c, i) => (i === 0 ? '—' : c.monthly_freed ? `${fmt.money0(c.monthly_freed)}/mo` : '—')),
    ] : sc.kind === 'purchase' ? [
      row('Paid', (c, i) => (i === 0 ? '—' : c.payment ? `${fmt.money0(c.payment)}/mo × ${c.months}` : `${fmt.money0(c.lump)} at once`)),
      row('Interest', (c, i) => (i === 0 ? '—' : c.interest ? fmt.money0(c.interest) : '—')),
    ] : [row('Each month', (c, i) => (i === 0 ? '—' : `${fmt.signed(c.monthly)}/mo`))];
    const table = h('div.table-wrap', h('table.t',
      h('thead', h('tr', h('th'), ...cols.map((c) => h('th.num', c.name)))),
      h('tbody',
        ...kindRows,
        row(`Portfolio at retirement${age ? ` (age ${age})` : ''}`, (c, i) => (c.st ? [fmt.money0(c.st.portfolio), i ? delta(c.st.portfolio, base.portfolio) : null] : '—')),
        row('Net worth at retirement', (c, i) => (c.st ? [fmt.money0(c.st.nw), i ? delta(c.st.nw, base.nw) : null] : '—')),
        h('tr', h('td'), ...cols.map((c, i) => h('td.num', i === 0 ? null
          : !(c.effects.events || []).length && !(c.effects.expenses || []).length && !c.effects.mortgage_end_year ? h('span.small.muted', c.note || 'Nothing to apply')
            : h('div.apply-cell', h('button.btn.sm.primary', { on: { click: () => applySide(sc, c) } }, 'Apply to plan'), h('div.small.muted', 'Takes a snapshot first'))))))));
    const extra = [];
    if (sc.kind === 'payoff_now') {
      const s = r.sides[0];
      extra.push(h('p.small.ink2', `Takes ${fmt.money0(s.lump)} from ${SOURCES.find((x) => x.value === s.source).label.toLowerCase()} today.`
        + (s.source === 'brokerage' ? ' The plan’s taxable savings drop by that amount this year.'
          : ' That cash isn’t in the retirement projection, so the portfolio changes only through the freed payment; net worth counts the cash as spent (and what it would have earned).')));
      if (s.ef) extra.push(efNote(s.ef));
    }
    if (sc.kind === 'purchase') {
      const [cash, fin] = r.sides;
      if (cash.ef) extra.push(efNote(cash.ef));
      else if (cash.source === 'savings' && cash.months_to_save) extra.push(h('p.small.ink2', `At your usual saving it takes about ${cash.months_to_save} months to save it back.`));
      if (fin) {
        const cA = cols[1].st, cB = cols[2].st;
        extra.push(h('p.small.ink2', `Financed at ${fin.rate}%: ${fin.months} payments of ${fmt.money(fin.payment)}, the last in ${monthText(fin.last_payment)}, with ${fmt.money0(fin.interest)} of interest.`
          + (cA && cB ? ` By retirement, ${cA.nw >= cB.nw ? 'paying cash' : 'financing'} leaves net worth about ${fmt.money0(Math.abs(cA.nw - cB.nw))} higher.` : '')));
      }
      extra.push(h('p.small.muted', cash.source === 'brokerage' ? 'Cash from brokerage comes out of the plan’s taxable savings that year.'
        : 'Savings and the emergency fund aren’t in the retirement projection, so net worth counts the cash as spent, with what it would have earned.'));
    }
    if (sc.kind === 'monthly_change') {
      const s = r.sides[0], st = cols[1].st;
      if (st && base && s.monthly) {
        const per100 = Math.abs(st.portfolio - base.portfolio) / Math.abs(s.monthly) * 100;
        extra.push(h('p.small.ink2', `Every ${fmt.money0(100)} a month ${s.monthly < 0 ? 'saved' : 'spent'} ${s.end_year ? `from ${s.start_year} to ${s.end_year}` : `from ${s.start_year} until you retire`} is worth about ${fmt.money0(per100)} at retirement: money the plan would otherwise invest.`));
      }
      const share = plan.leftover_invest_pct ?? 100;
      extra.push(h('p.small.muted', Number(share) >= 100 ? 'The plan invests whatever is left over each year in taxable savings, so spending changes move that.'
        : `The plan invests ${share}% of what’s left over each year (Retirement › Levers). Money saved here goes into taxable savings in full; spending more comes out of the leftover.`));
    }
    if (sc.kind === 'options') {
      const s = r.sides[0], po = s.payout;
      extra.push(h('div.table-wrap', h('table.t.compact',
        h('thead', h('tr', h('th', 'Grant'), h('th.num', 'Shares'), h('th', 'Exercised'), h('th', 'Treatment'), h('th.num', 'Gain'), h('th.num', 'Tax (estimate)'))),
        h('tbody', po.lines.map((l) => h('tr',
          h('td', l.grant, l.notes.length ? h('div.small.muted', l.notes.join(' · ')) : null),
          h('td.num', n0(l.shares)),
          h('td', l.kind === 'unexercised' ? 'at payout' : l.kind === 'rsu' ? '—' : (l.exercised ? fmt.date(l.exercised) : 'unknown')),
          h('td', l.kind === 'unexercised' ? 'ordinary (spread)' : l.kind === 'rsu' ? 'RSU' : l.term === 'long' ? h('span.chip.good', 'long-term') : h('span.chip.warn', 'short-term · ordinary')),
          h('td.num', fmt.money0(l.gain)), h('td.num', fmt.money0(l.tax))))),
        h('tfoot', h('tr', h('td', 'Total'), h('td.num', n0(po.lines.reduce((a, l) => a + l.shares, 0))), h('td'), h('td'), h('td.num'), h('td.num', fmt.money0(po.tax)))))),
      h('dl.kv', { style: { marginTop: '8px' } },
        h('dt', `Gross at ${fmt.money(s.price)} a share`), h('dd', fmt.money0(po.gross)),
        h('dt', 'Strike paid for unexercised options'), h('dd', '−' + fmt.money0(po.cost)),
        h('dt', 'Tax (estimate; check with a tax pro)'), h('dd', '−' + fmt.money0(po.tax)),
        h('dt', 'After tax'), h('dd', h('strong', fmt.money0(po.after_tax))),
        h('dt', 'To the house'), h('dd', fmt.money0(s.to_house)),
        h('dt', 'To brokerage (in the plan)'), h('dd', fmt.money0(s.to_brokerage))));
    }
    if (sc.kind === 'extra_vs_invest') {
      const [a, b] = r.sides;
      extra.push(h('dl.kv', { style: { marginTop: '4px' } },
        h('dt', 'Paid off'), h('dd', `${r.months_sooner} months sooner with the extra (${monthText(a.payoff)} instead of ${monthText(r.judged_at)})`),
        h('dt', `By ${monthText(r.judged_at)}, after tax`), h('dd', `Extra on the mortgage, then investing the whole freed payment: ${fmt.money0(a.value_at_judged)} · investing the extra instead: ${fmt.money0(b.value_at_judged)}`),
        h('dt', 'Break-even return'), h('dd', r.break_even === null ? 'none under 50%'
          : `${fmt.pct(r.break_even, 2)} a year: investing comes out ahead above it, the extra payment below it (at ${fmt.pct(r.return, 1)} with ${fmt.pct(r.cg, 2)} tax on gains).`)),
      h('p.small.muted', 'Results only. Both sides assume the same money each month and no deduction for mortgage interest.'));
    }
    if (r.sides.some((s) => s.effects.mortgage_end_year) && !ws.mortgage_expense && mg.owed) {
      extra.push(h('p.small.muted', 'Pick which plan expense is the mortgage (Assumptions above) so applying a scenario ends it in the payoff year.'));
    }
    return h('div.stack.tight', { style: { marginTop: '10px' } }, ...verdicts, table, ...extra);
  }

  function efNote(ef) {
    return ef.below
      ? h('div.callout.warn', `The emergency fund drops to ${fmt.money0(ef.balance_after)}, below its ${fmt.money0(ef.target)} target. `
        + (ef.months === null ? `At ${fmt.money0(ef.monthly_saving)} a month it doesn’t refill.` : `At ${fmt.money0(ef.monthly_saving)} a month it’s back by ${monthText(ef.date)} (in ${ef.months} months).`))
      : h('p.small.ink2', `The emergency fund stays at or above its ${fmt.money0(ef.target)} target.`);
  }

  async function applySide(sc, side) {
    if (!(await confirmBox('Apply to your retirement plan?', `“${sc.name}: ${side.name}” changes the plan. A snapshot of the plan as it is now is taken first, so you can compare with it later.`, 'Apply', { danger: false }))) return;
    await attempt(() => api.post('/snapshots', { kind: 'whatif', label: `Before What-if: ${sc.name}`, ...snapshotPayload(plan, accts, kids) }));
    const next = applyEffects(plan, side.effects, ws.mortgage_expense, sc.name);
    await attempt(() => api.put('/settings/plan', next));
    toast(`Applied “${sc.name}” to your plan.`, { action: { label: 'See it on Retirement', onClick: () => go('/retirement') }, timeout: 8000 });
    plan = next;
    drawAll();
  }

  drawAll();
}
