import { Loader2, ServerCrash, ShieldOff, Clock } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/app/providers/AuthProvider';

const Center = ({ children }: { children: React.ReactNode }) => (
  <div className="flex min-h-screen items-center justify-center bg-background p-6"><div className="w-full max-w-lg space-y-4 text-center">{children}</div></div>
);

export const FullPageSpinner = () => (
  <div className="flex min-h-screen items-center justify-center" role="status" aria-label="Loading">
    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
  </div>
);

export function ConfigMissing() {
  return (
    <Center>
      <ServerCrash className="mx-auto h-10 w-10 text-warning" aria-hidden />
      <h1 className="text-xl font-semibold">Supabase is not configured</h1>
      <p className="text-sm text-muted-foreground">
        Create a file named <code className="rounded bg-muted px-1.5 py-0.5">.env.local</code> in the project root with your project's public URL and anon key,
        then restart <code className="rounded bg-muted px-1.5 py-0.5">npm run dev</code>.
      </p>
      <pre className="overflow-x-auto rounded-md border border-border bg-card p-4 text-left text-xs">{`VITE_SUPABASE_URL=https://xxxx.supabase.co
VITE_SUPABASE_ANON_KEY=eyJ...your anon public key`}</pre>
      <p className="text-xs text-muted-foreground">Full steps: README.md → "Quick start".</p>
    </Center>
  );
}

export function PendingActivation() {
  const { signOut, profile } = useAuth();
  return (
    <Center>
      <Clock className="mx-auto h-10 w-10 text-warning" aria-hidden />
      <h1 className="text-xl font-semibold">Account awaiting activation</h1>
      <p className="text-sm text-muted-foreground">
        {profile?.email ? `${profile.email} is` : 'Your account is'} registered but not active yet. An administrator must activate it and assign your role.
      </p>
      <Button variant="outline" onClick={() => void signOut()}>Sign out</Button>
    </Center>
  );
}

export function Forbidden() {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
      <ShieldOff className="h-9 w-9 text-muted-foreground" aria-hidden />
      <h1 className="text-lg font-semibold">You don't have access to this page</h1>
      <p className="max-w-md text-sm text-muted-foreground">Your role doesn't include permission for this module. Ask an administrator if you need access.</p>
      <Link to="/" className="text-sm font-medium text-primary hover:underline">Back to the dashboard</Link>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="flex flex-col items-center gap-3 px-6 py-20 text-center">
      <h1 className="text-lg font-semibold">Page not found</h1>
      <Link to="/" className="text-sm font-medium text-primary hover:underline">Back to the dashboard</Link>
    </div>
  );
}
