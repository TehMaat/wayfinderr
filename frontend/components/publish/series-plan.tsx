'use client';

// The series of the Plan page (issue #236): a card per season with a square per episode, and above
// them the series found in the folder, which nothing touches until they are added.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowRight, EyeOff, FileQuestion, FolderInput, ListChecks, Loader2, MoreHorizontal, Pause, Play, Plus, Search, Settings2, Trash2, TriangleAlert, Tv, Upload as UploadIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { uploadPaused } from '@/lib/actions';
import { useIsAdmin } from '@/lib/auth';
import { AFTER_LABEL, episodeCode, SERIES_AFTER, seriesApi, type Episode, type EpisodeState, type FoundSeries, type PlanSeries, type Season, type SeriesAfter, type SeriesResult, type Show } from '@/lib/series';
import { useAppStore } from '@/lib/store';
import { cn, errorMessage, formatDate } from '@/lib/utils';
import { t, tk, tn, tr } from '@/lib/i18n';

/** Each state of an episode: its name and the look of its square. */
const LOOK: Record<EpisodeState, { label: string; square: string }> = {
  released: { label: tk('On the tracker'), square: 'border-success bg-success text-success-foreground' },
  uploaded: { label: tk('Uploaded'), square: 'border-success/50 bg-success/15 text-success' },
  working: { label: tk('In progress'), square: 'border-primary bg-primary/20 text-primary' },
  paused: { label: tk('Waits for you'), square: 'border-warning bg-warning/20 text-warning' },
  waiting: { label: tk('In the folder'), square: 'border-info/50 bg-info/10 text-info' },
  skipped: { label: tk('Skipped'), square: 'border-warning/50 border-dashed bg-warning/5 text-warning' },
  failed: { label: tk('Failed'), square: 'border-destructive bg-destructive/15 text-destructive' },
  gone: { label: tk('Removed from the history'), square: 'border-border bg-muted text-muted-foreground' },
  missing: { label: tk('Not arrived'), square: 'border-dashed border-muted-foreground/50 text-muted-foreground' },
  upcoming: { label: tk('Not out yet'), square: 'border-transparent bg-muted/40 text-muted-foreground/60' },
};
const STATES = Object.keys(LOOK) as EpisodeState[];
/** The states with something to read under the squares. */
const TOLD: EpisodeState[] = ['skipped', 'failed', 'gone', 'paused'];

const showTitle = (s: Pick<Show, 'title' | 'year'>) => (s.year ? `${s.title} (${s.year})` : s.title);
const uploadHref = (id: string) => `/uploads/${id}`;

/** Runs an action, says what went wrong and reads the page again. */
const useAct = (reload: () => void) => async (work: () => Promise<unknown>, failed: string) => {
  try {
    await work();
  } catch (err) {
    toast.error(failed, { description: errorMessage(err) });
  }
  reload();
};

/** An episode: a square with what it is and what can be done with it. */
function EpisodeSquare({ season, e, reload }: { season: number; e: Episode; reload: () => void }) {
  const act = useAct(reload);
  const look = LOOK[e.state];
  const code = episodeCode(season, e.episode);
  const label = [code, e.title].filter(Boolean).join(' · ');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={`${label}: ${t(look.label)}`}
          aria-label={`${label}: ${t(look.label)}`}
          className={cn('flex h-8 w-10 items-center justify-center rounded border text-xs font-medium tabular transition-opacity hover:opacity-80', look.square)}
        >
          {`E${String(e.episode).padStart(2, '0')}`}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-xs">
        <div className="space-y-0.5 px-2 py-1.5 text-xs">
          <p className="text-sm font-medium">{label}</p>
          <p className="text-muted-foreground">
            {[t(look.label), e.service, e.airDate && t('out on {date}', { date: formatDate(e.airDate) })].filter(Boolean).join(' · ')}
          </p>
          {e.message && <p className="break-words text-warning">{e.message}</p>}
          {e.filename && <p className="break-all font-mono text-[11px] text-muted-foreground">{e.upload?.releaseName ?? e.filename}</p>}
        </div>
        {(e.upload || e.state === 'gone') && <DropdownMenuSeparator />}
        {e.state === 'paused' && e.upload && (
          <DropdownMenuItem onSelect={() => uploadPaused(e.upload!.id).then(reload)}>
            <UploadIcon />
            {t('Upload it')}
          </DropdownMenuItem>
        )}
        {e.state === 'gone' && e.fileId && (
          <DropdownMenuItem onSelect={() => act(() => seriesApi.startFile(e.fileId!), t('Not started'))}>
            <Play />
            {t('Start it again')}
          </DropdownMenuItem>
        )}
        {e.upload && (
          <DropdownMenuItem asChild>
            <Link href={uploadHref(e.upload.id)}>
              <ArrowRight />
              {t('Open the upload')}
            </Link>
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SeasonCard({ s, season, byDefault, reload, onRemove }: { s: PlanSeries; season: Season | null; byDefault: SeriesAfter; reload: () => void; onRemove: () => void }) {
  const act = useAct(reload);
  // One that just waits says it with its colour: only another reason is told
  const told = season?.episodes.filter((e) => TOLD.includes(e.state) && e.message !== tr('The episode is ready: it waits for you')) ?? [];
  const waiting = (season?.episodes ?? []).filter((e) => e.state === 'paused' && e.upload);
  const arrived = season?.episodes.filter((e) => e.state !== 'missing' && e.state !== 'upcoming').length ?? 0;
  const setAfter = (after: SeriesAfter | null) => act(() => seriesApi.setAfter(s.id, after), t('Not saved'));

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          <Tv className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">
            <a href={`https://www.themoviedb.org/tv/${s.tmdbId}`} target="_blank" rel="noreferrer" className="hover:text-primary hover:underline">
              {s.title}
            </a>
            {s.year && <span className="font-normal text-muted-foreground"> ({s.year})</span>}
            {season && <span className="font-normal text-muted-foreground"> · {t('Season {n}', { n: season.season })}</span>}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {season?.services.map((x) => (
              <Badge key={x} variant="secondary">
                {x}
              </Badge>
            ))}
            <Badge variant="outline">
              {t('When ready: {what}', { what: t(AFTER_LABEL[s.after ?? byDefault]).toLowerCase() })}
              {!s.after && ` · ${t('default')}`}
            </Badge>
            {season && (
              <span className="text-xs text-muted-foreground tabular">{t('{n} of {total} episodes arrived', { n: arrived, total: season.episodes.length })}</span>
            )}
          </div>
        </div>
        {waiting.length > 1 && (
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              for (const e of waiting) await uploadPaused(e.upload!.id, true);
              reload();
            }}
          >
            <UploadIcon />
            {tn(waiting.length, 'Upload {n} episode', 'Upload {n} episodes')}
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('Actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <p className="px-2 py-1.5 text-xs text-muted-foreground">{t('When an episode of the series is ready')}</p>
            <DropdownMenuItem onSelect={() => setAfter(null)} disabled={s.after === null}>
              {t('As in the settings ({what})', { what: t(AFTER_LABEL[byDefault]).toLowerCase() })}
            </DropdownMenuItem>
            {SERIES_AFTER.map((a) => (
              <DropdownMenuItem key={a} onSelect={() => setAfter(a)} disabled={s.after === a}>
                {t(AFTER_LABEL[a])}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={onRemove}>
              <Trash2 />
              {t('Remove from the plan…')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {season ? (
        <div className="flex flex-wrap gap-1.5">
          {season.episodes.map((e) => (
            <EpisodeSquare key={e.episode} season={season.season} e={e} reload={reload} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No episode has arrived yet: the first one to land in the folder starts on its own.')}</p>
      )}

      {told.length > 0 && (
        <ul className="space-y-1 border-t pt-3 text-xs">
          {told.map((e) => (
            <li key={e.episode} className="flex gap-2">
              <span className="shrink-0 font-medium tabular">{episodeCode(season!.season, e.episode)}</span>
              <span className={cn('shrink-0', e.state === 'failed' ? 'text-destructive' : e.state === 'gone' ? 'text-muted-foreground' : 'text-warning')}>{t(LOOK[e.state].label)}</span>
              <span className="min-w-0 break-words text-muted-foreground">{e.message}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function FoundRow({ f, disabled, reload, onAdd }: { f: FoundSeries; disabled: boolean; reload: () => void; onAdd: () => void }) {
  const act = useAct(reload);
  const codes = f.files.map((x) => x.code);
  return (
    <li className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{f.tmdb ? showTitle(f.tmdb) : f.title}</p>
        <p className="text-xs text-muted-foreground">
          {[
            tn(f.files.length, '{n} episode', '{n} episodes'),
            codes.slice(0, 4).join(', ') + (codes.length > 4 ? '…' : ''),
            [...new Set(f.files.map((x) => x.service).filter(Boolean))].join(', '),
            !f.tmdb && t('to be chosen on TMDB'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      <div className="flex gap-2">
        <Button size="sm" onClick={onAdd} disabled={disabled}>
          <Plus />
          {t('Add to the plan…')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => act(() => seriesApi.ignore(f.key, true), t('Not saved'))}>
          <EyeOff />
          {t('Ignore')}
        </Button>
      </div>
    </li>
  );
}

/** Adds a series: one found in the folder, or one searched on TMDB before its episodes arrive. */
export function AddSeriesDialog({
  open,
  onOpenChange,
  found,
  byDefault,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  found: FoundSeries | null;
  byDefault: SeriesAfter;
  onAdded: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Show[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Show | null>(null);
  const [after, setAfter] = useState<SeriesAfter | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery(found && !found.tmdb ? found.title : '');
    setResults(null);
    setError('');
    setShow(found?.tmdb ?? null);
    setAfter(null);
  }, [open, found]);

  // On TMDB, a moment after the user stops typing
  useEffect(() => {
    const q = query.trim();
    setResults(null);
    setError('');
    if (!open || show || !q) return;
    let late = false;
    const timer = setTimeout(async () => {
      setLooking(true);
      try {
        const { data } = await seriesApi.search(q);
        if (!late) setResults(data);
      } catch (err) {
        if (!late) setError(errorMessage(err));
      } finally {
        setLooking(false);
      }
    }, 400);
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [open, show, query]);

  const add = async () => {
    if (!show) return;
    setBusy(true);
    try {
      await seriesApi.add({ tmdbId: show.tmdbId, after, nameKey: found?.key });
      toast.success(t('{title} added to the plan', { title: show.title }));
      onAdded();
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Series not added'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const choices: { value: SeriesAfter | null; label: string }[] = [
    { value: null, label: t('As in the settings ({what})', { what: t(AFTER_LABEL[byDefault]).toLowerCase() }) },
    ...SERIES_AFTER.map((a) => ({ value: a, label: t(AFTER_LABEL[a]) })),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Add a series to the plan')}</DialogTitle>
          <DialogDescription>{t('From then on each of its episodes that arrives in the series folder is renamed and sent on its own.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {show ? (
            <div className="flex items-center gap-3 rounded-md border p-3">
              <div className="flex h-12 w-10 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                <Tv className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {show.title} {show.year && <span className="font-normal text-muted-foreground">({show.year})</span>}
                </p>
                {show.originalTitle && show.originalTitle !== show.title && <p className="truncate text-xs text-muted-foreground">{show.originalTitle}</p>}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setShow(null);
                  if (!query) setQuery(found?.title ?? '');
                }}
              >
                {t('Not this one?')}
              </Button>
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="series-query">{t('The series')}</Label>
              <Input id="series-query" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus placeholder={t('Its title…')} />
              {looking && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t('Looking it up on TMDB…')}
                </p>
              )}
              {error && <p className="text-sm text-destructive">{error}</p>}
              {results?.length === 0 && !looking && <p className="text-sm text-muted-foreground">{t('No series with this title on TMDB.')}</p>}
              {results && results.length > 0 && (
                <ul className="max-h-60 divide-y overflow-y-auto rounded-md border scrollbar-thin">
                  {results.map((r) => (
                    <li key={r.tmdbId}>
                      <button type="button" onClick={() => setShow(r)} className="w-full px-3 py-2 text-left text-sm hover:bg-accent">
                        {r.title} {r.year && <span className="text-muted-foreground">({r.year})</span>}
                        {r.originalTitle && r.originalTitle !== r.title && <span className="block truncate text-xs text-muted-foreground">{r.originalTitle}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <fieldset className="space-y-1.5">
            <legend className="mb-1.5 text-sm font-medium">{t('When an episode is ready')}</legend>
            {choices.map((c) => (
              <label key={c.value ?? 'default'} className="flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10">
                <input type="radio" name="series-after" checked={after === c.value} onChange={() => setAfter(c.value)} className="accent-primary" />
                {c.label}
              </label>
            ))}
          </fieldset>

          {found && (
            <p className="rounded-md border border-info/40 bg-info/10 p-3 text-sm text-info">
              {tn(found.files.length, '{n} episode is already in the folder: it starts now.', '{n} episodes are already in the folder: they start now.')}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={add} disabled={!show || busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t('Add to the plan')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The series of the plan, read here and again as they change. */
export function useSeries(enabled: boolean) {
  const tick = useAppStore((s) => s.seriesTick);
  const [data, setData] = useState<SeriesResult | null>(null);
  const [failed, setFailed] = useState('');
  const reload = useCallback(async () => {
    try {
      setData((await seriesApi.list()).data);
      setFailed('');
    } catch (err) {
      setFailed(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    if (enabled) reload();
  }, [enabled, tick, reload]);
  const busy = data?.series.some((s) => s.seasons.some((x) => x.episodes.some((e) => e.state === 'working'))) ?? false;
  useEffect(() => {
    if (!enabled || !busy) return;
    const timer = setInterval(reload, 15_000);
    return () => clearInterval(timer);
  }, [enabled, busy, reload]);
  return { data, failed, reload };
}

export function SeriesPlan({ state, adding, onAdding }: { state: ReturnType<typeof useSeries>; adding: boolean; onAdding: (open: boolean) => void }) {
  const { data, failed, reload } = state;
  const admin = useIsAdmin();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<FoundSeries | null>(null);
  const [removing, setRemoving] = useState<PlanSeries | null>(null);

  const cards = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.series ?? [])
      .filter((s) => !q || s.title.toLowerCase().includes(q) || s.originalTitle.toLowerCase().includes(q))
      .flatMap((s) => (s.seasons.length ? [...s.seasons].reverse().map((season) => ({ s, season: season as Season | null })) : [{ s, season: null }]));
  }, [data, query]);
  const shownStates = useMemo(() => {
    const present = new Set(cards.flatMap((c) => c.season?.episodes.map((e) => e.state) ?? []));
    return STATES.filter((x) => present.has(x));
  }, [cards]);

  if (failed && !data) return <Card className="border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{tr(failed)}</Card>;
  if (!data) return <Skeleton className="h-96" />;

  const settingsLink = admin && (
    <Button size="sm" variant="outline" asChild>
      <Link href="/settings?tab=series">
        <Settings2 />
        {t('Open the settings')}
      </Link>
    </Button>
  );
  const empty = data.series.length === 0;

  return (
    <div className="space-y-4">
      {(data.folder.error || data.disabled) && (
        <Card className="flex items-start gap-2 border-warning/40 bg-warning/10 p-4 text-sm text-warning">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            {data.folder.error && <p>{t('No episode arrives: {why}', { why: tr(data.folder.error) })}</p>}
            {data.disabled && <p>{tr(data.disabled)}</p>}
          </div>
        </Card>
      )}

      {data.found.length > 0 && (
        <Card className="space-y-3 border-info/40 p-4">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <FolderInput className="h-4 w-4 text-info" />
              {t('Found in the series folder ({n})', { n: data.found.length })}
            </h2>
            <p className="text-xs text-muted-foreground">{t('Their files stay as they are until you add the series.')}</p>
          </div>
          <ul className="divide-y">
            {data.found.map((f) => (
              <FoundRow
                key={f.key}
                f={f}
                disabled={Boolean(data.disabled)}
                reload={reload}
                onAdd={() => {
                  setFound(f);
                  onAdding(true);
                }}
              />
            ))}
          </ul>
        </Card>
      )}

      {data.unread.length > 0 && (
        <Card className="space-y-3 border-warning/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <FileQuestion className="h-4 w-4 text-warning" />
                {t('Names not understood ({n})', { n: data.unread.length })}
              </h2>
              <p className="text-xs text-muted-foreground">
                {t('They do not follow the template of the file names:')} <code className="rounded bg-muted px-1">{data.template}</code>
              </p>
            </div>
            {settingsLink}
          </div>
          <ul className="space-y-1 font-mono text-xs text-muted-foreground">
            {data.unread.map((f) => (
              <li key={f.id} className="break-all">
                {f.filename}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!empty && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {shownStates.map((x) => (
              <li key={x} className="flex items-center gap-1.5">
                <span className={cn('h-3 w-3 rounded-sm border', LOOK[x].square)} />
                {t(LOOK[x].label)}
              </li>
            ))}
          </ul>
          <label className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border px-3 text-muted-foreground">
            <Search className="h-4 w-4 shrink-0" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('Search the series…')}
              aria-label={t('Search the series…')}
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
            />
          </label>
        </div>
      )}

      {empty ? (
        <Card>
          <EmptyState
            icon={ListChecks}
            title={t('No series in the plan')}
            description={t('Add a series: its WEB-DL episodes are then renamed and sent as they arrive in the series folder.')}
            action={
              <Button size="sm" onClick={() => onAdding(true)} disabled={Boolean(data.disabled)}>
                <Plus />
                {t('Add series…')}
              </Button>
            }
          />
        </Card>
      ) : cards.length === 0 ? (
        <Card>
          <EmptyState icon={ListChecks} title={t('Nothing matches the search.')} />
        </Card>
      ) : (
        <div className="space-y-3">
          {cards.map(({ s, season }) => (
            <SeasonCard key={`${s.id}-${season?.season ?? ''}`} s={s} season={season} byDefault={data.after} reload={reload} onRemove={() => setRemoving(s)} />
          ))}
        </div>
      )}

      {data.ignored.length > 0 && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Pause className="h-3.5 w-3.5" />
          {t('Ignored: {list}', { list: data.ignored.map((f) => f.tmdb?.title ?? f.title).join(', ') })}
          {admin && (
            <Link href="/settings?tab=series" className="text-primary hover:underline">
              {t('Change it in the settings')}
            </Link>
          )}
        </p>
      )}

      <AddSeriesDialog
        open={adding}
        onOpenChange={(o) => {
          onAdding(o);
          if (!o) setFound(null);
        }}
        found={found}
        byDefault={data.after}
        onAdded={reload}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('Remove {title} from the plan?', { title: removing?.title ?? '' })}
        description={t('Its files and its uploads stay as they are; the next episodes wait in the folder.')}
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await seriesApi.remove(removing.id);
          } catch (err) {
            toast.error(t('Not removed'), { description: errorMessage(err) });
          }
          await reload();
        }}
      />
    </div>
  );
}
