import { api } from '../api.js';
import { h, add, clear, fmt, card, pageHead, tile, input, numInput, parseNum, icon, select, saveStatus, undoToast, iconBtn, adorn } from '../ui.js';
import { hbars } from '../charts.js';
import { go } from '../app.js';

const TYPES = [{ value: 'ISO', label: 'ISO' }, { value: 'NSO', label: 'NSO' }, { value: 'RSU', label: 'RSU' }];
const typeOf = (g) => (g.type === 'Option' || !g.type ? 'ISO' : g.type); // the old "Option" type reads as ISO
const n0 = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate(); // m is 0-based
const addMonths = (d, n) => { const t = new Date(d.getFullYear(), d.getMonth() + n, 1); t.setDate(Math.min(d.getDate(), lastDay(t.getFullYear(), t.getMonth()))); return t; };
// Whole vesting months from start to d; a month counts on the start's day (the month's last day if shorter). Same as whatif.months_passed.
function monthsPassed(start, d) {
  let m = (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth();
  if (d.getDate() < Math.min(start.getDate(), lastDay(d.getFullYear(), d.getMonth()))) m -= 1;
  return Math.max(m, 0);
}
const yrs = (months) => (months % 12 ? `${months} months` : `${months / 12} year${months === 12 ? '' : 's'}`);

export async function render(root) {
  const [eq, lotList] = await Promise.all([api.get('/settings/equity'), api.get('/equity/lots')]);
  eq.grants = eq.grants || []; eq.scenarios = eq.scenarios || []; eq.tenders = eq.tenders || []; eq.exercises = eq.exercises || [];
  if (eq.exercise_pct === undefined) eq.exercise_pct = 25;
  let lots = Object.fromEntries(lotList.map((x) => [x.grant_id, x]));
  let timer;
  const status = saveStatus();
  const refreshLots = async () => { lots = Object.fromEntries((await api.get('/equity/lots')).map((x) => [x.grant_id, x])); draw(); };
  const save = () => {
    status.saving();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if ((await status.track(api.put('/settings/equity', eq), save)) !== undefined) await refreshLots();
    }, 600);
  };
  // ✕ removes a row at once; the toast's Undo puts it back where it was.
  const removeRow = (list, item, what) => () => {
    const i = list.indexOf(item);
    if (i < 0) return;
    list.splice(i, 1); save(); draw();
    undoToast(`Removed ${what}.`, () => { list.splice(Math.min(i, list.length), 0, item); save(); draw(); });
  };

  const tiles = h('div.grid.cols-4');
  const scenTabs = h('div.pill-tabs');
  const grantsBox = h('div'), scenBox = h('div'), scenBars = h('div'), exBox = h('div'), tenderBox = h('div'), exerciseBox = h('div');
  // Each table reads as plain numbers until you choose to edit it.
  const editing = { grants: false, exercises: false, scenarios: false, tenders: false };
  const heads = { grants: h('div.row.tight'), exercises: h('div.row.tight'), scenarios: h('div.row.tight'), tenders: h('div.row.tight') };
  const adders = {
    grants: ['Add grant', () => eq.grants.push({ id: 'g' + Date.now(), name: 'New grant', type: 'ISO', total: 0, vested: 0, strike: 0, grant_date: null, vest_start: null, cliff_months: null, vest_months: null })],
    exercises: ['Add exercise', () => { const g = eq.grants.find((x) => typeOf(x) !== 'RSU'); eq.exercises.push({ id: 'e' + Date.now(), grant_id: g?.id, date: null, shares: 0, price_paid: null, fmv: null }); }],
    scenarios: ['Add scenario', () => eq.scenarios.push({ id: 's' + Date.now(), label: 'New scenario', valuation_b: null, price: 0, date: null })],
    tenders: ['Add sale', () => eq.tenders.push({ id: 't' + Date.now(), label: 'Tender offer', date: null, grant_id: eq.grants[0]?.id, shares: 0, price: 0 })],
  };
  const EDIT_LABEL = { grants: 'Edit grants', exercises: 'Edit exercises', scenarios: 'Edit scenarios', tenders: 'Edit sales' };
  function drawHead(key) {
    const [label, addFn] = adders[key];
    clear(heads[key], editing[key] ? h('button.btn.sm', { on: { click: () => { addFn(); draw(); save(); } } }, icon('plus'), label) : null,
      h('button.btn.sm' + (editing[key] ? '.primary' : ''), { 'aria-pressed': String(editing[key]), on: { click: () => { editing[key] = !editing[key]; draw(); } } },
        editing[key] ? [icon('check'), 'Done'] : [icon('edit'), EDIT_LABEL[key]]));
  }
  const startEditing = (key) => h('button.btn.sm.primary', { on: { click: () => { editing[key] = true; adders[key][1](); draw(); save(); } } }, icon('plus'), adders[key][0]);

  add(root, pageHead('Equity & options', 'Your Options sheet: grants, exercises, price scenarios and sales.', status.el,
    h('button.btn.primary', { on: { click: () => go('/whatif') } }, icon('fork'), 'What if it pays out?')),
  eq.source_note ? h('div.callout', h('div.row', h('span', { style: { flex: '1 1 300px' } }, eq.source_note),
    h('button.btn.sm.ghost', { on: { click: (e) => { delete eq.source_note; e.currentTarget.closest('.callout').remove(); save(); } } }, 'Dismiss'))) : null,
  h('div.row', h('span.ink2', 'Price per share:'), scenTabs),
  tiles,
  card('Grants', { sub: 'Vested comes from each grant’s schedule and counts every vested share, including ones since exercised or sold', actions: heads.grants }, grantsBox),
  card('Exercises', { sub: 'Options you bought; sales draw from these, oldest first', actions: heads.exercises }, exerciseBox),
  card('Tender calculator', { sub: 'Sell a share of what’s vested and not sold, then again at each later price scenario as more vests' }, exBox),
  card('Value under each scenario', { sub: 'Vested holdings, before taxes' }, scenBars),
  card('Price scenarios', { sub: 'Implied price scales the previous round by valuation; the ratio shows how the preferred price compares', actions: heads.scenarios }, scenBox),
  card('Tender offers & sales', { actions: heads.tenders }, tenderBox),
  card('Net worth', {}, nwSettings()),
  h('p.small.muted', 'Estimates only. Exercising ISOs can trigger AMT and NSOs are taxed as income at exercise; check with a tax professional before acting.'));

  function price() {
    const s = eq.scenarios.find((x) => x.id === eq.current_scenario) || eq.scenarios[eq.scenarios.length - 1];
    return s ? Number(s.price) || 0 : 0;
  }
  const L = (g) => lots[g.id] || { vested: Number(g.vested) || 0, exercised: 0, exercised_held: 0, sold: 0, unexercised: typeOf(g) === 'RSU' ? 0 : Number(g.vested) || 0, unvested: Math.max(0, (Number(g.total) || 0) - (Number(g.vested) || 0)) };
  // Vested by a date: from the grant's schedule (the server sends it as `vest`), else the typed count.
  const vestedAt = (g, d) => {
    const v = L(g).vest, total = Number(g.total) || 0;
    if (!v) return L(g).vested;
    const m = monthsPassed(new Date(v.start + 'T12:00:00'), d);
    return m < v.cliff ? 0 : m >= v.months ? total : Math.floor(total * m / v.months + 1e-9);
  };
  // The tender waterfall: at the picked scenario sell `first` (a fraction) of everything vested and not sold, then at
  // each later scenario sell `next` of what has vested and is still unsold by then. Held shares and options go in the
  // same proportion; options cost their strike to exercise. A scenario without a date is a year after the one before.
  // `eq.tender_sell` {scenario id: {mode: 'pct'|'shares', value}} overrides a tender's amount: a % (later tenders; the
  // first one's % is the slider) or a share count (sold from held shares and options in proportion, capped at what's
  // available). `end` = what's left after the last tender (vested and still vesting), valued at the last price.
  function tenderPlan(first, next) {
    const cur = Math.max(0, eq.scenarios.findIndex((s) => s.id === (eq.current_scenario || eq.scenarios[eq.scenarios.length - 1]?.id)));
    const sold = new Map(); // grant id -> { held, opt } sold in earlier tenders of this plan
    const over = eq.tender_sell || {};
    let prev = null, pieces = [];
    const rows = eq.scenarios.slice(cur).map((s, k) => {
      const d = s.date ? new Date(s.date + 'T12:00:00') : k === 0 ? new Date() : addMonths(prev, 12);
      prev = d;
      const o = over[s.id], price = Number(s.price) || 0;
      const byShares = o?.mode === 'shares' && o.value != null;
      const pctSet = k > 0 && o?.mode === 'pct' && o.value != null;
      pieces = eq.grants.map((g) => {
        const l = L(g), was = sold.get(g.id) || { held: 0, opt: 0 }, v = vestedAt(g, d), rsu = typeOf(g) === 'RSU';
        return { g, rsu, was, v, aHeld: Math.max(0, rsu ? v - l.sold - was.held : l.exercised_held - was.held), aOpt: rsu ? 0 : Math.max(0, v - l.exercised - was.opt) };
      });
      const avail = pieces.reduce((a, p) => a + p.aHeld + p.aOpt, 0);
      const want = byShares ? Math.min(Math.max(0, Math.floor(Number(o.value) || 0)), avail) : null;
      const f = byShares ? (avail ? want / avail : 0) : k === 0 ? first : pctSet ? Math.min(100, Math.max(0, Number(o.value))) / 100 : next;
      // each grant's held shares and options get their share, rounded down; a typed share count hands the shares lost
      // to rounding to the biggest fractions so the total is exact
      const parts = pieces.flatMap((p) => [{ p, key: 'sHeld', exact: p.aHeld * f }, { p, key: 'sOpt', exact: p.aOpt * f }]);
      for (const x of parts) x.p[x.key] = Math.floor(x.exact + 1e-9);
      if (byShares) {
        let short = want - parts.reduce((a, x) => a + x.p[x.key], 0);
        for (const x of [...parts].sort((a, b) => (b.exact % 1) - (a.exact % 1))) { if (short <= 0) break; x.p[x.key] += 1; short -= 1; }
      }
      const r = { s, date: d, assumed: !s.date, f, mode: byShares ? 'shares' : 'pct', custom: byShares || pctSet, price, avail, held: 0, toEx: 0, cost: 0 };
      for (const p of pieces) {
        sold.set(p.g.id, { held: p.was.held + p.sHeld, opt: p.was.opt + p.sOpt });
        r.held += p.sHeld; r.toEx += p.sOpt; r.cost += p.sOpt * (Number(p.g.strike) || 0);
      }
      r.shares = r.held + r.toEx; r.proceeds = r.shares * price; r.left = r.avail - r.shares;
      return r;
    });
    const last = rows[rows.length - 1];
    const end = { vested: 0, unvested: 0, value: 0, price: last ? last.price : 0 };
    for (const p of last ? pieces : []) {
      const heldLeft = p.aHeld - p.sHeld, optLeft = p.aOpt - p.sOpt, unv = Math.max(0, (Number(p.g.total) || 0) - p.v);
      end.vested += heldLeft + optLeft; end.unvested += unv;
      end.value += p.rsu ? (heldLeft + unv) * end.price : heldLeft * end.price + (optLeft + unv) * spread(p.g, end.price);
    }
    return { rows, end };
  }
  const spread = (g, p) => Math.max(0, p - (Number(g.strike) || 0));
  // vested value: exercised shares at the full price, unexercised options at the spread, RSUs at the full price
  const vestedValue = (g, p) => (typeOf(g) === 'RSU' ? L(g).exercised_held * p : L(g).exercised_held * p + L(g).unexercised * spread(g, p));
  const allValue = (g, p) => vestedValue(g, p) + L(g).unvested * (typeOf(g) === 'RSU' ? p : spread(g, p));

  function numCell(obj, key, w = '90px', after) {
    const el = numInput(obj[key] ?? '', { class: 'input num sm', style: { width: w } });
    el.addEventListener('change', () => { obj[key] = parseNum(el.value) ?? 0; save(); after ? after() : draw(); });
    return el;
  }
  function optNumCell(obj, key, w, placeholder) { // blank stays blank (null)
    const el = numInput(obj[key] ?? '', { class: 'input num sm', style: { width: w }, placeholder });
    el.addEventListener('change', () => { obj[key] = parseNum(el.value); save(); draw(); });
    return el;
  }
  function txtCell(obj, key, w = '150px') {
    const el = input({ value: obj[key] ?? '', class: 'input sm', style: { width: w } });
    el.addEventListener('change', () => { obj[key] = el.value; save(); draw(); });
    return el;
  }
  function dateCell(obj, key, redraw = false) {
    const el = h('input.input.sm', { type: 'date', value: obj[key] || '' });
    el.addEventListener('change', () => { obj[key] = el.value || null; save(); if (redraw) draw(); });
    return el;
  }

  function nwSettings() {
    const inc = h('input', { type: 'checkbox', checked: !!eq.include_in_net_worth });
    inc.addEventListener('change', () => { eq.include_in_net_worth = inc.checked; save(); });
    const hc = numInput(eq.haircut_pct ?? 30, { class: 'input num sm', style: { width: '70px' } });
    hc.addEventListener('change', () => { eq.haircut_pct = parseNum(hc.value) ?? 0; save(); });
    return h('div.row', h('label.check', inc, 'Count vested equity in net worth'), h('span.ink2', 'with a haircut of'), hc, h('span.ink2', '% (illiquid, pre-tax)'));
  }

  function draw() {
    const p = price();
    clear(scenTabs, ...eq.scenarios.map((s) => h('button' + (s.id === (eq.current_scenario || eq.scenarios[eq.scenarios.length - 1]?.id) ? '.on' : ''), {
      type: 'button', on: { click: () => { eq.current_scenario = s.id; save(); draw(); } },
    }, `${fmt.money(s.price)} · ${s.label}`)));

    const vestedVal = eq.grants.reduce((s, g) => s + vestedValue(g, p), 0);
    const totalVal = eq.grants.reduce((s, g) => s + allValue(g, p), 0);
    const opts = eq.grants.filter((g) => typeOf(g) !== 'RSU');
    const unexOpts = opts.reduce((s, g) => s + L(g).unexercised, 0);
    const exCost = opts.reduce((s, g) => s + L(g).unexercised * (Number(g.strike) || 0), 0);
    clear(tiles,
      tile({ label: `Vested value at ${fmt.money(p)}`, value: fmt.compact(vestedVal), sub: 'Spread for options, full value for shares held' }),
      tile({ label: 'Including unvested', value: fmt.compact(totalVal), sub: `${fmt.compact(totalVal - vestedVal)} still vesting` }),
      tile({ label: 'Cost to exercise the rest', value: fmt.money0(exCost), sub: `${n0(unexOpts)} vested options not exercised` }),
      tile({ label: 'Shares held', value: n0(eq.grants.reduce((s, g) => s + L(g).exercised_held, 0)), sub: `${n0(eq.grants.reduce((s, g) => s + L(g).sold, 0))} sold` }));

    for (const k of Object.keys(heads)) drawHead(k);
    // grants
    const vestedMeter = (g) => {
      const tot = Number(g.total) || 0, ves = L(g).vested || 0;
      return h('div.vest', h('div.meter' + (tot && ves >= tot ? '.good' : ''), { role: 'meter', 'aria-label': `${g.name}: vested`, 'aria-valuemin': 0, 'aria-valuemax': tot, 'aria-valuenow': ves },
        h('span', { style: { width: `${tot ? Math.min(100, (ves / tot) * 100) : 0}%` } })), h('span.small.ink2', `${n0(ves)} of ${n0(tot)}`));
    };
    // "1 year cliff, 4 years monthly · next +12 on Nov 25, 2026"
    const schedNote = (g) => {
      const l = L(g);
      if (!l.vest) return null;
      const next = l.next_vest ? ` · next +${n0(l.next_vest.shares)} on ${fmt.date(l.next_vest.date)}` : ' · fully vested';
      return h('div.small.muted', `${l.vest.cliff ? `${yrs(l.vest.cliff)} cliff, ` : ''}${yrs(l.vest.months)} monthly${next}`);
    };
    const readGrants = () => h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Grant'), h('th', 'Type'), h('th', 'Vested'), h('th.num', 'Strike'),
      h('th.num', 'Vested value'), h('th.num', 'All value'))),
    h('tbody', eq.grants.map((g) => h('tr', h('td', h('strong', g.name), g.grant_date ? h('div.small.muted', `granted ${fmt.date(g.grant_date)}`) : null, schedNote(g)),
      h('td', h('span.chip', typeOf(g))), h('td', vestedMeter(g)), h('td.num', typeOf(g) === 'RSU' ? '—' : fmt.money(Number(g.strike) || 0)),
      h('td.num', h('strong', fmt.money0(vestedValue(g, p)))), h('td.num.muted', fmt.money0(allValue(g, p)))))),
    h('tfoot', h('tr', h('td', { colspan: 4 }, 'Total'), h('td.num', fmt.money0(vestedVal)), h('td.num', fmt.money0(totalVal))))));
    const tb = h('tbody', eq.grants.map((g, i) => {
      const type = select(TYPES, typeOf(g), { class: 'select sm' });
      type.addEventListener('change', () => { g.type = type.value; save(); draw(); });
      const l = L(g), rsu = typeOf(g) === 'RSU';
      const how = select([{ value: 'schedule', label: 'Schedule' }, { value: 'typed', label: 'Typed' }], g.schedule === false ? 'typed' : 'schedule', { class: 'select sm', 'aria-label': `${g.name}: vesting` });
      how.addEventListener('change', () => { if (how.value === 'schedule') delete g.schedule; else g.schedule = false; save(); draw(); });
      const sched = g.schedule !== false;
      return h('tr', h('td', txtCell(g, 'name', '120px')), h('td', type), h('td', dateCell(g, 'grant_date', true)), h('td', numCell(g, 'total')),
        h('td', how),
        h('td', sched ? dateCell(g, 'vest_start', true) : h('span.muted', '—')),
        h('td', sched ? optNumCell(g, 'cliff_months', '64px', '12') : h('span.muted', '—')),
        h('td', sched ? optNumCell(g, 'vest_months', '64px', rsu ? '24' : '48') : h('span.muted', '—')),
        h('td.num', sched ? (l.vest ? n0(l.vested) : h('span.muted.small', 'add a date')) : numCell(g, 'vested')),
        h('td', rsu ? h('span.muted', '—') : numCell(g, 'strike', '80px')),
        h('td.num', rsu ? '—' : n0(l.exercised_held)), h('td.num', n0(l.sold)), h('td.num', rsu ? n0(l.exercised_held) : n0(l.unexercised)),
        h('td.num', fmt.money0(vestedValue(g, p))), h('td.num.muted', fmt.money0(allValue(g, p))),
        h('td', iconBtn('x', `Remove ${g.name || 'grant'}`, removeRow(eq.grants, g, g.name || 'the grant'))));
    }));
    const legacy = eq.grants.filter((g) => (Number(g.sold) || 0) > eq.tenders.filter((t) => t.grant_id === g.id).reduce((s, t) => s + (Number(t.shares) || 0), 0));
    clear(grantsBox, !eq.grants.length ? h('div.empty', h('div', 'No grants yet.'), startEditing('grants')) : !editing.grants ? readGrants() : h('div.table-wrap', h('table.t.sticky-col', h('thead', h('tr', h('th', 'Grant'), h('th', 'Type'), h('th', 'Grant date'), h('th', 'Total'), h('th', 'Vesting'),
      h('th', { title: 'Blank = the grant date' }, 'Vesting start'), h('th', { title: 'Months before anything vests' }, 'Cliff (mo)'), h('th', { title: 'Months until fully vested' }, 'Vests over (mo)'), h('th.num', 'Vested'), h('th', 'Strike'),
      h('th.num', 'Exercised & held'), h('th.num', 'Sold'), h('th.num', { title: 'For RSUs: vested shares still held' }, 'Unexercised'), h('th.num', 'Vested value'), h('th.num', 'All value'), h('th'))), tb,
    h('tfoot', h('tr', h('td', { colspan: 13 }, 'Total'), h('td.num', fmt.money0(vestedVal)), h('td.num', fmt.money0(totalVal)), h('td'))))),
    editing.grants ? h('p.small.muted', 'Schedule: nothing vests before the cliff, then the same slice each month on the start date’s day, rounded down like Carta. Blank cliff and length mean 1-year cliff over 4 years for options, 2 years for RSUs.') : null,
    legacy.length ? h('p.small.muted', `Sold includes an older “sold” count with no sale recorded (${legacy.map((g) => g.name).join(', ')}); it counts as exercised and sold the same day. Add the sale below to give it a date and price.`) : null,
    eq.grants.some((g) => typeOf(g) === 'ISO' && !g.grant_date) ? h('p.small.muted', 'Add grant dates: ISO shares need 2 years from the grant date (and 1 from exercise) for the lower long-term tax rate.') : null);

    // exercises
    const optGrants = opts.map((g) => ({ value: g.id, label: g.name }));
    const et = h('tbody', eq.exercises.map((e, i) => {
      const g = eq.grants.find((x) => x.id === e.grant_id);
      const gs = select(optGrants, e.grant_id, { class: 'select sm' });
      gs.addEventListener('change', () => { e.grant_id = gs.value; save(); draw(); });
      const lot = (L(g || {}).lots || []).find((x) => x.id === e.id);
      return h('tr', h('td', gs), h('td', dateCell(e, 'date')), h('td', numCell(e, 'shares', '80px')),
        h('td', optNumCell(e, 'price_paid', '80px', g ? String(g.strike ?? '') : '')),
        h('td', optNumCell(e, 'fmv', '80px', 'optional')),
        h('td.num', lot ? n0(lot.remaining) : '—'),
        h('td.num', fmt.money0((Number(e.shares) || 0) * (e.price_paid ?? (g ? Number(g.strike) || 0 : 0)))),
        h('td', iconBtn('x', 'Remove exercise', removeRow(eq.exercises, e, 'the exercise'))));
    }));
    const readEx = () => h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Grant'), h('th', 'Date'), h('th.num', 'Shares'), h('th.num', 'Price paid'), h('th.num', 'Still held'), h('th.num', 'Cost'))),
      h('tbody', eq.exercises.map((e) => {
        const g = eq.grants.find((x) => x.id === e.grant_id);
        const lot = (L(g || {}).lots || []).find((x) => x.id === e.id);
        const pp = e.price_paid ?? (g ? Number(g.strike) || 0 : 0);
        return h('tr', h('td', g ? g.name : '—'), h('td', e.date ? fmt.date(e.date) : h('span.muted', 'no date')), h('td.num', n0(e.shares)), h('td.num', fmt.money(pp)),
          h('td.num', lot ? n0(lot.remaining) : '—'), h('td.num', fmt.money0((Number(e.shares) || 0) * pp)));
      }))));
    clear(exerciseBox, eq.exercises.length && !editing.exercises ? readEx() : eq.exercises.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Grant'), h('th', 'Date'), h('th', 'Shares'),
      h('th', { title: 'Defaults to the grant’s strike' }, 'Price paid'), h('th', { title: 'Fair market value per share on the exercise date (for NSO tax)' }, 'FMV at exercise'),
      h('th.num', 'Still held'), h('th.num', 'Cost'), h('th'))), et))
      : h('p.muted', 'No exercises recorded. Sales without one count as exercised and sold the same day.', ' ', editing.exercises ? null : startEditing('exercises')));

    // tender calculator (his "25%" block, 25% being the usual tender limit): this tender sells the slider's share of
    // everything vested and not sold; each later price scenario sells `tender_next_pct` of what has vested by then
    // and is still unsold (tenderPlan)
    if (eq.tender_next_pct === undefined) eq.tender_next_pct = 25;
    const ticks = h('datalist#ex-ticks', [0, 25, 50, 75, 100].map((v) => h('option', { value: v })));
    const pctIn = h('input.range', { type: 'range', min: 0, max: 100, step: 5, value: eq.exercise_pct, list: 'ex-ticks', 'aria-label': 'Percent to sell in this tender' });
    const bubble = h('span.range-bubble.always', { 'aria-hidden': 'true' });
    const nextIn = numInput(eq.tender_next_pct, { class: 'input num sm', kind: 'int', style: { width: '56px' }, 'aria-label': 'Percent to sell at each later tender' });
    const out = h('div'), ladder = h('div');
    const nextPct = () => Math.min(100, Math.max(0, parseNum(nextIn.value) ?? 25));
    const setSell = (sid, v) => { eq.tender_sell = eq.tender_sell || {}; if (v) eq.tender_sell[sid] = v; else delete eq.tender_sell[sid]; save(); upd(); };
    // the Sell cell: a number and % / shares. Row 1's % is the slider; a blank later % = the "Later tenders" default.
    const sellCell = (x, i) => {
      const sid = x.s.id, shares = x.mode === 'shares';
      const val = shares ? x.shares : i === 0 ? Math.round(x.f * 100) : x.custom ? Math.round(x.f * 1000) / 10 : '';
      const inp = numInput(val, { class: 'input num sm', kind: 'int', style: { width: shares ? '72px' : '52px' }, placeholder: i === 0 ? '' : String(nextPct()), 'aria-label': `${x.s.label}: amount to sell` });
      const mode = select([{ value: 'pct', label: '%' }, { value: 'shares', label: 'shares' }], x.mode, { class: 'select inline sm', 'aria-label': `${x.s.label}: sell by percent or shares` });
      inp.addEventListener('change', () => {
        const n = parseNum(inp.value);
        if (shares) return setSell(sid, n === null ? null : { mode: 'shares', value: Math.max(0, Math.floor(n)) });
        if (i === 0) { eq.exercise_pct = Math.min(100, Math.max(0, n ?? 0)); pctIn.value = eq.exercise_pct; return setSell(sid, null); }
        setSell(sid, n === null ? null : { mode: 'pct', value: Math.min(100, Math.max(0, n)) });
      });
      mode.addEventListener('change', () => {
        if (mode.value === 'shares') return setSell(sid, { mode: 'shares', value: x.shares });
        const pct = Math.round(x.f * 100);
        if (i === 0) { eq.exercise_pct = Math.min(100, Math.round(pct / 5) * 5); pctIn.value = eq.exercise_pct; return setSell(sid, null); }
        setSell(sid, pct === nextPct() ? null : { mode: 'pct', value: pct });
      });
      mode.style.width = '82px';
      return h('div.row.tight', { style: { justifyContent: 'flex-end', flexWrap: 'nowrap' } }, inp, mode,
        x.custom && i > 0 ? iconBtn('x', `${x.s.label}: back to ${nextPct()}%`, () => setSell(sid, null)) : null);
    };
    const upd = () => {
      const f = Number(pctIn.value) / 100;
      bubble.textContent = `${pctIn.value}%`;
      bubble.style.left = `calc(${f * 100}% + ${(0.5 - f) * 14}px)`;
      const { rows: plan, end } = tenderPlan(f, nextPct() / 100);
      const r = plan[0];
      if (!r) { clear(out, h('p.muted', 'Add a price scenario to see a tender.')); clear(ladder); return; }
      const what = r.mode === 'shares' ? `${n0(r.shares)} of ${n0(r.avail)} vested and not sold (${fmt.pct(r.f)})` : `${pctIn.value}% of ${n0(r.avail)} vested and not sold`;
      clear(out, h('div.two-figs', h('div', h('div.fig-label', 'Cash to exercise'), h('div.big-num', fmt.money0(r.cost))),
        h('div', h('div.fig-label', `Worth at ${fmt.money(r.price)}`), h('div.big-num', fmt.money0(r.proceeds)))),
      h('div.small.ink2', `${what}${r.assumed ? '' : ` on ${fmt.date(iso(r.date))}`} = ${n0(r.shares)} shares: ${n0(r.held)} you already hold`
        + ` + ${n0(r.toEx)} options to exercise · ${fmt.money0(r.proceeds - r.cost)} after the exercise cost`),
      r.mode === 'shares' ? h('div.small.muted', 'Selling a set number of shares (from the table below); move the slider to go back to a percent.') : null);
      const tot = plan.reduce((a, x) => ({ shares: a.shares + x.shares, cost: a.cost + x.cost, proceeds: a.proceeds + x.proceeds }), { shares: 0, cost: 0, proceeds: 0 });
      const last = plan[plan.length - 1], net = tot.proceeds - tot.cost;
      const fig = (label, value, sub) => h('div.fig', h('div.fig-label', label), h('div.fig-value', value), sub ? h('div.small.muted', sub) : null);
      const op = (s) => h('div.fig-op', { 'aria-hidden': 'true' }, s);
      const endBox = h('div', { style: { marginTop: '14px' } }, h('strong', plan.length > 1 ? 'After the last tender' : 'After this tender'),
        h('div.plan-eq', { style: { marginTop: '6px' } },
          fig('Sold, after exercise cost', fmt.money0(net), `${n0(tot.shares)} shares`), op('+'),
          fig(`Kept, worth at ${fmt.money(end.price)}`, fmt.money0(end.value), `${n0(end.vested + end.unvested)} shares`), op('='),
          fig('Total', fmt.money0(net + end.value))),
        h('p.small.muted', `Kept = ${n0(end.vested)} vested and not sold + ${n0(end.unvested)} still vesting${last.assumed ? '' : ` on ${fmt.date(iso(last.date))}`}, at the ${plan.length > 1 ? 'last' : 'picked'} scenario’s price (options at the price minus the strike). Before taxes.`));
      if (plan.length < 2) {
        clear(ladder, endBox, h('p.small.muted', 'Add price scenarios after the picked one (Edit scenarios) to see later tenders as more shares vest.'));
        return;
      }
      clear(ladder, h('div.table-wrap', h('table.t.tender-ladder', h('thead', h('tr', h('th', 'Tender'), h('th', 'Date'), h('th.num', 'Price'),
        h('th.num', { title: 'Vested by that date and not sold yet, after the tenders above' }, 'Vested, not sold'), h('th.num', { title: 'A percent of what’s vested and not sold, or a number of shares' }, 'Sell'),
        h('th.num', 'Shares'), h('th.num', 'Cash to exercise'), h('th.num', 'Proceeds'), h('th.num', { title: 'Proceeds minus the cash to exercise' }, 'After cost'), h('th.num', 'Kept'))),
      h('tbody', plan.map((x, i) => h('tr' + (i === 0 ? '.picked' : ''), h('td', x.s.label, x.mode === 'shares' ? h('div.small.muted', `${fmt.pct(x.f)} of what’s available`) : null),
        h('td', x.assumed ? h('span.muted', { title: 'No date on this scenario: a year after the one before' }, i === 0 ? 'today' : `about ${fmt.month(iso(x.date).slice(0, 7), true)}`) : fmt.date(iso(x.date))),
        h('td.num', fmt.money(x.price)), h('td.num', n0(x.avail)), h('td.num', sellCell(x, i)), h('td.num', n0(x.shares)), h('td.num', fmt.money0(x.cost)),
        h('td.num', h('strong', fmt.money0(x.proceeds))), h('td.num', fmt.money0(x.proceeds - x.cost)), h('td.num.muted', n0(x.left))))),
      h('tfoot', h('tr', h('td', { colspan: 5 }, `All ${plan.length} tenders`), h('td.num', n0(tot.shares)), h('td.num', fmt.money0(tot.cost)),
        h('td.num', fmt.money0(tot.proceeds)), h('td.num', fmt.money0(net)), h('td.num.muted', n0(last.left)))))),
      h('p.small.muted', 'Before taxes. Each later tender counts what has vested by its date, minus everything sold before it. Blank % = the “Later tenders” amount above. Set a date on a scenario (Edit scenarios) to place it; without one it’s a year after the one before.'),
      endBox);
    };
    pctIn.addEventListener('input', () => {
      const sid = (eq.scenarios.find((s) => s.id === eq.current_scenario) || eq.scenarios[eq.scenarios.length - 1])?.id;
      if (eq.tender_sell?.[sid]) delete eq.tender_sell[sid]; // the slider takes the first tender back to a percent
      upd();
    });
    pctIn.addEventListener('change', () => { eq.exercise_pct = Number(pctIn.value); save(); });
    nextIn.addEventListener('input', upd);
    nextIn.addEventListener('change', () => { eq.tender_next_pct = Math.min(100, Math.max(0, parseNum(nextIn.value) ?? 25)); save(); });
    upd();
    clear(exBox, h('div.fig-label', 'This tender'), h('div.range-wrap.with-ticks', pctIn, bubble, ticks), h('div.tick-labels', ['0%', '25%', '50%', '75%', '100%'].map((t) => h('span', t))), out,
      h('div.row', { style: { marginTop: '18px' } }, h('strong', 'Later tenders'), h('span.ink2', 'sell'), adorn(nextIn, null, '%'), h('span.ink2', 'of what’s vested and not sold by then')),
      ladder);

    // scenario bars + table
    const curId = eq.current_scenario || eq.scenarios[eq.scenarios.length - 1]?.id;
    clear(scenBars, hbars(eq.scenarios.map((s) => ({ name: s.label, value: eq.grants.reduce((sum, g) => sum + vestedValue(g, Number(s.price) || 0), 0), sub: `@ ${fmt.money(s.price)}`,
      color: s.id === curId ? 'var(--s1)' : 'var(--neutral-fill)', strong: s.id === curId }))),
    h('div.small.muted', { style: { marginTop: '8px' } }, 'The blue bar is the price picked above.'));
    const st = h('tbody', eq.scenarios.map((s, i) => {
      const prev = eq.scenarios[i - 1];
      const implied = prev && prev.valuation_b && s.valuation_b ? (prev.price / prev.valuation_b) * s.valuation_b : null;
      return h('tr', h('td', txtCell(s, 'label', '200px')), h('td', numCell(s, 'valuation_b', '80px')), h('td', numCell(s, 'price', '90px')), h('td', dateCell(s, 'date', true)),
        h('td.num.muted', implied ? fmt.money(implied) : '—'), h('td.num.muted', implied ? (s.price / implied).toFixed(2) + '×' : '—'),
        h('td', iconBtn('x', `Remove ${s.label || 'scenario'}`, removeRow(eq.scenarios, s, s.label || 'the scenario'))));
    }));
    const readScen = () => h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Scenario'), h('th.num', 'Valuation'), h('th.num', 'Price / share'), h('th', 'Tender date'), h('th.num', 'Implied price'), h('th.num', 'Preferred ÷ implied'))),
      h('tbody', eq.scenarios.map((s, i) => {
        const prev = eq.scenarios[i - 1];
        const implied = prev && prev.valuation_b && s.valuation_b ? (prev.price / prev.valuation_b) * s.valuation_b : null;
        return h('tr' + (s.id === curId ? '.picked' : ''), h('td', s.label), h('td.num', s.valuation_b ? `$${s.valuation_b}B` : '—'), h('td.num', fmt.money(Number(s.price) || 0)),
          h('td', s.date ? fmt.date(s.date) : h('span.muted', '—')),
          h('td.num.muted', implied ? fmt.money(implied) : '—'), h('td.num.muted', implied ? (s.price / implied).toFixed(2) + '×' : '—'));
      }))));
    clear(scenBox, !eq.scenarios.length ? h('div.empty', h('div', 'No price scenarios yet.'), startEditing('scenarios')) : !editing.scenarios ? readScen()
      : h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Scenario'), h('th', 'Valuation ($B)'), h('th', 'Price / share'), h('th', { title: 'When this tender happens; blank = a year after the one before' }, 'Tender date'), h('th.num', 'Implied price'), h('th.num', 'Preferred ÷ implied'), h('th'))), st)));

    // tenders
    const tt = h('tbody', eq.tenders.map((t, i) => {
      const g = eq.grants.find((x) => x.id === t.grant_id);
      const gs = select(eq.grants.map((x) => ({ value: x.id, label: x.name })), t.grant_id, { class: 'select sm' });
      gs.addEventListener('change', () => { t.grant_id = gs.value; save(); draw(); });
      const proceeds = (Number(t.shares) || 0) * (Number(t.price) || 0);
      const draws = (L(g || {}).draws || []).filter((d) => d.sale === t.id);
      const from = draws.map((d) => {
        const lot = (L(g).lots || []).find((x) => x.id === d.lot);
        return lot && lot.same_day ? `${n0(d.shares)} exercised that day` : `${n0(d.shares)} from ${lot && lot.date ? fmt.date(lot.date) : 'an exercise'}`;
      }).join(', ');
      const cost = g && typeOf(g) !== 'RSU' ? (Number(t.shares) || 0) * (Number(g.strike) || 0) : 0;
      return h('tr', h('td', txtCell(t, 'label', '140px')), h('td', dateCell(t, 'date')), h('td', gs), h('td', numCell(t, 'shares', '80px')), h('td', numCell(t, 'price', '80px')),
        h('td.num', fmt.money0(proceeds)), h('td.num', fmt.money0(proceeds - cost)), h('td.small.muted', from || '—'),
        h('td', iconBtn('x', `Remove ${t.label || 'sale'}`, removeRow(eq.tenders, t, t.label || 'the sale'))));
    }));
    const readTenders = () => h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Sale'), h('th', 'Date'), h('th', 'From grant'), h('th.num', 'Shares'), h('th.num', 'Price'),
      h('th.num', 'Proceeds'), h('th.num', 'Gain over strike'), h('th', 'Shares came from'))),
    h('tbody', [...tt.children].map((tr, i) => {
      const t = eq.tenders[i], g = eq.grants.find((x) => x.id === t.grant_id);
      const proceeds = (Number(t.shares) || 0) * (Number(t.price) || 0);
      const cost = g && typeOf(g) !== 'RSU' ? (Number(t.shares) || 0) * (Number(g.strike) || 0) : 0;
      return h('tr', h('td', t.label), h('td', t.date ? fmt.date(t.date) : h('span.muted', 'no date')), h('td', g ? g.name : '—'), h('td.num', n0(t.shares)), h('td.num', fmt.money(Number(t.price) || 0)),
        h('td.num', fmt.money0(proceeds)), h('td.num', fmt.money0(proceeds - cost)), h('td.small.muted', tr.children[7].textContent));
    }))));
    clear(tenderBox, eq.tenders.length && !editing.tenders ? readTenders() : eq.tenders.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Sale'), h('th', 'Date'), h('th', 'From grant'), h('th', 'Shares'), h('th', 'Price'),
      h('th.num', 'Proceeds'), h('th.num', 'Gain over strike'), h('th', 'Shares came from'), h('th'))), tt)) : h('p.muted', 'No sales recorded. ', editing.tenders ? null : startEditing('tenders')),
    h('p.small.muted', 'Sales draw from exercised shares oldest first. A sale with no earlier exercise counts as exercised and sold the same day.'));
  }
  draw();
}
