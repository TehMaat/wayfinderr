'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CircleCheck,
  KeyRound,
  KeySquare,
  Link2,
  Link2Off,
  Loader2,
  MonitorX,
  MoreHorizontal,
  Plus,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserRound,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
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
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { AdminOnly } from '@/components/admin-only';
import { checkSession, usersApi } from '@/lib/api';
import { MIN_PASSWORD_LENGTH, useAuthStore, type AuthUser } from '@/lib/auth';
import { errorMessage, formatDate, timeAgo } from '@/lib/utils';
import { t } from '@/lib/i18n';

function FormError({ error }: { error: string | null }) {
  if (!error) return null;
  return <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>;
}

/** A new user (name, first password, admin or not), or a new password for one. */
function UserDialog({
  open,
  onOpenChange,
  user,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  user?: AuthUser; // set: a new password for this user
  onDone: () => void;
}) {
  const [form, setForm] = useState({ username: '', password: '', admin: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm({ username: '', password: '', admin: false });
      setError(null);
    }
  }, [open]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (user) {
        await usersApi.resetPassword(user.id, form.password);
        toast.success(t('New password set for {username}', { username: user.username }), {
          description: t('Give it to them: they choose their own at the next login.'),
        });
      } else {
        await usersApi.create({ username: form.username.trim(), password: form.password, role: form.admin ? 'ADMIN' : 'USER' });
        toast.success(t('User {username} created', { username: form.username.trim() }), {
          description: t('Give them the password: they choose their own at the first login.'),
        });
      }
      onDone();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, user ? t('Could not set the password') : t('Could not create the user')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{user ? t('New password for {username}', { username: user.username }) : t('Add user')}</DialogTitle>
          <DialogDescription>
            {user
              ? t('Their sessions end at once, and they choose a password of their own at the next login. Their API key keeps working.')
              : t('The user signs in with this password, then chooses one of their own. Everyone sees everything: an administrator also manages users and access.')}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <FormError error={error} />
          {!user && (
            <div className="space-y-1.5">
              <Label htmlFor="user-username">{t('Username')}</Label>
              <Input
                id="user-username"
                value={form.username}
                onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                autoComplete="off"
                autoFocus
                required
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="user-password">{user ? t('New password') : t('First password')}</Label>
            <Input
              id="user-password"
              type="text"
              value={form.password}
              onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              autoComplete="off"
              spellCheck={false}
              className="font-mono"
              minLength={MIN_PASSWORD_LENGTH}
              autoFocus={!!user}
              required
            />
            <p className="text-[11px] text-muted-foreground">{t('At least {MIN_PASSWORD_LENGTH} characters', { MIN_PASSWORD_LENGTH })}</p>
          </div>
          {!user && (
            <label className="flex cursor-pointer items-start gap-2.5 text-sm">
              <Checkbox checked={form.admin} onChange={(e) => setForm((f) => ({ ...f, admin: e.target.checked }))} className="mt-0.5" />
              <span>
                {t('Administrator')}
                <span className="block text-xs text-muted-foreground">{t('Also manages the users and the access settings')}</span>
              </span>
            </label>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}</Button>
            <Button type="submit" disabled={busy || (!user && !form.username.trim()) || form.password.length < MIN_PASSWORD_LENGTH}>
              {busy && <Loader2 className="animate-spin" />}
              {user ? t('Set password') : t('Add user')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type Confirm = { title: string; description: string; label: string; destructive: boolean; run: () => Promise<unknown> } | null;

function UserRow({
  user,
  self,
  onPassword,
  onConfirm,
  onChanged,
}: {
  user: AuthUser;
  self: boolean;
  onPassword: () => void;
  onConfirm: (confirm: Confirm) => void;
  onChanged: () => void;
}) {
  const act = (run: () => Promise<unknown>, done: string) => async () => {
    try {
      await run();
      toast.success(done);
      onChanged();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };
  const admin = user.role === 'ADMIN';
  const providerName = useAuthStore((s) => s.oidc?.providerName) ?? 'OIDC';

  return (
    <tr className="border-t align-middle [&>td]:px-4 [&>td]:py-3">
      <td>
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
            <UserRound className="h-4 w-4" />
          </div>
          <span className="truncate font-medium">{user.username}</span>
          {self && <Badge variant="secondary">{t('you')}</Badge>}
        </div>
      </td>
      <td>{admin ? <Badge variant="info">{t('Administrator')}</Badge> : <span className="text-muted-foreground">{t('User')}</span>}</td>
      <td>
        {user.disabled ? (
          <Badge variant="destructive">{t('Disabled')}</Badge>
        ) : user.mustChangePassword ? (
          <Badge variant="warning">{t('New password to choose')}</Badge>
        ) : (
          <Badge variant="success">{t('Enabled')}</Badge>
        )}
      </td>
      <td className="max-w-[14rem]">
        {user.oidc ? (
          <span
            className="flex min-w-0 items-center gap-1.5"
            title={user.oidc.linkedAt ? t('Linked {date}', { date: formatDate(user.oidc.linkedAt) }) : undefined}
          >
            <Link2 className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate">{user.oidc.name}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className="whitespace-nowrap text-muted-foreground" title={user.lastLoginAt ? formatDate(user.lastLoginAt) : undefined}>
        {user.lastLoginAt ? timeAgo(user.lastLoginAt) : t('never')}
      </td>
      <td className="whitespace-nowrap text-muted-foreground">{formatDate(user.createdAt)}</td>
      <td className="text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('User actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onPassword}>
              <KeyRound />
              {t('New password…')}</DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                onConfirm({
                  title: t('Sign {username} out everywhere?', { username: user.username }),
                  description: t('Every device signed in as {username} will have to sign in again. Their API key keeps working.', {
                    username: user.username,
                  }),
                  label: t('Sign out everywhere'),
                  destructive: false,
                  run: act(() => usersApi.signOut(user.id), t('{username} signed out everywhere', { username: user.username })),
                })
              }
            >
              <MonitorX />
              {t('Sign out everywhere…')}</DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                onConfirm({
                  title: t('New API key for {username}?', { username: user.username }),
                  description: t('Their current key stops working at once; they see the new one in their account menu.'),
                  label: t('Regenerate'),
                  destructive: false,
                  run: act(() => usersApi.regenerateApiKey(user.id), t('API key of {username} regenerated', { username: user.username })),
                })
              }
            >
              <KeySquare />
              {t('New API key…')}</DropdownMenuItem>
            {user.oidc && (
              <DropdownMenuItem
                onSelect={() =>
                  onConfirm({
                    title: t('Unlink {username} from {providerName}?', { username: user.username, providerName }),
                    description: t('{username} signs in only with the password until they link the account again. Sessions already open stay open.', {
                      username: user.username,
                    }),
                    label: t('Unlink'),
                    destructive: false,
                    run: act(async () => {
                      await usersApi.unlinkOidc(user.id);
                      if (self) await checkSession();
                    }, t('{username} unlinked from {providerName}', { username: user.username, providerName })),
                  })
                }
              >
                <Link2Off />
                {t('Unlink from {providerName}…', { providerName })}</DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() =>
                act(
                  () => usersApi.update(user.id, { role: admin ? 'USER' : 'ADMIN' }),
                  admin ? t('{username} is no longer an administrator', { username: user.username }) : t('{username} is an administrator', { username: user.username })
                )()
              }
            >
              {admin ? <ShieldOff /> : <ShieldCheck />}
              {admin ? t('Remove administrator') : t('Make administrator')}
            </DropdownMenuItem>
            {!self &&
              (user.disabled ? (
                <DropdownMenuItem
                  onSelect={() => act(() => usersApi.update(user.id, { disabled: false }), t('{username} enabled', { username: user.username }))()}
                >
                  <CircleCheck />
                  {t('Enable')}</DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  onSelect={() =>
                    onConfirm({
                      title: t('Disable {username}?', { username: user.username }),
                      description: t('They are signed out at once and can no longer sign in, nor use their API key, until enabled again.'),
                      label: t('Disable'),
                      destructive: true,
                      run: act(() => usersApi.update(user.id, { disabled: true }), t('{username} disabled', { username: user.username })),
                    })
                  }
                >
                  <Ban />
                  {t('Disable…')}</DropdownMenuItem>
              ))}
            {!self && (
              <DropdownMenuItem
                destructive
                onSelect={() =>
                  onConfirm({
                    title: t('Delete {username}?', { username: user.username }),
                    description: t('They are signed out at once and their API key stops working. What they did in Wayfinderr stays.'),
                    label: t('Delete'),
                    destructive: true,
                    run: act(() => usersApi.remove(user.id), t('{username} deleted', { username: user.username })),
                  })
                }
              >
                <Trash2 />
                {t('Delete…')}</DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  );
}

function UsersList() {
  const me = useAuthStore((s) => s.user);
  const [users, setUsers] = useState<AuthUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [passwordFor, setPasswordFor] = useState<AuthUser | undefined>(undefined);
  const [confirm, setConfirm] = useState<Confirm>(null);

  const load = useCallback(() => {
    usersApi
      .list()
      .then(({ data }) => {
        setUsers(data);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err, t('Could not load the users'))));
  }, []);

  useEffect(() => load(), [load]);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
      <PageHeader
        title={t('Users')}
        description={t('Everyone sees and does everything in Wayfinderr; administrators also manage the users and the access settings. Each user has their own password, sessions and API key.')}
        actions={
          <Button onClick={() => setAdding(true)}>
            <Plus />
            {t('Add user')}</Button>
        }
      />

      {error ? (
        <Card className="p-4 text-sm text-destructive">{error}</Card>
      ) : users === null ? (
        <Skeleton className="h-40" />
      ) : users.length === 0 ? (
        <Card>
          <EmptyState icon={Users} title={t('No users')} />
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground [&>th]:h-9 [&>th]:px-4 [&>th]:font-medium">
                <th>{t('Username')}</th>
                <th>{t('Role')}</th>
                <th>{t('State')}</th>
                <th>{t('Linked account')}</th>
                <th>{t('Last login')}</th>
                <th>{t('Created')}</th>
                <th className="w-12" />
              </tr>
            </thead>
            <tbody>
              {users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  self={user.id === me?.id}
                  onPassword={() => setPasswordFor(user)}
                  onConfirm={setConfirm}
                  onChanged={load}
                />
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">
        {t('Locked out? From the command line of the backend:')}{' '}
        <code className="font-mono">docker compose exec wayfinderr-backend node dist/cli.js</code>{' '}
        {t('lists the commands to reset a password, enable a user or make one an administrator.')}
      </p>

      <UserDialog open={adding} onOpenChange={setAdding} onDone={load} />
      <UserDialog open={!!passwordFor} onOpenChange={(open) => !open && setPasswordFor(undefined)} user={passwordFor} onDone={load} />
      <ConfirmDialog
        open={!!confirm}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={confirm?.title ?? ''}
        description={confirm?.description ?? ''}
        confirmLabel={confirm?.label}
        destructive={confirm?.destructive ?? true}
        onConfirm={() => confirm?.run() ?? Promise.resolve()}
      />
    </div>
  );
}

export default function UsersPage() {
  return (
    <AdminOnly>
      <UsersList />
    </AdminOnly>
  );
}
