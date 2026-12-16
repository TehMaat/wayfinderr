'use client';

import { useEffect, useRef, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { uploadsApi } from '@/lib/api';
import type { DyadrrReport } from '@/lib/dyadrr';
import { formatMs } from '@/lib/merge';
import type { Spot } from '@/lib/report-spots';
import type { Upload } from '@/lib/store';
import { DEFAULT_TIMELINE_STEP, handBounds, TIMELINE_STEPS_MS, timeline, type HandBound, type TimelineFrame, type TimelineMark, type TimelineMarkKind, type TimelineStep } from '@/lib/timeline';
import { t, tn } from '@/lib/i18n';
import { MarkCreditsButton, MarkPointDialog, type CommonBoundsSetter, type CreditsStartSetter, type MarkKind } from './credits-start';
import { videoUpload } from './frame';
import { SpotClipDialog, type SpotFiles } from './spot-clips';

const MARK_LABELS: Record<TimelineMarkKind, string> = {
  'common-start': t('Film in common starts'),
  'italian-start': t('Italian starts'),
  'italian-end': t('Italian stops'),
  'common-end': t('Film in common ends'),
  credits: t('End credits start'),
};

/** The labels of the points marked by hand that Dyadrr took (#164, #168) */
const BY_HAND_LABELS: Partial<Record<TimelineMarkKind, string>> = {
  'common-start': t('Film in common starts (marked by hand)'),
  'common-end': t('Film in common ends (marked by hand)'),
  credits: t('End credits start (marked by hand)'),
};

/** The labels of the points saved on the pair that the last analysis was given and did not use (#201) */
const UNUSED_LABELS: Partial<Record<TimelineMarkKind, string>> = {
  'common-start': t('Film in common starts (marked by hand, not used by the last analysis)'),
  'common-end': t('Film in common ends (marked by hand, not used by the last analysis)'),
  credits: t('End credits start (marked by hand, not used by the last analysis)'),
};

/** The labels of the points saved on the pair and not analyzed yet (#175) */
const SAVED_LABELS: Partial<Record<TimelineMarkKind, string>> = {
  'common-start': t('Film in common starts (saved, not analyzed)'),
  'common-end': t('Film in common ends (saved, not analyzed)'),
  credits: t('End credits start (saved, not analyzed)'),
};

const MARK_TONES: Record<TimelineMarkKind, 'success' | 'info' | 'warning'> = {
  'common-start': 'info',
  'italian-start': 'success',
  'italian-end': 'success',
  'common-end': 'info',
  credits: 'warning',
};

const STEP_LABELS: Record<TimelineStep, string> = {
  30_000: t('30 s'),
  60_000: t('1 min'),
  300_000: t('5 min'),
};

/** Small frames: a strip of the whole film, not a picture to study (a click opens it bigger) */
const TIMELINE_FRAME_WIDTH = 160;

/**
 * Frames read a few at a time: Wayfinderr reads three at once and keeps a short line, and a
 * timeline asks for a hundred (#163). A frame waits for a place when it comes into view.
 */
const FRAMES_AT_ONCE = 4;
let reading = 0;
const waiting: (() => void)[] = [];
const takePlace = (go: () => void) => {
  if (reading < FRAMES_AT_ONCE) {
    reading++;
    go();
  } else {
    waiting.push(go);
  }
};
const leavePlace = () => {
  const next = waiting.shift();
  if (next) next();
  else reading = Math.max(0, reading - 1);
};

/** One frame of the timeline: read when it comes into view, one place in the line at a time */
function TimelineImage({ upload, atMs }: { upload: Upload; atMs: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const held = useRef(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        takePlace(() => {
          if (cancelled) {
            leavePlace();
            return;
          }
          held.current = true;
          setSrc(uploadsApi.frameUrl(upload.id, atMs / 1000, TIMELINE_FRAME_WIDTH, true));
        });
      },
      { rootMargin: '200px' }
    );
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
      if (held.current) {
        held.current = false;
        leavePlace();
      }
    };
  }, [upload.id, atMs]);
  const done = (ok: boolean) => {
    if (!ok) setFailed(true);
    if (held.current) {
      held.current = false;
      leavePlace();
    }
  };
  return (
    <div ref={box} className="flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-black">
      {failed ? (
        <ImageOff className="h-4 w-4 text-muted-foreground" aria-label={t('No frame here')} />
      ) : src ? (
        // A JPEG from our own API: next/image would only add a second resize
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={t('Frame at {time}', { time: formatMs(atMs) })} className="h-full w-full object-contain" onLoad={() => done(true)} onError={() => done(false)} />
      ) : null}
    </div>
  );
}

function TimelineCell({
  frame,
  upload,
  markTitle,
  onOpen,
  onMark,
}: {
  frame: TimelineFrame;
  upload: Upload;
  markTitle: string;
  onOpen: (() => void) | null;
  onMark: (() => void) | null;
}) {
  return (
    <figure className="min-w-0 space-y-1 self-start">
      {onOpen ? (
        <button type="button" onClick={onOpen} className="block w-full rounded-md hover:opacity-90" title={t('See this point in both files and download it')}>
          <TimelineImage upload={upload} atMs={frame.atMs} />
        </button>
      ) : (
        <TimelineImage upload={upload} atMs={frame.atMs} />
      )}
      <figcaption className="flex min-w-0 flex-wrap items-center gap-1 text-[11px] tabular text-muted-foreground">
        <span>{formatMs(frame.atMs)}</span>
        {onMark && <MarkCreditsButton onClick={onMark} title={markTitle} />}
        {frame.marks.map((m) => {
          const label = (m.saved && (m.unused ? UNUSED_LABELS : SAVED_LABELS)[m.kind]) || (m.byHand && BY_HAND_LABELS[m.kind]) || MARK_LABELS[m.kind];
          return (
            <Badge key={`${m.kind}-${m.saved ? 'saved' : 'report'}`} variant={m.saved ? 'outline' : MARK_TONES[m.kind]} className="max-w-full whitespace-normal px-1 py-0 text-[10px] leading-tight" title={`${label} ${formatMs(m.atMs)}`}>
              {label} {formatMs(m.atMs)}
            </Badge>
          );
        })}
      </figcaption>
    </figure>
  );
}

/** A point of the timeline as a spot, for the frames and clips of both files (#148, #153) */
const frameSpot = (positionMs: number, offsetMs: number): Spot => ({ kind: 'frame', positionMs, windowMs: 0, offsetMs, deviationMs: 0 });

/** One boundary of the film in common marked by hand, as Dyadrr took it (#168) */
function handBoundText(side: 'start' | 'end', b: HandBound): string {
  const time = formatMs(b.atMs);
  if (b.state === 'ignored') {
    const measured = b.measuredMs === null ? '—' : formatMs(b.measuredMs);
    return side === 'start'
      ? t('The start of the film in common marked at {time} is before the one Dyadrr measured ({measured}): not used.', { time, measured })
      : t('The end of the film in common marked at {time} is after the one Dyadrr measured ({measured}): not used.', { time, measured });
  }
  if (b.state === 'extended') {
    const measured = b.measuredMs === null ? '—' : formatMs(b.measuredMs);
    return side === 'start'
      ? t('The film in common starts at {time}, marked by hand before the one Dyadrr measured ({measured}): the stretch in between is taken without a check.', { time, measured })
      : t('The film in common ends at {time}, marked by hand after the one Dyadrr measured ({measured}): the stretch in between is taken without a check.', { time, measured });
  }
  const said =
    side === 'start' ? t('The film in common starts at {time}, marked by hand.', { time }) : t('The film in common ends at {time}, marked by hand.', { time });
  return b.measuredMs !== null && b.measuredMs !== b.atMs ? `${said} ${t('Dyadrr measured {time}.', { time: formatMs(b.measuredMs) })}` : said;
}

/** The boundaries of the film in common marked by hand, with the way back to the measured ones (#168) */
function HandBoundsNote({ report, onCommonBounds }: { report: DyadrrReport; onCommonBounds: CommonBoundsSetter | null }) {
  const [resetting, setResetting] = useState(false);
  const bounds = handBounds(report);
  if (!bounds) return null;
  return (
    <div className="space-y-1 text-sm">
      {bounds.start && <p className={bounds.start.state === 'ignored' ? 'text-warning' : undefined}>{handBoundText('start', bounds.start)}</p>}
      {bounds.end && <p className={bounds.end.state === 'ignored' ? 'text-warning' : undefined}>{handBoundText('end', bounds.end)}</p>}
      {onCommonBounds && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Button
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            disabled={resetting}
            onClick={() => {
              setResetting(true);
              onCommonBounds({ commonStartMs: null, commonEndMs: null }).finally(() => setResetting(false));
            }}
          >
            {t('Use the boundaries Dyadrr measured')}
          </Button>
          {t('The boundaries marked by hand are taken back: the merge uses those Dyadrr measured.')}
        </p>
      )}
    </div>
  );
}

/**
 * The timeline of the better video (issue #163): a frame at a regular step from the start to the
 * end of the film, with the points of the report on them. Nothing is read until it is opened.
 * The flag under a frame marks the start of the end credits (#164) or a boundary of the film in
 * common (#168) near it.
 */
export function Timeline({
  report,
  files,
  onCreditsStart = null,
  onCommonBounds = null,
  saved = [],
}: {
  report: DyadrrReport;
  files: SpotFiles;
  onCreditsStart?: CreditsStartSetter | null;
  onCommonBounds?: CommonBoundsSetter | null;
  /** The points saved on the pair the report does not show (#175, #201) */
  saved?: TimelineMark[];
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<TimelineStep>(DEFAULT_TIMELINE_STEP);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [marking, setMarking] = useState<number | null>(null);
  const line = timeline(report, step, saved);
  const video = videoUpload(files);
  if (!line) return null;
  const local = Boolean(video?.localFile);
  const kinds: MarkKind[] = [...(onCommonBounds ? (['common-start', 'common-end'] as const) : []), ...(onCreditsStart ? (['credits'] as const) : [])];
  const markTitle = onCommonBounds ? t('Mark a point of the film near here') : t('Mark the start of the end credits near here');
  // In the first half of the film the flag starts on where the film in common starts, then on the credits
  const initialKind = (atMs: number): MarkKind =>
    atMs < (line.filmStartMs + line.filmEndMs) / 2 && onCommonBounds ? 'common-start' : onCreditsStart ? 'credits' : 'common-end';
  const mark = async (kind: MarkKind, ms: number) => {
    if (kind === 'credits') await onCreditsStart!(ms);
    else await onCommonBounds!(kind === 'common-start' ? { commonStartMs: ms } : { commonEndMs: ms });
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t('The better video from the start to the end of the film, a frame at each step, with the points of the report: to see where the end credits really start, or where something changes.')}{' '}
        {line.offsetMs !== null && t('A click on a frame shows the same point in both files, with the clips to download.')}{' '}
        {onCommonBounds
          ? t('The flag under a frame marks near it where the film in common starts or ends, or the start of the end credits.')
          : onCreditsStart && t('The flag under a frame marks the start of the end credits near it.')}
      </p>
      <HandBoundsNote report={report} onCommonBounds={onCommonBounds} />
      <div className="flex flex-wrap items-center gap-2">
        {!open ? (
          <Button size="sm" variant="outline" disabled={!local} onClick={() => setOpen(true)}>
            {t('Show the timeline')}
          </Button>
        ) : (
          <>
            <span className="text-xs text-muted-foreground">{t('A frame every')}</span>
            {TIMELINE_STEPS_MS.map((s) => (
              <Button key={s} size="sm" variant={s === step ? 'default' : 'outline'} className="h-7 px-2 text-xs" onClick={() => setStep(s)}>
                {STEP_LABELS[s]}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground">{tn(line.frames.length, '{n} frame', '{n} frames')}</span>
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setOpen(false)}>
              {t('Hide')}
            </Button>
          </>
        )}
        {video !== undefined && !local && <span className="text-xs text-muted-foreground">{t('This file is no longer on this machine')}</span>}
      </div>
      {open && local && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
          {line.frames.map((f) => (
            <TimelineCell
              key={`${step}-${f.atMs}`}
              frame={f}
              upload={video!}
              markTitle={markTitle}
              onOpen={line.offsetMs === null ? null : () => setSpot(frameSpot(f.atMs, line.offsetMs!))}
              onMark={kinds.length > 0 ? () => setMarking(f.atMs) : null}
            />
          ))}
        </div>
      )}
      {spot && <SpotClipDialog report={report} spot={spot} files={files} onClose={() => setSpot(null)} />}
      {marking !== null && kinds.length > 0 && (
        <MarkPointDialog
          report={report}
          files={files}
          atMs={marking}
          kinds={kinds}
          initialKind={initialKind(marking)}
          onMark={mark}
          onClose={() => setMarking(null)}
        />
      )}
    </div>
  );
}
