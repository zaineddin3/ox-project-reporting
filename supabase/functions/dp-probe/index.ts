// "dp-probe": admin-only test of the Sitemate Open API (one GET under the Dashpivot API), so Dashpivot reading can be checked
// and fixed against real answers. Uses the credentials saved in public.dp_api; never returns them.
import { createClient } from 'npm:@supabase/supabase-js@2';
const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const keyFrom = (a: string, b: string) => { const v = Deno.env.get(a); if (v) return v; try { const j = JSON.parse(Deno.env.get(b) ?? '{}'); return (j.default ?? Object.values(j)[0] ?? '') as string; } catch { return ''; } };
const server = createClient(URL_, keyFrom('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS'), { auth: { persistSession: false } });
const pub = keyFrom('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEYS');
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const jwt = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const u = createClient(URL_, pub, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${jwt}` } } });
  const { data: admin } = await u.rpc('is_admin');
  if (admin !== true) return json({ error: 'Admins only.' }, 403);
  const b = await req.json().catch(() => ({}));
  const path = String(b.path || '');
  if (!/^\/[A-Za-z0-9_\-\/?=&%.,:{}"\[\]+]*$/.test(path) || path.includes('..')) return json({ error: 'Bad path.' }, 400);
  const { data: row } = await server.from('dp_api').select('*').eq('id', 1).maybeSingle();
  if (!row) return json({ error: 'Not connected.' }, 400);
  let token = row.token;
  if (!token || !row.token_exp || Date.parse(row.token_exp) < Date.now()) {
    const r = await fetch('https://auth.sitemate.com/oauth2/token', { method: 'POST', headers: { Authorization: 'Basic ' + b64(`${row.client_id}:${row.client_secret}`), 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', scope: 'target-entity:63067314-10ed-4e4f-b122-5dfbf75a33d2' }) });
    const j = await r.json().catch(() => ({})); if (!j.access_token) return json({ error: 'token', status: r.status, body: j }, 400);
    token = j.access_token; await server.from('dp_api').update({ token, token_exp: new Date(Date.now() + ((+j.expires_in || 3600) - 120) * 1000).toISOString() }).eq('id', 1);
  }
  const base = (row.subdomain ? `https://${row.subdomain}-api.sitemate.com` : 'https://api.sitemate.com') + (b.root ? '' : '/openapi/dashpivot/v1');
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  return json({ status: r.status, body: (await r.text()).slice(0, Math.min(+b.max || 6000, 60000)) });
});
