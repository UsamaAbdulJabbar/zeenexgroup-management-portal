import { TasksSummaryCard } from '@/modules/tasks/TasksSummaryCard';
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { supabase, errorMessage } from '@/services/supabase/client';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useReportingPeriod } from '@/hooks/useReportingPeriod';
import { formatInt, formatMoney } from '@/lib/formatting/money';
import { dec } from '@/lib/calculations';
import { cn } from '@/lib/utils';
import type { EntityPerformance, PeriodKpis } from '@/types/database';
import { PeriodFilter } from './PeriodFilter';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { buildPdf, downloadBlob, MIME, reportFileName } from '@/lib/exports';
import { formatDate } from '@/lib/formatting/money';
import { BarCard, LineCard, PieCard, num } from './charts';
import * as an from './analytics';

type Money = string | number;
const CUR = 'GBP';   // reporting currency; configurable in Settings (Phase 11)

function Kpi({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'good' | 'bad' }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn('tabular mt-1.5 text-xl font-semibold tracking-tight', tone === 'good' && 'text-success', tone === 'bad' && 'text-destructive')}>{value}</p>
      {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </Card>
  );
}
const tone = (v: Money) => (dec(v).isNegative() ? 'bad' : dec(v).isZero() ? undefined : 'good') as 'good' | 'bad' | undefined;

type SortKey = 'entity_name' | 'orders' | 'revenue' | 'supplier_costs' | 'expenses' | 'net_profit';

export default function DashboardPage() {
  const f = useReportingPeriod();
  const entity = f.entityId === 'all' ? null : f.entityId;
  const range = f.range;

  const kpis = useQuery({
    queryKey: ['kpis', range?.from, range?.to, entity], enabled: !!range,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_period_kpis', { p_from: range!.from, p_to: range!.to, p_entity: entity });
      if (error) throw new Error(error.message);
      return data as PeriodKpis;
    },
  });
  const perf = useQuery({
    queryKey: ['entity-performance', range?.from, range?.to], enabled: !!range,
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_entity_performance', { p_from: range!.from, p_to: range!.to });
      if (error) throw new Error(error.message);
      return data as EntityPerformance[];
    },
  });

  const [sort, setSort] = React.useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'net_profit', dir: -1 });
  const rows = React.useMemo(() => {
    const list = (perf.data ?? []).filter((r) => !entity || r.entity_id === entity);
    return [...list].sort((a, b) => {
      const A = a[sort.key], B = b[sort.key];
      return (sort.key === 'entity_name' ? String(A).localeCompare(String(B)) : dec(A).comparedTo(dec(B))) * sort.dir;
    });
  }, [perf.data, sort, entity]);
  const head = (key: SortKey, label: string, right = true) => (
    <TH className={right ? 'text-right' : ''} aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : -1 }))}>
        {label}{sort.key === key && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </TH>);

  const k = kpis.data; const from = range?.from ?? '', to = range?.to ?? ''; const en = !!range; const grain = range ? an.grainFor(from, to) : 'day';
  const tr = useQuery({ queryKey: ['d-trend', from, to, entity, grain], enabled: en, queryFn: () => an.trend(from, to, entity, grain) });
  const ex = useQuery({ queryKey: ['d-exp', from, to, entity], enabled: en, queryFn: () => an.expenseBreakdown(from, to, entity) });
  const sd = useQuery({ queryKey: ['d-sd', from, to], enabled: en, queryFn: () => an.shareholderDistribution(from, to) });
  const up = useQuery({ queryKey: ['d-up', entity], queryFn: () => an.upcoming(entity) });
  const loss = useQuery({ queryKey: ['d-loss', from, to, entity], enabled: en, queryFn: () => an.lossOrders(from, to, entity) });
  const pend = useQuery({ queryKey: ['d-pend'], queryFn: an.pendingPayments });
  const td = (tr.data ?? []).map((x) => ({ period: x.period, revenue: num(x.net_revenue), profit: num(x.order_profit), orders: x.orders }));
  const exportPdf = async () => { if (!k || !range) return;
    const m = (label: string, value: Money) => ({ label, value, type: 'money' as const });
    downloadBlob(await buildPdf({ title: 'Dashboard Summary', entityLabel: entity ? (perf.data?.find((r) => r.entity_id === entity)?.entity_name ?? 'Business') : 'All Businesses', periodLabel: `${range.from} – ${range.to}`, filters: [{ label: 'Period', value: `${range.from} – ${range.to}` }], currency: CUR, generatedAt: new Date(),
      sections: [{ sheetName: 'Dashboard', title: 'Dashboard Summary', summary: [{ label: 'Total orders', value: k.total_orders, type: 'int' }, m('Gross sales', k.gross_sales), m('VAT collected', k.vat_collected), m('Net sales revenue', k.net_sales_revenue), m('Product costs', k.product_costs), m('Shipping costs', k.shipping_costs), m('MDR', k.mdr), m('Payment fees', k.processing_fees), m('Refunds', k.refunds), m('Order profit', k.order_profit), m('Operating expenses', k.operating_expenses), m('Net business profit', k.net_business_profit)],
        charts: [{ title: 'Revenue & profit', type: 'line', labels: td.map((x) => x.period), series: [{ name: 'Revenue', values: td.map((x) => x.revenue) }, { name: 'Profit', values: td.map((x) => x.profit) }], unit: 'money' }],
        tables: [{ title: 'Business performance', columns: [{ key: 'entity_name', header: 'Business' }, { key: 'orders', header: 'Orders', type: 'int' }, { key: 'revenue', header: 'Revenue', type: 'money' }, { key: 'supplier_costs', header: 'Supplier costs', type: 'money' }, { key: 'expenses', header: 'Expenses', type: 'money' }, { key: 'net_profit', header: 'Net profit', type: 'money' }], rows: rows as unknown as Record<string, unknown>[] }] }] }), reportFileName('dashboard', 'summary', 'pdf'), MIME.pdf); };
  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" description="Live figures from your database. Cancelled and archived orders are excluded from revenue and costs." actions={<Button variant="outline" onClick={() => void exportPdf()}><Download className="mr-1 h-4 w-4" />PDF</Button>} />
      <TasksSummaryCard />
      <PeriodFilter state={f} />
      {f.error && <p role="alert" className="text-sm text-warning">{f.error}</p>}

      {kpis.error ? <ErrorState message={errorMessage(kpis.error)} onRetry={() => void kpis.refetch()} />
        : kpis.isLoading || !k ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div> : (
          <>
            <section aria-label="Sales">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Kpi label="Total orders" value={formatInt(k.total_orders)} hint={`${k.profitable_orders} profitable · ${k.loss_orders} loss-making`} />
                <Kpi label="Gross sales" value={formatMoney(k.gross_sales, CUR)} hint="Paid by customers, incl. VAT" />
                <Kpi label="VAT collected" value={formatMoney(k.vat_collected, CUR)} hint="Not counted as revenue" />
                <Kpi label="Net sales revenue" value={formatMoney(k.net_sales_revenue, CUR)} hint="Ex-VAT, after refunds" />
              </div>
            </section>
            <section aria-label="Costs">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Order costs</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Kpi label="Supplier product costs" value={formatMoney(k.product_costs, CUR)} />
                <Kpi label="Supplier shipping costs" value={formatMoney(k.shipping_costs, CUR)} />
                <Kpi label="MDR" value={formatMoney(k.mdr, CUR)} />
                <Kpi label="Payment fees (MDR + fixed + other)" value={formatMoney(k.processing_fees, CUR)} />
                <Kpi label="Refunds" value={formatMoney(k.refunds, CUR)} />
              </div>
            </section>
            <section aria-label="Profit">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Profit & distribution</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <Kpi label="Order-level profit" value={formatMoney(k.order_profit, CUR)} tone={tone(k.order_profit)} hint="Before operating expenses" />
                <Kpi label="Operating expenses" value={formatMoney(k.operating_expenses, CUR)} hint="Shared expenses counted once" />
                <Kpi label="Net business profit" value={formatMoney(k.net_business_profit, CUR)} tone={tone(k.net_business_profit)} hint="Order profit − operating expenses" />
                <Kpi label="Business reserve" value={formatMoney(k.business_reserve, CUR)} hint="From calculated allocations" />
                <Kpi label="Shareholder allocations" value={formatMoney(k.shareholder_allocations, CUR)} hint="From calculated allocations" />
              </div>
            </section>
          </>)}

      <Card>
        <CardHeader><CardTitle>Business performance</CardTitle><CardDescription>Click a column to sort. Net profit = order profit − allocated operating expenses.</CardDescription></CardHeader>
        {perf.error ? <CardContent><ErrorState message={errorMessage(perf.error)} /></CardContent>
          : perf.isLoading ? <CardContent><Skeleton className="h-24" /></CardContent>
          : rows.length === 0 ? <EmptyState title="No businesses to show" description="Add a business under Business Entities." /> : (
            <Table>
              <THead><tr>{head('entity_name', 'Business', false)}{head('orders', 'Orders')}{head('revenue', 'Revenue')}{head('supplier_costs', 'Supplier costs')}{head('expenses', 'Expenses')}{head('net_profit', 'Net profit')}</tr></THead>
              <TBody>{rows.map((r) => (
                <TR key={r.entity_id}><TD className="font-medium">{r.entity_name}</TD><TD className="tabular text-right">{formatInt(r.orders)}</TD>
                  <TD className="tabular text-right">{formatMoney(r.revenue, CUR)}</TD><TD className="tabular text-right">{formatMoney(r.supplier_costs, CUR)}</TD>
                  <TD className="tabular text-right">{formatMoney(r.expenses, CUR)}</TD>
                  <TD className={cn('tabular text-right font-medium', dec(r.net_profit).isNegative() && 'text-destructive')}>{formatMoney(r.net_profit, CUR)}</TD></TR>))}</TBody>
            </Table>)}
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <LineCard title="Revenue & profit trend" data={td} x="period" lines={[{ key: 'revenue', name: 'Net revenue' }, { key: 'profit', name: 'Order profit' }]} />
        <BarCard title="Orders" data={td} x="period" bars={[{ key: 'orders', name: 'Orders' }]} money={false} />
        <PieCard title="Operating expenses by category" data={(ex.data ?? []).map((x) => ({ name: x.category, value: num(x.amount) }))} />
        <BarCard title="Shareholder distribution (calculated / approved / paid)" data={(sd.data ?? []).map((x) => ({ name: x.party_label, calculated: num(x.calculated), approved: num(x.approved), paid: num(x.paid) }))} x="name" bars={[{ key: 'calculated', name: 'Calculated' }, { key: 'approved', name: 'Approved' }, { key: 'paid', name: 'Paid' }]} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card><CardHeader><CardTitle className="text-sm">Upcoming &amp; overdue expenses (30 days)</CardTitle></CardHeader><CardContent>{(up.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">Nothing due.</p> : <ul className="space-y-2 text-sm">{(up.data ?? []).slice(0, 8).map((u) => <li key={u.id} className="flex items-center justify-between gap-2"><span className="truncate">{u.name} <span className="text-xs text-muted-foreground">· {u.kind}</span></span><span className="flex items-center gap-2"><Badge tone={u.payment_status === 'overdue' ? 'danger' : 'warning'}>{formatDate(u.due_date)}</Badge><span className="tabular">{formatMoney(u.amount_gbp, CUR)}</span></span></li>)}</ul>}</CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Pending shareholder payments</CardTitle></CardHeader><CardContent>{(pend.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No approved payouts outstanding.</p> : <ul className="space-y-2 text-sm">{(pend.data ?? []).map((p) => <li key={p.allocation_id} className="flex justify-between"><span>{p.shareholder_name} <span className="text-xs text-muted-foreground">{p.period_month.slice(0, 7)}</span></span><span className="tabular">{formatMoney(p.outstanding, CUR)}</span></li>)}</ul>}</CardContent></Card>
        <Card><CardHeader><CardTitle className="text-sm">Loss-making orders</CardTitle></CardHeader><CardContent>{(loss.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No loss-making orders.</p> : <ul className="space-y-2 text-sm">{(loss.data ?? []).map((o) => <li key={o.id} className="flex justify-between"><Link className="text-primary hover:underline" to={`/sales/${o.id}`}>{o.order_number}</Link><span className="tabular text-destructive">{formatMoney(o.order_profit, CUR)}</span></li>)}</ul>}</CardContent></Card>
      </div>
    </div>
  );
}
