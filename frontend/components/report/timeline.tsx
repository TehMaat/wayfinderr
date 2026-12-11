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
import { DEFAULT_TIMELINE_STEP, TIMELINE_STEPS_MS, timeline, type TimelineFrame, type TimelineMarkKind, type TimelineStep } from '@/lib/timeline';
import { t, tn } from '@/lib/i18n';
import { CreditsStartDialog, MarkCreditsButton, type CreditsStartSetter } from './credits-start';
import { videoUpload } from './frame';
import { SpotClipDialog, type SpotFiles } from './spot-clips';

const MARK_LABELS: Record<TimelineMarkKind, string> = {
  'common-start': t('Film in common starts'),
  'italian-start': t('Italian starts'),
  'italian-end': t('Italian stops'),
  'common-end': t('Film in common ends'),
  credits: t('End credits start'),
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
 * Frames read a few at a time: Wayfinderr reads two at once and keeps a short line, and a
 * timeline asks for a hundred (#163). A frame waits for a place when it comes into view.
 */
const FRAMES_AT_ONCE = 3;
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
          setSrc(uploadsApi.frameUrl(upload.id, atMs / 1000, TIMELINE_FRAME_WIDTH));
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
  byHand,
  onOpen,
  onMark,
}: {
  frame: TimelineFrame;
  upload: Upload;
  byHand: boolean;
  onOpen: (() => void) | null;
  onMark: (() => void) | null;
}) {
  const label = (kind: TimelineMarkKind) => (kind === 'credits' && byHand ? t('End credits start (marked by hand)') : MARK_LABELS[kind]);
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
        {onMark && <MarkCreditsButton onClick={onMark} />}
        {frame.marks.map((m) => (
          <Badge key={m.kind} variant={MARK_TONES[m.kind]} className="max-w-full whitespace-normal px-1 py-0 text-[10px] leading-tight" title={`${label(m.kind)} ${formatMs(m.atMs)}`}>
            {label(m.kind)} {formatMs(m.atMs)}
          </Badge>
        ))}
      </figcaption>
    </figure>
  );
}

/** A point of the timeline as a spot, for the frames and clips of both files (#148, #153) */
const frameSpot = (positionMs: number, offsetMs: number): Spot => ({ kind: 'frame', positionMs, windowMs: 0, offsetMs, deviationMs: 0 });

/**
 * The timeline of the better video (issue #163): a frame at a regular step from the start to the
 * end of the film, with the points of the report on them. Nothing is read until it is opened.
 */
export function Timeline({ report, files, onCreditsStart = null }: { report: DyadrrReport; files: SpotFiles; onCreditsStart?: CreditsStartSetter | null }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<TimelineStep>(DEFAULT_TIMELINE_STEP);
  const [spot, setSpot] = useState<Spot | null>(null);
  const [marking, setMarking] = useState<number | null>(null);
  const line = timeline(report, step);
  const video = videoUpload(files);
  if (!line) return null;
  const local = Boolean(video?.localFile);
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t('The better video from the start to the end of the film, a frame at each step, with the points of the report: to see where the end credits really start, or where something changes.')}{' '}
        {line.offsetMs !== null && t('A click on a frame shows the same point in both files, with the clips to download.')}{' '}
        {onCreditsStart && t('The flag under a frame marks the start of the end credits near it.')}
      </p>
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
              byHand={report.measurement?.credits?.origin === 'option'}
              onOpen={line.offsetMs === null ? null : () => setSpot(frameSpot(f.atMs, line.offsetMs!))}
              onMark={onCreditsStart ? () => setMarking(f.atMs) : null}
            />
          ))}
        </div>
      )}
      {spot && <SpotClipDialog report={report} spot={spot} files={files} onClose={() => setSpot(null)} />}
      {marking !== null && onCreditsStart && (
        <CreditsStartDialog report={report} files={files} atMs={marking} onMark={onCreditsStart} onClose={() => setMarking(null)} />
      )}
    </div>
  );
}
