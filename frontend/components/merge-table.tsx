'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FileText, FileVideo, FileX2, RotateCcw, ScrollText, Trash2, Upload as UploadIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { ColGroup, ColumnHeader } from '@/components/column-layout';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { RemovePairDialog } from '@/components/merge-pair-card';
import { DeleteInputsDialog, hasFilesToDelete } from '@/components/merge-delete-inputs-dialog';
import { StatusBadge } from '@/components/status-badge';
import { useColumnLayout, type Column } from '@/lib/columns';
import { fileName, reopenable } from '@/lib/merge';
import { mergeApi } from '@/lib/api';
import { uploadHeld } from '@/lib/actions';
import { useAppStore, type MergePair } from '@/lib/store';
import { errorMessage, timeAgo } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** The page a row opens: the merge report, else the analysis report (both with the logs) */
const pairHref = (pair: MergePair) => `/merge/pairs/${pair.id}/${pair.mergeSummary ? 'merge-report' : 'report'}`;

/** The merged file's name: the file written, else the Italian side's */
const filmName = (pair: MergePair) => fileName(pair.outputPath ?? pair.fileB);

/** The merged file's upload (held until uploaded by hand, #172), or that the watch folder has not picked it up yet */
function UploadCell({ pair }: { pair: MergePair }) {
  const upload = useAppStore((s) => (pair.outputUploadId ? s.uploads.find((u) => u.id === pair.outputUploadId) : undefined));
  if (!upload) return <span className="text-xs text-muted-foreground">{t('Waiting for the watch folder')}</span>;
  return (
    <Link href={`/uploads/${upload.id}`} className="inline-flex" title={upload.filename} onClick={(e) => e.stopPropagation()}>
      <StatusBadge status={upload.status} />
    </Link>
  );
}

/** The two files it was merged from: a deleted one struck through */
function Sources({ pair }: { pair: MergePair }) {
  return (
    <div className="min-w-0 text-xs text-muted-foreground">
      {pair.inputFiles.map((f) => (
        <div key={f.uploadId + f.file} className={f.deletedAt ? 'truncate line-through' : 'truncate'} title={fileName(f.file)}>
          {fileName(f.file)}
        </div>
      ))}
    </div>
  );
}

function Actions({ pair }: { pair: MergePair }) {
  const [removeOpen, setRemoveOpen] = useState(false);
  const [deleteFilesOpen, setDeleteFilesOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  // The merged file held until uploaded by hand (#172)
  const output = useAppStore((s) => (pair.outputUploadId ? s.uploads.find((u) => u.id === pair.outputUploadId) : undefined));
  const upload = async () => {
    setBusy(true);
    await uploadHeld(output!.id);
    setBusy(false);
  };
  return (
    // The row opens the pair: the buttons do their own thing
    <div className="flex items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
      {output?.status === 'HELD' && (
        <Tooltip content={t('Upload the merged file')}>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Upload the merged file')} disabled={busy} onClick={upload}>
            <UploadIcon />
          </Button>
        </Tooltip>
      )}
      {/* Analyzed and merged again while its two files are kept (#173) */}
      {reopenable(pair) && (
        <Tooltip content={t('Analyze and merge again')}>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Analyze and merge again')} onClick={() => setReopenOpen(true)}>
            <RotateCcw />
          </Button>
        </Tooltip>
      )}
      {pair.mergeSummary && (
        <Tooltip content="Dyadrr's merge report">
          <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
            <Link href={`/merge/pairs/${pair.id}/merge-report`} aria-label={t('Merge report')}>
              <FileVideo />
            </Link>
          </Button>
        </Tooltip>
      )}
      {pair.summary && (
        <Tooltip content="Dyadrr's analysis report">
          <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
            <Link href={`/merge/pairs/${pair.id}/report`} aria-label={t('Report')}>
              <FileText />
            </Link>
          </Button>
        </Tooltip>
      )}
      <Tooltip content="The pair's logs">
        <Button variant="ghost" size="icon" className="h-7 w-7" asChild>
          <Link href={`/merge/pairs/${pair.id}/logs`} aria-label={t('Logs')}>
            <ScrollText />
          </Link>
        </Button>
      </Tooltip>
      {hasFilesToDelete(pair) && (
        <Tooltip content={t('Delete the files it was merged from')}>
          <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Delete files…')} onClick={() => setDeleteFilesOpen(true)}>
            <FileX2 />
          </Button>
        </Tooltip>
      )}
      <Tooltip content="Remove the pair (the files stay)">
        <Button variant="ghost" size="icon" className="h-7 w-7" aria-label={t('Remove')} onClick={() => setRemoveOpen(true)}>
          <Trash2 />
        </Button>
      </Tooltip>
      <RemovePairDialog pair={pair} open={removeOpen} onOpenChange={setRemoveOpen} />
      {deleteFilesOpen && <DeleteInputsDialog pair={pair} open={deleteFilesOpen} onOpenChange={setDeleteFilesOpen} />}
      <ConfirmDialog
        open={reopenOpen}
        onOpenChange={setReopenOpen}
        title={t('Analyze the merged pair again?')}
        description={t('The two files are held again and analyzed with the choices and the points marked now; then the pair can be merged again. The merged file and its report stay until a new merge replaces them.')}
        confirmLabel={t('Analyze again')}
        destructive={false}
        onConfirm={async () => {
          try {
            await mergeApi.analyzePair(pair.id);
            await useAppStore.getState().refreshMergePair(pair.id);
          } catch (err) {
            toast.error(t('Could not analyze again'), { description: errorMessage(err) });
          }
        }}
      />
    </div>
  );
}

const COLUMNS: Column[] = [
  { id: 'film', width: '28%', minWidth: 140 },
  { id: 'sources', flex: true, minWidth: 180 },
  { id: 'upload', width: 160, minWidth: 96 },
  { id: 'files', width: 112, minWidth: 80 },
  { id: 'merged', width: 96, minWidth: 64 },
  { id: 'actions', width: 228, fixed: true },
];

/** The merged pairs, newest first, one row each: a row opens the pair's page */
export function MergedTable({ pairs }: { pairs: MergePair[] }) {
  const router = useRouter();
  const layout = useColumnLayout(COLUMNS, { storageKey: 'merged', resizable: true, alwaysFixed: true });
  const rows = [...pairs].sort((a, b) => (b.mergedAt ?? b.createdAt).localeCompare(a.mergedAt ?? a.createdAt));
  const files = (pair: MergePair) => {
    const deleted = pair.inputFiles.filter((f) => f.deletedAt).length;
    return deleted === 0 ? t('Kept') : deleted === 1 ? t('One deleted') : t('Deleted');
  };

  return (
    <>
      {/* Desktop: scrolls sideways when narrow */}
      <div className="hidden overflow-x-auto scrollbar-thin md:block">
        <table className="w-full table-fixed text-sm" style={{ minWidth: layout.minWidth }}>
          <ColGroup layout={layout} />
          <thead>
            <tr className="text-left text-xs text-muted-foreground [&>th]:h-9 [&>th]:whitespace-nowrap [&>th]:bg-card [&>th]:px-3 [&>th]:font-medium [&>th]:shadow-[inset_0_-1px_0_hsl(var(--border))]">
              <ColumnHeader layout={layout} id="film">
                {t('Film')}</ColumnHeader>
              <ColumnHeader layout={layout} id="sources">
                {t('Merged from')}</ColumnHeader>
              <ColumnHeader layout={layout} id="upload">
                {t('Upload')}</ColumnHeader>
              <ColumnHeader layout={layout} id="files">
                {t('The two files')}</ColumnHeader>
              <ColumnHeader layout={layout} id="merged">
                {t('Merged')}</ColumnHeader>
              <ColumnHeader layout={layout} id="actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((pair) => (
              <tr
                key={pair.id}
                onClick={() => router.push(pairHref(pair))}
                className="cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-accent/50 [&>td]:h-14 [&>td]:px-3"
              >
                <td>
                  <Link
                    href={pairHref(pair)}
                    className="block truncate font-medium hover:text-primary"
                    title={filmName(pair)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {filmName(pair)}
                  </Link>
                </td>
                <td>
                  <Sources pair={pair} />
                </td>
                <td>
                  <UploadCell pair={pair} />
                </td>
                <td className="text-xs text-muted-foreground">{files(pair)}</td>
                <td className="overflow-hidden text-ellipsis whitespace-nowrap text-xs tabular text-muted-foreground">
                  {timeAgo(pair.mergedAt ?? pair.completedAt)}
                </td>
                <td>
                  <Actions pair={pair} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile */}
      <div className="divide-y divide-border/60 md:hidden">
        {rows.map((pair) => (
          <div key={pair.id} className="space-y-2 p-3">
            <Link href={pairHref(pair)} className="block truncate text-sm font-medium hover:text-primary">
              {filmName(pair)}
            </Link>
            <Sources pair={pair} />
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <UploadCell pair={pair} />
              <span>{t('Files {files}', { files: files(pair).toLowerCase() })}</span>
              <span className="tabular">{timeAgo(pair.mergedAt ?? pair.completedAt)}</span>
            </div>
            <Actions pair={pair} />
          </div>
        ))}
      </div>
    </>
  );
}
