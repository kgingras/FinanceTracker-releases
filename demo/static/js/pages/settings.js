import { api, meta, categories, invalidate } from '../api.js';
import { h, add, clear, fmt, card, pageHead, input, numInput, parseNum, field, toast, attempt, icon, select, seg, confirmBox, categoryOptions, categoryGroup, KIND_LABEL, BUCKET_LABEL, busy, iconBtn, adorn, reduceMotion, later } from '../ui.js';
import { refreshStatus, setTheme, getTheme, setMotion, getMotion, setTextSize, getTextSize, go, restartApp } from '../app.js';
import { retiredCheck } from './retired.js';
import { TEXT_SIZES } from '../textsize.js';
import { onlyHereNote, googleDriveSteps, oneDriveSteps, movingSteps, backupOptions, syncFolderIn, SIMPLEFIN_URL, SIMPLEFIN_ABOUT, GDRIVE_URL } from '../backup.js';

const SECTIONS = [['sec-banks', 'Bank sync'], ['sec-sync', 'Backup & sync'], ['sec-categories', 'Categories'], ['sec-rules', 'Rules'], ['insights', 'Alerts'], ['sec-appearance', 'Appearance'], ['sec-retired', 'Retired'], ['sec-remote', 'Use anywhere'], ['sec-backups', 'Backups'], ['sec-data', 'Your data']];

export async function render(root, params = {}) {
  const [m, sf, ins, setup] = await Promise.all([meta(), api.get('/simplefin/status'), api.get('/insights/settings'), api.get('/setup')]);
  add(root, pageHead('Settings', `Version ${m.version}`));
  const withId = (id, el) => { el.id = id; return el; };
  // These three ask the server for more, so each fills in when it's ready.
  const cats = categoriesCards();
  const sync = later(syncCard, { id: 'sec-sync', title: 'Backup & sync', height: 220 });
  const catBox = later(async () => (await cats)[0], { id: 'sec-categories', title: 'Categories', height: 300 });
  const ruleBox = later(async () => (await cats)[1], { id: 'sec-rules', title: 'Auto-categorize rules', height: 220 });
  const backups = later(backupsCard, { id: 'sec-backups', title: 'Backups & moving to a new PC', height: 220 });
  const sections = h('div.stack.settings-main',
    withId('sec-banks', simplefinCard(sf)), sync, catBox, ruleBox,
    insightsCard(ins), withId('sec-appearance', appearanceCard()),
    withId('sec-retired', card('Retired', { sub: 'For a household living off its savings' }, retiredCheck(!!setup.retired),
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'Follows savings accounts, withdrawals, what you spend against what comes in, required withdrawals, and how long the money lasts.'))), withId('sec-update', updateCard()), withId('sec-remote', remoteCard()), backups, withId('sec-data', dataCard(m)));
  // A section list: down the left on wide screens, pill tabs on top on narrow ones. Highlights the section in view.
  const jump = (id) => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' }); };
  const nav = h('nav.settings-nav', { 'aria-label': 'Settings sections' }, SECTIONS.map(([id, label]) => h('button', { type: 'button', dataset: { target: id }, on: { click: () => jump(id) } }, label)));
  add(root, h('div.settings-layout', nav, sections));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.target === e.target.id));
  }, { rootMargin: '-90px 0px -65% 0px' });
  setTimeout(() => {
    SECTIONS.forEach(([id]) => { const el = document.getElementById(id); if (el) io.observe(el); });
    // ?show=insights (the Overview's gear) and ?show=<section> jump straight there
    if (!params.show) return;
    const show = () => { const el = document.getElementById(params.show === 'insights' ? 'insights' : `sec-${params.show}`); if (el) el.scrollIntoView({ block: 'start' }); };
    show();
    // The cards above grow as they fill in: stay on it for a few seconds, or until you touch the page.
    const watch = new ResizeObserver(() => { if (nav.isConnected) show(); else stop(); });
    const touched = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const stop = () => { watch.disconnect(); clearTimeout(timer); touched.forEach((e) => window.removeEventListener(e, stop)); };
    const timer = setTimeout(stop, 8000);
    touched.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    watch.observe(nav.parentElement);
  });
}

// "● Connected · 5 accounts · last sync 2 hours ago" at the top of a section.
const statusLine = (ok, text) => h('div.status-line', h('span.status-dot', { style: { background: ok ? 'var(--good)' : 'var(--neutral-fill)' } }), h('span', text));

function insightsCard(s) {
  const pct = numInput(s.alert_pct, { style: { width: '100px' } });
  const min = numInput(s.alert_min, { kind: 'money', style: { width: '110px' } });
  const times = numInput(s.recurring_min, { kind: 'int', style: { width: '100px' } });
  const rise = numInput(s.price_rise_pct, { style: { width: '100px' } });
  const save = h('button.btn.primary', { on: { click: () => busy(save, async () => {
    const r = await attempt(() => api.put('/insights/settings', {
      alert_pct: parseNum(pct.value), alert_min: parseNum(min.value), recurring_min: parseNum(times.value), price_rise_pct: parseNum(rise.value),
    }), 'Saved');
    if (r) { pct.value = r.alert_pct; min.value = r.alert_min; times.value = r.recurring_min; rise.value = r.price_rise_pct; }
  }) } }, 'Save');
  return card('Alerts & recurring charges', { id: 'insights', sub: 'When the Overview flags a category, and what counts as recurring' }, h('div.stack',
    h('div.form-grid',
      field('Alert when a category is this much above normal', adorn(pct, null, '%'), 'Normal = its average over the 6 months before.'),
      field('…and at least this many dollars above', adorn(min, '$'), 'Keeps small categories from nagging you.'),
      field('Recurring after this many charges', adorn(times, null, 'times'), 'Same merchant, similar amount, regular schedule.'),
      field('Flag price rises over', adorn(rise, null, '%'))),
    h('div.row', save, h('span.small.muted', 'Defaults: 50%, $100, 3 charges, 5%.'))));
}

async function syncCard() {
  const s = await api.get('/sync/status?folders=1');
  const body = h('div.stack');
  if (s.enabled) {
    const r = s.remote;
    const state = s.conflict ? h('span.chip.warn', 'Needs your choice (see the notice at the top)')
      : s.remote_newer ? h('span.chip.accent', 'Newer data waiting from the other computer')
        : s.local_changes ? h('span.chip', 'Changes not saved to the folder yet')
          : h('span.chip.good', 'Up to date');
    const syncBtn = h('button.btn.primary', { on: { click: async () => {
      syncBtn.disabled = true;
      try {
        const res = await api.post('/sync/now');
        if (res.action === 'pulled') { location.reload(); return; }
        toast({ pushed: 'Saved to the sync folder.', up_to_date: 'Already up to date.', conflict: 'Both computers have changes. Choose which copy to keep.' }[res.action] || res.action);
      } catch (e) { toast(e.message, 'error'); }
      await refreshStatus(); go('/settings');
    } } }, icon('sync'), 'Sync now');
    add(body, 
      h('dl.kv',
        h('dt', 'Status'), h('dd', state),
        h('dt', 'Sync folder'), h('dd', h('code', s.folder), s.folder_ok ? null : h('span.chip.bad', { style: { marginLeft: '6px' } }, 'not found')),
        h('dt', 'This computer'), h('dd', s.machine),
        h('dt', 'Synced copy'), h('dd', r ? `saved by ${r.pushed_by} ${fmt.ago(r.pushed_at)} · version ${r.version}` : '—'),
        h('dt', 'Last saved from here'), h('dd', s.last_push_at ? fmt.ago(s.last_push_at) : 'never'),
        h('dt', 'Last loaded here'), h('dd', s.last_pull_at ? fmt.ago(s.last_pull_at) : 'never'),
        h('dt', 'Password stored in'), h('dd', s.password_store === 'keyring' ? 'Windows Credential Manager' : 'the app’s data folder (Credential Manager unavailable)')),
      s.password_store && s.password_store !== 'keyring' ? h('div.callout.warn', 'Windows Credential Manager wasn’t available, so the backup password is kept in the app’s data folder, only lightly scrambled. Anyone who can open your Windows account could read it. Turn sync off and on again after restarting Windows to try Credential Manager again.') : null,
      s.last_error ? h('div.callout.warn', s.last_error) : null,
      h('div.row', syncBtn, h('span.spacer'),
        h('button.btn.danger', { on: { click: async () => {
          if (!(await confirmBox('Turn off sync on this computer?', 'This computer stops saving to and loading from the sync folder. Nothing is deleted: your data here and the encrypted copy in the folder both stay.', 'Turn off'))) return;
          await attempt(() => api.post('/sync/disable'), 'Sync turned off'); await refreshStatus(); go('/settings');
        } } }, 'Turn off')),
      h('p.small.muted', 'Changes are saved to the folder when you click Quit app and every 5 minutes while the app is open. Your other computer loads them when it starts. Use one computer at a time: edits made on both at once can’t be combined, and the app will ask which copy to keep.'));
  } else {
    const folder = input({ value: s.folder || s.default_folder || '', style: { width: '100%' }, placeholder: 'G:\\My Drive\\FinanceTracker Sync' });
    const clouds = s.clouds || {};
    const useFolder = (base) => { folder.value = syncFolderIn(base); check(); pw.focus(); };
    const quick = h('div.row.tight', { style: { flexWrap: 'wrap' } },
      clouds.google ? h('button.btn.sm', { type: 'button', on: { click: () => useFolder(clouds.google) } }, 'Use Google Drive', h('span.small.muted', ` (${clouds.google})`)) : null,
      clouds.onedrive ? h('button.btn.sm', { type: 'button', on: { click: () => useFolder(clouds.onedrive) } }, 'Use OneDrive', h('span.small.muted', ` (${clouds.onedrive})`)) : null);
    const noCloud = !clouds.google && !clouds.onedrive ? h('div.callout', h('div', h('strong', 'No Google Drive or OneDrive folder found on this computer. '), 'To back up to Google Drive:'),
      googleDriveSteps()) : null;
    const info = h('div');
    const pw = h('input.input', { type: 'password', autocomplete: 'new-password' });
    const pw2 = h('input.input', { type: 'password', autocomplete: 'new-password' });
    const pw2Field = field('Type it again', pw2);
    const startBtn = h('button.btn.primary', 'Start syncing');
    let mode = 'create';
    const check = async () => {
      let r;
      try { r = await api.get('/sync/inspect?folder=' + encodeURIComponent(folder.value.trim())); } catch { return; }
      if (r.remote) {
        mode = 'join';
        clear(info, h('div.callout', `Found a synced copy from ${r.remote.pushed_by}, saved ${fmt.ago(r.remote.pushed_at)}. Enter its sync password to load it here. This replaces the data on this computer; the current data is backed up first.`));
        pw2Field.classList.add('hidden');
        startBtn.textContent = 'Load the synced copy';
      } else {
        mode = 'create';
        clear(info, r.parent_exists ? h('div.small.muted', r.exists ? 'This folder has no synced copy yet. This computer’s data will be saved there.' : 'This folder will be created.')
          : h('div.callout.warn', 'That location doesn’t exist on this computer. Choose a folder inside OneDrive (or another folder that syncs between your computers).'));
        pw2Field.classList.remove('hidden');
        startBtn.textContent = 'Start syncing';
      }
    };
    let t;
    folder.addEventListener('input', () => { clearTimeout(t); t = setTimeout(check, 400); });
    startBtn.addEventListener('click', async () => {
      if (mode === 'create' && pw.value !== pw2.value) { toast('The two passwords don’t match.', 'error'); return; }
      startBtn.disabled = true;
      try {
        const r = await api.post('/sync/setup', { folder: folder.value.trim(), password: pw.value, mode });
        if (r.action === 'pulled') { location.reload(); return; }
        toast('Sync is on. An encrypted copy of your data is in the sync folder.');
        await refreshStatus(); go('/settings');
      } catch (e) { toast(e.message, 'error'); startBtn.disabled = false; }
    });
    add(body, 
      h('p.ink2', { style: { margin: 0 } }, 'Backs up this app’s data off this computer, and keeps it the same on your computers if you use more than one. An encrypted copy goes into a Google Drive or OneDrive folder; they only ever see scrambled data. Moving to a new PC? Choose the same folder there and type the same password.'),
      noCloud, quick,
      field('Backup folder', folder, 'A folder inside Google Drive (My Drive) or OneDrive. It’s created if it doesn’t exist.'),
      info,
      h('div.form-grid', field('Backup password', pw, 'At least 8 characters. The same one on any other computer.'), pw2Field),
      h('div.callout.warn', 'Write the password down somewhere safe (on paper, or with a family member). Without it the backup can’t be opened by anyone, including you. This computer’s own data is unaffected.'),
      h('div.row', startBtn));
    check();
  }
  return card('Backup & sync', { sub: 'Encrypted, through Google Drive, OneDrive or any synced folder' },
    statusLine(s.enabled && !s.conflict && !s.last_error, s.enabled
      ? `On · ${s.conflict ? 'needs your choice' : s.remote_newer ? 'newer data waiting' : `synced ${fmt.ago(s.last_push_at > (s.last_pull_at || '') ? s.last_push_at : s.last_pull_at)}`}`
      : 'Off · not backed up off this computer yet'), body);
}

function simplefinCard(sf) {
  const body = h('div.stack');
  if (!sf.connected) {
    const token = h('textarea.input', { rows: 3, placeholder: 'Paste the setup token here', style: { width: '100%', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '12px' } });
    const btn = h('button.btn.primary', { on: { click: () => busy(btn, async () => {
      try {
        const r = await api.post('/simplefin/connect', { token: token.value });
        toast(r.store === 'keyring' ? 'Connected. Access key saved in Windows Credential Manager.' : 'Connected.');
        await api.post('/simplefin/sync', { full: true }).then((s) => toast(`First sync: ${s.accounts} account(s), ${s.new_transactions} transaction(s).`)).catch((e) => toast(e.message, 'error'));
        invalidate(); await refreshStatus(); go('/accounts');
      } catch (e) { toast(e.message, 'error'); }
    }) } }, 'Connect');
    add(body, 
      h('p.ink2', { style: { margin: 0 } }, 'SimpleFIN Bridge is a small paid service (about $15 a year) that reads your banks’ balances and transactions once a day and hands them to this app. It can’t move money. ',
        h('a', { href: SIMPLEFIN_ABOUT, target: '_blank', rel: 'noopener noreferrer' }, 'About SimpleFIN', icon('external'))),
      h('ol.guide-steps',
        h('li', 'Open ', h('a', { href: SIMPLEFIN_URL, target: '_blank', rel: 'noopener noreferrer' }, 'SimpleFIN Bridge', icon('external')), ' and create an account. Pay there; this app never sees your card.'),
        h('li', 'Add your banks and card companies one at a time with its search. You sign in to each bank on SimpleFIN’s page, not here. Some banks also ask you to approve it in their own app or by a text code.'),
        h('li', 'Find the page for connecting apps (look for “Apps” or “New app connection”), name the connection “Finance Tracker”, and create a ', h('strong', 'setup token'), '. It’s one long line of letters and numbers.'),
        h('li', 'Copy the whole token, paste it in the box below and click ', h('strong', 'Connect'), '. The first sync brings in about the last 90 days; after that, Get older history can go back further.')),
      h('p.small.muted', { style: { margin: 0 } }, 'Bank not on SimpleFIN? Download statements from the bank’s website (CSV, OFX/QFX or PDF) and use ', h('a', { href: '#/import' }, 'Import statements'), '. You can mix both.'),
      token, h('div.row', btn, h('span.small.muted', 'The token works once and is exchanged for a read-only access key stored in Windows Credential Manager.')));
  } else {
    const last = sf.last_result || {};
    const syncBtn = (label, full) => {
      const b = h('button.btn' + (full ? '' : '.primary'), { on: { click: () => busy(b, async () => {
        try {
          const r = await api.post('/simplefin/sync', { full });
          toast(`Synced ${r.accounts} account(s): ${r.new_transactions} new transaction(s).`);
          for (const msg of r.messages || []) toast('SimpleFIN: ' + msg, 'error');
          invalidate(); await refreshStatus(); go('/settings');
        } catch (e) { toast(e.message, 'error'); }
      }) } }, icon('sync'), label);
      return b;
    };
    add(body, 
      h('dl.kv', h('dt', 'Status'), h('dd', h('span.chip.good', 'Connected')), h('dt', 'Last sync'), h('dd', fmt.ago(sf.last_sync)),
        h('dt', 'Last result'), h('dd', sf.last_result ? `${last.accounts} accounts · ${last.new_transactions} new · ${last.updated_transactions} updated` : '—'),
        h('dt', 'Access key stored in'), h('dd', sf.store === 'keyring' ? 'Windows Credential Manager' : 'the local database (keyring unavailable)')),
      sf.store && sf.store !== 'keyring' ? h('div.callout.warn', 'Windows Credential Manager wasn’t available, so the read-only bank key is kept in the app’s database, only lightly scrambled. It’s left out of downloaded backup files. To move it into Credential Manager, Disconnect and connect again with a new setup token.') : null,
      (last.messages || []).length ? h('div.callout.warn', last.messages.map((x) => h('div', x))) : null,
      h('div.row', syncBtn('Sync now', false), syncBtn('Re-sync last 90 days', true), h('span.spacer'),
        h('button.btn.danger', { on: { click: async () => {
          if (!(await confirmBox('Disconnect SimpleFIN?', 'Synced accounts and transactions stay. To fully revoke access, also delete the app connection on the SimpleFIN Bridge site.', 'Disconnect'))) return;
          await attempt(() => api.post('/simplefin/disconnect'), 'Disconnected'); await refreshStatus(); go('/settings');
        } } }, 'Disconnect')),
      autoSyncRow(sf.auto),
      olderRow(),
      h('p.small.muted', 'SimpleFIN refreshes from your banks about once a day and keeps only as much history as each bank shares. Use Import for anything older. Syncing a few times a day at most keeps you inside its limits.'));
  }
  const last = sf.last_result || {};
  return card('Bank sync · SimpleFIN', { sub: 'Read-only: it can see balances and transactions, never move money' },
    statusLine(!!sf.connected, sf.connected ? `Connected${sf.last_result ? ` · ${last.accounts} accounts` : ''} · last sync ${fmt.ago(sf.last_sync)}` : 'Not connected'), body);
}

// "Get older history": asks how far back, then steps back 45 days at a time (simplefin.older) until that date or until
// the banks have nothing more.
function olderRow() {
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const back = (days) => { const d = new Date(); d.setDate(d.getDate() - days); return iso(d); };
  const since = h('input.input.sm', { type: 'date', value: back(365), min: back(730), max: back(1), 'aria-label': 'Get history back to', style: { width: '150px' } });
  const quick = [['6 months', 182], ['1 year', 365], ['2 years', 730]].map(([label, days]) =>
    h('button.btn.sm.ghost', { type: 'button', on: { click: () => { since.value = back(days); } } }, label));
  const status = h('div.small', { role: 'status', style: { marginTop: '6px' } });
  let stopped = false;
  const stop = h('button.btn.sm.hidden', { type: 'button', on: { click: () => { stopped = true; stop.disabled = true; } } }, 'Stop');
  const run = h('button.btn.sm', { type: 'button', on: { click: () => busy(run, async () => {
    const from = since.value;
    if (!from || from < since.min || from > since.max) { toast('Pick a date in the last 2 years.', 'error'); return; }
    stopped = false; stop.disabled = false; stop.classList.remove('hidden');
    const added = {};
    const total = () => Object.values(added).reduce((a, b) => a + b, 0);
    let end = null, reached = null, empty = 0, error = null;
    clear(status, 'Asking SimpleFIN for the latest 45 days…');
    try {
      for (;;) {
        const r = await api.post('/simplefin/older', { since: from, end });
        for (const [name, n] of Object.entries(r.added)) added[name] = (added[name] || 0) + n;
        empty = r.found ? 0 : empty + 1;
        end = r.next;
        reached = r.start;
        if (r.done || empty >= 2 || stopped) break; // two empty steps in a row (90 days): the banks have nothing older
        clear(status, `Back to ${fmt.date(end)} so far: ${total()} added. Keep this page open…`);
      }
    } catch (e) { error = e.message; }
    stop.classList.add('hidden');
    if (total()) { invalidate(); refreshStatus(); }
    clear(status,
      error ? h('div.callout.warn', `${error} ${reached ? `It got back to ${fmt.date(reached)}, and what it added is kept. ` : ''}Try again later; it skips what’s already here.`) : null,
      h('div', total() ? `Added ${total()} older transaction${total() === 1 ? '' : 's'}: ${Object.entries(added).map(([name, n]) => `${name} ${n}`).join(', ')}.`
        : error ? null : 'Nothing new: the app already has everything found.'),
      !error && empty >= 2 ? h('div.muted', 'It stopped early because your banks don’t share anything older. Use Import statements for more.') : null);
  }) } }, icon('sync'), 'Get older history');
  return h('div',
    h('div.row.tight', { style: { flexWrap: 'wrap' } }, h('span', 'Go back to'), since, ...quick, run, stop),
    h('div.small.muted', { style: { marginTop: '4px' } }, 'Up to 2 years, 45 days at a time. How much you get depends on the bank. It only adds transactions you don’t have; balances stay as they are. SimpleFIN limits requests per day, and 2 years can use most of a day’s worth, so once is enough.'),
    status);
}

// "Sync every morning at [6:00 AM]": one computer does it (daily.py), named in the synced data.
function autoSyncRow(a) {
  if (!a) return null; // the server is older than this page: restart first
  const box = h('div');
  const draw = () => {
    const mine = a.on && a.here;
    const on = h('input', { type: 'checkbox', checked: mine });
    const time = h('input.input.sm', { type: 'time', value: a.time, 'aria-label': 'Time of the morning sync', style: { width: '120px' } });
    const save = async (body, done) => {
      try { a = await attempt(() => api.put('/simplefin/auto', body), done); } catch { /* attempt said why */ }
      draw(); refreshStatus();
    };
    on.addEventListener('change', () => save({ on: on.checked, time: time.value || a.time }, on.checked ? 'Banks will sync by themselves each morning' : 'Automatic sync turned off'));
    time.addEventListener('change', () => { if (time.value && mine) save({ on: true, time: time.value }, 'Time saved'); });
    clear(box,
      h('div.row.tight', { style: { flexWrap: 'wrap' } }, h('label.check', on, 'Sync every morning at'), time),
      h('div.small.muted', { style: { marginTop: '4px' } }, a.on && !a.here ? `${a.machine} does this now. Tick it to have this computer (${a.this_machine}) do it instead.`
        : `The app has to be running on this computer (${a.this_machine}). If it was off or asleep at that time, it syncs when it’s back.`),
      a.problem ? h('div.callout.warn', { style: { marginTop: '8px' } }, a.problem) : null);
  };
  draw();
  return box;
}

// Filter rows of a table as you type (matches anywhere in the row's text); group rows hide when empty.
function filterBox(placeholder, tbody) {
  const box = input({ placeholder, class: 'input sm filter-input', 'aria-label': placeholder, type: 'search' });
  box.addEventListener('input', () => {
    const q = box.value.trim().toLowerCase();
    let group = null, any = false;
    const finish = () => { if (group) group.classList.toggle('hidden', !any); };
    for (const tr of tbody.children) {
      if (tr.classList.contains('group-row')) { finish(); group = tr; any = false; continue; }
      const hit = !q || tr.textContent.toLowerCase().includes(q);
      tr.classList.toggle('hidden', !hit);
      if (hit) any = true;
    }
    finish();
  });
  return box;
}

async function categoriesCards() {
  const catBox = h('div'), ruleBox = h('div');
  const draw = async () => {
    const [cats, rules, flowRules] = await Promise.all([categories(true), api.get('/rules'), api.get('/flow-rules')]);
    // Categories under their group, the way the category menus show them.
    const groups = new Map();
    for (const c of cats) { const g = categoryGroup(c); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(c); }
    const catRows = h('tbody', [...groups].flatMap(([g, list]) => [h('tr.group-row', h('td', { colspan: 4 }, g, h('span.muted', ` · ${list.length}`))),
      ...list.map((c) => h('tr',
        h('td', c.name), h('td', h('span.chip', KIND_LABEL[c.kind] || c.kind)), h('td.num.muted', c.tx_count),
        h('td', iconBtn('x', `Delete ${c.name}`, async () => {
          if (!(await confirmBox(`Delete “${c.name}”?`, `${c.tx_count} transaction(s) become uncategorized and its rules and budget are removed.`))) return;
          await attempt(() => api.del(`/categories/${c.id}`)); invalidate(); draw(); refreshStatus();
        }))))]));
    const nn = input({ placeholder: 'New category', class: 'input sm' }), ng = input({ placeholder: 'Group', class: 'input sm', style: { width: '110px' } });
    const nk = select(Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })), 'expense', { class: 'select sm' });
    const addCat = h('div.row.tight', { style: { marginTop: '8px' } }, nn, ng, nk, h('button.btn.sm', { on: { click: async () => {
      await attempt(() => api.post('/categories', { name: nn.value, grp: ng.value || 'Other', kind: nk.value }), 'Category added'); invalidate(); draw();
    } } }, 'Add'));

    const ruleRows = h('tbody', rules.map((r) => h('tr', h('td', h('code', r.pattern)), h('td.small', r.category), h('td.num.muted', r.priority),
      h('td', iconBtn('x', `Delete the rule for ${r.pattern}`, async () => { await attempt(() => api.del(`/rules/${r.id}`)); draw(); })))));
    const rp = input({ placeholder: 'Text the description contains', class: 'input sm' });
    const rc = select(categoryOptions(cats, { none: 'Category…' }), '', { class: 'select sm' });
    const addRule = h('div.row.tight', { style: { marginTop: '8px' } }, rp, rc, h('button.btn.sm', { on: { click: async () => {
      if (!rc.value) { toast('Pick a category', 'error'); return; }
      const r = await attempt(() => api.post('/rules', { pattern: rp.value, category_id: Number(rc.value), apply_existing: true }));
      toast(`Rule added; ${r.applied} transaction(s) categorized.`); draw(); refreshStatus();
    } } }, 'Add rule'),
    h('button.btn.sm.ghost', { on: { click: async () => { const r = await attempt(() => api.post('/rules/apply')); toast(`${r.categorized} transaction(s) categorized.`); refreshStatus(); } } }, 'Re-run on uncategorized'));

    const flowRows = h('tbody', flowRules.map((r) => h('tr', h('td', h('code', r.pattern)), h('td.small', BUCKET_LABEL[r.flow] || r.flow),
      h('td', iconBtn('x', `Forget the choice for ${r.pattern}`, async () => { await attempt(() => api.del(`/flow-rules/${r.id}`)); draw(); })))));

    clear(catBox,
      h('p.small.muted', { style: { marginTop: 0 } }, 'Kind decides where a transaction counts: income, spending, saving, or moving between your own accounts (not counted). A transfer the app matches to one of your savings, investment or retirement accounts counts as saving whatever its category.'),
      filterBox('Filter categories', catRows),
      h('div.table-wrap', h('table.t.compact', h('thead', h('tr', h('th', 'Name'), h('th', 'Kind'), h('th.num', 'Used'), h('th'))), catRows)), addCat);
    clear(ruleBox,
      h('p.small.muted', { style: { marginTop: 0 } }, 'Matched against the description (case-insensitive). Higher priority wins; rules you add get priority 60.'),
      rules.length ? filterBox('Filter rules', ruleRows) : null,
      h('div.table-wrap', h('table.t.compact', h('thead', h('tr', h('th', 'Contains'), h('th', 'Category'), h('th.num', 'Priority'), h('th'))), ruleRows)), addRule,
      h('h3', { style: { margin: '18px 0 6px' } }, 'Remembered transfer choices'),
      h('p.small.muted', 'Saved from “Transfers to check” on the Transactions page. Forgetting one leaves past transactions as they are.'),
      flowRules.length ? h('div.table-wrap', h('table.t', h('thead', h('tr', h('th', 'Contains'), h('th', 'Counts as'), h('th'))), flowRows)) : h('p.small.muted', 'None yet.'));
  };
  await draw();
  return [card('Categories', { sub: 'Grouped the way the category menus show them' }, catBox), card('Auto-categorize rules', {}, ruleBox)];
}

// Theme as three small previews (System / Light / Dark), the text size, and how much the app animates.
function appearanceCard() {
  const sizes = h('div');
  const drawSizes = () => sizes.replaceChildren(seg(Object.entries(TEXT_SIZES).map(([value, v]) => ({ value, label: v.label })), getTextSize(), (v) => { if (v !== getTextSize()) setTextSize(v); }));
  drawSizes();
  // The A button in the sidebar changes it too: keep this in step, until the page is left.
  const onSize = () => { if (!sizes.isConnected) window.removeEventListener('ft-textsize', onSize); else if (sizes.querySelector('.on').textContent !== TEXT_SIZES[getTextSize()].label) drawSizes(); };
  window.addEventListener('ft-textsize', onSize);
  const cur = getTheme();
  const preview = (value, label) => h('button.theme-card' + (value === cur ? '.on' : ''), { type: 'button', 'aria-pressed': String(value === cur), on: { click: () => setTheme(value) } },
    h('div.tp.tp-' + value, h('div.tp-tile', h('div.tp-label'), h('div.tp-value'), h('div.tp-bar'))),
    h('span', label, value === cur ? h('span.tp-check', icon('check')) : null));
  return card('Appearance', { sub: 'Remembered on this computer' },
    h('div.field', 'Theme', h('div.theme-cards', preview('system', 'System'), preview('light', 'Light'), preview('dark', 'Dark'))),
    h('div.row', { style: { marginTop: '14px' } }, h('span.ink2', 'Text size'), sizes),
    h('div.row', { style: { marginTop: '14px' } }, h('span.ink2', 'Reduce motion'),
      seg([{ value: 'system', label: 'Follow Windows' }, { value: 'reduce', label: 'Always' }, { value: 'full', label: 'Never' }], getMotion(), (v) => setMotion(v))),
    h('p.small.muted', 'Reduced motion turns off page fades, chart animations and counting numbers.'));
}

// Use the app from your phone or another computer, through Tailscale (remote.py). Five steps, each ticked off
// when done; turning it on, the forwarding and start-with-Windows only work on the PC that runs the app.
function remoteCard() {
  const box = h('div.stack', h('p.muted', 'Checking Tailscale…'));
  const serveHelp = h('div');
  const reload = async () => draw(await api.get('/remote/status'));
  const act = (label, work, cls = '') => {
    const b = h('button.btn' + cls, { type: 'button' }, label);
    b.addEventListener('click', () => busy(b, async () => { try { await work(); } catch (e) { toast(e.message, 'error'); } await reload(); }));
    return b;
  };
  const step = (ok, n, title, text, ...more) => h('div.remote-step' + (ok ? '.done' : ''),
    h('span.remote-num', { 'aria-label': ok ? 'Done' : `Step ${n}` }, ok ? icon('check') : String(n)),
    h('div.remote-body', h('div.remote-title', title), text ? h('div.small.ink2', text) : null, ...more));

  function passwordForm(s) {
    const pw = h('input.input', { type: 'password', autocomplete: 'new-password' });
    const pw2 = h('input.input', { type: 'password', autocomplete: 'new-password' });
    const save = act(s.has_password ? 'Change password' : 'Save password', async () => {
      if (pw.value !== pw2.value) throw new Error('The two passwords don’t match.');
      await api.post('/remote/password', { password: pw.value });
      toast(s.has_password ? 'Password changed. Other devices have to log in again.' : 'Password saved.');
    }, '.primary');
    const form = h('div.stack', h('div.form-grid', field('Password', pw, 'At least 10 characters. Not your sync password.'), field('Type it again', pw2)), h('div.row', save));
    if (!s.has_password) return form;
    form.classList.add('hidden');
    return h('div', h('button.btn.sm.ghost', { type: 'button', on: { click: (e) => { form.classList.remove('hidden'); e.currentTarget.remove(); } } }, 'Change it'), form);
  }

  function draw(s) {
    const ts = s.tailscale || {};
    const tsOk = !!ts.running && !!ts.name;
    const tsText = !ts.installed ? 'Install Tailscale on this PC and on your phone, and sign in to both with the same account. It’s free for personal use.'
      : !ts.running ? 'Tailscale is installed but not signed in. Open it from the taskbar and sign in.'
        : `Signed in${ts.user ? ' as ' + ts.user : ''}. This PC is ${ts.name}.`;
    const here = s.here_remote;
    const fwd = s.serve || {};
    const serveText = fwd.on ? `Tailscale sends ${s.url || 'this PC’s address'} to the app.`
      : fwd.target ? `Tailscale is forwarding to ${fwd.target}, not to this app (port ${s.port}). Set it up again to point it here.`
        : 'Tailscale gives this PC a private https address that only your signed-in devices can open.';
    const devices = s.devices || [];
    const serveBtn = fwd.on ? act('Turn off forwarding', async () => { await api.post('/remote/serve', { on: false }); })
      : act('Set up forwarding', async () => {
        const r = await api.post('/remote/serve', { on: true });
        if (r.ok) { clear(serveHelp); toast(r.message); return; }
        if (!r.url) throw new Error(r.message);
        clear(serveHelp, h('div.callout.warn', r.message, ' ', h('a', { href: r.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open Tailscale')));
      }, tsOk && s.enabled ? '.primary' : '');
    if (!tsOk || here) serveBtn.disabled = true;
    const onBtn = s.enabled ? act('Turn off', async () => {
      if (!(await confirmBox('Turn off remote access?', 'Your other devices are logged out and can’t open the app until you turn it on again here.', 'Turn off'))) return;
      await api.post('/remote/enable', { on: false }); toast('Remote access is off.');
    }) : act('Turn on', async () => { await api.post('/remote/enable', { on: true }); toast('Remote access is on.'); }, '.primary');
    if (here || (!s.enabled && (!tsOk || !s.has_password))) onBtn.disabled = true;
    clear(box,
      here ? h('div.callout', 'You’re using the app from another device. Turning remote access on or off and the Tailscale steps happen on the PC that runs it.') : null,
      h('div.remote-steps',
        step(tsOk, 1, 'Tailscale on this PC', tsText, tsOk ? null : h('div.row',
          h('a.btn', { href: 'https://tailscale.com/download', target: '_blank', rel: 'noopener noreferrer' }, 'Get Tailscale'), act('Check again', async () => {}))),
        step(s.has_password, 2, 'A password for other devices', s.has_password ? 'Set. Other devices ask for it, then remember you for 30 days if you tick the box.' : 'Your phone or laptop asks for it before showing anything. This PC itself never asks.', passwordForm(s)),
        step(s.enabled, 3, 'Remote access', s.enabled ? `On for ${s.hosts.join(', ')}.` : 'Off: the app only answers this PC.', h('div.row', onBtn)),
        step(fwd.on, 4, 'Tailscale forwarding', serveText, h('div.row', serveBtn)),
        step(s.startup, 5, 'Start with Windows', s.startup ? 'The app starts by itself when you sign in to Windows (no browser window opens).' : 'So the app is running whenever this PC is on.',
          here ? null : h('div.row', act(s.startup ? 'Don’t start with Windows' : 'Start with Windows', async () => { await api.post('/remote/startup', { on: !s.startup }); })))),
      serveHelp,
      s.enabled && s.url ? h('dl.kv', h('dt', 'Address'), h('dd', h('code', s.url), ' ',
        h('button.btn.sm.ghost', { type: 'button', on: { click: () => navigator.clipboard.writeText(s.url).then(() => toast('Address copied')) } }, icon('copy'), 'Copy')),
      h('dt', 'Logged in'), h('dd', devices.length ? devices.map((d) => h('div', `${d.agent}${d.this ? ' (this one)' : ''} · since ${fmt.date(d.created.slice(0, 10))}`)) : 'No other devices yet')) : null,
      devices.length ? h('div.row', act('Log out everywhere', async () => {
        if (!(await confirmBox('Log out every device?', 'Each phone or computer has to type the password again. This PC isn’t affected.', 'Log out all', { danger: false }))) return;
        await api.post('/remote/logout-all');
        if (here) location.href = '/login';
      })) : null,
      h('p.small.muted', 'Keep this PC awake while you’re away: Windows Settings › System › Power › “When plugged in, put my device to sleep after: Never”. Use one copy at a time: from another computer, open the address in a browser rather than starting the app there too.'));
  }
  reload().catch((e) => clear(box, h('p.muted', e.message)));
  return card('Use from anywhere', { sub: 'Your phone or laptop, through Tailscale. Data stays on this PC.' }, box);
}

// The app's version, a check against GitHub, and one-click update / restart (updater.py).
function updateCard() {
  const box = h('div.stack');
  const draw = (u) => {
    const line = u.restart_needed ? `Version ${u.on_disk} is on this computer; restart to use it.`
      : !u.can_update ? u.error
        : u.behind > 0 ? (u.mode === 'release' ? `Version ${u.latest} is available.` : `Version ${u.latest || 'newer'} is available (${u.behind} change${u.behind === 1 ? '' : 's'}).`)
          : u.error ? `Couldn’t check: ${u.error}` : 'You have the latest version.';
    const check = h('button.btn', { on: { click: (e) => busy(e.currentTarget, async () => draw(await api.get('/update/check?fetch=1&force=' + Date.now()))) } }, icon('refresh'), 'Check now');
    clear(box,
      h('dl.kv', h('dt', 'Running'), h('dd', u.running), h('dt', 'Status'), h('dd', line),
        u.checked_at ? h('dt', 'Last checked') : null, u.checked_at ? h('dd', fmt.date(u.checked_at.slice(0, 10)) + ' ' + u.checked_at.slice(11)) : null),
      u.dev ? h('p.small.muted', 'Dev mode restarts by itself when code changes; refresh the page for page changes.') : h('div.row',
        u.behind > 0 && !u.local_changes ? h('button.btn.primary', { on: { click: () => restartApp(true) } }, icon('down'), 'Update and restart') : null,
        h('button.btn' + (u.restart_needed && !(u.behind > 0) ? '.primary' : ''), { on: { click: () => restartApp(false) } }, icon('refresh'), 'Restart app'),
        u.can_update ? check : null),
      u.failed ? h('div.callout.warn', h('p', h('b', `The update to ${u.failed.to} didn’t work. `), u.failed.reason || ''),
        h('p.small', 'The old version was kept and your data is fine. Try again, or ', h('a', { href: u.release_url, target: '_blank', rel: 'noopener' }, 'download the installer yourself'), '.')) : null,
      u.mode === 'release' && u.notes ? h('div.callout', h('div.small.ink2', { style: { marginBottom: '4px' } }, u.missed > 1 ? `What’s new in the ${u.missed} versions since yours` : `What’s new in ${u.latest}`), h('div', { style: { whiteSpace: 'pre-wrap' } }, u.notes)) : null,
      u.local_changes ? h('p.small.muted', 'This folder has changes that aren’t committed yet, so downloading is off here; Restart picks up whatever is on disk.') : null,
      h('p.small.muted', u.mode === 'release'
        ? 'Updates come from GitHub and your data stays where it is. Most replace only the app’s own code; now and then one needs the full installer. If an update fails, the old version opens again. The app checks every few hours by itself. Restarting saves to the backup folder first, like Quit, and this page reloads by itself.'
        : 'Updates download only the app’s code from GitHub. Restarting saves to the sync folder first, like Quit, and this page reloads by itself. A plain refresh (F5) is enough when only the look of a page changed.'));
  };
  api.get('/update/check').then(draw, () => clear(box, h('p.muted', 'Couldn’t read the version.')));
  return card('Updates', { sub: 'Get the latest version without leaving the app' }, box);
}

// Every way to back up, the Google Drive / OneDrive guides, and moving to a new PC (backup.js).
async function backupsCard() {
  const info = await api.get('/backup/info');
  const guide = (title, body, open = false) => h('details.guide', open ? { open: true } : null, h('summary', h('strong', title)), body);
  return card('Backups & moving to a new PC', { sub: 'Ways to keep a copy, and how to bring everything to another computer' },
    onlyHereNote(),
    backupOptions(info, { onSetup: () => document.getElementById('sec-sync')?.scrollIntoView({ block: 'start' }) }),
    h('div.stack', { style: { marginTop: '14px' } },
      guide('Step by step: back up to Google Drive', googleDriveSteps(), !info.sync_enabled && !info.clouds.onedrive),
      guide('Step by step: back up to OneDrive', oneDriveSteps()),
      guide('Moving to a new computer', movingSteps())));
}

function dataCard(m) {
  return card('Your data', { sub: 'Stored only on this PC: not in the cloud, and not on any server' }, h('div.stack',
    h('dl.kv', h('dt', 'Data folder'), h('dd', h('code', m.data_dir)), h('dt', 'Backups'), h('dd', 'See Backups above. A daily copy is also kept in the backups folder inside it (the last 30, then one a month for a year).'),
      h('dt', 'Statements'), h('dd', 'Every imported file is copied to data\\statements.')),
    h('div.row',
      h('button.btn', { on: { click: () => attempt(() => api.download('/export/transactions.csv')) } }, icon('down'), 'Export transactions (CSV)'),
      h('a.btn', { href: '#/changes' }, icon('clock'), 'Recent changes')),
    h('p.small.muted', 'Every delete and edit from the last 90 days is kept on Recent changes, where you can put it back.'),
    h('p.small.muted', 'To restore a backup file, use Restore from a backup file under Backups.')));
}
