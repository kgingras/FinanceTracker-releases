// Finance Tracker demo (build/build_demo.py): answers the pages' /api requests from recorded sample data.
(function () {
  const realFetch = window.fetch.bind(window);
  const base = document.baseURI;
  let mock = null;
  const ready = realFetch(new URL('static/demo/mock.json', base)).then((r) => r.json()).then((m) => { mock = m; });
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const norm = (path, params) => { const q = [...params.entries()].filter(([k]) => !['force', 'part', 'folders'].includes(k)).map(([k, v]) => `${k}=${v}`).sort(); return path + (q.length ? '?' + q.join('&') : ''); };
  let lastNote = 0;
  const loadedAt = Date.now();
  async function note() {
    if (Date.now() - loadedAt < 6000 || Date.now() - lastNote < 5000) return; // the app saves view choices on its own while it opens
    lastNote = Date.now();
    try { (await import(new URL('static/js/ui.js', base).href)).toast('Demo: changes aren’t saved. Get the free app to try it with your own money.', { kind: 'info' }); } catch { /* no toast */ }
  }
  // /transactions with the page's filters, over every recorded transaction
  function transactions(p) {
    let rows = mock.__transactions;
    const q = (p.get('q') || '').toLowerCase();
    if (q) rows = rows.filter((t) => [t.description, t.notes, t.payee, t.memo].some((x) => (x || '').toLowerCase().includes(q)));
    if (p.get('account_id')) rows = rows.filter((t) => String(t.account_id) === p.get('account_id'));
    const cat = p.get('category_id');
    if (cat) rows = rows.filter((t) => (cat === 'none' ? !t.category_id : String(t.category_id) === cat));
    if (p.get('kind')) rows = rows.filter((t) => t.category_kind === p.get('kind'));
    if (p.get('start')) rows = rows.filter((t) => t.date >= p.get('start'));
    if (p.get('end')) rows = rows.filter((t) => t.date <= p.get('end'));
    if (p.get('min')) rows = rows.filter((t) => Math.abs(t.amount) >= +p.get('min'));
    if (p.get('max')) rows = rows.filter((t) => Math.abs(t.amount) <= +p.get('max'));
    const area = p.get('area_id');
    if (area) rows = rows.filter((t) => (area === 'none' ? !t.area_id && !t.parts : String(t.area_id) === area || (t.parts || []).some((x) => String(x.area_id) === area)));
    const line = p.get('area_line_id');
    if (line) rows = rows.filter((t) => (line === 'none' ? !t.area_line_id : String(t.area_line_id) === line));
    const sum = (f) => Math.round(rows.filter(f).reduce((s, t) => s + t.amount, 0) * 100) / 100;
    const off = +(p.get('offset') || 0), lim = +(p.get('limit') || 100);
    return { rows: rows.slice(off, off + lim), total: rows.length, sum: sum(() => true), sum_in: sum((t) => t.amount > 0), sum_out: sum((t) => t.amount < 0) };
  }
  // sections on the Accounts page (sections.py): add, rename, move and remove work until the page is reloaded
  function sections([id, move], method, b) {
    const d = mock['/account-sections'];
    const put = (key, before) => { d.order = d.order.filter((k) => k !== key); d.order.splice(before ? d.order.indexOf(before) : d.order.length, 0, key); };
    if (move) { put(id, b.before); return { order: d.order }; }
    if (method === 'POST') {
      const s = { id: b.id || `s${Math.max(0, ...d.custom.map((x) => +x.id.slice(1))) + 1}`, name: b.name };
      d.custom.push(s);
      put(s.id, b.id ? b.before : d.order[0]);
      return s;
    }
    const s = d.custom.find((x) => x.id === id);
    if (method === 'PATCH') { s.name = b.name; return s; }
    const before = d.order[d.order.indexOf(id) + 1] || null;
    d.custom = d.custom.filter((x) => x !== s);
    d.order = d.order.filter((k) => k !== id);
    return { ...s, accounts: [], before };
  }
  window.fetch = async function (input, opts = {}) {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (i < 0) return realFetch(input, opts);
    await ready;
    const path = url.pathname.slice(i + 4), method = (opts.method || 'GET').toUpperCase();
    if (method === 'GET') {
      if (path === '/transactions') return json(transactions(url.searchParams));
      if (path === '/update/check') return json({ running: mock['/meta']?.version, behind: 0, can_update: false, mode: 'demo', restart_needed: false, error: null });
      if (path.startsWith('/export') || path === '/backup') return json({ error: 'That works in the app, not in this demo.' }, 400);
      if (path === '/area-rules/preview') return json({ total: 0, here: 0, elsewhere: 0, untagged: 0, examples: [] });
      const k = norm(path, url.searchParams);
      if (k in mock) return json(mock[k]);
      if (path in mock) return json(mock[path]);
      const near = Object.keys(mock).find((x) => x.startsWith(path + '?'));
      return json(near ? mock[near] : {});
    }
    if (path === '/whatif/ladder') return json(mock['/whatif/ladder']);
    if (path === '/whatif/compute') return json({ error: 'Scenarios are worked out by the app on your PC; try them in the free app.' }, 400);
    if (path === '/whatif/todo') return json(mock['/whatif/todo'] || { todo: null });
    if (path === '/shutdown' || path === '/update') return json({ error: 'This is the demo: there’s nothing to quit or update.' }, 400);
    note();
    if (path.startsWith('/account-sections')) return json(sections(path.split('/').slice(2), method, JSON.parse(opts.body || '{}')));
    return json({ ok: true, id: 0, count: 0, applied: 0, tagged: 0, demo: true });
  };
  // a slim banner on top: what this is, and where to get the app
  const banner = () => {
    const b = document.createElement('div');
    b.className = 'demo-banner';
    b.innerHTML = '<strong>Demo</strong> with a made-up household · changes aren’t saved · <a href="https://github.com/kgingras/FinanceTracker-releases/releases/latest" target="_blank" rel="noopener">Get the free app for Windows</a>';
    document.body.prepend(b);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', banner); else banner();
})();
