// Sections of accounts (sections.py), as the Accounts page and Overview list them, and what a group of accounts did over time.

// [{ key, label, custom, accts }] from top to bottom. Pass `custom` ([{ id, name }]) to also get the empty ones, and `keys`
// (every section's key in order) when a section may have moved since the accounts were loaded.
export function groupAccounts(accts, custom = [], keys = null) {
  const groups = new Map(custom.map((s) => [s.id, { key: s.id, label: s.name, custom: true, accts: [] }]));
  for (const a of accts) {
    const key = a.section || a.type;
    if (!groups.has(key)) groups.set(key, { key, label: a.section_label || a.type_label, custom: /^s\d+$/.test(key), accts: [] });
    groups.get(key).accts.push(a);
  }
  const pos = (g) => { const i = keys ? keys.indexOf(g.key) : g.accts[0]?.section_pos ?? -1; return i < 0 ? 999 : i; };
  return [...groups.values()].sort((a, b) => pos(a) - pos(b));
}

// hist = GET /accounts/history. The accounts added up at each date from `from` on: [{ date, y, first: [names] }], where
// `first` lists accounts whose first recorded balance lands there (the line steps then, but no money was made or lost).
export function totalOver(hist, accts, from = null) {
  const rows = accts.map((a) => [a, hist.accounts[a.id]]).filter(([, v]) => v);
  const out = [];
  hist.dates.forEach((date, i) => {
    if (from && date < from) return;
    const known = rows.filter(([, v]) => v[i] !== null);
    if (!known.length) return;
    out.push({ date, y: known.reduce((s, [, v]) => s + v[i], 0), first: out.length ? known.filter(([, v]) => v.slice(0, i).every((x) => x === null)).map(([a]) => a.name) : [] });
  });
  return out;
}

// How much the accounts changed since `from`, each counted from its first recorded balance in that time, so adding an
// account doesn't look like a gain. { change, added: how many started later than the first date shown } or null.
export function changeOver(hist, accts, from = null) {
  const start = hist.dates.findIndex((d) => !from || d >= from);
  if (start < 0) return null;
  const runs = accts.map((a) => (hist.accounts[a.id] || []).slice(start)).map((v) => ({ v: v.filter((x) => x !== null), at: v.findIndex((x) => x !== null) })).filter((r) => r.v.length);
  if (!runs.some((r) => r.v.length > 1)) return null;
  const first = Math.min(...runs.map((r) => r.at));
  return { change: runs.reduce((s, r) => s + r.v[r.v.length - 1] - r.v[0], 0), added: runs.filter((r) => r.at > first).length };
}
