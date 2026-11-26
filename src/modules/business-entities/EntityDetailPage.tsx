import * as React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ExternalLink, Pencil, Plug } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui/card';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { Breadcrumbs, EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useAuth } from '@/app/providers/AuthProvider';
import { errorMessage, supabase } from '@/services/supabase/client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { formatDate, formatInt, formatMoney, formatPercent } from '@/lib/formatting/money';
import { resolveRange } from '@/lib/dates/range';
import { REPORTING_TIMEZONE } from '@/hooks/useReportingPeriod';
import { cn } from '@/lib/utils';
import { dec } from '@/lib/calculations';
import { useEntity, useEntityPerformance, useIntegrations, useSettingsHistory } from './hooks';
import { EntityAvatar, InfoGrid, StatusBadge, baseLabel, platformLabel } from './components';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'financial', label: 'Fees & VAT' },
  { id: 'currency', label: 'Currencies' },
  { id: 'integration', label: 'Integration' },
  { id: 'activity', label: 'Orders & reports' },
] as const;
type TabId = (typeof TABS)[number]['id'];

const Stat = ({ label, value, tone }: { label: string; value: string; tone?: 'good' | 'bad' }) => (
  <div className="rounded-md border border-border p-3">
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className={cn('tabular mt-1 text-lg font-semibold', tone === 'good' && 'text-success', tone === 'bad' && 'text-destructive')}>{value}</p>
  </div>
);

export default function EntityDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const [tab, setTab] = React.useState<TabId>('overview');
  const entity = useEntity(id);
  const history = useSettingsHistory(id);
  const integrations = useIntegrations(id);
  const ytd = React.useMemo(() => resolveRange('ytd', { timeZone: REPORTING_TIMEZONE }), []);
  const perfAll = useEntityPerformance(ytd.from, ytd.to);
  const perf = perfAll.data?.find((p) => p.entity_id === id);

  if (entity.isLoading) return <div className="space-y-4"><Skeleton className="h-10 w-72" /><Skeleton className="h-72" /></div>;
  if (entity.error) return <ErrorState message={errorMessage(entity.error)} onRetry={() => void entity.refetch()} />;
  const e = entity.data;
  if (!e) return <EmptyState title="Business not found" description="It may have been removed, or you may not have access to it." action={<Link className="text-sm text-primary hover:underline" to="/entities">Back to businesses</Link>} />;
  const cur = e.reporting_currency;

  return (
    <div className="space-y-5">
      <Breadcrumbs labels={{ [e.id]: e.name }} />
      <PageHeader
        title={e.name}
        description={e.description ?? undefined}
        actions={<>
          <StatusBadge status={e.status} />
          {e.domain && <a href={e.domain} target="_blank" rel="noreferrer noopener" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-input bg-card px-3 text-sm hover:bg-muted"><ExternalLink className="h-4 w-4" aria-hidden /> Visit site</a>}
          {can('business_entities', 'edit') && <Button onClick={() => nav(`/entities/${e.id}/edit`)}><Pencil className="h-4 w-4" /> Edit</Button>}
        </>} />

      <div role="tablist" aria-label="Business sections" className="flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium', tab === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t.label}</button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Year to date</CardTitle><CardDescription>{formatDate(ytd.from)} – {formatDate(ytd.to)} · {cur} · live from the database</CardDescription></CardHeader>
            <CardContent>
              {perfAll.error ? <ErrorState message={errorMessage(perfAll.error)} /> : perfAll.isLoading ? <Skeleton className="h-20" /> : (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Stat label="Orders" value={formatInt(perf?.orders ?? 0)} />
                  <Stat label="Net sales revenue" value={formatMoney(perf?.revenue ?? 0, cur)} />
                  <Stat label="Supplier costs" value={formatMoney(perf?.supplier_costs ?? 0, cur)} />
                  <Stat label="Operating expenses" value={formatMoney(perf?.expenses ?? 0, cur)} />
                  <Stat label="Net business profit" value={formatMoney(perf?.net_profit ?? 0, cur)} tone={dec(perf?.net_profit ?? 0).isNegative() ? 'bad' : 'good'} />
                </div>)}
              <p className="mt-3 text-xs text-muted-foreground">Order-level profit and net business profit (after operating expenses) are different figures; the latter is shown here.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Business details</CardTitle></CardHeader>
            <CardContent>
              <div className="mb-5 flex items-center gap-3"><EntityAvatar name={e.name} logo={e.logo_url} size={48} /><div><p className="font-medium">{e.name}</p><p className="text-xs text-muted-foreground">Created {formatDate(e.created_at)} · Updated {formatDate(e.updated_at)}</p></div></div>
              <InfoGrid items={[
                { label: 'Domain', value: e.domain }, { label: 'Country', value: e.country }, { label: 'Platform', value: platformLabel(e.platform) },
                { label: 'Supplier', value: e.supplier_name }, { label: 'Supplier country', value: e.supplier_country }, { label: 'Reporting currency', value: e.reporting_currency },
              ]} />
            </CardContent>
          </Card>
        </div>
      )}

      {tab === 'financial' && (
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Current settings</CardTitle><CardDescription>Applied to new orders only.</CardDescription></CardHeader>
            <CardContent><InfoGrid items={[
              { label: 'MDR', value: formatPercent(e.mdr_percentage) }, { label: 'MDR calculated on', value: baseLabel(e.calculation_base) },
              { label: 'Fixed fee per order', value: formatMoney(e.fixed_fee, e.fee_currency ?? 'GBP') }, { label: 'Payment provider', value: e.payment_provider },
              { label: 'VAT', value: formatPercent(e.vat_percentage) }, { label: 'Selling prices are', value: e.tax_treatment === 'exclusive' ? 'VAT-exclusive' : 'VAT-inclusive' },
            ]} /></CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Payment-fee history</CardTitle><CardDescription>Every version is kept for audit and historical reporting.</CardDescription></CardHeader>
            {history.isLoading ? <CardContent><Skeleton className="h-24" /></CardContent> : (
              <Table><THead><tr><TH>Effective from</TH><TH>To</TH><TH className="text-right">MDR</TH><TH className="text-right">Fixed fee</TH><TH>Base</TH><TH>Provider</TH><TH>Status</TH></tr></THead>
                <TBody>{(history.data?.payment ?? []).map((p) => (
                  <TR key={p.id}><TD>{formatDate(p.effective_from)}</TD><TD>{formatDate(p.effective_to)}</TD><TD className="tabular text-right">{formatPercent(p.mdr_percentage)}</TD>
                    <TD className="tabular text-right">{formatMoney(p.fixed_fee, p.fee_currency)}</TD><TD>{baseLabel(p.calculation_base)}</TD><TD>{p.payment_provider ?? '—'}</TD>
                    <TD><Badge tone={p.is_active ? 'success' : 'neutral'}>{p.is_active ? 'Current' : 'Superseded'}</Badge></TD></TR>))}</TBody></Table>)}
          </Card>
          <Card>
            <CardHeader><CardTitle>VAT history</CardTitle></CardHeader>
            <Table><THead><tr><TH>Effective from</TH><TH className="text-right">VAT</TH><TH>Prices</TH></tr></THead>
              <TBody>{(history.data?.tax ?? []).map((t) => (
                <TR key={t.id}><TD>{formatDate(t.effective_from)}</TD><TD className="tabular text-right">{formatPercent(t.vat_percentage)}</TD><TD>{t.tax_treatment === 'exclusive' ? 'VAT-exclusive' : 'VAT-inclusive'}</TD></TR>))}</TBody></Table>
          </Card>
        </div>
      )}

      {tab === 'currency' && (
        <Card>
          <CardHeader><CardTitle>Currency settings</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <InfoGrid items={[
              { label: 'Selling currency', value: e.selling_currency }, { label: 'Supplier currency', value: e.supplier_currency },
              { label: 'Reporting currency', value: e.reporting_currency }, { label: 'Fee currency', value: e.fee_currency },
            ]} />
            <p className="text-sm text-muted-foreground">Exchange-rate retrieval, manual overrides and rate history arrive in Phase 3. Until then every order must carry an explicitly entered rate.</p>
          </CardContent>
        </Card>
      )}

      {tab === 'integration' && (
        <Card>
          <CardHeader><CardTitle>Ecommerce integration</CardTitle><CardDescription>Platform: {platformLabel(e.platform)}</CardDescription></CardHeader>
          <CardContent className="space-y-4">
            {integrations.isLoading ? <Skeleton className="h-16" /> : (integrations.data?.length ?? 0) === 0 ? (
              <div className="flex items-start gap-3 rounded-md border border-border bg-muted/40 p-4">
                <Plug className="mt-0.5 h-5 w-5 text-muted-foreground" aria-hidden />
                <div className="space-y-1 text-sm"><p className="font-medium">Not connected</p>
                  <p className="text-muted-foreground">
                    {e.platform === 'shopify' && 'Needs the shop domain and an Admin API access token. '}
                    {e.platform === 'woocommerce' && 'Needs the site URL plus a REST API consumer key and secret. '}
                    {(e.platform === 'custom_website' || e.platform === 'other') && 'This platform has no automatic integration; record orders manually or import CSV. '}
                    A store is only shown as connected after a successful sync.</p></div>
              </div>
            ) : integrations.data!.map((i) => (
              <div key={i.id} className="flex items-center justify-between rounded-md border border-border p-4 text-sm">
                <div><p className="font-medium">{platformLabel(i.platform)} · {i.store_url ?? 'no URL'}</p><p className="text-xs text-muted-foreground">Last success: {formatDate(i.last_success_at)}</p></div>
                <Badge tone={i.status === 'connected' ? 'success' : i.status === 'error' ? 'danger' : 'neutral'}>{i.status.replace('_', ' ')}</Badge>
              </div>))}
            {e.platform === 'woocommerce' && <><WooSync entityId={e.id} /><CjSync entityId={e.id} /></>}
            {e.platform === 'shopify' && <><OrderSync entityId={e.id} fn="shopify-sync" title="Shopify" /><CjSync entityId={e.id} /></>}
          </CardContent>
        </Card>
      )}

      {tab === 'activity' && (
        <Card><EmptyState title="Orders, expenses and reports for this business" description="These sections arrive with Phase 4 (orders), Phase 6 (expenses) and Phase 9 (reports). They will all be pre-filtered to this business." /></Card>
      )}
    </div>
  );
}

function WooSync({ entityId }: { entityId: string }) { return <OrderSync entityId={entityId} fn="woocommerce-sync" title="WooCommerce" />; }
function OrderSync({ entityId, fn, title }: { entityId: string; fn: string; title: string }) {
  const qc = useQueryClient(); const [days, setDays] = React.useState('30');
  const m = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke(fn, { body: { entity_id: entityId, days: Number(days) } }); if (error) throw error; if (!data?.ok) throw new Error(data?.error ?? 'Sync failed'); return data as { fetched: number; imported: number; skipped_existing: number; failed: { order: string; error: string }[] }; },
    onSuccess: () => { void qc.invalidateQueries(); } });
  return <div className="space-y-3 rounded-md border border-border p-4 text-sm">
    <p className="font-medium">Sync orders from {title}</p>
    <p className="text-muted-foreground">Imports new orders (existing ones are skipped, never overwritten). Supplier cost is not in {title}, so synced orders are tagged NEEDS COST REVIEW and show overstated profit until you add costs.</p>
    <div className="flex items-center gap-2"><select aria-label="Days" className="h-9 rounded-md border border-input bg-background px-2" value={days} onChange={(e) => setDays(e.target.value)}>{['7', '30', '90', '365'].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select>
      <Button loading={m.isPending} onClick={() => m.mutate()}>Sync now</Button></div>
    {m.error && <p role="alert" className="text-destructive">{errorMessage(m.error)}</p>}
    {m.data && <div><p className="text-emerald-600">Fetched {m.data.fetched}: {m.data.imported} imported, {m.data.skipped_existing} already in portal, {m.data.failed.length} failed.</p>{m.data.failed.length > 0 && <ul className="mt-1 list-disc pl-5 text-destructive">{m.data.failed.slice(0, 10).map((f) => <li key={f.order}>#{f.order}: {f.error}</li>)}</ul>}</div>}
  </div>;
}

function CjSync({ entityId }: { entityId: string }) {
  const qc = useQueryClient();
  const m = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke('cj-sync', { body: { entity_id: entityId } }); if (error) throw error; if (!data?.ok) throw new Error(data?.error ?? 'CJ sync failed'); return data as { pending: number; updated: number; not_found: string[]; failed: { order: string; error: string }[]; diag?: { platform: string; key_used: string; cj_orders_fetched: number; sample: string[] }[] }; }, onSuccess: () => { void qc.invalidateQueries(); } });
  return <div className="space-y-3 rounded-md border border-border p-4 text-sm">
    <p className="font-medium">Sync supplier costs from CJ Dropshipping</p>
    <p className="text-muted-foreground">Matches each WooCommerce order to its CJ order by order number and fills in the real product and shipping cost (USD, converted to GBP). Only orders still tagged NEEDS COST REVIEW are changed.</p>
    <Button loading={m.isPending} onClick={() => m.mutate()}>Sync CJ costs</Button>
    {m.error && <p role="alert" className="text-destructive">{errorMessage(m.error)}</p>}
    {m.data && <div><p className="text-emerald-600">{m.data.pending} awaiting costs: {m.data.updated} updated, {m.data.not_found.length} not found in CJ, {m.data.failed.length} failed.</p>
      {m.data.not_found.length > 0 && <p className="text-muted-foreground">Not in CJ (yet): {m.data.not_found.slice(0, 15).map((x) => `#${x}`).join(', ')}</p>}
      {m.data.failed.slice(0, 10).map((f) => <p key={f.order} className="text-destructive">#{f.order}: {f.error}</p>)}
      {m.data.updated === 0 && m.data.diag?.map((d) => <p key={d.platform} className="text-xs text-muted-foreground">Debug · {d.platform}: used {d.key_used}; CJ returned {d.cj_orders_fetched} orders, e.g. {d.sample.join(', ') || 'none'}</p>)}</div>}
  </div>;
}
