import * as React from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/PageHeader';
import { useAuth } from '@/app/providers/AuthProvider';
import { supabase, errorMessage } from '@/services/supabase/client';

interface N { id: string; title: string; body: string | null; priority: string; link: string | null; created_at: string }
export default function NotificationsPage() {
  const qc = useQueryClient(); const { profile } = useAuth() as unknown as { profile?: { id: string } };
  const [filter, setFilter] = React.useState<'all' | 'unread'>('all'); const [prio, setPrio] = React.useState('');
  const q = useQuery({ queryKey: ['notifications', 'list'], queryFn: async () => {
    await supabase.rpc('generate_notifications', { p_force: false });
    const [n, r] = await Promise.all([supabase.from('notifications').select('id,title,body,priority,link,created_at').order('created_at', { ascending: false }).limit(200), supabase.from('notification_reads').select('notification_id')]);
    if (n.error) throw new Error(n.error.message); return { items: n.data as N[], read: new Set((r.data ?? []).map((x: { notification_id: string }) => x.notification_id)) }; } });
  const uid = async () => (await supabase.auth.getUser()).data.user?.id as string;
  const done = () => { void qc.invalidateQueries({ queryKey: ['notifications'] }); };
  const mark = useMutation({ mutationFn: async (ids: string[]) => { const u = await uid(); const { error } = await supabase.from('notification_reads').upsert(ids.map((id) => ({ notification_id: id, user_id: u })), { ignoreDuplicates: true }); if (error) throw new Error(error.message); }, onSuccess: done });
  const unmark = useMutation({ mutationFn: async (id: string) => { const { error } = await supabase.from('notification_reads').delete().eq('notification_id', id); if (error) throw new Error(error.message); }, onSuccess: done });
  void profile;
  const items = (q.data?.items ?? []).filter((n) => (filter === 'all' || !q.data?.read.has(n.id)) && (!prio || n.priority === prio));
  const tone = (p: string) => (p === 'critical' || p === 'high' ? 'danger' : p === 'normal' ? 'info' : 'neutral') as 'danger' | 'info' | 'neutral';
  const unread = (q.data?.items ?? []).filter((n) => !q.data?.read.has(n.id)).map((n) => n.id);
  return <div className="space-y-5">
    <PageHeader title="Notifications" description="Alerts are generated from your live data and shown only for modules you can access." actions={<>
      <Select aria-label="Filter" className="w-32" value={filter} onChange={(e) => setFilter(e.target.value as 'all' | 'unread')}><option value="all">All</option><option value="unread">Unread</option></Select>
      <Select aria-label="Priority" className="w-36" value={prio} onChange={(e) => setPrio(e.target.value)}><option value="">Any priority</option>{['critical', 'high', 'normal', 'low'].map((p) => <option key={p}>{p}</option>)}</Select>
      <Button variant="outline" disabled={unread.length === 0} onClick={() => mark.mutate(unread)}>Mark all read</Button></>} />
    {q.error && <ErrorState message={errorMessage(q.error)} />}
    <Card>{items.length === 0 && !q.isLoading ? <EmptyState title="You're all caught up" description="New alerts appear here when expenses fall due, orders lose money or months need closing." /> :
      <ul className="divide-y divide-border">{items.map((n) => { const read = q.data?.read.has(n.id); return <li key={n.id} className={`flex items-start gap-3 p-4 ${read ? 'opacity-70' : ''}`}>
        <Badge tone={tone(n.priority)}>{n.priority}</Badge>
        <div className="min-w-0 flex-1"><p className="text-sm font-medium">{n.link ? <Link className="hover:underline" to={n.link} onClick={() => !read && mark.mutate([n.id])}>{n.title}</Link> : n.title}</p>{n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}<p className="mt-0.5 text-xs text-muted-foreground">{new Date(n.created_at).toLocaleString('en-GB')}</p></div>
        <Button size="sm" variant="ghost" onClick={() => (read ? unmark.mutate(n.id) : mark.mutate([n.id]))}>{read ? 'Mark unread' : 'Mark read'}</Button></li>; })}</ul>}</Card></div>;
}
