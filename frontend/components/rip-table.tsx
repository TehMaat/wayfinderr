'use client';

import Link from 'next/link';
import { ExternalLink, FileVideo, PackageOpen } from 'lucide-react';
import { ColGroup, ColumnHeader } from '@/components/column-layout';
import { Badge } from '@/components/ui/badge';
import { versionLabel } from '@/lib/release';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Tooltip } from '@/components/ui/tooltip';
import { RipActions } from '@/components/rip-actions';
import { SelectAllCell, SelectCell } from '@/components/selection';
import { RipStatusBadge, StatusBadge } from '@/components/status-badge';
import { useColumnLayout, type Column } from '@/lib/columns';
import { isArchivedMkv, languageName, ripName, sourceLabel, tmdbUrl, UNPACK_DISKS } from '@/lib/rips';
import type { Selection } from '@/lib/selection';
import { useAppStore, type Rip } from '@/lib/store';
import { basename, cn, formatBytes, formatRuntime, timeAgo } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** The upload of the ripped file, live from the uploads list when it is there */
function useRipUpload(rip: Rip) {
  const live = useAppStore((s) =>
    s.uploads.find((u) => (rip.upload ? u.id === rip.upload.id : rip.outputFile !== null && u.filepath === rip.outputFile))
  );
  return live ? { id: live.id, status: live.status, progress: live.progress } : rip.upload;
}

function FilmCell({ rip }: { rip: Rip }) {
  const original = rip.originalTitle && rip.originalTitle !== rip.title ? rip.originalTitle : null;
  const sub = rip.title
    ? [original, rip.originalLanguage && languageName(rip.originalLanguage)].filter(Boolean).join(' · ')
    : rip.status === 'DONE'
      ? t('Not identified on TMDB')
      : t('Not identified yet');
  return (
    <div className="min-w-0 space-y-0.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={cn('truncate', rip.title ? 'font-medium' : 'text-foreground/90')}>{ripName(rip)}</span>
        {rip.tmdbId && (
          <Tooltip content="Open on TMDB">
            <a
              href={tmdbUrl(rip.tmdbId)}
              target="_blank"
              rel="noreferrer"
              className="shrink-0 text-muted-foreground hover:text-primary"
              aria-label={t('Open on TMDB')}
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          </Tooltip>
        )}
      </div>
      {sub && <p className="truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function SourceCell({ rip }: { rip: Rip }) {
  // An archive: what it holds once listed ("RAR · ISO")
  const content = rip.sourceType === 'RAR' && rip.contentType ? ` · ${rip.contentType}` : '';
  const parts = useAppStore((s) => (rip.joinId ? s.rips.filter((r) => r.joinId === rip.joinId).length : 0));
  const path =
    content && rip.contentPath && rip.contentPath !== '.' ? `${rip.sourcePath} → ${rip.contentPath}` : rip.sourcePath;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <Badge variant="outline" className="shrink-0 font-mono">
        {rip.sourceType}
        {content}
      </Badge>
      {rip.joinPart && (
        <Tooltip content="Joined with the other discs of the download into one film">
          <Badge variant="secondary" className="shrink-0 tabular">
            {t('Part')}{' '}{rip.joinPart}
            {parts > 1 ? `/${parts}` : ''}
          </Badge>
        </Tooltip>
      )}
      {rip.version !== null && (
        <Tooltip content="Version for the release name of its file">
          <Badge variant="secondary" className="shrink-0">
            {versionLabel(rip.version)}
          </Badge>
        </Tooltip>
      )}
      {rip.holdForMerge && rip.status !== 'DONE' && (
        <Tooltip content="Hold for merge: its file is held as it arrives, not uploaded">
          <Badge variant="info" className="shrink-0">
            {t('Hold')}</Badge>
        </Tooltip>
      )}
      <Tooltip content={<span className="break-all font-mono">{path}</span>} side="bottom">
        <span className="truncate text-xs text-muted-foreground">{sourceLabel(rip)}</span>
      </Tooltip>
    </div>
  );
}

function Reason({ rip, wrap }: { rip: Rip; wrap?: boolean }) {
  const tone =
    rip.status === 'NEEDS_ATTENTION'
      ? 'text-warning'
      : rip.status === 'FAILED'
        ? 'text-destructive'
        : 'text-muted-foreground';
  const text = <span className={cn('block text-xs', tone, !wrap && 'line-clamp-2')}>{rip.reason}</span>;
  return wrap ? text : <Tooltip content={rip.reason}>{text}</Tooltip>;
}

/** An archive's unpacked copy, still taking space ("Unpacked on the downloads disk · 45.2 GB") */
function UnpackedNote({ rip }: { rip: Rip }) {
  if (!rip.unpackedTo) return null;
  return (
    <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
      <PackageOpen className="h-3 w-3 shrink-0" />
      <span className="truncate">
        {t('Unpacked on')}{' '}{UNPACK_DISKS[rip.unpackedTo]}
        {rip.unpackBytes ? ` · ${formatBytes(rip.unpackBytes, 1)}` : ''}
      </span>
    </span>
  );
}

/** What is going on, per status: progress, reason or the resulting file */
function DetailsCell({ rip, wrap }: { rip: Rip; wrap?: boolean }) {
  const upload = useRipUpload(rip);
  const title = rip.titles?.find((tt) => tt.index === rip.titleIndex);

  switch (rip.status) {
    case 'UNPACKING':
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Progress value={rip.progress} animated className={wrap ? 'flex-1' : 'w-28'} />
          <span className="w-9 shrink-0 text-right text-xs tabular text-muted-foreground">{rip.progress}%</span>
          {rip.unpackedTo && (
            <span className="truncate text-xs text-muted-foreground">
              {rip.unpackBytes ? `${formatBytes(rip.unpackBytes, 1)} on ` : t('On ')}
              {UNPACK_DISKS[rip.unpackedTo]}
            </span>
          )}
        </div>
      );
    case 'RIPPING':
      return (
        <div className="flex min-w-0 items-center gap-2">
          <Progress value={rip.progress} animated className={wrap ? 'flex-1' : 'w-28'} />
          <span className="w-9 shrink-0 text-right text-xs tabular text-muted-foreground">{rip.progress}%</span>
          {title && (
            <span className="truncate text-xs text-muted-foreground">
              {rip.engine === 'remux' ? t('Without MakeMKV · {name}', { name: title.name ?? t('Title {index}', { index: title.index }) }) : t('Title {index}', { index: title.index })} ·{' '}
              {formatRuntime(title.durationSec)}
            </span>
          )}
        </div>
      );
    case 'JOINING':
      // The first part shows mkvmerge's progress, the others (and a part waiting for the rest) why they wait
      return rip.reason ? (
        <Reason rip={rip} wrap={wrap} />
      ) : (
        <div className="flex min-w-0 items-center gap-2">
          <Progress value={rip.progress} animated className={wrap ? 'flex-1' : 'w-28'} />
          <span className="w-9 shrink-0 text-right text-xs tabular text-muted-foreground">{rip.progress}%</span>
          <span className="truncate text-xs text-muted-foreground">{t('Joining the parts with mkvmerge')}</span>
        </div>
      );
    case 'DONE':
      return (
        <div className="flex min-w-0 items-center gap-2">
          {rip.unpackedTo === 'downloads' ? (
            <Tooltip content="Uploaded from where the archive was unpacked in the downloads: deleted once on the server">
              <PackageOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </Tooltip>
          ) : (
            <FileVideo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 truncate text-xs">{rip.outputFile ? basename(rip.outputFile) : t('File moved')}</span>
          {upload ? (
            <Link href={`/uploads/${upload.id}`} className="flex shrink-0 items-center gap-1.5 rounded-md hover:opacity-80">
              <StatusBadge status={upload.status} />
              {upload.status === 'UPLOADING' && (
                <span className="text-xs tabular text-muted-foreground">{upload.progress}%</span>
              )}
            </Link>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground">{t('Waiting for the upload')}</span>
          )}
        </div>
      );
    case 'WAITING':
      return <span className="text-xs text-muted-foreground">{t('Waiting for the download to finish')}</span>;
    case 'QUEUED':
      return (
        <span className="text-xs text-muted-foreground">
          {rip.sourceType === 'RAR' && !rip.unpackedTo
            ? t('Waiting to unpack the archive')
            : isArchivedMkv(rip)
              ? t('Handing the film over to the upload')
              : rip.engine === 'remux'
                ? t('Waiting to rip without MakeMKV')
                : t('Waiting for MakeMKV')}
        </span>
      );
    case 'SCANNING':
      return <span className="text-xs text-muted-foreground">{t('Reading the disc titles…')}</span>;
    default:
      return (
        <div className="min-w-0 space-y-0.5">
          {rip.reason ? <Reason rip={rip} wrap={wrap} /> : <span className="text-xs text-muted-foreground">–</span>}
          <UnpackedNote rip={rip} />
        </div>
      );
  }
}

const COLUMNS: Column[] = [
  { id: 'select', width: 40, fixed: true },
  { id: 'film', width: '26%', minWidth: 140 },
  { id: 'source', width: '17%', minWidth: 120 },
  { id: 'status', width: 144, minWidth: 96 },
  { id: 'details', flex: true, minWidth: 200 },
  { id: 'updated', width: 96, minWidth: 64 },
  { id: 'actions', width: 112, fixed: true },
];
const COLUMNS_NO_SELECT = COLUMNS.filter((c) => c.id !== 'select');

export function RipTable({
  rips,
  onChoose,
  selection,
  highlight = null,
}: {
  rips: Rip[];
  onChoose: (rip: Rip) => void;
  /** Checkboxes to pick rows for removing many at once */
  selection?: Selection;
  /** A rip opened from elsewhere (/rips?rip=…, issue #212): shown out of the others */
  highlight?: string | null;
}) {
  const layout = useColumnLayout(selection ? COLUMNS : COLUMNS_NO_SELECT, {
    storageKey: 'rips',
    resizable: true,
    alwaysFixed: true,
  });

  return (
    <>
      {/* Desktop: scrolls both ways, under its header */}
      <div className="hidden min-h-0 overflow-auto scrollbar-thin md:block">
        <table className="w-full table-fixed text-sm" style={{ minWidth: layout.minWidth }}>
          <ColGroup layout={layout} />
          <thead>
            <tr className="text-left text-xs text-muted-foreground [&>th]:sticky [&>th]:top-0 [&>th]:z-10 [&>th]:h-9 [&>th]:whitespace-nowrap [&>th]:bg-card [&>th]:px-3 [&>th]:font-medium [&>th]:shadow-[inset_0_-1px_0_hsl(var(--border))]">
              {selection && <SelectAllCell selection={selection} />}
              <ColumnHeader layout={layout} id="film">
                {t('Film')}</ColumnHeader>
              <ColumnHeader layout={layout} id="source">
                {t('Source')}</ColumnHeader>
              <ColumnHeader layout={layout} id="status">
                {t('Status')}</ColumnHeader>
              <ColumnHeader layout={layout} id="details">
                {t('Details')}</ColumnHeader>
              <ColumnHeader layout={layout} id="updated">
                {t('Updated')}</ColumnHeader>
              <ColumnHeader layout={layout} id="actions" />
            </tr>
          </thead>
          <tbody>
            {rips.map((rip) => (
              <tr
                key={rip.id}
                data-rip={rip.id}
                className={cn(
                  'border-b border-border/60 transition-colors last:border-0 hover:bg-accent/50 [&>td]:h-14 [&>td]:px-3',
                  rip.status === 'NEEDS_ATTENTION' && 'bg-warning/[0.04]',
                  selection?.has(rip.id) && 'bg-primary/[0.06]',
                  highlight === rip.id && 'bg-primary/10 ring-2 ring-inset ring-primary'
                )}
              >
                {selection && (
                  <SelectCell
                    id={rip.id}
                    selection={selection}
                    label={ripName(rip)}
                    disabledReason="Only skipped rips can be removed from the list"
                  />
                )}
                <td>
                  <FilmCell rip={rip} />
                </td>
                <td>
                  <SourceCell rip={rip} />
                </td>
                <td>
                  <RipStatusBadge status={rip.status} />
                </td>
                <td>
                  <DetailsCell rip={rip} />
                </td>
                <td className="overflow-hidden text-ellipsis whitespace-nowrap text-xs tabular text-muted-foreground">
                  {timeAgo(rip.updatedAt)}
                </td>
                <td>
                  <RipActions rip={rip} onChoose={onChoose} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile */}
      <div className="divide-y divide-border/60 md:hidden">
        {rips.map((rip) => (
          <div
            key={rip.id}
            data-rip={rip.id}
            className={cn(
              'space-y-2.5 p-3',
              rip.status === 'NEEDS_ATTENTION' && 'bg-warning/[0.04]',
              selection?.has(rip.id) && 'bg-primary/[0.06]',
              highlight === rip.id && 'bg-primary/10 ring-2 ring-inset ring-primary'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                {selection?.canSelect(rip.id) && (
                  <Checkbox
                    checked={selection.has(rip.id)}
                    onChange={(e) => selection.toggle(rip.id, (e.nativeEvent as MouseEvent).shiftKey)}
                    aria-label={`Select ${ripName(rip)}`}
                    className="mt-0.5 shrink-0"
                  />
                )}
                <FilmCell rip={rip} />
              </div>
              <RipStatusBadge status={rip.status} className="mt-0.5 shrink-0" />
            </div>
            <SourceCell rip={rip} />
            <DetailsCell rip={rip} wrap />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] tabular text-muted-foreground">{timeAgo(rip.updatedAt)}</span>
              <RipActions rip={rip} onChoose={onChoose} />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
