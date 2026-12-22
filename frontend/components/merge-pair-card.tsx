'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  FileX2,
  FileVideo,
  Loader2,
  Merge,
  Repeat,
  RotateCcw,
  ScrollText,
  Square,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { SourceRole, type SourceRoleKind } from '@/components/source-role';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { InfoHint } from '@/components/ui/info-hint';
import { Progress } from '@/components/ui/progress';
import { Tooltip } from '@/components/ui/tooltip';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { HeldActions, RippingAgain } from '@/components/held-notice';
import { MergeConfirmDialog } from '@/components/merge-confirm-dialog';
import { DeleteInputsDialog, hasFilesToDelete } from '@/components/merge-delete-inputs-dialog';
import { CheckpointStrip } from '@/components/report/checkpoint-chart';
import { ExplainedCode, SummaryLine } from '@/components/report/explanation';
import { CHECKPOINT_OUTCOMES, withClock } from '@/lib/dyadrr';
import { mergeApi } from '@/lib/api';
import {
  choiceValueHint,
  choiceValueLabel,
  fileName,
  formatMs,
  formatOffset,
  MERGE_CHOICES,
  PAIR_STATUS,
  pairIdle,
  PHASE_LABELS,
} from '@/lib/merge';
import { useAppStore, type MergePair, type MergeSummary, type Upload } from '@/lib/store';
import { errorMessage, formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';
import type { Explanation } from '@/lib/explain';

function Fact({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  const body = (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="truncate text-sm tabular">{children}</p>
    </div>
  );
  return hint ? (
    <Tooltip content={hint}>
      <div>{body}</div>
    </Tooltip>
  ) : (
    body
  );
}

/** Which file is which: the better video (reference) and the Italian one (donor); opens the pair's page */
function Files({ pair, summary }: { pair: MergePair; summary: MergeSummary | null }) {
  const role = (index: 0 | 1): SourceRoleKind | null => (summary?.roles ? (summary.roles.reference === index ? 'video' : 'italian') : null);
  return (
    <Link href={`/merge/pairs/${pair.id}/report`} className="group min-w-0 space-y-1">
      {[pair.fileA, pair.fileB].map((file, i) => {
        const r = role(i as 0 | 1);
        return (
          <div key={i} className="flex min-w-0 items-center gap-2 text-sm">
            {r && (
              <SourceRole role={r} className="w-22 shrink-0" />
            )}
            <span className="truncate group-hover:underline" title={file}>
              {fileName(file)}
            </span>
          </div>
        );
      })}
    </Link>
  );
}

/**
 * The checkpoints along the film, and the ones that went wrong: a lone unmatched
 * point among consistent ones shows at a glance. Opens the chart in the report.
 */
function Checkpoints({ pair, summary }: { pair: MergePair; summary: MergeSummary }) {
  const points = summary.checkpoints ?? [];
  if (points.length === 0) return null;
  const counts = CHECKPOINT_OUTCOMES.map((o) => ({ ...o, n: points.filter((p) => p.outcome === o.value).length })).filter(
    (o) => o.n > 0
  );
  const odd = points.filter((p) => p.outcome === 'unmatched' || p.outcome === 'contradictory');
  return (
    <Link href={`/merge/pairs/${pair.id}/report#checkpoints`} className="block space-y-1 rounded-md hover:bg-accent/40">
      <CheckpointStrip checkpoints={points} endMs={summary.film?.endMs ?? null} />
      <p className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
        <span>{t('{length} checkpoints', { length: points.length })}</span>
        {counts.map((o) => (
          <span key={o.value} className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full" style={{ background: o.color }} />
            {o.n} {o.label.toLowerCase()}
          </span>
        ))}
        {odd.length > 0 && odd.length <= 3 && (
          <span>{t('at')}{' '}{odd.map((p) => formatMs(p.positionMs)).join(', ')}</span>
        )}
      </p>
    </Link>
  );
}

function Result({ summary }: { summary: MergeSummary }) {
  const pending = summary.choices.filter((c) => c.status === 'pending');
  const decided = summary.choices.filter((c) => c.status === 'decided');
  const italian = summary.italian;
  return (
    <div className="space-y-3">
      {summary.decision === 'eligible' && <SummaryLine summary={summary.summary} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact label={t('Offset')} hint={t('Where the Italian goes on the better video\'s timeline (S): positive, later')}>
          {formatOffset(summary.offsetMs)}
          {summary.offsetSource === 'video' && (
            <span className="text-muted-foreground" title={t('From the scene cuts of the two videos: the checkpoints disagree, confirm it before the merge')}>
              {' '}{t('(from the video)')}
            </span>
          )}
        </Fact>
        <Fact label={t('In common')} hint={t('Share of the better video matched in the Italian file')}>
          {summary.coverage !== null ? `${Math.round(summary.coverage * 100)}%` : '—'}
        </Fact>
        <Fact label={t('Italian')} hint={t('Where the Italian audio is, in the merged file')}>
          {italian ? `${formatMs(italian.startMs)} – ${formatMs(italian.endMs)}` : '—'}
          {summary.film && <span className="text-muted-foreground">  {t('of {formatMs}', { formatMs: formatMs(summary.film.endMs) })}</span>}
        </Fact>
        <Fact label={t('Measured on')} hint={t('The language both files have, used to line them up')}>
          {summary.measureLanguage ?? '—'}
        </Fact>
      </div>

      {summary.audio.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {t('Italian audio:')}{' '}
          {summary.audio
            .map(
              (tt) =>
                `${tt.name ?? `track ${tt.id}`} (${tt.role}${tt.taken === false ? t(', left out') : tt.taken === null ? t(', to choose') : ''})`
            )
            .join(' · ')}
        </p>
      )}

      {decided.length > 0 && (
        <p className="text-xs text-muted-foreground">
          {decided
            .map((c) => `${MERGE_CHOICES[c.name]?.label ?? c.name}: ${choiceValueLabel(c.name, c.value)}`)
            .join(' · ')}
        </p>
      )}

      {pending.length > 0 && (
        <div className="space-y-2 rounded-md border border-info/40 bg-info/10 p-3">
          <p className="text-xs font-medium">{t('To choose before the merge')}</p>
          {pending.map((c) => (
            <div key={c.name} className="space-y-0.5 text-xs">
              <p>{MERGE_CHOICES[c.name]?.label ?? c.name}</p>
              <ul className="space-y-0.5 text-muted-foreground">
                {c.effects.map((e) => (
                  <li key={e.value}>
                    <span className="text-foreground">{choiceValueLabel(c.name, e.value)}</span>
                    {choiceValueHint(c.name, e.value) && (
                      <InfoHint
                        label={t('What “{choiceValueLabel}” does', { choiceValueLabel: choiceValueLabel(c.name, e.value) })}
                        className="ml-1 align-[-2px]"
                      >
                        {choiceValueHint(c.name, e.value)}
                      </InfoHint>
                    )}
                    {t(': Italian')}{' '}{formatMs(e.italianStartMs)} – {formatMs(e.italianEndMs)}
                    {e.warnings.length > 0 && <span> · {e.warnings.join(', ')}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {summary.warnings.length > 0 && (
        <ul className="space-y-1">
          {summary.warnings.map((w, i) => (
            <li key={i} className="flex items-start gap-2 text-xs text-warning">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <Warning w={w} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A warning of Dyadrr: in plain words when it explains it (#192), its code and message otherwise */
function Warning({ w }: { w: { code: string; message: string; explanation?: Explanation | null } }) {
  if (w.explanation) {
    return <ExplainedCode code={w.code} message={w.message} explanation={w.explanation} size="xs" className="min-w-0 flex-1" />;
  }
  return (
    <span>
      <span className="font-mono">{w.code}</span> {w.message}
    </span>
  );
}

/**
 * The held files of a pair Dyadrr is not running: what they could do in "Held for a merge",
 * where they are not listed while in the pair. One line per held side.
 */
function HeldSides({ pair, onPair }: { pair: MergePair; onPair?: (uploadId: string) => void }) {
  const uploads = useAppStore((s) => s.uploads);
  if (!pairIdle(pair)) return null;
  const held = [pair.uploadAId, pair.uploadBId]
    .map((id) => uploads.find((u) => u.id === id))
    .filter((u): u is Upload => u?.status === 'HELD');
  if (held.length === 0) return null;
  return (
    <div className="space-y-2 border-t pt-3">
      {held.map((upload) => (
        <div key={upload.id} className="space-y-1 text-sm">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 truncate text-muted-foreground">
              <span className="text-foreground">{t('Held')}</span> ·{' '}
              <Link href={`/uploads/${upload.id}`} className="hover:underline" title={upload.filename}>
                {upload.filename}
              </Link>
            </p>
            <HeldActions
              upload={upload}
              onPair={onPair ? () => onPair(upload.id) : undefined}
              pairLabel={t('Pair with another…')}
            />
          </div>
          {/* Ripped again (issue #184): the pair waits for its new file */}
          <RippingAgain upload={upload} />
        </div>
      ))}
    </div>
  );
}

/** A pair of files: its analysis while Dyadrr runs it, then what it found */
export function MergePairCard({
  pair,
  runnerAlive,
  onPair,
}: {
  pair: MergePair;
  runnerAlive: boolean;
  // Pair… with a held side as the first file (shown when merging is on)
  onPair?: (uploadId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const status = PAIR_STATUS[pair.status] ?? PAIR_STATUS.ERROR;
  const summary = pair.summary;
  // Dyadrr's explanation of the refusal, from the report that gave it (#192)
  const reasonExplanation =
    [...(pair.mergeSummary?.reasons ?? []), ...(summary?.reasons ?? [])].find((r) => r.code === pair.reasonCode)?.explanation ?? null;
  // A job queued or running: the analysis, or the merge
  const analyzing = pair.status === 'ANALYZING' || pair.status === 'MERGING';
  const merged = pair.status === 'MERGED';
  // A held file of it ripped again (issue #184): analyzed again on its own once the new file is here
  const rippingAgain = useAppStore((s) =>
    [pair.uploadAId, pair.uploadBId].some((id) => Boolean(s.uploads.find((u) => u.id === id)?.ripAgain))
  );
  const [mergeOpen, setMergeOpen] = useState(false);
  const [deleteFilesOpen, setDeleteFilesOpen] = useState(false);

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    try {
      await action();
      await useAppStore.getState().refreshMergePair(pair.id);
    } catch (err) {
      toast.error(failure, { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <Files pair={pair} summary={summary} />
        <div className="flex shrink-0 items-center gap-1">
          <Badge variant={status.tone}>
            {analyzing && <Loader2 className="animate-spin" />}
            {status.label}
          </Badge>
          {pair.status === 'ELIGIBLE' && (
            <Button size="sm" className="mr-1 h-7" onClick={() => setMergeOpen(true)} disabled={busy}>
              <Merge />
              {t('Merge…')}</Button>
          )}
          {analyzing ? (
            <Tooltip content={pair.status === 'MERGING' ? t('Stop the merge') : t('Stop the analysis')}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t('Stop')}
                disabled={busy}
                onClick={() => run(() => mergeApi.cancelPair(pair.id), t('Could not stop it'))}
              >
                <Square className="fill-current" />
              </Button>
            </Tooltip>
          ) : merged ? null : (
            <Tooltip content={rippingAgain ? t('Its file is being ripped again: the pair is analyzed again once the new file is here') : 'Analyze again'}>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                aria-label={t('Analyze again')}
                disabled={busy || rippingAgain}
                onClick={() => run(() => mergeApi.analyzePair(pair.id), t('Could not analyze again'))}
              >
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
          {summary && (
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
          <Tooltip content="Remove the pair (the files stay)">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              aria-label={t('Remove')}
              onClick={() => setRemoveOpen(true)}
            >
              <Trash2 />
            </Button>
          </Tooltip>
        </div>
      </div>

      {analyzing && (
        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">
            {pair.phase
              ? `${PHASE_LABELS[pair.phase] ?? pair.phase}${pair.progress !== null ? ` · ${pair.progress}%` : ''}`
              : pair.status === 'MERGING' && !pair.jobId
                ? t('Waiting for the rip in progress to end')
                : runnerAlive
                  ? t('Queued: Dyadrr runs one job at a time')
                  : t('Waiting for the Dyadrr container: it is not running')}
          </p>
          <Progress value={pair.progress ?? 0} animated={pair.progress === null} />
        </div>
      )}

      {pair.status === 'ELIGIBLE' && pair.mergeReasonMessage && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="wrap-break-word">
            {t('Last merge not done:')}{' '}{pair.mergeReasonCode && <span className="font-mono">{pair.mergeReasonCode}</span>}{' '}
            {pair.mergeReasonMessage}{t('. Merge again when it is sorted out.')}</span>
        </div>
      )}

      {merged && (
        <div className="space-y-2 rounded-md border border-success/40 bg-success/10 p-3 text-sm">
          <p className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
            <span className="min-w-0 wrap-break-word">
              <span className="font-medium">{pair.outputPath ? fileName(pair.outputPath) : t('Merged file')}</span>
              {pair.mergeSummary?.sizeBytes ? ` · ${formatBytes(pair.mergeSummary.sizeBytes, 1)}` : ''} {' '}{t('— merged and verified.')}{' '}
              {pair.outputUploadId ? (
                <Link href={`/uploads/${pair.outputUploadId}`} className="underline">
                  {t('Its upload')}</Link>
              ) : (
                t('Once the watch folder picks it up, it is held until you upload it or goes to the upload queue, as the merge settings say.')
              )}
            </span>
          </p>
          <MergedFiles pair={pair} onDelete={() => setDeleteFilesOpen(true)} />
          {(pair.mergeSummary?.warnings ?? []).length > 0 && (
            <ul className="space-y-1">
              {pair.mergeSummary!.warnings.map((w, i) => (
                <li key={i} className="flex items-start gap-2 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <Warning w={w} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {(pair.status === 'REFUSED' || pair.status === 'ERROR') && pair.reasonMessage && (
        <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {reasonExplanation ? (
            <ExplainedCode
              code={pair.reasonCode!}
              message={pair.reasonMessage}
              explanation={reasonExplanation}
              className="min-w-0 flex-1"
            />
          ) : (
            <span className="wrap-break-word">
              {pair.reasonCode && <span className="font-mono">{pair.reasonCode}</span>} {withClock(pair.reasonMessage)}
            </span>
          )}
        </div>
      )}

      {/* Stopped while a file of it is ripped again (issue #184) */}
      {pair.status === 'CANCELLED' && pair.reasonCode === 'RIPPED_AGAIN' && pair.reasonMessage && (
        <div className="flex items-start gap-2 rounded-md border border-info/40 bg-info/10 p-3 text-sm text-info">
          <Repeat className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="wrap-break-word">{pair.reasonMessage}</span>
        </div>
      )}

      {summary && pair.status !== 'ANALYZING' && <Checkpoints pair={pair} summary={summary} />}
      {summary && (pair.status === 'ELIGIBLE' || pair.status === 'MERGING') && <Result summary={summary} />}
      {summary && pair.status === 'REFUSED' && summary.warnings.length > 0 && (
        <Result summary={{ ...summary, choices: [] }} />
      )}

      <HeldSides pair={pair} onPair={onPair} />

      <p className="text-[11px] text-muted-foreground">
        {t('Original language:')}{' '}{pair.originalLanguage ?? t('unknown (measured on English)')}
        {pair.dyadrrVersion && ` · Dyadrr ${pair.dyadrrVersion}`}
      </p>

      {mergeOpen && <MergeConfirmDialog pair={pair} open={mergeOpen} onOpenChange={setMergeOpen} />}

      <RemovePairDialog pair={pair} open={removeOpen} onOpenChange={setRemoveOpen} />
      {deleteFilesOpen && <DeleteInputsDialog pair={pair} open={deleteFilesOpen} onOpenChange={setDeleteFilesOpen} />}
    </Card>
  );
}

/** The two files a pair was merged from: kept or deleted, and Delete files… while one can go (issue #144) */
function MergedFiles({ pair, onDelete }: { pair: MergePair; onDelete: () => void }) {
  return (
    <div className="flex flex-col gap-2 text-xs text-muted-foreground sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 space-y-0.5">
        {pair.inputFiles.map((f) => (
          <p key={f.uploadId + f.file} className="break-all">
            <span className={f.deletedAt ? 'line-through' : 'text-foreground'}>{fileName(f.file)}</span>{' '}
            · {f.deletedAt ? t('deleted') : f.where === 'seeding' ? t('kept: a film released locally seeds from it') : t('kept')}
          </p>
        ))}
        <p>{t('Their source torrents are cleaned up once the merged file is on a server or released locally.')}</p>
      </div>
      {hasFilesToDelete(pair) && (
        <Button size="sm" variant="outline" className="shrink-0" onClick={onDelete}>
          <FileX2 />
          {t('Delete files…')}
        </Button>
      )}
    </div>
  );
}

/** "Remove the pair?": the pair and its analysis go, the two files stay */
export function RemovePairDialog({ pair, open, onOpenChange }: { pair: MergePair; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('Remove the pair?')}
      description={t('The pair and its analysis are removed. The two files stay as they are.')}
      confirmLabel={t('Remove')}
      onConfirm={async () => {
        try {
          await mergeApi.removePair(pair.id);
          useAppStore.getState().removeMergePair(pair.id);
        } catch (err) {
          toast.error(t('Could not remove the pair'), {
            description: errorMessage(err),
          });
        }
      }}
    />
  );
}
