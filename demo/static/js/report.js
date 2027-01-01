// Share menus (v1.41): every section (card) with a table or chart, and every page header, gets one menu with
// Copy table, Print… and Copy for Claude. Print… asks what to print: just this section (the default from a section),
// the whole page, or the whole app (pages picked in the dialog, rendered off screen one after another).
// A card can give a tailored report with card(title, { report }); otherwise the card is copied / printed as it is on
// screen, with buttons removed, selects and inputs turned into their values, and every row shown.
import { h, add, clear, fmt, todayISO, toast, modal, menuButton } from './ui.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

// ------------------------------------------------------------------ tailored reports
// r = { title, sub, cols: [{ label, num }], rows: [{ cells, bold }], foot: [[...]], chart: element holding an svg, legend }
// Text a spreadsheet would run as a formula (a bank description starting with = + - @) gets a leading ', so Excel and
// Google Sheets show it as plain text; amounts like -45.20 or −$45 stay as they are.
export const safeCell = (t) => { const s = String(t ?? ''); return /^[=+@\t\r]|^-(?![\d.,$ ])/.test(s) ? "'" + s : s; };
export function reportTable(r, forCopy = false) {
  const show = (t) => (forCopy ? safeCell(t) : (t ?? ''));
  const cell = (tag, text, i) => h(tag, { style: forCopy && r.cols[i]?.num ? { textAlign: 'right' } : null, class: r.cols[i]?.num ? 'num' : null }, show(text));
  return h('table', forCopy ? { border: '1', cellpadding: '4', style: { borderCollapse: 'collapse' } } : null,
    h('thead', h('tr', r.cols.map((c, i) => cell('th', c.label, i)))),
    h('tbody', r.rows.map((row) => h('tr' + (row.bold ? '.b' : ''), row.cells.map((t, i) => (row.bold && forCopy ? h('td', { class: r.cols[i]?.num ? 'num' : null }, h('b', show(t))) : cell('td', t, i)))))),
    r.foot && r.foot.length ? h('tfoot', r.foot.map((f) => h('tr', f.map((t, i) => (forCopy ? h('td', h('b', show(t))) : cell('td', t, i)))))) : null);
}
const tsvOf = (rows) => rows.map((row) => row.map((t) => safeCell(String(t ?? '').replace(/\t|\r?\n/g, ' ').trim())).join('\t')).join('\n');

async function toClipboard(html, text, what = 'Copied') {
  try {
    if (window.ClipboardItem && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    } else await navigator.clipboard.writeText(text);
    toast(`${what}. Paste it into Excel, Word, Google Docs or an email.`);
  } catch { toast('Couldn’t copy here. Use Print instead.', { kind: 'warn' }); }
}

function cloneSvg(svg) {
  const c = svg.cloneNode(true);
  const w = svg.getAttribute('width') || svg.clientWidth, ht = svg.getAttribute('height') || svg.clientHeight;
  if (w && ht && !svg.getAttribute('viewBox')) c.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(ht)}`);
  c.removeAttribute('width'); c.removeAttribute('height');
  c.setAttribute('preserveAspectRatio', 'xMinYMin meet');
  return c;
}

function reportBlock(r) {
  const svg = r.chart?.querySelector('svg');
  return h('div.pr-section' + (r.cols.length > 7 ? '.wide' : ''), h('h2', r.title), r.sub ? h('p.pr-sub', r.sub) : null,
    r.legend ? r.legend.cloneNode(true) : null, svg ? h('div.pr-chart', cloneSvg(svg)) : null, reportTable(r));
}

// ------------------------------------------------------------------ cards and pages as they are on screen
// A copy of `node` fit for paper: no buttons or menus, selects / inputs as their values, every row shown, charts scalable.
export function printableClone(node) {
  const c = node.cloneNode(true);
  const pair = (sel) => [node.querySelectorAll(sel), c.querySelectorAll(sel)];
  const [oSvg, cSvg] = pair('svg');
  cSvg.forEach((s, i) => { if (s.closest('button, .icon, .menu-wrap') || !oSvg[i] || (oSvg[i].clientWidth || 0) < 40) return; s.replaceWith(cloneSvg(oSvg[i])); });
  const [oSel, cSel] = pair('select');
  cSel.forEach((s, i) => s.replaceWith(h('span.pr-val', oSel[i]?.selectedOptions?.[0]?.textContent || '')));
  const [oIn, cIn] = pair('input, textarea');
  cIn.forEach((x, i) => {
    const o = oIn[i];
    if (!o) { x.remove(); return; }
    if (o.type === 'checkbox' || o.type === 'radio') {
      if (o.closest('td.cb, th.cb') || o.dataset.noprint !== undefined) x.remove(); else x.replaceWith(h('span.pr-val', o.checked ? '☑ ' : '☐ '));
    } else if (o.type === 'range') x.remove();
    else if (o.type === 'date') x.replaceWith(h('span.pr-val', o.value ? fmt.date(o.value) : ''));
    else x.replaceWith(h('span.pr-val', o.value || ''));
  });
  c.querySelectorAll('td.cb, th.cb').forEach((x) => x.remove());
  c.querySelectorAll('tr.hidden').forEach((x) => x.classList.remove('hidden'));
  c.querySelectorAll('button, .actions, .menu-wrap, .show-more-row, .bulk-bar, .bulk-bar-slot, .filter-bar, .filter-chips, kbd, .skel, .hidden, [data-noprint], .toast, .copy-claude-row, .page-share').forEach((x) => x.remove());
  c.querySelectorAll('a').forEach((a) => a.removeAttribute('href'));
  c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id'));
  c.classList.remove('enter');
  return c;
}

const cardTitle = (el) => el.querySelector(':scope > .card-head h2')?.textContent || '';
const cardSub = (el) => el.querySelector(':scope > .card-head .sub')?.textContent || '';

// The text of a table cell as shown: a select's choice, an input's value, otherwise the visible text on one line.
function cellText(td) {
  const sel = td.querySelector('select');
  if (sel) return sel.selectedOptions[0]?.textContent || '';
  const inp = td.querySelector('input:not([type=checkbox]):not([type=radio])');
  if (inp) return inp.value;
  return (td.innerText || td.textContent || '').split('\n').map((s) => s.trim()).filter(Boolean).join(' · ');
}

// Copy a card: its tailored report, or its tables as they are (all rows), or its text.
export async function copySection(el) {
  const title = cardTitle(el), sub = cardSub(el);
  if (el.reportFn) {
    const r = el.reportFn();
    const text = `${r.title}${r.sub ? ' · ' + r.sub : ''}\n` + tsvOf([r.cols.map((x) => x.label), ...r.rows.map((x) => x.cells), ...(r.foot || [])]);
    await toClipboard(h('div', h('p', h('b', r.title), r.sub ? ` · ${r.sub}` : ''), reportTable(r, true)).outerHTML, text, 'Copied the table');
    return;
  }
  const tables = [...el.querySelectorAll('table')];
  const head = title + (sub ? ' · ' + sub : '');
  if (!tables.length) {
    const text = (el.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    await toClipboard(h('div', h('pre', text)).outerHTML, text, 'Copied the text');
    return;
  }
  const hidden = [...el.querySelectorAll('tr.hidden')];
  hidden.forEach((tr) => tr.classList.remove('hidden')); // read the rows "Show all" would show
  const parts = tables.map((t) => [...t.rows].filter((tr) => !tr.querySelector('td[colspan]') || tr.cells.length > 1 || tr.innerText.trim())
    .map((tr) => [...tr.cells].filter((c) => !c.classList.contains('cb')).map(cellText)));
  hidden.forEach((tr) => tr.classList.add('hidden'));
  const text = [head, ...parts.map(tsvOf)].join('\n\n');
  const html = h('div', h('p', h('b', title), sub ? ` · ${sub}` : ''), parts.map((rows) => h('table', { border: '1', cellpadding: '4', style: { borderCollapse: 'collapse' } },
    rows.map((cells, i) => h('tr', cells.map((t) => h(i === 0 ? 'th' : 'td', safeCell(t)))))))).outerHTML;
  await toClipboard(html, text, tables.length > 1 ? `Copied ${tables.length} tables` : 'Copied the table');
}

const sectionBlock = (el) => (el.reportFn ? reportBlock(el.reportFn()) : h('div.pr-section', printableClone(el)));

// ------------------------------------------------------------------ printing
function print(blocks, { title }) {
  const box = h('div.print-report.pr-full',
    h('div.pr-top', h('span', title ? `Finance Tracker · ${title}` : 'Finance Tracker'), h('span', `Printed ${fmt.date(todayISO())}`)), blocks);
  document.body.appendChild(box);
  document.body.classList.add('printing-report');
  const theme = document.documentElement.dataset.theme;
  document.documentElement.dataset.theme = 'light'; // charts' colors come from the light theme on paper
  let done = false;
  const finish = () => {
    if (done) return; done = true;
    box.remove(); document.body.classList.remove('printing-report');
    if (theme) document.documentElement.dataset.theme = theme; else delete document.documentElement.dataset.theme;
    window.removeEventListener('afterprint', finish);
  };
  window.addEventListener('afterprint', finish);
  window.print();
  setTimeout(finish, 1500); // afterprint doesn't fire everywhere
}

// Render a page off screen (no animations), wait for its charts, and return a printable copy.
async function renderOffscreen(page) {
  const host = h('div', { style: { position: 'fixed', left: '-20000px', top: '0', width: '1040px' }, 'aria-hidden': 'true' });
  const view = h('div.page');
  document.body.appendChild(add(host, view));
  const root = document.documentElement, motion = root.dataset.motion;
  root.dataset.motion = 'reduce';
  try {
    const mod = await import(page.mod);
    await mod.render(view, {});
    await Promise.all([...view.querySelectorAll('.later')].map((b) => b.ready)); // parts that fill in later
    await frames(); await wait(350); await frames();
    return printableClone(view);
  } catch (e) {
    return h('div.pr-section', h('h1', page.label), h('p', `Couldn’t include this page: ${e.message}`));
  } finally {
    if (motion) root.dataset.motion = motion; else delete root.dataset.motion;
    host.remove();
  }
}

// The Print… dialog. scope: 'section' | 'page'. `pages` = [{ path, label, mod }] for the whole-app choice.
export async function printDialog({ section = null, view, pageLabel, pages, path }) {
  const radios = [];
  const choice = (value, label, hint, checked) => {
    const r = h('input', { type: 'radio', name: 'pr-scope', value, checked });
    radios.push(r);
    return h('label.check.pr-choice', { style: { alignItems: 'flex-start' } }, r, h('span', h('strong', label), h('div.small.muted', hint)));
  };
  const DEFAULT_OFF = new Set(['/transactions', '/cleanup']);
  const boxes = pages.map((p) => [p, h('input', { type: 'checkbox', checked: !DEFAULT_OFF.has(p.path) })]);
  const pageList = h('div.pr-pages', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: '4px 14px', margin: '6px 0 0 26px' } },
    boxes.map(([p, cb]) => h('label.check.small', cb, p.label)));
  const body = h('div.stack',
    section ? choice('section', 'Just this section', cardTitle(section) || 'The section you picked', true) : null,
    choice('page', 'This whole page', pageLabel, !section),
    choice('app', 'The whole app', 'The pages ticked below, one after another (Transactions is long, so it starts unticked)', false),
    pageList);
  const syncList = () => { pageList.style.opacity = radios.find((r) => r.value === 'app').checked ? '1' : '.45'; };
  radios.forEach((r) => r.addEventListener('change', syncList));
  syncList();
  const ok = await modal('Print', body, { actions: [{ label: 'Cancel', value: false }, { label: 'Print', primary: true, value: true, enter: true }] });
  if (!ok) return;
  const scope = radios.find((r) => r.checked)?.value || 'page';
  if (scope === 'section' && section) { print([sectionBlock(section)], { title: pageLabel }); return; }
  if (scope === 'page') { print([h('div.pr-page', printableClone(view))], { title: pageLabel }); return; }
  const picked = boxes.filter(([, cb]) => cb.checked).map(([p]) => p);
  if (!picked.length) { toast('Tick at least one page.', { kind: 'warn' }); return; }
  toast(`Getting ${picked.length} pages ready to print…`, { kind: 'info', timeout: 4000 });
  const out = [];
  for (const p of picked) out.push(p.path === path ? printableClone(view) : await renderOffscreen(p));
  const cover = h('div.pr-cover', h('h1', 'Finance Tracker report'), h('p.pr-sub', `Printed ${fmt.date(todayISO(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`),
    h('ol', picked.map((p) => h('li', p.label))));
  print([cover, ...out.map((v) => h('div.pr-page.pr-break', v))], { title: 'Full report' });
}

// ------------------------------------------------------------------ the menus
// ctx = { view, path, pageLabel, pages, canClaude, copyForClaude }
export function shareMenu(ctx, section = null) {
  const items = () => {
    const tables = section ? section.querySelectorAll('table').length : 0;
    return [
      section ? { label: section.reportFn || tables ? 'Copy table' : 'Copy text', hint: 'Paste into Excel, Word or an email', icon: 'copy', onClick: () => copySection(section) } : null,
      { label: 'Print…', hint: section ? 'This section, the page or the whole app' : 'This page or the whole app', icon: 'printer',
        onClick: () => printDialog({ section, view: ctx.view, pageLabel: ctx.pageLabel, pages: ctx.pages, path: ctx.path }) },
      ctx.canClaude ? { label: 'Copy for Claude', hint: 'This page’s data, to paste into Claude', icon: 'sparkle', onClick: () => ctx.copyForClaude() } : null,
    ];
  };
  return section
    ? menuButton('', items, { iconName: 'share', ariaLabel: `Share ${cardTitle(section) || 'this section'}`, title: 'Copy, print or copy for Claude', cls: '.sm.ghost.share-btn' })
    : menuButton('Share', items, { iconName: 'share', cls: '.sm.page-share' });
}

// Give every titled card with a table, a chart or a tailored report its Share menu (again when the page redraws).
export function addShareMenus(ctx) {
  const run = () => {
    for (const el of ctx.view.querySelectorAll('section.card')) {
      if (el.shareAdded) continue;
      const head = el.querySelector(':scope > .card-head');
      if (!head || !(el.reportFn || el.querySelector('table, .chart svg, svg.chart'))) continue;
      el.shareAdded = true;
      let actions = head.querySelector(':scope > .actions');
      if (!actions) { actions = h('div.actions'); head.appendChild(actions); }
      actions.appendChild(shareMenu(ctx, el));
    }
  };
  run();
  let t;
  const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!ctx.view.isConnected) { mo.disconnect(); return; } run(); }, 60); });
  mo.observe(ctx.view, { childList: true, subtree: true });
}
