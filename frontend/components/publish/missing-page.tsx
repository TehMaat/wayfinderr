'use client';

// The Missing page of the publishing module (issue #205), form C: on the left the series, sagas and
// collections with a bar that tells how they stand at a glance, on the right the one chosen, part
// by part, with the torrents found on the tracker and the choices on them. Films and series are two
// halves of the page, each with its own tabs (issue #229).
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Gauge,
  ListPlus,
  ListVideo,
  Loader2,
  RefreshCw,
  Search,
  SearchX,
  Server,
  Settings2,
  ShieldBan,
  ThumbsUp,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/chip';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import {
  BannedGroupsDialog,
  ListsDialog,
  ThresholdDialog,
  type ThresholdTarget,
} from '@/components/publish/missing-dialogs';
import { settingLabel } from '@/components/settings/publish-panels';
import { useIsAdmin } from '@/lib/auth';
import { ImprovePanel } from '@/components/publish/improve-panel';
import { planApi } from '@/lib/plan';
import {
  KINDS,
  SIDE_KINDS,
  isListKind,
  isSeriesKind,
  listKindOf,
  missingParts,
  publishApi,
  sideOf,
  thresholdLabel,
  yearOf,
  type CellState,
  type Group,
  type Kind,
  type MarkInput,
  type MissingResult,
  type Part,
  type PartState,
  type PartTorrents,
  type Ref,
  type SeasonsBy,
  type Row,
  type Side,
  type Threshold,
  type Unit,
  type Version,
} from '@/lib/publish';
import { episodeRanges, seasonRanges } from '@/lib/episodes';
import { useAppStore } from '@/lib/store';
import { cn, errorMessage, timeAgo } from '@/lib/utils';
import { t, tk, tn, tr, tx } from '@/lib/i18n';

/** One cell per part against the minimum quality, or one row per quality the user uploaded it in. */
type Layout = 'parts' | 'grid';

type BadgeVariant = 'default' | 'secondary' | 'success' | 'warning' | 'destructive' | 'info' | 'outline';
interface Look {
  label: string;
  hint: string;
  badge: BadgeVariant;
  /** The class of a piece of the bar, and of a cell of the grid. */
  bar: string;
}

const PART_LOOK: Record<PartState, Look> = {
  mine: { label: tk('Mine'), hint: tk('You uploaded it, at least in the minimum quality'), badge: 'success', bar: 'bg-success' },
  available: { label: tk('By others'), hint: tk('Others uploaded it, at least in the minimum quality'), badge: 'info', bar: 'bg-info' },
  below: { label: tk('Below the minimum'), hint: tk('On the tracker, but only below the minimum quality'), badge: 'warning', bar: 'bg-warning' },
  partial: { label: tk('Some seasons only'), hint: tk('On the tracker, but only some of its seasons'), badge: 'warning', bar: 'bg-warning/45' },
  banned: { label: tk('Banned groups only'), hint: tk('On the tracker in the minimum quality only from banned groups'), badge: 'destructive', bar: 'bg-destructive' },
  absent: { label: tk('Absent'), hint: tk('No release on the tracker'), badge: 'outline', bar: 'border border-dashed border-muted-foreground/60' },
};

/** A season of which the tracker has only some episodes (issue #252). */
const EPISODES_LOOK: Look = { label: tk('Some episodes only'), hint: tk('On the tracker, but only some of its episodes'), badge: 'warning', bar: 'bg-warning/45' };

const CELL_LOOK: Record<CellState, Look> = {
  mine: { label: tk('Mine'), hint: tk('You uploaded it in this quality'), badge: 'success', bar: 'bg-success' },
  available: { label: tk('By others'), hint: tk('Others uploaded it in this quality'), badge: 'info', bar: 'bg-info' },
  other_quality: { label: tk('Other qualities'), hint: tk('On the tracker, only in other qualities'), badge: 'warning', bar: 'bg-warning' },
  partial: { label: tk('Some episodes only'), hint: tk('In this quality, but only some of its episodes'), badge: 'warning', bar: 'bg-warning/45' },
  banned: { label: tk('Banned groups only'), hint: tk('In this quality only from banned groups'), badge: 'destructive', bar: 'bg-destructive' },
  absent: { label: tk('Absent'), hint: tk('No release on the tracker'), badge: 'outline', bar: 'border border-dashed border-muted-foreground/60' },
};

const MARK_LOOK: Record<string, Look> = {
  accepted: { label: tk('Accepted'), hint: tk('You accepted a torrent of others'), badge: 'secondary', bar: 'bg-muted-foreground/40' },
  ignored: { label: tk('Ignored'), hint: tk('You chose not to count it'), badge: 'secondary', bar: 'bg-muted-foreground/40' },
  complete: { label: tk('Complete'), hint: tk('You marked the collection complete'), badge: 'secondary', bar: 'bg-muted-foreground/40' },
};

const partLook = (p: Pick<Part, 'state' | 'mark' | 'episodes'>) =>
  (p.mark ? MARK_LOOK[p.mark] : p.state === 'partial' && p.episodes ? EPISODES_LOOK : PART_LOOK[p.state]) ?? PART_LOOK.absent;
const cellLook = (c: { state: CellState; mark: string }) => (c.mark ? MARK_LOOK[c.mark] : CELL_LOOK[c.state]) ?? CELL_LOOK.absent;

/** What changes between the series, the sagas and the collections. */
const KIND_TEXT: Record<Kind, { noun: string; one: string; byPart: string; search: string; empty: string; units: (n: number) => string }> = {
  sagas: {
    noun: tk('Sagas'),
    one: tk('saga'),
    byPart: tk('By film'),
    search: tk('Search a saga or a film…'),
    empty: tk('None of your films belongs to a saga on TMDB.'),
    units: (n) => tn(n, '{n} film', '{n} films'),
  },
  lists: {
    noun: tk('Collections'),
    one: tk('collection'),
    byPart: tk('By film'),
    search: tk('Search a collection or a film…'),
    empty: tk('You follow no list of films: add one from MDBList.'),
    units: (n) => tn(n, '{n} film', '{n} films'),
  },
  'series-lists': {
    noun: tk('Collections'),
    one: tk('collection'),
    byPart: tk('By series'),
    search: tk('Search a collection or a series…'),
    empty: tk('You follow no list of series: add one from MDBList.'),
    units: (n) => tn(n, '{n} series', '{n} series'),
  },
  series: {
    noun: tk('Series'),
    one: tk('series'),
    byPart: tk('By season'),
    search: tk('Search a series…'),
    empty: tk('No series among your uploads: their names must say the season (S01, S01-S05, Complete) or the episode (S01E02).'),
    units: (n) => tn(n, '{n} season', '{n} seasons'),
  },
};

const isKind = (v: string | null): v is Kind => KINDS.includes(v as Kind);

/** "3 missing": the same word in English for films, seasons and series. */
const missingLabel = (n: number) => (n === 1 ? tx('one', '{n} missing', { n }) : t('{n} missing', { n }));

/** Past this many parts the bar becomes a grid of squares that wraps (issue #230). */
const GRID_FROM = 40;
const layoutKey = (kind: Kind) => `wayfinderr-missing-layout-${kind}`;

function readLayout(kind: Kind): Layout {
  try {
    return localStorage.getItem(layoutKey(kind)) === 'grid' ? 'grid' : 'parts';
  } catch {
    return 'parts';
  }
}

/** Whether a group is shown by part: the layout asks for it and the group comes from a recent check. */
const byPart = (g: Group, layout: Layout) => layout === 'parts' && g.parts !== null;
const missingIn = (g: Group, layout: Layout) => (byPart(g, layout) ? g.partTotals.missing : g.missing);

/** The groups of a tab in the order shown: the most missing first, the complete ones at the bottom. */
function arrange(groups: Group[], layout: Layout) {
  const ok = groups.filter((g) => g.status === 'ok');
  const shown = ok.filter((g) => !g.hidden);
  shown.sort((a, b) => {
    const ma = a.completed ? 0 : missingIn(a, layout);
    const mb = b.completed ? 0 : missingIn(b, layout);
    if ((ma > 0) !== (mb > 0)) return ma > 0 ? -1 : 1;
    return mb - ma || a.title.localeCompare(b.title);
  });
  return {
    shown,
    hidden: ok.filter((g) => g.hidden),
    unverifiable: groups.filter((g) => g.status !== 'ok'),
  };
}

const unitTitle = (u: Unit, kind: Kind) => (kind === 'series' ? u.name : `${u.name}${u.airDate ? ` (${yearOf(u.airDate)})` : ''}`);
const versionQuality = (v: Ref | Version) => v.quality || ('q' in v ? v.q.label : '');

/** The pieces of the bar of a group: one per part, in order, with how it stands. */
function barPieces(g: Group, layout: Layout): { key: string; unit: number; look: Look; title: string }[] {
  if (byPart(g, layout)) {
    return g.parts!.map((p) => {
      const u = g.units.find((x) => x.number === p.unit);
      return { key: String(p.unit), unit: p.unit, look: partLook(p), title: u?.name ?? '' };
    });
  }
  // By quality: a part counts as its best cell over the rows shown
  const rows = g.rows.filter((r) => !r.hidden);
  const order: CellState[] = ['mine', 'available', 'partial', 'other_quality', 'banned', 'absent'];
  return g.units.map((u) => {
    const cells = rows.map((r) => r.cells.find((c) => c.unit === u.number)).filter((c): c is Row['cells'][number] => !!c);
    const best = cells.find((c) => c.mark) ?? [...cells].sort((a, b) => order.indexOf(a.state as CellState) - order.indexOf(b.state as CellState))[0];
    return { key: String(u.number), unit: u.number, look: best ? cellLook({ state: best.state as CellState, mark: best.mark }) : CELL_LOOK.absent, title: u.name };
  });
}

/**
 * The bar of a group: one piece per part, coloured by how it stands. Past GRID_FROM parts the pieces
 * would have no width left (a collection of 268 films became a row of dashed lines, issue #230): a
 * grid of squares that wraps, in the same order, small in the card and larger in the detail, where
 * a square opens its part in the list below.
 */
function StatusBar({ g, layout, size = 'card', onPick }: { g: Group; layout: Layout; size?: 'card' | 'detail'; onPick?: (unit: number) => void }) {
  const pieces = barPieces(g, layout);
  if (pieces.length === 0) return null;
  if (pieces.length > GRID_FROM) {
    const square = size === 'card' ? 'h-1.5 w-1.5' : 'h-2.5 w-2.5';
    return (
      <span className={cn('flex flex-wrap', size === 'card' ? 'gap-0.5' : 'gap-[3px]')} aria-hidden>
        {pieces.map((p) =>
          onPick ? (
            <button
              key={p.key}
              type="button"
              tabIndex={-1}
              title={`${p.title}: ${t(p.look.label)}`}
              onClick={() => onPick(p.unit)}
              className={cn(square, 'rounded-[2px] transition-opacity hover:opacity-70', p.look.bar)}
            />
          ) : (
            <span key={p.key} title={`${p.title}: ${t(p.look.label)}`} className={cn(square, 'rounded-[2px]', p.look.bar)} />
          )
        )}
      </span>
    );
  }
  return (
    <span className="flex gap-[3px]" aria-hidden>
      {pieces.map((p) => (
        <span key={p.key} title={`${p.title}: ${t(p.look.label)}`} className={cn('h-1.5 flex-1 rounded-sm', p.look.bar)} />
      ))}
    </span>
  );
}

function GroupCard({ g, kind, layout, active, onClick }: { g: Group; kind: Kind; layout: Layout; active: boolean; onClick: () => void }) {
  const missing = g.completed ? 0 : missingIn(g, layout);
  return (
    <button
      type="button"
      aria-current={active}
      onClick={onClick}
      className={cn(
        'flex w-full flex-col gap-2 rounded-md border px-3 py-2.5 text-left transition-colors',
        active ? 'border-primary/40 bg-accent' : 'border-transparent hover:bg-accent/60'
      )}
    >
      <span className="flex w-full items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {g.title}
          {g.year && <span className="font-normal text-muted-foreground"> ({g.year})</span>}
        </span>
        {g.completed ? (
          <Badge variant="secondary">{t('Complete')}</Badge>
        ) : missing > 0 ? (
          <span className="shrink-0 text-xs font-medium text-warning">{missingLabel(missing)}</span>
        ) : (
          <Check className="h-4 w-4 shrink-0 text-success" aria-label={t('Nothing missing')} />
        )}
      </span>
      <StatusBar g={g} layout={layout} />
      <span className="truncate text-xs text-muted-foreground">
        {[KIND_TEXT[kind].units(g.units.length), thresholdLabel(g.threshold)].filter(Boolean).join(' · ')}
      </span>
    </button>
  );
}

/** The torrents of a part on the tracker, with the choices on them. A series of a list has one accepted per season (bySeason, issue #266). */
function TorrentTable({
  refs,
  accepted,
  bySeason = [],
  onAccept,
  onUnaccept,
  onBan,
}: {
  refs: (Ref | Version)[];
  accepted: number;
  bySeason?: SeasonsBy['accepted'];
  onAccept?: (id: number) => void;
  /** quality: the row the torrent was accepted for, when bySeason says it. */
  onUnaccept?: (id: number, quality?: string) => void;
  onBan?: (group: string, ban: boolean) => void;
}) {
  if (refs.length === 0) return <p className="text-sm text-muted-foreground">{t('No torrents on the tracker.')}</p>;
  return (
    <ul aria-label={t('On the tracker')} className="divide-y rounded-md border bg-background/40">
      {refs.map((r) => {
        const seasons = bySeason.filter((a) => a.torrent === r.id);
        const isAccepted = r.id === accepted || seasons.length > 0;
        // A few episodes are not the season: only what holds it whole is accepted
        const acceptable = r.toAccept ? r.toAccept.length > 0 : !r.part;
        return (
          <li key={r.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm" title={r.name}>
                {r.name}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                {versionQuality(r)}
                {r.mine ? <Badge variant="success">{t('yours')}</Badge> : <span>· {t('others')}</span>}
                {r.group && <Badge variant="outline">{r.group}</Badge>}
                {'meets' in r && r.meets === false && <Badge variant="warning">{t('below the minimum')}</Badge>}
                {r.banned && (
                  <Badge variant="destructive">
                    <Ban />
                    {t('banned')}
                  </Badge>
                )}
                {isAccepted && (
                  <Badge variant="info">
                    <ThumbsUp />
                    {seasons.length > 0 ? t('accepted for {seasons}', { seasons: seasonRanges(seasons.map((a) => a.season)) }) : t('accepted')}
                  </Badge>
                )}
              </div>
            </div>
            {!r.mine && r.group && onBan && (
              <Tooltip
                content={
                  r.banned
                    ? t('Unban {group}: its releases count like the others again', { group: r.group })
                    : t('Ban {group}: its releases do not count', { group: r.group })
                }
              >
                <Button
                  variant="ghost"
                  size="icon"
                  className={cn('h-7 w-7', r.banned && 'text-destructive')}
                  aria-label={r.banned ? t('Unban {group}', { group: r.group }) : t('Ban {group}', { group: r.group })}
                  onClick={() => onBan(r.group!, !r.banned)}
                >
                  <ShieldBan />
                </Button>
              </Tooltip>
            )}
            {!r.mine &&
              (acceptable || isAccepted) &&
              onAccept &&
              (isAccepted ? (
                <Button variant="ghost" size="sm" className="h-7" onClick={() => onUnaccept?.(r.id, seasons[0]?.quality)}>
                  <Undo2 />
                  {t('Undo')}
                </Button>
              ) : (
                <Tooltip
                  content={
                    r.toAccept
                      ? t('This torrent of others is fine for {seasons}', { seasons: seasonRanges(r.toAccept) })
                      : t('This torrent of others is fine: the part is not missing')
                  }
                >
                  <Button variant="outline" size="sm" className="h-7" onClick={() => onAccept(r.id)}>
                    <ThumbsUp />
                    {t('Accept as is')}
                  </Button>
                </Tooltip>
              ))}
            {r.url && (
              <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
                <a href={r.url} target="_blank" rel="noreferrer" aria-label={t('Open on the tracker')}>
                  <ExternalLink />
                </a>
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The torrents of the part opened (issue #213): asked for when it opens, and again when its group
 * changes (a choice, a group banned, another check) keeping the ones shown meanwhile.
 */
function usePartTorrents(kind: Kind, g: Group | undefined, unit: number | null) {
  const [found, setFound] = useState<{ of: string; torrents: PartTorrents } | null>(null);
  const [failed, setFailed] = useState('');
  const of = g && unit !== null ? `${kind} ${g.key} ${unit}` : '';
  useEffect(() => {
    if (!g || unit === null) return;
    let stale = false;
    setFailed('');
    publishApi
      .partTorrents(kind, g.key, unit)
      .then(({ data }) => !stale && setFound({ of, torrents: data }))
      .catch((err) => !stale && setFailed(errorMessage(err)));
    return () => {
      stale = true;
    };
  }, [kind, g, unit, of]);
  return { torrents: found && found.of === of ? found.torrents : null, failed };
}

/** The torrents of a part while they are read, or why they were not. */
function TorrentsWait({ failed }: { failed: string }) {
  return failed ? <p className="text-sm text-destructive">{tr(failed)}</p> : <Skeleton className="h-16" />;
}

/** What the line says of a season on the tracker only in part: which episodes, by who has them, and which are missing. */
const episodesLine = ({ mine, others, missing }: NonNullable<Part['episodes']>) =>
  [
    mine.length > 0 && t('yours {episodes}', { episodes: episodeRanges(mine) }),
    others.length > 0 && t('others {episodes}', { episodes: episodeRanges(others) }),
    missing.length > 0 && t('missing {episodes}', { episodes: episodeRanges(missing) }),
  ]
    .filter(Boolean)
    .join(' · ');

/** What the line says of a series with a torrent accepted for some of its seasons (issue #266). */
const seasonsLine = ({ mine, accepted, others, missing }: SeasonsBy) =>
  [
    mine.length > 0 && t('yours {seasons}', { seasons: seasonRanges(mine) }),
    accepted.length > 0 && t('accepted {seasons}', { seasons: seasonRanges(accepted.map((a) => a.season)) }),
    others.length > 0 && t('others {seasons}', { seasons: seasonRanges(others) }),
    missing.length > 0 && t('missing {seasons}', { seasons: seasonRanges(missing) }),
  ]
    .filter(Boolean)
    .join(' · ');

/** What the line under a part says: its best version, or why it is missing. */
function partLine(p: Part, u: Unit) {
  const best = p.best;
  const q = best?.quality ?? '';
  if (p.seasonsBy && p.state !== 'mine' && (p.mark === 'accepted' ? !p.acceptedTorrent : !p.mark)) return seasonsLine(p.seasonsBy);
  if (p.mark === 'accepted') {
    const v = p.acceptedTorrent;
    return v ? t('accepted: {quality} from {group}', { quality: v.quality, group: v.group || t('unknown group') }) : t('a torrent of others accepted');
  }
  switch (p.state) {
    case 'mine':
      return t('yours: {quality}', { quality: q });
    case 'available':
      // Others fill what is missing of the user's episodes
      return [t('by others: {quality}', { quality: q }), p.episodes?.mine.length ? t('yours {episodes}', { episodes: episodeRanges(p.episodes.mine) }) : '']
        .filter(Boolean)
        .join(' · ');
    case 'below':
      return tn(u.torrents, 'at most {quality} · {n} torrent', 'at most {quality} · {n} torrents', { quality: q });
    case 'partial':
      if (p.episodes) return episodesLine(p.episodes);
      return tn(u.seasons?.length ?? 0, 'only {have} of {n} season on the tracker', 'only {have} of {n} seasons on the tracker', { have: p.seasons?.length ?? 0 });
    case 'banned':
      return t('{quality} only from {group}', { quality: q, group: best?.group || t('unknown group') });
    default:
      return t('no release on the tracker');
  }
}

/** A part in the view by part: a row that opens on the torrents and the choices. */
function PartItem({
  g,
  kind,
  p,
  open,
  onToggle,
  onMark,
  onBan,
  onThreshold,
  planned,
  onPlanned,
}: {
  g: Group;
  kind: Kind;
  p: Part;
  open: boolean;
  onToggle: () => void;
  onMark: (m: MarkInput, remove?: boolean) => void;
  onBan: (group: string, ban: boolean) => void;
  onThreshold: (u: Unit, own: Threshold | null) => void;
  planned: Set<number> | null;
  onPlanned: () => void;
}) {
  const { torrents, failed } = usePartTorrents(kind, g, open ? p.unit : null);
  const u = g.units.find((x) => x.number === p.unit);
  if (!u) return null;
  const look = partLook(p);
  const mine = p.state === 'mine';
  const tmdb = u.tmdbId ? `https://www.themoviedb.org/${kind === 'series-lists' ? 'tv' : 'movie'}/${u.tmdbId}` : '';
  return (
    <li id={`part-${p.unit}`} className="flex flex-col gap-2.5 border-b px-4 py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 flex-[1_1_280px] items-center gap-2.5 text-left">
          {open ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <span className="inline-flex w-36 shrink-0">
            <Tooltip content={t(look.hint)}>
              <Badge variant={look.badge} className="px-2 py-1 text-xs">
                {t(look.label)}
              </Badge>
            </Tooltip>
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-[15px] font-medium">
              {u.name}
              {kind !== 'series' && u.airDate && <span className="font-normal text-muted-foreground"> ({yearOf(u.airDate)})</span>}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {partLine(p, u)}
              {p.threshold && ` · ${t('own minimum: {value}', { value: thresholdLabel(p.threshold) || t('any quality') })}`}
            </span>
          </span>
        </button>
        <span className="flex items-center gap-1.5">
          {p.threshold && <Gauge className="h-3.5 w-3.5 text-primary" aria-label={t('Minimum quality of its own')} />}
          {!isSeriesKind(kind) && u.tmdbId > 0 && p.state !== 'mine' && !p.mark && (
            <FilmToPlanButton g={g} kind={kind} u={u} planned={planned?.has(u.tmdbId) ?? false} onPlanned={onPlanned} />
          )}
          {tmdb && (
            <Button variant="ghost" size="icon" className="h-8 w-8" asChild>
              <a href={tmdb} target="_blank" rel="noreferrer" aria-label={t('Open on TMDB')}>
                <ExternalLink />
              </a>
            </Button>
          )}
        </span>
      </div>
      {open && (
        <div className="ml-6 flex flex-col gap-2.5">
          {torrents ? (
            <TorrentTable
              refs={torrents.versions}
              accepted={p.mark === 'accepted' ? p.accepted : 0}
              onAccept={mine ? undefined : (id) => onMark({ group: g.key, action: 'accept', quality: '', unit: u.id, torrent: id })}
              bySeason={mine ? undefined : p.seasonsBy?.accepted}
              onUnaccept={(id) => onMark({ group: g.key, action: 'accept', quality: '', unit: u.id, torrent: id }, true)}
              onBan={onBan}
            />
          ) : (
            <TorrentsWait failed={failed} />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => onThreshold(u, p.threshold)}>
              <Gauge />
              {kind === 'series'
                ? t('Minimum quality of this season…')
                : kind === 'series-lists'
                  ? t('Minimum quality of this series…')
                  : t('Minimum quality of this film…')}
            </Button>
            {!mine &&
              (p.mark === 'ignored' ? (
                <Button variant="outline" size="sm" onClick={() => onMark({ group: g.key, action: 'ignore', quality: '', unit: u.id }, true)}>
                  <Undo2 />
                  {t('Stop ignoring')}
                </Button>
              ) : (
                <Tooltip content={t('Not missing: it does not count, in every quality')}>
                  <Button variant="ghost" size="sm" onClick={() => onMark({ group: g.key, action: 'ignore', quality: '', unit: u.id })}>
                    <EyeOff />
                    {t('Ignore')}
                  </Button>
                </Tooltip>
              ))}
          </div>
        </div>
      )}
    </li>
  );
}

/** A cell of the grid opened: a part in a quality row. */
type Opened = { unit: number; row: string };

/** The view by quality: a row for each quality the user uploaded the group in. */
function Grid({ g, kind, onOpen, onHideRow }: { g: Group; kind: Kind; onOpen: (o: Opened) => void; onHideRow: (row: Row, hide: boolean) => void }) {
  if (g.rows.length === 0) return <p className="p-4 text-sm text-muted-foreground">{t('No quality to show.')}</p>;
  return (
    <div className="overflow-x-auto p-4">
      <table className="text-xs">
        <thead>
          <tr>
            <th scope="col" className="pb-2 pr-3 text-left font-medium text-muted-foreground">
              {t('Quality')}
            </th>
            {g.units.map((u, i) => (
              <th key={u.number} scope="col" className="px-0.5 pb-2 font-medium text-muted-foreground" title={unitTitle(u, kind)}>
                {kind === 'series' ? `S${String(u.number).padStart(2, '0')}` : i + 1}
              </th>
            ))}
            <th scope="col" className="pb-2 pl-3 text-right font-medium text-muted-foreground">
              {t('To upload')}
            </th>
          </tr>
        </thead>
        <tbody>
          {g.rows.map((r) => (
            <tr key={r.quality.key} className={cn(r.hidden && 'opacity-50')}>
              <th scope="row" className="whitespace-nowrap py-0.5 pr-3 text-left font-normal">
                <span className="flex items-center gap-1.5">
                  <Tooltip content={r.hidden ? t('Show this quality again') : t('Hide this quality: it does not count')}>
                    <button
                      type="button"
                      onClick={() => onHideRow(r, !r.hidden)}
                      aria-label={r.hidden ? t('Show this quality again') : t('Hide this quality: it does not count')}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      {r.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </Tooltip>
                  {r.quality.label}
                </span>
              </th>
              {g.units.map((u) => {
                const c = r.cells.find((x) => x.unit === u.number);
                const look = c ? cellLook({ state: c.state as CellState, mark: c.mark }) : CELL_LOOK.absent;
                return (
                  <td key={u.number} className="px-0.5 py-0.5">
                    <Tooltip content={`${unitTitle(u, kind)}: ${t(look.label)}`}>
                      <button
                        type="button"
                        aria-label={`${unitTitle(u, kind)}: ${t(look.label)}`}
                        onClick={() => onOpen({ unit: u.number, row: r.quality.key })}
                        className={cn('block h-6 w-7 rounded transition-opacity hover:opacity-75', look.bar)}
                      />
                    </Tooltip>
                  </td>
                );
              })}
              <td className="pl-3 text-right tabular-nums">{r.hidden ? '–' : r.missing}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The colours of the bar; with many parts (the grid of squares) how many parts have each. */
function Legend({ g, kind, layout }: { g: Group; kind: Kind; layout: Layout }) {
  const looks =
    layout === 'parts'
      ? Object.values(PART_LOOK).flatMap((l) => (l !== PART_LOOK.partial || kind === 'series-lists' ? [l] : kind === 'series' ? [EPISODES_LOOK] : []))
      : Object.values(CELL_LOOK).filter((l) => l !== CELL_LOOK.partial || kind === 'series');
  const all = [...looks, MARK_LOOK.ignored];
  const pieces = barPieces(g, layout);
  const counts = new Map<string, number>();
  if (pieces.length > GRID_FROM) {
    for (const p of pieces) {
      const k = Object.values(MARK_LOOK).includes(p.look) ? MARK_LOOK.ignored.label : p.look.label;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {all.map((l) => (
        <span key={l.label} className="flex items-center gap-1.5" title={t(l.hint)}>
          <span className={cn('h-2.5 w-4 rounded-sm', l.bar)} />
          {l.label === MARK_LOOK.ignored.label ? t('Accepted, ignored or complete') : t(l.label)}
          {counts.size > 0 && <span className="font-medium tabular-nums text-foreground">{counts.get(l.label) ?? 0}</span>}
        </span>
      ))}
    </div>
  );
}

/** A cell of the grid opened: its torrents and the choices for that quality. */
function CellDialog({
  g,
  kind,
  opened,
  onClose,
  onMark,
  onBan,
}: {
  g: Group | undefined;
  kind: Kind;
  opened: Opened | null;
  onClose: () => void;
  onMark: (m: MarkInput, remove?: boolean) => void;
  onBan: (group: string, ban: boolean) => void;
}) {
  const { torrents, failed } = usePartTorrents(kind, g, opened?.unit ?? null);
  const unit = g?.units.find((u) => u.number === opened?.unit);
  const row = g?.rows.find((r) => r.quality.key === opened?.row);
  const cell = row?.cells.find((c) => c.unit === opened?.unit);
  const show = !!g && !!unit && !!row && !!cell;
  return (
    <Dialog open={show} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        {show && (
          <>
            <DialogHeader>
              <DialogTitle>
                {g.title} · {unitTitle(unit, kind)}
              </DialogTitle>
              <DialogDescription>
                {t(cellLook({ state: cell.state as CellState, mark: cell.mark }).hint)} · {row.quality.label}
              </DialogDescription>
            </DialogHeader>
            {cell.state === 'other_quality' && cell.qualities.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {cell.qualities.map((q) => (
                  <Badge key={q} variant="warning">
                    {q}
                  </Badge>
                ))}
              </div>
            )}
            {cell.mark && cell.mark !== 'complete' && cell.markQuality === '' && (
              <p className="text-xs text-muted-foreground">{t('Choice made for every quality, from the view by part.')}</p>
            )}
            {cell.seasonsBy && cell.state !== 'mine' && <p className="text-xs text-muted-foreground">{seasonsLine(cell.seasonsBy)}</p>}
            {torrents ? (
              <TorrentTable
                refs={torrents.cells[row.quality.key] ?? []}
                accepted={cell.mark === 'accepted' ? cell.accepted : 0}
                onAccept={
                  cell.state === 'mine' ? undefined : (id) => onMark({ group: g.key, action: 'accept', quality: row.quality.key, unit: unit.id, torrent: id })
                }
                bySeason={cell.state === 'mine' ? undefined : cell.seasonsBy?.accepted}
                onUnaccept={(id, quality) => onMark({ group: g.key, action: 'accept', quality: quality ?? cell.markQuality, unit: unit.id, torrent: id }, true)}
                onBan={onBan}
              />
            ) : (
              <TorrentsWait failed={failed} />
            )}
            {cell.state !== 'mine' && (
              <p className="text-xs text-muted-foreground">{t('"Accept as is" and "Ignore" here apply to {quality} only.', { quality: row.quality.label })}</p>
            )}
            <DialogFooter>
              {cell.state !== 'mine' &&
                (cell.mark === 'ignored' ? (
                  <Button variant="outline" onClick={() => onMark({ group: g.key, action: 'ignore', quality: cell.markQuality, unit: unit.id }, true)}>
                    <Undo2 />
                    {t('Stop ignoring')}
                  </Button>
                ) : (
                  <Button variant="outline" onClick={() => onMark({ group: g.key, action: 'ignore', quality: row.quality.key, unit: unit.id })}>
                    <EyeOff />
                    {t('Ignore')}
                  </Button>
                ))}
              <Button onClick={onClose}>{t('Close')}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The group chosen: its parts, or the grid by quality, and the choices on the whole group. */
/** Adds films of a saga or of a collection to the plan, with the group as where they come from. */
const addToPlan = (g: Group, kind: Kind, tmdbIds: number[]) =>
  planApi.addBulk({ tmdbIds, source: kind === 'sagas' ? 'saga' : 'list', sourceTitle: g.title }).then(({ data }) => data);

/** Adds one missing film of a saga or of a collection to the plan (issue #215); greyed out once it is there. */
function FilmToPlanButton({ g, kind, u, planned, onPlanned }: { g: Group; kind: Kind; u: Unit; planned: boolean; onPlanned: () => void }) {
  const [busy, setBusy] = useState(false);
  const title = unitTitle(u, kind);
  const add = async () => {
    setBusy(true);
    try {
      const data = await addToPlan(g, kind, [u.tmdbId]);
      if (data.errors.length > 0) toast.error(t('Not added to the plan'), { description: data.errors.map(tr).join(' · ') });
      else if (data.added > 0) toast.success(t('{title} added to the plan', { title }));
      else toast.info(t('{title} was in the plan already', { title }));
      onPlanned();
    } catch (err) {
      toast.error(t('Not added to the plan'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tooltip content={planned ? t('Already in the plan') : t('Add this film to the plan')}>
      {/* The span keeps the tooltip on the button greyed out */}
      <span>
        <Button variant="ghost" size="icon" className="h-8 w-8" disabled={busy || planned} onClick={add} aria-label={planned ? t('Already in the plan') : t('To the plan')}>
          {busy ? <Loader2 className="animate-spin" /> : planned ? <Check /> : <ListPlus />}
        </Button>
      </span>
    </Tooltip>
  );
}

/** Adds the missing films of a saga or of a collection to the plan (issue #206): those already there are left out. */
function ToPlanButton({ g, kind, planned, onPlanned }: { g: Group; kind: Kind; planned: Set<number> | null; onPlanned: () => void }) {
  const [busy, setBusy] = useState(false);
  const ids = [
    ...new Set(missingParts(g).map((p) => g.units.find((u) => u.number === p.unit)?.tmdbId ?? 0).filter((id) => id > 0 && !planned?.has(id))),
  ];
  if (g.completed || ids.length === 0) return null;
  const add = async () => {
    setBusy(true);
    try {
      const data = await addToPlan(g, kind, ids);
      toast.success(tn(data.added, '{n} film added to the plan', '{n} films added to the plan'), {
        description: [data.skipped > 0 && tn(data.skipped, '{n} was there already', '{n} were there already'), ...data.errors.map(tr)].filter(Boolean).join(' · ') || undefined,
      });
      onPlanned();
    } catch (err) {
      toast.error(t('Not added to the plan'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Tooltip content={t('Add the missing films to the plan: those already there are left out')}>
      <Button variant="outline" size="sm" disabled={busy} onClick={add}>
        {busy ? <Loader2 className="animate-spin" /> : <ListPlus />}
        {t('To the plan ({n})', { n: ids.length })}
      </Button>
    </Tooltip>
  );
}

function Detail({
  g,
  kind,
  layout,
  onLayout,
  onMark,
  onBan,
  onThreshold,
  planned,
  onPlanned,
}: {
  g: Group;
  kind: Kind;
  layout: Layout;
  onLayout: (l: Layout) => void;
  onMark: (m: MarkInput, remove?: boolean) => void;
  onBan: (group: string, ban: boolean) => void;
  onThreshold: (target: ThresholdTarget) => void;
  planned: Set<number> | null;
  onPlanned: () => void;
}) {
  const [open, setOpen] = useState<number | null>(null);
  const [cell, setCell] = useState<Opened | null>(null);
  useEffect(() => setOpen(null), [g.key]);
  const text = KIND_TEXT[kind];
  const link = isListKind(kind)
    ? { href: g.sourceUrl, label: 'MDBList' }
    : g.tmdbId
      ? { href: `https://www.themoviedb.org/${kind === 'series' ? 'tv' : 'collection'}/${g.tmdbId}`, label: 'TMDB' }
      : null;
  const pick = (unit: number) => {
    setOpen(unit);
    // The row of the part, once it is open
    requestAnimationFrame(() => document.getElementById(`part-${unit}`)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' }));
  };

  if (g.status !== 'ok') {
    return (
      <div className="flex flex-col gap-3 p-4">
        <h2 className="text-lg font-semibold">{g.title}</h2>
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {tr(g.note) || t('It cannot be checked')}
        </p>
        <p className="text-xs text-muted-foreground">{t('Your uploads it was made of:')}</p>
        <TorrentTable refs={g.mine} accepted={0} />
      </div>
    );
  }

  const parts = byPart(g, layout);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 border-b p-4">
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-1.5">
          <h2 className="text-lg font-semibold">
            {g.title}
            {g.year && <span className="font-normal text-muted-foreground"> ({g.year})</span>}
          </h2>
          <span className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
            <button
              type="button"
              onClick={() => onThreshold({ scope: 'group', group: g, kindLabel: t(text.one) })}
              className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/25"
            >
              <Gauge className="h-3.5 w-3.5" />
              {t('Minimum: {value}', { value: thresholdLabel(g.threshold) || t('any quality') })}
              {g.customThreshold && ` · ${t('its own')}`}
            </button>
            <span>
              {text.units(g.units.length)}
              {!isListKind(kind) && ` · ${t('by release date')}`}
            </span>
            {link?.href && (
              <a href={link.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                {link.label}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {g.searchUrl && (
              <a href={g.searchUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-foreground hover:underline">
                {t('Tracker')}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {g.parts !== null && (
            <div role="group" aria-label={t('View')} className="flex rounded-md border p-0.5">
              {(['parts', 'grid'] as Layout[]).map((l) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={layout === l}
                  onClick={() => onLayout(l)}
                  className={cn('rounded px-2 py-1 text-xs', layout === l ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:text-foreground')}
                >
                  {l === 'parts' ? t(text.byPart) : t('By quality')}
                </button>
              ))}
            </div>
          )}
          {!isSeriesKind(kind) && <ToPlanButton g={g} kind={kind} planned={planned} onPlanned={onPlanned} />}
          {g.completed ? (
            <Button variant="outline" size="sm" onClick={() => onMark({ group: g.key, action: 'complete' }, true)}>
              <Undo2 />
              {t('Not complete')}
            </Button>
          ) : (
            <Tooltip content={t('Nothing is missing as it is now: a new part out later counts again')}>
              <Button variant="outline" size="sm" onClick={() => onMark({ group: g.key, action: 'complete' })}>
                <CheckCheck />
                {t('Mark complete')}
              </Button>
            </Tooltip>
          )}
          {g.hidden ? (
            <Button variant="outline" size="sm" onClick={() => onMark({ group: g.key, action: 'hide', quality: '' }, true)}>
              <Eye />
              {t('Show')}
            </Button>
          ) : (
            <Tooltip content={t('Hide it from the list: it does not count')}>
              <Button variant="ghost" size="sm" onClick={() => onMark({ group: g.key, action: 'hide', quality: '' })}>
                <EyeOff />
                {t('Hide')}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-2 border-b px-4 py-3">
        <StatusBar g={g} layout={layout} size="detail" onPick={parts ? pick : undefined} />
        <Legend g={g} kind={kind} layout={parts ? 'parts' : 'grid'} />
      </div>
      {g.stale && (
        <p className="border-b px-4 py-2 text-xs text-muted-foreground">
          {t('Checked by an older version: the view by part comes with the next check.')}
        </p>
      )}
      {parts ? (
        <ul>
          {g.parts!.map((p) => (
            <PartItem
              key={p.unit}
              g={g}
              kind={kind}
              p={p}
              open={open === p.unit}
              onToggle={() => setOpen((o) => (o === p.unit ? null : p.unit))}
              onMark={onMark}
              onBan={onBan}
              onThreshold={(u, own) => onThreshold({ scope: 'part', group: g, unit: u.id, unitName: unitTitle(u, kind), own })}
              planned={planned}
              onPlanned={onPlanned}
            />
          ))}
        </ul>
      ) : (
        <Grid g={g} kind={kind} onOpen={setCell} onHideRow={(r, hide) => onMark({ group: g.key, action: 'hide', quality: r.quality.key }, !hide)} />
      )}
      <CellDialog g={g} kind={kind} opened={cell} onClose={() => setCell(null)} onMark={onMark} onBan={onBan} />
    </>
  );
}

/** What the check needs and what it is doing. */
function SetupStrip({ result, running }: { result: MissingResult | null; running: boolean }) {
  const status = useAppStore((s) => s.publishStatus);
  const missing = status?.missing ?? [];
  const check = status?.check ?? result?.state ?? null;
  const has = (...keys: string[]) => !keys.some((k) => missing.includes(k));
  const phases: Record<string, string> = {
    series: t('the series'),
    movies: t('the films'),
    sagas: t('the sagas'),
    lists: t('the lists'),
    'series lists': t('the lists of series'),
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Chip icon={Database} tone={has('TMDB_API_KEY') ? 'ok' : 'error'}>
        TMDB
      </Chip>
      <Chip icon={Server} tone={has('UNIT3D_URL', 'UNIT3D_API_KEY') ? 'ok' : 'error'}>
        {t('Tracker')}
      </Chip>
      <Chip icon={ListVideo} tone={status?.lists ? 'ok' : 'neutral'}>
        MDBList
      </Chip>
      {check?.lastError && (
        <Tooltip content={tr(check.lastError)}>
          <span>
            <Chip icon={TriangleAlert} tone="error">
              {t('The last check failed')}
            </Chip>
          </span>
        </Tooltip>
      )}
      <span className="text-xs text-muted-foreground">
        {running && check
          ? check.phase
            ? t('Checking {what}: {done}/{total}', { what: phases[check.phase] ?? check.phase, done: check.done, total: check.total })
            : t('Checking…')
          : [
              result?.checkAt && t('Checked every night at {time}', { time: result.checkAt }),
              check?.lastRunAt && t('last {ago}', { ago: timeAgo(check.lastRunAt) }),
            ]
              .filter(Boolean)
              .join(' · ')}
      </span>
    </div>
  );
}

export function MissingPage() {
  const status = useAppStore((s) => s.publishStatus);
  const admin = useIsAdmin();
  const [tab, setTab] = useState<Kind>('sagas');
  const [results, setResults] = useState<Partial<Record<Kind, MissingResult>>>({});
  const [failed, setFailed] = useState('');
  const [layouts, setLayouts] = useState<Record<Kind, Layout>>(() => Object.fromEntries(KINDS.map((k) => [k, 'parts'])) as Record<Kind, Layout>);
  const [selected, setSelected] = useState<Partial<Record<Kind, string>>>({});
  const [query, setQuery] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [threshold, setThreshold] = useState<ThresholdTarget | null>(null);
  const [bannedOpen, setBannedOpen] = useState(false);
  const [listsOpen, setListsOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  // The tab "To improve" (issue #206): the user's films that exist in a better version
  const [improving, setImproving] = useState(false);
  const [toImprove, setToImprove] = useState<number | null>(null);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (isKind(asked)) setTab(asked);
    if (asked === 'improve') setImproving(true);
    setLayouts(Object.fromEntries(KINDS.map((k) => [k, readLayout(k)])) as Record<Kind, Layout>);
  }, []);

  // The half of the page shown: "To improve" is a tab of the films
  const side: Side = improving ? 'films' : sideOf(tab);
  const [lastTab, setLastTab] = useState<Record<Side, Kind | 'improve'>>({ films: 'sagas', series: 'series' });
  const openSide = (to: Side) => {
    if (to === side) return;
    const k = lastTab[to];
    if (k === 'improve') openImprove();
    else openTab(k);
  };

  const openTab = (k: Kind) => {
    setTab(k);
    setLastTab((v) => ({ ...v, [sideOf(k)]: k }));
    setImproving(false);
    setQuery('');
    window.history.replaceState(null, '', `/publish/missing?tab=${k}`);
  };

  const openImprove = () => {
    setImproving(true);
    setLastTab((v) => ({ ...v, films: 'improve' }));
    setQuery('');
    window.history.replaceState(null, '', '/publish/missing?tab=improve');
  };

  const setLayout = (k: Kind, l: Layout) => {
    setLayouts((v) => ({ ...v, [k]: l }));
    try {
      localStorage.setItem(layoutKey(k), l);
    } catch {
      // not remembered
    }
  };

  const load = useCallback(async (k: Kind) => {
    try {
      const { data } = await publishApi.missing(k);
      setResults((r) => ({ ...r, [k]: data }));
      setFailed('');
    } catch (err) {
      setFailed(errorMessage(err));
    }
  }, []);
  const loadAll = useCallback(() => Promise.all(KINDS.map(load)), [load]);
  /** The group a choice was made on, as it is after it: the rest of the page stays as it is (issue #213). */
  const putGroup = (k: Kind, group: Group | null) => {
    if (!group) return void load(k);
    // It stays the one shown, even where the list puts it elsewhere
    setSelected((s) => ({ ...s, [k]: group.key }));
    setResults((r) => (r[k] ? { ...r, [k]: { ...r[k], groups: r[k].groups.map((g) => (g.key === group.key ? group : g)) } } : r));
  };

  const enabled = status?.enabled ?? false;
  const lastRunAt = status?.check?.lastRunAt ?? null;
  const running = status?.check?.running ?? false;
  useEffect(() => {
    if (!enabled) return;
    // The tab shown first, then the others: their counts can come a moment later
    const asked = new URLSearchParams(window.location.search).get('tab');
    const first: Kind = isKind(asked) ? asked : 'sagas';
    void load(first).then(() => Promise.all(KINDS.filter((k) => k !== first).map(load)));
  }, [enabled, lastRunAt, load]);

  // The films already in the plan: their "To the plan" is greyed out (issue #215)
  const [planned, setPlanned] = useState<Set<number> | null>(null);
  const loadPlanned = useCallback(() => {
    planApi
      .films()
      .then(({ data }) => setPlanned(new Set(data.tmdbIds)))
      .catch(() => setPlanned(null));
  }, []);
  useEffect(() => {
    if (enabled) loadPlanned();
  }, [enabled, loadPlanned]);

  const prowlarr = status?.prowlarr ?? false;
  const searchRun = status?.search?.lastRunAt ?? null;
  useEffect(() => {
    if (!enabled || !prowlarr) return setToImprove(null);
    planApi
      .improve()
      .then(({ data }) => setToImprove(data.films.filter((f) => !f.plan).length))
      .catch(() => setToImprove(null));
  }, [enabled, prowlarr, searchRun]);

  const result = results[tab] ?? null;
  const layout = layouts[tab];
  const text = KIND_TEXT[tab];

  const { shown, hidden, unverifiable } = useMemo(() => arrange(result?.groups ?? [], layout), [result, layout]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = showHidden ? [...shown, ...hidden] : shown;
    if (!q) return all;
    return all.filter((g) => g.title.toLowerCase().includes(q) || g.units.some((u) => u.name.toLowerCase().includes(q)));
  }, [shown, hidden, showHidden, query]);
  const current =
    [...shown, ...hidden, ...unverifiable].find((g) => g.key === selected[tab]) ?? filtered[0] ?? unverifiable[0] ?? null;

  const counts = Object.fromEntries(
    KINDS.map((k) => [k, arrange(results[k]?.groups ?? [], layouts[k]).shown.filter((g) => !g.completed && missingIn(g, layouts[k]) > 0).length])
  ) as Record<Kind, number>;

  const mark = async (m: MarkInput, remove = false) => {
    try {
      const { data } = await (remove ? publishApi.deleteMark(tab, m) : publishApi.setMark(tab, m));
      putGroup(tab, data.group);
    } catch (err) {
      toast.error(t('Choice not saved'), { description: errorMessage(err) });
    }
  };

  const ban = async (group: string, banned: boolean) => {
    const list = result?.bannedGroups ?? [];
    try {
      await publishApi.saveBanned(banned ? [...list, group] : list.filter((g) => g.toLowerCase() !== group.toLowerCase()));
      await loadAll();
      toast.success(banned ? t('{group} banned', { group }) : t('{group} no longer banned', { group }));
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
    }
  };

  const checkNow = async () => {
    setAsking(true);
    try {
      await publishApi.check();
      toast.success(t('Check started'));
    } catch (err) {
      toast.error(t('The check did not start'), { description: errorMessage(err) });
    } finally {
      setAsking(false);
    }
  };

  const saveThreshold = async (own: Threshold | null, othersCount?: boolean) => {
    if (!threshold) return;
    if (threshold.scope === 'kind') {
      await publishApi.savePrefs(tab, { ...(own ?? { type: '', resolution: '', lang: '' }), othersCount: othersCount ?? false });
      await load(tab);
    } else {
      const unit = threshold.scope === 'part' ? threshold.unit : 0;
      const m: MarkInput = { group: threshold.group.key, action: 'threshold', unit };
      const { data } = await (own ? publishApi.setMark(tab, { ...m, threshold: own }) : publishApi.deleteMark(tab, m));
      putGroup(tab, data.group);
    }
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
          <EmptyState
            icon={SearchX}
            title={t('Publishing is off')}
            description={t('Set PUBLISH_ENABLED=true in the backend environment to check the missing films of what you upload.')}
          />
        </Card>
      </div>
    );
  }

  const prefs = result?.prefs;
  return (
    <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
      <PageHeader
        title={tx('page', 'Missing')}
        description={t(
          'The films and the series you uploaded, apart: on the left the sagas, series and collections with a bar that tells how they stand; on the right the one chosen, part by part, with the torrents found and your choices.'
        )}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              className={cn(improving && 'hidden')}
              disabled={!prefs}
              onClick={() => prefs && setThreshold({ scope: 'kind', kindLabel: t(text.noun).toLowerCase(), othersCount: prefs.othersCount })}
            >
              <Gauge />
              {t('Minimum quality')}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setBannedOpen(true)}>
              <Ban />
              {t('Banned groups')}
            </Button>
            {isListKind(tab) && !improving && (
              <Button variant="outline" size="sm" onClick={() => setListsOpen(true)}>
                <ListVideo />
                {t('Lists')}
              </Button>
            )}
            <Button size="sm" onClick={checkNow} disabled={asking || running || status.missing.length > 0}>
              {running || asking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
              {t('Check now')}
            </Button>
          </>
        }
      />

      <SetupStrip result={result} running={running} />

      {status.missing.length > 0 && (
        <Card className="flex flex-wrap items-center justify-between gap-3 border-warning/40 bg-warning/10 p-4 text-sm">
          <span className="flex items-start gap-2 text-warning">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {t('The check needs: {list}', { list: status.missing.map(settingLabel).join(', ') })}
          </span>
          {admin ? (
            <Button size="sm" variant="outline" asChild>
              <Link href="/settings?tab=publish">
                <Settings2 />
                {t('Open the settings')}
              </Link>
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground">{t('Ask an administrator to complete the publishing settings.')}</span>
          )}
        </Card>
      )}

      {failed && !result && (
        <Card className="border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{tr(failed)}</Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label={t('Films or series')} className="flex rounded-lg border bg-muted/40 p-0.5">
          {(['films', 'series'] as Side[]).map((sd) => {
            const active = sd === side;
            const n = SIDE_KINDS[sd].reduce((sum, k) => sum + counts[k], 0);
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
                <span className={cn('text-xs tabular', !active && n > 0 && 'font-semibold text-warning')}>{n}</span>
              </button>
            );
          })}
        </div>
        <div role="tablist" aria-label={side === 'films' ? t('Missing films') : t('Missing series')} className="flex gap-1 overflow-x-auto scrollbar-thin">
          {SIDE_KINDS[side].map((k) => {
            const active = k === tab && !improving;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => openTab(k)}
                className={cn(
                  'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                  active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )}
              >
                {t(KIND_TEXT[k].noun)}
                <span className={cn('text-xs tabular opacity-80', counts[k] > 0 && !active && 'font-semibold text-warning opacity-100')}>
                  {counts[k]}
                </span>
              </button>
            );
          })}
          {prowlarr && side === 'films' && (
            <button
              type="button"
              role="tab"
              aria-selected={improving}
              onClick={openImprove}
              className={cn(
                'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                improving ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              )}
            >
              {t('To improve')}
              {toImprove !== null && (
                <span className={cn('text-xs tabular opacity-80', toImprove > 0 && !improving && 'font-semibold text-warning opacity-100')}>{toImprove}</span>
              )}
            </button>
          )}
        </div>
        </div>
        <label className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border px-3 text-muted-foreground">
          <Search className="h-4 w-4 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={improving ? t('Search a film…') : t(text.search)}
            aria-label={improving ? t('Search a film…') : t(text.search)}
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden"
          />
        </label>
      </div>

      {improving ? (
        <ImprovePanel query={query} />
      ) : !result ? (
        <Skeleton className="h-96" />
      ) : result.groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={SearchX}
            title={result.checkedAt ? t(text.empty) : t('Not checked yet')}
            description={
              result.checkedAt
                ? undefined
                : t('The first check runs at {time}, or now with "Check now".', { time: result.checkAt })
            }
            action={
              isListKind(tab) ? (
                <Button size="sm" variant="outline" onClick={() => setListsOpen(true)}>
                  <ListVideo />
                  {t('Follow a list')}
                </Button>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          <Card className="flex flex-col">
            <div className="flex flex-col gap-1 p-2">
              {filtered.length === 0 && <p className="p-3 text-sm text-muted-foreground">{t('Nothing matches the search.')}</p>}
              {filtered.map((g) => (
                <GroupCard
                  key={g.key}
                  g={g}
                  kind={tab}
                  layout={layout}
                  active={current?.key === g.key}
                  onClick={() => setSelected((s) => ({ ...s, [tab]: g.key }))}
                />
              ))}
              {unverifiable.length > 0 && (
                <>
                  <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Not checkable')}</p>
                  {unverifiable.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      aria-current={current?.key === g.key}
                      onClick={() => setSelected((s) => ({ ...s, [tab]: g.key }))}
                      className={cn(
                        'flex items-center gap-2 rounded-md border px-3 py-2 text-left text-sm',
                        current?.key === g.key ? 'border-primary/40 bg-accent' : 'border-transparent hover:bg-accent/60'
                      )}
                    >
                      <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-warning" />
                      <span className="truncate">{g.title}</span>
                    </button>
                  ))}
                </>
              )}
            </div>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2.5 text-xs text-muted-foreground">
              <span>
                {[
                  t('the complete ones at the bottom'),
                  unverifiable.length > 0 && t('not checkable: {n}', { n: unverifiable.length }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              {hidden.length > 0 && (
                <button type="button" className="hover:text-foreground hover:underline" onClick={() => setShowHidden((v) => !v)}>
                  {showHidden ? t('Leave out the hidden ones') : t('Show the hidden ones ({n})', { n: hidden.length })}
                </button>
              )}
            </div>
          </Card>
          <Card className="min-w-0 overflow-hidden">
            {current ? (
              <Detail
                g={current}
                kind={tab}
                layout={layout}
                onLayout={(l) => setLayout(tab, l)}
                onMark={mark}
                onBan={ban}
                onThreshold={setThreshold}
                planned={planned}
                onPlanned={loadPlanned}
              />
            ) : (
              <EmptyState icon={SearchX} title={t('Choose one on the left')} />
            )}
          </Card>
        </div>
      )}

      <ThresholdDialog
        open={threshold !== null}
        onOpenChange={(o) => !o && setThreshold(null)}
        target={threshold}
        kindThreshold={prefs ?? { type: '', resolution: '', lang: '' }}
        types={result?.types ?? []}
        resolutions={result?.resolutions ?? []}
        onSave={saveThreshold}
      />
      <BannedGroupsDialog open={bannedOpen} onOpenChange={setBannedOpen} groups={result?.bannedGroups ?? []} onSaved={loadAll} />
      <ListsDialog
        open={listsOpen}
        onOpenChange={setListsOpen}
        sources={[...(results.lists?.sources ?? []), ...(results['series-lists']?.sources ?? [])]}
        groups={{ movie: results.lists?.groups ?? [], show: results['series-lists']?.groups ?? [] }}
        disabledReason={results.lists?.listsDisabledReason ?? results['series-lists']?.listsDisabledReason ?? ''}
        side={side}
        onChanged={(m) => {
          void load('lists');
          void load('series-lists');
          if (m) openTab(listKindOf(m));
        }}
      />
    </div>
  );
}
