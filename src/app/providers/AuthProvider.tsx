import * as React from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/services/supabase/client';
import { env } from '@/config/env';
import type { Profile } from '@/types/database';
import { hasPermission, type PermissionAction, type PermissionModule } from '@/lib/permissions';

interface AuthState {
  loading: boolean;
  session: Session | null;
  profile: Profile | null;
  permissions: ReadonlySet<string>;
  /** True while the user arrived from a password-reset email and must choose a new password. */
  recovery: boolean;
  can: (module: PermissionModule, action: PermissionAction) => boolean;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;
  clearRecovery: () => void;
  refresh: () => Promise<void>;
}

const Ctx = React.createContext<AuthState | null>(null);
const NO_PERMS: ReadonlySet<string> = new Set();

async function loadProfile(userId: string): Promise<{ profile: Profile | null; permissions: Set<string> }> {
  const [p, perms] = await Promise.all([
    supabase.from('profiles').select('id,email,full_name,is_active,restrict_entities,role:roles(name,is_super)').eq('id', userId).maybeSingle(),
    supabase.rpc('my_permissions'),
  ]);
  const raw = p.data as (Omit<Profile, 'role'> & { role: Profile['role'] | Profile['role'][] }) | null;
  const profile = raw ? ({ ...raw, role: Array.isArray(raw.role) ? raw.role[0] ?? null : raw.role } as Profile) : null;
  return { profile, permissions: new Set<string>((perms.data as string[] | null) ?? []) };
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = React.useState(env.isConfigured);
  const [session, setSession] = React.useState<Session | null>(null);
  const [profile, setProfile] = React.useState<Profile | null>(null);
  const [permissions, setPermissions] = React.useState<ReadonlySet<string>>(NO_PERMS);
  const [recovery, setRecovery] = React.useState(false);

  const hydrate = React.useCallback(async (s: Session | null) => {
    setSession(s);
    if (!s) { setProfile(null); setPermissions(NO_PERMS); return; }
    const r = await loadProfile(s.user.id);
    setProfile(r.profile);
    setPermissions(r.permissions);
  }, []);

  React.useEffect(() => {
    if (!env.isConfigured) return;
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      await hydrate(data.session);
      if (alive) setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      // Never await Supabase calls inside this callback (can deadlock the auth lock) - defer instead.
      setTimeout(() => { void hydrate(s).finally(() => alive && setLoading(false)); }, 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [hydrate]);

  const value = React.useMemo<AuthState>(() => ({
    loading, session, profile, permissions, recovery,
    can: (m, a) => !!profile?.is_active && hasPermission(permissions, m, a),
    signIn: async (email, password) => {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        // Do not reveal whether the email exists.
        return { error: /invalid login/i.test(error.message) ? 'Incorrect email or password.' : error.message };
      }
      void supabase.rpc('log_auth_event', { p_action: 'login' });
      return {};
    },
    signOut: async () => {
      await supabase.rpc('log_auth_event', { p_action: 'logout' });   // must run while still authenticated
      await supabase.auth.signOut();
    },
    clearRecovery: () => setRecovery(false),
    refresh: async () => { const { data } = await supabase.auth.getSession(); await hydrate(data.session); },
  }), [loading, session, profile, permissions, recovery, hydrate]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const c = React.useContext(Ctx);
  if (!c) throw new Error('useAuth must be used inside AuthProvider');
  return c;
}
