// Supabase Edge Function "signin": site sign in / out by QR code for Oxford Project Reporting.
// Public (no app sign-in): workers scan the job's QR code, which opens signin/ on the website with the job's id and key; that page
// calls this function. The key must match the one kept in the job's Project details (docs: project/info → qr.k), so a code that's
// been replaced stops working. Each sign in / out is a row in public.site_signins, added here with the server's time; nothing is
// ever changed or deleted. Deploy with verify_jwt off (it's called from a public page).
import { createClient } from 'npm:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL') ?? '';
const keyFrom = (single: string, many: string): string => {
  const v = Deno.env.get(single);
  if (v) return v;
  try { const j = JSON.parse(Deno.env.get(many) ?? '{}'); return (j.default ?? Object.values(j)[0] ?? '') as string; } catch { return ''; }
};
const server = createClient(URL_, keyFrom('SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEYS'), { auth: { persistSession: false, autoRefreshToken: false } });

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store' };
const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const clean = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const numOr = (v: unknown) => { const x = Number(v); return v !== null && v !== '' && Number.isFinite(x) ? x : null; };
const PER_DAY = 40; // most sign ins / outs one phone can add to a job in a day

// the job, if its key matches
async function job(p: string, k: string) {
  const path = p === 'main' ? 'project/info' : `p/${p}/project/info`;
  const { data, error } = await server.from('docs').select('data').eq('path', path).maybeSingle();
  if (error) throw error;
  const d = (data?.data ?? {}) as Record<string, any>;
  const q = d.qr as { k?: string } | undefined;
  if (!q || typeof q.k !== 'string' || q.k.length < 16 || q.k !== k) return null;
  return { jobName: clean(d.name, 120), jobNo: clean(d.job, 40), addr: clean(d.siteAddr, 200) };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return out({ error: 'Open the sign-in page by scanning the code on site.' }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return out({ error: 'Bad request.' }, 400); }
  const p = clean(b.p, 40), k = clean(b.k, 64), dev = clean(b.device, 48);
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(p) || !/^[A-Za-z0-9]{16,64}$/.test(k)) return out({ error: 'This sign-in code isn’t valid. Scan the code on site again.' }, 400);
  try {
    const J = await job(p, k);
    if (!J) return out({ error: 'This sign-in code has been replaced. Scan the new code on site.' }, 403);
    const last = async () => {
      if (!dev) return null;
      const { data } = await server.from('site_signins').select('kind,at,name,company').eq('project', p).eq('device', dev).order('at', { ascending: false }).limit(1);
      return data && data[0] ? data[0] : null;
    };
    if (b.action === 'info') return out({ ok: true, ...J, last: await last() });
    if (b.action === 'sign') {
      const name = clean(b.name, 60), company = clean(b.company, 60), kind = b.kind === 'out' ? 'out' : 'in';
      if (name.length < 2 || !/[A-Za-z]/.test(name)) return out({ error: 'Type your full name.' }, 400);
      const L = await last();
      // pressed twice: the first one counts
      if (L && L.kind === kind && Date.now() - Date.parse(L.at) < 90_000) return out({ ok: true, dup: true, at: L.at, kind, who: L.name, ...J });
      if (dev) {
        const since = new Date(Date.now() - 24 * 3600_000).toISOString();
        const { count } = await server.from('site_signins').select('id', { count: 'exact', head: true }).eq('project', p).eq('device', dev).gte('at', since);
        if ((count ?? 0) >= PER_DAY) return out({ error: 'Too many sign ins from this phone today. See your supervisor.' }, 429);
      }
      const row = { project: p, name, company: company || null, kind, device: dev || null, lat: numOr(b.lat), lng: numOr(b.lng), acc: numOr(b.acc), ua: clean(req.headers.get('user-agent'), 160) };
      const { data, error } = await server.from('site_signins').insert(row).select('at').single();
      if (error) throw error;
      return out({ ok: true, at: data.at, kind, who: name, ...J });
    }
    return out({ error: 'Unknown request.' }, 400);
  } catch (e) {
    console.error(e);
    return out({ error: 'Couldn’t reach the sign-in register just now. Try again in a minute.' }, 500);
  }
});
