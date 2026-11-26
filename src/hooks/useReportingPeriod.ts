import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/services/supabase/client';
import { resolveRange, type DateRange, type PeriodPreset, PERIOD_PRESETS } from '@/lib/dates/range';

/** Business reporting timezone. Phase 11 makes this editable from Settings (system_settings.reporting_timezone). */
export const REPORTING_TIMEZONE = 'Europe/London';

/**
 * Period + business filter state kept in the URL (?period=ytd&entity=<id>&from=&to=), so filters
 * survive navigation, refresh and sharing, and exports can read exactly the same values (spec 15.7).
 */
export function useReportingPeriod() {
  const tzQ = useQuery({ queryKey: ['reporting-timezone'], staleTime: 10 * 60_000, queryFn: async () => { const { data } = await supabase.from('system_settings').select('value').eq('key', 'reporting_timezone').maybeSingle(); return typeof data?.value === 'string' ? data.value : REPORTING_TIMEZONE; } });
  const tz = tzQ.data ?? REPORTING_TIMEZONE;
  const [params, setParams] = useSearchParams();
  const raw = params.get('period');
  const preset: PeriodPreset = PERIOD_PRESETS.some((p) => p.value === raw) ? (raw as PeriodPreset) : 'this_month';
  const entityId = params.get('entity') ?? 'all';
  const customFrom = params.get('from') ?? '';
  const customTo = params.get('to') ?? '';

  const { range, error } = React.useMemo<{ range: DateRange | null; error: string | null }>(() => {
    try { return { range: resolveRange(preset, { timeZone: tz, custom: { from: customFrom, to: customTo } }), error: null }; }
    catch (e) { return { range: null, error: (e as Error).message }; }
  }, [preset, customFrom, customTo, tz]);

  const update = (changes: Record<string, string | null>) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) { if (v === null || v === '') next.delete(k); else next.set(k, v); }
      return next;
    }, { replace: true });

  return {
    preset, entityId, customFrom, customTo, range, error,
    setPreset: (p: PeriodPreset) => update({ period: p }),
    setEntity: (id: string) => update({ entity: id === 'all' ? null : id }),
    setCustom: (from: string, to: string) => update({ from, to }),
  };
}
