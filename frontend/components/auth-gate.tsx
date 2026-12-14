'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { toast } from 'sonner';
import { Logo } from '@/components/logo';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { authApi, checkSession } from '@/lib/api';
import { MIN_PASSWORD_LENGTH, useAuthStore } from '@/lib/auth';
import { isOidcSuccess, oidcOutcomeMessage, takeOidcOutcome } from '@/lib/oidc';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

function AuthCard({ description, children }: { description: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6 text-card-foreground shadow-2xl">
        <div className="mb-1 flex items-center gap-2.5">
          <Logo className="h-8 w-8" />
          <span className="text-lg font-semibold tracking-tight">{t('wayfinderr')}</span>
        </div>
        <p className="mb-5 text-sm text-muted-foreground">{description}</p>
        {children}
      </div>
    </div>
  );
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p className="text-[11px] text-destructive">{error}</p>
      ) : (
        hint && <p className="text-[11px] text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}

function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      {error}
    </div>
  );
}

/** "Sign in with <provider>" (issue #185): the backend takes the browser to the provider and back. */
function OidcSignIn({ providerName }: { providerName: string }) {
  const [leaving, setLeaving] = useState(false);
  return (
    <>
      <div className="flex items-center gap-3 text-[11px] uppercase tracking-wide text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t('or')}
        <span className="h-px flex-1 bg-border" />
      </div>
      <Button asChild variant="outline" className="w-full">
        <a href={authApi.oidcStartUrl} onClick={() => setLeaving(true)}>
          {leaving ? <Loader2 className="animate-spin" /> : <LogIn />}
          {t('Sign in with {providerName}', { providerName })}
        </a>
      </Button>
    </>
  );
}

function LoginScreen() {
  const sessionEnded = useAuthStore((s) => s.sessionEnded);
  const oidc = useAuthStore((s) => s.oidc);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    // Back from the provider without a session: why
    const { oidcOutcome, setOidcOutcome } = useAuthStore.getState();
    if (!oidcOutcome) return null;
    setOidcOutcome(null);
    return oidcOutcomeMessage(oidcOutcome, oidc?.providerName ?? 'OIDC');
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await authApi.login({ username, password });
      useAuthStore.getState().signedIn(data.user);
    } catch (err) {
      setError(errorMessage(err, t('Login failed')));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard description={sessionEnded ? t('Your session has ended: sign in again.') : t('Sign in to continue.')}>
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <Field id="login-username" label={t('Username')}>
          <Input
            id="login-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            required
          />
        </Field>
        <Field id="login-password" label={t('Password')}>
          <Input
            id="login-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </Field>
        <Button type="submit" className="w-full" disabled={busy || !username || !password}>
          {busy && <Loader2 className="animate-spin" />}
          {t('Sign in')}</Button>
        {oidc && <OidcSignIn providerName={oidc.providerName} />}
      </form>
    </AuthCard>
  );
}

function SetupScreen() {
  const [form, setForm] = useState({ setupCode: '', username: '', password: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (e: React.ChangeEvent<HTMLInputElement>) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  const mismatch = form.confirm !== '' && form.confirm !== form.password;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { data } = await authApi.setup({ setupCode: form.setupCode, username: form.username, password: form.password });
      useAuthStore.getState().signedIn(data.user);
    } catch (err) {
      setError(errorMessage(err, t('Could not create the account')));
      // Created meanwhile (another tab): the login screen
      const code = (err as { response?: { data?: { code?: string } } })?.response?.data?.code;
      if (code === 'auth_already_configured') checkSession();
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthCard description={t('Create the administrator account that protects this Wayfinderr: you add the other users later.')}>
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <Field
          id="setup-code"
          label={t('Setup code')}
          hint={
            <>
              {t('Printed in the backend log:')}{' '}<code className="font-mono">docker compose logs wayfinderr-backend</code>
            </>
          }
        >
          <Input
            id="setup-code"
            name="setupCode"
            value={form.setupCode}
            onChange={update}
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            autoFocus
            required
          />
        </Field>
        <Field id="setup-username" label={t('Username')}>
          <Input id="setup-username" name="username" value={form.username} onChange={update} autoComplete="username" required />
        </Field>
        <Field id="setup-password" label={t('Password')} hint={t('At least {MIN_PASSWORD_LENGTH} characters', { MIN_PASSWORD_LENGTH })}>
          <Input
            id="setup-password"
            name="password"
            type="password"
            value={form.password}
            onChange={update}
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
          />
        </Field>
        <Field id="setup-confirm" label={t('Confirm password')} error={mismatch ? t('The passwords do not match') : undefined}>
          <Input
            id="setup-confirm"
            name="confirm"
            type="password"
            value={form.confirm}
            onChange={update}
            autoComplete="new-password"
            required
          />
        </Field>
        <Button
          type="submit"
          className="w-full"
          disabled={
            busy || !form.setupCode.trim() || !form.username.trim() || form.password.length < MIN_PASSWORD_LENGTH || form.confirm !== form.password
          }
        >
          {busy && <Loader2 className="animate-spin" />}
          {t('Create account')}</Button>
      </form>
    </AuthCard>
  );
}

/** A user created or reset by an admin chooses a password of their own before anything else. */
function NewPasswordScreen() {
  const user = useAuthStore((s) => s.user);
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (e: React.ChangeEvent<HTMLInputElement>) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  const mismatch = form.confirm !== '' && form.confirm !== form.newPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      const { data } = await authApi.status();
      if (data.user) useAuthStore.getState().signedIn(data.user);
      else useAuthStore.getState().signedOut(!data.configured);
    } catch (err) {
      setError(errorMessage(err, t('Could not change the password')));
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await authApi.logout().catch(() => undefined);
    useAuthStore.getState().signedOut();
  };

  return (
    <AuthCard
      description={t('Hello {username}: choose a password of your own to continue. The one you signed in with was given by an administrator.', {
        username: user?.username ?? '',
      })}
    >
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <input type="text" name="username" value={user?.username ?? ''} autoComplete="username" readOnly hidden />
        <Field id="new-current" label={t('Current password')}>
          <Input
            id="new-current"
            name="currentPassword"
            type="password"
            value={form.currentPassword}
            onChange={update}
            autoComplete="current-password"
            autoFocus
            required
          />
        </Field>
        <Field id="new-password" label={t('New password')} hint={t('At least {MIN_PASSWORD_LENGTH} characters', { MIN_PASSWORD_LENGTH })}>
          <Input
            id="new-password"
            name="newPassword"
            type="password"
            value={form.newPassword}
            onChange={update}
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
          />
        </Field>
        <Field id="new-confirm" label={t('Confirm new password')} error={mismatch ? t('The passwords do not match') : undefined}>
          <Input id="new-confirm" name="confirm" type="password" value={form.confirm} onChange={update} autoComplete="new-password" required />
        </Field>
        <Button
          type="submit"
          className="w-full"
          disabled={busy || !form.currentPassword || form.newPassword.length < MIN_PASSWORD_LENGTH || form.confirm !== form.newPassword}
        >
          {busy && <Loader2 className="animate-spin" />}
          {t('Change password')}</Button>
        <Button type="button" variant="ghost" className="w-full" onClick={signOut}>
          {t('Sign out')}</Button>
      </form>
    </AuthCard>
  );
}

function ReadyGate({ children }: { children: React.ReactNode }) {
  const mustChangePassword = useAuthStore((s) => s.user?.mustChangePassword);
  const oidcOutcome = useAuthStore((s) => s.oidcOutcome);

  // Back from the provider signed in (a link, or a sign-in): a toast
  useEffect(() => {
    // From the store, not the render: shown once even if the effect runs twice
    const { oidc, oidcOutcome: outcome, setOidcOutcome } = useAuthStore.getState();
    if (!outcome) return;
    setOidcOutcome(null);
    const message = oidcOutcomeMessage(outcome, oidc?.providerName ?? 'OIDC');
    if (!message) return;
    if (isOidcSuccess(outcome)) toast.success(message);
    else toast.error(message);
  }, [oidcOutcome]);

  if (mustChangePassword) return <NewPasswordScreen />;
  return <>{children}</>;
}

/** Shows the setup or login screen until there is a valid session, then the app. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const status = useAuthStore((s) => s.status);

  const check = useCallback(async () => {
    const store = useAuthStore.getState();
    store.setStatus('loading');
    const outcome = takeOidcOutcome();
    if (outcome) store.setOidcOutcome(outcome);
    try {
      const { data } = await authApi.status();
      store.setOidc(data.oidc ?? null);
      if (data.user) store.signedIn(data.user);
      else store.signedOut(!data.configured);
    } catch {
      store.setStatus('unreachable');
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin" />
      </div>
    );
  }
  if (status === 'unreachable') {
    return (
      <AuthCard description={t('The backend is not reachable right now.')}>
        <Button className="w-full" onClick={check}>
          {t('Retry')}</Button>
      </AuthCard>
    );
  }
  if (status === 'setup') return <SetupScreen />;
  if (status === 'login') return <LoginScreen />;
  return <ReadyGate>{children}</ReadyGate>;
}
