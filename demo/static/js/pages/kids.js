// Kids & school: daycare by age band, public or private school by stage (with the sibling price table), before/after
// care and summer care, from today until the youngest finishes 12th grade. The math is in kids.py; this page edits
// the `kids` setting and redraws the results after each save.
import { api, accounts as loadAccounts, categories as loadCategories } from '../api.js';
import { h, add, clear, fmt, card, pageHead, tile, empty, icon, input, numInput, field, adorn, parseNum, saveStatus, select, iconBtn,
  undoToast, limitRows, skeleton, countUp, seg, setNum } from '../ui.js';
import { columnChart, legend } from '../charts.js';

const COLORS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ord = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const ageText = (m) => (m === null || m === undefined || m === '' ? 'kindergarten' : m < 24 ? `${m} mo` : `${+(m / 12).toFixed(2)} yrs`);
const newId = () => 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);

export function skeletonView() {
  return h('div.page',
    h('div.page-head', h('div', skeleton(26, '200px'), h('div', { style: { height: '8px' } }), skeleton(13, '420px'))),
    h('div.grid.cols-4', [0, 1, 2, 3].map(() => h('div.tile', skeleton(12, '50%'), skeleton(28, '60%'), skeleton(12, '70%')))),
    h('div.card', skeleton(260)));
}

export async function render(root) {
  let [data, accts, cats] = await Promise.all([api.get('/kids'), loadAccounts(), loadCategories()]);
  const s = JSON.parse(JSON.stringify(data.settings));
  const status = saveStatus();
  let timer = null;
  const tableState = {};
  const persist = async () => {
    const ok = await status.track(api.put('/settings/kids', s), persist);
    if (ok === undefined) return;
    data = await api.get('/kids');
    drawResults();
    drawCollege();
  };
  const save = () => { clearTimeout(timer); timer = setTimeout(persist, 400); };

  const results = h('div.stack');
  const kidsBox = h('div');
  const daycareBox = h('div');
  const schoolBox = h('div');
  const rulesBox = h('div');
  const collegeBox = h('div');
  add(root, pageHead('Kids & school', 'What daycare, school and summer care cost this year and every year until the youngest finishes 12th grade, and what college will take.', status.el),
    results, kidsBox, collegeBox, h('div.grid.cols-2', daycareBox, rulesBox), schoolBox);

  const colorOf = (id) => COLORS[Math.max(0, s.kids.findIndex((k) => k.id === id)) % COLORS.length];

  // The fall kindergarten starts (kids.k_year): 5 by the cutoff, moved by shift.
  function kYear(k) {
    const b = String(k.birthday || '');
    if (!/^\d{4}-\d{2}/.test(b)) return null;
    const [by, bm] = [Number(b.slice(0, 4)), Number(b.slice(5, 7))];
    const bd = b.length >= 10 ? Number(b.slice(8, 10)) : 15;
    const [cm, cd] = String(s.cutoff || '09-01').split('-').map(Number);
    return by + (bm < cm || (bm === cm && bd <= cd) ? 5 : 6) + (Number(k.shift) || 0);
  }

  // ------------------------------------------------------------ results: this year, the chart, the year table
  function drawResults() {
    if (!data.kids.length) {
      clear(results, h('div.card', empty({ icon: 'kids', title: 'Add your kids to see what’s ahead',
        text: 'Enter each kid’s birthday below, then the daycare prices and (if you’re thinking about it) private school tuition.' })));
      return;
    }
    const ty = data.this_year;
    const year = Number(data.today.slice(0, 4));
    const pv = data.private;
    const tiles = h('div.grid.cols-4',
      tile({ label: `This year (${year})`, value: fmt.money0(ty.total), num: ty.total, format: fmt.money0, sub: `${fmt.money0(ty.monthly)} a month`,
        extra: h('div.kid-split', ty.by_kid.map((k) => h('span.small', h('i.dot', { style: { background: colorOf(k.id) } }), `${k.name} ${fmt.money0(k.total)}`))) }),
      tile({ label: `Spent so far in ${year}`, value: fmt.money0(ty.spent), num: ty.spent, format: fmt.money0,
        sub: `Estimate by today: ${fmt.money0(ty.to_date)} · ${catNames(ty.categories)}` }),
      data.costliest ? tile({ label: 'Most expensive year', value: fmt.money0(data.costliest.total), num: data.costliest.total, format: fmt.money0,
        sub: `${data.costliest.year} · ${fmt.money0(data.grand_total)} in all, ${data.years[0]}–${data.years[data.years.length - 1]}` }) : null,
      tile({ label: 'Private school adds', value: fmt.money0(pv.extra_total), num: pv.extra_total, format: fmt.money0,
        sub: pv.extra_total > 0.5 ? `vs all public · most in ${pv.peak_year}: ${fmt.money0(pv.peak)}` : 'Everyone is in public school' }));

    const chartEl = h('div');
    const series = data.kids.map((k) => ({ name: k.name + (k.planned ? ' (planned)' : ''), color: colorOf(k.id), values: data.years.map((y) => k.by_year[y] || 0) }));
    const lines = data.without_planned ? [{ name: 'Without planned kids', values: data.years.map((y) => data.without_planned[y] ?? 0), dash: true }] : [];
    const chart = card('Year by year', { sub: 'Daycare, tuition, fees, before/after care and summer care, in the dollars of each year' },
      legend([...series.map((x) => ({ name: x.name, color: x.color })), ...lines.map((l) => ({ name: l.name, kind: 'line', dash: true, color: 'var(--ink-2)' }))]),
      chartEl, yearTable());
    clear(results, tiles, chart);
    requestAnimationFrame(() => columnChart(chartEl, { categories: data.years, series, lines, stacked: true, height: 260,
      titleFormat: (y) => `${y}: ${fmt.money0(data.total[y])}`, ariaLabel: 'Kids costs by year, stacked by kid' }));
    countUp(results);
  }

  function catNames(ids) {
    const names = ids.map((id) => (cats.find((c) => c.id === id) || {}).name).filter(Boolean);
    return names.length ? names.join(', ') : 'no category picked';
  }

  function yearTable() {
    const tbody = h('tbody', data.years.map((y) => h('tr' + (y === Number(data.today.slice(0, 4)) ? '.now' : ''),
      h('td', String(y)),
      data.kids.map((k) => {
        const r = k.rows[y], p = k.parts[y];
        const bits = [['daycare', 'daycare'], ['tuition', 'tuition'], ['fees', 'fees'], ['care', 'before/after'], ['summer', 'summer']]
          .filter(([key]) => p[key] > 0.5).map(([key, label]) => `${label} ${fmt.money0(p[key])}`).join(', ');
        return h('td', h('div.kid-amt', fmt.money0(k.by_year[y])), h('div.small.muted', `${r.age < 0 ? '' : `Age ${r.age} · `}${r.stage}`),
          bits && k.by_year[y] > 0.5 ? h('div.small.muted.kid-parts', bits) : null);
      }),
      h('td.num', h('strong', fmt.money0(data.total[y]))))));
    return h('div.stack.tight',
      h('div.table-wrap', h('table.t.compact.sticky-col.kids-years',
        h('thead', h('tr', h('th', 'Year'), data.kids.map((k) => h('th', h('i.dot', { style: { background: colorOf(k.id) } }), ' ', k.name)), h('th.num', 'Total'))),
        tbody)),
      limitRows(tbody, 8, tableState),
      h('p.small.muted', { style: { margin: 0 } }, 'A school year’s costs land 4/10 in the fall (Sept–Dec) and 6/10 the next year (Jan–June). Summer care lands in the summer after each school year.'));
  }

  // ------------------------------------------------------------ the kids
  function drawKids() {
    const educ = accts.filter((a) => a.type === 'education' && !a.archived);
    const addKid = (planned) => {
      const next = new Date(); next.setFullYear(next.getFullYear() + 1);
      s.kids.push({ id: newId(), name: planned ? `Baby ${s.kids.length + 1}` : '', birthday: planned ? next.toISOString().slice(0, 7) : '',
        planned, on: planned ? true : undefined, shift: 0, private: false, care: {} });
      drawKids(); save();
    };
    clear(kidsBox, card('Your kids', {
      sub: 'Birthdays place each kid in a daycare band and a grade. A planned child can be switched on or off to see what one more would cost.',
      actions: [h('button.btn.sm', { type: 'button', on: { click: () => addKid(false) } }, icon('plus'), 'Add a kid'),
        h('button.btn.sm.ghost', { type: 'button', on: { click: () => addKid(true) } }, icon('plus'), 'Add a planned child')],
    }, s.kids.length ? h('div.kid-list', s.kids.map((k, i) => kidBlock(k, i, educ)))
      : h('p.muted.small', { style: { margin: 0 } }, 'No kids yet. Add each one with their birthday.')));
  }

  function kidBlock(k, i, educ) {
    const name = input({ value: k.name || '', class: 'input sm', style: { width: '140px' }, 'aria-label': 'Name', placeholder: 'Name' });
    name.addEventListener('change', () => { k.name = name.value.trim(); save(); });
    const bday = h('input.input.sm', { type: k.planned ? 'month' : 'date', value: k.planned ? String(k.birthday || '').slice(0, 7) : k.birthday || '',
      'aria-label': k.planned ? 'Expected birth month' : 'Birthday' });
    bday.addEventListener('change', () => { k.birthday = bday.value; drawKids(); save(); });
    const ky = kYear(k);
    const shift = select([-1, 0, 1].map((d) => ({ value: d, label: ky === null ? (d ? (d < 0 ? 'A year early' : 'A year late') : 'On time')
      : `Fall ${ky - (Number(k.shift) || 0) + d}${d < 0 ? ' (a year early)' : d > 0 ? ' (a year late)' : ''}` })), Number(k.shift) || 0, { class: 'select sm', 'aria-label': `${k.name || 'Kid'}: kindergarten starts` });
    shift.addEventListener('change', () => { k.shift = Number(shift.value); drawKids(); save(); });
    const acct = select([{ value: '', label: 'None' }, ...educ.map((a) => ({ value: a.id, label: a.name }))], k.account_id ?? '', { class: 'select sm', 'aria-label': `${k.name || 'Kid'}: 529 account` });
    acct.addEventListener('change', () => { k.account_id = acct.value ? Number(acct.value) : null; save(); drawKids(); });
    const linked = educ.find((a) => a.id === k.account_id);
    const remove = iconBtn('trash', `Remove ${k.name || 'this kid'}`, () => {
      s.kids.splice(i, 1); drawKids(); save();
      undoToast(`Removed ${k.name || 'a kid'}.`, () => { s.kids.splice(Math.min(i, s.kids.length), 0, k); drawKids(); save(); });
    });
    const onSwitch = k.planned ? h('label.check', h('input', { type: 'checkbox', checked: !!k.on, on: { change: (e) => { k.on = e.target.checked; drawKids(); save(); } } }), 'Count this child') : null;

    const priv = 'private' in k ? !!k.private : Object.values(k.school || {}).includes('private');
    const school = seg([{ value: false, label: 'Public' }, { value: true, label: 'Private' }], priv, (v) => { k.private = v; delete k.school; save(); });
    const stageRows = (s.stages || []).map((st) => {
      const care = numInput((k.care || {})[st.key] ?? '', { kind: 'money', class: 'input num sm', style: { width: '100px' }, placeholder: '0',
        'aria-label': `${k.name || 'Kid'}: ${st.label} before/after care a year` });
      care.addEventListener('change', () => { k.care = { ...(k.care || {}), [st.key]: parseNum(care.value) }; save(); });
      const from = ky === null ? null : ky + stageFrom(st);
      return h('tr', h('td', st.label, from ? h('div.small.muted', `from fall ${from}`) : null), h('td', adorn(care, '$')));
    });
    return h('div.kid-block' + (k.planned && !k.on ? '.off' : ''), { style: { '--c': colorOf(k.id) } },
      h('div.kid-head',
        h('i.dot.big'), name,
        field(k.planned ? 'Expected' : 'Birthday', bday),
        field('Kindergarten', shift),
        field('School (K–12)', school),
        field('529 account', acct, linked ? fmt.money0(linked.balance) : null),
        k.planned ? h('span.chip.accent', 'Planned') : null, onSwitch,
        h('span.spacer'), remove),
      h('div.table-wrap', h('table.t.compact.kid-stages',
        h('thead', h('tr', h('th', 'Stage'), h('th', 'Before/after care a year'))),
        h('tbody', stageRows))));
  }

  // grades before this stage starts (K = 0)
  function stageFrom(st) {
    const i = s.stages.indexOf(st);
    return i <= 0 ? 0 : (Number(s.stages[i - 1].to_grade) || 0) + 1;
  }

  // ------------------------------------------------------------ college: prices, each kid's share, and the 529
  function drawCollege() {
    s.college = s.college || {};
    const col = s.college;
    const info = data.college || { kids: [], rate: null };
    const num = (obj, key, label, kind, prefix, suffix, hint, placeholder) => {
      const el = numInput(obj[key] ?? '', { kind, class: 'input num sm', style: { width: '110px' }, 'aria-label': label, placeholder: placeholder ?? '' });
      el.addEventListener('change', () => { obj[key] = parseNum(el.value); save(); });
      return field(label, adorn(el, prefix, suffix), hint);
    };
    const prices = h('div.form-grid',
      num(col, 'tuition', 'Tuition and fees a year', 'money', '$', null, 'Today’s price'),
      num(col, 'room', 'Room and board a year', 'money', '$', null, 'Today’s price'),
      num(col, 'growth', 'College costs grow', null, null, '% a yr', 'Usually faster than inflation', '5'),
      num(col, 'return', '529 earns', null, null, '% a yr', 'Blank = the What-if return. Lower it if the 529 moves to safer funds near college', info.rate !== null ? String(info.rate) : ''));
    const kidsList = s.kids.filter((k) => !k.planned || k.on).map((k) => collegeKid(k, info.kids.find((c) => c.id === k.id)));
    clear(collegeBox, card('College', { sub: 'Four years from the fall after 12th grade, in the dollars of each year. Each kid can save for part of it; the rest might come from aid, scholarships or paying as you go.' },
      prices,
      kidsList.length ? h('div.college-list', kidsList) : h('p.small.muted', 'Add your kids above first.'),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, 'Estimates: costs grow at the rate above and the 529 at its return, both every year. “With the What-if plan” counts what the Where extra money goes order puts in each kid’s 529.')));
  }

  function collegeKid(k, c) {
    k.college = k.college || {};
    const kc = k.college;
    const name = k.name || 'Kid';
    const money = (key, label, ph) => {
      const el = numInput(kc[key] ?? '', { kind: 'money', class: 'input num sm', style: { width: '104px' }, 'aria-label': `${name}: ${label}`,
        placeholder: ph ? Math.round(ph).toLocaleString('en-US') : 'household' });
      el.addEventListener('change', () => { kc[key] = parseNum(el.value); save(); });
      return field(label, adorn(el, '$'), 'Blank = the household price');
    };
    const pct = numInput(kc.pct ?? 100, { kind: 'int', class: 'input num sm', style: { width: '64px' }, 'aria-label': `${name}: save for this % of college` });
    pct.addEventListener('change', () => { const v = parseNum(pct.value); kc.pct = v === null ? 100 : Math.min(Math.max(v, 0), 100); setNum(pct, kc.pct); save(); });
    const on = [0, 1, 2, 3].map((i) => !(kc.room_years && kc.room_years[i] === false));
    const switches = h('div.row.tight.wrap', [0, 1, 2, 3].map((i) => h('label.check', h('input', { type: 'checkbox', checked: on[i],
      'aria-label': `${name}: room and board in year ${i + 1}`,
      on: { change: (e) => { on[i] = e.target.checked; kc.room_years = [...on]; save(); } } }), `Year ${i + 1}`)));
    const head = h('div.row.tight', h('i.dot.big'), h('strong', name),
      c && c.start ? h('span.small.muted', `College from fall ${c.start}`) : null);
    const inputs = h('div.form-grid', money('tuition', 'Tuition and fees a year', s.college.tuition), money('room', 'Room and board a year', s.college.room),
      field('Save for', adorn(pct, null, '%'), 'Of the four-year cost'), field('Room and board', switches, 'Living on campus or away'));
    return h('div.college-kid', { style: { '--c': colorOf(k.id) } }, head, inputs, collegeResult(k, c));
  }

  function collegeResult(k, c) {
    if (!c) return null;
    if (c.missing === 'price') return h('p.small.muted', 'Type in college prices above (or for this kid) to see the cost.');
    if (!c.years || !c.years.length) return h('p.small.muted', 'Done with college.');
    const line = (label, avg, rows) => {
      const short = rows.filter((r) => r.short > 0.5);
      return h('div.college-line', h('span.ink2', label),
        avg > 0.5 ? h('span', h('strong', `${fmt.money0(avg)} short`), ' a year of school on average',
          h('span.small.muted', ` (${short.map((r) => `year ${r.year}: ${fmt.money0(r.short)}`).join(', ')})`))
          : h('span.chip.good', icon('check'), 'Covered'));
    };
    const yearsText = c.years.map((y) => `${y.fall}: ${fmt.money0(y.cost)}${y.room_on ? '' : ' (no room and board)'}`).join(' · ');
    return h('div.college-result',
      h('div.small.ink2', h('strong', fmt.money0(c.cost)), ` for ${c.years.length === 4 ? 'four years' : `${c.years.length} more years`}; saving for ${c.pct}%: `, h('strong', fmt.money0(c.target)), '.'),
      h('div.small.muted', yearsText),
      c.missing === 'account' ? h('div.small.muted', `Link ${k.name || 'this kid'}’s 529 account above to count what’s saved.`)
        : h('div.small.muted', `${c.account}: ${fmt.money0(c.balance)} now, at ${c.rate}% a year.`),
      line('With nothing more added', c.short_alone, c.alone),
      c.plan && c.missing !== 'account' ? line('With the What-if plan', c.short_plan, c.plan) : null,
      c.need > 0.5 ? h('div.small.muted', `About ${fmt.money0(c.monthly)} a month until fall ${c.years[0].fall} (or ${fmt.money0(c.need)} today) would cover it. `,
        h('a', { href: '#/whatif' }, 'Where extra money goes')) : null);
  }

  // ------------------------------------------------------------ daycare / preschool bands
  function drawDaycare() {
    const dc = s.daycare;
    const weeks = numInput(dc.weeks ?? 52, { kind: 'int', class: 'input num sm', style: { width: '70px' }, 'aria-label': 'Weeks paid a year' });
    weeks.addEventListener('change', () => { dc.weeks = parseNum(weeks.value) ?? 52; drawDaycare(); save(); });
    const rows = dc.bands.map((b, i) => {
      const last = i === dc.bands.length - 1;
      const from = numInput(b.from ?? '', { kind: 'int', class: 'input num sm', style: { width: '64px' }, 'aria-label': `Band ${i + 1} from (months old)` });
      from.addEventListener('change', () => { b.from = parseNum(from.value) ?? 0; if (i > 0) dc.bands[i - 1].to = b.from; drawDaycare(); save(); });
      const to = last ? h('span.small.muted', 'Kindergarten') : numInput(b.to ?? '', { kind: 'int', class: 'input num sm', style: { width: '64px' }, 'aria-label': `Band ${i + 1} to (months old)` });
      if (!last) to.addEventListener('change', () => { b.to = parseNum(to.value); dc.bands[i + 1].from = b.to; drawDaycare(); save(); });
      const wk = numInput(b.weekly ?? '', { kind: 'money', class: 'input num sm', style: { width: '96px' }, 'aria-label': `Band ${i + 1} cost a week`, placeholder: '0' });
      wk.addEventListener('change', () => { b.weekly = parseNum(wk.value); drawDaycare(); save(); });
      const del = dc.bands.length > 1 ? iconBtn('x', `Remove band ${i + 1}`, () => {
        dc.bands.splice(i, 1);
        if (i > 0 && i === dc.bands.length) dc.bands[i - 1].to = null; else if (dc.bands[i] && i > 0) dc.bands[i].from = dc.bands[i - 1].to;
        drawDaycare(); save();
      }) : null;
      return h('tr',
        h('td', h('div.row.tight', from, h('span.small.muted', ageText(b.from)))),
        h('td', last ? to : h('div.row.tight', to, h('span.small.muted', ageText(b.to)))),
        h('td', adorn(wk, '$')),
        h('td.num', b.weekly ? fmt.money0(b.weekly * (Number(dc.weeks) || 52)) : '—'),
        h('td', del));
    });
    const addBand = h('button.btn.sm.ghost', { type: 'button', on: { click: () => {
      const lastB = dc.bands[dc.bands.length - 1];
      const at = Math.max((Number(lastB.from) || 0) + 12, 12);
      dc.bands.splice(dc.bands.length - 1, 0, { from: lastB.from, to: at, weekly: lastB.weekly });
      lastB.from = at;
      drawDaycare(); save();
    } } }, icon('plus'), 'Add a band');
    clear(daycareBox, card('Daycare & preschool', { sub: 'The price a week by age. Every kid pays the band rate (no sibling discount).' },
      h('div.table-wrap', h('table.t.compact',
        h('thead', h('tr', h('th', 'From (months old)'), h('th', 'Until'), h('th', 'A week'), h('th.num', 'A year'), h('th'))),
        h('tbody', rows))),
      h('div.row', { style: { marginTop: '10px' } }, addBand, h('span.spacer'), field('Weeks paid a year', weeks)),
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'A kid moves to the next band on the day they reach its age; nothing is counted before the first band. The last band runs until kindergarten starts.')));
  }

  // ------------------------------------------------------------ private school: stages x child number
  function drawSchool() {
    const cols = Math.max(1, ...s.stages.map((st) => (st.tuition || []).length));
    const money = (st, key, label, i = null) => {
      const v = i === null ? st[key] : (st.tuition || [])[i];
      const el = numInput(v ?? '', { kind: 'money', class: 'input num sm', style: { width: '104px' }, placeholder: '—', 'aria-label': `${st.label}: ${label}` });
      el.addEventListener('change', () => {
        const n = parseNum(el.value);
        if (i === null) st[key] = n; else { st.tuition = [...(st.tuition || [])]; while (st.tuition.length < cols) st.tuition.push(null); st.tuition[i] = n; }
        save();
      });
      return adorn(el, '$');
    };
    const rows = s.stages.map((st, r) => {
      const last = r === s.stages.length - 1;
      const thru = last ? h('span.small.muted', '12') : numInput(st.to_grade ?? '', { kind: 'int', class: 'input num sm', style: { width: '56px' }, 'aria-label': `${st.label}: through grade` });
      if (!last) thru.addEventListener('change', () => { st.to_grade = Math.min(Math.max(parseNum(thru.value) ?? 0, stageFrom(st)), 11); drawSchool(); drawKids(); save(); });
      const from = stageFrom(st);
      const grades = from === Number(st.to_grade) ? (from === 0 ? 'K' : `${from}`) : `${from === 0 ? 'K' : from}–${last ? 12 : st.to_grade}`;
      return h('tr', h('td', h('strong', st.label), h('div.small.muted', `Grades ${grades}`)), h('td', thru),
        [...Array(cols).keys()].map((i) => h('td', money(st, 'tuition', `${ord(i + 1)} child tuition`, i))),
        h('td', money(st, 'private_fee', 'private yearly fees')), h('td.public-col', money(st, 'fee', 'public school fee')));
    });
    const addCol = h('button.btn.sm.ghost', { type: 'button', on: { click: () => { s.stages.forEach((st) => { st.tuition = [...(st.tuition || [])]; while (st.tuition.length < cols + 1) st.tuition.push(null); }); drawSchool(); save(); } } },
      icon('plus'), `Add a ${ord(cols + 1)}-child column`);
    const delCol = cols > 1 ? h('button.btn.sm.ghost', { type: 'button', on: { click: () => { s.stages.forEach((st) => { st.tuition = (st.tuition || []).slice(0, cols - 1); }); drawSchool(); save(); } } },
      icon('x'), `Remove the ${ord(cols)}-child column`) : null;
    clear(schoolBox, card('Private school tuition', { sub: 'A year, by stage and by which child in the school it is. Leave a cell blank to use the price to its left.' },
      h('div.table-wrap', h('table.t.compact.tuition-grid',
        h('thead', h('tr', h('th', 'Stage'), h('th', 'Through grade'),
          [...Array(cols).keys()].map((i) => h('th', `${ord(i + 1)} child${i === cols - 1 ? ' +' : ''}`)), h('th', 'Yearly fees'), h('th.public-col', 'Public school fee'))),
        h('tbody', rows))),
      h('div.row', { style: { marginTop: '10px' } }, addCol, delCol),
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'The child number counts the kids in private school that year, oldest first: when the oldest leaves, the next one becomes the 1st child. The last column covers any more kids. Fees (registration, books) are per kid; the public fee is for kids in public school.')));
  }

  // ------------------------------------------------------------ assumptions
  function drawRules() {
    const [cm, cd] = String(s.cutoff || '09-01').split('-').map(Number);
    const mon = select(MONTHS.map((m, i) => ({ value: i + 1, label: m })), cm, { class: 'select sm', 'aria-label': 'Cutoff month' });
    const day = numInput(cd, { kind: 'int', class: 'input num sm', style: { width: '56px' }, 'aria-label': 'Cutoff day' });
    const setCut = () => { const d = Math.min(Math.max(parseNum(day.value) || 1, 1), 31); s.cutoff = `${String(mon.value).padStart(2, '0')}-${String(d).padStart(2, '0')}`; drawKids(); save(); };
    mon.addEventListener('change', setCut); day.addEventListener('change', setCut);
    const num = (obj, key, label, kind, prefix, suffix, hint) => {
      const el = numInput(obj[key] ?? '', { kind, class: 'input num sm', style: { width: '90px' }, 'aria-label': label });
      el.addEventListener('change', () => { obj[key] = parseNum(el.value); save(); });
      return field(label, adorn(el, prefix, suffix), hint);
    };
    const picked = new Set(s.categories && s.categories.length ? s.categories : data.this_year.categories);
    const expenseCats = cats.filter((c) => c.kind === 'expense');
    const chips = h('div.row.tight.wrap', [...picked].map((id) => {
      const c = cats.find((x) => x.id === id);
      return h('button.chip.chip-btn', { type: 'button', title: 'Remove', on: { click: () => { picked.delete(id); s.categories = [...picked]; drawRules(); save(); } } },
        c ? c.name : `#${id}`, icon('x'));
    }));
    const addCat = select([{ value: '', label: 'Add a category…' }, ...expenseCats.filter((c) => !picked.has(c.id)).map((c) => ({ value: c.id, label: c.name }))], '', { class: 'select sm', 'aria-label': 'Add a category' });
    addCat.addEventListener('change', () => { if (!addCat.value) return; picked.add(Number(addCat.value)); s.categories = [...picked]; drawRules(); save(); });
    const ret = h('input', { type: 'checkbox', checked: s.retirement !== false, on: { change: (e) => { s.retirement = e.target.checked; save(); } } });
    clear(rulesBox, card('How it’s counted', { sub: 'Prices are today’s; they grow every year by these rates' },
      h('div.form-grid',
        field('Kindergarten cutoff', h('div.row.tight', mon, day), 'Starts K the fall after turning 5 by this date'),
        num(s.growth, 'care', 'Childcare costs grow', null, null, '% a yr', 'Daycare, before/after and summer care'),
        num(s.growth, 'school', 'Tuition grows', null, null, '% a yr', 'Private tuition and school fees'),
        num(s.summer, 'weekly', 'Summer care a week', 'money', '$', null, 'After K through after 6th grade'),
        num(s.summer, 'weeks', 'Summer weeks', 'int', null, null, 'Usually 10')),
      h('div.stack.tight', { style: { marginTop: '14px' } },
        h('div.small.ink2', 'Counts as actual spending this year'), h('div.row.tight.wrap', chips, addCat)),
      h('div.stack.tight', { style: { marginTop: '14px' } },
        h('label.check', ret, 'Use these costs in the Retirement projection'),
        h('p.small.muted', { style: { margin: 0 } }, 'Your plan’s spending already includes this year’s cost, so the projection adds only the change: more saved as costs drop, less while private school costs more.',
          ' ', h('a', { href: '#/retirement' }, 'Retirement plan')))));
  }

  drawResults();
  drawKids();
  drawCollege();
  drawDaycare();
  drawSchool();
  drawRules();
}
