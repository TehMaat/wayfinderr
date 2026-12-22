'use client';

// The signed-in user's own list on ListO (issue #234), from the account menu: their token, how the
// last sending went, and the whole plan sent at once.
import { useEffect, useState } from 'react';
import { CircleCheck, ListPlus, Loader2, Send, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { listoApi, type ListoView } from '@/lib/listo';
import { t, tn, tr } from '@/lib/i18n';
import { errorMessage, timeAgo } from '@/lib/utils';

export function ListoDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [view, setView] = useState<ListoView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState<'connect' | 'test' | 'send' | null>(null);
  const [confirm, setConfirm] = useState<'send' | 'disconnect' | null>(null);
  const sending = view?.sending ?? false;

  useEffect(() => {
    if (!open) return;
    setView(null);
    setError(null);
    setToken('');
    listoApi
      .view()
      .then(({ data }) => setView(data))
      .catch((err) => setError(errorMessage(err, t('ListO could not be read'))));
  }, [open]);

  // While the plan goes, the count of the entries follows it
  useEffect(() => {
    if (!open || !sending) return;
    const timer = setInterval(() => void listoApi.view().then(({ data }) => setView(data), () => undefined), 2000);
    return () => clearInterval(timer);
  }, [open, sending]);

  const run = async (what: 'connect' | 'test' | 'send', call: () => Promise<{ data: ListoView }>, done: (v: ListoView) => string) => {
    setBusy(what);
    setError(null);
    try {
      const { data } = await call();
      setView(data);
      setToken('');
      toast.success(done(data));
    } catch (err) {
      setError(errorMessage(err, t('ListO did not work')));
    } finally {
      setBusy(null);
    }
  };

  const connect = (e: React.FormEvent) => {
    e.preventDefault();
    void run('connect', () => listoApi.connect(token), (v) => t('ListO connected as {name}', { name: v.username }));
  };

  const disconnect = async () => {
    try {
      await listoApi.disconnect();
      toast.success(t('ListO disconnected'));
      setView((await listoApi.view()).data);
    } catch (err) {
      toast.error(t('Could not disconnect ListO'), { description: errorMessage(err) });
    }
  };

  const problem = error ?? (view?.error ? tr(view.error) : null);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('ListO')}</DialogTitle>
            <DialogDescription>
              {t('What you add to the plan, films and series, goes to your list on ListO and follows its status up to the tracker. Each user connects their own list.')}
            </DialogDescription>
          </DialogHeader>
          {problem && <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{problem}</div>}
          {!view ? (
            !error && (
              <div className="flex justify-center py-6">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            )
          ) : (
            <div className="space-y-4">
              {view.connected && (
                <div className="space-y-1 rounded-md border px-3 py-2 text-sm">
                  <p className="flex items-center gap-2">
                    <CircleCheck className="h-4 w-4 shrink-0 text-primary" />
                    <span className="min-w-0 truncate">{t('Connected as {name}', { name: view.username })}</span>
                  </p>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {view.sending && <Loader2 className="h-3 w-3 animate-spin" />}
                    {tn(view.entries, '{n} entry of the plan on your list', '{n} entries of the plan on your list')}
                    {view.sending ? ` · ${t('sending…')}` : view.syncedAt ? ` · ${t('in step {when}', { when: timeAgo(view.syncedAt) })}` : ''}
                  </p>
                </div>
              )}
              <form onSubmit={connect} className="space-y-1.5">
                <Label htmlFor="listo-token">{view.connected ? t('Another token') : t('Token')}</Label>
                <div className="flex gap-2">
                  <Input
                    id="listo-token"
                    type="password"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="listo_…"
                    autoComplete="off"
                  />
                  <Button type="submit" variant={view.connected ? 'outline' : 'default'} disabled={!token.trim() || busy !== null}>
                    {busy === 'connect' && <Loader2 className="animate-spin" />}
                    {t('Connect')}
                  </Button>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {t('Made on ListO, under Token API:')}{' '}
                  <a href={view.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
                    {view.url}
                  </a>
                </p>
              </form>
              {view.connected && (
                <p className="text-xs text-muted-foreground">
                  {t('A film dropped or taken out of the plan stays on ListO as it is: nothing is ever deleted there.')}
                </p>
              )}
            </div>
          )}
          {view?.connected && (
            <DialogFooter className="gap-2">
              <Button type="button" variant="ghost" className="sm:mr-auto" disabled={busy !== null} onClick={() => setConfirm('disconnect')}>
                <Unplug />
                {t('Disconnect')}
              </Button>
              <Button type="button" variant="outline" disabled={busy !== null} onClick={() => run('test', listoApi.test, (v) => t('ListO answers: you are {name}', { name: v.username }))}>
                {busy === 'test' ? <Loader2 className="animate-spin" /> : <Send />}
                {t('Try it')}
              </Button>
              <Button type="button" disabled={busy !== null || view.sending} onClick={() => setConfirm('send')}>
                {busy === 'send' ? <Loader2 className="animate-spin" /> : <ListPlus />}
                {t('Send the whole plan')}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={confirm === 'send'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('Send the whole plan to ListO?')}
        description={
          <>
            {t('Everything you added is sent again, also over what you changed by hand on ListO.')}{' '}
            {(view?.unclaimed ?? 0) > 0 &&
              tn(
                view!.unclaimed,
                '{n} film or series that nobody is known to have added becomes yours and goes to your list.',
                '{n} films and series that nobody is known to have added become yours and go to your list.'
              )}
          </>
        }
        confirmLabel={t('Send')}
        destructive={false}
        onConfirm={() => run('send', listoApi.sendAll, () => t('The plan is on its way to ListO'))}
      />
      <ConfirmDialog
        open={confirm === 'disconnect'}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={t('Disconnect ListO?')}
        description={t('The token is forgotten and nothing more is sent. The entries already on ListO stay there.')}
        confirmLabel={t('Disconnect')}
        onConfirm={disconnect}
      />
    </>
  );
}
