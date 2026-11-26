import * as React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, AlertCircle, Inbox, Hammer } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { NAV_ITEMS } from '@/config/nav';

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="truncate text-[28px] font-bold leading-tight tracking-tight sm:text-[32px]">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** Breadcrumbs derived from the URL; entity ids are replaced by a caller-supplied label. */
export function Breadcrumbs({ labels = {} }: { labels?: Record<string, string> }) {
  const { pathname } = useLocation();
  const segs = pathname.split('/').filter(Boolean);
  const crumbs = segs.map((seg, i) => {
    const path = '/' + segs.slice(0, i + 1).join('/');
    const nav = NAV_ITEMS.find((n) => n.path === path);
    const pretty = seg === 'new' ? 'New' : seg === 'edit' ? 'Edit' : seg.replace(/-/g, ' ');
    return { path, label: labels[seg] ?? nav?.label ?? pretty.charAt(0).toUpperCase() + pretty.slice(1) };
  });
  return (
    <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-muted-foreground">
      <Link to="/" className="hover:text-foreground">Home</Link>
      {crumbs.map((c, i) => (
        <React.Fragment key={c.path}>
          <ChevronRight className="h-3 w-3" aria-hidden />
          {i === crumbs.length - 1
            ? <span aria-current="page" className="font-medium text-foreground">{c.label}</span>
            : <Link to={c.path} className="hover:text-foreground">{c.label}</Link>}
        </React.Fragment>
      ))}
    </nav>
  );
}

export function EmptyState({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
      <Inbox className="h-8 w-8 text-muted-foreground" aria-hidden />
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-4 text-sm">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
      <div className="flex-1"><p className="font-medium text-destructive">Something went wrong</p><p className="text-muted-foreground">{message}</p></div>
      {onRetry && <button onClick={onRetry} className="text-sm font-medium text-primary hover:underline">Retry</button>}
    </div>
  );
}

/** Honest placeholder for modules scheduled for a later phase. Not a fake screen. */
export function ComingSoon({ title, description, phase }: { title: string; description: string; phase: number }) {
  return (
    <div className="space-y-6">
      <PageHeader title={title} description={description} />
      <Card className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <Hammer className="h-8 w-8 text-muted-foreground" aria-hidden />
        <p className="font-medium">Scheduled for Phase {phase}</p>
        <p className="max-w-md text-sm text-muted-foreground">
          This module is not built yet. The database tables and row-level security for it already exist,
          so it will plug straight in when its phase is implemented.
        </p>
      </Card>
    </div>
  );
}
