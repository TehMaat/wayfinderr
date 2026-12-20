'use client';

import { useEffect, useMemo, useState } from 'react';
import { Clapperboard, Cpu, Disc3, FolderSearch, Languages, ListX, PackageOpen, RefreshCw, Timer, Trash2, Wrench } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { Chip } from '@/components/chip';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { RipChooseDialog } from '@/components/rip-choose-dialog';
import { RipExclusionsDialog } from '@/components/rip-exclusions-dialog';
import { RipTable } from '@/components/rip-table';
import { SelectionBar } from '@/components/selection';
import { clearSkippedRips, removeRips } from '@/lib/actions';
import { useSelection } from '@/lib/selection';
import { languageName, matchesRipFilter, RIP_FILTERS, UNPACK_DISKS, type RipFilter } from '@/lib/rips';
import { useAppStore, type Rip, type RipperStatus } from '@/lib/store';
import { cn, formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { toast } from 'sonner';

// The runner and the TMDB key change outside Wayfinderr: refresh while the page is open
const STATUS_REFRESH_MS = 30_000;

/** Where RAR archives get unpacked, and why only there */
function UnpackChip({ unpack }: { unpack: NonNullable<RipperStatus['unpack']> }) {
  if (!unpack.unrar) {
    return (
      <Chip icon={PackageOpen} tone="warning">
        {t('unrar not found')}<span className="opacity-80">{t('· RAR archives can\'t be unpacked')}</span>
      </Chip>
    );
  }
  const free = unpack.disks.map((d) => t('{formatBytes} free on {value}', { formatBytes: formatBytes(d.freeBytes, 1), value: UNPACK_DISKS[d.disk] })).join(', ');
  const both = unpack.disks.length > 1;
  const why = both
    ? t('Each archive is unpacked on the disk with more free space left afterwards')
    : unpack.downloadsWritable
      ? t('The downloads are on the watch folder disk')
      : t('The downloads folder is read-only: mount <downloads>/.wayfinderr writable to unpack there too');
  return (
    <Tooltip
      content={
        <span>
          {why}
          {free && (
            <>
              <br />
              {free}
            </>
          )}
        </span>
      }
    >
      <span>
        <Chip icon={PackageOpen} tone="ok">
          {t('RAR →')}{' '}{both ? t('downloads or watch folder disk') : t('watch folder disk')}
        </Chip>
      </span>
    </Tooltip>
  );
}

/** The tools for ripping without MakeMKV when it fails */
function RemuxChip({ remux }: { remux: NonNullable<RipperStatus['remux']> }) {
  const bluRay = remux.mkvmerge;
  const dvd = remux.dvd;
  const what = [bluRay && (remux.sevenZip ? t('Blu-ray (folders and ISO)') : t('Blu-ray folders')), dvd && 'DVD'].filter(Boolean).join(', ');
  const missing = [
    !remux.mkvmerge && t('mkvmerge (Blu-ray)'),
    !remux.sevenZip && t('7-Zip (ISO images)'),
    !remux.dvd && t('ffmpeg with DVD support'),
  ].filter(Boolean);
  return (
    <Tooltip
      content={
        <span>
          {t('When MakeMKV fails, “Rip without MakeMKV” remuxes unencrypted discs with mkvmerge or ffmpeg')}{missing.length > 0 && (
            <>
              <br />
              {t('Not found:')}{' '}{missing.join(', ')}
            </>
          )}
        </span>
      }
    >
      <span>
        <Chip icon={Wrench} tone={what ? 'ok' : 'warning'}>
          {what ? t('Without MakeMKV: {what}', { what }) : t('Rip without MakeMKV unavailable')}
        </Chip>
      </span>
    </Tooltip>
  );
}

function SetupStrip({ status }: { status: RipperStatus }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status.runnerAlive ? (
        <Chip icon={Cpu} tone="ok">
          {t('MakeMKV runner online')}</Chip>
      ) : (
        <Chip icon={Cpu} tone="error">
          {t('MakeMKV runner offline')}<span className="opacity-80">{t('· The wayfinderr-makemkv container is not running')}</span>
        </Chip>
      )}
      {status.tmdbConfigured ? (
        <Chip icon={Clapperboard} tone="ok">
          {t('TMDB configured')}</Chip>
      ) : (
        <Chip icon={Clapperboard} tone="warning">
          {t('TMDB not configured')}<span className="opacity-80">{t('· set TMDB_API_KEY')}</span>
        </Chip>
      )}
      <Tooltip content="Audio and subtitle tracks kept in the rip">
        <span>
          <Chip icon={Languages}>{t('{languageName} + original', { languageName: languageName(status.language) })}</Chip>
        </span>
      </Tooltip>
      <Tooltip content="Shorter titles (extras, trailers) are ignored">
        <span>
          <Chip icon={Timer}>{t('Titles ≥ {round} min', { round: Math.round(status.minLength / 60) })}</Chip>
        </span>
      </Tooltip>
      {status.unpack && <UnpackChip unpack={status.unpack} />}
      {status.remux && <RemuxChip remux={status.remux} />}
    </div>
  );
}

const isSkipped = (r: Rip) => r.status === 'SKIPPED';

export default function RipsPage() {
  const rips = useAppStore((s) => s.rips);
  const loaded = useAppStore((s) => s.ripsLoaded);
  const status = useAppStore((s) => s.ripStatus);
  const [filter, setFilter] = useState<RipFilter>('ALL');
  const [choosingId, setChoosingId] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [exclusionsOpen, setExclusionsOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);

  // /rips?filter=attention (dashboard callout) opens that list; /rips?rip=<id> (a film of the
  // plan, issue #212) shows that rip among all of them, highlighted for a few seconds
  const [highlight, setHighlight] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get('filter') === 'attention') setFilter('ATTENTION');
    if (q.get('rip')) setHighlight(q.get('rip'));
    if (q.has('filter') || q.has('rip')) window.history.replaceState(null, '', '/rips');
  }, []);
  useEffect(() => {
    if (!highlight || !loaded) return;
    if (!rips.some((r) => r.id === highlight)) {
      toast.info(t('This rip is no longer in the list'));
      setHighlight(null);
      return;
    }
    // The table and the cards are both in the page, one hidden: scroll to the one shown
    const row = [...document.querySelectorAll<HTMLElement>(`[data-rip="${CSS.escape(highlight)}"]`)].find((el) => el.offsetParent !== null);
    row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const timer = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(timer);
    // Once, when the list is there
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight, loaded]);

  useEffect(() => {
    const load = () => useAppStore.getState().loadRips();
    load();
    const timer = setInterval(load, STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, []);

  const counts = useMemo(
    () =>
      Object.fromEntries(RIP_FILTERS.map((f) => [f.value, rips.filter((r) => matchesRipFilter(r, f.value)).length])) as Record<
        RipFilter,
        number
      >,
    [rips]
  );
  const filtered = useMemo(() => rips.filter((r) => matchesRipFilter(r, filter)), [rips, filter]);
  // Only skipped rips can be removed from the list (the backend refuses the others)
  const selection = useSelection(filtered, isSkipped);
  const choosing = rips.find((r) => r.id === choosingId) ?? null;

  const openChoose = (rip: Rip) => {
    setChoosingId(rip.id);
    setDialogOpen(true);
  };

  const refresh = async () => {
    setRefreshing(true);
    await useAppStore.getState().loadRips();
    setRefreshing(false);
  };

  return (
    // Takes the whole page: the list scrolls on its own, under the setup
    <div className="flex flex-col gap-5 p-4 md:h-full md:p-6">
      <PageHeader
        title={t('Rips')}
        description={t('Film discs (ISO, Blu-ray, DVD) downloaded by qBittorrent are ripped with MakeMKV into the watch folder. RAR archives are unpacked first: the disc inside is ripped, an .mkv is uploaded.')}
        actions={
          <>
            {status && (
              <Tooltip content="Folders never searched and discs never ripped">
                <Button variant="outline" size="sm" onClick={() => setExclusionsOpen(true)}>
                  <ListX />
                  {t('Exclusions')}{status.exclusions.length + (status.ignoredFolders?.length ?? 0) > 0 && (
                    <span className="text-xs tabular text-muted-foreground">
                      {status.exclusions.length + (status.ignoredFolders?.length ?? 0)}
                    </span>
                  )}
                </Button>
              </Tooltip>
            )}
            <Tooltip content="Refresh">
              <Button variant="ghost" size="icon" onClick={refresh} aria-label={t('Refresh')}>
                <RefreshCw className={cn(refreshing && 'animate-spin')} />
              </Button>
            </Tooltip>
          </>
        }
      />

      {!loaded ? (
        <Skeleton className="h-7 w-full max-w-xl" />
      ) : status?.enabled ? (
        <SetupStrip status={status} />
      ) : (
        <Card>
          <EmptyState
            icon={Disc3}
            title={t('Automatic ripping is off')}
            description={
              <>
                {t('Set')}{' '}<code className="font-mono">RIP_ENABLED=true</code> {' '}{t('and mount the downloads folder on the backend.')}</>
            }
            className="py-8"
          />
        </Card>
      )}

      {(!loaded || status?.enabled || rips.length > 0) && (
        <Card className="flex flex-col overflow-hidden md:min-h-0">
          <div className="flex shrink-0 gap-1 overflow-x-auto border-b p-2 scrollbar-thin">
            {RIP_FILTERS.map((f) => {
              const active = filter === f.value;
              const count = counts[f.value] ?? 0;
              return (
                <button
                  key={f.value}
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                    active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {f.label}
                  <span
                    className={cn(
                      'text-xs tabular opacity-80',
                      f.value === 'ATTENTION' && count > 0 && !active && 'font-semibold text-warning opacity-100'
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
            {filter === 'SKIPPED' && counts.SKIPPED > 0 && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => setClearOpen(true)}
              >
                <Trash2 />
                {t('Clear skipped')}</Button>
            )}
          </div>

          {!loaded ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            rips.length > 0 ? (
              <EmptyState
                icon={FolderSearch}
                title={t('Nothing in this list')}
                action={
                  <Button variant="outline" size="sm" onClick={() => setFilter('ALL')}>
                    {t('Show all')}</Button>
                }
              />
            ) : (
              <EmptyState
                icon={Disc3}
                title={t('No discs yet')}
                description={t('ISO files, Blu-ray (BDMV) or DVD (VIDEO_TS) folders and RAR archives that appear in the downloads show up here.')}
              />
            )
          ) : (
            <>
              {selection.ids.length > 0 && (
                <SelectionBar
                  count={selection.ids.length}
                  noun={['rip', 'rips']}
                  actionLabel={t('Remove from list')}
                  onAction={() => setRemoveOpen(true)}
                  onClear={selection.clear}
                />
              )}
              <RipTable rips={filtered} onChoose={openChoose} selection={selection} highlight={highlight} />
            </>
          )}
        </Card>
      )}

      <RipChooseDialog rip={choosing} open={dialogOpen && Boolean(choosing)} onOpenChange={setDialogOpen} />
      <RipExclusionsDialog open={exclusionsOpen} onOpenChange={setExclusionsOpen} />
      <ConfirmDialog
        open={clearOpen}
        onOpenChange={setClearOpen}
        title={t('Clear skipped rips?')}
        description={
          <>
            {counts.SKIPPED === 1 ? t('The skipped rip is') : t('The {SKIPPED} skipped rips are', { SKIPPED: counts.SKIPPED })} {' '}{t('removed from the list. The files in the downloads are not touched, and these discs are not listed again.')}</>
        }
        confirmLabel={t('Clear')}
        onConfirm={clearSkippedRips}
      />
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={selection.ids.length === 1 ? t('Remove 1 skipped rip?') : t('Remove {count} skipped rips?', { count: selection.ids.length })}
        description={t('They are removed from the list. The files in the downloads are not touched, and these discs are not listed again.')}
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          await removeRips(selection.ids);
          selection.clear();
        }}
      />
    </div>
  );
}
