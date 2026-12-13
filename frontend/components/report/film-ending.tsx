'use client';

import { useState } from 'react';
import { Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatNumber, type CreditsSignal, type DyadrrReport } from '@/lib/dyadrr';
import { barPercent, filmEnding, type FilmEnding, type LookFrame } from '@/lib/film-ending';
import { formatMs } from '@/lib/merge';
import type { Spot } from '@/lib/report-spots';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Button } from '@/components/ui/button';
import { CreditsStartDialog, MarkCreditsButton, type CreditsStartSetter } from './credits-start';
import { Frame, videoUpload } from './frame';
import { SpotClipDialog, type SpotFiles } from './spot-clips';

const SIGNAL_LABELS: Record<CreditsSignal, string> = {
  subtitles: t('Subtitles'),
  chapters: t('Chapters'),
  audio: t('Audio'),
  video: t('Video'),
};

const LOOK_LABELS: Record<LookFrame['kind'], string> = { ...SIGNAL_LABELS, read: t('Video read from') };

const minutes = (ms: number) => formatNumber(ms / 60_000, ms < 600_000 ? 1 : 0);
const signed = (ms: number) => (ms === 0 ? '0' : `${ms > 0 ? '+' : '−'}${Math.abs(ms / 1000)} s`);

/** A point of the end as a spot, for the clips of both files (#148) */
const endingSpot = (positionMs: number, offsetMs: number): Spot => ({ kind: 'ending', positionMs, windowMs: 0, offsetMs, deviationMs: 0 });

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
export function FilmEnding({
  report,
  files,
  onCreditsStart = null,
}: {
  report: DyadrrReport;
  files: SpotFiles | null;
  onCreditsStart?: CreditsStartSetter | null;
}) {
  const [open, setOpen] = useState<Spot | null>(null);
  const [marking, setMarking] = useState<number | null>(null);
  const [resetting, setResetting] = useState(false);
  const e = filmEnding(report);
  if (!e) return null;
  const video = videoUpload(files);
  const S = e.offsetMs;
  const stopsBefore = e.missingMs !== null && e.missingMs > 0 && e.ending?.result === 'fail';
  const italianPoint = e.italianEndMs !== null && !e.italianToTheEnd ? e.italianEndMs : null;

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-sm">
        {e.byHand ? (
          <p>
            {t('The end credits start at {time}, marked by hand.', { time: formatMs(e.creditsStartMs!) })}{' '}
            <span className="text-muted-foreground">
              {e.measuredStartMs === null
                ? t('Dyadrr does not recognize them.')
                : e.measuredStartMs === e.creditsStartMs
                  ? t('The signals agree.')
                  : t('The signals agree on {time}.', { time: formatMs(e.measuredStartMs) })}
            </span>
          </p>
        ) : e.creditsStartMs !== null ? (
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
        {onCreditsStart && e.byHand && (
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              disabled={resetting}
              onClick={() => {
                setResetting(true);
                onCreditsStart(null).finally(() => setResetting(false));
              }}
            >
              {t('Use the start Dyadrr measured')}
            </Button>
            {t('The start marked by hand is taken back: the merge uses the one Dyadrr measured.')}
          </p>
        )}
        {onCreditsStart && !e.byHand && (
          <p className="text-xs text-muted-foreground">
            {t('Not the right place? The flag under a frame, here or in the timeline, marks the start of the end credits by hand.')}
          </p>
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
                    {onCreditsStart && (
                      <>
                        {' '}
                        <MarkCreditsButton onClick={() => setMarking(f.atMs)} />
                      </>
                    )}
                  </>
                }
              />
            ))}
          </div>
        </div>
      )}

      {e.lookFrames.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium">{t('At the signals Dyadrr found')}</p>
          <p className="text-xs text-muted-foreground">
            {t('Dyadrr did not recognize the end credits: the better video at each of its signals and where it started reading the video, to see where they start.')}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {e.lookFrames.map((f) => (
              <Frame
                key={`${f.kind}-${f.atMs}`}
                upload={video}
                atMs={f.atMs}
                caption={
                  <>
                    {`${LOOK_LABELS[f.kind]} ${formatMs(f.atMs)}`}
                    {onCreditsStart && (
                      <>
                        {' '}
                        <MarkCreditsButton onClick={() => setMarking(f.atMs)} />
                      </>
                    )}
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
      {marking !== null && onCreditsStart && (
        <CreditsStartDialog report={report} files={files} atMs={marking} onMark={onCreditsStart} onClose={() => setMarking(null)} />
      )}
    </div>
  );
}
