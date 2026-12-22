import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Trash2, Upload, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { ErrorState } from '@/components/common/PageHeader';
import { errorMessage, supabase } from '@/services/supabase/client';
import { type Contact, ok } from './api';
import { contactsFromCsv } from './csv';

export const useContacts = (entityId: string) => useQuery({ queryKey: ['mk-contacts', entityId], enabled: !!entityId, queryFn: async () => {
  const all: Contact[] = []; for (let from = 0; from < 20000; from += 1000) { const r = ok(await supabase.from('marketing_contacts').select('*').eq('entity_id', entityId).order('created_at', { ascending: false }).range(from, from + 999)) as Contact[]; all.push(...r); if (r.length < 1000) break; }
  return all; } });

export default function AudienceTab({ entityId }: { entityId: string }) {
  const qc = useQueryClient(); const q = useContacts(entityId); const [search, setSearch] = React.useState(''); const [show, setShow] = React.useState<'all' | 'subscribed' | 'unsubscribed'>('all');
  const [email, setEmail] = React.useState(''); const [name, setName] = React.useState(''); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mk-contacts', entityId] });
  const upsert = async (rows: { email: string; name: string }[], source: string) => { let added = 0, dup = 0, bad = 0; for (let i = 0; i < rows.length; i += 500) { const r = ok(await supabase.rpc('marketing_contacts_upsert', { p_entity: entityId, p_rows: rows.slice(i, i + 500), p_source: source })) as { added: number; already_there: number; invalid: number }; added += r.added; dup += r.already_there; bad += r.invalid; } return { added, dup, bad }; };
  const add = useMutation({ mutationFn: () => upsert([{ email, name }], 'manual'), onSuccess: (r) => { setMsg({ ok: r.added > 0, text: r.added ? 'Contact added.' : r.bad ? 'That email address is not valid.' : 'That contact already exists.' }); setEmail(''); setName(''); refresh(); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const importCsv = useMutation({ mutationFn: async (file: File) => { const rows = contactsFromCsv(await file.text()); if (!rows.length) throw new Error('No email addresses found. The file needs a column called Email.'); return upsert(rows, 'import'); },
    onSuccess: (r) => { setMsg({ ok: true, text: `${r.added} added, ${r.dup} already there${r.bad ? `, ${r.bad} invalid` : ''}.` }); refresh(); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const fromOrders = useMutation({ mutationFn: async () => ok(await supabase.rpc('marketing_import_from_orders', { p_entity: entityId })) as { added: number; note?: string }, onSuccess: (r) => { setMsg({ ok: !r.note, text: r.note ?? `${r.added} customers added from orders.` }); refresh(); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const sub = useMutation({ mutationFn: async (c: Contact) => { const { error } = await supabase.rpc('marketing_set_subscription', { p_entity: entityId, p_email: c.email, p_subscribed: !c.subscribed }); if (error) throw new Error(error.message); }, onSuccess: refresh, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const del = useMutation({ mutationFn: async (id: string) => { const { error } = await supabase.rpc('marketing_delete_contact', { p_id: id }); if (error) throw new Error(error.message); }, onSuccess: refresh, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const all = q.data ?? []; const rows = all.filter((c) => (show === 'all' || (show === 'subscribed') === c.subscribed) && (!search || (c.email + ' ' + c.full_name).toLowerCase().includes(search.toLowerCase())));
  if (q.error) return <ErrorState message={errorMessage(q.error)} />;
  return (
    <div className="space-y-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Email" htmlFor="a-e"><Input id="a-e" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label="Name" htmlFor="a-n"><Input id="a-n" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Button variant="outline" onClick={() => add.mutate()} loading={add.isPending} disabled={!email}><UserPlus className="h-4 w-4" />Add</Button>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium hover:bg-muted"><Upload className="h-4 w-4" />Import CSV<input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) importCsv.mutate(f); e.target.value = ''; }} /></label>
          <Button variant="outline" onClick={() => fromOrders.mutate()} loading={fromOrders.isPending}><Download className="h-4 w-4" />Import from orders</Button>
        </div>
        {msg && <p className={`text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</p>}
        <p className="text-xs text-muted-foreground">Only email people who bought from you or agreed to hear from you. Export "customers" from Shopify or WooCommerce as CSV and import it here. Everyone who clicks Unsubscribe is excluded automatically from all future sends.</p>
      </Card>
      <Card className="p-4"><div className="mb-3 flex flex-wrap items-center gap-3"><Input aria-label="Search contacts" className="w-64" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Show" className="w-44" value={show} onChange={(e) => setShow(e.target.value as typeof show)}><option value="all">All</option><option value="subscribed">Subscribed</option><option value="unsubscribed">Unsubscribed</option></Select>
        <span className="ml-auto text-sm text-muted-foreground">{all.filter((c) => c.subscribed).length} subscribed · {all.filter((c) => !c.subscribed).length} unsubscribed</span></div>
        {q.isLoading ? <Skeleton className="h-40" /> : !rows.length ? <p className="py-6 text-center text-sm text-muted-foreground">No contacts yet. Add one, or import a CSV.</p> : (
          <div className="divide-y">{rows.slice(0, 200).map((c) => (
            <div key={c.id} className="flex items-center gap-3 py-2 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-medium">{c.full_name || c.email}</p>{c.full_name && <p className="truncate text-xs text-muted-foreground">{c.email}</p>}</div>
              <Badge tone={c.subscribed ? 'success' : 'warning'}>{c.subscribed ? 'Subscribed' : 'Unsubscribed'}</Badge>
              <Button variant="ghost" size="sm" onClick={() => sub.mutate(c)}>{c.subscribed ? 'Unsubscribe' : 'Resubscribe'}</Button>
              <button aria-label={`Delete ${c.email}`} onClick={() => { if (confirm(`Delete ${c.email}?`)) del.mutate(c.id); }} className="text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button></div>))}
            {rows.length > 200 && <p className="pt-3 text-center text-xs text-muted-foreground">Showing the first 200 of {rows.length}. Use search to find others.</p>}</div>)}</Card>
    </div>
  );
}
