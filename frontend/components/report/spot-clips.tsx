'use client';

import { useEffect, useState } from 'react';
import { Download, Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { SourceRole } from '@/components/source-role';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { uploadsApi } from '@/lib/api';
import { CLIP_MAX_MINUTES, clipWindow, clock } from '@/lib/download';
import { formatNumber, type DyadrrReport } from '@/lib/dyadrr';
import { uploadMedia } from '@/lib/media';
import { fileName } from '@/lib/merge';
import { reportSpots, spotClipStarts, spotFrames, type Spot } from '@/lib/report-spots';
import type { Upload } from '@/lib/store';
import { cn, formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Frame, videoUpload } from './frame';

/**
 * The pair's two files, by role, and the merged file once the pair is merged and the file picked
 * up (#149); undefined while they are read, null when gone (merged: or never there).
 */
export interface SpotFiles {
  reference: Upload | null | undefined;
  donor: Upload | null | undefined;
  merged?: Upload | null | undefined;
}

const SPOT_MINUTES = 1;
const SHOWN = 8;

const spotTime = (spot: Spot) => clock(spot.positionMs / 1000);
const deviation = (ms: number) => `${ms > 0 ? '+' : ''}${formatNumber(ms, Number.isInteger(ms) ? 0 : 1)} ms`;

/**
 * The points of the film behind a code (issue #148): their time on the better video, and a
 * click to see the point in both files (#153) and download that stretch from both.
 */
export function SpotClips({ report, code, files }: { report: DyadrrReport; code: string; files: SpotFiles }) {
  const spots = reportSpots(report, code);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Spot | null>(null);
  if (spots.length === 0) return null;
  const shown = all ? spots : spots.slice(0, SHOWN);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="flex items-center gap-1 text-muted-foreground">
        <Scissors className="h-3 w-3" />
        {t('Clips at')}
      </span>
      {shown.map((spot, i) => (
        <button
          key={i}
          type="button"
          onClick={() => setOpen(spot)}
          className="rounded-md border px-1.5 py-0.5 tabular hover:bg-accent hover:text-foreground"
          title={t('See this point in both files and download it')}
        >
          {spotTime(spot)}
          {spot.deviationMs !== null && <span className="text-muted-foreground"> {deviation(spot.deviationMs)}</span>}
        </button>
      ))}
      {spots.length > SHOWN && (
        <button type="button" onClick={() => setAll(!all)} className="text-muted-foreground underline-offset-2 hover:underline">
          {all ? t('fewer') : t('{n} more', { n: spots.length - SHOWN })}
        </button>
      )}
      {open && <SpotClipDialog report={report} spot={open} files={files} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Downloads one after the other: the browser may ask once to allow several files */
function downloadAll(urls: string[]) {
  urls.forEach((url, i) =>
    setTimeout(() => {
      const a = document.createElement('a');
      a.href = url;
      a.download = '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }, i * 800)
  );
}

/** The name of a file of the pair from the report, when its upload is gone */
const pathName = (report: DyadrrReport, role: 'reference' | 'donor'): string => {
  const index = report.roles?.[role];
  const file = index === undefined ? undefined : (report.inputs?.[index]?.path ?? report.arguments?.files?.[index]);
  return file ? fileName(file) : '…';
};

/** Where the merged file has no Italian audio: before or after the Italian of the plan */
const outsideItalian = (report: DyadrrReport, spot: Spot): boolean => {
  const italian = report.plan?.italian;
  if (!italian || italian.startMs === null || italian.endMs === null) return false;
  const centre = spot.positionMs + spot.windowMs / 2;
  return centre < italian.startMs || centre > italian.endMs;
};

const step = (ms: number) => (ms === 0 ? '' : ` ${ms > 0 ? '+' : '−'}${Math.abs(ms / 1000)} s`);

/**
 * The two files side by side at a point (issue #153): the better video at the point and the
 * Italian file at the same point of the film, at the offset S and, when the point matched
 * elsewhere, where it matched; two seconds before and after too, for scenes that hardly move.
 */
function SpotFrames({ report, spot, files }: { report: DyadrrReport; spot: Spot; files: SpotFiles }) {
  const f = spotFrames(report, spot);
  const video = videoUpload(files);
  // A deleted Italian file would only repeat its notice under every frame
  const donorGone = files.donor !== undefined && !files.donor?.localFile;
  const columns = [
    { key: 'video', label: t('Video'), role: 'video' as const, tone: undefined, upload: video, at: (x: (typeof f.frames)[number]) => x.videoMs },
    ...(donorGone ? [] : [{ key: 'offset', label: t('Italian at the offset S'), role: 'italian' as const, tone: undefined, upload: files.donor, at: (x: (typeof f.frames)[number]) => x.atOffsetMs }]),
    ...(f.matchedMs === null || donorGone
      ? []
      : [
          {
            key: 'matched',
            label: t('Italian where this point matched'),
            role: 'italian' as const,
            tone: 'warning' as const,
            upload: files.donor,
            at: (x: (typeof f.frames)[number]) => x.whereMatchedMs!,
          },
        ]),
  ];
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">
        {t('Both files at this point of the film, and two seconds before and after: the same picture means that the video there is lined up.')}{' '}
        {t('A frame is an instant: it shows the video lined up within a few frames, not the audio in sync.')}
      </p>
      {donorGone && <p className="text-xs text-warning">{t('The Italian file is no longer on this machine: only the better video is shown.')}</p>}
      <div className={cn('grid gap-2', columns.length === 3 ? 'grid-cols-3' : columns.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
        {columns.map((c) => (
          // Only the better video: its label over its three frames in a row
          <div key={c.key} className={cn('min-w-0', columns.length === 1 && 'col-span-3')}>
            <SourceRole role={c.role} variant={c.tone} className="max-w-full">
              {c.label}
            </SourceRole>
          </div>
        ))}
        {f.frames.map((x) =>
          columns.map((c) => (
            <Frame
              key={`${x.stepMs}-${c.key}`}
              upload={c.upload}
              atMs={c.at(x)}
              caption={
                <>
                  {clock(Math.max(0, c.at(x)) / 1000)}
                  {step(x.stepMs)}
                </>
              }
            />
          ))
        )}
      </div>
    </div>
  );
}

export function SpotClipDialog({ report, spot, files, onClose }: { report: DyadrrReport; spot: Spot; files: SpotFiles; onClose: () => void }) {
  const [minutes, setMinutes] = useState(String(SPOT_MINUTES));
  useEffect(() => setMinutes(String(SPOT_MINUTES)), [spot]);
  const mins = Number(minutes);
  const minutesValid = Number.isInteger(mins) && mins >= 1 && mins <= CLIP_MAX_MINUTES;
  const starts = spotClipStarts(spot, minutesValid ? mins : SPOT_MINUTES);
  const sides = [
    { role: 'reference' as const, label: t('Video'), tone: 'info' as const, upload: files.reference, start: starts.reference },
    { role: 'donor' as const, label: t('Italian'), tone: 'success' as const, upload: files.donor, start: starts.donor },
    // The merged file has the timeline of the better video: the same start (#149)
    ...(files.merged !== null && files.merged !== undefined
      ? [{ role: 'merged' as const, label: t('Merged file'), tone: 'default' as const, upload: files.merged, start: starts.reference }]
      : []),
  ].map((side) => {
    const duration = side.upload ? (uploadMedia(side.upload).container?.duration ?? null) : null;
    const clip = minutesValid ? clipWindow(side.start, mins, duration) : null;
    const size = clip && side.upload && duration ? (clip.length * Number(side.upload.size)) / duration : null;
    return { ...side, clip, size, local: Boolean(side.upload?.localFile) };
  });
  const inputs = sides.filter((s) => s.role !== 'merged');
  const merged = sides.find((s) => s.role === 'merged');
  const ready = minutesValid && inputs.every((s) => s.local && s.clip);
  const mergedReady = Boolean(minutesValid && merged?.local && merged.clip);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('Frames and clips at {time}', { time: spotTime(spot) })}</DialogTitle>
          <DialogDescription>
            {t('The same point of the film in both files of the pair, and the same stretch cut without re-encoding, to compare them on this computer.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <SpotFrames report={report} spot={spot} files={files} />
          <div className="w-28 space-y-1.5">
            <Label htmlFor="spot-minutes">{t('Minutes')}</Label>
            <Input id="spot-minutes" type="number" min={1} max={CLIP_MAX_MINUTES} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <div className="space-y-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {sides.map((s) => (
              <div key={s.role} className="space-y-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  {s.role === 'merged' ? (
                    <Badge variant="default" className="w-[6.5rem] shrink-0 justify-center">
                      {s.label}
                    </Badge>
                  ) : (
                    <SourceRole role={s.role === 'reference' ? 'video' : 'italian'} className={cn('shrink-0', merged ? 'w-[6.5rem]' : 'w-[5.5rem]')} />
                  )}
                  <span className="truncate text-xs" title={s.upload?.filename}>
                    {s.upload?.filename ?? (s.upload === null && s.role !== 'merged' ? pathName(report, s.role) : '…')}
                  </span>
                </div>
                <p className="tabular text-xs">
                  {s.upload === undefined ? (
                    <span className="text-muted-foreground">{t('Reading the file…')}</span>
                  ) : !s.local ? (
                    <span className="text-warning">{t('This file is no longer on this machine')}</span>
                  ) : !minutesValid ? (
                    <span className="text-muted-foreground">{t('From 1 to {max} minutes', { max: CLIP_MAX_MINUTES })}</span>
                  ) : s.clip ? (
                    <>
                      {clock(s.clip.start)} → {clock(s.clip.start + s.clip.length)}
                      {s.size !== null && <span className="text-muted-foreground"> · {t('about {size}', { size: formatBytes(s.size, 1) })}</span>}
                    </>
                  ) : (
                    <span className="text-muted-foreground">{t('The clip would start after the end of the film')}</span>
                  )}
                </p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {spot.kind === 'ending' || spot.kind === 'frame'
              ? t('The Italian file is cut at the offset S.')
              : spot.deviationMs === null
              ? t('This point matched nowhere: the Italian file is cut at the offset S.')
              : t('The Italian file is cut where this point matched, {deviation} from the offset S.', { deviation: deviation(spot.deviationMs) })}{' '}
            {t('The browser may ask once to allow downloading several files.')}</p>
          {merged && (
            <p className="text-xs text-muted-foreground">
              {t('The merged file is cut at the same time as the better video: there the Italian audio plays over the better video.')}
              {outsideItalian(report, spot) && (
                <span className="text-warning"> {t('At this point the merged file has no Italian audio: the plan cuts it there.')}</span>
              )}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}</Button>
          {merged?.local && (
            <Button
              variant="outline"
              disabled={!mergedReady}
              onClick={() => {
                downloadAll([uploadsApi.clipUrl(merged.upload!.id, merged.clip!.start, mins)]);
                onClose();
              }}
            >
              <Download />
              {t('Download the merged file')}</Button>
          )}
          <Button
            disabled={!ready}
            onClick={() => {
              downloadAll(inputs.map((s) => uploadsApi.clipUrl(s.upload!.id, s.clip!.start, mins)));
              onClose();
            }}
          >
            <Download />
            {t('Download both')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
