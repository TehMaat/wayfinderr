'use client';

// The series of the Plan page (issue #236): a card per season with a square per episode, and above
// them the series found in the folder, which nothing touches until they are added.
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowRight, EyeOff, FileQuestion, FolderInput, ListChecks, Loader2, MoreHorizontal, Package, Pause, Play, Plus, RotateCcw, Search, Settings2, Trash2, TriangleAlert, Tv, Upload as UploadIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState } from '@/components/empty-state';
import { Input, Label } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { uploadPaused } from '@/lib/actions';
import { useIsAdmin } from '@/lib/auth';
import { Dv5Answers, Dv5Problem } from '@/components/publish/dv5-question';
import { JoinInfo } from '@/components/publish/join-info';
import { AFTER_LABEL, episodeCode, joinReason, joinStep, joinWarnings, METHOD_HINT, METHOD_LABEL, SERIES_AFTER, SERIES_METHOD, seriesApi, type Episode, type EpisodeState, type FoundSeries, type PlanSeries, type Season, type SeriesAfter, type SeriesMethod, type SeriesResult, type Show } from '@/lib/series';
import { useAppStore } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { t, tk, tn, tr } from '@/lib/i18n';

/** Each state of an episode: its name and the look of its square. */
const LOOK: Record<EpisodeState, { label: string; square: string }> = {
  released: { label: tk('On the tracker'), square: 'border-success bg-success text-success-foreground' },
  uploaded: { label: tk('Uploaded'), square: 'border-success/50 bg-success/15 text-success' },
  working: { label: tk('In progress'), square: 'border-primary bg-primary/20 text-primary' },
  paused: { label: tk('Waits for you'), square: 'border-warning bg-warning/20 text-warning' },
  waiting: { label: tk('In the folder'), square: 'border-info/50 bg-info/10 text-info' },
  joining: { label: tk('Being joined'), square: 'border-primary/60 border-dashed bg-primary/10 text-primary' },
  asked: { label: tk('In Dolby Vision 5: what to do?'), square: 'border-warning border-dashed bg-warning/10 text-warning' },
  half: { label: tk('Waits for its other version'), square: 'border-info border-dashed bg-info/5 text-info' },
  unjoined: { label: tk('Not joined'), square: 'border-destructive border-dashed bg-destructive/10 text-destructive' },
  skipped: { label: tk('Skipped'), square: 'border-warning/50 border-dashed bg-warning/5 text-warning' },
  failed: { label: tk('Failed'), square: 'border-destructive bg-destructive/15 text-destructive' },
  gone: { label: tk('Removed from the history'), square: 'border-border bg-muted text-muted-foreground' },
  missing: { label: tk('Not arrived'), square: 'border-dashed border-muted-foreground/50 text-muted-foreground' },
  upcoming: { label: tk('Not out yet'), square: 'border-transparent bg-muted/40 text-muted-foreground/60' },
};
const STATES = Object.keys(LOOK) as EpisodeState[];
/** The states with something to read under the squares. */
const TOLD: EpisodeState[] = ['skipped', 'failed', 'gone', 'paused', 'joining', 'unjoined'];
/** The states of an episode still to be joined for Dolby Vision 8.1 (issue #238). */
const TO_JOIN: EpisodeState[] = ['half', 'joining', 'unjoined'];

/** What there is to know of an episode: its message, or how its join goes. */
const toldOf = (e: Episode): string => {
  if (e.join && e.state === 'joining') return joinStep(e.join);
  if (e.join && e.state === 'unjoined') return joinReason(e.join);
  return [e.message, ...joinWarnings(e.join)].filter(Boolean).join(' · ');
};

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
function EpisodeSquare({ season, e, pack, reload }: { season: number; e: Episode; pack: boolean; reload: () => void }) {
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
            {[t(look.label), e.service, e.airDate && t('out on {date}', { date: e.airDate })].filter(Boolean).join(' · ')}
          </p>
          {toldOf(e) && <p className={cn('wrap-break-word', ['half', 'joining'].includes(e.state) ? 'text-muted-foreground' : 'text-warning')}>{toldOf(e)}</p>}
          <JoinInfo join={e.join} />
          {e.filename && <p className="break-all font-mono text-[11px] text-muted-foreground">{e.upload?.releaseName ?? e.filename}</p>}
        </div>
        {(e.upload || e.state === 'gone' || TO_JOIN.includes(e.state)) && <DropdownMenuSeparator />}
        {e.state === 'unjoined' && (
          <DropdownMenuItem onSelect={() => act(() => seriesApi.joinAgain(e.fileId!), t('Not joined'))}>
            <RotateCcw />
            {t('Try joining again')}
          </DropdownMenuItem>
        )}
        {TO_JOIN.includes(e.state) && (
          <DropdownMenuItem onSelect={() => act(() => seriesApi.goAlone(e.fileId!), t('Not started'))}>
            <Play />
            {t('Go on without DV 8.1')}
          </DropdownMenuItem>
        )}
        {e.state === 'paused' && e.upload && (
          <DropdownMenuItem onSelect={() => uploadPaused(e.upload!.id).then(reload)}>
            <UploadIcon />
            {pack ? t('Upload the pack') : t('Upload it')}
          </DropdownMenuItem>
        )}
        {e.state === 'gone' && e.fileId && (
          <DropdownMenuItem onSelect={() => act(() => seriesApi.startFile(e.fileId!), t('Not started'))}>
            <Play />
            {pack ? t('Wait for the pack again') : t('Start it again')}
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

type Defaults = { after: SeriesAfter; method: SeriesMethod };

const inSettings = (label: string) => t('As in the settings ({what})', { what: t(label).toLowerCase() });

type Option<T extends string> = { value: T | null; label: string; hint?: string };

/** One of a few choices, each with a line that says what it does. */
function Choices<T extends string>({ name, legend, value, options, onChange }: { name: string; legend: string; value: T | null; options: Option<T>[]; onChange: (value: T | null) => void }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-3 text-sm font-medium">{legend}</legend>
      {options.map((c) => (
        <label key={c.value ?? 'default'} className="flex cursor-pointer items-start gap-2.5 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-primary/10">
          <input type="radio" name={name} checked={value === c.value} onChange={() => onChange(c.value)} className="mt-1 accent-primary" />
          <span>
            {c.label}
            {c.hint && <span className="block text-xs text-muted-foreground">{c.hint}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
const methods = (first: string): Option<SeriesMethod>[] => [{ value: null, label: first }, ...SERIES_METHOD.map((m) => ({ value: m, label: t(METHOD_LABEL[m]), hint: t(METHOD_HINT[m]) }))];
const afters = (by: Defaults): Option<SeriesAfter>[] => [{ value: null, label: inSettings(AFTER_LABEL[by.after]) }, ...SERIES_AFTER.map((a) => ({ value: a, label: t(AFTER_LABEL[a]) }))];

/** Whether the two versions of each episode are joined (issue #238). */
function JoinSwitch({ checked, disabled, onChange }: { checked: boolean; disabled: string; onChange: (on: boolean) => void }) {
  return (
    <div className="flex items-start gap-3 rounded-md border px-3 py-2 text-sm">
      <div className="min-w-0 flex-1">
        <Label htmlFor="series-dv">{t('Join for Dolby Vision 8.1')}</Label>
        <p className="text-xs text-muted-foreground">
          {t('Each episode waits for two files, one with Dolby Vision and one HDR10 or HDR10+ from the same service: Dyadrr makes them into one, without re-encoding.')}
        </p>
        {disabled && <p className="text-xs text-warning">{tr(disabled)}</p>}
      </div>
      <Switch id="series-dv" checked={checked} disabled={Boolean(disabled) && !checked} onCheckedChange={onChange} />
    </div>
  );
}

/** How a series goes, and one season of it that does otherwise. */
function ChangeDialog({ s, season, byDefault, joinDisabled, onClose, reload }: { s: PlanSeries; season: Season | null; byDefault: Defaults; joinDisabled: string; onClose: () => void; reload: () => void }) {
  const [method, setMethod] = useState(s.method);
  const [own, setOwn] = useState(season?.ownMethod ?? null);
  const [after, setAfter] = useState(s.after);
  const [dv, setDv] = useState(s.dv);
  const [ownDv, setOwnDv] = useState(season?.ownDv ?? null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      // The season first: it is the one that can be refused
      if (season && (own !== season.ownMethod || ownDv !== season.ownDv)) {
        await seriesApi.updateSeason(s.id, season.season, { ...(own !== season.ownMethod && { method: own }), ...(ownDv !== season.ownDv && { dv: ownDv }) });
      }
      if (method !== s.method || after !== s.after || dv !== s.dv) await seriesApi.update(s.id, { method, after, ...(dv !== s.dv && { dv }) });
      onClose();
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
    reload();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{showTitle(s)}</DialogTitle>
          <DialogDescription>{t('What already went stays as it is; what waits follows the new choice.')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Choices name="series-method" legend={t('How the series goes')} value={method} options={methods(inSettings(METHOD_LABEL[byDefault.method]))} onChange={(v) => setMethod(v)} />
          {season && (
            <Choices
              name="season-method"
              legend={t('Season {n}', { n: season.season })}
              value={own}
              options={methods(season.season === 0 ? t('As the specials (one by one)') : t('As the series ({what})', { what: t(METHOD_LABEL[method ?? byDefault.method]).toLowerCase() }))}
              onChange={(v) => setOwn(v)}
            />
          )}
          <Choices name="series-after" legend={t('When an episode or a pack is ready')} value={after} options={afters(byDefault)} onChange={(v) => setAfter(v)} />
          <JoinSwitch checked={dv} disabled={joinDisabled} onChange={setDv} />
          {season && (
            <Choices
              name="season-dv"
              legend={t('DV 8.1 in season {n}', { n: season.season })}
              value={ownDv === null ? null : ownDv ? 'yes' : 'no'}
              options={[
                { value: null, label: t('As the series ({what})', { what: dv ? t('joined') : t('not joined') }) },
                ...(joinDisabled && !ownDv ? [] : [{ value: 'yes' as const, label: t('Join its two versions') }]),
                { value: 'no' as const, label: t('Do not join') },
              ]}
              onChange={(v) => setOwnDv(v === null ? null : v === 'yes')}
            />
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const short = (e: Episode) => `E${String(e.episode).padStart(2, '0')}`;

/** The pack of a season: what it waits for, or where it is. */
function PackLine({ s, season, reload }: { s: PlanSeries; season: Season; reload: () => void }) {
  const act = useAct(reload);
  const { pack } = season;
  if (!pack) {
    const waited = season.episodes.filter((e) => season.waitsFor.includes(e.episode));
    const list = (state: EpisodeState) => waited.filter((e) => e.state === state);
    const [missing, upcoming, gone] = [list('missing'), list('upcoming'), list('gone')];
    const toJoin = waited.filter((e) => TO_JOIN.includes(e.state));
    const asked = list('asked');
    const last = upcoming.map((e) => e.airDate).sort().pop();
    const parts = [
      missing.length > 0 && t('not arrived: {list}', { list: missing.map(short).join(', ') }),
      upcoming.length > 0 && (last ? t('not out yet: {list}, the last on {date}', { list: upcoming.map(short).join(', '), date: last }) : t('not out yet: {list}', { list: upcoming.map(short).join(', ') })),
      toJoin.length > 0 && t('to be joined for DV 8.1: {list}', { list: toJoin.map(short).join(', ') }),
      asked.length > 0 && t('your answer on the Dolby Vision 5: {list}', { list: asked.map(short).join(', ') }),
      gone.length > 0 && t('removed from the history: {list}', { list: gone.map(short).join(', ') }),
    ].filter(Boolean);
    return (
      <div className="flex flex-col gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm sm:flex-row sm:items-center">
        <p className="min-w-0 flex-1">
          <span className="font-medium text-warning">{t('The pack waits')}</span>{' '}
          <span className="text-muted-foreground">{season.listed ? parts.join(' · ') : t('for TMDB to say which episodes the season has')}</span>
        </p>
        <Button size="sm" variant="outline" onClick={() => act(() => seriesApi.updateSeason(s.id, season.season, { method: 'single' }), t('Not saved'))}>
          {t('Go on with single episodes')}
        </Button>
      </div>
    );
  }
  const { state, message, upload } = pack;
  return (
    <div className={cn('flex flex-col gap-2 rounded-md border px-3 py-2 text-sm sm:flex-row sm:items-center', state === 'paused' && 'border-warning/40 bg-warning/10')}>
      <p className="min-w-0 flex-1 wrap-break-word">
        <Package className="mr-1.5 inline h-4 w-4 align-text-bottom text-muted-foreground" />
        <span className="font-medium">{tn(pack.files, 'Pack of {n} file', 'Pack of {n} files')}</span>
        <span className={cn(state === 'failed' ? 'text-destructive' : ['paused', 'skipped'].includes(state) ? 'text-warning' : 'text-muted-foreground')}>
          {' · '}
          {t(LOOK[state].label)}
          {upload.status === 'UPLOADING' && ` ${upload.progress}%`}
        </span>
        {message && message !== tr('The pack is ready: it waits for you') && <span className="block text-xs text-muted-foreground">{message}</span>}
        {upload.releaseName && <span className="block break-all font-mono text-[11px] text-muted-foreground">{upload.releaseName}</span>}
      </p>
      <div className="flex gap-2">
        {state === 'paused' && (
          <Button size="sm" onClick={() => uploadPaused(upload.id).then(reload)}>
            <UploadIcon />
            {t('Upload the pack')}
          </Button>
        )}
        <Button size="sm" variant="outline" asChild>
          <Link href={uploadHref(upload.id)}>
            {t('Open the upload')}
            <ArrowRight />
          </Link>
        </Button>
      </div>
    </div>
  );
}

/** The episodes of a season in Dolby Vision profile 5 (issue #286): asked once, the answer is of the season. */
function Dv5Line({ s, season, joinDisabled, reload }: { s: PlanSeries; season: Season; joinDisabled: string; reload: () => void }) {
  const act = useAct(reload);
  const asked = season.episodes.filter((e) => e.state === 'asked');
  if (!asked.length) return null;
  return (
    <div className="flex flex-col gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm lg:flex-row lg:items-center">
      <p className="min-w-0 flex-1">
        <span className="font-medium text-warning">{t('In Dolby Vision profile 5: {list}.', { list: asked.map(short).join(', ') })}</span>{' '}
        <span className="text-muted-foreground">
          {t('Where there is no Dolby Vision the colours are wrong. Wait for the HDR10 version of each episode, to join the two, or publish them as they are? The answer holds for the whole season.')}
        </span>
        <Dv5Problem problem={joinDisabled} />
      </p>
      <Dv5Answers problem={joinDisabled} onAnswer={(wait) => act(() => seriesApi.updateSeason(s.id, season.season, { dv: wait }), t('Not saved'))} />
    </div>
  );
}

function SeasonCard({ s, season, byDefault, joinDisabled, reload, onRemove }: { s: PlanSeries; season: Season | null; byDefault: Defaults; joinDisabled: string; reload: () => void; onRemove: () => void }) {
  const [changing, setChanging] = useState(false);
  const act = useAct(reload);
  const method = season?.method ?? s.method ?? byDefault.method;
  const inPack = (e: Episode) => Boolean(season?.pack && e.upload?.id === season.pack.upload.id);
  // One that just waits says it with its colour: only another reason is told
  const told = season?.episodes.filter((e) => !inPack(e) && (TOLD.includes(e.state) || toldOf(e)) && e.message !== tr('The episode is ready: it waits for you')) ?? [];
  const waiting = (season?.episodes ?? []).filter((e) => e.state === 'paused' && e.upload && !inPack(e));
  const arrived = season?.episodes.filter((e) => e.state !== 'missing' && e.state !== 'upcoming').length ?? 0;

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
              {t(METHOD_LABEL[method])}
              {!s.method && !season?.ownMethod && ` · ${t('default')}`}
            </Badge>
            <Badge variant="outline">
              {t('When ready: {what}', { what: t(AFTER_LABEL[s.after ?? byDefault.after]).toLowerCase() })}
              {!s.after && ` · ${t('default')}`}
            </Badge>
            {(season?.dv ?? s.dv) && <Badge variant="outline">DV 8.1</Badge>}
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
            <DropdownMenuItem onSelect={() => setChanging(true)}>
              <Settings2 />
              {t('Change how it goes…')}
            </DropdownMenuItem>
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
            <EpisodeSquare key={e.episode} season={season.season} e={e} pack={season.method === 'pack' || inPack(e)} reload={reload} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t('No episode has arrived yet: the first one to land in the folder starts on its own.')}</p>
      )}

      {season && <Dv5Line s={s} season={season} joinDisabled={joinDisabled} reload={reload} />}
      {season && (season.pack || season.method === 'pack') && <PackLine s={s} season={season} reload={reload} />}
      {season && season.chosen !== season.method && (
        <p className="text-xs text-muted-foreground">{t('It goes on one by one: some of its episodes already went on their own, so no pack can be made.')}</p>
      )}

      {told.length > 0 && (
        <ul className="space-y-1 border-t pt-3 text-xs">
          {told.map((e) => (
            <li key={e.episode} className="flex min-h-7 items-center gap-2">
              <span className="shrink-0 font-medium tabular">{episodeCode(season!.season, e.episode)}</span>
              <span className={cn('shrink-0', ['failed', 'unjoined'].includes(e.state) ? 'text-destructive' : ['gone', 'waiting', 'half', 'joining'].includes(e.state) ? 'text-muted-foreground' : 'text-warning')}>{t(LOOK[e.state].label)}</span>
              <span className="min-w-0 flex-1 wrap-break-word text-muted-foreground">
                {toldOf(e)}
                {TO_JOIN.includes(e.state) && <JoinInfo join={e.join} />}
              </span>
              {['half', 'unjoined'].includes(e.state) && (
                <Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={() => act(() => seriesApi.goAlone(e.fileId!), t('Not started'))}>
                  {t('Go on without DV 8.1')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {changing && <ChangeDialog s={s} season={season} byDefault={byDefault} joinDisabled={joinDisabled} onClose={() => setChanging(false)} reload={reload} />}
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
  joinDisabled,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  found: FoundSeries | null;
  byDefault: Defaults;
  joinDisabled: string;
  onAdded: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Show[] | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState('');
  const [show, setShow] = useState<Show | null>(null);
  const [after, setAfter] = useState<SeriesAfter | null>(null);
  const [method, setMethod] = useState<SeriesMethod | null>(null);
  const [dv, setDv] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery(found && !found.tmdb ? found.title : '');
    setResults(null);
    setError('');
    setShow(found?.tmdb ?? null);
    setAfter(null);
    setMethod(null);
    setDv(false);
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
      await seriesApi.add({ tmdbId: show.tmdbId, after, method, dv, nameKey: found?.key });
      toast.success(t('{title} added to the plan', { title: show.title }));
      onAdded();
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Series not added'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Add a series to the plan')}</DialogTitle>
          <DialogDescription>{t('From then on its episodes that arrive in the WEB-DL folder are renamed and sent, one by one or a season at a time.')}</DialogDescription>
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

          <Choices name="series-method" legend={t('How the series goes')} value={method} options={methods(inSettings(METHOD_LABEL[byDefault.method]))} onChange={(v) => setMethod(v)} />
          <Choices name="series-after" legend={t('When an episode or a pack is ready')} value={after} options={afters(byDefault)} onChange={(v) => setAfter(v)} />
          <JoinSwitch checked={dv} disabled={joinDisabled} onChange={setDv} />

          {found && !dv && (
            <p className="rounded-md border border-info/40 bg-info/10 p-3 text-sm text-info">
              {(method ?? byDefault.method) === 'pack'
                ? tn(found.files.length, '{n} episode is already in the folder: it waits for the rest of its season.', '{n} episodes are already in the folder: they go once their season is complete.')
                : tn(found.files.length, '{n} episode is already in the folder: it starts now.', '{n} episodes are already in the folder: they start now.')}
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
  const busy = data?.series.some((s) => s.seasons.some((x) => x.episodes.some((e) => e.state === 'working' || e.state === 'joining'))) ?? false;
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
              {t('Found in the WEB-DL folder ({n})', { n: data.found.length })}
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
              className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-hidden"
            />
          </label>
        </div>
      )}

      {empty ? (
        <Card>
          <EmptyState
            icon={ListChecks}
            title={t('No series in the plan')}
            description={t('Add a series: its WEB-DL episodes are then renamed and sent as they arrive in the WEB-DL folder.')}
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
            <SeasonCard key={`${s.id}-${season?.season ?? ''}`} s={s} season={season} byDefault={data} joinDisabled={data.joinDisabled} reload={reload} onRemove={() => setRemoving(s)} />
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
        byDefault={data}
        joinDisabled={data.joinDisabled}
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
