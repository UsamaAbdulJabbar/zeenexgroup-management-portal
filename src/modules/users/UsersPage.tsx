import * as React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { supabase, errorMessage } from '@/services/supabase/client';
import { useAuth } from '@/app/providers/AuthProvider';
import { Badge, Card, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/table';
import { ErrorState, PageHeader, EmptyState } from '@/components/common/PageHeader';
import { useEntities } from '@/modules/business-entities/hooks';

interface UserRow { id: string; email: string | null; full_name: string | null; is_active: boolean; restrict_entities: boolean; role_id: string | null }

function useUsersData() {
  return useQuery({
    queryKey: ['users'],
    queryFn: async () => {
      const [u, r, a] = await Promise.all([
        supabase.from('profiles').select('id,email,full_name,is_active,restrict_entities,role_id').order('email'),
        supabase.from('roles').select('id,name,is_super').order('name'),
        supabase.from('user_entity_access').select('user_id,entity_id'),
      ]);
      for (const x of [u, r, a]) if (x.error) throw new Error(x.error.message);
      return { users: u.data as UserRow[], roles: r.data as { id: string; name: string; is_super: boolean }[], access: a.data as { user_id: string; entity_id: string }[] };
    },
  });
}

export default function UsersPage() {
  const { can, profile: me } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading, error, refetch } = useUsersData();
  const entities = useEntities();
  const canEdit = can('users', 'edit');
  const [open, setOpen] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);

  const update = useMutation({
    mutationFn: async (p: { id: string; patch: Partial<Pick<UserRow, 'role_id' | 'is_active' | 'restrict_entities'>> }) => {
      const { error: e } = await supabase.from('profiles').update(p.patch).eq('id', p.id);
      if (e) throw new Error(e.message);
    },
    onSuccess: () => { setActionError(null); void qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => setActionError(errorMessage(e)),
  });
  const toggleAccess = useMutation({
    mutationFn: async (p: { userId: string; entityId: string; on: boolean }) => {
      const q = p.on
        ? supabase.from('user_entity_access').insert({ user_id: p.userId, entity_id: p.entityId })
        : supabase.from('user_entity_access').delete().eq('user_id', p.userId).eq('entity_id', p.entityId);
      const { error: e } = await q;
      if (e) throw new Error(e.message);
    },
    onSuccess: () => { setActionError(null); void qc.invalidateQueries({ queryKey: ['users'] }); },
    onError: (e) => setActionError(errorMessage(e)),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="User Management" description="Activate accounts, assign roles and restrict which businesses a user can see. Access is enforced by the database, not just this screen." />
      <Card className="border-dashed p-4 text-sm text-muted-foreground">
        To add a person: create them in Supabase → Authentication → Users (or send an invite). They appear here as <strong>Inactive</strong> with the Viewer role until you activate them.
        Custom roles and per-permission editing are part of the final settings phase; the seven default roles are available now.
      </Card>
      {actionError && <ErrorState message={actionError} />}
      <Card>
        {error ? <div className="p-4"><ErrorState message={errorMessage(error)} onRetry={() => void refetch()} /></div>
          : isLoading ? <div className="space-y-3 p-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}</div>
          : !data?.users.length ? <EmptyState title="No users" /> : (
            <Table>
              <THead><tr><TH className="w-8" /><TH>User</TH><TH>Role</TH><TH>Business access</TH><TH>Status</TH></tr></THead>
              <TBody>
                {data.users.map((u) => {
                  const isMe = u.id === me?.id;
                  const granted = new Set(data.access.filter((a) => a.user_id === u.id).map((a) => a.entity_id));
                  return (
                    <React.Fragment key={u.id}>
                      <TR>
                        <TD>{u.restrict_entities && <button aria-label="Toggle business access" onClick={() => setOpen(open === u.id ? null : u.id)}>{open === u.id ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button>}</TD>
                        <TD><p className="font-medium">{u.full_name ?? '—'}{isMe && <span className="ml-2 text-xs text-muted-foreground">(you)</span>}</p><p className="text-xs text-muted-foreground">{u.email}</p></TD>
                        <TD>
                          <Select aria-label={`Role for ${u.email}`} className="w-48" disabled={!canEdit || update.isPending} value={u.role_id ?? ''} onChange={(e) => update.mutate({ id: u.id, patch: { role_id: e.target.value } })}>
                            {data.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                          </Select>
                        </TD>
                        <TD>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={!canEdit} checked={u.restrict_entities}
                              onChange={(e) => { update.mutate({ id: u.id, patch: { restrict_entities: e.target.checked } }); if (e.target.checked) setOpen(u.id); }} />
                            {u.restrict_entities ? `Restricted (${granted.size})` : 'All businesses'}
                          </label>
                        </TD>
                        <TD>
                          <label className="flex items-center gap-2 text-sm">
                            <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={!canEdit || isMe} checked={u.is_active} onChange={(e) => update.mutate({ id: u.id, patch: { is_active: e.target.checked } })} />
                            <Badge tone={u.is_active ? 'success' : 'warning'}>{u.is_active ? 'Active' : 'Inactive'}</Badge>
                          </label>
                        </TD>
                      </TR>
                      {u.restrict_entities && open === u.id && (
                        <tr className="bg-muted/30"><td /><td colSpan={4} className="px-4 py-3">
                          <p className="mb-2 text-xs font-medium text-muted-foreground">Businesses {u.full_name ?? u.email} can access</p>
                          <div className="flex flex-wrap gap-x-6 gap-y-2">
                            {(entities.data ?? []).map((en) => (
                              <label key={en.id} className="flex items-center gap-2 text-sm">
                                <input type="checkbox" className="h-4 w-4 accent-[hsl(var(--primary))]" disabled={!canEdit} checked={granted.has(en.id)}
                                  onChange={(e) => toggleAccess.mutate({ userId: u.id, entityId: en.id, on: e.target.checked })} />{en.name}
                              </label>))}
                            {granted.size === 0 && <span className="text-xs text-warning">No businesses selected: this user will see no business data.</span>}
                          </div>
                        </td></tr>)}
                    </React.Fragment>);
                })}
              </TBody>
            </Table>)}
      </Card>
    </div>
  );
}
