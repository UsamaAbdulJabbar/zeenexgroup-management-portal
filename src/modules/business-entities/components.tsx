import { Badge } from '@/components/ui/card';
import { PLATFORMS, ENTITY_STATUSES, MDR_BASES } from '@/lib/validation/entity';
import type { EntityStatus } from '@/types/database';

export function StatusBadge({ status }: { status: EntityStatus }) {
  const tone = status === 'active' ? 'success' : status === 'inactive' ? 'neutral' : 'warning';
  return <Badge tone={tone}>{ENTITY_STATUSES.find((s) => s.value === status)?.label ?? status}</Badge>;
}

export const platformLabel = (p: string) => PLATFORMS.find((x) => x.value === p)?.label ?? p;
export const baseLabel = (b: string | null) => MDR_BASES.find((x) => x.value === b)?.label ?? b ?? '—';

export function EntityAvatar({ name, logo, size = 36 }: { name: string; logo?: string | null; size?: number }) {
  const style = { width: size, height: size };
  return logo
    ? <img src={logo} alt="" style={style} className="shrink-0 rounded-md border border-border bg-card object-contain" />
    : <div style={style} className="grid shrink-0 place-items-center rounded-md bg-primary/10 text-sm font-semibold text-primary" aria-hidden>{name.slice(0, 1).toUpperCase()}</div>;
}

export function InfoGrid({ items }: { items: { label: string; value: React.ReactNode }[] }) {
  return (
    <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{i.label}</dt>
          <dd className="mt-1 break-words text-sm">{i.value || <span className="text-muted-foreground">Not set</span>}</dd>
        </div>
      ))}
    </dl>
  );
}
