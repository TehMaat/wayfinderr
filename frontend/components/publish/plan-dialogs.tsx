'use client';

// The dialogs of the Plan page (issue #206): add a film, send its sources to a client, and the full
// discs of a film found with Prowlarr.
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ChevronDown, Clapperboard, ChevronRight, CircleCheck, ExternalLink, FileUp, Loader2, Merge, MonitorPlay, RefreshCw, Sparkles, Trash2, TriangleAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { SourceRole } from '@/components/source-role';
import { VERSIONS } from '@/lib/release';
import {
  bestLabel,
  planApi,
  roleOf,
  yearOf,
  type DiscSearch,
  type Lookup,
  type PlanClient,
  type PlanEntry,
  type SendDefaults,
} from '@/lib/plan';
import { cn, errorMessage, formatBytes, timeAgo } from '@/lib/utils';
import { t, tn, tr } from '@/lib/i18n';

const UNSET = '__unset';
const KEEP = '__keep';

/** A .torrent file chosen in the browser, for one role. */
function TorrentSlot({ role, file, onFile, hint }: { role: 'video' | 'italian'; file: File | null; onFile: (f: File | null) => void; hint: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cn(
        'flex items-center gap-3 rounded-md border px-3 py-2.5 text-sm',
        file ? 'bg-muted/30' : 'border-dashed text-muted-foreground'
      )}
    >
      <SourceRole role={role} />
      <span className="min-w-0 flex-1 truncate">{file ? file.name : hint}</span>
      {file ? (
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Remove')} onClick={() => onFile(null)}>
          <Trash2 />
        </Button>
      ) : (
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Load .torrent…')} onClick={() => ref.current?.click()}>
          <FileUp />
        </Button>
      )}
      <input
        ref={ref}
        type="file"
        accept=".torrent,application/x-bittorrent"
        className="hidden"
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
    </div>
  );
}

/** The best release found of a film, as a badge. */
export function BestBadge({ best, prefix }: { best: { resolution: string; type: string; better?: boolean } | null; prefix?: string }) {
  if (!best || !best.resolution) return null;
  return (
    <Badge variant={best.better === false ? 'secondary' : 'warning'}>
      <Sparkles />
      {prefix ? `${prefix} ${bestLabel(best)}` : bestLabel(best)}
    </Badge>
  );
}

export function AddFilmDialog({
  open,
  onOpenChange,
  disabledReason,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabledReason: string;
  onAdded: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Lookup | null>(null);
  const [looking, setLooking] = useState(false);
  const [lookError, setLookError] = useState('');
  const [video, setVideo] = useState<File | null>(null);
  const [italian, setItalian] = useState<File | null>(null);
  const [version, setVersion] = useState(UNSET);
  const [after, setAfter] = useState(KEEP);
  const [note, setNote] = useState('');
  const [clients, setClients] = useState<PlanClient[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setFound(null);
    setLookError('');
    setVideo(null);
    setItalian(null);
    setVersion(UNSET);
    setNote('');
    setAfter(KEEP);
    planApi
      .clients()
      .then(({ data }) => {
        setClients(data.clients.filter((c) => !c.searchOnly));
        if (data.defaults.always && data.defaults.clientId) setAfter(data.defaults.clientId);
      })
      .catch(() => setClients([]));
  }, [open]);

  // The film, a moment after the user stops typing
  useEffect(() => {
    const q = query.trim();
    setFound(null);
    setLookError('');
    if (!q) return;
    const timer = setTimeout(async () => {
      setLooking(true);
      try {
        setFound((await planApi.lookup(q)).data);
      } catch (err) {
        setLookError(errorMessage(err));
      } finally {
        setLooking(false);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [query]);

  const files = [video, italian].filter(Boolean).length;
  const sending = after !== KEEP && files > 0;
  const client = clients.find((c) => c.id === after);
  const film = found?.movie;

  const add = async () => {
    if (!film) return;
    setBusy(true);
    try {
      const { data: entry } = await planApi.add({ tmdb: film.tmdbId, note });
      if (video) await planApi.loadTorrent(entry.id, video, { position: 1, name: video.name, label: 'video' });
      if (italian) await planApi.loadTorrent(entry.id, italian, { position: video ? 2 : 1, name: italian.name, label: 'ITA' });
      if (version !== UNSET) await planApi.update(entry.id, { version });
      if (sending) {
        const { data } = await planApi.send(entry.id, { clientId: after });
        const failed = data.results.filter((r) => !r.ok);
        if (failed.length > 0) toast.warning(t('Not all sent to {client}', { client: data.client }), { description: failed.map((r) => tr(r.error)).join('; ') });
      }
      toast.success(t('{title} added to the plan', { title: film.title }));
      onAdded(entry.id);
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Film not added'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Add a film to the plan')}</DialogTitle>
          <DialogDescription>{t('The best version is searched at once with Prowlarr; the films not out yet are searched when they come out.')}</DialogDescription>
        </DialogHeader>

        {disabledReason ? (
          <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">{tr(disabledReason)}</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="plan-film">{t('The film')}</Label>
              <Input id="plan-film" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus placeholder="https://www.themoviedb.org/movie/…" />
              <p className="text-xs text-muted-foreground">{t('TMDB id, themoviedb.org link or IMDb id (tt…)')}</p>
            </div>

            {looking && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('Looking it up on TMDB…')}
              </div>
            )}
            {lookError && <p className="text-sm text-destructive">{lookError}</p>}
            {found && film && (
              <div className="flex gap-3 rounded-md border p-3">
                <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
                  <Clapperboard className="h-5 w-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {film.title} <span className="font-normal text-muted-foreground">({yearOf(film.releaseDate) || '—'})</span>
                  </p>
                  {film.originalTitle && film.originalTitle !== film.title && <p className="truncate text-xs text-muted-foreground">{film.originalTitle}</p>}
                  <div className="flex flex-wrap gap-1.5">
                    <BestBadge best={found.best} prefix={t('Best:')} />
                    <Badge variant="secondary">
                      <CircleCheck />
                      {found.uploads.length > 0
                        ? t('Yours on the tracker: {quality}', { quality: found.uploads.map((u) => u.quality).join(', ') })
                        : t('Yours on the tracker: none')}
                    </Badge>
                  </div>
                  {found.inPlan && <p className="text-xs text-warning">{t('It is in the plan already.')}</p>}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Source, optional')}</p>
              <TorrentSlot role="video" file={video} onFile={setVideo} hint={t('Load the .torrent of the video…')} />
              <TorrentSlot role="italian" file={italian} onFile={setItalian} hint={t('Load the .torrent with the Italian audio (merge)…')} />
              <p className="text-xs text-muted-foreground">
                {t('With two .torrent files the pair is planned in Merge as the files arrive. The role can be changed later, from the … of each .torrent.')}
              </p>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="plan-version">{t('Version')}</Label>
                <Select id="plan-version" value={version} onChange={(e) => setVersion(e.target.value)}>
                  <option value={UNSET}>{t('Not chosen')}</option>
                  <option value="">{t('None (standard version)')}</option>
                  {VERSIONS.map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plan-after">{t('After adding it')}</Label>
                <Select id="plan-after" value={after} onChange={(e) => setAfter(e.target.value)} disabled={files === 0}>
                  <option value={KEEP}>{t('Keep it to do')}</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {t('Download on {client}', { client: c.name })}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="plan-note">{t('Note')}</Label>
              <Input id="plan-note" value={note} onChange={(e) => setNote(e.target.value.slice(0, 1000))} />
            </div>
          </div>
        )}

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-sm text-muted-foreground">
            {film && (sending && client ? t('Add {title} and download it on {client}?', { title: film.title, client: client.name }) : t('Add {title}?', { title: film.title }))}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button onClick={add} disabled={!film || busy || Boolean(found?.inPlan)}>
              {busy && <Loader2 className="animate-spin" />}
              {sending ? t('Add and download') : t('Add')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SendDialog({
  entry,
  onOpenChange,
  mergeEnabled,
  onSent,
}: {
  entry: PlanEntry | null;
  onOpenChange: (open: boolean) => void;
  mergeEnabled: boolean;
  onSent: () => void;
}) {
  const [clients, setClients] = useState<PlanClient[] | null>(null);
  const [defaults, setDefaults] = useState<SendDefaults | null>(null);
  const [clientId, setClientId] = useState('');
  const [positions, setPositions] = useState<number[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [category, setCategory] = useState('');
  const [tags, setTags] = useState('');
  const [savePath, setSavePath] = useState('');
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!entry) return;
    setClients(null);
    setPositions(entry.torrents.filter((x) => !x.missing).map((x) => x.position));
    setAdvanced(false);
    planApi
      .clients()
      .then(({ data }) => {
        setClients(data.clients);
        setDefaults(data.defaults);
        const usable = data.clients.filter((c) => !c.searchOnly);
        setClientId(usable.find((c) => c.id === data.defaults.clientId)?.id ?? usable[0]?.id ?? '');
        setCategory(data.defaults.category);
        setTags(data.defaults.tags.join(', '));
        setSavePath(data.defaults.savePath);
        setAlways(data.defaults.always);
      })
      .catch((err) => {
        setClients([]);
        toast.error(t('Clients not read'), { description: errorMessage(err) });
      });
  }, [entry]);

  if (!entry) return null;
  const client = clients?.find((c) => c.id === clientId);
  const tagList = tags
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

  const send = async () => {
    setBusy(true);
    try {
      const { data } = await planApi.send(entry.id, { clientId, positions, category: category.trim(), tags: tagList, savePath: savePath.trim() });
      if (defaults && (always !== defaults.always || (always && defaults.clientId !== clientId))) {
        await planApi.saveSendDefaults({ clientId, category: category.trim(), tags: tagList, savePath: savePath.trim(), always });
      }
      const failed = data.results.filter((r) => !r.ok);
      if (failed.length > 0) toast.warning(t('Not all sent to {client}', { client: data.client }), { description: failed.map((r) => tr(r.error)).join('; ') });
      else toast.success(t('Sent to {client}', { client: data.client }));
      onSent();
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Not sent'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Download the sources')}</DialogTitle>
          <DialogDescription>{t('The film goes in progress and you follow its download from the plan.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {t('The .torrent files of {title}', { title: `${entry.title} (${yearOf(entry.releaseDate)})` })}
            </p>
            {entry.torrents.map((x) => (
              <label key={x.position} className="flex items-center gap-2.5 text-sm">
                <Checkbox
                  checked={positions.includes(x.position)}
                  disabled={x.missing}
                  onChange={(e) => setPositions((p) => (e.target.checked ? [...p, x.position] : p.filter((q) => q !== x.position)))}
                />
                <SourceRole role={roleOf(x.label)} />
                <span className="min-w-0 flex-1 truncate">{x.name || x.infoHash}</span>
                <span className="shrink-0 text-xs tabular text-muted-foreground">{x.missing ? t('to load again') : formatBytes(x.size, 1)}</span>
              </label>
            ))}
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('On which client')}</p>
            {clients === null ? (
              <div className="flex justify-center py-4">
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              </div>
            ) : clients.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('No client enabled: add one on the Clients page.')}</p>
            ) : (
              clients.map((c) => (
                <label
                  key={c.id}
                  className={cn(
                    'flex items-center gap-3 rounded-md border px-3 py-2.5',
                    c.searchOnly ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                    c.id === clientId && 'border-primary/60 bg-primary/5'
                  )}
                >
                  <input type="radio" name="plan-client" className="accent-primary" disabled={c.searchOnly} checked={c.id === clientId} onChange={() => setClientId(c.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{c.name}</span>
                    <span className="block text-xs text-muted-foreground">
                      {c.searchOnly ? t('search only: Wayfinderr does not change it') : c.localRelease ? t('qBittorrent · released on this machine') : t('qBittorrent · rips and uploads on this Wayfinderr')}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular text-muted-foreground">
                    {c.free === null ? t('— free') : t('{size} free', { size: formatBytes(c.free, 1) })}
                  </span>
                </label>
              ))
            )}
          </div>

          <div className="space-y-3 border-t pt-3">
            <button type="button" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground" onClick={() => setAdvanced((v) => !v)}>
              {advanced ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              {t('Advanced')}
            </button>
            {advanced && (
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="plan-category">{t('Category')}</Label>
                  <Input id="plan-category" value={category} onChange={(e) => setCategory(e.target.value)} placeholder={client?.category ?? ''} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plan-tags">{t('Tags')}</Label>
                  <Input id="plan-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="plan" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="plan-path">{t('Folder')}</Label>
                  <Input id="plan-path" value={savePath} onChange={(e) => setSavePath(e.target.value)} placeholder={t('the default of the client')} />
                </div>
              </div>
            )}
            {client && (
              <label className="flex items-center gap-2.5 text-sm">
                <Checkbox checked={always} onChange={(e) => setAlways(e.target.checked)} />
                {t('Always send to {client} without asking', { client: client.name })}
              </label>
            )}
          </div>

          {positions.length === 2 && (
            <div className="flex items-start gap-2 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm">
              <Merge className="mt-0.5 h-4 w-4 shrink-0 text-info" />
              <span>
                {mergeEnabled
                  ? t('With two .torrent files the pair is planned in Merge at once: each file is held until the other one arrives.')
                  : t('Merging is off: the two files are uploaded one by one.')}
              </span>
            </div>
          )}
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-sm text-muted-foreground">
            {client && positions.length > 0 && tn(positions.length, 'Send the .torrent to {client}?', 'Send the {n} .torrent files to {client}?', { client: client.name })}
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}
            </Button>
            <Button onClick={send} disabled={busy || !client || client.searchOnly || positions.length === 0}>
              {busy && <Loader2 className="animate-spin" />}
              {t('Download')}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DiscsDialog({ entry, onOpenChange, onLoaded }: { entry: PlanEntry | null; onOpenChange: (open: boolean) => void; onLoaded: () => void }) {
  const [state, setState] = useState<DiscSearch | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState<string | null>(null);
  const id = entry?.id ?? null;

  useEffect(() => {
    if (!id) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    setState(null);
    setError('');
    const read = async (first: boolean) => {
      try {
        let { data } = await planApi.discs(id);
        // Never searched: search now
        if (first && !data.searching && !data.checkedAt) data = (await planApi.searchDiscs(id)).data;
        if (stop) return;
        setState(data);
        if (data.searching) timer = setTimeout(() => read(false), 3000);
      } catch (err) {
        if (!stop) setError(errorMessage(err));
      }
    };
    read(true);
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (!entry) return null;

  const again = async () => {
    setError('');
    try {
      setState((await planApi.searchDiscs(entry.id)).data);
      const poll = async () => {
        const { data } = await planApi.discs(entry.id);
        setState(data);
        if (data.searching) setTimeout(poll, 3000);
      };
      setTimeout(poll, 3000);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const load = async (disc: string) => {
    setLoading(disc);
    try {
      await planApi.loadDisc(entry.id, disc, 'video');
      toast.success(t('Full disc loaded as the video of {title}', { title: entry.title }));
      onLoaded();
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Full disc not loaded'), { description: errorMessage(err) });
    } finally {
      setLoading(null);
    }
  };

  const discs = state?.discs ?? [];
  const magnets = discs.filter((d) => !d.loadable).length;
  // Two .torrent files already: one has to go first
  const full = entry.torrents.length >= 2;
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Full Disc')}</DialogTitle>
          <DialogDescription>
            {t('The Blu-ray and UHD Blu-ray discs of the film on your indexers, the best first. The .torrent is downloaded from Prowlarr and the key stays on the server.')}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium">
            {entry.title} <span className="font-normal text-muted-foreground">({yearOf(entry.releaseDate)})</span>
          </p>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {state?.searching ? (
              <span className="flex items-center gap-1.5">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {t('Searching on Prowlarr…')}
              </span>
            ) : (
              state?.checkedAt && t('searched {ago}', { ago: timeAgo(state.checkedAt) })
            )}
            <Button variant="outline" size="sm" onClick={again} disabled={!state || state.searching}>
              <RefreshCw />
              {t('Search again')}
            </Button>
          </div>
        </div>

        {(error || state?.error) && (
          <p className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            {error || tr(state?.error)}
          </p>
        )}

        {!state ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : discs.length === 0 ? (
          !state.searching && <p className="py-6 text-center text-sm text-muted-foreground">{t('No full disc of this film on your indexers.')}</p>
        ) : (
          <div className="max-h-[50vh] divide-y overflow-y-auto rounded-md border scrollbar-thin">
            {discs.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-3 py-2.5">
                <Badge variant={d.resolution === '2160p' ? 'warning' : 'secondary'} className="shrink-0">
                  {d.resolution === '2160p' ? '2160p UHD' : `${d.resolution || '—'} BD`}
                </Badge>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm" title={d.title}>
                    {d.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[d.indexer, formatBytes(d.size, 1), tn(d.seeders, '{n} seeder', '{n} seeders')].join(' · ')}
                    {d.url && (
                      <a href={d.url} target="_blank" rel="noreferrer" className="ml-1.5 inline-flex align-middle hover:text-foreground" aria-label={t('Open on the indexer')}>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </p>
                </div>
                {d.loadable ? (
                  <Button variant="outline" size="sm" disabled={loading !== null || full} onClick={() => load(d.id)}>
                    {loading === d.id ? <Loader2 className="animate-spin" /> : <MonitorPlay />}
                    {t('As the video')}
                  </Button>
                ) : (
                  <span className="shrink-0 text-xs text-muted-foreground">{t('magnet only')}</span>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm text-muted-foreground">
          <Merge className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">
            {t('The disc loaded becomes the .torrent of the video. If the Italian audio is needed, load the second .torrent from the film.')}
          </span>
          <SourceRole role="italian" />
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-sm text-muted-foreground">
            {discs.length > 0 &&
              [tn(discs.length, '{n} disc found', '{n} discs found'), magnets > 0 && tn(magnets, '{n} as magnet only', '{n} as magnet only')].filter(Boolean).join(', ')}
          </span>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
