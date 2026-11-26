import { toStr } from '@/lib/calculations';
import type { ColumnType } from './types';

const SYMBOL: Record<string, string> = { GBP: '£', USD: '$', EUR: '€', PKR: 'Rs ', CNY: '¥', AED: 'AED ' };
export const currencySymbol = (c: string) => SYMBOL[c] ?? `${c} `;

/** Number for Excel cells. Goes through decimal.js rounding first so no float artefacts reach the file. */
export function toNumber(v: unknown, dp = 2): number | null {
  if (v === null || v === undefined || v === '') return null;
  try { return Number(toStr(v as string | number, dp)); } catch { return null; }
}

/** Text for PDF / CSV / preview cells. */
export function formatCell(v: unknown, type: ColumnType = 'text', currency = 'GBP'): string {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'money': {
      const n = toNumber(v);
      if (n === null) return '';
      const s = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(n));
      return `${n < 0 ? '-' : ''}${currencySymbol(currency)}${s}`;
    }
    case 'percent': { const n = toNumber(v); return n === null ? '' : `${n.toFixed(2)}%`; }
    case 'decimal': { const n = toNumber(v, 4); return n === null ? '' : String(n); }
    case 'int': { const n = toNumber(v, 0); return n === null ? '' : new Intl.NumberFormat('en-GB').format(n); }
    case 'date': {
      const d = new Date(String(v).length === 10 ? `${v}T00:00:00` : String(v));
      return Number.isNaN(d.getTime()) ? String(v) : new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
    }
    default: return String(v);
  }
}

export const headerLabel = (c: { header: string; type?: ColumnType; currency?: string }, reportCurrency: string) =>
  c.type === 'money' ? `${c.header} (${c.currency ?? reportCurrency})` : c.header;

export const reportFileName = (title: string, entity: string, ext: string, at = new Date()) =>
  `${[title, entity].join(' ').replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '')}_${at.toISOString().slice(0, 10)}.${ext}`;
