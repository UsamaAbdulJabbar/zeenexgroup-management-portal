import * as React from 'react';
import { useMutation } from '@tanstack/react-query';
import { Download, Eye } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useReportingPeriod } from '@/hooks/useReportingPeriod';
import { buildCsv, buildPdf, buildXlsx, downloadBlob, formatCell, headerLabel, MIME, reportFileName, type ReportDefinition } from '@/lib/exports';
import { Select } from '@/components/ui/form';
import { useEntities } from '@/modules/business-entities/hooks';
import { PeriodFilter } from '@/modules/dashboard/PeriodFilter';
import { errorMessage } from '@/services/supabase/client';
import { CATEGORIES, REPORTS } from './catalog';
import { ORDER_STATUSES, PAYMENT_STATUSES, type ReportCategory, type ReportEntry, type ReportFilters } from './types';

export default function ReportsPage() {
  const { can, profile } = useAuth() as unknown as { can: (m: string, a: string) => boolean; profile?: { full_name?: string | null; email?: string | null } };
  const p = useReportingPeriod(); const entities = useEntities();
  const [cat, setCat] = React.useState<ReportCategory>('sales'); const [sel, setSel] = React.useState<ReportEntry>(REPORTS[0]);
  const [os, setOs] = React.useState('all'); const [ps, setPs] = React.useState('all'); const [preview, setPreview] = React.useState<ReportDefinition | null>(null);
  const list = REPORTS.filter((r) => r.category === cat && r.modules.every((m) => can(m, 'view')));
  const filters = (): ReportFilters => { if (!p.range) throw new Error(p.error ?? 'Choose a valid period'); const ents = entities.data ?? []; const e = p.entityId === 'all' ? null : ents.find((x) => x.id === p.entityId);
    return { from: p.range.from, to: p.range.to, periodLabel: `${p.range.from} – ${p.range.to}`, entityId: e?.id ?? null, entityLabel: e?.name ?? 'All Businesses', entities: ents.map((x) => ({ id: x.id, name: x.name })), orderStatus: os, paymentStatus: ps, currency: 'GBP', reportingCurrency: 'GBP', generatedBy: profile?.full_name ?? profile?.email ?? undefined }; };
  const gen = useMutation({ mutationFn: async () => sel.build(filters()), onSuccess: setPreview, onError: () => setPreview(null) });
  const exp = useMutation({ mutationFn: async (k: 'xlsx' | 'pdf' | 'csv') => { const d = preview ?? (await sel.build(filters())); const base = reportFileName(sel.id, d.entityLabel, k);
    if (k === 'xlsx') downloadBlob(await buildXlsx(d), base, MIME.xlsx); else if (k === 'pdf') downloadBlob(await buildPdf(d), base, MIME.pdf);
    else { const t = d.sections.flatMap((s) => s.tables ?? [])[0]; if (t) downloadBlob(new Blob([buildCsv(t.columns, t.rows)], { type: MIME.csv }), base, MIME.csv); } } });
  const canExport = can('reports', 'export');
  const uses = (k: ReportEntry['filters'][number]) => sel.filters.includes(k);
  return <div className="space-y-5">
    <PageHeader title="Reports & Analytics" description="Preview, then export to Excel, PDF or CSV. Preview and exports use the same numbers." />
    <div role="tablist" className="flex flex-wrap gap-1 border-b border-border">{CATEGORIES.map(([k, l]) => <button key={k} role="tab" aria-selected={cat === k} onClick={() => { setCat(k); const f = REPORTS.find((r) => r.category === k && r.modules.every((m) => can(m, 'view'))); if (f) setSel(f); setPreview(null); }} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${cat === k ? 'border-primary' : 'border-transparent text-muted-foreground'}`}>{l}</button>)}</div>
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <Card><CardContent className="p-2">{list.length === 0 ? <p className="p-3 text-sm text-muted-foreground">No reports available for your permissions.</p> : <ul>{list.map((r) => <li key={r.id}><button onClick={() => { setSel(r); setPreview(null); }} className={`w-full rounded px-3 py-2 text-left text-sm hover:bg-muted ${sel.id === r.id ? 'bg-muted font-medium' : ''}`}>{r.name}</button></li>)}</ul>}</CardContent></Card>
      <div className="space-y-4">
        <Card><CardHeader><CardTitle>{sel.name}</CardTitle><p className="text-sm text-muted-foreground">{sel.description}</p></CardHeader><CardContent className="space-y-3">
          {(uses('period') || uses('entity')) && <PeriodFilter state={p} />}
          <div className="flex flex-wrap gap-2">{uses('orderStatus') && <Select aria-label="Order status" className="w-48" value={os} onChange={(e) => setOs(e.target.value)}><option value="all">All order statuses</option>{ORDER_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>}
            {uses('paymentStatus') && <Select aria-label="Payment status" className="w-48" value={ps} onChange={(e) => setPs(e.target.value)}><option value="all">All payment statuses</option>{PAYMENT_STATUSES.map((s) => <option key={s}>{s}</option>)}</Select>}</div>
          <div className="flex flex-wrap gap-2"><Button loading={gen.isPending} onClick={() => gen.mutate()}><Eye className="mr-1 h-4 w-4" />Preview</Button>
            {canExport && (['xlsx', 'pdf', 'csv'] as const).map((k) => <Button key={k} variant="outline" disabled={exp.isPending} onClick={() => exp.mutate(k)}><Download className="mr-1 h-4 w-4" />{k.toUpperCase()}</Button>)}</div>
          {(gen.error || exp.error) && <ErrorState message={errorMessage(gen.error ?? exp.error)} />}</CardContent></Card>
        {preview && <Card><CardHeader><CardTitle>{preview.title}</CardTitle><p className="text-sm text-muted-foreground">{preview.entityLabel} · {preview.periodLabel} · {preview.currency}</p><div className="flex flex-wrap gap-1">{preview.filters.map((f) => <Badge key={f.label}>{f.label}: {f.value}</Badge>)}</div></CardHeader>
          <CardContent className="space-y-4">{preview.sections.map((s, i) => <div key={i} className="space-y-3">
            {s.summary && <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{s.summary.map((m) => <div key={m.label} className="rounded border border-border p-2"><p className="text-xs text-muted-foreground">{m.label}</p><p className="tabular font-semibold">{formatCell(m.value, m.type ?? 'text', preview.currency)}</p></div>)}</div>}
            {(s.tables ?? []).map((t, j) => <div key={j} className="overflow-x-auto">{t.title && <p className="mb-1 text-sm font-medium">{t.title}</p>}<Table><THead><TR>{t.columns.map((c) => <TH key={c.key}>{headerLabel(c, preview.currency)}</TH>)}</TR></THead><TBody>
              {t.rows.slice(0, 100).map((r, k) => <TR key={k}>{t.columns.map((c) => <TD key={c.key} className={c.type === 'money' || c.type === 'int' ? 'tabular text-right' : ''}>{r[c.key] === null || r[c.key] === undefined ? '—' : formatCell(r[c.key], c.type ?? 'text', preview.currency)}</TD>)}</TR>)}
              {t.totals && <TR className="font-semibold">{t.columns.map((c) => <TD key={c.key} className={c.type === 'money' ? 'tabular text-right' : ''}>{t.totals?.[c.key] === undefined ? '' : formatCell(t.totals[c.key], c.type ?? 'text', preview.currency)}</TD>)}</TR>}</TBody></Table>
              {t.rows.length > 100 && <p className="mt-1 text-xs text-muted-foreground">Showing the first 100 of {t.rows.length} rows. The export contains all rows.</p>}</div>)}</div>)}</CardContent></Card>}
      </div></div></div>;
}
