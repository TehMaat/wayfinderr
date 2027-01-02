'use client';

// The Plan page of the publishing module (issue #206), form A: the films the user wants to release,
// as cards like those of the Merge page. For each the best version found with Prowlarr, its .torrent
// files and how they stand: the download on the clients, the rip, the pair in Merge and the upload,
// until the release is on the tracker.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  Circle,
  CircleCheck,
  Combine,
  Disc3,
  Download,
  ExternalLink,
  FileUp,
  Globe,
  ListChecks,
  Loader2,
  Merge,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Send,
  Server,
  Tag,
  Trash2,
  TriangleAlert,
  Undo2,
  Upload as UploadIcon,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/chip';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { SourceRole } from '@/components/source-role';
import { Tooltip } from '@/components/ui/tooltip';
import { VersionDialog } from '@/components/version-dialog';
import { SeriesPlan, useSeries } from '@/components/publish/series-plan';
import { AddFilmDialog, BestBadge, DiscsDialog, SendDialog } from '@/components/publish/plan-dialogs';
import { downloadOf, isOpen, planApi, roleOf, yearOf, type PlanEntry, type PlanResult, type PlanStatus, type PlanTorrent } from '@/lib/plan';
import { type Side } from '@/lib/publish';
import { versionLabel } from '@/lib/release';
import { mergeApi } from '@/lib/api';
import { answerDv5 } from '@/lib/actions';
import { useAppStore } from '@/lib/store';
import { cn, errorMessage, formatBytes, formatDate, formatSpeed, timeAgo } from '@/lib/utils';
import { Dv5Answers, Dv5Problem } from '@/components/publish/dv5-question';
import { JoinInfo } from '@/components/publish/join-info';
import { joinReason, joinStep, joinWarnings } from '@/lib/series';
import { t, tk, tn, tr } from '@/lib/i18n';

type Tab = 'open' | 'better' | 'done' | 'dropped' | 'all';
const TABS: { key: Tab; label: string }[] = [
  { key: 'open', label: tk('To release') },
  { key: 'better', label: tk('Found better') },
  { key: 'done', label: tk('Finished') },
  { key: 'dropped', label: tk('Dropped') },
  { key: 'all', label: tk('All') },
];
const isTab = (v: string | null): v is Tab => TABS.some((x) => x.key === v);

const STATUS: Record<PlanStatus, { label: string; variant: NonNullable<BadgeProps['variant']> }> = {
  todo: { label: tk('To do'), variant: 'outline' },
  doing: { label: tk('In progress'), variant: 'info' },
  downloaded: { label: tk('Downloaded'), variant: 'info' },
  done: { label: tk('Done'), variant: 'success' },
  dropped: { label: tk('Dropped'), variant: 'secondary' },
};

/** Whether one of the two files of a disc that takes the Dolby Vision of a WEB-DL is here (issue #272). */
const discStarted = (e: PlanEntry) => e.discDv && Boolean(e.disc?.base || e.disc?.dv || e.disc?.join);

/** Where its sources stand: sent to a client, or downloaded. */
/** Whether a film went through Wayfinderr: a rip, an upload or a pair of its .torrent files. */
const passedHere = (e: PlanEntry) => e.torrents.some((x) => x.rip || x.upload) || Boolean(e.web) || Boolean(e.merge?.pair || e.merge?.output);
const working = (e: PlanEntry) => e.status === 'downloaded' || (e.status === 'doing' && e.torrents.length > 0) || (e.webDl && Boolean(e.web)) || discStarted(e) || e.torrents.some((x) => x.sentAt);

/** The source of a film in words: "Saga: Harbor Collection". */
function sourceLine(e: PlanEntry) {
  if (!e.sourceTitle) return '';
  const kind: Record<string, string> = { saga: t('Saga'), list: t('Collection'), series: t('Series') };
  return kind[e.source] ? `${kind[e.source]}: ${e.sourceTitle}` : e.sourceTitle;
}

type Step = 'done' | 'active' | 'error' | 'waiting' | 'skipped';
interface Phase {
  label: string;
  state: Step;
  /** 0 to 100, for the active one. */
  progress: number;
  detail: string;
  /** Where it is in Wayfinderr: the rip or the upload (issue #212). */
  href?: string;
}

/** The page of a rip, on its row of the list. */
const ripHref = (id: string) => `/rips?rip=${encodeURIComponent(id)}`;
const uploadHref = (id: string) => `/uploads/${id}`;

const UPLOAD_ACTIVE = ['UPLOADING', 'QUEUED', 'PENDING', 'HELD'];
const RIP_ACTIVE = ['QUEUED', 'UNPACKING', 'SCANNING', 'RIPPING', 'JOINING'];

/** The four steps of a film from one source: downloaded, ripped, uploaded, on the tracker. */
function phasesOf(e: PlanEntry, x: PlanTorrent): Phase[] {
  const d = downloadOf(x);
  const complete = Boolean(d && d.progress >= 1) || e.status === 'downloaded' || Boolean(x.rip) || Boolean(x.upload);
  const download: Phase = complete
    ? { label: t('Downloaded'), state: 'done', progress: 100, detail: [d?.clientName ?? x.sentClientName, x.size > 0 && formatBytes(x.size, 1)].filter(Boolean).join(' · ') }
    : d
      ? {
          label: t('Download · {pct}%', { pct: Math.floor(d.progress * 100) }),
          state: 'active',
          progress: d.progress * 100,
          detail: [d.clientName, d.speed > 0 && formatSpeed(d.speed)].filter(Boolean).join(' · '),
        }
      : { label: t('Download'), state: 'waiting', progress: 0, detail: x.sentAt ? t('sent to {client}, not seen yet', { client: x.sentClientName }) : t('not sent yet') };

  let rip: Phase;
  if (x.rip) {
    const r = x.rip;
    const href = ripHref(r.id);
    rip =
      r.status === 'DONE'
        ? { label: t('Rip'), state: 'done', progress: 100, detail: t('done'), href }
        : r.status === 'FAILED' || r.status === 'NEEDS_ATTENTION'
          ? { label: t('Rip'), state: 'error', progress: 0, detail: tr(r.reason) || (r.status === 'FAILED' ? t('failed') : t('needs a choice')), href }
          : RIP_ACTIVE.includes(r.status)
            ? { label: t('Rip · {pct}%', { pct: r.progress }), state: 'active', progress: r.progress, detail: t('MakeMKV'), href }
            : { label: t('Rip'), state: 'waiting', progress: 0, detail: t('waits for the download'), href };
  } else {
    rip = x.upload
      ? { label: t('Rip'), state: 'skipped', progress: 0, detail: t('not needed') }
      : { label: t('Rip'), state: 'waiting', progress: 0, detail: t('only for discs') };
  }

  if (e.discDv) return [download, rip, ...discPhases(e)];
  return [download, rip, uploadPhase(x.upload), trackerPhase(e)];
}

function uploadPhase(u: PlanTorrent['upload']): Phase {
  if (!u) return { label: t('Upload'), state: 'waiting', progress: 0, detail: t('to the server with more free space') };
  const href = uploadHref(u.id);
  if (u.status === 'COMPLETED' || u.status === 'MERGED') return { label: t('Upload'), state: 'done', progress: 100, detail: u.server ?? '', href };
  if (u.status === 'FAILED') return { label: t('Upload'), state: 'error', progress: 0, detail: t('failed'), href };
  if (UPLOAD_ACTIVE.includes(u.status))
    return { label: u.status === 'UPLOADING' ? t('Upload · {pct}%', { pct: u.progress }) : t('Upload'), state: 'active', progress: u.progress, detail: u.server ?? t('queued'), href };
  return { label: t('Upload'), state: 'waiting', progress: 0, detail: u.status === 'PAUSED' ? t('Waits for you') : u.status.toLowerCase(), href };
}

const trackerPhase = (e: PlanEntry): Phase =>
  e.status === 'done'
    ? { label: t('On the tracker'), state: 'done', progress: 100, detail: t('done') }
    : { label: t('On the tracker'), state: 'waiting', progress: 0, detail: t('then it becomes done by itself') };

/** Waits for its other version or is being joined: nothing to do. */
const joinWaits = ({ join: j, toJoin }: NonNullable<PlanEntry['web']>): boolean => toJoin && (!j || j.status === 'JOINING');

function joinPhase({ join: j, toJoin }: Pick<NonNullable<PlanEntry['web']>, 'join' | 'toJoin'>, wait = t('once both versions are here')): Phase {
  const label = t('DV 8.1');
  // 8.1 already, or sent on without: there is nothing to wait for
  if (!j && !toJoin) return { label, state: 'skipped', progress: 0, detail: t('not needed') };
  if (!j) return { label, state: 'waiting', progress: 0, detail: wait };
  if (j.status === 'JOINED') return { label, state: 'done', progress: 100, detail: t('joined') };
  if (j.status === 'JOINING') return { label, state: 'active', progress: j.progress ?? 0, detail: joinStep(j) };
  return { label, state: 'error', progress: 0, detail: t('not joined') };
}

/** The three steps of a film made from a WEB-DL (issue #237): arrived, uploaded, on the tracker. */
const webPhases = (e: PlanEntry, web: NonNullable<PlanEntry['web']>): Phase[] => [
  { label: t('Arrived'), state: 'done', progress: 100, detail: ['WEB-DL', web.service].filter(Boolean).join(' · ') },
  // Its two versions joined for Dolby Vision 8.1 (issue #238)
  ...(e.dv ? [joinPhase(web)] : []),
  web.toJoin ? { ...uploadPhase(null), href: uploadHref(web.id) } : uploadPhase(web),
  trackerPhase(e),
];

/** The last steps of a disc that takes the Dolby Vision of a WEB-DL (issue #272): joined, uploaded, on the tracker. */
function discPhases(e: PlanEntry): Phase[] {
  const { base, dv, join, output } = e.disc ?? { base: null, dv: null, join: null, output: null };
  const wait = base ? t('waits for the WEB-DL') : dv ? t('waits for the disc') : t('once both files are here');
  return [joinPhase({ join, toJoin: true }, wait), uploadPhase(output), trackerPhase(e)];
}

/** Where the two files of such a film are, while they wait or Dyadrr refused them. */
function DiscDvNote({ e, busy, onRetry }: { e: PlanEntry; busy: boolean; onRetry: (pairId: string) => void }) {
  const d = e.disc;
  if (!d) return null;
  const fell = d.join && d.join.status !== 'JOINING' && d.join.status !== 'JOINED' ? d.join : null;
  const file = (label: string, f: { id: string; filename: string } | null) => (
    <p className="flex min-w-0 items-center gap-1.5">
      {f ? <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" /> : <Circle className="h-3.5 w-3.5 shrink-0" />}
      <span className="shrink-0">{label}:</span>
      {f ? (
        <Link href={uploadHref(f.id)} className="min-w-0 truncate text-foreground hover:underline" title={f.filename}>
          {f.filename}
        </Link>
      ) : (
        <span>{t('not here yet')}</span>
      )}
    </p>
  );
  return (
    <div className="space-y-1.5 text-sm text-muted-foreground">
      {!d.output && d.join?.status !== 'JOINING' && (
        <>
          {file(t('Disc, in HDR10'), d.base)}
          {file(t('WEB-DL, with the Dolby Vision'), d.dv)}
        </>
      )}
      {fell && (
        <div className="flex flex-wrap items-center gap-2 text-warning">
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {fell.status === 'STOPPED' ? t('Stopped by hand: the two files are as they were.') : t('Not joined: {why}. The two files are as they were: another WEB-DL is tried when it arrives.', { why: joinReason(fell) })}
          </span>
          {d.pairId && d.base && d.dv && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onRetry(d.pairId!)}>
              <RefreshCw />
              {t('Try joining again')}
            </Button>
          )}
        </div>
      )}
      <JoinInfo join={d.join} />
      {joinWarnings(d.join).map((w) => (
        <p key={w} className="flex items-start gap-1.5 text-warning">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {t('Joined for DV 8.1: {warning}', { warning: w })}
        </p>
      ))}
    </div>
  );
}

const STEP_BAR: Record<Step, string> = {
  done: 'bg-success',
  active: 'bg-primary',
  error: 'bg-destructive',
  waiting: 'bg-muted',
  skipped: 'bg-muted',
};

function Pipeline({ phases }: { phases: Phase[] }) {
  return (
    <div className={cn('grid gap-3', phases.length === 3 ? 'sm:grid-cols-3' : phases.length === 5 ? 'sm:grid-cols-5' : 'sm:grid-cols-4')}>
      {phases.map((p, i) => (
        <div key={i} className="min-w-0 space-y-1.5">
          <div className="relative h-1 overflow-hidden rounded-full bg-muted">
            <div className={cn('absolute inset-y-0 left-0 rounded-full', STEP_BAR[p.state])} style={{ width: p.state === 'active' ? `${Math.max(p.progress, 4)}%` : p.state === 'waiting' || p.state === 'skipped' ? 0 : '100%' }} />
          </div>
          <p
            className={cn(
              'flex items-center gap-1.5 text-sm',
              p.state === 'active' && 'text-primary',
              p.state === 'error' && 'text-destructive',
              (p.state === 'waiting' || p.state === 'skipped') && 'text-muted-foreground'
            )}
          >
            {p.state === 'done' && <CheckCircle2 className="h-3.5 w-3.5 text-success" />}
            {p.state === 'active' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {p.state === 'error' && <TriangleAlert className="h-3.5 w-3.5" />}
            {p.href ? (
              <Link href={p.href} className="inline-flex items-center gap-1 hover:underline">
                {p.label}
                <ArrowUpRight className="h-3 w-3 opacity-60" />
              </Link>
            ) : (
              p.label
            )}
          </p>
          <p className="truncate text-xs text-muted-foreground" title={p.detail}>
            {p.detail}
          </p>
        </div>
      ))}
    </div>
  );
}

/**
 * Where a film went in Wayfinderr (issue #212): the rip and the upload of each .torrent and the pair
 * in Merge, each a link. Nothing when it did not pass from here.
 */
function WayfinderrLinks({ e, torrents, pair = true }: { e: PlanEntry; torrents: PlanTorrent[]; pair?: boolean }) {
  const links: { href: string; label: string; title: string; icon: React.ReactNode }[] = [];
  const role = (x: PlanTorrent) => (torrents.length > 1 && x.label ? ` (${x.label})` : '');
  for (const x of torrents) {
    if (x.rip) links.push({ href: ripHref(x.rip.id), label: t('Rip') + role(x), title: x.name, icon: <Disc3 className="h-3.5 w-3.5" /> });
    if (x.upload) links.push({ href: uploadHref(x.upload.id), label: t('Upload') + role(x), title: x.upload.filename, icon: <UploadIcon className="h-3.5 w-3.5" /> });
  }
  if (pair && e.web) links.push({ href: uploadHref(e.web.id), label: t('Upload'), title: e.web.filename, icon: <UploadIcon className="h-3.5 w-3.5" /> });
  const m = e.merge;
  if (pair && m?.pair) links.push({ href: `/merge/pairs/${m.pair.id}`, label: t('Merge'), title: t('The pair in Merge'), icon: <Merge className="h-3.5 w-3.5" /> });
  if (pair && m?.output) links.push({ href: uploadHref(m.output.id), label: t('Merged upload'), title: m.output.filename, icon: <UploadIcon className="h-3.5 w-3.5" /> });
  const joined = e.disc?.output;
  if (pair && joined) links.push({ href: uploadHref(joined.id), label: t('Joined upload'), title: joined.filename, icon: <UploadIcon className="h-3.5 w-3.5" /> });
  if (links.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {links.map((l) => (
        <Tooltip key={l.href + l.label} content={l.title}>
          <Link href={l.href} className="inline-flex items-center gap-1 text-primary hover:underline">
            {l.icon}
            {l.label}
          </Link>
        </Tooltip>
      ))}
    </span>
  );
}

/** A .torrent of a merge film: its role, its name and how far it is. */
function TorrentCard({ e, x, onMenu }: { e: PlanEntry; x: PlanTorrent; onMenu: React.ReactNode }) {
  const phases = phasesOf(e, x);
  const current = phases.find((p) => p.state === 'active' || p.state === 'error') ?? [...phases].reverse().find((p) => p.state === 'done') ?? phases[0];
  const d = downloadOf(x);
  const client = d?.clientName ?? x.sentClientName;
  const value = current.state === 'done' ? 100 : current.progress;
  return (
    <div className="min-w-0 space-y-2 rounded-md border px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2">
        <SourceRole role={roleOf(x.label)} />
        <span className="min-w-0 flex-1 truncate text-sm" title={x.name}>
          {x.missing ? <span className="text-warning">{t('The .torrent file is no longer here: load it again')}</span> : x.name}
        </span>
        {onMenu}
      </div>
      <Progress
        value={value}
        indicatorClassName={current.state === 'error' ? 'bg-destructive' : current.state === 'done' ? 'bg-success' : undefined}
        animated={current.state === 'active'}
      />
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span className="truncate">
          {[client, current.label.toLowerCase(), current.detail.startsWith(client) ? current.detail.slice(client.length).replace(/^ · /, '') : current.detail]
            .filter(Boolean)
            .join(' · ') || t('not sent yet')}
        </span>
        <span className="shrink-0 tabular">{Math.floor(value)}%</span>
      </div>
      {(x.rip || x.upload) && (
        <div className="text-xs">
          <WayfinderrLinks e={e} torrents={[x]} pair={false} />
        </div>
      )}
    </div>
  );
}

/** The pair of a merge film in Merge, in a line. */
function MergeBanner({ e, onRetry }: { e: PlanEntry; onRetry: () => void }) {
  const m = e.merge;
  if (!m) return null;
  let text: string;
  let tone = 'border-info/40 bg-info/10';
  if (m.error || m.status === 'ERROR') {
    tone = 'border-destructive/40 bg-destructive/10 text-destructive';
    text = t('The pair could not be planned in Merge: {why}', { why: tr(m.error ?? m.message) });
  } else if (m.output) {
    text = t('Merged in Merge: {name}', { name: m.output.filename });
  } else if (m.pair) {
    text = t('The pair is in Merge: the analysis is at {pct}%', { pct: Math.round(m.pair.progress) });
  } else {
    const [a, b] = m.arrived ?? [false, false];
    text =
      a && b
        ? t('Planned pair in Merge: both files have arrived, the pair is being created.')
        : a || b
          ? t('Planned pair in Merge: one file has arrived and is held, the other one is awaited.')
          : t('Planned pair in Merge: each file is held as it arrives, until the other one has.');
  }
  const href = m.pair ? `/merge/pairs/${m.pair.id}` : '/merge';
  return (
    <div className={cn('flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm', tone)}>
      <Merge className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {(m.error || m.status === 'ERROR') && (
        <Button variant="outline" size="sm" onClick={onRetry}>
          <RefreshCw />
          {t('Plan it again')}
        </Button>
      )}
      {m.output && (
        <Link href={uploadHref(m.output.id)} className="flex shrink-0 items-center gap-1 text-primary hover:underline">
          {t('Open the upload')}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}
      {m.id && (
        <Link href={href} className="flex shrink-0 items-center gap-1 text-primary hover:underline">
          {t('Open in Merge')}
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      )}
    </div>
  );
}

interface Actions {
  reload: () => void;
  version: (e: PlanEntry) => void;
  send: (e: PlanEntry) => void;
  discs: (e: PlanEntry) => void;
  remove: (e: PlanEntry) => void;
}

function FilmCard({ e, searchEnabled, joinDisabled, actions }: { e: PlanEntry; searchEnabled: boolean; joinDisabled: string; actions: Actions }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const open = isOpen(e);
  const inWork = open && working(e);
  const merge = e.torrents.length === 2;
  const mineLabel = e.uploads.map((u) => u.quality).join(', ');
  const othersBetter = open && e.others.length > 0;

  const run = async (what: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await what();
      if (ok) toast.success(ok);
      actions.reload();
    } catch (err) {
      toast.error(t('Not done'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const load = (f: File) => run(() => planApi.loadTorrent(e.id, f, { name: f.name }), t('.torrent loaded on {title}', { title: e.title }));
  const setStatus = (status: PlanStatus) => run(() => planApi.update(e.id, { status }));

  const torrentMenu = (x: PlanTorrent) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label={t('More')}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => run(() => planApi.setLabel(e.id, x.position, 'video'))}>
          <Tag />
          {t('It is the video')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => run(() => planApi.setLabel(e.id, x.position, 'ITA'))}>
          <Tag />
          {t('It is the Italian')}
        </DropdownMenuItem>
        {!x.missing && (
          <DropdownMenuItem asChild>
            <a href={planApi.torrentFileUrl(e.id, x.position)} download>
              <Download />
              {t('Download the .torrent')}
            </a>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem destructive onSelect={() => run(() => planApi.removeTorrent(e.id, x.position))}>
          <Trash2 />
          {t('Remove from the film')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-semibold">
              {e.title} <span className="font-normal text-muted-foreground">({yearOf(e.releaseDate) || '—'})</span>
            </h3>
            {e.version !== null ? (
              <button type="button" onClick={() => actions.version(e)} className="rounded-md border px-1.5 py-0.5 text-xs hover:bg-accent">
                <Tag className="mr-1 inline h-3 w-3" />
                {versionLabel(e.version)}
              </button>
            ) : (
              e.suggestedVersion && (
                <Tooltip content={t('The names say so: choose it to write it in the release name')}>
                  <button type="button" onClick={() => actions.version(e)} className="rounded-md border border-dashed px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-accent">
                    {e.suggestedVersion}?
                  </button>
                </Tooltip>
              )
            )}
          </div>
          {e.note && <p className="text-sm italic text-muted-foreground">{e.note}</p>}
          {sourceLine(e) && <p className="text-sm text-muted-foreground">{sourceLine(e)}</p>}
          {othersBetter && !inWork && (
            <p className="flex items-center gap-1.5 text-sm text-warning">
              <TriangleAlert className="h-3.5 w-3.5 shrink-0" />
              {t('Already on the tracker in {quality}, uploaded by others', { quality: e.others.filter(Boolean).join(', ') || '—' })}
            </p>
          )}
          {e.uploads.length > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CircleCheck className="h-3.5 w-3.5 shrink-0 text-success" />
              {t('Yours on the tracker: {quality}', { quality: mineLabel })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {e.searching ? (
            <Badge variant="secondary">
              <Loader2 className="animate-spin" />
              {t('Searching…')}
            </Badge>
          ) : (
            <Tooltip
              content={
                e.best?.name
                  ? `${e.best.name} · ${e.best.indexer} · ${tn(e.best.seeders, '{n} seeder', '{n} seeders')}`
                  : e.best?.checkedAt
                    ? t('Not found on Prowlarr')
                    : t('Not searched yet')
              }
            >
              <span>
                <BestBadge best={e.best} />
              </span>
            </Tooltip>
          )}
          {e.webDl && (
            <Tooltip content={e.dv ? t('Made from two WEB-DL versions, joined for Dolby Vision 8.1') : t('Made from a WEB-DL: no .torrent, no rip and no merge')}>
              <span className="inline-flex">
                <Badge variant="outline">{e.dv ? 'WEB-DL · DV 8.1' : 'WEB-DL'}</Badge>
              </span>
            </Tooltip>
          )}
          {e.discDv && (
            <Tooltip content={t('Made from a disc, with the Dolby Vision of a WEB-DL')}>
              <span className="inline-flex">
                <Badge variant="outline">{t('Disc + DV of a WEB-DL')}</Badge>
              </span>
            </Tooltip>
          )}
          {!e.released && e.releaseDate && (
            <Badge variant="outline">
              <CalendarClock />
              {t('Out on {date}', { date: formatDate(e.releaseDate) })}
            </Badge>
          )}
          {(inWork || !open) && <Badge variant={STATUS[e.status].variant}>{t(STATUS[e.status].label)}</Badge>}

          {open && !inWork && (
            <>
              {e.torrents.length < 2 && !e.webDl && (
                <Button variant="outline" size="sm" disabled={busy} onClick={() => file.current?.click()}>
                  {busy ? <Loader2 className="animate-spin" /> : <FileUp />}
                  {e.torrents.length === 0 ? t('Load .torrent…') : t('Second .torrent…')}
                </Button>
              )}
              {e.torrents.length > 0 && (
                <Button size="sm" disabled={busy} onClick={() => actions.send(e)}>
                  <Send />
                  {t('Download')}
                </Button>
              )}
              {e.torrents.length < 2 && !e.webDl && searchEnabled && e.released && (
                <Button variant="outline" size="sm" onClick={() => actions.discs(e)}>
                  <Disc3 />
                  {t('Full Disc')}
                </Button>
              )}
            </>
          )}
          <input
            ref={file}
            type="file"
            accept=".torrent,application/x-bittorrent"
            className="hidden"
            onChange={(ev) => {
              const f = ev.target.files?.[0];
              ev.target.value = '';
              if (f) load(f);
            }}
          />

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('More')}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => actions.version(e)}>
                <Tag />
                {t('Version…')}
              </DropdownMenuItem>
              {searchEnabled && (
                <DropdownMenuItem onSelect={() => run(() => planApi.search(e.id), t('Searching {title} on Prowlarr', { title: e.title }))}>
                  <Search />
                  {t('Search on Prowlarr now')}
                </DropdownMenuItem>
              )}
              {open && !e.webDl && e.torrents.length === 0 && (
                <DropdownMenuItem onSelect={() => run(() => planApi.update(e.id, { webDl: true }))}>
                  <Globe />
                  {t('Make it from a WEB-DL')}
                </DropdownMenuItem>
              )}
              {open && e.webDl && !e.web && (
                <DropdownMenuItem onSelect={() => run(() => planApi.update(e.id, { webDl: false }))}>
                  <Disc3 />
                  {t('Make it from a disc')}
                </DropdownMenuItem>
              )}
              {open && !e.dv && e.torrents.length === 0 && (
                <DropdownMenuItem onSelect={() => run(() => planApi.update(e.id, { dv: true }))}>
                  <Combine />
                  {t('Join two WEB-DL for DV 8.1')}
                </DropdownMenuItem>
              )}
              {open && e.dv && (
                <DropdownMenuItem onSelect={() => run(() => planApi.update(e.id, { dv: false }))}>
                  <Combine />
                  {t('Do not join for DV 8.1')}
                </DropdownMenuItem>
              )}
              {open && !e.discDv && !e.web && (
                <DropdownMenuItem disabled={Boolean(joinDisabled)} title={tr(joinDisabled) || undefined} onSelect={() => run(() => planApi.update(e.id, { discDv: true }))}>
                  <Combine />
                  {t('Take the Dolby Vision from a WEB-DL')}
                </DropdownMenuItem>
              )}
              {open && e.discDv && !e.disc?.output && (
                <DropdownMenuItem onSelect={() => run(() => planApi.update(e.id, { discDv: false }))}>
                  <Combine />
                  {t('Do not take the Dolby Vision from a WEB-DL')}
                </DropdownMenuItem>
              )}
              {inWork && !e.webDl && e.torrents.length < 2 && (
                <DropdownMenuItem onSelect={() => file.current?.click()}>
                  <FileUp />
                  {t('Load another .torrent…')}
                </DropdownMenuItem>
              )}
              {inWork && !e.webDl && (
                <DropdownMenuItem onSelect={() => actions.send(e)}>
                  <Send />
                  {t('Send to a client again…')}
                </DropdownMenuItem>
              )}
              {e.trackerUrl && (
                <DropdownMenuItem asChild>
                  <a href={e.trackerUrl} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    {t('Search it on the tracker')}
                  </a>
                </DropdownMenuItem>
              )}
              {e.best?.url && (
                <DropdownMenuItem asChild>
                  <a href={e.best.url} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    {t('The best version on its indexer')}
                  </a>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {e.status !== 'downloaded' && open && !e.webDl && (
                <DropdownMenuItem onSelect={() => setStatus('downloaded')}>
                  <Download />
                  {t('Mark downloaded')}
                </DropdownMenuItem>
              )}
              {e.status !== 'done' && (
                <DropdownMenuItem onSelect={() => setStatus('done')}>
                  <CheckCircle2 />
                  {t('Mark done')}
                </DropdownMenuItem>
              )}
              {e.status !== 'dropped' && (
                <DropdownMenuItem onSelect={() => setStatus('dropped')}>
                  <Circle />
                  {t('Drop it')}
                </DropdownMenuItem>
              )}
              {e.status !== 'todo' && (
                <DropdownMenuItem onSelect={() => setStatus('todo')}>
                  <Undo2 />
                  {t('Back to do')}
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => actions.remove(e)}>
                <Trash2 />
                {t('Remove from the plan')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {inWork && merge && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {e.torrents.map((x) => (
              <TorrentCard key={x.position} e={e} x={x} onMenu={torrentMenu(x)} />
            ))}
          </div>
          <MergeBanner e={e} onRetry={() => run(() => planApi.planMerge(e.id))} />
        </>
      )}
      {inWork && !merge && e.torrents[0] && <Pipeline phases={phasesOf(e, e.torrents[0])} />}

      {inWork && e.discDv && (merge || !e.torrents[0]) && <Pipeline phases={discPhases(e)} />}
      {inWork && e.discDv && <DiscDvNote e={e} busy={busy} onRetry={(id) => run(() => mergeApi.retryDvPair(id))} />}
      {open && e.discDv && joinDisabled && !e.disc?.output && (
        <p className="flex items-start gap-1.5 text-sm text-warning">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {tr(joinDisabled)}
        </p>
      )}
      {/* Before the second file is downloaded: many films are refused */}
      {open && e.discDv && !e.disc?.join && !(e.disc?.base && e.disc.dv) && (
        <p className="text-sm text-muted-foreground">
          {t('The file of the disc waits for a WEB-DL with Dolby Vision (profile 5 or 8) in the WEB-DL folder; then the two are joined by themselves. It often cannot be done: with other black bars or another edit Dyadrr refuses them, and both files stay as they are.')}
        </p>
      )}

      {inWork && e.webDl && e.web && (
        <>
          <Pipeline phases={webPhases(e, e.web)} />
          {e.web.message && (
            <p className={cn('flex items-start gap-1.5 text-sm', joinWaits(e.web) ? 'text-muted-foreground' : 'text-warning')}>
              {!joinWaits(e.web) && <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />}
              <span>
                {tr(e.web.message)}
                <Dv5Problem problem={e.web.dv5?.problem ?? ''} />
              </span>
            </p>
          )}
          {e.web.dv5 && <Dv5Answers problem={e.web.dv5.problem} onAnswer={(wait) => answerDv5(e.web!.id, wait).then(actions.reload)} />}
          <JoinInfo join={e.web.join} />
          {joinWarnings(e.web.join).map((w) => (
            <p key={w} className="flex items-start gap-1.5 text-sm text-warning">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {t('Joined for DV 8.1: {warning}', { warning: w })}
            </p>
          ))}
        </>
      )}
      {!inWork && open && e.webDl && <p className="text-sm text-muted-foreground">{e.dv ? t('It starts on its own when its two versions, one with Dolby Vision and one HDR10, arrive in the WEB-DL folder.') : t('It starts on its own when its WEB-DL arrives in the WEB-DL folder.')}</p>}

      {!inWork && open && e.torrents.length > 0 && (
        <div className="space-y-1.5">
          {e.torrents.map((x) => (
            <div key={x.position} className="flex min-w-0 items-center gap-2 rounded-md border px-3 py-2 text-sm">
              <SourceRole role={roleOf(x.label)} />
              <span className="min-w-0 flex-1 truncate" title={x.name}>
                {x.missing ? <span className="text-warning">{t('The .torrent file is no longer here: load it again')}</span> : x.name}
              </span>
              {x.size > 0 && <span className="shrink-0 text-xs tabular text-muted-foreground">{formatBytes(x.size, 1)}</span>}
              {torrentMenu(x)}
            </div>
          ))}
          {merge && e.merge && <MergeBanner e={e} onRetry={() => run(() => planApi.planMerge(e.id))} />}
        </div>
      )}

      {!open && (e.doneAt || e.uploads.length > 0 || passedHere(e)) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>
            {[e.doneAt && t('done {ago}', { ago: timeAgo(e.doneAt) }), e.releaseId && t('upload #{id} on the tracker', { id: e.releaseId })].filter(Boolean).join(' · ')}
          </span>
          <WayfinderrLinks e={e} torrents={e.torrents} />
        </div>
      )}
    </Card>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function SetupStrip({ plan }: { plan: PlanResult }) {
  const search = plan.search;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tooltip content={plan.searchEnabled ? t('The best version of each film is searched on Prowlarr') : tr(plan.searchDisabledReason)}>
        <span>
          <Chip icon={Search} tone={plan.searchEnabled ? 'ok' : 'neutral'}>
            Prowlarr
          </Chip>
        </span>
      </Tooltip>
      {plan.tracker.error ? (
        <Tooltip content={tr(plan.tracker.error)}>
          <span>
            <Chip icon={TriangleAlert} tone="warning">
              {plan.tracker.readAt
                ? t('The tracker does not answer: uploads of {ago}', { ago: timeAgo(plan.tracker.readAt) })
                : t('The tracker does not answer: uploads not read yet')}
            </Chip>
          </span>
        </Tooltip>
      ) : (
        <Chip icon={Server} tone={plan.tracker.readAt ? 'ok' : 'neutral'}>
          {plan.tracker.readAt ? t('Your uploads on the tracker, {ago}', { ago: timeAgo(plan.tracker.readAt) }) : t('Your uploads on the tracker: not read yet')}
        </Chip>
      )}
      {plan.downloads.problems.length > 0 && (
        <Tooltip content={plan.downloads.problems.map(tr).join('; ')}>
          <span>
            <Chip icon={TriangleAlert} tone="warning">
              {tn(plan.downloads.problems.length, '{n} client does not answer', '{n} clients do not answer')}
            </Chip>
          </span>
        </Tooltip>
      )}
      {search && (
        <span className="text-xs text-muted-foreground">
          {search.running
            ? t('Searching on Prowlarr: {done}/{total}', { done: search.done, total: search.total })
            : [search.lastRunAt && t('Last search {ago}', { ago: timeAgo(search.lastRunAt) }), search.lastResult && tr(search.lastResult)].filter(Boolean).join(' · ')}
        </span>
      )}
    </div>
  );
}

export function PlanPage() {
  const status = useAppStore((s) => s.publishStatus);
  const tick = useAppStore((s) => s.planTick);
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [failed, setFailed] = useState('');
  const [tab, setTab] = useState<Tab>('open');
  const [query, setQuery] = useState('');
  const [adding, setAdding] = useState(false);
  const [sending, setSending] = useState<PlanEntry | null>(null);
  const [discs, setDiscs] = useState<PlanEntry | null>(null);
  const [versionOf, setVersionOf] = useState<PlanEntry | null>(null);
  const [removing, setRemoving] = useState<PlanEntry | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Films or series (issue #236), as on the Missing page
  const [side, setSide] = useState<Side>('films');
  const series = useSeries(status?.enabled ?? false);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (asked === 'series') setSide('series');
    else if (isTab(asked)) setTab(asked);
  }, []);

  const openSide = (to: Side) => {
    setSide(to);
    window.history.replaceState(null, '', `/publish/plan?tab=${to === 'series' ? 'series' : tab}`);
  };

  const openTab = (k: Tab) => {
    setTab(k);
    window.history.replaceState(null, '', `/publish/plan?tab=${k}`);
  };

  const load = useCallback(async () => {
    try {
      setPlan((await planApi.list()).data);
      setFailed('');
    } catch (err) {
      setFailed(errorMessage(err));
    }
  }, []);

  const enabled = status?.enabled ?? false;
  const searchRun = status?.search?.lastRunAt ?? null;
  useEffect(() => {
    if (enabled) load();
  }, [enabled, tick, searchRun, load]);
  // The rips and the uploads move on their own: read again now and then while something is in progress
  const busy = plan?.entries.some((e) => isOpen(e) && working(e)) ?? false;
  useEffect(() => {
    if (!enabled || !busy) return;
    const timer = setInterval(load, 15_000);
    return () => clearInterval(timer);
  }, [enabled, busy, load]);

  const entries = useMemo(() => plan?.entries ?? [], [plan]);
  const counts: Record<Tab, number> = {
    open: entries.filter(isOpen).length,
    better: entries.filter((e) => isOpen(e) && e.best?.better).length,
    done: entries.filter((e) => e.status === 'done').length,
    dropped: entries.filter((e) => e.status === 'dropped').length,
    all: entries.length,
  };
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries
      .filter((e) =>
        tab === 'open' ? isOpen(e) : tab === 'better' ? isOpen(e) && e.best?.better : tab === 'done' ? e.status === 'done' : tab === 'dropped' ? e.status === 'dropped' : true
      )
      .filter((e) => !q || e.title.toLowerCase().includes(q) || e.originalTitle.toLowerCase().includes(q) || e.note.toLowerCase().includes(q));
  }, [entries, tab, query]);

  const refresh = async () => {
    setRefreshing(true);
    try {
      await planApi.refresh();
      await Promise.all([load(), series.reload()]);
    } catch (err) {
      toast.error(t('Not read again'), { description: errorMessage(err) });
    } finally {
      setRefreshing(false);
    }
  };

  const actions: Actions = {
    reload: load,
    version: setVersionOf,
    send: setSending,
    discs: setDiscs,
    remove: setRemoving,
  };

  if (status === null) {
    return (
      <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-96" />
      </div>
    );
  }

  if (!enabled) {
    return (
      <div className="mx-auto max-w-7xl p-4 md:p-6">
        <Card>
          <EmptyState icon={ListChecks} title={t('Publishing is off')} description={t('Set PUBLISH_ENABLED=true in the backend environment to plan the films to release.')} />
        </Card>
      </div>
    );
  }

  const inWork = shown.filter((e) => isOpen(e) && working(e));
  const toDo = shown.filter((e) => isOpen(e) && !working(e));
  const closed = shown.filter((e) => !isOpen(e));
  const card = (e: PlanEntry) => <FilmCard key={e.id} e={e} searchEnabled={plan?.searchEnabled ?? false} joinDisabled={plan?.joinDisabled ?? ''} actions={actions} />;

  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
      <PageHeader
        title={t('Plan')}
        description={
          side === 'series'
            ? t('The series you follow in WEB-DL. Each episode that arrives in the WEB-DL folder is read, renamed with its template and uploaded, released here or kept for you, as you chose.')
            : t(
          'The films you want to release. For each the best version that exists (Prowlarr), the .torrent files of the source and their download; then the rip, the merge and the upload, until your release is on the tracker.'
        )
        }
        actions={
          <>
            <Button size="sm" onClick={() => setAdding(true)} disabled={side === 'series' ? !series.data || Boolean(series.data.disabled) : !plan}>
              <Plus />
              {side === 'series' ? t('Add series…') : t('Add film…')}
            </Button>
            <Tooltip content={t('Read the downloads and your uploads again')}>
              <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('Read again')} onClick={refresh} disabled={refreshing}>
                <RefreshCw className={cn(refreshing && 'animate-spin')} />
              </Button>
            </Tooltip>
          </>
        }
      />

      <div role="tablist" aria-label={t('Films or series')} className="flex w-fit rounded-lg border bg-muted/40 p-0.5">
        {(['films', 'series'] as Side[]).map((sd) => {
          const active = sd === side;
          const found = sd === 'series' ? (series.data?.found.length ?? 0) : 0;
          return (
            <button
              key={sd}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => openSide(sd)}
              className={cn(
                'flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-medium transition-colors',
                active ? 'bg-primary text-primary-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {sd === 'films' ? t('Films') : t('Series')}
              <span className="text-xs tabular">{sd === 'films' ? counts.open : (series.data?.series.length ?? 0)}</span>
              {found > 0 && !active && <span className="h-2 w-2 rounded-full bg-info" title={t('Found in the WEB-DL folder ({n})', { n: found })} />}
            </button>
          );
        })}
      </div>

      {side === 'series' ? (
        <SeriesPlan state={series} adding={adding} onAdding={setAdding} />
      ) : (
      <>
      {plan && <SetupStrip plan={plan} />}
      {failed && !plan && <Card className="border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{tr(failed)}</Card>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label={t('Plan')} className="flex gap-1 overflow-x-auto scrollbar-thin">
          {TABS.map(({ key, label }) => {
            const active = key === tab;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => openTab(key)}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                  active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {t(label)}
                <span className={cn('text-xs tabular opacity-80', key === 'better' && counts.better > 0 && !active && 'font-semibold text-warning opacity-100')}>{counts[key]}</span>
              </button>
            );
          })}
        </div>
        <label className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border px-3 text-muted-foreground">
          <Search className="h-4 w-4 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('Search the plan…')}
            aria-label={t('Search the plan…')}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden"
          />
        </label>
      </div>

      {!plan ? (
        <Skeleton className="h-96" />
      ) : shown.length === 0 ? (
        <Card>
          <EmptyState
            icon={ListChecks}
            title={entries.length === 0 ? t('The plan is empty') : query ? t('Nothing matches the search.') : t('No film here')}
            description={entries.length === 0 ? t('Add a film, or the missing films of a saga from the Missing page.') : undefined}
            action={
              entries.length === 0 ? (
                <Button size="sm" onClick={() => setAdding(true)}>
                  <Plus />
                  {t('Add film…')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : tab === 'open' || tab === 'better' ? (
        <div className="space-y-6">
          {inWork.length > 0 && (
            <Section title={t('In progress ({n})', { n: inWork.length })} hint={t('The sources are downloading, or Wayfinderr is ripping, merging or uploading them')}>
              {inWork.map(card)}
            </Section>
          )}
          {toDo.length > 0 && (
            <Section title={t('To do ({n})', { n: toDo.length })} hint={t('Load the .torrent of the source (two for a merge) and send it to a client, or make the film from a WEB-DL')}>
              {toDo.map(card)}
            </Section>
          )}
        </div>
      ) : (
        <div className="space-y-3">{[...shown.filter(isOpen), ...closed].map(card)}</div>
      )}

      </>
      )}

      <AddFilmDialog
        open={adding && side === 'films'}
        onOpenChange={setAdding}
        disabledReason={plan?.disabledReason ?? ''}
        onAdded={load}
      />
      <SendDialog entry={sending} onOpenChange={(o) => !o && setSending(null)} mergeEnabled={plan?.mergeEnabled ?? false} onSent={load} />
      <DiscsDialog entry={discs} onOpenChange={(o) => !o && setDiscs(null)} onLoaded={load} />
      <VersionDialog
        open={versionOf !== null}
        onOpenChange={(o) => !o && setVersionOf(null)}
        name={versionOf ? `${versionOf.title} (${yearOf(versionOf.releaseDate)})` : ''}
        current={versionOf?.version ?? null}
        unsetLabel={t('Not chosen')}
        suggestion={versionOf?.suggestedVersion || null}
        onSave={async (version) => {
          if (!versionOf) return false;
          try {
            await planApi.update(versionOf.id, { version });
            await load();
            return true;
          } catch (err) {
            toast.error(t('Not saved'), { description: errorMessage(err) });
            return false;
          }
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('Remove {title} from the plan?', { title: removing?.title ?? '' })}
        description={t('Its .torrent files stay in Wayfinderr and on the clients; its pair still waiting in Merge goes.')}
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await planApi.remove(removing.id);
            await load();
          } catch (err) {
            toast.error(t('Not removed'), { description: errorMessage(err) });
          }
        }}
      />
    </div>
  );
}
