// DOM + formatting helpers. h() never uses innerHTML for data, so names from banks/CSVs are always inert text.

// Text size (textsize.js): font sizes, and the px widths given to fields and columns, grow with the text.
const scaled = (prop, val) => ((prop === 'fontSize' || (prop === 'width' && parseFloat(val) >= 50)) && /^[\d.]+px$/.test(val) ? `calc(${val} * var(--text))` : val);
export function h(tag, attrs, ...children) {
  const m = tag.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) {
    for (const part of m[2].match(/[.#][\w-]+/g)) {
      if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
    }
  }
  if (attrs !== undefined && attrs !== null && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
    else if (k === 'style' && typeof v === 'object') {
      for (const [p, val] of Object.entries(v)) if (p.startsWith('--')) el.style.setProperty(p, val); else el.style[p] = scaled(p, val); // custom properties need setProperty
    }
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el, ...children) { el.replaceChildren(); append(el, children); return el; }
// Like el.append(), but skips null/false (native append would print the word "null").
export function add(el, ...children) { append(el, children); return el; }

// ---------------------------------------------------------------- icons (inline SVG, static markup only)
const ICONS = {
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>',
  house: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  pie: '<path d="M21 12A9 9 0 1 1 12 3v9z"/><path d="M15 3.5A9 9 0 0 1 20.5 9H15z"/>',
  bank: '<path d="M3 10l9-6 9 6"/><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v4h16v-4"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>',
  sync: '<path d="M21 12a9 9 0 0 1-15.5 6.3L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.3L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  down: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  fork: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="5" r="2"/><circle cx="12" cy="19" r="2"/><path d="M6 7v2a4 4 0 0 0 4 4h4a4 4 0 0 0 4-4V7M12 13v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'chevron-up': '<path d="M6 15l6-6 6 6"/>',
  'arrow-up-right': '<path d="M7 17L17 7M8 7h9v9"/>',
  'arrow-down-right': '<path d="M7 7l10 10M17 8v9H8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.6v.4"/>',
  alert: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  text: '<path d="M5 20 12 4l7 16M7.6 14h8.8"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  command: '<path d="M15 6a3 3 0 1 1 3 3H6a3 3 0 1 1 3-3v12a3 3 0 1 1-3-3h12a3 3 0 1 1-3 3z"/>',
  keyboard: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10.5 10h.01M14.5 10h.01M17.5 10h.01M7.5 14h9"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z"/>',
  wallet: '<path d="M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12v3"/><path d="M16 13.5h.01"/>',
  share: '<path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  piggy: '<path d="M5 11a7 6 0 0 1 12-3h2l-.5 3 1.5 1v3l-2 .5-1.5 2.5V20h-3v-1.5h-4V20H6.5v-2.5A6 6 0 0 1 5 11z"/><path d="M5 11H3M15 11h.01"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  kids: '<circle cx="8" cy="6" r="2.5"/><circle cx="16.5" cy="9.5" r="2"/><path d="M4 21v-5a4 4 0 0 1 8 0v5M13 21v-3.5a3.5 3.5 0 0 1 7 0V21"/>',
};
export function icon(name) {
  const span = document.createElement('span');
  span.innerHTML = `<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`; // static strings only
  return span.firstChild;
}

// True when Windows asks for less animation. Check it before any d3 transition or count-up.
// Settings > Appearance can override Windows: data-motion="reduce" (always) or "full" (never reduce).
export const reduceMotion = () => {
  const m = document.documentElement.dataset.motion;
  return m === 'reduce' || (m !== 'full' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
};

// ---------------------------------------------------------------- formatting
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const MINUS = '−';
const minus = (s) => (s[0] === '-' ? MINUS + s.slice(1) : s); // one minus sign everywhere (a true minus, not a hyphen)
// Axis labels in $K / $M with `d` decimals; trailing ".0" dropped.
function axisLabel(v, d) {
  const a = Math.abs(v), s = v < 0 ? MINUS : '';
  if (a >= 1e6) return `${s}$${+(a / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `${s}$${+(a / 1e3).toFixed(d)}K`;
  return `${s}$${Math.round(a)}`;
}
export const fmt = {
  money: (v) => (v === null || v === undefined || isNaN(v) ? '—' : minus(usd.format(v))),
  money0: (v) => (v === null || v === undefined || isNaN(v) ? '—' : minus(usd0.format(Math.round(v) === 0 ? 0 : v))),
  compact(v) {
    if (v === null || v === undefined || isNaN(v)) return '—';
    const a = Math.abs(v), s = v < 0 ? '−' : '';
    if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(a >= 1e10 ? 1 : 2)}B`;
    if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M`;
    if (a >= 1e4) return `${s}$${Math.round(a / 1e3)}K`;
    if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
    return `${s}$${Math.round(a)}`;
  },
  axis(v) { return axisLabel(v, Math.abs(v) >= 1e6 ? 1 : 0); },
  // A formatter for these ticks: the fewest decimals that keep every label different ($2K, $2.5K, $3K).
  axisFor(ticks) {
    for (const d of [0, 1, 2]) {
      const labels = ticks.map((t) => axisLabel(t, d));
      if (new Set(labels).size === labels.length) return (v) => axisLabel(v, d);
    }
    return (v) => axisLabel(v, 2);
  },
  pct: (v, d = 0) => (v === null || v === undefined || isNaN(v) ? '—' : `${(v * 100).toFixed(d)}%`),
  signed: (v) => (v === null || v === undefined ? '—' : (Math.round(v) > 0 ? '+' : Math.round(v) < 0 ? MINUS : '') + usd0.format(Math.abs(v))),
  date(iso, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
    if (!iso) return '—';
    const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
    return isNaN(d) ? iso : d.toLocaleDateString('en-US', opts);
  },
  month(ym, long = false) {
    const d = new Date(ym + '-15T12:00:00');
    if (long) return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    // "Nov ’26", not "Nov 26", which reads like the 26th of November
    return `${d.toLocaleDateString('en-US', { month: 'short' })} ’${String(d.getFullYear()).slice(2)}`;
  },
  ago(iso) {
    if (!iso) return 'never';
    const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
    const days = Math.floor((Date.now() - d) / 864e5);
    if (days <= 0) return iso.length > 10 ? 'today ' + d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : 'today';
    if (days === 1) return 'yesterday';
    if (days < 45) return `${days} days ago`;
    return fmt.date(iso);
  },
};

export function parseNum(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/[$,\s]/g, '');
  if (s === '' || s === '-') return null;
  const n = Number(s);
  return isNaN(n) ? null : n;
}

export const todayISO = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
export const thisMonth = () => todayISO().slice(0, 7);

// ---------------------------------------------------------------- feedback
// toast(msg) / toast(msg, 'error') / toast(msg, { kind: 'error' | 'info', action: { label, onClick }, timeout, onExpire }).
// Hovering pauses the timer; at most three show at once. Returns { close }.
const TOAST_ICON = { error: 'alert', info: 'info', '': 'check' };
export function toast(msg, opts = {}) {
  if (typeof opts === 'string') opts = { kind: opts };
  const { kind = '', action = null } = opts;
  const box = document.getElementById('toasts');
  const isErr = kind === 'error';
  let left = opts.timeout ?? (action ? 6000 : isErr ? 7000 : 3500);
  let timer = null, started = 0, closed = false;
  const close = (byAction = false) => {
    if (closed) return;
    closed = true; clearTimeout(timer);
    t.classList.add('leave');
    setTimeout(() => t.remove(), 220);
    if (!byAction && opts.onExpire) opts.onExpire();
  };
  const t = h('div.toast' + (kind ? '.' + kind : ''), { role: isErr ? 'alert' : 'status' },
    icon(TOAST_ICON[kind] || 'check'),
    h('div.toast-msg', msg),
    action ? h('button.toast-action', { type: 'button', on: { click: () => { close(true); action.onClick(); } } }, action.label) : null,
    h('button.toast-x', { type: 'button', 'aria-label': 'Dismiss', on: { click: () => close() } }, icon('x')));
  const run = () => { started = Date.now(); timer = setTimeout(() => close(), left); };
  t.addEventListener('pointerenter', () => { clearTimeout(timer); left = Math.max(1500, left - (Date.now() - started)); });
  t.addEventListener('pointerleave', run);
  box.appendChild(t);
  const shown = [...box.querySelectorAll('.toast:not(.leave)')];
  if (shown.length > 3) shown[0].querySelector('.toast-x').click();
  run();
  return { close };
}

// Removal with an Undo instead of a confirm, for small things that are easy to put back.
// `remove()` takes it out (and saves); `restore()` puts it back (and saves). Only shows the toast.
export function undoToast(text, restore) {
  return toast(text, { kind: 'info', action: { label: 'Undo', onClick: restore }, timeout: 6000 });
}

// Run `work` with the button disabled; a spinner appears if it takes more than 150ms.
export async function busy(btn, work) {
  if (!btn || btn.disabled) return undefined;
  btn.disabled = true;
  const t = setTimeout(() => btn.classList.add('busy'), 150);
  try { return await (typeof work === 'function' ? work() : work); } finally {
    clearTimeout(t); btn.classList.remove('busy'); btn.disabled = false;
  }
}

// "Saving…" → "Saved ✓" (fades) → "Couldn't save. Retry". One widget for every autosave page, in the page head.
export function saveStatus() {
  const el = h('span.save-status', { role: 'status', 'aria-live': 'polite' });
  let fade = null;
  const api = {
    el,
    saving() { clearTimeout(fade); el.className = 'save-status'; clear(el, 'Saving…'); },
    saved() {
      clearTimeout(fade); el.className = 'save-status ok'; clear(el, icon('check'), 'Saved');
      fade = setTimeout(() => el.classList.add('faded'), 2000);
    },
    failed(retry) {
      clearTimeout(fade); el.className = 'save-status bad';
      clear(el, 'Couldn’t save.', retry ? h('button.btn.sm.ghost', { type: 'button', on: { click: retry } }, 'Retry') : null);
    },
    // Wrap a save: saving() now, then saved() or failed(retry).
    async track(promise, retry) {
      api.saving();
      try { const r = await promise; api.saved(); return r; } catch (e) { api.failed(retry); toast(e.message || String(e), 'error'); return undefined; }
    },
  };
  return api;
}

export async function attempt(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (e) {
    toast(e.message || String(e), 'error');
    throw e;
  }
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
let modalSeq = 0;
// True while a dialog (or the command palette) is open; keyboard shortcuts stay quiet then.
export const dialogOpen = () => !!document.querySelector('.modal-back');

export function modal(title, body, { wide = false, actions = [], className = '' } = {}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const close = (v) => {
      back.remove(); document.removeEventListener('keydown', onKey); resolve(v);
      // Give focus back to whatever opened the dialog, if it is still on the page.
      if (opener && opener.isConnected && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
    };
    // Enter presses the action marked `enter` (a focused button or a textarea keeps its own Enter).
    let enterBtn = null;
    const onKey = (e) => {
      const open = document.querySelectorAll('.modal-back');
      if (open[open.length - 1] !== back) return; // only the dialog on top answers keys
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter' && enterBtn && !e.isComposing && !['BUTTON', 'TEXTAREA', 'SELECT', 'A'].includes(e.target.tagName)) { e.preventDefault(); enterBtn.click(); }
      else if (e.key === 'Tab') { // keep Tab inside the dialog
        const items = [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (!items.length) { e.preventDefault(); return; }
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || !box.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !box.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    };
    const foot = h('div.foot', actions.map((a) => {
      const b = h('button.btn' + (a.primary ? '.primary' : '') + (a.danger ? '.danger' : '') + (a.solid ? '.solid' : ''),
        { type: 'button', on: { click: async () => { if (a.onClick) { const r = await a.onClick(); if (r === false) return; close(r ?? a.value); } else close(a.value); } } }, a.label);
      if (a.enter) enterBtn = b;
      return b;
    }));
    const id = `dlg-${++modalSeq}`;
    const box = h('div.modal' + (wide ? '.wide' : '') + (className ? '.' + className : ''), { role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': id }, h('h2', { id }, title), body, foot);
    const back = h('div.modal-back', { on: { mousedown: (e) => { if (e.target === back) close(null); } } }, box);
    document.body.appendChild(back);
    document.addEventListener('keydown', onKey);
    // Start on the first text field; with none, on the button Enter would press (the highlighted one). Never on a
    // button inside the body: a row's delete button there once took an Enter meant to close the dialog.
    const first = box.querySelector('input:not([type="checkbox"]):not([type="radio"]):not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])')
      || enterBtn || foot.querySelector('.btn.primary') || foot.querySelector('button');
    if (first) first.focus();
    else { box.tabIndex = -1; box.focus(); }
  });
}

// The destructive button is filled red, so it's clear what Enter does.
// Pass { danger: false } when the action isn't destructive (it then reads as a plain primary button).
export function confirmBox(title, text, label = 'Delete', { danger = true } = {}) {
  const ok = danger ? { label, danger: true, solid: true } : { label, primary: true };
  return modal(title, h('p.ink2', text), { actions: [{ label: 'Cancel', value: false }, { ...ok, value: true, enter: true }] });
}

// ---------------------------------------------------------------- small widgets
export function field(label, input, hint) {
  return h('label.field', label, input, hint ? h('span.muted.small', hint) : null);
}
export function input(attrs = {}) { return h('input.input', { type: 'text', ...attrs }); }
// A number field. Any number loses float noise (45.199999999 -> 45.2).
// kind 'money' rounds to cents and shows thousands separators while the field isn't focused (220,000);
// kind 'int' shows separators too. parseNum() reads either form. Use setNum() to change the value from code.
function showNum(el, v) {
  if (v === null || v === undefined || v === '') return '';
  let n = typeof v === 'number' ? v : parseNum(v);
  if (n === null || !isFinite(n)) return String(v);
  n = el.dataset.kind === 'money' ? Math.round(n * 100) / 100 : +n.toFixed(6);
  if ((el.dataset.kind === 'money' || el.dataset.kind === 'int') && document.activeElement !== el) {
    return n.toLocaleString('en-US', { maximumFractionDigits: el.dataset.kind === 'money' ? 2 : 6 });
  }
  return String(n);
}
export function setNum(el, v) { el.value = showNum(el, v); }
export function numInput(value, attrs = {}) {
  const { kind, ...rest } = attrs;
  const el = h('input.input.num', { type: 'text', inputmode: 'decimal', ...rest });
  if (kind) el.dataset.kind = kind;
  el.value = showNum(el, value);
  if (kind === 'money' || kind === 'int') {
    el.addEventListener('focus', () => { const n = parseNum(el.value); if (n !== null) el.value = String(n); });
    el.addEventListener('blur', () => { const n = parseNum(el.value); if (n !== null) el.value = showNum(el, n); });
  }
  return el;
}
// A field with a "$" in front or a unit after it, inside the box: adorn(numInput(v, { kind: 'money' }), '$').
export function adorn(input, prefix, suffix) {
  input.classList.add(prefix ? 'has-pre' : 'no-pre');
  if (suffix) input.classList.add('has-suf');
  const wrap = h('span.input-wrap', prefix ? h('span.adorn.pre', { 'aria-hidden': 'true' }, prefix) : null, input,
    suffix ? h('span.adorn.suf', { 'aria-hidden': 'true' }, suffix) : null);
  if (suffix) wrap.style.setProperty('--suf', `calc(${suffix.length * 7}px * var(--text) + 14px)`);
  return wrap;
}
export function select(options, value, attrs = {}) {
  const s = h('select.select', attrs);
  for (const o of options) {
    if (o.group) {
      const g = h('optgroup', { label: o.group });
      for (const x of o.options) g.appendChild(h('option', { value: x.value }, x.label));
      s.appendChild(g);
    } else s.appendChild(h('option', { value: o.value }, o.label));
  }
  if (value !== undefined && value !== null) s.value = String(value);
  return s;
}
// Category kinds, and the four buckets every cash-flow transaction lands in (see flows.py).
export const KIND_LABEL = { expense: 'Expense', income: 'Income', saving: 'Saving', transfer: 'Transfer' };
export const BUCKET_LABEL = { income: 'Income', spending: 'Spending', saving: 'Saving', moving: 'Moving' };
export const BUCKET_HINT = {
  income: 'Counts as income',
  spending: 'Counts as spending',
  saving: 'Money into savings or investments (negative when you take it back out)',
  moving: 'Between your own accounts, so it isn’t counted',
};

// The heading a category sits under in menus and Settings. Income is one heading, plus one for income in retirement.
export const categoryGroup = (c) => (c.kind === 'income' ? (c.grp === 'Retirement income' ? c.grp : 'Income')
  : c.kind === 'saving' ? 'Saving' : c.kind === 'transfer' ? 'Moving between accounts (not counted)' : c.grp);

export function categoryOptions(cats, { none = 'Uncategorized' } = {}) {
  const groups = new Map();
  for (const c of cats) {
    const g = categoryGroup(c);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push({ value: c.id, label: c.name });
  }
  return [{ value: '', label: none }, ...[...groups].map(([group, options]) => ({ group, options }))];
}
export function seg(options, value, onChange) {
  const wrap = h('div.seg', { role: 'group' });
  const render = () => {
    wrap.replaceChildren(...options.map((o) => h('button' + (o.value === value ? '.on' : ''), {
      type: 'button', 'aria-pressed': String(o.value === value),
      on: { click: () => { value = o.value; render(); onChange(o.value); } },
    }, o.label)));
  };
  render();
  return wrap;
}
// A stat tile. `href` makes the whole tile a link (with a chevron and a hover lift); a signed delta ("+$1,200 …")
// with deltaDir 'up'/'down' gets an arrow so the change isn't told by color alone; `extra` goes under the value.
// `num` + `format` let the tile count up to its value (see countUp).
export function tile({ label, value, hero = false, delta, deltaDir, sub, spark, href, extra, num, format, cls = '' }) {
  const arrow = deltaDir && typeof delta === 'string' && /^[+\u2212-]/.test(delta) ? icon(deltaDir === 'up' ? 'arrow-up-right' : 'arrow-down-right') : null;
  const valueEl = h('div.value' + (hero ? '.hero' : ''), value);
  if (num !== undefined && num !== null && format) { valueEl._num = num; valueEl._fmt = format; valueEl.classList.add('count'); }
  const body = [
    h('div.label', h('span', label), href ? icon('chevron-right') : null),
    valueEl,
    delta ? h('div.delta' + (deltaDir ? '.' + deltaDir : ''), arrow, h('span', delta)) : null,
    extra || null,
    sub ? h('div.delta', sub) : null,
    spark || null];
  return href ? h('a.tile.link' + cls, { href: '#' + href }, body) : h('div.tile' + cls, body);
}
// Tiles count up to their value: from 0 the first time a page is seen this session, or from the value they
// showed last (month arrows, levers). Only tiles made with `num` + `format`; never tables. Off under reduced motion.
const tileMemory = new Map();
const seenPages = new Set();
export function countUp(scope, { page = (location.hash || '#/').split('?')[0], duration = 450 } = {}) {
  const first = !seenPages.has(page);
  seenPages.add(page);
  for (const el of scope.querySelectorAll('.value.count')) {
    const lab = el.parentElement.querySelector('.label');
    const key = page + '|' + (lab ? lab.textContent.split('·')[0].trim() : '');
    const to = el._num, f = el._fmt;
    const from = tileMemory.has(key) ? tileMemory.get(key) : first ? 0 : null;
    tileMemory.set(key, to);
    if (from === null || from === to || !isFinite(from) || !isFinite(to) || reduceMotion() || typeof d3 === 'undefined') continue;
    const t0 = performance.now(), interp = d3.interpolateNumber(from, to);
    cancelAnimationFrame(el._raf);
    const step = (now) => {
      const p = Math.min(1, (now - t0) / duration);
      el.textContent = f(interp(d3.easeCubicOut(p)));
      if (p < 1) el._raf = requestAnimationFrame(step); else el.textContent = f(to);
    };
    el.textContent = f(from);
    el._raf = requestAnimationFrame(step);
  }
}
// A small check that fades out next to something that just saved itself.
export function flashSaved(el) {
  if (!el || !el.parentElement) return;
  const mark = h('span.saved-flash', { 'aria-hidden': 'true' }, icon('check'));
  el.insertAdjacentElement('afterend', mark);
  setTimeout(() => mark.remove(), 1200);
}

// A gray placeholder block while a slow page loads (no shimmer under reduced motion).
export function skeleton(height = 16, width = '100%') { return h('div.skel', { style: { height: typeof height === 'number' ? height + 'px' : height, width } }); }
// A stand-in for a page that's still loading: its title, and grey blocks where the content goes.
export function pageSkeleton(title) {
  return h('div.page', { 'aria-busy': 'true' }, h('div.page-head', h('div', h('h1', title))),
    h('div.card', skeleton(14, '30%'), h('div', { style: { height: '14px' } }), skeleton(120)),
    h('div.card', skeleton(14, '25%'), h('div', { style: { height: '14px' } }), skeleton(200)));
}
// A part of a page that comes later than the rest: grey blocks until make() (async) returns what goes there (null =
// nothing). If it fails, only this part says so. `box.ready` settles when it's done (printing waits for it).
export function later(make, { id = null, title = null, height = 90 } = {}) {
  const box = h('div.later', id ? { id } : null);
  const run = () => {
    box.hidden = false;
    clear(box, h('section.card', { 'aria-busy': 'true' }, title ? h('div.card-head', h('h2', title)) : null, skeleton(height)));
    return Promise.resolve().then(make).then((el) => { clear(box, el); box.hidden = !el; }, (e) => {
      console.error(e);
      clear(box, card(title || 'This part didn’t load', {}, h('p.ink2', e.message || String(e)),
        h('button.btn.sm', { type: 'button', on: { click: () => { box.ready = run(); } } }, 'Try again')));
    });
  };
  box.ready = run();
  return box;
}
// `report: () => ({ title, sub, cols, rows, foot, chart, legend })` gives the card's Share menu a tailored table to
// copy and print (report.js); without it the menu copies and prints the card as it is on screen.
export function card(title, opts = {}, ...body) {
  const el = h('section.card', opts.id ? { id: opts.id } : null,
    title ? h('div.card-head', h('h2', title), opts.sub ? h('span.sub', opts.sub) : null, opts.actions ? h('div.actions', opts.actions) : null) : null,
    ...body);
  if (opts.report) el.reportFn = opts.report;
  return el;
}
// empty('Nothing yet.') or empty({ icon, title, text, action, tone: 'good' }).
export function empty(text, action) {
  if (text && typeof text === 'object' && !(text instanceof Node) && !Array.isArray(text)) {
    const o = text;
    return h('div.empty.rich' + (o.tone ? '.' + o.tone : ''),
      o.icon ? h('div.empty-icon', icon(o.icon)) : null,
      o.title ? h('div.empty-title', o.title) : null,
      o.text ? h('div.empty-text', o.text) : null,
      o.action || null);
  }
  return h('div.empty', h('div', text), action || null);
}
// Small buttons: a ghost "Label ›" link for card heads, and a square icon-only button (aria-label required).
export function linkAction(label, onClick) {
  return h('button.btn.sm.ghost.link-action', { type: 'button', on: { click: onClick } }, label, icon('chevron-right'));
}
export function iconBtn(name, label, onClick, cls = '') {
  return h('button.btn.icon.sm.ghost' + cls, { type: 'button', 'aria-label': label, title: label, on: onClick ? { click: onClick } : {} }, icon(name));
}
// A button that opens a small menu: items = [{ label, icon, onClick }]. Esc or a click outside closes it.
// `items` may be a function, called each time the menu opens. `ariaLabel` + `cls` make a compact button (e.g. Share).
export function menuButton(label, items, { primary = false, iconName = 'plus', ariaLabel = null, cls = '', title = null } = {}) {
  const wrap = h('div.menu-wrap');
  const btn = h('button.btn' + (primary ? '.primary' : '') + cls, { type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': ariaLabel, title },
    icon(iconName), label || null, icon('chevron-down'));
  let list = null;
  const close = (focusBtn = false) => {
    if (!list) return;
    list.remove(); list = null; btn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onKey, true);
    if (focusBtn) btn.focus();
  };
  const onDoc = (e) => { if (!wrap.contains(e.target)) close(); };
  const onKey = (e) => {
    if (!list) return;
    const opts = [...list.querySelectorAll('button')];
    const i = opts.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); opts[(i + 1) % opts.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); opts[(i - 1 + opts.length) % opts.length].focus(); }
  };
  btn.addEventListener('click', () => {
    if (list) { close(); return; }
    list = h('div.menu', { role: 'menu' }, (typeof items === 'function' ? items() : items).filter(Boolean).map((it) => h('button', { type: 'button', role: 'menuitem', on: { click: () => { close(); it.onClick(); } } },
      it.icon ? icon(it.icon) : null, it.hint ? h('span', it.label, h('span.small.muted.menu-hint', it.hint)) : it.label)));
    wrap.appendChild(list);
    btn.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey, true);
    list.querySelector('button').focus();
  });
  return add(wrap, btn);
}
export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
// ‹ October 2026 › with icon buttons, plus "This month" when looking at a past month. `path` is e.g. '/budgets'.
// `ahead`: how many months past this one Next may go to (Budgets' Month ahead: 1).
export function monthNav(month, path, { ahead = 0 } = {}) {
  const to = (m) => { location.hash = '#' + path + (m === thisMonth() ? '' : (path.includes('?') ? '&' : '?') + 'month=' + m); };
  const isLast = month >= shiftMonth(thisMonth(), ahead);
  const isCurrent = month === thisMonth();
  return h('div.row.tight.month-nav',
    iconBtn('chevron-left', 'Previous month', () => to(shiftMonth(month, -1)), '.month-prev'),
    h('strong.month-label', fmt.month(month, true)),
    h('button.btn.icon.sm.ghost.month-next', { type: 'button', 'aria-label': 'Next month', title: 'Next month', disabled: isLast, on: { click: () => to(shiftMonth(month, 1)) } }, icon('chevron-right')),
    isCurrent ? null : h('button.btn.sm', { type: 'button', on: { click: () => to(thisMonth()) } }, 'This month'));
}
// Show the first `n` rows of a long table with a "Show all N" / "Show less" toggle (no scroll box inside the page).
// `state` keeps the choice across redraws: pass the same object each time.
export function limitRows(tbody, n = 12, state = {}) {
  const rows = [...tbody.children];
  if (rows.length <= n + 3) return null;
  const btn = h('button.btn.sm.ghost.show-more', { type: 'button' });
  const apply = () => {
    rows.forEach((r, i) => r.classList.toggle('hidden', !state.open && i >= n));
    clear(btn, state.open ? 'Show less' : `Show all ${rows.length}`, icon(state.open ? 'chevron-up' : 'chevron-down'));
  };
  btn.addEventListener('click', () => { state.open = !state.open; apply(); });
  apply();
  return h('div.show-more-row', btn);
}
// Wide tables scroll sideways only when they have to; then a fade at the right edge shows there's more.
// Tables that fit don't make a scroll box, so their sticky headers stick to the page.
function checkWrap(w) {
  if (!w || !w.classList.contains('table-wrap') || !w.isConnected) return;
  const scrolls = w.scrollWidth > w.clientWidth + 1;
  w.classList.toggle('scrolls', scrolls);
  if (scrolls) w.classList.toggle('at-end', w.scrollLeft + w.clientWidth >= w.scrollWidth - 2);
}
const wrapRO = new ResizeObserver((entries) => {
  // Next frame: toggling the class can change the wrap's size, which would loop inside this callback.
  const wraps = entries.map((e) => (e.target.classList.contains('table-wrap') ? e.target : e.target.parentElement));
  requestAnimationFrame(() => wraps.forEach(checkWrap));
});
function watchWrap(w) {
  checkWrap(w);
  if (w._watched) return;
  w._watched = true;
  wrapRO.observe(w);
  if (w.firstElementChild) wrapRO.observe(w.firstElementChild);
  w.addEventListener('scroll', () => w.classList.toggle('at-end', w.scrollLeft + w.clientWidth >= w.scrollWidth - 2), { passive: true });
}
new MutationObserver((muts) => {
  for (const m of muts) {
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList.contains('table-wrap')) watchWrap(n);
      else if (n.parentElement && n.parentElement.classList.contains('table-wrap')) { watchWrap(n.parentElement); wrapRO.observe(n); }
      n.querySelectorAll('.table-wrap').forEach(watchWrap);
    }
  }
}).observe(document.body, { childList: true, subtree: true });
export function pageHead(title, sub, ...actions) {
  return h('div.page-head', h('div', h('h1', title), sub ? h('div.sub', sub) : null), h('div.spacer'), ...actions);
}
