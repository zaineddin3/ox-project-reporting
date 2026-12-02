// "Pull from Dashpivot" for Site diary & hours (desktop app only).
// Dashpivot runs in its own window with its own saved sign-in, separate from the app. The window stays hidden while it reads, and
// only shows when Dashpivot needs the person to sign in (they type their own password into Sitemate's page; nothing here does).
// Read only: it opens registers and forms, scrolls and reads the text on the page. It never clicks Save, Sign or edits a field.
// The pages it reads and the scripts it runs are fixed here; the app only passes which Dashpivot app, which days and which job.
const { BrowserWindow, session } = require('electron');

const BASE = String(process.env.OX_DASHPIVOT_URL || 'https://app.dashpivot.com').replace(/\/+$/, '');
const HOST = new URL(BASE).host;
const PART = 'persist:dashpivot';
const HEX24 = /^[0-9a-f]{24}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Sydney days ---------- */
const FMT = new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Sydney', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' });
function partsOf(ms) { const p = {}; for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = +x.value; return p; }
// the instant Sydney's day starts (midnight is never inside a daylight-saving change there)
function dayStart(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  for (const off of [11, 10]) { const t = Date.UTC(y, m - 1, d) - off * 3600e3; const p = partsOf(t); if (p.day === d && p.hour % 24 === 0) return t; }
  return Date.UTC(y, m - 1, d) - 10 * 3600e3;
}
const addDays = (iso, n) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n)).toISOString().slice(0, 10);

/* ---------- the Dashpivot window ---------- */
let win = null;
// an ordinary Chrome user agent: some sign-in pages turn away browsers that say "Electron"
function chromeUA() {
  const major = String(process.versions.chrome || '126').split('.')[0];
  const os = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}
const WEB = { partition: PART, contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false };
function getWin() {
  if (win && !win.isDestroyed()) return win;
  session.fromPartition(PART).setUserAgent(chromeUA());
  // hidden but still drawing, so the register's scrolling list keeps filling in while it's read
  win = new BrowserWindow({ width: 1200, height: 900, show: false, paintWhenInitiallyHidden: true, autoHideMenuBar: true, title: 'Dashpivot – OX Project Reporting', webPreferences: WEB });
  // sign-in pages (e.g. Microsoft or Google) may open in a pop-up: allow it, in the same Dashpivot sign-in
  win.webContents.setWindowOpenHandler(({ url }) => (/^https:\/\//i.test(url) ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: WEB } } : { action: 'deny' }));
  win.on('page-title-updated', (e) => e.preventDefault());
  win.on('closed', () => { win = null; });
  return win;
}
function onDashpivot(w) { try { return new URL(w.webContents.getURL()).host === HOST; } catch { return false; } }
const CLOSED = 'The Dashpivot window was closed, so nothing was read.';
async function js(w, code, ms = 15000) {
  if (!w || w.isDestroyed()) throw new Error(CLOSED);
  const wc = w.webContents; let t; let gone;
  const stop = new Promise((_, rej) => { t = setTimeout(() => rej(new Error('Dashpivot took too long to answer.')), ms); gone = () => rej(new Error(CLOSED)); wc.once('destroyed', gone); });
  try { return await Promise.race([wc.executeJavaScript(code, true), stop]); } finally { clearTimeout(t); if (!wc.isDestroyed()) wc.removeListener('destroyed', gone); }
}
// what the window is showing: 'ready' (the page asked for has loaded), 'login' (a sign-in page), 'wait', or 'closed'
async function stateOf(w, ready) {
  if (!w || w.isDestroyed()) return 'closed';
  let u; try { u = new URL(w.webContents.getURL()); } catch { return 'wait'; }
  if (u.host !== HOST) return /^https?:$/.test(u.protocol) ? 'login' : 'wait';
  if (/\/(login|signin|sign-in|logon|auth)(\/|$)/i.test(u.pathname)) return 'login';
  if (w.webContents.isLoading()) return 'wait';
  try { if (await js(w, ready, 5000)) return 'ready'; } catch { /* the page is changing */ }
  return 'wait';
}
// open a Dashpivot page and wait for it. Shown to the person only to sign in (or if Dashpivot shows something else, e.g. no access).
async function open(url, ready, tell, opts = {}) {
  const w = getWin();
  let wasShown = w.isVisible();
  const go = () => w.webContents.loadURL(url).catch(() => { /* a redirect to the sign-in page ends the first load early */ });
  await go();
  let t0 = Date.now(); let lastGo = Date.now();
  for (;;) {
    const st = await stateOf(w, ready);
    if (st === 'closed') throw new Error(wasShown ? 'The Dashpivot window was closed, so nothing was read. Click Pull again and sign in there.' : 'The Dashpivot window closed, so nothing was read.');
    if (st === 'ready') { if (wasShown && !opts.keepShown) { w.hide(); tell({ step: 'signed-in' }); } return w; }
    if (!wasShown && (st === 'login' || Date.now() - t0 > (opts.stuckMs || 25000))) {
      if (st !== 'login' && opts.skipIfStuck) return null;
      wasShown = true; t0 = Date.now();
      tell({ step: st === 'login' ? 'signin' : 'stuck' });
      w.show(); w.focus();
    }
    if (wasShown) {
      if (Date.now() - t0 > 10 * 60e3) { if (!w.isDestroyed()) w.hide(); throw new Error('Dashpivot wasn’t signed in within 10 minutes, so nothing was read. Click Pull again when you’re ready.'); }
      // signed in but Dashpivot went to its home page instead: open the page again
      if (st === 'wait' && onDashpivot(w) && !w.webContents.isLoading() && Date.now() - lastGo > 8000 && new URL(w.webContents.getURL()).pathname !== new URL(url).pathname) { lastGo = Date.now(); await go(); }
    }
    await sleep(600);
  }
}

/* ---------- scripts run in the Dashpivot page (read only) ---------- */
const REGISTER_READY = `!!document.querySelector('.forms-register-column-container > .forms-register-column')`;
// The register lists forms newest first in a scrolling list that only draws the rows in view and loads more near the end.
// Scroll down until the oldest sign-in read is before the first day asked for (or the list ends), then back up in small steps to catch
// rows the bigger steps skipped. Rows are matched across the columns by their position, as Dashpivot draws them.
async function scrapeSignins(cutoff, end) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MON = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
  // "… Dec 2, 2026 6:50 AM (UTC+11:00) Lat: -33.8 Long: 151.0": the phone's time and zone when the form was filled in
  const whenOf = (t) => {
    const m = String(t || '').match(/([A-Z][a-z]{2}) (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) ([AP])M(?:\s*\((?:UTC|GMT)\s*([+-])(\d{1,2})(?::?(\d{2}))?\))?/);
    if (!m || !(m[1] in MON)) return null;
    let h = +m[4] % 12; if (m[6] === 'P') h += 12;
    const off = m[7] ? (m[7] === '-' ? -1 : 1) * (+m[8] * 60 + +(m[9] || 0)) : 660;
    return Date.UTC(+m[3], MON[m[1]], +m[2], h, +m[5]) - off * 60000;
  };
  await sleep(1200);
  const rows = {};
  const grab = () => {
    const C = [...document.querySelectorAll('.forms-register-column-container > .forms-register-column')];
    if (!C.length) return 0;
    const H = C.map((c) => (c.children[0] ? c.children[0].textContent : '').replace(/\s+/g, ' ').trim().toLowerCase());
    const ix = (k) => H.indexOf(k);
    const n = Math.max(...C.map((c) => c.children.length));
    for (let i = 1; i < n; i++) {
      const t = (c) => (c >= 0 && C[c].children[i] ? C[c].children[i].textContent.replace(/\s+/g, ' ').trim() : '');
      const id = t(ix('form id')); if (!/^[0-9a-f]{24}$/i.test(id)) continue;
      rows[id] = { name: t(ix('created by')), kind: t(ix('sign in or out')), loc: t(ix('location')), ver: t(ix('form version')), upd: t(ix('last updated')) };
    }
    const n2 = Object.keys(rows).length; window.__oxRead = n2; return n2;
  };
  const oldest = () => { let o = Infinity; for (const r of Object.values(rows)) { const w = whenOf(r.loc); if (w != null && w < o) o = w; } return o; };
  const sc = document.querySelector('virtual-scroller.selfScroll') || document.querySelector('virtual-scroller') || document.querySelector('.forms-register-column-container')?.closest('[style*="overflow"]');
  const nudge = () => sc && sc.dispatchEvent(new Event('scroll'));
  let complete = false;
  grab();
  if (!sc) complete = true;
  else {
    sc.scrollTop = 0; nudge(); await sleep(800); grab();
    let stall = 0; let loops = 0;
    while (loops++ < 300) {
      while (sc.scrollTop + sc.clientHeight < sc.scrollHeight - 5) { sc.scrollTop += 300; nudge(); await sleep(250); grab(); if (oldest() < cutoff) break; }
      if (oldest() < cutoff) { complete = true; break; }
      const h = sc.scrollHeight;
      sc.scrollTop = Math.max(0, sc.scrollHeight - sc.clientHeight - 300); nudge(); await sleep(300);
      sc.scrollTop = sc.scrollHeight; nudge(); await sleep(1600); grab();
      if (sc.scrollHeight <= h) { if (++stall >= 3) { complete = true; break; } } else stall = 0;
    }
    while (sc.scrollTop > 0) { sc.scrollTop = Math.max(0, sc.scrollTop - 150); nudge(); await sleep(120); grab(); }
    await sleep(300); grab();
  }
  const out = [];
  for (const [id, r] of Object.entries(rows)) {
    const k = /\bout\b/i.test(r.kind) ? 'out' : /\bin\b/i.test(r.kind) ? 'in' : '';
    if (!k) continue;
    const at = whenOf(r.loc); if (at == null || at < cutoff || at >= end) continue;
    const ll = String(r.loc || '').match(/Lat:\s*(-?\d+(?:\.\d+)?)\s*Long:\s*(-?\d+(?:\.\d+)?)/);
    out.push([id.toLowerCase(), r.name, k, at, ll ? Math.round(+ll[1] * 1e6) / 1e6 : null, ll ? Math.round(+ll[2] * 1e6) / 1e6 : null, r.ver, String(r.upd || '').replace(/ \((?:UTC|GMT)[^)]*\)/, '')]);
  }
  out.sort((a, b) => a[3] - b[3]);
  return { events: out, forms: Object.keys(rows).length, complete };
}
// the Weekly Timesheet register: each form's id and dates (scrolls a little until the forms are older than the week asked for)
async function listTimesheets(from, to) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const iso = (s) => { const m = String(s || '').match(/([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/); return m && MON[m[1]] ? m[3] + '-' + String(MON[m[1]]).padStart(2, '0') + '-' + m[2].padStart(2, '0') : ''; };
  await sleep(1200);
  const found = {};
  const grab = () => {
    const C = [...document.querySelectorAll('.forms-register-column-container > .forms-register-column')];
    const H = C.map((c) => (c.children[0] ? c.children[0].textContent : '').replace(/\s+/g, ' ').trim().toLowerCase());
    const ix = (k) => H.indexOf(k);
    const n = Math.max(0, ...C.map((c) => c.children.length));
    for (let i = 1; i < n; i++) {
      const t = (c) => (c >= 0 && C[c].children[i] ? C[c].children[i].textContent.replace(/\s+/g, ' ').trim() : '');
      const id = t(ix('form id')).toLowerCase(); if (!/^[0-9a-f]{24}$/.test(id)) continue;
      found[id] = { id, from: iso(t(ix('date start'))), to: iso(t(ix('date end'))), upd: iso(t(ix('last updated'))) };
    }
  };
  const sc = document.querySelector('virtual-scroller.selfScroll') || document.querySelector('virtual-scroller');
  grab();
  for (let i = 0; sc && i < 15; i++) {
    const dated = Object.values(found).filter((f) => f.from);
    if (dated.length && dated.some((f) => f.from < from)) break;
    if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 5 && i > 0) { sc.scrollTop = sc.scrollHeight; sc.dispatchEvent(new Event('scroll')); await sleep(1500); grab(); if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 5) break; continue; }
    sc.scrollTop += 400; sc.dispatchEvent(new Event('scroll')); await sleep(400); grab();
  }
  // forms that start in the week asked for (a form with no start date yet is read too, to look at its dates)
  return Object.values(found).filter((f) => !f.from || (f.from >= from && f.from <= to));
}
const TIMESHEET_READY = `!!document.querySelector('table.table-kind')`;
// one Weekly Timesheet form: its dates, when it was made, whether it's signed, and every row of its tables
function readTimesheet() {
  const txt = document.body.innerText;
  const id = (location.pathname.match(/workflow\/([0-9a-f]{24})/i) || [])[1] || '';
  const MON = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
  const iso = (s) => { const m = String(s).match(/([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/); return m && MON[m[1]] ? m[3] + '-' + String(MON[m[1]]).padStart(2, '0') + '-' + m[2].padStart(2, '0') : ''; };
  const ds = [...document.querySelectorAll('.form-group *')].filter((e) => !e.children.length && /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(e.textContent.trim())).map((e) => iso(e.textContent.trim()));
  const cr = (txt.match(/Created [A-Z][a-z]{2}, ([A-Z][a-z]{2} \d{1,2}, \d{4} \d{1,2}:\d{2} [AP]M)/) || [])[1] || '';
  const LABS = [...document.querySelectorAll('body *')].filter((e) => !e.children.length && /timesheet\s*$/i.test(e.textContent.trim()) && e.textContent.trim().length < 50 && !e.closest('section.folders,a,nav'));
  const rows = [];
  for (const t of document.querySelectorAll('table.table-kind')) {
    if (!t.rows.length) continue;
    const before = LABS.filter((l) => l.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING);
    const lab = before.length ? before[before.length - 1].textContent.trim() : '';
    const sec = /hire/i.test(lab) ? 'hire' : 'ox';
    const H = [...t.rows[0].cells].map((c) => c.textContent.trim().split('\n')[0].trim().toLowerCase());
    const ni = Math.max(0, H.findIndex((h) => /name/.test(h)));
    const di = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => H.indexOf(d));
    const ti = H.findIndex((h) => /total/.test(h));
    for (const r of [...t.rows].slice(1)) {
      const c = [...r.cells].map((x) => x.textContent.replace(/\s+/g, ' ').replace(/Type text\.\.\.|Select list item\.\.\./g, '').trim());
      const name = c[ni] || ''; if (!name) continue;
      rows.push([sec, name, ...di.map((i) => (i >= 0 ? c[i] || '' : '')), ti >= 0 ? c[ti] || '' : '']);
    }
  }
  return { id: id.toLowerCase(), from: ds[0] || '', to: ds[1] || '', created: cr, signed: /locked since the form is signed/i.test(txt), rows };
}
// finding a job's apps: the folder tree on the left lists job folders ("OX63 - Sanctuary Stage 4") with their teams ("Site", "Timesheet")
const TREE_READY = `!!document.querySelector('section.folders')`;
function clickTeam(job, team) {
  const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const leaves = [...document.querySelectorAll('section.folders *')].filter((e) => !e.children.length && e.textContent.trim());
  let cur = ''; let jobEl = null;
  for (const e of leaves) {
    const t = e.textContent.replace(/\s+/g, ' ').trim();
    const m = t.match(/^([A-Za-z]{1,5}[- ]?\d{1,5}[A-Za-z]?)\s+-\s+\S/);
    if (m) { cur = norm(m[1]); if (cur === job) jobEl = e; continue; }
    if (cur === job && t === team) { e.click(); return 'clicked'; }
  }
  if (jobEl) { jobEl.click(); return 'opened'; }
  return '';
}
function appLink(text) {
  const a = [...document.querySelectorAll('a[href*="/apps/"]')].find((x) => x.textContent.replace(/\s+/g, ' ').trim() === text);
  const m = a && String(a.getAttribute('href') || '').match(/\/apps\/([0-9a-f]{24})/i);
  return m ? m[1].toLowerCase() : '';
}
const call = (fn, ...args) => `(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(',')})`;

/* ---------- what the app can ask for ---------- */
async function signins(q, tell) {
  const url = `${BASE}/apps/${q.app}/forms/active/register`;
  tell({ step: 'opening' });
  const w = await open(url, REGISTER_READY, tell);
  tell({ step: 'reading', forms: 0 });
  const ticker = setInterval(() => { js(w, 'window.__oxRead||0', 3000).then((n) => tell({ step: 'reading', forms: n })).catch(() => {}); }, 1500);
  try { return await js(w, call(scrapeSignins, dayStart(q.from), dayStart(addDays(q.to, 1))), 8 * 60e3); } finally { clearInterval(ticker); }
}
async function timesheets(q, tell) {
  tell({ step: 'opening' });
  const w = await open(`${BASE}/apps/${q.app}/forms/active/register`, REGISTER_READY, tell);
  tell({ step: 'timesheets' });
  const list = (await js(w, call(listTimesheets, q.from, q.to), 60000)) || [];
  const out = [];
  for (const f of list.slice(0, 6)) {
    tell({ step: 'timesheet', n: out.length + 1, of: Math.min(list.length, 6) });
    const page = await open(`${BASE}/apps/${q.app}/forms/active/workflow/${f.id}`, TIMESHEET_READY, tell, { stuckMs: 20000, skipIfStuck: true });
    if (!page) continue;
    await sleep(1500);
    const t = await js(page, call(readTimesheet), 20000);
    if (!t || !t.rows) continue;
    t.id = t.id || f.id; t.from = t.from || f.from; t.to = t.to || f.to || (t.from ? addDays(t.from, 6) : ''); t.upd = f.upd || '';
    if (t.from && t.from >= q.from && t.from <= q.to) out.push(t);
  }
  return { timesheets: out, forms: list.length };
}
async function findApps(q, tell) {
  tell({ step: 'finding' });
  const w = await open(`${BASE}/`, TREE_READY, tell);
  const res = {};
  for (const [team, link, key] of [['Site', 'Sign In or Out', 'signin'], ['Timesheet', 'Weekly Timesheet', 'timesheet']]) {
    let r = await js(w, call(clickTeam, q.job, team));
    if (r === 'opened') { await sleep(1500); r = await js(w, call(clickTeam, q.job, team)); }
    if (r !== 'clicked') continue;
    for (let i = 0; i < 16 && !res[key]; i++) { await sleep(500); res[key] = await js(w, call(appLink, link)).catch(() => ''); }
    if (!res[key]) delete res[key];
  }
  return { apps: res };
}

// one read at a time; each request is checked here (the page can only choose the app, the days and the job)
let queue = Promise.resolve();
function pull(q, tell) {
  q = q && typeof q === 'object' ? q : {};
  const kind = String(q.kind || '');
  const app = String(q.app || '').toLowerCase(); const from = String(q.from || ''); const to = String(q.to || q.from || '');
  if (kind === 'signins' || kind === 'timesheets') {
    if (!HEX24.test(app)) return Promise.reject(new Error('That isn’t a Dashpivot app id.'));
    if (!DAY.test(from) || !DAY.test(to) || to < from || dayStart(to) - dayStart(from) > 62 * 864e5) return Promise.reject(new Error('Choose the days to read (at most 62).'));
  } else if (kind === 'find') {
    if (!/^[A-Za-z0-9]{2,12}$/.test(String(q.job || ''))) return Promise.reject(new Error('That isn’t a job number.'));
  } else return Promise.reject(new Error('Unknown request.'));
  const job = { app, from, to, job: String(q.job || '').toUpperCase() };
  const run = () => (kind === 'signins' ? signins(job, tell) : kind === 'timesheets' ? timesheets(job, tell) : findApps(job, tell));
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}
// File menu: open Dashpivot to sign in (or out) by hand, and forget the Dashpivot sign-in
function show() { const w = getWin(); if (!onDashpivot(w)) w.loadURL(`${BASE}/`).catch(() => {}); w.show(); w.focus(); }
async function signOut() { if (win && !win.isDestroyed()) win.destroy(); await session.fromPartition(PART).clearStorageData(); }

module.exports = { pull, show, signOut, BASE, _test: { dayStart, addDays, scrapeSignins, listTimesheets, readTimesheet, clickTeam, appLink } };
