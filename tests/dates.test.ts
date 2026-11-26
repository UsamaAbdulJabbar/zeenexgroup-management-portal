import { describe, it, expect } from 'vitest';
import { resolveRange, PERIOD_PRESETS, todayInTimezone } from '../src/lib/dates/range';

const noon = new Date('2026-11-18T12:00:00Z');
const r = (p: Parameters<typeof resolveRange>[0], tz = 'Europe/London', now = noon, custom?: any) =>
  resolveRange(p, { timeZone: tz, now, custom });

describe('period presets', () => {
  it('has exactly the 8 required options in order', () => {
    expect(PERIOD_PRESETS.map((p) => p.label)).toEqual([
      'Today', 'Yesterday', 'Last 7 Days', 'This Month', 'Last Month', 'Year to Date (YTD)', 'Last Year', 'Custom Date Range']);
  });
  it('resolves each preset (inclusive boundaries)', () => {
    expect(r('today')).toEqual({ from: '2026-11-18', to: '2026-11-18' });
    expect(r('yesterday')).toEqual({ from: '2026-11-17', to: '2026-11-17' });
    expect(r('last_7_days')).toEqual({ from: '2026-11-12', to: '2026-11-18' });   // 7 dates incl. today
    expect(r('this_month')).toEqual({ from: '2026-11-01', to: '2026-11-18' });
    expect(r('last_month')).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(r('ytd')).toEqual({ from: '2026-01-01', to: '2026-11-18' });
    expect(r('last_year')).toEqual({ from: '2025-01-01', to: '2025-12-31' });
  });
});

describe('timezone boundaries', () => {
  const lateUtc = new Date('2026-11-18T22:30:00Z');
  it('the same instant is a different calendar day per timezone', () => {
    expect(todayInTimezone(lateUtc, 'Europe/London')).toEqual({ y: 2026, m: 11, d: 18 });
    expect(todayInTimezone(lateUtc, 'Asia/Karachi')).toEqual({ y: 2026, m: 11, d: 19 });   // UTC+5
    expect(todayInTimezone(new Date('2026-11-18T03:00:00Z'), 'America/Los_Angeles')).toEqual({ y: 2026, m: 11, d: 17 });
  });
  it('presets use the reporting timezone, not the machine timezone', () => {
    expect(r('today', 'Asia/Karachi', lateUtc).from).toBe('2026-11-19');
    expect(r('today', 'Europe/London', lateUtc).from).toBe('2026-11-18');
  });
  it('handles BST/GMT: 23:30 UTC in summer is already tomorrow in London', () => {
    expect(r('today', 'Europe/London', new Date('2026-07-01T23:30:00Z')).from).toBe('2026-07-02');
  });
});

describe('calendar edge cases', () => {
  it('last month in January is December of the previous year', () => {
    expect(r('last_month', 'UTC', new Date('2026-01-05T10:00:00Z'))).toEqual({ from: '2025-12-01', to: '2025-12-31' });
  });
  it('last month handles leap-year February', () => {
    expect(r('last_month', 'UTC', new Date('2028-03-10T10:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(r('last_month', 'UTC', new Date('2027-03-10T10:00:00Z'))).toEqual({ from: '2027-02-01', to: '2027-02-28' });
  });
  it('last 7 days crosses a month boundary', () => {
    expect(r('last_7_days', 'UTC', new Date('2026-03-03T10:00:00Z'))).toEqual({ from: '2026-02-25', to: '2026-03-03' });
  });
  it('yesterday on 1 January is 31 December', () => {
    expect(r('yesterday', 'UTC', new Date('2026-01-01T10:00:00Z'))).toEqual({ from: '2025-12-31', to: '2025-12-31' });
  });
});

describe('custom range', () => {
  it('is inclusive and validated', () => {
    expect(r('custom', 'UTC', noon, { from: '2026-02-01', to: '2026-02-01' })).toEqual({ from: '2026-02-01', to: '2026-02-01' });
    expect(() => r('custom', 'UTC', noon, { from: '2026-02-02', to: '2026-02-01' })).toThrow();
    expect(() => r('custom', 'UTC', noon, { from: '2026-02-30', to: '2026-03-01' })).toThrow();
    expect(() => r('custom', 'UTC', noon, {})).toThrow();
  });
});
