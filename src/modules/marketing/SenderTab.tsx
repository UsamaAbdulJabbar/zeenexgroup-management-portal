import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, MailWarning } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { ErrorState } from '@/components/common/PageHeader';
import { errorMessage, supabase } from '@/services/supabase/client';
import { type MailStatus, callFn, ok } from './api';

export const useMailAccounts = () => useQuery({ queryKey: ['mail-accounts'], queryFn: async () => ok(await supabase.rpc('mail_accounts_status')) as MailStatus[] });

export default function SenderTab({ entityId, entityName }: { entityId: string; entityName: string }) {
  const qc = useQueryClient(); const q = useMailAccounts(); const cur = q.data?.find((a) => a.entity_id === entityId);
  const empty = { from_name: entityName, from_email: '', smtp_host: 'smtp.hostinger.com', smtp_user: '', smtp_pass: '', reply_to: '', address: '' };
  const [f, setF] = React.useState(empty); const [testTo, setTestTo] = React.useState(''); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  React.useEffect(() => { setF(cur ? { from_name: cur.from_name, from_email: cur.from_email, smtp_host: cur.smtp_host, smtp_user: cur.smtp_user, smtp_pass: '', reply_to: cur.reply_to ?? '', address: cur.address_footer } : { ...empty, from_name: entityName }); setMsg(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [entityId, cur?.from_email]);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  const save = useMutation({ mutationFn: () => callFn('mail-account', { action: 'save', entity_id: entityId, ...f, smtp_port: 465, smtp_user: f.smtp_user || f.from_email }),
    onSuccess: () => { setMsg({ ok: true, text: 'Saved. Now send a test email to check the login.' }); setF((x) => ({ ...x, smtp_pass: '' })); void qc.invalidateQueries({ queryKey: ['mail-accounts'] }); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const test = useMutation({ mutationFn: () => callFn('mail-account', { action: 'test', entity_id: entityId, to: testTo }),
    onSuccess: () => { setMsg({ ok: true, text: `Test email sent to ${testTo}. Check the inbox (and spam).` }); void qc.invalidateQueries({ queryKey: ['mail-accounts'] }); }, onError: (e) => { setMsg({ ok: false, text: errorMessage(e) }); void qc.invalidateQueries({ queryKey: ['mail-accounts'] }); } });
  if (q.error) return <ErrorState message={errorMessage(q.error)} />; if (q.isLoading) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
      <Card className="space-y-4 p-4">
        <div className="flex items-center gap-2 text-sm">{cur?.last_test_ok ? <><CheckCircle2 className="h-5 w-5 text-success" /><b>{cur.from_email}</b> is connected and tested.</> : cur ? <><MailWarning className="h-5 w-5 text-warning" />Saved, but not tested yet{cur.last_test_error ? `: ${cur.last_test_error}` : '.'}</> : <><MailWarning className="h-5 w-5 text-warning" />No mailbox connected for {entityName} yet.</>}</div>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label="Sender name" htmlFor="s-n" hint="What customers see, e.g. Zeepets"><Input id="s-n" value={f.from_name} onChange={(e) => set('from_name', e.target.value)} /></Field>
          <Field label="Business email address" htmlFor="s-e" hint="The mailbox you bought on Hostinger"><Input id="s-e" type="email" value={f.from_email} onChange={(e) => set('from_email', e.target.value)} placeholder="hello@yourbusiness.com" /></Field>
          <Field label="Mailbox password" htmlFor="s-p" hint={cur ? 'Leave empty to keep the saved password.' : 'The password of this email account'}><Input id="s-p" type="password" autoComplete="new-password" value={f.smtp_pass} onChange={(e) => set('smtp_pass', e.target.value)} /></Field>
          <Field label="Login name" htmlFor="s-u" hint="Usually the full email address (leave empty to use it)"><Input id="s-u" value={f.smtp_user} onChange={(e) => set('smtp_user', e.target.value)} placeholder={f.from_email} /></Field>
          <Field label="Mail server" htmlFor="s-h" hint="Hostinger: smtp.hostinger.com, port 465 (SSL)"><Input id="s-h" value={f.smtp_host} onChange={(e) => set('smtp_host', e.target.value)} /></Field>
          <Field label="Replies go to (optional)" htmlFor="s-r"><Input id="s-r" type="email" value={f.reply_to} onChange={(e) => set('reply_to', e.target.value)} /></Field>
          <div className="md:col-span-2"><Field label="Business address for the email footer" htmlFor="s-a" hint="UK law asks marketing emails to say who sent them."><Input id="s-a" value={f.address} onChange={(e) => set('address', e.target.value)} placeholder="Zeepets, 12 High Street, London, UK" /></Field></div>
        </div>
        <div className="flex flex-wrap items-center gap-3"><Button onClick={() => save.mutate()} loading={save.isPending} disabled={!f.from_email || (!cur && !f.smtp_pass)}>Save mailbox</Button>
          <div className="flex items-center gap-2"><Input aria-label="Send a test to" className="w-64" type="email" placeholder="Send a test email to…" value={testTo} onChange={(e) => setTestTo(e.target.value)} /><Button variant="outline" onClick={() => test.mutate()} loading={test.isPending} disabled={!cur || !testTo}>Send test</Button></div></div>
        {msg && <p className={`break-words text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</p>}
      </Card>
      <Card className="space-y-2 p-4 text-sm text-muted-foreground"><p className="font-semibold text-foreground">Where to find the details</p>
        <p>Hostinger → Emails → your domain → <b>Configure email app</b>. Use the outgoing (SMTP) server <b>smtp.hostinger.com</b>, port <b>465</b>, SSL.</p>
        <p>The login is the full email address and the password you set for that mailbox. Mails are sent <b>from your business address</b>, so replies and bounces go to your own inbox.</p>
        <p>Hostinger limits how many emails a mailbox can send per hour and per day. The portal sends slowly on purpose; check your plan's limit before a big campaign.</p>
        <p>For best delivery, make sure your domain's SPF and DKIM records are on (Hostinger sets these up automatically for domains they host).</p></Card>
    </div>
  );
}
