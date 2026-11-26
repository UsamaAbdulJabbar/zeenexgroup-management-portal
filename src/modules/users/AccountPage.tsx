import * as React from 'react';
import { useAuth } from '@/app/providers/AuthProvider';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { PageHeader } from '@/components/common/PageHeader';
import { supabase, errorMessage } from '@/services/supabase/client';
import { passwordProblems } from '@/lib/validation/password';

export default function AccountPage() {
  const { profile, session, refresh } = useAuth();
  const [name, setName] = React.useState(profile?.full_name ?? '');
  const [msg, setMsg] = React.useState<{ kind: 'ok' | 'err'; text: string; area: 'profile' | 'password' } | null>(null);
  const [busy, setBusy] = React.useState<'profile' | 'password' | null>(null);
  const [pw, setPw] = React.useState('');
  const [pw2, setPw2] = React.useState('');

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) return setMsg({ kind: 'err', area: 'profile', text: 'Enter your full name.' });
    setBusy('profile');
    const { error } = await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', session!.user.id);
    setBusy(null);
    if (error) return setMsg({ kind: 'err', area: 'profile', text: errorMessage(error) });
    await refresh();
    setMsg({ kind: 'ok', area: 'profile', text: 'Profile updated.' });
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const problems = passwordProblems(pw);
    if (problems.length) return setMsg({ kind: 'err', area: 'password', text: `Password needs ${problems.join(', ')}.` });
    if (pw !== pw2) return setMsg({ kind: 'err', area: 'password', text: 'Passwords do not match.' });
    setBusy('password');
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(null);
    if (error) return setMsg({ kind: 'err', area: 'password', text: errorMessage(error) });
    setPw(''); setPw2('');
    setMsg({ kind: 'ok', area: 'password', text: 'Password changed.' });
  };

  const note = (area: 'profile' | 'password') => msg?.area === area && (
    <p role={msg.kind === 'err' ? 'alert' : 'status'} className={msg.kind === 'err' ? 'text-sm text-destructive' : 'text-sm text-success'}>{msg.text}</p>);

  return (
    <div className="max-w-2xl space-y-5">
      <PageHeader title="Account settings" description={`${profile?.email ?? ''} · ${profile?.role?.name ?? 'No role'}`} />
      <Card>
        <CardHeader><CardTitle>Profile</CardTitle></CardHeader>
        <CardContent><form onSubmit={saveProfile} className="space-y-4" noValidate>
          <Field label="Full name" htmlFor="name"><Input id="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          {note('profile')}<Button type="submit" loading={busy === 'profile'}>Save profile</Button>
        </form></CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Change password</CardTitle></CardHeader>
        <CardContent><form onSubmit={changePassword} className="space-y-4" noValidate>
          <Field label="New password" htmlFor="pw" hint="At least 10 characters with upper case, lower case and a number."><Input id="pw" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="Confirm new password" htmlFor="pw2"><Input id="pw2" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          {note('password')}<Button type="submit" loading={busy === 'password'}>Update password</Button>
        </form></CardContent>
      </Card>
    </div>
  );
}
