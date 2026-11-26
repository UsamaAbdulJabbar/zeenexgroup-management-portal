import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Plus, Pencil, Power, PowerOff, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/ui/dialog';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useAuth } from '@/app/providers/AuthProvider';
import { errorMessage } from '@/services/supabase/client';
import { formatMoney, formatPercent } from '@/lib/formatting/money';
import { ENTITY_STATUSES, PLATFORMS } from '@/lib/validation/entity';
import type { BusinessEntity } from '@/types/database';
import { useEntities, useSetEntityStatus } from './hooks';
import { EntityAvatar, StatusBadge, platformLabel } from './components';

export default function EntityListPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const { data, isLoading, error, refetch } = useEntities();
  const setStatus = useSetEntityStatus();
  const [search, setSearch] = React.useState('');
  const [status, setStatusFilter] = React.useState('');
  const [platform, setPlatform] = React.useState('');
  const [pending, setPending] = React.useState<{ entity: BusinessEntity; to: 'active' | 'inactive' } | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const rows = React.useMemo(() => {
    const t = search.trim().toLowerCase();
    return (data ?? []).filter((e) =>
      (!t || e.name.toLowerCase().includes(t) || (e.domain ?? '').toLowerCase().includes(t) || (e.supplier_name ?? '').toLowerCase().includes(t)) &&
      (!status || e.status === status) && (!platform || e.platform === platform));
  }, [data, search, status, platform]);

  const confirm = async () => {
    if (!pending) return;
    setActionError(null);
    try { await setStatus.mutateAsync({ id: pending.entity.id, status: pending.to }); setPending(null); }
    catch (e) { setActionError(errorMessage(e)); setPending(null); }
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Business Entities" description="Every business in the group, with its own currencies, VAT and payment-fee settings."
        actions={can('business_entities', 'create') && <Button onClick={() => nav('/entities/new')}><Plus className="h-4 w-4" /> Add business</Button>} />

      <Card>
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input className="pl-9" placeholder="Search by name, domain or supplier…" aria-label="Search businesses" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <Select aria-label="Filter by status" className="sm:w-44" value={status} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>{ENTITY_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
          <Select aria-label="Filter by platform" className="sm:w-44" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="">All platforms</option>{PLATFORMS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </Select>
        </div>

        {actionError && <div className="p-4"><ErrorState message={actionError} /></div>}
        {error ? <div className="p-4"><ErrorState message={errorMessage(error)} onRetry={() => void refetch()} /></div>
          : isLoading ? <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          : rows.length === 0 ? (
            <EmptyState title={data?.length ? 'No businesses match your filters' : 'No businesses yet'}
              description={data?.length ? 'Try clearing the search or filters.' : 'Add your first business to start recording sales.'}
              action={!data?.length && can('business_entities', 'create') ? <Button onClick={() => nav('/entities/new')}><Plus className="h-4 w-4" /> Add business</Button> : undefined} />
          ) : (
            <Table>
              <THead><tr><TH>Business</TH><TH>Platform</TH><TH>Currencies</TH><TH className="text-right">MDR</TH><TH className="text-right">Fixed fee</TH><TH className="text-right">VAT</TH><TH>Status</TH><TH><span className="sr-only">Actions</span></TH></tr></THead>
              <TBody>
                {rows.map((e) => (
                  <TR key={e.id}>
                    <TD>
                      <Link to={`/entities/${e.id}`} className="flex items-center gap-3 hover:underline">
                        <EntityAvatar name={e.name} logo={e.logo_url} />
                        <span className="min-w-0"><span className="block truncate font-medium">{e.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{e.domain?.replace(/^https?:\/\//, '') ?? 'No domain set'}</span></span>
                      </Link>
                    </TD>
                    <TD>{platformLabel(e.platform)}</TD>
                    <TD className="whitespace-nowrap text-muted-foreground">{e.selling_currency ?? '—'} sell · {e.supplier_currency ?? '—'} supplier</TD>
                    <TD className="tabular text-right">{formatPercent(e.mdr_percentage)}</TD>
                    <TD className="tabular text-right">{formatMoney(e.fixed_fee, e.fee_currency ?? 'GBP')}</TD>
                    <TD className="tabular text-right">{formatPercent(e.vat_percentage)}</TD>
                    <TD><StatusBadge status={e.status} /></TD>
                    <TD>
                      <div className="flex justify-end gap-1">
                        {can('business_entities', 'edit') && <>
                          <Button variant="ghost" size="icon" aria-label={`Edit ${e.name}`} onClick={() => nav(`/entities/${e.id}/edit`)}><Pencil className="h-4 w-4" /></Button>
                          {e.status === 'active'
                            ? <Button variant="ghost" size="icon" aria-label={`Deactivate ${e.name}`} onClick={() => setPending({ entity: e, to: 'inactive' })}><PowerOff className="h-4 w-4" /></Button>
                            : <Button variant="ghost" size="icon" aria-label={`Activate ${e.name}`} onClick={() => setPending({ entity: e, to: 'active' })}><Power className="h-4 w-4" /></Button>}
                        </>}
                      </div>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
      </Card>

      <ConfirmDialog open={!!pending} loading={setStatus.isPending} destructive={pending?.to === 'inactive'}
        title={pending?.to === 'inactive' ? `Deactivate ${pending?.entity.name}?` : `Activate ${pending?.entity.name}?`}
        description={pending?.to === 'inactive'
          ? 'No new orders can be recorded for this business while it is inactive. Existing orders and reports are not affected.'
          : 'This business will become available for new orders and reporting.'}
        confirmLabel={pending?.to === 'inactive' ? 'Deactivate' : 'Activate'} onConfirm={() => void confirm()} onCancel={() => setPending(null)} />
    </div>
  );
}
