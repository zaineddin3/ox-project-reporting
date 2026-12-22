// Aconex drawings for Oxford Project Reporting (the Drawings tab). This file is the logic only, with no Deno or Supabase calls,
// so it can be tested in Node; index.ts supplies them as `deps`.
//
// Each job's drawings are kept in the app's own data (public.docs, collection "dwgreg" of the project), one document per drawing:
//   a<tracking id>   a drawing read from Aconex (latest revision only): number, title, revision, type, discipline, status, dates,
//                    and the stored PDF (file) once it has been downloaded into the app's file storage
//   _aconex          what the last sync did (written here): the Aconex project, when, how many, any problem
//   _set             the job's Aconex settings (written here, through the "set" action): the Aconex project picked for the job, or
//                    that the job isn't on Aconex, every discipline's drawings (the default) or the electrical ones only, which
//                    disciplines count as electrical, extra drawing-number prefixes
// Electrical drawings (el) have their PDFs downloaded ahead; other disciplines' PDFs are downloaded the first time they're opened.
// Drawings added by hand (m…) and the categories people pick (_user) are written by the app itself and never touched here.
// A job with no Aconex project picked is matched to one by its name and site address, so every new job is linked by itself.

/* the Lobby's answer to a made-up sign-in code, when checking a Web Server Application client: the code is refused either way, so only an
   answer about the client itself (invalid_client, "client authentication failed") means the client ID or secret is wrong. Oracle answers
   a good client with 401 "Invalid or expired authorization code" (invalid_grant). */
export function lobbyClientOk(status, j) {
  const e = String((j && j.error) || ''), d = String((j && j.error_description) || '');
  if (/invalid_client|unauthorized_client/i.test(e) || /client/i.test(d)) return false;
  if (/invalid_grant/i.test(e) || /authori[sz]ation code|\bcode\b|grant/i.test(d)) return true;
  return !(status === 401 || status === 403);
}

/* a client secret copied while the Lobby still hid it (dots or stars), or with spaces in it: not the secret itself */
export function maskedSecret(v) { const t = String(v || ''); return !!t && (/[•●∙◦·*]{3,}/.test(t) || /[^\x21-\x7e]/.test(t)); }

export const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

export const MAX_PDF = 20 * 1024 * 1024; // the app's file storage takes PDFs up to 20 MB; bigger ones are streamed when opened
const PAGE = 500, MAX_PAGES = 40;

/* ---------- XML (Aconex answers in XML) ---------- */
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unent = (s) => s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] !== '#') return ENT[e] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  try { return String.fromCodePoint(n); } catch { return ''; }
});
function tagEnd(s, i) { let q = ''; for (; i < s.length; i++) { const c = s[i]; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') return i; } return s.length; }
export function xmlParse(s) {
  s = String(s || ''); const root = { n: '#', a: {}, c: [], t: '' }; const st = [root]; let i = 0; const L = s.length;
  while (i < L) {
    const lt = s.indexOf('<', i); const top = st[st.length - 1];
    if (lt < 0) { top.t += unent(s.slice(i)); break; }
    if (lt > i) top.t += unent(s.slice(i, lt));
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); i = e < 0 ? L : e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt + 9); top.t += s.slice(lt + 9, e < 0 ? L : e); i = e < 0 ? L : e + 3; continue; }
    if (s[lt + 1] === '?' || s[lt + 1] === '!') { const e = s.indexOf('>', lt); i = e < 0 ? L : e + 1; continue; }
    const gt = tagEnd(s, lt + 1); let body = s.slice(lt + 1, gt); i = gt + 1;
    if (body[0] === '/') { const nm = body.slice(1).trim().replace(/^.*:/, ''); for (let k = st.length - 1; k > 0; k--) if (st[k].n === nm) { st.length = k; break; } continue; }
    const self = /\/\s*$/.test(body); if (self) body = body.replace(/\/\s*$/, '');
    const nm0 = (/^[^\s/>]+/.exec(body) || [''])[0]; const a = {}; const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g; let x; const rest = body.slice(nm0.length);
    while ((x = re.exec(rest))) a[x[1].replace(/^.*:/, '')] = unent(x[3] ?? x[4] ?? '');
    const el = { n: nm0.replace(/^.*:/, ''), a, c: [], t: '' }; top.c.push(el); if (!self) st.push(el);
  }
  return root;
}
export const kid = (el, n) => (el && el.c.find((c) => c.n === n)) || null;
export function find(el, n) { if (!el) return null; for (const c of el.c) { if (c.n === n) return c; const f = find(c, n); if (f) return f; } return null; }
export function findAll(el, n, out = []) { if (!el) return out; for (const c of el.c) { if (c.n === n) out.push(c); else findAll(c, n, out); } return out; }
export const xt = (el) => !el ? '' : el.c.length ? el.c.map(xt).filter(Boolean).join(', ') : el.t.replace(/\s+/g, ' ').trim();

/* ---------- Aconex's answers ---------- */
export function readError(text) {
  const s = String(text || '').trim(); if (!s) return '';
  if (s[0] === '{') { try { const j = JSON.parse(s); return String(j.error_description || j.message || j.error || '').slice(0, 200); } catch { /* not json */ } }
  if (s[0] === '<') { const R = xmlParse(s); const e = find(R, 'ErrorDescription') || find(R, 'Description') || find(R, 'Message') || find(R, 'ErrorCode'); return xt(e).slice(0, 200); }
  return s.replace(/\s+/g, ' ').slice(0, 200);
}
export function readProjects(text) {
  return findAll(xmlParse(text), 'Project').map((p) => ({ id: xt(kid(p, 'ProjectId')) || p.a.ProjectId || '', name: xt(kid(p, 'ProjectName')), short: xt(kid(p, 'ProjectShortName')), postcode: xt(kid(p, 'ProjectPostcode')), state: xt(kid(p, 'ProjectState')) }))
    .filter((p) => /^\d{1,20}$/.test(p.id));
}
// the fields a project's document register can be searched on and return, with the values of the list fields (disciplines, types)
export function readSchema(text) {
  const R = xmlParse(text); const S = find(R, 'SearchSchemaFields'); const out = {};
  for (const f of (S ? S.c : [])) {
    if (!/SchemaField$/.test(f.n)) continue; const id = xt(kid(f, 'Identifier')); if (!id) continue;
    // Aconex marks the fields a search can send back with an empty <SearchResultField sortable="…"/> element inside <Attributes>
    const at = kid(f, 'Attributes'); const names = (el) => el ? el.c.map((c) => c.n + ' ' + names(c)).join(' ') : '';
    const attrs = at ? `${names(at)} ${xt(at)} ${JSON.stringify(at.a)}` : JSON.stringify(f.a);
    const known = !!(at && (at.c.length || at.t.trim())) || Object.keys(f.a).length > 0;
    out[id.toLowerCase()] = { id, name: xt(kid(f, 'FieldName')), multi: /^Multi/.test(f.n), ret: known ? /SearchResultField/i.test(attrs) : null,
      values: findAll(f, 'SchemaValue').map((v) => ({ id: xt(kid(v, 'Id')), v: xt(kid(v, 'Value')) })).filter((v) => v.v) };
  }
  return out;
}
export function readSearch(text) {
  const R = xmlParse(text); const rs = find(R, 'RegisterSearch') || R; const A = rs.a || {};
  const docs = findAll(rs, 'Document').map((d) => { const g = (n) => xt(kid(d, n)); return {
    axid: d.a.DocumentId || g('DocumentId'), no: g('DocumentNumber'), title: g('Title'), rev: g('Revision'), type: g('DocumentType'), disc: g('Discipline'),
    status: g('DocumentStatus'), fname: g('Filename'), fsize: +g('FileSize') || 0, ftype: g('FileType'), date: g('DateModified'), rdate: g('RevisionDate'), trk: g('TrackingId') }; })
    .filter((d) => /^\d{1,20}$/.test(d.axid));
  return { total: +A.TotalResults || docs.length, pages: +A.TotalPages || 1, page: +A.CurrentPage || 1, docs };
}

/* ---------- which drawings are the electrical ones ---------- */
// discipline names builders use for electrical work (and its parts: lighting, power, communications, security, fire detection)
export const ELEC_DISC = /\belec|\blighting\b|\bpower\b|\bcomm?s\b|communication|\btelecom|\bdata\b|security|\bcctv\b|access\s*control|fire\s*(detect|alarm|indicat)|\bewis\b|\bnbn\b|\bmatv\b|\b(elv|lv|hv)\b/i;
const ELEC_WORDS = /\belectrical\b|\blighting\b|\bpower\b|switch\s*board|\bsingle\s*line\b|\bSLD\b|\bcomms\b|communications|\bsecurity\b|\bcctv\b|fire\s*(detection|alarm|indication)|\bewis\b|\bnbn\b|\bmatv\b|reticulation|cable\s*(tray|ladder|route)|\bsub-?mains?\b|distribution\s*board/i;
const DRAW_TYPE_RE = /draw|dwg|sketch|\bplans?\b|diagram|schem|layout|elevation|section|detail|shop/i;
const NOT_DRAW = /inspection|test\s*plan|\bitp\b|management\s*plan|quality\s*plan|safety|method|program|schedule/i;
const DRAW_TYPE = { test: (v) => DRAW_TYPE_RE.test(v) && !NOT_DRAW.test(v) };
export const DEF_PRE = ['E', 'EL', 'ELE', 'ELEC'];
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const lc = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
// the job's rule: its settings, filled in from the project's lists where nothing was picked
export function ruleOf(set, schema) {
  set = set || {}; schema = schema || {};
  const allDisc = schema.discipline ? schema.discipline.values.map((v) => v.v) : [];
  const discs = Array.isArray(set.discs) ? set.discs.map((s) => String(s).trim()).filter(Boolean).slice(0, 40) : allDisc.filter((v) => ELEC_DISC.test(v));
  const dts = schema.doctype ? schema.doctype.values.map((v) => v.v).filter((v) => DRAW_TYPE.test(v)) : [];
  const own = String(set.pre || '').split(/[,;\s]+/).map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9][A-Z0-9_.-]{0,15}$/.test(s)).slice(0, 12);
  return { discs, discsL: discs.map(lc), allDisc, dts, dtsL: dts.map(lc), pre: own, preSet: own.length > 0, types: set.types === 'all' ? 'all' : 'drawings', scope: set.scope === 'elec' ? 'elec' : 'all' };
}
// "E-101", "E101", "SAN4-EL-DWG-001", "XX-ELEC-1001" (a prefix on its own before a number or DWG/DR/SK), or a number starting with one of the job's own prefixes
export function preHit(no, pre) {
  const n = String(no || '').toUpperCase(); if (!n || !pre.length) return false;
  if (pre.some((p) => /[^A-Z0-9]/.test(p) && n.startsWith(p))) return true;
  const al = pre.map((p) => p.replace(/[^A-Z0-9]/g, '')).filter(Boolean); if (!al.length) return false;
  return new RegExp(`(^|[-_.\\s])(${al.map(reEsc).join('|')})[-_.\\s]?(\\d|DWG|DR\\b|SK\\d|SD\\b)`).test(n) || al.some((p) => n.startsWith(p + '-') || n.startsWith(p + '_'));
}
// tender issues (status "For Tender", "Tender", "Issued for Tender"…) aren't the latest drawings to build from, so they're left out
export const TENDER = /tender/i;
// only drawings issued to build from are kept: "For Construction" (also "Issued for Construction", "IFC") and "Final". Others (For
// Information, For Co-ordination, For Review, For Approval, Preliminary, As-Built…) are left out. A drawing with no status at all is kept.
export const BUILD = (s) => { s = String(s || '').trim(); return !s || (!/pre[-\s]?construction/i.test(s) && /\bconstruction\b|\bfinal\b|\bIFC\b/i.test(s)); };
// only PDFs: DWG and other CAD/model files (dwg, dxf, rvt, ifc, zip…) are left out; a drawing whose file type isn't known is kept
export const pdfDoc = (d) => /\.pdf$/i.test(d.fname || '') || /pdf/i.test(d.ftype || '');
export const notPdf = (d) => !pdfDoc(d) && !!(d.fname || d.ftype);
// bumped when what's kept changes, so the next sync may take away many drawings at once
export const RULE_V = 2;
export const keepType = (d, rule) => rule.types === 'all' || !d.type || DRAW_TYPE.test(d.type) || rule.dtsL.includes(lc(d.type));
export function isElec(d, rule) {
  const disc = lc(d.disc);
  if (rule.discs.length && disc) return rule.discsL.includes(disc) || preHit(d.no, rule.pre);
  return preHit(d.no, rule.pre.length ? [...rule.pre, ...DEF_PRE] : DEF_PRE) || ELEC_WORDS.test(d.title) || (!!disc && ELEC_DISC.test(disc));
}

/* ---------- which Aconex project is the job's ---------- */
const STOP = new Set('the and for with from stage stg project projects building bldg site lot level residential residences apartments apartment tower towers precinct development developments dev works job construction constructions pty ltd limited nsw vic qld act street road ave avenue highway hwy lane drive parade place way corner cnr crescent boulevard terrace close new main package early stage1 stage2 phase electrical services oxford group'.split(' '));
const words = (s) => lc(s).replace(/\box[-\s]?\d+\b/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
// a job's stage and phase, read separately ("Sanctuary Phase 5 Stage 2", "SANC PH5 Stage2", "Melrose Park S6")
const stageOf = (s) => { const m = lc(s).match(/\b(?:stage|stg|s)\s*-?\s*0*(\d{1,2})([a-z])?\b/); return m ? m[1] + (m[2] || '') : ''; };
const phaseOf = (s) => { const m = lc(s).match(/\b(?:phase|ph)\s*-?\s*0*(\d{1,2})([a-z])?\b/); return m ? m[1] + (m[2] || '') : ''; };
const postOf = (s) => (String(s || '').match(/\b(\d{4})\b(?!.*\b\d{4}\b)/) || [])[1] || '';
export function matchScore(job, p) {
  const pw = new Set([...words(p.name), ...words(p.short)]); let sc = 0;
  for (const w of new Set(words(job.name))) if (pw.has(w)) sc += 3;
  for (const w of new Set(words(job.addr))) if (pw.has(w)) sc += 1;
  const jp = postOf(job.addr); if (jp && p.postcode && jp === String(p.postcode).trim()) sc += 2;
  // the same stage/phase counts for, a different one against; a job naming a stage or phase the project doesn't have is no match either
  let both = 0, jAny = false, pAny = false;
  for (const f of [stageOf, phaseOf]) { const j = f(job.name), q = f(p.name) || f(p.short); jAny = jAny || !!j; pAny = pAny || !!q; if (sc && j && q) { both++; sc += j === q ? 3 : -4; } }
  if (sc && !both && jAny && pAny) sc -= 4;
  return sc;
}
export function bestMatch(job, list) {
  const r = list.map((p) => ({ p, s: matchScore(job, p) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const cands = r.slice(0, 6).map((x) => ({ id: x.p.id, name: x.p.name, short: x.p.short, score: x.s }));
  const ok = r[0] && r[0].s >= 3 && (!r[1] || r[0].s - r[1].s >= 2);
  return { pick: ok ? { id: r[0].p.id, name: r[0].p.name } : null, cands };
}

/* ---------- reading a project's register ---------- */
const WANT_F = ['docno', 'title', 'revision', 'doctype', 'discipline', 'statusid', 'filename', 'fileSize', 'registered', 'trackingid', 'revisiondate'];
export const SAFE_F = ['docno', 'title', 'revision', 'doctype', 'statusid', 'filename', 'fileSize', 'registered', 'trackingid'];
export function returnFields(schema) {
  if (!schema || !Object.keys(schema).length) return [...SAFE_F, 'discipline'];
  const f = WANT_F.filter((w) => { const x = schema[w.toLowerCase()]; return x ? x.ret !== false : SAFE_F.includes(w); });
  return f.includes('docno') && f.includes('title') ? f : [...SAFE_F, 'discipline'];
}
const qv = (s) => String(s).replace(/["\\]/g, ' ').trim();
const enc = encodeURIComponent;
function axErr(r, what) {
  const why = readError(r.text); const s = r.status;
  const m = s === 401 ? 'Aconex didn’t accept the sign-in. Sign in with Aconex again (Drawings → Aconex accounts).'
    : s === 403 ? `The signed-in Aconex account can’t ${what === 'projects' ? 'list projects' : 'read this project’s documents'}. Check it’s been invited to the project with access to its document register.`
    : s === 404 ? 'Aconex couldn’t find that project. Pick the job’s Aconex project again.'
    : s === 429 ? 'Aconex is limiting requests right now. It tries again by itself later.'
    : `Aconex answered with an error (${s})` + (why ? `: ${why}` : '.');
  return Object.assign(new Error(s === 401 || s === 403 ? m + (why ? ` (Aconex says: ${why})` : '') : m), { status: s });
}
async function searchAll(deps, prj, q, fields, deadline) {
  const docs = []; let pages = 1, total = 0, part = false;
  for (let p = 1; p <= pages; p++) {
    if (p > MAX_PAGES || deps.now() > deadline) { part = true; break; }
    const P = new URLSearchParams({ return_fields: fields.join(','), search_type: 'PAGED', page_size: String(PAGE), page_number: String(p), sort_field: 'docno', sort_direction: 'ASC', show_document_history: 'false', sanitizeInvalidXmlCharacters: 'true' });
    if (q) P.set('search_query', q);
    const r = await deps.ax.get(`/api/projects/${enc(prj)}/register?${P}`);
    if (r.status !== 200) throw axErr(r, 'search');
    const s = readSearch(r.text); if (p === 1) { pages = Math.max(1, s.pages); total = s.total; }
    docs.push(...s.docs); if (!s.docs.length) break;
  }
  return { docs, total, part };
}
// the latest revision of every drawing that counts as electrical: a search by the electrical disciplines, or by the drawing types, or
// of everything, whichever Aconex takes and finds something with, then sorted out here
export async function findDrawings(deps, prj, schema, rule, deadline) {
  let fields = returnFields(schema); const qs = [];
  if (rule.discs.length && rule.scope === 'elec') qs.push({ kind: 'disc', q: rule.discs.map((d) => `discipline:"${qv(d)}"`).join(' OR ') });
  if (rule.dts.length && rule.types !== 'all') qs.push({ kind: 'type', q: rule.dts.map((d) => `doctype:"${qv(d)}"`).join(' OR ') });
  qs.push({ kind: 'all', q: '' });
  let res = null, used = null;
  for (const x of qs) {
    let r = null;
    try { r = await searchAll(deps, prj, x.q, fields, deadline); }
    catch (e) {
      if (e.status !== 400) throw e;
      if (fields.join() !== SAFE_F.join()) { fields = SAFE_F; try { r = await searchAll(deps, prj, x.q, fields, deadline); } catch (e2) { if (e2.status !== 400) throw e2; } }
    }
    if (r && (r.docs.length || x.kind === 'all')) { res = r; used = x; break; }
  }
  if (!res) throw new Error('Aconex wouldn’t search this project’s documents.');
  // the job's own number prefixes, on top of a search by discipline: look through the drawings for them too
  if (used.kind === 'disc' && rule.preSet) {
    const t = qs.find((x) => x.kind === 'type') || qs.find((x) => x.kind === 'all');
    try { const r2 = await searchAll(deps, prj, t.q, fields, deadline); res.docs.push(...r2.docs.filter((d) => preHit(d.no, rule.pre))); res.part = res.part || r2.part; } catch (e) { if (e.status !== 400) throw e; }
  }
  // the latest revision of each (Aconex's search only returns current revisions), For Construction or Final, PDFs only, no tender issues
  const seen = new Set(); const out = [];
  let tender = 0, other = 0, cad = 0;
  for (const d of res.docs) {
    if (seen.has(d.axid)) continue; seen.add(d.axid);
    if (TENDER.test(d.status || '')) { tender++; continue; }
    if (!keepType(d, rule)) continue;
    if (!BUILD(d.status)) { other++; continue; }
    if (notPdf(d)) { cad++; continue; }
    const el = isElec(d, rule); if (el || rule.scope === 'all') out.push({ ...d, el: el ? 1 : 0 });
  }
  return { docs: out, scanned: res.docs.length, total: res.total, part: res.part, used: used.kind, cad, tender, other };
}

/* ---------- keeping the job's drawings ---------- */
const safeId = (s) => String(s || '').replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60);
export const keyOf = (d) => d.trk ? 'a' + safeId(d.trk) : d.no ? 'n' + safeId(d.no) : 'd' + d.axid;
const META = ['axid', 'no', 'title', 'rev', 'type', 'disc', 'status', 'fname', 'fsize', 'ftype', 'date', 'rdate', 'trk', 'el'];
const isPdf = (b) => b && b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
const fileName = (d, name) => { const n = String(name || '').replace(/[\\/:*?"<>|]+/g, ' ').trim(); if (n && /\.pdf$/i.test(n)) return n.slice(0, 160);
  return `${[d.no, d.rev ? 'Rev ' + d.rev : '', d.title].filter(Boolean).join(' - ')}`.replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 150) + '.pdf'; };
// download one drawing's PDF into the app's file storage: {file} or {big} (over 20 MB: opened straight from Aconex) or {nopdf}
export async function storePdf(deps, pid, prj, d) {
  if (d.fsize > MAX_PDF) return { big: 1 };
  if ((d.fname && !/\.pdf$/i.test(d.fname)) && !/pdf/i.test(d.ftype || '')) return { nopdf: 1 };
  const r = await deps.ax.pdf(prj, d.axid, MAX_PDF);
  if (r.tooBig) return { big: 1 };
  if (r.status !== 200) throw axErr(r, 'file');
  if (!isPdf(r.bytes)) return { nopdf: 1 };
  const name = fileName(d, r.name || d.fname); const id = await deps.store.put(pid, r.bytes, name);
  return { file: { id, name, size: r.bytes.length, at: new Date(deps.now()).toISOString() } };
}
let PROJ_CACHE = null;
async function axProjects(deps) {
  if (deps.ax.projects) return deps.ax.projects(); // every signed-in Aconex account's projects together (kept fresh by the server)
  if (PROJ_CACHE && deps.now() - PROJ_CACHE.at < 5 * 60000) return PROJ_CACHE.list;
  const r = await deps.ax.get('/api/projects'); if (r.status !== 200) throw axErr(r, 'projects');
  const list = readProjects(r.text); PROJ_CACHE = { at: deps.now(), list }; return list;
}
export const resetCache = () => { PROJ_CACHE = null; SCHEMA.clear(); };
const SCHEMA = new Map();
async function axSchema(deps, prj) {
  const h = SCHEMA.get(prj); if (h && deps.now() - h.at < 30 * 60000) return h.v;
  const r = await deps.ax.get(`/api/projects/${enc(prj)}/register/schema`);
  const v = r.status === 200 ? readSchema(r.text) : {}; // no schema: search with the standard fields and sort out by number and title
  if (r.status === 401 || r.status === 403 || r.status === 404) throw axErr(r, 'schema');
  SCHEMA.set(prj, { at: deps.now(), v }); return v;
}
const iso = (deps) => new Date(deps.now()).toISOString();
// which Aconex project the job is: the one picked for it, or one found by its name and address (kept until someone changes it)
async function projectFor(deps, job, set, st) {
  if (set.off) return { off: true };
  if (set.ax && set.ax.id) return { ax: { id: set.ax.id, name: set.ax.name || '', how: 'picked' } };
  if (st.ax && st.ax.id && st.ax.how === 'auto') return { ax: st.ax };
  const m = bestMatch(job, await axProjects(deps));
  return m.pick ? { ax: { ...m.pick, how: 'auto' }, cands: m.cands } : { cands: m.cands };
}

// read the job's electrical drawings from Aconex, keep what changed, and download PDFs until `pdfBy`
export async function syncJob(deps, job, o = {}) {
  const pid = job.id; const now = deps.now(); const D = await deps.docs.list(pid);
  const set = D._set || {}; const st0 = D._aconex || {};
  if (!o.force && st0.busy && now - Date.parse(st0.busy) < 4 * 60000) return { busy: true };
  const st = { ...st0, at: iso(deps), err: '', busy: iso(deps) }; delete st.need;
  const P = await projectFor(deps, job, set, st0).catch((e) => ({ err: e }));
  if (P.err) { await deps.docs.put(pid, [{ id: '_aconex', data: { ...st0, at: iso(deps), err: P.err.message, busy: '' } }]); throw P.err; }
  if (P.off) { await deps.docs.put(pid, [{ id: '_aconex', data: { at: iso(deps), off: true } }]); return { off: true }; }
  if (!P.ax) { await deps.docs.put(pid, [{ id: '_aconex', data: { at: iso(deps), need: 'pick', cands: P.cands || [], err: '' } }]); return { need: 'pick', cands: P.cands || [] }; }
  st.ax = P.ax; await deps.docs.put(pid, [{ id: '_aconex', data: st }]);
  const puts = []; const drop = []; const delFiles = [];
  try {
    const schema = await axSchema(deps, P.ax.id); const rule = ruleOf(set, schema);
    const F = await findDrawings(deps, P.ax.id, schema, rule, now + (o.metaMs || 70000));
    const mine = Object.entries(D).filter(([id, d]) => d && d.src === 'aconex' && id[0] !== '_' && id[0] !== 'm');
    const found = new Map(); for (const d of F.docs) { const k = keyOf(d); if (!found.has(k)) found.set(k, d); }
    let added = 0, revised = 0;
    for (const [k, f] of found) {
      const cur = D[k] && D[k].src === 'aconex' && D[k].axp === P.ax.id ? D[k] : null;
      const data = { src: 'aconex', axp: P.ax.id }; for (const m of META) data[m] = f[m] ?? '';
      if (!cur) { data.seen = iso(deps); data.upd = iso(deps); puts.push({ id: k, data }); added++; continue; }
      data.seen = cur.seen || iso(deps);
      if (cur.axid !== f.axid || cur.rev !== f.rev) {
        data.upd = iso(deps); data.hist = [{ rev: cur.rev, axid: cur.axid, date: cur.date, status: cur.status }, ...(cur.hist || [])].slice(0, 10);
        if (cur.file && cur.file.id) delFiles.push(cur.file.id); puts.push({ id: k, data }); revised++; continue;
      }
      data.upd = cur.upd || data.seen; if (cur.hist) data.hist = cur.hist; for (const x of ['file', 'big', 'nopdf']) if (cur[x]) data[x] = cur[x];
      if (META.some((m) => String(cur[m] ?? '') !== String(data[m] ?? '')) || cur.axp !== data.axp) puts.push({ id: k, data });
    }
    // drawings no longer found (or from another Aconex project): taken away, unless the search came back short or most would go
    const gone = mine.filter(([id, d]) => !found.has(id) || d.axp !== P.ax.id);
    const other = gone.filter(([, d]) => d.axp !== P.ax.id);
    // (a change of settings since the last sync, e.g. electrical only, is allowed to take many away)
    const changed = (st0.scope || 'elec') !== rule.scope || !!(set.at && st0.ok && set.at > st0.ok) || (st0.ok && (st0.rv || 1) !== RULE_V);
    const safe = !F.part && (found.size >= mine.length * 0.5 || mine.length <= 10 || changed);
    for (const [id, d] of (safe ? gone : other)) { if (d.file && d.file.id) delFiles.push(d.file.id); if (!found.has(id)) drop.push(id); }
    st.n = found.size; st.nel = F.docs.filter((d) => d.el).length; st.scope = rule.scope; st.cad = F.cad || 0; st.tender = F.tender || 0; st.other = F.other || 0; st.rv = RULE_V; st.scanned = F.scanned; st.total = F.total; st.part = !!F.part; st.q = F.used; st.ok = iso(deps);
    st.discs = rule.allDisc.slice(0, 60); st.picked = rule.discs; st.auto = !Array.isArray(set.discs);
    st.kept = !safe && gone.length > other.length ? gone.length - other.length : 0;
    st.added = added; st.revised = revised; st.removed = drop.length;
    if (puts.length) await deps.docs.put(pid, puts);
    if (drop.length) await deps.docs.del(pid, drop);
    if (delFiles.length) await deps.store.del(delFiles).catch(() => {});
    // the PDFs: newest changes first, until the time's up; the rest come next time (or when someone opens them)
    const all = { ...D }; for (const id of drop) delete all[id]; for (const p of puts) all[p.id] = p.data;
    const pdf = await fetchPdfs(deps, pid, P.ax.id, all, o.pdfBy ?? now + 100000);
    Object.assign(st, { have: pdf.have, need: pdf.need, big: pdf.big, busy: '' }); if (pdf.err) st.pdferr = pdf.err; else delete st.pdferr;
    await deps.docs.put(pid, [{ id: '_aconex', data: st }]);
    if (deps.ax.ok) await deps.ax.ok();
    return { n: found.size, added, revised, removed: drop.length, have: pdf.have, need: pdf.need, part: !!F.part, ax: P.ax };
  } catch (e) {
    st.err = String((e && e.message) || e).slice(0, 300); st.busy = '';
    if (puts.length) await deps.docs.put(pid, puts).catch(() => {});
    await deps.docs.put(pid, [{ id: '_aconex', data: st }]).catch(() => {});
    throw e;
  }
}
// PDFs downloaded together: up to 4 at a time, but no more than about 24 MB between them (each is held in memory while it's stored,
// and the function only has so much), so big drawings go one or two at a time
export function pdfBatches(list, maxBytes = 24 * 1024 * 1024, maxN = 4) {
  const out = []; let cur = [], sum = 0;
  for (const x of list) { const z = Math.max(1, +(x[1] && x[1].fsize) || 4 * 1024 * 1024); if (cur.length && (cur.length >= maxN || sum + z > maxBytes)) { out.push(cur); cur = []; sum = 0; } cur.push(x); sum += z; }
  if (cur.length) out.push(cur); return out;
}
export async function fetchPdfs(deps, pid, prj, all, by) {
  const want = Object.entries(all).filter(([id, d]) => d && d.src === 'aconex' && id[0] !== '_' && d.axp === prj && d.el !== 0 && !(d.file && d.file.id) && !d.nopdf && !d.big)
    .sort((a, b) => String(b[1].upd || '').localeCompare(String(a[1].upd || '')) || String(a[1].no).localeCompare(String(b[1].no)));
  let err = ''; const puts = []; let stop = false;
  for (const batch of pdfBatches(want)) {
    if (stop || deps.now() > by) break;
    await Promise.all(batch.map(async ([id, d]) => {
      try { const r = await storePdf(deps, pid, prj, d); puts.push({ id, data: { ...d, ...r } }); all[id] = { ...d, ...r }; }
      catch (e) { err = String((e && e.message) || e).slice(0, 200); if (e && (e.status === 401 || e.status === 403 || e.status === 429)) stop = true; }
    }));
    if (puts.length >= 12) await deps.docs.put(pid, puts.splice(0));
  }
  if (puts.length) await deps.docs.put(pid, puts);
  const mine = Object.entries(all).filter(([id, d]) => d && d.src === 'aconex' && id[0] !== '_' && d.axp === prj && d.el !== 0).map(([, d]) => d);
  return { have: mine.filter((d) => d.file && d.file.id).length, need: mine.filter((d) => !(d.file && d.file.id) && !d.nopdf && !d.big).length, big: mine.filter((d) => d.big).length, err };
}

/* ---------- by itself (the scheduler, about every hour): every job, new ones included ---------- */
// the function is stopped at 150 seconds, so the run stops starting work well before that (a download already going can take a while)
export async function runAuto(deps, budgetMs = 100000) {
  if (!(await deps.ax.configured())) return { skipped: 'not connected' };
  const t0 = deps.now(); const jobs = await deps.projects(); const out = []; const done = [];
  // the jobs synced longest ago go first; a job whose last list came back short (out of time) goes first of all, so it gets the most time
  const order = await Promise.all(jobs.map(async (j) => { const D = await deps.docs.list(j.id, ['_aconex']).catch(() => ({})); const a = D._aconex || {}; return { j, at: (!a.part && a.ok) || '' }; }));
  order.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  // 1. every job's list of drawings (up to a minute each), so new revisions show everywhere first
  for (let i = 0; i < order.length; i++) {
    const left = t0 + budgetMs - deps.now(); if (left < 20000) { out.push({ job: order[i].j.id, skipped: 'time' }); continue; }
    try { const r = await syncJob(deps, order[i].j, { metaMs: Math.min(60000, left - 15000), pdfBy: 0 }); out.push({ job: order[i].j.id, ...r }); if (r.ax && r.need > 0) done.push([order[i].j, r]); }
    catch (e) { out.push({ job: order[i].j.id, error: String((e && e.message) || e).slice(0, 200) }); if (e && e.status === 401) break; }
  }
  // 2. then the electrical PDFs still to download, sharing the time left between the jobs
  for (let i = 0; i < done.length; i++) {
    const left = t0 + budgetMs - deps.now(); if (left < 8000) break;
    const [j, r] = done[i]; const D = await deps.docs.list(j.id); const st = D._aconex || {};
    const p = await fetchPdfs(deps, j.id, r.ax.id, D, deps.now() + Math.max(5000, (left - 3000) / (done.length - i)));
    await deps.docs.put(j.id, [{ id: '_aconex', data: { ...st, have: p.have, need: p.need, big: p.big, ...(p.err ? { pdferr: p.err } : {}) } }]);
    const o = out.find((x) => x.job === j.id); if (o) Object.assign(o, { have: p.have, need: p.need });
  }
  return { jobs: out };
}


// how many documents each discipline and each document type has in a project (a check run by the scheduler's key)
async function countOf(deps, prj, q, fields) {
  const P = new URLSearchParams({ return_fields: fields.join(','), search_type: 'PAGED', page_size: '25', page_number: '1', sort_field: 'docno', sort_direction: 'ASC', show_document_history: 'false', sanitizeInvalidXmlCharacters: 'true' }); if (q) P.set('search_query', q);
  const r = await deps.ax.get(`/api/projects/${enc(prj)}/register?${P}`); if (r.status !== 200) return { err: r.status, why: readError(r.text) }; return readSearch(r.text).total;
}
export async function facets(deps, prj) {
  if (!/^\d{1,20}$/.test(prj)) throw new Error('Bad project.');
  const sc = await axSchema(deps, prj); const disc = sc.discipline ? sc.discipline.values.map((v) => v.v) : []; const types = sc.doctype ? sc.doctype.values.map((v) => v.v) : [];
  const dq = types.filter((v) => DRAW_TYPE.test(v)).map((d) => `doctype:"${qv(d)}"`).join(' OR ');
  const F = returnFields(sc); const c = (q) => countOf(deps, prj, q, F);
  const out = { all: await c(''), drawTypes: types.filter((v) => DRAW_TYPE.test(v)), otherTypes: types.filter((v) => !DRAW_TYPE.test(v)), byType: {}, byDisc: {} };
  for (const t of types) out.byType[t] = await c(`doctype:"${qv(t)}"`);
  for (const d of disc) out.byDisc[d] = { all: await c(`discipline:"${qv(d)}"`), drawing: dq ? await c(`discipline:"${qv(d)}" AND (${dq})`) : null };
  return out;
}

/* ---------- requests from the app ---------- */
const ID = /^[A-Za-z0-9_-]{1,64}$/;
export async function handle(req, deps) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const cron = req.headers.get('x-cron-key') || '';
  if (cron) {
    const b0 = await req.clone().json().catch(() => null);
    const ok = await deps.cronKey().catch(() => '');
    if (!ok || cron !== ok) return json({ error: 'Not allowed.' }, 403);
    if (b0 && b0.action === 'list') { try { const sc = await axSchema(deps, String(b0.prj)); const r = await searchAll(deps, String(b0.prj), String(b0.q || ''), returnFields(sc), deps.now() + 60000); return json({ total: r.total, docs: r.docs.slice(0, +b0.n || 80).map((d) => ({ no: d.no, title: d.title, rev: d.rev, type: d.type, disc: d.disc, status: d.status, fname: d.fname, ftype: d.ftype, trk: d.trk })) }); } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 400); } }
    if (b0 && b0.action === 'facets') { try { return json(await facets(deps, String(b0.prj || ''))); } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 400); } }
    try { return json(await runAuto(deps)); } catch (e) { await deps.ax.error(String((e && e.message) || e)).catch(() => {}); return json({ error: String((e && e.message) || e).slice(0, 300) }, 500); }
  }
  const jwt = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const user = jwt ? await deps.getUser(jwt).catch(() => null) : null;
  if (!user) return json({ error: 'Sign in to the app first.' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const act = String((b && b.action) || '');
  const admin = () => deps.isAdmin(jwt).catch(() => false);
  try {
    if (act === 'status') {
      const a = await deps.ax.status(); const wi = a && a.web && deps.ax.webInfo ? await deps.ax.webInfo().catch(() => null) : null;
      return json({ ...a, admin: await admin(), webMine: !!(wi && wi.by && wi.by === user.id) });
    }
    if (act === 'login') {
      const sc0 = await deps.scope(jwt).catch(() => ''); if (sc0 === 'packages') return json({ error: 'You don’t have access to the drawings.' }, 403);
      const p0 = ID.test(String(b.project || '')) ? String(b.project) : '';
      return json(await deps.ax.login({ id: user.id, email: user.email || '' }, p0));
    }
    if (act === 'acctdel') { await deps.ax.acctDel(String(b.id || ''), user, await admin()); resetCache(); return json({ ok: true }); }
    if (act === 'websave' || act === 'webclear') {
      // no central admin: anyone on the team (not someone who only sees packages) can register Oxford's sign-in client the first time;
      // changing or removing it after that is for an admin or whoever registered it
      const isAd = await admin(); const cur = deps.ax.webInfo ? await deps.ax.webInfo().catch(() => null) : null;
      const sc = isAd ? '' : await deps.scope(jwt).catch(() => '');
      if (!isAd && (sc === 'packages' || (cur && cur.by !== user.id))) return json({ error: cur ? 'Aconex sign-in is already set up. Only an admin or whoever set it up can change it.' : 'You don’t have access to set up Aconex sign-in.' }, 403);
      if (act === 'webclear') { await deps.ax.webClear(); return json({ web: false }); }
      const clientId = String(b.clientId || '').trim().slice(0, 300), clientSecret = String(b.clientSecret || '').trim().slice(0, 500);
      if (!clientId) return json({ error: 'Enter the client ID from the Oracle Lobby (OAuth Clients).' }, 400);
      if (maskedSecret(clientSecret)) return json({ error: 'That’s the hidden secret (dots), not the secret itself. In the Oracle Lobby, click the eye icon next to Client Secret so it shows letters and numbers, then copy and paste it here.' }, 400);
      if (/[^\x21-\x7e]/.test(clientId)) return json({ error: 'The client ID has spaces or odd characters in it. Copy it again from the Oracle Lobby.' }, 400);
      await deps.ax.webSave({ clientId, clientSecret, by: user.id }); return json({ web: true });
    }
    if (act === 'save' || act === 'clear') {
      if (!(await admin())) return json({ error: 'Only an admin can change the Aconex connection.' }, 403);
      if (act === 'clear') { await deps.ax.clear(); resetCache(); return json({ configured: false }); }
      const clientId = String(b.clientId || '').trim().slice(0, 300), clientSecret = String(b.clientSecret || '').trim().slice(0, 500);
      const userId = String(b.userId || '').trim(); let site = String(b.site || '').trim().replace(/\/+$/, '');
      if (!clientId) return json({ error: 'Enter the client ID from the Oracle Lobby (OAuth Clients).' }, 400);
      if (userId && !/^\d{1,20}$/.test(userId)) return json({ error: 'The Aconex user ID is a number (leave it blank unless Aconex asks for it).' }, 400);
      if (site && !/^https:\/\//i.test(site)) site = 'https://' + site;
      if (site && !/^https:\/\/[a-z0-9-]+\.aconex\.(com|co\.uk)$/i.test(site)) return json({ error: 'The Aconex site looks like au1.aconex.com.' }, 400);
      await deps.ax.save({ clientId, clientSecret, userId, site, by: user.id }); resetCache();
      const list = await axProjects(deps).catch((e) => { throw new Error('Connected to the Oracle Lobby, but listing the Aconex projects failed: ' + e.message); });
      return json({ configured: true, projects: list.length });
    }
    const pid = String(b.project || '');
    if (!ID.test(pid)) return json({ error: 'Unknown project.' }, 400);
    const [ok, sc] = await Promise.all([deps.canSee(jwt, pid).catch(() => false), deps.scope(jwt).catch(() => '')]);
    if (!ok) return json({ error: 'You don’t have access to this project’s drawings.' }, 403);
    // people invited to the job through a package open the drawings synced from Aconex; syncing and settings stay with the Oxford team
    if (sc === 'packages' && !['file', 'raw'].includes(act)) return json({ error: 'Only the Oxford team can sync with Aconex or change its settings. You can open every drawing that’s been synced.' }, 403);
    const jobs = await deps.projects(); const job = jobs.find((j) => j.id === pid) || { id: pid, name: '', addr: '' };
    if (!(await deps.ax.configured())) return json({ error: 'No Aconex account is signed in yet. Press Sign in with Aconex in the Drawings tab.' }, 400);
    if (act === 'projects') {
      const list = await axProjects(deps); const m = bestMatch(job, list);
      return json({ projects: list.map((p) => ({ id: p.id, name: p.name, short: p.short, acct: p.acct || '' })).sort((a, z) => a.name.localeCompare(z.name)), suggest: m.pick, cands: m.cands });
    }
    if (act === 'set') {
      const D = await deps.docs.list(pid, ['_set', '_aconex']); const cur = D._set || {}; const next = { ...cur };
      if ('ax' in b) { const a = b.ax; if (a === 'auto' || a == null) delete next.ax; else if (a && ID.test(String(a.id))) next.ax = { id: String(a.id), name: String(a.name || '').slice(0, 200) }; else return json({ error: 'Pick an Aconex project.' }, 400); }
      if ('off' in b) next.off = !!b.off;
      if ('discs' in b) { if (b.discs == null) delete next.discs; else if (Array.isArray(b.discs)) next.discs = b.discs.map((s) => String(s).trim().slice(0, 100)).filter(Boolean).slice(0, 40); }
      if ('pre' in b) next.pre = String(b.pre || '').slice(0, 200);
      if ('types' in b) next.types = b.types === 'all' ? 'all' : 'drawings';
      if ('scope' in b) next.scope = b.scope === 'elec' ? 'elec' : 'all';
      next.at = iso(deps); next.by = user.email || user.id;
      const puts = [{ id: '_set', data: next }];
      // a different project (or none, or back to matching by itself): the old match is forgotten
      if (('ax' in b || 'off' in b) && D._aconex) { const s = { ...D._aconex }; delete s.ax; delete s.need; delete s.cands; puts.push({ id: '_aconex', data: s }); }
      await deps.docs.put(pid, puts); return json({ set: next });
    }
    if (act === 'sync') { const r = await syncJob(deps, job, { force: !!b.force, metaMs: 60000, pdfBy: deps.now() + 60000 }); return json(r); }
    if (act === 'pdfs') {
      const D = await deps.docs.list(pid); const st = D._aconex || {}; if (!st.ax) return json({ error: 'Sync the job with Aconex first.' }, 400);
      const r = await fetchPdfs(deps, pid, st.ax.id, D, deps.now() + 80000);
      await deps.docs.put(pid, [{ id: '_aconex', data: { ...st, have: r.have, need: r.need, big: r.big, ...(r.err ? { pdferr: r.err } : {}) } }]);
      return json(r);
    }
    if (act === 'file' || act === 'raw') {
      const id = String(b.id || ''); if (!ID.test(id) || id[0] === '_') return json({ error: 'Unknown drawing.' }, 400);
      const D = await deps.docs.list(pid, [id]); const d = D[id]; if (!d || d.src !== 'aconex' || !/^\d{1,20}$/.test(String(d.axid)) || !ID.test(String(d.axp))) return json({ error: 'That drawing isn’t from Aconex.' }, 404);
      if (act === 'raw') return await deps.ax.stream(d.axp, d.axid, fileName(d, d.fname));
      if (d.file && d.file.id) return json({ file: d.file });
      const r = await storePdf(deps, pid, d.axp, d); await deps.docs.put(pid, [{ id, data: { ...d, ...r } }]);
      return json(r);
    }
    return json({ error: 'Unknown request.' }, 400);
  } catch (e) {
    const m = String((e && e.message) || e).slice(0, 300);
    if (e && (e.status === 401 || e.status === 403) && deps.ax.error) await deps.ax.error(m).catch(() => {});
    return json({ error: m }, e && e.status === 429 ? 429 : 400);
  }
}
