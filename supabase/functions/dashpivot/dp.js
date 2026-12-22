// Dashpivot sign in / out for Oxford Project Reporting.
// Sign-ins come one of two ways: read from Dashpivot on demand by the desktop app ("Pull from Dashpivot" in Site diary & hours,
// sent here with the "push" action and kept for everyone), or from a Flowsite "Hosted Source for Excel" flow on the Sign In or Out
// template, which publishes the forms as a CSV file at a link protected by a username and password. This module reads that CSV,
// checks what the desktop app sends, and turns both into sign-in / sign-out events.
// It has no outside calls of its own: the request handler gets them passed in, so it can be tested without a network or database.

/* ---------- the link ---------- */
// Only Flowsite / Sitemate hosted-file links are fetched (and the Amazon storage those files can be served from).
export const ALLOWED_HOSTS = [/(^|\.)flowsite\.com$/i, /(^|\.)sitemate\.com$/i, /(^|\.)dashpivot\.com$/i, /\.amazonaws\.com$/i, /\.cloudfront\.net$/i];
export function checkUrl(u) {
  let x;
  try { x = new URL(String(u || '').trim()); } catch { return { ok: false, why: 'That isn’t a web link. Copy the hosted file link from your Flowsite flow.' }; }
  if (x.protocol !== 'https:') return { ok: false, why: 'The link must start with https://' };
  if (!ALLOWED_HOSTS.some((r) => r.test(x.hostname))) return { ok: false, why: `That link is on ${x.hostname}. Use the hosted file link from your Flowsite flow (Flows tab → Copy URL).` };
  return { ok: true, url: x.toString(), host: x.hostname };
}

/* ---------- CSV ---------- */
// RFC 4180: quoted fields, doubled quotes, line breaks inside quotes, a byte-order mark; comma, semicolon or tab separated.
export function parseCsv(text) {
  let s = String(text || '');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const first = s.slice(0, s.indexOf('\n') < 0 ? s.length : s.indexOf('\n'));
  const count = (ch) => first.split(ch).length - 1;
  const d = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const rows = []; let row = []; let f = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(f); f = ''; rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => String(x).trim() !== ''));
}

/* ---------- which column is which ---------- */
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const NOT_PERSON = /template|folder|team|project|site|form|app|location|company|workspace|file/;
export function detectColumns(header, rows) {
  const H = header.map(norm);
  const find = (...cands) => {
    for (const c of cands) {
      const i = H.findIndex((h) => (typeof c === 'string' ? h === c : c.test(h)));
      if (i >= 0) return i;
    }
    return -1;
  };
  const col = {
    name: find('createdby', 'submittedby', 'signedby', 'fullname', 'workername', 'employeename', 'name', 'worker', 'employee', 'person', 'username', /createdby/, /submittedby/),
    type: find('signinorout', 'signinout', 'signinsignout', 'signinorsignout', 'inorout', /signin.*out/, /inorout/, 'event', 'action', 'type'),
    loc: find('location', /location/, /gps/, /coordinates/),
    time: find('signtime', 'signintime', 'datetime', 'timestamp', 'time', 'when', 'signedat', 'createddate', 'datecreated', 'created', 'createdat', 'submitteddate', 'submitted', 'date', /created/, /date/),
    created: find('createddate', 'datecreated', 'created', 'createdat', 'submitteddate', /created(date|at|on)?$/),
    lat: find('latitude', 'lat', /latitude/, /lat$/),
    lng: find('longitude', 'long', 'lng', 'lon', /longitude/, /lng$/, /lon$/),
    id: find('formid', 'id', 'formnumber', 'number', 'formno', /formid/, /formnumber/),
    ver: find('formversion', 'version', /version/),
    upd: find('lastupdated', 'lastmodified', 'updated', 'modified', 'updateddate', /lastupdated/, /lastmodified/),
  };
  // a person column with a looser name, e.g. "Worker's name"
  if (col.name < 0) col.name = H.findIndex((h) => /name/.test(h) && !NOT_PERSON.test(h));
  // the time column found by its values (e.g. "When")
  if (col.time < 0 && rows && rows.length) {
    let best = -1; let score = 0;
    for (let c = 0; c < header.length; c++) {
      if (c === col.type || c === col.name) continue;
      const sample = rows.slice(0, 80).map((r) => r[c]).filter((v) => String(v || '').trim());
      if (!sample.length) continue;
      const hits = sample.filter((v) => { const w = parseWhen(v); return w && w.h != null; }).length / sample.length;
      if (hits > score) { score = hits; best = c; }
    }
    if (score >= 0.6) col.time = best;
  }
  // the in / out column found by its values when its heading says something else
  if (col.type < 0 && rows && rows.length) {
    let best = -1; let score = 0;
    for (let c = 0; c < header.length; c++) {
      const sample = rows.slice(0, 80).map((r) => r[c]).filter((v) => String(v || '').trim());
      if (!sample.length) continue;
      const hits = sample.filter((v) => kindOf(v)).length / sample.length;
      if (hits > score) { score = hits; best = c; }
    }
    if (score >= 0.6) col.type = best;
  }
  return col;
}
export function kindOf(v) {
  const t = String(v || '').trim().toLowerCase();
  if (!t) return '';
  if (/sign(ed|ing)?[\s_-]*out|log(ged)?[\s_-]*out|clock(ed)?[\s_-]*out|check(ed)?[\s_-]*out|^out$|depart|leav|finish/.test(t)) return 'out';
  if (/sign(ed|ing)?[\s_-]*in|log(ged)?[\s_-]*in|clock(ed)?[\s_-]*in|check(ed)?[\s_-]*in|^in$|arriv|start/.test(t)) return 'in';
  return '';
}

/* ---------- dates and times ---------- */
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const ampm = (h, ap) => { if (!ap) return h; const p = ap[0].toLowerCase(); if (p === 'p' && h < 12) return h + 12; if (p === 'a' && h === 12) return 0; return h; };
// time-zone written beside the time: (UTC+11:00), GMT+10, +11:00 after an ISO time, AEDT / AEST
function offsetIn(t) {
  let m = t.match(/\b(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i);
  if (m) return (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +(m[3] || 0));
  if (/\bAEDT\b/.test(t)) return 660; if (/\bAEST\b/.test(t)) return 600;
  if (/\bACDT\b/.test(t)) return 630; if (/\bACST\b/.test(t)) return 570; if (/\bAWST\b/.test(t)) return 480;
  return null;
}
export function parseWhen(text) {
  const t = String(text || '');
  if (!t.trim()) return null;
  let m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?/);
  if (m) {
    let off = null;
    if (m[7]) off = m[7] === 'Z' ? 0 : (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(-2));
    else off = offsetIn(t);
    return { y: +m[1], m: +m[2], d: +m[3], h: m[4] ? +m[4] : null, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0, off };
  }
  const TM = '(?:,?\\s+(?:at\\s+)?(\\d{1,2})[:.](\\d{2})(?::(\\d{2}))?\\s*([ap]\\.?\\s?m\\.?)?)?';
  m = t.match(new RegExp('\\b(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})' + TM, 'i'));
  if (m) return { y: +m[3], m: MON[m[1].toLowerCase()], d: +m[2], h: m[4] ? ampm(+m[4], m[7]) : null, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0, off: offsetIn(t) };
  m = t.match(new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?,?\\s+(\\d{4})' + TM, 'i'));
  if (m) return { y: +m[3], m: MON[m[2].toLowerCase()], d: +m[1], h: m[4] ? ampm(+m[4], m[7]) : null, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0, off: offsetIn(t) };
  m = t.match(new RegExp('\\b(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4})' + TM, 'i'));
  if (m) {
    let a = +m[1]; let b = +m[2]; let y = +m[3]; if (y < 100) y += 2000;
    if (b > 12 && a <= 12) [a, b] = [b, a]; // month first (US style) only when the day can't be first
    return { y, m: b, d: a, h: m[4] ? ampm(+m[4], m[7]) : null, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0, off: offsetIn(t) };
  }
  return null;
}
// Australia/Sydney wall time <-> instant (handles daylight saving)
export const TZ = 'Australia/Sydney';
let FMT = null;
function zoneParts(ms) {
  FMT = FMT || new Intl.DateTimeFormat('en-AU', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = {}; for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
function zoneToUtc(y, m, d, h, mi, s) {
  const want = Date.UTC(y, m - 1, d, h, mi, s); let t = want - 600 * 60000;
  for (let k = 0; k < 3; k++) { const q = zoneParts(t); const diff = want - Date.UTC(q.y, q.m - 1, q.d, q.h, q.mi, q.s); if (!diff) break; t += diff; }
  return t;
}
export function instantOf(w) {
  if (!w || w.h == null || !(w.m >= 1 && w.m <= 12) || !(w.d >= 1 && w.d <= 31)) return null;
  if (w.off != null) return Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi, w.s) - w.off * 60000;
  return zoneToUtc(w.y, w.m, w.d, w.h, w.mi, w.s);
}
const p2 = (n) => String(n).padStart(2, '0');
export function localDayTime(ms) { const q = zoneParts(ms); return { day: `${q.y}-${p2(q.m)}-${p2(q.d)}`, time: `${p2(q.h)}:${p2(q.mi)}` }; }

/* ---------- GPS ---------- */
export function latLngIn(t) {
  const s = String(t || '');
  let m = s.match(/lat(?:itude)?\s*[:=]?\s*(-?\d{1,3}\.\d+)[^\d-]+(?:long|lng|lon)(?:gitude)?\s*[:=]?\s*(-?\d{1,3}\.\d+)/i);
  if (m) return [+m[1], +m[2]];
  m = s.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (m) return [+m[1], +m[2]];
  return null;
}

/* ---------- CSV -> events ---------- */
// Each event: [form id, person, 'in'|'out', instant (ms), lat, lng, form version, last updated]
export function parseSignins(text, opts = {}) {
  const rows = parseCsv(text);
  if (!rows.length) return { events: [], columns: [], detected: {}, total: 0, skipped: 0, why: {} };
  const header = rows[0].map((h) => String(h || '').trim()); const body = rows.slice(1);
  const C = detectColumns(header, body);
  const filt = String(opts.filter || '').trim().toLowerCase();
  const why = {}; const no = (k) => { why[k] = (why[k] || 0) + 1; };
  const out = []; const seen = new Set(); let total = 0;
  for (const r of body) {
    if (filt && !r.some((v) => String(v || '').toLowerCase().includes(filt))) continue;
    total++;
    const cell = (i) => (i >= 0 ? String(r[i] == null ? '' : r[i]).trim() : '');
    const kind = kindOf(cell(C.type));
    if (!kind) { no('no in/out'); continue; }
    const name = cell(C.name).replace(/\s+/g, ' ');
    if (!name) { no('no name'); continue; }
    // the time the phone recorded with the location, else the time column
    let at = null;
    const locW = parseWhen(cell(C.loc)); if (locW) at = instantOf(locW);
    if (at == null) { const tw = parseWhen(cell(C.time)); if (tw) at = instantOf(tw); }
    if (at == null && C.created >= 0 && C.created !== C.time) { const cw = parseWhen(cell(C.created)); if (cw) at = instantOf(cw); }
    if (at == null) { no('no time'); continue; }
    let ll = null;
    if (C.lat >= 0 && C.lng >= 0) { const a = parseFloat(cell(C.lat)); const b = parseFloat(cell(C.lng)); if (isFinite(a) && isFinite(b)) ll = [a, b]; }
    if (!ll) ll = latLngIn(cell(C.loc));
    const id = cell(C.id);
    const key = (id || name) + '|' + kind + '|' + at; if (seen.has(key)) continue; seen.add(key);
    out.push([id, name, kind, at, ll ? ll[0] : null, ll ? ll[1] : null, cell(C.ver), cell(C.upd)]);
  }
  out.sort((a, b) => a[3] - b[3]);
  const detected = {}; for (const [k, i] of Object.entries(C)) if (i >= 0) detected[k] = header[i];
  return { events: out, columns: header, detected, total, skipped: total - out.length, why };
}
// events for a range of days (YYYY-MM-DD, inclusive), with the local day and time added
export function eventsBetween(events, from, to) {
  const res = [];
  for (const e of events || []) {
    const { day, time } = localDayTime(e[3]);
    if ((from && day < from) || (to && day > to)) continue;
    res.push({ id: e[0], name: e[1], type: e[2], at: new Date(e[3]).toISOString(), day, time, lat: e[4], lng: e[5], ver: e[6], upd: e[7] });
  }
  return res;
}

/* weekly timesheets read from Dashpivot (Pull from Dashpivot on the Timesheet tab): [{id, from, to, created, upd, signed, rows: [[sec, name, mon … sun, total]]}] */
export function timesheetsBetween(list, from, to) {
  const res = [];
  for (const t of Array.isArray(list) ? list : []) {
    if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t.from || '')) continue;
    const end = /^\d{4}-\d{2}-\d{2}$/.test(t.to || '') ? t.to : t.from;
    if ((from && end < from) || (to && t.from > to)) continue;
    res.push({ id: String(t.id || ''), from: t.from, to: end, created: String(t.created || ''), upd: String(t.upd || ''), signed: !!t.signed,
      rows: (Array.isArray(t.rows) ? t.rows : []).filter(r => Array.isArray(r) && r.length >= 9).map(r => r.slice(0, 10).map(x => String(x ?? '').slice(0, 120))) });
  }
  return res.sort((a, b) => a.from < b.from ? -1 : a.from > b.from ? 1 : 0);
}

/* ---------- sign-ins read on demand by the desktop app ("Pull from Dashpivot") ---------- */
// The desktop app reads the job's Dashpivot register in its own Dashpivot window (signed in by the person) and sends what it read
// here to be kept for everyone. Each sign-in is checked before it's kept: a Dashpivot form ID (24 hex characters, whose first 8 are
// the time the form was made), a name, in or out, a time within the last 400 days, and GPS that's a real place.
export const HEX24 = /^[0-9a-f]{24}$/;
const DAY_MS = 86400000;
const str = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
export function cleanEvents(list, now, from, to) {
  const out = []; const why = {}; const no = (k) => { why[k] = (why[k] || 0) + 1; };
  for (const e of Array.isArray(list) ? list.slice(0, 5000) : []) {
    if (!Array.isArray(e)) { no('not a sign in'); continue; }
    const id = String(e[0] || '').toLowerCase(); const name = str(e[1], 120); const type = e[2];
    const at = typeof e[3] === 'number' ? e[3] : Number(e[3]);
    if (!HEX24.test(id)) { no('no form ID'); continue; }
    if (!name) { no('no name'); continue; }
    if (type !== 'in' && type !== 'out') { no('no in/out'); continue; }
    if (!isFinite(at) || at < now - 400 * DAY_MS || at > now + 2 * DAY_MS) { no('time out of range'); continue; }
    // the form ID's own time should be close to the sign-in time (forms made offline sync later, so allow a week)
    if (Math.abs(parseInt(id.slice(0, 8), 16) * 1000 - at) > 7 * DAY_MS) { no('form ID doesn’t match the time'); continue; }
    const { day } = localDayTime(at);
    if ((from && day < from) || (to && day > to)) { no('outside the days asked for'); continue; }
    let lat = e[4] == null || e[4] === '' ? null : Number(e[4]); let lng = e[5] == null || e[5] === '' ? null : Number(e[5]);
    if (!(isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) { lat = null; lng = null; }
    out.push([id, name, type, Math.round(at), lat == null ? null : Math.round(lat * 1e6) / 1e6, lng == null ? null : Math.round(lng * 1e6) / 1e6, str(e[6], 12), str(e[7], 40)]);
  }
  return { events: out, why, dropped: Object.values(why).reduce((a, b) => a + b, 0) };
}
// keep what's there, add what was read; the same form read again replaces the old copy; older than 200 days is dropped
export function mergeEvents(old, add, now) {
  const M = new Map(); const cut = now - 200 * DAY_MS;
  for (const e of Array.isArray(old) ? old : []) { if (!Array.isArray(e) || !(e[3] > cut)) continue; M.set(e[0] ? 'id:' + e[0] : 'x:' + e[1] + '|' + e[2] + '|' + e[3], e); }
  for (const e of add) M.set('id:' + e[0], e);
  return [...M.values()].sort((a, b) => a[3] - b[3]);
}
const isoDay = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
export function cleanTimesheets(list) {
  const out = [];
  for (const t of Array.isArray(list) ? list.slice(0, 30) : []) {
    if (!t || typeof t !== 'object') continue;
    const id = String(t.id || '').toLowerCase(); const from = isoDay(t.from);
    if (!HEX24.test(id) || !from) continue;
    const to = isoDay(t.to) || from;
    const rows = (Array.isArray(t.rows) ? t.rows : []).slice(0, 400).filter((r) => Array.isArray(r) && r.length >= 9)
      .map((r) => r.slice(0, 10).map((x) => str(x, 120))).filter((r) => r[1]);
    out.push({ id, from, to: to < from ? from : to, created: str(t.created, 40), upd: str(t.upd, 40), signed: !!t.signed, rows });
  }
  return out;
}
export function mergeTimesheets(old, add, now) {
  const M = new Map(); const cut = localDayTime(now - 200 * DAY_MS).day;
  for (const t of Array.isArray(old) ? old : []) if (t && t.id && String(t.from || '') >= cut) M.set(t.id, t);
  for (const t of add) M.set(t.id, t);
  return [...M.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
}
export function daysFrom(from, to) {
  const out = []; let t = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10)); const end = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  while (t <= end && out.length < 400) { out.push(new Date(t).toISOString().slice(0, 10)); t += DAY_MS; }
  return out;
}
// when each day was last read from Dashpivot, for the 200 days kept
export function pullsBetween(pulls, from, to) {
  const res = {}; for (const [d, t] of Object.entries(pulls && typeof pulls === 'object' ? pulls : {})) if ((!from || d >= from) && (!to || d <= to)) res[d] = t;
  return res;
}
const appsOf = (C) => { const a = (C && C.apps) || {}; const r = {}; if (HEX24.test(a.signin || '')) r.signin = a.signin; if (HEX24.test(a.timesheet || '')) r.timesheet = a.timesheet; return r; };


/* ---------- Sitemate Open API forms -> sign-ins and weekly timesheets ----------
   API forms carry items[] (each with kind and description). Field values are read defensively, since a value can sit under
   different keys for different field kinds. */
const txt = (v) => {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(txt).filter(Boolean).join(', ');
  if (typeof v === 'object') {
    for (const k of ['value', 'text', 'content', 'displayValue', 'label', 'name', 'title', 'formattedValue']) if (v[k] != null && typeof v[k] !== 'object') return String(v[k]);
    for (const k of ['selectedItems', 'listItems', 'items', 'value', 'data']) if (v[k] != null) { const t = txt(v[k]); if (t) return t; }
  }
  return '';
};
const itemsOf = (f) => (Array.isArray(f && f.items) ? f.items : []);
const nameOf = (f) => { const c = (f && f.createdBy) || {}; return [c.firstName, c.lastName].filter(Boolean).join(' ').trim() || String(c.name || ''); };
export function apiSignins(forms, from, to) {
  const out = [];
  for (const f of forms || []) {
    const id = String((f && f.id) || '').toLowerCase(); if (!HEX24.test(id)) continue;
    const its = itemsOf(f);
    const cat = its.find((i) => i.kind === 'category' && /sign/i.test(i.description || '')) || its.find((i) => i.kind === 'category');
    const type = kindOf(txt(cat && (cat.selectedItems || cat.value)));
    if (!type) continue;
    const loc = its.find((i) => i.kind === 'location');
    const L = loc && (Array.isArray(loc.data) ? loc.data[0] : loc.data || loc.value || loc);
    const at = Date.parse((L && L.capturedAt) || f.createdAt || '');
    if (!isFinite(at)) continue;
    const d = localDayTime(at).day; if ((from && d < from) || (to && d > to)) continue;
    const g = (L && L.location) || {};
    const lat = g.latitude ?? g.lat ?? null; const lng = g.longitude ?? g.lng ?? g.lon ?? null;
    const u = (L && L.user) || {};
    const name = nameOf(f) || [u.firstName, u.lastName].filter(Boolean).join(' ');
    if (!name) continue;
    out.push([id, name, type, at, lat, lng, String(f.formVersion ?? ''), String(f.updatedAt || '').slice(0, 10)]);
  }
  return out.sort((a, b) => a[3] - b[3]);
}
const stamp = (ms) => { const d = new Date(ms); if (isNaN(d)) return ''; return d.toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/,(?= \d{1,2}:)/, ''); };
function cellsOf(row, cols) {
  const C = Array.isArray(row) ? row : Array.isArray(row && row.columns) ? row.columns : Array.isArray(row && row.cells) ? row.cells : [];
  // cells can be matched to columns by id; otherwise they're in column order
  if (cols.length && C.some((c) => c && (c.columnId || c.headerColumnId || c.id) && cols.some((k) => k.id && k.id === (c.columnId || c.headerColumnId || c.id)))) {
    return cols.map((k) => txt(C.find((c) => c && (c.columnId || c.headerColumnId || c.id) === k.id)));
  }
  return C.map(txt);
}
export function apiTimesheets(forms, from, to) {
  const out = [];
  for (const f of forms || []) {
    const id = String((f && f.id) || '').toLowerCase(); if (!HEX24.test(id)) continue;
    const its = itemsOf(f);
    const dt = its.find((i) => /^date/.test(i.kind || ''));
    const pick = (o, ks) => { for (const k of ks) if (o && o[k]) return o[k]; return ''; };
    const s = Date.parse(pick(dt, ['startDate', 'start', 'date', 'value', 'from']) || pick(dt && dt.value, ['startDate', 'start', 'date']) || (pick(dt && dt.data, ['startDate', 'date']) ? pick(dt && dt.data, ['startDate', 'date']) + 'T00:00:00+11:00' : ''));
    const e = Date.parse(pick(dt, ['endDate', 'end', 'to']) || pick(dt && dt.value, ['endDate', 'end']) || (pick(dt && dt.data, ['endDate']) ? pick(dt && dt.data, ['endDate']) + 'T00:00:00+11:00' : ''));
    if (!isFinite(s)) continue;
    const fd = localDayTime(s).day; const td = isFinite(e) ? localDayTime(e).day : fd;
    if ((to && fd > to) || (from && td < from)) continue;
    const rows = [];
    for (const t of its.filter((i) => i.kind === 'table')) {
      const sec = /labou?r\s*hire|hire/i.test(t.description || '') ? 'hire' : 'ox';
      const cols = Array.isArray(t.columns) ? t.columns : [];
      for (const r of Array.isArray(t.rows) ? t.rows : []) {
        const v = cellsOf(r, cols).slice(0, 9); while (v.length < 9) v.push('');
        if (String(v[0]).trim()) rows.push([sec, ...v.map((x) => String(x).slice(0, 120))]);
      }
    }
    const signed = its.some((i) => /signature/i.test(i.kind || '') && (i.signatureUrl || (Array.isArray(i.signatures) && i.signatures.length) || (Array.isArray(i.data) && i.data.length) || i.isSigned || i.signedAt));
    out.push({ id, from: fd, to: td < fd ? fd : td, created: stamp(Date.parse(f.createdAt)), upd: String(f.updatedAt || '').slice(0, 10), signed, rows });
  }
  return out;
}


/* ---------- any Dashpivot register -> a simple table (Pull a register, Timesheet tab) ----------
   Each form becomes { id, num, at (created, ms), by, step, v: [one text per column] }; columns are the template's field names. */
const dayTime = (ms) => { if (!isFinite(ms)) return ''; const q = localDayTime(ms); return q.time === '00:00' ? q.day : `${q.day} ${q.time}`; };
function itemText(i) {
  const k = String(i.kind || '');
  if (/^(singleLineInput|multiLineInput)$/.test(k)) return plainText(txt(i.content ?? i.value ?? i.data));
  if (k === 'category') return txt(i.selectedItems);
  if (/^date/.test(k)) {
    const d = (i.data && typeof i.data === 'object') ? i.data : {};
    const plain = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
    const a1 = plain(d.date || d.startDate) || dayTime(Date.parse(i.startDate || i.date || d.date || d.startDate || ''));
    const b1 = plain(d.endDate) || dayTime(Date.parse(i.endDate || d.endDate || ''));
    const tm = d.time ? ` ${String(d.time).slice(0, 5)}` : '';
    return [a1 + (a1 ? tm : ''), b1 && b1 !== a1 ? b1 : ''].filter(Boolean).join(' – ');
  }
  if (k === 'yesNoCheckbox') return txt(i.checked);
  if (k === 'location') { const d = Array.isArray(i.data) ? i.data[0] : i.data; const g = (d && d.location) || {}; return g.latitude != null ? `${(+g.latitude).toFixed(5)}, ${(+g.longitude).toFixed(5)}` : ''; }
  if (k === 'signature') return i.signatureUrl ? 'Signed' : '';
  if (k === 'signatureArray') { const n = (Array.isArray(i.signatures) ? i.signatures : Array.isArray(i.data) ? i.data : []).length; return n ? `${n} signed` : ''; }
  if (k === 'photo' || k === 'sketch') { const n = (Array.isArray(i.photos) ? i.photos : Array.isArray(i.data) ? i.data : []).length; return n ? `${n} photo${n === 1 ? '' : 's'}` : ''; }
  if (k === 'table' || k === 'prefilledTable' || k === 'signonTable') { const n = (Array.isArray(i.rows) ? i.rows : []).length; return n ? `${n} row${n === 1 ? '' : 's'}` : ''; }
  if (k === 'actions') { const n = (Array.isArray(i.actions) ? i.actions : Array.isArray(i.data) ? i.data : []).length; return n ? `${n} action${n === 1 ? '' : 's'}` : ''; }
  return plainText(txt(i.value ?? i.content ?? i.data));
}
// rich text from Dashpivot as plain text
const plainText = (t) => String(t || '').replace(/<br\s*\/?>|<\/p>|<\/li>|<\/h\d>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
const SKIP_KIND = /^(pageBreak|repeatingGroup|preFilledText|prefilledText)$/;
export function apiGeneric(forms) {
  const cols = []; const at = new Map(); const out = [];
  for (const f of forms || []) {
    const id = String((f && f.id) || '').toLowerCase(); if (!HEX24.test(id)) continue;
    const vals = {};
    for (const i of itemsOf(f)) {
      if (SKIP_KIND.test(i.kind || '')) continue;
      const name = str(i.description || i.kind, 80) || 'Field';
      let key = name; let n = 2; while (vals[key] !== undefined) key = `${name} (${n++})`;
      if (!at.has(key)) { if (cols.length >= 30) continue; at.set(key, cols.length); cols.push(key); }
      vals[key] = str(itemText(i), 200);
    }
    const c = Array.isArray(f.columns) ? f.columns : [];
    const step = c.length && f.isInColumn ? str((c[f.isInColumn - 1] && (c[f.isInColumn - 1].name || c[f.isInColumn - 1].title)) || `Step ${f.isInColumn}`, 60) : '';
    out.push({ id, num: str(f.automatedFormNumber, 80), at: Date.parse(f.createdAt) || 0, by: nameOf(f), step, vals });
  }
  return { cols, forms: out.map((r) => ({ id: r.id, num: r.num, at: r.at, by: r.by, step: r.step, v: cols.map((k) => r.vals[k] ?? '') })) };
}
// keep what's there, add what was read (same form replaces), older than 200 days dropped, at most 3000 forms per register
export function mergeReg(old, add, name, now) {
  const R = Object.assign({ name: '', cols: [], forms: [] }, old || {});
  const cols = Array.isArray(R.cols) ? R.cols.slice() : [];
  for (const k of add.cols) if (!cols.includes(k) && cols.length < 40) cols.push(k);
  const remap = (cs, v) => cols.map((k) => { const i = cs.indexOf(k); return i >= 0 ? (v[i] ?? '') : ''; });
  const M = new Map(); const cut = now - 200 * DAY_MS;
  for (const f of Array.isArray(R.forms) ? R.forms : []) if (f && f.id && f.at > cut) M.set(f.id, { ...f, v: remap(R.cols || [], f.v || []) });
  for (const f of add.forms) M.set(f.id, { ...f, v: remap(add.cols, f.v) });
  const forms = [...M.values()].sort((a, b) => a.at - b.at).slice(-3000);
  return { name: str(name || R.name, 120), cols, forms, pulls: R.pulls || {} };
}
export function regBetween(R, from, to) {
  if (!R) return null;
  const forms = (R.forms || []).filter((f) => { const d = localDayTime(f.at).day; return (!from || d >= from) && (!to || d <= to); });
  return { name: R.name, cols: R.cols || [], forms, pulls: pullsBetween(R.pulls, from, to) };
}


/* ---------- ITPs (Submitted ITPs tab) ----------
   Every ITP register in the job's Dashpivot folder (the registers in its "ITPs" team folder, and any register elsewhere in the
   job named like an ITP, ITC, QA sheet or check sheet) is read in full. Each form becomes { id, app, itp (the register's name),
   num, at, upd, by, step, stepN, steps, level, area, unit, ref, sig, sigN }: level, area, unit and drawing reference are read
   from the fields named that way (the app splits a level out of a combined "Location / Area" itself). */
const ITP_NOT = /sign\s*(in|out)|time\s*sheet|planner|pre.?start|toolbox|swms|induction|incident|diary|test\s*(&|and)\s*tag|leave|hazard|meeting/i;
const ITP_NAME = /\bIT[PC]\b|\bIT[PC][\s-]*\d|quality\s*plan|\bQA\b|rough.?in|fit.?offs?\b|pre.?sheet|termination|inspection|check\s*list|checklist|commissioning|installation/i;
export const isItpReg = (r) => {
  const n = String((r && r.name) || ''); const f = String((r && r.folder) || '');
  if (!n || ITP_NOT.test(n)) return false;
  return /\bIT[PC]s?\b|quality|\bQA\b/i.test(f) || ITP_NAME.test(n);
};
const F_LEVEL = /^\s*(level|lvl|floor|storey|story)\b/i;
const F_UNIT = /^\s*(units?|unit\s*(no|number|#)|apartments?|apt|lots?|rooms?|townhouses?)\b/i;
const F_REF = /drawing|dwg/i;
const F_AREA = /building|location|area|zone|block|wing|precinct|core|stage|section/i;
const F_NOT = /project|client|job\b|company|contractor|licen[cs]e|\bname\b|signature|comment|remark|photo/i;
export function apiItps(forms, reg) {
  const out = [];
  for (const f of forms || []) {
    const id = String((f && f.id) || '').toLowerCase(); if (!HEX24.test(id)) continue;
    let level = ''; let area = ''; let unit = ''; let ref = ''; let sig = 0; let sigN = 0;
    for (const i of itemsOf(f)) {
      const k = String(i.kind || ''); if (SKIP_KIND.test(k)) continue;
      if (k === 'signature' || k === 'signatureArray') { sigN++; if (itemText(i)) sig++; continue; }
      if (!/^(singleLineInput|multiLineInput|category)$/.test(k)) continue;
      const d = str(i.description, 80); if (!d || F_NOT.test(d)) continue;
      const t = str(itemText(i), 120); if (!t) continue;
      if (!level && F_LEVEL.test(d)) level = t;
      else if (!unit && F_UNIT.test(d)) unit = t;
      else if (!ref && F_REF.test(d)) ref = t;
      else if (!area && F_AREA.test(d) && k !== 'multiLineInput') area = t;
    }
    const c = Array.isArray(f.columns) ? f.columns : []; const n = Math.max(0, Math.round(+f.isInColumn || 0));
    const step = n && c.length ? str((c[n - 1] && (c[n - 1].name || c[n - 1].title)) || `Step ${n}`, 60) : '';
    // archived (or deleted) in Dashpivot: kept, but marked, so the app can leave them out
    const st = String(f.state || '').toLowerCase(); const arch = f.archived === true || st === 'archived' || st === 'deleted';
    out.push({ id, app: String(reg.id || ''), itp: str(reg.name, 120) || 'ITP', num: str(f.automatedFormNumber, 120), at: Date.parse(f.createdAt) || 0, upd: Date.parse(f.updatedAt) || 0, by: str(nameOf(f), 80), step, stepN: n, steps: c.length, level, area, unit, ref, sig, sigN, ...(arch ? { arch: true } : {}) });
  }
  return out;
}
/* one ITP in full, for the app to make its PDF: the header, then every field in order as
   { k:'info', label, text } (template text), { k:'text', label, value, multi }, { k:'check', label, value:'yes'|'no'|'na'|'' },
   { k:'photos', label, photos:[{ u, d, at }] }, { k:'sig', label, sigs:[{ name, at, u }] }, { k:'table', label, head, rows }.
   Fields shown only by a logic rule are left out when empty. Pictures are links to Dashpivot's own picture stores only. */
const IMG_OK = /^https:\/\/(?:dashpivot-image-(?:thumbnail|compressed|original)-production|sitemate-user-signature-storage-production|ccapp-signatures)\.s3(?:[.-][a-z0-9-]+)*\.amazonaws\.com\/[^\s?#]+$/i;
export const imgOk = (u) => typeof u === 'string' && u.length < 600 && IMG_OK.test(u);
const photoUrl = (p) => { const u = p && p.url; if (typeof u === 'string') return imgOk(u) ? u : ''; if (u && typeof u === 'object') for (const k of ['compressedFile', 'thumbnail', 'originalFile']) if (imgOk(u[k])) return u[k]; return ''; };
const cellText = (c) => { if (!c || typeof c !== 'object') return plainText(txt(c)); if (Array.isArray(c.selectedItems)) return txt(c.selectedItems); if (c.kind === 'signature') return c.fullName || (c.signatureUrl ? 'Signed' : ''); if (/^date/.test(c.kind || '') && c.value) { const d = Date.parse(c.value); return isNaN(d) ? plainText(txt(c.value)) : dayTime(d); } return plainText(txt(c.value ?? c.content ?? c.text ?? '')); };
export function apiItpDoc(f, reg) {
  const items = [];
  for (const i of itemsOf(f)) {
    const k = String(i.kind || ''); const label = str(plainText(i.description), 400); const dep = !!i.dependsOn;
    if (k === 'pageBreak' || k === 'repeatingGroup') continue;
    if (k === 'preFilledText' || k === 'prefilledText') { const t = str(plainText(i.content), 3000); if (t || label) items.push({ k: 'info', label, text: t }); continue; }
    if (k === 'yesNoCheckbox') {
      const v = String(i.checked == null ? '' : i.checked).toLowerCase().replace(/[\s/_-]/g, '');
      const value = /^(yes|true|y)$/.test(v) ? 'yes' : /^(no|false|n)$/.test(v) ? 'no' : /^(na|notapplicable)$/.test(v) ? 'na' : '';
      if (dep && !value) continue; items.push({ k: 'check', label, value }); continue;
    }
    if (k === 'photo' || k === 'sketch') {
      const P = (Array.isArray(i.photos) ? i.photos : Array.isArray(i.data) ? i.data : []).filter((p) => p && !p.isVideo).map((p) => ({ u: photoUrl(p), d: str(plainText(p.description), 200), at: Date.parse(p.createdAt) || 0 })).filter((p) => p.u);
      if (dep && !P.length) continue; items.push({ k: 'photos', label, photos: P.slice(0, 80) }); continue;
    }
    if (k === 'signature' || k === 'signatureArray') {
      const L = k === 'signature' ? [i] : (Array.isArray(i.signatures) ? i.signatures : []);
      const sigs = L.filter((s) => s && (s.signatureUrl || s.fullName)).map((s) => ({ name: str(s.fullName, 80), at: Date.parse(s.signedOn) || 0, u: imgOk(s.signatureUrl) ? s.signatureUrl : '' }));
      if (dep && !sigs.length) continue; items.push({ k: 'sig', label, sigs: sigs.slice(0, 20) }); continue;
    }
    if (k === 'table' || k === 'prefilledTable') {
      const H = Array.isArray(i.columns) ? i.columns : []; const head = H.map((c) => str(plainText(c.heading || c.description || ''), 80));
      const rows = (Array.isArray(i.rows) ? i.rows : []).map((r) => { const C = Array.isArray(r && r.columns) ? r.columns : []; return (H.length ? H : C).map((h, n) => str(cellText(C.find((x) => x && (x.headerColumnId === h.id || x.id === h.id)) || C[n]), 300)); }).filter((r) => r.some(Boolean));
      if (!rows.length && dep) continue; items.push({ k: 'table', label, head, rows: rows.slice(0, 300) }); continue;
    }
    if (k === 'signonTable') {
      const rows = (Array.isArray(i.entries) ? i.entries : []).map((e) => [str((e && (e.fullName || e.name)) || cellText(e), 80), e && e.signedOn ? dayTime(Date.parse(e.signedOn)) : '']).filter((r) => r[0] || r[1]);
      if (!rows.length) continue; items.push({ k: 'table', label, head: ['Name', 'Signed'], rows: rows.slice(0, 200) }); continue;
    }
    const t = str(itemText(i), 4000); if (dep && !t) continue;
    items.push({ k: 'text', label, value: t, ...(k === 'multiLineInput' ? { multi: true } : {}) });
  }
  const c = Array.isArray(f.columns) ? f.columns : []; const n = Math.max(0, Math.round(+f.isInColumn || 0));
  const st = String(f.state || '').toLowerCase();
  return { id: String(f.id || '').toLowerCase(), app: String(reg.id || ''), itp: str(reg.name, 120) || 'ITP', num: str(f.automatedFormNumber, 120), at: Date.parse(f.createdAt) || 0, upd: Date.parse(f.updatedAt) || 0, by: str(nameOf(f), 80),
    steps: c.map((x) => str((x && (x.name || x.title)) || '', 60)), stepN: n, step: n && c.length ? str((c[n - 1] && (c[n - 1].name || c[n - 1].title)) || `Step ${n}`, 60) : '', arch: f.archived === true || st === 'archived' || st === 'deleted', items };
}
// read every ITP register of the job and keep the lot with the job (cache.itps). A register that can't be read in time, or
// answers with an error, keeps what was read from it before.
export async function pullItps(deps, pid, job, now, left) {
  const R = await deps.api.registers(job);
  const regs = []; const ids = new Set();
  for (const r of R.registers || []) if (isItpReg(r) && HEX24.test(r.id || '') && !ids.has(r.id)) { ids.add(r.id); regs.push(r); }
  const old = ((await deps.db.get(pid)) || {}).cache || {}; const oldI = old.itps || {}; const oldF = Array.isArray(oldI.forms) ? oldI.forms : [];
  const forms = []; const done = []; let firstErr = ''; let read = 0;
  for (const r of regs) {
    const keep = () => oldF.filter((f) => f.app === r.id).map((f) => Object.assign({}, f, { itp: str(r.name, 120) || f.itp }));
    if (left && left() < 8000) { const K = keep(); forms.push(...K); done.push({ id: r.id, name: str(r.name, 120), folder: str(r.folder, 80), n: K.length, late: true }); continue; }
    try {
      const G = await deps.api.forms(r.id, now - 3 * 365 * DAY_MS, now + DAY_MS);
      const F = apiItps(G.forms, r); forms.push(...F); read++;
      done.push({ id: r.id, name: str(r.name, 120), folder: str(r.folder, 80), n: F.length, ...(G.complete === false ? { part: true } : {}) });
    } catch (e) {
      const m = str((e && e.message) || e, 200); if (!firstErr) firstErr = m;
      const K = keep(); forms.push(...K); done.push({ id: r.id, name: str(r.name, 120), folder: str(r.folder, 80), n: K.length, err: m });
    }
  }
  if (regs.length && !read && firstErr) throw new Error(firstErr);
  const row0 = await deps.db.get(pid);
  const C = Object.assign({}, (row0 && row0.cache) || {}); if (!Array.isArray(C.events)) C.events = [];
  C.itps = { at: new Date(now).toISOString(), job, folder: str(R.folder, 120), regs: done, forms: forms.sort((a, b) => a.at - b.at).slice(-6000) };
  if (row0) await deps.db.patch(pid, { cache: C });
  else await deps.db.put({ project_id: pid, url: 'pull:dashpivot', username: '', password: '', filter: '', etag: '', cache: C, fetched_at: null, last_error: '', updated_at: new Date(now).toISOString(), updated_by: null });
  return C.itps;
}

export const jobOf = (v) => { const m = String(v || '').toUpperCase().match(/\bOX[-\s]?0*(\d{2,4})\b/); return m ? 'OX' + m[1] : ''; };
const startOf = (d) => instantOf({ y: +d.slice(0, 4), m: +d.slice(5, 7), d: +d.slice(8, 10), h: 0, mi: 0, s: 0, off: null });
// read one register's forms made in a range of days, and keep them with the job
async function pullReg(deps, pid, app, name, from, to, now) {
  const R0 = await deps.api.forms(app, startOf(from) - DAY_MS, Math.min(startOf(to) + 2 * DAY_MS, now + DAY_MS));
  const G = apiGeneric(R0.forms);
  G.forms = G.forms.filter((f) => { const d = localDayTime(f.at).day; return d >= from && d <= to; });
  const row0 = await deps.db.get(pid);
  const C = Object.assign({}, (row0 && row0.cache) || {}); const regs = Object.assign({}, C.regs || {});
  const R = mergeReg(regs[app], G, name || ((C.regsel || []).find((r) => r.id === app) || {}).name, now);
  const nowIso = new Date(now).toISOString(); const P = Object.assign({}, R.pulls || {}); const today = localDayTime(now).day; const cut = localDayTime(now - 200 * DAY_MS).day;
  for (const d of daysFrom(from, to)) if (d <= today) P[d] = nowIso; for (const d of Object.keys(P)) if (d < cut) delete P[d]; R.pulls = P;
  regs[app] = R; C.regs = regs; if (!Array.isArray(C.events)) C.events = [];
  if (row0) await deps.db.patch(pid, { cache: C });
  else await deps.db.put({ project_id: pid, url: 'pull:dashpivot', username: '', password: '', filter: '', etag: '', cache: C, fetched_at: null, last_error: '', updated_at: nowIso, updated_by: null });
  return Object.assign(R, { _read: R0.forms.length });
}

/* ---------- pulling by itself (server, every half hour) ----------
   For every job (any project whose name or job number has OX…, new ones too) whose Dashpivot folder is found: sign-ins for any of
   the last 14 days never pulled or pulled while the day was still going, and today about every hour from 7 am to 8 pm; the Weekly
   Timesheet for this week and last week about every 6 hours; and each register picked for the job, the last 7 days, about every
   hour. Stops before the server's time limit and carries on next time. */
const AUTO_DAYS = 14; const ITP_EVERY = 3 * 3600e3 - 5 * 60000;
export function autoNeed(pulls, now, hourly) {
  const today = localDayTime(now).day; const hr = +localDayTime(now).time.slice(0, 2); const need = [];
  for (let i = AUTO_DAYS - 1; i >= 0; i--) {
    const d = localDayTime(now - i * DAY_MS).day; const at = pulls && pulls[d];
    if (d === today) { if (hr < 7) continue; const last = at ? Date.parse(at) : 0; if (!last || now - last > (hourly || 55 * 60000)) need.push(d); }
    else { const w = at ? Date.parse(at) : 0; const pulledDay = w ? localDayTime(w).day : ''; if (!w || pulledDay < d || (pulledDay === d && +localDayTime(w).time.slice(0, 2) < 20)) need.push(d); }
  }
  return need;
}
export async function runAuto(deps, now) {
  const t0 = Date.now(); const left = () => 110000 - (Date.now() - t0); const log = [];
  const st = await deps.api.status(); if (!st.configured) return { skipped: 'not connected' };
  const projects = await deps.projects();
  for (const p of projects) {
    if (left() < 20000) { log.push('stopped for time'); break; }
    const job = jobOf(p.job) || jobOf(p.name); if (!job) continue;
    try {
      const row0 = await deps.db.get(p.id);
      if (row0 && /^https:/i.test(row0.url)) continue;
      const C0 = (row0 && row0.cache) || {};
      let apps = appsOf(C0);
      if (!apps.signin || !apps.timesheet) { const R = await deps.api.registers(job); apps = Object.assign({}, R.apps || {}, apps); }
      const did = [];
      const need = apps.signin ? autoNeed(C0.pulls, now) : [];
      if (need.length) {
        const from = need[0]; const to = need[need.length - 1];
        const R = await deps.api.forms(apps.signin, startOf(from) - DAY_MS, Math.min(startOf(to) + 2 * DAY_MS, now + DAY_MS));
        await savePush(deps, p.id, await deps.db.get(p.id), { from, to, events: apiSignins(R.forms, from, to), apps }, null, now);
        did.push(`sign-ins ${from}…${to}`);
      }
      const A = (await deps.db.get(p.id) || {}).cache || {}; const auto = Object.assign({}, A.auto || {});
      if (apps.timesheet && left() > 15000 && (!auto.ts || now - Date.parse(auto.ts) > 6 * 3600e3)) {
        const td = localDayTime(now).day; const wd = (new Date(td + 'T00:00:00Z').getUTCDay() + 6) % 7; const mon = localDayTime(startOf(td) + 12 * 3600e3 - (wd + 7) * DAY_MS).day; const to = localDayTime(now).day;
        const R = await deps.api.forms(apps.timesheet, startOf(mon) - 14 * DAY_MS, now + DAY_MS);
        await savePush(deps, p.id, await deps.db.get(p.id), { timesheets: apiTimesheets(R.forms, mon, to), apps }, null, now);
        auto.ts = new Date(now).toISOString(); did.push('timesheets');
      }
      for (const r of (A.regsel || [])) {
        if (left() < 15000) break;
        const last = auto['reg:' + r.id];
        if (last && now - Date.parse(last) < 55 * 60000) continue;
        const to = localDayTime(now).day; const from = localDayTime(now - 6 * DAY_MS).day;
        await pullReg(deps, p.id, r.id, r.name, from, to, now);
        auto['reg:' + r.id] = new Date(now).toISOString(); did.push(r.name);
      }
      // the job's ITPs, about every 3 hours (all of them, so ones moved along their workflow are up to date too)
      if (left() > 40000 && (!auto.itp || now - Date.parse(auto.itp) > ITP_EVERY)) {
        const I = await pullItps(deps, p.id, job, now, () => left() - 15000);
        auto.itp = new Date(now).toISOString(); did.push(`ITPs (${I.forms.length})`);
      }
      auto.at = new Date(now).toISOString(); auto.err = '';
      const fin = await deps.db.get(p.id); if (fin) await deps.db.patch(p.id, { cache: Object.assign({}, fin.cache || {}, { auto }) });
      if (did.length) log.push(`${job}: ${did.join(', ')}`);
    } catch (e) {
      const m = String((e && e.message) || e).slice(0, 200); log.push(`${job}: ${m}`);
      try { const fin = await deps.db.get(p.id); if (fin) await deps.db.patch(p.id, { cache: Object.assign({}, fin.cache || {}, { auto: Object.assign({}, (fin.cache || {}).auto || {}, { err: m, at: new Date(now).toISOString() }) }) }); } catch { /* next time */ }
    }
  }
  return { log };
}

/* ---------- the request handler ---------- */
// deps: getUser(jwt) -> user|null, canSee(jwt, pid) -> bool, scope(jwt) -> 'all'|'packages'|..., db.get/put/patch/del, fetchUrl(url, cred, etag) -> {status,text,etag,type}, now()
export const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const FRESH_MS = 10 * 60 * 1000; const FORCE_MS = 60 * 1000; const MAX_BYTES = 30 * 1024 * 1024;
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

async function pull(row, deps, useEtag) {
  let r;
  try { r = await deps.fetchUrl(row.url, { username: row.username, password: row.password }, useEtag ? row.etag : ''); }
  catch (e) { return { err: 'Couldn’t reach Flowsite: ' + (e && e.name === 'TimeoutError' ? 'it took too long to answer.' : String((e && e.message) || e)) }; }
  if (r.status === 304) return { same: true };
  if (r.status === 401 || r.status === 403) return { err: 'Flowsite didn’t accept the username or password. If the flow’s password was regenerated, enter the new one.' };
  if (r.status === 404) return { err: 'Flowsite says the hosted file isn’t there. Check the flow is saved and has run, and that the link is the current one.' };
  if (r.status !== 200) return { err: `Flowsite answered with an error (${r.status}).` };
  const text = r.text || '';
  if (text.length > MAX_BYTES) return { err: 'The Flowsite file is too big to read here.' };
  if (/^\s*</.test(text) || /text\/html/i.test(r.type || '')) return { err: 'The link returned a web page, not the CSV file. Use the hosted file link from the flow (Copy URL).' };
  const P = parseSignins(text, { filter: row.filter });
  return { P, etag: r.etag || '' };
}


// what was read from Dashpivot (by the desktop app, the server, or the Claude page): sign-ins for some days, Weekly Timesheet forms, the job's app ids
async function savePush(deps, pid, row0, b, by, now) {
  const from = day(b.from); const to = day(b.to) || from;
  const hasEv = Array.isArray(b.events); const hasTs = Array.isArray(b.timesheets);
  const nowIso = new Date(now).toISOString();
  const C = Object.assign({}, (row0 && row0.cache) || {});
  const E = hasEv ? cleanEvents(b.events, now, from, to) : { events: [], why: {}, dropped: 0 };
  if (hasEv) {
    C.events = mergeEvents(C.events, E.events, now);
    const today = localDayTime(now).day; const P = Object.assign({}, C.pulls || {}); const cut = localDayTime(now - 200 * DAY_MS).day;
    for (const d of daysFrom(from, to)) if (d <= today) P[d] = nowIso;
    for (const d of Object.keys(P)) if (d < cut) delete P[d];
    C.pulls = P;
  }
  let T = [];
  if (hasTs) { T = cleanTimesheets(b.timesheets); C.timesheets = mergeTimesheets(C.timesheets, T, now); }
  if (b.apps && typeof b.apps === 'object') {
    const A = Object.assign({}, C.apps || {});
    for (const k of ['signin', 'timesheet']) { const v = String(b.apps[k] || '').toLowerCase(); if (HEX24.test(v)) A[k] = v; }
    C.apps = A;
  }
  if (!Array.isArray(C.events)) C.events = [];
  if (row0) await deps.db.patch(pid, { cache: C, fetched_at: hasEv || hasTs ? nowIso : row0.fetched_at, last_error: '', updated_by: by });
  else await deps.db.put({ project_id: pid, url: 'pull:dashpivot', username: '', password: '', filter: '', etag: '', cache: C, fetched_at: hasEv || hasTs ? nowIso : null, last_error: '', updated_at: nowIso, updated_by: by });
  return { E, T, C, nowIso };
}

export async function handle(req, deps) {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);
  const cron = req.headers.get('x-cron-key') || '';
  if (cron) {
    const ok = deps.cronKey ? await deps.cronKey().catch(() => '') : '';
    if (!ok || cron !== ok) return json({ error: 'Not allowed.' }, 403);
    const now = deps.now ? deps.now() : Date.now();
    try { return json(await runAuto(deps, now)); } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 500); }
  }
  const jwt = String(req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const user = jwt ? await deps.getUser(jwt).catch(() => null) : null;
  if (!user) return json({ error: 'Sign in to the app first.' }, 401);
  let b; try { b = await req.json(); } catch { return json({ error: 'Bad request.' }, 400); }
  const pid = String((b && b.project) || '');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(pid)) return json({ error: 'Unknown project.' }, 400);
  const [ok, sc] = await Promise.all([deps.canSee(jwt, pid).catch(() => false), deps.scope(jwt).catch(() => '')]);
  if (!ok) return json({ error: 'You don’t have access to this project’s sign-ins.' }, 403);
  const now = deps.now ? deps.now() : Date.now();
  const act = String(b.action || '');
  // people invited to the job through a package see everything that's been pulled; pulling, linking and settings stay with the Oxford team
  const ro = sc === 'packages';
  if (ro && !['status', 'events', 'regget', 'itpget', 'itpdoc', 'itpimg'].includes(act)) return json({ error: 'Only the Oxford team can pull from Dashpivot or change the link. You can see everything that’s been pulled.' }, 403);
  try {
    if (act === 'status') {
      const row = await deps.db.get(pid);
      if (!row) return json({ linked: false });
      const source = /^https:/i.test(row.url) ? 'flowsite' : 'claude';
      return json({ linked: true, source, host: source === 'flowsite' ? (() => { try { return new URL(row.url).hostname; } catch { return ''; } })() : '', username: source === 'flowsite' ? row.username : '', filter: row.filter || '', updatedAt: row.updated_at, fetchedAt: row.fetched_at, lastError: row.last_error || '', apps: appsOf(row.cache), readonly: ro });
    }
    if (act === 'unlink') { await deps.db.del(pid); return json({ linked: false }); }
    if (act === 'save') {
      const prev = await deps.db.get(pid);
      const U = checkUrl(b.url || (prev && prev.url));
      if (!U.ok) return json({ error: U.why }, 400);
      const username = String(b.username == null ? (prev && prev.username) || '' : b.username).trim();
      let password = String(b.password || '');
      const same = prev && prev.url === U.url && prev.username === username;
      if (!password && same) password = prev.password; // keep the saved password when only the filter changes
      if (!username || !password) return json({ error: 'Enter the username and password from the Flowsite flow.' }, 400);
      const filter = String(b.filter || '').trim().slice(0, 120);
      const row = { project_id: pid, url: U.url, username: username.slice(0, 300), password: password.slice(0, 500), filter, updated_at: new Date(now).toISOString(), updated_by: user.id, etag: '', cache: null, fetched_at: null, last_error: '' };
      const got = await pull(row, deps, false);
      if (got.err) return json({ error: got.err }, 400);
      row.cache = { events: got.P.events, columns: got.P.columns, detected: got.P.detected, total: got.P.total, skipped: got.P.skipped, why: got.P.why };
      row.etag = got.etag; row.fetched_at = new Date(now).toISOString();
      await deps.db.put(row);
      return json({ linked: true, host: U.host, username, filter, rows: got.P.total, events: got.P.events.length, columns: got.P.columns, detected: got.P.detected, why: got.P.why });
    }
    if (act === 'events') {
      const row = await deps.db.get(pid);
      if (!row) return json({ linked: false, readonly: ro });
      const age = row.fetched_at ? now - Date.parse(row.fetched_at) : Infinity;
      let C = row.cache; let err = '';
      // rows filled by Pull from Dashpivot (url "pull:…", or "claude:…" from the old daily pull) have no file to read: they're used as saved
      const live = /^https:/i.test(row.url);
      if (live && (!C || age > FRESH_MS || (b.force && age > FORCE_MS))) {
        const got = await pull(row, deps, !!C);
        if (got.err) { err = got.err; await deps.db.patch(pid, { last_error: err }); }
        else if (got.same) { await deps.db.patch(pid, { fetched_at: new Date(now).toISOString(), last_error: '' }); row.fetched_at = new Date(now).toISOString(); }
        else {
          C = { events: got.P.events, columns: got.P.columns, detected: got.P.detected, total: got.P.total, skipped: got.P.skipped, why: got.P.why };
          row.fetched_at = new Date(now).toISOString();
          await deps.db.patch(pid, { cache: C, etag: got.etag, fetched_at: row.fetched_at, last_error: '' });
        }
      }
      if (!C) return json({ linked: true, error: err || 'No sign-ins read yet.' });
      const from = day(b.from); const to = day(b.to);
      return json({ linked: true, source: live ? 'flowsite' : 'claude', events: eventsBetween(C.events, from, to), timesheets: timesheetsBetween(C.timesheets, from, to), pulls: pullsBetween(C.pulls, from, to), apps: appsOf(C), fetchedAt: row.fetched_at, error: err, columns: C.columns, detected: C.detected, total: C.total, skipped: C.skipped, why: C.why });
    }
    if (act === 'push') {
      // what the desktop app just read from Dashpivot: sign-ins for some days, Weekly Timesheet forms, and the job's Dashpivot app ids
      const from = day(b.from); const to = day(b.to) || from;
      const hasEv = Array.isArray(b.events); const hasTs = Array.isArray(b.timesheets);
      if (hasEv && (!from || to < from || daysFrom(from, to).length > 62)) return json({ error: 'Say which days were read (at most 62).' }, 400);
      const row0 = await deps.db.get(pid);
      if (row0 && /^https:/i.test(row0.url)) return json({ error: 'This job reads its sign-ins from a Flowsite file. Unlink Flowsite (Link settings) to pull from Dashpivot here instead.' }, 409);
      const { E, T, C, nowIso } = await savePush(deps, pid, row0, b, user.id, now);
      return json({ ok: true, saved: E.events.length, dropped: E.dropped, why: E.why, timesheets: T.length, fetchedAt: nowIso, pulls: pullsBetween(C.pulls, from, to), apps: appsOf(C) });
    }
    /* ---------- reading Dashpivot from the server (Sitemate Open API) ----------
       So "Pull from Dashpivot" works on the website and phones too: an admin saves the Flowsite developer credentials
       (client ID and secret) once; the server reads the forms with them and gives back the same shape the desktop app's
       Dashpivot window gives, and the page then saves them with "push" as usual. */
    if (act === 'apistatus') {
      const a = deps.api ? await deps.api.status() : null;
      return json({ configured: !!(a && a.configured), subdomain: (a && a.subdomain) || '', updatedAt: (a && a.updatedAt) || '', lastError: (a && a.lastError) || '', lastErrorAt: (a && a.lastErrorAt) || '', admin: deps.isAdmin ? await deps.isAdmin(jwt).catch(() => false) : false });
    }
    if (act === 'apisave' || act === 'apiclear') {
      if (!deps.isAdmin || !(await deps.isAdmin(jwt).catch(() => false))) return json({ error: 'Only an admin can change the Dashpivot connection.' }, 403);
      if (act === 'apiclear') { await deps.api.clear(); return json({ configured: false }); }
      const clientId = String(b.clientId || '').trim(); const clientSecret = String(b.clientSecret || '').trim();
      const subdomain = String(b.subdomain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.flowsite\.com.*$/, '').replace(/\/.*$/, '');
      if (subdomain && !/^[a-z0-9-]{1,63}$/.test(subdomain)) return json({ error: 'The Flowsite subdomain is the part before .flowsite.com in your Flowsite address (leave it blank if there isn’t one).' }, 400);
      const keep = !clientSecret ? await deps.api.status() : null;
      if (!clientId || (!clientSecret && !(keep && keep.configured))) return json({ error: 'Enter the client ID and client secret from Flowsite → Settings → Developer.' }, 400);
      try { await deps.api.save({ clientId: clientId.slice(0, 300), clientSecret: clientSecret.slice(0, 500), subdomain, by: user.id }); }
      catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 400); }
      return json({ configured: true, subdomain });
    }
    if (act === 'registers') {
      // the registers in this job's Dashpivot folder, to pick from
      if (!deps.api || !(await deps.api.status()).configured) return json({ error: 'Dashpivot isn’t connected for the website yet.', notConfigured: true }, 400);
      const job = jobOf(b.job);
      if (!job) return json({ error: 'This job has no job number in Project details (e.g. OX63), so its Dashpivot folder can’t be found.' }, 400);
      try { return json(await deps.api.registers(job)); } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 502); }
    }
    if (act === 'regsel') {
      // the registers chosen for this job (shown on the Timesheet tab, and pulled by the automatic run)
      const sel = (Array.isArray(b.sel) ? b.sel : []).slice(0, 20).map((r) => ({ id: String((r && r.id) || '').toLowerCase(), name: str(r && r.name, 120), folder: str(r && r.folder, 80) })).filter((r) => HEX24.test(r.id));
      const row0 = await deps.db.get(pid);
      const C = Object.assign({}, (row0 && row0.cache) || {}); C.regsel = sel; if (!Array.isArray(C.events)) C.events = [];
      if (row0) await deps.db.patch(pid, { cache: C });
      else await deps.db.put({ project_id: pid, url: 'pull:dashpivot', username: '', password: '', filter: '', etag: '', cache: C, fetched_at: null, last_error: '', updated_at: new Date(now).toISOString(), updated_by: user.id });
      return json({ sel });
    }
    if (act === 'regget') {
      const row = await deps.db.get(pid); const C = (row && row.cache) || {};
      const from = day(b.from); const to = day(b.to);
      const regs = {}; for (const r of C.regsel || []) regs[r.id] = regBetween((C.regs || {})[r.id], from, to) || { name: r.name, cols: [], forms: [], pulls: {} };
      return json({ sel: C.regsel || [], regs, auto: (C.auto || null) });
    }
    if (act === 'regpull') {
      if (!deps.api || !(await deps.api.status()).configured) return json({ error: 'Dashpivot isn’t connected for the website yet.', notConfigured: true }, 400);
      const app = String(b.app || '').toLowerCase(); const from = day(b.from); const to = day(b.to) || from;
      if (!HEX24.test(app)) return json({ error: 'Pick a register first.' }, 400);
      if (!from || to < from || daysFrom(from, to).length > 62) return json({ error: 'Say which days to read (at most 62).' }, 400);
      try {
        const R = await pullReg(deps, pid, app, str(b.name, 120), from, to, now);
        return json({ reg: regBetween(R, from, to), read: R._read });
      } catch (e) { const m = String((e && e.message) || e).slice(0, 300); return json({ error: m }, 502); }
    }
    if (act === 'itpget') {
      // the job's ITPs as last read from Dashpivot (by "itppull" or the automatic run)
      const row = await deps.db.get(pid); const C = (row && row.cache) || {};
      return json({ itps: C.itps || null, auto: (C.auto && C.auto.itp) || '', autoErr: (C.auto && C.auto.err) || '' });
    }
    if (act === 'itppull') {
      if (!deps.api || !(await deps.api.status()).configured) return json({ error: 'Dashpivot isn’t connected for the website yet. An admin can connect it in Site diary & hours → Connect Dashpivot.', notConfigured: true }, 400);
      const job = jobOf(b.job);
      if (!job) return json({ error: 'This job has no job number in Project details (e.g. OX63), so its Dashpivot folder can’t be found.' }, 400);
      const t0 = Date.now();
      try { return json({ itps: await pullItps(deps, pid, job, now, () => 120000 - (Date.now() - t0)) }); }
      catch (e) { const m = String((e && e.message) || e).slice(0, 300); return json({ error: m }, 502); }
    }
    if (act === 'itpdoc') {
      // one ITP in full (only one of this job's pulled ITPs), for its PDF
      if (!deps.api || !(await deps.api.status()).configured) return json({ error: 'Dashpivot isn’t connected for the website yet.', notConfigured: true }, 400);
      const id = String(b.id || '').toLowerCase(); const app = String(b.app || '').toLowerCase();
      if (!HEX24.test(id) || !HEX24.test(app)) return json({ error: 'Unknown ITP.' }, 400);
      const row = await deps.db.get(pid); const L = (row && row.cache && row.cache.itps && Array.isArray(row.cache.itps.forms)) ? row.cache.itps.forms : [];
      const F = L.find((x) => x && x.id === id && x.app === app);
      if (!F) return json({ error: 'That ITP isn’t in this job’s pulled ITPs any more. Pull from Dashpivot and try again.' }, 404);
      try {
        const G = await deps.api.forms(app, (+F.at || 0) - 5000, (+F.at || 0) + 5000);
        const raw = (G.forms || []).find((x) => String((x && x.id) || '').toLowerCase() === id);
        if (!raw) return json({ error: 'Dashpivot didn’t give this ITP back. It may have been deleted there.' }, 404);
        return json({ doc: apiItpDoc(raw, { id: app, name: F.itp }) });
      } catch (e) { return json({ error: String((e && e.message) || e).slice(0, 300) }, 502); }
    }
    if (act === 'itpimg') {
      // a photo or signature from Dashpivot's own picture stores, for the ITP PDF (the browser can't read them itself)
      const u = String(b.url || ''); if (!imgOk(u)) return json({ error: 'That isn’t a Dashpivot picture.' }, 400);
      if (!deps.api || !deps.api.img) return json({ error: 'Reading pictures isn’t set up on the server.' }, 400);
      try { const p = await deps.api.img(u); return json({ type: p.type, data: p.data }); }
      catch (e) { return json({ error: String((e && e.message) || e).slice(0, 200) }, 502); }
    }
    if (act === 'apiread') {
      if (!deps.api) return json({ error: 'Reading Dashpivot from the server isn’t set up.' }, 400);
      const st = await deps.api.status();
      if (!st || !st.configured) return json({ error: 'Dashpivot isn’t connected for the website yet. An admin can connect it with the Flowsite developer credentials.', notConfigured: true }, 400);
      const kind = String(b.kind || '');
      if (kind === 'find') { const job = jobOf(b.job); if (!job) return json({ apps: {} }); try { const R = await deps.api.registers(job); return json({ apps: R.apps || {} }); } catch (e) { return json({ apps: {}, error: String((e && e.message) || e).slice(0, 200) }); } }
      const app = String(b.app || '').toLowerCase(); const from = day(b.from); const to = day(b.to) || from;
      if (!HEX24.test(app)) return json({ error: 'No Dashpivot register for this job yet. Paste its link.' }, 400);
      if (!from || to < from || daysFrom(from, to).length > 62) return json({ error: 'Say which days to read (at most 62).' }, 400);
      try {
        if (kind === 'signins') {
          const start = instantOf({ y: +from.slice(0, 4), m: +from.slice(5, 7), d: +from.slice(8, 10), h: 0, mi: 0, s: 0, off: null }) - DAY_MS;
          const end = instantOf({ y: +to.slice(0, 4), m: +to.slice(5, 7), d: +to.slice(8, 10), h: 0, mi: 0, s: 0, off: null }) + 2 * DAY_MS;
          const R = await deps.api.forms(app, start, Math.min(end, now + DAY_MS));
          return json({ events: apiSignins(R.forms, from, to), complete: R.complete, read: R.forms.length });
        }
        if (kind === 'timesheets') {
          const start = instantOf({ y: +from.slice(0, 4), m: +from.slice(5, 7), d: +from.slice(8, 10), h: 0, mi: 0, s: 0, off: null }) - 14 * DAY_MS;
          const end = instantOf({ y: +to.slice(0, 4), m: +to.slice(5, 7), d: +to.slice(8, 10), h: 0, mi: 0, s: 0, off: null }) + 35 * DAY_MS;
          const R = await deps.api.forms(app, start, Math.min(end, now + DAY_MS));
          return json({ timesheets: apiTimesheets(R.forms, from, to), read: R.forms.length });
        }
      } catch (e) { const m = String((e && e.message) || e).slice(0, 300); await deps.api.error(m).catch(() => {}); return json({ error: m }, 502); }
      return json({ error: 'Unknown read.' }, 400);
    }
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: 'Something went wrong on the server: ' + String((e && e.message) || e).slice(0, 200) }, 500);
  }
}
