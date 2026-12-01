import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/services/supabase/client';

export interface StaffTask { id: string; task_date: string; assignee_id: string; entity_id: string | null; category: string; title: string; details: string; link: string | null; status: 'todo' | 'done' | 'skipped'; done_at: string | null }
export interface TaskCfg { enabled: boolean; assignee_id: string | null; email: string; morning_email: boolean; evening_reminder: boolean; timezone: string }
const ok = <T,>(r: { data: T | null; error: { message: string } | null }) => { if (r.error) throw new Error(r.error.message); return r.data as T; };
export const dayIn = (tz: string) => { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); } };

export function useTaskSettings() {
  return useQuery({ queryKey: ['task-settings'], queryFn: async (): Promise<TaskCfg> => {
    const r = ok(await supabase.from('system_settings').select('value').eq('key', 'task_settings').maybeSingle()) as { value: Partial<TaskCfg> } | null;
    return { enabled: r?.value?.enabled !== false, assignee_id: r?.value?.assignee_id ?? null, email: r?.value?.email ?? '', morning_email: r?.value?.morning_email !== false, evening_reminder: r?.value?.evening_reminder !== false, timezone: r?.value?.timezone || 'Asia/Karachi' };
  } });
}
export function useMyTasks() {
  return useQuery({ queryKey: ['staff-tasks'], refetchInterval: 120_000, queryFn: async () => {
    const since = new Date(Date.now() - 8 * 864e5).toISOString().slice(0, 10);
    return ok(await supabase.from('staff_tasks').select('*').gte('task_date', since).order('task_date', { ascending: false }).order('created_at')) as StaffTask[];
  } });
}

