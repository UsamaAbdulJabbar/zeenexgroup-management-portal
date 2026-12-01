import { CheckCircle2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { dayIn, useMyTasks, useTaskSettings } from './hooks';

/** Small card for the dashboard: how today's checklist is going. Hidden when there are no tasks. */
export function TasksSummaryCard() {
  const cfg = useTaskSettings(); const q = useMyTasks(); if (!q.data || !cfg.data) return null;
  const today = dayIn(cfg.data.timezone); const t = q.data.filter((x) => x.task_date === today); const late = q.data.filter((x) => x.task_date < today && x.status === 'todo').length;
  if (!t.length && !late) return null; const done = t.filter((x) => x.status === 'done').length;
  return <a href="/tasks" className="block"><Card className="flex items-center gap-4 p-4 transition hover:bg-muted/40"><CheckCircle2 className="h-6 w-6 text-success" /><div className="flex-1"><p className="text-sm font-semibold">Daily tasks: {done} of {t.length} done today{late ? `, ${late} left over from earlier` : ''}</p>
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success" style={{ width: `${t.length ? (done / t.length) * 100 : 0}%` }} /></div></div></Card></a>;
}

