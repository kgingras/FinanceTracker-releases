import { api, meta, invalidate } from '../api.js';
import { h, add, fmt, card, empty, pageHead, icon, select, input, numInput, field, modal, toast, attempt, confirmBox, parseNum, todayISO, tile, iconBtn, undoToast, adorn } from '../ui.js';
import { lineChart, sparkline } from '../charts.js';
import { go } from '../app.js';

const SOURCE = { simplefin: ['Synced', 'accent', 'sync'], import: ['Statements', '', 'upload'], manual: ['Manual', '', 'edit'] };
const STALE_DAYS = 45;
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
  const [accts, props] = await Promise.all([api.get('/accounts' + (showArchived ? '?all=1' : '')),
    api.get('/areas?lite=1').then((r) => r.areas).catch(() => [])]); // properties (areas.py)
  const typeOpts = m.account_types.map((t) => ({ value: t.id, label: t.label }));

  add(root, pageHead('Accounts', 'Balances come from SimpleFIN, imported statements, or what you enter.',
    h('label.check', h('input', { type: 'checkbox', checked: showArchived, on: { change: (e) => go('/accounts' + (e.target.checked ? '?archived=1' : '')) } }), 'Show archived'),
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
    tile({ label: 'Net worth', value: fmt.money0(assets + debts), num: assets + debts, format: fmt.money0, href: '/', sub: 'See the chart on Overview' })));

  const groups = new Map();
  for (const a of accts) { if (!groups.has(a.type_label)) groups.set(a.type_label, []); groups.get(a.type_label).push(a); }
  const tbody = h('tbody');
  const sparkCells = new Map();
  for (const [label, list] of groups) {
    const total = list.reduce((s, a) => s + (a.balance || 0), 0);
    tbody.appendChild(h('tr.group-row', h('td', { colspan: 5 }, label), h('td.num', fmt.money0(total)), h('td')));
    for (const a of list) {
      const [srcLabel, srcCls, srcIcon] = SOURCE[a.source] || [a.source, '', 'edit'];
      const stale = !a.estimated && a.balance_date && (Date.now() - new Date(a.balance_date + 'T12:00:00')) / 864e5 > STALE_DAYS;
      const spark = h('td.spark-cell');
      sparkCells.set(a.id, spark);
      // The whole row opens the account (history chart, recorded balances, edit); the buttons show on hover or focus.
      const tr = h('tr.clickable.acct-row' + (a.archived ? '.dim' : ''), {
        dataset: { id: String(a.id) }, tabindex: 0, 'aria-label': `${a.name}: ${a.balance === null ? 'no balance' : fmt.money0(a.balance)}. Open details`,
        on: { click: (e) => { if (!e.target.closest('button, a, input')) detail(a); }, keydown: (e) => { if (e.key === 'Enter' && e.target === tr) detail(a); } },
      },
      h('td', h('span.acct-name', a.name),
        a.owner ? h('span.muted.small', ' · ' + a.owner) : null,
        a.institution ? h('div.small.muted', a.institution) : null),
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
      spark,
      h('td.num.bal', a.balance === null ? '—' : fmt.money0(a.balance)),
      h('td.row-actions',
        a.override_since ? iconBtn('undo', `Revert ${a.name} to SimpleFIN`, () => revert(a)) : null,
        iconBtn('wallet', a.source === 'simplefin' ? `Override the balance of ${a.name}` : `Update the balance of ${a.name}`, () => balanceForm(a)),
        iconBtn('edit', `Edit ${a.name}`, () => accountForm(a))));
      tbody.appendChild(tr);
    }
  }
  add(root, card(null, {}, h('div.table-wrap', h('table.t.acct-table',
    h('thead', h('tr', h('th', 'Account'), h('th', 'Source'), h('th', 'Flags'), h('th', 'Updated'), h('th', 'Last year'), h('th.num', 'Balance'), h('th'))), tbody))),
  h('p.small.muted', { style: { marginTop: '12px' } },
    'Debts (cards, loans, mortgage) show as negative. Cash-flow accounts feed the spending and income numbers; investment and retirement accounts only count toward net worth.'));

  // Arriving from Overview with ?id=: point at that account.
  if (params.id) {
    setTimeout(() => {
      const tr = tbody.querySelector(`tr[data-id="${CSS.escape(params.id)}"]`);
      if (tr) { tr.scrollIntoView({ block: 'center' }); tr.classList.add('flash'); tr.focus({ preventScroll: true }); }
    });
  }

  // Sparklines of each balance over the last year, filled in once the table is on screen.
  Promise.all(accts.map((a) => api.get(`/accounts/${a.id}/balances?months=12`).then((r) => [a, r]).catch(() => null))).then((all) => {
    for (const x of all) {
      if (!x) continue;
      const [a, r] = x;
      const vals = (r.history || []).map((p) => p.balance);
      const cell = sparkCells.get(a.id);
      if (cell && vals.length > 1) cell.appendChild(sparkline(vals, 'var(--s1)', 20));
    }
  });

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
        prop ? h('label.field', 'Property', prop, propHint) : null),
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
    if (prop) payload.area_id = prop.value ? Number(prop.value) : null;
    if (!payload.name) { toast('Name is required', 'error'); return; }
    if (a && hasBal) {
      const v = parseNum(roth.value);
      if (v !== null && v > a.balance) { toast('The Roth part can’t be more than the balance', 'error'); return; }
      if (v !== rothWas) payload.roth_pct = v === null ? null : Math.round(v / a.balance * 1e6) / 1e4; // untouched = keep the exact share
    }
    if (a) {
      payload.archived = arch.checked;
      await attempt(() => api.patch(`/accounts/${a.id}`, payload), 'Saved');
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
