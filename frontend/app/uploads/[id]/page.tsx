'use client';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, AudioLines, Captions, Clapperboard, Disc3, Download, ExternalLink, FilePlus, FileVideo, FileX2, Film, Magnet, Merge, Package, RefreshCw, RotateCcw, Search, Square, Trash2, Upload as UploadIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { HeldNotice } from '@/components/held-notice';
import { DeleteInputsDialog } from '@/components/merge-delete-inputs-dialog';
import { DownloadButton } from '@/components/file-download';
import { ReleaseCard } from '@/components/release-card';
import { StatusBadge } from '@/components/status-badge';
import { StopUploadDialog, canDelete, canHold, canRetry, canStop, useMergeOn, waitsForName } from '@/components/upload-actions';
import { uploadsApi } from '@/lib/api';
import { Dv5Answers, Dv5Problem } from '@/components/publish/dv5-question';
import { JoinInfo } from '@/components/publish/join-info';
import { joinStep, joinWarnings } from '@/lib/series';
import { addTorrentFile, answerDv5, checkTorrent, deleteUpload, holdUpload, joinAgain, notWebDl, removeTorrent, retryUpload, uploadPaused } from '@/lib/actions';
import {
  aspectLabel,
  audioCodecLabel,
  channelsLabel,
  isItalian,
  resolutionLabel,
  ripOfUpload,
  subtitleCodecLabel,
  uploadMedia,
  videoCodecLabel,
  type ContainerInfo,
  type Track,
  type VideoTrack,
} from '@/lib/media';
import { destinationName, missingInfo, uploadName } from '@/lib/release';
import { PAIR_STATUS } from '@/lib/merge';
import { tmdbUrl } from '@/lib/rips';
import { useAppStore, type MergePair, type TorrentStatus, type Upload } from '@/lib/store';
import { basename, cn, errorMessage, formatBitrate, formatBytes, formatDate, formatDuration, formatSpeed } from '@/lib/utils';
import { t, tn, tr } from '@/lib/i18n';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <span className="shrink-0 whitespace-nowrap text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right tabular">{children}</span>
    </div>
  );
}

/** Default / forced / SDH, as small badges after the language */
function TrackFlags({ track }: { track: Track }) {
  return (
    <>
      {track.default && <Badge variant="outline">{t('Default')}</Badge>}
      {track.forced && <Badge variant="info">{t('Forced')}</Badge>}
      {track.hearingImpaired && <Badge variant="outline">{t('SDH')}</Badge>}
    </>
  );
}

function TrackList({
  title,
  icon: Icon,
  tracks,
  codecLabel,
  details,
}: {
  title: string;
  icon: typeof AudioLines;
  tracks: Track[];
  codecLabel: (tt: Track) => string;
  details: (tt: Track) => (string | null)[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="h-4 w-4 text-muted-foreground" />
          {title}
        </CardTitle>
        <span className="text-xs text-muted-foreground">{tracks.length}</span>
      </CardHeader>
      <CardContent>
        {tracks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('None')}</p>
        ) : (
          <div className="divide-y divide-border/60">
            {tracks.map((tt) => {
              const extra = details(tt).filter(Boolean);
              return (
                <div key={tt.index} className="space-y-1 py-2 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="w-6 text-xs tabular text-muted-foreground">#{tt.index}</span>
                      <span className={cn('font-medium uppercase', isItalian(tt.language) && 'text-success')}>
                        {tt.language}
                      </span>
                      {isItalian(tt.language) && <Badge variant="success">{t('ITA')}</Badge>}
                      <TrackFlags track={tt} />
                    </span>
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">{codecLabel(tt)}</span>
                  </div>
                  {(tt.title || extra.length > 0) && (
                    <div className="flex items-baseline justify-between gap-3 pl-8 text-xs text-muted-foreground">
                      <span className="min-w-0 truncate">{tt.title}</span>
                      <span className="shrink-0 tabular">{extra.join(' · ')}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

const audioDetails = (tt: Track) => [
  channelsLabel(tt),
  tt.bitrate ? formatBitrate(tt.bitrate) : null,
  tt.sampleRate ? `${tt.sampleRate / 1000} kHz` : null,
  tt.bitDepth ? `${tt.bitDepth}-bit` : null,
];

const subtitleDetails = (tt: Track) => [tt.elements ? tn(tt.elements, '{n} line', '{n} lines') : null];

function GeneralCard({ container, size }: { container: ContainerInfo; size: string }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Film className="h-4 w-4 text-muted-foreground" />
          {t('General')}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y divide-border/60">
        <Row label={t('Format')}>{container.format}</Row>
        {container.title && <Row label={t('Title')}>{container.title}</Row>}
        <Row label={t('Duration')}>{container.duration ? formatDuration(container.duration) : '–'}</Row>
        <Row label={t('Size')}>{formatBytes(size)}</Row>
        <Row label={t('Overall bitrate')}>{formatBitrate(container.bitrate)}</Row>
        <Row label={t('Chapters')}>{container.chapters || 'none'}</Row>
      </CardContent>
    </Card>
  );
}

function VideoCard({ tracks }: { tracks: VideoTrack[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Clapperboard className="h-4 w-4 text-muted-foreground" />
          {t('Video')}</CardTitle>
        {tracks.length > 1 ? (
          <span className="text-xs text-muted-foreground">{tracks.length}</span>
        ) : (
          tracks[0]?.hdr && <Badge variant="warning">{tracks[0].hdr}</Badge>
        )}
      </CardHeader>
      <CardContent className="divide-y divide-border/60">
        {tracks.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('None')}</p>
        ) : (
          tracks.map((tt) => (
            <div key={tt.index} className="divide-y divide-border/60">
              {tracks.length > 1 && (
                <div className="flex items-center gap-2 py-2 text-xs text-muted-foreground">
                  <span className="tabular">#{tt.index}</span>
                  {tt.title}
                  {tt.hdr && <Badge variant="warning">{tt.hdr}</Badge>}
                </div>
              )}
              <Row label={t('Codec')}>{videoCodecLabel(tt)}</Row>
              <Row label={t('Resolution')}>
                {tt.width} × {tt.height} <span className="text-muted-foreground">· {resolutionLabel(tt.width, tt.height)}</span>
              </Row>
              <Row label={t('Aspect ratio')}>{aspectLabel(tt) ?? '–'}</Row>
              <Row label={t('Frame rate')}>{tt.frameRate ? `${tt.frameRate} fps` : '–'}</Row>
              <Row label={t('Bit depth')}>{tt.bitDepth ? `${tt.bitDepth}-bit` : '–'}</Row>
              <Row label={t('Dynamic range')}>{tt.hdr ?? 'SDR'}</Row>
              {tt.colorSpace && <Row label={t('Color space')}>{tt.colorSpace}</Row>}
              <Row label={t('Bitrate')}>{formatBitrate(tt.bitrate)}</Row>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

/** A value, or "Missing" in warning color when it could not be found */
function Missing({ value, mono }: { value: string | null; mono?: boolean }) {
  if (!value) return <span className="text-warning">{t('Missing')}</span>;
  return <span className={cn(mono && 'select-all break-all font-mono text-xs')}>{value}</span>;
}

const TORRENT_STATUS: Record<TorrentStatus, { label: string; variant: 'success' | 'warning' | 'destructive' | 'info' | 'secondary' }> = {
  WAITING: { label: t('Removal scheduled'), variant: 'info' },
  REMOVED: { label: t('Removed'), variant: 'success' },
  REVIEW: { label: t('Needs review'), variant: 'warning' },
  NO_MATCH: { label: t('No match'), variant: 'secondary' },
  ERROR: { label: t('Error'), variant: 'destructive' },
};

/** The source torrent card; source: shown on a merged file, for one of its two inputs */
function TorrentCard({ upload, source }: { upload: Upload; source?: string }) {
  const hasClients = useAppStore((s) => s.clients.some((c) => c.enabled));
  const client = useAppStore((s) => s.clients.find((c) => c.id === upload.torrentClientId));
  const clientName = client?.name;
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // Shown while the upload runs too (removal by hand only), for a file held for (or done by) a
  // merge, and when the feature is set up or a .torrent is kept
  const inProgress = upload.status === 'PENDING' || upload.status === 'QUEUED' || upload.status === 'UPLOADING';
  const merging = upload.status === 'HELD' || upload.status === 'MERGED';
  if (
    // The episodes of the series and the WEB-DL films come from a program, not from a torrent (issues #236, #237)
    ((upload.series || upload.web) && !upload.torrentStatus && !upload.torrentFileName) ||
    (upload.status !== 'COMPLETED' && !inProgress && !merging) ||
    (!upload.torrentStatus && !hasClients && !upload.torrentFileName)
  ) {
    return null;
  }

  const status = upload.torrentStatus ? TORRENT_STATUS[upload.torrentStatus] : null;
  const canRemove =
    Boolean(upload.torrentHash) && (upload.torrentStatus === 'REVIEW' || upload.torrentStatus === 'WAITING' || upload.torrentStatus === 'ERROR');
  const canCheck = hasClients && upload.torrentStatus !== 'REMOVED' && upload.torrentStatus !== 'WAITING';
  // Always shown. Removed: its .torrent gives back the tracker (and the hash, if missing).
  // Not found (or the wrong match): its .torrent tells which one it is
  const addFileBlocked = inProgress
    ? t('Once the upload has completed')
    : upload.torrentStatus === 'WAITING'
      ? t('About to be removed: remove it now first, or wait')
      : null;
  const addFileHint =
    addFileBlocked ??
    (upload.torrentStatus === 'REMOVED'
      ? t('The source torrent\'s .torrent (downloaded again from its tracker): kept here, its tracker and hash are read from it')
      : t('Not found? The source torrent\'s .torrent: kept here, its name, hash and tracker are read from it. Still in a client, it is left there to remove by hand'));

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex min-w-0 items-center gap-2">
          <Magnet className="h-4 w-4 shrink-0 text-muted-foreground" />
          {source ? (
            <Link href={`/uploads/${upload.id}`} className="min-w-0 truncate hover:text-primary hover:underline" title={upload.filename}>
              {source}: {upload.filename}
            </Link>
          ) : (
            t('Source torrent')
          )}
        </CardTitle>
        {status ? <Badge variant={status.variant}>{status.label}</Badge> : <Badge variant="secondary">{t('Not checked')}</Badge>}
      </CardHeader>
      <CardContent className="space-y-3">
        {(upload.torrentName || upload.torrentHash) && (
          <div className="divide-y divide-border/60">
            <Row label={t('Torrent')}>
              <span className="font-mono text-xs">{upload.torrentName ?? '–'}</span>
            </Row>
            <Row label={t('Hash')}>
              <Missing value={upload.torrentHash} mono />
            </Row>
            {upload.torrentFileName ? (
              <Row label=".torrent">
                <a
                  href={uploadsApi.torrentFileUrl(upload.id)}
                  download={upload.torrentFileName}
                  className="inline-flex items-center gap-1.5 font-mono text-xs text-primary hover:underline"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" />
                  {upload.torrentFileName}
                </a>
              </Row>
            ) : (
              upload.torrentStatus === 'REMOVED' && (
                <Row label=".torrent">
                  <Missing value={null} />
                </Row>
              )
            )}
            <Row label={t('Tracker')}>
              {upload.torrentStatus === 'REMOVED' ? <Missing value={upload.torrentTracker} /> : (upload.torrentTracker ?? '–')}
            </Row>
            {upload.torrentStatus !== 'REMOVED' && <Row label={t('Client')}>{clientName ?? '–'}</Row>}
            {upload.torrentStatus !== 'REMOVED' && (
              <Row label={t('Name match')}>{upload.torrentScore !== null ? `${upload.torrentScore}%` : '–'}</Row>
            )}
          </div>
        )}
        {upload.torrentMessage && <p className="text-sm text-muted-foreground">{upload.torrentMessage}</p>}
        <div className="flex flex-wrap gap-2">
          {canRemove && (
            <Button size="sm" variant={upload.torrentStatus === 'REVIEW' ? 'default' : 'secondary'} disabled={busy} onClick={() => setConfirmOpen(true)}>
              <Trash2 />
              {t('Remove torrent now')}</Button>
          )}
          {canCheck && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => checkTorrent(upload.id))}>
              <Search />
              {upload.torrentStatus ? t('Check again') : t('Find torrent')}
            </Button>
          )}
          {/* The span keeps the hint on a disabled button, which gets no pointer events */}
          <Tooltip content={addFileHint}>
            <span className="inline-flex" tabIndex={addFileBlocked ? 0 : -1}>
              <Button size="sm" variant="secondary" disabled={busy || Boolean(addFileBlocked)} onClick={() => fileRef.current?.click()}>
                <FilePlus />
                {upload.torrentFileName ? t('Replace .torrent…') : t('Add .torrent…')}
              </Button>
            </span>
          </Tooltip>
          <input
            ref={fileRef}
            type="file"
            accept=".torrent,application/x-bittorrent"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) run(() => addTorrentFile(upload.id, file));
            }}
          />
        </div>
      </CardContent>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Remove this torrent?')}
        description={[
          client?.deleteFiles
            ? t('"{name}" is removed from {client} together with its downloaded files.', { name: upload.torrentName, client: clientName ?? t('the client') })
            : t('"{name}" is removed from {client}. Its downloaded files are kept.', { name: upload.torrentName, client: clientName ?? t('the client') }),
          inProgress && client?.deleteFiles ? t('The upload is still running: if its file is in this download, the upload fails.') : '',
        ]
          .filter(Boolean)
          .join(' ')}
        confirmLabel={t('Remove')}
        onConfirm={() => run(() => removeTorrent(upload.id))}
      />
    </Card>
  );
}

/** A merged file has no source torrent of its own: its sources are the torrents of its two inputs */
function MergeSourcesCard({ pair }: { pair: MergePair }) {
  const inputA = useAppStore((s) => s.uploads.find((u) => u.id === pair.uploadAId));
  const inputB = useAppStore((s) => s.uploads.find((u) => u.id === pair.uploadBId));
  const inputs = [inputA, inputB];
  const missing = inputs.map((u, i) => (u ? null : [pair.uploadAId, pair.uploadBId][i])).filter(Boolean).join(',');

  // Inputs older than the loaded list are fetched on demand
  useEffect(() => {
    if (missing) missing.split(',').forEach((id) => useAppStore.getState().refreshUpload(id));
  }, [missing]);

  return (
    <div className="space-y-2">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <Magnet className="h-4 w-4 text-muted-foreground" />
          {t('Source torrents')}</h2>
        <p className="text-xs text-muted-foreground">
          {t('Merged from two files: each one has its own source torrent and .torrent. The merged file\'s own .torrent is the release one, below, once it is on the tracker.')}</p>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {inputs.map((input, i) => {
          const label = i === 0 ? 'A' : 'B';
          if (input) return <TorrentCard key={input.id} upload={input} source={label} />;
          return (
            <Card key={label}>
              <CardContent className="pt-6 text-sm text-muted-foreground">
                {label}: {(i === 0 ? pair.fileA : pair.fileB).split(/[\\/]/).pop()} {' '}{t('is no longer in the uploads.')}</CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

/** One of the two files of a merged pair, still in the watch folder: Delete file… (issue #144) */
function DeleteMergedFile({ pair, uploadId }: { pair: MergePair; uploadId: string }) {
  const [open, setOpen] = useState(false);
  const mine = pair.status === 'MERGED' ? pair.inputFiles.find((f) => f.uploadId === uploadId) : undefined;
  if (!mine || mine.deletedAt || mine.where !== 'watch') return null;
  return (
    <>
      <Button size="sm" variant="outline" className="h-7" onClick={() => setOpen(true)}>
        <FileX2 />
        {t('Delete file…')}
      </Button>
      {open && <DeleteInputsDialog pair={pair} open={open} onOpenChange={setOpen} initial={uploadId} />}
    </>
  );
}

/** The merge pairs the file is in (or came out of): their report and their Dyadrr logs */
function MergePairsCard({ upload }: { upload: Upload }) {
  const pairs = useAppStore((s) =>
    s.mergePairs.filter((p) => p.uploadAId === upload.id || p.uploadBId === upload.id || p.outputUploadId === upload.id)
  );
  if (pairs.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('Merge')}</CardTitle>
      </CardHeader>
      <CardContent className="divide-y divide-border/60">
        {pairs.map((pair) => {
          const other = pair.uploadAId === upload.id ? pair.fileB : pair.uploadBId === upload.id ? pair.fileA : null;
          const status = PAIR_STATUS[pair.status] ?? PAIR_STATUS.ERROR;
          return (
            <div key={pair.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 truncate">
                {other ? (
                  <>
                    {t('Paired with')}{' '}<span className="font-medium">{basename(other)}</span>
                  </>
                ) : (
                  <>
                    {t('Merged from')}{' '}<span className="font-medium">{basename(pair.fileA)}</span> {' '}{t('and')}{' '}
                    <span className="font-medium">{basename(pair.fileB)}</span>
                  </>
                )}
              </span>
              <span className="flex shrink-0 items-center gap-2">
                <Badge variant={status.tone}>{status.label}</Badge>
                <Link href={`/merge/pairs/${pair.id}/report`} className="text-xs text-primary underline-offset-2 hover:underline">
                  {t('Report')}</Link>
                <Link href={`/merge/pairs/${pair.id}/logs`} className="text-xs text-primary underline-offset-2 hover:underline">
                  {t('Logs')}</Link>
                <DeleteMergedFile pair={pair} uploadId={upload.id} />
              </span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

export default function UploadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const upload = useAppStore((s) => s.uploads.find((u) => u.id === id));
  const transfer = useAppStore((s) => s.transfers[id]);
  const rip = useAppStore((s) => (upload ? ripOfUpload(s.rips, upload) : undefined));
  // The merged file of a pair: its sources are the pair's two inputs
  const mergedFrom = useAppStore((s) => (upload ? s.mergePairs.find((p) => p.outputUploadId === upload.id) : undefined));
  const [loading, setLoading] = useState(!upload);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const mergeOn = useMergeOn();

  // Uploads older than the loaded list are fetched on demand
  useEffect(() => {
    useAppStore
      .getState()
      .refreshUpload(id)
      .finally(() => setLoading(false));
  }, [id]);

  const mediaInfo = upload?.mediaInfo ?? null;
  const media = useMemo(() => uploadMedia({ mediaInfo }), [mediaInfo]);

  // Uploads probed before the video and container details were stored: read
  // the file again, once, while it is still on this machine
  const [probe, setProbe] = useState<{ running: boolean; error: string | null; tried: boolean }>({
    running: false,
    error: null,
    tried: false,
  });
  const needsProbe = Boolean(upload) && upload?.status !== 'PENDING' && !upload?.pack && !media.detailed;
  useEffect(() => {
    if (!needsProbe || probe.tried) return;
    setProbe({ running: true, error: null, tried: true });
    uploadsApi
      .probeMedia(id)
      .then(() => useAppStore.getState().refreshUpload(id))
      .then(() => setProbe((p) => ({ ...p, running: false })))
      .catch((err) => setProbe((p) => ({ ...p, running: false, error: errorMessage(err) })));
  }, [needsProbe, probe.tried, id]);

  // By hand: the file changed (track languages fixed with mkvpropedit, a new rip): read it again
  const readMediaAgain = async () => {
    setProbe({ running: true, error: null, tried: true });
    try {
      await uploadsApi.probeMedia(id);
      await useAppStore.getState().refreshUpload(id);
      setProbe((p) => ({ ...p, running: false }));
      toast.success(t('Media info read again'));
    } catch (err) {
      setProbe((p) => ({ ...p, running: false, error: errorMessage(err) }));
      toast.error(t('Could not read the media info'), { description: errorMessage(err) });
    }
  };

  if (!upload) {
    return (
      <div className="mx-auto max-w-5xl p-4 md:p-6">
        {loading ? (
          <div className="space-y-4">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <EmptyState
            icon={FileVideo}
            title={t('Upload not found')}
            action={
              <Button variant="outline" size="sm" asChild>
                <Link href="/uploads">{t('Back to uploads')}</Link>
              </Button>
            }
          />
        )}
      </div>
    );
  }

  const uploading = upload.status === 'UPLOADING';
  const remaining = Number(upload.size) - Number(upload.progressBytes);
  const eta = transfer?.speed ? remaining / transfer.speed : null;
  const duration =
    upload.startedAt && upload.completedAt
      ? (new Date(upload.completedAt).getTime() - new Date(upload.startedAt).getTime()) / 1000
      : null;
  const missing = missingInfo(upload);
  // The film the tracker command went on with, else the rip's
  const tmdbId = upload.tmdbId ?? upload.web?.tmdbId ?? rip?.tmdbId ?? null;
  const remotePath =
    upload.remotePath ?? (upload.server?.sshPath ? `${upload.server.sshPath.replace(/\/+$/, '')}/${upload.filename}` : null);

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">
      <Link href="/uploads" className="flex h-6 w-fit items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" />
        {t('Uploads')}</Link>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            {upload.pack ? <Package className="h-5 w-5" /> : <FileVideo className="h-5 w-5" />}
          </div>
          <div className="min-w-0 space-y-1.5">
            <h1 className="break-all text-lg font-semibold leading-tight">{uploadName(upload)}</h1>
            {upload.releaseName && upload.releaseName !== upload.filename && (
              <p className="break-all text-xs text-muted-foreground">{t('Uploaded as {filename}', { filename: upload.filename })}</p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={upload.status} />
              {upload.web && <Badge variant="outline">{['WEB-DL', upload.web.service].filter(Boolean).join(' · ')}</Badge>}
              <span className="text-xs text-muted-foreground tabular">
                {upload.pack && `${tn(upload.pack.length, 'Pack of {n} file', 'Pack of {n} files')} · `}
                {formatBytes(upload.size)}
              </span>
              {tmdbId && (
                <Tooltip content={upload.series ? t('The series the tracker command went on with') : upload.tmdbId ? t('The film the tracker command went on with') : upload.web ? t('The film its name says') : t('The film the disc was ripped as')}>
                  <a
                    href={tmdbUrl(tmdbId, upload.series ? 'tv' : 'movie')}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
                  >
                    <ExternalLink className="h-3 w-3" />
                    {t('TMDB')}{' '}<span className="tabular">{tmdbId}</span>
                  </a>
                </Tooltip>
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <DownloadButton upload={upload} />
          {canRetry(upload) && (
            <Button size="sm" onClick={() => retryUpload(upload.id)}>
              <RotateCcw />
              {t('Retry')}</Button>
          )}
          {mergeOn && canHold(upload) && (
            <Tooltip content="Not uploaded until you pair it, upload it as it is or delete it">
              <Button size="sm" variant="outline" onClick={() => holdUpload(upload.id)}>
                <Merge />
                {t('Hold for merge')}</Button>
            </Tooltip>
          )}
          {canStop(upload) && (
            <Button size="sm" variant="outline" onClick={() => setStopOpen(true)}>
              <Square className="fill-current" />
              {t('Stop')}</Button>
          )}
          {canDelete(upload) && (
            <Button size="sm" variant="outline" onClick={() => setConfirmOpen(true)}>
              <Trash2 />
              {t('Remove')}</Button>
          )}
        </div>
      </div>

      {uploading && (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="font-medium tabular">{upload.progress}%</span>
            <span className="text-xs text-muted-foreground tabular">
              {formatBytes(upload.progressBytes)} {' '}{t('of')}{' '}{formatBytes(upload.size)} · {formatSpeed(transfer?.speed ?? 0)} {' '}{t('· ETA')}{' '}
              {formatDuration(eta)}
            </span>
          </div>
          <Progress value={upload.progress} animated className="h-2.5" />
        </Card>
      )}

      {upload.status === 'HELD' && <HeldNotice upload={upload} download={false} onDeleted={() => router.push('/uploads')} />}

      {upload.status === 'PAUSED' && (
        <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm sm:flex-row sm:items-center">
          <p className="min-w-0 flex-1 wrap-break-word text-warning">{upload.holdMessage ? tr(upload.holdMessage) : t('Waits for you')}
            {upload.web?.join?.status === 'JOINING' && <span className="block text-xs">{t('Being joined: {step}', { step: joinStep(upload.web.join) })}</span>}
            <JoinInfo join={upload.web?.join} />
            <Dv5Problem problem={upload.web?.dv5?.problem ?? ''} />
          </p>
          {upload.web?.signs && (
            <Button size="sm" variant="outline" onClick={() => notWebDl(upload.id)}>
              <Disc3 />
              {t('It is a rip')}
            </Button>
          )}
          {upload.web?.toJoin && ['REFUSED', 'FAILED'].includes(upload.web.join?.status ?? '') && (
            <Button size="sm" variant="outline" onClick={() => joinAgain(upload.id)}>
              <RotateCcw />
              {t('Try joining again')}
            </Button>
          )}
          {upload.web?.dv5 ? (
            <Dv5Answers problem={upload.web.dv5.problem} onAnswer={(wait) => answerDv5(upload.id, wait)} />
          ) : (
            <Button size="sm" variant={upload.web?.toJoin || waitsForName(upload) ? 'outline' : 'default'} onClick={() => uploadPaused(upload.id)}>
              <UploadIcon />
              {upload.web?.toJoin ? t('Upload it without DV 8.1') : upload.pack ? t('Upload the pack') : waitsForName(upload) ? t('Upload it to a server instead') : t('Upload it')}
            </Button>
          )}
        </div>
      )}

      {upload.status !== 'PAUSED' && <JoinInfo join={upload.web?.join} />}

      {joinWarnings(upload.web?.join ?? null).map((w) => (
        <div key={w} className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="wrap-break-word">{t('Joined for DV 8.1: {warning}', { warning: w })}</span>
        </div>
      ))}

      {upload.error && (
        <div
          className={cn(
            'flex items-start gap-3 rounded-lg border p-4 text-sm',
            upload.status === 'SKIPPED'
              ? 'border-warning/40 bg-warning/10 text-warning'
              : 'border-destructive/40 bg-destructive/10 text-destructive'
          )}
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="wrap-break-word">{upload.error}</span>
        </div>
      )}

      {missing.length > 0 && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {t('Missing:')}{' '}{missing.join(', ')}.
            {(upload.serverId || upload.localClientId) && t(' The tracker card can look for them on the server again.')}
          </span>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t('Transfer')}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border/60">
            <Row label={t('Server')}>{destinationName(upload) ?? '–'}</Row>
            <Row label={t('Remote path')}>
              {upload.remoteFound === false ? (
                <span className="text-warning">{t('Not found on the server')}</span>
              ) : (
                <span className="font-mono text-xs">{remotePath ?? '–'}</span>
              )}
            </Row>
            <Row label={t('Attempts')}>{upload.status === 'COMPLETED' ? upload.currentRetryCount + 1 : upload.currentRetryCount}</Row>
            <Row label={t('Duration')}>{duration !== null ? formatDuration(duration) : '–'}</Row>
            <Row label={t('Average speed')}>
              {duration ? formatSpeed(Number(upload.size) / duration) : '–'}
            </Row>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('File')}</CardTitle>
          </CardHeader>
          <CardContent className="divide-y divide-border/60">
            <Row label={t('Local path')}>
              <span className="font-mono text-xs">{upload.pack ? upload.filepath.replace(/[\\/][^\\/]*$/, '') : upload.filepath}</span>
            </Row>
            <Row label={t('Detected')}>{formatDate(upload.createdAt)}</Row>
            <Row label={t('Started')}>{formatDate(upload.startedAt)}</Row>
            <Row label={t('Completed')}>{formatDate(upload.completedAt)}</Row>
            <Row label={t('Italian')}>
              {upload.hasItalianAudio || upload.hasItalianSubtitles
                ? [upload.hasItalianAudio && t('audio'), upload.hasItalianSubtitles && t('subtitles')].filter(Boolean).join(' + ')
                : 'none'}
            </Row>
          </CardContent>
        </Card>
      </div>

      {upload.pack && (
        <Card>
          <CardHeader>
            <CardTitle>{t('Files of the pack')}</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="divide-y divide-border/60 text-sm">
              {upload.pack.map((f) => (
                <li key={f.code} className="flex items-baseline gap-3 py-1.5 first:pt-0 last:pb-0">
                  <span className="shrink-0 font-medium tabular">{f.code}</span>
                  <span className="min-w-0 flex-1 break-all font-mono text-xs text-muted-foreground">{f.name}</span>
                  {!f.italian && upload.mediaInfo && <span className="shrink-0 text-xs text-warning">{t('no Italian')}</span>}
                  <span className="shrink-0 text-xs text-muted-foreground tabular">{formatBytes(f.size)}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {mergedFrom ? <MergeSourcesCard pair={mergedFrom} /> : <TorrentCard upload={upload} />}

      <MergePairsCard upload={upload} />

      <ReleaseCard upload={upload} />

      {upload.status !== 'PENDING' && (
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium">{upload.pack ? t('Media info of {code}', { code: upload.pack[0].code }) : t('Media info')}</h2>
          {!upload.pack && <Tooltip content="Read the file's tracks again (after fixing their languages with mkvpropedit, say)">
            <Button variant="outline" size="sm" onClick={readMediaAgain} disabled={probe.running}>
              <RefreshCw className={cn(probe.running && 'animate-spin')} />
              {t('Read again')}</Button>
          </Tooltip>}
        </div>
      )}

      {media.detailed && media.container ? (
        <div className="grid gap-4 md:grid-cols-2">
          <GeneralCard container={media.container} size={upload.pack ? String(upload.pack[0].size) : upload.size} />
          <VideoCard tracks={media.video} />
        </div>
      ) : probe.running ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : (
        media.parsed &&
        probe.error && <p className="text-sm text-muted-foreground">{t('Video details not available. {error}.', { error: probe.error })}</p>
      )}

      {media.parsed ? (
        <div className="grid gap-4 md:grid-cols-2">
          <TrackList
            title={t('Audio tracks')}
            icon={AudioLines}
            tracks={media.audio}
            codecLabel={audioCodecLabel}
            details={audioDetails}
          />
          <TrackList
            title={t('Subtitles')}
            icon={Captions}
            tracks={media.subs}
            codecLabel={(tt) => subtitleCodecLabel(tt.codec)}
            details={subtitleDetails}
          />
        </div>
      ) : (
        !probe.running && <p className="text-sm text-muted-foreground">{t('Media info not available.')}</p>
      )}

      <StopUploadDialog upload={upload} open={stopOpen} onOpenChange={setStopOpen} />

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Remove from history?')}
        description={t('The upload is removed from the list. The file itself (local and remote) is not touched.')}
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          if (await deleteUpload(upload.id)) router.push('/uploads');
        }}
      />
    </div>
  );
}
