'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CloudDownload, Loader2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { uploadsApi } from '@/lib/api';
import { useAppStore, type TwinFetch, type TwinPlan, type Upload } from '@/lib/store';
import { errorMessage, formatBytes } from '@/lib/utils';
import { t, tr } from '@/lib/i18n';

const baseName = (p: string | null) => (p ? p.replace(/\\/g, '/').split('/').pop() || p : '…');

/** A copy in line or running: not ended */
export const fetching = (fetch: TwinFetch | null | undefined) =>
  Boolean(fetch && (fetch.status === 'QUEUED' || fetch.status === 'WAITING' || fetch.status === 'COPYING'));

const STATUS_LABELS: Record<TwinFetch['status'], string> = {
  QUEUED: t('In line'),
  WAITING: t('Waiting for the rips to end'),
  COPYING: t('Copying'),
  DONE: t('Fetched'),
  FAILED: t('Copy failed'),
  CANCELLED: t('Stopped'),
};

/**
 * The copy of the twin from another machine while it runs (issue #85): how far it is, and a
 * button to stop it (what it wrote is deleted).
 */
export function TwinFetchProgress({ upload }: { upload: Upload }) {
  const fetch = upload.twinFetch;
  const [busy, setBusy] = useState(false);
  if (!fetch || !fetching(fetch)) return null;
  const total = Number(fetch.total);
  const pct = total > 0 ? (Number(fetch.bytes) * 100) / total : 0;
  const stop = async () => {
    setBusy(true);
    try {
      const { data } = await uploadsApi.cancelTwinFetch(upload.id);
      useAppStore.getState().setTwinFetch(data);
    } catch (err) {
      toast.error(t('Could not stop the copy'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-1.5 pt-1">
      <div className="flex items-center gap-2 text-xs">
        <span className="text-foreground">
          {t('Fetching the twin from {client}', { client: upload.holdTwin?.clientName ?? '…' })}
        </span>
        <span className="tabular text-muted-foreground">
          {STATUS_LABELS[fetch.status]} · {formatBytes(fetch.bytes, 1)} / {formatBytes(fetch.total, 1)}
        </span>
        <Button variant="ghost" size="sm" className="ml-auto h-6 px-2" onClick={stop} disabled={busy}>
          <X />
          {t('Stop')}
        </Button>
      </div>
      <Progress value={pct} animated={fetch.status === 'COPYING'} />
    </div>
  );
}

/**
 * "Fetch twin…": the twin of a held file in a search-only client of another machine (issue
 * #85), copied over SSH into the watch folder. Shown while the twin has not been fetched.
 */
export function FetchTwinButton({ upload }: { upload: Upload }) {
  const [open, setOpen] = useState(false);
  const twin = upload.holdTwin;
  if (!twin || twin.fetchedPath || fetching(upload.twinFetch)) return null;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CloudDownload />
        {t('Fetch twin…')}
      </Button>
      {open && <FetchTwinDialog upload={upload} onClose={() => setOpen(false)} />}
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 wrap-break-word">{children}</span>
    </div>
  );
}

export function FetchTwinDialog({ upload, onClose }: { upload: Upload; onClose: () => void }) {
  const [plan, setPlan] = useState<TwinPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    uploadsApi
      .twin(upload.id)
      .then(({ data }) => live && setPlan(data))
      .catch((err) => live && setError(errorMessage(err)));
    // The twin was looked at again: the held file's message too
    useAppStore.getState().refreshUpload(upload.id).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [upload.id]);

  const twin = plan?.twin;
  const enough = !plan || plan.freeBytes === null || plan.needBytes === null || BigInt(plan.freeBytes) >= BigInt(plan.needBytes);
  const resume = plan ? Number(plan.partBytes) > 0 : false;
  const blocked = !twin
    ? null
    : !twin.fetchable
      ? t('It cannot be fetched: {reason}', { reason: tr(twin.reason ?? '') })
      : plan?.exists
        ? t('A file with this name is in the watch folder already.')
        : !enough
          ? t('Not enough space in the watch folder.')
          : null;

  const start = async () => {
    setBusy(true);
    try {
      const { data } = await uploadsApi.fetchTwin(upload.id);
      useAppStore.getState().setTwinFetch(data);
      toast.success(t('Fetching the twin'), { description: baseName(twin?.filename ?? null) });
      onClose();
    } catch (err) {
      toast.error(t('Could not fetch the twin'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Fetch twin')}</DialogTitle>
          <DialogDescription>
            {t('The twin of this file seeds on another machine: it is copied over SSH into the watch folder, where it is held as the twin of this file, to pair them.')}
          </DialogDescription>
        </DialogHeader>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : !plan || !twin ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('Looking at the twin on its machine…')}
          </p>
        ) : (
          <div className="space-y-3 text-sm">
            <div className="space-y-1.5 rounded-md border bg-muted/40 px-3 py-2">
              <Row label={t('File')}>
                <span className="font-medium">{baseName(twin.filename ?? twin.torrent)}</span>
                {twin.hasItalianAudio !== null && (
                  <Badge variant={twin.hasItalianAudio ? 'success' : 'info'} className="ml-2">
                    {twin.hasItalianAudio ? t('Italian audio') : t('No Italian audio')}
                  </Badge>
                )}
              </Row>
              <Row label={t('Seeding in')}>
                {twin.clientName} · <span className="text-muted-foreground">{twin.torrent}</span>
              </Row>
              {twin.path && (
                <Row label={t('On that machine')}>
                  <span className="font-mono text-xs">{twin.path}</span>
                </Row>
              )}
              {plan.target && (
                <Row label={t('Copied to')}>
                  <span className="font-mono text-xs">{plan.target}</span>
                </Row>
              )}
              {twin.size && <Row label={t('Size')}>{formatBytes(twin.size, 1)}</Row>}
              {plan.freeBytes !== null && plan.needBytes !== null && (
                <Row label={t('Watch folder')}>
                  <span className={enough ? undefined : 'text-destructive'}>
                    {t('{free} free, {need} needed', { free: formatBytes(plan.freeBytes, 1), need: formatBytes(plan.needBytes, 1) })}
                  </span>
                </Row>
              )}
            </div>
            {resume && (
              <p className="text-xs text-muted-foreground">
                {t('An earlier copy stopped at {done}: it goes on from there.', { done: formatBytes(plan.partBytes, 1) })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t('The file on the other machine is only read: never moved, renamed or deleted, and its torrent keeps seeding. After the merge the copy is deleted, or kept, like the other inputs (merge settings).')}
            </p>
            {plan.state?.status === 'FAILED' && plan.state.message && (
              <p className="text-xs text-warning">{t('The last copy failed: {reason}', { reason: tr(plan.state.message) })}</p>
            )}
            {blocked && <p className="text-sm text-warning">{blocked}</p>}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={start} disabled={!plan || Boolean(blocked) || busy}>
            <CloudDownload />
            {resume ? t('Resume the copy') : t('Fetch')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
