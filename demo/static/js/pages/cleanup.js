import { api, categories } from '../api.js';
import { h, add, clear, fmt, card, tile, empty, pageHead, select, attempt, toast, categoryOptions, busy, icon, reduceMotion } from '../ui.js';
import { go, refreshStatus } from '../app.js';

// Categories picked (and rule boxes unticked) but not applied yet. Applying one group reloads the list, so they're kept here.
const drafts = new Map();
const draftKey = (kind, g) => `${kind}:${g.direction}:${g.key}`;
function keep(key, sel, rule) {
  const d = drafts.get(key);
  if (d?.cat !== undefined && [...sel.options].some((o) => o.value === d.cat)) sel.value = d.cat;
  if (d?.rule !== undefined) rule.box.checked = d.rule;
  const save = (field, v) => drafts.set(key, { ...drafts.get(key), [field]: v });
  sel.addEventListener('change', () => save('cat', sel.value));
  rule.box.addEventListener('change', () => save('rule', rule.box.checked));
}

export async function render(root) {
  const body = h('div.stack');
  add(root, pageHead('Clean up', 'Groups of transactions worth a second look. Fix a whole group at once. The checking happens on this PC.'), body);
  const cats = await categories();

  async function load() {
    const d = await api.get('/cleanup');
    const s = d.summary;
    const after = async () => { await load(); refreshStatus(); };
    const done = s.transactions - s.uncategorized;
    const share = s.transactions ? done / s.transactions : null;
    const tiles = h('div.grid.cols-3',
      tile({ label: 'Transactions with a category', value: share === null ? '—' : fmt.pct(share, share < 1 && share > 0.99 ? 1 : 0),
        extra: share === null ? null : h('div.meter' + (share >= 1 ? '.good' : ''), { role: 'meter', 'aria-label': 'Transactions with a category', 'aria-valuemin': 0, 'aria-valuemax': s.transactions, 'aria-valuenow': done },
          h('span', { style: { width: `${(share || 0) * 100}%` } })),
        sub: `${done.toLocaleString('en-US')} of ${s.transactions.toLocaleString('en-US')} income and spending transactions` }),
      tile({ label: 'Groups to look at', value: String(s.groups), sub: s.groups ? 'Listed below' : 'All clear' }),
      tile({ label: 'Transfers to check', value: String(d.review), href: d.review ? '/transactions?review=1' : null,
        sub: d.review ? 'Review them on Transactions' : 'None waiting' }));
    const allClean = !d.transfer_like.length && !d.uncategorized.length && !d.mixed.length;
    clear(body, tiles,
      allClean ? card(null, {}, empty({ icon: 'check', tone: 'good', title: 'All tidy', text: 'Nothing to sort right now. New transactions show up here when they need you.',
        action: h('button.btn.sm', { on: { click: () => go('/') } }, 'Back to Overview') })) : null,
      transferCard(d, after), allClean ? null : uncategorizedCard(d, cats, after), mixedCard(d, cats, after),
      d.dismissed ? h('div.small.muted', `${d.dismissed} group${d.dismissed === 1 ? '' : 's'} left as is. `,
        h('a', { href: '#', on: { click: async (e) => { e.preventDefault(); await attempt(() => api.post('/cleanup/dismissed/clear'), 'They’re back on the list'); after(); } } }, 'Show them again')) : null);
  }
  await load();
}

const range = (g) => g.first === g.last ? fmt.date(g.first) : `${fmt.date(g.first, { month: 'short', year: 'numeric' })} – ${fmt.date(g.last, { month: 'short', year: 'numeric' })}`;
const facts = (g) => h('div.small.muted', `${g.count} × · ${fmt.money0(Math.abs(g.total))} ${g.direction === 'in' ? 'in' : 'out'} · ${range(g)} · ${g.account}`);
const seeBtn = (g) => h('button.btn.sm.ghost.link-action.see', { type: 'button', on: { click: () => go(`/transactions?q=${encodeURIComponent(g.search.slice(0, 30))}`) } },
  `See ${g.count}`, icon('chevron-right'));
const more = (shown, total) => (total > shown ? h('p.small.muted', { style: { margin: '8px 0 0' } }, `Showing the biggest ${shown} of ${total}. Fix these and more appear.`) : null);

// A fixed group folds away before the list reloads, so it's clear something happened.
function collapse(row) {
  if (!row || reduceMotion()) return Promise.resolve();
  row.style.maxHeight = row.scrollHeight + 'px';
  void row.offsetHeight;
  row.classList.add('collapsing');
  return new Promise((r) => setTimeout(r, 220));
}

function leaveBtn(key, after, label = 'Leave as is') {
  return h('button.btn.sm', { type: 'button', title: 'It’s right the way it is; stop showing it', on: { click: async (e) => {
    const row = e.currentTarget.closest('.fix-row');
    await attempt(() => api.post('/cleanup/dismiss', { key }));
    await collapse(row);
    after();
  } } }, label);
}

function ruleBox(g) {
  const cb = h('input', { type: 'checkbox', checked: true });
  const lbl = h('label.check.small', cb, `Also for future “${g.search}”`);
  return { el: lbl, box: cb, value: () => (cb.checked ? g.search : null) };
}

// Put a group in a category: busy button, fold the row away, reload.
function categorize(key, g, getCat, rule, after, msg) {
  return (e) => busy(e.currentTarget, async () => {
    const cid = getCat();
    if (!cid) { toast('Pick a category', 'error'); return; }
    const row = e.currentTarget.closest('.fix-row');
    const r = await attempt(() => api.post('/cleanup/categorize', { ids: g.ids, category_id: cid, rule: rule.value() }));
    if (!r) return;
    drafts.delete(key);
    toast(msg ? msg(r) : `${r.count + r.applied} transaction(s) categorized`);
    await collapse(row);
    await after();
  });
}

// ---- looks like a transfer between your own accounts
function transferCard(d, after) {
  if (!d.transfer_like.length) return null;
  const setFlow = (g, flow) => (e) => busy(e.currentTarget, async () => {
    const row = e.currentTarget.closest('.fix-row');
    await attempt(() => api.post('/transactions/bulk', { action: 'flow', flow, ids: g.ids }), `${g.count} transaction(s) now count as ${flow === 'moving' ? 'moving' : 'saving'}`);
    await collapse(row);
    await after();
  });
  const rows = d.transfer_like.map((g) => h('div.fix-row',
    h('div.fix-main', h('strong', g.name), h('div.small.ink2', { title: g.example }, g.example), facts(g),
      h('div.small', 'Counted as ', h('strong', g.bucket === 'income' ? 'income' : 'spending'), g.category !== 'Uncategorized' ? ` (${g.category})` : '', ' ', seeBtn(g))),
    h('div.fix-actions',
      h('button.btn.sm.primary', { title: 'Money between two of your own accounts; not counted', on: { click: setFlow(g, 'moving') } }, 'Moving'),
      h('button.btn.sm.primary', { title: 'Money into savings or investments', on: { click: setFlow(g, 'saving') } }, 'Saving'),
      leaveBtn('transfer:' + g.key, after, g.bucket === 'income' ? 'It’s income' : 'It’s spending'))));
  return card('Looks like a transfer', { sub: 'These read like a transfer or card payment but count as income or spending' },
    h('div.fix-list', rows), more(d.transfer_like.length, d.transfer_like_groups));
}

// ---- no category
function uncategorizedCard(d, cats, after) {
  if (!d.uncategorized.length) return card('No category', {}, empty({ icon: 'check', tone: 'good', title: 'All tidy', text: 'Every income and spending transaction has a category.' }));
  const rows = d.uncategorized.map((g) => {
    const sel = select(categoryOptions(cats, { none: 'Pick a category…' }), g.suggestion ? g.suggestion.id : '', { class: 'select sm', 'aria-label': `Category for ${g.name}` });
    const rule = ruleBox(g);
    const key = draftKey('none', g);
    keep(key, sel, rule);
    // The suggestion as a one-click chip: "Groceries?"
    const suggest = g.suggestion ? h('button.chip.suggest', { type: 'button', title: `Like ${g.suggestion.count} other transaction${g.suggestion.count === 1 ? '' : 's'} from here`,
      on: { click: categorize(key, g, () => g.suggestion.id, rule, after) } }, icon('sparkle'), `${g.suggestion.name}?`) : null;
    return h('div.fix-row',
      h('div.fix-main', h('strong', g.name), h('div.small.ink2', { title: g.example }, g.example), facts(g),
        h('div.small', g.suggestion ? `Suggested: ${g.suggestion.name}, like ${g.suggestion.count} other transaction${g.suggestion.count === 1 ? '' : 's'} from here ` : '', seeBtn(g))),
      h('div.fix-actions.col', h('div.row.tight', suggest, sel, h('button.btn.sm.primary', { on: { click: categorize(key, g, () => (sel.value ? Number(sel.value) : null), rule, after) } }, 'Apply')), rule.el));
  });
  return card('No category', { sub: 'Grouped by merchant, biggest first' }, h('div.fix-list', rows), more(d.uncategorized.length, d.uncategorized_groups));
}

// ---- the same merchant in more than one category
function mixedCard(d, cats, after) {
  if (!d.mixed.length) return null;
  const rows = d.mixed.map((g) => {
    const sel = select(categoryOptions(cats, { none: 'Pick a category…' }), g.categories[0].id, { class: 'select sm', 'aria-label': `Category for all of ${g.name}` });
    const rule = ruleBox(g);
    const key = draftKey('mixed', g);
    keep(key, sel, rule);
    return h('div.fix-row',
      h('div.fix-main', h('strong', g.name), h('div.small.ink2', { title: g.example }, g.example), facts(g),
        h('div.row.tight', { style: { marginTop: '4px', flexWrap: 'wrap' } }, g.categories.map((c) => h('span.chip', `${c.name} · ${c.count}`)), seeBtn(g))),
      h('div.fix-actions.col', h('div.row.tight', sel, h('button.btn.sm.primary', { on: { click: categorize(key, g, () => (sel.value ? Number(sel.value) : null), rule, after,
        () => `All ${g.count} put in ${sel.selectedOptions[0].textContent}`) } }, `Put all ${g.count} in`)), h('div.row.tight', rule.el, leaveBtn('mixed:' + g.key, after))));
  });
  return card('Same merchant, different categories', { sub: 'Fine for stores that sell many things; worth a look otherwise' },
    h('div.fix-list', rows), more(d.mixed.length, d.mixed_groups));
}
