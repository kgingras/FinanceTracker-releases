// One reading of a budget everywhere (Budgets table, Overview tiles and category bars).
// Colors, judged on the whole percent shown: under 75% yellow, 75-99% orange, exactly 100% green, over 100% red.
// Once over, the bar fills the track and a tick marks where the budget ran out.
import { h, fmt } from './ui.js';
import { withTip } from './charts.js';

export function budgetLevel(spent, budget) {
  const pct = budget ? Math.round((spent / budget) * 100) : 0;
  return pct > 100 ? 'over' : pct === 100 ? 'hit' : pct >= 75 ? 'near' : 'under';
}
export const LEVEL_COLOR = { under: 'var(--warning)', near: 'var(--serious)', hit: 'var(--good)', over: 'var(--critical)' };
export const LEVEL_LABEL = { under: 'on track', near: 'close', hit: 'hit', over: 'over' };

// The meter, its percent beside it, and the app's tooltip (hover or keyboard focus) with the amounts.
// { slim: true } draws a thinner bar with no percent label (for tiles).
export function budgetMeter(spent, budget, name, { slim = false } = {}) {
  const used = budget ? spent / budget : 0;
  const pct = Math.round(used * 100);
  const level = budgetLevel(spent, budget);
  const over = level === 'over';
  const left = budget - spent;
  const text = over ? `${pct}% of budget used, ${fmt.money0(-left)} over` : `${pct}% used, ${fmt.money0(left)} left`;
  const fill = h('span', { style: { width: Math.min(100, used * 100) + '%' } });
  if (over) fill.style.setProperty('--cut', `${100 / used}%`); // lighter red before the tick, solid red after
  const bar = h('div.meter.budget.' + level + (slim ? '.slim' : ''), { role: 'meter', 'aria-label': `${name || 'Budget'} used`, 'aria-valuenow': pct, 'aria-valuemin': 0,
    'aria-valuemax': Math.max(100, pct), 'aria-valuetext': text },
  fill, over ? h('i.meter-tick', { style: { left: `${100 / used}%` } }) : null);
  const row = h('div.meter-row' + (slim ? '.slim' : ''), { tabindex: 0 }, bar, slim ? null : h('span.meter-pct' + (over ? '.over' : ''), `${pct}%`));
  return withTip(row, name || null, [
    { name: 'spent', value: fmt.money0(spent) }, { name: 'budget', value: fmt.money0(budget) },
    over ? { name: 'over budget', value: fmt.money0(-left), color: 'var(--critical)', dot: true } : { name: 'left', value: fmt.money0(left) },
    { name: 'used', value: `${pct}%` }]);
}
