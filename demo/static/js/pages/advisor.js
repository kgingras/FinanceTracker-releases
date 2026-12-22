// Advisor: pick a money plan (Dave Ramsey, The Money Guy, Ramit Sethi, FIRE) and see where you are on its steps.
// Every step is a bucket that fills from your own numbers; the current one shows what's next and how to get there.
import { api } from '../api.js';
import { h, add, clear, fmt, card, pageHead, icon, numInput, field, adorn, parseNum, saveStatus, reduceMotion, skeleton, input } from '../ui.js';
import { go } from '../app.js';
import { k401For } from '../plan.js';

const LINK_LABEL = { '/kids': 'Kids & school', '/retirement': 'Retirement plan', '/emergency': 'Emergency fund', '/accounts': 'Accounts', '/housing': 'Housing',
  '/whatif': 'What if', '/budgets': 'Budgets' };
const STATUS_LABEL = { done: 'Done', current: 'You’re here', todo: 'Up next', check: 'Check' };

export function skeletonView() {
  return h('div.page',
    h('div.page-head', h('div', skeleton(26, '160px'), h('div', { style: { height: '8px' } }), skeleton(13, '420px'))),
    h('div.advisor-picker', [0, 1, 2, 3].map(() => h('div.advisor-card', skeleton(40, '40px'), skeleton(14, '70%'), skeleton(12, '50%')))),
    h('div.card', skeleton(220)));
}

export async function render(root) {
  let [data, plan] = await Promise.all([api.get('/advisor'), api.get('/settings/plan')]);
  const s = { ...data.settings };
  const savePlan = () => status.track(api.put('/settings/plan', plan), savePlan);
  const status = saveStatus();
  const save = () => status.track(api.put('/settings/advisor', s), save);
  let viewing = null; // a step the person clicked; null = their current step
  let animateNext = !reduceMotion();

  const picker = h('div.advisor-picker', { role: 'radiogroup', 'aria-label': 'Choose an advisor' });
  const body = h('div.stack');
  add(root, pageHead('Advisor', 'Pick a money plan. It places you on its steps from your own numbers and shows what to do next.', status.el), picker, body);

  const planOf = () => data.plans.find((p) => p.key === s.pick) || data.plans[0];
  const stepOf = (p, key) => p.steps.find((x) => x.key === key);

  function draw() {
    drawPicker();
    drawPlan();
    animateNext = false;
  }

  // ------------------------------------------------------------ the four advisors
  function drawPicker() {
    clear(picker, ...data.plans.map((p) => {
      const on = p.key === s.pick;
      const cur = p.current.length ? stepOf(p, p.current[0]) : null;
      return h('button.advisor-card' + (on ? '.on' : ''), {
        type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', style: { '--c': p.color },
        on: { click: () => { if (on) return; s.pick = p.key; viewing = null; animateNext = !reduceMotion(); draw(); save(); } },
      },
      h('div.row.tight', h('span.advisor-avatar', p.initials), h('div.advisor-who', h('strong', p.name), h('span.small.muted', p.plan))),
      h('div.advisor-dots', { 'aria-hidden': 'true' }, p.steps.map((x) => h('i.' + x.status))),
      h('div.small.ink2', cur ? `Step ${cur.n} of ${p.steps.length} · ${cur.title}` : 'Every step done'));
    }));
  }

  // ------------------------------------------------------------ the chosen plan
  function drawPlan() {
    const p = planOf();
    const cur = p.current.length ? stepOf(p, p.current[0]) : null;
    const st = viewing ? stepOf(p, viewing) : cur;
    body.style.setProperty('--c', p.color); // the advisor's color for every card below
    clear(body,
      h('section.card.advisor-hero', { style: { '--c': p.color } }, st ? hero(p, st) : allDone(p)),
      card('Your steps', { sub: `${p.done} of ${p.steps.length} done · click a bucket to see it` },
        h('div.bucket-row', { style: { '--c': p.color, '--n': p.steps.length } }, p.steps.map((x) => bucket(p, x, st && x.key === st.key)))),
      k401Card(),
      h('div.grid.cols-2', principles(p), extraCard(p)));
  }

  function amounts(x) {
    if (x.status === 'check' && !x.target) return null;
    if (x.breakdown) return `${fmt.money0(x.breakdown.counted)} (${fmt.pct(x.have, 1)}) of ${fmt.money0(x.breakdown.target)} (${fmt.pct(x.target)})`;
    if (x.unit === 'pct') return `${fmt.pct(x.have, 1)} of ${fmt.pct(x.target)}`;
    if (!x.target) return null;
    return x.paid ? `${fmt.money0(x.have)} of ${fmt.money0(x.target)} paid off` : `${fmt.money0(x.have)} of ${fmt.money0(x.target)}`;
  }

  function jar(x, big = false) {
    const pct = Math.round(x.fill * 100);
    const fill = h('span.jar-fill', { style: { height: animateNext ? '0%' : `${pct}%` } });
    if (animateNext) requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.height = `${pct}%`; }));
    return h('span.jar' + (big ? '.big' : '') + '.' + x.status, { 'aria-hidden': 'true' }, fill,
      h('span.jar-label', x.status === 'done' ? icon('check') : x.status === 'check' && !x.target ? '?' : `${pct}%`));
  }

  function hero(p, st) {
    const isCur = p.current.includes(st.key);
    const many = p.current.length > 1;
    const eyebrow = !isCur ? `Step ${st.n} of ${p.steps.length}` + (st.status === 'done' ? ' · done' : '')
      : many ? `You’re on steps ${p.current.map((k) => stepOf(p, k).n).join(', ').replace(/, (\d+)$/, ' and $1')} together`
        : `You’re on step ${st.n} of ${p.steps.length}`;
    const amt = amounts(st);
    const label = st.link ? LINK_LABEL[st.link.split('?')[0]] : null;
    return h('div.hero-grid',
      h('div.hero-jar', jar(st, true), amt ? h('div.small.ink2.hero-amt', amt) : null),
      h('div.hero-main',
        h('div.eyebrow', h('span.advisor-avatar.sm', p.initials), eyebrow),
        h('h2.hero-title', st.title),
        h('div.ink2', h('strong', st.goal), ' · ', st.why),
        many && isCur ? h('div.row.tight.hero-pills', p.current.map((k) => {
          const x = stepOf(p, k);
          return h('button.chip.chip-btn' + (x.key === st.key ? '.accent' : ''), { type: 'button', on: { click: () => { viewing = x.key === p.current[0] ? null : x.key; drawPlan(); } } }, `Step ${x.n}`);
        })) : null,
        st.how ? h('div.callout.hero-how', h('div.row.tight', icon('flag'), h('strong', 'How to get there')), h('div', st.how)) : null,
        st.breakdown ? breakdownView(st.breakdown, st.target) : null,
        st.ideas.length ? h('div', h('div.hero-sub', st.status === 'done' ? 'Where you stand' : 'What’s next'),
          h('ul.idea-list', st.ideas.map((t) => h('li', icon('chevron-right'), h('span', t))))) : null,
        h('div.row.tight', { style: { marginTop: '4px' } },
          label ? h('button.btn.sm.primary', { type: 'button', on: { click: () => go(st.link) } }, `Open ${label}`, icon('chevron-right')) : null,
          viewing && !isCur && p.current.length ? h('button.btn.sm.ghost', { type: 'button', on: { click: () => { viewing = null; drawPlan(); } } }, icon('undo'), 'Back to your step') : null)));
  }

  // Where the retirement money comes from, dollars and share of pay side by side, and where any gap could go.
  function breakdownView(bd, target) {
    const pc = (v) => fmt.pct(v, 1);
    const goal = `toward ${fmt.pct(target)}`;
    const src = h('div.table-wrap', h('table.t.compact.breakdown',
      h('thead', h('tr', h('th', 'Where it comes from'), h('th.num', '$ a year'), h('th.num', '% of pay'), h('th', `Counts ${goal}`))),
      h('tbody', bd.rows.map((r) => h('tr' + (r.counts ? '' : '.not-counted'),
        h('td', r.label, h('div.small.muted', r.note)), h('td.num', fmt.money0(r.dollars)), h('td.num', pc(r.pct)),
        h('td', r.counts ? h('span.chip.good', icon('check'), 'counts') : h('span.chip', 'not counted'))))),
      h('tfoot',
        h('tr', h('td', h('strong', 'Counted now')), h('td.num', h('strong', fmt.money0(bd.counted))), h('td.num', h('strong', pc(bd.counted_pct))), h('td')),
        h('tr', h('td', `Goal: ${fmt.pct(target)} of ${fmt.money0(bd.gross)} household pay`), h('td.num', fmt.money0(bd.target)), h('td.num', fmt.pct(target)), h('td')),
        h('tr', h('td', bd.gap > 0.5 ? 'Gap' : 'Over the goal by'), h('td.num', fmt.money0(bd.gap > 0.5 ? bd.gap : bd.counted - bd.target)),
          h('td.num', pc(bd.gap > 0.5 ? bd.gap_pct : bd.counted_pct - target)), h('td')))));
    const recs = bd.recs.length ? h('div.table-wrap', h('table.t.compact.breakdown',
      h('thead', h('tr', h('th', 'Where the gap could go, in order'), h('th.num', '$ a year'), h('th.num', '$ a month'), h('th.num', '% of pay'))),
      h('tbody', bd.recs.map((r) => h('tr', h('td', r.label, h('div.small.muted', r.note)), h('td.num', fmt.money0(r.dollars)),
        h('td.num', fmt.money0(r.monthly)), h('td.num', pc(r.pct))))))) : null;
    return h('div.stack.tight',
      h('div.hero-sub', 'The numbers'),
      src,
      bd.with_employer ? null : h('p.small.muted', { style: { margin: 0 } }, 'Dave counts only your own money toward 15%; the employer’s is a bonus on top.'),
      recs,
      bd.notes.length ? h('ul.idea-list', bd.notes.map((t) => h('li', icon('info'), h('span', t)))) : null);
  }

  // ------------------------------------------------------------ each person's 401(k) rules (saved in the retirement plan)
  const MODES = [{ value: 'pct', label: 'A % of pay I choose' }, { value: 'max', label: 'The max every year' }, { value: 'fixed', label: 'Only set choices (e.g. 0% or 3%)' }];
  const EMPLOYERS = [{ value: '', label: 'Not set yet' }, { value: 'match', label: 'Matches part of what I put in' },
    { value: 'flat', label: 'Puts in a set % of pay' }, { value: 'none', label: 'Nothing' }];

  function k401Card() {
    const people = plan.people || [];
    if (!people.length) return null;
    return card('Your 401(k)s', { sub: 'How each of you puts money in and how each employer adds to it. Every plan above uses this.' },
      h('div.k401-list', people.map((p) => personBlock(p))),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, 'Saved with your retirement plan, so the Retirement page uses it too. Pay = salary + bonus from the Retirement page.'));
  }

  function personBlock(p) {
    const wrap = h('div.k401-person');
    const year = new Date().getFullYear();
    const pay = (Number(p.salary) || 0) + (Number(p.bonus) || 0);
    const changed = async () => { build(); await savePlan(); data = await api.get('/advisor'); drawPicker(); drawPlan(); };
    const numField = (key, label, hint, suffix = '%', placeholder = '') => {
      const el = numInput(p[key] ?? '', { class: 'input num sm', style: { width: '84px' }, 'aria-label': `${p.name} ${label}`, placeholder });
      el.addEventListener('change', () => { const v = parseNum(el.value); p[key] = v; changed(); });
      return field(label, adorn(el, null, suffix), hint);
    };
    const fig = (label, v) => h('div.k401-fig', h('span.small.muted', label), h('strong', fmt.money0(v)), h('span.small.ink2', pay ? fmt.pct(v / pay, 1) : '—'));
    function build() {
      const mode = h('select.select.sm', { 'aria-label': `${p.name}: how you put money in` }, MODES.map((m) => h('option', { value: m.value, selected: (p.k401_mode || 'pct') === m.value }, m.label)));
      mode.addEventListener('change', () => { p.k401_mode = mode.value; changed(); });
      const emp = h('select.select.sm', { 'aria-label': `${p.name}: how the employer adds money` }, EMPLOYERS.map((m) => h('option', { value: m.value, selected: (p.employer || '') === m.value }, m.label)));
      emp.addEventListener('change', () => { p.employer = emp.value || undefined; if (!emp.value) delete p.employer; changed(); });
      const kind = h('select.select.sm', { 'aria-label': `${p.name}: pre-tax or Roth 401(k)` },
        [['', 'Pre-tax (traditional)'], ['roth', 'Roth']].map(([v, l]) => h('option', { value: v, selected: (p.k401_roth === true ? 'roth' : '') === v }, l)));
      kind.addEventListener('change', () => { if (kind.value === 'roth') p.k401_roth = true; else delete p.k401_roth; changed(); });
      const maxedVal = String(p.k401_maxed_on || '').slice(0, 4) === String(year) ? p.k401_maxed_on : '';
      const maxed = input({ type: 'date', value: maxedVal, class: 'input sm', min: `${year}-01-01`, max: `${year}-12-31`, 'aria-label': `${p.name}: day the ${year} limit was reached` });
      maxed.addEventListener('change', () => { if (maxed.value) p.k401_maxed_on = maxed.value; else delete p.k401_maxed_on; changed(); });
      const yours = [field('Kind of 401(k)', kind, p.k401_roth === true ? 'Comes out of pay after tax' : 'Comes out of pay before tax'),
        field('You put in', mode)];
      if ((p.k401_mode || 'pct') === 'pct') yours.push(numField('k401_pct', 'Percent of pay'));
      if (p.k401_mode === 'fixed') {
        const opts = input({ value: (p.k401_options || []).join(', '), class: 'input sm', style: { width: '110px' }, 'aria-label': `${p.name}: the plan's choices`, placeholder: '0, 3' });
        opts.addEventListener('change', () => { p.k401_options = opts.value.split(/[,\s]+/).map(parseNum).filter((v) => v !== null && v >= 0); changed(); });
        const choices = [...new Set([...(p.k401_options || []), Number(p.k401_pct) || 0])].sort((a, b) => a - b);
        const pick = h('select.select.sm', { 'aria-label': `${p.name}: the choice picked` }, choices.map((o) => h('option', { value: o, selected: Number(p.k401_pct || 0) === o }, `${o}%`)));
        pick.addEventListener('change', () => { p.k401_pct = Number(pick.value); changed(); });
        yours.push(field('The plan’s choices (%)', opts, 'Separated by commas'), field('Picked', pick));
      }
      const theirs = [field('Your employer', emp)];
      if (p.employer === 'match') theirs.push(numField('match_rate', 'Matches', 'Of each dollar you put in (50 = 50¢)', '%'), numField('match_cap', 'On up to', 'Of pay; blank = all of it', '% of pay', 'all'));
      if (p.employer === 'flat') theirs.push(numField('match_pct', 'Puts in', 'Of pay', '% of pay'), numField('flat_needs', 'If you put in', 'Blank = automatically', '%', '0'));
      if (!p.employer) theirs.push(h('p.small.muted', { style: { margin: 0, alignSelf: 'center' } }, `Counted as ${Number(p.match_pct) || 0}% of pay until you say how it works.`));
      yours.push(field(`Reached the ${year} limit on`, maxed, 'Blank = not yet. Paychecks after it have no 401(k) taken out'));
      const age = p.birth_year ? year - Number(p.birth_year) : null;
      const k = k401For(p, plan, pay, 0, age, year);
      clear(wrap,
        h('div.k401-head', h('strong', p.name || 'Person'), h('span.small.muted', pay ? `${fmt.money0(pay)} pay` : 'No pay in the plan')),
        h('div.form-grid', ...yours, ...theirs),
        h('div.k401-figs', fig('You put in', k.employee), fig('Employer adds', k.employer), fig('Total a year', k.employee + k.employer),
          h('div.small.muted.k401-limit', k.maxed ? `Reached the ${year} limit (${fmt.money0(k.limit)}) on ${fmt.date(k.maxed)}`
            : k.employee >= k.limit - 1 ? `At the ${year} limit (${fmt.money0(k.limit)})` : `${year} limit ${fmt.money0(k.limit)}`)));
    }
    build();
    return wrap;
  }

  function allDone(p) {
    return h('div.hero-grid', h('div.hero-jar', h('span.jar.big.done', h('span.jar-fill', { style: { height: '100%' } }), h('span.jar-label', icon('check')))),
      h('div.hero-main', h('div.eyebrow', h('span.advisor-avatar.sm', p.initials), 'Every step done'), h('h2.hero-title', 'You’ve done every step on this plan.'),
        h('div.ink2', 'Keep it going, and try another advisor to see your money another way.')));
  }

  function bucket(p, x, selected) {
    const amt = amounts(x);
    return h('button.bucket.' + x.status + (selected ? '.selected' : ''), {
      type: 'button', 'aria-pressed': selected ? 'true' : 'false',
      'aria-label': `Step ${x.n}: ${x.title}. ${STATUS_LABEL[x.status]}${amt ? `, ${amt}` : ''}.`,
      on: { click: () => { viewing = p.current[0] === x.key ? null : x.key; drawPlan(); body.querySelector('.advisor-hero').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'nearest' }); } },
    }, jar(x), h('span.bucket-n', `Step ${x.n}`), h('span.bucket-title', x.title), h('span.bucket-status', STATUS_LABEL[x.status]));
  }

  function principles(p) {
    return h('section.card', { style: { '--c': p.color } },
      h('div.card-head', h('h2', `How ${p.name === 'FIRE' ? 'FIRE' : p.name.replace(/^The /, 'the ')} thinks`), h('span.sub', p.plan)),
      h('p.ink2', { style: { marginTop: 0 } }, p.tagline),
      h('ul.idea-list', p.principles.map((t) => h('li', icon('check'), h('span', t)))),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, 'A summary of each approach as its authors describe it in public; the app isn’t affiliated with or endorsed by them. '
        + 'It’s an education tool, not personal advice: check big moves with a fee-only planner or a tax pro.'));
  }

  // ------------------------------------------------------------ the card that fits each plan
  function extraCard(p) {
    if (p.key === 'ramit') return spendingPlanCard(p);
    if (p.key === 'fire') return fireCard(p);
    return knownCard(p);
  }

  function spendingPlanCard(p) {
    const sp = p.spending_plan;
    if (!sp) return card('Conscious Spending Plan', {}, h('p.small.muted', 'Shows once there’s a complete month of cash flow.'));
    const rows = sp.parts.map((x) => {
      const max = 0.8;
      const lo = x.lo / max * 100, hi = (x.hi ?? x.lo + 0.3) / max * 100;
      const ok = x.share >= x.lo - 1e-9 && (x.hi === null || x.share <= x.hi + 1e-9);
      const target = x.hi === null ? `${fmt.pct(x.lo)}+` : `${fmt.pct(x.lo)}–${fmt.pct(x.hi)}`;
      return h('div.csp-row',
        h('div.row.tight', h('strong', x.label), h('span.spacer'), h('span.small.ink2', `${fmt.money0(x.monthly)}/mo · `, h('strong', fmt.pct(x.share))), h('span.small.muted', ` aim ${target}`),
          h('span.chip' + (ok ? '.good' : ''), ok ? 'on target' : x.share < x.lo ? 'under' : 'over')),
        h('div.csp-track', h('span.csp-band', { style: { left: `${lo}%`, width: `${Math.min(hi, 100) - lo}%` } }),
          h('span.csp-bar', { style: { width: `${Math.min(x.share / max * 100, 100)}%` } })));
    });
    return card('Conscious Spending Plan', { sub: `Of ${fmt.money0(sp.income)} a month coming in · ${sp.months}-month average` },
      h('div.stack.tight', rows),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, 'Fixed costs: home, groceries, cars, insurance, health, family. Guilt-free: everything else, on purpose. The shaded band is Ramit’s range.'));
  }

  function fireCard(p) {
    const fi = p.fi;
    const share = fi.number ? Math.min(fi.invested / fi.number, 1) : 0;
    const fig = (label, value, sub) => h('div', h('div.small.muted', label), h('div.big-num', value), sub ? h('div.small.ink2', sub) : null);
    return card('Your FI numbers', { sub: '25× a year’s spending, at 5% after inflation' },
      h('div.two-figs', fig('FI number', fmt.money0(fi.number)), fig('Invested now', fmt.money0(fi.invested), `${fmt.pct(share)} of the way`),
        fig('Years to FI', fi.years === null ? '80+' : `${Math.round(fi.years)}`, fi.rate !== null ? `saving ${fmt.pct(fi.rate)} of income` : null)),
      h('div.meter.fi-meter', { role: 'meter', 'aria-label': 'Progress to financial independence', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(share * 100) },
        h('span', { style: { width: `${share * 100}%` } })),
      fi.years_at_50 !== null && (fi.rate ?? 0) < 0.5 ? h('p.small.ink2', { style: { margin: '10px 0 0' } }, `Saving half of what comes in would make it about ${Math.round(fi.years_at_50)} years.`) : null,
      h('p.small.muted', { style: { margin: '8px 0 0' } }, 'Invested = retirement, brokerage and HSA accounts. Spending = the last 3 complete months.'));
  }

  function knownCard(p) {
    const ded = numInput(s.deductibles ?? 3000, { kind: 'money', class: 'input num sm', style: { width: '110px' }, 'aria-label': 'Highest deductibles' });
    const kids = numInput(s.kids ?? '', { kind: 'int', class: 'input num sm', style: { width: '70px' }, 'aria-label': 'Kids saving for college', placeholder: '?' });
    const changed = async () => {
      s.deductibles = parseNum(ded.value) ?? 3000;
      const k = parseNum(kids.value);
      s.kids = k === null ? null : Math.max(Math.round(k), 0);
      await save();
      data = await api.get('/advisor');
      drawPicker(); drawPlan();
    };
    ded.addEventListener('change', changed);
    kids.addEventListener('change', changed);
    return card('What the app can’t see', { sub: 'A couple of answers make the steps fit you' },
      h('div.form-grid',
        field('Highest insurance deductibles', adorn(ded, '$'), 'Health + auto + home: the Money Guy’s step 1'),
        data.facts.kids_listed
          ? field('Kids saving for college', h('a', { href: '#/kids' }, `${data.facts.kids} from Kids & school`), 'Dave’s step 5')
          : field('Kids saving for college', kids, 'Dave’s step 5 (0 if none), or add them on Kids & school')),
      h('p.small.muted', { style: { margin: '10px 0 0' } }, `Extra money a month used for dates: ${fmt.money0(data.facts.monthly)}`
        + (data.facts.leftover !== null ? ' (what was left over, or the amount on the What-if page).' : '.')));
  }

  draw();
}
