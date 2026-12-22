// Backups and moving to a new PC (v1.42): the step-by-step guides (Google Drive, OneDrive), every way to back up,
// and restoring from a backup file. Used by Settings, the Welcome page and Overview's Getting started list.
import { api } from './api.js';
import { h, icon, toast, confirmBox, fmt } from './ui.js';

export const GDRIVE_URL = 'https://www.google.com/drive/download/';
export const SIMPLEFIN_URL = 'https://beta-bridge.simplefin.org/';
export const SIMPLEFIN_ABOUT = 'https://www.simplefin.org/';
const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text, ' ', icon('external'));
const steps = (...items) => h('ol.guide-steps', items.map((x) => h('li', x)));

export const syncFolderIn = (base) => (base ? base.replace(/[\\/]+$/, '') + '\\FinanceTracker Sync' : '');

export function googleDriveSteps() {
  return steps(
    ['Install ', link(GDRIVE_URL, 'Google Drive for desktop'), ' (free) and sign in with your Google account.'],
    ['It adds ', h('strong', 'Google Drive'), ' to File Explorer, usually as the ', h('strong', 'G:'), ' drive, with a ', h('strong', 'My Drive'),
      ' folder inside. Anything in My Drive is kept in your Google account, so it survives a broken or lost computer.'],
    ['Back here, under ', h('strong', 'Backup & sync'), ', click ', h('strong', 'Use Google Drive'), '. (Restart Finance Tracker first if the button doesn’t show: it looks for Google Drive when it opens.)'],
    ['Pick a backup password of at least 8 characters and ', h('strong', 'write it down'), ': on paper somewhere safe, or with a family member. Without it the backup can’t be opened, by anyone.'],
    ['Click ', h('strong', 'Start syncing'), '. From then on the app saves an encrypted copy when you click Quit and every 5 minutes while it’s open. Google only ever sees scrambled data.']);
}

export function oneDriveSteps() {
  return steps(
    ['OneDrive comes with Windows. Open it from the Start menu and sign in with your Microsoft account (5 GB free, plenty for this app).'],
    ['Back here, under ', h('strong', 'Backup & sync'), ', click ', h('strong', 'Use OneDrive'), ', pick a password, write it down, and click ', h('strong', 'Start syncing'), '.']);
}

export function movingSteps() {
  return steps(
    ['On the old computer, click ', h('strong', 'Quit'), ' in the sidebar so the last changes are saved to Google Drive (or use ', h('strong', 'Download backup'), ' below).'],
    ['On the new computer, install Google Drive for desktop, sign in, and give it a few minutes to bring your files down.'],
    ['Install Finance Tracker and open it. On the Welcome screen choose ', h('strong', 'Moving from another computer'), ', pick the backup folder and type the backup password. (Or choose the backup file.)'],
    ['If bank sync asks, reconnect SimpleFIN under Settings › Bank sync.'],
    ['Stop using the old computer’s copy (uninstall it, or turn off Backup & sync there), so the two don’t both make changes.']);
}

// Choose a .db backup file and replace this PC's data with it (the current data is kept as a backup first).
export function restoreFromFile() {
  const pick = h('input', { type: 'file', accept: '.db,application/octet-stream', style: { display: 'none' } });
  document.body.appendChild(pick);
  pick.addEventListener('change', async () => {
    const f = pick.files[0];
    pick.remove();
    if (!f) return;
    if (!(await confirmBox('Restore from this backup?', `“${f.name}” replaces all of this computer’s Finance Tracker data. What’s here now is saved as a backup first, so this can be undone.`, 'Restore', { danger: false }))) return;
    const form = new FormData();
    form.append('file', f);
    try {
      const r = await api.upload('/backup/restore', form);
      toast(`Restored: ${r.transactions.toLocaleString('en-US')} transactions. Reloading…`);
      setTimeout(() => location.assign('#/'), 300);
      setTimeout(() => location.reload(), 900);
    } catch (e) { toast(e.message, 'error'); }
  });
  pick.click();
}

// Why backups matter: nothing is kept anywhere else.
export function onlyHereNote() {
  return h('div.callout.warn', icon('alert'), h('span',
    h('strong', 'Your data lives only on this computer. '),
    'Everything in the app, including the balances and transactions SimpleFIN brings in, is stored in this app’s folder on this PC. '
    + 'It isn’t kept in the cloud or on any server, by this app or anyone else. If this computer breaks, is lost or is replaced, '
    + 'the data goes with it unless there’s a backup. That’s why turning on backup matters.'));
}

// Every way to keep a copy, with this PC's status for each.
export function backupOptions(info, { onSetup } = {}) {
  const status = (ok, text) => h('span.chip' + (ok ? '.good' : ''), ok ? icon('check') : null, text);
  const opt = (title, badge, text, ...extra) => h('div.backup-opt', h('div.row.tight', { style: { flexWrap: 'wrap' } }, h('strong', title), badge), h('p.small.ink2', { style: { margin: '4px 0 0' } }, text), ...extra);
  return h('div.stack',
    opt('1 · Google Drive or OneDrive (recommended)', status(info.sync_enabled, info.sync_enabled ? `On · saved ${info.sync_last_push ? fmt.ago(info.sync_last_push) : 'soon'}` : 'Off'),
      'Automatic and encrypted. A copy lives off this computer, so a broken, lost or replaced PC loses nothing. Also how you move to a new computer.',
      !info.sync_enabled && onSetup ? h('button.btn.sm.primary', { style: { marginTop: '6px' }, on: { click: onSetup } }, 'Set it up') : null),
    opt('2 · A backup file', status(!!info.last_download, info.last_download ? `Last downloaded ${fmt.ago(info.last_download)}` : 'None yet'),
      'Download backup saves one file with everything. Keep it on a USB stick or an external drive. The file isn’t encrypted: anyone who has it can read your finances, so don’t email it or leave it in a shared folder.',
      h('div.row.tight', { style: { marginTop: '6px', flexWrap: 'wrap' } },
        h('button.btn.sm', { on: { click: () => api.download('/backup').then(() => toast('Backup downloaded. Move it to a USB stick or another safe place.')).catch((e) => toast(e.message, 'error')) } }, icon('down'), 'Download backup'),
        h('button.btn.sm', { on: { click: restoreFromFile } }, icon('upload'), 'Restore from a backup file…'))),
    opt('3 · Automatic copies on this computer', status(info.daily_count > 0, info.daily_count ? `${info.daily_count} kept · newest ${fmt.date(info.daily_last)}` : 'Starts tomorrow'),
      `Every day the app keeps a copy in its own folder (the last 30, then one a month for a year). Good for undoing a mistake, but they’re lost with the computer. Folder: ${info.data_dir}\\backups`));
}
