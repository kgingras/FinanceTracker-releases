import { api, categories, accounts, invalidate } from '../api.js';
import { h, add, clear, fmt, card, empty, pageHead, icon, select, categoryOptions, input, numInput, field, modal, toast, attempt, confirmBox, parseNum, todayISO, BUCKET_LABEL, BUCKET_HINT, busy, iconBtn, dialogOpen, flashSaved } from '../ui.js';
import { withTip } from '../charts.js';
import { refreshStatus } from '../app.js';

function suggestPattern(desc) {
  // "SQ *BLUE BOTTLE COFFEE 123-456 CA" -> "BLUE BOTTLE COFFEE"
  let s = (desc || '').toUpperCase().replace(/^(SQ \*|TST\* |SP |PP\*|PAYPAL \*)/, '');
  s = s.replace(/[#*]?\d[\d\-/.]*.*$/, '').replace(/\s+(CA|NY|MA|TX|FL|NJ|CT|NH|RI|WA)$/, '').trim();
  return (s || (desc || '')).slice(0, 40).trim();
}

// Payee and memo as the bank sent them; with `extraOnly`, only when they say more than the description.
function bankDetails(t, extraOnly = false) {
  const desc = (t.description || '').trim().toUpperCase();
  return [['Payee', t.payee], ['Memo', t.memo]]
    .map(([k, v]) => [k, (v || '').trim()])
    .filter(([, v]) => v && !(extraOnly && v.toUpperCase() === desc));
}

const iso = (d) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
// Date presets: value -> { label, start, end } (end '' = up to today).
function presets() {
  const t = new Date(), y = t.getFullYear(), m = t.getMonth();
  return {
    'this-month': { label: 'This month', start: iso(new Date(y, m, 1)), end: '' },
    'last-month': { label: 'Last month', start: iso(new Date(y, m - 1, 1)), end: iso(new Date(y, m, 0)) },
    'last-3': { label: 'Last 3 months', start: iso(new Date(y, m - 2, 1)), end: '' },
    'this-year': { label: 'This year', start: `${y}-01-01`, end: '' },
    'last-year': { label: 'Last year', start: `${y - 1}-01-01`, end: `${y - 1}-12-31` },
  };
}
const shortDate = (s) => fmt.date(s, { month: 'short', day: 'numeric', year: 'numeric' });
const KIND_NAME = { income: 'Income categories', expense: 'Spending categories', saving: 'Saving categories', transfer: 'Moving between accounts' };
const narrow = () => window.matchMedia('(max-width: 699px)').matches;

// Properties (areas.py in the code): one pick = a property, or one of its bills. Values: '' | 'a<id>' | 'l<id>'.
function areaOptions(areas, none = 'No property') {
  return [{ value: '', label: none }, ...areas.filter((a) => !a.archived).map((a) => ({ group: a.name,
    options: [{ value: `a${a.id}`, label: a.lines.length ? `${a.name} (other costs)` : a.name }, ...a.lines.map((l) => ({ value: `l${l.id}`, label: l.name }))] }))];
}
const areaValue = (t) => (t.area_line_id ? `l${t.area_line_id}` : t.area_id ? `a${t.area_id}` : '');
function readArea(v) {
  if (!v) return { area_id: null, area_line_id: null };
  return v[0] === 'l' ? { area_id: null, area_line_id: Number(v.slice(1)) } : { area_id: Number(v.slice(1)), area_line_id: null };
}

export async function render(root, params) {
  const [cats, accts, areaList] = await Promise.all([categories(true), accounts(true), api.get('/areas?lite=1').then((r) => r.areas).catch(() => [])]);
  const f = {
    q: params.q || '', account_id: params.account_id || '', category_id: params.category_id || '', kind: params.kind || '', area_id: params.area_id || '',
    start: params.start || '', end: params.end || '', limit: 200, offset: 0,
  };
  // An end date past the month's last day (drill-downs use "-31") reads as the whole month.
  if (f.end && /-(29|30|31)$/.test(f.end)) {
    const [y, mo] = f.end.split('-').map(Number);
    const last = iso(new Date(y, mo, 0));
    if (f.end > last) f.end = last;
  }
  const selected = new Set();
  let rows = [], total = 0, sums = null, lastClicked = -1, cursor = -1;

  // ---- filter bar: search, account, category, a date preset (custom dates only when asked for)
  const q = input({ placeholder: 'Search descriptions, bank details & notes', value: f.q, 'aria-label': 'Search transactions', 'data-shortcut': 'search', class: 'input search-input' });
  const acctSel = select([{ value: '', label: 'All accounts' }, ...accts.map((a) => ({ value: a.id, label: a.name }))], f.account_id, { 'aria-label': 'Account' });
  const catSel = select([{ value: '', label: 'All categories' }, { value: 'none', label: 'Uncategorized' }, ...categoryOptions(cats).slice(1)], f.category_id, { 'aria-label': 'Category' });
  const areaSel = select([{ value: '', label: 'All properties' }, { value: 'none', label: 'No property' }, ...areaList.filter((a) => !a.archived).map((a) => ({ value: a.id, label: a.name }))],
    f.area_id, { 'aria-label': 'Property' });
  if (!areaList.length && !f.area_id) areaSel.classList.add('hidden');
  const P = presets();
  const matchPreset = Object.entries(P).find(([, p]) => p.start === f.start && (p.end === f.end || (!p.end && (!f.end || f.end >= todayISO()))));
  if (matchPreset && !matchPreset[1].end) f.end = ''; // "this month" from a drill-down: up to today
  const dateSel = select([{ value: '', label: 'Any date' }, ...Object.entries(P).map(([value, p]) => ({ value, label: p.label })), { value: 'custom', label: 'Custom…' }],
    matchPreset ? matchPreset[0] : (f.start || f.end ? 'custom' : ''), { 'aria-label': 'Dates' });
  const start = h('input.input', { type: 'date', value: f.start, 'aria-label': 'From' });
  const end = h('input.input', { type: 'date', value: f.end, 'aria-label': 'To' });
  const custom = h('div.row.tight.custom-dates', start, h('span.muted', '–'), end);
  const showCustom = () => custom.classList.toggle('hidden', dateSel.value !== 'custom');
  showCustom();
  dateSel.addEventListener('change', () => {
    const p = P[dateSel.value];
    if (p) { start.value = p.start; end.value = p.end; } else if (!dateSel.value) { start.value = ''; end.value = ''; }
    showCustom();
    if (dateSel.value === 'custom') { start.focus(); return; }
    reload();
  });
  let tmr;
  q.addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(reload, 250); });
  for (const el of [acctSel, catSel, areaSel, start, end]) el.addEventListener('change', () => reload()); // not reload(event): that would mean "load more"

  const chipsBox = h('div.filter-chips');
  const bulkBar = h('div.bulk-bar-slot');
  const reviewBox = h('div');
  const summary = h('div.tx-summary', { 'aria-live': 'polite' });
  const tableBox = h('div');
  const footer = h('div.row.small.muted', { style: { marginTop: '10px' } });
  let reviewOpen = params.review === '1';

  add(root,
    pageHead('Transactions', null,
      h('button.btn', { on: { click: () => addTx() } }, icon('plus'), 'Add transaction')),
    reviewBox,
    h('div.filter-bar', h('div.search-wrap', icon('search'), q, h('kbd.search-kbd', '/')), acctSel, catSel, areaSel, dateSel, custom),
    chipsBox,
    card(null, {}, summary, tableBox, footer),
    bulkBar);

  // ---- transfers whose other side isn't in the app
  async function loadReview() {
    const rv = await api.get('/flows/review');
    if (!rv.count) { reviewBox.replaceChildren(); return; }
    const toggle = h('button.btn.sm', { on: { click: () => { reviewOpen = !reviewOpen; loadReview(); } } }, reviewOpen ? 'Hide' : 'Review');
    const head = h('div.callout.warn', h('div.row', icon('alert'),
      h('span.grow', h('strong', `${rv.count} transfer${rv.count === 1 ? '' : 's'} to check`), ' · the other side isn’t in the app, so they aren’t counted yet.'),
      toggle));
    if (!reviewOpen) { clear(reviewBox, head); return; }
    const short = (d) => fmt.date(d, { month: 'short', year: 'numeric' });
    const tbody = h('tbody', rv.groups.map((g) => {
      const pat = input({ value: g.pattern, class: 'input sm', style: { width: '220px' }, 'aria-label': 'Remember for descriptions containing' });
      const rem = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Remember this choice' });
      const pick = (flow) => h('button.btn.sm', { title: BUCKET_HINT[flow], on: { click: (e) => busy(e.currentTarget, async () => {
        const r = await attempt(() => api.post('/flows/review', { ids: g.ids, flow, remember: rem.checked, pattern: pat.value }));
        toast(`${g.count} counted as ${BUCKET_LABEL[flow].toLowerCase()}` + (r.applied ? ` · ${r.applied} more matched the remembered text` : ''));
        await loadReview(); reload(); refreshStatus();
      }) } }, BUCKET_LABEL[flow]);
      return h('tr',
        h('td.desc', { title: g.description }, g.description,
          h('div.small.muted', `${g.account} · ${g.count === 1 ? fmt.date(g.last) : `${g.count}× · ${short(g.first)} – ${short(g.last)}`}`)),
        h('td.num' + (g.total > 0 ? '.pos' : ''), fmt.money(g.total)),
        h('td', h('div.row.tight', pick('saving'), pick('spending'), pick('moving'))),
        h('td', h('label.row.tight.small', rem, 'Remember for', pat)));
    }));
    clear(reviewBox, h('div.stack', head, card('Transfers to check', { sub: 'Similar transfers are grouped; one choice covers the group' },
      h('p.small.ink2', { style: { marginTop: 0 } },
        h('strong', 'Saving'), ' for an account you don’t track here (an IRA, a 529, a spouse’s own savings). ',
        h('strong', 'Spending'), ' for paying a person or a card you don’t track. ',
        h('strong', 'Moving'), ' if the other account is one of yours that just isn’t imported yet.'),
      h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Description'), h('th.num', 'Total'), h('th', 'Counts as'), h('th', ''))), tbody)))));
  }

  // ---- active filters as removable chips, so a drill-down shows why the list is short
  function drawChips() {
    const chips = [];
    const chip = (label, clearIt) => h('button.chip.filter-chip', { type: 'button', 'aria-label': `Remove filter: ${label}`, on: { click: () => { clearIt(); reload(); } } }, label, icon('x'));
    if (q.value.trim()) chips.push(chip(`“${q.value.trim()}”`, () => { q.value = ''; }));
    if (acctSel.value) chips.push(chip(acctSel.selectedOptions[0].textContent, () => { acctSel.value = ''; }));
    if (catSel.value) chips.push(chip(catSel.selectedOptions[0].textContent, () => { catSel.value = ''; }));
    if (areaSel.value) chips.push(chip(areaSel.value === 'none' ? 'No property' : `Property: ${areaSel.selectedOptions[0].textContent}`, () => { areaSel.value = ''; }));
    if (f.kind) chips.push(chip(KIND_NAME[f.kind] || f.kind, () => { f.kind = ''; }));
    if (start.value || end.value) {
      const p = P[dateSel.value];
      const label = p ? p.label : start.value && end.value ? `${shortDate(start.value)} – ${shortDate(end.value)}` : start.value ? `From ${shortDate(start.value)}` : `Until ${shortDate(end.value)}`;
      chips.push(chip(label, () => { start.value = ''; end.value = ''; dateSel.value = ''; showCustom(); }));
    }
    clear(chipsBox, chips.length ? [h('span.small.muted', 'Showing'), ...chips,
      chips.length > 1 ? h('button.btn.sm.ghost', { type: 'button', on: { click: () => { q.value = ''; acctSel.value = ''; catSel.value = ''; areaSel.value = ''; f.kind = ''; start.value = ''; end.value = ''; dateSel.value = ''; showCustom(); reload(); } } }, 'Clear all') : null] : null);
  }

  function bucketChip(t) {
    if (!t.bucket) return withTip(h('span.muted.small', '—'), null, [{ value: 'Not counted', name: 'this account only counts toward net worth' }]);
    const linked = t.other_account_name && !t.flow;
    const c = h('span.chip' + (t.needs_review ? '.warn' : ''), t.needs_review ? 'Check' : BUCKET_LABEL[t.bucket]);
    withTip(c, t.needs_review ? 'Transfer to check' : BUCKET_LABEL[t.bucket], [
      { value: BUCKET_HINT[t.bucket], name: '' }, ...(t.flow ? [{ value: 'Set by you', name: '' }] : []), ...(linked ? [{ value: t.other_account_name, name: 'matched with' }] : [])]);
    return h('div', c, linked ? h('div.small.muted', '↔ ' + t.other_account_name) : null);
  }

  async function reload(more = false) {
    f.q = q.value.trim(); f.account_id = acctSel.value; f.category_id = catSel.value; f.area_id = areaSel.value; f.start = start.value; f.end = end.value;
    if (!more) { f.offset = 0; selected.clear(); lastClicked = -1; cursor = -1; }
    drawChips();
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v !== null));
    const d = await api.get('/transactions?' + qs);
    rows = more ? rows.concat(d.rows) : d.rows;
    total = d.total;
    sums = { net: d.sum, in: d.sum_in, out: d.sum_out };
    draw();
  }

  // After categorizing a row, offer to remember it for that merchant.
  function offerRule(t, cid) {
    const cat = cats.find((c) => c.id === cid);
    const pattern = suggestPattern(t.description);
    if (!pattern || !cat) return;
    toast(`Also put future “${pattern}” in ${cat.name}?`, { kind: 'info', timeout: 8000, action: { label: 'Make a rule', onClick: async () => {
      const r = await attempt(() => api.post('/rules', { pattern, category_id: cid, apply_existing: true }));
      toast(`Rule saved${r.applied ? `; ${r.applied} more transaction${r.applied === 1 ? '' : 's'} categorized` : ''}. Edit rules in Settings.`);
      refreshStatus(); reload();
    } } });
  }

  // After tagging a row to a property, offer to tag future ones from that merchant too.
  function offerAreaRule(t, v) {
    const tag = readArea(v);
    const a = areaList.find((x) => x.id === tag.area_id || x.lines.some((l) => l.id === tag.area_line_id));
    const pattern = suggestPattern(t.description);
    if (!a || !pattern || pattern.length < 3) { toast('Saved'); return; }
    toast(`Saved. Also tag future “${pattern}” to ${a.name}?`, { kind: 'info', timeout: 8000, action: { label: 'Make a rule', onClick: async () => {
      await attempt(() => api.post('/area-rules', { pattern, area_id: a.id, area_line_id: tag.area_line_id, apply_existing: false }));
      toast(`Rule saved. Change rules on the Properties page.`);
    } } });
  }

  function catSelect(t) {
    const s = select(categoryOptions(cats), t.category_id ?? '', { class: 'select inline' + (t.category_id ? '' : ' unset'), 'aria-label': `Category for ${t.description || 'this transaction'}` });
    s.addEventListener('change', async () => {
      const cid = s.value ? Number(s.value) : null;
      await attempt(() => api.patch(`/transactions/${t.id}`, { category_id: cid }));
      t.category_id = cid;
      s.classList.toggle('unset', !cid);
      flashSaved(s);
      if (cid) offerRule(t, cid);
      refreshStatus();
      loadReview();
    });
    return s;
  }

  // ---- the selection bar sticks to the bottom of the window while rows are selected
  function drawBulk() {
    if (!selected.size) { bulkBar.replaceChildren(); return; }
    const s = select(categoryOptions(cats, { none: 'Set category…' }), '', { class: 'select sm', 'aria-label': 'Category for the selected rows' });
    let areaBulk = null;
    const fs = select([{ value: '', label: 'Counts as…' }, { value: 'auto', label: 'Automatic' }, ...Object.entries(BUCKET_LABEL).map(([value, label]) => ({ value, label }))], '', { class: 'select sm', 'aria-label': 'Counts as, for the selected rows' });
    const bar = h('div.bulk-bar', { role: 'region', 'aria-label': 'Selected transactions' },
      h('strong', `${selected.size} selected`), s,
      h('button.btn.sm', { on: { click: (e) => busy(e.currentTarget, async () => {
        if (!s.value) { toast('Pick a category first', 'error'); return; }
        await attempt(() => api.post('/transactions/bulk', { ids: [...selected], category_id: Number(s.value) }), `Updated ${selected.size}`);
        refreshStatus(); reload(); loadReview();
      }) } }, 'Apply'),
      fs,
      h('button.btn.sm', { on: { click: (e) => busy(e.currentTarget, async () => {
        if (!fs.value) { toast('Pick what they count as first', 'error'); return; }
        await attempt(() => api.post('/transactions/bulk', { ids: [...selected], action: 'flow', flow: fs.value === 'auto' ? null : fs.value }), `Updated ${selected.size}`);
        reload(); loadReview();
      }) } }, 'Apply'),
      areaList.length ? [areaBulk = select(areaOptions(areaList, 'Tag property…').concat([{ value: 'clear', label: 'Remove the property tag' }]), '', { class: 'select sm', 'aria-label': 'Property for the selected rows' }),
        h('button.btn.sm', { on: { click: (e) => busy(e.currentTarget, async () => {
          if (!areaBulk.value) { toast('Pick a property first', 'error'); return; }
          await attempt(() => api.post('/transactions/bulk', { ids: [...selected], action: 'area', ...readArea(areaBulk.value === 'clear' ? '' : areaBulk.value) }), `Updated ${selected.size}`);
          reload();
        }) } }, 'Apply')] : null,
      h('span.spacer'),
      h('button.btn.sm.danger', { on: { click: async () => {
        if (!(await confirmBox('Delete transactions?', `Delete ${selected.size} transaction(s)? Re-importing the statement brings them back.`))) return;
        await attempt(() => api.post('/transactions/bulk', { ids: [...selected], action: 'delete' }), 'Deleted');
        refreshStatus(); reload();
      } } }, icon('trash'), 'Delete'),
      h('button.btn.sm.ghost', { on: { click: () => { selected.clear(); draw(); } } }, 'Clear selection'));
    clear(bulkBar, bar);
  }

  function setSelected(i, on) {
    const t = rows[i];
    if (on) selected.add(t.id); else selected.delete(t.id);
  }

  function draw() {
    drawBulk();
    if (sums && total) {
      clear(summary, h('span', h('strong', `${total.toLocaleString('en-US')} transaction${total === 1 ? '' : 's'}`)),
        sums.in !== undefined ? [h('span.sep', '·'), h('span', 'in ', h('span.pos', fmt.money0(sums.in))), h('span.sep', '·'), h('span', 'out ', fmt.money0(sums.out)),
          h('span.sep', '·'), h('span', 'net ', h('strong', fmt.signed(sums.net)))] : [h('span.sep', '·'), h('span', 'total ', fmt.money(sums.net))]);
    } else summary.replaceChildren();
    if (!rows.length) {
      const filtered = chipsBox.childElementCount > 0;
      clear(tableBox, accts.length
        ? empty({ icon: 'filter', title: filtered ? 'No transactions match' : 'No transactions yet', text: filtered ? 'Try fewer filters.' : 'Import a statement or sync your banks.',
          action: filtered ? h('button.btn.sm', { on: { click: () => { q.value = ''; acctSel.value = ''; catSel.value = ''; areaSel.value = ''; f.kind = ''; start.value = ''; end.value = ''; dateSel.value = ''; showCustom(); reload(); } } }, 'Clear filters') : null })
        : empty({ icon: 'bank', title: 'No accounts yet', text: 'Import a statement or connect SimpleFIN to get started.' }));
      footer.replaceChildren();
      return;
    }
    const all = h('input', { type: 'checkbox', 'aria-label': 'Select all' });
    all.addEventListener('change', () => { rows.forEach((t, i) => setSelected(i, all.checked)); draw(); });
    all.checked = rows.every((t) => selected.has(t.id));
    const tbody = h('tbody');
    // Rows grouped under a header per day, with that day's net.
    const byDay = new Map();
    rows.forEach((t, i) => { if (!byDay.has(t.date)) byDay.set(t.date, []); byDay.get(t.date).push([t, i]); });
    for (const [day, list] of byDay) {
      const net = list.reduce((s, [t]) => s + t.amount, 0);
      tbody.appendChild(h('tr.day-row', h('td', { colspan: 7 }, h('div.day-head',
        h('span', fmt.date(day, { weekday: 'long', month: 'short', day: 'numeric', year: day.slice(0, 4) === todayISO().slice(0, 4) ? undefined : 'numeric' })),
        h('span.muted.num', fmt.signed(net))))));
      for (const [t, i] of list) {
        const cb = h('input', { type: 'checkbox', checked: selected.has(t.id), 'aria-label': `Select ${t.description || 'transaction'}` });
        cb.addEventListener('click', (e) => {
          // Shift-click selects everything between this row and the last one clicked.
          if (e.shiftKey && lastClicked >= 0) {
            const [a, b] = [Math.min(lastClicked, i), Math.max(lastClicked, i)];
            for (let k = a; k <= b; k++) setSelected(k, cb.checked);
            draw();
          } else { setSelected(i, cb.checked); drawBulk(); }
          lastClicked = i;
        });
        const tr = h('tr.tx' + (selected.has(t.id) ? '.sel' : '') + (i === cursor ? '.kb' : ''), { dataset: { i: String(i) } },
          h('td.cb', cb),
          h('td.desc', h('div.desc-main', t.description || '(no description)', t.pending ? h('span.chip', { style: { marginLeft: '6px' } }, 'pending') : null),
            t.notes ? h('div.small.muted', t.notes) : null,
            t.area ? h('div.small.ink2.tx-area', h('span', { style: { display: 'inline-block', width: '7px', height: '7px', borderRadius: '50%', marginRight: '6px', background: `var(--s${t.area_color || 1})` } }),
              t.area_line ? `${t.area} · ${t.area_line}` : t.area) : null,
            h('div.small.muted.tx-meta', `${fmt.date(t.date, { month: 'short', day: 'numeric' })} · ${t.account}`)),
          h('td.small.ink2.acct', t.account),
          h('td.cat', catSelect(t)),
          h('td.flow', bucketChip(t)),
          h('td.num.amt' + (t.amount > 0 ? '.pos' : ''), fmt.money(t.amount)),
          h('td.act', iconBtn('edit', `Edit ${t.description || 'transaction'}`, () => editTx(t))));
        const extra = bankDetails(t, true);
        if (extra.length) withTip(tr.querySelector('.desc-main'), t.description, extra.map(([k, v]) => ({ name: k, value: v })));
        // On a narrow window a row is a list item: tapping it opens the editor.
        tr.addEventListener('click', (e) => { if (narrow() && !e.target.closest('input, select, button, a')) editTx(t); });
        tbody.appendChild(tr);
      }
    }
    clear(tableBox, h('div.table-wrap', h('table.t.tx-table',
      h('thead', h('tr', h('th.cb', all), h('th', 'Description'), h('th.acct', 'Account'), h('th', 'Category'), h('th.flow', 'Counts as'), h('th.num', 'Amount'), h('th.act'))),
      tbody)));
    clear(footer, h('span', rows.length < total ? `Showing ${rows.length} of ${total.toLocaleString('en-US')}` : `All ${total.toLocaleString('en-US')} shown`), h('span.spacer'),
      rows.length < total ? h('button.btn.sm', { on: { click: (e) => busy(e.currentTarget, () => { f.offset = rows.length; return reload(true); }) } }, 'Load more') : null);
  }

  async function txForm(t = {}) {
    const acct = select(accts.map((a) => ({ value: a.id, label: a.name })), t.account_id ?? (accts[0] && accts[0].id));
    const date = h('input.input', { type: 'date', value: t.date || todayISO() });
    const desc = input({ value: t.description || '' });
    const amt = numInput(t.amount ?? '', { placeholder: '-45.20 for spending', kind: 'money' });
    const cat = select(categoryOptions(cats), t.category_id ?? '');
    const notes = input({ value: t.notes || '' });
    const area = areaList.length ? select(areaOptions(areaList), areaValue(t)) : null;
    const auto = t.id && t.bucket && !t.flow ? `Automatic (${BUCKET_LABEL[t.bucket].toLowerCase()})` : 'Automatic';
    const flow = select([{ value: '', label: auto }, ...Object.entries(BUCKET_LABEL).map(([value, label]) => ({ value, label }))], t.flow || '');
    const flowHint = h('span.muted.small');
    const hint = () => { const b = flow.value || t.bucket; flowHint.textContent = b ? BUCKET_HINT[b] + '.' : 'Automatic decides from the accounts involved and the category.'; };
    flow.addEventListener('change', hint); hint();
    if (t.id) acct.disabled = true;
    const details = bankDetails(t);
    const bank = details.length ? h('div.callout', { style: { gridColumn: '1 / -1', margin: 0 } },
      h('div.small.ink2', { style: { marginBottom: '4px' } }, 'From the bank'),
      h('dl.kv', details.flatMap(([k, v]) => [h('dt', k), h('dd', v)]))) : null;
    const body = h('div.form-grid', bank, field('Account', acct), field('Date', date), field('Description', desc),
      field('Amount', amt, 'Negative = money out'), field('Category', cat),
      h('label.field', 'Counts as', flow, t.other_account_name ? h('span.muted.small', `Matched with ${t.other_account_name}`) : null, flowHint),
      field('Notes', notes), area ? field('Property', area, 'For the Properties page; it doesn’t change the category') : null);
    return { body, area: () => (area ? area.value : areaValue(t)), read: () => ({ ...(area ? readArea(area.value) : {}), account_id: Number(acct.value), date: date.value, description: desc.value, amount: parseNum(amt.value), category_id: cat.value ? Number(cat.value) : null, notes: notes.value, flow: flow.value || null }) };
  }

  async function addTx() {
    if (!accts.length) { toast('Add an account first.', 'error'); return; }
    const fm = await txForm();
    await modal('Add transaction', fm.body, { actions: [{ label: 'Cancel' }, { label: 'Add', primary: true, onClick: async () => {
      try { await api.post('/transactions', fm.read()); toast('Added'); reload(); refreshStatus(); return true; } catch (e) { toast(e.message, 'error'); return false; }
    } }] });
  }

  async function editTx(t) {
    const fm = await txForm(t);
    await modal('Edit transaction', fm.body, { actions: [
      { label: 'Delete', danger: true, onClick: async () => {
        if (!(await confirmBox('Delete this transaction?', t.description))) return false;
        await attempt(() => api.del(`/transactions/${t.id}`), 'Deleted'); reload(); refreshStatus(); return true;
      } },
      { label: 'Cancel' },
      { label: 'Save', primary: true, onClick: async () => {
        const v = fm.read();
        delete v.account_id;
        const newArea = fm.area(), tagged = newArea && newArea !== areaValue(t);
        try { await api.patch(`/transactions/${t.id}`, v); } catch (e) { toast(e.message, 'error'); return false; }
        if (tagged) offerAreaRule(t, newArea); else toast('Saved');
        reload(); refreshStatus(); return true;
      } },
    ] });
  }

  // ---- keyboard triage: j/k move, x selects, e edits, c opens the category
  const onKey = (e) => {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (e.ctrlKey || e.metaKey || e.altKey || dialogOpen() || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || !rows.length) return;
    const k = e.key;
    if (k !== 'j' && k !== 'k' && k !== 'x' && k !== 'e' && k !== 'c') return;
    if (k === 'j' || k === 'k') {
      cursor = Math.max(0, Math.min(rows.length - 1, cursor + (k === 'j' ? 1 : -1)));
      tableBox.querySelectorAll('tr.tx.kb').forEach((r) => r.classList.remove('kb'));
      const tr = tableBox.querySelector(`tr.tx[data-i="${cursor}"]`);
      if (tr) { tr.classList.add('kb'); tr.scrollIntoView({ block: 'nearest' }); }
    } else if (cursor >= 0) {
      const t = rows[cursor];
      const tr = tableBox.querySelector(`tr.tx[data-i="${cursor}"]`);
      if (k === 'x') { setSelected(cursor, !selected.has(t.id)); draw(); }
      else if (k === 'e') editTx(t);
      else if (k === 'c' && tr) tr.querySelector('td.cat select').focus();
    } else return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);

  invalidate();
  await Promise.all([reload(), loadReview()]);
  // "Add a transaction" from the command palette arrives as ?add=1: open the form once, then drop the flag.
  if (params.add === '1') {
    history.replaceState(null, '', location.href.replace(/([?&])add=1&?/, '$1').replace(/[?&]$/, ''));
    setTimeout(addTx);
  }
}
