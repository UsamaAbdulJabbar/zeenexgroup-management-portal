import * as React from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input, Select } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { ErrorState } from '@/components/common/PageHeader';
import { downloadBlob, MIME } from '@/lib/exports';
import { buildXlsx } from '@/lib/exports';
import { useEntities } from '@/modules/business-entities/hooks';
import { errorMessage } from '@/services/supabase/client';
import * as api from './api';
import { FIELDS, TEMPLATE_CSV, TEMPLATE_HEADERS, autoMap, parseCsv, parseXlsx, prepareOrders, type Mapping, type PreparedOrder, type Table } from './import/parse';
import type { MdrBase, TaxTreatment } from '@/lib/calculations';

/** Wizard: file -> column mapping -> validated preview with profit -> import. Duplicates (same business + order number) are skipped by the database. */
export default function ImportModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const entities = useEntities();
  const [entityId, setEntityId] = React.useState('');
  const [table, setTable] = React.useState<Table | null>(null);
  const [map, setMap] = React.useState<Mapping | null>(null);
  const [rate, setRate] = React.useState('');
  const [rateInfo, setRateInfo] = React.useState('');
  const [err, setErr] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [result, setResult] = React.useState<{ ok: number; dup: number; failed: { no: string; error: string }[] } | null>(null);
  const entity = entities.data?.find((e) => e.id === entityId);

  React.useEffect(() => { if (!open) { setTable(null); setMap(null); setResult(null); setErr(null); setEntityId(''); setRate(''); } }, [open]);
  React.useEffect(() => {
    if (!entity) return;
    void api.latestRate(entity.supplier_currency ?? 'USD', entity.selling_currency ?? 'GBP').then((r) => { setRate(r?.rate ?? ''); setRateInfo(r ? `Latest stored rate (${r.source}, ${r.rate_date ?? ''})` : 'No stored rate for this currency pair. Enter the rate manually.'); }).catch(() => undefined);
  }, [entity]);

  const defaults = entity && rate ? {
    entity_id: entity.id, exchangeRate: rate, exchangeRateSource: 'import-batch', mdrPercentage: String(entity.mdr_percentage ?? 0), mdrBase: (entity.calculation_base ?? 'tax_inclusive_total') as MdrBase,
    fixedFee: String(entity.fixed_fee ?? 0), vatRate: String(entity.vat_percentage ?? 0), taxTreatment: (entity.tax_treatment ?? 'inclusive') as TaxTreatment } : null;
  const prepared = React.useMemo(() => (table && map && defaults ? prepareOrders(table, 0, map, defaults) : null), [table, map, defaults?.entity_id, defaults?.exchangeRate]);  // eslint-disable-line react-hooks/exhaustive-deps
  const missing = map ? FIELDS.filter((f) => f.required && map[f.key] < 0).map((f) => f.label) : [];

  const onFile = async (file: File) => {
    setErr(null); setResult(null);
    try {
      const t = /\.xlsx$/i.test(file.name) ? await parseXlsx(await file.arrayBuffer()) : parseCsv(await file.text());
      if (t.length < 2) throw new Error('The file has no data rows.');
      setTable(t); setMap(autoMap(t[0]));
    } catch (e) { setErr(errorMessage(e)); }
  };
  const template = async (kind: 'csv' | 'xlsx') => {
    if (kind === 'csv') return downloadBlob(TEMPLATE_CSV, 'orders_import_template.csv', MIME.csv);
    downloadBlob(await buildXlsx({ title: 'Orders import template', entityLabel: '—', periodLabel: '—', currency: 'GBP', filters: [], generatedAt: new Date(),
      sections: [{ sheetName: 'Orders', title: 'Template', tables: [{ columns: TEMPLATE_HEADERS.map((h, i) => ({ key: String(i), header: h })), rows: [{ 0: '2026-11-02', 1: '#1001', 2: 'Pet bed', 3: 'SKU-1', 4: '2', 5: '4.50', 6: '3.20', 7: '19.99', 8: '0', 9: '0' }] }] }] }), 'orders_import_template.xlsx', MIME.xlsx);
  };
  const run = async () => {
    if (!prepared) return; setBusy(true); setErr(null);
    try {
      const valid = prepared.orders.filter((o) => !o.error); const out: { ok: number; dup: number; failed: { no: string; error: string }[] } = { ok: 0, dup: 0, failed: [] };
      for (let i = 0; i < valid.length; i += 50) {
        const batch = valid.slice(i, i + 50);
        const res = await api.importOrders(batch.map((o) => ({ order: o.order, items: o.items })));
        res.forEach((r) => { if (r.ok) out.ok++; else if (r.duplicate) out.dup++; else out.failed.push({ no: String(batch[r.index].order.order_number), error: api.friendlyOrderError({ message: r.error }) }); });
      }
      setResult(out); onDone();
    } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); }
  };
  const bad = prepared?.orders.filter((o) => o.error) ?? []; const good = prepared?.orders.filter((o) => !o.error) ?? [];
  return (
    <Modal open={open} onClose={onClose} title="Import orders" description="CSV or Excel (.xlsx). Several rows with the same order number become one order with several items."
      footer={<><Button variant="outline" onClick={onClose}>{result ? 'Close' : 'Cancel'}</Button>{!result && <Button loading={busy} disabled={!good.length || missing.length > 0} onClick={() => void run()}>Import {good.length} order{good.length === 1 ? '' : 's'}</Button>}</>}>
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" onClick={() => void template('xlsx')}><Download className="h-3.5 w-3.5" />Template (.xlsx)</Button><Button size="sm" variant="outline" onClick={() => void template('csv')}><Download className="h-3.5 w-3.5" />Template (.csv)</Button></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Business" htmlFor="imp-ent" required><Select id="imp-ent" value={entityId} onChange={(e) => setEntityId(e.target.value)}><option value="">Select…</option>{(entities.data ?? []).filter((e) => e.status === 'active').map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
          <Field label={`Exchange rate (${entity?.supplier_currency ?? 'supplier'} → ${entity?.selling_currency ?? 'selling'})`} htmlFor="imp-rate" required hint={rateInfo || 'Applied to every imported order and saved with it.'}><Input id="imp-rate" inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} /></Field>
        </div>
        <Field label="File" htmlFor="imp-file"><Input id="imp-file" type="file" accept=".csv,.xlsx" disabled={!entityId} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }} /></Field>
        {err && <ErrorState message={err} />}
        {table && map && !result && <>
          <div><p className="mb-2 text-sm font-medium">Column mapping</p><div className="grid gap-2 sm:grid-cols-2">{FIELDS.map((f) => (
            <label key={f.key} className="flex items-center justify-between gap-2 text-sm"><span>{f.label}{f.required && <span className="text-destructive"> *</span>}</span>
              <Select className="w-44" value={map[f.key]} onChange={(e) => setMap({ ...map, [f.key]: Number(e.target.value) })}><option value={-1}>— not in file —</option>{table[0].map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}</Select></label>))}</div>
            {missing.length > 0 && <p className="mt-2 text-xs text-destructive">Map the required columns: {missing.join(', ')}.</p>}</div>
          {!defaults && <p className="text-xs text-warning">Select a business and enter an exchange rate to preview profits.</p>}
          {prepared && <div className="space-y-2 text-sm">
            <p><strong>{good.length}</strong> ready · <strong className={bad.length ? 'text-destructive' : ''}>{bad.length + prepared.errors.length}</strong> with problems (these are skipped).</p>
            <div className="max-h-48 overflow-auto rounded border border-border"><table className="w-full text-xs"><thead className="bg-muted/50"><tr><th className="p-2 text-left">Order</th><th className="p-2 text-left">Date</th><th className="p-2 text-right">Items</th><th className="p-2 text-right">Profit (GBP)</th><th className="p-2 text-left">Check</th></tr></thead>
              <tbody>{[...good, ...bad].slice(0, 100).map((o: PreparedOrder) => <tr key={String(o.order.order_number)} className="border-t border-border"><td className="p-2">{String(o.order.order_number)}</td><td className="p-2">{String(o.order.order_date ?? '')}</td><td className="tabular p-2 text-right">{o.items.length}</td><td className="tabular p-2 text-right">{o.profit}</td><td className={`p-2 ${o.error ? 'text-destructive' : 'text-success'}`}>{o.error ?? 'OK'}</td></tr>)}</tbody></table></div>
            {prepared.errors.length > 0 && <p className="text-xs text-destructive">{prepared.errors.slice(0, 5).map((e) => `Row ${e.line}: ${e.message}`).join(' · ')}</p>}
          </div>}
        </>}
        {result && <div className="rounded-md border border-border bg-muted/40 p-3 text-sm"><p><strong>{result.ok}</strong> imported · <strong>{result.dup}</strong> skipped as duplicates · <strong>{result.failed.length}</strong> failed.</p>
          {result.failed.slice(0, 10).map((f) => <p key={f.no} className="text-xs text-destructive">{f.no}: {f.error}</p>)}</div>}
      </div>
    </Modal>
  );
}
