'use client';

import { useState } from 'react';
import Link from 'next/link';
import { FileX2, Link2, Merge, Repeat, Upload as UploadIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DeleteHeldDialog } from '@/components/upload-actions';
import { DownloadButton } from '@/components/file-download';
import { FetchTwinButton, TwinFetchProgress } from '@/components/fetch-twin';
import { uploadHeld } from '@/lib/actions';
import type { HoldKind, Upload } from '@/lib/store';
import { cn } from '@/lib/utils';
import { RIP_STATUS_META } from '@/components/status-badge';
import { t } from '@/lib/i18n';

// The rip of a held file ripped again is still at work (issue #184)
const RIP_AT_WORK = ['WAITING', 'QUEUED', 'UNPACKING', 'SCANNING', 'RIPPING', 'JOINING'];

/**
 * A held file ripped again (issue #184): it has no file until the rip is done. While the rip
 * works, where it is; once it stopped, why, and what to do: Retry in Rip, or delete the held
 * file when its disc is gone.
 */
export function RippingAgain({ upload, className }: { upload: Upload; className?: string }) {
  const state = upload.ripAgain;
  if (!state) return null;
  const status = state.ripStatus;
  const atWork = status !== null && RIP_AT_WORK.includes(status);
  const stopped = status === 'FAILED' || status === 'NEEDS_ATTENTION' || status === 'SKIPPED';
  return (
    <p className={cn('flex items-start gap-1.5 wrap-break-word', stopped || status === null ? 'text-warning' : 'text-info', className)}>
      <Repeat className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>
        {status === null ? (
          t('Ripped again, but its rip is no longer in the list: delete the held file.')
        ) : atWork ? (
          <>
            {t('Being ripped again')} ({RIP_STATUS_META[status].label}){t(': the new file comes back here when the rip is done.')}
          </>
        ) : status === 'DONE' ? (
          t('Ripped again: the new file is being read.')
        ) : (
          <>
            {t('The rip again stopped')} ({RIP_STATUS_META[status].label}){state.reason ? `: ${state.reason}` : ''}.{' '}
            {state.discPresent
              ? t('Retry it in Rip: the new file comes back here.')
              : t('The disc is no longer in the downloads: delete the held file.')}
          </>
        )}{' '}
        {status !== null && (
          <Link href="/rips" className="underline-offset-2 hover:underline">
            {t('Open Rip')}
          </Link>
        )}
      </span>
    </p>
  );
}

export const HOLD_LABELS: Record<HoldKind, string> = {
  NO_ITALIAN: t('No Italian audio'),
  TWIN: t('Twin found'),
  POSSIBLE_TWIN: t('Possible twin'),
  MANUAL: t('Held by hand'),
  PLANNED: t('Planned pair'),
  DV: t('For Dolby Vision 8.1'),
};

/**
 * What can be done with a held file: pair it, fetch its twin from another machine (#85),
 * upload it as it is, delete it. On the held
 * card, and on the card of a pair it is in that Dyadrr is not running.
 */
export function HeldActions({
  upload,
  onPair,
  pairLabel = t('Pair…'),
  onDeleted,
  download = true,
  className,
}: {
  upload: Upload;
  // Pairs it with its twin, or another file (shown when merging is on)
  onPair?: () => void;
  pairLabel?: string;
  onDeleted?: () => void;
  // The file or a clip of it, to look at before the merge (issue #142)
  download?: boolean;
  className?: string;
}) {
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const upload_ = async () => {
    setBusy(true);
    await uploadHeld(upload.id);
    setBusy(false);
  };

  return (
    <div className={cn('flex shrink-0 flex-wrap gap-2', className)}>
      {/* Ripped again (issue #184): no file to pair or upload until the rip is done */}
      {onPair && !upload.ripAgain && (
        <Button size="sm" onClick={onPair}>
          <Link2 />
          {pairLabel}
        </Button>
      )}
      {/* Its twin on another machine, copied here (issue #85) */}
      <FetchTwinButton upload={upload} />
      {!upload.ripAgain && (
        <Button variant="outline" size="sm" onClick={upload_} disabled={busy}>
          <UploadIcon />
          {t('Upload as it is')}</Button>
      )}
      <Button variant="outline" size="sm" onClick={() => setDeleteOpen(true)}>
        <FileX2 />
        {t('Delete file…')}</Button>
      {download && <DownloadButton upload={upload} />}
      <DeleteHeldDialog upload={upload} open={deleteOpen} onOpenChange={setDeleteOpen} onDeleted={onDeleted} />
    </div>
  );
}

/**
 * A file held for a merge: why, and what can be done with it. Waiting needs no button:
 * the file stays held until it is uploaded or deleted.
 */
export function HeldNotice({
  upload,
  showName = false,
  onDeleted,
  onPair,
  download = true,
  className,
}: {
  upload: Upload;
  showName?: boolean;
  onDeleted?: () => void;
  // Pairs it with its twin for a merge (shown when merging is on)
  onPair?: () => void;
  // Its Download button (the upload's page has its own)
  download?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-3 rounded-lg border border-info/40 bg-info/10 p-4 text-sm sm:flex-row sm:items-center', className)}>
      <Merge className="hidden h-4 w-4 shrink-0 text-info sm:block" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {showName ? (
          <Link href={`/uploads/${upload.id}`} className="block truncate font-medium hover:underline">
            {upload.filename}
          </Link>
        ) : (
          <p className="font-medium">{t('Held for a merge')}</p>
        )}
        <p className="wrap-break-word text-muted-foreground">
          {/* The label, unless the message already starts with it ("Held by hand: its rip…") */}
          {upload.holdKind && !upload.holdMessage?.startsWith(HOLD_LABELS[upload.holdKind]) && (
            <span className="text-foreground">{HOLD_LABELS[upload.holdKind]} · </span>
          )}
          {upload.holdMessage ?? t('Waiting for its twin.')}
        </p>
        <TwinFetchProgress upload={upload} />
        <RippingAgain upload={upload} />
      </div>
      <HeldActions upload={upload} onPair={onPair} onDeleted={onDeleted} download={download} />
    </div>
  );
}
