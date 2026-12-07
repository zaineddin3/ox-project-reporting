// Supabase Edge Function "aconex": the Drawings tab of Oxford Project Reporting. It reads each job's latest electrical drawings
// from the builder's Aconex project (Oracle Aconex API, OAuth "User-Bound Integration"), keeps them in the job's data and their PDFs
// in the app's file storage. The Lobby client ID and secret are kept in public.ax_api (one row, row level security on and no
// policies), so the app can't read them back; only this function can. Anyone calling it must be signed in and able to see the job;
// the scheduler calls it with the same key as the "dashpivot" function (public.dp_cron). See ax.js for the logic.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { handle, CORS } from './ax.js';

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
// a GET to the Aconex API (only ever api.aconex.com), signing in again once if the token has run out
async function axFetch(path: string, timeout = 30000): Promise<Response> {
  if (!path.startsWith('/api/')) throw new Error('bad path');
  let t = await token(); let r = await fetch(API + path, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(timeout) });
  if (r.status === 401) { await r.body?.cancel(); t = await token(true); r = await fetch(API + path, { headers: { Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(timeout) }); }
  return r;
}
const dispName = (h: string | null) => { const s = String(h || ''); const m = s.match(/filename\*\s*=\s*UTF-8''([^;]+)/i); if (m) { try { return decodeURIComponent(m[1]); } catch { /* fall through */ } } return (s.match(/filename\s*=\s*"?([^";]+)"?/i) || [])[1] || ''; };
let errMaybe = true;
const ax = {
  configured: async () => { try { const r = await apiRow(); return !!(r && r.client_id && r.client_secret); } catch { return false; } },
  status: async () => {
    let r: any; try { r = await apiRow(); } catch (e) { return { configured: false, off: missing(e) || /switched on/.test(String((e as Error).message)) }; }
    if (!r) return { configured: false };
    const m = String(r.last_error || '').match(/^(\d{4}-\d\d-\d\dT[\d:.]+Z) ([\s\S]*)$/);
    return { configured: !!(r.client_id && r.client_secret), site: r.user_site || '', userId: r.user_id || '', updatedAt: r.updated_at, lastError: m ? m[2] : (r.last_error || ''), lastErrorAt: m ? m[1] : '' };
  },
  save: async (c: { clientId: string; clientSecret: string; userId: string; site: string; by: string }) => {
    const prev = await apiRow(); const secret = c.clientSecret || (prev && prev.client_id === c.clientId ? prev.client_secret : '') || '';
    if (!secret) throw new Error('Enter the client secret too.');
    const t = await newToken(c.clientId, secret, c.userId, c.site); // check them before keeping them
    const { error } = await server.from('ax_api').upsert({ id: 1, client_id: c.clientId, client_secret: secret, user_id: c.userId, user_site: c.site, token: t.token, token_exp: new Date(t.exp).toISOString(), last_error: '', updated_at: new Date().toISOString(), updated_by: c.by });
    if (error) throw error;
  },
  clear: async () => { const { error } = await server.from('ax_api').delete().eq('id', 1); if (error) throw error; },
  get: async (path: string) => { const r = await axFetch(path); return { status: r.status, text: await r.text() }; },
  // one file, read whole (up to max bytes); bigger ones are left in Aconex and streamed when opened
  pdf: async (prj: string, doc: string, max: number) => {
    const r = await axFetch(`/api/projects/${prj}/register/${doc}`, 60000);
    if (r.status !== 200) return { status: r.status, text: await r.text().catch(() => '') };
    if (+(r.headers.get('content-length') || 0) > max) { await r.body?.cancel(); return { status: 200, tooBig: true }; }
    const reader = r.body!.getReader(); const parts: Uint8Array[] = []; let n = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; if (n > max) { await reader.cancel(); return { status: 200, tooBig: true }; } parts.push(value); }
    const bytes = new Uint8Array(n); let o = 0; for (const p of parts) { bytes.set(p, o); o += p.length; }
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

Deno.serve((req: Request) => handle(req, {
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
