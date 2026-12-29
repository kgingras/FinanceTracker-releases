// In retirement (v1.55, retired.py): what's spent, what comes in on its own and what savings cover; growth against withdrawals;
// how long the money lasts; required withdrawals. In the sidebar once "retired" is ticked; the page itself always opens.
import { api, invalidate } from '../api.js';
import { h, add, clear, fmt, card, pageHead, linkAction, tile, numInput, field, parseNum, icon, select, adorn, setNum, limitRows, modal, attempt, toast, undoToast, empty, saveStatus, iconBtn } from '../ui.js';
import { columnChart, lineChart, legend } from '../charts.js';
import { moneyLasts } from '../plan.js';
import { go, refreshRetired } from '../app.js';

const short = (iso) => fmt.date(iso, { month: 'short', day: 'numeric' });
const pc = (v, d = 1) => fmt.pct(v, d);
const C = { ss: 'var(--s1)', pension: 'var(--s2)', savings: 'var(--s3)', other: 'var(--s4)', growth: 'var(--s7)' };
const KIND = { ira: 'IRA', '403b': '403(b)', plan: '401(k) or other plan', none: 'No required withdrawal' };

// The "we're retired" tick box, for this page, Settings and the Retirement plan. onChange(on) runs once it's saved.
export function retiredCheck(on, onChange) {
  const cb = h('input', { type: 'checkbox', checked: on });
  cb.addEventListener('change', async () => {
    try { await attempt(() => api.put('/retired', { on: cb.checked })); } catch { cb.checked = !cb.checked; return; }
    await refreshRetired(cb.checked);
    toast(cb.checked ? 'The In retirement page is in the menu, under Plan.' : 'The In retirement page is out of the menu. Nothing was deleted.', { kind: 'info' });
    if (onChange) onChange(cb.checked);
  });
  return h('label.check', cb, 'I’m retired (or we are): show the In retirement page');
}

export async function render(root) {
  let d = await api.get('/retired');
  const status = saveStatus();
  const sub = 'What you spend, what comes in on its own, and what your savings have to cover.';
  if (!d.on) {
    add(root, pageHead('In retirement', sub),
      card('For a household living off its savings', {},
        h('p.ink2', { style: { marginTop: 0 } }, 'This page follows your savings accounts, what you take out of them, what you spend each month and how long the money lasts. Tick the box to add it to the menu. You can untick it any time, here or in Settings.'),
        retiredCheck(false, () => go('/retired'))));
    return;
  }
  const body = h('div', { style: { display: 'contents' } });
  add(root, pageHead('In retirement', sub, status.el,
    h('button.btn.sm', { type: 'button', on: { click: () => pickAccounts() } }, icon('gear'), 'Accounts counted')), body);
  const planNeed = { monthly: null, changed: null }; // what spending needs from savings (the sliders), for the withdrawal plan
  const states = {}; // "Show all" choices survive redraws
  const reload = async () => { d = await api.get('/retired'); draw(); };
  // false keeps a dialog open, with the reason in a message
  const save = async (path, b, msg) => { try { await attempt(() => api.put(path, b), msg); } catch { return false; } await reload(); return true; };

  function draw() {
    if (!d.accounts.length) {
      clear(body, card(null, {}, empty({ icon: 'piggy', title: 'No savings accounts yet', text: 'Add your IRA, 401(k), brokerage and savings accounts, with a balance for each, and this page fills in.',
        action: h('button.btn.primary', { type: 'button', on: { click: () => go('/accounts') } }, 'Accounts') })));
      return;
    }
    planNeed.changed = null; // the old card's rows are going away
    const out = outlookCard();
    clear(body, story(), notes(), h('div.grid.cols-4', ...tiles(out.tile)),
      h('div.grid.cols-2', paidCard(), growthCard()),
      out.el, planCard(), accountsCard(),
      h('div.grid.cols-2', rmdCard(), incomeCard()),
      movesCard(),
      h('p.small.muted', { style: { margin: 0 } }, 'Estimates, not personal advice.'));
  }

  // ------------------------------------------------------------ the sentence, what's missing, the tiles
  function story() {
    const b = d.burn.monthly, inc = d.comes_in;
    if (b === null) return h('div.headline', h('span', 'What you spend shows after one full month of checking and card transactions.'));
    const gap = b - inc;
    return h('div.headline', h('span', 'You spend about ', h('strong', fmt.money0(b)), ' a month. ',
      inc >= 1 ? [h('strong', fmt.money0(inc)), ' comes in on its own, '] : 'No regular income was found, ',
      gap > 1 ? ['so about ', h('strong', fmt.money0(gap)), ' a month has to come from savings.'] : 'which covers it all: savings can be left alone.'));
  }
  function notes() {
    const list = [];
    if (d.unknown.count) {
      list.push(h('div.callout.warn', h('span', h('strong', d.unknown.count === 1 ? 'One withdrawal needs an account' : `${d.unknown.count} withdrawals need an account`),
        ` (${fmt.money0(d.unknown.amount)}). Until you say where ${d.unknown.count === 1 ? 'it' : 'they'} came from, growth looks lower than it was by that much. Pick it under `,
        h('a', { href: '#', on: { click: (e) => { e.preventDefault(); const el = document.getElementById('ret-moves'); if (el) el.scrollIntoView({ block: 'start' }); } } }, 'Withdrawals this year'), '.')));
    }
    return list.length ? list : null;
  }
  function tiles(lastTile) {
    const n = d.nest, t = d.taken12;
    return [
      tile({ label: 'Nest egg', value: fmt.money0(n.total), num: n.total, format: fmt.money0,
        sub: n.change !== null ? `${fmt.signed(n.change)} since ${n.since.endsWith('-12-31') ? 'January 1' : short(n.since)}, after withdrawals` : 'Add a second balance to see how it changes' }),
      tile({ label: 'Burn rate', value: d.burn.monthly === null ? '—' : fmt.money0(d.burn.monthly) + '/mo', num: d.burn.monthly, format: (v) => fmt.money0(v) + '/mo',
        sub: d.burn.months ? `What you spend, average of ${d.burn.months === 1 ? 'the last full month' : `${d.burn.months} full months`}${d.burn.principal >= 1 ? ', mortgage principal included' : ''}` : 'Needs one full month of spending' }),
      tile({ label: 'Taken out, 12 months', value: fmt.money0(t.gross), num: t.gross, format: fmt.money0,
        sub: t.count ? `${pc(t.rate || 0)} of the nest egg${t.withheld >= 1 ? ` · ${fmt.money0(t.withheld)} of it went to tax` : ''}` : 'No withdrawals found' }),
      lastTile];
  }

  // ------------------------------------------------------------ charts
  function paidCard() {
    const ms = d.months;
    if (!ms.length) return card('What paid for each month', {}, empty('Shows after one full month of transactions.'));
    const all = [['ss', 'Social Security'], ['pension', 'Pension & benefits'], ['other', 'Other income'], ['savings', 'From savings']];
    const series = all.filter(([k]) => ms.some((m) => m[k] > 0.5)).map(([k, name]) => ({ name, color: C[k], values: ms.map((m) => Math.max(0, m[k])) }));
    const box = h('div');
    requestAnimationFrame(() => columnChart(box, { categories: ms.map((m) => m.month), series: series.length ? series : [{ name: 'Income', color: C.other, values: ms.map(() => 0) }], stacked: true, height: 250,
      lines: [{ name: 'Spent', values: ms.map((m) => m.spent), color: 'var(--ink)' }], labelFormat: (m) => fmt.month(m), titleFormat: (m) => fmt.month(m, true),
      ariaLabel: 'Income by source and spending for each month' }));
    return card('What paid for each month', { sub: 'Money that reached checking; the line is what you spent' },
      legend([...series.map((s) => ({ name: s.name, color: s.color })), { name: 'Spent', color: 'var(--ink)', kind: 'line' }]), box);
  }
  function growthCard() {
    const qs = d.quarters, n = d.nest;
    if (!qs.some((q) => q.growth !== null)) {
      return card('Growth and withdrawals', {}, empty({ icon: 'trend', title: 'Growth needs two balances', text: 'It shows once an account has balances on two dates. Importing older statements fills in the past.',
        action: h('button.btn.sm', { type: 'button', on: { click: () => go('/import') } }, 'Import statements') }));
    }
    const name = (q) => { const [y, m] = q.start.split('-').map(Number); return `Q${(m - 1) / 3 + 1} ’${String(y).slice(2)}`; };
    const box = h('div');
    requestAnimationFrame(() => columnChart(box, { categories: qs.map(name), height: 250,
      series: [{ name: 'Growth', color: C.growth, values: qs.map((q) => q.growth ?? 0) }, { name: 'Taken out', color: C.savings, values: qs.map((q) => q.out) }],
      titleFormat: (c, i) => c + (qs[i].partial ? ' so far' : ''),
      extraRows: (i) => [...(qs[i].in >= 1 ? [{ name: 'Put in', value: fmt.money0(qs[i].in) }] : []),
        ...(qs[i].growth === null ? [{ name: 'no balances yet, so growth isn’t known', value: '—' }] : qs[i].accounts < qs[i].of ? [{ name: `growth of ${qs[i].accounts} of ${qs[i].of} accounts (the rest have no balances then)`, value: '' }] : [])],
      ariaLabel: 'Growth and withdrawals per quarter' }));
    return card('Growth and withdrawals', { sub: n.growth === null ? null : `This year savings ${n.growth >= 0 ? 'grew' : 'lost'} ${fmt.money0(Math.abs(n.growth))} and you took out ${fmt.money0(n.out)}` },
      legend([{ name: 'Growth', color: C.growth }, { name: 'Taken out', color: C.savings }]), box);
  }

  // ------------------------------------------------------------ how long it lasts
  function outlookCard() {
    const o = { ...d.outlook };
    const avg = Math.round((d.burn.monthly || 0) / 50) * 50;
    const year = Number(d.today.slice(0, 4));
    const ppl = d.people.filter((p) => Number(p.birth_year));
    const me = ppl.length ? year - Number(ppl[0].birth_year) : null;
    const youngest = ppl.length ? Math.min(...ppl.map((p) => year - Number(p.birth_year))) : null;
    const years = youngest === null ? 35 : Math.max(5, Math.min(60, 100 - youngest));
    const hasPay = d.sources.some((s) => s.kind === 'pay'), hasPension = d.sources.some((s) => s.kind === 'pension');
    const left = Math.max(0, ...d.people.map((p) => (Number(p.birth_year) || 0) + (Number(p.retire_age) || 65) - year).filter((n) => n < 60));
    const val = { spend: o.spend ?? avg, ret: o.ret ?? 5, tax: o.tax ?? (d.tax_seen !== null ? Math.round(d.tax_seen) : 10), drop: !!o.drop, one: !!o.one, pay_years: o.pay_years ?? Math.max(1, left),
      one_years: o.one_years ?? 5, keep_pension: o.keep_pension ?? 50, one_spend: o.one_spend ?? 80 };
    // Interest and dividends that reach checking are part of the return already, so they aren't counted twice.
    const sources = d.sources.map((s) => (s.kind === 'other' ? { ...s, monthly: s.monthly - ((s.detail || []).find((x) => x.name === 'Interest & Dividends')?.monthly || 0) } : s));
    const infl = Number(d.inflation) || 2.5;
    const run = (ret) => moneyLasts({ ...val, ret, start: d.nest.total, inflation: infl, sources, years, year0: year });
    const when = (r, cap = false) => {
      const at = r.ran;
      if (at === null) return youngest === null ? `${years}+ years` : `${cap ? 'Past' : 'past'} age 100${ppl.length > 1 ? ' for you both' : ''}`;
      return me === null ? `${cap ? 'About' : 'about'} ${at + 1} years` : `${cap ? 'To' : 'to'} about age ${me + at} (${year + at})`;
    };
    const tileEl = h('div'), big = h('div.big-num'), says = h('div.small.ink2'), box = h('div'), says2 = h('div.small.muted', { style: { marginTop: '6px' } });
    let timer = null;
    const queue = (patch) => {
      status.saving();
      Object.assign(d.outlook, patch);
      clearTimeout(timer);
      timer = setTimeout(() => status.track(api.put('/retired', { outlook: d.outlook }), () => queue({})), 600);
    };
    function redraw() {
      const mid = run(val.ret), better = run(val.ret + 1.5), worse = run(val.ret - 1.5);
      const worseSays = `If returns are worse (${+(val.ret - 1.5).toFixed(2)}% a year): ${when(worse)}`;
      clear(tileEl, tile({ label: 'Money lasts', value: when(mid, true).replace(' for you both', ''), sub: worseSays }));
      big.textContent = when(mid, true);
      says.textContent = `${worseSays}. All in today’s dollars.`;
      const x = (p) => (me === null ? p.t : me + p.t);
      const line = (name, r, color, dash) => ({ name, color, dash, points: r.points.map((p) => ({ x: x(p), y: p.balance })) });
      lineChart(box, { xType: 'linear', height: 290, zero: true, series: [line('Expected', mid, 'var(--accent)'), line('Better', better, 'var(--s7)', true), line('Worse', worse, 'var(--s2)', true)],
        xFormat: (v) => (me === null ? `${v} yr` : String(v)), titleFormat: (v) => (me === null ? `In ${+v} years (${year + +v})` : `${ppl.length > 1 ? `${ppl[0].name} at ` : 'Age '}${+v} (${year + +v - me})`),
        ariaLabel: 'Savings left each year at three rates of return' });
      const need = mid.points[1] ? mid.points[1].taken : 0;
      planNeed.monthly = d.burn.monthly === null && !d.outlook.spend ? null : need / 12;
      if (planNeed.changed) planNeed.changed();
      says2.textContent = `At ${fmt.money0(val.spend)} a month, about ${fmt.money0(need)} comes out of savings in the first year, tax included`
        + (d.nest.total > 0 ? ` (${pc(need / d.nest.total)} of the nest egg).` : '.');
    }
    const lever = (key, label, { min, max, step, money = false, unit = '%' }) => {
      const b = numInput(val[key], { class: 'input num sm', kind: money ? 'money' : undefined, style: { width: '104px' }, 'aria-label': label });
      const r = h('input.range', { type: 'range', min, max: Math.max(max, val[key]), step, value: val[key], 'aria-label': label });
      const set = (v, from) => {
        if (v === null) return;
        val[key] = v;
        if (from !== b) setNum(b, v);
        if (from !== r) { r.max = Math.max(Number(r.max), v); r.value = v; }
        redraw(); queue({ [key]: v });
      };
      b.addEventListener('input', () => { const v = parseNum(b.value); if (v !== null && v >= 0) set(v, b); });
      r.addEventListener('input', () => set(Number(r.value), r));
      return Object.assign(h('div.lever', h('div.row.tight', h('label.small.ink2', label), h('span.spacer'), adorn(b, money ? '$' : null, money ? null : unit)), r), { set });
    };
    const spend = lever('spend', 'Spending a month', { min: 0, max: Math.max(10000, avg * 2), step: 50, money: true });
    const back = h('button.btn.sm.ghost', { type: 'button', on: { click: () => { spend.set(avg); queue({ spend: null }); } } }, `Use my average (${fmt.money0(avg)})`);
    const check = (key, label) => { const cb = h('input', { type: 'checkbox', checked: val[key] }); cb.addEventListener('change', () => { val[key] = cb.checked; redraw(); queue({ [key]: cb.checked }); extra.classList.toggle('hidden', !val.one); }); return h('label.check', cb, label); };
    const small = (key, label, unit, w = '84px') => {
      const b = numInput(val[key], { class: 'input num sm', style: { width: w }, 'aria-label': label });
      b.addEventListener('input', () => { const v = parseNum(b.value); if (v !== null && v >= 0) { val[key] = v; redraw(); queue({ [key]: v }); } });
      return h('div.row.tight', h('span.small.ink2', label), h('span.spacer'), adorn(b, null, unit));
    };
    const extra = h('div.stack.tight', small('one_years', 'Starting in', 'years', '96px'), small('one_spend', 'Spending drops to', '%'), hasPension ? small('keep_pension', 'Pension that continues', '%') : null,
      h('div.small.muted', 'The larger Social Security check stays and the smaller one stops.'));
    extra.classList.toggle('hidden', !val.one);
    const couple = d.people.length > 1 || d.sources.filter((s) => s.kind === 'ss').length > 1;
    const planned = d.sources.filter((s) => s.from_year);
    redraw();
    const el = card('How long the money lasts', { sub: 'Drag the sliders; they’re saved', id: 'ret-lasts' },
      h('div.retired-outlook', h('div', big, says, legend([{ name: 'Expected', color: 'var(--accent)', kind: 'line' }, { name: `Better (+1.5%)`, color: 'var(--s7)', kind: 'line', dash: true }, { name: 'Worse (−1.5%)', color: 'var(--s2)', kind: 'line', dash: true }]), box, says2),
        h('div.stack.tight', spend, avg ? back : null,
          lever('ret', 'Return a year', { min: 0, max: 10, step: 0.25 }), lever('tax', 'Tax on withdrawals', { min: 0, max: 40, step: 1 }),
          hasPay ? small('pay_years', 'Paychecks keep coming for', 'years', '96px') : null,
          check('drop', 'Savings drop 25% this coming year'), couple ? check('one', 'One of us on our own') : null, extra)),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, `Social Security keeps up with inflation (${infl}% a year)${hasPension ? '; the pension stays the same dollars, so it buys less over time' : ''}. `
        + (planned.length ? `Counted from when they start: ${planned.map((s) => `${s.name} in ${s.from_year}`).join(', ')}. ` : '')
        + 'Real returns go up and down, so look at the Worse line too.' + (me === null ? ' Add birth years on the Retirement plan page to see ages.' : '')));
    return { el, tile: tileEl };
  }

  // ------------------------------------------------------------ which accounts pay, and how much a month (retired.py `draws`)
  function planCard() {
    const tot = h('div.small.ink2', { style: { margin: '10px 0 0' }, 'aria-live': 'polite' }), rmdNote = h('div');
    const foot = [h('strong'), h('strong'), h('strong')];
    let timer = null, waiting = {};
    const queue = (id, v) => {
      waiting[id] = v; status.saving(); clearTimeout(timer);
      const send = () => { const b = waiting; waiting = {}; status.track(api.put('/retired', { draws: b }), () => { waiting = { ...b, ...waiting }; send(); }); };
      timer = setTimeout(send, 600);
    };
    const monthly = (a) => (!a.draw || a.draw.value === null ? null : a.draw.by === 'pct' ? (a.now === null ? null : Math.max(0, a.now) * a.draw.value / 1200) : a.draw.value);
    const year = Number(d.today.slice(0, 4)), me = d.people.find((p) => Number(p.birth_year));
    const infl = Number(d.inflation) || 2.5;
    const totals = () => {
      const used = d.accounts.filter((a) => a.draw), sum = used.reduce((s, a) => s + (monthly(a) || 0), 0);
      foot[0].textContent = fmt.money0(sum);
      foot[1].textContent = d.nest.total > 0 && sum ? pc(sum * 12 / d.nest.total) : '—';
      foot[2].textContent = fmt.money0(d.accounts.reduce((s, a) => s + (a.actual_monthly || 0), 0));
      const need = planNeed.monthly;
      clear(tot, !used.length ? 'Tick the accounts you live off and type what each one pays you a month.'
        : !sum ? 'Type what each ticked account pays you a month.'
          : need === null ? `Together they pay ${fmt.money0(sum)} a month before tax.`
            : [`Together they pay `, h('strong', fmt.money0(sum)), ` a month before tax. Your spending needs about `, h('strong', fmt.money0(need)), ' from savings, tax included: ',
              Math.abs(sum - need) < Math.max(25, need * 0.02) ? 'that matches.' : sum < need ? h('strong', `${fmt.money0(Math.round(need) - Math.round(sum))} a month short.`) : `${fmt.money0(Math.round(sum) - Math.round(need))} a month more than you need.`]);
      // A plan that takes less than the IRS requires this year
      const low = d.rmd.people.filter((p) => p.started && p.required).flatMap((p) => p.pools.filter((x) => x.required && x.ids.some((id) => d.accounts.find((a) => a.id === id)?.draw))
        .map((x) => ({ x, p, plan: 12 * x.ids.reduce((s, id) => { const a = d.accounts.find((q) => q.id === id); return s + (a ? monthly(a) || 0 : 0); }, 0) })).filter((r) => r.plan > 0 && r.plan < r.x.required - 1));
      clear(rmdNote, low.map((r) => h('div.callout.warn', { style: { marginTop: '10px' } }, h('span', `${r.x.name}: the plan takes ${fmt.money0(r.plan)} a year, less than ${r.p.name}’s required ${fmt.money0(r.x.required)} for ${year}. At least ${fmt.money0(Math.ceil(r.x.required / 12))} a month would cover it.`))));
    };
    const tb = h('tbody', d.accounts.map((a) => {
      const cb = h('input', { type: 'checkbox', checked: !!a.draw, 'aria-label': `Use ${a.name} for withdrawals` });
      const amt = numInput(a.draw ? a.draw.value : null, { class: 'input num sm', kind: 'money', style: { width: '96px' }, 'aria-label': `${a.name}: withdrawal` });
      const by = select([{ value: 'amount', label: '$ a month' }, { value: 'pct', label: '% a year' }], a.draw ? a.draw.by : 'amount', { class: 'select sm', 'aria-label': `${a.name}: dollars or percent` });
      const month = h('span'), rate = h('span'), lasts = h('span');
      const show = () => {
        amt.disabled = by.disabled = !a.draw;
        const m = monthly(a);
        month.textContent = m === null ? '—' : fmt.money0(m);
        rate.textContent = m === null || !(a.now > 0) ? '—' : pc(m * 12 / a.now);
        if (!m || !(a.now > 0)) lasts.textContent = '—';
        else if (a.draw.by === 'pct') lasts.textContent = 'Always some left';
        else {
          const r = moneyLasts({ start: a.now, spend: m, ret: d.outlook.ret ?? 5, inflation: infl, years: 60, year0: year });
          lasts.textContent = r.ran === null ? '60+ years' : r.ran === 0 ? 'Under a year' : `About ${r.ran} year${r.ran === 1 ? '' : 's'}${me ? ` (${year + r.ran})` : ''}`;
        }
        totals();
      };
      const change = () => {
        const v = parseNum(amt.value);
        a.draw = cb.checked ? { by: by.value, value: v === null || v < 0 || (by.value === 'pct' && v > 100) ? null : v } : null;
        show(); queue(a.id, a.draw);
      };
      cb.addEventListener('change', () => {
        if (cb.checked && parseNum(amt.value) === null && a.actual_monthly) setNum(amt, Math.round(a.actual_monthly)); // start from what's really taken
        change(); if (cb.checked) amt.focus();
      });
      amt.addEventListener('input', change);
      by.addEventListener('change', () => { // keep the same withdrawal, said the other way
        const m = monthly(a);
        if (m !== null && a.now > 0) setNum(amt, by.value === 'pct' ? Math.round(m * 120000 / a.now) / 100 : Math.round(m));
        change();
      });
      a.show = show; show();
      return h('tr', h('td', h('label.check', cb, a.name)), h('td', h('div.row.tight', { style: { flexWrap: 'nowrap' } }, amt, by)), h('td.num', month), h('td.num', rate),
        h('td.num', a.actual_monthly === null ? '—' : fmt.money0(a.actual_monthly)), h('td.num', lasts));
    }), h('tr.total', h('td', h('strong', 'Total')), h('td'), h('td.num', foot[0]), h('td.num', foot[1]), h('td.num', foot[2]), h('td')));
    planNeed.changed = () => d.accounts.forEach((a) => a.show && a.show());
    totals();
    return card('Withdrawal plan', { id: 'ret-plan', sub: 'Which accounts you live off, and what each one pays a month' },
      h('div.table-wrap', h('table.t.num-heads', h('thead', h('tr', h('th', 'Used for withdrawals'), h('th', 'Take out'), h('th.num', 'A month'), h('th.num', 'Of its balance, a year'),
        h('th.num', { title: 'Average a month over the last 12, or since the first withdrawal in them. Tax withheld included.' }, 'Really taken, a month'), h('th.num', 'Lasts'))), tb)),
      tot, rmdNote,
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'Amounts are before tax and go up with inflation. “Lasts” uses the return a year set above. This is a plan to compare with: the app never moves money.'));
  }

  // ------------------------------------------------------------ accounts
  function accountsCard() {
    const tb = h('tbody', d.accounts.map((a) => h('tr',
      h('td', h('a', { href: `#/accounts?id=${a.id}` }, a.name), a.draw ? h('span.chip.row-chip', 'pays you') : null, a.later ? h('div.small.muted', `Balance from ${short(a.balance_date)}: ${fmt.money0(a.later)} taken out since isn’t in it yet`)
        : a.start_date && a.start_date.slice(0, 4) === d.today.slice(0, 4) ? h('div.small.muted', `First balance ${short(a.start_date)}`) : null),
      h('td.small.ink2', a.kind), h('td.num', a.start === null ? '—' : fmt.money0(a.start)),
      h('td.num', a.growth === null ? h('span.small.muted', { title: 'Growth needs balances on two dates' }, 'needs a second balance') : fmt.signed(a.growth)),
      h('td.num', a.out ? fmt.money0(a.out) : '—'), h('td.num', a.in ? fmt.money0(a.in) : '—'), h('td.num', a.now === null ? '—' : h('strong', fmt.money0(a.now))))));
    const sum = (k) => d.accounts.reduce((s, a) => s + (a[k] || 0), 0);
    add(tb, h('tr.total', h('td', h('strong', 'Total')), h('td'), h('td.num', h('strong', fmt.money0(sum('start')))), h('td.num', h('strong', fmt.signed(sum('growth')))),
      h('td.num', h('strong', fmt.money0(sum('out')))), h('td.num', h('strong', fmt.money0(sum('in')))), h('td.num', h('strong', fmt.money0(sum('now'))))));
    return card('Accounts', { sub: 'What each one did this year', actions: linkAction('Accounts counted', () => pickAccounts()) },
      h('div.table-wrap', h('table.t.sticky-col.num-heads', h('thead', h('tr', h('th', 'Account'), h('th', 'Kind'), h('th.num', 'January 1'), h('th.num', 'Growth'), h('th.num', 'Taken out'), h('th.num', 'Put in'), h('th.num', 'Now'))), tb)));
  }
  function pickAccounts() {
    const picks = {};
    const list = h('div.stack.tight', d.choices.map((a) => {
      const cb = h('input', { type: 'checkbox', checked: a.on });
      cb.addEventListener('change', () => { picks[a.id] = cb.checked; });
      return h('label.check', cb, h('span', a.name, h('span.small.muted', ` · ${a.type_label}${a.balance === null ? '' : ` · ${fmt.money0(a.balance)}`}`)));
    }));
    modal('Accounts counted as your nest egg', h('div', h('p.ink2', { style: { marginTop: 0 } }, 'Savings you live off. Moving money between these isn’t a withdrawal; moving it to checking is.'), list), {
      actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, enter: true, onClick: () => save('/retired', { accounts: picks }, 'Saved') }] });
  }

  // ------------------------------------------------------------ required withdrawals
  function rmdCard() {
    const r = d.rmd;
    const link = h('p.small.muted', { style: { margin: '10px 0 0' } }, 'Last December 31’s balance, divided by the IRS figure for your age (Uniform Lifetime Table). Roth accounts have none while you’re alive. Check the amount with your IRA company before relying on it.');
    if (!r.people.length || r.people.every((p) => !p.birth_year)) {
      return card('Required withdrawals (RMD)', { sub: 'What the IRS makes you take out each year' }, empty({ icon: 'clock', title: 'Add your birth year', text: 'Required withdrawals start at 73 or 75, depending on the year you were born.',
        action: h('button.btn.sm', { type: 'button', on: { click: () => go('/retirement') } }, 'Retirement plan') }));
    }
    const parts = [];
    for (const c of r.carry) parts.push(h('div.callout.warn', h('span', h('strong', `${c.name}: ${fmt.money0(c.left)} due by April 1`), `, the first required withdrawal, put off from ${c.for_year}. This year’s is due by December 31 as well, on top of it.`)));
    for (const u of r.unassigned) {
      const s = select([{ value: '', label: 'Whose is it?' }, ...r.people.map((p) => ({ value: p.name, label: p.name }))], '', { class: 'select sm', 'aria-label': `Whose is ${u.name}?` });
      s.addEventListener('change', async () => { if (s.value && await attempt(() => api.patch(`/accounts/${u.id}`, { owner: s.value }), 'Saved')) { invalidate(); reload(); } });
      parts.push(h('div.row.tight', h('span.grow', u.name), s));
    }
    for (const p of r.people) {
      if (!p.birth_year) { parts.push(h('div.small.ink2', `${p.name}: add a birth year on the Retirement plan page.`)); continue; }
      if (!p.started) { parts.push(h('div.ink2', h('strong', p.name), `: starts in ${p.start_year}, at ${p.start_age}. The first one is due by April 1, ${p.start_year + 1}.`)); continue; }
      const none = !p.pools.length;
      const missing = p.pools.flatMap((x) => x.missing);
      parts.push(h('div.stack.tight',
        h('div', h('strong', `${p.name}, ${p.age} this year`)),
        none ? h('div.small.ink2', 'No pre-tax retirement account of theirs is counted here.') : missing.length && !p.required ? null
          : h('div.row', h('span.big-num', fmt.money0(p.left)), h('span.ink2', p.left >= 1 ? `still to take by ${fmt.date(p.deadline, { month: 'long', day: 'numeric', year: 'numeric' })}` : 'left to take: done for this year')),
        p.required ? h('div.meter' + (p.left < 1 ? '.good' : ''), h('span', { style: { width: `${Math.min(100, 100 * p.taken / p.required)}%` } })) : null,
        p.required ? h('div.small.ink2', `${fmt.money0(p.taken)} of ${fmt.money0(p.required)} taken · divided by ${p.divisor}`) : null,
        h('div.stack.tight', p.accounts.map((a) => h('div.row.tight.small', h('span.grow', a.name, h('span.muted', ` · ${KIND[a.kind]}`)),
          a.kind === 'none' ? null : a.base === null ? h('button.btn.sm', { type: 'button', on: { click: () => rmdDialog(a) } }, 'Add its December 31 balance')
            : h('span.num', `${a.rough ? '~' : ''}${fmt.money0(a.required || 0)}`), iconBtn('edit', `Details for ${a.name}`, () => rmdDialog(a))))),
        p.accounts.some((a) => a.rough) ? h('div.small.warn-text', `~ The last balance before December 31 is more than a month older (${p.accounts.filter((a) => a.rough).map((a) => `${a.name}: ${fmt.date(a.base_date)}`).join(', ')}). Type the real one from your statement.`) : null,
        p.pools.length > 1 ? h('div.small.muted', `Each 401(k) has to pay its own; IRAs can be taken from any one of them. Left: ${p.pools.map((x) => `${x.name} ${fmt.money0(x.left)}`).join(', ')}.`) : null,
        p.first_year ? h('div.small.muted', `This is ${p.name}’s first one, so it can wait until April 1. Waiting means two in the same tax year.`) : null,
        p.unsettled ? h('div.small.muted', 'For people born in 1959 the IRS has proposed 73, but the final rule isn’t out. Ask your IRA company.') : null,
        p.young_spouse ? h('div.small.muted', 'With a spouse more than 10 years younger who is the only beneficiary, a different table applies and less is required. This uses the standard one.') : null));
    }
    return card('Required withdrawals (RMD)', { sub: `What the IRS makes you take out in ${r.year}` }, h('div.stack', parts), link);
  }
  function rmdDialog(a) {
    const kind = select(Object.entries(KIND).map(([value, label]) => ({ value, label })), a.kind);
    const base = numInput(a.typed ? a.base : null, { kind: 'money', placeholder: a.base !== null && !a.typed ? fmt.money0(a.base).replace('$', '') : '', style: { width: '160px' } });
    const extra = numInput(a.extra || null, { kind: 'money', style: { width: '160px' } });
    modal(a.name, h('div.stack',
      field('Kind of account', kind, 'Choose No required withdrawal for one you inherited (its rules differ), or a 401(k) at a job you still have.'),
      field(`Balance on December 31, ${d.rmd.year - 1}${a.roth_part ? ' (the pre-tax part)' : ''}`, adorn(base, '$'), a.base !== null && !a.typed ? `Blank = ${fmt.money0(a.base)}, from the app’s balance on ${fmt.date(a.base_date)}` : 'From your year-end statement'),
      field('Also taken this year, not seen in checking', adorn(extra, '$'), 'For example given straight to a charity, or moved to your brokerage account.')), {
      actions: [{ label: 'Cancel' }, { label: 'Save', primary: true, enter: true, onClick: () => save('/retired/rmd', { account: a.id, kind: kind.value, balance: parseNum(base.value), extra: parseNum(extra.value) }, 'Saved') }] });
  }

  // ------------------------------------------------------------ income, next 12 months
  function incomeCard() {
    const year = Number(d.today.slice(0, 4));
    const list = d.sources.filter((s) => !s.from_year), soon = d.sources.filter((s) => s.from_year && s.from_year <= year + 1);
    const b = d.burn.monthly;
    const row = (name, m, note) => h('tr', h('td', name, note ? h('div.small.muted', note) : null), h('td.num', fmt.money0(m)), h('td.num', fmt.money0(m * 12)));
    const tb = h('tbody', list.map((s) => row(s.name, s.monthly, s.detail ? s.detail.map((x) => x.name).slice(0, 4).join(', ') : null)),
      b !== null && b - d.comes_in > 1 ? row('From savings', b - d.comes_in, 'To cover the rest of your spending') : null,
      b !== null ? h('tr.total', h('td', h('strong', 'What you spend')), h('td.num', h('strong', fmt.money0(b))), h('td.num', h('strong', fmt.money0(b * 12)))) : null);
    return card('Income, next 12 months', { sub: 'What to expect if nothing changes' },
      list.length || b !== null ? h('div.table-wrap', h('table.t.num-heads', h('thead', h('tr', h('th', 'Source'), h('th.num', 'A month'), h('th.num', 'A year'))), tb)) : empty('Shows once income is in checking.'),
      list.length ? null : h('p.small.ink2', 'Put Social Security and pension deposits in their categories (under Retirement income) and they show here after the second one.'),
      soon.length ? h('p.small.ink2', `Starting ${soon.map((s) => `in ${s.from_year}: ${s.name}, ${fmt.money0(s.monthly)} a month`).join('; ')}.`) : null,
      b !== null && d.comes_in > b + 1 ? h('p.small.ink2', `${fmt.money0(d.comes_in - b)} a month is left over.`) : null);
  }

  // ------------------------------------------------------------ withdrawals
  function movesCard() {
    const ms = d.moves;
    const how = { guess: 'best guess', remembered: 'same as last time' };
    const tb = h('tbody', ms.map((m) => h('tr' + (m.skip ? '.muted' : ''),
      h('td', short(m.date)),
      h('td', m.account || (m.skip ? '—' : h('button.btn.sm', { type: 'button', on: { click: () => moveDialog(m) } }, 'Which account?')), how[m.how] && !m.skip ? h('span.small.muted', ` (${how[m.how]})`) : null,
        h('div.small.muted', m.description)),
      h('td', m.skip ? h('span.chip', 'Not counted') : m.kind === 'in' ? h('span.chip.good', 'Put in') : m.category === 'Required Minimum Distribution (RMD)' ? h('span.chip', 'RMD') : null),
      h('td.num', fmt.money(m.kind === 'in' ? m.net : m.gross)), h('td.num', m.withheld ? fmt.money(m.withheld) : '—'), h('td.num', m.direct ? h('span.small.muted', 'not through checking') : m.kind === 'in' ? '—' : fmt.money(m.net)),
      h('td', iconBtn('edit', `Change the ${fmt.money(m.net)} on ${short(m.date)}`, () => moveDialog(m))))));
    return card(`Withdrawals this year`, { id: 'ret-moves', sub: 'Deposits labelled as withdrawals, and transfers out of these accounts' },
      ms.length ? [h('div.table-wrap', h('table.t.num-heads', h('thead', h('tr', h('th', 'Date'), h('th', 'Account'), h('th'), h('th.num', 'Amount'), h('th.num', 'Tax withheld'), h('th.num', 'Reached checking'), h('th'))), tb)), limitRows(tb, 12, states.moves = states.moves || {})]
        : empty('Nothing taken out this year yet. Label a deposit as IRA Withdrawal (or another withdrawal category), or match a transfer from savings, and it shows here.'));
  }
  function moveDialog(m) {
    const acct = select([{ value: '', label: 'Choose an account' }, ...d.accounts.map((a) => ({ value: a.id, label: a.name }))], m.account_id || '');
    const fixed = m.how === 'matched' || m.how === 'own';
    if (fixed) acct.disabled = true;
    const tax = numInput(m.withheld || null, { kind: 'money', style: { width: '140px' } });
    const every = h('input', { type: 'checkbox' });
    const pctNow = () => { const t = parseNum(tax.value) || 0; return t > 0 ? 100 * t / (m.net + t) : 0; };
    const everyText = h('span');
    const says = () => { const p = pctNow(); everyText.textContent = p ? `Use this rate (${p.toFixed(1)}%) for this account’s other withdrawals too` : 'No tax on this account’s other withdrawals either'; };
    tax.addEventListener('input', says); says();
    const out = m.kind === 'out';
    modal(`${fmt.money(m.net)} on ${short(m.date)}`, h('div.stack', h('div.small.muted', m.description),
      field(out ? 'Taken out of' : 'Put into', acct, fixed ? 'From the matching transaction in that account.' : 'Remembered for deposits with the same bank text.'),
      out ? field('Tax withheld', adorn(tax, '$'), 'Tax your IRA or 401(k) company kept back. It never reaches checking, so the app can’t see it; your statement shows it.') : null,
      out ? h('label.check', every, everyText) : null), {
      actions: [{ label: m.skip ? 'Count it again' : out ? 'Not a withdrawal' : 'Don’t count it', onClick: async () => { const ok = await save(`/retired/move/${m.id}`, { skip: !m.skip }); if (ok && !m.skip) undoToast('Left out.', () => save(`/retired/move/${m.id}`, { skip: false })); return ok; } },
        { label: 'Cancel' }, { label: 'Save', primary: true, enter: true, onClick: () => {
          const b = { skip: false }, picked = Number(acct.value) || null;
          if (picked && !fixed) b.account = picked;
          if (out) {
            const t = parseNum(tax.value) || 0;
            const p = pctNow(); // read before the per-withdrawal amount is cleared
            if (every.checked && (picked || m.account_id)) { b.tax_pct = p; b.tax_account = picked || m.account_id; b.withheld = null; }
            else if (Math.abs(t - m.withheld) > 0.004) b.withheld = t;
          }
          return save(`/retired/move/${m.id}`, b, 'Saved');
        } }] });
  }

  draw();
}
