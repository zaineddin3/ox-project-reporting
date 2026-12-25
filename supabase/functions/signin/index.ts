// Supabase Edge Function "signin": site sign in / out by QR code for Oxford Project Reporting, and signing on to the day's prestart.
// Public (no app sign-in): workers scan the job's QR code, which opens signin/ on the website with the job's id and key; that page
// calls this function. The key must match the one kept in the job's Project details (docs: project/info → qr.k), so a code that's
// been replaced stops working. Each sign in / out is a row in public.site_signins, added here with the server's time; nothing is
// ever changed or deleted. After signing in, the page shows the day's prestart (once the supervisor has marked it ready in Site diary &
// hours → Prestart) and the worker signs on to it: each sign-on is a row in public.prestart_signs, never changed or deleted.
// Deploy with verify_jwt off (it's called from a public page).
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
const SIGN_PER_DAY = 10; // most prestart sign-ons one phone can add to a job in a day

// today in Sydney (the prestart is for the site's day, whatever time the server keeps)
const siteDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
// the questions on the prestart, as in the app (Site diary & hours → Prestart) and Dashpivot's Daily Pre-Start
const HZ: Record<string, [string, string]> = {
  ceiling: ['Working through ceiling grid (sharp objects)', 'PPE OXFORD Minimum Standard procedures to be followed'],
  sharp: ['Working with or around sharp edges, e.g. stud, track, duct, cable trays, tiles, ceiling grid, glass panels, ceramic or porcelain tiles', 'PPE OXFORD Minimum Standard procedures to be followed'],
  house: ['Housekeeping hazards (slips, trips, falls, material storage)', 'The area is to be cleared of waste material and debris prior to commencing work'],
  overhead: ['Overhead works, e.g. drilling, explosive tools, dust generating tasks', 'PPE OXFORD Minimum Standard procedures to be followed'],
  edge: ['Working on or near a live edge', 'Use certified edge protection, establish ladder exclusion zones, and a documented rescue plan is in place and has been trialled (Working at Heights OXFORD Minimum Standards)'],
  excav: ['Working in an excavation', 'The sides of the excavation are battered, benched or shored with an appropriate engineer’s written inspection and approval, and a documented rescue plan is in place and has been trialled (refer to the Excavation and Trenching OXFORD Minimum Standard)'],
};
const SO = ['The Asbestos Register has been checked and the work area is clear of Asbestos Containing Materials', 'Mobile plant has been checked, is safe to use, and the log book has been filled out', 'Lead stands and insulated lead hooks are available to suspend leads off the ground', 'Electrical equipment has been checked, is safe to use, and has a current tag attached', 'All Electrical equipment test and tag up to date.', 'All workers know to treat all cables as live', 'All testing devices are in good working order and evidence of calibration has been provided to OXFORD', 'The necessary isolation permits have been submitted and services have been isolated', 'All workers have the necessary PPE and it is in good condition', 'Bins are available for our workers to use', 'Workers understand that they must clean up their work area daily'];
const yn = (v: unknown) => v === 'yes' ? 'Yes' : v === 'no' ? 'No' : v === 'na' ? 'N/A' : '';
// the job's prestart for the day, once the supervisor has marked it ready: only what the crew reads, no signatures
async function prestart(p: string, day: string) {
  const id = 'pre' + day.replace(/-/g, '');
  const path = p === 'main' ? `site/${id}` : `p/${p}/site/${id}`;
  const { data, error } = await server.from('docs').select('data').eq('path', path).maybeSingle();
  if (error) throw error;
  const d = (data?.data ?? null) as Record<string, any> | null;
  if (!d || d.kind !== 'prestart' || !d.ready) return null;
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).map(x => clean(x, 200)).filter(Boolean).slice(0, n);
  return {
    day, supervisor: clean(d.supervisor, 80), info: clean(d.info, 1500), work: clean(d.work, 1500), location: clean(d.location, 400),
    affects: yn(d.affects), mitigate: clean(d.mitigate, 800),
    hazards: Object.entries(HZ).filter(([k]) => d.hz?.[k] === 'yes').map(([k, [l, c]]) => ({ l, c, note: clean(d.hzn?.[k], 600) })),
    hrcw: yn(d.hrcw), hrcwList: list(d.hrcwList, 20), hrcwOther: clean(d.hrcwOther, 400),
    swms: yn(d.swms), swmsN: clean(d.swmsN, 10), permits: list(d.permits, 20), permitsOther: clean(d.permitsOther, 400),
    nh: (Array.isArray(d.nh) ? d.nh : []).slice(0, 30).map((x: any) => ({ hz: clean(x?.hz, 400), ctl: clean(x?.ctl, 400) })).filter((x: any) => x.hz || x.ctl),
    so: SO.map((l, i) => ({ l, v: yn(d.so?.[i]) })),
    items: (Array.isArray(d.items) ? d.items : []).slice(0, 40).map((x: any) => ({ l: clean(x?.item, 300), v: yn(String(x?.status ?? '').toLowerCase()) })).filter((x: any) => x.l),
  };
}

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
    // today's prestart, and whether this phone has signed on to it
    if (b.action === 'prestart' || b.action === 'presign') {
      const day = siteDay();
      const pre = await prestart(p, day);
      const mine = async () => {
        if (!dev) return null;
        const { data } = await server.from('prestart_signs').select('name,at').eq('project', p).eq('day', day).eq('device', dev).order('at', { ascending: false }).limit(1);
        return data && data[0] ? data[0] : null;
      };
      if (b.action === 'prestart') return out({ ok: true, ready: !!pre, pre, signed: pre ? await mine() : null });
      if (!pre) return out({ error: 'Today’s prestart isn’t ready yet. Your supervisor will run it before work starts.' }, 409);
      const name = clean(b.name, 60), company = clean(b.company, 60), sig = String(b.sig ?? '');
      if (name.length < 2 || !/[A-Za-z]/.test(name)) return out({ error: 'Type your full name.' }, 400);
      if (b.agree !== true) return out({ error: 'Tick that you’ve read and understood today’s prestart.' }, 400);
      if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(sig) || sig.length > 80_000) return out({ error: 'Sign in the box first.' }, 400);
      const M = await mine();
      if (M && M.name === name) return out({ ok: true, dup: true, at: M.at, who: name });
      if (dev) {
        const { count } = await server.from('prestart_signs').select('id', { count: 'exact', head: true }).eq('project', p).eq('day', day).eq('device', dev);
        if ((count ?? 0) >= SIGN_PER_DAY) return out({ error: 'Too many sign-ons from this phone today. See your supervisor.' }, 429);
      }
      const { data, error } = await server.from('prestart_signs').insert({ project: p, day, name, company: company || null, sig, device: dev || null, src: 'qr', ua: clean(req.headers.get('user-agent'), 160) }).select('at').single();
      if (error) throw error;
      return out({ ok: true, at: data.at, who: name });
    }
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
