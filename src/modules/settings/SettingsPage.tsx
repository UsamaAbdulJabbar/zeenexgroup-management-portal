import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';
import { PERMISSION_MODULES as MODULES } from '@/lib/permissions';

type Tab = 'general' | 'notifications' | 'email' | 'roles';
const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
export function useSettings() { return useQuery({ queryKey: ['settings'], queryFn: async () => Object.fromEntries(ok(await supabase.from('system_settings').select('key,value')).map((r: { key: string; value: unknown }) => [r.key, r.value])) as Record<string, unknown> }); }

export default function SettingsPage() {
  const [tab, setTab] = React.useState<Tab>('general'); const { can } = useAuth();
  return <div className="space-y-5"><PageHeader title="Settings" description="Company information, reporting preferences, notification thresholds, and roles & permissions." />
    <div role="tablist" className="flex gap-1 border-b border-border">{([['general', 'General'], ['notifications', 'Notifications'], ['email', 'Email'], ['roles', 'Roles & permissions']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary' : 'border-transparent text-muted-foreground'}`}>{l}</button>)}</div>
    {tab === 'general' && <General canEdit={can('settings', 'edit')} />}{tab === 'notifications' && <NotifSettings canEdit={can('settings', 'edit')} />}{tab === 'email' && <EmailSettings canEdit={can('settings', 'edit')} />}{tab === 'roles' && <Roles canEdit={can('settings', 'edit')} />}</div>;
}

function useSave() { const qc = useQueryClient(); return useMutation({ mutationFn: async (kv: Record<string, unknown>) => { for (const [key, value] of Object.entries(kv)) { const { error } = await supabase.from('system_settings').upsert({ key, value }); if (error) throw new Error(error.message); } }, onSuccess: () => { void qc.invalidateQueries({ queryKey: ['settings'] }); } }); }

function General({ canEdit }: { canEdit: boolean }) {
  const s = useSettings(); const save = useSave(); const [v, setV] = React.useState<{ company: string; tz: string; df: string } | null>(null); const [saved, setSaved] = React.useState(false);
  React.useEffect(() => { if (s.data && !v) setV({ company: String((s.data.company as { name?: string })?.name ?? ''), tz: String(s.data.reporting_timezone ?? 'Europe/London'), df: String(s.data.date_format ?? 'DD/MM/YYYY') }); }, [s.data, v]);
  if (s.error) return <ErrorState message={errorMessage(s.error)} />; if (!v) return null;
  const zones: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? ['Europe/London', 'UTC'];
  return <Card><CardHeader><CardTitle>General</CardTitle></CardHeader><CardContent className="max-w-xl space-y-3">
    <Field label="Company name" htmlFor="s-c"><Input id="s-c" disabled={!canEdit} value={v.company} onChange={(e) => setV({ ...v, company: e.target.value })} /></Field>
    <Field label="Reporting timezone" htmlFor="s-tz" hint="Used for 'Today', 'This month' and other period filters."><Select id="s-tz" disabled={!canEdit} value={v.tz} onChange={(e) => setV({ ...v, tz: e.target.value })}>{zones.map((z) => <option key={z}>{z}</option>)}</Select></Field>
    <Field label="Date format" htmlFor="s-df"><Select id="s-df" disabled={!canEdit} value={v.df} onChange={(e) => setV({ ...v, df: e.target.value })}><option>DD/MM/YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></Select></Field>
    <p className="text-sm text-muted-foreground">Reporting currency: <b>{String(s.data?.reporting_currency ?? 'GBP')}</b> (all totals are GBP; supplier costs convert from USD using the stored rate).</p>
    {canEdit && <Button loading={save.isPending} onClick={() => save.mutate({ company: { name: v.company }, reporting_timezone: v.tz, date_format: v.df }, { onSuccess: () => setSaved(true) })}>Save</Button>}
    {saved && <p className="text-sm text-emerald-600">Saved.</p>}{save.error && <p role="alert" className="text-sm text-destructive">{errorMessage(save.error)}</p>}</CardContent></Card>;
}

const NF = [['expense_due_days', 'Expense due reminder (days before)'], ['subscription_lead_days', 'Subscription renewal lead (days)'], ['domain_lead_days', 'Domain renewal lead (days)'], ['low_profit_margin_percent', 'Low profit margin alert (%)'], ['closing_pending_after_day', 'Closing pending after day of month'], ['recent_order_days', 'Recent orders window (days)']] as const;
function NotifSettings({ canEdit }: { canEdit: boolean }) {
  const s = useSettings(); const save = useSave(); const cur = (s.data?.notification_settings ?? {}) as Record<string, number>; const [v, setV] = React.useState<Record<string, string> | null>(null);
  React.useEffect(() => { if (s.data && !v) setV(Object.fromEntries(NF.map(([k]) => [k, String(cur[k] ?? '')]))); }, [s.data]); // eslint-disable-line
  if (!v) return null;
  return <Card><CardHeader><CardTitle>Notification thresholds</CardTitle></CardHeader><CardContent className="grid max-w-xl gap-3 sm:grid-cols-2">
    {NF.map(([k, l]) => <Field key={k} label={l} htmlFor={k}><Input id={k} inputMode="numeric" disabled={!canEdit} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></Field>)}
    {canEdit && <div className="sm:col-span-2"><Button loading={save.isPending} onClick={() => { const o = Object.fromEntries(NF.map(([k]) => [k, Number(v[k])])); if (Object.values(o).some((n) => !Number.isFinite(n) || n < 0)) return; save.mutate({ notification_settings: o }); }}>Save thresholds</Button></div>}
    {save.error && <p role="alert" className="text-sm text-destructive">{errorMessage(save.error)}</p>}</CardContent></Card>;
}

interface Role { id: string; name: string; description: string | null; is_system: boolean; is_super: boolean }
interface Perm { id: string; module: string; action: string }
function Roles({ canEdit }: { canEdit: boolean }) {
  const qc = useQueryClient(); const [sel, setSel] = React.useState(''); const [name, setName] = React.useState(''); const [err, setErr] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ['roles-matrix'], queryFn: async () => ({ roles: ok(await supabase.from('roles').select('*').order('name')) as Role[], perms: ok(await supabase.from('permissions').select('*')) as Perm[], rp: ok(await supabase.from('role_permissions').select('role_id,permission_id')) as { role_id: string; permission_id: string }[] }) });
  const done = () => { setErr(null); void qc.invalidateQueries({ queryKey: ['roles-matrix'] }); };
  const run = useMutation({ mutationFn: (f: () => Promise<void>) => f(), onSuccess: done, onError: (e) => setErr(errorMessage(e)) });
  const roles = q.data?.roles ?? []; const role = roles.find((r) => r.id === (sel || roles[0]?.id)); const perms = q.data?.perms ?? [];
  const has = (pid: string) => !!q.data?.rp.some((x) => x.role_id === role?.id && x.permission_id === pid); const locked = !role || role.is_system || role.is_super || !canEdit;
  const toggle = (p: Perm) => run.mutate(async () => { if (!role) return; if (has(p.id)) ok(await supabase.from('role_permissions').delete().eq('role_id', role.id).eq('permission_id', p.id)); else ok(await supabase.from('role_permissions').insert({ role_id: role.id, permission_id: p.id })); });
  const create = () => run.mutate(async () => { if (!name.trim()) throw new Error('Enter a role name'); const r = ok(await supabase.from('roles').insert({ name: name.trim() }).select('id').single()) as { id: string };
    if (role) { const rows = (q.data?.rp ?? []).filter((x) => x.role_id === role.id).map((x) => ({ role_id: r.id, permission_id: x.permission_id })); if (rows.length) ok(await supabase.from('role_permissions').insert(rows)); } setName(''); setSel(r.id); });
  const actions = ['view', 'create', 'edit', 'delete', 'export', 'approve'];
  return <div className="space-y-4">{q.error && <ErrorState message={errorMessage(q.error)} />}
    <div className="flex flex-wrap items-end gap-2"><Select aria-label="Role" className="w-56" value={role?.id ?? ''} onChange={(e) => setSel(e.target.value)}>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}{r.is_system ? ' (system)' : ''}</option>)}</Select>
      {role?.is_system && <Badge tone="neutral">Read-only — duplicate to customise</Badge>}
      {canEdit && <><Input aria-label="New role name" className="w-48" placeholder="New role name" value={name} onChange={(e) => setName(e.target.value)} /><Button variant="outline" onClick={create}>Duplicate as new role</Button></>}
      {canEdit && role && !role.is_system && <Button variant="destructive" onClick={() => run.mutate(async () => { ok(await supabase.from('roles').delete().eq('id', role.id)); setSel(''); })}>Delete role</Button>}</div>
    {err && <p role="alert" className="text-sm text-destructive">{err}</p>}
    <Card className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b border-border text-left"><th className="p-3">Module</th>{actions.map((a) => <th key={a} className="p-3 text-center capitalize">{a}</th>)}</tr></thead><tbody>
      {MODULES.map((m) => <tr key={m} className="border-b border-border last:border-0"><td className="p-3 font-medium">{m.replace(/_/g, ' ')}</td>{actions.map((a) => { const p = perms.find((x) => x.module === m && x.action === a); return <td key={a} className="p-3 text-center">{p ? <input type="checkbox" aria-label={`${m} ${a}`} checked={role?.is_super ? true : has(p.id)} disabled={locked || run.isPending} onChange={() => toggle(p)} /> : <span className="text-muted-foreground">–</span>}</td>; })}</tr>)}</tbody></table></Card>
    <p className="text-xs text-muted-foreground">You can only grant permissions you hold yourself. Super Admin and system roles cannot be edited; changes apply immediately at the database level.</p></div>;
}


interface EmailCfg { daily_report_enabled: boolean; daily_report_recipients: string; payout_emails_enabled: boolean; order_alerts_enabled: boolean; order_alert_recipients: string }
function EmailSettings({ canEdit }: { canEdit: boolean }) {
  const s = useSettings(); const save = useSave(); const [v, setV] = React.useState<EmailCfg | null>(null); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  React.useEffect(() => { if (s.data && !v) { const c = (s.data.email_settings ?? {}) as Partial<EmailCfg>; setV({ daily_report_enabled: c.daily_report_enabled !== false, daily_report_recipients: c.daily_report_recipients ?? '', payout_emails_enabled: c.payout_emails_enabled !== false, order_alerts_enabled: c.order_alerts_enabled !== false, order_alert_recipients: c.order_alert_recipients ?? '' }); } }, [s.data, v]);
  const logQ = useQuery({ queryKey: ['email-log'], queryFn: async () => ok(await supabase.from('email_log').select('id,kind,to_email,subject,status,error,created_at').order('created_at', { ascending: false }).limit(10)) as { id: string; kind: string; to_email: string; subject: string; status: string; error: string | null; created_at: string }[] });
  const test = useMutation({
    mutationFn: async () => { const { data, error } = await supabase.functions.invoke('daily-report', { body: {} }); if (error) throw new Error(error.message); if (data && data.ok === false) throw new Error(String(data.error ?? (data.failed ?? []).join('; ') ?? 'Failed')); return data as { sent?: string[]; skipped?: string }; },
    onSuccess: (d) => { setMsg({ ok: true, text: d.sent?.length ? `Test report sent to ${d.sent.join(', ')}` : String(d.skipped ?? 'Done') }); void logQ.refetch(); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }),
  });
  if (s.error) return <ErrorState message={errorMessage(s.error)} />; if (!v) return null;
  const Row = ({ label, hint, checked, onChange }: { label: string; hint: string; checked: boolean; onChange: (b: boolean) => void }) => (
    <label className="flex items-start gap-3 rounded-2xl bg-muted/50 p-3"><input type="checkbox" className="mt-1 h-4 w-4" disabled={!canEdit} checked={checked} onChange={(e) => onChange(e.target.checked)} /><span><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{hint}</span></span></label>);
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card><CardHeader><CardTitle>Email notifications</CardTitle></CardHeader><CardContent className="space-y-3">
      <Row label="Daily profit report to admins" hint="Every evening: today's orders, sales and profit for each business, plus this month so far." checked={v.daily_report_enabled} onChange={(b) => setV({ ...v, daily_report_enabled: b })} />
      <Field label="Report recipients" htmlFor="e-rec" hint="Separate several emails with commas."><Input id="e-rec" disabled={!canEdit} placeholder="usama@example.com, yousra@example.com" value={v.daily_report_recipients} onChange={(e) => setV({ ...v, daily_report_recipients: e.target.value })} /></Field>
      <Row label="Email me when a new order arrives" hint="One email per new order (or a combined one if several arrive together), with the business, items and amount." checked={v.order_alerts_enabled} onChange={(b) => setV({ ...v, order_alerts_enabled: b })} />
      <Field label="New-order alert recipients" htmlFor="e-oa" hint="Leave empty to use the report recipients above."><Input id="e-oa" disabled={!canEdit} placeholder="usama@example.com" value={v.order_alert_recipients} onChange={(e) => setV({ ...v, order_alert_recipients: e.target.value })} /></Field>
      <Row label="Email shareholders when a payout is released" hint="A receipt with the amount, month and payment details goes to the shareholder's saved email address." checked={v.payout_emails_enabled} onChange={(b) => setV({ ...v, payout_emails_enabled: b })} />
      <div className="flex flex-wrap gap-2">
        {canEdit && <Button loading={save.isPending} onClick={() => save.mutate({ email_settings: v }, { onSuccess: () => setMsg({ ok: true, text: 'Saved.' }) })}>Save</Button>}
        {canEdit && <Button variant="outline" loading={test.isPending} onClick={() => { setMsg(null); test.mutate(); }}>Send test report now</Button>}
      </div>
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-destructive'}`}>{msg.text}</p>}
      {save.error && <p role="alert" className="text-sm text-destructive">{errorMessage(save.error)}</p>}
      <p className="text-xs text-muted-foreground">Save first, then use "Send test report now" to check that mail arrives. Sending needs the Gmail (SMTP_USER + SMTP_PASSWORD) or Resend secrets in Supabase.</p>
    </CardContent></Card>
    <Card><CardHeader><CardTitle>Recent emails</CardTitle></CardHeader><CardContent className="space-y-2">
      {(logQ.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">No emails sent yet.</p>}
      {(logQ.data ?? []).map((l) => <div key={l.id} className="flex items-start justify-between gap-3 rounded-2xl bg-muted/50 px-3 py-2 text-sm"><div className="min-w-0"><div className="truncate font-medium">{l.subject}</div><div className="truncate text-xs text-muted-foreground">{l.to_email} · {new Date(l.created_at).toLocaleString('en-GB')}{l.error ? ` · ${l.error.slice(0, 80)}` : ''}</div></div><Badge>{l.status}</Badge></div>)}
    </CardContent></Card>
  </div>;
}
