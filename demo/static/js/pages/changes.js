// Recent changes (v1.29): every delete and edit from the last 90 days, grouped by the click (or bank sync)
// that made them, each with Put back. The server keeps the log (changelog.py); this page only shows it.
import { api } from '../api.js';
import { h, add, clear, fmt, card, empty, pageHead, seg, icon, busy, toast, confirmBox, todayISO } from '../ui.js';

const SOURCE = { you: 'You', bank: 'Bank sync', app: 'The app', 'put back': 'Put back' };
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function when(at) {
  const d = new Date(at.replace(' ', 'T'));
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const day = at.slice(0, 10);
  const y = new Date(Date.now() - 864e5 - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const label = day === todayISO() ? 'Today' : day === y ? 'Yesterday'
    : fmt.date(day, { weekday: 'short', month: 'short', day: 'numeric', ...(day.slice(0, 4) === todayISO().slice(0, 4) ? {} : { year: 'numeric' }) });
  return `${label} ${time}`;
}

// "Deleted an account and 4 more" / "Edited 2 transactions" / "Deleted 1, edited 2"
function summary(g) {
  const one = g.tables.length === 1 ? g.tables[0].toLowerCase() : null;
  const what = (n) => (one ? plural(n, one) : plural(n, 'item'));
  if (g.deletes && g.edits) return `Deleted ${g.deletes}, edited ${g.edits}`;
  return (g.deletes ? 'Deleted ' : 'Edited ') + what(g.count);
}

export async function render(root) {
  const state = { kind: '', source: '', groups: [], more: false };
  const list = h('div.stack');
  const foot = h('div.row');
  add(root,
    pageHead('Recent changes', 'Everything deleted or edited in the last 90 days, by you or the bank sync. Put back anything you didn’t mean to change.'),
    h('div.row.wrap',
      seg([{ value: '', label: 'All' }, { value: 'delete', label: 'Deletes' }, { value: 'edit', label: 'Edits' }], '', (v) => { state.kind = v; load(); }),
      seg([{ value: '', label: 'Anyone' }, { value: 'you', label: 'You' }, { value: 'bank', label: 'Bank sync' }], '', (v) => { state.source = v; load(); })),
    list, foot);

  const query = (before) => {
    const q = new URLSearchParams();
    if (state.kind) q.set('kind', state.kind);
    if (state.source) q.set('source', state.source);
    if (before) q.set('before', before);
    return '/changes' + (q.toString() ? '?' + q : '');
  };

  async function load(more = false) {
    const last = state.groups[state.groups.length - 1];
    const d = await api.get(query(more && last ? last.last_id : null));
    state.groups = more ? state.groups.concat(d.groups) : d.groups;
    state.more = d.more;
    draw();
  }

  function draw() {
    if (!state.groups.length) {
      clear(list, card(null, {}, empty({ icon: 'clock', title: 'No changes yet',
        text: state.kind || state.source ? 'Nothing matches these filters.' : 'When something is deleted or edited, it shows up here with a way to put it back.' })));
    } else {
      clear(list, state.groups.map(groupCard));
    }
    clear(foot, state.more ? h('button.btn', { on: { click: (e) => busy(e.currentTarget, () => load(true)) } }, 'Load more') : null);
  }

  async function putBack(btn, payload, count) {
    if (count > 20 && !(await confirmBox('Put all of these back?', `This puts back ${count} changes at once. Anything changed since is set back to how it was before this group.`, 'Put back', { danger: false }))) return;
    await busy(btn, async () => {
      let r;
      try { r = await api.post('/changes/put-back', payload); } catch (e) { toast(e.message, 'error'); return; }
      if (r.skipped.length && !r.restored) toast(`Couldn’t put it back: ${r.skipped[0].reason}`, 'error');
      else if (r.skipped.length) toast(`Put back ${r.restored}. ${r.skipped.length} couldn’t be: ${r.skipped[0].reason}`, 'info');
      else toast(r.restored === 1 ? 'Put back' : `Put back ${r.restored} changes`);
      await load();
    });
  }

  function groupCard(g) {
    const open = g.count - g.restored;
    const all = g.items.every((it) => it.back) && open <= 0;
    const btn = h('button.btn.sm', { type: 'button', on: { click: (e) => putBack(e.currentTarget, { batch: g.batch }, open) } }, icon('undo'), g.count > 1 ? 'Put back all' : 'Put back');
    const rows = g.items.map((it) => itemRow(it, (b) => putBack(b, { ids: [it.id] }, 1)));
    const extra = g.count - g.items.length;
    return card(summary(g), { sub: `${when(g.at)} · ${SOURCE[g.source] || g.source}`, actions: all ? h('span.chip.good', icon('check'), 'All back') : btn },
      h('div.change-list', rows),
      extra > 0 ? h('p.small.muted', `…and ${plural(extra, 'more change')} in this group. Put back all includes them.`) : null);
  }

  await load();
}

function itemRow(it, onPutBack) {
  const meta = [it.date ? fmt.date(it.date) : null, it.account].filter(Boolean).join(' · ');
  const changes = it.changes.map((c) => h('div.small.ink2.change-line',
    h('span.muted', c.label + ': '),
    c.old === null ? h('span', c.new) : [
      h('span' + (c.money ? '.num' : ''), c.money ? fmt.money(c.old) : c.old), ' → ',
      h('span' + (c.money ? '.num' : ''), c.money ? fmt.money(c.new) : c.new)]));
  const action = it.back
    ? h('span.chip', icon('check'), it.restored_at ? 'Put back' : 'Already back')
    : h('button.btn.sm.ghost', { type: 'button', 'aria-label': `Put back ${it.label.toLowerCase()} ${it.title || ''}`, on: { click: (e) => onPutBack(e.currentTarget) } }, icon('undo'), 'Put back');
  return h('div.change-row' + (it.back ? '.is-back' : ''),
    h('span.chip' + (it.action === 'delete' ? '.bad' : ''), it.action === 'delete' ? 'Deleted' : 'Edited'),
    h('div.change-main',
      h('div', h('span.muted', it.label + ' · '), h('b', it.title || '—')),
      meta ? h('div.small.muted', meta) : null,
      changes),
    it.amount !== null && it.amount !== undefined ? h('span.num', fmt.money(it.amount)) : h('span'),
    action);
}
