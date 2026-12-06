import { api, invalidate } from '../api.js';
import { h, add, clear, fmt, card, tile, empty, pageHead, icon, select, input, numInput, field, modal, toast, attempt, parseNum, todayISO, limitRows, iconBtn, adorn } from '../ui.js';
import { lineChart, hbars, legend } from '../charts.js';
import { go } from '../app.js';

const short = (iso) => fmt.date(iso, { month: 'short', year: 'numeric' });

// Mirrors housing.payoff() so the "extra per month" what-if updates as you type.
function payoff(balance, i, pi, extra = 0, pmiThreshold = null) {
  const pay = (pi || 0) + (extra || 0);
  if (!balance || balance <= 0) return { months: 0, interest: 0, pmiOff: 0 };
  if (i === null || pay <= balance * i) return null;
  let b = balance, interest = 0, n = 0, pmiOff = pmiThreshold && b <= pmiThreshold ? 0 : null;
  const owed = [balance]; // the balance at the start of each month, for the chart
  while (b > 0.005 && n < 600) {
    n += 1;
    const it = b * i;
    interest += it;
    b = Math.max(b + it - pay, 0);
    owed.push(b);
    if (pmiThreshold && pmiOff === null && b <= pmiThreshold) pmiOff = n;
  }
  return { months: n, interest, pmiOff, owed };
}
function monthsFromNow(n) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + n, 1);
}
const monthLabel = (n) => monthsFromNow(n).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
const span = (n) => (n >= 12 ? `${Math.floor(n / 12)} yr${n % 12 ? ` ${n % 12} mo` : ''}` : `${n} mo`);

export async function render(root) {
  const d = await api.get('/housing');
  const edit = h('button.btn', { on: { click: () => setupForm(d) } }, icon('edit'), d.configured ? 'Home details' : 'Set up');
  add(root, pageHead('Housing', 'Your home’s value, what you owe, and what it costs each month.', d.configured ? edit : null));
  if (!d.configured) {
    add(root, card('Set up your home', {},
      h('p.ink2', 'Enter an estimate of what your home is worth (from Zillow, Redfin or an appraisal) and link your mortgage. '
        + 'Estimates are typed in by you: the app never looks up your address, so it stays on this PC.'),
      h('button.btn.primary', { on: { click: () => setupForm(d) } }, 'Set up your home')));
    return;
  }

  const m = d.mortgage;
  const ca = d.cost_avg; // last 3 complete months
  const avgCost = ca && ca.total > 0 ? ca.total : null;
  const avgTake = ca ? ca.take_home : null;
  const nMonths = ca ? ca.months.length : 0;
  const lastEst = d.value_estimates[0];

  add(root, h('div.grid.cols-4',
    tile({ label: 'Home value', value: d.value === null ? '—' : fmt.money0(d.value),
      sub: lastEst ? `Estimate from ${fmt.date(lastEst.date)} + ${d.appreciation}%/yr` : 'Add an estimate below' }),
    tile({ label: 'Mortgage owed', value: d.owed === null ? '—' : fmt.money0(d.owed),
      sub: m.account_id ? (d.owed_as_of ? `Balance from ${fmt.date(d.owed_as_of)}${m.rate ? ` · ${m.rate}%` : ''}` : 'No balance yet') : 'No mortgage linked' }),
    tile({ label: 'Equity', value: d.equity === null ? '—' : fmt.money0(d.equity),
      sub: d.ltv === null ? null : `Loan-to-value ${fmt.pct(d.ltv)}` }),
    tile({ label: 'Housing cost / month', value: avgCost === null ? '—' : fmt.money0(avgCost),
      sub: avgCost && avgTake > 0 ? `${fmt.pct(avgCost / avgTake)} of take-home pay · ${nMonths}-month average` : 'Mortgage, maintenance, utilities, internet' }),
  ));

  // ---- equity over time
  const hist = d.history;
  const chart = h('div');
  const hasOwed = hist.some((p) => p.owed !== null);
  add(root, h('div.grid.span-main',
    card('Equity over time', { sub: hist.length ? `${short(hist[0].date)} – today` : '' },
      hist.length > 1 ? [legend([{ name: 'Home value', color: 'var(--s1)', kind: 'line' }, ...(hasOwed ? [{ name: 'Owed', color: 'var(--s2)', kind: 'line' }] : []), { name: 'Equity', color: 'var(--s3)', kind: 'line' }]), chart]
        : empty('The chart starts at your first value estimate. Add an older estimate (like the purchase price) to see more history.')),
    estimatesCard(d)));
  if (hist.length > 1) {
    const pt = (k) => hist.filter((p) => p[k] !== null).map((p) => ({ x: new Date(p.date + 'T12:00:00'), y: p[k] }));
    lineChart(chart, {
      series: [{ name: 'Home value', color: 'var(--s1)', points: pt('value') }, ...(hasOwed ? [{ name: 'Owed', color: 'var(--s2)', points: pt('owed') }] : []),
        { name: 'Equity', color: 'var(--s3)', area: true, points: pt('equity') }],
      height: 280, zero: true, ariaLabel: 'Home value, mortgage owed and equity over time',
      titleFormat: (x) => fmt.date(x.toISOString().slice(0, 10), { month: 'long', year: 'numeric' }),
    });
  }

  // ---- payments + payoff
  add(root, h('div.grid.cols-2', paymentsCard(d), payoffCard(d)));
  add(root, costCard(d, ca));
}

function estimatesCard(d) {
  const pid = d.home.property_account_id;
  const date = h('input.input.sm', { type: 'date', value: todayISO(), 'aria-label': 'Date' });
  const val = numInput('', { class: 'input num sm', kind: 'money', placeholder: 'Value', style: { width: '120px' }, 'aria-label': 'Estimated value' });
  const src = input({ class: 'input sm', placeholder: 'Zillow, Redfin…', style: { width: '110px' } });
  const addBtn = h('button.btn.sm.primary', { on: { click: async () => {
    const v = parseNum(val.value);
    if (v === null || v <= 0) { toast('Enter the estimated value', 'error'); return; }
    await attempt(() => api.post(`/accounts/${pid}/balances`, { date: date.value, balance: v, source: src.value.trim() || 'estimate' }), 'Estimate saved');
    invalidate(); go('/housing');
  } } }, 'Add');
  const rows = d.value_estimates.map((s) => h('tr', h('td', fmt.date(s.date)), h('td', s.source ? h('span.chip', s.source) : null), h('td.num', fmt.money0(s.value)),
    h('td', iconBtn('x', `Delete the estimate from ${fmt.date(s.date)}`, async () => {
      await attempt(() => api.del(`/balances/${s.id}`), 'Removed'); invalidate(); go('/housing');
    }))));
  const tbody = h('tbody', rows);
  return card('Value estimates', { sub: 'Typed in by you; never looked up online' },
    rows.length ? [h('div.table-wrap', h('table.t.compact', tbody)), limitRows(tbody, 5)] : h('p.muted.small', 'None yet.'),
    h('div.est-form', field('Date', date), field('Value', adorn(val, '$')), field('Source', src), addBtn),
    h('p.small.muted', 'Between estimates the value is a straight line; after the latest it grows at your appreciation rate.'));
}

function paymentsCard(d) {
  const m = d.mortgage;
  const owedBtn = m.account_id ? h('button.btn.sm', { on: { click: () => owedForm(d) } }, icon('edit'), 'Update amount owed') : null;
  if (!d.payments.length) {
    return card('Mortgage payments', { actions: owedBtn },
      empty('No mortgage payments found yet. They’re found by the “Mortgage / Rent” category, or by matching transfers to your mortgage account.'));
  }
  let note = null;
  if (!m.rate) note = 'Enter your interest rate in Home details to split each payment into principal, interest and escrow.';
  else if (!m.pi) note = 'Enter your monthly principal & interest (it’s on your statement) in Home details, or record a few months of balances, to split each payment.';
  const split = d.payments.some((p) => p.principal !== undefined);
  const rows = d.payments.slice().reverse().map((p) => h('tr', h('td', fmt.month(p.month)),
    h('td.num', fmt.money0(p.total)),
    split ? [h('td.num', p.principal !== undefined ? fmt.money0(p.principal) : '—'), h('td.num', p.interest !== undefined ? fmt.money0(p.interest) : '—'),
      h('td.num', p.escrow !== undefined ? fmt.money0(p.escrow) : '—')] : null));
  const last = d.payments[d.payments.length - 1];
  return card('Mortgage payments', { sub: split ? 'Principal counts as saving; interest and escrow as spending' : null, actions: owedBtn },
    split && last.principal !== undefined ? h('div.small.ink2', { style: { marginBottom: '8px' } }, h('strong', `${fmt.month(last.month, true)} payment`), `: ${fmt.money0(last.total)}, in three parts`) : null,
    split && last.principal !== undefined ? hbars([
      { name: 'Principal', value: last.principal, color: 'var(--s3)' },
      { name: 'Interest', value: last.interest, color: 'var(--s2)' },
      { name: 'Escrow (taxes, insurance)', value: last.escrow, color: 'var(--s4)' },
    ], { max: last.total }) : null,
    split ? h('div.small.muted', { style: { margin: '6px 0 12px' } }, `${fmt.month(last.month, true)} · ${m.pi_source === 'derived' ? 'principal & interest worked out from your balance history' : 'using the principal & interest you entered'}`) : null,
    note ? h('p.small.callout', note) : null,
    (() => {
      const tbody = h('tbody', rows);
      return [h('div.table-wrap', h('table.t.compact',
        h('thead', h('tr', h('th', 'Month'), h('th.num', 'Paid'), split ? [h('th.num', 'Principal'), h('th.num', 'Interest'), h('th.num', 'Escrow')] : null)),
        tbody)), limitRows(tbody, 12)];
    })());
}

function payoffCard(d) {
  const m = d.mortgage;
  if (d.owed === null || !m.pi || m.monthly_rate === null) {
    return card('Payoff', {}, empty(d.owed === null ? 'Link your mortgage and record what you owe to see your payoff date.'
      : 'Enter your interest rate (and, if you know it, your monthly principal & interest) in Home details to see your payoff date.'));
  }
  const extra = numInput('', { placeholder: '0', kind: 'money', style: { width: '110px' }, 'aria-label': 'Extra each month' });
  const base = payoff(d.owed, m.monthly_rate, m.pi, 0, m.pmi_threshold);
  if (!base) return card('Payoff', {}, empty('That monthly principal & interest doesn’t cover the interest. Check the rate and payment in Home details.'));
  // A slider and a box for the extra payment, both editing the same number.
  const maxExtra = Math.max(500, Math.ceil((m.pi || 0) / 100) * 100);
  const range = h('input.range', { type: 'range', min: 0, max: maxExtra, step: 25, value: 0, 'aria-label': 'Extra each month' });
  const sentence = h('p.payoff-sentence');
  const out = h('div');
  const chart = h('div');
  const lg = h('div');
  // every third month (and the last) is plenty for the chart
  const pt = (owed) => owed.map((v, k) => ({ k, v })).filter(({ k }) => k % 3 === 0 || k === owed.length - 1).map(({ k, v }) => ({ x: monthsFromNow(k), y: v }));
  const draw = () => {
    const x = Math.max(parseNum(extra.value) || 0, 0);
    const p = payoff(d.owed, m.monthly_rate, m.pi, x, m.pmi_threshold);
    clear(sentence, x > 0
      ? [`Paying ${fmt.money0(x)} extra a month: mortgage-free in `, h('strong', monthLabel(p.months)), `, ${span(base.months - p.months)} sooner, saving `, h('strong', fmt.money0(base.interest - p.interest)), ' in interest.']
      : ['Mortgage-free in ', h('strong', monthLabel(base.months)), ` (${span(base.months)} from now), with ${fmt.money0(base.interest)} of interest still to pay.`]);
    const rows = [h('dt', 'Interest still to pay'), h('dd', fmt.money0(p.interest))];
    if (m.pmi_threshold) {
      rows.push(h('dt', 'PMI can come off'), h('dd', p.pmiOff === 0 ? 'Now: you’re under 80% of the purchase price. Ask your lender to remove it.'
        : `${monthLabel(p.pmiOff)}, when you owe 80% of the purchase price (${fmt.money0(m.pmi_threshold)})`));
    }
    clear(out, h('dl.kv', rows));
    const series = [{ name: 'Owed', color: 'var(--s2)', points: pt(base.owed) }];
    if (x > 0) series.push({ name: `With ${fmt.money0(x)} extra`, color: 'var(--s3)', dash: true, points: pt(p.owed) });
    clear(lg, x > 0 ? legend([{ name: 'Owed', color: 'var(--s2)', kind: 'line' }, { name: `With ${fmt.money0(x)} extra`, color: 'var(--s3)', kind: 'line', dash: true }]) : null);
    lineChart(chart, {
      series, height: 190, zero: true, ariaLabel: 'Mortgage balance owed over time',
      xFormat: (dt) => String(dt.getFullYear()), titleFormat: (dt) => dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
      annotations: [{ x: monthsFromNow(p.months), label: `Paid off ${monthsFromNow(p.months).getFullYear()}` }],
    });
  };
  extra.addEventListener('input', () => { const v = Math.max(parseNum(extra.value) || 0, 0); range.max = Math.max(maxExtra, v); range.value = v; draw(); });
  range.addEventListener('input', () => { extra.value = range.value; extra.dispatchEvent(new Event('blur')); draw(); });
  draw();
  return card('Payoff', { sub: `${fmt.money(m.pi)} principal & interest a month at ${m.rate}%` },
    sentence, lg, chart,
    h('div.payoff-extra', h('div.row.tight', h('label.ink2', 'Extra each month'), h('span.spacer'), adorn(extra, '$')), range),
    out,
    h('div', { style: { marginTop: '8px' } }, h('button.btn.sm.ghost.link-action', { on: { click: () => go('/whatif') } }, 'Compare with investing it', icon('chevron-right'))));
}

function costCard(d, ca) {
  if (!ca || !(ca.total > 0)) {
    return card('Housing costs', {}, empty(ca ? 'No housing spending found yet (categories in the Home group, plus mortgage payments).'
      : 'The average shows once a full month of transactions is in the app.'));
  }
  const items = Object.entries(ca.by_category).map(([name, value]) => ({ name, value }));
  const n = ca.months.length;
  const rows = d.costs.slice().reverse().filter((c) => c.total > 0).map((c) => h('tr', h('td', fmt.month(c.month)), h('td.num', fmt.money0(c.total)),
    h('td.num', fmt.money0(c.take_home)), h('td.num', c.pct === null ? '—' : fmt.pct(c.pct))));
  return h('div.grid.cols-2',
    card('Housing costs', { sub: `${n}-month average · ${ca.months.map((m) => fmt.month(m)).join(', ')}` }, hbars(items),
      h('p.small.muted', { style: { marginTop: '10px' } }, 'The full mortgage payment, including principal, plus everything in the Home category group.')),
    card('Share of take-home pay', { sub: 'Take-home = income without 401(k) from paychecks' },
      (() => {
        const tbody = h('tbody', rows);
        return [h('div.table-wrap', h('table.t.compact',
          h('thead', h('tr', h('th', 'Month'), h('th.num', 'Housing'), h('th.num', 'Take-home'), h('th.num', 'Share'))), tbody)), limitRows(tbody, 6)];
      })()));
}

async function owedForm(d) {
  const date = h('input.input', { type: 'date', value: todayISO() });
  const bal = numInput(d.owed, { placeholder: '0.00', kind: 'money' });
  const ok = await modal('Update amount owed', h('div.form-grid', field('As of', date), field('Amount owed', bal, 'From your lender’s site or statement')),
    { actions: [{ label: 'Cancel', value: false }, { label: 'Save', primary: true, value: true }] });
  if (!ok) return;
  const v = parseNum(bal.value);
  if (v === null) { toast('Enter a number', 'error'); return; }
  await attempt(() => api.post(`/accounts/${d.mortgage.account_id}/balances`, { date: date.value, balance: v }), 'Saved');
  invalidate(); go('/housing');
}

async function setupForm(d) {
  const hm = d.home || {};
  const s = d.setup;
  const name = input({ value: hm.name || 'Home' });
  const propSel = select([{ value: '', label: 'New home account' }, ...s.property_accounts.map((a) => ({ value: a.id, label: a.name }))], hm.property_account_id || '');
  const value = numInput('', { placeholder: 'e.g. 450000' });
  const vdate = h('input.input', { type: 'date', value: todayISO() });
  const vsrc = input({ placeholder: 'Zillow, Redfin, appraisal…' });
  const newValue = h('div.form-grid', field('Estimated value', value), field('As of', vdate), field('Source', vsrc));
  const mortSel = select([{ value: '', label: 'No mortgage' }, { value: 'new', label: 'Add a mortgage account' }, ...s.mortgage_accounts.map((a) => ({ value: a.id, label: a.name }))],
    hm.mortgage_account_id || (s.mortgage_accounts.length ? s.mortgage_accounts[0].id : ''));
  const owed = numInput('', { placeholder: 'Amount owed today' });
  const lender = input({ placeholder: 'Your lender' });
  const newMort = h('div.form-grid', field('Amount owed', owed), field('Lender', lender));
  const rate = numInput(hm.rate ?? '', { placeholder: 'e.g. 6.25' });
  const pi = numInput(hm.pi ?? '', { placeholder: 'optional' });
  const pmi = numInput(hm.pmi ?? '', { placeholder: 'optional' });
  const price = numInput(hm.purchase_price ?? '', { placeholder: 'optional' });
  const appr = numInput(hm.appreciation ?? 3, {});
  const sync = () => {
    newValue.style.display = propSel.value ? 'none' : '';
    newMort.style.display = mortSel.value === 'new' ? '' : 'none';
  };
  propSel.addEventListener('change', sync);
  mortSel.addEventListener('change', sync);
  sync();
  const body = h('div.stack',
    h('div.form-grid', field('Name', name), field('Home value account', propSel, 'Its balances are your value estimates')),
    newValue,
    h('div.form-grid', field('Mortgage', mortSel, 'A mortgage synced by SimpleFIN shows up here')),
    newMort,
    h('div.form-grid',
      field('Interest rate (%)', rate, 'Splits payments into principal, interest and escrow'),
      field('Monthly principal & interest', pi, 'On your statement. Blank = worked out from your balance history'),
      field('PMI per month', pmi, 'Only if you pay it'),
      field('Purchase price', price, 'For when PMI can come off'),
      field('Appreciation (% a year)', appr, 'Grows the value after your latest estimate')));
  await modal(d.configured ? 'Home details' : 'Set up your home', body, { wide: true, actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, onClick: async () => {
    const payload = {
      name: name.value.trim() || 'Home',
      property_account_id: propSel.value ? Number(propSel.value) : null,
      mortgage_account_id: mortSel.value && mortSel.value !== 'new' ? Number(mortSel.value) : null,
      rate: parseNum(rate.value), pi: parseNum(pi.value), pmi: parseNum(pmi.value), purchase_price: parseNum(price.value), appreciation: parseNum(appr.value),
    };
    if (!propSel.value) {
      if (parseNum(value.value) === null) { toast('Enter an estimated value', 'error'); return false; }
      payload.new_property = { name: payload.name, balance: parseNum(value.value), date: vdate.value, source: vsrc.value.trim() || 'estimate' };
    }
    if (mortSel.value === 'new') {
      if (parseNum(owed.value) === null) { toast('Enter the amount owed', 'error'); return false; }
      payload.new_mortgage = { name: `${payload.name} mortgage`, balance: parseNum(owed.value), institution: lender.value.trim() || null };
    }
    try { await api.put('/housing', payload); } catch (e) { toast(e.message, 'error'); return false; }
    toast('Saved'); invalidate(); go('/housing'); return true;
  } }] });
}
