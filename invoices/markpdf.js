/* Builds a copy of an invoice PDF with the price checks drawn on it: boxes round changed lines and notes in a widened right margin.
   The original pages are kept as they are; only marks are added. Browser: window.MarkPdf. Node: module.exports. */
(function (root) {
  async function build(PDFLib, bytes, marks, stamp, po) {
    const { PDFDocument, rgb, StandardFonts } = PDFLib;
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.HelveticaBold), thin = await doc.embedFont(StandardFonts.Helvetica);
    const RED = rgb(0.78, 0.08, 0.12), BLUE = rgb(0.08, 0.34, 0.77), GREEN = rgb(0.12, 0.6, 0.28), GREY = rgb(0.35, 0.38, 0.45);
    const GUT = 200, W = GUT - 24;
    const wrap = (t, f, s) => {
      const out = []; let line = '';
      for (const w of String(t).split(/\s+/)) {
        const tryL = line ? line + ' ' + w : w;
        if (f.widthOfTextAtSize(tryL, s) > W && line) { out.push(line); line = w; } else line = tryL;
      }
      if (line) out.push(line);
      return out;
    };
    const clean = s => String(s).replace(/[^\x20-\x7e]/g, '');
    doc.getPages().forEach((page, pi) => {
      const mb = page.getMediaBox();
      const right = mb.x + mb.width;
      page.setMediaBox(mb.x, mb.y, mb.width + GUT, mb.height);
      page.setCropBox(mb.x, mb.y, mb.width + GUT, mb.height);
      page.drawRectangle({ x: right, y: mb.y, width: GUT, height: mb.height, color: rgb(1, 1, 1) });
      page.drawLine({ start: { x: right + 4, y: mb.y + 20 }, end: { x: right + 4, y: mb.y + mb.height - 20 }, thickness: 0.6, color: rgb(0.85, 0.85, 0.88) });
      let floor = mb.y + mb.height - 24;
      if (pi === 0 && stamp) {
        for (const [k, l] of wrap(clean(stamp), font, 10).entries()) page.drawText(l, { x: right + 14, y: floor - k * 12, size: 10, font, color: GREY });
        floor -= wrap(clean(stamp), font, 10).length * 12 + 14;
      }
      for (const m of marks.filter(m => m.page === pi).sort((a, b) => b.y - a.y)) {
        if (m.kind !== 'check' && m.kind !== 'down') continue;
        const C = m.kind === 'check' ? RED : BLUE;
        page.drawRectangle({ x: m.x0 - 3, y: m.y - 3, width: m.x1 - m.x0 + 6, height: m.h + 5, borderColor: C, borderWidth: 1.4, color: C, opacity: 0.12, borderOpacity: 0.9 });
        const head = wrap(clean(m.text1), font, 10), sub = wrap(clean(m.text2), thin, 8);
        const top = Math.min(m.y + m.h, floor);
        page.drawLine({ start: { x: m.x1 + 3, y: m.y + m.h / 2 }, end: { x: right + 12, y: top - 4 }, thickness: 1, color: C, opacity: 0.8 });
        head.forEach((l, k) => page.drawText(l, { x: right + 14, y: top - 8 - k * 12, size: 10, font, color: C }));
        sub.forEach((l, k) => page.drawText(l, { x: right + 14, y: top - 8 - head.length * 12 - k * 10, size: 8, font: thin, color: GREY }));
        floor = top - 8 - head.length * 12 - sub.length * 10 - 10;
      }
    });
    if (po && po.po) await poBox(PDFLib, doc, po);
    return doc.save();
  }
  /* Adds a green band above the first page: APPROVED, who, when, and the PM's comment. The page itself is not covered. */
  async function approve(PDFLib, bytes, line, comment, po) {
    const { PDFDocument, rgb, StandardFonts } = PDFLib;
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const bold = await doc.embedFont(StandardFonts.HelveticaBold), thin = await doc.embedFont(StandardFonts.Helvetica);
    const clean = s => String(s || '').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
    const page = doc.getPages()[0], mb = page.getMediaBox(), BAND = comment ? 58 : 40;
    page.setMediaBox(mb.x, mb.y, mb.width, mb.height + BAND);
    page.setCropBox(mb.x, mb.y, mb.width, mb.height + BAND);
    const top = mb.y + mb.height, G = rgb(0.07, 0.5, 0.22);
    page.drawRectangle({ x: mb.x, y: top, width: mb.width, height: BAND, color: rgb(0.9, 0.97, 0.91) });
    page.drawRectangle({ x: mb.x + 10, y: top + BAND - 32, width: 82, height: 22, borderColor: G, borderWidth: 1.5 });
    page.drawText('APPROVED', { x: mb.x + 17, y: top + BAND - 26, size: 12, font: bold, color: G });
    page.drawText(clean(line), { x: mb.x + 104, y: top + BAND - 26, size: 11, font: bold, color: G });
    if (comment) {
      let c = clean('Comment: ' + comment);
      while (c.length > 4 && thin.widthOfTextAtSize(c, 9) > mb.width - 24) c = c.slice(0, -2);
      if (c.length < clean('Comment: ' + comment).length) c = c.slice(0, -1) + '...';
      page.drawText(c, { x: mb.x + 12, y: top + 10, size: 9, font: thin, color: rgb(0.2, 0.25, 0.3) });
    }
    if (po && po.po) await poBox(PDFLib, doc, po);
    return doc.save();
  }
  /* A blue "Oxford PO" box in the top-right corner of page 1, on top of the invoice. */
  async function poBox(PDFLib, doc, po) {
    const { rgb, StandardFonts } = PDFLib;
    const bold = await doc.embedFont(StandardFonts.HelveticaBold), thin = await doc.embedFont(StandardFonts.Helvetica);
    const clean = s => String(s || '').replace(/[^\x20-\x7e]/g, '').trim();
    const page = doc.getPages()[0], mb = page.getCropBox ? page.getCropBox() : page.getMediaBox(), B = rgb(0.11, 0.31, 0.57);
    const t1 = 'OXFORD PO', t2 = clean(po.po), t3 = po.job ? 'Job ' + clean(po.job) : '';
    const w = Math.max(bold.widthOfTextAtSize(t2, 15), thin.widthOfTextAtSize(t1, 8), thin.widthOfTextAtSize(t3, 8)) + 20, h = t3 ? 44 : 34;
    const x = mb.x + mb.width - w - 12, y = mb.y + mb.height - h - 12;
    page.drawRectangle({ x, y, width: w, height: h, color: rgb(1, 1, 1), opacity: 0.92, borderColor: B, borderWidth: 1.6 });
    page.drawText(t1, { x: x + (w - thin.widthOfTextAtSize(t1, 8)) / 2, y: y + h - 11, size: 8, font: thin, color: B });
    page.drawText(t2, { x: x + (w - bold.widthOfTextAtSize(t2, 15)) / 2, y: y + h - 27, size: 15, font: bold, color: B });
    if (t3) page.drawText(t3, { x: x + (w - thin.widthOfTextAtSize(t3, 8)) / 2, y: y + 6, size: 8, font: thin, color: B });
  }
  const api = { build, approve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MarkPdf = api;
})(typeof window !== 'undefined' ? window : globalThis);
