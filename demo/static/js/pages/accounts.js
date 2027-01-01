import { api, meta, invalidate } from '../api.js';
import { h, add, clear, fmt, card, empty, pageHead, icon, select, input, numInput, field, modal, toast, attempt, confirmBox, parseNum, todayISO, tile, iconBtn, undoToast, adorn } from '../ui.js';
import { lineChart, sparkline, miniTrend } from '../charts.js';
import { netWorthCard, nwRange, rangeStart, RANGE_LABEL } from '../networth.js';
import { groupAccounts, totalOver, changeOver } from '../sections.js';
import { go } from '../app.js';

const SOURCE = { simplefin: ['Synced', 'accent', 'sync'], import: ['Statements', '', 'upload'], manual: ['Manual', '', 'edit'] };
const STALE_DAYS = 45;
const FOLD_KEY = 'ft-acct-closed'; // sections folded up, on this PC
const recall = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) || fallback; } catch { return fallback; } };
const RANGE_WORDS = { '6m': 'in the last 6 months', '1y': 'in the last year', all: 'since the first balance' };
const allDebts = (accts) => accts.length > 0 && accts.every((a) => a.is_liability);
// "+$1,200", or for a section of debts "owe $1,200 less", so paying one down doesn't read like a plus sign on a bill.
const changeText = (v, accts) => (!allDebts(accts) ? fmt.signed(v) : Math.round(v) === 0 ? 'no change' : `owe ${fmt.money0(Math.abs(v))} ${v > 0 ? 'less' : 'more'}`);
const changeTitle = (c, accts, range) => `Change ${RANGE_WORDS[range]}${c.added ? `, each account counted from its first balance (${c.added} started later)` : ''}`;
// What each kind of hand-kept account does elsewhere in the app, shown under Type in the account form.
const TYPE_HINTS = {
  retirement: 'Counts in the Retirement plan’s starting balances. Roth accounts: put “Roth” in the name, or type the Roth part below when an account holds both.',
  investment: 'Counts as taxable savings in the Retirement plan.',
  education: 'A college fund (529). Counts in net worth only; one account per child, with the child as Owner.',
  insurance: 'A whole-life policy’s cash value (not the death benefit). Counts in net worth.',
  hsa: 'Counts in net worth.',
};

export async function render(root, params) {
  const m = await meta();
  const showArchived = params.archived === '1';
  const [accts, props, hist, sections] = await Promise.all([api.get('/accounts' + (showArchived ? '?all=1' : '')),
    api.get('/areas?lite=1').then((r) => r.areas).catch(() => []), // properties (areas.py)
    api.get('/accounts/history?months=60').catch(() => null), api.get('/account-sections').catch(() => null)]);
  // null: the app hasn't restarted into this version yet
  const canMove = !!sections?.order, customs = sections?.custom || [];
  let order = sections?.order || null; // every section's key, top to bottom
  const typeOpts = m.account_types.map((t) => ({ value: t.id, label: t.label }));

  add(root, pageHead('Accounts', 'Balances come from SimpleFIN, imported statements, or what you enter.',
    h('label.check', h('input', { type: 'checkbox', checked: showArchived, on: { change: (e) => go('/accounts' + (e.target.checked ? '?archived=1' : '')) } }), 'Show archived'),
    canMove && accts.length ? h('button.btn', { on: { click: () => newSection() } }, icon('layers'), 'New section') : null,
    h('button.btn.primary', { on: { click: () => accountForm() } }, icon('plus'), 'Add account')));

  if (!accts.length) {
    add(root, card(null, {}, empty({ icon: 'bank', title: 'No accounts yet', text: 'Add one by hand, import a statement, or connect SimpleFIN in Settings.',
      action: h('button.btn.sm.primary', { on: { click: () => accountForm() } }, icon('plus'), 'Add account') })));
    return;
  }

  // ---- Assets, debts and net worth (only accounts counted in net worth)
  const counted = accts.filter((a) => a.include_net_worth && !a.archived && a.balance !== null);
  const assets = counted.filter((a) => !a.is_liability).reduce((s, a) => s + a.balance, 0);
  const debts = counted.filter((a) => a.is_liability).reduce((s, a) => s + a.balance, 0);
  add(root, h('div.grid.cols-3',
    tile({ label: 'Assets', value: fmt.money0(assets), num: assets, format: fmt.money0, sub: `${counted.filter((a) => !a.is_liability).length} accounts` }),
    tile({ label: 'Debts', value: fmt.money0(Math.abs(debts)), num: Math.abs(debts), format: fmt.money0, sub: 'Cards, loans and the mortgage' }),
    tile({ label: 'Net worth', value: fmt.money0(assets + debts), num: assets + debts, format: fmt.money0, sub: 'Assets minus debts' })));

  // ---- Net worth over time. The range picked here is also what the small charts in the table show.
  const inNet = accts.filter((a) => a.include_net_worth && !a.archived);
  if (hist) {
    add(root, netWorthCard(totalOver(hist, inNet).filter((p) => p.y !== 0).map((p) => ({ date: p.date, net: p.y })), {
      height: 240, onRange: () => drawTable(),
      note: (range) => {
        const c = changeOver(hist, inNet, rangeStart(range));
        if (!c) return null;
        return [h('strong.num', fmt.signed(c.change)), ` ${RANGE_WORDS[range]}`,
          c.added ? `, not counting the opening balance of ${c.added === 1 ? 'an account' : `${c.added} accounts`} added along the way (the line steps there).` : '.'];
      },
    }));
  }

  // ---- The accounts, by section. A section folds up from its heading; an account moves by dragging its row.
  const table = h('table.t.acct-table');
  let dragging = null; // the account being dragged
  let dragSec = null; // ...or the section, by its heading
  const closed = new Set(recall(FOLD_KEY, []));
  if (params.id) { const a = accts.find((x) => String(x.id) === params.id); if (a) closed.delete(a.section || a.type); }
  const picked = new Set(); // account ids ticked for editing together
  let lastPick = null; // for Shift-click
  const bulkBar = h('div.bulk-bar-slot');
  drawTable();
  add(root, card(null, {}, h('div.table-wrap', table),
    h('p.small.muted', { style: { marginTop: '12px' } },
      'Drag an account to another section to list it there, or drag a section by its heading to move it. Sections only change where it’s listed: what an account counts toward depends on its type. '
      + 'Debts (cards, loans, mortgage) show as negative. To change several accounts at once, tick them.')), bulkBar);

  // Arriving from Overview with ?id=: point at that account.
  if (params.id) {
    setTimeout(() => {
      const tr = table.querySelector(`tr[data-id="${CSS.escape(params.id)}"]`);
      if (tr) { tr.scrollIntoView({ block: 'center' }); tr.classList.add('flash'); tr.focus({ preventScroll: true }); }
    });
  }

  function drawTable() {
    const range = nwRange(), from = rangeStart(range);
    clear(table, h('thead', h('tr', h('th', h('div.pick-head', pickBox('all', 'Select every account', () => accts), 'Account')), h('th', 'Source'), h('th', 'Flags'), h('th', 'Updated'), h('th', RANGE_LABEL[range]), h('th.num', 'Balance'), h('th'))),
      groupAccounts(accts, customs, order).map((g, i, all) => sectionBody(g, from, range, all.map((x) => x.key), i)));
    showPicked();
  }

  // ---- Ticking accounts, and changing the ticked ones together
  function pickBox(id, label, list) {
    const box = h('input.acct-pick', { type: 'checkbox', 'aria-label': label, dataset: { noprint: '', pick: String(id) },
      on: { click: (e) => {
        let ids = list().map((a) => a.id);
        const shown = [...table.querySelectorAll('tr.acct-row:not(.hidden)')].map((tr) => Number(tr.dataset.id));
        if (e.shiftKey && typeof id === 'number' && shown.includes(lastPick)) {
          const [i, j] = [shown.indexOf(lastPick), shown.indexOf(id)].sort((x, y) => x - y);
          ids = shown.slice(i, j + 1);
        }
        if (typeof id === 'number') lastPick = id;
        for (const x of ids) if (box.checked) picked.add(x); else picked.delete(x);
        showPicked();
      } } });
    box.accountsOf = list;
    return box;
  }
  function showPicked() {
    for (const box of table.querySelectorAll('.acct-pick')) {
      const ids = box.accountsOf().map((a) => a.id), n = ids.filter((id) => picked.has(id)).length;
      box.checked = n > 0 && n === ids.length;
      box.indeterminate = n > 0 && n < ids.length;
      box.disabled = !ids.length;
    }
    for (const tr of table.querySelectorAll('tr.acct-row')) tr.classList.toggle('sel', picked.has(Number(tr.dataset.id)));
    if (!picked.size) { clear(bulkBar); return; }
    clear(bulkBar, h('div.bulk-bar', { role: 'region', 'aria-label': 'Selected accounts' },
      h('strong', `${picked.size} selected`),
      h('button.btn.sm.primary', { on: { click: () => bulkForm() } }, icon('edit'), 'Edit them'),
      h('button.btn.sm.ghost', { on: { click: () => { picked.clear(); showPicked(); } } }, 'Clear selection')));
  }

  // Every field starts at "Leave as it is"; only what's changed is sent.
  async function bulkForm() {
    const chosen = accts.filter((a) => picked.has(a.id));
    const KEEP = { value: '', label: 'Leave as it is' };
    const yesNo = () => select([KEEP, { value: '1', label: 'Yes' }, { value: '0', label: 'No' }], '');
    const type = select([KEEP, ...typeOpts], '');
    const where = !canMove ? null : select([KEEP, { value: '-', label: 'Its type’s section' },
      ...(customs.length ? [{ group: 'Your sections', options: customs.map((s) => ({ value: s.id, label: s.name })) }] : []),
      { group: 'Built in', options: typeOpts }], '');
    const inst = input({ placeholder: 'Leave as it is' });
    const owner = input({ placeholder: 'Leave as it is' });
    const nw = yesNo(), ef = yesNo(), arch = yesNo();
    const cf = select([KEEP, { value: 'auto', label: 'Automatic (by type)' }, { value: '1', label: 'Yes' }, { value: '0', label: 'No' }], '');
    const prop = props.length ? select([KEEP, { value: 'none', label: 'None' }, ...props.filter((p) => !p.archived).map((p) => ({ value: p.id, label: p.name }))], '') : null;
    const typeHint = h('span.muted.small');
    type.addEventListener('change', () => { typeHint.textContent = TYPE_HINTS[type.value] || ''; });
    const body = h('div.stack',
      h('p.small.ink2', { style: { margin: 0 } }, chosen.map((a) => a.name).join(', ')),
      h('div.form-grid', h('label.field', 'Type', type, typeHint), where ? field('Section on this page', where) : null,
        field('Institution', inst), field('Owner', owner), field('Counts toward spending & income', cf),
        field('Include in net worth', nw), field('Part of emergency fund', ef), field('Archived (hidden)', arch), prop ? field('Property', prop) : null));
    const done = await modal(`Edit ${chosen.length} account${chosen.length === 1 ? '' : 's'}`, body, { actions: [{ label: 'Cancel', value: null },
      { label: 'Apply to all', primary: true, enter: true, onClick: async () => {
        const set = {};
        if (type.value) set.type = type.value;
        if (where?.value) set.section = where.value === '-' ? null : where.value;
        if (inst.value.trim()) set.institution = inst.value.trim();
        if (owner.value.trim()) set.owner = owner.value.trim();
        if (nw.value) set.include_net_worth = nw.value === '1';
        if (ef.value) set.emergency_fund = ef.value === '1';
        if (arch.value) set.archived = arch.value === '1';
        if (cf.value) set.in_cashflow = cf.value === 'auto' ? null : cf.value === '1';
        if (prop?.value) set.area_id = prop.value === 'none' ? null : Number(prop.value);
        if (!Object.keys(set).length) { toast('Change at least one thing', 'error'); return false; }
        try { return await api.post('/accounts/bulk', { ids: chosen.map((a) => a.id), set }); } catch (e) { toast(e.message, 'error'); return false; }
      } }] });
    if (!done) return;
    toast(`Updated ${done.count} account${done.count === 1 ? '' : 's'}. Recent changes can put them back.`);
    invalidate(); go('/accounts' + (showArchived ? '?archived=1' : ''));
  }

  // `keys` = the sections on the page, `at` = this one's place among them.
  function sectionBody(g, from, range, keys, at) {
    const live = g.accts.filter((a) => !a.archived);
    const total = live.reduce((s, a) => s + (a.balance || 0), 0);
    const over = hist && live.length ? totalOver(hist, live, from) : [];
    const chg = over.length > 1 ? changeOver(hist, live, from) : null;
    const isOpen = !closed.has(g.key);
    const rows = g.accts.length ? g.accts.map((a) => accountRow(a, g, from))
      : [h('tr.empty-section', h('td.muted.small', { colspan: 7 }, 'Nothing here yet. Drag an account here, or pick this section when you edit an account.'))];
    const toggle = h('button.btn.icon.sm.ghost.fold', { type: 'button', on: { click: (e) => { e.stopPropagation(); fold(); } } }, icon('chevron-down'));
    const show = (on) => {
      rows.forEach((r) => r.classList.toggle('hidden', !on)); // .hidden (not removed) so Copy and Print still get every row
      toggle.setAttribute('aria-expanded', String(on));
      toggle.setAttribute('aria-label', `${on ? 'Fold up' : 'Show'} ${g.label}`);
      body.classList.toggle('folded', !on);
    };
    const fold = () => {
      if (closed.has(g.key)) closed.delete(g.key); else closed.add(g.key);
      try { localStorage.setItem(FOLD_KEY, JSON.stringify([...closed])); } catch { /* storage unavailable */ }
      show(!closed.has(g.key));
    };
    const step = (name, label, to, before) => {
      const b = iconBtn(name, `${label} ${g.label}`, async () => {
        await moveSection(g.key, before);
        const same = table.querySelector(`[data-section="${g.key}"] [data-step="${name}"]`); // the table was redrawn: keep the focus here
        (same && !same.disabled ? same : table.querySelector(`[data-section="${g.key}"] .fold`))?.focus();
      });
      b.disabled = to < 0 || to >= keys.length;
      b.dataset.step = name;
      return b;
    };
    const head = h('tr.group-row.clickable', { draggable: canMove ? 'true' : null, on: { click: (e) => { if (!e.target.closest('button, input')) fold(); },
      dragstart: (e) => { if (e.target === head) startSectionDrag(e, g, head); }, dragend: endDrag } },
      h('td', { colspan: 3 }, h('div.group-head', pickBox(g.key, `Select every account in ${g.label}`, () => g.accts), toggle, h('span', g.label), h('span.group-count', String(g.accts.length)),
        canMove && keys.length > 1 ? h('span.group-move', step('chevron-up', 'Move up', at - 1, keys[at - 1]), step('chevron-down', 'Move down', at + 1, keys[at + 2] || null)) : null)),
      h('td', { colspan: 2 }, chg ? h('div.group-trend',
        h('span.num.group-change', { title: changeTitle(chg, live, range) }, changeText(chg.change, live)),
        miniTrend(over.map((p) => ({ ...p, note: p.first.length ? `Now includes ${p.first.join(', ')}` : null })), { label: g.label })) : null),
      h('td.num', live.length ? fmt.money0(total) : '—'),
      h('td.row-actions', g.custom ? [iconBtn('edit', `Rename ${g.label}`, () => renameSection(g)), iconBtn('trash', `Remove the section ${g.label}`, () => removeSection(g))] : null));
    const body = h('tbody.acct-section', { dataset: { section: g.key } }, head, rows);
    show(isOpen);
    // Drop an account anywhere on the section, folded up or not. A section goes above or below it, whichever half it's over.
    const takes = () => dragging && (dragging.section || dragging.type) !== g.key;
    const gap = (e) => { // the section it would land above (null = the bottom), or undefined when it wouldn't move
      if (!dragSec || dragSec === g.key) return undefined;
      const r = body.getBoundingClientRect(), i = e.clientY < r.top + r.height / 2 ? at : at + 1;
      return i === keys.indexOf(dragSec) || i === keys.indexOf(dragSec) + 1 ? undefined : { before: keys[i] || null, below: i > at };
    };
    const clearGap = () => body.classList.remove('gap-above', 'gap-below');
    body.addEventListener('dragover', (e) => {
      if (!dragSec) return;
      const t = gap(e);
      clearGap();
      if (!t) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      body.classList.add(t.below ? 'gap-below' : 'gap-above');
    });
    body.addEventListener('dragleave', (e) => { if (!body.contains(e.relatedTarget)) clearGap(); });
    body.addEventListener('drop', (e) => {
      const t = gap(e);
      if (!t) return;
      e.preventDefault();
      const key = dragSec, i = keys.indexOf(key), label = groupAccounts(accts, customs, order)[i].label;
      endDrag();
      moveSection(key, t.before).then(() => undoToast(`Moved ${label}.`, () => moveSection(key, keys[i + 1] || null)));
    });
    body.addEventListener('dragover', (e) => { if (!takes()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; body.classList.add('drop-on'); });
    body.addEventListener('dragleave', (e) => { if (!body.contains(e.relatedTarget)) body.classList.remove('drop-on'); });
    body.addEventListener('drop', (e) => { if (!takes()) return; e.preventDefault(); const a = dragging; endDrag(); moveTo(a, g.key); });
    return body;
  }

  function accountRow(a, g, from) {
    const [srcLabel, srcCls, srcIcon] = SOURCE[a.source] || [a.source, '', 'edit'];
    const stale = !a.estimated && a.balance_date && (Date.now() - new Date(a.balance_date + 'T12:00:00')) / 864e5 > STALE_DAYS;
    const vals = hist && hist.accounts[a.id] ? hist.accounts[a.id].filter((v, i) => v !== null && (!from || hist.dates[i] >= from)) : [];
    const under = [a.institution, g.key !== a.type ? a.type_label : null].filter(Boolean).join(' · ');
    // The whole row opens the account (history chart, recorded balances, edit); the buttons show on hover or focus.
    const tr = h('tr.clickable.acct-row' + (a.archived ? '.dim' : ''), {
      dataset: { id: String(a.id) }, tabindex: 0, draggable: canMove ? 'true' : null, 'aria-label': `${a.name}: ${a.balance === null ? 'no balance' : fmt.money0(a.balance)}. Open details`,
      on: { click: (e) => { if (!e.target.closest('button, a, input')) detail(a); }, keydown: (e) => { if (e.key === 'Enter' && e.target === tr) detail(a); },
        dragstart: (e) => { if (e.target === tr) startDrag(e, a, tr); }, dragend: endDrag },
    },
    h('td', h('div.acct-cell', pickBox(a.id, `Select ${a.name}`, () => [a]), h('div', h('span.acct-name', a.name),
      a.owner ? h('span.muted.small', ' · ' + a.owner) : null,
      under ? h('div.small.muted', under) : null))),
    h('td', h('span.chip' + (srcCls ? '.' + srcCls : ''), icon(srcIcon), srcLabel)),
    h('td', h('div.row.tight',
      a.override_since ? h('span.chip.warn', { title: `Using the balance you typed in. It clears by itself when SimpleFIN sends a newer one.` }, icon('edit'), 'Manual override') : null,
      a.sf_stalled ? h('span.chip.warn', { title: `SimpleFIN’s last balance for this account is from ${fmt.date(a.sf_date)}.` }, icon('alert'), 'Not updating') : null,
      a.emergency_fund ? h('span.chip.good', 'Emergency fund') : null,
      a.area_id && props.some((p) => p.id === a.area_id) ? h('a.chip', { href: `#/properties?a=${a.area_id}`, title: 'Belongs to this property' }, icon('flag'), props.find((p) => p.id === a.area_id).name) : null,
      !a.include_net_worth ? h('span.chip', 'Not in net worth') : null,
      a.type === 'retirement' && a.roth_pct !== null && a.roth_pct !== undefined ? h('span.chip', { title: 'The Retirement plan counts this share of the balance as Roth and the rest as pre-tax.' }, `${fmt.pct(a.roth_pct / 100)} Roth`) : null,
      a.cashflow ? h('span.chip', 'Cash flow') : null)),
    h('td.small' + (stale ? '' : '.muted'), a.estimated ? h('a', { href: '#/housing' }, 'estimated · Housing')
      : a.balance_date ? (stale ? h('span.chip.warn', { title: 'As of ' + fmt.date(a.balance_date) }, fmt.ago(a.balance_date)) : h('span', { title: 'As of ' + fmt.date(a.balance_date) }, fmt.ago(a.balance_date))) : 'no balance yet'),
    h('td.spark-cell', vals.length > 1 ? sparkline(vals, 'var(--s1)', 20) : null),
    h('td.num.bal', a.balance === null ? '—' : fmt.money0(a.balance)),
    h('td.row-actions',
      a.override_since ? iconBtn('undo', `Revert ${a.name} to SimpleFIN`, () => revert(a)) : null,
      iconBtn('wallet', a.source === 'simplefin' ? `Override the balance of ${a.name}` : `Update the balance of ${a.name}`, () => balanceForm(a)),
      iconBtn('edit', `Edit ${a.name}`, () => accountForm(a))));
    return tr;
  }

  // ---- Moving accounts between sections
  // While a row is dragged, a bar at the bottom of the window takes it to a new section, or back to its own type's
  // section when that one isn't on the page.
  function startDrag(e, a, tr) {
    dragging = a;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', a.name);
    setTimeout(() => { // Chrome cancels a drag whose page changes inside dragstart
      if (dragging !== a) return;
      tr.classList.add('drag-row');
      const spot = (iconName, label, onDrop) => {
        const el = h('div.drop-spot', { on: {
          dragover: (ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'move'; el.classList.add('drop-on'); },
          dragleave: () => el.classList.remove('drop-on'),
          drop: (ev) => { ev.preventDefault(); endDrag(); onDrop(); } } }, icon(iconName), label);
        return el;
      };
      const homeShown = (a.section || a.type) === a.type || accts.some((x) => (x.section || x.type) === a.type);
      document.body.appendChild(h('div.section-drop', spot('plus', 'Drop here for a new section', () => newSection(a)),
        homeShown ? null : spot('undo', `Back to ${a.type_label}`, () => moveTo(a, a.type))));
    });
  }
  function startSectionDrag(e, g, head) {
    dragSec = g.key;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', g.label);
    setTimeout(() => { if (dragSec === g.key) head.parentElement.classList.add('drag-row'); });
  }
  async function moveSection(key, before) {
    order = (await attempt(() => api.post(`/account-sections/${key}/move`, { before }))).order;
    invalidate(); drawTable();
  }
  function endDrag() {
    dragging = dragSec = null;
    document.querySelectorAll('.section-drop').forEach((x) => x.remove());
    table.querySelectorAll('.drop-on, .drag-row, .gap-above, .gap-below').forEach((x) => x.classList.remove('drop-on', 'drag-row', 'gap-above', 'gap-below'));
  }

  async function moveTo(a, key, { quiet = false } = {}) {
    const was = a.section || a.type;
    await attempt(() => api.patch(`/accounts/${a.id}`, { section: key }));
    a.section = key;
    a.section_label = customs.find((s) => s.id === key)?.name || typeOpts.find((t) => t.value === key)?.label || a.type_label;
    invalidate(); drawTable();
    if (quiet) return;
    const other = key !== a.type && typeOpts.some((t) => t.value === key); // e.g. a checking account under Savings
    undoToast(`${a.name} is listed under ${a.section_label} now.${other ? ` It still counts as ${a.type_label}; Edit account changes that.` : ''}`, () => moveTo(a, was, { quiet: true }));
  }

  // The name dialog stays open (with the reason) when the name can't be used.
  async function askName(title, value, label, save) {
    const name = input({ value, maxlength: 60, placeholder: 'e.g. Kids, Cabin, Daily money' });
    return modal(title, h('div.stack', field('Name', name)), { actions: [{ label: 'Cancel', value: null },
      { label, primary: true, enter: true, onClick: async () => { try { return await save(name.value); } catch (e) { toast(e.message, 'error'); return false; } } }] });
  }
  async function newSection(a = null) {
    const s = await askName('New section', '', a ? `Add and move ${a.name}` : 'Add section', (name) => api.post('/account-sections', { name }));
    if (!s) return;
    customs.push(s);
    order = [s.id, ...order]; // a new one starts on top
    if (a) { await moveTo(a, s.id, { quiet: true }); toast(`${a.name} is listed under ${s.name} now.`); } else { drawTable(); toast(`Added ${s.name}. Drag accounts into it.`); }
    table.querySelector(`[data-section="${s.id}"]`)?.scrollIntoView({ block: 'nearest' });
  }
  async function renameSection(g) {
    const s = await askName('Rename section', g.label, 'Save', (name) => api.patch(`/account-sections/${g.key}`, { name }));
    if (!s) return;
    customs.find((x) => x.id === s.id).name = s.name;
    for (const a of accts) if (a.section === s.id) a.section_label = s.name;
    invalidate(); drawTable();
  }
  async function removeSection(g) {
    const gone = await attempt(() => api.del(`/account-sections/${g.key}`));
    invalidate(); go('/accounts' + (showArchived ? '?archived=1' : ''));
    undoToast(`Removed ${g.label}.${g.accts.length ? ' Its accounts are back under their types.' : ''}`, async () => {
      await attempt(() => api.post('/account-sections', gone), 'Put back');
      invalidate(); go('/accounts' + (showArchived ? '?archived=1' : ''));
    });
  }

  // On a SimpleFIN account a typed-in balance is a manual override: it's used until SimpleFIN sends a newer
  // balance (then it clears by itself), and Revert drops it at once.
  async function balanceForm(a) {
    const synced = a.source === 'simplefin';
    const date = h('input.input', { type: 'date', value: todayISO(), min: synced && a.sf_date ? a.sf_date : null });
    const bal = numInput(a.balance !== null ? Math.abs(a.balance) : '', { placeholder: '0.00', kind: 'money' });
    const note = !synced ? null : h('p.small.ink2', { style: { gridColumn: '1 / -1', margin: 0 } }, a.override_since
      ? 'This account already uses a balance you typed in. A new one replaces it from that date on.'
      : `${a.sf_date ? `SimpleFIN’s last balance for this account is from ${fmt.date(a.sf_date)}. ` : ''}The balance you enter is used instead until SimpleFIN sends a newer one, then your override clears by itself. You can revert to SimpleFIN any time.`);
    const ok = await modal(`${synced ? 'Override balance' : 'Update balance'} · ${a.name}`, h('div.form-grid',
      note, field('As of', date), field(a.is_liability ? 'Amount owed' : 'Balance', bal)),
    { actions: [{ label: 'Cancel', value: false }, { label: synced && !a.override_since ? 'Override' : 'Save', primary: true, value: true, enter: true }] });
    if (!ok) return;
    const v = parseNum(bal.value);
    if (v === null) { toast('Enter a number', 'error'); return; }
    const r = await attempt(() => api.post(`/accounts/${a.id}/balances`, { date: date.value, balance: v }));
    if (r.override_started) {
      toast(`${a.name} now uses your balance until SimpleFIN updates again.`, { kind: 'info', timeout: 8000,
        action: { label: 'Undo', onClick: async () => { await attempt(() => api.del(`/accounts/${a.id}/override`), 'Back to SimpleFIN'); invalidate(); go('/accounts'); } } });
    } else toast('Balance saved');
    invalidate(); go('/accounts');
  }

  async function revert(a) {
    if (!(await confirmBox(`Revert ${a.name} to SimpleFIN?`, 'The balances you typed in for this account are removed and SimpleFIN’s numbers are used again.', 'Revert'))) return;
    await attempt(() => api.del(`/accounts/${a.id}/override`), 'Back to SimpleFIN');
    invalidate(); go('/accounts');
  }

  async function accountForm(a = null) {
    const name = input({ value: a ? a.name : '' });
    const inst = input({ value: a ? a.institution || '' : '', placeholder: 'Your bank, card company or 401(k) provider' });
    const type = select(typeOpts, a ? a.type : 'checking');
    const owner = input({ value: a ? a.owner || '' : '', placeholder: 'A name, Joint, or a child' });
    const where = !canMove ? null : select([{ value: '', label: 'Its type’s section' }, ...(customs.length ? [{ group: 'Your sections', options: customs.map((s) => ({ value: s.id, label: s.name })) }] : []),
      { group: 'Built in', options: typeOpts }], a && a.section && a.section !== a.type ? a.section : '');
    const typeHint = h('span.muted.small');
    const showHint = () => { typeHint.textContent = TYPE_HINTS[type.value] || ''; };
    type.addEventListener('change', showHint);
    showHint();
    const bal = numInput('', { placeholder: 'optional', kind: 'money' });
    const ef = h('input', { type: 'checkbox', checked: a ? !!a.emergency_fund : false });
    const nw = h('input', { type: 'checkbox', checked: a ? !!a.include_net_worth : true });
    const cfSel = select([{ value: 'auto', label: 'Automatic (by type)' }, { value: '1', label: 'Yes' }, { value: '0', label: 'No' }],
      a && a.in_cashflow !== null && a.in_cashflow !== undefined ? String(a.in_cashflow) : 'auto');
    const arch = h('input', { type: 'checkbox', checked: a ? !!a.archived : false });
    const notes = input({ value: a ? a.notes || '' : '' });
    const prop = props.length ? select([{ value: '', label: 'None' }, ...props.filter((p) => !p.archived || p.id === a?.area_id).map((p) => ({ value: p.id, label: p.name }))], a?.area_id ?? '') : null;
    const propHint = h('span.muted.small');
    const showProp = () => { if (prop) propHint.textContent = ['checking', 'cash', 'credit_card'].includes(type.value)
      ? 'Its new transactions are tagged to the property as they sync. Only for an account used just for that place.'
      : 'Its balance shows on the property (value, loan, equity).'; };
    if (prop) { type.addEventListener('change', showProp); showProp(); }
    // A retirement account that holds both kinds (a 401(k) with Roth contributions and a pre-tax match): type the Roth
    // dollars from the statement; the share is what's kept, so it stays about right as the balance moves.
    const hasBal = !!a && a.balance !== null && a.balance > 0;
    const rothWas = hasBal && a.roth_pct !== null && a.roth_pct !== undefined ? Math.round(a.balance * a.roth_pct / 100) : null;
    const roth = numInput(rothWas ?? '', { placeholder: 'by the name', kind: 'money' });
    const rothHint = h('span.muted.small');
    const rothField = h('label.field', 'Roth part of the balance', adorn(roth, '$'), rothHint);
    const showRoth = () => {
      rothField.style.display = hasBal && type.value === 'retirement' ? '' : 'none';
      const v = parseNum(roth.value);
      rothHint.textContent = !hasBal ? '' : v === null ? `Of ${fmt.money0(a.balance)}. Blank = all Roth if “Roth” is in the name, else all pre-tax`
        : v > a.balance ? `That’s more than the ${fmt.money0(a.balance)} balance`
          : `${fmt.pct(v / a.balance)} Roth, ${fmt.pct(1 - v / a.balance)} pre-tax of ${fmt.money0(a.balance)}. Kept as a share, so it follows the balance`;
    };
    roth.addEventListener('input', showRoth);
    type.addEventListener('change', showRoth);
    showRoth();
    const body = h('div.stack',
      h('div.form-grid', field('Name', name), field('Institution', inst), h('label.field', 'Type', type, typeHint), field('Owner', owner),
        a ? null : field('Current balance', bal, 'For loans and cards, enter the amount owed'),
        field('Counts toward spending & income', cfSel), field('Notes', notes), rothField,
        prop ? h('label.field', 'Property', prop, propHint) : null,
        where ? field('Section on this page', where, 'Only where it’s listed; Type decides what it counts toward') : null),
      h('div.row', h('label.check', ef, 'Part of emergency fund'), h('label.check', nw, 'Include in net worth'), a ? h('label.check', arch, 'Archived (hidden)') : null));
    const actions = [{ label: 'Cancel', value: false }, { label: a ? 'Save' : 'Add account', primary: true, value: true }];
    if (a) actions.unshift({ label: 'Delete', danger: true, value: 'delete' });
    const res = await modal(a ? 'Edit account' : 'Add account', body, { actions });
    if (res === 'delete') {
      if (!(await confirmBox('Delete account?', `This permanently removes “${a.name}” and its ${a.tx_count} transaction(s) and balance history. Archive it instead to keep history.`))) return;
      await attempt(() => api.del(`/accounts/${a.id}`), 'Account deleted');
      invalidate(); go('/accounts'); return;
    }
    if (!res) return;
    const payload = { name: name.value.trim(), institution: inst.value.trim() || null, type: type.value, owner: owner.value.trim() || null,
      emergency_fund: ef.checked, include_net_worth: nw.checked, notes: notes.value || null,
      in_cashflow: cfSel.value === 'auto' ? null : cfSel.value === '1' };
    if (where) payload.section = where.value || null;
    if (prop) payload.area_id = prop.value ? Number(prop.value) : null;
    if (!payload.name) { toast('Name is required', 'error'); return; }
    if (a && hasBal) {
      const v = parseNum(roth.value);
      if (v !== null && v > a.balance) { toast('The Roth part can’t be more than the balance', 'error'); return; }
      if (v !== rothWas) payload.roth_pct = v === null ? null : Math.round(v / a.balance * 1e6) / 1e4; // untouched = keep the exact share
    }
    if (a) {
      payload.archived = arch.checked;
      await attempt(() => api.patch(`/accounts/${a.id}`, payload), (r) => (r.kept_roth ? 'Saved. It still counts as all Roth in the Retirement plan; change that under Roth part of the balance.' : 'Saved'));
    } else {
      const v = parseNum(bal.value);
      if (v !== null) payload.balance = v;
      await attempt(() => api.post('/accounts', payload), 'Account added');
    }
    invalidate(); go('/accounts');
  }

  async function detail(a) {
    const d = await api.get(`/accounts/${a.id}/balances?months=60`);
    const chart = h('div');
    const snaps = h('table.t.compact', h('thead', h('tr', h('th', 'Date'), h('th', 'Source'), h('th.num', 'Balance'), h('th'))),
      h('tbody', d.snapshots.slice(0, 50).map((s) => h('tr', h('td', fmt.date(s.date)), h('td.small.muted', s.source === 'override' ? 'manual override' : s.source || ''), h('td.num', fmt.money(s.balance)),
        h('td', iconBtn('x', `Delete the balance from ${fmt.date(s.date)}`, async (e) => {
          const row = e.currentTarget.closest('tr'), body = row.parentElement, next = row.nextSibling;
          const r = await attempt(() => api.del(`/balances/${s.id}`));
          if (!r) return;
          row.remove();
          undoToast(`Removed the ${fmt.money(s.balance)} balance from ${fmt.date(s.date)}.`, async () => {
            await attempt(() => api.post('/balances/restore', r.removed), 'Put back');
            if (body.isConnected) body.insertBefore(row, next && next.parentElement === body ? next : null);
          });
        }))))));
    const status = a.override_since
      ? h('div.callout.warn', h('b', 'Manual override. '), `Since ${fmt.date(a.override_since.slice(0, 10))} this account uses the balance you typed in, because SimpleFIN wasn’t updating it. `
        + 'It clears by itself as soon as SimpleFIN sends a newer balance (for example after you reconnect the bank at SimpleFIN).')
      : a.sf_stalled
        ? h('div.callout.warn', h('b', 'Not updating. '), `SimpleFIN’s last balance for this account is from ${fmt.date(a.sf_date)}. Reconnect the bank at SimpleFIN, or use Override balance to type it in for now.`)
        : null;
    const body = h('div.stack', status,
      h('div.row', h('div.big-num', a.balance === null ? '—' : fmt.money0(a.balance)), h('span.muted.small', a.balance_date ? `as of ${fmt.date(a.balance_date)}` : '')),
      d.history.length > 1 ? chart : h('p.muted', 'Not enough balance history for a chart yet.'),
      h('div', h('h3', { style: { marginBottom: '6px' } }, 'Recorded balances'), d.snapshots.length ? h('div.table-wrap', { style: { maxHeight: '260px', overflowY: 'auto' } }, snaps) : h('p.muted.small', 'None yet.')),
      h('div.row', h('a', { href: `#/transactions?account_id=${a.id}` }, `View ${a.tx_count} transaction(s)`, ' ›')));
    if (d.history.length > 1) {
      requestAnimationFrame(() => lineChart(chart, {
        series: [{ name: a.name, color: 'var(--s1)', area: true, points: d.history.map((p) => ({ x: new Date(p.date + 'T12:00:00'), y: p.balance })) }],
        height: 220, endLabel: a.name, titleFormat: (x) => fmt.date(x.toISOString().slice(0, 10), { month: 'long', year: 'numeric' }),
      }));
    }
    const actions = [{ label: a.source === 'simplefin' ? 'Override balance' : 'Update balance', value: 'balance' }, { label: 'Edit account', value: 'edit' }, { label: 'Close', primary: true, enter: true }];
    if (a.override_since) actions.unshift({ label: 'Revert to SimpleFIN', value: 'revert' });
    const r = await modal(a.name, body, { wide: true, actions });
    if (r === 'revert') { revert(a); return; }
    if (r === 'balance') { balanceForm(a); return; }
    if (r === 'edit') { accountForm(a); return; }
    go('/accounts');
  }
}
