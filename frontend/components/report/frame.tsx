'use client';

import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { uploadsApi } from '@/lib/api';
import { formatMs } from '@/lib/merge';
import type { Upload } from '@/lib/store';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';
import type { SpotFiles } from './spot-clips';

/** The upload with the better video's timeline: the better video, or the merged file once its inputs are gone (#149) */
export const videoUpload = (files: SpotFiles | null): Upload | null | undefined => {
  if (!files) return null;
  if (files.reference?.localFile) return files.reference;
  if (files.merged?.localFile) return files.merged;
  return files.reference ?? files.merged;
};

/**
 * One frame of a file, read by Wayfinderr when it is shown (#152, #153): the file is only read.
 * A file no longer on this machine, or a frame that cannot be read (before the start or after
 * the end of the file), shows why.
 */
export function Frame({
  upload,
  atMs,
  caption,
  tone,
}: {
  upload: Upload | null | undefined;
  atMs: number;
  caption: React.ReactNode;
  tone?: 'warning';
}) {
  const [failed, setFailed] = useState(false);
  const local = Boolean(upload?.localFile);
  return (
    <figure className="min-w-0 space-y-1">
      <div className={cn('flex aspect-video items-center justify-center overflow-hidden rounded-md border bg-black', tone === 'warning' && 'border-warning/60')}>
        {upload === undefined ? (
          <span className="text-[11px] text-muted-foreground">{t('Reading the file…')}</span>
        ) : !local || atMs < 0 || failed ? (
          <span className="flex flex-col items-center gap-1 px-2 text-center text-[11px] text-muted-foreground">
            <ImageOff className="h-4 w-4" />
            {!local ? t('This file is no longer on this machine') : t('No frame here')}
          </span>
        ) : (
          // A JPEG from our own API: next/image would only add a second resize
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={uploadsApi.frameUrl(upload!.id, atMs / 1000)}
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
