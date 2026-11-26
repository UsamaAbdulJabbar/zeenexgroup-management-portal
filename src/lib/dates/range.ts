/**
 * Reporting-period presets (spec parts 6.2 / 15.1-15.2). The labels are the exact strings required.
 * "Today" etc. are evaluated in the configured reporting timezone, NOT the browser's, so the same
 * period is returned for every user. All ranges are INCLUSIVE calendar dates (YYYY-MM-DD).
 */
export const PERIOD_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 Days' },
  { value: 'this_month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'ytd', label: 'Year to Date (YTD)' },
  { value: 'last_year', label: 'Last Year' },
  { value: 'custom', label: 'Custom Date Range' },
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]['value'];

export interface DateRange { from: string; to: string }
interface YMD { y: number; m: number; d: number }

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const fmt = ({ y, m, d }: YMD) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;

/** Calendar date of `now` in the given IANA timezone. */
export function todayInTimezone(now: Date, timeZone: string): YMD {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

const addDays = (v: YMD, n: number): YMD => {
  const dt = new Date(Date.UTC(v.y, v.m - 1, v.d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
};
const lastDayOfMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export const isValidDateString = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && fmt(addDays({ y: +s.slice(0, 4), m: +s.slice(5, 7), d: +s.slice(8, 10) }, 0)) === s;

export function resolveRange(preset: PeriodPreset, opts: { timeZone: string; now?: Date; custom?: Partial<DateRange> }): DateRange {
  const t = todayInTimezone(opts.now ?? new Date(), opts.timeZone);
  switch (preset) {
    case 'today': return { from: fmt(t), to: fmt(t) };
    case 'yesterday': { const y = addDays(t, -1); return { from: fmt(y), to: fmt(y) }; }
    case 'last_7_days': return { from: fmt(addDays(t, -6)), to: fmt(t) };       // 7 dates including today
    case 'this_month': return { from: fmt({ ...t, d: 1 }), to: fmt(t) };
    case 'last_month': {
      const y = t.m === 1 ? t.y - 1 : t.y; const m = t.m === 1 ? 12 : t.m - 1;
      return { from: fmt({ y, m, d: 1 }), to: fmt({ y, m, d: lastDayOfMonth(y, m) }) };
    }
    case 'ytd': return { from: fmt({ y: t.y, m: 1, d: 1 }), to: fmt(t) };
    case 'last_year': return { from: fmt({ y: t.y - 1, m: 1, d: 1 }), to: fmt({ y: t.y - 1, m: 12, d: 31 }) };
    case 'custom': {
      const { from, to } = opts.custom ?? {};
      if (!from || !to || !isValidDateString(from) || !isValidDateString(to)) throw new Error('Choose a start and end date');
      if (from > to) throw new Error('Start date must be on or before the end date');
      return { from, to };
    }
  }
}
