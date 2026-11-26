import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Pagination } from '@/components/ui/pagination';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useDebounce } from '@/hooks/useDebounce';
import { useReportingPeriod } from '@/hooks/useReportingPeriod';
import { dec } from '@/lib/calculations';
import { buildPdf, buildXlsx, downloadBlob, MIME, reportFileName, type ReportDefinition } from '@/lib/exports';
import { formatInt, formatMoney, formatPercent } from '@/lib/formatting/money';
import { supabase, errorMessage } from '@/services/supabase/client';
import { PeriodFilter } from '@/modules/dashboard/PeriodFilter';
import { BarCard, LineCard, PieCard, num } from '@/modules/dashboard/charts';
import * as a from '@/modules/dashboard/analytics';
import type { PeriodKpis } from '@/types/database';
import { useEntities } from '@/modules/business-entities/hooks';

const COLS = [['order_date', 'Date'], ['order_number', 'Order'], ['entity_name', 'Business'], ['platform', 'Platform'], ['quantity', 'Qty'], ['selling_price', 'Selling price'], ['supplier_product_cost', 'Product cost'], ['supplier_shipping_cost', 'Shipping cost'], ['mdr', 'MDR'], ['processing_fee', 'Fees'], ['total_costs', 'Total costs'], ['revenue', 'Revenue'], ['net_profit', 'Net profit'], ['profit_margin', 'Margin']] as const;
const SIZE = 25;

export default function SalesPerformancePage() {
  const f = useReportingPeriod(); const { can } = useAuth(); const entities = useEntities();
  const entity = f.entityId === 'all' ? null : f.entityId; const r = f.range; const from = r?.from ?? '', to = r?.to ?? ''; const en = !!r;
  const grain = r ? a.grainFor(from, to) : 'day';
  const [t, setT] = React.useState({ search: '', status: '', platform: '', result: '', sort: 'order_date', dir: 'desc' }); const [page, setPage] = React.useState(1);
  const search = useDebounce(t.search);
  React.useEffect(() => setPage(1), [from, to, entity, search, t.status, t.platform, t.result]);
  const kpi = useQuery({ queryKey: ['sp-kpi', from, to, entity], enabled: en, queryFn: async () => { const { data, error } = await supabase.rpc('get_period_kpis', { p_from: from, p_to: to, p_entity: entity }); if (error) throw new Error(error.message); return data as PeriodKpis; } });
  const tr = useQuery({ queryKey: ['sp-trend', from, to, entity, grain], enabled: en, queryFn: () => a.trend(from, to, entity, grain) });
  const et = useQuery({ queryKey: ['sp-etrend', from, to, entity, grain], enabled: en, queryFn: () => a.entityTrend(from, to, entity, grain) });
  const ex = useQuery({ queryKey: ['sp-exp', from, to, entity], enabled: en, queryFn: () => a.expenseBreakdown(from, to, entity) });
  const pd = useQuery({ queryKey: ['sp-pd', from, to, entity], enabled: en, queryFn: () => a.profitDistribution(from, to, entity) });
  const mr = useQuery({ queryKey: ['sp-mr', to, entity], enabled: en, queryFn: () => a.monthlyRevenue(to, entity) });
  const rows = useQuery({ queryKey: ['sp-rows', from, to, entity, search, t, page], enabled: en, queryFn: () => a.perfRows({ from, to, entity, search, sort: t.sort, dir: t.dir, limit: SIZE, offset: (page - 1) * SIZE, status: t.status, platform: t.platform, result: t.result }) });
  const k = kpi.data; const total = rows.data?.[0]?.total_count ?? 0;
  const avg = k && k.total_orders ? dec(k.net_sales_revenue).div(k.total_orders).toFixed(2) : '0.00'; const avgP = k && k.total_orders ? dec(k.order_profit).div(k.total_orders).toFixed(2) : '0.00';
  const margin = k && !dec(k.net_sales_revenue).isZero() ? dec(k.order_profit).div(k.net_sales_revenue).times(100).toFixed(2) : '0.00';
  const tiles: [string, string][] = k ? [['Total orders', formatInt(k.total_orders)], ['Gross sales', formatMoney(k.gross_sales)], ['VAT collected', formatMoney(k.vat_collected)], ['Net revenue', formatMoney(k.net_sales_revenue)], ['Product costs', formatMoney(k.product_costs)], ['Shipping costs', formatMoney(k.shipping_costs)], ['MDR', formatMoney(k.mdr)], ['Payment fees', formatMoney(k.processing_fees)], ['Refunds', formatMoney(k.refunds)], ['Order profit', formatMoney(k.order_profit)], ['Profit margin', formatPercent(margin)], ['Avg order value', formatMoney(avg)], ['Avg order profit', formatMoney(avgP)], ['Profitable orders', formatInt(k.profitable_orders)], ['Loss-making orders', formatInt(k.loss_orders)]] : [];
  const head = (key: string, label: string) => <TH key={key} aria-sort={t.sort === key ? (t.dir === 'asc' ? 'ascending' : 'descending') : 'none'}><button className="whitespace-nowrap hover:text-foreground" onClick={() => setT({ ...t, sort: key, dir: t.sort === key && t.dir === 'desc' ? 'asc' : 'desc' })}>{label}{t.sort === key ? (t.dir === 'asc' ? ' ▲' : ' ▼') : ''}</button></TH>;
  const trendData = (tr.data ?? []).map((x) => ({ period: x.period, revenue: num(x.net_revenue), profit: num(x.order_profit), orders: x.orders, costs: num(x.supplier_costs), fees: num(x.total_fees), refunds: num(x.refunds) }));
  const names = [...new Set((et.data ?? []).map((x) => x.entity_name))]; const periods = [...new Set((et.data ?? []).map((x) => x.period))];
  const entData = periods.map((p) => Object.fromEntries([['period', p], ...names.map((n) => [n, num((et.data ?? []).find((x) => x.period === p && x.entity_name === n)?.net_revenue)])]));
  const entProfit = periods.map((p) => Object.fromEntries([['period', p], ...names.map((n) => [n, num((et.data ?? []).find((x) => x.period === p && x.entity_name === n)?.order_profit)])]));

  const exportReport = async (kind: 'xlsx' | 'pdf') => {
    if (!r || !k) return; const all: a.PerfRow[] = [];
    for (let o = 0; o < 20000; o += 5000) { const part = await a.perfRows({ from, to, entity, search, sort: t.sort, dir: t.dir, limit: 5000, offset: o, status: t.status, platform: t.platform, result: t.result }); all.push(...part); if (part.length < 5000) break; }
    const label = entity ? entities.data?.find((e) => e.id === entity)?.name ?? 'Business' : 'All Businesses';
    const def: ReportDefinition = { title: 'Sales Performance', entityLabel: label, periodLabel: `${r.from} – ${r.to}`, currency: 'GBP', generatedAt: new Date(),
      filters: [{ label: 'Period', value: `${r.from} – ${r.to}` }, { label: 'Business', value: label }, { label: 'Search', value: t.search || '—' }, { label: 'Status', value: t.status || 'All' }, { label: 'Platform', value: t.platform || 'All' }, { label: 'Result', value: t.result || 'All' }],
      sections: [{ sheetName: 'Summary', title: 'Sales Performance', summary: tiles.map(([label, value]) => ({ label, value })),
        charts: [{ title: 'Revenue & profit', type: 'line', labels: trendData.map((x) => x.period), series: [{ name: 'Revenue', values: trendData.map((x) => x.revenue) }, { name: 'Profit', values: trendData.map((x) => x.profit) }], unit: 'money' }] },
        { sheetName: 'Orders', title: 'Orders', tables: [{ columns: COLS.map(([key, header]) => ({ key, header, type: (['selling_price', 'supplier_product_cost', 'supplier_shipping_cost', 'mdr', 'processing_fee', 'total_costs', 'revenue', 'net_profit'].includes(key) ? 'money' : key === 'profit_margin' ? 'percent' : key === 'quantity' ? 'int' : key === 'order_date' ? 'date' : 'text') as 'money' })), rows: all as unknown as Record<string, unknown>[] }] }] };
    downloadBlob(kind === 'xlsx' ? await buildXlsx(def) : await buildPdf(def), reportFileName('sales-performance', label, kind), kind === 'xlsx' ? MIME.xlsx : MIME.pdf);
  };
  return <div className="space-y-5">
    <PageHeader title="Sales Performance" description="Orders, costs and profit for the period. Cancelled and archived orders are excluded." actions={can('sales_performance', 'export') ? <><Button variant="outline" onClick={() => void exportReport('xlsx')}><Download className="mr-1 h-4 w-4" />Excel</Button><Button variant="outline" onClick={() => void exportReport('pdf')}><Download className="mr-1 h-4 w-4" />PDF</Button></> : undefined} />
    <PeriodFilter state={f} />
    {kpi.error ? <ErrorState message={errorMessage(kpi.error)} /> : !k ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div> :
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{tiles.map(([l, v]) => <Card key={l} className="p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="tabular mt-1 text-lg font-semibold">{v}</p></Card>)}</div>}
    <div className="grid gap-4 lg:grid-cols-2">
      <LineCard title="Revenue vs profit" data={trendData} x="period" lines={[{ key: 'revenue', name: 'Net revenue' }, { key: 'profit', name: 'Order profit' }]} />
      <BarCard title="Orders" data={trendData} x="period" bars={[{ key: 'orders', name: 'Orders' }]} money={false} />
      <BarCard title="Revenue by business" data={entData} x="period" bars={names.map((n) => ({ key: n, name: n }))} stacked />
      <BarCard title="Profit by business" data={entProfit} x="period" bars={names.map((n) => ({ key: n, name: n }))} stacked />
      <BarCard title="Supplier costs, fees & refunds" data={trendData} x="period" bars={[{ key: 'costs', name: 'Supplier costs' }, { key: 'fees', name: 'Fees' }, { key: 'refunds', name: 'Refunds' }]} stacked />
      <PieCard title="Operating expenses by category" data={(ex.data ?? []).map((x) => ({ name: x.category, value: num(x.amount) }))} />
      <BarCard title="Order profitability distribution" data={(pd.data ?? []).map((x) => ({ label: x.label, orders: x.orders }))} x="label" bars={[{ key: 'orders', name: 'Orders' }]} money={false} />
      <LineCard title="Last 12 months (net revenue / profit)" data={(mr.data ?? []).map((x) => ({ month: x.month.slice(0, 7), revenue: num(x.net_revenue), profit: num(x.order_profit) }))} x="month" lines={[{ key: 'revenue', name: 'Net revenue' }, { key: 'profit', name: 'Order profit' }]} />
      <PieCard title="Cost mix" data={k ? [{ name: 'Product', value: num(k.product_costs) }, { name: 'Shipping', value: num(k.shipping_costs) }, { name: 'Fees', value: num(k.processing_fees) }, { name: 'Refunds', value: num(k.refunds) }] : []} />
    </div>
    <Card><div className="flex flex-wrap gap-2 p-3">
      <Input aria-label="Search" className="w-60" placeholder="Search order, customer, SKU…" value={t.search} onChange={(e) => setT({ ...t, search: e.target.value })} />
      <Select aria-label="Status" className="w-40" value={t.status} onChange={(e) => setT({ ...t, status: e.target.value })}><option value="">All statuses</option>{['pending', 'processing', 'shipped', 'delivered', 'completed', 'refunded', 'partially_refunded'].map((s) => <option key={s}>{s}</option>)}</Select>
      <Select aria-label="Platform" className="w-40" value={t.platform} onChange={(e) => setT({ ...t, platform: e.target.value })}><option value="">All platforms</option>{['manual', 'shopify', 'woocommerce'].map((s) => <option key={s}>{s}</option>)}</Select>
      <Select aria-label="Result" className="w-40" value={t.result} onChange={(e) => setT({ ...t, result: e.target.value })}><option value="">All results</option><option value="profit">Profitable</option><option value="loss">Loss-making</option><option value="zero">Break-even</option></Select></div>
      {rows.error ? <div className="p-3"><ErrorState message={errorMessage(rows.error)} /></div> : <div className="overflow-x-auto"><Table><THead><TR>{COLS.map(([k2, l]) => head(k2, l))}</TR></THead><TBody>
        {(rows.data ?? []).map((o) => <TR key={o.id}><TD>{o.order_date}</TD><TD className="font-medium">{o.order_number}</TD><TD>{o.entity_name}</TD><TD>{o.platform}</TD><TD>{o.quantity}</TD><TD className="tabular">{formatMoney(o.selling_price)}</TD><TD className="tabular">{formatMoney(o.supplier_product_cost)}</TD><TD className="tabular">{formatMoney(o.supplier_shipping_cost)}</TD><TD className="tabular">{formatMoney(o.mdr)}</TD><TD className="tabular">{formatMoney(o.processing_fee)}</TD><TD className="tabular">{formatMoney(o.total_costs)}</TD><TD className="tabular">{formatMoney(o.revenue)}</TD><TD className={`tabular font-medium ${dec(o.net_profit).isNegative() ? 'text-destructive' : ''}`}>{formatMoney(o.net_profit)}</TD><TD className="tabular">{formatPercent(o.profit_margin)}</TD></TR>)}
        {(rows.data ?? []).length === 0 && !rows.isLoading && <TR><TD colSpan={14} className="text-center text-muted-foreground">No orders match.</TD></TR>}</TBody></Table></div>}
      <Pagination page={page} pageSize={SIZE} total={total} onPage={setPage} /></Card>
  </div>;
}
