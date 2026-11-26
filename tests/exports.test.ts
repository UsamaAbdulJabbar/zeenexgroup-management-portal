import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { buildXlsx, buildPdf, buildCsv, type ReportDefinition } from '../src/lib/exports';

const def: ReportDefinition = {
  title: 'Monthly Sales Report', entityLabel: 'Zeepets', periodLabel: '01 Nov 2026 – 30 Nov 2026', currency: 'GBP',
  filters: [{ label: 'Order status', value: 'All' }], generatedAt: new Date('2026-11-30T10:00:00Z'),
  sections: [
    { sheetName: 'Sales Summary', title: 'Summary', summary: [{ label: 'Revenue', value: '1234.5', type: 'money' }, { label: 'Orders', value: 3, type: 'int' }],
      charts: [{ title: 'Revenue', type: 'bar', labels: ['A', 'B'], series: [{ name: 'GBP', values: [10, -5] }] }] },
    { sheetName: 'Order Details', title: 'Orders', tables: [{ columns: [
      { key: 'd', header: 'Date', type: 'date' }, { key: 'n', header: 'Order', type: 'text' }, { key: 'p', header: 'Profit', type: 'money' }],
      rows: [{ d: '2026-11-02', n: '#1001', p: '4.10' }, { d: '2026-11-03', n: '#1002', p: '-1.25' }], totals: { n: 'Total', p: '2.85' } }] },
  ],
};

describe('exports', () => {
  it('writes a real xlsx with sheets, numeric cells, totals and metadata', async () => {
    const blob = await buildXlsx(def);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await blob.arrayBuffer());
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Sales Summary', 'Order Details']);
    const ws = wb.getWorksheet('Order Details')!;
    const flat: unknown[] = []; ws.eachRow((r) => r.eachCell((c) => flat.push(c.value)));
    expect(flat).toContain('Zeepets'); expect(flat).toContain('Profit (GBP)'); expect(flat).toContain(4.1); expect(flat).toContain(-1.25); expect(flat).toContain(2.85);
  });
  it('writes a multi-section PDF', async () => {
    const blob = await buildPdf(def);
    const head = new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 5));
    expect(head).toBe('%PDF-'); expect(blob.size).toBeGreaterThan(2000);
  });
  it('writes CSV with raw numbers and BOM', () => {
    const csv = buildCsv(def.sections[1].tables![0].columns, def.sections[1].tables![0].rows);
    expect(csv.startsWith('﻿')).toBe(true); expect(csv).toContain('2026-11-02,#1001,4.1');
  });
});
