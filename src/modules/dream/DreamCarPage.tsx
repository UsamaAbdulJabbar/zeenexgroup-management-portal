import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Settings2, Sparkles } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { ErrorState, PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';
import * as a from '@/modules/dashboard/analytics';

interface Goal { name: string; target_pkr: number; gbp_to_pkr: number; start_date: string; share_pct: number; bonus_pkr: number }
const today = () => new Date().toISOString().slice(0, 10);
const DEFAULT: Goal = { name: 'Lexus LX570 (2016)', target_pkr: 50_000_000, gbp_to_pkr: 375, start_date: today(), share_pct: 100, bonus_pkr: 0 };
const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-PK')}`;
const crore = (n: number) => `${(n / 1e7).toFixed(2)} crore`;
const gbp = (n: number) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }).format(n);

/** Original side-view SUV illustration (generic luxury 4x4, pearl white). */
function Suv() {
  return (
    <svg viewBox="0 0 600 270" className="h-full w-full" role="img" aria-label="Lexus LX570">
      <defs>
        <linearGradient id="dc-body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset=".55" stopColor="#e9edf3" /><stop offset="1" stopColor="#b9c1cf" /></linearGradient>
        <linearGradient id="dc-glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#1e2a3d" /><stop offset=".6" stopColor="#3d5575" /><stop offset="1" stopColor="#16202f" /></linearGradient>
        <radialGradient id="dc-rim" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#f5f7fa" /><stop offset=".7" stopColor="#aab3c0" /><stop offset="1" stopColor="#6b7483" /></radialGradient>
      </defs>
      <ellipse cx="300" cy="244" rx="270" ry="14" fill="#000" opacity=".35" />
      {/* lower body + hood */}
      <path d="M38 190 Q34 150 52 134 L86 126 L420 124 Q470 126 520 140 Q560 150 566 176 L568 204 Q568 214 556 214 L48 214 Q38 214 38 204 Z" fill="url(#dc-body)" stroke="#8b95a5" strokeWidth="1.5" />
      {/* cabin */}
      <path d="M104 128 L120 50 Q124 32 142 32 L404 32 Q424 32 432 50 L470 128 Z" fill="url(#dc-body)" stroke="#8b95a5" strokeWidth="1.5" />
      <path d="M132 122 L146 52 L246 52 L246 122 Z" fill="url(#dc-glass)" />
      <path d="M256 122 L256 52 L352 52 L352 122 Z" fill="url(#dc-glass)" />
      <path d="M362 122 L362 52 L412 52 Q418 52 422 60 L448 122 Z" fill="url(#dc-glass)" />
      <path d="M150 54 L244 54 M258 54 L350 54" stroke="#fff" strokeOpacity=".35" strokeWidth="2" />
      {/* roof rails */}
      <path d="M140 28 L408 28" stroke="#6b7483" strokeWidth="5" strokeLinecap="round" /><path d="M170 28 L170 33 M300 28 L300 33 M390 28 L390 33" stroke="#6b7483" strokeWidth="4" />
      {/* doors, handles, side trim */}
      <path d="M251 52 L251 190 M357 52 L357 190" stroke="#8b95a5" strokeWidth="1.5" />
      <rect x="206" y="134" width="28" height="6" rx="3" fill="#8b95a5" /><rect x="318" y="134" width="28" height="6" rx="3" fill="#8b95a5" />
      <path d="M60 176 L550 176" stroke="#c9ced8" strokeWidth="3" />
      <path d="M60 196 L550 196" stroke="#6b7483" strokeWidth="6" opacity=".55" />
      {/* mirror */}
      <path d="M430 96 L448 92 L452 104 L436 108 Z" fill="#dfe4ec" stroke="#8b95a5" />
      {/* lights */}
      <path d="M520 142 Q552 150 560 164 L534 166 Z" fill="#fff7d6" stroke="#8b95a5" /><path d="M524 148 Q546 154 552 162" stroke="#f5c542" strokeWidth="3" fill="none" />
      <path d="M40 150 L56 140 L60 170 L42 172 Z" fill="#d11a2a" /><path d="M44 196 L548 196 Q560 196 564 206" stroke="none" fill="none" />
      <path d="M530 178 L566 180 L568 204 L534 204 Z" fill="#2a2f3a" />{[184, 190, 196].map((y) => <path key={y} d={`M538 ${y} L563 ${y}`} stroke="#aeb7c6" strokeWidth="2" />)}
      {/* wheels */}
      {[160, 450].map((cx) => (
        <g key={cx}>
          <path d={`M${cx - 54} 190 A54 54 0 0 1 ${cx + 54} 190`} fill="#1b1f27" />
          <circle cx={cx} cy="206" r="42" fill="#15181e" /><circle cx={cx} cy="206" r="30" fill="url(#dc-rim)" stroke="#6b7483" />
          {[0, 36, 72, 108, 144].map((r) => <line key={r} x1={cx} y1="206" x2={cx + 28 * Math.cos((r * Math.PI) / 180)} y2={206 + 28 * Math.sin((r * Math.PI) / 180)} stroke="#6b7483" strokeWidth="3" />)}
          {[0, 36, 72, 108, 144].map((r) => <line key={`b${r}`} x1={cx} y1="206" x2={cx - 28 * Math.cos((r * Math.PI) / 180)} y2={206 - 28 * Math.sin((r * Math.PI) / 180)} stroke="#6b7483" strokeWidth="3" />)}
          <circle cx={cx} cy="206" r="7" fill="#dfe4ec" stroke="#6b7483" />
        </g>))}
    </svg>
  );
}

const FOLDS = 'repeating-linear-gradient(90deg, rgba(0,0,0,.38) 0px, rgba(255,255,255,.10) 14px, rgba(0,0,0,.30) 30px, #9b0d1c 46px)';

export default function DreamCarPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const canEdit = can('settings', 'edit'); const [editing, setEditing] = React.useState(false);
  const gq = useQuery({ queryKey: ['dream-goal'], queryFn: async (): Promise<Goal> => {
    const { data, error } = await supabase.from('system_settings').select('value').eq('key', 'dream_goal').maybeSingle(); if (error) throw new Error(error.message);
    return { ...DEFAULT, ...((data?.value ?? {}) as Partial<Goal>) };
  } });
  const g = gq.data;
  const pq = useQuery({ queryKey: ['dream-profit', g?.start_date], enabled: !!g, refetchInterval: 60_000, queryFn: async () => {
    const to = today(); const [tr, ex] = await Promise.all([a.entityTrend(g!.start_date, to, null, 'month'), a.expenseBreakdown(g!.start_date, to, null)]);
    return { orderProfit: tr.reduce((s, r) => s + Number(r.order_profit), 0), expenses: ex.reduce((s, r) => s + Number(r.amount), 0) };
  } });
  const save = useMutation({ mutationFn: async (v: Goal) => { const { error } = await supabase.from('system_settings').upsert({ key: 'dream_goal', value: v }); if (error) throw new Error(error.message); }, onSuccess: () => { setEditing(false); void qc.invalidateQueries({ queryKey: ['dream-goal'] }); } });
  const [form, setForm] = React.useState<Goal | null>(null);
  React.useEffect(() => { if (g && !form) setForm(g); }, [g, form]);
  const [shown, setShown] = React.useState(0); const net = pq.data ? pq.data.orderProfit - pq.data.expenses : 0;
  const mine = Math.max(0, net) * ((g?.share_pct ?? 100) / 100); const savedPkr = mine * (g?.gbp_to_pkr ?? 375) + (g?.bonus_pkr ?? 0);
  const target = g?.target_pkr ?? 50_000_000; const p = Math.min(1, savedPkr / target); const done = p >= 1;
  React.useEffect(() => { if (!pq.data) return; const t = setTimeout(() => setShown(p), 400); return () => clearTimeout(t); }, [p, pq.data]); // curtain opens after load

  if (gq.error) return <ErrorState message={errorMessage(gq.error)} />; if (!g || !form) return <Skeleton className="h-96" />;
  const days = Math.max(1, Math.ceil((Date.now() - Date.parse(g.start_date)) / 864e5)); const perDay = savedPkr / days; const left = Math.max(0, target - savedPkr);
  const eta = perDay > 0 && !done ? new Date(Date.now() + (left / perDay) * 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
  const half = ((1 - shown) / 2) * 100; // each curtain covers this % of the stage from its side
  const miles = [0.25, 0.5, 0.75, 1];
  const set = <K extends keyof Goal>(k: K, v: Goal[K]) => setForm({ ...form, [k]: v });

  return (
    <div className="space-y-5">
      <PageHeader title="Dream Car" description={`Our target: ${g.name}. Every pound of profit opens the curtain a little more.`}
        actions={canEdit ? <Button variant="outline" onClick={() => setEditing(!editing)}><Settings2 className="h-4 w-4" />Goal settings</Button> : undefined} />

      {editing && canEdit && (
        <Card className="grid gap-3 p-4 md:grid-cols-3">
          <Field label="Car" htmlFor="d-n"><Input id="d-n" value={form.name} onChange={(e) => set('name', e.target.value)} /></Field>
          <Field label="Price target (PKR)" htmlFor="d-t"><Input id="d-t" type="number" value={form.target_pkr} onChange={(e) => set('target_pkr', Number(e.target.value))} /></Field>
          <Field label="1 GBP = PKR" htmlFor="d-r" hint="Set today's rate. The profit is in pounds."><Input id="d-r" type="number" step="0.1" value={form.gbp_to_pkr} onChange={(e) => set('gbp_to_pkr', Number(e.target.value))} /></Field>
          <Field label="Count profit from" htmlFor="d-s"><Input id="d-s" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} /></Field>
          <Field label="Our share of profit (%)" htmlFor="d-p" hint="100 = all group profit counts."><Input id="d-p" type="number" min={0} max={100} value={form.share_pct} onChange={(e) => set('share_pct', Number(e.target.value))} /></Field>
          <Field label="Already saved (PKR)" htmlFor="d-b" hint="Optional extra savings."><Input id="d-b" type="number" value={form.bonus_pkr} onChange={(e) => set('bonus_pkr', Number(e.target.value))} /></Field>
          <div className="md:col-span-3 flex items-center gap-3"><Button onClick={() => save.mutate(form)} disabled={save.isPending}>Save goal</Button>{save.error && <span className="text-sm text-destructive">{errorMessage(save.error)}</span>}</div>
        </Card>)}

      {/* stage */}
      <div className="overflow-hidden rounded-3xl border bg-neutral-950 shadow-xl">
        <div className="relative mx-auto aspect-[16/9] w-full max-h-[560px] sm:aspect-[2/1]" style={{ background: 'radial-gradient(ellipse at 50% 30%, #3a3f4d 0%, #14161c 70%)' }}>
          <div className="absolute inset-x-0 bottom-0 h-[24%]" style={{ background: 'linear-gradient(#20232b,#0b0c10)' }} />
          <div className="absolute left-1/2 top-0 h-full w-[70%] -translate-x-1/2" style={{ background: 'conic-gradient(from 160deg at 50% -10%, transparent 0 10%, rgba(255,240,200,.22) 20% 30%, transparent 40%)' }} />
          <div className={`absolute bottom-[8%] left-1/2 w-[72%] -translate-x-1/2 transition-transform duration-1000 ${done ? 'scale-105' : ''}`} style={{ filter: done ? 'drop-shadow(0 0 28px rgba(255,214,102,.65))' : 'drop-shadow(0 12px 10px rgba(0,0,0,.6))' }}><Suv /></div>
          {/* curtains */}
          {(['left', 'right'] as const).map((side) => (
            <div key={side} className="absolute top-0 h-full ease-in-out" style={{ [side]: 0, width: `${half}%`, transition: 'width 2.4s cubic-bezier(.65,0,.25,1)', backgroundColor: '#a30f1f', backgroundImage: FOLDS, backgroundSize: '46px 100%', boxShadow: side === 'left' ? '6px 0 18px rgba(0,0,0,.55)' : '-6px 0 18px rgba(0,0,0,.55)', overflow: 'hidden' }}>
              {half > 3 && <div className="absolute top-[52%] h-12 w-3 rounded-full bg-amber-300 shadow" style={{ [side === 'left' ? 'right' : 'left']: 10 }} />}
            </div>))}
          <div className="absolute inset-x-0 top-0 h-[9%]" style={{ backgroundImage: 'repeating-linear-gradient(90deg,#7c0a17 0 24px,#b5121f 24px 48px)', boxShadow: '0 6px 14px rgba(0,0,0,.6)', borderBottom: '4px solid #e8b94a' }} />
          {shown < 0.02 && <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-sm font-semibold uppercase tracking-[.3em] text-amber-200/90 drop-shadow">Your dream is waiting…</div>}
          {done && Array.from({ length: 28 }, (_, i) => <span key={i} className="dream-confetti" style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 9) * 0.25}s`, background: ['#ffd166', '#ef476f', '#06d6a0', '#118ab2'][i % 4] }} />)}
        </div>
        <div className="space-y-2 bg-neutral-900 p-4 text-white">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><div className="text-2xl font-bold">{(p * 100).toFixed(1)}%<span className="ml-2 text-sm font-normal text-white/60">of {crore(target)}</span></div><div className="text-sm text-white/80">{pkr(savedPkr)} saved · {pkr(left)} to go</div></div>
          <div className="relative h-3 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-red-500 via-amber-400 to-emerald-400 transition-all duration-[2400ms]" style={{ width: `${shown * 100}%` }} />{miles.slice(0, 3).map((m) => <span key={m} className="absolute top-0 h-full w-px bg-white/40" style={{ left: `${m * 100}%` }} />)}</div>
          <div className="flex justify-between text-[11px] text-white/55">{['Start', '25%', '50%', '75%', 'Lexus!'].map((l) => <span key={l}>{l}</span>)}</div>
        </div>
      </div>

      {pq.error && <ErrorState message={errorMessage(pq.error)} />}
      {done && <Card className="flex items-center gap-3 border-amber-400 bg-amber-50 p-4 text-amber-900"><Sparkles className="h-6 w-6" /><b>Mubarak Usama & Yousra! The curtain is fully open: your Lexus is here. 🎉</b></Card>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[['Profit counted (net)', pq.isLoading ? '…' : gbp(mine), `Since ${g.start_date}, ${g.share_pct}% of net profit`],
          ['In Pakistani rupees', pq.isLoading ? '…' : pkr(savedPkr), `At 1 GBP = PKR ${g.gbp_to_pkr}`],
          ['Average per day', pkr(perDay), `${days} day${days === 1 ? '' : 's'} so far`],
          ['At this pace', done ? 'Reached!' : eta ?? 'Keep selling!', done ? '' : `${pkr(left)} still needed`]].map(([l, v, h]) => <Card key={l} className="p-4"><p className="text-xs font-medium text-muted-foreground">{l}</p><p className="mt-1 text-lg font-semibold">{v}</p><p className="mt-1 text-xs text-muted-foreground">{h}</p></Card>)}
      </div>
      <p className="text-xs text-muted-foreground">Profit = order profit minus business expenses since the start date, from the same figures as the Dashboard. The pound-to-rupee rate is set by you in Goal settings, so the result is an estimate. The picture is an illustration of a generic luxury SUV.</p>
    </div>
  );
}
