import type { ReportDefinition, ReportTable } from './types';
import { formatCell, headerLabel, toNumber } from './format';

const BRAND = 'FF1E3A8A';   // deep blue
const HEAD_FILL = 'FFE8EDF7';
const BORDER = { style: 'thin' as const, color: { argb: 'FFC9D1E0' } };
const NUMFMT = { money: '#,##0.00;[Red]-#,##0.00', percent: '0.00"%"', int: '#,##0', decimal: '0.0000', date: 'dd mmm yyyy' } as const;

/** Real .xlsx with branding, headers, borders, formats, totals, auto-filter and auto-sized columns (spec 16.4). Lazy-loaded. */
export async function buildXlsx(def: ReportDefinition): Promise<Blob> {
  const { Workbook } = await import('exceljs');
  const wb = new Workbook();
  wb.creator = 'Zeenex Group Portal';
  wb.created = def.generatedAt;

  const used = new Set<string>();
  const sheetName = (n: string) => {
    let s = n.replace(/[\[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet';
    let i = 2; const base = s;
    while (used.has(s.toLowerCase())) s = `${base.slice(0, 28)} ${i++}`;
    used.add(s.toLowerCase()); return s;
  };

  for (const section of def.sections) {
    const ws = wb.addWorksheet(sheetName(section.sheetName), { views: [{ state: 'frozen', ySplit: 0 }] });
    const maxCols = Math.max(4, ...(section.tables ?? []).map((t) => t.columns.length));
    const widths: number[] = Array.from({ length: maxCols }, () => 12);
    const bump = (i: number, text: string) => { widths[i] = Math.min(60, Math.max(widths[i], text.length + 2)); };

    // Brand band
    ws.mergeCells(1, 1, 1, maxCols);
    const brand = ws.getCell(1, 1);
    brand.value = 'ZEENEX GROUP'; brand.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    brand.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BRAND } };
    ws.getRow(1).height = 24; brand.alignment = { vertical: 'middle', indent: 1 };

    ws.getCell(2, 1).value = `${def.title} — ${section.title}`; ws.getCell(2, 1).font = { bold: true, size: 13 };
    const meta: [string, string][] = [
      ['Business', def.entityLabel], ['Period', def.periodLabel], ['Reporting currency', def.currency],
      ['Generated', def.generatedAt.toLocaleString('en-GB') + (def.generatedBy ? ` by ${def.generatedBy}` : '')],
      ...def.filters.map((f) => [f.label, f.value] as [string, string]),
    ];
    let r = 3;
    for (const [k, v] of meta) { ws.getCell(r, 1).value = k; ws.getCell(r, 1).font = { bold: true, color: { argb: 'FF475569' } }; ws.getCell(r, 2).value = v; bump(0, k); r++; }
    r++;

    if (section.summary?.length) {
      ws.getCell(r, 1).value = 'Summary'; ws.getCell(r, 1).font = { bold: true, size: 12, color: { argb: BRAND } }; r++;
      for (const m of section.summary) {
        const label = m.type === 'money' ? `${m.label} (${m.currency ?? def.currency})` : m.label;
        ws.getCell(r, 1).value = label; bump(0, label);
        const c = ws.getCell(r, 2);
        const t = m.type ?? 'text';
        if (t === 'text' || t === 'date') c.value = formatCell(m.value, t); else { c.value = toNumber(m.value, t === 'decimal' ? 4 : t === 'int' ? 0 : 2); c.numFmt = NUMFMT[t]; }
        c.font = { bold: true }; c.alignment = { horizontal: 'right' };
        ws.getCell(r, 1).border = { bottom: BORDER }; c.border = { bottom: BORDER };
        r++;
      }
      r++;
    }

    for (const table of section.tables ?? []) r = writeTable(ws, table, r, def.currency, bump) + 1;
    ws.columns = widths.map((w, i) => ({ width: section.tables?.flatMap((t) => t.columns)[i]?.width ?? w }));
    ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

function writeTable(ws: import('exceljs').Worksheet, t: ReportTable, startRow: number, currency: string, bump: (i: number, s: string) => void): number {
  let r = startRow;
  if (t.title) { ws.getCell(r, 1).value = t.title; ws.getCell(r, 1).font = { bold: true, size: 12, color: { argb: BRAND } }; r++; }
  const headRow = r;
  t.columns.forEach((c, i) => {
    const cell = ws.getCell(r, i + 1);
    const label = headerLabel(c, currency);
    cell.value = label; bump(i, label);
    cell.font = { bold: true }; cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } };
    cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
    cell.alignment = { horizontal: c.type && c.type !== 'text' && c.type !== 'date' ? 'right' : 'left', wrapText: true, vertical: 'middle' };
  });
  r++;
  const writeRow = (row: Record<string, unknown>, bold = false) => {
    t.columns.forEach((c, i) => {
      const cell = ws.getCell(r, i + 1);
      const v = row[c.key]; const type = c.type ?? 'text';
      if (v === null || v === undefined || v === '') cell.value = null;
      else if (type === 'text') { cell.value = String(v); bump(i, String(v)); }
      else if (type === 'date') { const d = new Date(`${String(v).slice(0, 10)}T00:00:00Z`); cell.value = Number.isNaN(d.getTime()) ? String(v) : d; cell.numFmt = NUMFMT.date; bump(i, '00 Mmm 0000'); }
      else { cell.value = toNumber(v, type === 'decimal' ? 4 : type === 'int' ? 0 : 2); cell.numFmt = NUMFMT[type]; cell.alignment = { horizontal: 'right' }; bump(i, formatCell(v, type, c.currency ?? currency)); }
      cell.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (bold) cell.font = { bold: true };
    });
    r++;
  };
  for (const row of t.rows) writeRow(row);
  if (t.totals) {
    const start = r; writeRow(t.totals, true);
    t.columns.forEach((_, i) => { ws.getCell(start, i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEAD_FILL } }; });
  }
  if (t.rows.length) ws.autoFilter = { from: { row: headRow, column: 1 }, to: { row: headRow + t.rows.length, column: t.columns.length } };
  return r;
}
