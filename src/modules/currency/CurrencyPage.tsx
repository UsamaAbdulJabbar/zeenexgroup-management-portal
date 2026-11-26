import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { formatDate } from '@/lib/formatting/money';
import { supabase, errorMessage } from '@/services/supabase/client';

interface Rate { id: string; from_currency: string; to_currency: string; rate: string; rate_date: string; source: string; is_manual: boolean; fetched_at: string }
export default function CurrencyPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const edit = can('currency', 'edit') || can('currency', 'create');
  const cur = useQuery({ queryKey: ['currencies-all'], queryFn: async () => { const { data, error } = await supabase.from('currencies').select('*').order('code'); if (error) throw new Error(error.message); return data as { code: string; name: string; symbol: string; is_active: boolean }[]; } });
  const latest = useQuery({ queryKey: ['rates-latest'], queryFn: async () => { const { data, error } = await supabase.from('latest_exchange_rates').select('*'); if (error) throw new Error(error.message); return data as Rate[]; } });
  const hist = useQuery({ queryKey: ['rates-history'], queryFn: async () => { const { data, error } = await supabase.from('exchange_rates').select('*').order('rate_date', { ascending: false }).order('fetched_at', { ascending: false }).limit(100); if (error) throw new Error(error.message); return data as Rate[]; } });
  const status = useQuery({ queryKey: ['rate-provider'], retry: false, queryFn: async () => { const { data, error } = await supabase.functions.invoke('fetch-exchange-rate', { body: { action: 'status' } }); if (error) throw error; return data as { configured: boolean; provider: string }; } });
  const [f, setF] = React.useState({ from: 'USD', to: 'GBP', rate: '', date: new Date().toISOString().slice(0, 10) }); const [msg, setMsg] = React.useState<string | null>(null);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['rates-latest'] }); void qc.invalidateQueries({ queryKey: ['rates-history'] }); };
  const add = useMutation({ mutationFn: async () => { const r = Number(f.rate); if (!(r > 0)) throw new Error('Enter a rate greater than zero'); if (f.from === f.to) throw new Error('Choose two different currencies');
    const { error } = await supabase.from('exchange_rates').insert({ from_currency: f.from, to_currency: f.to, rate: f.rate, rate_date: f.date, source: 'manual', is_manual: true }); if (error) throw new Error(error.message); },
    onSuccess: () => { setF({ ...f, rate: '' }); setMsg(null); refresh(); }, onError: (e) => setMsg(errorMessage(e)) });
  const live = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke('fetch-exchange-rate', { body: { from: f.from, to: f.to } }); if (error) throw error; if (!data?.ok) throw new Error(data?.error ?? 'Rate fetch failed'); },
    onSuccess: () => { setMsg(null); refresh(); }, onError: (e) => setMsg(errorMessage(e)) });
  const codes = (cur.data ?? []).filter((c) => c.is_active).map((c) => c.code);
  return <div className="space-y-5">
    <PageHeader title="Currency Management" description="Reporting currency is GBP; supplier costs are usually USD. Each order stores the rate used at the time, so history never changes." />
    {(cur.error || latest.error) && <ErrorState message={errorMessage(cur.error ?? latest.error)} />}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader><CardTitle>Latest rates</CardTitle></CardHeader><CardContent>{(latest.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">No rates yet. Add a USD → GBP rate to enter orders with USD supplier costs.</p> :
        <ul className="space-y-1 text-sm">{(latest.data ?? []).map((r) => <li key={r.id} className="flex justify-between"><span>1 {r.from_currency} = {Number(r.rate)} {r.to_currency}</span><span className="text-muted-foreground">{formatDate(r.rate_date)} · {r.is_manual ? 'manual' : r.source}</span></li>)}</ul>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Add rate</CardTitle></CardHeader><CardContent className="space-y-3">
        {edit ? <><div className="grid grid-cols-2 gap-3">
          <Field label="From" htmlFor="c-f"><Select id="c-f" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}>{codes.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="To" htmlFor="c-t"><Select id="c-t" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}>{codes.map((c) => <option key={c}>{c}</option>)}</Select></Field>
          <Field label="Rate" htmlFor="c-r"><Input id="c-r" inputMode="decimal" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></Field>
          <Field label="Rate date" htmlFor="c-d"><Input id="c-d" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field></div>
          <div className="flex flex-wrap items-center gap-2"><Button loading={add.isPending} onClick={() => add.mutate()}>Save manual rate</Button>
            <Button variant="outline" loading={live.isPending} disabled={!status.data?.configured} onClick={() => live.mutate()}>Fetch live rate</Button>
            <Badge tone={status.data?.configured ? 'success' : 'neutral'}>{status.data?.configured ? `Provider: ${status.data.provider}` : 'Live provider not configured'}</Badge></div>
          {!status.data?.configured && <p className="text-xs text-muted-foreground">Set CURRENCY_API_KEY as an Edge Function secret to enable live rates (see docs). Manual entry always works.</p>}
          {msg && <p role="alert" className="text-sm text-destructive">{msg}</p>}</> : <p className="text-sm text-muted-foreground">You can view rates but not change them.</p>}</CardContent></Card></div>
    <Card><CardHeader><CardTitle>Rate history</CardTitle></CardHeader><CardContent className="p-0"><Table><THead><TR><TH>Date</TH><TH>Pair</TH><TH>Rate</TH><TH>Source</TH></TR></THead><TBody>
      {(hist.data ?? []).map((r) => <TR key={r.id}><TD>{formatDate(r.rate_date)}</TD><TD>{r.from_currency} → {r.to_currency}</TD><TD className="tabular">{Number(r.rate)}</TD><TD><Badge tone={r.is_manual ? 'neutral' : 'info'}>{r.is_manual ? 'manual' : r.source}</Badge></TD></TR>)}</TBody></Table></CardContent></Card>
    <Card><CardHeader><CardTitle>Currencies</CardTitle></CardHeader><CardContent className="flex flex-wrap gap-2">{(cur.data ?? []).map((c) => <Badge key={c.code} tone={c.is_active ? 'info' : 'neutral'}>{c.code} {c.symbol} · {c.name}</Badge>)}</CardContent></Card>
  </div>;
}
