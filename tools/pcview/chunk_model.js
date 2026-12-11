
// ---------- this job's Progress claim (Project Reporting) → the viewer's sections ----------
// A section already named by level and building as in Payapps ("3.07 Level 5 (Building A)") is used as it is. Any other claim is split
// at its headings, which give the level (Level 7, Basement 1, Ground…) and the building (Building E, Tower C, Block B…): each part becomes
// a section named the same way ("1.12 Level 7 (Building E)"), so every job's own buildings and levels are drawn. Lines with sub-lines
// become one line per sub-line. Each line keeps the Progress claim's line id (_id), so a % changed here is written back to that line.
const bldOf = t => { const m = String(t || '').match(/\b(?:building|tower|block|bldg\.?)\s*([A-Z])(?![A-Za-z])/i); return m ? m[1].toUpperCase() : ''; };
function lvTitle(t){
  t = String(t || '').trim(); let m;
  if ((m = t.match(/^level\s*(\d+)/i))) return 'Level ' + (+m[1]);
  if ((m = t.match(/^(?:basement|bsmt)\s*(\d+)/i))) return 'Basement ' + (+m[1]);
  if ((m = t.match(/^b(\d)\b/i))) return 'Basement ' + (+m[1]);
  if (/^lower ground/i.test(t)) return 'Lower Ground';
  if (/^upper ground/i.test(t)) return 'Upper Ground';
  if (/^ground(\s*floor)?\b/i.test(t)) return 'Ground';
  return '';
}
const cleanT = t => String(t || '').replace(/\(\s*\$[^)]*\)/g, '').replace(/[()]/g, ' – ').replace(/\s+/g, ' ').replace(/(\s*–\s*)+$/, '').replace(/\s+–\s+–\s+/g, ' – ').trim();
// a heading's own number, as the Progress claim shows it (2.0299999999999994 is 2.03)
const fmtItem = v => { const t = String(v == null ? '' : v).trim(); return /^\d+\.\d{6,}$/.test(t) ? (+t).toFixed(2) : t; };
const headTxt = (item, desc) => [fmtItem(item), String(desc || '').trim()].filter(Boolean).join(' ');
function claimFromPR(C, V){
  V = V || {}; const NOTE = V.notes || {}, ACT = V.act || {}, SET = V.pctSet || {};
  const ln = (l, desc, item, g) => ({ id: String(item), desc: String(desc || ''), sum: num(l.sum), pct: num(l.pct), prev: num(l.prev), note: NOTE[l.id] || '', act: ACT[l.id] == null ? '' : ACT[l.id], pctSet: !!SET[l.id], _id: l.id, ...(g ? { _g: g } : {}) });
  // a line with sub-lines is one line per sub-line here; _g says which line they came from (the totals add them up as the Progress claim does)
  const leaves = (l, item) => Array.isArray(l.subs) && l.subs.length
    ? l.subs.map((q, qi) => ln(q, (l.desc ? l.desc + ' – ' : '') + (q.desc || ''), (item ? item + '.' : '') + (qi + 1), String(l.id || item)))
    : [ln(l, l.desc, item)];
  const secs = [];
  (C.secs || []).forEach((s, si) => {
    const P = parseSec(s.name || ''); const L0 = s.lines || [];
    if (P.code && (P.bld || P.lv !== 'OTHER') && !L0.some(l => l.head)) {
      const L = []; L0.forEach((l, i) => L.push(...leaves(l, l.item || (P.code || si + 1) + '.' + (i + 1))));
      if (L.length) secs.push({ name: s.name, label: s.name, grp: '', from: s.name, lines: L }); return;
    }
    const sb = bldOf(s.name); let h1 = '', h2 = '', h1i = '', h2i = '', cur = null, k = 0;
    // name: for the drawing (level and building); label and grp: the Progress claim's own headings, numbers and order, which is what's shown
    const open = () => {
      const lvT = lvTitle(h2) || lvTitle(h1), b = bldOf(h2) || bldOf(h1) || sb;
      const title = lvT || cleanT(h2 || h1 || s.name) || 'Contract works';
      const area = b ? 'Building ' + b : lvT ? 'Lower Floors' : '';
      const label = h2 ? headTxt(h2i, h2) : h1 ? headTxt(h1i, h1) : String(s.name || 'Contract works');
      const grp = h2 && h1 ? headTxt(h1i, h1) : (C.secs || []).length > 1 && (h1 || h2) ? String(s.name || '') : '';
      cur = { name: (si + 1) + '.' + String(++k).padStart(2, '0') + ' ' + title + (area ? ' (' + area + ')' : ''), label, grp, from: [cleanT(s.name), cleanT(h1), cleanT(h2)].filter(Boolean).join(' › '), lines: [] };
      secs.push(cur);
    };
    L0.forEach((l, i) => {
      if (l.head) { if (+l.lvl === 2) { h2 = l.desc || ''; h2i = l.item || ''; } else { h1 = l.desc || ''; h1i = l.item || ''; h2 = ''; h2i = ''; } cur = null; return; }
      if (!cur) open();
      cur.lines.push(...leaves(l, l.item || String(i + 1)));
    });
  });
  const av = []; (C.av || []).forEach((l, i) => { if (!l.head) av.push(...leaves(l, l.item || 'V' + (i + 1))); });
  const pv = []; (C.pv || []).forEach((l, i) => { if (!l.head) pv.push(...leaves(l, l.item || 'PV' + (i + 1))); });
  const hist = (C.histV || []).map(h => ({ no: String(h.no || ''), date: h.date || '', submitted: r2(h.submitted), approved: r2(h.approved), ret: num(h.ret), status: h.status || '' }));
  return { secs: secs.filter(x => x.lines.length), av, pv, hist };
}
// the buildings and levels this job's claim has: buildings side by side with their numbered levels (and UG / Ground / LG), shared numbered
// levels with no building (a podium) drawn full width at their height, and the lower floors (basements, and a UG/LG a building also has)
// below the ground line. A building with no levels at all is drawn as one block.
let PODIUM = [], BNAME = {}, LFNAME = '';
const grpName = g => String(g || '').replace(/^\d+(\.\d+)*\s+/, '').trim();
function setLayout(secs){
  const B = {}, LF = new Set(); BNAME = {}; LFNAME = '';
  for (const s of secs) { const p = parseSec(s.name), g = grpName(s.grp); if (!g) continue; if (p.bld === 'LF') { if (!LFNAME) LFNAME = g; } else if (p.bld && !BNAME[p.bld] && new RegExp('\\b' + p.bld + '\\b').test(g)) BNAME[p.bld] = g; }
  for (const s of secs) { const p = parseSec(s.name); if (p.bld === 'LF') { LF.add(p.lv); continue; } if (!p.bld) continue;
    const t = B[p.bld] || (B[p.bld] = { id: p.bld, levels: 0, min: 0, ug: false, lg: false, gf: false, any: false });
    let m; if ((m = p.lv.match(/^L(\d+)$/))) { const n = +m[1]; t.levels = Math.max(t.levels, n); t.min = t.min ? Math.min(t.min, n) : n; t.any = true; }
    else if (p.lv === 'UG') { t.ug = true; t.any = true; } else if (p.lv === 'LG') { t.lg = true; t.any = true; } else if (p.lv === 'GF') { t.gf = true; t.any = true; } }
  TOWERS = Object.values(B).sort((a, b) => a.id.localeCompare(b.id)).map(t => ({ ...t, min: t.min || 1, block: !t.any }));
  const inT = k => TOWERS.some(t => t.levels && k >= t.min && k <= t.levels);
  PODIUM = [...LF].filter(lv => /^L\d+$/.test(lv) && !inT(+lv.slice(1))).map(lv => +lv.slice(1)).sort((a, b) => a - b);
  const pod = [...LF].filter(lv => !(/^L\d+$/.test(lv) && PODIUM.includes(+lv.slice(1))) && /^(UG|GF|LG|B\d+|L\d+)$/.test(lv));
  const rank = lv => lv === 'UG' ? 0 : lv === 'GF' ? 1 : lv === 'LG' ? 2 : lv[0] === 'B' ? 10 + +lv.slice(1) : -100 + +lv.slice(1);
  BASE = pod.sort((a, b) => rank(a) - rank(b));
}
const hasPicture = () => TOWERS.length > 0 || PODIUM.length > 0 || BASE.length > 0;
function ensureTowerW(w, id){
  w.temps.towers[id] = w.temps.towers[id] || { rate: 0, fixed: 0, contract: 0, levels: {} };
  w.lightTowers[id] = w.lightTowers[id] || {}; w.apartments[id] = w.apartments[id] || []; w.corridors[id] = w.corridors[id] || {}; w.submains.bus[id] = w.submains.bus[id] || {};
}
// a job's saved workings, filled out with anything missing (its buildings and lower floors as they are in the claim now)
function normW(w){
  const b = blankWorkings(); if (!w || typeof w !== 'object') return b;
  for (const k of Object.keys(b)) if (w[k] == null) w[k] = b[k];
  for (const k of ['temps', 'deck', 'submains', 'design', 'pm', 'site']) for (const j of Object.keys(b[k])) if (w[k][j] == null) w[k][j] = b[k][j];
  for (const t of TOWERS) ensureTowerW(w, t.id);
  for (const lv of BASE) { for (const z of ZONES) if (!w.temps.basement[lv + '-' + z]) w.temps.basement[lv + '-' + z] = { value: 0, done: false }; if (!w.deck.basement[lv]) w.deck.basement[lv] = { pct: 0 }; }
  return w;
}
