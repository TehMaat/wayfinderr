'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, Download, Film, Scissors } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input, Label, Select } from '@/components/ui/input';
import { uploadsApi } from '@/lib/api';
import { CLIP_DEFAULT_MINUTES, CLIP_MAX_MINUTES, clipWindow, clock, parseClock, type ClipFrom } from '@/lib/download';
import { uploadMedia } from '@/lib/media';
import type { Upload } from '@/lib/store';
import { formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';

type Where = 'start' | 'end' | 'at';

/**
 * A clip of an upload's file, cut without re-encoding (issue #142): the first minutes, the
 * last ones (where the two files of a pair open and end differently), or from a time.
 * Downloaded by the browser as a plain link, like the whole file.
 */
export function ClipDialog({ upload, open, onOpenChange }: { upload: Upload; open: boolean; onOpenChange: (open: boolean) => void }) {
  const container = uploadMedia(upload).container;
  const duration = container?.duration ?? null;
  const [where, setWhere] = useState<Where>('start');
  const [at, setAt] = useState('');
  const [minutes, setMinutes] = useState(String(CLIP_DEFAULT_MINUTES));

  useEffect(() => {
    if (!open) return;
    setWhere('start');
    setAt('');
    setMinutes(String(CLIP_DEFAULT_MINUTES));
  }, [open]);

  const mins = Number(minutes);
  const minutesValid = Number.isInteger(mins) && mins >= 1 && mins <= CLIP_MAX_MINUTES;
  const atSeconds = where === 'at' ? parseClock(at) : null;
  const from: ClipFrom | null = where === 'at' ? atSeconds : where;
  const clip = from !== null && minutesValid ? clipWindow(from, mins, duration) : null;
  // The clip's size, at the file's average bit rate
  const bytesPerSecond = duration ? Number(upload.size) / duration : null;
  const size = clip && bytesPerSecond ? clip.length * bytesPerSecond : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Download a clip')}</DialogTitle>
          <DialogDescription className="break-all">
            {t('A few minutes of')}{' '}<span className="font-medium text-foreground">{upload.filename}</span>{t(', cut without re-encoding, to look at on this computer.')}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="clip-where">{t('Which part')}</Label>
              <Select id="clip-where" value={where} onChange={(e) => setWhere(e.target.value as Where)}>
                <option value="start">{t('The first minutes')}</option>
                <option value="end" disabled={!duration}>
                  {t('The last minutes')}
                </option>
                <option value="at">{t('From a time…')}</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="clip-minutes">{t('Minutes')}</Label>
              <Input
                id="clip-minutes"
                type="number"
                min={1}
                max={CLIP_MAX_MINUTES}
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </div>
          </div>
          {where === 'at' && (
            <div className="space-y-1.5">
              <Label htmlFor="clip-at">{t('Start')}</Label>
              <Input id="clip-at" value={at} onChange={(e) => setAt(e.target.value)} placeholder="1:52:30" autoFocus />
            </div>
          )}

          <div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            {clip ? (
              <p className="tabular">
                {clock(clip.start)} → {clock(clip.start + clip.length)}
                {duration ? <span className="text-muted-foreground">{' '}{t('of {total}', { total: clock(duration) })}</span> : null}
                {size !== null && <span className="text-muted-foreground"> · {t('about {size}', { size: formatBytes(size, 1) })}</span>}
              </p>
            ) : (
              <p className="text-muted-foreground">
                {!minutesValid
                  ? t('From 1 to {max} minutes', { max: CLIP_MAX_MINUTES })
                  : where === 'at' && atSeconds === null
                    ? t('Write the start as 1:52:30, 52:30 or 52 (minutes)')
                    : t('The clip would start after the end of the film')}
              </p>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {t('Every track is kept. Copied as it is, the video starts on the keyframe before the start, a few seconds earlier, and the clip\'s time starts at 0: the file name says where it comes from.')}</p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}</Button>
          {clip && from !== null ? (
            <Button asChild>
              <a href={uploadsApi.clipUrl(upload.id, from, mins)} download onClick={() => onOpenChange(false)}>
                <Download />
                {t('Download')}</a>
            </Button>
          ) : (
            <Button disabled>
              <Download />
              {t('Download')}</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Items of an actions menu: the whole file, or a clip (opens the dialog) */
export function DownloadMenuItems({ upload, onClip }: { upload: Upload; onClip: () => void }) {
  if (!upload.localFile) return null;
  return (
    <>
      <DropdownMenuItem asChild>
        <a href={uploadsApi.fileUrl(upload.id)} download>
          <Download />
          {t('Download file')}<span className="ml-auto pl-3 text-xs text-muted-foreground tabular">{formatBytes(upload.size, 1)}</span>
        </a>
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onClip}>
        <Scissors />
        {t('Download a clip…')}</DropdownMenuItem>
    </>
  );
}

/** A Download button: the whole file or a clip, while the file is on this machine */
export function DownloadButton({ upload, size = 'sm' }: { upload: Upload; size?: 'sm' | 'default' }) {
  const [clipOpen, setClipOpen] = useState(false);
  if (!upload.localFile) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size={size}>
            <Download />
            {t('Download')}<ChevronDown className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <a href={uploadsApi.fileUrl(upload.id)} download>
              <Film />
              {t('Whole file')}<span className="ml-auto pl-3 text-xs text-muted-foreground tabular">{formatBytes(upload.size, 1)}</span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setClipOpen(true)}>
            <Scissors />
            {t('A clip…')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {clipOpen && <ClipDialog upload={upload} open={clipOpen} onOpenChange={setClipOpen} />}
    </>
  );
}
