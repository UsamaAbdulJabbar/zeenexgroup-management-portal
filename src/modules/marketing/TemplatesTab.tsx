import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { ErrorState } from '@/components/common/PageHeader';
import { errorMessage, supabase } from '@/services/supabase/client';
import { type Template, ok } from './api';
import { useMailAccounts } from './SenderTab';
import TemplateEditor from './TemplateEditor';

export const useTemplates = (entityId: string) => useQuery({ queryKey: ['mk-templates', entityId], enabled: !!entityId, queryFn: async () => ok(await supabase.from('email_templates').select('*').eq('entity_id', entityId).order('updated_at', { ascending: false })) as Template[] });

export default function TemplatesTab({ entityId, entityName }: { entityId: string; entityName: string }) {
  const qc = useQueryClient(); const q = useTemplates(entityId); const acc = useMailAccounts(); const [editing, setEditing] = React.useState<Template | 'new' | null>(null);
  const del = useMutation({ mutationFn: async (id: string) => { const { error } = await supabase.from('email_templates').delete().eq('id', id); if (error) throw new Error(error.message); }, onSuccess: () => void qc.invalidateQueries({ queryKey: ['mk-templates', entityId] }) });
  if (editing) return <TemplateEditor key={editing === 'new' ? 'new' : editing.id} entityId={entityId} entityName={entityName} template={editing === 'new' ? null : editing} account={acc.data?.find((a) => a.entity_id === entityId)}
    onClose={() => setEditing(null)} onSaved={() => void qc.invalidateQueries({ queryKey: ['mk-templates', entityId] })} />;
  if (q.error) return <ErrorState message={errorMessage(q.error)} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><p className="text-sm text-muted-foreground">Upload a PDF exported from Figma and the portal turns it into a responsive email with clickable buttons.</p><Button onClick={() => setEditing('new')}><Plus className="h-4 w-4" />New template</Button></div>
      {q.isLoading ? <Skeleton className="h-40" /> : !q.data?.length ? <Card className="p-8 text-center text-sm text-muted-foreground">No templates for {entityName} yet.</Card> : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{q.data.map((t) => (
          <Card key={t.id} className="space-y-2 p-4"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><p className="truncate font-semibold">{t.name}</p><p className="truncate text-xs text-muted-foreground">{t.subject}</p></div><Badge tone="neutral">{t.design.mode === 'html' ? 'HTML' : 'From PDF'}</Badge></div>
            <p className="text-xs text-muted-foreground">Updated {new Date(t.updated_at).toLocaleDateString('en-GB')}</p>
            <div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setEditing(t)}>Open</Button><Button variant="ghost" size="sm" aria-label={`Delete ${t.name}`} onClick={() => { if (confirm(`Delete template "${t.name}"?`)) del.mutate(t.id); }}><Trash2 className="h-4 w-4" /></Button></div></Card>))}</div>)}
    </div>
  );
}
