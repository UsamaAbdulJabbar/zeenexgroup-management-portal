import * as React from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '@/app/layouts/AuthLayout';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Field, Input } from '@/components/ui/form';
import { supabase, errorMessage } from '@/services/supabase/client';
import { passwordProblems } from '@/lib/validation/password';

const Alert = ({ tone, children }: { tone: 'error' | 'success'; children: React.ReactNode }) => (
  <div role={tone === 'error' ? 'alert' : 'status'}
    className={tone === 'error' ? 'rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive' : 'rounded-md border border-success/40 bg-success/10 p-3 text-sm text-success'}>
    {children}
  </div>
);

export function LoginPage() {
  const { signIn, session, loading } = useAuth();
  const location = useLocation();
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  if (!loading && session) return <Navigate to={from} replace />;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    const r = await signIn(email, password);
    setBusy(false);
    if (r.error) setError(r.error);
  };

  return (
    <AuthLayout title="Sign in" subtitle="Use the account your administrator created for you.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Email" htmlFor="email"><Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
        <Field label="Password" htmlFor="password"><Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={busy}>Sign in</Button>
        <p className="text-center text-sm"><Link to="/forgot-password" className="text-primary hover:underline">Forgot your password?</Link></p>
      </form>
    </AuthLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = React.useState('');
  const [state, setState] = React.useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = React.useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    setState('busy');
    const { error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/reset-password` });
    if (err && /rate limit/i.test(err.message)) { setState('idle'); return setError('Too many requests. Please wait a few minutes and try again.'); }
    setState('sent');   // identical response whether or not the account exists
  };

  return (
    <AuthLayout title="Reset your password" subtitle="We'll email you a secure link to choose a new password.">
      {state === 'sent' ? (
        <div className="space-y-4"><Alert tone="success">If an account exists for {email.trim()}, a reset link is on its way.</Alert>
          <Link to="/login" className="text-sm text-primary hover:underline">Back to sign in</Link></div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {error && <Alert tone="error">{error}</Alert>}
          <Field label="Email" htmlFor="email"><Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus /></Field>
          <Button type="submit" className="w-full" loading={state === 'busy'}>Send reset link</Button>
          <p className="text-center text-sm"><Link to="/login" className="text-primary hover:underline">Back to sign in</Link></p>
        </form>
      )}
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { session, recovery, clearRecovery, loading } = useAuth();
  const nav = useNavigate();
  const [pw, setPw] = React.useState('');
  const [pw2, setPw2] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  // Give Supabase a moment to exchange the link's token for a session before declaring the link invalid.
  const [waited, setWaited] = React.useState(false);
  React.useEffect(() => { const t = setTimeout(() => setWaited(true), 2500); return () => clearTimeout(t); }, []);

  if (loading || (!session && !waited)) return <AuthLayout title="Checking your link…"><p className="text-sm text-muted-foreground">One moment.</p></AuthLayout>;
  if (!session) {
    return <AuthLayout title="Link expired or invalid"><div className="space-y-4"><Alert tone="error">This password reset link is no longer valid.</Alert>
      <Link to="/forgot-password" className="text-sm text-primary hover:underline">Request a new link</Link></div></AuthLayout>;
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const problems = passwordProblems(pw);
    if (problems.length) return setError(`Password needs ${problems.join(', ')}.`);
    if (pw !== pw2) return setError('Passwords do not match.');
    setBusy(true);
    const { error: err } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (err) return setError(errorMessage(err));
    clearRecovery();
    nav('/', { replace: true });
  };

  return (
    <AuthLayout title="Choose a new password" subtitle={recovery ? undefined : 'Signed in — set a new password below.'}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="New password" htmlFor="pw" hint="At least 10 characters with upper case, lower case and a number."><Input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></Field>
        <Field label="Confirm password" htmlFor="pw2"><Input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
        <Button type="submit" className="w-full" loading={busy}>Update password</Button>
      </form>
    </AuthLayout>
  );
}
