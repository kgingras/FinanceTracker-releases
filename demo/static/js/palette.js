// Command palette (Ctrl+K): type to filter pages and actions, arrows to move, Enter to run, Esc to close.
// The last row always offers to search transactions for what was typed.
import { h, clear, icon } from './ui.js';

// Subsequence match: every typed letter must appear in order. Higher is better; null = no match.
// Rewards matches at the start of words and runs of consecutive letters.
export function score(text, query) {
  const t = text.toLowerCase(), q = query.toLowerCase().trim();
  if (!q) return 0;
  let s = 0, ti = 0, run = 0;
  for (const ch of q) {
    if (ch === ' ') { run = 0; continue; }
    const at = t.indexOf(ch, ti);
    if (at < 0) return null;
    const wordStart = at === 0 || t[at - 1] === ' ';
    run = at === ti ? run + 1 : 1;
    s += 1 + (wordStart ? 3 : 0) + run * 0.5 - Math.min(at - ti, 10) * 0.1;
    ti = at + 1;
  }
  if (t.includes(q)) s += 5; // a plain substring beats a scattered match
  return s;
}

let open = false;
export function palette(commands, { search } = {}) {
  if (open) return;
  open = true;
  const opener = document.activeElement;
  let shown = [], sel = 0;
  const input = h('input.palette-input', { type: 'text', placeholder: 'Go to a page, run an action, or search transactions…', 'aria-label': 'Search pages and actions',
    role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'palette-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' });
  const list = h('div.palette-list#palette-list', { role: 'listbox', 'aria-label': 'Results' });
  const box = h('div.palette', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search and commands' },
    h('div.palette-search', icon('search'), input, h('kbd', 'Esc')), list);
  const back = h('div.modal-back.palette-back', { on: { mousedown: (e) => { if (e.target === back) close(); } } }, box);

  function close() {
    if (!open) return;
    open = false;
    back.remove();
    if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  }
  function run(item) { close(); if (item) item.run(); }

  function draw() {
    const q = input.value.trim();
    shown = q ? commands.map((c) => ({ c, s: score(c.label, q) })).filter((x) => x.s !== null).sort((a, b) => b.s - a.s).map((x) => x.c) : commands.slice();
    if (q && search) shown.push({ label: `Search transactions for “${q}”`, icon: 'list', run: () => search(q) });
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    clear(list, shown.length ? shown.map((c, i) => h('div.palette-item' + (i === sel ? '.on' : ''), {
      role: 'option', id: `pal-${i}`, 'aria-selected': String(i === sel),
      on: { mousemove: () => { if (sel !== i) { sel = i; mark(); } }, click: () => run(c) },
    }, icon(c.icon || 'chevron-right'), h('span.palette-label', c.label),
    c.keys ? h('span.palette-keys', c.keys.map((k) => h('kbd', k))) : null)) : h('div.palette-none', 'Nothing matches.'));
    mark();
  }
  function mark() {
    [...list.children].forEach((el, i) => { el.classList.toggle('on', i === sel); el.setAttribute('aria-selected', String(i === sel)); });
    input.setAttribute('aria-activedescendant', shown.length ? `pal-${sel}` : '');
    const el = list.children[sel];
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
  input.addEventListener('input', () => { sel = 0; draw(); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + shown.length) % Math.max(1, shown.length); mark(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(shown[sel]); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') e.preventDefault(); // focus stays in the search box
  });
  document.body.appendChild(back);
  draw();
  input.focus();
}
