import { api, accounts as loadAccounts } from '../api.js';
import { h, add, clear, fmt, card, pageHead, input, numInput, field, parseNum, icon, select, empty, saveStatus, undoToast, iconBtn, adorn } from '../ui.js';
import { lineChart, legend } from '../charts.js';

export async function render(root) {
  const [cfg, accts] = await Promise.all([api.get('/settings/projections'), loadAccounts(true)]);
  cfg.items = cfg.items || [];
  let timer;
  const status = saveStatus();
  const save = () => {
    status.saving();
    clearTimeout(timer);
    timer = setTimeout(() => status.track(api.put('/settings/projections', cfg), save), 600);
  };
  const grid = h('div.grid.cols-2');
  const open = new Set(); // projections whose inputs are showing
  add(root, pageHead('Projections', 'Your College Investment and WL Potential sheets: what an account grows to with steady contributions.', status.el,
    h('button.btn.primary', { on: { click: () => { const id = 'j' + Date.now(); cfg.items.push({ id, name: 'New projection', account_id: null, start: 0, annual: 0, growth: 6, years: 20 }); open.add(id); save(); draw(); } } }, icon('plus'), 'Add projection')),
  grid);

  function draw() {
    if (!cfg.items.length) { clear(grid, card(null, {}, empty({ icon: 'layers', title: 'No projections yet', text: 'Add one to see what an account grows to with steady contributions.' }))); return; }
    clear(grid, ...cfg.items.map((it, idx) => itemCard(it, idx)));
  }

  function itemCard(it, idx) {
    const acct = it.account_id ? accts.find((a) => a.id === Number(it.account_id)) : null;
    const start = acct && acct.balance !== null ? acct.balance : Number(it.start) || 0;
    const years = Math.max(1, Math.min(80, Number(it.years) || 1));
    const g = (Number(it.growth) || 0) / 100;
    const y0 = new Date().getFullYear();
    const pts = [{ x: y0, y: start, put: start }];
    let bal = start, contrib = start;
    for (let i = 1; i <= years; i++) {
      bal = (bal + (Number(it.annual) || 0)) * (1 + g);
      contrib += Number(it.annual) || 0;
      pts.push({ x: y0 + i, y: bal, put: contrib });
    }
    const chart = h('div');
    const name = input({ value: it.name, class: 'inline-edit', style: { fontWeight: 600, fontSize: '15px', flex: '1', minWidth: '0' }, 'aria-label': 'Projection name' });
    name.addEventListener('change', () => { it.name = name.value; save(); });
    const n = (key, label, kind, pre, suf) => {
      const el = numInput(it[key] ?? '', { class: 'input num sm', kind });
      el.addEventListener('change', () => { it[key] = parseNum(el.value) ?? 0; save(); draw(); });
      return field(label, pre || suf ? adorn(el, pre, suf) : el);
    };
    const link = select([{ value: '', label: 'Not linked (use start value)' }, ...accts.filter((a) => !a.is_liability).map((a) => ({ value: a.id, label: `${a.name} (${fmt.money0(a.balance)})` }))], it.account_id ?? '', { class: 'select sm' });
    link.addEventListener('change', () => { it.account_id = link.value ? Number(link.value) : null; save(); draw(); });
    // The inputs fold away behind "Edit" once a projection has numbers in it.
    const isOpen = open.has(it.id) || (!it.annual && !it.start && !acct);
    const summary = h('div.small.ink2.proj-sum', [acct ? `Using today’s balance of ${fmt.money0(start)} (${acct.name})` : `${fmt.money0(start)} start`,
      `${fmt.money0(Number(it.annual) || 0)} a year`, `${Number(it.growth) || 0}% growth`, `${years} years`].join(' · '));
    const toggle = h('button.btn.sm' + (isOpen ? '.primary' : ''), { 'aria-expanded': String(isOpen), on: { click: () => { if (open.has(it.id)) open.delete(it.id); else open.add(it.id); draw(); } } },
      isOpen ? [icon('check'), 'Done'] : [icon('edit'), 'Edit']);
    // Two stacked areas: what you put in, and the growth on top of it.
    const date = (yr) => new Date(`${yr}-12-31T12:00:00`);
    requestAnimationFrame(() => lineChart(chart, {
      series: [
        { name: 'You put in', color: 'var(--s1)', area: true, areaOpacity: 0.35, width: 1.5, points: pts.map((p) => ({ x: date(p.x), y: p.put })) },
        { name: 'Total', color: 'var(--s3)', area: true, areaOpacity: 0.35, areaFrom: pts.map((p) => p.put), width: 1.5, points: pts.map((p) => ({ x: date(p.x), y: p.y })) },
      ],
      height: 180, zero: true, endLabel: 'Total', xFormat: (d) => String(d.getFullYear()), titleFormat: (d) => String(d.getFullYear()),
    }));
    return h('section.card',
      h('div.card-head', { style: { flexWrap: 'nowrap', alignItems: 'center' } }, name, h('div.actions', toggle, iconBtn('trash', 'Remove projection', () => {
        cfg.items.splice(idx, 1); save(); draw();
        undoToast(`Removed ${it.name}.`, () => { cfg.items.splice(Math.min(idx, cfg.items.length), 0, it); save(); draw(); });
      }))),
      h('div.row', { style: { marginBottom: '8px', gap: '20px' } },
        h('div', h('div.small.muted', `In ${years} years (${y0 + years})`), h('div', { style: { fontSize: '22px', fontWeight: 650 } }, fmt.money0(bal))),
        h('div', h('div.small.muted', 'You put in'), h('div', { style: { fontSize: '16px' } }, fmt.money0(contrib))),
        h('div', h('div.small.muted', 'Growth'), h('div', { style: { fontSize: '16px' } }, fmt.money0(bal - contrib)))),
      legend([{ name: 'You put in', color: 'var(--s1)' }, { name: 'Growth', color: 'var(--s3)' }]),
      chart,
      isOpen ? h('div.form-grid', { style: { marginTop: '10px' } },
        field('Linked account', link), acct ? null : n('start', 'Starting value', 'money', '$'), n('annual', 'Added per year', 'money', '$'), n('growth', 'Growth per year', null, null, '%'), n('years', 'Years', 'int', null, 'yrs'))
        : summary,
      it.note ? h('p.small.muted', it.note) : null);
  }
  draw();
}
