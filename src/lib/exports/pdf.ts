import type { ReportChart, ReportDefinition } from './types';
import { formatCell, headerLabel } from './format';

const BRAND: [number, number, number] = [30, 58, 138];
const PALETTE: [number, number, number][] = [[30, 58, 138], [5, 150, 105], [217, 119, 6], [124, 58, 237], [220, 38, 38]];

/** Branded, multi-page, print-ready PDF (spec 16.5): header/footer on every page, page numbers, repeated table headings. */
export async function buildPdf(def: ReportDefinition): Promise<Blob> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableMod.default;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(); const H = doc.internal.pageSize.getHeight();
  const M = 36; let y = 0;

  const header = () => {
    doc.setFillColor(...BRAND); doc.rect(0, 0, W, 34, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.text('ZEENEX GROUP', M, 22);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.text(def.title, W - M, 22, { align: 'right' });
    doc.setTextColor(0);
  };
  const ensure = (need: number) => { if (y + need > H - 40) { doc.addPage(); header(); y = 52; } };

  header(); y = 56;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.text(def.title, M, y); y += 16;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(80);
  const meta = [`Business: ${def.entityLabel}`, `Period: ${def.periodLabel}`, `Currency: ${def.currency}`,
    `Generated: ${def.generatedAt.toLocaleString('en-GB')}${def.generatedBy ? ` by ${def.generatedBy}` : ''}`];
  doc.text(meta.join('   |   '), M, y); y += 12;
  if (def.filters.length) { doc.text(`Applied filters: ${def.filters.map((f) => `${f.label}: ${f.value}`).join('; ')}`, M, y, { maxWidth: W - 2 * M }); y += 14; }
  doc.setTextColor(0); y += 4;

  for (const [si, section] of def.sections.entries()) {
    if (si > 0 && (section.tables?.length || section.summary?.length)) ensure(120);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(...BRAND); ensure(30); doc.text(section.title, M, y); y += 8; doc.setTextColor(0);

    if (section.summary?.length) {
      const cols = 4; const cw = (W - 2 * M) / cols;
      section.summary.forEach((m, i) => {
        const col = i % cols; if (col === 0) ensure(40);
        const x = M + col * cw;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(100); doc.text(m.label, x, y + 10, { maxWidth: cw - 8 });
        doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(0);
        doc.text(formatCell(m.value, m.type, m.currency ?? def.currency) || '—', x, y + 25, { maxWidth: cw - 8 });
        if (col === cols - 1 || i === section.summary!.length - 1) y += 36;
      });
      y += 4;
    }
    for (const table of section.tables ?? []) {
      if (table.title) { ensure(40); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.text(table.title, M, y + 10); y += 14; }
      const body = table.rows.map((r) => table.columns.map((c) => formatCell(r[c.key], c.type, c.currency ?? def.currency)));
      const foot = table.totals ? [table.columns.map((c) => formatCell(table.totals![c.key], c.type, c.currency ?? def.currency))] : undefined;
      autoTable(doc, {
        startY: y, margin: { left: M, right: M, top: 48, bottom: 36 },
        head: [table.columns.map((c) => headerLabel(c, def.currency))], body, foot,
        showHead: 'everyPage', showFoot: 'lastPage', theme: 'grid',
        styles: { fontSize: 8, cellPadding: 3, overflow: 'linebreak', lineColor: [201, 209, 224], lineWidth: 0.4 },
        headStyles: { fillColor: [232, 237, 247], textColor: 20, fontStyle: 'bold' },
        footStyles: { fillColor: [232, 237, 247], textColor: 20, fontStyle: 'bold' },
        columnStyles: Object.fromEntries(table.columns.map((c, i) => [i, { halign: c.type && c.type !== 'text' && c.type !== 'date' ? 'right' : 'left' }])),
        didDrawPage: () => { header(); },
      });
      y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14;
    }
    for (const chart of section.charts ?? []) { ensure(190); y = drawChart(doc, chart, M, y, W - 2 * M) + 14; }
  }

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p); doc.setFontSize(8); doc.setTextColor(120); doc.setFont('helvetica', 'normal');
    doc.setDrawColor(200); doc.line(M, H - 28, W - M, H - 28);
    doc.text('Zeenex Group — Confidential. Generated from live database records.', M, H - 16);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 16, { align: 'right' });
  }
  return doc.output('blob');
}

/** Minimal vector bar/line chart (no canvas needed, works in the browser and in Node tests). Returns the new y. */
function drawChart(doc: import('jspdf').jsPDF, ch: ReportChart, x: number, y: number, w: number): number {
  const h = 150; const left = 46; const bottom = 18;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0); doc.text(ch.title, x, y + 10);
  const top = y + 20; const plotH = h - bottom - 10; const plotW = w - left - 8;
  const all = ch.series.flatMap((s) => s.values); const max = Math.max(0, ...all); const min = Math.min(0, ...all);
  const span = max - min || 1; const yOf = (v: number) => top + plotH - ((v - min) / span) * plotH;
  doc.setDrawColor(210); doc.setLineWidth(0.4); doc.setFontSize(7); doc.setTextColor(110); doc.setFont('helvetica', 'normal');
  for (let i = 0; i <= 4; i++) { const v = min + (span * i) / 4; const gy = yOf(v); doc.line(x + left, gy, x + left + plotW, gy); doc.text(v.toLocaleString('en-GB', { maximumFractionDigits: 0 }), x + left - 4, gy + 2, { align: 'right' }); }
  const n = Math.max(1, ch.labels.length); const step = plotW / n;
  ch.labels.forEach((l, i) => { if (n <= 16 || i % Math.ceil(n / 16) === 0) doc.text(l, x + left + step * i + step / 2, top + plotH + 10, { align: 'center' }); });
  ch.series.forEach((s, si) => {
    const [r, g, b] = PALETTE[si % PALETTE.length]; doc.setFillColor(r, g, b); doc.setDrawColor(r, g, b);
    if (ch.type === 'bar') {
      const bw = (step * 0.7) / ch.series.length;
      s.values.forEach((v, i) => { const x0 = x + left + step * i + step * 0.15 + bw * si; const y0 = yOf(Math.max(v, 0)); const y1 = yOf(Math.min(v, 0)); doc.rect(x0, y0, bw, Math.max(0.5, y1 - y0), 'F'); });
    } else {
      doc.setLineWidth(1.2);
      s.values.forEach((v, i) => { if (i === 0) return; doc.line(x + left + step * (i - 1) + step / 2, yOf(s.values[i - 1]), x + left + step * i + step / 2, yOf(v)); });
    }
    doc.setFillColor(r, g, b); doc.rect(x + left + si * 110, y + h + 2, 8, 8, 'F'); doc.setTextColor(60); doc.text(s.name, x + left + si * 110 + 11, y + h + 9);
  });
  return y + h + 14;
}
