'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Eye, FileX2, HardDriveDownload, Merge, MoreHorizontal, RotateCcw, Square, Tags, Trash2, Upload as UploadIcon, Clapperboard } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { ReleaseDialog } from '@/components/release-dialog';
import { canRelease, localReleaseClient, releaseRunning } from '@/components/release-badge';
import { deleteHeld, deleteUpload, holdUpload, retryUpload, setUploadVersion, stopUpload, uploadHeld, uploadPaused } from '@/lib/actions';
import { uploadName } from '@/lib/release';
import { VersionDialog } from '@/components/version-dialog';
import { ClipDialog, DownloadMenuItems } from '@/components/file-download';
import { pairIdle, partnerOf } from '@/lib/merge';
import { useAppStore, type Upload } from '@/lib/store';
import { t } from '@/lib/i18n';

export const canRetry = (u: Upload) => u.status === 'FAILED' || u.status === 'SKIPPED' || u.status === 'CANCELLED';
// A held file is deleted with its file (DeleteHeldDialog), never only from the history
export const canDelete = (u: Upload) =>
  u.status !== 'QUEUED' && u.status !== 'UPLOADING' && u.status !== 'HELD' && !releaseRunning(u);
export const isHeld = (u: Upload) => u.status === 'HELD';
/** An episode ready that waits for the user (issue #236) */
export const isPaused = (u: Upload) => u.status === 'PAUSED';
/** A film that waits for its name, to be released on this machine (issue #285) */
export const waitsForName = (u: Upload) => u.status === 'PAUSED' && u.releaseStatus === 'CONFIRM';
export const canStop = (u: Upload) => u.status === 'QUEUED' || u.status === 'UPLOADING';
// Held for a merge by hand: not on a server yet nor being sent there (a queued one is taken out of the queue)
const HOLDABLE = ['PENDING', 'QUEUED', 'FAILED', 'SKIPPED', 'CANCELLED'];
export const canHold = (u: Upload) => (HOLDABLE.includes(u.status) || waitsForName(u)) && !u.pack;
/** Merging is on: files can be held for a merge */
export const useMergeOn = () => useAppStore((s) => Boolean(s.mergeStatus?.enabled && s.mergeStatus.languageSupported));

export function StopUploadDialog({
  upload,
  open,
  onOpenChange,
}: {
  upload: Upload;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const uploading = upload.status === 'UPLOADING';
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={uploading ? t('Stop upload?') : t('Remove from queue?')}
      description={
        <>
          <span className="font-medium text-foreground">{upload.filename}</span>{' '}
          {uploading
            ? t('stops uploading and the partial file on the server is deleted.')
            : t('will not be uploaded.')}{' '}
          {t('You can start it again later with Retry.')}</>
      }
      confirmLabel={t('Stop')}
      onConfirm={() => stopUpload(upload.id)}
    />
  );
}

/** Deleting a file held for a merge: the file in the watch folder and its record */
export function DeleteHeldDialog({
  upload,
  open,
  onOpenChange,
  onDeleted,
}: {
  upload: Upload;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  // Its pairs still to act on go with it (Analyze again would find no file)
  const pairs = useAppStore((s) => s.mergePairs.filter((p) => pairIdle(p) && partnerOf(p, upload.id) !== null).length);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Delete the file?')}
      description={
        <>
          <span className="font-medium text-foreground">{upload.filename}</span> {' '}{t('is deleted from this machine and removed from the list. It is not uploaded, and it cannot be merged any more.')}{pairs > 0 && (pairs === 1 ? t(' Its pair is removed too.') : t(' Its {pairs} pairs are removed too.', { pairs }))}
        </>
      }
      confirmLabel={t('Delete')}
      onConfirm={async () => {
        if (await deleteHeld(upload.id)) onDeleted?.();
      }}
    />
  );
}

/** The version its release name starts from, chosen beforehand (issue #108) */
export function UploadVersionDialog({
  upload,
  open,
  onOpenChange,
}: {
  upload: Upload;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const v = upload.releaseVersion;
  return (
    <VersionDialog
      open={open}
      onOpenChange={onOpenChange}
      name={uploadName(upload)}
      current={upload.version}
      unsetLabel={v?.sources.length ? t('From its rip, the Plan or the merge plan') : t('Not chosen')}
      sources={v?.sources}
      toChoose={v?.toChoose}
      onSave={(version) => setUploadVersion(upload.id, version)}
    />
  );
}

export function UploadActions({ upload, onDeleted }: { upload: Upload; onDeleted?: () => void }) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [versionOpen, setVersionOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [releaseOpen, setReleaseOpen] = useState(false);
  const [localOpen, setLocalOpen] = useState(false);
  const [deleteHeldOpen, setDeleteHeldOpen] = useState(false);
  const [clipOpen, setClipOpen] = useState(false);
  const localClient = useAppStore((s) => localReleaseClient(upload, s.clients));
  const mergeOn = useMergeOn();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Actions')}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link href={`/uploads/${upload.id}`}>
              <Eye />
              {t('Details')}</Link>
          </DropdownMenuItem>
          <DownloadMenuItems upload={upload} onClip={() => setClipOpen(true)} />
          {/* Ripped again (issue #184): no file to upload until the rip is done */}
          {isHeld(upload) && !upload.ripAgain && (
            <DropdownMenuItem onSelect={() => uploadHeld(upload.id)}>
              <UploadIcon />
              {t('Upload as it is')}</DropdownMenuItem>
          )}
          {isPaused(upload) && (
            <DropdownMenuItem onSelect={() => uploadPaused(upload.id)}>
              <UploadIcon />
              {waitsForName(upload) ? t('Upload it to a server instead') : t('Upload it')}</DropdownMenuItem>
          )}
          {canRetry(upload) && (
            <DropdownMenuItem onSelect={() => retryUpload(upload.id)}>
              <RotateCcw />
              {t('Retry')}</DropdownMenuItem>
          )}
          {mergeOn && canHold(upload) && (
            <DropdownMenuItem onSelect={() => holdUpload(upload.id)}>
              <Merge />
              {t('Hold for merge')}</DropdownMenuItem>
          )}
          {canStop(upload) && (
            <DropdownMenuItem onSelect={() => setStopOpen(true)}>
              <Square className="fill-current" />
              {t('Stop')}</DropdownMenuItem>
          )}
          {canRelease(upload) && (
            <DropdownMenuItem onSelect={() => setReleaseOpen(true)}>
              <Tags />
              {upload.releaseName ? t('Rename again…') : t('Rename & upload to tracker…')}
            </DropdownMenuItem>
          )}
          {!releaseRunning(upload) && (
            <DropdownMenuItem onSelect={() => setVersionOpen(true)}>
              <Clapperboard />
              {t('Version…')}</DropdownMenuItem>
          )}
          {localClient && (
            <DropdownMenuItem onSelect={() => setLocalOpen(true)}>
              <HardDriveDownload />
              {localClient.localVia === 'ITTUP' ? t('Release locally…') : <>{t('Release locally on')}{' '}{localClient.name}…</>}
            </DropdownMenuItem>
          )}
          {isHeld(upload) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setDeleteHeldOpen(true)}>
                <FileX2 />
                {t('Delete file…')}</DropdownMenuItem>
            </>
          )}
          {canDelete(upload) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setConfirmOpen(true)}>
                <Trash2 />
                {t('Remove from history')}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <StopUploadDialog upload={upload} open={stopOpen} onOpenChange={setStopOpen} />
      {clipOpen && <ClipDialog upload={upload} open={clipOpen} onOpenChange={setClipOpen} />}
      {versionOpen && <UploadVersionDialog upload={upload} open={versionOpen} onOpenChange={setVersionOpen} />}
      <DeleteHeldDialog upload={upload} open={deleteHeldOpen} onOpenChange={setDeleteHeldOpen} onDeleted={onDeleted} />
      {releaseOpen && <ReleaseDialog upload={upload} open={releaseOpen} onOpenChange={setReleaseOpen} />}
      {localOpen && <ReleaseDialog upload={upload} open={localOpen} onOpenChange={setLocalOpen} local />}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t('Remove from history?')}
        description={
          <>
            <span className="font-medium text-foreground">{upload.filename}</span> {' '}{t('will be removed from the list. The file itself (local and remote) is not touched.')}</>
        }
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          if (await deleteUpload(upload.id)) onDeleted?.();
        }}
      />
    </>
  );
}
