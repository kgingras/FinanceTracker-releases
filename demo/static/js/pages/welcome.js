// Welcome (v1.42): the first screen of a brand-new install (no accounts, no transactions). Start fresh with the
// household's names, or bring data over from another computer (the Google Drive / OneDrive backup folder, or a
// backup file). Also exports the Getting started checklist that Overview shows until it's done or hidden.
import { api } from '../api.js';
import { h, add, clear, card, input, field, toast, icon, busy } from '../ui.js';
import { go, refreshStatus, refreshRetired } from '../app.js';
import { restoreFromFile, syncFolderIn, googleDriveSteps, GDRIVE_URL } from '../backup.js';

export async function render(root, params = {}) {
  const st = await api.get('/setup');
  const body = h('div.stack', { style: { maxWidth: '760px' } });
  add(root, h('div.page-head', h('div', h('h1', 'Welcome to Finance Tracker'),
    h('div.sub', 'Your money in one place: spending, budgets, savings and plans. Everything stays on this computer.'))), body);

  function choose() {
    clear(body,
      card('New here?', { sub: 'Start with an empty app for your household' },
        h('p.ink2', { style: { marginTop: 0 } }, 'You’ll add your banks next, and the app walks you through the rest. Your data, including what your banks send, is kept only on this computer, never in the cloud, so one of the steps is turning on a backup.'),
        h('button.btn.primary', { type: 'button', on: { click: fresh } }, 'Start fresh')),
      card('Moving from another computer?', { sub: 'Bring everything over from your backup' },
        h('p.ink2', { style: { marginTop: 0 } }, 'If your old computer backed up to Google Drive or OneDrive, use that. Or use a backup file you downloaded.'),
        h('div.row.tight', { style: { flexWrap: 'wrap' } },
          h('button.btn.primary', { type: 'button', on: { click: fromFolder } }, 'From Google Drive or OneDrive'),
          h('button.btn', { type: 'button', on: { click: restoreFromFile } }, icon('upload'), 'From a backup file…'))));
  }

  function fresh() {
    const a = input({ value: st.names[0] || '', placeholder: 'e.g. Pat', autocomplete: 'given-name' });
    const b = input({ value: st.names[1] || '', placeholder: 'Leave blank if it’s just you' });
    const ret = h('input', { type: 'checkbox' });
    const go1 = h('button.btn.primary', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
      try { await api.post('/setup', { names: [a.value, b.value], done: true }); if (ret.checked) { await api.put('/retired', { on: true }); refreshRetired(true); } } catch (err) { toast(err.message, 'error'); return; }
      await refreshStatus(); go('/');
    }) } }, 'Continue');
    clear(body, card('Who’s in your household?', { sub: 'Used for labels like “Pat’s 401(k)”. You can change this later' },
      h('div.form-grid', field('Your first name', a), field('Spouse or partner (optional)', b)),
      params.names ? null : h('label.check', { style: { marginTop: '10px' } }, ret, 'I’m retired (or we are)'),
      h('div.row', { style: { marginTop: '12px' } }, h('button.btn.ghost', { type: 'button', on: { click: choose } }, 'Back'), h('span.spacer'), go1)));
    a.focus();
  }

  async function fromFolder() {
    const s = await api.get('/sync/status?folders=1');
    const clouds = s.clouds || {};
    const base = clouds.google || clouds.onedrive;
    const folder = input({ value: syncFolderIn(base), style: { width: '100%' }, placeholder: 'G:\\My Drive\\FinanceTracker Sync' });
    const pw = h('input.input', { type: 'password', autocomplete: 'current-password' });
    const msg = h('div');
    const check = async () => {
      let r;
      try { r = await api.get('/sync/inspect?folder=' + encodeURIComponent(folder.value.trim())); } catch { return; }
      clear(msg, r.remote ? h('div.callout', icon('check'), ` Found a backup from ${r.remote.pushed_by}. Type its password to load it.`)
        : h('div.callout.warn', r.parent_exists ? 'No backup in that folder yet. Check the folder name your old computer used (Settings › Backup & sync there), and that Google Drive has finished bringing your files down.'
          : 'That folder doesn’t exist on this computer. Is Google Drive (or OneDrive) installed and signed in?'));
    };
    let t;
    folder.addEventListener('input', () => { clearTimeout(t); t = setTimeout(check, 400); });
    const load = h('button.btn.primary', { type: 'button', on: { click: (e) => busy(e.currentTarget, async () => {
      try {
        await api.post('/sync/setup', { folder: folder.value.trim(), password: pw.value, mode: 'join' });
      } catch (err) { toast(err.message, 'error'); return; }
      await api.post('/setup', { done: true }).catch(() => {});
      toast('Your data is here. Reloading…');
      setTimeout(() => { location.assign('#/'); location.reload(); }, 500);
    }) } }, 'Load my data');
    clear(body, card('Load your data from Google Drive or OneDrive', { sub: 'The same folder and password your old computer used' },
      !base ? h('div.callout', h('div', h('strong', 'Google Drive isn’t on this computer yet. '), 'Install it and sign in first, then restart Finance Tracker:'),
        h('p', h('a', { href: GDRIVE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Download Google Drive for desktop', icon('external')))) : null,
      field('Backup folder', folder, 'Usually G:\\My Drive\\FinanceTracker Sync'), msg,
      h('div.form-grid', field('Backup password', pw)),
      h('div.row', { style: { marginTop: '12px' } }, h('button.btn.ghost', { type: 'button', on: { click: choose } }, 'Back'), h('span.spacer'), load)));
    check();
  }

  if (params.names) { fresh(); return; } // from Getting started: just the names
  if (st.done) { // already set up (or has data): nothing to welcome
    clear(body, card(null, {}, h('p', 'This computer is already set up.'), h('button.btn.primary', { type: 'button', on: { click: () => go('/') } }, 'Go to Overview')));
    return;
  }
  choose();
}

// Overview's Getting started list: what a new household does first, ticked off as it happens.
export function gettingStarted(st, { onHide } = {}) {
  const s = st.steps;
  const item = (done, title, text, action, optional = false) => h('li.gs-item' + (done ? '.done' : ''),
    h('span.gs-mark', done ? icon('check') : null),
    h('div.grow', h('div', h('strong', title), optional ? h('span.small.muted', ' · optional') : null), h('div.small.ink2', text)),
    done ? null : action);
  const btn = (label, path) => h('button.btn.sm', { type: 'button', on: { click: () => go(path) } }, label);
  const required = [s.names, s.banks, s.accounts, s.backup];
  const left = required.filter((x) => !x).length;
  return card('Getting started', { sub: left ? `${left} step${left === 1 ? '' : 's'} left` : 'All set',
    actions: h('button.btn.sm.ghost', { type: 'button', on: { click: async () => { await api.post('/setup', { checklist_hidden: true }); onHide && onHide(); } } }, left ? 'Hide' : 'Done, hide this') },
  h('ol.gs-list',
    item(s.names, 'Your household', s.names ? st.names.join(' and ') : 'Your names, for labels around the app.', btn('Add names', '/welcome?names=1')),
    item(s.banks, 'Connect your banks', 'SimpleFIN Bridge syncs balances and transactions daily (about $15 a year). Or import statements you download from each bank.',
      h('div.row.tight', btn('Connect banks', '/settings?show=banks'), btn('Import statements', '/import'))),
    item(s.accounts && s.banks, 'Check your accounts', 'Make sure each one has the right type, and tick the savings that count as your emergency fund.', btn('Accounts', '/accounts')),
    item(s.backup, 'Turn on backup', 'Your data, including everything SimpleFIN brings in, is stored only on this computer, not in the cloud. Keep an encrypted copy in Google Drive or OneDrive, so a broken or new computer loses nothing.', btn('Set up backup', '/settings?show=sync')),
    item(s.plan, 'Your retirement plan', 'Ages, pay and savings, for the Retirement, What-if and Advisor pages.', btn('Retirement plan', '/retirement'), true)));
}
