import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, Circle, ExternalLink, Camera, RefreshCw } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';
import { useEntities } from '@/modules/business-entities/hooks';
import { dayIn, useMyTasks, useTaskSettings, type StaffTask, type TaskCfg } from './hooks';

interface Finding { id: string; entity_id: string; platform: string; product_ref: string; product_name: string; product_url: string | null; field: string; issue: string; severity: 'high' | 'medium' | 'low'; first_seen: string }
const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
async function fnError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.text === 'function') { try { const t = await ctx.text(); try { const j = JSON.parse(t) as { error?: string }; return `${ctx.status}: ${String(j.error ?? t)}`.slice(0, 400); } catch { return `${ctx.status}: ${t}`.slice(0, 400); } } catch { /* fall through */ } }
  return (error as Error).message;
}
const CAT: Record<string, string> = { listing: 'New listing', demand: 'Demand', seasonal: 'Seasonal', fix: 'Title / description', seo: 'SEO & tags', other: 'Fixes', social: 'Social media' };

export default function TasksPage() {
  const { can } = useAuth(); const isAdmin = can('settings', 'edit'); const [sp, setSp] = useSearchParams();
  const tab = (sp.get('tab') ?? 'today') as 'today' | 'issues' | 'instagram' | 'setup';
  const tabs = [['today', 'Today'], ['issues', 'Store issues'], ['instagram', 'Instagram'], ...(isAdmin ? [['setup', 'Setup']] : [])] as [string, string][];
  return (
    <div className="space-y-5">
      <PageHeader title="Daily Tasks" description="Your checklist for today: product listing, seasonal and demanding products, product fixes, and social media." />
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setSp({ tab: k })} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{l}</button>)}</div>
      {tab === 'today' && <Today />}{tab === 'issues' && <Issues isAdmin={isAdmin} />}{tab === 'instagram' && <InstagramTab isAdmin={isAdmin} />}{tab === 'setup' && isAdmin && <Setup />}
    </div>
  );
}

function Today() {
  const qc = useQueryClient(); const cfg = useTaskSettings(); const q = useMyTasks(); const { profile } = useAuth(); const [err, setErr] = React.useState<string | null>(null);
  const set = useMutation({ mutationFn: async (p: { id: string; status: string }) => { const { error } = await supabase.rpc('staff_task_set', { p_id: p.id, p_status: p.status }); if (error) throw new Error(error.message); }, onSuccess: () => { setErr(null); void qc.invalidateQueries({ queryKey: ['staff-tasks'] }); }, onError: (e) => setErr(errorMessage(e)) });
  if (q.error) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  if (q.isLoading || cfg.isLoading) return <Skeleton className="h-48" />;
  const today = dayIn(cfg.data?.timezone ?? 'Asia/Karachi'); const all = q.data ?? [];
  const todays = all.filter((t) => t.task_date === today); const overdue = all.filter((t) => t.task_date < today && t.status === 'todo');
  const done = todays.filter((t) => t.status === 'done').length; const total = todays.length;
  const row = (t: StaffTask) => (
    <div key={t.id} className={`flex gap-3 rounded-2xl border p-3 ${t.status === 'done' ? 'bg-muted/40 opacity-70' : 'bg-card'}`}>
      <button aria-label={t.status === 'done' ? 'Mark as not done' : 'Mark as done'} onClick={() => set.mutate({ id: t.id, status: t.status === 'done' ? 'todo' : 'done' })} disabled={set.isPending} className="mt-0.5 shrink-0">
        {t.status === 'done' ? <CheckCircle2 className="h-6 w-6 text-success" /> : <Circle className="h-6 w-6 text-muted-foreground" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2"><span className={`text-sm font-semibold ${t.status === 'done' ? 'line-through' : ''}`}>{t.title}</span><Badge tone="neutral">{CAT[t.category] ?? t.category}</Badge>{t.task_date < today && <Badge tone="warning">From {t.task_date}</Badge>}</div>
        {t.details && <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{t.details}</p>}
        {t.link && <a href={t.link} className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"><ExternalLink className="h-3 w-3" />Open</a>}
      </div>
    </div>);
  return (
    <div className="space-y-4">
      {err && <ErrorState message={err} />}
      <Card className="p-4"><div className="flex items-center justify-between"><div><p className="text-sm font-semibold">{profile?.full_name ? `Hi ${profile.full_name.split(' ')[0]}` : 'Today'}, {total ? `${done} of ${total} done` : 'no tasks yet'}</p><p className="text-xs text-muted-foreground">Tasks are created every morning. Unfinished ones stay on the list and you get an evening reminder by email.</p></div>
        {total > 0 && <div className="text-2xl font-bold">{Math.round((done / total) * 100)}%</div>}</div>
        {total > 0 && <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success transition-all" style={{ width: `${(done / total) * 100}%` }} /></div>}</Card>
      {overdue.length > 0 && <div className="space-y-2"><h3 className="text-sm font-semibold text-warning">Not finished from earlier days ({overdue.length})</h3>{overdue.map(row)}</div>}
      <div className="space-y-2">{todays.length === 0 ? <Card className="p-6 text-sm text-muted-foreground">Today's tasks have not been created yet. They appear every morning (an admin can create them now from Setup).</Card> : todays.map(row)}</div>
    </div>
  );
}

function Issues({ isAdmin }: { isAdmin: boolean }) {
  const ents = useEntities(); const qc = useQueryClient(); const [biz, setBiz] = React.useState(''); const [sev, setSev] = React.useState(''); const [msg, setMsg] = React.useState<string | null>(null);
  const q = useQuery({ queryKey: ['store-findings'], queryFn: async () => ok(await supabase.from('store_findings').select('*').eq('status', 'open').order('severity').order('product_name').limit(1000)) as Finding[] });
  const run = useMutation({ mutationFn: async () => { const { data, error } = await supabase.functions.invoke('daily-tasks', { body: { mode: 'audit' } }); if (error) throw new Error(await fnError(error)); if (data && data.ok === false) throw new Error(String(data.error)); return data as { audit: Record<string, unknown> }; },
    onSuccess: (d) => { setMsg(`Checked: ${JSON.stringify(d.audit)}`); void qc.invalidateQueries({ queryKey: ['store-findings'] }); }, onError: (e) => setMsg(errorMessage(e)) });
  const name = (id: string) => (ents.data ?? []).find((e) => e.id === id)?.name ?? '';
  const rows = (q.data ?? []).filter((f) => (!biz || f.entity_id === biz) && (!sev || f.severity === sev));
  const byProduct = new Map<string, Finding[]>(); for (const f of rows) byProduct.set(`${f.entity_id}|${f.product_ref}`, [...(byProduct.get(`${f.entity_id}|${f.product_ref}`) ?? []), f]);
  const tone = { high: 'danger', medium: 'warning', low: 'neutral' } as const;
  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <Field label="Business" htmlFor="i-b"><Select id="i-b" value={biz} onChange={(e) => setBiz(e.target.value)}><option value="">All</option>{(ents.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
        <Field label="Importance" htmlFor="i-s"><Select id="i-s" value={sev} onChange={(e) => setSev(e.target.value)}><option value="">All</option><option value="high">Urgent</option><option value="medium">Medium</option><option value="low">Small</option></Select></Field>
        <div className="ml-auto text-sm text-muted-foreground">{rows.length} open issue{rows.length === 1 ? '' : 's'} on {byProduct.size} product{byProduct.size === 1 ? '' : 's'}</div>
        {isAdmin && <Button variant="outline" onClick={() => run.mutate()} disabled={run.isPending}><RefreshCw className={`h-4 w-4 ${run.isPending ? 'animate-spin' : ''}`} />{run.isPending ? 'Checking stores…' : 'Re-check stores'}</Button>}
      </Card>
      {msg && <p className="break-words text-xs text-muted-foreground">{msg}</p>}
      {q.error ? <ErrorState message={errorMessage(q.error)} /> : q.isLoading ? <Skeleton className="h-40" /> : byProduct.size === 0 ? <Card className="p-6 text-sm text-muted-foreground">No open issues. Either everything is clean, or the stores have not been checked yet{isAdmin ? ' (use Re-check stores).' : '.'}</Card> :
        [...byProduct.values()].map((fs) => (
          <Card key={`${fs[0].entity_id}|${fs[0].product_ref}`} className="p-4">
            <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{fs[0].product_name || 'Whole store'}</span><Badge tone="neutral">{name(fs[0].entity_id)}</Badge>{fs[0].product_url && <a href={fs[0].product_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-primary hover:underline"><ExternalLink className="h-3 w-3" />View</a>}</div>
            <ul className="mt-2 space-y-1">{fs.map((f) => <li key={f.id} className="flex items-start gap-2 text-sm"><Badge tone={tone[f.severity]}>{f.severity === 'high' ? 'Urgent' : f.severity === 'medium' ? 'Medium' : 'Small'}</Badge><span>{f.issue}</span></li>)}</ul>
          </Card>))}
    </div>
  );
}

interface Snap { username: string; taken_on: string; data: { followers?: number; posts?: number; totals?: Record<string, number>; by_type?: { type: string; count: number; avg_er: number }[]; top?: { id: string; kind: string; er: number; likes: number; comments: number; link?: string; caption: string }[]; bottom?: { id: string; kind: string; er: number; link?: string; caption: string }[]; recommendations?: string[]; account?: { reach_7d?: number; reach_prev_7d?: number; profile_views_7d?: number }; note?: string } }
function InstagramTab({ isAdmin }: { isAdmin: boolean }) {
  const qc = useQueryClient(); const ents = useEntities(); const [token, setToken] = React.useState(''); const [entity, setEntity] = React.useState(''); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const status = useQuery({ queryKey: ['social-status'], queryFn: async () => ok(await supabase.rpc('social_status')) as { username: string; token_expires_at: string | null; last_sync_at: string | null; last_error: string | null }[] });
  const snaps = useQuery({ queryKey: ['social-snaps'], queryFn: async () => ok(await supabase.from('social_snapshots').select('username,taken_on,data').eq('platform', 'instagram').order('taken_on', { ascending: false }).limit(30)) as Snap[] });
  const call = useMutation({ mutationFn: async (body: Record<string, unknown>) => { const { data, error } = await supabase.functions.invoke('instagram-sync', { body }); if (error) throw new Error(await fnError(error)); if (data?.ok === false) throw new Error(String(data.error)); return data as { warning?: string; connected?: string }; },
    onSuccess: (d) => { setMsg({ ok: !d.warning, text: d.warning ?? (d.connected ? `Connected @${d.connected} and analysed.` : 'Instagram analysis refreshed.') }); setToken(''); void qc.invalidateQueries({ queryKey: ['social-status'] }); void qc.invalidateQueries({ queryKey: ['social-snaps'] }); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const latest = new Map<string, Snap>(); for (const s of snaps.data ?? []) if (!latest.has(s.username)) latest.set(s.username, s);
  const previous = (u: string, d: string) => (snaps.data ?? []).find((s) => s.username === u && s.taken_on < d);
  return (
    <div className="space-y-4">
      {(status.data ?? []).length === 0 && !status.isLoading && <Card className="p-4 text-sm text-muted-foreground">No Instagram account is connected yet.{isAdmin ? ' Connect one below to see performance and get advice.' : ' Ask an admin to connect it.'}</Card>}
      {(status.data ?? []).map((c) => { const s = latest.get(c.username); const d = s?.data; const prev = s ? previous(c.username, s.taken_on) : undefined; const gain = d?.followers != null && prev?.data.followers != null ? d.followers - prev.data.followers : null;
        const exp = c.token_expires_at ? Math.ceil((new Date(c.token_expires_at).getTime() - Date.now()) / 864e5) : null;
        return (
          <Card key={c.username} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-2"><Camera className="h-5 w-5" /><span className="font-semibold">@{c.username}</span>
              {exp != null && <Badge tone={exp < 10 ? 'warning' : 'neutral'}>Connection renews automatically ({exp} days left)</Badge>}{c.last_error && <Badge tone="danger">Last refresh failed</Badge>}
              {isAdmin && <span className="ml-auto flex gap-2"><Button variant="outline" size="sm" onClick={() => call.mutate({ action: 'analyze' })} disabled={call.isPending}><RefreshCw className={`h-3.5 w-3.5 ${call.isPending ? 'animate-spin' : ''}`} />Refresh</Button><Button variant="ghost" size="sm" onClick={() => { if (confirm(`Disconnect @${c.username}?`)) call.mutate({ action: 'disconnect', username: c.username }); }}>Disconnect</Button></span>}</div>
            {c.last_error && <p className="text-xs text-destructive">{c.last_error}</p>}
            {!d ? <p className="text-sm text-muted-foreground">No analysis yet.{isAdmin ? ' Press Refresh.' : ''}</p> : (<>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                {[['Followers', d.followers != null ? String(d.followers) + (gain != null ? ` (${gain >= 0 ? '+' : ''}${gain})` : '') : '—'], ['Avg engagement', d.totals ? `${d.totals.avg_er}%` : '—'], ['Posts / week', d.totals ? String(d.totals.posts_per_week) : '—'], ['Reach, last 7 days', d.account?.reach_7d != null ? String(d.account.reach_7d) : '—']].map(([l, v]) => <div key={l} className="rounded-2xl bg-muted/50 p-3"><p className="text-xs text-muted-foreground">{l}</p><p className="text-lg font-semibold">{v}</p></div>)}
              </div>
              {d.recommendations && <div><h4 className="mb-1 text-sm font-semibold">How to improve</h4><ul className="ml-5 list-disc space-y-1 text-sm">{d.recommendations.map((r, i) => <li key={i}>{r}</li>)}</ul></div>}
              {d.by_type && <div className="flex flex-wrap gap-2 text-xs">{d.by_type.map((t) => <span key={t.type} className="rounded-full bg-muted px-3 py-1">{t.type}: {t.count} posts, {t.avg_er}% engagement</span>)}</div>}
              <div className="grid gap-3 md:grid-cols-2">
                {[['Best posts', d.top], ['Weakest posts', d.bottom]].map(([title, list]) => <div key={String(title)}><h4 className="mb-1 text-sm font-semibold">{String(title)}</h4><div className="space-y-1">{((list as Snap['data']['top']) ?? []).map((p) => <a key={p.id} href={p.link} target="_blank" rel="noreferrer" className="block rounded-xl border p-2 text-xs hover:bg-muted/50"><b>{p.kind}</b> · {p.er}% · {p.caption || 'No caption'}</a>)}</div></div>)}
              </div>
              <p className="text-[11px] text-muted-foreground">Updated {s?.taken_on}. {d.note}</p>
            </>)}
          </Card>); })}
      {isAdmin && (
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">Connect an Instagram account</h3>
          <p className="text-xs text-muted-foreground">Needs an Instagram Business or Creator account and a Meta developer app (free, no review needed for your own account). Step by step guide is in the chat. The token is stored in the database and is never shown again. The portal only reads insights: it never posts or changes anything.</p>
          <div className="grid gap-3 md:grid-cols-[1fr_220px]">
            <Field label="Instagram access token" htmlFor="ig-t"><Input id="ig-t" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="Paste the long token here" /></Field>
            <Field label="Business" htmlFor="ig-e"><Select id="ig-e" value={entity} onChange={(e) => setEntity(e.target.value)}><option value="">Not linked</option>{(ents.data ?? []).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></Field>
          </div>
          <div className="flex items-center gap-3"><Button onClick={() => call.mutate({ action: 'connect', token, entity_id: entity || null })} disabled={call.isPending || token.length < 30}>{call.isPending ? 'Connecting…' : 'Connect and analyse'}</Button>{msg && <span className={`text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</span>}</div>
        </Card>)}
      {!isAdmin && msg && <p className="text-sm">{msg.text}</p>}
    </div>
  );
}

function Setup() {
  const qc = useQueryClient(); const cfg = useTaskSettings(); const [v, setV] = React.useState<TaskCfg | null>(null); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const users = useQuery({ queryKey: ['task-users'], queryFn: async () => ok(await supabase.from('profiles').select('id,full_name,email,is_active').eq('is_active', true).order('full_name')) as { id: string; full_name: string | null; email: string | null }[] });
  React.useEffect(() => { if (cfg.data && !v) setV(cfg.data); }, [cfg.data, v]);
  const save = useMutation({ mutationFn: async (x: TaskCfg) => { const { error } = await supabase.from('system_settings').upsert({ key: 'task_settings', value: x }); if (error) throw new Error(error.message); }, onSuccess: () => { setMsg({ ok: true, text: 'Saved.' }); void qc.invalidateQueries({ queryKey: ['task-settings'] }); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  const run = useMutation({ mutationFn: async (mode: 'morning' | 'evening') => { const { data, error } = await supabase.functions.invoke('daily-tasks', { body: { mode, test: true } }); if (error) throw new Error(await fnError(error)); if (data?.ok === false) throw new Error(String(data.error)); return data; },
    onSuccess: (d) => { setMsg({ ok: true, text: d.note ?? `Done. Email: ${d.email ?? 'n/a'}. Tasks: ${d.tasks ?? d.pending ?? 0}.` }); void qc.invalidateQueries({ queryKey: ['staff-tasks'] }); void qc.invalidateQueries({ queryKey: ['store-findings'] }); }, onError: (e) => setMsg({ ok: false, text: errorMessage(e) }) });
  if (!v) return <Skeleton className="h-40" />;
  const tick = (k: 'enabled' | 'morning_email' | 'evening_reminder', label: string) => <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} />{label}</label>;
  return (
    <Card className="max-w-2xl space-y-4 p-4">
      <Field label="Tasks are for" htmlFor="t-a" hint="The person who lists products and runs social media (for example Yousra). She sees these on her Daily Tasks page and gets the emails."><Select id="t-a" value={v.assignee_id ?? ''} onChange={(e) => setV({ ...v, assignee_id: e.target.value || null })}><option value="">Choose a user…</option>{(users.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.full_name ?? u.email} ({u.email})</option>)}</Select></Field>
      <Field label="Send emails to (optional)" htmlFor="t-e" hint="Leave empty to use her login email."><Input id="t-e" type="email" value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} placeholder="yousra@example.com" /></Field>
      <div className="space-y-2">{tick('enabled', 'Daily tasks are on')}{tick('morning_email', 'Email the task list every morning')}{tick('evening_reminder', 'Remind her in the evening if tasks are still not done')}</div>
      <div className="flex flex-wrap items-center gap-2"><Button onClick={() => save.mutate(v)} disabled={save.isPending}>Save</Button>
        <Button variant="outline" onClick={() => run.mutate('morning')} disabled={run.isPending || !v.assignee_id}>{run.isPending ? 'Working… (up to a minute)' : 'Check stores and create today\'s tasks now'}</Button>
        <Button variant="outline" onClick={() => run.mutate('evening')} disabled={run.isPending || !v.assignee_id}>Send test evening reminder</Button></div>
      {msg && <p className={`break-words text-sm ${msg.ok ? 'text-success' : 'text-destructive'}`}>{msg.text}</p>}
      <p className="text-xs text-muted-foreground">Save first, then use the buttons (they use the saved person). Test buttons send a real email to her.</p>
    </Card>
  );
}
