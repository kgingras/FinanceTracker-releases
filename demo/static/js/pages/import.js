import { api, accounts as loadAccounts, categories, meta, invalidate } from '../api.js';
import { h, add, clear, fmt, card, empty, pageHead, icon, select, input, numInput, field, toast, attempt, confirmBox, categoryOptions, parseNum, todayISO, busy, limitRows } from '../ui.js';
import { refreshStatus, go } from '../app.js';

export async function render(root) {
  const [m, cats] = await Promise.all([meta(), categories(true)]);
  let accts = await loadAccounts(true);
  const queue = [];
  const work = h('div.stack');
  const history = h('div');

  const fileInput = h('input', { type: 'file', accept: '.csv,.tsv,.ofx,.qfx,.qbo,.pdf,.txt', multiple: true, hidden: true });
  const drop = h('div.dropzone', { tabindex: 0, role: 'button', 'aria-label': 'Choose statement files' },
    h('div.drop-icon', icon('upload')),
    h('div.drop-title', 'Drop statements here or click to choose'),
    h('div.row.tight.drop-formats', h('span.chip', 'CSV'), h('span.chip', 'OFX / QFX / QBO'), h('span.chip', 'PDF')),
    h('div.small.drop-privacy', icon('shield'), 'Read on this PC; a copy is kept in the app’s data\\statements folder.'));
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener('change', () => { enqueue([...fileInput.files]); fileInput.value = ''; });

  // Drag a file anywhere on the page: a full-window "Drop to import" shows while it's over the window.
  const overlay = h('div.drop-overlay', { 'aria-hidden': 'true' }, h('div.drop-overlay-box', icon('upload'), 'Drop to import'));
  let depth = 0;
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  const off = () => { depth = 0; overlay.remove(); drop.classList.remove('over'); };
  const handlers = {
    dragenter: (e) => { if (!alive() || !hasFiles(e)) return; e.preventDefault(); depth += 1; if (!overlay.isConnected) document.body.appendChild(overlay); drop.classList.add('over'); },
    dragover: (e) => { if (!alive() || !hasFiles(e)) return; e.preventDefault(); },
    dragleave: () => { if (!alive()) return; depth = Math.max(0, depth - 1); if (!depth) off(); },
    drop: (e) => { if (!alive() || !hasFiles(e)) return; e.preventDefault(); off(); enqueue([...e.dataTransfer.files]); },
  };
  // The listeners remove themselves once this page is gone.
  function alive() {
    if (root.isConnected) return true;
    for (const [k, fn] of Object.entries(handlers)) document.removeEventListener(k, fn);
    off();
    return false;
  }
  for (const [k, fn] of Object.entries(handlers)) document.addEventListener(k, fn);

  // Choose file → Review rows → Done
  const steps = h('ol.steps', { 'aria-label': 'Import steps' });
  function setStep(n) {
    clear(steps, ['Choose a file', 'Review the rows', 'Done'].map((label, i) => h('li' + (i === n ? '.on' : i < n ? '.past' : ''), { 'aria-current': i === n ? 'step' : null },
      h('span.step-num', i < n ? icon('check') : String(i + 1)), label)));
  }
  setStep(0);

  add(root, pageHead('Import statements', 'Bring in history the bank sync can’t reach (older than your bank shares with SimpleFIN, or institutions SimpleFIN doesn’t support).'),
    steps, drop, fileInput,
    h('details.help', h('summary', 'Where to download statements'),
      h('ul', h('li', h('b', 'Chase: '), 'Account → Download account activity → choose CSV (or QFX/Quicken). Up to 2 years of history.'),
        h('li', h('b', 'Marcus: '), 'Documents → Statements → download the PDF for each month. Transactions and the ending balance get read from it.'),
        h('li', h('b', '401(k) / Northwestern Mutual: '), 'Download the quarterly or annual statement PDF. You can import only the ending balance, which is all net worth needs.'),
        h('li', 'Re-importing the same file is safe: rows already imported are skipped.'))),
    work, history);

  async function enqueue(files) {
    for (const file of files) queue.push({ file, section: 0 });
    if (!work.childElementCount) next();
  }
  async function next() {
    const item = queue.shift();
    if (!item) { clear(work); setStep(0); return; }
    setStep(1);
    const { file: f, section } = item;
    const form = new FormData();
    form.append('file', f);
    form.append('options', JSON.stringify({ section }));
    clear(work, card(null, {}, h('div.muted', `Reading ${f.name}…`)));
    try {
      const parsed = await api.upload('/import/parse', form);
      // A download of several accounts (OFX) is reviewed one account at a time.
      if (parsed.sections && !section) queue.unshift(...parsed.sections.slice(1).map((_, i) => ({ file: f, section: i + 1 })));
      preview(parsed);
    } catch (e) {
      toast(e.message, 'error');
      next();
    }
  }

  function preview(p) {
    const opts = { mapping: p.mapping || null, flip: false, account_id: p.account_id || '' };
    const hint = p.account_hint || {};
    const acctSel = select([{ value: '', label: 'Choose account…' }, ...accts.map((a) => ({ value: a.id, label: a.name })), { value: 'new', label: '+ New account…' }],
      p.account_id || (accts.length ? '' : 'new'));
    const newName = input({ value: hint.name || p.filename.replace(/\.[^.]+$/, ''), style: { minWidth: '200px' } });
    const newInst = input({ value: hint.institution || '' });
    const newType = select(m.account_types.map((t) => ({ value: t.id, label: t.label })), hint.type || 'checking');
    const newBox = h('div.form-grid', field('New account name', newName), field('Institution', newInst), field('Type', newType));
    const toggleNew = () => newBox.classList.toggle('hidden', acctSel.value !== 'new');
    toggleNew();
    acctSel.addEventListener('change', async () => {
      toggleNew();
      if (acctSel.value && acctSel.value !== 'new') { opts.account_id = Number(acctSel.value); await reparse(); }
    });

    async function reparse() {
      try {
        const np = await api.post('/import/parse', { token: p.token, mapping: opts.mapping, flip: opts.flip, account_id: opts.account_id || null, section: p.section || 0 });
        np.account_id = opts.account_id || np.account_id;
        Object.assign(p, np);
        drawRows();
      } catch (e) { toast(e.message, 'error'); }
    }

    // CSV column mapping
    let mapBox = null;
    if (p.kind === 'csv' && p.columns) {
      const colOpts = [{ value: '', label: '—' }, ...p.columns.map((c, i) => ({ value: i, label: c || `Column ${i + 1}` }))];
      const sel = {};
      for (const k of ['date', 'description', 'amount', 'debit', 'credit', 'balance', 'category']) {
        sel[k] = select(colOpts, p.mapping && p.mapping[k] !== undefined ? p.mapping[k] : '', { class: 'select sm' });
      }
      mapBox = h('details.help', { open: !p.rows.length },
        h('summary', 'Column mapping'),
        h('div.form-grid', { style: { marginTop: '8px' } },
          field('Date', sel.date), field('Description', sel.description), field('Amount (signed)', sel.amount),
          field('or Debit / withdrawal', sel.debit), field('and Credit / deposit', sel.credit), field('Running balance', sel.balance), field('Bank category', sel.category)),
        h('button.btn.sm', { style: { marginTop: '8px' }, on: { click: () => {
          opts.mapping = Object.fromEntries(Object.entries(sel).filter(([, s]) => s.value !== '').map(([k, s]) => [k, Number(s.value)]));
          reparse();
        } } }, 'Re-read with these columns'));
    }

    const notes = h('div.stack');
    const rowsBox = h('div');
    const balBox = h('div');
    const summary = h('span.muted.small');
    const chosen = new Map();

    function drawRows() {
      chosen.clear();
      const rows = p.rows;
      rows.forEach((r, i) => chosen.set(i, !p.balance_only && r.dup !== 'exact' && r.dup !== 'possible'));
      const tbody = h('tbody');
      rows.forEach((r, i) => {
        const cb = h('input', { type: 'checkbox', checked: chosen.get(i), 'aria-label': 'Import this row' });
        cb.addEventListener('change', () => { chosen.set(i, cb.checked); updSummary(); });
        const cat = select(categoryOptions(cats), r.category_id ?? '', { class: 'select inline', 'aria-label': 'Category' });
        cat.addEventListener('change', () => { r.category_id = cat.value ? Number(cat.value) : null; });
        tbody.append(h('tr' + (r.dup === 'exact' ? '.dim' : ''),
          h('td', cb),
          h('td.small', { style: { whiteSpace: 'nowrap' } }, fmt.date(r.date)),
          h('td.desc', { title: r.description }, r.description,
            r.dup === 'exact' ? h('span.chip', { style: { marginLeft: '6px' } }, 'already imported') : null,
            r.dup === 'possible' ? h('span.chip.warn', { style: { marginLeft: '6px' }, title: 'Matches: ' + (r.dup_of || '') }, 'possible duplicate') : null),
          h('td', cat),
          h('td.num' + (r.amount > 0 ? '.pos' : ''), fmt.money(r.amount))));
      });
      const all = h('input', { type: 'checkbox', 'aria-label': 'Select all' });
      all.addEventListener('change', () => { tbody.querySelectorAll('input[type=checkbox]').forEach((c, i) => { c.checked = all.checked; chosen.set(i, all.checked); }); updSummary(); });
      clear(rowsBox, rows.length ? [h('div.table-wrap', h('table.t',
        h('thead', h('tr', h('th', all), h('th', 'Date'), h('th', 'Description'), h('th', 'Category'), h('th.num', 'Amount'))), tbody)), limitRows(tbody, 25)]
        : empty('No transaction rows found.' + (p.balances.length ? ' You can still record the balance below.' : '')));
      drawBalances();
      updSummary();
      // Redrawn with the rows: flipping signs can fix (or cause) a mismatch.
      const warns = p.warnings || [];
      notes.classList.toggle('hidden', !warns.length && !p.adds_up);
      clear(notes, [warns.length ? h('div.callout.warn', warns.map((w) => h('div', w))) : null,
        p.adds_up ? h('div.callout.good', 'Checked: these rows add up to the change in the statement’s own balances.') : null]);
    }
    function updSummary() {
      const n = [...chosen.values()].filter(Boolean).length;
      const ex = p.rows.filter((r) => r.dup === 'exact').length;
      summary.textContent = `${n} of ${p.rows.length} rows selected` + (ex ? ` · ${ex} already imported` : '');
    }

    let balChoice = p.balances.length ? 0 : -1;
    const customDate = h('input.input.sm', { type: 'date', value: (p.period && p.period.end) || todayISO() });
    const customBal = numInput('', { class: 'input num sm', placeholder: '0.00', style: { width: '120px' } });
    function drawBalances() {
      const opts2 = p.balances.map((b, i) => h('label.check', { style: { display: 'flex' } },
        h('input', { type: 'radio', name: 'bal', checked: balChoice === i, on: { change: () => { balChoice = i; } } }),
        h('span', h('b', fmt.money(b.balance)), ` on ${fmt.date(b.date)} `, b.credit ? '(the card owes you) ' : null, h('span.muted.small', `“${b.label}”`))));
      clear(balBox, h('h3', { style: { margin: '14px 0 6px' } }, 'Statement balance'),
        h('div.stack', { style: { gap: '6px' } }, ...opts2,
          h('label.check', h('input', { type: 'radio', name: 'bal', checked: balChoice === -2, on: { change: () => { balChoice = -2; } } }), 'Enter it:', customDate, customBal),
          h('label.check', h('input', { type: 'radio', name: 'bal', checked: balChoice === -1, on: { change: () => { balChoice = -1; } } }), h('span.muted', 'Don’t record a balance'))),
        h('div.small.muted', { style: { marginTop: '4px' } }, 'A balance anchors net worth and lets the app rebuild past balances from transactions.'));
    }

    async function commit() {
      const isNew = acctSel.value === 'new';
      if (!isNew && !acctSel.value) { toast('Choose which account this statement belongs to.', 'error'); return; }
      const rows = p.rows.filter((_, i) => chosen.get(i)).map((r) => ({ date: r.date, amount: r.amount, description: r.description, category_id: r.category_id, external_id: r.external_id }));
      let balance = null;
      if (balChoice >= 0) balance = p.balances[balChoice];
      else if (balChoice === -2) {
        const v = parseNum(customBal.value);
        if (v === null) { toast('Enter the balance amount, or choose “Don’t record a balance”.', 'error'); return; }
        balance = { date: customDate.value, balance: v };
      }
      if (!rows.length && !balance) { toast('Nothing selected to import.', 'error'); return; }
      const payload = { token: p.token, kind: p.kind, rows, balance };
      if (isNew) payload.new_account = { name: newName.value.trim(), institution: newInst.value.trim(), type: newType.value };
      else payload.account_id = Number(acctSel.value);
      const r = await attempt(() => api.post('/import/commit', payload));
      const msg = `Imported ${r.added} transaction${r.added === 1 ? '' : 's'}` + (r.skipped ? `, skipped ${r.skipped} duplicate${r.skipped === 1 ? '' : 's'}` : '') + (balance ? ' and the balance.' : '.')
        + (r.matched ? ` Matched ${r.matched} transfer(s) with your other accounts.` : '');
      invalidate();
      accts = await loadAccounts(true);
      refreshStatus();
      loadHistory();
      if (queue.length) { toast(msg); next(); return; }
      // Done: say what happened, with a way to see the rows and to import another file.
      const acctName = (accts.find((a) => a.id === r.account_id) || {}).name || 'the account';
      const dates = rows.map((x) => x.date).filter(Boolean).sort();
      const see = `/transactions?account_id=${r.account_id}` + (dates.length ? `&start=${dates[0]}&end=${dates[dates.length - 1]}` : '');
      setStep(2);
      clear(work, card(null, {}, empty({ icon: 'check', tone: 'good', title: `Imported ${r.added} transaction${r.added === 1 ? '' : 's'} into ${acctName}`,
        text: (r.skipped ? `Skipped ${r.skipped} duplicate${r.skipped === 1 ? '' : 's'}. ` : '') + (balance ? 'The statement balance is recorded. ' : '') + (r.matched ? `Matched ${r.matched} transfer(s).` : ''),
        action: h('div.row.tight', { style: { justifyContent: 'center', marginTop: '10px' } },
          r.added ? h('button.btn.sm.primary', { on: { click: () => go(see) } }, 'See them', icon('chevron-right')) : null,
          h('button.btn.sm', { on: { click: () => { clear(work); setStep(0); fileInput.click(); } } }, icon('upload'), 'Import another')) })));
    }

    clear(work, card(`Review: ${p.filename}`, {
      sub: [p.kind.toUpperCase(), p.period && p.period.end ? `${p.period.start ? fmt.date(p.period.start) + ' – ' : 'through '}${fmt.date(p.period.end)}` : null, p.sections ? `account ${p.section + 1} of ${p.sections.length} in this file: ${p.sections[p.section].name}` : null, queue.length ? `${queue.length} more to review` : null].filter(Boolean).join(' · '),
      actions: [h('button.btn.sm', { on: { click: () => { opts.flip = !opts.flip; reparse(); } }, title: 'Use when charges show as deposits' }, 'Flip signs'),
        h('button.btn.sm.ghost', { on: { click: next } }, p.sections ? 'Skip account' : 'Skip file')],
    },
    h('div.stack',
      notes,
      h('div.row', field('Account', acctSel), hint.last4 ? h('span.chip', `Statement account …${hint.last4}`) : null),
      newBox, mapBox, rowsBox, balBox,
      h('div.row', summary, h('span.spacer'), h('button.btn.primary', { on: { click: (e) => busy(e.currentTarget, commit) } }, icon('upload'), 'Import')))));
    drawRows();
  }

  async function loadHistory() {
    const imps = await api.get('/imports');
    clear(history, !imps.length ? card('Recent imports', {}, empty({ icon: 'receipt', title: 'Nothing imported yet', text: 'Files you import show up here, and you can undo an import.' }))
      : card('Recent imports', {}, h('div.table-wrap', h('table.t',
      h('thead', h('tr', h('th', 'When'), h('th', 'File'), h('th', 'Account'), h('th.num', 'Rows'), h('th'))),
      h('tbody', imps.map((i) => h('tr', h('td.small.muted', fmt.date(i.created_at.slice(0, 10))), h('td.desc', i.filename), h('td', i.account || '—'), h('td.num', i.rows),
        h('td', { style: { textAlign: 'right' } }, i.rows ? h('button.btn.sm.ghost', { on: { click: async () => {
          if (!(await confirmBox('Undo import?', `Remove the ${i.rows} transaction(s) added from ${i.filename}? Edits you made to them are lost.`, 'Undo import'))) return;
          const r = await attempt(() => api.del(`/imports/${i.id}`));
          toast(`Removed ${r.removed} transaction(s)`); refreshStatus(); loadHistory();
        } } }, 'Undo') : null))))))));
  }
  loadHistory();
}
