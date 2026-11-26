import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Flag, RotateCcw, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useReportingPeriod } from '@/hooks/useReportingPeriod';
import { formatInt, formatMoney } from '@/lib/formatting/money';
import { PeriodFilter } from '@/modules/dashboard/PeriodFilter';
import * as a from '@/modules/dashboard/analytics';

type Metric = 'order_profit' | 'net_revenue' | 'orders';
const METRICS: { key: Metric; label: string }[] = [{ key: 'order_profit', label: 'Net profit' }, { key: 'net_revenue', label: 'Sales (net revenue)' }, { key: 'orders', label: 'Orders' }];
const COLORS = ['#0A84FF', '#FF375F', '#30D158', '#FF9F0A', '#BF5AF2', '#64D2FF'];

interface Racer { id: string; name: string; value: number; orders: number; profit: number; revenue: number }

export default function RaceCoursePage() {
  const f = useReportingPeriod(); const r = f.range; const from = r?.from ?? '', to = r?.to ?? '';
  const [metric, setMetric] = React.useState<Metric>('order_profit');
  const [run, setRun] = React.useState(0); // bumps to replay the race
  const [started, setStarted] = React.useState(false);

  const q = useQuery({
    queryKey: ['race', from, to], enabled: !!r, refetchInterval: 60_000,
    queryFn: () => a.entityTrend(from, to, null, 'month'),
  });

  const racers = React.useMemo<Racer[]>(() => {
    const m = new Map<string, Racer>();
    for (const row of q.data ?? []) {
      const x = m.get(row.entity_id) ?? { id: row.entity_id, name: row.entity_name, value: 0, orders: 0, profit: 0, revenue: 0 };
      x.orders += Number(row.orders); x.profit += Number(row.order_profit); x.revenue += Number(row.net_revenue); m.set(row.entity_id, x);
    }
    return [...m.values()].map((x) => ({ ...x, value: metric === 'orders' ? x.orders : metric === 'net_revenue' ? x.revenue : x.profit }));
  }, [q.data, metric]);

  const max = Math.max(...racers.map((x) => x.value), 0);
  const ranked = [...racers].sort((p, o) => o.value - p.value);
  const fmt = (v: number) => (metric === 'orders' ? formatInt(v) : formatMoney(v));

  // Horses wait at the gate, then run to their position (replays on data/metric change or Restart).
  React.useEffect(() => {
    if (!q.data) return;
    setStarted(false); const t = setTimeout(() => setStarted(true), 350); return () => clearTimeout(t);
  }, [q.data, metric, run]);

  const pos = (v: number) => (max > 0 && v > 0 ? 4 + (v / max) * 82 : 4);
  const leader = ranked[0]; const gap = ranked.length > 1 ? ranked[0].value - ranked[1].value : 0;

  return (
    <div className="space-y-5">
      <PageHeader title="Race Course" description="Which business is winning? Horses run by profit, sales or orders for the selected period."
        actions={<Button variant="outline" onClick={() => setRun((n) => n + 1)}><RotateCcw className="h-4 w-4" /> Restart race</Button>} />
      <Card className="p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <PeriodFilter state={f} />
          <div className="inline-flex rounded-full bg-muted p-1" role="tablist">
            {METRICS.map((m) => (
              <button key={m.key} role="tab" aria-selected={metric === m.key} onClick={() => setMetric(m.key)}
                className={`rounded-full px-4 py-1.5 text-sm font-medium transition ${metric === m.key ? 'bg-background shadow-sm' : 'text-muted-foreground'}`}>{m.label}</button>
            ))}
          </div>
        </div>
      </Card>

      {f.error ? <ErrorState message={f.error} /> : q.isError ? <ErrorState message={(q.error as Error).message} /> : q.isLoading ? <Skeleton className="h-72 w-full" /> : (
        <>
          {leader && leader.value > 0 && (
            <Card className="flex items-center gap-3 p-4">
              <Trophy className="h-6 w-6 text-amber-500" />
              <div className="text-sm"><b>{leader.name}</b> is leading with <b>{fmt(leader.value)}</b>
                {ranked.length > 1 && <> — ahead by <b>{fmt(gap)}</b></>}.</div>
            </Card>
          )}

          <div className="overflow-hidden rounded-3xl border bg-gradient-to-b from-emerald-600 to-emerald-800 p-3 shadow-lg sm:p-5">
            <div className="relative">
              <div className="pointer-events-none absolute bottom-0 right-[6%] top-0 w-3 rounded-sm opacity-90"
                style={{ backgroundImage: 'repeating-conic-gradient(#fff 0% 25%, #111 0% 50%)', backgroundSize: '12px 12px' }} />
              <div className="pointer-events-none absolute right-[3%] top-[-6px] flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-white/90"><Flag className="h-3 w-3" />Finish</div>
              <div className="space-y-2">
                {racers.length === 0 && <div className="py-16 text-center text-sm text-white/80">No orders in this period yet. The horses are still at the gate.</div>}
                {racers.map((x, i) => {
                  const rank = ranked.findIndex((y) => y.id === x.id) + 1;
                  const left = started ? pos(x.value) : 1;
                  return (
                    <div key={x.id} className="relative h-20 rounded-2xl bg-white/10 ring-1 ring-white/20 sm:h-24"
                      style={{ backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 calc(10% - 1px), rgba(255,255,255,.12) calc(10% - 1px) 10%)' }}>
                      <div className="absolute left-3 top-1.5 rounded-full bg-black/35 px-2.5 py-0.5 text-xs font-semibold text-white backdrop-blur">{x.name}</div>
                      <div className="absolute top-1/2 -translate-y-1/2 transition-[left] ease-out"
                        style={{ left: `${left}%`, transitionDuration: started ? `${2600 + i * 500}ms` : '0ms' }}>
                        <div className="flex -translate-x-1/2 flex-col items-center">
                          <span className="mb-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold text-white shadow" style={{ background: COLORS[i % COLORS.length] }}>
                            {rank === 1 && x.value > 0 ? '👑 ' : ''}{fmt(x.value)}
                          </span>
                          <span className="race-gallop select-none text-5xl leading-none sm:text-6xl" style={{ display: 'inline-block', transform: 'scaleX(-1)', filter: 'drop-shadow(0 4px 3px rgba(0,0,0,.35))' }} aria-label={`${x.name} horse`}>🐎</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <Card className="p-4">
            <div className="mb-3 text-sm font-semibold">Leaderboard</div>
            <div className="space-y-2">
              {ranked.map((x, i) => (
                <div key={x.id} className="flex items-center gap-3 rounded-2xl bg-muted/50 px-3 py-2.5">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-background text-sm font-bold shadow-sm">{['🥇', '🥈', '🥉'][i] ?? i + 1}</div>
                  <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{x.name}</div>
                    <div className="text-xs text-muted-foreground">{formatInt(x.orders)} orders · sales {formatMoney(x.revenue)} · profit {formatMoney(x.profit)}</div></div>
                  <div className="text-right text-sm font-bold">{fmt(x.value)}</div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
