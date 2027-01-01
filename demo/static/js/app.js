// App shell: sidebar (full, icon rail, or a drawer on narrow windows), hash router, sync + quit controls,
// theme, keyboard shortcuts and the command palette (Ctrl+K).
import { api, invalidate, meta, REMOTE } from './api.js';
import { h, clear, pageSkeleton, icon, toast, fmt, attempt, confirmBox, iconBtn, modal, dialogOpen, countUp, busy } from './ui.js';
import { hideTip } from './charts.js';
import { shareMenu, addShareMenus, printDialog } from './report.js';
import { TEXT_SIZES, applyTextSize } from './textsize.js';

// Nav labels may change; paths may not. `key` is the letter after "g" (see the shortcuts sheet).
export const PAGES = [
  { group: 'Everyday' },
  { path: '/', label: 'Overview', icon: 'home', key: 'o', mod: './pages/overview.js' },
  { path: '/transactions', label: 'Transactions', icon: 'list', key: 't', mod: './pages/transactions.js', badge: 'uncategorized' },
  { path: '/spending', label: 'Spending', icon: 'chart', key: 's', mod: './pages/spending.js' },
  { path: '/budgets', label: 'Budgets', icon: 'pie', key: 'b', mod: './pages/budgets.js' },
  { path: '/subscriptions', label: 'Subscriptions', icon: 'repeat', key: 'u', mod: './pages/subscriptions.js' },
  { group: 'Home & money' },
  { path: '/accounts', label: 'Accounts', icon: 'bank', key: 'a', mod: './pages/accounts.js' },
  { path: '/housing', label: 'Housing', icon: 'house', key: 'h', mod: './pages/housing.js' },
  { path: '/emergency', label: 'Emergency fund & goals', icon: 'shield', key: 'e', mod: './pages/emergency.js' },
  { path: '/kids', label: 'Kids & school', icon: 'kids', key: 'k', mod: './pages/kids.js' },
  { path: '/properties', label: 'Properties', icon: 'flag', key: 'j', mod: './pages/properties.js' },
  { group: 'Plan' },
  { path: '/retired', label: 'In retirement', icon: 'sun', key: 'n', mod: './pages/retired.js', when: 'retired' }, // in the menu once "retired" is ticked
  { path: '/advisor', label: 'Advisor', icon: 'compass', key: 'v', mod: './pages/advisor.js' },
  { path: '/retirement', label: 'Retirement plan', icon: 'trend', key: 'r', mod: './pages/retirement.js' },
  { path: '/whatif', label: 'What if', icon: 'fork', key: 'w', mod: './pages/whatif.js' },
  { path: '/equity', label: 'Equity & options', icon: 'target', key: 'q', mod: './pages/equity.js' },
  { path: '/projections', label: 'Projections', icon: 'layers', key: 'p', mod: './pages/projections.js' },
  { group: 'Tools' },
  { path: '/cleanup', label: 'Clean up', icon: 'check', key: 'c', mod: './pages/cleanup.js', badge: 'cleanup' },
  { path: '/import', label: 'Import statements', icon: 'upload', key: 'i', mod: './pages/import.js' },
  { path: '/changes', label: 'Recent changes', icon: 'clock', key: 'l', mod: './pages/changes.js' },
  { path: '/settings', label: 'Settings', icon: 'gear', key: ',', mod: './pages/settings.js' },
  { path: '/welcome', label: 'Welcome', icon: 'home', mod: './pages/welcome.js', hidden: true }, // first run: a new household
];

// Must match config.APP_VERSION (a test checks). If the server reports another version, the app was
// updated while it was running: the browser has the new pages but the server still runs the old code.
export const UI_VERSION = '1.63.0';

const state = { retired: false, sf: null, uncategorized: 0, cleanup: 0, sync: null, serverVersion: null, syncing: false, newTx: 0 };
const banner = h('div#banner');
const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } };
const recall = (k, fallback) => { try { return localStorage.getItem(k) || fallback; } catch { return fallback; } };

// ---------------------------------------------------------------- theme
const THEMES = { system: { label: 'System', icon: 'monitor', next: 'light' }, light: { label: 'Light', icon: 'sun', next: 'dark' }, dark: { label: 'Dark', icon: 'moon', next: 'system' } };
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
}
export function getTheme() { const t = recall('ft-theme', 'system'); return THEMES[t] ? t : 'system'; }
export function setTheme(t) { store('ft-theme', t); applyTheme(t); renderSidebar(); route(); }
applyTheme(getTheme());
// Motion: follow Windows (system), always reduce, or never reduce. Read by reduceMotion() in ui.js and by the CSS.
export function getMotion() { const m = recall('ft-motion', 'system'); return ['system', 'reduce', 'full'].includes(m) ? m : 'system'; }
function applyMotion(m) { if (m === 'system') delete document.documentElement.dataset.motion; else document.documentElement.dataset.motion = m; }
export function setMotion(m) { store('ft-motion', m); applyMotion(m); }
applyMotion(getMotion());
// Text size: Default, Big or Large, text and numbers only (textsize.js). Charts redraw themselves, so the page isn't re-rendered.
export function getTextSize() { const s = recall('ft-text', 'default'); return TEXT_SIZES[s] ? s : 'default'; }
export function setTextSize(s) { hideTip(); store('ft-text', s); applyTextSize(s); renderSidebar(); window.dispatchEvent(new Event('ft-textsize')); }
applyTextSize(getTextSize());
// Hide amounts: blurs every money figure (hover one to peek). For when someone walks by or the screen is shared.
export function getPrivacy() { return recall('ft-privacy', '0') === '1'; }
function applyPrivacy(on) { document.documentElement.classList.toggle('privacy', on); }
export function setPrivacy(on) { store('ft-privacy', on ? '1' : '0'); applyPrivacy(on); renderSidebar(); toast(on ? 'Amounts hidden. Point at one to peek.' : 'Amounts showing.', { kind: 'info' }); }
applyPrivacy(getPrivacy());

// ---------------------------------------------------------------- layout: full sidebar, icon rail, or drawer
// 900-1180px wide: an icon rail by default (Windows Snap half-screen); under 900px: a top bar with a drawer.
const appEl = document.querySelector('.app');
const sidebar = document.getElementById('sidebar');
const wideMQ = window.matchMedia('(min-width: 1181px)');
const narrowMQ = window.matchMedia('(max-width: 899px)');
function navMode() {
  if (narrowMQ.matches) return 'drawer';
  const pref = recall('ft-nav', 'auto');
  if (pref === 'rail' || pref === 'full') return pref;
  return wideMQ.matches ? 'full' : 'rail';
}
function applyNavMode() {
  const m = navMode();
  appEl.classList.toggle('rail', m === 'rail');
  appEl.classList.toggle('drawer-mode', m === 'drawer');
  if (m !== 'drawer') closeDrawer(false);
  sidebar.inert = m === 'drawer' && !drawerOpen;
  renderSidebar();
}
wideMQ.addEventListener('change', applyNavMode);
narrowMQ.addEventListener('change', applyNavMode);
function toggleRail() { store('ft-nav', navMode() === 'rail' ? 'full' : 'rail'); applyNavMode(); }

const topTitle = h('span.topbar-title');
const menuBtn = iconBtn('menu', 'Open the menu', () => openDrawer());
menuBtn.setAttribute('aria-expanded', 'false');
menuBtn.setAttribute('aria-controls', 'sidebar');
const topbar = h('header.topbar',
  h('img', { src: 'static/icon.svg', alt: '' }), topTitle, h('span.spacer'),
  iconBtn('search', 'Search and commands (Ctrl+K)', () => openPalette()), menuBtn);
const backdrop = h('div.nav-backdrop', { on: { click: () => closeDrawer() } });
appEl.prepend(topbar);
document.body.appendChild(backdrop);

let drawerOpen = false;
function openDrawer() {
  if (navMode() !== 'drawer') return;
  drawerOpen = true;
  sidebar.inert = false;
  sidebar.setAttribute('role', 'dialog');
  sidebar.setAttribute('aria-modal', 'true');
  sidebar.setAttribute('aria-label', 'Menu');
  appEl.classList.add('drawer-open');
  menuBtn.setAttribute('aria-expanded', 'true');
  const cur = sidebar.querySelector('.nav a.active') || sidebar.querySelector('.nav a');
  if (cur) cur.focus({ preventScroll: true });
}
function closeDrawer(restore = true) {
  if (!drawerOpen) return;
  drawerOpen = false;
  appEl.classList.remove('drawer-open');
  sidebar.removeAttribute('role'); sidebar.removeAttribute('aria-modal'); sidebar.removeAttribute('aria-label');
  menuBtn.setAttribute('aria-expanded', 'false');
  if (navMode() === 'drawer') sidebar.inert = true;
  if (restore) menuBtn.focus({ preventScroll: true });
}
document.addEventListener('keydown', (e) => {
  if (!drawerOpen) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); return; }
  if (e.key === 'Tab') { // keep focus inside the drawer
    const items = [...sidebar.querySelectorAll('a[href], button:not([disabled])')];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

// ---------------------------------------------------------------- sidebar
function badgeFor(p) {
  if (p.badge === 'uncategorized' && state.uncategorized) return { n: state.uncategorized, title: `${state.uncategorized} transaction${state.uncategorized === 1 ? '' : 's'} need a category` };
  if (p.badge === 'cleanup' && state.cleanup) return { n: state.cleanup, title: `${state.cleanup} thing${state.cleanup === 1 ? '' : 's'} to look at` };
  return null;
}
function renderSidebar() {
  const cur = currentPath();
  const rail = navMode() === 'rail';
  const page = PAGES.find((p) => p.path === cur);
  topTitle.textContent = page ? page.label : '';
  const nav = h('nav.nav', { 'aria-label': 'Main' });
  for (const p of PAGES) {
    if (p.group) { nav.appendChild(h('div.nav-group', h('span', p.group))); continue; }
    if (p.hidden || (p.when && !state[p.when] && cur !== p.path)) continue;
    const b = badgeFor(p);
    nav.appendChild(h('a' + (cur === p.path ? '.active' : ''), {
      href: '#' + p.path, 'aria-current': cur === p.path ? 'page' : null,
      title: rail ? p.label + (b ? ` (${b.title})` : '') : null,
      on: { click: () => { if (drawerOpen) closeDrawer(false); } },
    }, icon(p.icon), h('span.nav-label', p.label),
    b ? h('span.badge.warn', { title: b.title, 'aria-label': b.title }, String(b.n)) : null));
  }

  const foot = h('div.sidebar-foot');
  if (state.sf && state.sf.connected) {
    const syncBtn = iconBtn('sync', state.syncing ? 'Syncing banks…' : 'Sync banks now', () => syncNow(), state.syncing ? '.spinning' : '');
    if (state.syncing) syncBtn.disabled = true;
    foot.appendChild(h('div.foot-line', syncBtn,
      h('span.foot-text', state.syncing ? 'Syncing banks…' : `Banks synced ${fmt.ago(state.sf.last_sync)}`),
      state.newTx ? h('span.badge.new', { title: 'New transactions from bank syncs since the app opened' }, `${state.newTx} new`) : null));
  } else if (state.sf) {
    foot.appendChild(h('a.connect-callout', { href: '#/settings', title: rail ? 'Connect your banks (SimpleFIN)' : null }, icon('bank'),
      h('span.foot-text', h('strong', 'Connect your banks'), h('br'), 'Daily read-only sync')));
  }
  const sy = state.sync;
  if (sy && sy.enabled) {
    const label = sy.conflict ? 'Computers: needs your choice'
      : sy.remote_newer ? 'Computers: newer data waiting'
        : sy.local_changes ? 'Computers: changes not saved yet'
          : `Computers: synced ${fmt.ago(sy.last_push_at > (sy.last_pull_at || '') ? sy.last_push_at : sy.last_pull_at)}`;
    foot.appendChild(h('a.foot-line.foot-link' + (sy.conflict || sy.remote_newer ? '.attn' : ''), { href: '#/settings', title: rail ? label : (sy.folder || null) }, icon('monitor'), h('span.foot-text', label)));
  }
  const th = THEMES[getTheme()];
  const priv = getPrivacy();
  const privBtn = iconBtn(priv ? 'eye-off' : 'eye', priv ? 'Show amounts (Shift+H)' : 'Hide amounts (Shift+H)', () => setPrivacy(!getPrivacy()));
  privBtn.setAttribute('aria-pressed', String(priv));
  const size = getTextSize(), ts = TEXT_SIZES[size];
  const sizeLabel = `Text size: ${ts.label}. Switch to ${TEXT_SIZES[ts.next].label}`;
  const sizeBtn = h('button.btn.icon.sm.ghost.text-size.' + size, { type: 'button', title: sizeLabel, 'aria-label': sizeLabel,
    on: { click: () => { setTextSize(ts.next); sidebar.querySelector('.text-size').focus(); } } }, 'A'); // the sidebar was redrawn: keep focus
  foot.appendChild(h('div.foot-actions',
    iconBtn(th.icon, `Theme: ${th.label}. Switch to ${THEMES[th.next].label}`, () => setTheme(th.next)), privBtn, sizeBtn,
    REMOTE ? h('button.btn.sm.ghost.quit', { type: 'button', on: { click: logout }, title: 'Log out on this device', 'aria-label': 'Log out' },
      icon('logout'), h('span.foot-text', 'Log out'))
      : h('button.btn.sm.ghost.quit', { type: 'button', on: { click: quit }, title: sy && sy.enabled ? 'Save to the sync folder and stop the app' : 'Stop the local server', 'aria-label': 'Quit app' },
        icon('power'), h('span.foot-text', 'Quit'))));

  const collapse = navMode() === 'drawer' ? iconBtn('x', 'Close the menu', () => closeDrawer())
    : iconBtn(rail ? 'chevron-right' : 'chevron-left', rail ? 'Expand the sidebar' : 'Collapse the sidebar to icons', toggleRail, '.rail-toggle');
  clear(sidebar, h('div.brand', h('img', { src: 'static/icon.svg', alt: '' }), h('span.brand-name', 'Finance Tracker'), h('span.spacer'), collapse), nav, foot);
}

export async function refreshStatus() {
  // The update check asks GitHub now and then, so the sidebar doesn't wait for it.
  api.get('/update/check?fetch=1').then((up) => { state.update = up; renderBanner(); }).catch(() => { /* next time */ });
  const [sf, d, sy, m, cl] = await Promise.allSettled([api.get('/simplefin/status'), api.get('/transactions?category_id=none&limit=1'), api.get('/sync/status'), meta(), api.get('/cleanup')]);
  if (m.status === 'fulfilled') state.serverVersion = m.value.version;
  if (sf.status === 'fulfilled') state.sf = sf.value;
  if (d.status === 'fulfilled') state.uncategorized = d.value.total;
  if (sy.status === 'fulfilled') state.sync = sy.value;
  if (cl.status === 'fulfilled') state.cleanup = (cl.value.summary ? cl.value.summary.groups : 0) + (cl.value.review || 0);
  renderSidebar();
  renderBanner();
}

// Sync notices shown above every page.
function renderBanner() {
  const s = state.sync;
  banner.replaceChildren();
  const box = (cls, ...kids) => banner.appendChild(h('div.callout.banner' + cls, h('div.row', icon(cls === '.warn' ? 'alert' : 'info'), ...kids)));
  const up = state.update || {};
  if (!up.dev && (up.restart_needed || (state.serverVersion && state.serverVersion !== UI_VERSION))) {
    // New code is on this PC but the running app is older: one click restarts it and reloads the page.
    box('.warn', h('span.grow', h('b', `Version ${up.on_disk || UI_VERSION} is ready. `), `Restart to finish updating (running ${state.serverVersion || up.running}). Until then some pages may show errors.`),
      h('button.btn.sm.primary', { on: { click: () => restartApp(false) } }, icon('refresh'), 'Restart now'));
  } else if (up.failed && up.behind > 0) {
    box('.warn', h('span.grow', h('b', `The update to ${up.failed.to} didn’t work. `), `${up.failed.reason || ''} You’re still on ${up.running}, and your data is fine.`),
      up.failed.mode === 'installer' ? h('a.btn.sm', { href: up.release_url, target: '_blank', rel: 'noopener' }, 'Download it yourself') : null,
      h('button.btn.sm.primary', { on: { click: () => restartApp(true) } }, icon('refresh'), 'Try again'));
  } else if (!up.dev && up.behind > 0 && !up.local_changes) {
    box('', h('span.grow', h('b', `Version ${up.latest || 'update'} is available. `), 'It downloads the new version from GitHub and restarts; your data stays as it is.'),
      h('button.btn.sm.primary', { on: { click: () => restartApp(true) } }, icon('down'), 'Update and restart'));
  }
  if (!s || !s.enabled) return;
  if (s.conflict) {
    const who = s.conflict.pushed_by || 'your other computer';
    box('.warn',
      h('span.grow', h('b', 'Both computers changed data. '), `${who} saved a copy ${fmt.ago(s.conflict.pushed_at)}, and this computer has changes too. Pick the copy to keep; the other one is saved in data\\backups.`),
      h('button.btn.sm', { on: { click: () => resolveConflict('remote') } }, `Use ${who}'s copy`),
      h('button.btn.sm', { on: { click: () => resolveConflict('local') } }, 'Keep this computer\'s copy'));
  } else if (s.remote_newer && s.remote) {
    box('', h('span.grow', `Newer data from ${s.remote.pushed_by} (saved ${fmt.ago(s.remote.pushed_at)}) is ready.`),
      h('button.btn.sm.primary', { on: { click: loadRemote } }, 'Load it'));
  }
  for (const o of s.others_active || []) {
    box('.warn', h('span.grow', h('b', `Finance Tracker is also open on ${o.machine}`), ` (active ${fmt.ago(o.heartbeat)}). Edits made on two computers at once can't be combined; quit it there before making changes here.`));
  }
  if (s.last_error && !s.conflict) box('.warn', h('span.grow', h('b', 'Sync problem: '), s.last_error));
}

async function loadRemote() {
  try {
    const r = await api.post('/sync/now');
    if (r.action === 'pulled') { location.reload(); return; }
    toast(r.action === 'conflict' ? 'This computer has changes too. Choose which copy to keep.' : 'Already up to date.');
  } catch (e) { toast(e.message, 'error'); }
  await refreshStatus();
}

async function resolveConflict(choice) {
  const msg = choice === 'remote'
    ? 'Replace this computer\'s data with the other computer\'s copy? This computer\'s current data is saved in data\\backups first.'
    : 'Overwrite the synced copy with this computer\'s data? The other computer\'s changes since the last sync will be lost (its copy is kept as finance.ftsync.prev in the sync folder).';
  if (!(await confirmBox(choice === 'remote' ? 'Use the other computer\'s copy?' : 'Keep this computer\'s copy?', msg, choice === 'remote' ? 'Use their copy' : 'Keep mine'))) return;
  try {
    const r = await api.post('/sync/resolve', { choice });
    if (r.action === 'pulled') { location.reload(); return; }
    toast('Saved this computer\'s copy to the sync folder.');
  } catch (e) { toast(e.message, 'error'); }
  await refreshStatus();
}

// The morning bank sync (daily.py) runs in the server, so a page left open checks for it when you come back to it, and
// every 10 minutes while it's showing. The Overview redraws itself; other pages offer to, so nothing you're doing moves.
async function checkForNewData() {
  if (document.hidden || state.syncing || !state.sf || !state.sf.connected) return;
  const seen = state.sf.last_sync;
  const sf = await api.get('/simplefin/status').catch(() => null);
  if (!sf || state.syncing || state.sf.last_sync !== seen || sf.last_sync === seen) return;
  state.newTx += (sf.last_result && sf.last_result.new_transactions) || 0;
  invalidate();
  await refreshStatus();
  if (currentPath() === '/' && !dialogOpen() && !typing(document.activeElement)) route();
  else toast('Your banks synced.', { kind: 'info', timeout: 10000, action: { label: 'Refresh this page', onClick: () => route() } });
}
document.addEventListener('visibilitychange', checkForNewData);
setInterval(checkForNewData, 10 * 60 * 1000);

export async function syncNow() {
  if (state.syncing) return;
  state.syncing = true;
  renderSidebar();
  try {
    const r = await api.post('/simplefin/sync');
    let msg = `Synced ${r.accounts} account(s): ${r.new_transactions} new transaction(s).`;
    if (r.matched) msg += ` Matched ${r.matched} transfer(s).`;
    if (r.new_accounts) msg += ` ${r.new_accounts} new account(s) added; check their types on Accounts.`;
    state.newTx += r.new_transactions || 0;
    toast(msg);
    for (const n of r.overrides_cleared || []) toast(`${n} is updating from SimpleFIN again, so its manual override was cleared.`, { kind: 'info', timeout: 8000 });
    for (const m of r.messages || []) toast('SimpleFIN: ' + m, 'error');
    invalidate();
  } catch (e) {
    toast(e.message, 'error');
  }
  state.syncing = false;
  await refreshStatus();
  route();
}

// Restart the app (after downloading the latest version when pull is true), then reload this page once
// the new copy answers. The server starts a helper (updater.py) that waits for it to stop and starts it again.
export async function restartApp(pull) {
  const msg = h('p.ink2', pull ? 'Downloading the latest version and restarting. This usually takes under a minute.' : 'Restarting with the new version. This takes a few seconds.');
  const screen = h('div.modal-back', h('div.modal', { role: 'alertdialog', 'aria-live': 'polite' },
    h('h2', h('span.row', h('span.spin-dot', { 'aria-hidden': 'true' }), pull ? 'Updating Finance Tracker' : 'Restarting Finance Tracker')), msg));
  document.body.appendChild(screen); // first: the download and the trial run happen before the server answers
  try {
    await api.post('/update', { pull });
  } catch (e) {
    screen.remove();
    toast(e.message, 'error');
    return;
  }
  const ping = async () => { try { const r = await fetch('/api/ping', { cache: 'no-store' }); return r.ok ? (await r.json()).version : null; } catch { return null; } };
  const started = Date.now();
  let wentDown = false;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const v = await ping();
    if (!v) wentDown = true;
    if (v && (wentDown || v !== state.serverVersion)) { location.reload(); return; }
    if (Date.now() - started > 300000) {
      clear(msg, 'It’s taking longer than usual. Open Finance Tracker from its shortcut; update.log in the data folder says what happened.');
      return;
    }
  }
}

// From another device (through Tailscale): end this device's login. The app keeps running at home.
export async function logout() {
  try { await fetch('/logout', { method: 'POST' }); } catch { /* going to the login page anyway */ }
  location.href = '/login';
}

export async function quit() {
  const r = await attempt(() => api.post('/shutdown'));
  const s = r && r.sync;
  const syncLine = !s ? null
    : s.action === 'pushed' ? 'Your changes were saved to the sync folder for your other computer.'
      : s.action === 'up_to_date' ? 'The sync folder already had your latest data.'
        : s.action === 'conflict' ? 'Not synced: both computers have changes. Open the app again to choose which copy to keep.'
          : s.action === 'error' ? `Couldn't save to the sync folder: ${s.error}` : null;
  document.getElementById('main').replaceChildren(h('div.card', h('h2', 'Finance Tracker stopped'),
    syncLine ? h('p', syncLine) : null,
    h('p.ink2', 'You can close this tab. Start it again any time from the Finance Tracker shortcut.')));
}

// ---------------------------------------------------------------- router
function currentPath() {
  const p = (location.hash || '#/').slice(1).split('?')[0];
  return PAGES.some((x) => x.path === p) ? p : '/';
}
function currentParams() {
  const q = (location.hash.split('?')[1] || '');
  return Object.fromEntries(new URLSearchParams(q));
}
// A thin bar at the top while a page takes more than 150ms to get ready.
const progress = h('div.progress', { 'aria-hidden': 'true' });
document.body.appendChild(progress);
function progressStart() {
  progress.className = 'progress';
  void progress.offsetWidth; // restart the transition from 0
  progress.className = 'progress run';
}
function progressDone() {
  if (!progress.classList.contains('run')) return;
  progress.className = 'progress done';
}

let renderSeq = 0;
let lastPath = null;
const afterRender = [];
// A page with unsaved edits can ask before it's left: setLeaveGuard(ask, isDirty). `ask` resolves true to go on.
// The guard is dropped whenever a page renders, so each page sets its own.
let leaveGuard = null, shownHash = location.hash;
export function setLeaveGuard(ask, isDirty) { leaveGuard = { ask, isDirty }; }
window.addEventListener('beforeunload', (e) => { if (leaveGuard && leaveGuard.isDirty()) { e.preventDefault(); e.returnValue = ''; } });
async function onHashChange() {
  if (leaveGuard && leaveGuard.isDirty() && location.hash !== shownHash) {
    const target = location.hash;
    history.replaceState(null, '', shownHash || '#/'); // stay put while asking
    if (!(await leaveGuard.ask())) return;
    history.replaceState(null, '', target);
  }
  route();
}

// Copy for Claude (v1.32): pages whose data can be copied as text (claude_copy.PAGES on the server).
const COPY_PATHS = new Set(['/', '/transactions', '/spending', '/budgets', '/subscriptions', '/accounts', '/housing', '/emergency',
  '/kids', '/properties', '/retired', '/advisor', '/retirement', '/whatif', '/equity', '/projections', '/cleanup']);

// Whether the In retirement page is in the menu (the `retired` setting).
export async function refreshRetired(on) { state.retired = on; renderSidebar(); }
const copyPages = () => PAGES.filter((p) => p.path && COPY_PATHS.has(p.path) && (!p.when || state[p.when]));

export async function copyForClaude(path = currentPath(), params = currentParams(), btn = null) {
  const work = async () => {
    const q = new URLSearchParams({ page: path });
    if (params.month) q.set('month', params.month);
    const textP = api.get('/export/claude?' + q);
    textP.catch(() => {}); // handled below
    let copied = false;
    try {
      // Start the copy inside the click itself (Safari on iPhone allows it only then); the text follows when it arrives.
      if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': textP.then((x) => new Blob([x.text], { type: 'text/plain' })) })]);
      } else {
        await navigator.clipboard.writeText((await textP).text);
      }
      copied = true;
    } catch { /* show the text to copy by hand */ }
    let r;
    try { r = await textP; } catch (e) { toast(e.message, 'error'); return; }
    const size = r.chars > 20000 ? ` (${Math.round(r.chars / 1000)}K characters, Claude takes it as an attachment)` : '';
    if (copied) {
      toast(`Copied this page’s data${size}. Paste it into a Claude conversation and ask away.`);
    } else {
      // No clipboard access (an older browser or a denied permission): show it to copy by hand.
      const area = h('textarea.input', { rows: 14, readonly: true, style: { width: '100%', fontFamily: 'monospace', fontSize: '12px' } }, r.text);
      setTimeout(() => area.select());
      modal('Copy for Claude', h('div.stack', h('p.small.ink2', 'Your browser didn’t allow copying. Press Ctrl+C (or long-press › Copy) to copy the selected text.'), area),
        { wide: true, actions: [{ label: 'Done', primary: true, enter: true }] });
    }
  };
  return btn ? busy(btn, work) : work();
}

// Share menus (report.js): one in the page header (Print…, Copy for Claude) and one on each section with a table or
// chart (Copy table, Print…, Copy for Claude). "The whole app" prints the pages that Copy for Claude covers.
function addShare(view, path, params, page) {
  if (page.hidden) return; // the Welcome page has nothing to share
  const ctx = { view, path, pageLabel: page.label, canClaude: COPY_PATHS.has(path), copyForClaude: () => copyForClaude(path, params),
    pages: copyPages() };
  const menu = shareMenu(ctx);
  const head = view.querySelector('.page-head');
  if (head) head.appendChild(menu);
  else view.prepend(h('div.row.copy-claude-row', h('span.spacer'), menu));
  addShareMenus(ctx);
}
export async function printCurrentPage() {
  const view = document.querySelector('#main > .page');
  const page = PAGES.find((p) => p.path === currentPath());
  if (view && page) printDialog({ view, path: page.path, pageLabel: page.label, pages: copyPages() });
}

let setupChecked = false;
export async function route() {
  hideTip();
  leaveGuard = null;
  shownHash = location.hash;
  const seq = ++renderSeq;
  // A brand-new household (no accounts, no transactions, setup not finished) starts on the Welcome page.
  // Asked alongside loading the page's code, so it holds nothing up.
  const setup = setupChecked ? null : api.get('/setup').catch(() => null);
  setupChecked = true;
  if (/^#\/(projects|areas)(\?|$)/.test(location.hash)) { location.replace('#/properties' + (location.hash.split('?')[1] ? '?' + location.hash.split('?')[1] : '')); return; } // earlier names of the Properties page
  const path = currentPath();
  const pathChanged = path !== lastPath; // month arrows etc. only change params: keep the scroll position then
  const page = PAGES.find((p) => p.path === path);
  renderSidebar();
  const main = document.getElementById('main');
  main.setAttribute('aria-busy', 'true');
  const barTimer = setTimeout(progressStart, 150);
  const finish = () => { clearTimeout(barTimer); progressDone(); main.removeAttribute('aria-busy'); };
  // If the page takes more than 120ms, its outline shows meanwhile (its own skeletonView, or the title and grey blocks).
  let mod = null;
  const skelTimer = pathChanged
    ? setTimeout(() => { if (seq === renderSeq) main.replaceChildren(banner, mod && mod.skeletonView ? mod.skeletonView() : pageSkeleton(page.label)); }, 120) : null;
  try {
    const [loaded, st] = await Promise.all([import(page.mod), setup]);
    mod = loaded;
    if (seq !== renderSeq) { clearTimeout(barTimer); clearTimeout(skelTimer); return; }
    if (st && st.retired && !state.retired) refreshRetired(true);
    if (st && !st.done && path !== '/welcome') { clearTimeout(skelTimer); finish(); location.replace('#/welcome'); return; }
    const view = h('div.page' + (pathChanged ? '.enter' : ''));
    try { await mod.render(view, currentParams()); } finally { clearTimeout(skelTimer); }
    if (seq !== renderSeq) { clearTimeout(barTimer); return; }
    addShare(view, path, currentParams(), page);
    main.replaceChildren(banner, view);
    document.title = `${page.label} · Finance Tracker`;
    if (pathChanged) {
      window.scrollTo(0, 0);
      // Move focus to the new page's title so screen readers announce it (without showing a ring).
      const h1 = view.querySelector('h1');
      if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
    }
    lastPath = path;
    finish();
    countUp(view);
    while (afterRender.length) afterRender.shift()();
  } catch (e) {
    console.error(e);
    clearTimeout(skelTimer);
    if (seq !== renderSeq) { clearTimeout(barTimer); return; }
    finish();
    main.replaceChildren(banner, h('div.page', h('div.card', h('h2', 'This page hit an error'), h('p.ink2', e.message || String(e)),
      h('button.btn', { on: { click: () => route() } }, 'Try again'))));
  }
}
// go(path) navigates; `then` runs once the page has rendered (e.g. focus its search box).
export function go(path, then) {
  if (then) afterRender.push(then);
  if (location.hash === '#' + path) route(); else location.hash = '#' + path;
}

// ---------------------------------------------------------------- keyboard shortcuts
const typing = (el) => el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
const keyHint = h('div.key-hint', { 'aria-hidden': 'true' });
document.body.appendChild(keyHint);
let gPending = null;
function showHint(text) { clear(keyHint, h('kbd', 'g'), ' ', text); keyHint.classList.add('on'); }
function hideHint() { keyHint.classList.remove('on'); }

function focusSearch() {
  const el = document.querySelector('#main [data-shortcut="search"]');
  if (el) { el.focus(); el.select(); }
}
export function openSearch(q) {
  if (currentPath() === '/transactions' && q === undefined) {
    if (document.querySelector('#main [data-shortcut="search"]')) focusSearch();
    else afterRender.push(focusSearch); // the page is still loading
    return;
  }
  go('/transactions' + (q ? '?q=' + encodeURIComponent(q) : ''), focusSearch);
}
function stepMonth(dir) {
  const b = document.querySelector(`#main .month-nav .month-${dir}`);
  if (b && !b.disabled) b.click();
}

export function showShortcuts() {
  const row = (keys, label) => h('div.sc-row', h('span.sc-keys', keys.map((k) => h('kbd', k))), h('span', label));
  const pages = PAGES.filter((p) => p.key).map((p) => row(['g', p.key], p.label));
  return modal('Keyboard shortcuts', h('div.sc-sheet',
    h('div', h('h3', 'Anywhere'),
      row(['Ctrl', 'K'], 'Search and commands'), row(['/'], 'Search transactions'), row(['?'], 'This list'),
      row(['['], 'Previous month (Overview, Budgets)'), row([']'], 'Next month'), row(['Shift', 'H'], 'Hide or show amounts'), row(['Esc'], 'Close a dialog or menu'),
      h('h3', { style: { marginTop: '14px' } }, 'On Transactions'), row(['j'], 'Next row'), row(['k'], 'Previous row'), row(['x'], 'Select the row'), row(['e'], 'Edit the row'), row(['c'], 'Change its category')),
    h('div', h('h3', 'Go to a page'), pages)), { actions: [{ label: 'Close', primary: true }] });
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  // Ctrl+K works even while typing (it never types anything).
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
    if (document.querySelector('.palette-back')) return;
    e.preventDefault();
    openPalette();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || dialogOpen() || drawerOpen) return;
  if (gPending) {
    clearTimeout(gPending); gPending = null; hideHint();
    const p = PAGES.find((x) => x.key === e.key.toLowerCase());
    if (p) { e.preventDefault(); go(p.path); }
    return;
  }
  if (e.key === 'g') { gPending = setTimeout(() => { gPending = null; hideHint(); }, 1000); showHint('then a letter…'); return; }
  if (e.key === '/') { e.preventDefault(); openSearch(); return; }
  if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }
  if (e.key === 'H' && e.shiftKey) { e.preventDefault(); setPrivacy(!getPrivacy()); return; }
  if (e.key === '[') { stepMonth('prev'); return; }
  if (e.key === ']') { stepMonth('next'); }
});

// ---------------------------------------------------------------- command palette
async function snapshotNow() {
  const [plan, accts] = await Promise.all([api.get('/settings/plan'), api.get('/accounts')]);
  const { snapshotPayload } = await import('./plan.js');
  await attempt(() => api.post('/snapshots', { kind: 'manual', label: `Snapshot ${fmt.date(new Date().toISOString().slice(0, 10))}`, ...snapshotPayload(plan, accts) }), 'Retirement snapshot saved');
  if (currentPath() === '/retirement') route();
}
export async function openPalette() {
  const { palette } = await import('./palette.js');
  const commands = [
    ...PAGES.filter((p) => p.path && !p.hidden).map((p) => ({ label: `Go to ${p.label}`, icon: p.icon, keys: ['g', p.key], run: () => go(p.path) })),
    ...(state.sf && state.sf.connected ? [{ label: 'Sync banks now', icon: 'sync', run: syncNow }] : []),
    { label: 'Add a transaction', icon: 'plus', run: () => go('/transactions?add=1') },
    { label: 'Import a statement', icon: 'upload', run: () => go('/import') },
    { label: 'Take a retirement snapshot', icon: 'trend', run: snapshotNow },
    ...(COPY_PATHS.has(currentPath()) ? [{ label: 'Copy this page for Claude', icon: 'copy', run: () => copyForClaude() }] : []),
    { label: 'Print…', icon: 'printer', run: () => printCurrentPage() },
    ...Object.entries(THEMES).filter(([t]) => t !== getTheme()).map(([t, v]) => ({ label: `Switch to ${v.label.toLowerCase()} theme`, icon: v.icon, run: () => setTheme(t) })),
    ...Object.entries(TEXT_SIZES).filter(([s]) => s !== getTextSize()).map(([s, v]) => ({ label: `Text size: ${v.label}`, icon: 'text', run: () => setTextSize(s) })),
    { label: getPrivacy() ? 'Show amounts' : 'Hide amounts', icon: getPrivacy() ? 'eye' : 'eye-off', keys: ['Shift', 'H'], run: () => setPrivacy(!getPrivacy()) },
    { label: 'Keyboard shortcuts', icon: 'keyboard', keys: ['?'], run: showShortcuts },
    REMOTE ? { label: 'Log out', icon: 'logout', run: logout } : { label: 'Quit app', icon: 'power', run: quit },
  ];
  palette(commands, { search: (q) => openSearch(q) });
}

// The first time the app opens in a new calendar year, keep a "Start of <year>" snapshot of the retirement
// plan. The projection engine runs here in the browser, so the shell computes it and the server stores it.
async function annualSnapshot() {
  try {
    if (!(await api.get('/snapshots/annual-needed')).needed) return;
    const [plan, accts] = await Promise.all([api.get('/settings/plan'), api.get('/accounts')]);
    const { snapshotPayload } = await import('./plan.js');
    await api.post('/snapshots', { kind: 'annual', ...snapshotPayload(plan, accts) });
  } catch { /* an older server or no plan yet: try again next launch */ }
}

window.addEventListener('hashchange', onHashChange);
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (getTheme() === 'system') route(); });
applyNavMode();
// The page and the sidebar's status load side by side, so the first page shows as soon as it can.
Promise.all([route(), refreshStatus()]).then(annualSnapshot).then(() => import('./palette.js')); // preload so Ctrl+K opens at once
