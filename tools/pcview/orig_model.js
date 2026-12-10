// Progress claim engine: claim breakup (as in Payapps / Project Reporting),
// workings from the Progress Claim spreadsheet tabs, and how each workings
// figure supports a claim line.
const TOWERS = [{ id: 'A', levels: 23 }, { id: 'B', levels: 7 }, { id: 'C', levels: 22 }];
const BASE = ['UG', 'LG', 'B1', 'B2', 'B3'];
const ZONES = ['A', 'B', 'C'];
const LL_LEVELS = [['B3', 'Basement 3'], ['B2', 'Basement 2'], ['B1', 'Basement 1'], ['LG', 'Lower Ground'], ['UG', 'Upper Ground']];
const STAGES = [['rough', 'Rough in'], ['fit', 'Fit off'], ['db', 'DB installed'], ['test', 'Tested'], ['submains', 'Unit submains'], ['nbn', 'NBN conduit'], ['intercom', 'Intercom']];
const TRADES = [
  ['deck', 'Deckwork', /^deckwork/i],
  ['temps', 'Temporary services', /temporary services/i],
  ['apt', 'Apartments', /apartment (rough|fit)|apartment dbs/i],
  ['lobby', 'Lobbies & common areas', /lobby|communal/i],
  ['rough', 'Rough in', /^rough in/i],
  ['fit', 'Fit off', /^fit off/i],
  ['submains', 'Submains & mains', /submains|consumer mains|busduct/i],
  ['light', 'Lighting', /lighting|led strips|ceiling fans/i],
  ['boards', 'Boards & metering', /switchboard|meter panel|distribution boards|mdbs|metering|ems/i],
  ['contain', 'Containment & trays', /containment|cable tray/i],
  ['security', 'Security & access', /security/i],
  ['fire', 'Fire rating', /fire rating/i],
  ['other', 'Design, prelims & other', /.*/]
];
const tradeOf = desc => TRADES.find(t => t[2].test(desc))[0];
const r2 = x => Math.round((+x || 0) * 100) / 100;
const num = x => { const n = parseFloat(x); return isFinite(n) ? n : 0; };

function parseSec(name) {
  const m = String(name).match(/^\s*([\d.]+)\s+(.*?)\s*(?:\(([^)]*)\))?\s*$/) || [];
  const code = m[1] || '', title = m[2] || name, area = m[3] || '';
  const b = area.match(/Building\s+([A-Z])/i);
  let lv = 'OTHER';
  if (/temporary services/i.test(title)) lv = 'TEMP';
  else if (/\bems\b|metering/i.test(title)) lv = 'EMS';
  else if (/general items/i.test(title)) lv = 'GEN';
  else if (/additional/i.test(title)) lv = 'ADD';
  else if (/cable tray/i.test(title)) lv = 'TRAY';
  else if (/^basement\s*(\d)/i.test(title)) lv = 'B' + title.match(/^basement\s*(\d)/i)[1];
  else if (/^lower ground/i.test(title)) lv = 'LG';
  else if (/^upper ground/i.test(title)) lv = 'UG';
  else if (/^level\s*(\d+)/i.test(title)) lv = 'L' + title.match(/^level\s*(\d+)/i)[1];
  return { code, title, area, bld: b ? b[1].toUpperCase() : (/lower floors/i.test(area) ? 'LF' : ''), lv };
}
const unitLevel = u => { const m = String(u).toUpperCase().match(/^([A-Z])(UG|LG|\d{2})(\d{2})$/); return m ? { bld: m[1], lv: /\d/.test(m[2]) ? 'L' + (+m[2]) : m[2] } : null; };
const lvName = lv => ({ UG: 'Upper Ground', LG: 'Lower Ground', B1: 'Basement 1', B2: 'Basement 2', B3: 'Basement 3', TEMP: 'Temporary services', EMS: 'EMS / metering', GEN: 'General items', ADD: 'Additional items', TRAY: 'Cable trays' }[lv] || (lv[0] === 'L' ? 'Level ' + lv.slice(1) : lv));

// ---------- starting state ----------
function blankWorkings() {
  const w = {
    design: { pct: 0 },
    pm: { current: 0, schedule: [] },
    site: { total: 0, before: 0, beforeNote: 'Up to July', items: [] },
    temps: { basement: {}, towers: {} },
    deck: { basement: {} },
    lightLower: {}, lightTowers: {},
    apartments: {}, corridors: {},
    submains: { unitRate: 1300, busRate: 400, bus: {} },
    switchboards: [], infra: [], trays: []
  };
  for (const t of TOWERS) {
    w.temps.towers[t.id] = { rate: 0, fixed: 0, contract: 0, levels: {} };
    w.lightTowers[t.id] = {};
    w.apartments[t.id] = [];
    w.corridors[t.id] = {};
    w.submains.bus[t.id] = {};
  }
  for (const lv of BASE) { for (const z of ZONES) w.temps.basement[lv + '-' + z] = { value: 0, done: false }; w.deck.basement[lv] = { pct: 0 }; }
  return w;
}
function blankState() {
  return { v: 3, meta: { project: '', claimNo: '', claimDate: '', assessor: '', retention: 10, wt: 0.75 }, claim: { secs: [], av: [], hist: [] }, w: blankWorkings(), saved: '' };
}

// ---------- claim breakup from the reporting app's export (claim.json) ----------
function claimFromBreakup(B) {
  const secs = B.secs.map(s => {
    const p = parseSec(s.name);
    return { name: s.name, lines: s.lines.map((l, i) => ({ id: (p.code || 'S') + '.' + (i + 1), desc: l.desc, sum: r2(l.sum), pct: +l.pct || 0, prev: r2(l.prev), note: '' })) };
  });
  const av = (B.av || []).map(x => ({ id: x[0], desc: x[1], sum: r2(x[2]), pct: +x[3] || 0, prev: r2(x[4]), note: '' }));
  const hist = (B.hist || []).map(h => ({ no: /^PC/i.test(h.no) ? h.no : 'PC' + h.no, date: h.date || '', submitted: r2(h.submitted), approved: r2(h.approved), ret: num(h.ret), status: h.status || '' }));
  return { secs, av, hist };
}

// ---------- claim breakup from an Excel / CSV sheet (Payapps or similar) ----------
function claimFromRows(rows) {
  const norm = t => String(t == null ? '' : t).toLowerCase().replace(/[_\-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const H = { item: /^(item|item\s*no\.?|no\.?|#|line|code|ref)$/, desc: /desc|scope|^works?$|^details?$|^item description/, sum: /contract\s*(sum|value)|^amount|^value$|^total(\s*value)?$|^price$|^sum$|scheduled value|^budget/, pct: /%\s*(complete|claimed)|^complete|percent|^%$|progress/, prev: /prev|previous/ };
  let hi = -1, map = null;
  for (let r = 0; r < Math.min(rows.length, 15) && hi < 0; r++) {
    const M = {}; rows[r].forEach((c, ci) => { const h = norm(c); if (!h) return; for (const f of ['pct', 'prev', 'sum', 'desc', 'item']) if (H[f].test(h) && !Object.values(M).includes(f)) { M[ci] = f; return; } });
    if (Object.values(M).includes('desc') && Object.values(M).includes('sum')) { hi = r; map = M; }
  }
  if (!map) throw new Error('Could not find the Description and Contract sum columns.');
  const money = v => { const t = String(v == null ? '' : v).replace(/[$,\s]/g, '').replace(/^\((.*)\)$/, '-$1'); return t === '' || isNaN(+t) ? null : +t; };
  const body = rows.slice(hi + 1);
  const pcols = Object.entries(map).filter(([, f]) => f === 'pct').map(([c]) => +c);
  const frac = pcols.length && body.every(r => pcols.every(c => { const v = r[c]; return v == null || v === '' || /%/.test(String(v)) || (+v >= 0 && +v <= 1); }));
  const secs = []; let cur = null;
  for (const r of body) {
    const o = {}; for (const [c, f] of Object.entries(map)) o[f] = r[+c];
    const desc = String(o.desc == null ? '' : o.desc).trim(), sum = money(o.sum);
    if (/^\s*(sub\s*)?total\b|grand total|contract (works )?total/i.test(desc + ' ' + (o.item || ''))) continue;
    if (sum == null) { if (desc || o.item) { cur = { name: [o.item, desc].filter(Boolean).join(' '), lines: [] }; secs.push(cur); } continue; }
    if (!cur) { cur = { name: 'Contract works', lines: [] }; secs.push(cur); }
    let pct = String(o.pct == null ? '' : o.pct).replace(/[%\s]/g, ''); pct = pct === '' || isNaN(+pct) ? 0 : +pct; if (frac && !/%/.test(String(o.pct))) pct *= 100;
    cur.lines.push({ id: String(o.item || '').trim() || (cur.name.split(' ')[0] + '.' + (cur.lines.length + 1)), desc, sum: r2(sum), pct: Math.round(pct * 100) / 100, prev: r2(money(o.prev) || 0), note: '' });
  }
  return secs.filter(s => s.lines.length);
}

// ---------- workings from the Progress Claim spreadsheet (ExcelJS workbook) ----------
function workingsFromWorkbook(wb) {
  const w = blankWorkings();
  const sh = n => wb.getWorksheet(n);
  function v(ws, a) {
    if (!ws) return null; let x = ws.getCell(a).value;
    if (x && typeof x === 'object') {
      if (x instanceof Date) return x.toISOString().slice(0, 10);
      if ('result' in x) x = x.result; else if ('formula' in x || 'sharedFormula' in x) x = null;
      else if (x.richText) x = x.richText.map(r => r.text).join(''); else if ('text' in x) x = x.text;
      if (x && typeof x === 'object' && x.error) x = null;
    }
    return x;
  }
  const n = (ws, a) => num(v(ws, a));
  const s = (ws, a) => { const x = v(ws, a); return x == null ? '' : String(x).trim(); };
  const fill = (ws, a) => { if (!ws) return false; const f = ws.getCell(a).fill; return !!(f && f.type === 'pattern' && f.pattern && f.pattern !== 'none'); };
  const col = (c, k) => String.fromCharCode(c.charCodeAt(0) + k);
  const fm = (ws, a) => { const x = ws && ws.getCell(a).value; return String((x && (x.formula || x.sharedFormula)) || ''); };

  const D = sh('Design - PM'), Sum = sh('Summary');
  if (D) {
    w.design.pct = n(D, 'B2');
    const thisCum = n(Sum, 'G4');
    for (let r = 11; r <= 40; r++) { const d = v(D, 'A' + r); if (!d) continue; w.pm.schedule.push({ month: String(d).slice(0, 7), pct: Math.round(n(D, 'D' + r) * 10000) / 10000 }); if (Math.abs(n(D, 'E' + r) - thisCum) < 1) w.pm.current = w.pm.schedule.length - 1; }
  }
  const E = sh('Site Establishment');
  if (E) { w.site.total = n(E, 'C2'); w.site.before = n(E, 'C3'); w.site.beforeNote = s(E, 'A3') || 'Up to July'; for (let r = 6; r <= 14; r++) { const nm = s(E, 'A' + r); if (nm) w.site.items.push({ name: nm, value: n(E, 'B' + r), pct: n(E, 'C' + r), note: s(E, 'E' + r) }); } }
  const T = sh('Temps');
  if (T) {
    BASE.forEach((lv, i) => ZONES.forEach((z, j) => { const a = 'ABC'[j] + (3 + i * 2), note = s(T, a), m = note.match(/\$\s*([\d,]+(?:\.\d+)?)/); w.temps.basement[lv + '-' + z] = { value: m ? +m[1].replace(/,/g, '') : 1896.145, done: fill(T, a) }; }));
    [['A', 'F', 120000], ['B', 'H', 40000], ['C', 'J', 115000]].forEach(([id, c, contract]) => {
      const t = TOWERS.find(x => x.id === id), levels = {};
      for (let r = 4; r <= 26; r++) { const lv = s(T, 'E' + r); if (lv && fill(T, c + r)) levels[lv] = true; }
      const mm = fm(T, c + 34).match(/\(\s*([\d.]+)\s*\/\s*[A-Z]+\d+\s*\)\s*\)\s*\+\s*([\d.]+)/), pc = fm(T, c + 31).match(/\/\s*([\d.]+)/);
      w.temps.towers[id] = { rate: mm ? +mm[1] / t.levels : 0, fixed: mm ? +mm[2] : 0, contract: pc ? +pc[1] : contract, levels };
    });
  }
  const K = sh('Deckwork');
  if (K) BASE.forEach((lv, i) => { w.deck.basement[lv] = { pct: n(K, 'E' + (4 + i * 2)) }; });
  const L = sh('Lighting - Lower Floors');
  if (L) for (let r = 1; r <= L.rowCount; r++) {
    const lvl = LL_LEVELS.find(x => x[1] === s(L, 'A' + r)); if (!lvl) continue;
    const types = []; for (let c = 3; c <= 8; c++) { const h = s(L, String.fromCharCode(64 + c) + (r + 1)); if (!h || h === 'Total') break; types.push(h); }
    const cols = types.map((_, k) => String.fromCharCode(67 + k));
    const notes = []; for (let k = 1; k <= 5; k++) { const x = s(L, 'L' + (r + k)); if (x) notes.push(x); }
    const nt = notes.join(' ');
    const pr = /power rough in complete/i.test(nt) ? 1 : (nt.match(/power rough in\s*(\d+)\s*%/i) ? +nt.match(/power rough in\s*(\d+)\s*%/i)[1] / 100 : 0);
    const pf = nt.match(/gpo'?s\s*(\d+)\s*%/i) ? +nt.match(/gpo'?s\s*(\d+)\s*%/i)[1] / 100 : 0;
    w.lightLower[lvl[0]] = { types, totals: cols.map(c => n(L, c + (r + 2))), counts: [3, 4, 5].map(k => cols.map(c => n(L, c + (r + k)))), power: { rough: pr, fit: pf }, notes: notes.join('\n') };
  }
  const LT = sh('Lighting - Towers');
  if (LT) [['A', 'A'], ['B', 'G'], ['C', 'M']].forEach(([id, c]) => { for (let r = 5; r <= 28; r++) { const lv = s(LT, c + r); if (lv) w.lightTowers[id][lv] = { units: n(LT, col(c, 1) + r), supplied: n(LT, col(c, 2) + r) }; } });
  const U = sh('Submains - Units');
  if (U) [['A', 'J'], ['B', 'L'], ['C', 'N']].forEach(([id, c]) => { const k = n(U, c + 29); for (let i = 1; i <= k; i++) w.submains.bus[id]['L' + i] = true; });
  const AP = sh('Apartments');
  if (AP) [['A', 1], ['B', 7], ['C', 13]].forEach(([id, c0]) => {
    const cl = k => String.fromCharCode(64 + c0 + k);
    for (let r = 2; r <= AP.rowCount; r++) { const u = s(AP, cl(0) + r); if (u) w.apartments[id].push({ unit: u, rough: false, fit: false, db: false, test: false, submains: v(AP, cl(1) + r) === true, nbn: v(AP, cl(2) + r) === true, intercom: v(AP, cl(3) + r) === true }); }
  });
  // Summary counts (Units Rough In etc.) are kept as entered there, as a check against the unit ticks
  if (Sum) { w.summaryCounts = {}; [['A', 22], ['B', 12], ['C', 2]].forEach(([id, row]) => { w.summaryCounts[id] = [0, 1, 2, 3, 4, 5, 6, 7].map(i => n(Sum, 'B' + (row + 1 + i))); }); }
  const SB = sh('Switchboards');
  const grp = (title, nc, r0, r1) => { const g = { title, rows: [] }; if (SB) for (let r = r0; r <= r1; r++) { const nm = s(SB, nc + r); if (nm) g.rows.push({ name: nm, location: s(SB, col(nc, 1) + r), delivered: s(SB, col(nc, 2) + r), installed: s(SB, col(nc, 3) + r) }); } w.switchboards.push(g); };
  grp('Main switchboards', 'B', 3, 8); grp('House distribution boards', 'B', 11, 28); grp('Meter panels', 'H', 3, 28);
  const IN = sh('Submains - Infrastruture') || sh('Submains - Infrastructure');
  if (IN) for (let r = 2; r <= IN.rowCount; r++) { const no = v(IN, 'A' + r); if (no == null || no === '') continue; w.infra.push({ submains: s(IN, 'B' + r), description: s(IN, 'C' + r), cable: s(IN, 'D' + r), delivered: s(IN, 'E' + r), installed: s(IN, 'F' + r), terminated: s(IN, 'G' + r) }); }
  while (w.infra.length > 10 && !w.infra[w.infra.length - 1].description && !w.infra[w.infra.length - 1].submains) w.infra.pop();
  return w;
}

// ---------- calculations ----------
function calc(S) {
  const R = { lines: [], bySec: [], levels: {}, flags: [] };
  const W = S.w, wt = S.meta.wt == null ? 0.75 : +S.meta.wt;
  const pct = (a, b) => (b ? a / b : 0);
  // workings figures (fractions 0-1)
  const site = W.site.items.reduce((a, i) => a + num(i.value) * num(i.pct), 0) + num(W.site.before);
  R.w = { site: { value: site, pct: pct(site, num(W.site.total)) } };
  const cur = W.pm.schedule[W.pm.current]; R.w.pm = cur ? cur.pct : null;
  const zones = Object.values(W.temps.basement);
  const zv = zones.reduce((a, z) => a + (z.done ? num(z.value) : 0), 0), zt = zones.reduce((a, z) => a + num(z.value), 0);
  R.w.tempsBase = { value: zv, contract: zt, pct: pct(zv, zt), done: zones.filter(z => z.done).length, of: zones.length };
  R.w.tempsT = {};
  for (const t of TOWERS) { const x = W.temps.towers[t.id]; const done = Object.keys(x.levels).filter(k => x.levels[k]).length; const value = done ? done * num(x.rate) + num(x.fixed) : 0; R.w.tempsT[t.id] = { done, of: t.levels, value, contract: num(x.contract), pct: pct(value, num(x.contract)) }; }
  R.w.ll = {};
  for (const [lv] of LL_LEVELS) {
    const L = W.lightLower[lv]; if (!L) continue;
    const tot = L.totals.reduce((a, b) => a + num(b), 0);
    const st = L.counts.map(c => { const k = c.reduce((a, b) => a + num(b), 0); return { count: k, of: tot, pct: pct(k, tot) }; });
    R.w.ll[lv] = { stages: st, rough: st[0].pct, supply: st[1].pct, fit: st[2].pct };
  }
  // apartments by level
  R.units = {};
  for (const t of TOWERS) for (const u of W.apartments[t.id] || []) {
    const ul = unitLevel(u.unit); if (!ul) continue;
    const k = t.id + '|' + ul.lv; const g = R.units[k] || (R.units[k] = { n: 0 }); g.n++;
    for (const [s] of STAGES) g[s] = (g[s] || 0) + (u[s] ? 1 : 0);
  }

  // a building whose claim has no Lower Ground section: its LG units count towards Upper Ground
  const secKeys = new Set(S.claim.secs.map(s => { const p = parseSec(s.name); return p.bld + '|' + p.lv; }));
  for (const t of TOWERS) { const lg = R.units[t.id + '|LG']; if (lg && !secKeys.has(t.id + '|LG') && secKeys.has(t.id + '|UG')) { const ug = R.units[t.id + '|UG'] || (R.units[t.id + '|UG'] = { n: 0 }); for (const k in lg) ug[k] = (ug[k] || 0) + lg[k]; delete R.units[t.id + '|LG']; R.lgToUg = (R.lgToUg || []).concat(t.id); } }

  // which workings figure supports a claim line
  function work(sec, line) {
    const d = line.desc, b = sec.bld, lv = sec.lv;
    if (lv === 'GEN' && /^design$/i.test(d)) return { pct: num(W.design.pct), src: 'design', how: 'Design % on the Design - PM tab', say: 'Design ' + pcTxt(num(W.design.pct)) + ' complete' };
    if (lv === 'GEN' && /preliminaries|site establishment/i.test(d) && num(W.site.total)) return { pct: R.w.site.pct, src: 'site', how: 'Site Establishment items claimable ÷ total', say: 'Site establishment items ' + pcTxt(R.w.site.pct) + ' complete' };
    if (lv === 'ADD' && /project management/i.test(d) && R.w.pm != null) return { pct: R.w.pm, src: 'design', how: 'PM schedule month ' + (cur && cur.month || ''), say: 'Pre-arranged monthly PM schedule' + (cur && cur.month ? ' to ' + cur.month : '') };
    if (lv === 'TEMP' && b === 'LF' && R.w.tempsBase.contract) return { pct: R.w.tempsBase.pct, src: 'temps', how: R.w.tempsBase.done + ' of ' + R.w.tempsBase.of + ' basement zones complete' };
    if (lv === 'TEMP' && R.w.tempsT[b] && R.w.tempsT[b].contract) return { pct: R.w.tempsT[b].pct, src: 'temps', how: R.w.tempsT[b].done + ' of ' + R.w.tempsT[b].of + ' levels complete' };
    if (/^deckwork/i.test(d) && b === 'LF' && W.deck.basement[lv]) return { pct: num(W.deck.basement[lv].pct), src: 'deck', how: 'Deckwork % for ' + lv, say: num(W.deck.basement[lv].pct) >= 1 ? 'Deck complete' : 'Deckwork ' + pcTxt(W.deck.basement[lv].pct) + ' complete' };
    if (b === 'LF' && R.w.ll[lv]) {
      const x = R.w.ll[lv], L = W.lightLower[lv];
      if (/^rough in/i.test(d)) return { pct: x.rough, src: 'light-lower', how: `${x.stages[0].count} of ${x.stages[0].of} fittings roughed in`, say: `${x.stages[0].count} of ${x.stages[0].of} fittings roughed in` };
      if (/^fit off/i.test(d)) return { pct: x.fit, src: 'light-lower', how: `${x.stages[2].count} of ${x.stages[2].of} fittings fitted off`, say: `${x.stages[2].count} of ${x.stages[2].of} fittings fitted off` };
      if (/^lighting supply/i.test(d)) return { pct: x.supply, src: 'light-lower', how: `${x.stages[1].count} of ${x.stages[1].of} fittings supplied` };
    }
    if (/^lighting supply/i.test(d) && W.lightTowers[b] && W.lightTowers[b][lv] && num(W.lightTowers[b][lv].units)) { const x = W.lightTowers[b][lv]; return { pct: pct(num(x.supplied), num(x.units)), src: 'light-towers', how: `${x.supplied} of ${x.units} units supplied` }; }
    const g = R.units[b + '|' + lv];
    const want = (d.match(/x\s*(\d+)/i) || [])[1];
    if (g && /apartment rough in/i.test(d)) return { pct: pct(g.rough, g.n), src: 'apartments', how: `${g.rough} of ${g.n} units roughed in`, warn: want && +want !== g.n ? `Line says ${want} units; ${g.n} are listed on the Apartments tab` : '' };
    if (g && /apartment fitoff|apartment fit off/i.test(d)) return { pct: pct(g.fit, g.n), src: 'apartments', how: `${g.fit} of ${g.n} units fitted off`, warn: want && +want !== g.n ? `Line says ${want} units; ${g.n} are listed on the Apartments tab` : '' };
    if (g && /apartment dbs/i.test(d)) return { pct: pct(g.db, g.n), src: 'apartments', how: `${g.db} of ${g.n} apartment DBs installed` };
    const c = (W.corridors[b] || {})[lv];
    if (c && /^rough in - lobby/i.test(d)) return { pct: c.rough ? 1 : 0, src: 'apartments', how: 'Lobby / corridor rough in ' + (c.rough ? 'ticked' : 'not ticked') };
    if (c && /^fit off - lobby/i.test(d)) return { pct: c.fit ? 1 : 0, src: 'apartments', how: 'Lobby / corridor fit off ' + (c.fit ? 'ticked' : 'not ticked') };
    return null;
  }

  let cs = 0, cd = 0, pv = 0;
  S.claim.secs.forEach((sec, si) => {
    const p = parseSec(sec.name); const T = { sum: 0, claimed: 0, prev: 0, this: 0 };
    sec.lines.forEach((l, li) => {
      const claimed = r2(num(l.sum) * num(l.pct) / 100), prev = r2(l.prev), th = r2(claimed - prev);
      const wk = work(p, l); let flag = '';
      if (wk) wk.pctR = Math.round(wk.pct * 10000) / 100;
      // done on site: from the workings where a tab supports the line, otherwise as typed against the line
      const done = wk ? wk.pctR : (l.act !== '' && l.act != null && isFinite(+l.act) ? Math.round(+l.act * 100) / 100 : null);
      if (num(l.pct) > 100) flag = 'over100'; else if (th < -0.005) flag = 'neg'; else if (done != null && num(l.pct) > done + 0.005) flag = 'over';
      const doneEff = done == null ? num(l.pct) : done, doneVal = r2(num(l.sum) * doneEff / 100);
      const x = { si, li, sec: p, secName: sec.name, line: l, trade: tradeOf(l.desc), sum: num(l.sum), claimed, prev, this: th, pct: num(l.pct), prevPct: num(l.sum) ? prev / num(l.sum) * 100 : 0, work: wk, flag, done, doneEff, doneVal, held: Math.max(0, r2(doneVal - claimed)) };
      R.lines.push(x); if (flag) R.flags.push(x);
      T.sum += x.sum; T.claimed += claimed; T.prev += prev; T.this += th;
      const key = (p.bld || '') + '|' + p.lv; const L = R.levels[key] || (R.levels[key] = { bld: p.bld, lv: p.lv, sum: 0, claimed: 0, prev: 0, this: 0, trades: {} });
      L.sum += x.sum; L.claimed += claimed; L.prev += prev; L.this += th;
      const tt = L.trades[x.trade] || (L.trades[x.trade] = { sum: 0, claimed: 0, this: 0 }); tt.sum += x.sum; tt.claimed += claimed; tt.this += th;
    });
    R.bySec.push({ si, name: sec.name, p, ...T });
    cs += T.sum; cd += T.claimed; pv += T.prev;
  });
  const av = S.claim.av.map(l => { const claimed = r2(num(l.sum) * num(l.pct) / 100), prev = r2(l.prev); return { line: l, claimed, prev, this: r2(claimed - prev) }; });
  const avSum = S.claim.av.reduce((a, l) => a + num(l.sum), 0), avClaimed = av.reduce((a, x) => a + x.claimed, 0), avPrev = av.reduce((a, x) => a + x.prev, 0);
  R.av = av;
  R.contract = r2(cs); R.variations = r2(avSum); R.revised = r2(cs + avSum);
  R.claimed = r2(cd + avClaimed); R.prev = r2(pv + avPrev); R.this = r2(R.claimed - R.prev);
  R.retPct = num(S.meta.retention);
  R.ret = r2(R.this * R.retPct / 100); R.net = r2(R.this - R.ret);
  R.histApproved = r2(S.claim.hist.reduce((a, h) => a + num(h.approved), 0));
  R.histRet = r2(S.claim.hist.reduce((a, h) => a + num(h.approved) * num(h.ret) / 100, 0));
  R.moved = R.lines.filter(x => Math.abs(x.this) >= 0.005);
  R.held = r2(R.lines.reduce((s, x) => s + x.held, 0)); R.doneVal = r2(R.lines.reduce((s, x) => s + Math.max(x.doneVal, x.claimed), 0));
  return R;
}
function pcTxt(f) { return (Math.round((+f || 0) * 10000) / 100) + '%'; }

if (typeof module !== 'undefined') module.exports = { TOWERS, BASE, ZONES, LL_LEVELS, STAGES, TRADES, tradeOf, parseSec, unitLevel, lvName, blankState, blankWorkings, claimFromBreakup, claimFromRows, workingsFromWorkbook, calc, r2, num };
