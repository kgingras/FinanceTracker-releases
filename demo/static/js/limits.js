// The 401(k) limits by year, the same as limits.py (tests/test_daily.py checks they agree). Add a row each fall.
export const K401_LIMITS = {
  2026: { limit: 24500, catchup: 8000, catchup60: 11250 },
  2027: { limit: 25500, catchup: 8500, catchup60: 11750 },
};
const YEARS = Object.keys(K401_LIMITS).map(Number);
const FIRST = Math.min(...YEARS), LAST = Math.max(...YEARS);
export const limitsYear = (year) => Math.min(Math.max(year, FIRST), LAST); // the nearest year known
export const isIrsLimit = (v) => YEARS.some((y) => K401_LIMITS[y].limit === Number(v));

// The limit for a calendar year, catch-up included: the IRS figure for the years known, then grown by limit_growth.
// plan.k401_limit overrides it (grown from the plan's first year); blank or any year's IRS figure means automatic.
export function k401LimitFor(plan, year, t, age) {
  const typed = Number(plan.k401_limit) || 0;
  const growth = 1 + (Number(plan.limit_growth) || 0) / 100;
  const known = K401_LIMITS[limitsYear(year)];
  const base = typed > 0 && !isIrsLimit(typed) ? typed * growth ** t : known.limit * (year > LAST ? growth ** (year - LAST) : 1);
  return base + (age >= 60 && age <= 63 ? known.catchup60 : age >= 50 ? known.catchup : 0);
}
