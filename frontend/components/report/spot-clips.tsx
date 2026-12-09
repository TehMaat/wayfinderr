'use client';

import { useEffect, useState } from 'react';
import { Download, Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { uploadsApi } from '@/lib/api';
import { CLIP_MAX_MINUTES, clipWindow, clock } from '@/lib/download';
import { formatNumber, type DyadrrReport } from '@/lib/dyadrr';
import { uploadMedia } from '@/lib/media';
import { reportSpots, spotClipStarts, type Spot } from '@/lib/report-spots';
import type { Upload } from '@/lib/store';
import { formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** The pair's two files, by role; undefined while they are read */
export interface SpotFiles {
  reference: Upload | null | undefined;
  donor: Upload | null | undefined;
}

const SPOT_MINUTES = 1;
const SHOWN = 8;

const spotTime = (spot: Spot) => clock(spot.positionMs / 1000);
const deviation = (ms: number) => `${ms > 0 ? '+' : ''}${formatNumber(ms, Number.isInteger(ms) ? 0 : 1)} ms`;

/**
 * The points of the film behind a code (issue #148): their time on the better video, and a
 * click to download that stretch from both files.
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
          title={t('Download this stretch from both files')}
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
      {open && <SpotClipDialog spot={open} files={files} onClose={() => setOpen(null)} />}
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

function SpotClipDialog({ spot, files, onClose }: { spot: Spot; files: SpotFiles; onClose: () => void }) {
  const [minutes, setMinutes] = useState(String(SPOT_MINUTES));
  useEffect(() => setMinutes(String(SPOT_MINUTES)), [spot]);
  const mins = Number(minutes);
  const minutesValid = Number.isInteger(mins) && mins >= 1 && mins <= CLIP_MAX_MINUTES;
  const starts = spotClipStarts(spot, minutesValid ? mins : SPOT_MINUTES);
  const sides = [
    { role: 'reference' as const, label: t('Video'), tone: 'info' as const, upload: files.reference, start: starts.reference },
    { role: 'donor' as const, label: t('Italian'), tone: 'success' as const, upload: files.donor, start: starts.donor },
  ].map((side) => {
    const duration = side.upload ? (uploadMedia(side.upload).container?.duration ?? null) : null;
    const clip = minutesValid ? clipWindow(side.start, mins, duration) : null;
    const size = clip && side.upload && duration ? (clip.length * Number(side.upload.size)) / duration : null;
    return { ...side, clip, size, local: Boolean(side.upload?.localFile) };
  });
  const ready = minutesValid && sides.every((s) => s.local && s.clip);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Clips at {time}', { time: spotTime(spot) })}</DialogTitle>
          <DialogDescription>
            {t('The same stretch of the film from both files of the pair, cut without re-encoding, to compare them on this computer.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="w-28 space-y-1.5">
            <Label htmlFor="spot-minutes">{t('Minutes')}</Label>
            <Input id="spot-minutes" type="number" min={1} max={CLIP_MAX_MINUTES} value={minutes} onChange={(e) => setMinutes(e.target.value)} />
          </div>
          <div className="space-y-2 rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {sides.map((s) => (
              <div key={s.role} className="space-y-0.5">
                <div className="flex min-w-0 items-center gap-2">
                  <Badge variant={s.tone} className="w-14 shrink-0 justify-center">
                    {s.label}
                  </Badge>
                  <span className="truncate text-xs" title={s.upload?.filename}>
                    {s.upload?.filename ?? '…'}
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
            {spot.deviationMs === null
              ? t('This point matched nowhere: the Italian file is cut at the offset S.')
              : t('The Italian file is cut where this point matched, {deviation} from the offset S.', { deviation: deviation(spot.deviationMs) })}{' '}
            {t('The browser may ask once to allow downloading several files.')}</p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('Cancel')}</Button>
          <Button
            disabled={!ready}
            onClick={() => {
              downloadAll(sides.map((s) => uploadsApi.clipUrl(s.upload!.id, s.clip!.start, mins)));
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
