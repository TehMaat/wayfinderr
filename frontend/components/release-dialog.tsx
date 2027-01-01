'use client';

import { useEffect, useRef, useState } from 'react';
import { Folder, FileVideo, Info, Lightbulb, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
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
import { localReleaseClient } from '@/components/release-badge';
import { dismissRelease } from '@/lib/actions';
import { releaseApi, uploadsApi } from '@/lib/api';
import { useAppStore, type ReleaseAnalysis, type ReleaseFlags, type ReleasePreview, type ReleaseProposal, type Upload } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { isTheatrical, versionLabel, versionOrigin } from '@/lib/release';
import { t, tr } from '@/lib/i18n';

const OTHER = '__other';
const CHOOSE = '__choose'; // the sources disagree: nothing selected until chosen
const PREVIEW_DELAY_MS = 200;

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{children}</p>;
}

/** What moverr.py prints before its questions: the tracks that make the name */
function Analysis({ analysis }: { analysis: ReleaseAnalysis }) {
  const { video, audio, subtitles } = analysis;
  const videoLine = [
    video.resolution ? `${video.resolution} (${video.width}×${video.height})` : t('no video'),
    video.codec,
    video.dv ? `Dolby Vision${video.dvProfile !== null ? ` P${video.dvProfile}` : ''}` : null,
    video.hdr,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className="space-y-1 rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
      <p>
        <span className="text-muted-foreground">{t('Video')}{' '}</span>
        {videoLine}
      </p>
      <p>
        <span className="text-muted-foreground">{t('Audio')}{' '}</span>
        {audio.length === 0
          ? 'none'
          : audio.map((a, i) => (
              <span key={a.language} className={cn(i >= 2 && 'text-muted-foreground')}>
                {i > 0 && ' · '}
                {a.codec} {a.language}
              </span>
            ))}
        {audio.length > 2 && <span className="text-muted-foreground"> {' '}{t('→ first 2 + MULTI')}</span>}
      </p>
      <p>
        <span className="text-muted-foreground">{t('Subtitles')}{' '}</span>
        {subtitles.length ? subtitles.join(' · ') : 'none'}
        {subtitles.length > 2 && <span className="text-muted-foreground"> {' '}{t('→ first 2 + MULTI')}</span>}
      </p>
    </div>
  );
}

/**
 * The release name, asked like moverr.py does: film name, year, version and
 * REMUX, with the result shown before the file is moved on the server.
 * local: a file not uploaded yet, moved on the machine of its download client instead.
 */
export function ReleaseDialog({
  upload,
  open,
  onOpenChange,
  local = false,
}: {
  upload: Upload;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  local?: boolean;
}) {
  const [proposal, setProposal] = useState<ReleaseProposal | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [year, setYear] = useState('');
  const [versionChoice, setVersionChoice] = useState('');
  const [customVersion, setCustomVersion] = useState('');
  const [remux, setRemux] = useState(false);
  const [theatrical, setTheatrical] = useState<'write' | 'omit' | null>(null);
  const [preview, setPreview] = useState<ReleasePreview | null>(null);
  const [pending, setPending] = useState(false); // the shown name is not the answers' yet
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(''); // the whole name of an episode
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const previewSeq = useRef(0);

  const version = versionChoice === OTHER ? customVersion : versionChoice === CHOOSE ? '' : versionChoice;
  const askTheatrical = isTheatrical(version);
  const flags: ReleaseFlags = {
    title,
    year,
    version,
    remux,
    theatrical: askTheatrical ? theatrical : null,
    ...(proposal?.episode && { name }),
  };

  // A version from the list, none, or Other with its text
  const pick = (value: string, versions: string[]) => {
    const known = value === '' || versions.includes(value);
    setVersionChoice(known ? value : OTHER);
    setCustomVersion(known ? '' : value);
  };

  // Fresh analysis and defaults each time it opens
  useEffect(() => {
    if (!open) return;
    setProposal(null);
    setLoadError(null);
    setPreview(null);
    setError(null);
    setConflict(null);
    releaseApi
      .proposal(upload.id, local)
      .then(({ data }) => {
        setProposal(data);
        setTitle(data.defaults.title);
        setYear(data.defaults.year);
        if (data.version.toChoose) {
          setVersionChoice(CHOOSE);
          setCustomVersion('');
        } else {
          pick(data.defaults.version, data.versions);
        }
        setTheatrical(null);
        setRemux(data.defaults.remux);
        setName(data.episode?.name ?? '');
      })
      .catch((err) => setLoadError(errorMessage(err)));
  }, [open, upload.id, local]);

  // The name, rebuilt by the backend as the answers change
  useEffect(() => {
    if (!proposal) return;
    const seq = ++previewSeq.current;
    setPending(true);
    const timer = setTimeout(() => {
      releaseApi
        .preview(upload.id, flags, local)
        .then(({ data }) => {
          if (seq !== previewSeq.current) return;
          setPreview(data);
          setPending(false);
        })
        .catch((err) => seq === previewSeq.current && setError(errorMessage(err)));
    }, PREVIEW_DELAY_MS);
    setConflict(null);
    return () => clearTimeout(timer);
  }, [proposal, title, year, versionChoice, customVersion, remux, theatrical, name, upload.id, local]);

  // The service the name of a WEB-DL film did not say: kept, and the name made again with it (issue #237)
  const pickService = async (service: string) => {
    setPending(true);
    try {
      await uploadsApi.setWebService(upload.id, service);
      const { data } = await releaseApi.proposal(upload.id, local);
      setProposal(data);
      setName(data.episode?.name ?? '');
      void useAppStore.getState().refreshUpload(upload.id);
    } catch (err) {
      setPending(false);
      setError(errorMessage(err));
    }
  };

  // Asked again each time the version changes
  useEffect(() => setTheatrical(null), [versionChoice, customVersion]);

  const confirm = async (overwrite = false) => {
    setBusy(true);
    setError(null);
    try {
      await releaseApi.confirm(upload.id, flags, overwrite, local);
      await useAppStore.getState().refreshUpload(upload.id);
      const where = proposal?.target.local ? t('Moved on {name}', { name: proposal.target.name }) : t('Renamed on the server');
      toast.success(proposal?.hasTrackerCommand ? t('{where}, uploading to the tracker', { where }) : where, {
        description: preview?.filename,
      });
      onOpenChange(false);
    } catch (err) {
      const data = (err as { response?: { data?: { code?: string } } }).response?.data;
      if (data?.code === 'exists') setConflict(errorMessage(err));
      else setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const extra = proposal?.analysis.extraLanguages;
  const hasExtra = Boolean(extra && (extra.audio.length || extra.subtitles.length));
  const action = local
    ? proposal?.hasTrackerCommand
      ? t('Move & upload')
      : t('Move')
    : proposal?.hasTrackerCommand
      ? t('Rename & upload')
      : t('Rename');
  // On this machine with ITTUP (issue #285)
  const here = useAppStore((s) => localReleaseClient(upload, s.clients)?.localVia === 'ITTUP');
  const episode = proposal?.episode ?? null;
  const versionMissing = !episode && versionChoice === CHOOSE;
  const canConfirm = Boolean(preview && !preview.error) && !pending && !busy && !versionMissing;
  const chosen = proposal?.version;
  const suggestion =
    proposal && chosen && chosen.version === null && !chosen.toChoose && proposal.suggestedVersion
      ? proposal.suggestedVersion
      : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{local ? t('Release locally') : t('Rename for the tracker')}</DialogTitle>
          <DialogDescription>
            {local ? (
              <>
                {here ? t('The file is moved into its own folder in the seeding folder') : <>{t('Instead of uploading it, the file is moved on')}{' '}{proposal?.target.name ?? t('the download client')}{t('\'s machine into its own folder')}</>}{here ? t(', then ITTUP uploads it to the tracker and adds it to {name}', { name: proposal?.target.name ?? 'qBittorrent' }) : proposal?.hasTrackerCommand ? t(', then the tracker command uploads it and seeds it there') : ''}.
                {(upload.status === 'QUEUED' || upload.status === 'UPLOADING') && t(' Its upload stops.')}
              </>
            ) : (
              <>
                {t('The file is moved on')}{' '}{proposal?.target.name ?? upload.server?.name ?? upload.localClient?.name ?? t('the server')}{' '}
                {t('into its own folder')}{proposal?.hasTrackerCommand ? t(', then the tracker command uploads it') : ''}.
              </>
            )}
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{loadError}</div>
        ) : !proposal ? (
          <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('Reading the file…')}</div>
        ) : (
          <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1 scrollbar-thin">
            <div className="space-y-2">
              <SectionTitle>{t('Analysis')}</SectionTitle>
              <Analysis analysis={proposal.analysis} />
            </div>

            {hasExtra && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {t('Languages other than ITA and ENG:')}{extra!.audio.length > 0 && <>  {t('audio {extra}', { extra: extra!.audio.join(', ') })}</>}
                  {extra!.audio.length > 0 && extra!.subtitles.length > 0 && ';'}
                  {extra!.subtitles.length > 0 && <>  {t('subtitles {extra}', { extra: extra!.subtitles.join(', ') })}</>}{t('. Continue anyway?')}</span>
              </div>
            )}

            <div className="space-y-3">
              <SectionTitle>{t('Name')}</SectionTitle>
              {episode ? (
                <div className="space-y-1.5">
                  {episode.film && (
                    <div className="space-y-1.5 pb-1.5">
                      <Label htmlFor="release-service">{t('Service')}</Label>
                      <Select id="release-service" value={episode.film.service} disabled={busy} onChange={(e) => pickService(e.target.value)}>
                        {!episode.film.service && (
                          <option value="" disabled>
                            {t('Choose the service…')}
                          </option>
                        )}
                        {/* Names with the same tag are one service */}
                        {episode.film.services
                          .filter((s, i, all) => all.findIndex((o) => o.tag === s.tag) === i)
                          .map((s) => (
                            <option key={s.tag} value={s.tag}>
                              {s.name} · {s.tag}
                            </option>
                          ))}
                      </Select>
                    </div>
                  )}
                  <Label htmlFor="release-name">{t('Release name')}</Label>
                  <Input id="release-name" value={name} onChange={(e) => setName(e.target.value)} autoFocus className="font-mono text-xs" />
                  {episode.missing.length > 0 ? (
                    <p className="text-xs text-warning">
                      {episode.film && !episode.film.service
                        ? t('Not found for the template: {list}. Choose the service, or complete the name by hand.', { list: episode.missing.join(', ') })
                        : t('Not found for the template: {list}. Complete the name by hand.', { list: episode.missing.join(', ') })}
                    </p>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      {episode.film ? t('From the template of the WEB-DL films (Settings)') : t('From the template of the series (Settings)')}
                      {episode.files && ` · ${t('typed by hand, the files take it too, each with its episode')}`}
                    </p>
                  )}
                  {(episode.others?.length ?? 0) > 0 && (
                    <div className="rounded-md border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
                      <p>{t('The episodes are not all alike. The pack has the name most of them give, but:')}</p>
                      <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                        {episode.others!.map((o) => (
                          <li key={o} className="break-all">
                            {o}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : (
              <>
              <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
                <div className="space-y-1.5">
                  <Label htmlFor="release-title">{t('Film name (Italian)')}</Label>
                  <Input id="release-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
                  <p className="text-[11px] text-muted-foreground">
                    {proposal.rip?.tmdbId ? t('From the rip (TMDB)') : t('From the file name')}
                  </p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="release-year">{t('Year')}</Label>
                  <Input
                    id="release-year"
                    value={year}
                    onChange={(e) => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    inputMode="numeric"
                    placeholder="1972"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="release-version">{t('Version')}</Label>
                  <Select id="release-version" value={versionChoice} onChange={(e) => setVersionChoice(e.target.value)}>
                    {versionChoice === CHOOSE && (
                      <option value={CHOOSE} disabled>
                        {t('Choose a version…')}</option>
                    )}
                    <option value="">{t('None (standard version)')}</option>
                    {proposal.versions.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                    <option value={OTHER}>{t('Other…')}</option>
                  </Select>
                  {versionChoice === OTHER && (
                    <Input value={customVersion} onChange={(e) => setCustomVersion(e.target.value)} placeholder={t('Version')} />
                  )}
                  {chosen && !chosen.toChoose && chosen.origin && (
                    <p className="text-[11px] text-muted-foreground">
                      {versionOrigin({ origin: chosen.origin, from: chosen.from }).replace(/^./, (c) => c.toUpperCase())}
                    </p>
                  )}
                  {suggestion && versionChoice === '' && (
                    <button
                      type="button"
                      onClick={() => pick(suggestion, proposal!.versions)}
                      className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <Lightbulb className="h-3 w-3" />
                      {t('The file name says')}{' '}{suggestion}{t(': use it')}</button>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label>{t('REMUX: a direct copy of the disc, not re-encoded?')}</Label>
                  <div className="grid grid-cols-2 gap-1 rounded-md border p-0.5">
                    {[true, false].map((value) => (
                      <button
                        key={String(value)}
                        type="button"
                        onClick={() => setRemux(value)}
                        className={cn(
                          'h-8 rounded text-sm transition-colors',
                          remux === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'
                        )}
                      >
                        {value ? t('Yes') : t('No')}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {chosen?.toChoose && (
                <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {t('The version is not the same everywhere:')}{' '}
                    {chosen.sources.map((s, i) => (
                      <span key={i}>
                        {i > 0 && ', '}
                        <span className="font-medium">{versionLabel(s.version)}</span> {versionOrigin(s)}
                      </span>
                    ))}
                    {t('. Choose the right one: it is kept for this file.')}</span>
                </div>
              )}

              {askTheatrical && (
                <div className="space-y-1.5">
                  <Label>{t('Theatrical: write it in the name?')}</Label>
                  <div className="grid grid-cols-2 gap-1 rounded-md border p-0.5">
                    {(
                      [
                        ['write', t('Yes, write THEATRICAL')],
                        ['omit', t('No, no version in the name')],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setTheatrical(value)}
                        className={cn(
                          'h-8 rounded text-sm transition-colors',
                          theatrical === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-accent'
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {preview?.autoHybrid && (
                <div className="flex items-start gap-2 rounded-md border border-info/40 bg-info/10 px-3 py-2 text-sm text-info">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {t('HYBRID added: a REMUX with Dolby Vision profile 8, a layer not native to the disc (and no VU).')}</span>
                </div>
              )}
              </>
              )}
            </div>

            <div className="space-y-2">
              <SectionTitle>{t('Result')}</SectionTitle>
              <div className="space-y-1 rounded-md border bg-muted/40 p-3 font-mono text-xs">
                {preview ? (
                  <>
                    <p className="flex items-center gap-1.5 text-muted-foreground">
                      <Folder className="h-3.5 w-3.5 shrink-0" />
                      {proposal.releaseDir}/
                    </p>
                    <p className="flex items-center gap-1.5 pl-4 break-all">
                      <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      {preview.folder}/
                    </p>
                    <div className="max-h-60 space-y-1 overflow-y-auto scrollbar-thin">
                      {(preview.files ?? [preview.filename]).map((f) => (
                        <p key={f} className="flex items-center gap-1.5 pl-8 break-all font-medium">
                          <FileVideo className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          {f}
                        </p>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="text-muted-foreground">…</p>
                )}
              </div>
              <p className="break-all text-[11px] text-muted-foreground">{t('From {remotePath}', { remotePath: proposal.remotePath })}</p>
              {!proposal.releaseTag && (
                <p className="text-[11px] text-muted-foreground">
                  {t('No release tag: set one in the')}{' '}{proposal.target.local ? 'client' : 'server'} {' '}{t('settings.')}</p>
              )}
            </div>
          </div>
        )}

        {/* Outside the scrolling part: always in sight next to the buttons */}
        {versionMissing ? (
          <p className="text-sm text-warning">{t('Choose the version first')}</p>
        ) : (
          preview?.error && <p className="text-sm text-destructive">{tr(preview.error)}</p>
        )}
        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>
        )}
        {conflict && (
          <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-all">{t('{conflict}. Overwrite it?', { conflict })}</span>
          </div>
        )}

        <DialogFooter className="sm:items-center">
          {proposal && (
            <p className="mr-auto text-sm text-muted-foreground">
              {proposal.hasTrackerCommand ? t('Move the file and upload it to the tracker?') : t('Move the file?')}
            </p>
          )}
          {upload.releaseStatus === 'CONFIRM' && !local && (
            <Button
              variant="ghost"
              onClick={async () => {
                await dismissRelease(upload.id);
                onOpenChange(false);
              }}
            >
              {t('Not now')}</Button>
          )}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}</Button>
          {conflict ? (
            <Button variant="destructive" disabled={!canConfirm} onClick={() => confirm(true)}>
              {busy && <Loader2 className="animate-spin" />}
              {t('Overwrite &')}{' '}{action.toLowerCase()}
            </Button>
          ) : (
            <Button disabled={!canConfirm} onClick={() => confirm()}>
              {busy && <Loader2 className="animate-spin" />}
              {action}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
