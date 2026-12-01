import * as React from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronsLeft, ChevronsRight, LogOut, Menu, Moon, Search, Sun, UserCircle, X, Building2 } from 'lucide-react';
import { useAuth } from '@/app/providers/AuthProvider';
import { useTheme } from '@/app/providers/ThemeProvider';
import { NAV_ITEMS } from '@/config/nav';
import { Breadcrumbs } from '@/components/common/PageHeader';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { supabase } from '@/services/supabase/client';
import { useEntities } from '@/modules/business-entities/hooks';

const readCollapsed = () => { try { return localStorage.getItem('zeenex-sidebar') === '1'; } catch { return false; } };

function Brand({ collapsed }: { collapsed: boolean }) {
  return (
    <div className="flex h-16 items-center gap-3 px-5">
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-[11px] bg-gradient-to-b from-[#3da0ff] to-[#0062e0] text-[15px] font-bold text-white shadow-md shadow-primary/30">Z</div>
      {!collapsed && <div className="leading-tight"><p className="text-[15px] font-semibold tracking-tight text-foreground">Zeenex Group</p><p className="text-[11px] text-muted-foreground">Management Portal</p></div>}
    </div>
  );
}

function SideNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const { can } = useAuth();
  const items = NAV_ITEMS.filter((n) => (!n.module || can(n.module, 'view')));
  return (
    <nav aria-label="Main" className="flex-1 space-y-1 overflow-y-auto px-3 pb-3 pt-1">
      {items.map((n) => (
        <NavLink
          key={n.path} to={n.path} end={n.path === '/'} onClick={onNavigate} title={collapsed ? n.label : undefined}
          className={({ isActive }) => cn(
            'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-[14px] transition-all duration-150',
            isActive ? 'bg-primary font-medium text-primary-foreground shadow-md shadow-primary/25' : 'text-sidebar-foreground hover:bg-foreground/[0.06] hover:text-foreground',
            collapsed && 'justify-center px-2',
          )}
        >
          <n.icon className="h-[19px] w-[19px] shrink-0" strokeWidth={1.9} aria-hidden />
          {!collapsed && <span className="truncate">{n.label}</span>}
          {collapsed && <span className="sr-only">{n.label}</span>}
        </NavLink>
      ))}
    </nav>
  );
}

function GlobalSearch() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [q, setQ] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const entities = useEntities(can('business_entities', 'view'));
  const term = q.trim().toLowerCase();
  const results = React.useMemo(() => {
    if (!term) return [];
    const pages = NAV_ITEMS.filter((n) => (!n.module || can(n.module, 'view')) && n.label.toLowerCase().includes(term))
      .map((n) => ({ key: n.path, label: n.label, kind: 'Page', to: n.path, icon: n.icon }));
    const ents = (entities.data ?? []).filter((e) => e.name.toLowerCase().includes(term) || (e.domain ?? '').toLowerCase().includes(term))
      .map((e) => ({ key: e.id, label: e.name, kind: 'Business', to: `/entities/${e.id}`, icon: Building2 }));
    return [...pages, ...ents].slice(0, 8);
  }, [term, entities.data, can]);
  return (
    <div className="relative hidden w-full max-w-sm md:block">
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <input
        value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="Search pages and businesses…" aria-label="Global search"
        className="h-10 w-full rounded-full border border-transparent bg-foreground/[0.06] pl-10 pr-4 text-sm transition-all placeholder:text-muted-foreground hover:bg-foreground/[0.08] focus-visible:border-primary/40 focus-visible:bg-card focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/15"
      />
      {open && term && (
        <ul className="absolute z-30 mt-2 w-full overflow-hidden rounded-2xl border border-border/60 bg-card/90 p-1 shadow-float backdrop-blur-2xl" role="listbox">
          {results.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">No matches</li>}
          {results.map((r) => (
            <li key={r.key}>
              <button className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm hover:bg-foreground/[0.06]" onMouseDown={(e) => e.preventDefault()}
                onClick={() => { nav(r.to); setQ(''); setOpen(false); }}>
                <r.icon className="h-4 w-4 text-muted-foreground" aria-hidden /><span className="flex-1 truncate">{r.label}</span>
                <span className="text-xs text-muted-foreground">{r.kind}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Unread = notifications visible to me (RLS-filtered) minus the ones I have a read-receipt for. */
function useUnreadCount(enabled: boolean) {
  return useQuery({
    queryKey: ['notifications', 'unread-count'], enabled, refetchInterval: 60_000,
    queryFn: async () => {
      const [n, r] = await Promise.all([
        supabase.from('notifications').select('id').order('created_at', { ascending: false }).limit(200),
        supabase.from('notification_reads').select('notification_id'),
      ]);
      if (n.error) throw n.error;
      const read = new Set((r.data ?? []).map((x: { notification_id: string }) => x.notification_id));
      return (n.data ?? []).filter((x: { id: string }) => !read.has(x.id)).length;
    },
  });
}

function ProfileMenu() {
  const { profile, signOut } = useAuth();
  const nav = useNavigate();
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const initials = (profile?.full_name ?? profile?.email ?? '?').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]!.toUpperCase()).join('');
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label="Account menu"
        className="grid h-10 w-10 place-items-center rounded-full bg-gradient-to-b from-[#3da0ff] to-[#0062e0] text-xs font-semibold text-white shadow-md shadow-primary/25 transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-primary/25">{initials}</button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-64 overflow-hidden rounded-2xl border border-border/60 bg-card/90 shadow-float backdrop-blur-2xl">
          <div className="border-b border-border px-4 py-3">
            <p className="truncate text-sm font-medium">{profile?.full_name ?? 'User'}</p>
            <p className="truncate text-xs text-muted-foreground">{profile?.email}</p>
            <p className="mt-1 text-xs font-medium text-primary">{profile?.role?.name ?? 'No role'}</p>
          </div>
          <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted" onClick={() => { setOpen(false); nav('/account'); }}>
            <UserCircle className="h-4 w-4" aria-hidden /> Account settings
          </button>
          <button role="menuitem" className="flex w-full items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted" onClick={() => void signOut()}>
            <LogOut className="h-4 w-4" aria-hidden /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

export function AppLayout() {
  const { can } = useAuth();
  const { theme, toggle } = useTheme();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = React.useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const unread = useUnreadCount(can('notifications', 'view'));

  React.useEffect(() => { setMobileOpen(false); }, [pathname]);
  const toggleCollapsed = () => setCollapsed((c) => {
    try { localStorage.setItem('zeenex-sidebar', c ? '0' : '1'); } catch { /* ignore */ }
    return !c;
  });

  return (
    <div className="flex min-h-screen">
      {/* Desktop sidebar */}
      <aside className={cn('sticky top-0 hidden h-screen shrink-0 flex-col border-r border-border/60 bg-sidebar/70 text-sidebar-foreground backdrop-blur-2xl backdrop-saturate-150 transition-[width] duration-200 lg:flex', collapsed ? 'w-16' : 'w-64')}>
        <Brand collapsed={collapsed} />
        <SideNav collapsed={collapsed} />
        <button onClick={toggleCollapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="flex h-12 items-center justify-center gap-2 border-t border-border/60 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground">
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <><ChevronsLeft className="h-4 w-4" /> Collapse</>}
        </button>
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/30 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-sidebar/90 text-sidebar-foreground shadow-float backdrop-blur-2xl">
            <div className="flex items-center justify-between"><Brand collapsed={false} />
              <button className="mr-3 rounded-full bg-muted p-1.5 text-muted-foreground" onClick={() => setMobileOpen(false)} aria-label="Close navigation"><X className="h-5 w-5" /></button></div>
            <SideNav collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-border/50 bg-background/70 px-4 backdrop-blur-2xl backdrop-saturate-150 sm:px-6">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMobileOpen(true)} aria-label="Open navigation"><Menu className="h-5 w-5" /></Button>
          <GlobalSearch />
          <div className="ml-auto flex items-center gap-1.5">
            <Button variant="ghost" size="icon" onClick={toggle} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
              {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </Button>
            {can('notifications', 'view') && (
              <Button variant="ghost" size="icon" className="relative" onClick={() => nav('/notifications')} aria-label={`Notifications${unread.data ? `, ${unread.data} unread` : ''}`}>
                <Bell className="h-[18px] w-[18px]" />
                {!!unread.data && <span className="absolute right-1 top-1 grid min-h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-destructive-foreground">{unread.data > 99 ? '99+' : unread.data}</span>}
              </Button>
            )}
            <ProfileMenu />
          </div>
        </header>
        <main className="flex-1 p-4 sm:p-8">
          <div key={pathname} className="page-in mx-auto w-full max-w-[1500px] space-y-6">
            <Breadcrumbs />
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
