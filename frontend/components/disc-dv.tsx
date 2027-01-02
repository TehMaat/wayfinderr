'use client';

// The Dolby Vision of a WEB-DL into the UHD in HDR10 of a disc (issue #272): the two files chosen on
// the Merge page, and how their join goes.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Combine, Loader2, RefreshCw, Square, Trash2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { HeldActions } from '@/components/held-notice';
import { JoinInfo } from '@/components/publish/join-info';
import { STATUS_META } from '@/components/status-badge';
import { mergeApi } from '@/lib/api';
import { joinReason, joinStep, joinWarnings } from '@/lib/series';
import { useAppStore, type DvCandidate, type DvCandidates, type DvFile, type DvPair } from '@/lib/store';
import { cn, errorMessage, formatBytes } from '@/lib/utils';
import { t, tr } from '@/lib/i18n';

function FileLine({ role, file }: { role: string; file: DvFile }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-sm">
      <Badge variant="secondary" className="shrink-0">
        {role}
      </Badge>
      {file.status ? (
        <Link href={`/uploads/${file.uploadId}`} className="min-w-0 truncate hover:underline" title={file.filename}>
          {file.filename}
        </Link>
      ) : (
        <span className="min-w-0 truncate text-muted-foreground" title={file.filename}>
          {file.filename}
        </span>
      )}
    </div>
  );
}

/** Two files being joined, refused, or joined. */
export function DiscDvCard({ pair }: { pair: DvPair }) {
  const [busy, setBusy] = useState(false);
  const output = useAppStore((s) => s.uploads.find((u) => u.id === pair.output?.id));
  const { join } = pair;
  const joining = join.status === 'JOINING';
  const joined = join.status === 'JOINED';

  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await what();
      await useAppStore.getState().loadDvPairs();
    } catch (err) {
      toast.error(t('Not done'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className="flex items-center gap-2 font-semibold">
            <Combine className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 truncate">{pair.title}</span>
          </h3>
          <FileLine role={t('Video and tracks')} file={pair.base} />
          <FileLine role={t('Dolby Vision')} file={pair.dv} />
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {joining && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => mergeApi.stopDvPair(pair.id))}>
              <Square />
              {t('Stop')}
            </Button>
          )}
          {!joining && !joined && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => mergeApi.retryDvPair(pair.id))}>
              <RefreshCw />
              {t('Try joining again')}
            </Button>
          )}
          {!joining && !pair.output && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => mergeApi.removeDvPair(pair.id))}>
              <Trash2 />
              {t('Remove')}
            </Button>
          )}
        </div>
      </div>

      {joining && (
        <div className="space-y-1.5">
          <Progress value={join.progress ?? 0} animated />
          <p className="text-sm text-muted-foreground">{t('Being joined: {step}', { step: joinStep(join) })}</p>
        </div>
      )}
      {!joining && !joined && (
        <p className="flex items-start gap-1.5 text-sm text-warning">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {join.status === 'STOPPED' ? t('Stopped by hand: the two files are as they were.') : t('Not joined: {why}. The two files are as they were.', { why: joinReason(join) })}
        </p>
      )}
      {pair.output && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex min-w-0 items-center gap-1.5 text-sm">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
            <Link href={`/uploads/${pair.output.id}`} className="min-w-0 truncate hover:underline" title={pair.output.filename}>
              {pair.output.filename}
            </Link>
            <span className="shrink-0 text-xs text-muted-foreground">{STATUS_META[pair.output.status]?.label}</span>
          </p>
          {output?.status === 'HELD' && <HeldActions upload={output} />}
        </div>
      )}
      {joinWarnings(join).map((w) => (
        <p key={w} className="flex items-start gap-1.5 text-sm text-warning">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t('Joined for DV 8.1: {warning}', { warning: w })}
        </p>
      ))}
      <JoinInfo join={join} />
    </Card>
  );
}

function Choice({ title, files, empty, value, onChange }: { title: string; files: DvCandidate[]; empty: string; value: string | null; onChange: (id: string) => void }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{title}</p>
      <div className="max-h-48 space-y-1 overflow-y-auto scrollbar-thin">
        {files.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={f.id === value}
            onClick={() => onChange(f.id)}
            className={cn(
              'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors',
              f.id === value ? 'border-primary bg-primary/10' : 'hover:bg-accent'
            )}
          >
            <span className="min-w-0 flex-1 truncate" title={f.filename}>
              {f.filename}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(Number(f.size), 1)}</span>
            <Badge variant="secondary" className="shrink-0">
              {f.hdr}
            </Badge>
            <Badge variant={f.hasItalianAudio ? 'success' : 'secondary'} className="shrink-0">
              {f.hasItalianAudio ? 'ITA' : t('no ITA')}
            </Badge>
          </button>
        ))}
        {files.length === 0 && <p className="py-2 text-xs text-muted-foreground">{empty}</p>}
      </div>
    </div>
  );
}

/** Chooses the two files: the UHD in HDR10 that is kept, and the WEB-DL its Dolby Vision is taken from. */
export function DiscDvDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [files, setFiles] = useState<DvCandidates | null>(null);
  const [video, setVideo] = useState<string | null>(null);
  const [dv, setDv] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFiles(null);
    setVideo(null);
    setDv(null);
    mergeApi
      .dvCandidates()
      .then(({ data }) => setFiles(data))
      .catch((err) => {
        toast.error(t('Could not list the files'), { description: errorMessage(err) });
        onOpenChange(false);
      });
  }, [open, onOpenChange]);

  const noItalian = files?.video.some((f) => f.id === video && !f.hasItalianAudio);

  const join = async () => {
    if (!video || !dv) return;
    setBusy(true);
    try {
      await mergeApi.createDvPair(video, dv);
      await useAppStore.getState().loadDvPairs();
      toast.success(t('Sent to Dyadrr'), { description: t('It checks that the two match, then joins them') });
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Could not join the files'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Dolby Vision from a WEB-DL')}</DialogTitle>
          <DialogDescription>
            {t('The UHD in HDR10 of a disc keeps its video and its tracks, and takes the Dolby Vision of a WEB-DL of the same film, without re-encoding. The joined file is a new one; what happens to these two then is in the merge settings (kept, or deleted).')}
          </DialogDescription>
        </DialogHeader>

        {!files ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {files.problem && (
              <p className="flex items-start gap-1.5 text-sm text-warning">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {tr(files.problem)}
              </p>
            )}
            <Choice title={t('The video to keep')} files={files.video} empty={t('No film in HDR10 or HDR10+ here.')} value={video} onChange={setVideo} />
            <Choice title={t('The Dolby Vision to take')} files={files.dv} empty={t('No film in Dolby Vision profile 5 or 8 here.')} value={dv} onChange={setDv} />
            {noItalian && (
              <p className="flex items-start gap-1.5 text-sm text-warning">
                <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {t('This file has no Italian audio: merge it with its Italian twin first, then choose the merged file here.')}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t('It often cannot be done: with other black bars or another edit Dyadrr refuses the two, says why, and both files stay as they are.')}
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={join} disabled={!video || !dv || busy || Boolean(files?.problem)}>
            {busy ? <Loader2 className="animate-spin" /> : <Combine />}
            {t('Join')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
