'use client';

import { useState } from 'react';
import { ImageOff, Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { uploadsApi } from '@/lib/api';
import { formatNumber, type CreditsSignal, type DyadrrReport } from '@/lib/dyadrr';
import { barPercent, filmEnding, type FilmEnding } from '@/lib/film-ending';
import { formatMs } from '@/lib/merge';
import type { Spot } from '@/lib/report-spots';
import type { Upload } from '@/lib/store';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { SpotClipDialog, type SpotFiles } from './spot-clips';

const SIGNAL_LABELS: Record<CreditsSignal, string> = {
  subtitles: t('Subtitles'),
  chapters: t('Chapters'),
  audio: t('Audio'),
  video: t('Video'),
};

const minutes = (ms: number) => formatNumber(ms / 60_000, ms < 600_000 ? 1 : 0);
const signed = (ms: number) => (ms === 0 ? '0' : `${ms > 0 ? '+' : '−'}${Math.abs(ms / 1000)} s`);

/** A point of the end as a spot, for the clips of both files (#148) */
const endingSpot = (positionMs: number, offsetMs: number): Spot => ({ kind: 'ending', positionMs, windowMs: 0, offsetMs, deviationMs: 0 });

/** The upload with the better video's timeline: the better video, or the merged file once its inputs are gone (#149) */
const videoUpload = (files: SpotFiles | null): Upload | null | undefined => {
  if (!files) return null;
  if (files.reference?.localFile) return files.reference;
  if (files.merged?.localFile) return files.merged;
  return files.reference ?? files.merged;
};

/**
 * One frame of a file, read by Wayfinderr when it is shown (#152): the file is only read. A file
 * no longer on this machine, or a frame that cannot be read, shows why.
 */
function Frame({ upload, atMs, caption, tone }: { upload: Upload | null | undefined; atMs: number; caption: React.ReactNode; tone?: 'warning' }) {
  const [failed, setFailed] = useState(false);
  const usable = upload?.localFile && atMs >= 0;
  return (
    <figure className="min-w-0 space-y-1">
      <div className={cn('flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-black', tone === 'warning' && 'border-warning/60')}>
        {upload === undefined ? (
          <span className="text-[11px] text-muted-foreground">{t('Reading the file…')}</span>
        ) : !usable || failed ? (
          <span className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-muted-foreground">
            <ImageOff className="h-4 w-4" />
            {!usable ? t('This file is no longer on this machine') : t('No frame here')}
          </span>
        ) : (
          // A JPEG from our own API: next/image would only add a second resize
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={uploadsApi.frameUrl(upload.id, atMs / 1000)}
            alt={t('Frame at {time}', { time: formatMs(atMs) })}
            loading="lazy"
            className="h-full w-full object-contain"
            onError={() => setFailed(true)}
          />
        )}
      </div>
      <figcaption className="truncate text-[11px] tabular text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

/** The end of the film on a bar: where the Italian stops, where the credits start, and the four signals under it */
function EndingBar({ e }: { e: FilmEnding }) {
  const at = (ms: number) => `${barPercent(e, ms)}%`;
  const gap = e.creditsStartMs !== null && e.italianEndMs !== null && e.missingMs !== null && e.missingMs > 0;
  const italianShown = e.italianEndMs !== null && !e.italianToTheEnd;
  return (
    <div className="space-y-1.5">
      <div className="relative h-4 text-[10px] text-muted-foreground">
        {italianShown && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap text-success" style={{ left: at(e.italianEndMs!) }}>
            {t('Italian stops')}
          </span>
        )}
        {e.creditsStartMs !== null && (
          <span className="absolute -translate-x-1/2 whitespace-nowrap text-info" style={{ left: at(e.creditsStartMs) }}>
            {t('End credits')}
          </span>
        )}
      </div>
      <div className="relative h-8 overflow-hidden rounded-md border bg-muted/40">
        {/* The credits, from their start to the end of the film */}
        {e.creditsStartMs !== null && <div className="absolute inset-y-0 right-0 bg-foreground/10" style={{ left: at(e.creditsStartMs) }} />}
        {/* The film without Italian before the credits */}
        {gap && (
          <div
            className="absolute inset-y-0 flex items-center justify-center bg-destructive/25 text-[10px] font-medium text-destructive"
            style={{ left: at(e.italianEndMs!), width: `${barPercent(e, e.creditsStartMs!) - barPercent(e, e.italianEndMs!)}%` }}
            title={t('{n} min of film without Italian', { n: minutes(e.missingMs!) })}
          >
            <span className="truncate px-1">{t('{n} min without Italian', { n: minutes(e.missingMs!) })}</span>
          </div>
        )}
        {/* The signals: short ticks at the bottom, coloured when they agree */}
        {e.signals.map((s) => (
          <div
            key={s.name}
            className={cn('absolute bottom-0 h-2.5 w-px', s.agreeing ? 'bg-info' : 'bg-muted-foreground')}
            style={{ left: at(s.atMs) }}
            title={`${SIGNAL_LABELS[s.name]} · ${formatMs(s.atMs)}`}
          />
        ))}
        {italianShown && (
          <div className="absolute inset-y-0 w-0.5 bg-success" style={{ left: at(e.italianEndMs!) }} title={t('The Italian stops at {time}', { time: formatMs(e.italianEndMs!) })} />
        )}
        {e.creditsStartMs !== null && (
          <div className="absolute inset-y-0 w-0.5 bg-info" style={{ left: at(e.creditsStartMs) }} title={t('The end credits start at {time}', { time: formatMs(e.creditsStartMs) })} />
        )}
      </div>
      <div className="flex justify-between text-[11px] tabular text-muted-foreground">
        <span>{formatMs(e.fromMs)}</span>
        <span>{formatMs(e.toMs)}</span>
      </div>
      {e.signals.length > 0 && (
        <div className="flex flex-wrap gap-1.5 text-[11px]">
          {e.signals.map((s) => (
            <span
              key={s.name}
              className={cn('rounded-md border px-1.5 py-0.5 tabular', s.agreeing ? 'border-info/50 bg-info/10 text-info' : 'text-muted-foreground')}
              title={s.agreeing ? undefined : t('does not agree')}
            >
              {SIGNAL_LABELS[s.name]} {formatMs(s.atMs)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The end of the film (issue #152): where the Italian stops and where the end credits start,
 * as Dyadrr recognized them (TehMaat/dyadrr#69), with frames at both points and the clips ready.
 * Null when the report has no end credits measured.
 */
export function FilmEnding({ report, files }: { report: DyadrrReport; files: SpotFiles | null }) {
  const [open, setOpen] = useState<Spot | null>(null);
  const e = filmEnding(report);
  if (!e) return null;
  const video = videoUpload(files);
  const S = e.offsetMs;
  const stopsBefore = e.missingMs !== null && e.missingMs > 0 && e.ending?.result === 'fail';
  const italianPoint = e.italianEndMs !== null && !e.italianToTheEnd ? e.italianEndMs : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        {e.creditsStartMs !== null ? (
          <p>
            {t('The end credits start at {time}: {signals} agree.', {
              time: formatMs(e.creditsStartMs),
              signals: e.signals.filter((s) => s.agreeing).map((s) => SIGNAL_LABELS[s.name].toLowerCase()).join(', '),
            })}
          </p>
        ) : (
          <p className="text-muted-foreground">
            {t('End credits not recognized: no check of the ending.')}
            {e.credits.reason && <span className="tabular"> ({e.credits.reason})</span>}
          </p>
        )}
        {e.italianEndMs === null ? (
          <p className="text-muted-foreground">{t('Where the Italian stops depends on a choice still pending.')}</p>
        ) : e.italianToTheEnd ? (
          <p className="text-muted-foreground">{t('The Italian goes on to the end of the film.')}</p>
        ) : stopsBefore ? (
          <p className="text-destructive">
            {t('The Italian stops at {time}, {n} min of film before the end credits: the film would end without Italian.', {
              time: formatMs(e.italianEndMs),
              n: minutes(e.missingMs!),
            })}
          </p>
        ) : (
          <p className="text-muted-foreground">{t('The Italian stops at {time}.', { time: formatMs(e.italianEndMs) })}</p>
        )}
        {(e.ending?.refusedValues ?? []).map((v) => (
          <p key={`${v.choice}-${v.value}`} className="text-xs text-warning">
            {t('With {choice} {value} the Italian would stop {n} min before the end credits: the merge refuses it.', {
              choice: v.choice,
              value: v.value,
              n: minutes(v.missingMs),
            })}
          </p>
        ))}
      </div>

      <EndingBar e={e} />

      {e.creditsStartMs !== null && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">{t('Around the start of the end credits')}</p>
          <p className="text-xs text-muted-foreground">{t('Before it the film, after it text on black: if the film goes on after it, the credits start later.')}</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {e.creditsFrames.map((f) => (
              <Frame
                key={f.offsetMs}
                upload={video}
                atMs={f.atMs}
                caption={
                  <>
                    {formatMs(f.atMs)} <span className={f.offsetMs === 0 ? 'text-info' : undefined}>{signed(f.offsetMs)}</span>
                  </>
                }
              />
            ))}
          </div>
        </div>
      )}

      {italianPoint !== null && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">{t('Where the Italian stops, at {time}', { time: formatMs(italianPoint) })}</p>
          <p className="text-xs text-muted-foreground">
            {t('The better video, which goes on without Italian, and the Italian file at the same point of the film: if it shows another scene, its ending is different.')}
          </p>
          <div className="grid grid-cols-2 gap-2 lg:max-w-2xl">
            <Frame
              upload={video}
              atMs={italianPoint}
              tone={stopsBefore ? 'warning' : undefined}
              caption={
                <>
                  <Badge variant="info" className="mr-1 px-1 py-0 text-[10px]">
                    {t('Video')}
                  </Badge>
                  {formatMs(italianPoint)}
                </>
              }
            />
            <Frame
              upload={files ? files.donor : null}
              atMs={S === null ? -1 : italianPoint - S}
              caption={
                <>
                  <Badge variant="success" className="mr-1 px-1 py-0 text-[10px]">
                    {t('Italian')}
                  </Badge>
                  {S === null ? '—' : formatMs(italianPoint - S)}
                </>
              }
            />
          </div>
        </div>
      )}

      {files && S !== null && (italianPoint !== null || e.creditsStartMs !== null) && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="flex items-center gap-1 text-muted-foreground">
            <Scissors className="h-3 w-3" />
            {t('Clips at')}
          </span>
          {italianPoint !== null && (
            <button type="button" onClick={() => setOpen(endingSpot(italianPoint, S))} className="rounded-md border px-1.5 py-0.5 hover:bg-accent hover:text-foreground">
              {t('where the Italian stops')} <span className="tabular text-muted-foreground">{formatMs(italianPoint)}</span>
            </button>
          )}
          {e.creditsStartMs !== null && (
            <button type="button" onClick={() => setOpen(endingSpot(e.creditsStartMs!, S))} className="rounded-md border px-1.5 py-0.5 hover:bg-accent hover:text-foreground">
              {t('the start of the end credits')} <span className="tabular text-muted-foreground">{formatMs(e.creditsStartMs)}</span>
            </button>
          )}
        </div>
      )}
      {open && files && <SpotClipDialog report={report} spot={open} files={files} onClose={() => setOpen(null)} />}
    </div>
  );
}
