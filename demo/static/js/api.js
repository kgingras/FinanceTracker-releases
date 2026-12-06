// Thin fetch wrapper. Every API call carries the per-launch token from the page.
const TOKEN = document.querySelector('meta[name="ft-token"]').content;
// True when this page came through Tailscale from another device (remote.py): it logged in, and Quit becomes Log out.
const remoteMeta = document.querySelector('meta[name="ft-remote"]');
export const REMOTE = !!(remoteMeta && remoteMeta.content === '1');
const toLogin = () => { location.href = '/login'; return new Promise(() => {}); };

async function request(method, path, body, isForm = false) {
  const opts = { method, headers: { 'X-FT-Token': TOKEN } };
  if (body !== undefined) {
    if (isForm) opts.body = body;
    else { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  }
  let res;
  try {
    res = await fetch('/api' + path, opts);
  } catch (e) {
    throw new Error('The app server isn’t responding. Start Finance Tracker again from its shortcut.');
  }
  const ct = res.headers.get('Content-Type') || '';
  const data = ct.includes('application/json') ? await res.json() : null;
  if (res.status === 401 && data && data.login) return toLogin();
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b = {}) => request('POST', p, b),
  put: (p, b = {}) => request('PUT', p, b),
  patch: (p, b = {}) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
  upload: (p, form) => request('POST', p, form, true),
  async download(path) {
    const res = await fetch('/api' + path, { headers: { 'X-FT-Token': TOKEN } });
    if (res.status === 401) return toLogin();
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = m ? m[1] : 'download';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  },
};

// Small cache for reference data used across pages.
let _meta = null, _cats = null, _accts = null;
export async function meta() { return _meta || (_meta = await api.get('/meta')); }
export async function categories(force = false) { if (force || !_cats) _cats = await api.get('/categories'); return _cats; }
export async function accounts(force = false) { if (force || !_accts) _accts = await api.get('/accounts'); return _accts; }
export function invalidate() { _cats = null; _accts = null; }
