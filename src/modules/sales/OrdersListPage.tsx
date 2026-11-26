import * as React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Download, FileUp, Plus, Search } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Pagination } from '@/components/ui/pagination';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useDebounce } from '@/hooks/useDebounce';
import { useEntities } from '@/modules/business-entities/hooks';
import { buildCsv, buildXlsx, downloadBlob, MIME, reportFileName, type ReportColumn } from '@/lib/exports';
import { formatDate, formatMoney, formatPercent, formatInt } from '@/lib/formatting/money';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { Profit, StatusBadge } from './components';
import ImportModal from './ImportModal';

const PAGE = 25;
const EXPORT_COLS: ReportColumn[] = [
  { key: 'order_date', header: 'Date', type: 'date' }, { key: 'order_number', header: 'Order No' }, { key: 'entity_name', header: 'Business' }, { key: 'platform', header: 'Platform' },
  { key: 'total_quantity', header: 'Qty', type: 'int' }, { key: 'gross_sales', header: 'Gross sales', type: 'money' }, { key: 'vat_collected', header: 'VAT collected', type: 'money' },
  { key: 'net_sales_revenue', header: 'Net revenue', type: 'money' }, { key: 'supplier_product_cost', header: 'Supplier product cost', type: 'money' },
  { key: 'supplier_shipping_cost', header: 'Supplier shipping', type: 'money' }, { key: 'mdr_amount', header: 'MDR', type: 'money' }, { key: 'total_payment_fees', header: 'Payment fees', type: 'money' },
  { key: 'refund_amount', header: 'Refunds', type: 'money' }, { key: 'order_profit', header: 'Order profit', type: 'money' }, { key: 'profit_margin', header: 'Margin', type: 'percent' },
  { key: 'order_status', header: 'Order status' }, { key: 'payment_status', header: 'Payment status' },
];

export default function OrdersListPage() {
  const { can } = useAuth(); const qc = useQueryClient();
  const entities = useEntities();
  const [f, setF] = React.useState<api.OrderFilters>(api.emptyFilters);
  const [page, setPage] = React.useState(1);
  const [sort, setSort] = React.useState<{ key: string; asc: boolean }>({ key: 'order_date', asc: false });
  const [showImport, setShowImport] = React.useState(false);
  const [msg, setMsg] = React.useState<string | null>(null);
  const debounced = useDebounce(f.search, 300);
  const filters = React.useMemo(() => ({ ...f, search: debounced }), [f, debounced]);
  const set = (p: Partial<api.OrderFilters>) => { setF((x) => ({ ...x, ...p })); setPage(1); };

  const list = useQuery({ queryKey: ['orders', filters, page, sort], queryFn: () => api.listOrders(filters, page, PAGE, sort.key, sort.asc), placeholderData: (p) => p });
  const stats = useQuery({ queryKey: ['orders-stats', filters], queryFn: () => api.orderStats(filters) });
  const archive = useMutation({ mutationFn: (p: { id: string; a: boolean }) => api.setArchived(p.id, p.a), onSuccess: () => void qc.invalidateQueries({ queryKey: ['orders'] }), onError: (e) => setMsg(errorMessage(e)) });
  const th = (key: string, text: string, right = false) => (
    <TH className={right ? 'text-right' : ''}><button className="inline-flex items-center gap-1 hover:text-foreground" onClick={() => { setSort((s) => ({ key, asc: s.key === key ? !s.asc : false })); setPage(1); }}>{text}{sort.key === key ? (sort.asc ? ' ↑' : ' ↓') : ''}</button></TH>);

  const exportAs = async (kind: 'xlsx' | 'csv') => {
    setMsg(null);
    try {
      const { rows, truncated } = await api.listForExport(filters);
      const ent = filters.entity_id ? entities.data?.find((e) => e.id === filters.entity_id)?.name ?? 'Business' : 'All Businesses';
      const period = filters.from || filters.to ? `${filters.from || '…'} – ${filters.to || '…'}` : 'All dates';
      if (kind === 'csv') downloadBlob(buildCsv(EXPORT_COLS, rows as unknown as Record<string, unknown>[]), reportFileName('Orders', ent, 'csv'), MIME.csv);
      else downloadBlob(await buildXlsx({ title: 'Orders', entityLabel: ent, periodLabel: period, currency: 'GBP', generatedAt: new Date(),
        filters: Object.entries(filters).filter(([, v]) => v && v !== 'false').map(([k, v]) => ({ label: api.label(k), value: String(v) })),
        sections: [{ sheetName: 'Orders', title: 'Order details', tables: [{ columns: EXPORT_COLS, rows: rows as unknown as Record<string, unknown>[] }] }] }), reportFileName('Orders', ent, 'xlsx'), MIME.xlsx);
      if (truncated) setMsg('Export limited to the first 10,000 orders. Narrow the filters to export the rest.');
    } catch (e) { setMsg(errorMessage(e)); }
  };

  const s = stats.data;
  return (
    <div className="space-y-5">
      <PageHeader title="Sales & Orders" description="Every order with its supplier cost, fees and profit. Totals are calculated and saved by the database."
        actions={<>
          {can('sales', 'export') && <><Button variant="outline" onClick={() => void exportAs('xlsx')}><Download className="h-4 w-4" />Excel</Button><Button variant="outline" onClick={() => void exportAs('csv')}><Download className="h-4 w-4" />CSV</Button></>}
          {can('sales', 'create') && <><Button variant="outline" onClick={() => setShowImport(true)}><FileUp className="h-4 w-4" />Import</Button><Link to="/sales/new"><Button><Plus className="h-4 w-4" />Add order</Button></Link></>}
        </>} />
      {msg && <ErrorState message={msg} />}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {[['Orders', s ? formatInt(s.counted) : '—'], ['Profitable', s ? formatInt(s.profitable) : '—'], ['Loss-making', s ? formatInt(s.loss) : '—'], ['Break-even', s ? formatInt(s.zero) : '—'],
          ['Avg order value', s ? formatMoney(s.avg_order_value) : '—'], ['Avg profit / order', s ? formatMoney(s.avg_profit) : '—'], ['Avg margin', s ? formatPercent(s.avg_margin) : '—'], ['Total order losses', s ? formatMoney(s.total_losses) : '—']].map(([l, v]) => (
          <Card key={l} className="p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="tabular mt-1 text-lg font-semibold">{v}</p></Card>))}
      </div>
      {s && (s.highest || s.lowest) && <p className="text-xs text-muted-foreground">
        {s.highest && <>Highest profit: <Link className="font-medium text-foreground hover:underline" to={`/sales/${s.highest.id}`}>{s.highest.order_number}</Link> ({formatMoney(s.highest.profit)}). </>}
        {s.lowest && <>Lowest profit: <Link className="font-medium text-foreground hover:underline" to={`/sales/${s.lowest.id}`}>{s.lowest.order_number}</Link> ({formatMoney(s.lowest.profit)}). </>}Cancelled orders are excluded from these figures.</p>}
      <Card>
        <div className="grid gap-2 border-b border-border p-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" /><Input className="pl-9" placeholder="Search order number…" aria-label="Search orders" value={f.search} onChange={(e) => set({ search: e.target.value })} /></div>
          <Select aria-label="Business" value={f.entity_id} onChange={(e) => set({ entity_id: e.target.value })}><option value="">All businesses</option>{(entities.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
          <Input type="date" aria-label="From date" value={f.from} onChange={(e) => set({ from: e.target.value })} />
          <Input type="date" aria-label="To date" value={f.to} onChange={(e) => set({ to: e.target.value })} />
          <Select aria-label="Platform" value={f.platform} onChange={(e) => set({ platform: e.target.value })}><option value="">All platforms</option><option value="shopify">Shopify</option><option value="woocommerce">WooCommerce</option><option value="custom_website">Custom website</option><option value="other">Other</option></Select>
          <Select aria-label="Order status" value={f.order_status} onChange={(e) => set({ order_status: e.target.value })}><option value="">Any order status</option>{api.ORDER_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select>
          <Select aria-label="Payment status" value={f.payment_status} onChange={(e) => set({ payment_status: e.target.value })}><option value="">Any payment status</option>{api.PAYMENT_STATUSES.map((x) => <option key={x} value={x}>{api.label(x)}</option>)}</Select>
          <Select aria-label="Profit or loss" value={f.result} onChange={(e) => set({ result: e.target.value })}><option value="">Profit & loss</option><option value="profit">Profitable only</option><option value="loss">Loss-making only</option><option value="zero">Break-even only</option></Select>
          <Select aria-label="Archived" value={f.archived} onChange={(e) => set({ archived: e.target.value })}><option value="false">Active orders</option><option value="true">Archived only</option><option value="all">Active + archived</option></Select>
          <Button variant="ghost" onClick={() => { setF(api.emptyFilters); setPage(1); }}>Clear filters</Button>
        </div>
        {list.error ? <div className="p-4"><ErrorState message={errorMessage(list.error)} onRetry={() => void list.refetch()} /></div>
          : list.isLoading ? <div className="space-y-2 p-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10" />)}</div>
          : !list.data?.rows.length ? <EmptyState title="No orders found" description="Add an order, import a spreadsheet, or change the filters." />
          : <Table>
            <THead><tr>{th('order_date', 'Date')}{th('order_number', 'Order')}<TH>Business</TH><TH className="text-right">Qty</TH>{th('net_sales_revenue', 'Revenue', true)}{th('total_supplier_cost', 'Supplier cost', true)}{th('total_payment_fees', 'Fees', true)}{th('order_profit', 'Profit', true)}{th('profit_margin', 'Margin', true)}<TH>Status</TH><TH>Payment</TH><TH /></tr></THead>
            <TBody>{list.data.rows.map((o) => (
              <TR key={o.id} className={o.is_archived ? 'opacity-60' : ''}>
                <TD className="whitespace-nowrap">{formatDate(o.order_date)}</TD>
                <TD><Link className="font-medium text-primary hover:underline" to={`/sales/${o.id}`}>{o.order_number}</Link></TD>
                <TD>{o.entity_name}<span className="block text-xs text-muted-foreground">{o.platform ?? ''}</span></TD>
                <TD className="tabular text-right">{o.total_quantity}</TD>
                <TD className="tabular text-right">{formatMoney(o.net_sales_revenue, o.selling_currency)}</TD>
                <TD className="tabular text-right">{formatMoney(o.total_supplier_cost, o.selling_currency)}</TD>
                <TD className="tabular text-right">{formatMoney(o.total_payment_fees, o.selling_currency)}</TD>
                <TD className="text-right"><Profit value={o.order_profit} currency={o.selling_currency} /></TD>
                <TD className="tabular text-right">{formatPercent(o.profit_margin, 1)}</TD>
                <TD><StatusBadge value={o.order_status} /></TD><TD><StatusBadge value={o.payment_status} /></TD>
                <TD>{can('sales', 'edit') && <Button size="sm" variant="ghost" aria-label={o.is_archived ? 'Unarchive' : 'Archive'} onClick={() => archive.mutate({ id: o.id, a: !o.is_archived })}>{o.is_archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}</Button>}</TD>
              </TR>))}</TBody></Table>}
        <Pagination page={page} pageSize={PAGE} total={list.data?.total ?? 0} onPage={setPage} loading={list.isFetching} />
      </Card>
      <ImportModal open={showImport} onClose={() => setShowImport(false)} onDone={() => { void qc.invalidateQueries({ queryKey: ['orders'] }); void qc.invalidateQueries({ queryKey: ['orders-stats'] }); }} />
    </div>
  );
}
