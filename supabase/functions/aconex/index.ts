// Supabase Edge Function "aconex": the Drawings tab of Oxford Project Reporting. It reads each job's latest electrical drawings
// from the builder's Aconex project (Oracle Aconex API, OAuth "User-Bound Integration"), keeps them in the job's data and their PDFs
// in the app's file storage. The Lobby client ID and secret are kept in public.ax_api (one row, row level security on and no
// policies), so the app can't read them back; only this function can. Anyone calling it must be signed in and able to see the job;
// the scheduler calls it with the same key as the "dashpivot" function (public.dp_cron). See ax.js for the logic.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, CORS, readProjects, lobbyClientOk } from './ax.js';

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

const LOBBY = 'https://constructionandengineering.oraclecloud.com';
const API = 'https://api.aconex.com';
const b64 = (s: string) => { const u = new TextEncoder().encode(s); let t = ''; for (const c of u) t += String.fromCharCode(c); return btoa(t); };
const missing = (e: any) => /relation .*ax_api.* does not exist|schema cache|Could not find the table/i.test(String(e && (e.message || e)));
const apiRow = async () => {
  const { data, error } = await server.from('ax_api').select('*').eq('id', 1).maybeSingle();
  if (error) { if (missing(error)) throw new Error('The Aconex connection isn’t switched on on the server yet.'); throw error; }
  return data;
};
async function newToken(clientId: string, clientSecret: string, userId: string, site: string): Promise<{ token: string; exp: number }> {
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (userId) { body.set('user_id', userId); body.set('user_site', site || 'https://au1.aconex.com'); }
  const r = await fetch(`${LOBBY}/auth/token`, { method: 'POST', headers: { Authorization: 'Basic ' + b64(`${clientId}:${clientSecret}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000) });
  const t = await r.text(); let j: any = {}; try { j = JSON.parse(t); } catch { /* not json */ }
  if (!r.ok || !j.access_token) {
    const why = String(j.error_description || j.error || '').slice(0, 160);
    if (/account/i.test(why) && /more than one|linked|user_id/i.test(why)) throw new Error(`The Lobby account is linked to more than one Aconex account, so the Aconex user ID is needed (Oracle says: ${why}).`);
    if (r.status === 400 || r.status === 401) throw new Error('The Oracle Lobby didn’t accept the client ID and secret' + (why ? ` (Oracle says: ${why})` : '') + '. Check the OAuth client in the Lobby is a User-Bound Integration for Aconex.');
    throw new Error(`Signing in to Aconex failed (${r.status})` + (why ? `: ${why}` : '') + '.');
  }
  return { token: j.access_token, exp: Date.now() + Math.max(60, (+j.expires_in || 3600) - 120) * 1000 };
}
async function token(force = false): Promise<string> {
  const row = await apiRow(); if (!row) throw new Error('Aconex isn’t connected yet.');
  if (!force && row.token && row.token_exp && Date.parse(row.token_exp) > Date.now()) return row.token;
  const t = await newToken(row.client_id, row.client_secret, row.user_id || '', row.user_site || '');
  await server.from('ax_api').update({ token: t.token, token_exp: new Date(t.exp).toISOString() }).eq('id', 1);
  return t.token;
}
/* ---------- Aconex accounts ----------
   "main" is the User-Bound connection (public.ax_api). Others are accounts people signed in with ("Sign in with Aconex", OAuth
   Web Server Application, public.ax_accounts): each builder's Aconex project is read with whichever account can see it. */
const REDIRECT = `${URL_}/functions/v1/aconex/callback`;
const DONE = 'https://zaineddin3.github.io/ox-project-reporting/aconex-done.html';
const webRow = async () => { const { data } = await server.from('ax_web').select('*').eq('id', 1).maybeSingle(); return data; };
const accounts = async () => { const { data, error } = await server.from('ax_accounts').select('*').order('created_at'); if (error) throw error; return data || []; };
const tokOf = (j: any) => ({ at: String(j.access_token || j['access-token'] || ''), rt: String(j.refresh_token || j['refresh-token'] || ''), exp: +(j.expires_in || j['expires-in'] || 3600) });
const jwtClaims = (t: string): any => { try { const p = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(p + '==='.slice((p.length + 3) % 4)), (c) => c.charCodeAt(0)))); } catch { return {}; } };
async function lobbyToken(body: URLSearchParams, w: any) {
  const r = await fetch(`${LOBBY}/auth/token`, { method: 'POST', headers: { Authorization: 'Basic ' + b64(`${w.client_id}:${w.client_secret}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000) });
  const t = await r.text(); let j: any = {}; try { j = JSON.parse(t); } catch { /* not json */ }
  return { ok: r.ok, status: r.status, j, why: String(j.error_description || j.error || t.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 200) };
}
const refreshing = new Map<string, Promise<string>>();
async function acctToken(id: string, force = false): Promise<string> {
  const read = async () => { const { data } = await server.from('ax_accounts').select('*').eq('id', id).maybeSingle(); if (!data) throw new Error('That Aconex account was signed out.'); return data; };
  const a = await read();
  if (!force && a.access_token && a.token_exp && Date.parse(a.token_exp) > Date.now()) return a.access_token;
  if (refreshing.has(id)) return refreshing.get(id)!;
  const p = (async () => {
    const w = await webRow(); if (!w) throw new Error('Aconex sign-in isn’t set up (no Lobby client).');
    const r = await lobbyToken(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: a.refresh_token }), w);
    const t = tokOf(r.j);
    if (!r.ok || !t.at) {
      const b = await read(); // another run may have just refreshed it
      if (b.refresh_token !== a.refresh_token && b.access_token && Date.parse(b.token_exp) > Date.now()) return b.access_token;
      const m = `Aconex sign-in for ${a.label || a.email || 'this account'} has run out. Sign in with Aconex again.` + (r.why ? ` (Oracle says: ${r.why})` : '');
      await server.from('ax_accounts').update({ last_error: m, updated_at: new Date().toISOString() }).eq('id', id);
      throw Object.assign(new Error(m), { status: 401 });
    }
    await server.from('ax_accounts').update({ access_token: t.at, refresh_token: t.rt || a.refresh_token, token_exp: new Date(Date.now() + Math.max(60, t.exp - 120) * 1000).toISOString(), last_error: '' }).eq('id', id);
    return t.at;
  })();
  refreshing.set(id, p); try { return await p; } finally { refreshing.delete(id); }
}
const tokenFor = (acct: string, force = false) => acct === 'main' ? token(force) : acctToken(acct, force);
const mainOk = async () => { try { const r = await apiRow(); return !!(r && r.client_id && r.client_secret); } catch { return false; } };
// every account's projects, merged (a project two accounts can see is read with the first); which account reads which project
let ROUTE: { at: number; ver: string; map: Map<string, string>; list: any[] } | null = null;
const acctVer = async () => { const { data } = await server.from('ax_accounts').select('id, updated_at, created_at'); return (data || []).map((r: any) => r.id + r.created_at).sort().join('|'); };
async function listFor(acct: string): Promise<any[]> {
  let t = await tokenFor(acct); let r = await fetch(API + '/api/projects', { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(30000) });
  if (r.status === 401) { await r.body?.cancel(); t = await tokenFor(acct, true); r = await fetch(API + '/api/projects', { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(30000) }); }
  const txt = await r.text(); if (r.status !== 200) throw Object.assign(new Error(`Aconex answered with an error (${r.status}) listing the projects.`), { status: r.status });
  return readProjects(txt);
}
async function allProjects(force = false) {
  const ver = await acctVer();
  if (!force && ROUTE && ROUTE.ver === ver && Date.now() - ROUTE.at < 5 * 60000) return ROUTE;
  const accts: { id: string; label: string }[] = [];
  if (await mainOk()) accts.push({ id: 'main', label: 'the app’s Aconex connection' });
  const rows = await accounts(); for (const a of rows) accts.push({ id: a.id, label: a.label || a.email || 'Aconex account' });
  if (!accts.length) throw new Error('No Aconex account is signed in yet. Press Sign in with Aconex in the Drawings tab.');
  const map = new Map<string, string>(); const list: any[] = []; const errs: string[] = [];
  const got = await Promise.all(accts.map((a) => listFor(a.id).then((l) => ({ a, l }), (e) => ({ a, e }))));
  for (const g of got as any[]) {
    if (g.e) { errs.push(`${g.a.label}: ${g.e.message}`); if (g.a.id !== 'main') await server.from('ax_accounts').update({ last_error: String(g.e.message).slice(0, 300) }).eq('id', g.a.id); continue; }
    if (g.a.id !== 'main') await server.from('ax_accounts').update({ projects: g.l.map((p: any) => ({ id: p.id, name: p.name })), last_error: '' }).eq('id', g.a.id);
    for (const p of g.l) if (!map.has(p.id)) { map.set(p.id, g.a.id); list.push({ ...p, acct: g.a.id === 'main' ? '' : g.a.label }); }
  }
  if (!list.length && errs.length) throw Object.assign(new Error(errs.join(' · ')), { status: 401 });
  ROUTE = { at: Date.now(), ver, map, list }; return ROUTE;
}
async function acctOf(prj: string): Promise<string> {
  let R = await allProjects(); if (R.map.has(prj)) return R.map.get(prj)!;
  if (Date.now() - R.at > 60000) { R = await allProjects(true); if (R.map.has(prj)) return R.map.get(prj)!; }
  throw Object.assign(new Error('None of the signed-in Aconex accounts can see this job’s Aconex project. Sign in with Aconex using an account that’s on the project, or pick the project again.'), { status: 403 });
}
// a GET to the Aconex API (only ever api.aconex.com) with the account that can see the project, signing in again once if the token has run out
async function axFetch(path: string, timeout = 30000): Promise<Response> {
  if (!path.startsWith('/api/')) throw new Error('bad path');
  const m = path.match(/^\/api\/projects\/(\d{1,20})\//); const acct = m ? await acctOf(m[1]) : 'main';
  let t = await tokenFor(acct); let r = await fetch(API + path, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(timeout) });
  if (r.status === 401) { await r.body?.cancel(); t = await tokenFor(acct, true); r = await fetch(API + path, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(timeout) }); }
  return r;
}
const dispName = (h: string | null) => { const s = String(h || ''); const m = s.match(/filename\*\s*=\s*UTF-8''([^;]+)/i); if (m) { try { return decodeURIComponent(m[1]); } catch { /* fall through */ } } return (s.match(/filename\s*=\s*"?([^";]+)"?/i) || [])[1] || ''; };
let errMaybe = true;
const ax = {
  configured: async () => (await mainOk()) || (await accounts().then((a) => a.length > 0, () => false)),
  projects: async () => (await allProjects()).list,
  status: async () => {
    let r: any = null; let off = false; try { r = await apiRow(); } catch (e) { off = missing(e) || /switched on/.test(String((e as Error).message)); }
    const A = await accounts().catch(() => []); const w = await webRow().catch(() => null);
    const accts = A.map((a: any) => ({ id: a.id, label: a.label, email: a.email, n: Array.isArray(a.projects) ? a.projects.length : 0, names: (a.projects || []).slice(0, 60).map((p: any) => p.name), err: a.last_error, by: a.added_email, at: a.created_at }));
    const base = { accounts: accts, web: !!(w && w.client_id), redirect: REDIRECT, off };
    if (!r) return { ...base, configured: accts.length > 0, main: false };
    const m = String(r.last_error || '').match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([\s\S]*)$/);
    const mc = !!(r.client_id && r.client_secret);
    return { ...base, main: mc, configured: mc || accts.length > 0, site: r.user_site || '', userId: r.user_id || '', updatedAt: r.updated_at, lastError: m ? m[2] : (r.last_error || ''), lastErrorAt: m ? m[1] : '' };
  },
  // the Lobby "Web Server Application" client people sign in through: checked by trying a made-up code (a wrong client is refused as such)
  webSave: async (c: { clientId: string; clientSecret: string; by: string }) => {
    const prev = await webRow(); const secret = c.clientSecret || (prev && prev.client_id === c.clientId ? prev.client_secret : '') || '';
    if (!secret) throw new Error('Enter the client secret too.');
    const r = await lobbyToken(new URLSearchParams({ grant_type: 'authorization_code', code: 'check-' + crypto.randomUUID(), redirect_uri: REDIRECT }), { client_id: c.clientId, client_secret: secret });
    if (!lobbyClientOk(r.status, r.j)) throw new Error('The Oracle Lobby didn’t accept that client ID and secret' + (r.why ? ` (Oracle says: ${r.why})` : '') + '. Check it’s a Web Server Application client for Aconex.');
    const { error } = await server.from('ax_web').upsert({ id: 1, client_id: c.clientId, client_secret: secret, updated_at: new Date().toISOString(), updated_by: c.by }); if (error) throw error;
  },
  webClear: async () => { await server.from('ax_web').delete().eq('id', 1); },
  webInfo: async () => { const w = await webRow(); return w ? { by: String(w.updated_by || '') } : null; },
  login: async (u: { id: string; email: string }, pid: string) => {
    const w = await webRow(); if (!w) throw new Error('Aconex sign-in isn’t set up yet: it’s set up once for Oxford in the Drawings tab (Connect to Aconex, step 1).');
    await server.from('ax_login').delete().lt('created_at', new Date(Date.now() - 30 * 60000).toISOString());
    const state = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '');
    const { error } = await server.from('ax_login').insert({ state, user_id: u.id, user_email: u.email || '', pid }); if (error) throw error;
    return { url: `${LOBBY}/auth/authorize?` + new URLSearchParams({ response_type: 'code', client_id: w.client_id, redirect_uri: REDIRECT, state }).toString() };
  },
  acctDel: async (id: string, user: { id: string }, admin: boolean) => {
    const { data } = await server.from('ax_accounts').select('id, added_by').eq('id', id).maybeSingle(); if (!data) return;
    if (!admin && data.added_by !== user.id) throw Object.assign(new Error('Only an admin or the person who signed in can sign this Aconex account out.'), { status: 403 });
    await server.from('ax_accounts').delete().eq('id', id); ROUTE = null;
  },
  save: async (c: { clientId: string; clientSecret: string; userId: string; site: string; by: string }) => {
    const prev = await apiRow(); const secret = c.clientSecret || (prev && prev.client_id === c.clientId ? prev.client_secret : '') || '';
    if (!secret) throw new Error('Enter the client secret too.');
    const t = await newToken(c.clientId, secret, c.userId, c.site); // check them before keeping them
    const { error } = await server.from('ax_api').upsert({ id: 1, client_id: c.clientId, client_secret: secret, user_id: c.userId, user_site: c.site, token: t.token, token_exp: new Date(t.exp).toISOString(), last_error: '', updated_at: new Date().toISOString(), updated_by: c.by });
    if (error) throw error; ROUTE = null;
  },
  clear: async () => { const { error } = await server.from('ax_api').delete().eq('id', 1); if (error) throw error; ROUTE = null; },
  get: async (path: string) => { const r = await axFetch(path); return { status: r.status, text: await r.text() }; },
  // one file, read whole (up to max bytes); bigger ones are left in Aconex and streamed when opened
  pdf: async (prj: string, doc: string, max: number) => {
    const r = await axFetch(`/api/projects/${prj}/register/${doc}`, 40000);
    if (r.status !== 200) return { status: r.status, text: await r.text().catch(() => '') };
    if (+(r.headers.get('content-length') || 0) > max) { await r.body?.cancel(); return { status: 200, tooBig: true }; }
    // read straight into one buffer when the size is known (no second copy: the function's memory is limited)
    const len = +(r.headers.get('content-length') || 0); const reader = r.body!.getReader(); let n = 0; let bytes: Uint8Array;
    if (len > 0) {
      bytes = new Uint8Array(len);
      for (;;) { const { done, value } = await reader.read(); if (done) break; if (n + value.length > len) { await reader.cancel(); return { status: 200, tooBig: true }; } bytes.set(value, n); n += value.length; }
      if (n < len) bytes = bytes.subarray(0, n);
    } else {
      const parts: Uint8Array[] = [];
      for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > max) { await reader.cancel(); return { status: 200, tooBig: true }; } parts.push(value); }
      bytes = new Uint8Array(n); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; } parts.length = 0;
    }
    return { status: 200, bytes, name: dispName(r.headers.get('content-disposition')), type: r.headers.get('content-type') || '' };
  },
  stream: async (prj: string, doc: string, name: string) => {
    const r = await axFetch(`/api/projects/${prj}/register/${doc}`, 120000);
    if (r.status !== 200) { const t = await r.text().catch(() => ''); return new Response(JSON.stringify({ error: `Aconex answered with an error (${r.status}) when opening the file.` + (t ? ' ' + t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160) : '') }), { status: 502, headers: { ...CORS, 'Content-Type': 'application/json' } }); }
    const fn = (dispName(r.headers.get('content-disposition')) || name).replace(/["\r\n]/g, '');
    return new Response(r.body, { headers: { ...CORS, 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${fn.replace(/[^\x20-\x7e]/g, '_')}"`, 'Access-Control-Expose-Headers': 'Content-Disposition' } });
  },
  error: async (m: string) => { errMaybe = true; await server.from('ax_api').update({ last_error: `${new Date().toISOString()} ${m}` }).eq('id', 1); },
  ok: async () => { if (errMaybe) { errMaybe = false; await server.from('ax_api').update({ last_error: '' }).eq('id', 1).neq('last_error', ''); } },
};

// the job's drawings: documents in public.docs under the job's "dwgreg" collection, the same place the app reads (and hears about) them
const collOf = (pid: string) => pid === 'main' ? 'dwgreg' : `p/${pid}/dwgreg`;
const docs = {
  list: async (pid: string, ids?: string[]) => {
    const c = collOf(pid);
    const mk = () => { let q = server.from('docs').select('path, data').eq('coll', c); if (ids && ids.length) q = q.in('path', ids.map((i) => `${c}/${i}`)); return q.order('path'); };
    const out: Record<string, any> = {}; const step = 1000;
    for (let from = 0; ; from += step) {
      const { data, error } = await mk().range(from, from + step - 1); if (error) throw error;
      for (const r of data || []) out[String(r.path).slice(c.length + 1)] = r.data;
      if (!data || data.length < step) break;
    }
    return out;
  },
  put: async (pid: string, rows: { id: string; data: any }[]) => {
    const c = collOf(pid); const at = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await server.from('docs').upsert(rows.slice(i, i + 200).map((r) => ({ path: `${c}/${r.id}`, coll: c, data: r.data, updated_at: at })), { onConflict: 'path' });
      if (error) throw error;
    }
  },
  del: async (pid: string, ids: string[]) => {
    const c = collOf(pid);
    for (let i = 0; i < ids.length; i += 200) { const { error } = await server.from('docs').delete().in('path', ids.slice(i, i + 200).map((x) => `${c}/${x}`)); if (error) throw error; }
  },
};
// PDFs go into the app's file storage like any upload (tied to the job, so only people who can see the job can open them)
const store = {
  put: async (pid: string, bytes: Uint8Array, _name: string) => {
    const id = crypto.randomUUID() + '.pdf';
    if (pid !== 'main') await server.from('file_projects').insert({ id, project_id: pid }).then(() => {}, () => {});
    const { error } = await server.storage.from('files').upload(id, bytes, { contentType: 'application/pdf', upsert: false });
    if (error) throw new Error('Couldn’t keep the PDF in the app’s file storage: ' + error.message);
    return id;
  },
  del: async (ids: string[]) => {
    if (!ids.length) return;
    await server.storage.from('files').remove(ids);
    await server.from('file_projects').delete().in('id', ids).then(() => {}, () => {});
    await server.from('blobs').delete().in('id', ids).then(() => {}, () => {});
  },
};


// the Oracle Lobby sends people back here after "Sign in with Aconex": keep the account, then show the app's "signed in" page
async function callback(u: URL): Promise<Response> {
  const go = (q: Record<string, string>) => new Response(null, { status: 302, headers: { Location: DONE + '?' + new URLSearchParams(q).toString(), 'Cache-Control': 'no-store' } });
  const state = u.searchParams.get('state') || '', code = u.searchParams.get('code') || '';
  if (!/^[a-f0-9]{64}$/.test(state)) return go({ err: 'The sign-in link wasn’t valid. Start again from the Drawings tab.' });
  const { data: L } = await server.from('ax_login').delete().eq('state', state).select().maybeSingle();
  if (!L || Date.now() - Date.parse(L.created_at) > 30 * 60000) return go({ err: 'The sign-in took too long or was already used. Start again from the Drawings tab.' });
  const oe = u.searchParams.get('error'); if (oe || !code) return go({ err: oe === 'aconex_account_not_found' ? 'That Oracle account isn’t linked to an Aconex account.' : `Aconex sign-in didn’t finish${oe ? ` (${(u.searchParams.get('error_description') || oe).slice(0, 160)})` : ''}.` });
  try {
    const w = await webRow(); if (!w) throw new Error('Aconex sign-in isn’t set up.');
    const r = await lobbyToken(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT }), w);
    const t = tokOf(r.j);
    if (!r.ok && !lobbyClientOk(r.status, r.j)) throw new Error('Oracle didn’t accept the client secret saved for Aconex sign-in' + (r.why ? ` (${String(r.why).replace(/\.$/, '')})` : '') + '. Whoever set up Aconex sign-in (or an admin) needs to enter it again: Drawings tab → Change the sign-in client. In the Oracle Lobby, click the eye icon next to Client Secret so it shows letters and numbers before copying it.');
    if (!r.ok || !t.at) throw new Error('Oracle didn’t accept the sign-in' + (r.why ? `: ${r.why}` : '.'));
    const c = jwtClaims(t.at);
    const sub = String(c.sub || c.user_id || c.uid || ''), email = String(c.email || c.user_email || c.upn || c.preferred_username || '');
    const label = String(c.name || [c.given_name, c.family_name].filter(Boolean).join(' ') || email || c.user_name || '').slice(0, 120);
    const pr = await fetch(API + '/api/projects', { headers: { Authorization: `Bearer ${t.at}` }, signal: AbortSignal.timeout(30000) });
    const txt = await pr.text(); if (pr.status !== 200) throw new Error(`Signed in, but Aconex wouldn’t list this account’s projects (${pr.status}).`);
    const projects = readProjects(txt).map((p: any) => ({ id: p.id, name: p.name }));
    const row = { sub, label: label || `Aconex account (${projects.length} projects)`, email, refresh_token: t.rt, access_token: t.at, token_exp: new Date(Date.now() + Math.max(60, t.exp - 120) * 1000).toISOString(), projects, last_error: '', added_by: L.user_id, added_email: L.user_email, updated_at: new Date().toISOString() };
    const prev = sub ? (await server.from('ax_accounts').select('id').eq('sub', sub).maybeSingle()).data : null;
    const { error } = prev ? await server.from('ax_accounts').update(row).eq('id', prev.id) : await server.from('ax_accounts').insert(row);
    if (error) throw error; ROUTE = null;
    return go({ ok: '1', who: row.label, n: String(projects.length), claims: Object.keys(c).slice(0, 30).join(',') });
  } catch (e) { return go({ err: String((e as Error).message || e).slice(0, 300) }); }
}
Deno.serve((req: Request) => (req.method === 'GET' && new URL(req.url).pathname.endsWith('/callback')) ? callback(new URL(req.url)) : handle(req, {
  getUser: async (jwt: string) => { const { data, error } = await server.auth.getUser(jwt); return error ? null : data.user; },
  canSee: async (jwt: string, pid: string) => { const { data, error } = await asUser(jwt).rpc('can_see_project', { pid }); return !error && data === true; },
  isAdmin: async (jwt: string) => { const { data, error } = await asUser(jwt).rpc('is_admin'); return !error && data === true; },
  scope: async (jwt: string) => { const { data } = await asUser(jwt).rpc('my_scope'); return (data as string) ?? ''; },
  cronKey: async () => { const { data } = await server.from('dp_cron').select('key').eq('id', 1).maybeSingle(); return (data && data.key) || ''; },
  // every job still in the app (new ones included), with its name and site address for finding its Aconex project
  projects: async () => {
    const { data, error } = await server.from('docs').select('path, data').eq('coll', 'projects'); if (error) throw error;
    const live = (data || []).filter((r: any) => r.data && !r.data.removed).map((r: any) => String(r.path).split('/').pop() as string);
    const info: Record<string, any> = {};
    if (live.length) { const { data: I } = await server.from('docs').select('path, data').in('path', live.map((id) => id === 'main' ? 'project/info' : `p/${id}/project/info`)); for (const r of I || []) info[String(r.path).split('/')[1]] = r.data || {}; }
    return (data || []).filter((r: any) => r.data && !r.data.removed).map((r: any) => { const id = String(r.path).split('/').pop() as string; const i = info[id] || {};
      return { id, name: String(r.data.name || i.name || ''), job: String(i.job || ''), addr: String(i.siteAddr || '') }; });
  },
  ax, docs, store,
  now: () => Date.now(),
}));
