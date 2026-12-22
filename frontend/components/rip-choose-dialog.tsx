'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, Captions, Combine, ExternalLink, Info, Loader2, Repeat, RotateCcw, Save, ScanSearch, Search, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Tooltip } from '@/components/ui/tooltip';
import { RipJoinDialog } from '@/components/rip-join-dialog';
import { RIP_STATUS_META } from '@/components/status-badge';
import { retryRip, ripAgain } from '@/lib/actions';
import { ripsApi } from '@/lib/api';
import { canJoin, languageCodes, languageName, otherAudioLanguages, ripName, tmdbUrl } from '@/lib/rips';
import { VERSIONS } from '@/lib/release';
import { useAppStore, type DiscStream, type DiscTitle, type Rip, type RipAgainChoice, type TmdbMovie } from '@/lib/store';
import { cn, errorMessage, formatBytes, formatRuntime } from '@/lib/utils';
import { t } from '@/lib/i18n';

const CHOOSABLE = ['NEEDS_ATTENTION', 'FAILED', 'SKIPPED'];
const UNSET_VERSION = '__unset';
const OTHER_VERSION = '__other';

/** The select's value for a version: one of the list, none, other (free text) or not chosen */
const versionChoice = (v: string | null) =>
  v === null ? UNSET_VERSION : v === '' || VERSIONS.includes(v) ? v : OTHER_VERSION;

const filmOf = (rip: Rip): TmdbMovie | null =>
  rip.tmdbId
    ? {
        id: rip.tmdbId,
        title: rip.title ?? rip.downloadName,
        originalTitle: rip.originalTitle ?? '',
        originalLanguage: rip.originalLanguage ?? '',
        year: rip.year,
      }
    : null;

const channelLayout = (channels?: number) => (channels ? (channels > 2 ? `${channels - 1}.1` : `${channels}.0`) : null);

function SectionTitle({ children, hint }: { children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function RadioDot({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border',
        checked ? 'border-primary' : 'border-muted-foreground/40'
      )}
    >
      {checked && <span className="h-2 w-2 rounded-full bg-primary" />}
    </span>
  );
}

/** One chip per language (commentary apart), green when kept as Italian, blue as the original language */
function LanguageChips({
  icon: Icon,
  streams,
  kept,
  original,
}: {
  icon: typeof AudioLines;
  streams: DiscStream[];
  kept: string[];
  original: string[];
}) {
  const groups = useMemo(() => {
    const map = new Map<string, DiscStream[]>();
    for (const s of streams) {
      const key = `${s.lang ?? 'und'}|${s.commentary ? 'c' : ''}`;
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map.values()];
  }, [streams]);

  return (
    <div className="flex min-w-0 items-start gap-2">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      {groups.length === 0 ? (
        <span className="text-xs text-muted-foreground">{t('None')}</span>
      ) : (
        <div className="flex flex-wrap gap-1">
          {groups.map((group) => {
            const first = group[0];
            const lang = first.lang ?? 'und';
            const variant = kept.includes(lang) ? 'success' : original.includes(lang) ? 'info' : 'secondary';
            const details = group
              .map((s) => [s.codec, channelLayout(s.channels), s.forced && 'forced'].filter(Boolean).join(' '))
              .filter(Boolean);
            return (
              <Tooltip
                key={`${lang}${first.commentary}`}
                content={
                  <>
                    {first.langName ?? lang}
                    {first.commentary && ' (commentary)'}
                    {details.length > 0 && <span className="text-muted-foreground"> · {details.join(', ')}</span>}
                  </>
                }
              >
                <Badge variant={first.commentary ? 'outline' : variant} className="font-mono uppercase">
                  {lang}
                  {first.commentary && <span className="font-sans normal-case opacity-80">{t('comm.')}</span>}
                  {group.length > 1 && <span className="opacity-70">×{group.length}</span>}
                </Badge>
              </Tooltip>
            );
          })}
        </div>
      )}
    </div>
  );
}

function TitleOption({
  title,
  checked,
  longest,
  current,
  kept,
  original,
  onSelect,
}: {
  title: DiscTitle;
  checked: boolean;
  longest: boolean;
  current: boolean;
  kept: string[];
  original: string[];
  onSelect: () => void;
}) {
  const audio = title.streams.filter((s) => s.type === 'audio');
  const subs = title.streams.filter((s) => s.type === 'subtitle');
  const source = [title.sourceFile, title.angle && `angle ${title.angle}`].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onSelect}
      className={cn(
        'flex w-full items-start gap-3 rounded-md border px-3 py-2.5 text-left transition-colors',
        checked ? 'border-primary/60 bg-primary/10' : 'hover:bg-accent/50'
      )}
    >
      <RadioDot checked={checked} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <span className="font-medium">{t('Title {index}', { index: title.index })}</span>
          <span className="tabular text-muted-foreground">
            
            {t('{formatRuntime} · {formatBytes} · {chapters} chapters', { formatRuntime: formatRuntime(title.durationSec), formatBytes: formatBytes(title.sizeBytes, 1), chapters: title.chapters })}
          </span>
          {longest && <Badge variant="info">{t('Longest')}</Badge>}
          {current && <Badge variant="secondary">{t('Current choice')}</Badge>}
        </div>
        <LanguageChips icon={AudioLines} streams={audio} kept={kept} original={original} />
        <LanguageChips icon={Captions} streams={subs} kept={kept} original={original} />
        {source && (
          <Tooltip content={title.segmentsMap ? `Segments ${title.segmentsMap}` : source} side="bottom">
            <p className="truncate font-mono text-[11px] text-muted-foreground">
              {source}
              {title.segmentsMap && ` · segments ${title.segmentsMap}`}
            </p>
          </Tooltip>
        )}
      </div>
    </button>
  );
}

function FilmOption({ movie, checked, onSelect }: { movie: TmdbMovie; checked: boolean; onSelect: () => void }) {
  const original = [movie.originalTitle !== movie.title && movie.originalTitle, languageName(movie.originalLanguage)]
    .filter(Boolean)
    .join(' · ');
  return (
    <div
      className={cn('flex items-center gap-1 pr-2 transition-colors', checked ? 'bg-primary/10' : 'hover:bg-accent/50')}
    >
      <button
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={onSelect}
        className="flex min-w-0 flex-1 items-start gap-3 px-3 py-2 text-left"
      >
        <RadioDot checked={checked} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">
            {movie.title}
            {movie.year && <span className="font-normal text-muted-foreground"> ({movie.year})</span>}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{original}</span>
        </span>
      </button>
      <Tooltip content="Open on TMDB">
        <a
          href={tmdbUrl(movie.id)}
          target="_blank"
          rel="noreferrer"
          className="shrink-0 rounded p-1 text-muted-foreground hover:text-primary"
          aria-label={t('Open on TMDB')}
        >
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </Tooltip>
    </div>
  );
}

export function RipChooseDialog({
  rip,
  open,
  onOpenChange,
  again = false,
}: {
  rip: Rip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // Rip again a done film (issue #189): the title, film and version to rip it with, or the disc read again
  again?: boolean;
}) {
  const ripStatus = useAppStore((s) => s.ripStatus);
  const tmdbConfigured = Boolean(ripStatus?.tmdbConfigured);
  const [titleIndex, setTitleIndex] = useState<number | null>(null);
  const [film, setFilm] = useState<TmdbMovie | null>(null);
  const [secondLanguage, setSecondLanguage] = useState<string | null>(null);
  const [versionPick, setVersionPick] = useState(UNSET_VERSION);
  const [customVersion, setCustomVersion] = useState('');
  const [query, setQuery] = useState('');
  const [year, setYear] = useState('');
  const [results, setResults] = useState<TmdbMovie[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  // What the footer button pressed does: rip (queue), only save the choice, or read the disc again (rip again)
  const [saving, setSaving] = useState<'queue' | 'save' | 'rescan' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Join discs… from here: the film picked in this dialog goes with the join
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinFilm, setJoinFilm] = useState<TmdbMovie | null>(null);
  const searchId = useRef(0);
  const joinable = useAppStore((s) => (rip ? canJoin(rip, s.rips) : false));
  // A part of a join: the film and second language chosen here are every disc's
  const joinParts = useAppStore((s) => (rip?.joinId ? s.rips.filter((r) => r.joinId === rip.joinId).length : 0));

  const titles = rip?.titles ?? null;
  const longest = useMemo(
    () => (titles ?? []).reduce<DiscTitle | null>((a, tt) => (!a || tt.durationSec > a.durationSec ? tt : a), null),
    [titles]
  );

  const search = async (q: string, y: string) => {
    if (!q.trim()) return;
    const id = ++searchId.current;
    setSearching(true);
    setSearchError(null);
    try {
      const { data } = await ripsApi.searchTmdb(q.trim(), parseInt(y, 10) || null);
      if (id === searchId.current) setResults(data);
    } catch (err) {
      if (id === searchId.current) setSearchError(errorMessage(err, t('TMDB search failed')));
    } finally {
      if (id === searchId.current) setSearching(false);
    }
  };

  // Fresh choices on every opening; live updates of the rip do not reset them
  useEffect(() => {
    if (!open || !rip) return;
    const q = rip.suggestion?.title ?? '';
    const y = rip.suggestion?.year ? String(rip.suggestion.year) : '';
    setTitleIndex(rip.titleIndex ?? longest?.index ?? null);
    setFilm(filmOf(rip));
    setSecondLanguage(rip.secondLanguage);
    setVersionPick(versionChoice(rip.version));
    setCustomVersion(rip.version !== null && versionChoice(rip.version) === OTHER_VERSION ? rip.version : '');
    setQuery(q);
    setYear(y);
    setResults(null);
    setSearchError(null);
    setError(null);
    searchId.current++;
    setSearching(false);
    // Not identified yet: look the suggestion up right away
    if (tmdbConfigured && !rip.tmdbId && q) search(q, y);
  }, [open, rip?.id]);

  if (!rip) return null;

  // Rip again: a done film, its disc still there, nothing in the way (its upload running, a pair at work)
  const allowed = again ? rip.status === 'DONE' && rip.canRipAgain && !rip.ripAgainBlocked : CHOOSABLE.includes(rip.status);
  // Its file held for a merge (issue #184)
  const held = rip.upload?.status === 'HELD';
  const kept = languageCodes(ripStatus?.language ?? 'it');
  const originalLanguage = film?.originalLanguage ?? rip.originalLanguage;
  const keptName = languageName(ripStatus?.language ?? 'it');
  const current = filmOf(rip);
  // No audio in the original language on the chosen title: another one may be kept in its place
  const chosenTitle = titles?.find((tt) => tt.index === titleIndex);
  const others = chosenTitle ? otherAudioLanguages(chosenTitle, kept, languageCodes(originalLanguage)) : [];
  const second = others.some((o) => o.lang === secondLanguage) ? secondLanguage : null;
  const original = [...languageCodes(originalLanguage), ...(second ? [second] : [])];

  const version =
    versionPick === UNSET_VERSION ? null : versionPick === OTHER_VERSION ? customVersion.trim() : versionPick;
  // Other… needs its text
  const versionMissing = versionPick === OTHER_VERSION && !customVersion.trim();
  const payload: { titleIndex?: number; tmdbId?: number; secondLanguage?: string | null } = {};
  if (titles && titleIndex !== null && titleIndex !== rip.titleIndex) payload.titleIndex = titleIndex;
  if (film && film.id !== rip.tmdbId) payload.tmdbId = film.id;
  if (titles && second !== rip.secondLanguage) payload.secondLanguage = second;
  // A scanned disc needs a title; an unscanned one can only get its film
  const canSubmit = allowed && !saving && !versionMissing && (titles ? titleIndex !== null : payload.tmdbId !== undefined);
  // Save without ripping: anything changed (the film above all, to rip it later)
  const versionChanged = version !== rip.version;
  const canSave = allowed && !saving && !versionMissing && (Object.keys(payload).length > 0 || versionChanged);

  // Another film than the one ripped: the new file is named after it (issue #189)
  const filmChanged = Boolean(film && rip.tmdbId && film.id !== rip.tmdbId);
  const canRipAgain = allowed && !saving && !versionMissing && (!titles || titleIndex !== null);

  const submitAgain = async (rescan: boolean) => {
    setSaving(rescan ? 'rescan' : 'queue');
    setError(null);
    const choice: RipAgainChoice = rescan
      ? { rescan: true, ...(payload.tmdbId !== undefined ? { tmdbId: payload.tmdbId } : {}) }
      : { ...payload };
    if (versionChanged) choice.version = version;
    try {
      await ripAgain(rip.id, choice);
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, t('Rip again failed')));
    } finally {
      setSaving(null);
    }
  };

  const submit = async (queue: boolean) => {
    setSaving(queue ? 'queue' : 'save');
    setError(null);
    try {
      if (versionChanged) await ripsApi.setVersion(rip.id, version);
      if (queue || Object.keys(payload).length > 0) {
        await ripsApi.chooseRip(rip.id, { ...payload, ...(queue ? {} : { queue: false }) });
      }
      await useAppStore.getState().refreshRip(rip.id);
      const name = film ? ripName({ title: film.title, year: film.year, downloadName: rip.downloadName }) : rip.downloadName;
      const filmShared = joinParts > 0 && (payload.tmdbId !== undefined || payload.secondLanguage !== undefined);
      if (queue) {
        toast.success(titles ? (joinParts > 0 ? t('Part {joinPart} of {joinParts} queued', { joinPart: rip.joinPart, joinParts }) : t('Rip queued')) : t('Film saved'), {
          description: filmShared ? t('{name} · the other discs of the film go on with it', { name }) : name,
        });
      } else {
        toast.success(payload.tmdbId !== undefined ? t('Film saved') : t('Choice saved'), {
          description: filmShared ? t('{name} · not ripped now, set on every disc of the film', { name }) : t('{name} · not ripped now', { name }),
        });
      }
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, t('Could not save the choice')));
    } finally {
      setSaving(null);
    }
  };

  const reasonTone =
    rip.status === 'FAILED'
      ? 'border-destructive/40 bg-destructive/10 text-destructive'
      : rip.status === 'SKIPPED'
        ? 'border-border bg-muted/50 text-muted-foreground'
        : 'border-warning/40 bg-warning/10 text-warning';

  const openJoin = () => {
    setJoinFilm(film);
    setJoinOpen(true);
    onOpenChange(false);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{again ? t('Rip the film again') : t('Choose what to rip')}</DialogTitle>
            <DialogDescription className="break-all">
              {rip.discName && rip.discName !== rip.downloadName ? `${rip.discName} · ` : ''}
              {rip.downloadName}
            </DialogDescription>
          </DialogHeader>

          {again && (
            <div className="space-y-1.5 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm text-info">
              <p className="flex items-start gap-2.5">
                <Repeat className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="wrap-break-word">
                  {held
                    ? t('Its file is held for a merge: it is deleted now and stays held without a file until the rip is done, then the new file comes back to it. With the same film it keeps its name, and its pairs are stopped and analyzed again once it is here, without their analysis and the points marked by hand.')
                    : t('Its file in the watch folder is deleted now. With the same film the new file gets the same name, and its upload replaces the copy on the server.')}
                </span>
              </p>
              {filmChanged && (
                <p className="flex items-start gap-2.5 text-warning">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="wrap-break-word">
                    {held
                      ? t('Another film: the new file is named after it, and the pairs of the held file are removed (they were of the film before).')
                      : t('Another film: the new file is named after it, so it does not replace the copy of the film before on the server.')}
                  </span>
                </p>
              )}
            </div>
          )}
          {again && rip.ripAgainBlocked && (
            <div className={cn('flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm', 'border-warning/40 bg-warning/10 text-warning')}>
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="wrap-break-word">{rip.ripAgainBlocked}</span>
            </div>
          )}
          {!again && rip.reason && (
            <div className={cn('flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm', reasonTone)}>
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="wrap-break-word">{rip.reason}</span>
            </div>
          )}
          {!again && joinParts > 0 && (
            <div className="flex items-start gap-2.5 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm text-info">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="wrap-break-word">
                
                {t('Disc {joinPart} of {joinParts} of a joined film: the title is this disc’s, the film and second language are set on every disc. The other discs then go on by themselves, and once all of them are ripped they are joined into one film.', { joinPart: rip.joinPart, joinParts })}
              </span>
            </div>
          )}
          {!allowed && !again && (
            <p className="text-xs text-muted-foreground">
              
              {t('This rip is {RIP_STATUS_META} now: nothing to choose.', { RIP_STATUS_META: RIP_STATUS_META[rip.status].label.toLowerCase() })}
            </p>
          )}

          {/* Title on the disc */}
          <section className="space-y-2.5">
            <SectionTitle
              hint={
                titles && (
                  <>
                    <span className="text-success">{keptName}</span> {' '}{t('and')}{' '}
                    <span className="text-info">
                      {second
                        ? others.find((o) => o.lang === second)?.name
                        : originalLanguage
                          ? languageName(originalLanguage)
                          : t('original language')}
                    </span>{' '}
                    {t('tracks are kept')}</>
                )
              }
            >
              {t('Title on the disc')}</SectionTitle>
            {!titles ? (
              <div className="flex flex-col gap-2 rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
                <span>{t('Not scanned yet: a retry scans the disc and picks the title on its own. Here you can only set the film.')}</span>
                {allowed && !again && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={async () => {
                      await retryRip(rip.id);
                      onOpenChange(false);
                    }}
                  >
                    <RotateCcw />
                    {t('Retry')}</Button>
                )}
              </div>
            ) : titles.length === 0 ? (
              <div className="rounded-md border border-dashed px-3 py-3 text-sm text-muted-foreground">
                {t('No titles long enough on this disc.')}</div>
            ) : (
              <div role="radiogroup" aria-label={t('Title on the disc')} className="space-y-1.5">
                {titles.map((tt) => (
                  <TitleOption
                    key={tt.index}
                    title={tt}
                    checked={titleIndex === tt.index}
                    longest={titles.length > 1 && longest?.index === tt.index}
                    current={rip.titleIndex === tt.index}
                    kept={kept}
                    original={original}
                    onSelect={() => setTitleIndex(tt.index)}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Language kept in place of the original one, missing on the chosen title */}
          {others.length > 0 && (
            <section className="space-y-2.5">
              <SectionTitle hint={t('No {languageName} audio on this title', { languageName: languageName(originalLanguage) })}>{t('Second language')}</SectionTitle>
              <div role="radiogroup" aria-label={t('Second language')} className="flex flex-wrap gap-1.5">
                {[{ lang: null, name: `Only ${keptName}` }, ...others].map((option) => (
                  <button
                    key={option.lang ?? ''}
                    type="button"
                    role="radio"
                    aria-checked={second === option.lang}
                    onClick={() => setSecondLanguage(option.lang)}
                    className={cn(
                      'flex items-start gap-2 rounded-md border px-3 py-1.5 text-sm transition-colors',
                      second === option.lang ? 'border-primary/60 bg-primary/10' : 'hover:bg-accent/50'
                    )}
                  >
                    <RadioDot checked={second === option.lang} />
                    {option.name}
                    {option.lang && <span className="font-mono text-xs uppercase text-muted-foreground">{option.lang}</span>}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Film on TMDB */}
          <section className="space-y-2.5">
            <SectionTitle hint={t('Names the file and sets the original language')}>{t('Film on TMDB')}</SectionTitle>

            {film ? (
              <div className="flex items-center gap-3 rounded-md border bg-muted/40 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {film.title}
                    {film.year && <span className="font-normal text-muted-foreground"> ({film.year})</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {[film.originalTitle !== film.title && film.originalTitle, film.originalLanguage && t('Original language: {language}', { language: languageName(film.originalLanguage) })]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {film.id === rip.tmdbId ? (
                  <Badge variant="secondary">{t('Current match')}</Badge>
                ) : (
                  <Badge>{t('Selected')}</Badge>
                )}
                {current && film.id !== current.id && (
                  <Button variant="ghost" size="sm" className="h-7 px-2" onClick={() => setFilm(current)}>
                    {t('Undo')}</Button>
                )}
              </div>
            ) : (
              <div className="rounded-md border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
                {t('No film identified')}{titles ? t(': pick one below, or the rip keeps every language and is named after the download') : ''}.
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                search(query, year);
              }}
              className="flex gap-2"
            >
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('Film title')}
                  aria-label={t('Film title')}
                  disabled={!tmdbConfigured}
                  className="h-8 pl-8"
                />
              </div>
              <Input
                value={year}
                onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                placeholder={t('Year')}
                aria-label={t('Year')}
                inputMode="numeric"
                disabled={!tmdbConfigured}
                className="h-8 w-20"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={!tmdbConfigured || searching || !query.trim()}>
                {searching && <Loader2 className="animate-spin" />}
                {t('Search')}</Button>
            </form>

            {!tmdbConfigured ? (
              <p className="text-xs text-warning">{t('Searching needs TMDB_API_KEY on the backend.')}</p>
            ) : searchError ? (
              <p className="text-xs text-destructive">{searchError}</p>
            ) : results && results.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('No films found. Try the original title or no year.')}</p>
            ) : results ? (
              <div
                role="radiogroup"
                aria-label={t('Film on TMDB')}
                className="max-h-56 divide-y divide-border/60 overflow-y-auto rounded-md border scrollbar-thin"
              >
                {results.map((movie) => (
                  <FilmOption key={movie.id} movie={movie} checked={film?.id === movie.id} onSelect={() => setFilm(movie)} />
                ))}
              </div>
            ) : null}
          </section>

          <section className="flex flex-wrap items-center gap-2">
            <Label htmlFor="rip-version" className="text-sm">
              {t('Version')}</Label>
            <Select
              id="rip-version"
              className="h-8 w-56"
              value={versionPick}
              onChange={(e) => setVersionPick(e.target.value)}
            >
              <option value={UNSET_VERSION}>{t('Not chosen')}</option>
              <option value="">{t('None (standard version)')}</option>
              {VERSIONS.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
              <option value={OTHER_VERSION}>{t('Other…')}</option>
            </Select>
            {versionPick === OTHER_VERSION && (
              <Input
                aria-label={t('Version')}
                className="h-8 w-56"
                value={customVersion}
                onChange={(e) => setCustomVersion(e.target.value.slice(0, 60))}
                placeholder={t('e.g. US Version')}
                autoFocus
              />
            )}
            <span className="text-xs text-muted-foreground">
              {rip.suggestion?.version && versionPick === UNSET_VERSION
                ? t('The name says {version}', { version: rip.suggestion.version })
                : t('Written in the release name of its file')}
            </span>
          </section>

          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {again ? (
            <DialogFooter>
              <Tooltip content={t('Reads the disc again (new titles, another scan), then the rip waits in Rips for you to choose the title')}>
                <Button variant="outline" className="sm:mr-auto" onClick={() => submitAgain(true)} disabled={!allowed || Boolean(saving) || versionMissing}>
                  {saving === 'rescan' ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                  {t('Read the disc again')}</Button>
              </Tooltip>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                {t('Cancel')}</Button>
              <Button onClick={() => submitAgain(false)} disabled={!canRipAgain}>
                {saving === 'queue' ? <Loader2 className="animate-spin" /> : <Repeat />}
                {t('Rip again')}</Button>
            </DialogFooter>
          ) : (
          <DialogFooter>
            {joinable && (
              <Button variant="outline" className="sm:mr-auto" onClick={openJoin} disabled={Boolean(saving)}>
                <Combine />
                {rip.joinId ? t('Join discs again…') : t('Join discs…')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}</Button>
            <Tooltip content="Saves the choice without ripping: rip it from here when you want">
              <Button variant="outline" onClick={() => submit(false)} disabled={!canSave}>
                {saving === 'save' ? <Loader2 className="animate-spin" /> : <Save />}
                {payload.tmdbId !== undefined ? t('Save film') : t('Save choice')}
              </Button>
            </Tooltip>
            <Button onClick={() => submit(true)} disabled={!canSubmit}>
              {saving === 'queue' && <Loader2 className="animate-spin" />}
              {titles ? (joinParts > 0 ? t('Rip this part') : t('Rip this title')) : t('Use this film')}
            </Button>
          </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
      {!again && (joinable || joinOpen) && <RipJoinDialog rip={rip} film={joinFilm} open={joinOpen} onOpenChange={setJoinOpen} />}
    </>
  );
}
