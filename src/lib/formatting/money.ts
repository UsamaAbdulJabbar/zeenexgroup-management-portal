import { toStr, type MoneyInput } from '@/lib/calculations';

/** Display only. Values are rounded with decimal.js first, so the UI never shows float artefacts. */
export function formatMoney(value: MoneyInput | null | undefined, currency = 'GBP'): string {
  if (value === null || value === undefined || value === '') return '—';
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(Number(toStr(value, 2)));
  } catch {
    return `${currency} ${toStr(value, 2)}`;
  }
}

export const formatPercent = (value: MoneyInput | null | undefined, dp = 2): string =>
  value === null || value === undefined || value === '' ? '—' : `${toStr(value, dp)}%`;

export const formatInt = (n: number | null | undefined) => (n === null || n === undefined ? '—' : new Intl.NumberFormat('en-GB').format(n));

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}
