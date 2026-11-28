import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, Check, ClipboardCopy, ExternalLink, Play, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, Skeleton } from '@/components/ui/card';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';

type AgentKey = 'finance' | 'operations' | 'product_hunter' | 'marketing' | 'designer';
const AGENTS: { key: AgentKey; name: string; emoji: string; job: string }[] = [
  { key: 'marketing', name: 'Marketing Manager', emoji: '📣', job: 'Daily marketing plan and briefs for the Designer' },
  { key: 'designer', name: 'Designer & Reel Maker', emoji: '🎨', job: 'Captions, image prompts and reel scripts from the plan' },
  { key: 'product_hunter', name: 'Product Hunter', emoji: '🔎', job: 'Keep, promote or remove products. Finds seasonal ideas' },
  { key: 'operations', name: 'Operations Manager', emoji: '🛠️', job: 'Store health: stuck orders, losses, refunds, sync' },
  { key: 'finance', name: 'Finance Manager', emoji: '💷', job: 'Profit, costs, expenses and upcoming bills' },
];
const RUN_ORDER: AgentKey[] = ['finance', 'operations', 'product_hunter', 'marketing', 'designer'];
interface Report { id: string; agent: AgentKey; report_date: string; title: string; summary: string; body_md: string; model: string | null; updated_at: string }
interface Proposal { id: string; report_id: string; agent: AgentKey; kind: string; title: string; detail: string; payload: Record<string, unknown>; status: 'pending' | 'approved' | 'rejected' | 'done'; created_at: string }
interface Content { id: string; business: string | null; platform: string; topic: string; caption: string; hashtags: string; image_prompt: string; video_prompt: string; script: string; status: 'todo' | 'done' }
const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
/** supabase-js hides the real reason behind "non-2xx"; read it from the response body. */
async function fnError(error: unknown): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.text === 'function') {
    try { const t = await ctx.text(); try { const j = JSON.parse(t) as { error?: string; message?: string }; return `${ctx.status}: ${String(j.error ?? j.message ?? t)}`.slice(0, 400); } catch { return `${ctx.status}: ${t}`.slice(0, 400); } } catch { /* fall through */ }
  }
  return (error as Error).message;
}
const nameOf = (k: string) => AGENTS.find((a) => a.key === k)?.name ?? k;

/** Tiny safe markdown: headings, bullets, **bold**. No HTML is ever injected. */
function Md({ text }: { text: string }) {
  const inline = (s: string) => s.split(/\*\*(.+?)\*\*/g).map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <React.Fragment key={i}>{p}</React.Fragment>));
  const out: React.ReactNode[] = []; let list: string[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={out.length} className="ml-5 list-disc space-y-1">{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = []; } };
  for (const raw of text.split('\n')) {
    const l = raw.trim(); const b = l.match(/^[-*•]\s+(.*)/);
    if (b) { list.push(b[1]); continue; } flush();
    if (/^#{1,4}\s/.test(l)) out.push(<h4 key={out.length} className="mt-3 text-sm font-semibold">{inline(l.replace(/^#+\s*/, ''))}</h4>);
    else if (l) out.push(<p key={out.length}>{inline(l)}</p>);
  }
  flush(); return <div className="space-y-1.5 text-sm leading-relaxed">{out}</div>;
}

function CopyBtn({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = React.useState(false);
  return <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => undefined); }}>{done ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />} {done ? 'Copied' : label}</Button>;
}

export default function AiTeamPage() {
  const qc = useQueryClient(); const [tab, setTab] = React.useState<'team' | 'approvals' | 'content' | 'reports'>('team');
  const reports = useQuery({ queryKey: ['ai-reports'], queryFn: async () => ok(await supabase.from('ai_reports').select('*').order('report_date', { ascending: false }).order('updated_at', { ascending: false }).limit(60)) as Report[] });
  const proposals = useQuery({ queryKey: ['ai-proposals'], queryFn: async () => ok(await supabase.from('ai_proposals').select('*').order('created_at', { ascending: false }).limit(120)) as Proposal[] });
  const content = useQuery({ queryKey: ['ai-content'], queryFn: async () => ok(await supabase.from('ai_content_items').select('*').order('created_at', { ascending: false }).limit(60)) as Content[] });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['ai-reports'] }); void qc.invalidateQueries({ queryKey: ['ai-proposals'] }); void qc.invalidateQueries({ queryKey: ['ai-content'] }); };

  const [running, setRunning] = React.useState<string | null>(null); const [msg, setMsg] = React.useState<{ ok: boolean; text: string } | null>(null);
  const run = async (agent: AgentKey) => {
    const { data, error } = await supabase.functions.invoke('ai-team', { body: { agent } });
    if (error) throw new Error(await fnError(error)); if (data?.ok === false) throw new Error(String(data.error ?? 'Failed')); refresh();
  };
  const runOne = async (agent: AgentKey) => { setRunning(agent); setMsg(null); try { await run(agent); setMsg({ ok: true, text: `${nameOf(agent)} finished.` }); } catch (e) { setMsg({ ok: false, text: `${nameOf(agent)}: ${errorMessage(e)}` }); } setRunning(null); };
  const runAll = async () => { setMsg(null); for (const a of RUN_ORDER) { setRunning(a); try { await run(a); } catch (e) { setMsg({ ok: false, text: `${nameOf(a)}: ${errorMessage(e)}` }); setRunning(null); return; } } setRunning(null); setMsg({ ok: true, text: 'The whole team has reported.' }); };

  const decide = useMutation({ mutationFn: async (v: { id: string; status: string }) => ok(await supabase.rpc('ai_decide_proposal', { p_id: v.id, p_status: v.status })), onSuccess: refresh });
  const markContent = useMutation({ mutationFn: async (v: { id: string; status: string }) => ok(await supabase.from('ai_content_items').update({ status: v.status }).eq('id', v.id)), onSuccess: refresh });
  const [open, setOpen] = React.useState<Report | null>(null);
  const latest = (k: AgentKey) => (reports.data ?? []).find((r) => r.agent === k);
  const pending = (proposals.data ?? []).filter((p) => p.status === 'pending');
  const todo = (content.data ?? []).filter((c) => c.status === 'todo');
  const tabs = [['team', 'Team'], ['approvals', `Approvals${pending.length ? ` (${pending.length})` : ''}`], ['content', `Content Studio${todo.length ? ` (${todo.length})` : ''}`], ['reports', 'All reports']] as const;
  const err = reports.error ?? proposals.error ?? content.error;

  return (
    <div className="space-y-5">
      <PageHeader title="AI Team" description="Your AI employees study the numbers, report to you, and suggest actions. Nothing changes in your stores until you do it yourself."
        actions={<Button loading={!!running} onClick={() => void runAll()}><Play className="h-4 w-4" /> Run the whole team</Button>} />
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-emerald-600' : 'text-destructive'}`}>{msg.text}</p>}
      {running && <p className="text-sm text-muted-foreground">{nameOf(running)} is working. This takes up to a minute…</p>}
      <div role="tablist" className="flex gap-1 overflow-x-auto border-b border-border">{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium ${tab === k ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground'}`}>{l}</button>)}</div>
      {err ? <ErrorState message={errorMessage(err)} /> : reports.isLoading ? <Skeleton className="h-64 w-full" /> : <>
        {tab === 'team' && <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{AGENTS.map((a) => { const r = latest(a.key); return (
          <Card key={a.key}><CardContent className="space-y-3 p-5">
            <div className="flex items-center gap-3"><div className="grid h-11 w-11 place-items-center rounded-2xl bg-muted text-2xl">{a.emoji}</div><div><div className="font-semibold">{a.name}</div><div className="text-xs text-muted-foreground">{a.job}</div></div></div>
            {r ? <><div className="text-xs text-muted-foreground">Last report: {new Date(r.report_date).toLocaleDateString('en-GB')}</div><div className="text-sm font-medium">{r.title}</div><p className="text-sm text-muted-foreground">{r.summary}</p></> : <p className="text-sm text-muted-foreground">No report yet.</p>}
            <div className="flex gap-2">{r && <Button size="sm" variant="outline" onClick={() => setOpen(r)}>Read report</Button>}<Button size="sm" loading={running === a.key} disabled={!!running && running !== a.key} onClick={() => void runOne(a.key)}>Run now</Button></div>
          </CardContent></Card>); })}</div>}

        {tab === 'approvals' && <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Approve means "yes, I will do this". It is your to-do list. Nothing is changed in WooCommerce or Shopify automatically.</p>
          {(proposals.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">No proposals yet. Run the team first.</p>}
          {(proposals.data ?? []).map((p) => (
            <Card key={p.id}><CardContent className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-2"><Badge>{nameOf(p.agent)}</Badge><Badge tone="info">{p.kind.replace(/_/g, ' ')}</Badge><Badge tone={p.status === 'pending' ? 'warning' : p.status === 'rejected' ? 'danger' : 'success'}>{p.status}</Badge></div>
              <div className="font-semibold">{p.title}</div><p className="text-sm text-muted-foreground">{p.detail}</p>
              {p.status === 'pending' && <div className="flex gap-2"><Button size="sm" onClick={() => decide.mutate({ id: p.id, status: 'approved' })}><Check className="h-4 w-4" /> Approve</Button><Button size="sm" variant="outline" onClick={() => decide.mutate({ id: p.id, status: 'rejected' })}><X className="h-4 w-4" /> Reject</Button></div>}
              {p.status === 'approved' && <Button size="sm" variant="outline" onClick={() => decide.mutate({ id: p.id, status: 'done' })}>Mark as done</Button>}
            </CardContent></Card>))}
          {decide.error && <p role="alert" className="text-sm text-destructive">{errorMessage(decide.error)}</p>}
        </div>}

        {tab === 'content' && <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Copy a prompt, open ChatGPT (images) or Google Flow (video), paste, create, then post. Tick "Done" when posted.</p>
          {(content.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">No content yet. Run the Marketing Manager, then the Designer.</p>}
          {(content.data ?? []).map((c) => (
            <Card key={c.id} className={c.status === 'done' ? 'opacity-60' : ''}><CardContent className="space-y-3 p-4">
              <div className="flex flex-wrap items-center gap-2">{c.business && <Badge>{c.business}</Badge>}<Badge tone="info">{c.platform}</Badge><span className="text-sm font-semibold">{c.topic}</span></div>
              {([['Caption', c.caption], ['Hashtags', c.hashtags], ['Image prompt (ChatGPT)', c.image_prompt], ['Video prompt (Google Flow)', c.video_prompt], ['Reel script', c.script]] as const).filter(([, v]) => v).map(([l, v]) => (
                <div key={l} className="rounded-2xl bg-muted/50 p-3"><div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-muted-foreground"><span>{l}</span>
                  <span className="flex gap-1.5"><CopyBtn text={v} />{l.startsWith('Image') && <a className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-muted" href="https://chatgpt.com/" target="_blank" rel="noreferrer">Open ChatGPT <ExternalLink className="h-3 w-3" /></a>}{l.startsWith('Video') && <a className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs hover:bg-muted" href="https://labs.google/fx/tools/flow" target="_blank" rel="noreferrer">Open Flow <ExternalLink className="h-3 w-3" /></a>}</span></div>
                  <p className="whitespace-pre-wrap text-sm">{v}</p></div>))}
              <Button size="sm" variant="outline" onClick={() => markContent.mutate({ id: c.id, status: c.status === 'done' ? 'todo' : 'done' })}>{c.status === 'done' ? 'Undo' : 'Mark as done'}</Button>
            </CardContent></Card>))}
        </div>}

        {tab === 'reports' && <div className="space-y-2">{(reports.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">No reports yet.</p>}
          {(reports.data ?? []).map((r) => <button key={r.id} onClick={() => setOpen(r)} className="flex w-full items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-3 text-left hover:bg-muted"><span className="min-w-0"><span className="block truncate text-sm font-medium">{r.title}</span><span className="block truncate text-xs text-muted-foreground">{nameOf(r.agent)} · {new Date(r.report_date).toLocaleDateString('en-GB')}</span></span><Bot className="h-4 w-4 shrink-0 text-muted-foreground" /></button>)}</div>}
      </>}

      {open && <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={() => setOpen(null)}><div role="dialog" aria-modal="true" className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl bg-background p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 text-xs text-muted-foreground">{nameOf(open.agent)} · {new Date(open.report_date).toLocaleDateString('en-GB')}{open.model ? ` · ${open.model}` : ''}</div>
        <h2 className="mb-1 text-xl font-bold">{open.title}</h2><p className="mb-3 text-sm text-muted-foreground">{open.summary}</p><Md text={open.body_md} />
        <div className="mt-5 flex justify-end"><Button variant="outline" onClick={() => setOpen(null)}>Close</Button></div></div></div>}
    </div>
  );
}
