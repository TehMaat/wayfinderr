'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, KeySquare, Link2, Link2Off, ListChecks, Loader2, LogOut, MonitorX, RefreshCw, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ListoDialog } from '@/components/listo-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input, Label } from '@/components/ui/input';
import { authApi, checkSession } from '@/lib/api';
import { MIN_PASSWORD_LENGTH, useAuthStore } from '@/lib/auth';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

function ChangePasswordDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const username = useAuthStore((s) => s.username);
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      setError(null);
    }
  }, [open]);

  const update = (e: React.ChangeEvent<HTMLInputElement>) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  const mismatch = form.confirm !== '' && form.confirm !== form.newPassword;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.changePassword({ currentPassword: form.currentPassword, newPassword: form.newPassword });
      toast.success(t('Password changed'), { description: t('Other devices have been signed out') });
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, t('Could not change the password')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Change password')}</DialogTitle>
          <DialogDescription>{t('Every other device is signed out; this one stays signed in.')}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {/* Lets password managers update the right account */}
          <input type="text" name="username" value={username ?? ''} autoComplete="username" readOnly hidden />
          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="current-password">{t('Current password')}</Label>
            <Input
              id="current-password"
              name="currentPassword"
              type="password"
              value={form.currentPassword}
              onChange={update}
              autoComplete="current-password"
              autoFocus
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-password">{t('New password')}</Label>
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
            <p className="text-[11px] text-muted-foreground">{t('At least {MIN_PASSWORD_LENGTH} characters', { MIN_PASSWORD_LENGTH })}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-password">{t('Confirm new password')}</Label>
            <Input
              id="confirm-password"
              name="confirm"
              type="password"
              value={form.confirm}
              onChange={update}
              autoComplete="new-password"
              required
            />
            {mismatch && <p className="text-[11px] text-destructive">{t('The passwords do not match')}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}</Button>
            <Button
              type="submit"
              disabled={
                busy ||
                !form.currentPassword ||
                form.newPassword.length < MIN_PASSWORD_LENGTH ||
                form.confirm !== form.newPassword
              }
            >
              {busy && <Loader2 className="animate-spin" />}
              {t('Change password')}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ApiKeyDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);

  useEffect(() => {
    if (!open) return;
    setApiKey(null);
    setError(null);
    setCopied(false);
    authApi
      .getApiKey()
      .then(({ data }) => setApiKey(data.apiKey))
      .catch((err) => setError(errorMessage(err, t('Could not read the API key'))));
  }, [open]);

  const copy = async () => {
    if (!apiKey) return;
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error(t('Could not copy: select the key and copy it by hand'));
    }
  };

  const regenerate = async () => {
    try {
      const { data } = await authApi.regenerateApiKey();
      setApiKey(data.apiKey);
      toast.success(t('New API key'), { description: t('The old one no longer works: update it in your scripts') });
    } catch (err) {
      toast.error(t('Could not regenerate the API key'), { description: errorMessage(err) });
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t('API key')}</DialogTitle>
            <DialogDescription>
              {t('For scripts and other services: sent in the')}{' '}<code className="font-mono">X-Api-Key</code> {' '}{t('header it works like your login on every API. Each user has their own. Keep it secret.')}</DialogDescription>
          </DialogHeader>
          {error ? (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>
          ) : (
            <div className="flex items-center gap-2">
              <Input readOnly value={apiKey ?? ''} placeholder={t('Loading…')} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button type="button" size="icon" variant="outline" disabled={!apiKey} onClick={copy} aria-label={t('Copy the API key')}>
                {copied ? <Check /> : <Copy />}
              </Button>
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={!apiKey} onClick={() => setConfirmRegenerate(true)}>
              <RefreshCw />
              {t('Regenerate')}</Button>
            <Button type="button" onClick={() => onOpenChange(false)}>
              {t('Done')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirmRegenerate}
        onOpenChange={setConfirmRegenerate}
        title={t('Regenerate the API key?')}
        description={t('The current key stops working at once: every script using it must be given the new one.')}
        confirmLabel={t('Regenerate')}
        onConfirm={regenerate}
      />
    </>
  );
}

export function AccountMenu() {
  const username = useAuthStore((s) => s.username);
  const linked = useAuthStore((s) => s.user?.oidc ?? null);
  const oidc = useAuthStore((s) => s.oidc);
  const [changing, setChanging] = useState(false);
  const [showingKey, setShowingKey] = useState(false);
  const listo = useAppStore((s) => Boolean(s.publishStatus?.enabled && s.publishStatus.listo));
  const [showingListo, setShowingListo] = useState(false);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const providerName = oidc?.providerName ?? 'OIDC';

  // The backend takes the browser to the provider and back to /?oidc=linked (issue #185)
  const link = () => {
    window.location.href = authApi.oidcLinkUrl;
  };

  const unlink = async () => {
    try {
      await authApi.unlinkOidc();
      await checkSession();
      toast.success(t('Unlinked from {providerName}', { providerName }));
    } catch (err) {
      toast.error(t('Could not unlink'), { description: errorMessage(err) });
    }
  };

  const logout = async () => {
    try {
      await authApi.logout();
      useAuthStore.getState().signedOut();
    } catch (err) {
      toast.error(t('Could not sign out'), { description: errorMessage(err) });
    }
  };

  const logoutEverywhere = async () => {
    try {
      await authApi.logoutEverywhere();
      useAuthStore.getState().signedOut();
    } catch (err) {
      toast.error(t('Could not sign out everywhere'), { description: errorMessage(err) });
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button className="flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <UserRound className="h-4 w-4 shrink-0" />
            <span className="truncate">{username}</span>
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuItem onSelect={() => setChanging(true)}>
            <KeyRound />
            {t('Change password')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setShowingKey(true)}>
            <KeySquare />
            {t('API key')}</DropdownMenuItem>
          {listo && (
            <DropdownMenuItem onSelect={() => setShowingListo(true)}>
              <ListChecks />
              {t('ListO')}</DropdownMenuItem>
          )}
          {linked ? (
            <DropdownMenuItem onSelect={() => setConfirmUnlink(true)}>
              <Link2Off />
              <span className="flex flex-col">
                {t('Unlink from {providerName}', { providerName })}
                <span className="text-[11px] text-muted-foreground">{linked.name}</span>
              </span>
            </DropdownMenuItem>
          ) : (
            oidc && (
              <DropdownMenuItem onSelect={link}>
                <Link2 />
                {t('Link to {providerName}', { providerName })}</DropdownMenuItem>
            )
          )}
          <DropdownMenuItem onSelect={() => setConfirmEverywhere(true)}>
            <MonitorX />
            {t('Sign out everywhere')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={logout}>
            <LogOut />
            {t('Sign out')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ChangePasswordDialog open={changing} onOpenChange={setChanging} />
      <ApiKeyDialog open={showingKey} onOpenChange={setShowingKey} />
      <ListoDialog open={showingListo} onOpenChange={setShowingListo} />
      <ConfirmDialog
        open={confirmEverywhere}
        onOpenChange={setConfirmEverywhere}
        title={t('Sign out everywhere?')}
        description={t('Every device signed in as you, this one included, will have to sign in again. Other users stay signed in.')}
        confirmLabel={t('Sign out everywhere')}
        onConfirm={logoutEverywhere}
      />
      <ConfirmDialog
        open={confirmUnlink}
        onOpenChange={setConfirmUnlink}
        title={t('Unlink from {providerName}?', { providerName })}
        description={t('You will sign in only with your password until you link it again. Sessions already open stay open.')}
        confirmLabel={t('Unlink')}
        onConfirm={unlink}
      />
    </>
  );
}
