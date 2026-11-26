import { Input, Select } from '@/components/ui/form';
import { PERIOD_PRESETS, type PeriodPreset } from '@/lib/dates/range';
import { useEntities } from '@/modules/business-entities/hooks';
import type { useReportingPeriod } from '@/hooks/useReportingPeriod';
import { formatDate } from '@/lib/formatting/money';

/** Shared by Dashboard now and Sales Performance / Reports later, so the filters are identical everywhere. */
export function PeriodFilter({ state }: { state: ReturnType<typeof useReportingPeriod> }) {
  const entities = useEntities();
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
      <label className="space-y-1 text-xs font-medium text-muted-foreground">Reporting period
        <Select className="mt-1 w-full text-foreground sm:w-52" value={state.preset} onChange={(e) => state.setPreset(e.target.value as PeriodPreset)}>
          {PERIOD_PRESETS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
        </Select></label>
      {state.preset === 'custom' && <>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">From
          <Input type="date" className="mt-1 text-foreground" value={state.customFrom} max={state.customTo || undefined} onChange={(e) => state.setCustom(e.target.value, state.customTo)} /></label>
        <label className="space-y-1 text-xs font-medium text-muted-foreground">To
          <Input type="date" className="mt-1 text-foreground" value={state.customTo} min={state.customFrom || undefined} onChange={(e) => state.setCustom(state.customFrom, e.target.value)} /></label>
      </>}
      <label className="space-y-1 text-xs font-medium text-muted-foreground">Business
        <Select className="mt-1 w-full text-foreground sm:w-52" value={state.entityId} onChange={(e) => state.setEntity(e.target.value)}>
          <option value="all">All Businesses</option>
          {(entities.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select></label>
      {state.range && <p className="pb-2 text-xs text-muted-foreground">{formatDate(state.range.from)} – {formatDate(state.range.to)}</p>}
    </div>
  );
}
