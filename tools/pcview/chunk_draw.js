// ---------------- the building drawing: this job's buildings and levels ----------------
let FIG = null;
const ro = new ResizeObserver(() => draw());
function lvFrac(key){
  const [b, lv] = key.split('|');
  if (lv === '*') { const A = Object.values(R.levels).filter(L => L.bld === b); if (!A.length) return null;
    const T = A.reduce((t, L) => { if (trade === 'all') { t.sum += L.sum; t.claimed += L.claimed; t.prev += L.prev; t.this += L.this; } else { const x = L.trades[trade]; if (x) { t.sum += x.sum; t.claimed += x.claimed; t.prev += x.claimed - x.this; t.this += x.this; } } return t; }, { sum: 0, claimed: 0, prev: 0, this: 0 });
    if (!T.sum) return null; return { f: T.claimed / T.sum, prevF: T.prev / T.sum, this: T.this, sum: T.sum }; }
  const L = R.levels[key]; if (!L) return null;
  if (trade === 'all') return { f: L.sum ? L.claimed / L.sum : 0, prevF: L.sum ? L.prev / L.sum : 0, this: L.this, sum: L.sum };
  const t = L.trades[trade]; if (!t || !t.sum) return null;
  return { f: t.claimed / t.sum, prevF: (t.claimed - t.this) / t.sum, this: t.this, sum: t.sum };
}
const picLabel = () => TOWERS.length ? TOWERS.map(t => 'Building ' + t.id).join(', ') + (PODIUM.length || BASE.length ? ' and the lower floors' : '') : 'The lower floors';
function figHtml(){ if (!hasPicture()) return ''; return `<div class="fig" id="fig"><svg id="svg" role="img" aria-label="Elevation of ${esc(picLabel())}, each level shaded by the share claimed"></svg></div>
  <div class="legend"><span><i style="background:var(--cob)"></i>Claimed to date (share of the level's value)</span>${(tab === 'report' || mode === 'this') ? '<span><i style="background:var(--gold)"></i>Added this claim</span>' : '<span><i style="background:transparent;box-shadow:inset 0 0 0 2px var(--gold)"></i>Moves this claim</span>'}<span><i style="background:var(--empty)"></i>Not yet claimed</span>${BASE.length ? `<span>Below the line: lower floors ${esc(BASE.map(lv => lv === 'GF' ? 'G' : lv).join(', '))}</span>` : ''}${PODIUM.length ? `<span>Full width: shared levels ${esc('L' + PODIUM[0] + (PODIUM.length > 1 ? '–L' + PODIUM[PODIUM.length - 1] : ''))}</span>` : ''}<span><i style="background:repeating-linear-gradient(45deg,var(--empty) 0 3px,transparent 3px 6px)"></i>No ${trade === 'all' ? '' : TRADES.find(t => t[0] === trade)[1].toLowerCase() + ' '}lines on this level</span></div>`; }
// the rows above the ground line, top down: numbered levels, then UG / Ground (row 0) and LG (row -1) where a building has them
function picRows(){
  const maxL = Math.max(0, ...TOWERS.map(t => t.levels), ...PODIUM);
  const rows = []; for (let k = maxL; k >= 1; k--) rows.push(k);
  if (TOWERS.some(t => t.ug || t.gf)) rows.push(0); if (TOWERS.some(t => t.lg)) rows.push(-1);
  if (!rows.length && TOWERS.length) for (let k = 6; k >= 1; k--) rows.push(k);   // buildings with no levels: drawn as blocks
  return rows;
}
function draw(){
  const svg = $('svg'); if (!svg || !R) return;
  const mode = tab === 'report' ? 'this' : window.__mode;
  const W = svg.clientWidth, H = svg.clientHeight; if (W < 240 || H < 200) return;
  const rows = picRows(), nT = Math.max(1, TOWERS.length);
  const narrow = W < 560, lab = narrow ? 30 : 40, gap = narrow ? 10 : Math.min(30, 90 / nT), labR = (!narrow && mode === 'this') ? 70 : 0;
  const top = 26, nRows = rows.length + (BASE.length ? 0.6 + BASE.length : 0.3), lh = Math.min(42, (H - top - 8) / Math.max(nRows, 1)), tw = (W - lab - labR - gap * (nT + 1)) / nT;
  const rowY = k => top + rows.indexOf(k) * lh;
  const ground = top + rows.length * lh + 0.3 * lh;
  const pod = j => ground + 0.3 * lh + j * lh;
  const fullX = lab + gap / 2, fullW = W - lab - labR - gap;
  let o = '<defs><pattern id="na" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="var(--bg)"/><line x1="0" y1="0" x2="0" y2="6" stroke="var(--empty)" stroke-width="3"/></pattern></defs>';
  const cell = (x, y, w, h, key, label) => {
    const F = lvFrac(key), id = key; const isSel = sel === key;
    if (!F) return `<rect class="lv" data-id="${id}" x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#na)" stroke="var(--line)" rx="1.5"><title>${esc(label)}: no lines</title></rect>`;
    const fr = Math.max(0, Math.min(1, F.f)), pf = Math.max(0, Math.min(1, F.prevF)), moved = Math.abs(F.this) >= 0.5;
    let s = `<rect class="lv" data-id="${id}" x="${x}" y="${y}" width="${w}" height="${h}" fill="var(--empty)" rx="1.5"><title>${esc(label)}: ${pc(F.f)} claimed to date of ${money(F.sum)}${moved ? ', ' + (F.this > 0 ? '+' : '') + money(F.this) + ' this claim' : ''}</title></rect>`;
    if (mode === 'this') { if (pf) s += `<rect x="${x}" y="${y}" width="${w * pf}" height="${h}" fill="var(--cob)" pointer-events="none"/>`; if (fr > pf) s += `<rect x="${x + w * pf}" y="${y}" width="${w * (fr - pf)}" height="${h}" fill="var(--gold)" pointer-events="none"/>`; }
    else { if (fr) s += `<rect x="${x}" y="${y}" width="${w * fr}" height="${h}" fill="var(--cob)" rx="1.5" pointer-events="none"/>`; if (moved) s += `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="${h - 2}" fill="none" stroke="var(--gold)" stroke-width="2.5" pointer-events="none"/>`; }
    if (isSel && tab === 'site') s += `<rect x="${x - 2}" y="${y - 2}" width="${w + 4}" height="${h + 4}" fill="none" stroke="var(--ink)" stroke-width="2.5" pointer-events="none"/>`;
    if (labR && moved && mode === 'this') s += `<text x="${x + w + 4}" y="${y + h / 2 + 4}" font-size="10" fill="var(--goldI)">+${money(F.this)}</text>`;
    return s;
  };
  // shared levels with no building (a podium): full width at their height
  for (const k of PODIUM) o += cell(fullX, rowY(k) + 1, fullW, lh - 2, 'LF|L' + k, (LFNAME || 'Lower floors') + ' Level ' + k);
  TOWERS.forEach((t, i) => {
    const x = lab + gap + i * (tw + gap + (labR ? labR / nT : 0));
    let topY;
    if (t.block) { const y = rowY(rows[0]); topY = y; o += cell(x, y + 1, tw, rows.length * lh - 2, t.id + '|*', `Building ${t.id}`); }
    else {
      topY = rowY(t.levels || (t.ug || t.gf ? 0 : -1));
      for (let k = t.min; k <= t.levels; k++) o += cell(x, rowY(k) + 1, tw, lh - 2, t.id + '|L' + k, `${BNAME[t.id] || 'Building ' + t.id} Level ${k}`);
      if (t.ug || t.gf) { const lv = t.ug ? 'UG' : 'GF'; o += cell(x, rowY(0) + 1, tw, lh - 2, t.id + '|' + lv, `Building ${t.id} ${lvName(lv)}`); }
      if (t.lg) o += cell(x, rowY(-1) + 1, tw, lh - 2, t.id + '|LG', `Building ${t.id} Lower Ground`);
    }
    o += `<text x="${x + tw / 2}" y="${topY - 8}" text-anchor="middle" style="font-family:'Space Grotesk',Inter,sans-serif" font-weight="600" font-size="${narrow || nT > 4 ? 13 : 16}" fill="var(--ink)">${nT > 6 ? esc(t.id) : esc(BNAME[t.id] && BNAME[t.id].length * (narrow || nT > 4 ? 13 : 16) * 0.56 <= tw + gap ? BNAME[t.id] : 'Building ' + t.id)}</text>`;
  });
  o += `<line x1="${lab}" x2="${W - labR}" y1="${ground}" y2="${ground}" stroke="var(--ink)" stroke-width="2"/>`;
  BASE.forEach((lv, j) => o += cell(fullX, pod(j) + 1, fullW, lh - 2, 'LF|' + lv, (LFNAME || 'Lower floors') + ' ' + lvName(lv)));
  const step = W < 420 ? 4 : lh < 13 ? 2 : 1;
  if (!TOWERS.every(t => t.block)) for (const k of rows) if (k >= 1 && (k === 1 || k % step === 0)) o += `<text x="${lab - 6}" y="${rowY(k) + lh / 2 + 4}" text-anchor="end" font-size="10.5" fill="var(--mute)">L${k}</text>`;
  if (rows.includes(0)) o += `<text x="${lab - 6}" y="${rowY(0) + lh / 2 + 4}" text-anchor="end" font-size="10.5" fill="var(--mute)">${TOWERS.some(t => t.ug) ? 'UG' : 'G'}</text>`;
  if (rows.includes(-1)) o += `<text x="${lab - 6}" y="${rowY(-1) + lh / 2 + 4}" text-anchor="end" font-size="10.5" fill="var(--mute)">LG</text>`;
  BASE.forEach((lv, j) => o += `<text x="${lab - 6}" y="${pod(j) + lh / 2 + 4}" text-anchor="end" font-size="10.5" fill="var(--mute)">${lv === 'GF' ? 'G' : lv}</text>`);
  svg.innerHTML = o;
}
// areas that aren't a level on the drawing (temps, metering, trays, general items, a part of the claim with no level…), as tiles
const drawnKey = k => { const [b, lv] = k.split('|'); if (b === 'LF') return BASE.includes(lv) || (/^L\d+$/.test(lv) && PODIUM.includes(+lv.slice(1)));
  const t = TOWERS.find(x => x.id === b); if (!t) return false; if (t.block) return true; return /^(L\d+|UG|LG|GF)$/.test(lv); };
const OTHER = () => Object.keys(R.levels).filter(k => !drawnKey(k)).sort((a, b) => { const g = k => k.startsWith('|') ? 0 : k.startsWith('LF|') ? 1 : 2; return g(a) - g(b) || a.localeCompare(b); })
  .map(k => { const [b, lv] = k.split('|'); const L = R.levels[k]; const nm = lv === 'OTHER' ? ([...new Set(R.lines.filter(x => (x.sec.bld || '') === b && x.sec.lv === lv).map(x => x.sec.title))].slice(0, 2).join(' · ') || 'Other') : lvName(lv);
    return [k, b === 'LF' ? nm + ' – lower floors' : b ? nm + ' – Building ' + b : nm, L]; });
