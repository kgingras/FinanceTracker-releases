// Household projection engine (mirrors the logic of the "Big Picture" + "Primary savings" sheets).
// Contributions land at the start of each year, then the year's return applies, as in the spreadsheet.

import { k401LimitFor } from './limits.js';

const pct = (v) => (Number(v) || 0) / 100;

export function startingBalances(plan, accounts) {
  const b = plan.balances || {};
  const out = { pretax: Number(b.pretax) || 0, roth: Number(b.roth) || 0, taxable: Number(b.taxable) || 0, source: { pretax: 'manual', roth: 'manual', taxable: 'manual' }, accounts: { pretax: [], roth: [], taxable: [] } };
  if (!b.use_accounts || !accounts) return out;
  const live = accounts.filter((a) => !a.archived && a.balance !== null && a.include_net_worth);
  // Each account puts a share of its balance in a bucket: a retirement account by its Roth share, investments all taxable.
  const retire = live.filter((a) => a.type === 'retirement');
  const buckets = {
    roth: retire.map((a) => [a, rothShare(a)]),
    pretax: retire.map((a) => [a, 1 - rothShare(a)]),
    taxable: live.filter((a) => a.type === 'investment').map((a) => [a, 1]),
  };
  for (const k of Object.keys(buckets)) {
    const parts = buckets[k].filter(([, share]) => share > 0);
    if (parts.length) {
      out[k] = parts.reduce((s, [a, share]) => s + a.balance * share, 0);
      out.source[k] = 'accounts';
      out.accounts[k] = parts.map(([a, share]) => (share < 1 ? `${a.name} (${Math.round(share * 100)}%)` : a.name));
    }
  }
  return out;
}
// The Roth share (0-1) of a retirement account: the one set on the Accounts page (roth_pct), else by its name
// (the same as snapshots.roth_share).
export function rothShare(a) {
  if (a.roth_pct === null || a.roth_pct === undefined) return /roth/i.test(a.name) ? 1 : 0;
  return Math.min(1, Math.max(0, Number(a.roth_pct) / 100));
}

// A What-if's effects on a copy of the plan: one-time amounts into taxable savings, monthly items added to the
// expenses (with a start and end year), and the plan expense marked as the mortgage ending in the payoff year.
// Never changes `plan` itself.
export function applyEffects(plan, effects, mortgageExpense, label) {
  const p = JSON.parse(JSON.stringify(plan));
  if (!effects) return p;
  p.events = [...(p.events || []), ...(effects.events || []).map((e) => ({ ...e, label: label ? `${label}: ${e.label}` : e.label }))];
  p.expenses = [...(p.expenses || []), ...(effects.expenses || []).map((e) => ({ ...e, name: label && label !== e.name ? `${label}: ${e.name}` : e.name }))];
  const y = effects.mortgage_end_year;
  const e = (p.expenses || []).find((x) => x.name === mortgageExpense);
  if (y && e) e.end_year = e.end_year ? Math.min(Number(e.end_year), y) : y;
  return p;
}

// What a snapshot stores: the plan as it is now, its projection per year, and the starting balances.
export function snapshotPayload(plan, accounts, kids = null) {
  const sb = startingBalances(plan, accounts);
  const res = project(plan, sb, kids);
  return {
    plan: JSON.parse(JSON.stringify(plan)),
    projection: res.years.map((y) => ({ year: y.year, age: y.age, pretax: y.pretax, rothBal: y.rothBal, taxable: y.taxable, portfolio: y.portfolio })),
    start_balances: { pretax: sb.pretax, roth: sb.roth, taxable: sb.taxable },
  };
}

// 401(k) rules per person, the same as k401.py: k401_mode 'pct' | 'max' | 'fixed', and the employer 'match' (match_rate %
// of what goes in, on up to match_cap % of pay), 'flat' (match_pct % of pay if at least flat_needs % goes in), 'none',
// or unset (an older plan: match_pct % of pay). The limit is that calendar year's (limits.js); the catch-up is added at 50+.
// k401_roth = a Roth 401(k) (from after-tax pay, into Roth); k401_maxed_on = the day that year's limit was reached
// (that year they put in the whole limit).
export function k401Limit(plan, t, age, year = null) {
  return k401LimitFor(plan, year ?? (Number(plan.start_year) || new Date().getFullYear()) + t, t, age);
}
export function maxedOn(p, year) {
  const v = String(p.k401_maxed_on || '');
  return /^\d{4}-\d{2}-\d{2}/.test(v) && Number(v.slice(0, 4)) === Number(year) ? v.slice(0, 10) : null;
}
export function k401For(p, plan, pay, t = 0, age = null, year = null) {
  const roth = p.k401_roth === true;
  if (!(pay > 0)) return { employee: 0, employer: 0, limit: k401Limit(plan, t, age, year), roth, maxed: null };
  const limit = k401Limit(plan, t, age, year);
  const maxed = maxedOn(p, year ?? (Number(plan.start_year) || new Date().getFullYear()) + t);
  const employee = p.k401_mode === 'max' || maxed ? Math.min(limit, pay) : Math.min(pay * pct(p.k401_pct), limit);
  let employer;
  if (p.employer === 'none') employer = 0;
  else if (p.employer === 'match') {
    const cap = p.match_cap === null || p.match_cap === undefined || p.match_cap === '' ? null : Number(p.match_cap);
    employer = (cap === null ? employee : Math.min(employee, pay * cap / 100)) * pct(p.match_rate);
  } else if (p.employer === 'flat' && employee / pay * 100 + 1e-9 < (Number(p.flat_needs) || 0)) employer = 0;
  else employer = pay * pct(p.match_pct);
  return { employee, employer, limit, roth, maxed };
}

// Plain words for a person's 401(k) setup (the same wording as k401.employer_text).
export function employerText(p) {
  if (p.employer === 'none') return 'No employer money';
  if (p.employer === 'match') {
    const cap = p.match_cap === null || p.match_cap === undefined || p.match_cap === '' ? null : Number(p.match_cap);
    return `${Number(p.match_rate) || 0}% of what you put in` + (cap === null ? '' : `, on up to ${cap}% of pay`);
  }
  if (p.employer === 'flat') return `${Number(p.match_pct) || 0}% of pay` + (Number(p.flat_needs) ? ` if you put in ${Number(p.flat_needs)}%` : ', automatically');
  return null;
}
export function k401ModeText(p) {
  if (p.k401_mode === 'max') return 'The max every year';
  if (p.k401_mode === 'fixed') return `${Number(p.k401_pct) || 0}% (the plan offers ${(p.k401_options || []).map((o) => `${o}%`).join(', ') || 'set choices'})`;
  return null;
}

// Kids & school costs (GET /kids/retirement): the plan's spending already holds this year's cost (`base`), so a working
// year adds by_year[y] minus that base grown with inflation: less saved while costs rise, more once kids are done.
export function kidsChange(kids, y, infl) {
  if (!kids || !kids.on || y < kids.base_year) return 0;
  return (Number(kids.by_year[y]) || 0) - (Number(kids.base) || 0) * (1 + infl) ** (y - kids.base_year);
}

// The share of each working year's leftover (take-home minus the budget, savings and Roth) that gets invested in
// taxable savings; the rest is spent. Plans saved before this setting existed invest all of it.
export function leftoverInvestPct(plan) {
  const v = plan.leftover_invest_pct;
  return v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? 100 : Math.min(100, Math.max(0, Number(v)));
}

// What the invested leftover comes to: the portfolio at retirement, and how much of it is there only because of the
// leftover (the same projection with none of it invested).
export function leftoverEffect(plan, start, kids = null) {
  const total = project(plan, start, kids).retireRow?.portfolio || 0;
  const without = project({ ...plan, leftover_invest_pct: 0 }, start, kids).retireRow?.portfolio || 0;
  return { total, fromLeftover: total - without };
}

// Social Security and pensions (v1.55): each person can have a monthly amount and the age it starts. Social Security (typed
// in today's dollars) keeps up with inflation; a pension stays the same dollars unless pension_inflates is on.
export function benefitsAt(plan, y, people = null) {
  const y0 = Number(plan.start_year) || new Date().getFullYear();
  const grow = (1 + pct(plan.inflation)) ** Math.max(0, y - y0);
  let now = 0, later = 0; // a year, in year y's dollars: already started, and what's still to come times the years until it does
  let all = 0;
  for (const p of people || plan.people || []) {
    const by = Number(p.birth_year) || Number((plan.people || [])[0]?.birth_year) || 1990;
    for (const [amt, age, inflates] of [[p.ss_monthly, Number(p.ss_age) || 67, true], [p.pension_monthly, Number(p.pension_age) || Number(p.retire_age) || 65, !!p.pension_inflates]]) {
      const v = (Number(amt) || 0) * 12 * (inflates ? grow : 1);
      if (!(v > 0)) continue;
      all += v;
      const wait = by + age - y;
      if (wait <= 0) now += v; else later += v * wait;
    }
  }
  return { now, all, bridge: later };
}
// Whether the plan says what's spent in retirement beyond the withdrawal %: benefits, or a typed monthly amount.
export function plansSpending(plan) {
  return Number(plan.retirement?.spend_monthly) > 0 || (plan.people || []).some((p) => Number(p.ss_monthly) > 0 || Number(p.pension_monthly) > 0);
}

// How long the nest egg lasts, in today's dollars, one point a year for `years` years (In retirement page). `sources` = what
// comes in a month: { monthly, kind: 'ss' | 'benefit' | 'other' (keep up with inflation), 'pension' (stays the same dollars), 'pay'
// (for pay_years), from_year }. What they don't cover comes out of savings, plus tax_pct % of the withdrawal for tax.
// one = from one_years on, one spouse alone: the largest Social Security stays, keep_pension % of the pensions, one_spend % of the spending.
export function moneyLasts({ start, spend, ret, inflation = 2.5, sources = [], tax = 0, drop = false, one = false, one_years = 5,
  keep_pension = 50, one_spend = 80, pay_years = 1, years = 30, year0 = new Date().getFullYear() }) {
  const infl = pct(inflation), real = (1 + pct(ret)) / (1 + infl) - 1;
  const points = [{ t: 0, balance: start, taken: 0 }];
  let bal = start, ran = null;
  for (let t = 0; t < years; t++) {
    const alone = one && t >= one_years;
    let income = 0, ss = [];
    for (const s of sources) {
      if (s.from_year && year0 + t < s.from_year) continue;
      const v = (Number(s.monthly) || 0) * 12;
      if (s.kind === 'ss') ss.push(v);
      else if (s.kind === 'pension') income += v * (1 + infl) ** -t * (alone ? pct(keep_pension) : 1);
      else if (s.kind === 'benefit') income += v * (alone ? pct(keep_pension) : 1);
      else if (s.kind !== 'pay' || t < pay_years) income += v;
    }
    income += alone ? Math.max(0, ...ss) : ss.reduce((a, b) => a + b, 0);
    const need = Math.max(0, spend * 12 * (alone ? pct(one_spend) : 1) - income) / (1 - Math.min(90, tax) / 100);
    const r = drop && t === 0 ? -0.25 : real;
    // Taken out through the year, so on average it earns half a year's return.
    const end = bal * (1 + r) - need * (1 + r / 2);
    if (end < 0 && ran === null) ran = t;
    bal = ran !== null ? 0 : end;
    points.push({ t: t + 1, balance: bal, taken: need });
  }
  return { points, ran };
}

export function project(plan, start, kids = null) {
  const people = plan.people || [];
  const primary = people[0] || { birth_year: 1990, retire_age: 65 };
  const y0 = Number(plan.start_year) || new Date().getFullYear();
  const infl = pct(plan.inflation);
  const r = { pretax: pct(plan.returns?.pretax), roth: pct(plan.returns?.roth), taxable: pct(plan.returns?.taxable) };
  const inc = plan.include || { pretax: true, roth: true, taxable: true };
  const ret = plan.retirement || { replace_pct: 75, multiple: 25, withdrawal_pct: 4 };
  const investShare = leftoverInvestPct(plan) / 100;
  const lastYear = (Number(primary.birth_year) || 1990) + (Number(plan.horizon_age) || 75);
  let bal = { pretax: start.pretax, roth: start.roth, taxable: start.taxable };
  const years = [];
  let fi = null, retireRow = null, w0 = null, retiredSince = null;
  // Spending in retirement: the typed amount, else the share of the last pay to replace. Used once the plan has Social Security, a
  // pension or a typed amount; older plans keep taking withdrawal_pct of the portfolio.
  const bySpending = plansSpending(plan), typed = Number(ret.spend_monthly) > 0 ? Number(ret.spend_monthly) * 12 : null;
  const inTarget = people.filter((p) => p.in_target !== false);
  let lastTarget = null, ranOut = null;

  for (let y = y0; y <= lastYear; y++) {
    const t = y - y0;
    const age = y - (Number(primary.birth_year) || 1990);
    const pp = people.map((p) => {
      const by = Number(p.birth_year) || Number(primary.birth_year) || 1990;
      const working = y - by < (Number(p.retire_age) || 65);
      const salary = working ? ((Number(p.salary) || 0) + (Number(p.bonus) || 0)) * (1 + pct(p.salary_growth)) ** t : 0;
      const k = k401For(p, plan, salary, t, y - by, y);
      return { name: p.name, working, salary, contrib: k.employee, roth401: k.roth, match: k.employer, inTarget: p.in_target !== false };
    });
    // One-time amounts into (or out of) taxable savings at the start of a year, e.g. an applied What-if.
    for (const ev of plan.events || []) if (Number(ev.year) === y) bal.taxable += Number(ev.taxable) || 0;
    const anyWorking = pp.some((p) => p.working);
    const gross = pp.reduce((s, p) => s + p.salary, 0);
    const pretaxC = pp.reduce((s, p) => s + p.contrib, 0); // all employee 401(k) money, pre-tax and Roth
    const roth401 = pp.reduce((s, p) => s + (p.roth401 ? p.contrib : 0), 0);
    const match = pp.reduce((s, p) => s + p.match, 0);
    const startPortfolio = (inc.pretax ? bal.pretax : 0) + (inc.roth ? bal.roth : 0) + (inc.taxable ? bal.taxable : 0);
    const benefits = benefitsAt(plan, y).now;
    const row = { year: y, age, people: pp, benefits, gross, pretaxC, roth401, match, working: anyWorking };

    if (anyWorking) {
      // Pre-tax 401(k) money comes out before tax; Roth 401(k) money after.
      const takeHome = (gross - (pretaxC - roth401)) * (1 - pct(plan.tax_rate)) - roth401 + benefits * (1 - pct(plan.tax_rate));
      let spend = 0, saved = 0;
      for (const e of plan.expenses || []) {
        if ((e.end_year && y > Number(e.end_year)) || (e.start_year && y < Number(e.start_year))) continue;
        const amt = (Number(e.monthly) || 0) * 12 * (e.inflates ? (1 + infl) ** t : 1);
        if (e.savings) saved += amt; else spend += amt;
      }
      row.kids = kidsChange(kids, y, infl);
      spend += row.kids;
      const roth = (Number(plan.roth_annual) || 0) * (1 + pct(plan.roth_growth)) ** t;
      const leftover = takeHome - spend - saved - roth;
      // A shortfall always comes out of taxable savings; a surplus is invested only in part (see leftoverInvestPct).
      const invested = leftover < 0 ? leftover : leftover * investShare;
      bal = {
        pretax: (bal.pretax + pretaxC - roth401 + match) * (1 + r.pretax),
        roth: (bal.roth + roth + roth401) * (1 + r.roth),
        taxable: (bal.taxable + saved + invested) * (1 + r.taxable),
      };
      Object.assign(row, { takeHome, spend, saved, roth, leftover, invested, unspent: leftover - invested, withdrawal: 0 });
      const targetIncome = typed !== null ? typed * (1 + infl) ** t : pp.filter((p) => p.inTarget).reduce((s, p) => s + p.salary, 0) * pct(ret.replace_pct);
      row.targetIncome = targetIncome;
      lastTarget = { y, v: targetIncome };
      // Savings only have to cover what benefits don't, plus the years before each one starts.
      const b = benefitsAt(plan, y, inTarget);
      const covered = Math.min(targetIncome, b.all);
      row.target = (targetIncome - covered) * (Number(ret.multiple) || 25) + (b.all > 0 ? b.bridge * covered / b.all : 0);
    } else {
      // Retired: withdraw what spending needs beyond the benefits (or the safe-withdrawal amount), growing with inflation,
      // proportionally from each bucket.
      if (w0 === null) { w0 = startPortfolio * pct(ret.withdrawal_pct); retiredSince = y; }
      const need = !bySpending ? null : typed !== null ? typed * (1 + infl) ** t : lastTarget ? lastTarget.v * (1 + infl) ** (y - lastTarget.y) : w0 * (1 + infl) ** (y - retiredSince) + benefits;
      const want = need !== null ? Math.max(0, need - benefits) : w0 * (1 + infl) ** (y - retiredSince);
      const total = bal.pretax + bal.roth + bal.taxable;
      const f = total > 0 ? Math.min(1, want / total) : 0;
      bal = {
        pretax: bal.pretax * (1 - f) * (1 + r.pretax),
        roth: bal.roth * (1 - f) * (1 + r.roth),
        taxable: bal.taxable * (1 - f) * (1 + r.taxable),
      };
      Object.assign(row, { takeHome: 0, spend: 0, saved: 0, roth: 0, leftover: 0, invested: 0, unspent: 0, withdrawal: want, target: null });
      row.need = need;
      if (ranOut === null && want > total + 1) ranOut = row;
      if (!retireRow) retireRow = years[years.length - 1] || null;
    }
    row.pretax = bal.pretax; row.rothBal = bal.roth; row.taxable = bal.taxable;
    row.portfolio = (inc.pretax ? bal.pretax : 0) + (inc.roth ? bal.roth : 0) + (inc.taxable ? bal.taxable : 0);
    row.deflator = (1 + infl) ** (t + 1);
    if (fi === null && row.target && row.portfolio >= row.target) fi = row;
    years.push(row);
  }
  const retired = !!retireRow;
  if (!retireRow) retireRow = years[years.length - 1];
  return { years, fi, retireRow, retired, already: years.length > 0 && !years[0].working, ranOut, startYear: y0 };
}
