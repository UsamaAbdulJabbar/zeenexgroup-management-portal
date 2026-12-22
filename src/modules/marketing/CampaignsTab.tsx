import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pause, Play, Plus, Send } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { ErrorState } from '@/components/common/PageHeader';
import { errorMessage, supabase } from '@/services/supabase/client';
import { type Campaign, callFn, ok } from './api';
import { useContacts } from './AudienceTab';
import { useMailAccounts } from './SenderTab';
import { useTemplates } from './TemplatesTab';

const TONE = { draft: 'neutral', sending: 'info', paused: 'warning', done: 'success', cancelled: 'neutral' } as const;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Keeps asking the server to send the next few emails until the campaign is finished (or you pause it). */
function Runner({ c, onChange }: { c: Campaign; onChange: () => void }) {
  const [running, setRunning] = React.useState(false); const stop = React.useRef(false); const [err, setErr] = React.useState<string | null>(null);
  const run = async () => {
    setRunning(true); stop.current = false; setErr(null); let empty = 0;
    try {
      while (!stop.current) {
        const r = await callFn<{ batch_sent: number; batch_failed: number; campaign?: { status: string } }>('email-send', { campaign_id: c.id, batch: 15 }); onChange();
        const st = r.campaign?.status; if (!st || st === 'done' || st === 'paused' || st === 'cancelled') break;
        if (r.batch_sent + r.batch_failed === 0) { if (++empty >= 3) break; await sleep(3000); } else empty = 0;
      }
    } catch (e) { setErr(errorMessage(e)); } finally { setRunning(false); onChange(); }
  };
  const setStatus = async (s: 'paused' | 'sending' | 'cancelled') => { stop.current = s !== 'sending'; await supabase.rpc('marketing_campaign_set_status', { p_id: c.id, p_status: s }); onChange(); if (s === 'sending') void run(); };
  const pct = c.total ? Math.round(((c.sent + c.failed) / c.total) * 100) : 0;
  return (
    <div className="space-y-2"><div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} /></div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{c.sent} sent{c.failed ? `, ${c.failed} failed` : ''} of {c.total}</span>
        <span className="ml-auto flex gap-2">{(c.status === 'sending' || c.status === 'draft') && !running && <Button size="sm" onClick={() => void run()}><Play className="h-3.5 w-3.5" />Continue sending</Button>}
          {running && <Button size="sm" variant="outline" onClick={() => void setStatus('paused')}><Pause className="h-3.5 w-3.5" />Pause</Button>}
          {c.status === 'paused' && <Button size="sm" onClick={() => void setStatus('sending')}><Play className="h-3.5 w-3.5" />Resume</Button>}
          {(c.status === 'paused' || c.status === 'sending') && !running && <Button size="sm" variant="ghost" onClick={() => { if (confirm('Cancel this campaign? Emails not yet sent will not be sent.')) void setStatus('cancelled'); }}>Cancel</Button>}</span></div>
      {running && <p className="text-xs text-muted-foreground">Sending… keep this page open. It sends a few emails every few seconds so your mailbox is not blocked.</p>}
      {err && <p className="text-xs text-destructive">{err}</p>}</div>
  );
}

export default function CampaignsTab({ entityId, entityName }: { entityId: string; entityName: string }) {
  const qc = useQueryClient(); const { profile } = useAuth(); const [creating, setCreating] = React.useState(false);
  const camps = useQuery({ queryKey: ['mk-campaigns', entityId], refetchInterval: 15_000, queryFn: async () => ok(await supabase.from('email_campaigns').select('id,entity_id,template_id,name,subject,status,total,sent,failed,created_at').eq('entity_id', entityId).order('created_at', { ascending: false }).limit(30)) as Campaign[] });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mk-campaigns', entityId] });
  const tpl = useTemplates(entityId); const contacts = useContacts(entityId); const acc = useMailAccounts(); const account = acc.data?.find((a) => a.entity_id === entityId);
  const [tid, setTid] = React.useState(''); const [name, setName] = React.useState(''); const [subject, setSubject] = React.useState(''); const [pre, setPre] = React.useState('');
  const [aud, setAud] = React.useState<'all' | 'pick'>('all'); const [picked, setPicked] = React.useState<Set<string>>(new Set()); const [filter, setFilter] = React.useState('');
  const [testTo, setTestTo] = React.useState(profile?.email ?? ''); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const t = tpl.data?.find((x) => x.id === tid); const subs = (contacts.data ?? []).filter((c) => c.subscribed);
  React.useEffect(() => { if (t) { setSubject(t.subject); setPre(t.preheader); if (!name) setName(t.name); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tid]);
  const test = useMutation({ mutationFn: () => callFn('email-send', { action: 'test', entity_id: entityId, html: t!.html, subject, to: testTo }), onSuccess: () => setMsg({ ok: true, text: `Preview sent to ${testTo}.` }), onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const create = useMutation({ mutationFn: async () => {
      const id = ok(await supabase.rpc('marketing_campaign_create', { p_entity: entityId, p_template: tid, p_name: name || t!.name, p_subject: subject, p_preheader: pre, p_html: t!.html, p_contact_ids: aud === 'all' ? null : [...picked] })) as string;
      await callFn('email-send', { campaign_id: id, batch: 1 }).catch(() => undefined); return id; },
    onSuccess: () => { setCreating(false); setMsg(null); setTid(''); setName(''); setPicked(new Set()); refresh(); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  if (camps.error) return <ErrorState message={errorMessage(camps.error)} />;
  const count = aud === 'all' ? subs.length : picked.size; const ready = !!t && !!subject.trim() && count > 0 && !!account;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">Emails are sent from {account ? <b>{account.from_email}</b> : 'the business mailbox (set it up in the Sender tab first)'}.</p><Button onClick={() => setCreating(!creating)} disabled={!account}><Plus className="h-4 w-4" />New campaign</Button></div>
      {creating && (
        <Card className="space-y-4 p-4">
          <h3 className="text-sm font-semibold">New campaign for {entityName}</h3>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Template" htmlFor="c-t"><Select id="c-t" value={tid} onChange={(e) => setTid(e.target.value)}><option value="">Choose a template…</option>{(tpl.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
            <Field label="Campaign name (internal)" htmlFor="c-n"><Input id="c-n" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Subject line" htmlFor="c-s"><Input id="c-s" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Field label="Preview text" htmlFor="c-p" hint="Used inside the saved template."><Input id="c-p" value={pre} onChange={(e) => setPre(e.target.value)} disabled /></Field>
          </div>
          <div className="space-y-2"><p className="text-sm font-medium">Who gets it</p>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="aud" checked={aud === 'all'} onChange={() => setAud('all')} />Every subscribed customer ({subs.length})</label>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name="aud" checked={aud === 'pick'} onChange={() => setAud('pick')} />Choose customers ({picked.size} selected)</label>
            {aud === 'pick' && (<div className="space-y-2 rounded-2xl border p-3"><div className="flex gap-2"><Input aria-label="Search customers" placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} />
              <Button variant="outline" size="sm" onClick={() => setPicked(new Set(subs.filter((c) => !filter || (c.email + c.full_name).toLowerCase().includes(filter.toLowerCase())).map((c) => c.id)))}>Select shown</Button><Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Button></div>
              <div className="max-h-56 space-y-1 overflow-auto">{subs.filter((c) => !filter || (c.email + c.full_name).toLowerCase().includes(filter.toLowerCase())).slice(0, 300).map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={picked.has(c.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(c.id); else n.delete(c.id); setPicked(n); }} />{c.full_name || c.email}<span className="text-xs text-muted-foreground">{c.full_name ? c.email : ''}</span></label>))}</div></div>)}
          </div>
          <div className="flex flex-wrap items-end gap-3 border-t pt-3">
            <Field label="Send a preview to" htmlFor="c-tt"><Input id="c-tt" type="email" className="w-64" value={testTo} onChange={(e) => setTestTo(e.target.value)} /></Field>
            <Button variant="outline" onClick={() => test.mutate()} loading={test.isPending} disabled={!t || !testTo}>Send preview</Button>
            <Button className="ml-auto" onClick={() => { if (confirm(`Send "${subject}" to ${count} customer${count === 1 ? '' : 's'} from ${account?.from_email}?`)) create.mutate(); }} loading={create.isPending} disabled={!ready}><Send className="h-4 w-4" />Send to {count}</Button></div>
          {msg && <p className={`text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</p>}
        </Card>)}
      {camps.isLoading ? <Skeleton className="h-40" /> : !camps.data?.length ? <Card className="p-8 text-center text-sm text-muted-foreground">No campaigns yet.</Card> :
        camps.data.map((c) => (
          <Card key={c.id} className="space-y-3 p-4"><div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{c.name}</span><Badge tone={TONE[c.status]}>{c.status}</Badge><span className="truncate text-xs text-muted-foreground">{c.subject}</span><span className="ml-auto text-xs text-muted-foreground">{new Date(c.created_at).toLocaleString('en-GB')}</span></div>
            <Runner c={c} onChange={refresh} /></Card>))}
    </div>
  );
}
