import type { ReportColumn } from './types';
import { formatCell, toNumber } from './format';

const esc = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
/** CSV with raw numbers (no symbols) so it re-imports cleanly. Prefixed with a BOM for Excel UTF-8. */
export function buildCsv(columns: ReportColumn[], rows: Record<string, unknown>[]): string {
  const head = columns.map((c) => esc(c.header)).join(',');
  const body = rows.map((r) => columns.map((c) => {
    const v = r[c.key];
    if (v === null || v === undefined) return '';
    if (c.type === 'money' || c.type === 'percent' || c.type === 'decimal') return String(toNumber(v, 4) ?? '');
    return esc(c.type === 'date' ? String(v).slice(0, 10) : formatCell(v, c.type === 'int' ? 'int' : 'text').replace(/,/g, c.type === 'int' ? '' : ','));
  }).join(','));
  return '﻿' + [head, ...body].join('\r\n');
}
