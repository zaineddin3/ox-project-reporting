import re
#!/usr/bin/env python3
"""Builds the Claim viewer that runs inside Project Reporting (pcview.html) from the Oxford Progress Claims viewer (orig.html):
the claim comes live from the job's Progress claim (OXPCV bridge on the parent page), % changes go back to it, the workings are saved
with the job, and the drawing is built from the job's own buildings and levels."""
import pathlib, re, sys
D = pathlib.Path(__file__).parent
s = (D / 'orig.html').read_text(encoding='utf-8')
MODEL = (D / 'chunk_model.js').read_text(encoding='utf-8')
DRAW = (D / 'chunk_draw.js').read_text(encoding='utf-8')


def rep(a, b, n=1):
    global s
    c = s.count(a)
    if c != n:
        sys.exit(f'expected {n}, found {c}: {a[:90]!r}')
    s = s.replace(a, b)


def cut(start, end, new, keep_end=False):
    """replace from `start` up to (not including, or including) `end`"""
    global s
    i = s.index(start); j = s.index(end, i)
    if not keep_end:
        j += len(end)
    s = s[:i] + new + s[j:]


# ---------------- page head: no app manifest or icons (it's inside Project Reporting) ----------------
rep('<title>Progress Claims</title>', '<title>Claim viewer</title>')
rep('<link rel="manifest" href="manifest.webmanifest">\n', '')
rep('<link rel="icon" href="brand/icon-192.png">\n', '')
# the header: the claim and its tools, without the logo strip
cut('<header class="strip">', '</header>', '''<header class="strip">
  <div class="brand"><div class="ttl"><h1>Claim viewer</h1><p id="sub">Loading the claim…</p></div></div>
  <div class="tools">
    <button class="btn" type="button" data-act="print">Print report</button>
    <button class="btn" type="button" data-act="backup">Save backup</button>
    <label class="btn" tabindex="0">Open backup<input type="file" id="fJson" accept=".json,application/json"></label>
    <div id="saved">Saved with the job.</div>
  </div>
</header>''')
rep('#saved{font-size:12px;color:#56635a;width:100%;text-align:right}',
    '#saved{font-size:12px;color:#56635a;width:100%;text-align:right}\n.strip{padding:6px max(2vw,12px);border-bottom-width:4px}.strip h1{font-size:clamp(18px,2vw,22px)}.brand .ttl{border-left:0;padding-left:0}\n.banner{border:1px solid var(--gold);background:var(--new);color:var(--newI);border-radius:10px;padding:8px 12px;margin:0 0 14px;font-size:14px;display:flex;gap:10px;flex-wrap:wrap;align-items:center}\ninput.f[disabled],select.f[disabled],textarea.f[disabled]{background:var(--zone);color:var(--mute);cursor:not-allowed}.ck[disabled]{cursor:not-allowed}')

# ---------------- model: this job's buildings, not Melrose Park's ----------------
rep("const TOWERS = [{ id: 'A', levels: 23 }, { id: 'B', levels: 7 }, { id: 'C', levels: 22 }];\nconst BASE = ['UG', 'LG', 'B1', 'B2', 'B3'];",
    "// set from each job's claim (setLayout); the Progress Claim spreadsheet's own layout is BASE0 and towers A, B, C\nlet TOWERS = [], BASE = [];\nconst BASE0 = ['UG', 'LG', 'B1', 'B2', 'B3'];")
rep("  else if (/^upper ground/i.test(title)) lv = 'UG';", "  else if (/^upper ground/i.test(title)) lv = 'UG';\n  else if (/^ground(\\s*floor)?\\b/i.test(title)) lv = 'GF';")
rep("const lvName = lv => ({ UG: 'Upper Ground', LG: 'Lower Ground',", "const lvName = lv => ({ UG: 'Upper Ground', GF: 'Ground', '*': 'Whole building', LG: 'Lower Ground',")
# the spreadsheet import keeps the spreadsheet's own layout (towers A, B, C; UG, LG, B1–B3)
rep("function workingsFromWorkbook(wb) {\n  const w = blankWorkings();", "function workingsFromWorkbook(wb) {\n  const w = blankWorkings(); for (const id of ['A', 'B', 'C']) ensureTowerW(w, id); for (const lv of BASE0) { for (const z of ZONES) w.temps.basement[lv + '-' + z] = w.temps.basement[lv + '-' + z] || { value: 0, done: false }; w.deck.basement[lv] = w.deck.basement[lv] || { pct: 0 }; }")
rep("    BASE.forEach((lv, i) => ZONES.forEach((z, j) =>", "    BASE0.forEach((lv, i) => ZONES.forEach((z, j) =>")
rep("      const t = TOWERS.find(x => x.id === id), levels = {};", "      const t = TOWERS.find(x => x.id === id) || { levels: { A: 23, B: 7, C: 22 }[id] }, levels = {};")
rep("  if (K) BASE.forEach((lv, i) => { w.deck.basement[lv] = { pct: n(K, 'E' + (4 + i * 2)) }; });", "  if (K) BASE0.forEach((lv, i) => { w.deck.basement[lv] = { pct: n(K, 'E' + (4 + i * 2)) }; });")
# calc: a building's temps/apartments may be missing from older workings
rep("  for (const t of TOWERS) { const x = W.temps.towers[t.id]; const done", "  for (const t of TOWERS) { const x = W.temps.towers[t.id] || { rate: 0, fixed: 0, contract: 0, levels: {} }; const done")
rep("function pcTxt(f) {", MODEL + "\nfunction pcTxt(f) {")
# the same arithmetic as the Progress claim: numbers read the same way ($, commas and spaces ignored), each line's claimed amount kept
# exact and the totals rounded once, and pending variations' claimed amounts counted in this claim (not in the revised contract)
rep("const r2 = x => Math.round((+x || 0) * 100) / 100;\nconst num = x => { const n = parseFloat(x); return isFinite(n) ? n : 0; };",
    "const num = x => { if (x == null) return 0; const n = parseFloat(String(x).replace(/[$,\\s]/g, '')); return isFinite(n) ? n : 0; };\nconst r2 = x => Math.round(num(x) * 100) / 100;")
rep("      const claimed = r2(num(l.sum) * num(l.pct) / 100), prev = r2(l.prev), th = r2(claimed - prev);",
    "      const claimed = num(l.sum) * num(l.pct) / 100, prev = num(l.prev), th = claimed - prev;")
rep("""  const av = S.claim.av.map(l => { const claimed = r2(num(l.sum) * num(l.pct) / 100), prev = r2(l.prev); return { line: l, claimed, prev, this: r2(claimed - prev) }; });
  const avSum = S.claim.av.reduce((a, l) => a + num(l.sum), 0), avClaimed = av.reduce((a, x) => a + x.claimed, 0), avPrev = av.reduce((a, x) => a + x.prev, 0);
  R.av = av;
  R.contract = r2(cs); R.variations = r2(avSum); R.revised = r2(cs + avSum);
  R.claimed = r2(cd + avClaimed); R.prev = r2(pv + avPrev); R.this = r2(R.claimed - R.prev);""",
"""  const vline = l => { const claimed = num(l.sum) * num(l.pct) / 100, prev = num(l.prev); return { line: l, claimed, prev, this: claimed - prev }; };
  const av = S.claim.av.map(vline), pvL = (S.claim.pv || []).map(vline);
  const avSum = S.claim.av.reduce((a, l) => a + num(l.sum), 0), avClaimed = av.reduce((a, x) => a + x.claimed, 0), avPrev = av.reduce((a, x) => a + x.prev, 0);
  const pvSum = (S.claim.pv || []).reduce((a, l) => a + num(l.sum), 0), pvClaimed = pvL.reduce((a, x) => a + x.claimed, 0), pvPrev = pvL.reduce((a, x) => a + x.prev, 0);
  R.av = av; R.pv = pvL; R.pending = r2(pvSum); R.pendClaimed = r2(pvClaimed); R.pendThis = r2(pvClaimed - pvPrev);
  R.contract = r2(cs); R.variations = r2(avSum); R.revised = r2(cs + avSum);
  R.claimed = r2(cd + avClaimed + pvClaimed); R.prev = r2(pv + avPrev + pvPrev); R.this = r2((cd + avClaimed + pvClaimed) - (pv + avPrev + pvPrev));
  // the totals added up in the Progress claim's own order (line by line, a line's sub-lines first, then contract + approved + pending),
  // so they come out the same to the last cent, even on a half cent
  const GC = prAdd(S.claim.secs.flatMap(s => s.lines)), GA = prAdd(S.claim.av), GP = prAdd(S.claim.pv || []);
  R.raw = { contract: GC.sum, variations: GA.sum + GP.sum, claimed: GC.claimed + GA.claimed + GP.claimed, prev: GC.prev + GA.prev + GP.prev, this: GC.this + GA.this + GP.this };
  R.claimed = r2(R.raw.claimed); R.prev = r2(R.raw.prev); R.this = r2(R.raw.this);""")
rep("function pcTxt(f) {", """function prAdd(L){
  const G = { sum: 0, claimed: 0, prev: 0, this: 0 }; let g = null;
  const put = t => { G.sum += t.sum; G.claimed += t.claimed; G.prev += t.prev; G.this += t.claimed - t.prev; };
  for (const l of L) {
    const sum = num(l.sum), claimed = sum * num(l.pct) / 100, prev = num(l.prev);
    if (g && g.id !== l._g) { put(g); g = null; }
    if (l._g) { g = g || { id: l._g, sum: 0, claimed: 0, prev: 0 }; g.sum += sum; g.claimed += claimed; g.prev += prev; }
    else put({ sum, claimed, prev });
  }
  if (g) put(g);
  return G;
}
function pcTxt(f) {""")

# a job that hasn't filled in a design % or deckwork % yet has no "done on site" from them (so a new job isn't full of flags)
rep("    if (lv === 'GEN' && /^design$/i.test(d)) return", "    if (lv === 'GEN' && /^design$/i.test(d) && (num(W.design.pct) > 0 || (W.on && W.on.design))) return")
rep("    if (/^deckwork/i.test(d) && b === 'LF' && W.deck.basement[lv]) return", "    if (/^deckwork/i.test(d) && b === 'LF' && W.deck.basement[lv] && (num(W.deck.basement[lv].pct) > 0 || (W.on && W.on.deck))) return")
rep("  while (w.infra.length > 10 && !w.infra[w.infra.length - 1].description && !w.infra[w.infra.length - 1].submains) w.infra.pop();\n  return w;", "  while (w.infra.length > 10 && !w.infra[w.infra.length - 1].description && !w.infra[w.infra.length - 1].submains) w.infra.pop();\n  w.on = { design: true, deck: true };\n  return w;")

# ---------------- the app: connected to the job ----------------
rep("""const SAMPLE = /*__SAMPLE__*/null;
const KEY = 'pc3-state';""", """/* Inside Project Reporting: the job's claim comes from its Progress claim (window.parent.OXPCV) and goes back to it. */
const HOST = (() => { try { return window.parent !== window && window.parent.OXPCV || null; } catch (e) { return null; } })();
const PID = HOST ? String(HOST.job().pid || '') : '';""")
rep("const st = { get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } } };",
    "// this browser's view settings (open sections, chosen level, page…), kept per job\nconst st = { get(k){ try { return JSON.parse(localStorage.getItem('pcv:' + PID + ':' + k)); } catch (e) { return null; } }, set(k, v){ try { localStorage.setItem('pcv:' + PID + ':' + k, JSON.stringify(v)); return true; } catch (e) { return false; } } };")
rep("let S = st.get(KEY) || (SAMPLE ? JSON.parse(JSON.stringify(SAMPLE)) : null), R = null;",
    "let S = null, R = null, PCT0 = {}, DONE0 = {}, RO = false, LOCKED = false, SIG = '', PENDING = false;")
rep("let tab = 'overview', sel = st.get('pc3-sel') || 'C|L4', trade = 'all', mode = window.__mode = 'claimed', aptT = 'A',",
    "let tab = st.get('tab') || 'overview', sel = st.get('pc3-sel') || '', trade = 'all', mode = window.__mode = 'claimed', aptT = '',")
rep("function save(){ S.saved = new Date().toISOString(); if (st.set(KEY, S)) $('saved').textContent = 'Saved in this browser ' + new Date().toLocaleTimeString('en-AU', {hour:'numeric', minute:'2-digit'}) + '.'; else $('saved').textContent = 'Could not save in this browser. Use Save backup.'; }",
    """const allLines = () => [...S.claim.secs.flatMap(s => s.lines), ...S.claim.av];
const pctMap = () => { const m = {}; for (const l of allLines()) if (l._id) m[l._id] = num(l.pct); return m; };
const doneMap = RR => { const m = {}; for (const x of RR.lines) if (x.line._id) m[x.line._id] = x.done; return m; };
// read the job: its Progress claim (lines, %, previously approved, history) and this viewer's own saved part (workings, notes, done %)
function load(){
  const C = HOST.claim() || {}, J = HOST.job() || {}, V = HOST.view() || {}, M = V.meta || {}, cur = C.cur || {};
  RO = !!(HOST.readOnly && HOST.readOnly()); LOCKED = !!C.locked;
  const claim = claimFromPR(C, V); setLayout(claim.secs);
  S = { v: 3, meta: { project: J.name || '', claimNo: String(cur.no || ''), claimDate: cur.date || '', assessor: cur.assessor || '',
    retention: M.retention != null && M.retention !== '' ? +M.retention : (cur.ret != null && cur.ret !== '' ? +cur.ret : 5), wt: M.wt == null ? 0.75 : +M.wt, payapps: M.payapps == null ? '' : M.payapps },
    claim, w: normW(V.w), saved: V.saved || '' };
  PCT0 = pctMap(); DONE0 = doneMap(calc(S));
  if (!TOWERS.some(t => t.id === aptT)) aptT = TOWERS[0] ? TOWERS[0].id : '';
  SIG = HOST.sig ? HOST.sig() : '';
}
// save: the claim % follows the done-on-site % on lines that an entry here just changed (unless a claim % was typed on that line);
// claim % changes go back to the job's Progress claim; the rest (workings, notes, done %) is saved with the job
function save(){
  if (!S || !HOST) return;
  if (RO) { msg('You can look at this tab but not change it.'); return; }
  const R1 = calc(S);
  for (const x of R1.lines) { const id = x.line._id; if (!id || x.line.pctSet || x.done == null || DONE0[id] === x.done) continue;
    const target = Math.max(Math.round(x.prevPct * 100) / 100, x.done); if (Math.abs(target - num(x.line.pct)) >= 0.005) x.line.pct = target; }
  const ch = []; for (const l of allLines()) if (l._id && Math.abs(num(l.pct) - (PCT0[l._id] == null ? 0 : PCT0[l._id])) >= 0.0001) ch.push([l._id, Math.round(num(l.pct) * 100) / 100]);
  let sent = 0;
  if (ch.length) { if (LOCKED) { for (const l of allLines()) if (l._id && PCT0[l._id] != null) l.pct = PCT0[l._id]; msg('This claim is submitted, so its % can’t change. Amend it in Cash flow first.'); }
    else { const r = HOST.setPct(ch); sent = r === false ? 0 : (+r || ch.length); } }
  const notes = {}, act = {}, set = {};
  for (const l of allLines()) { if (!l._id) continue; if (l.note) notes[l._id] = l.note; if (l.act !== '' && l.act != null) act[l._id] = l.act; if (l.pctSet) set[l._id] = true; }
  S.saved = new Date().toISOString();
  HOST.saveView({ meta: { retention: S.meta.retention, wt: S.meta.wt, payapps: S.meta.payapps == null ? '' : S.meta.payapps }, w: S.w, notes, act, pctSet: set, saved: S.saved });
  PCT0 = pctMap(); DONE0 = doneMap(calc(S)); SIG = HOST.sig ? HOST.sig() : SIG;
  if (!(ch.length && LOCKED)) $('saved').textContent = 'Saved with the job ' + new Date().toLocaleTimeString('en-AU', {hour:'numeric', minute:'2-digit'}) + (sent ? ` · ${sent} claim % updated in the Progress claim` : '') + '.';
}
// someone else changed the claim (or the Progress claim tab did): read it again, but not under someone typing here
const busy = () => { const a = document.activeElement; return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'file'; };
function refresh(){ if (!HOST) return; const sig = HOST.sig ? HOST.sig() : ''; if (sig && sig === SIG) return; load(); render(); }
if (HOST && HOST.subscribe) HOST.subscribe(() => { if (busy()) { PENDING = true; return; } refresh(); });
document.addEventListener('focusout', () => setTimeout(() => { if (PENDING && !busy()) { PENDING = false; refresh(); } }, 60));""")
# fields: read-only for view-only access, and the claim % can't change on a submitted claim
rep("""  return `<input class="f inp ${cls}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal"' : ''} data-p="${esc(p)}" data-t="${t}" value="${esc(v)}" ${t === 'date' ? 'placeholder="date or Yes"' : ''} ${extra}>`;""",
    """  const dis = RO || (LOCKED && /^claim\\.(secs\\.\\d+\\.lines|av)\\.\\d+\\.pct$/.test(p));
  return `<input class="f inp ${cls}" type="${type}" ${type === 'number' ? 'step="any" inputmode="decimal"' : ''} data-p="${esc(p)}" data-t="${t}" value="${esc(v)}" ${t === 'date' ? 'placeholder="date or Yes"' : ''} ${dis ? 'disabled' : ''} ${extra}>`;""")
rep("""const ck = (p, label = '') => `<input type="checkbox" class="ck" data-p="${esc(p)}" data-t="bool" ${getP(p) ? 'checked' : ''} aria-label="${esc(label)}">`;""",
    """const ck = (p, label = '') => `<input type="checkbox" class="ck" data-p="${esc(p)}" data-t="bool" ${getP(p) ? 'checked' : ''} ${RO ? 'disabled' : ''} aria-label="${esc(label)}">`;""")

# ---------------- the drawing ----------------
cut('let FIG = null;\nconst ro = new ResizeObserver(() => draw());', "const OTHER = () => [['LF|TEMP'", DRAW + "\nconst OTHER_UNUSED = () => [['LF|TEMP'", keep_end=False)
rep("const OTHER_UNUSED = () => [['LF|TEMP','Temps – lower floors'],['A|TEMP','Temps – Building A'],['B|TEMP','Temps – Building B'],['C|TEMP','Temps – Building C'],['A|EMS','EMS / metering A'],['B|EMS','EMS / metering B'],['C|EMS','EMS / metering C'],['LF|TRAY','Cable trays – lower floors'],['|GEN','Design & preliminaries'],['|ADD','Additional items']].filter(([k]) => R.levels[k]);\n", '')
# the overview: the drawing where the job has buildings or levels, and the areas not on it as tiles
rep("""${figHtml()}<p class="note noprint">Click any level to open it in Site View.</p></div>""",
    """${hasPicture() ? figHtml() + '<p class="note noprint">Click any level to open it in Site View.</p>' + (OTHER().length ? '<h3 style="margin-top:14px;font-size:15px">Not on the drawing</h3>' + tiles() : '') : '<h3>By area</h3><p class="note" style="margin-top:0">This job’s claim isn’t set out by building and level, so there’s no drawing: each part of the claim is shown here.</p>' + tiles()}</div>""")
rep("""  <div class="box figbox" style="margin-bottom:18px"><h3>Where this claim is on site</h3>${figHtml()}</div>""",
    """  ${hasPicture() ? `<div class="box figbox" style="margin-bottom:18px"><h3>Where this claim is on site</h3>${figHtml()}</div>` : ''}""")
# areas: this job's buildings
rep("const SV_GROUPS = [['all','Everything'],['GEN','General & PM'],['LF','Lower floors'],['A','Building A'],['B','Building B'],['C','Building C']];",
    "const AREAS = () => [['GEN','General & other'], ...(S.claim.secs.some(s => parseSec(s.name).bld === 'LF') ? [['LF','Lower floors']] : []), ...TOWERS.map(t => [t.id, 'Building ' + t.id])];\nconst SV_GROUPS = () => [['all','Everything'], ...AREAS()];")
rep("${SV_GROUPS.map(([k, n])", "${SV_GROUPS().map(([k, n])")
rep("""${[['GEN','General & additional'],['LF','Lower floors'],['A','Building A'],['B','Building B'],['C','Building C']].map(([k, n]) => `<option value="${k}" ${schB === k ? 'selected' : ''}>${n}</option>`).join('')}""",
    """${AREAS().map(([k, n]) => `<option value="${k}" ${schB === k ? 'selected' : ''}>${n}</option>`).join('')}""")
rep("function levelOrder(){ const keys = []; for (const t of TOWERS) { if (R.levels[t.id + '|LG']) keys.push(t.id + '|LG'); if (R.levels[t.id + '|UG']) keys.push(t.id + '|UG'); for (let k = 1; k <= t.levels; k++) if (R.levels[t.id + '|L' + k]) keys.push(t.id + '|L' + k); } for (const lv of BASE) if (R.levels['LF|' + lv]) keys.push('LF|' + lv); return [...keys, ...OTHER().map(o => o[0])]; }",
    "function levelOrder(){ const keys = []; for (const t of TOWERS) { if (t.block) { keys.push(t.id + '|*'); continue; } for (const lv of ['LG', 'GF', 'UG']) if (R.levels[t.id + '|' + lv]) keys.push(t.id + '|' + lv); for (let k = t.min; k <= t.levels; k++) if (R.levels[t.id + '|L' + k]) keys.push(t.id + '|L' + k); } for (const k of PODIUM) if (R.levels['LF|L' + k]) keys.push('LF|L' + k); for (const lv of BASE) if (R.levels['LF|' + lv]) keys.push('LF|' + lv); return [...keys, ...OTHER().map(o => o[0])]; }")
# a click on a level (or a whole building drawn as one block) opens its sections
rep("  if (r) { const [bb, ll] = r.dataset.id.split('|'); openSecFor(R.bySec.filter(s => (s.p.bld || '') === bb && s.p.lv === ll).map(s => s.si)); return; }",
    "  if (r) { const [bb, ll] = r.dataset.id.split('|'); openSecFor(R.bySec.filter(s => (s.p.bld || '') === bb && (ll === '*' || s.p.lv === ll)).map(s => s.si)); return; }")
rep("  if (act === 'sel') { if (!b.dataset.k) return; e.preventDefault(); const [bb, ll] = b.dataset.k.split('|'); openSecFor(R.bySec.filter(s => (s.p.bld || '') === bb && s.p.lv === ll).map(s => s.si)); }",
    "  if (act === 'sel') { if (!b.dataset.k) return; e.preventDefault(); const [bb, ll] = b.dataset.k.split('|'); openSecFor(R.bySec.filter(s => (s.p.bld || '') === bb && (ll === '*' || s.p.lv === ll)).map(s => s.si)); }")

# ---------------- pages: approvals and the claim's details are in the Progress claim ----------------
cut("""  <div class="box warn"><h3>Record approval of claim ${esc(S.meta.claimNo)}</h3>""", """</div></div>`;
};""", """  <div class="box warn"><h3>Approvals</h3><p class="mute" style="font-size:14px;margin-top:0">This tab works on the job’s Progress claim: claims are submitted, approved and rolled on to the next claim there, and the history above comes from it. Each claim % set here is that claim’s % there.</p>
  <button class="btn pri" data-act="goclaim">Open the Progress claim</button></div></div>`;
};""")
rep("""  const undo = st.get('pc3-undo');
  return head('Claim history', 'Each claim as submitted and approved. Record the approval here once the assessor approves this claim: the claimed amounts then become the previously approved amounts, and the next claim starts.', money2(R.histApproved), 'Approved to date') +""",
    """  return head('Claim history', 'Each claim as submitted and approved, from the job’s Progress claim.', money2(R.histApproved), 'Approved to date') +""")
cut("V.files = () => { FIG = null;", "\n};\n", """V.files = () => { FIG = null;
  const ro = (k, v) => `<label>${k}<input class="f" value="${esc(v || '')}" disabled></label>`;
  return head('Claim details & files', 'Claim details, and getting data in and out.', null) +
  `<div class="grid"><div class="box top"><h3>This claim</h3><div class="kv">${ro('Project', S.meta.project)}${ro('Claim no.', S.meta.claimNo)}${ro('Claim date', S.meta.claimDate ? dmy(S.meta.claimDate) : '')}${ro('Assessor', S.meta.assessor)}<label>Retention %${f('meta.retention', 'num')}</label></div>
  <p class="note">The project, claim number, date and assessor come from the job’s Progress claim: change them there. <button class="btn sm" data-act="goclaim">Open the Progress claim</button></p></div>
  <div class="box top"><h3>Back up</h3><p class="mute" style="margin-top:0;font-size:14px">This tab is saved with the job, for everyone on it. A backup is a copy of it (the claim as it is now, with the workings, notes and done-on-site %) for your records; opening one puts its workings, notes and done-on-site % back (the claim lines stay as they are in the Progress claim).</p><div style="display:flex;flex-wrap:wrap;gap:8px"><button class="btn pri" data-act="backup">Save backup</button>${RO ? '' : '<label class="btn" tabindex="0">Open backup<input type="file" class="fJson" accept=".json,application/json"></label>'}<button class="btn" data-act="export">Export to Excel</button></div></div>
  ${RO ? '' : `<div class="box top"><h3>Update the workings from the spreadsheet</h3><p class="mute" style="margin-top:0;font-size:14px">Reads the Progress Claim spreadsheet tabs (Temps, Deckwork, Lighting, Apartments, Switchboards…) into the spreadsheet-tab pages. The claim lines and your ticks for rough in, fit off, DBs and tests are kept.</p><label class="btn" tabindex="0">Import Progress Claim spreadsheet<input type="file" class="fWork" accept=".xlsx"></label></div>`}
  <div class="box top"><h3>The claim breakup</h3><p class="mute" style="margin-top:0;font-size:14px">The claim lines are the job’s Progress claim lines: add, change or import a Payapps breakup in the Progress claim tab and they show here.</p><button class="btn" data-act="goclaim">Open the Progress claim</button></div></div>`;
};
""")

# ---------------- render and navigation ----------------
rep("""  if (!S || !S.claim || !S.claim.secs.length) { FIG = null; $('sub').textContent = 'No claim loaded';""",
    """  if (!HOST) { FIG = null; $('sub').textContent = ''; $('view').innerHTML = '<div class="empty"><h2>Open this from a job</h2><p>The Claim viewer works on a job’s Progress claim: open it from the Claim viewer tab of a job in Project Reporting.</p></div>'; return; }
  if (!S || !S.claim || !S.claim.secs.length) { FIG = null; $('sub').textContent = (S && S.meta.project) || ''; $('view').innerHTML = `<div class="empty"><h2>No claim lines yet</h2><p>This job’s Progress claim has no lines yet. Add them, or import the Payapps breakup, in the Progress claim tab and they show here.</p><button class="btn pri" data-act="goclaim">Open the Progress claim</button></div>`; return; }
  if (false) {""")
rep("""  R = calc(S);
  if (autoClaim()) { R = calc(S); save(); }""", """  R = calc(S);
  { const L = levelOrder(); if (!sel || !L.includes(sel)) sel = L[0] || ''; }""")
rep("""  $('view').innerHTML = (V[tab] || V.overview)();""",
    """  const ban = RO ? '<div class="banner noprint">You can look at this tab but not change it.</div>' : LOCKED ? '<div class="banner noprint"><b>This claim is submitted.</b> Its claim % can’t change until it’s amended (Cash flow); workings, notes and done-on-site % can still be filled in. <button class="btn sm" data-act="goclaim">Open the Progress claim</button></div>' : '';
  $('view').innerHTML = ban + (V[tab] || V.overview)();
  if (RO) document.querySelectorAll('#view [data-p], #view .fWork, #view .fJson, #view #pmSel, #view #newUnit').forEach(el => { el.disabled = true; });""")
rep("function go(){ const h = location.hash.slice(1); tab = ALL.some(t => t[0] === h) ? h : 'overview'; render(); window.scrollTo(0, 0); }\naddEventListener('hashchange', go);",
    """// pages are switched here (links to #page don't navigate: this page is inside Project Reporting)
function nav(h){ tab = ALL.some(t => t[0] === h) ? h : 'overview'; st.set('tab', tab); render(); window.scrollTo(0, 0); }
function go(){ if (HOST) load(); if (!ALL.some(t => t[0] === tab)) tab = 'overview'; render(); }
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="#"]'); if (!a) return; e.preventDefault(); if (!a.dataset.act) nav(a.getAttribute('href').slice(1)); }, true);""")
rep("  else if (act === 'onlyflags') { schOnly = 'flags'; schQ = ''; schB = 'all'; if (tab === 'schedule') { e.preventDefault(); render(); } }",
    "  else if (act === 'onlyflags') { schOnly = 'flags'; schQ = ''; schB = 'all'; nav('schedule'); }\n  else if (act === 'goclaim') { if (HOST && HOST.go) HOST.go('claim'); }")
rep("if (tab !== 'report') { location.hash = 'report';", "if (tab !== 'report') { nav('report');")
rep("  if (tab !== 'site') { location.hash = 'site'; setTimeout(goScroll, 80); } else { render(); goScroll(); }",
    "  if (tab !== 'site') { nav('site'); setTimeout(goScroll, 80); } else { render(); goScroll(); }")
rep("  else if (act === 'approve') approve();\n  else if (act === 'undo') { const u = st.get('pc3-undo'); if (u) { S = u.state; localStorage.removeItem('pc3-undo'); save(); msg('Approval undone.'); render(); } }\n", "")
# view-only: nothing that changes the job runs
rep("document.addEventListener('change', e => {\n  const el = e.target;", "document.addEventListener('change', e => {\n  const el = e.target;\n  if (RO && !(el.id === 'schB' || el.id === 'tradeSel' || el.id === 'internal')) { if (el.dataset && el.dataset.p) { render(); msg('You can look at this tab but not change it.'); } return; }")
rep("  const act = b.dataset.act;\n", "  const act = b.dataset.act;\n  if (RO && /^(usework|secdone|tickall|add|del|pmcur|pmadd|aptadd|deckdone)$/.test(act)) { msg('You can look at this tab but not change it.'); return; }\n")
# the claim breakup import is in the Progress claim tab now; a backup puts back this tab's own part only
rep("if (el.classList.contains('fClaim')) return importClaim(fl);", "if (el.classList.contains('fClaim')) { msg('Import the Payapps breakup in the Progress claim tab.'); return; }")
cut("async function openBackup(file){", "\n}\nlet pending", """async function openBackup(file){
  try { const x = JSON.parse(await file.text()); if (!x || !x.claim || !Array.isArray(x.claim.secs) || !x.w) throw 0;
    if (!confirmOnce('open')) return;
    S.w = normW(x.w);
    if (x.meta) { if (x.meta.retention != null) S.meta.retention = x.meta.retention; if (x.meta.wt != null) S.meta.wt = x.meta.wt; }
    const by = {}; for (const s of x.claim.secs || []) for (const l of s.lines || []) by[l._id || (s.name + '|' + l.id)] = l;
    let n = 0; S.claim.secs.forEach(s => s.lines.forEach(l => { const o = by[l._id] || by[s.name + '|' + l.id]; if (!o) return; if (o.note) l.note = o.note; if (o.act !== '' && o.act != null) l.act = o.act; n++; }));
    save(); msg('Opened ' + file.name + ': workings' + (n ? ', notes and done-on-site % for ' + n + ' lines' : '') + ' put back.'); render(); } catch (e) { msg('That is not a backup from the Claim viewer.'); }
}
let pending""", keep_end=False)
rep("let pending\n = '';", "let pending = '';") if "let pending\n = '';" in s else None
rep("function confirmOnce(k){ if (pending === k) { pending = ''; return true; } pending = k; msg('This replaces what is in the app now. Choose the file again to confirm, or Save backup first.'); return false; }",
    "function confirmOnce(k){ if (pending === k) { pending = ''; return true; } pending = k; msg('This replaces this tab’s workings, notes and done-on-site %. Choose the file again to confirm, or Save backup first.'); return false; }")
rep("    w.corridors = old.corridors || w.corridors; S.w = w; save();", "    w.corridors = old.corridors || w.corridors; S.w = normW(w); save();")
# apartments: only buildings this job has
rep("""<button class="btn sm" data-act="aptadd">Add unit to Building ${aptT}</button>""", """<button class="btn sm" data-act="aptadd" ${aptT ? '' : 'disabled'}>Add unit${aptT ? ' to Building ' + aptT : ''}</button>""")
rep("\ngo();\n}\n</script>", "\n// a handle on the viewer for checking it (tests)\nwindow.__pcv = { get S(){ return S; }, get R(){ return R; }, nav, render, refresh };\ngo();\n}\n</script>")
rep("  setP(el.dataset.p, v); save(); setTimeout(render, 0);\n});", "  { const m = String(el.dataset.p).match(/^w\\.(design|deck)\\./); if (m) { S.w.on = S.w.on || {}; S.w.on[m[1]] = true; } }\n  setP(el.dataset.p, v); save(); setTimeout(render, 0);\n});")

# pending variations: listed in the schedule (their claim % goes back like the others), and a check that the totals agree with the Progress claim
rep("const allLines = () => [...S.claim.secs.flatMap(s => s.lines), ...S.claim.av];", "const allLines = () => [...S.claim.secs.flatMap(s => s.lines), ...S.claim.av, ...(S.claim.pv || [])];")
rep("  const dis = RO || (LOCKED && /^claim\\.(secs\\.\\d+\\.lines|av)\\.\\d+\\.pct$/.test(p));", "  const dis = RO || (LOCKED && /^claim\\.(secs\\.\\d+\\.lines|av|pv)\\.\\d+\\.pct$/.test(p));")
rep("  if (/^claim\\.(secs\\.\\d+\\.lines|av)\\.\\d+\\.pct$/.test(el.dataset.p)) { v = Math.round(v * 100) / 100; if (v < 0) v = 0; }", "  if (/^claim\\.(secs\\.\\d+\\.lines|av|pv)\\.\\d+\\.pct$/.test(el.dataset.p)) { v = Math.round(v * 100) / 100; if (v < 0) v = 0; }")
rep("""  ${av ? `<tr class="grp"><td colspan="7">Approved variations</td></tr>${av}` : ''}""",
    """  ${av ? `<tr class="grp"><td colspan="7">Approved variations</td></tr>${av}` : ''}
  ${R.pv.length ? `<tr class="grp"><td colspan="7">Pending variations <span class="mute" style="font-weight:400">(not in the revised contract; what's claimed on them counts in this claim)</span></td></tr>${R.pv.map((x, i) => `<tr><td class="mute" style="font-size:12px">${esc(x.line.id)}</td><td>${esc(x.line.desc)}</td><td class="num">${money2(x.line.sum)}</td><td class="num">${money2(x.prev)}</td><td></td><td>${f(`claim.pv.${i}.pct`, 'num', 'w6')}</td><td class="num">${money2(x.this)}</td></tr>`).join('')}` : ''}""")
rep("""  <tr class="tot"><td></td><td>Total this claim (ex GST)</td><td class="num">${money2(R.revised)}</td>""",
    """  <tr class="tot"><td></td><td>Total this claim (ex GST)</td><td class="num">${money2(R.revised + R.pending)}</td>""")
rep("""  <div class="row"><span>Previously approved lines add up to PC1–${esc(lastPc())} approved</span>""",
    """  ${prCheck()}
  <div class="row"><span>Previously approved lines add up to PC1–${esc(lastPc())} approved</span>""")
rep("function histBars(){", """// the viewer's totals against the Progress claim's own (claimed to date, previously approved, this claim, contract and variations)
function prCheck(){
  const T = S.prTot; if (!T) return '';
  const X = R.raw, rows = [['Contract works', X.contract, T.c], ['Variations', X.variations, T.v], ['Claimed to date', X.claimed, T.claimed], ['Previously approved', X.prev, T.prev], ['This claim', X.this, T.this]];
  const off = rows.filter(([, a, b]) => Math.abs(a - b) >= 0.005 || money2(a) !== money2(b));
  return `<div class="row"><span>Same as the Progress claim: contract, variations, claimed to date, previously approved and this claim (${money2(T.this)})</span>${off.length ? `<span class="pill bad" title="${esc(off.map(([n, a, b]) => n + ': here ' + money2(a) + ', Progress claim ' + money2(b)).join(' · '))}">Differs: ${esc(off.map(o => o[0].toLowerCase()).join(', '))}</span>` : '<span class="pill ok">Matches</span>'}</div>`;
}
function histBars(){""")
rep("  PCT0 = pctMap(); DONE0 = doneMap(calc(S));\n  if (!TOWERS.some(t => t.id === aptT))", "  S.prTot = C.tot || null;\n  PCT0 = pctMap(); DONE0 = doneMap(calc(S));\n  if (!TOWERS.some(t => t.id === aptT))")
rep("  PCT0 = pctMap(); DONE0 = doneMap(calc(S)); SIG = HOST.sig ? HOST.sig() : SIG;", "  PCT0 = pctMap(); DONE0 = doneMap(calc(S)); SIG = HOST.sig ? HOST.sig() : SIG; if (HOST.totals) S.prTot = HOST.totals();")
# ---- the claim's own breakup: its headings, numbers and order (not "Payapps sections" or "Lower floors") ----
rep("    R.bySec.push({ si, name: sec.name, p, ...T });", "    R.bySec.push({ si, name: sec.name, label: sec.label || sec.name, grp: sec.grp || '', p, ...T });")
rep("      const x = { si, li, sec: p, secName: sec.name,", "      const x = { si, li, sec: p, secName: sec.label || sec.name,")
rep("const AREAS = () => [['GEN','General & other'],",
    "const GRPS = () => [...new Set(S.claim.secs.map(s => s.grp || ''))].filter(Boolean);\n"
    "const grpOf = si => { const G = GRPS(), s = S.claim.secs[si] || {}; return G.length ? 'g' + G.indexOf(s.grp || '') : secGroup(R.bySec[si] ? R.bySec[si].p : parseSec(s.name || '')); };\n"
    "const AREAS = () => GRPS().length ? [...GRPS().map((g, i) => ['g' + i, g]), ...(S.claim.secs.some(s => !s.grp) ? [['g-1', 'Other']] : [])] : [['GEN','General & other'],")
rep("const show = s => (svB === 'all' || secGroup(s.p) === svB) &&", "const show = s => (svB === 'all' || grpOf(s.si) === svB) &&")
rep("R.bySec.filter(s => svB === 'all' || secGroup(s.p) === svB).forEach(s => openSec.add(s.si));", "R.bySec.filter(s => svB === 'all' || grpOf(s.si) === svB).forEach(s => openSec.add(s.si));")
rep("const show = x => (schB === 'all' || (x.sec.bld || 'GEN') === schB) &&", "const show = x => (schB === 'all' || grpOf(x.si) === schB) &&")
# Site View: the claim's headings, with its top headings over them
rep("  ${vis.map(s => { const open = openSec.has(s.si); return `<div class=\"box ${open ? 'top' : ''}\" id=\"sec-${s.si}\"",
    "  ${vis.map((s, vi) => { const open = openSec.has(s.si); return (s.grp && (vi === 0 || vis[vi - 1].grp !== s.grp) ? `<h3 class=\"grph\">${esc(s.grp)}</h3>` : '') + `<div class=\"box ${open ? 'top' : ''}\" id=\"sec-${s.si}\"")
rep("<span class=\"tw\">${open ? '▾' : '▸'}</span><span class=\"nm\">${esc(s.name)}", "<span class=\"tw\">${open ? '▾' : '▸'}</span><span class=\"nm\">${esc(s.label)}")
# Claim schedule: same
rep("  for (const x of vis) { if (x.si !== cur) { cur = x.si; const s = R.bySec[x.si]; h += `<tr class=\"grp\"><td colspan=\"2\"><a href=\"#site\" data-act=\"opensec\" data-si=\"${s.si}\" style=\"color:inherit\">${esc(s.name)}</a>",
    "  let curG = null;\n  for (const x of vis) { if (x.si !== cur) { cur = x.si; const s = R.bySec[x.si]; if (s.grp && s.grp !== curG) h += `<tr class=\"grp1\"><td colspan=\"7\">${esc(s.grp)}</td></tr>`; curG = s.grp; h += `<tr class=\"grp\"><td colspan=\"2\"><a href=\"#site\" data-act=\"opensec\" data-si=\"${s.si}\" style=\"color:inherit\">${esc(s.label)}</a>")
# Overview: this claim by section, under its top headings
rep("<h3>This claim by Payapps section</h3>${movedSecs.length ? movedSecs.map(s => `<a class=\"row\"",
    "<h3>This claim by section</h3>${movedSecs.length ? movedSecs.map((s, vi) => (s.grp && (vi === 0 || movedSecs[vi - 1].grp !== s.grp) ? `<div class=\"row grp1\">${esc(s.grp)}</div>` : '') + `<a class=\"row\"")
rep("style=\"color:inherit;text-decoration:none\"><span>${esc(s.name)}</span><b class=\"num\">${money2(s.this)}</b></a>`).join('')", "style=\"color:inherit;text-decoration:none\"><span>${esc(s.label)}</span><b class=\"num\">${money2(s.this)}</b></a>`).join('')")
rep("  const secT = si => esc(S.claim.secs[si].name);", "  const secT = si => esc([S.claim.secs[si].grp, S.claim.secs[si].label || S.claim.secs[si].name].filter(Boolean).join(' › '));")
# words: the Progress claim, not Payapps
rep("section by section in Payapps order.", "section by section in the same order as the Progress claim.")
rep("Claim % follows Done on site % and goes into Payapps.", "Claim % follows Done on site % and goes into the Progress claim.")
rep("Every line of the claim breakup, as in Payapps.", "Every line of the Progress claim, under its own headings and numbers.")
rep("Claim % is what goes into Payapps.", "Claim % is what goes into the Progress claim.")
rep("<th class=\"num\">Claim % (Payapps)</th>", "<th class=\"num\">Claim %</th>", 2)
# the drawing and the tiles: the claim's names for the buildings and the lower floors
rep("${BASE.length ? `<span>Below the line: lower floors ${esc(", "${BASE.length ? `<span>Below the line: ${esc(LFNAME || 'lower floors')} ${esc(")
rep("${PODIUM.length ? `<span>Full width: shared levels ${esc(", "${PODIUM.length ? `<span>Full width: ${esc(LFNAME || 'shared levels')} ${esc(")
rep("return [k, b === 'LF' ? nm + ' – lower floors' : b ? nm + ' – Building ' + b : nm, L]; });", "return [k, b === 'LF' ? nm + ' – ' + (LFNAME || 'lower floors') : b ? nm + ' – ' + (BNAME[b] || 'Building ' + b) : nm, L]; });")
rep("const lvLabel = (b, lv) => b === 'LF' ? 'Lower floors · ' + lvName(lv) : b ? `Building ${b} · ${lvName(lv)}` : lvName(lv);", "const lvLabel = (b, lv) => b === 'LF' ? (LFNAME || 'Lower floors') + ' · ' + lvName(lv) : b ? `${BNAME[b] || 'Building ' + b} · ${lvName(lv)}` : lvName(lv);")
rep("tr.grp td{font-weight:600;background:var(--zone);color:var(--cob)}", "tr.grp td{font-weight:600;background:var(--zone);color:var(--cob)}tr.grp1 td{font-weight:700;background:var(--cob);color:#fff;font-size:14px}h3.grph{margin:18px 2px 8px;font-size:16px;color:var(--cob)}.row.grp1{font-weight:700;color:var(--cob);border-bottom:0;padding-top:10px}")
rep("const picLabel = () => TOWERS.length ? TOWERS.map(t => 'Building ' + t.id).join(', ') + (PODIUM.length || BASE.length ? ' and the lower floors' : '') : 'The lower floors';", "const picLabel = () => TOWERS.length ? TOWERS.map(t => BNAME[t.id] || 'Building ' + t.id).join(', ') + (PODIUM.length || BASE.length ? ' and ' + (LFNAME || 'the lower floors') : '') : (LFNAME || 'The lower floors');")
# a cent or two between the lines and the claim history is rounding in the history, not a missing amount
rep("${Math.abs(chk) < 0.01 ? '<span class=\"pill ok\">Matches</span>' : `<span class=\"pill bad\">Out by ${money2(chk)}</span>`}", "${Math.abs(chk) < 0.005 ? '<span class=\"pill ok\">Matches</span>' : Math.abs(chk) < 0.05 ? `<span class=\"pill ok\" title=\"The lines come to ${money2(R.prev)}; the claim history ${money2(R.histApproved)}\">Matches (${money2(Math.abs(chk))} rounding)</span>` : `<span class=\"pill bad\">Out by ${money2(chk)}</span>`}")
# ---- the Overview as the hub: done % linked to the Progress tab / Subcontractors, the claim breakup, the menu ending at Claim report ----
rep("let S = null, R = null, PCT0 = {}, DONE0 = {}, RO = false, LOCKED = false, SIG = '', PENDING = false;",
    "let S = null, R = null, PCT0 = {}, DONE0 = {}, RO = false, LOCKED = false, SIG = '', PENDING = false, PROG = {}, bdOpen = new Set(st.get('pc3-bd') || []), linkEdit = '';")
# the menu: the claim pages only (the spreadsheet tabs and the files page are gone)
s = re.sub(r"const PAGES = \[\['Claim',\[\['overview','Overview'\],\['site','Site View'\],\['schedule','Claim schedule'\],\['history','Claim history'\],\['report','Claim report'\]\]\],\n  \['Spreadsheet tabs',.*?\n  \['Files',\[\['files','Claim details & files'\]\]\]\];",
    "const PAGES = [['Claim',[['overview','Overview'],['site','Site View'],['schedule','Claim schedule'],['history','Claim history'],['report','Claim report']]]];", s, count=1, flags=re.S)
assert "['Spreadsheet tabs'" not in s
# read the links with the claim
rep("  S.prTot = C.tot || null;\n  PCT0 = pctMap(); DONE0 = doneMap(calc(S));",
    "  S.prTot = C.tot || null; S.links = V.links && typeof V.links === 'object' ? V.links : {};\n  PROG = window.__PROG = HOST.progress ? (HOST.progress() || {}) : {};\n  PCT0 = pctMap(); DONE0 = doneMap(calc(S));")
# done on site: from the linked line (Progress tab or Subcontractors), otherwise as typed against the line
rep("      const wk = work(p, l); let flag = '';", "      const wk = null; let flag = ''; const PG = (typeof window !== 'undefined' && window.__PROG) || {}; const lk = l._id && PG[l._id] && PG[l._id].k !== 'none' && PG[l._id].done != null ? PG[l._id] : null;")
rep("      const done = wk ? wk.pctR : (l.act !== '' && l.act != null && isFinite(+l.act) ? Math.round(+l.act * 100) / 100 : null);",
    "      const done = lk ? Math.round(lk.done * 100) / 100 : (l.act !== '' && l.act != null && isFinite(+l.act) ? Math.round(+l.act * 100) / 100 : null);")
rep("line: l, trade: tradeOf(l.desc), sum: num(l.sum), claimed, prev, this: th,", "line: l, link: lk, trade: tradeOf(l.desc), sum: num(l.sum), claimed, prev, this: th,")
# a linked line's claim % doesn't follow its done % by itself
rep("for (const x of R1.lines) { const id = x.line._id; if (!id || x.line.pctSet || x.done == null || DONE0[id] === x.done) continue;",
    "for (const x of R1.lines) { const id = x.line._id; if (!id || x.link || x.line.pctSet || x.done == null || DONE0[id] === x.done) continue;")
rep("HOST.saveView({ meta: { retention: S.meta.retention, wt: S.meta.wt, payapps: S.meta.payapps == null ? '' : S.meta.payapps }, w: S.w, notes, act, pctSet: set, saved: S.saved });",
    "HOST.saveView({ meta: { retention: S.meta.retention, wt: S.meta.wt, payapps: S.meta.payapps == null ? '' : S.meta.payapps }, w: S.w, notes, act, pctSet: set, links: S.links || {}, saved: S.saved });\n  PROG = window.__PROG = HOST.progress ? (HOST.progress() || {}) : PROG;")
# Site View / schedule: a linked line shows where its done % comes from
rep("  if (x.work) h += `<div class=\"wk ${x.flag === 'over' ? 'diff' : ''}\" title=\"${esc(x.work.how)}\">Done on site <b>${pcn(x.work.pctR)}</b><a href=\"#${x.work.src === 'site' ? 'site-est' : x.work.src}\" class=\"mute\" style=\"font-size:11px\">${esc(x.work.how)}</a></div>`;",
    "  if (x.link) h += `<div class=\"wk ${x.flag === 'over' ? 'diff' : ''}\">Done on site <b>${pcn(x.done)}</b> ${srcChip(x)}</div>`;")
rep("  if (x.work) return `<td class=\"num\" style=\"width:6.5em\" title=\"${esc(x.work.how)}\"><b>${pcn(x.work.pctR)}</b><div class=\"meta\">from tabs</div></td>`;",
    "  if (x.link) return `<td class=\"num\" style=\"width:6.5em\" title=\"${esc((x.link.k === 'sub' ? 'Subcontractors › ' : 'Progress › ') + x.link.label)}\"><b>${pcn(x.done)}</b><div class=\"meta\"><a href=\"#\" data-act=\"golink\" data-id=\"${esc(x.line._id)}\">${x.link.k === 'sub' ? 'Subcontractors' : 'Progress tab'} ↗</a></div></td>`;")
# Overview: the three linked tabs, and the claim breakup under the picture
rep("money2(R.this), 'This claim') + claimFigs() +", "money2(R.this), 'This claim') + claimFigs() + connCards() +")
rep("  <div class=\"box top\"><h3>Claims so far</h3>${histBars()}</div></div></div>`;\n};", "  <div class=\"box top\"><h3>Claims so far</h3>${histBars()}</div></div></div>${bdBox()}`;\n};")
s = re.sub(r"\n  <div class=\"row\"><span>Unit counts match the claim lines</span>[^\n]*", "", s, count=1)
assert 'Unit counts match the claim lines' not in s.split('V.overview = () => {')[1].split('\n};')[0]
rep("// the viewer's totals against the Progress claim's own", r'''// where a linked line's done % comes from: click to open it there
const srcChip = x => { const k = x.link; if (!k) return ''; return `<a href="#" class="src ${k.k === 'sub' ? 'sub' : 'prog'}" data-act="golink" data-id="${esc(x.line._id)}" title="Open it ${k.k === 'sub' ? 'in Subcontractors' : 'in the Progress tab'}">${k.k === 'sub' ? 'Subcontractors' : 'Progress'} › ${esc(k.label)}${k.note ? ' · ' + esc(k.note) : ''}${k.k === 'sub' && k.units ? ' · ' + k.full + ' of ' + k.units + ' done' : ''}${k.manual ? ' · chosen' : ''} ↗</a>`; };
// the three tabs this one reads: the Progress claim, the Progress tab and Subcontractors
function connCards(){
  const L = R.lines.filter(x => x.si < S.claim.secs.length), nP = L.filter(x => x.link && x.link.k === 'task').length, nS = L.filter(x => x.link && x.link.k === 'sub').length;
  const tr = [...new Set(L.filter(x => x.link && x.link.k === 'sub').map(x => x.link.label.split(' › ')[0]))];
  const card = (v, t, a, b) => `<a href="#" class="cc" data-act="gotab" data-v="${v}"><b>${t}</b><span>${a}</span><span class="mute">${b}</span></a>`;
  return `<div class="conn noprint">${card('claim', 'Progress claim', `${L.length} line${L.length === 1 ? '' : 's'} · claim ${esc(S.meta.claimNo || '')}`, 'Claimed % and amounts · open ↗')}${card('progress', 'Progress tab', `${nP} claim line${nP === 1 ? '' : 's'} get their done % from it`, 'Update % complete there; it shows here · open ↗')}${card('subcontractors', 'Subcontractors', `${nS} claim line${nS === 1 ? '' : 's'}${tr.length ? ' from ' + tr.length + ' trade' + (tr.length === 1 ? '' : 's') : ''}`, (tr.length ? esc(tr.join(', ')) + ' · ' : '') + 'open ↗')}</div>`;
}
// progress by the claim breakup: the Progress claim's headings, numbers and order; claimed % against done %, and where done % comes from
function bdBox(){
  const lines = R.lines.filter(x => x.si < S.claim.secs.length); if (!lines.length) return '';
  const agg = L => { const sum = L.reduce((a, x) => a + x.sum, 0), cl = L.reduce((a, x) => a + x.claimed, 0); const D = L.filter(x => x.done != null); const sd = D.reduce((a, x) => a + x.sum, 0);
    return { sum, pct: sum ? cl / sum * 100 : 0, done: sd ? D.reduce((a, x) => a + x.sum * x.done, 0) / sd : null, pctD: sd ? D.reduce((a, x) => a + x.sum * x.pct, 0) / sd : 0, n: L.length, nl: L.filter(x => x.link).length }; };
  const flg = t => t.done == null ? ['Not linked', 'na'] : Math.abs(t.pctD - t.done) <= 5 ? ['In step', 'ok'] : t.pctD > t.done ? ['Claimed ahead ' + Math.round(t.pctD - t.done) + '%', 'warn'] : ['Can claim ' + Math.round(t.done - t.pctD) + '% more', 'more'];
  const pc1 = v => v == null ? '–' : (Math.round(v * 10) / 10).toFixed(1) + '%';
  const bars = t => `<span class="bdb"><i style="width:${Math.min(t.pct, 100)}%"></i></span><span class="bdb d"><i style="width:${Math.min(t.done || 0, 100)}%"></i></span>`;
  const row = (cls, a, b, t, act, extra) => { const [f, fc] = flg(t); return `<div class="bdr ${cls}" ${act || ''}><span class="it">${a}</span><span class="ds">${b}</span><span class="n">${money2(t.sum)}</span><span class="n">${pc1(t.pct)}</span><span class="n">${pc1(t.done)}</span><span class="bars">${bars(t)}</span><span class="fl ${fc}">${f}</span>${extra || ''}</div>`; };
  const G = []; for (const s of R.bySec) { if (s.si >= S.claim.secs.length) continue; const g = s.grp || s.label; let gg = G.find(z => z.g === g); if (!gg) G.push(gg = { g, secs: [] }); gg.secs.push(s); }
  const lineRowBd = x => { const id = x.line._id; const ed = linkEdit === id;
    const src = x.link ? srcChip(x) : x.done != null ? `<span class="src man">Done on site, typed in Site View</span>` : `<span class="src none">Not linked</span>`;
    const tools = RO ? '' : ed ? linkPicker(x) : `<button class="btn sm ghost" data-act="linkedit" data-id="${esc(id)}">${x.link ? 'Change link' : 'Link…'}</button>`;
    return row('ln', esc(x.line.id || ''), esc(x.line.desc || ''), { sum: x.sum, pct: x.pct, done: x.done, pctD: x.pct }, '', `<span class="srcw">${src} ${tools}</span>`); };
  const one = G.length === 1 && !R.bySec.some(s => s.grp);
  const body = G.map(gg => { const L = lines.filter(x => gg.secs.some(s => s.si === x.si)); const t = agg(L); const o = one || bdOpen.has(gg.g);
    const head = one ? '' : row('h1', o ? '▾' : '▸', esc(gg.g) + ` <span class="cnt">${t.nl} of ${t.n} line${t.n === 1 ? '' : 's'} linked</span>`, t, `data-act="bdtog" data-g="${esc(gg.g)}" role="button" tabindex="0" aria-expanded="${o}"`);
    return head + (o ? gg.secs.map(s => { const LS = lines.filter(x => x.si === s.si); return (gg.secs.length > 1 || s.grp ? row('h2', '', esc(s.label), agg(LS)) : '') + LS.map(lineRowBd).join(''); }).join('') : ''); }).join('');
  return `<div class="box top bd" id="bd" style="grid-column:1/-1;margin-top:18px"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap"><h3 style="margin:0">Progress by claim breakup</h3>${one ? '' : `<span class="noprint"><button class="btn sm" data-act="bdall" data-v="1">Open all</button> <button class="btn sm" data-act="bdall" data-v="0">Close all</button></span>`}</div>
  <p class="note">The Progress claim’s own headings, numbers and order. <b>Claimed %</b> comes from the Progress claim; <b>done %</b> from the line it’s linked to in the Progress tab or in Subcontractors (or as typed in Site View). Click a link to open that line.</p>
  <div class="bdr hd"><span class="it">Item</span><span class="ds">Description</span><span class="n">Contract</span><span class="n">Claimed %</span><span class="n">Done %</span><span class="bars">Claimed · done</span><span class="fl">Check</span></div>
  ${body}${row('tot', '', 'Contract works', agg(lines))}</div>`;
}
// choose what a claim line's done % comes from
function linkPicker(x){
  const G = HOST.linkOptions ? (HOST.linkOptions() || []) : []; const cur = JSON.stringify((S.links || {})[x.line._id] || null);
  const opt = (v, l) => { const j = JSON.stringify(v); return `<option value="${esc(j)}" ${j === cur ? 'selected' : ''}>${esc(l)}</option>`; };
  return `<span class="lp"><select class="f" data-act="linkset" data-id="${esc(x.line._id)}" aria-label="Where this line's done % comes from">${opt(null, 'Automatic' + (x.link && !x.link.manual ? ' (' + (x.link.k === 'sub' ? 'Subcontractors' : 'Progress') + ' › ' + x.link.label + ')' : ''))}${opt({ k: 'none' }, 'No link: type done on site in Site View')}${G.map(g => `<optgroup label="${esc(g.group)}">${g.opts.map(o => opt(o.v, o.l)).join('')}</optgroup>`).join('')}</select> <button class="btn sm ghost" data-act="linkcancel">Done</button></span>`;
}
// the viewer's totals against the Progress claim's own''')
# clicks: headings open and close, links go to the line, the cards to their tab, the link picker
rep("  else if (act === 'goclaim') { if (HOST && HOST.go) HOST.go('claim'); }",
    """  else if (act === 'goclaim') { if (HOST && HOST.go) HOST.go('claim'); }
  else if (act === 'bdtog') { const g = b.dataset.g; if (bdOpen.has(g)) bdOpen.delete(g); else bdOpen.add(g); st.set('pc3-bd', [...bdOpen]); render(); }
  else if (act === 'bdall') { bdOpen = new Set(b.dataset.v === '1' ? R.bySec.map(s => s.grp || s.label) : []); st.set('pc3-bd', [...bdOpen]); render(); }
  else if (act === 'golink') { e.preventDefault(); const k = PROG[b.dataset.id]; if (k && k.go && HOST && HOST.go) HOST.go(k.go.v, k.go); }
  else if (act === 'gotab') { e.preventDefault(); if (HOST && HOST.go) HOST.go(b.dataset.v); }
  else if (act === 'linkedit') { if (RO) { msg('You can look at this tab but not change it.'); return; } linkEdit = b.dataset.id; render(); const s0 = document.querySelector('select[data-act=linkset]'); if (s0) s0.focus(); }
  else if (act === 'linkcancel') { linkEdit = ''; render(); }""")
rep("  if (el.id === 'schB') { schB = el.value; render(); return; }",
    "  if (el.dataset && el.dataset.act === 'linkset') { const id = el.dataset.id, v = el.value ? JSON.parse(el.value) : null; S.links = S.links || {}; if (v) S.links[id] = v; else delete S.links[id]; save(); render(); return; }\n  if (el.id === 'schB') { schB = el.value; render(); return; }")
# looks
rep("tr.grp td{font-weight:600;background:var(--zone);color:var(--cob)}",
    "tr.grp td{font-weight:600;background:var(--zone);color:var(--cob)}.conn{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:0 0 18px}.cc{border:1px solid var(--line);border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:2px;color:inherit;text-decoration:none;background:#fff}.cc:hover{border-color:var(--cob)}.cc b{font-size:15px;color:var(--cob)}.cc .mute{font-size:12px}"
    ".bd .note{margin:6px 0 10px}.bdr{display:grid;grid-template-columns:64px minmax(220px,1fr) 118px 78px 78px 120px 150px;gap:4px 10px;align-items:center;padding:6px;border-bottom:1px solid var(--line);font-size:13.5px}.bdr .n{text-align:right;font-variant-numeric:tabular-nums}"
    ".bdr.hd{font-size:11.5px;color:var(--mute);text-transform:uppercase;letter-spacing:.03em;border-bottom:2px solid var(--line)}.bdr.h1{background:var(--cob);color:#fff;font-weight:700;font-size:14.5px;margin-top:6px;border-radius:4px;cursor:pointer}.bdr.h1 .cnt{font-weight:400;font-size:12px;opacity:.85;margin-left:8px}"
    ".bdr.h2{background:var(--zone);font-weight:700;color:var(--cob)}.bdr.ln .it{color:var(--mute);padding-left:8px}.bdr.tot{font-weight:800;border-top:2px solid var(--ink);margin-top:6px}.srcw{grid-column:2/-1;margin:-2px 0 4px;display:flex;flex-wrap:wrap;gap:6px;align-items:center}"
    ".src{font-size:12px;border-radius:10px;padding:2px 9px;display:inline-block;text-decoration:none}.src.prog{background:#e7f3ee;color:#0d5a43;border:1px solid #9fd3bf}.src.sub{background:#eee9fb;color:#3c3489;border:1px solid #c7bff0}.src.none{background:#f3f3f3;color:#666;border:1px dashed #bbb}.src.man{background:#fff6e0;color:#7a5a00;border:1px solid #ecd39a}"
    ".bdb{display:block;height:5px;background:#e9e9e9;border-radius:3px;margin:2px 0;position:relative;overflow:hidden}.bdb i{position:absolute;left:0;top:0;bottom:0;background:#888}.bdb.d i{background:#1D9E75}.bdr.h1 .bdb{background:rgba(255,255,255,.3)}.bdr.h1 .bdb i{background:#fff}.bdr.h1 .bdb.d i{background:#7fe0b8}"
    ".fl{font-size:12px;border-radius:10px;padding:2px 8px;justify-self:start;white-space:nowrap}.fl.ok{background:#e3f4e8;color:#1b6b34}.fl.warn{background:#fdf0d5;color:#8a5300}.fl.more{background:#e3eefb;color:#174f8f}.fl.na{background:#f1f1f1;color:#777}.bdr.h1 .fl{background:rgba(255,255,255,.92)}.lp select{max-width:440px}")
# the Claim report keeps what was on the files page: retention % and Export to Excel
rep("    <label style=\"display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mute)\">Total this claim as entered in Payapps (ex GST)${f('meta.payapps', 'money', 'w10')}</label>",
    "    <label style=\"display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mute)\">Total this claim as entered in Payapps (ex GST)${f('meta.payapps', 'money', 'w10')}</label>\n    <label style=\"display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mute)\">Retention %${f('meta.retention', 'num', 'w5')}</label>\n    <button class=\"btn\" data-act=\"export\">Export to Excel</button>")
# the report's basis: a linked line says where its done % comes from (internal copy)
rep("    if (!B && x.done != null) return `Done on site ${pcn(x.done)}${note ? `<div>${note}</div>` : ''}`;",
    "    if (!B && x.link) return `Done on site ${pcn(x.done)} <span class=\"mute\">(${x.link.k === 'sub' ? 'Subcontractors' : 'Progress'} › ${esc(x.link.label)})</span>${note ? `<div>${note}</div>` : ''}`;\n    if (!B && x.done != null) return `Done on site ${pcn(x.done)}${note ? `<div>${note}</div>` : ''}`;")
# the drawing's "Show" list: the claim's own line types, in its own words and order ("Building E Apartment Rough in", "Fit Off - Lobby"…)
rep("const tradeOf = desc => TRADES.find(t => t[2].test(desc))[0];",
    "const tradeOf = desc => TRADES.find(t => t[2].test(desc))[0];\n"
    "// a line type as the claim words it, without its quantity or level (\"Building E Apartment Rough in QTY x 9\" → \"Building E Apartment Rough in\", \"Deckwork l4\" → \"Deckwork\")\n"
    "const kindLabel = d => String(d || '').replace(/\\s+/g, ' ').replace(/\\s*\\(?\\b(?:qty\\s*)?x\\s*\\d+\\)?/ig, ' ').replace(/\\s+\\b[bl]\\d+\\s*$/i, '').replace(/\\s+/g, ' ').trim();\n"
    "const kindOf = d => kindLabel(d).toLowerCase();\n"
    "// a line type's words for the drawing's legend\n"
    "const kindLabelOf = k => { const RR = typeof window !== 'undefined' && window.__pcv && window.__pcv.R; const x = (RR && RR.lines || []).find(y => y.kind === k); return x ? kindLabel(x.line.desc) : k; };")
rep("line: l, link: lk, trade: tradeOf(l.desc),", "line: l, link: lk, trade: tradeOf(l.desc), kind: kindOf(l.desc),")
rep("const tt = L.trades[x.trade] || (L.trades[x.trade] = { sum: 0, claimed: 0, this: 0 });", "const tt = L.trades[x.kind] || (L.trades[x.kind] = { sum: 0, claimed: 0, this: 0 });")
rep("function tradeChips(){ const used = new Set(R.lines.map(x => x.trade)); return `<label class=\"noprint\" style=\"display:flex;gap:8px;align-items:center;font-size:13px;color:var(--mute)\">Show<select class=\"f\" id=\"tradeSel\" style=\"max-width:260px\">${[['all','All work'], ...TRADES.filter(t => used.has(t[0])).map(t => [t[0], t[1]])].map(([k, n]) => `<option value=\"${k}\" ${trade === k ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>`; }",
    "function tradeChips(){\n"
    "  // the line types on the drawing's levels, in the claim's order and words, with how many levels have one\n"
    "  const K = new Map(); for (const x of R.lines) { if (x.si >= S.claim.secs.length || !x.sec || !x.sec.lv || x.sec.lv === 'GEN') continue; const k = x.kind; if (!k) continue; const e = K.get(k) || { label: kindLabel(x.line.desc), lv: new Set() }; e.lv.add((x.sec.bld || '') + '|' + x.sec.lv); K.set(k, e); }\n"
    "  if (trade !== 'all' && !K.has(trade)) trade = 'all';\n"
    "  return `<label class=\"noprint\" style=\"display:flex;gap:8px;align-items:center;font-size:13px;color:var(--mute)\">Show<select class=\"f\" id=\"tradeSel\" style=\"max-width:320px\"><option value=\"all\" ${trade === 'all' ? 'selected' : ''}>All work</option>${[...K].map(([k, e]) => `<option value=\"${esc(k)}\" ${trade === k ? 'selected' : ''}>${esc(e.label)} · ${e.lv.size} level${e.lv.size === 1 ? '' : 's'}</option>`).join('')}</select></label>`; }")
open(D / 'pcview.html', 'w', encoding='utf-8').write(s)
print('pcview.html', len(s))
