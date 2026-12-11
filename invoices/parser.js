/* Invoice reader: turns invoice text laid out in columns into job, supplier, invoice no., date, totals and item lines.
   Same rules as the office program's Python reader. Works in the browser (window.InvParser) and in Node. */
(function (root) {
  const JOB_RE = /\bOX[\s-]?(\d{2,3})\b/gi;
  const SITE_MAP = { OX57: ['parkes', 'parks st', 'parramatta'] };
  const NUM = String.raw`\$?-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;
  const numRe = () => new RegExp(String.raw`(?<![\w/.-])(` + NUM + String.raw`)(?![\w/-])`, 'g');
  const CODE_RE = /^\s{0,4}\*?([A-Z0-9][A-Z0-9\-./+#()*]{2,})\s{1,}(.*)$/;
  const STOP = /total|subtotal|sub total|gst|balance|amount due|bsb|acc|abn|page|freight|invoice|date|phone|tel|fax|po box|nsw|due/i;
  const HDR = /(Description|DESCRIPTION|Item Code|PART NUMBER|Part Number)/;
  const END = /(Total Excl|Sub-?\s?Total|SUBTOTAL|Subtotal|Sub Total|Sale Amt|Sale Amount|TOTAL GST|Total incl|Payment Terms|Payment Method|Notes:|NOTE:|Goods must be|Bank Details|Direct Debit)/i;
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const money = s => parseFloat(s.replace(/[$,]/g, ''));
  const r2 = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  const iso = (y, m, d) => { y = +y; if (y < 100) y += 2000; if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null; return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`; };

  function toDate(s) {
    let m;
    if ((m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$/))) return iso(m[3], +m[2], +m[1]);
    if ((m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[- ](\d{2,4})$/))) return iso(m[3], MON[m[2].toLowerCase()], +m[1]);
    return null;
  }
  function findDate(t) {
    const alt = String.raw`\d{1,2}/\d{1,2}/\d{2,4}|\d{1,2}-[A-Za-z]{3}-\d{2,4}|\d{1,2} [A-Z][a-z]{2} \d{4}|\d{1,2}\.\d{1,2}\.\d{4}`;
    let m = t.match(new RegExp(String.raw`(?:Invoice Date|INVOICE DATE|Date)[^\n]{0,40}?(` + alt + ')'));
    if (!m) m = t.match(/\n[^\n]*?(\d{1,2}-[A-Z]{3}-\d{2})/);
    if (!m) m = t.match(new RegExp('(' + alt + ')'));
    return m ? toDate(m[1]) : null;
  }
  function findInvNo(t, fname) {
    const pats = [/Tax Invoice No:\s*(\S+)/, /Invoice #\s+(\S+)/, /Invoice No:?\s+(\S+)/, /Tax Invoice (INV-\S+)/, /TAX INVOICE\s+(\d{5,})/,
      /\bINVOICE\s{2,}(\d+)/, /Invoice Number\s*\n.*?([A-Z]{1,4}-?\d{3,})/, /Credit Note Number[\s\S]{0,200}?(CN-\d+)/, /Invoice\s*(?:No|Number)[.:]?\s*\n?\s*(\S+)/, /invoice[^\n]{0,24}?\b([A-Z]{1,5}-?\d{3,})\b/i];
    t = t.replace(/[ \t]{2,}/g, m => m.length > 4 ? m : ' ');
    for (const p of pats) { const m = t.match(p); if (m && /\d/.test(m[1])) return m[1].replace(/:+$/, ''); }
    const m = (fname || '').match(/(\d{4,})/);
    return m ? m[1] : (fname || 'unknown');
  }
  function findAmount(t, labels) {
    for (const l of labels) {
      const m = t.match(new RegExp(l + String.raw`[^\n\d$-]{0,40}(` + NUM + ')', 'im'));
      if (m) return money(m[1]);
    }
    return null;
  }

  function parseLines(t) {
    const items = []; let last = null, on = false, row = -1;
    for (const ln of t.split('\n')) {
      row++;
      if (HDR.test(ln) && !/\d+\.\d\d\s*$/.test(ln)) { on = true; last = null; continue; }
      if (END.test(ln)) { on = false; last = null; continue; }
      if (!on) continue;
      const nums = [...ln.matchAll(numRe())];
      if (nums.length >= 2) {
        const vals = nums.map(n => money(n[1]));
        let total = vals[vals.length - 1];
        if (total <= 0) { last = null; continue; }
        const cands = vals.slice(0, -1), raws = nums.slice(0, -1).map(n => n[1]);
        let best = null, found = null;
        for (const per of [1, 100, 1000]) for (let i = 0; i < cands.length; i++) {
          const p = cands[i]; if (p <= 0) continue;
          for (let j = 0; j < cands.length; j++) {
            if (j === i || cands[j] <= 0) continue;
            const q = cands[j], net = q * p / per; let gst = false;
            if (Math.abs(net - total) <= Math.max(0.02, total * 0.005)) { /* exact */ }
            else if (Math.abs(net * 1.1 - total) <= Math.max(0.03, total * 0.005)) gst = true;
            else continue;
            if (gst && i === cands.length - 1 && Math.abs(p - total / 11) < 0.02) continue; // GST column
            const score = (raws[i].includes('.') ? 2 : 0) + (q === Math.trunc(q) ? 1 : 0) + (i > j ? 0.5 : 0) - (per !== 1 ? 1 : 0) + i * 0.01;
            if (!best || score > best[0]) best = [score, [q, p / per, p, per], gst ? r2(net) : total];
          }
        }
        if (best) { found = best[1]; total = best[2]; }
        if (!found && cands.some(c => Math.abs(c - total) < 0.01) && /[A-Za-z]{3}/.test(ln.slice(0, nums[0].index))) found = [1, total, total, 1];
        if (found) {
          let text = ln.slice(0, nums[0].index).trim(), src = ln, cut = nums[0].index;
          // quantity first: "30  FUSES  FUSES 80AMP BACK WIRED  $13.00  $390.00"
          if (!text && nums.length >= 3 && Math.abs(vals[0] - found[0]) < 1e-9) {
            const seg = ln.slice(nums[0].index + nums[0][0].length, nums[1].index).trim();
            if (/[A-Za-z]{3}/.test(seg)) { text = seg; src = seg; cut = seg.length; }
          }
          const m = src.match(CODE_RE);
          if (STOP.test(text) && !m) { last = null; continue; }
          let code = '', desc = '';
          if (m && (/\d/.test(m[1]) || (/[A-Z]/.test(m[1]) && m[1] === m[1].toUpperCase() && m[1].length >= 4))) {
            code = m[1].replace(/^[*#]+|[*#]+$/g, '');
            const start = src.length - m[2].length;
            desc = src.slice(start, cut).trim();
          } else desc = text;
          desc = desc.replace(/\s{2,}/g, ' ');
          if (!desc && !code) continue;
          last = { code, desc, qty: found[0], unit_price: r2(found[1], 4), line_total: r2(total), row };
          items.push(last); continue;
        }
      }
      if (last && /deliver|pick ?up|\d{1,2}\/\d{1,2}\/\d{2,4}|\b0\d{3}\s?\d{3}\s?\d{3}\b/i.test(ln)) { last = null; continue; }
      if (last && ln.trim() && !nums.length && ln.length - ln.trimStart().length >= 4 && last.desc.length < 80 && !STOP.test(ln)) {
        last.desc = (last.desc + ' ' + ln.trim().replace(/\s{2,}/g, ' ')).trim();
        if (last.desc.length > 60) last = null;
      } else if (ln.trim() && nums.length) last = null;
    }
    return items;
  }

  function findSupplier(t, suppliers) {
    const t1 = t.replace(/[ \t]+/g, ' '), low = t1.toLowerCase();
    for (const s of suppliers) if (s.keys.some(k => low.includes(k))) return s.name;
    const abns = [...t1.matchAll(/A\.?\s?B\.?\s?N\.?[:\s#-]*((?:\d\s?){11})/g)].map(m => m[1].replace(/\D/g, '')).filter(a => a !== '93158954600');
    for (const a of abns) { const s = suppliers.find(s => s.abn === a); if (s) return s.name; }
    return null;
  }

  function parseInvoice(t, fname, suppliers, siteMap) {
    const SM = siteMap || SITE_MAP;
    const rec = { filename: fname };
    if (t.split(/\s+/).filter(Boolean).length < 20) return { ...rec, unreadable: true };
    let jobs = [...new Set([...t.matchAll(JOB_RE)].map(m => 'OX' + m[1]))].sort(), how = 'reference';
    if (!jobs.length) {
      const low = t.toLowerCase();
      jobs = Object.keys(SM).filter(j => SM[j].some(k => k && low.includes(k)));
      how = jobs.length ? 'site address' : 'none';
    }
    const emails = (t.match(/[\w.+-]+@[\w-]+\.[\w.]+/g) || []).filter(e => !/oxford/i.test(e));
    const acc = emails.filter(e => /^(accounts?|ar|admin|invoic)/i.test(e));
    const out = { ...rec, supplier: suppliers ? findSupplier(t, suppliers) : null, jobs, job_match: how,
      job: jobs.length ? jobs[0] : 'Needs Review', invoice_no: findInvNo(t, fname), date: findDate(t),
      email: ((acc[0] || emails[0] || '') + '').replace(/\.$/, ''),
      subtotal: findAmount(t, ['Total Excl GST', 'Subtotal Ex GST', String.raw`Sub-?\s?Total:?`, 'Subtotal:?', String.raw`Sale Amt\.?:?`, String.raw`Sale Amount:?`, String.raw`^\s+.{0,100}\bTOTAL(?! AMOUNT| GST| AUD)`]),
      total: findAmount(t, ['Total incl GST', 'TOTAL AUD', String.raw`Total Amt\.?:`, String.raw`\bTOTAL:`, String.raw`\bTotal\b(?! Excl| GST| AUD)`, 'Balance Due:?', 'Amount Due:?']),
      lines: parseLines(t) };
    out.is_credit = isCredit(t, out);
    out.po = findPO(t);
    return out;
  }

  /* Rebuild column layout from PDF text pieces (pdf.js items: str, x, y, w), one page at a time.
     Returns {text, rows} where rows[k] lists the pieces on text line k, so a line can be found on the page again. */
  // Purchase order / customer order number, when the invoice shows one ("Your Order: OX57-TPS", "P/O Number OX63").
  function findPO(t) {
    const RE = /(?:your\s*(?:order|ref(?:erence)?|p\.?\/?o\.?)|p\.?\s*\/\s*o\.?\s*(?:no|number|#)?|purchase\s*order(?:\s*(?:no|number))?|cust(?:omer)?\s*(?:order|ref(?:erence)?)(?:\s*(?:no|number))?|order\s*(?:no|number|ref(?:erence)?))\.?\s*[:#]?\s+([A-Za-z0-9][A-Za-z0-9\/._-]{1,24})/i;
    for (const l of t.replace(/[ \t]{2,}/g, '  ').split('\n').slice(0, 60)) {
      const m = l.match(RE);
      if (m && /\d/.test(m[1]) && !/^(date|no|number|details|qty|sales|invoice)$/i.test(m[1])) return m[1].toUpperCase();
    }
    return '';
  }
  // A credit: the heading says so (credit note, credit adjustment, adjustment note, credit memo...) or the totals are negative.
  function isCredit(t, rec) {
    if (/CREDIT NOTE|Credit Note Number/.test(t)) return true;
    const head = t.split('\n').slice(0, 25).join('\n');
    if (/\b(credit\s*(note|adjustment|adj\.?|memo|invoice|claim|request)|adjustment\s*(note|invoice)|tax\s*credit|credit\s*no\.?\s*:)/i.test(head)) return true;
    const sub = rec && rec.subtotal, tot = rec && rec.total;
    return (typeof sub === 'number' && sub < 0) || (typeof tot === 'number' && tot < 0);
  }
  function layout(pages, tol) {
    tol = tol || 2.5;
    const out = [], rows = [];
    pages.forEach((items, pi) => {
      const its = items.filter(i => i.str && i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
      const lines = [];
      for (const it of its) {
        const L = lines.find(l => Math.abs(l.y - it.y) < tol);
        if (L) L.items.push(it); else lines.push({ y: it.y, items: [it] });
      }
      lines.sort((a, b) => b.y - a.y);
      const x0 = its.length ? Math.min(...its.map(i => i.x)) : 0;
      for (const l of lines) {
        l.items.sort((a, b) => a.x - b.x);
        let s = '', endX = -1e9;
        for (const it of l.items) {
          const col = Math.round((it.x - x0) / 4.3);
          const gap = it.x - endX;
          if (s.length) s += ' '.repeat(Math.max(gap > 1.5 ? 1 : 0, gap > 9 ? 2 : 0, col - s.length));
          else s = ' '.repeat(Math.max(0, col));
          s += it.str; endX = it.x + (it.w || 0);
        }
        out.push(s.replace(/\s+$/, '')); rows.push({ page: pi, y: l.y, items: l.items });
      }
      if (pi < pages.length - 1) { out.push('\f'); rows.push({ page: pi, y: 0, items: [] }); }
    });
    return { text: out.join('\n'), rows };
  }

  const api = { parseInvoice, parseLines, layout, findSupplier };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.InvParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
