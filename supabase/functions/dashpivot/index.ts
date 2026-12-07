// Supabase Edge Function "dashpivot": Dashpivot sign in / out for Oxford Project Reporting (Site diary & hours).
// Sign-ins pulled by the desktop app, and any Flowsite link, username and password, for each job are kept in public.dp_links, which has row level security on and no
// policies, so the app can't read them back; only this function (server side) can. Anyone calling it must be signed in to the
// app and able to see the project. See dp.js for the parsing and the request handling.
// Dashpivot can also be read by this function itself through the Sitemate Open API, with credentials kept in public.dp_api.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, imgOk } from './dp.js';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const keyFrom = (single: string, many: string): string => {
  const v = Deno.env.get(single);
  if (v) return v;
  try { const j = JSON.parse(Deno.env.get(many) ?? '{}'); return (j.default ?? Object.values(j)[0] ?? '') as string; } catch { return ''; }
};
const SERVER_KEY = keyFrom('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS');
const PUBLIC_KEY = keyFrom('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const server = createClient(URL_, SERVER_KEY, opts);
const asUser = (jwt: string) => createClient(URL_, PUBLIC_KEY, { ...opts, global: { headers: { Authorization: `Bearer ${jwt}` } } });

const b64 = (s: string) => { const u = new TextEncoder().encode(s); let t = ''; for (const c of u) t += String.fromCharCode(c); return btoa(t); };
// follow redirects by hand so the username and password are never sent on to another site (e.g. the storage the file is served from)
async function get(url: string | URL, headers: Record<string, string>): Promise<Response> {
  let u = new URL(url); let h = { ...headers };
  for (let i = 0; i < 6; i++) {
    const r = await fetch(u, { headers: h, redirect: 'manual', signal: AbortSignal.timeout(25000) });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      await r.body?.cancel();
      const next = new URL(loc, u);
      if (next.origin !== u.origin) { delete h.Authorization; }
      u = next; continue;
    }
    return r;
  }
  throw new Error('the link redirected too many times');
}
async function fetchUrl(url: string, cred: { username: string; password: string }, etag: string) {
  const extra: Record<string, string> = etag ? { 'If-None-Match': etag } : {};
  let r = await get(url, { Authorization: 'Basic ' + b64(`${cred.username}:${cred.password}`), Accept: 'text/csv, text/plain, */*', ...extra });
  if (r.status === 401 || r.status === 403) {
    // some hosted links take the username and password in the address instead (as in Flowsite's Excel-on-Mac steps)
    await r.body?.cancel();
    const u = new URL(url); u.searchParams.set('username', cred.username); u.searchParams.set('password', cred.password);
    const r2 = await get(u, { Accept: 'text/csv, text/plain, */*', ...extra });
    if (r2.ok || r2.status === 304) r = r2; else await r2.body?.cancel();
  }
  const text = r.status === 200 ? await r.text() : (await r.body?.cancel(), '');
  return { status: r.status, text, etag: r.headers.get('etag') ?? '', type: r.headers.get('content-type') ?? '' };
}


/* ---------- Sitemate Open API (server-side reading of Dashpivot) ----------
   The Flowsite developer credentials (client ID and secret) are kept in public.dp_api (one row, RLS on, no policies), so only
   this function can read them. Access tokens last an hour and are kept there too. */
const DASHPIVOT_ENTITY = '63067314-10ed-4e4f-b122-5dfbf75a33d2';
const apiRow = async () => { const { data, error } = await server.from('dp_api').select('*').eq('id', 1).maybeSingle(); if (error) throw error; return data; };
async function newToken(clientId: string, clientSecret: string): Promise<{ token: string; exp: number }> {
  const body = new URLSearchParams({ grant_type: 'client_credentials', scope: `target-entity:${DASHPIVOT_ENTITY}` });
  const r = await fetch('https://auth.sitemate.com/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + b64(`${clientId}:${clientSecret}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000) });
  const t = await r.text(); let j: any = {}; try { j = JSON.parse(t); } catch { /* not json */ }
  if (!r.ok || !j.access_token) {
    const why = String(j.error_description || j.error || '').slice(0, 160);
    if (r.status === 400 || r.status === 401) throw new Error('Sitemate didn’t accept the client ID and secret' + (why ? ` (Sitemate says: ${why})` : '') + '. Check them in Flowsite → Settings → Developer (generating new ones replaces the old secret).');
    throw new Error(`Sitemate sign-in failed (${r.status})` + (why ? `: ${why}` : '') + '.');
  }
  return { token: j.access_token, exp: Date.now() + Math.max(60, (+j.expires_in || 3600) - 120) * 1000 };
}
const apiBase = (sub: string) => (sub ? `https://${sub}-api.sitemate.com` : 'https://api.sitemate.com') + '/openapi/dashpivot/v1';
async function apiToken(force = false): Promise<{ token: string; base: string }> {
  const row = await apiRow(); if (!row) throw new Error('Dashpivot isn’t connected for the website yet.');
  if (!force && row.token && row.token_exp && Date.parse(row.token_exp) > Date.now()) return { token: row.token, base: apiBase(row.subdomain) };
  const t = await newToken(row.client_id, row.client_secret);
  await server.from('dp_api').update({ token: t.token, token_exp: new Date(t.exp).toISOString() }).eq('id', 1);
  return { token: t.token, base: apiBase(row.subdomain) };
}
// every form of an app created between two instants, oldest first, following the "next" links (only to Sitemate's own API hosts)
async function apiForms(app: string, start: number, end: number) {
  // nothing to ask for (e.g. a day still in the future): Sitemate refuses a range that ends before it starts
  if (!(end > start)) return { forms: [], complete: true };
  let { token, base } = await apiToken();
  const q = new URLSearchParams({ createdAt: JSON.stringify({ startDate: Math.round(start), endDate: Math.round(end) }), order: 'asc', pageSize: '100' });
  let url = `${base}/apps/${app}/forms?${q}`; const forms: any[] = []; let retried = false;
  for (let i = 0; i < 25; i++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
    if (r.status === 401 && !retried) { retried = true; ({ token } = await apiToken(true)); i--; continue; }
    if (r.status === 403) throw new Error('Sitemate says the API credentials can’t see this register. Check the Flowsite workspace is the Oxford one and has access to Dashpivot.');
    if (r.status === 404) throw new Error('Sitemate couldn’t find that Dashpivot register. Check the link pasted for this job.');
    if (r.status === 429) throw new Error('Sitemate is limiting requests right now. Try again in a minute.');
    if (!r.ok) { const t = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200); console.error('Sitemate', r.status, `app ${app}`, new Date(start).toISOString(), new Date(end).toISOString(), t); throw new Error(`Sitemate answered with an error (${r.status})` + (t ? `: ${t}` : '.')); }
    const j: any = await r.json();
    if (errMaybe) { errMaybe = false; await server.from('dp_api').update({ last_error: '' }).eq('id', 1).neq('last_error', ''); } // a read worked: the last problem is over
    const page = Array.isArray(j.data) ? j.data : [];
    forms.push(...page);
    if (!sampled && page[0]) { sampled = true; await server.from('dp_api').update({ sample: { at: new Date().toISOString(), app, form: page[0] } }).eq('id', 1); }
    const next = j.links && j.links.next;
    if (!next || !page.length) return { forms, complete: true };
    // Sitemate's own next link garbles the date filter (and is refused), so only its page cursor is used
    const cur = (() => { try { return new URL(next).searchParams.get('pageCursor') || ''; } catch { return ''; } })();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(cur)) return { forms, complete: false };
    q.set('pageCursor', cur); url = `${base}/apps/${app}/forms?${q}`;
  }
  return { forms, complete: false };
}

// a GET under the Dashpivot API, as JSON
async function apiGet(path: string) {
  let { token, base } = await apiToken(); let r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  if (r.status === 401) { ({ token } = await apiToken(true)); r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); }
  if (!r.ok) { const t = (await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200); throw new Error(`Sitemate answered with an error (${r.status})` + (t ? `: ${t}` : '.')); }
  return await r.json();
}
async function apiAll(path: string) {
  const out: any[] = []; let cur = '';
  for (let i = 0; i < 20; i++) {
    const j: any = await apiGet(path + (path.includes('?') ? '&' : '?') + 'pageSize=100' + (cur ? `&pageCursor=${encodeURIComponent(cur)}` : ''));
    const d = Array.isArray(j.data) ? j.data : []; out.push(...d);
    const next = j.links && j.links.next; if (!next || !d.length) break;
    try { cur = new URL(next).searchParams.get('pageCursor') || ''; } catch { cur = ''; } if (!cur) break;
  }
  return out;
}
// the job's Dashpivot folder (found by its job number, e.g. "OX64 - Mentmore"), the registers in its team folders, and which are
// the Sign In or Out and Weekly Timesheet ones
const regCache = new Map<string, { at: number; v: any }>();
async function apiRegisters(job: string) {
  const hit = regCache.get(job); if (hit && Date.now() - hit.at < 10 * 60000) return hit.v;
  const num = job.replace(/^OX/, ''); const re = new RegExp(`\\bOX[-\\s]?0*${num}\\b`, 'i');
  const roots = await apiAll('/folders'); let jobF: any = null;
  for (const r of roots) { if (re.test(r.name || '') && r.state === 'active') { jobF = r; break; } const kids = await apiAll(`/folders/${r.id}/children`); jobF = kids.find((k: any) => re.test(k.name || '') && k.state === 'active'); if (jobF) break; }
  if (!jobF) { const v = { job, folder: '', registers: [], apps: {} }; regCache.set(job, { at: Date.now(), v }); return v; }
  const teams = (await apiAll(`/folders/${jobF.id}/children`)).filter((t: any) => t.state === 'active');
  const registers: any[] = [];
  for (const t of [jobF, ...teams]) {
    let list: any[] = []; try { list = await apiAll(`/folders/${t.id}/apps`); } catch { continue; }
    for (const a of list) if (a && a.state === 'active' && a.kind !== 'action' && /^[0-9a-f]{24}$/.test(a.id || '')) registers.push({ id: a.id, name: String(a.name || '').trim(), folder: t === jobF ? '' : String(t.name || '') });
  }
  const pick = (f: (n: string) => boolean) => (registers.find((r) => f(r.name)) || {}).id;
  const apps: Record<string, string> = {};
  const si = pick((n) => /^sign\s*in\s*(or|\/|&)?\s*(sign\s*)?out$/i.test(n)) || pick((n) => /sign\s*in.*out/i.test(n) && !/sub.?contract|labou?r|hire|induction/i.test(n));
  const ts = pick((n) => /weekly\s*timesheet/i.test(n)); if (si) apps.signin = si; if (ts) apps.timesheet = ts;
  const v = { job, folder: String(jobF.name || ''), registers, apps }; regCache.set(job, { at: Date.now(), v }); return v;
}
let sampled = false; let errMaybe = true;
const api = {
  // the last problem is kept as "<when> <what>", and cleared when a read next works
  status: async () => { const r = await apiRow(); if (!r) return { configured: false }; const m = String(r.last_error || '').match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([\s\S]*)$/);
    return { configured: !!(r.client_id && r.client_secret), subdomain: r.subdomain || '', updatedAt: r.updated_at, lastError: m ? m[2] : (r.last_error || ''), lastErrorAt: m ? m[1] : '' }; },
  save: async (c: { clientId: string; clientSecret: string; subdomain: string; by: string }) => {
    const prev = await apiRow(); const secret = c.clientSecret || (prev && prev.client_secret) || '';
    const t = await newToken(c.clientId, secret); // check the credentials before keeping them
    const { error } = await server.from('dp_api').upsert({ id: 1, client_id: c.clientId, client_secret: secret, subdomain: c.subdomain, token: t.token, token_exp: new Date(t.exp).toISOString(), last_error: '', updated_at: new Date().toISOString(), updated_by: c.by });
    if (error) throw error;
  },
  clear: async () => { const { error } = await server.from('dp_api').delete().eq('id', 1); if (error) throw error; },
  forms: apiForms,
  registers: apiRegisters,
  // a picture from Dashpivot's picture stores (dp.js only passes their addresses), as base64 with its type read from the bytes
  img: async (u: string) => {
    const r = await fetch(u, { signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(`Dashpivot’s picture store answered ${r.status}.`);
    if (!imgOk(r.url)) throw new Error('That picture moved somewhere unexpected.');
    if (+(r.headers.get('content-length') || 0) > 8e6) throw new Error('That picture is too big.');
    const a = new Uint8Array(await r.arrayBuffer()); if (a.length > 8e6) throw new Error('That picture is too big.');
    const type = a[0] === 0xff && a[1] === 0xd8 ? 'image/jpeg' : a[0] === 0x89 && a[1] === 0x50 ? 'image/png' : a[0] === 0x52 && a[8] === 0x57 ? 'image/webp' : a[0] === 0x47 && a[1] === 0x49 ? 'image/gif' : '';
    if (!type) throw new Error('That isn’t a picture.');
    let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
    return { type, data: btoa(s) };
  },
  error: async (m: string) => { errMaybe = true; await server.from('dp_api').update({ last_error: `${new Date().toISOString()} ${m}` }).eq('id', 1); },
};

Deno.serve((req: Request) => handle(req, {
  getUser: async (jwt: string) => { const { data, error } = await server.auth.getUser(jwt); return error ? null : data.user; },
  canSee: async (jwt: string, pid: string) => { const { data, error } = await asUser(jwt).rpc('can_see_project', { pid }); return !error && data === true; },
  isAdmin: async (jwt: string) => { const { data, error } = await asUser(jwt).rpc('is_admin'); return !error && data === true; },
  api,
  cronKey: async () => { const { data } = await server.from('dp_cron').select('key').eq('id', 1).maybeSingle(); return (data && data.key) || ''; },
  projects: async () => {
    const { data, error } = await server.from('docs').select('path, data').eq('coll', 'projects'); if (error) throw error;
    return (data || []).filter((r: any) => r.data && !r.data.removed).map((r: any) => ({ id: String(r.path).split('/').pop(), name: String(r.data.name || ''), job: String(r.data.job || '') }));
  },
  scope: async (jwt: string) => { const { data } = await asUser(jwt).rpc('my_scope'); return (data as string) ?? ''; },
  db: {
    get: async (pid: string) => { const { data, error } = await server.from('dp_links').select('*').eq('project_id', pid).maybeSingle(); if (error) throw error; return data; },
    put: async (row: Record<string, unknown>) => { const { error } = await server.from('dp_links').upsert(row); if (error) throw error; },
    patch: async (pid: string, f: Record<string, unknown>) => { const { error } = await server.from('dp_links').update(f).eq('project_id', pid); if (error) throw error; },
    del: async (pid: string) => { const { error } = await server.from('dp_links').delete().eq('project_id', pid); if (error) throw error; },
  },
  fetchUrl,
  now: () => Date.now(),
}));
