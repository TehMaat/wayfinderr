'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowLeft, Braces, Download, Loader2, Merge, ScrollText } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/empty-state';
import { ReportView } from '@/components/report/report-view';
import { SavedMarksNote } from '@/components/report/saved-marks';
import type { SpotFiles } from '@/components/report/spot-clips';
import { mergeApi } from '@/lib/api';
import { COMMON_BOUNDS_SINCE, CREDITS_START_SINCE, versionAtLeast, type DyadrrReport, type HandMarks } from '@/lib/dyadrr';
import { fileName, mergeTabHref, mergeTabOf, PAIR_STATUS, reopenable } from '@/lib/merge';
import { savedMarks } from '@/lib/timeline';
import { useAppStore, type MergePair } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

export type PairTab = 'report' | 'merge-report' | 'logs';

const hasMergeReport = (pair: MergePair) => Boolean(pair.mergeSummary);

/** The pairs that can be given points marked by hand (#164): saved on an eligible pair, analyzed again on the others (#175) */
const MARKABLE: readonly MergePair['status'][] = ['ELIGIBLE', 'REFUSED', 'ERROR', 'CANCELLED'];

/** The pair from the store, fetched when the page is opened directly */
export function usePair(id: string) {
  const pair = useAppStore((s) => s.mergePairs.find((p) => p.id === id));
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    useAppStore
      .getState()
      .refreshMergePair(id)
      .then(() => setMissing(!useAppStore.getState().mergePairs.some((p) => p.id === id)));
  }, [id]);
  return { pair, missing };
}

/** The pair's page: its two files and status, and the tabs (analysis, merge, logs) */
export function MergePairShell({ id, tab, actions, children }: { id: string; tab: PairTab; actions?: React.ReactNode; children: React.ReactNode }) {
  const { pair, missing } = usePair(id);
  const status = pair ? PAIR_STATUS[pair.status] ?? PAIR_STATUS.ERROR : null;
  const role = (index: 0 | 1) =>
    pair?.summary?.roles ? (pair.summary.roles.reference === index ? t('Video') : t('Italian')) : null;
  const tabs: { value: PairTab; label: string; shown: boolean }[] = [
    { value: 'report', label: t('Analysis report'), shown: true },
    { value: 'merge-report', label: t('Merge report'), shown: pair ? hasMergeReport(pair) : false },
    { value: 'logs', label: t('Logs'), shown: true },
  ];

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <Link href={pair ? mergeTabHref(mergeTabOf(pair.status)) : '/merge'} className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> {' '}{t('Merge')}</Link>
      {missing && !pair ? (
        <Card>
          <EmptyState icon={Merge} title={t('Pair not found')} description={t('It was removed, or the link is wrong.')} className="py-8" />
        </Card>
      ) : !pair ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1">
            {[pair.fileA, pair.fileB].map((file, i) => {
              const r = role(i as 0 | 1);
              return (
                <div key={i} className="flex min-w-0 items-center gap-2">
                  {r && (
                    <Badge variant={r === 'Video' ? 'info' : 'success'} className="w-14 shrink-0 justify-center">
                      {r}
                    </Badge>
                  )}
                  <span className="truncate text-sm font-medium" title={file}>
                    {fileName(file)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {status && (
              <Badge variant={status.tone}>
                {(pair.status === 'ANALYZING' || pair.status === 'MERGING') && <Loader2 className="animate-spin" />}
                {status.label}
              </Badge>
            )}
            {actions}
          </div>
        </div>
      )}
      <div className="flex gap-1 border-b">
        {tabs
          .filter((tt) => tt.shown || tt.value === tab)
          .map((tt) => (
            <Link
              key={tt.value}
              href={`/merge/pairs/${id}/${tt.value}`}
              className={cn(
                '-mb-px border-b-2 px-3 py-2 text-sm transition-colors',
                tt.value === tab ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
              )}
            >
              {tt.label}
            </Link>
          ))}
      </div>
      {children}
    </div>
  );
}

/** Raw JSON and download, for a report */
function RawLinks({ id, merge }: { id: string; merge: boolean }) {
  return (
    <>
      <Tooltip content="The report as Dyadrr wrote it">
        <Button variant="outline" size="sm" className="h-7" asChild>
          <a href={mergeApi.reportUrl(id, merge)} target="_blank" rel="noreferrer">
            <Braces />
            {t('Raw JSON')}</a>
        </Button>
      </Tooltip>
      <Tooltip content="Save the report">
        <Button variant="outline" size="sm" className="h-7" asChild>
          <a href={mergeApi.reportUrl(id, merge, true)} download>
            <Download />
            {t('Download')}</a>
        </Button>
      </Tooltip>
    </>
  );
}

/**
 * The pair's two uploads, in the order of Dyadrr's inputs (A, B), then the merged file's once
 * picked up (#149), read again when the page opens
 */
function usePairUploads(pair: MergePair | undefined) {
  // One selector per file: a new array at every read would render again and again
  const a = useAppStore((s) => s.uploads.find((u) => u.id === pair?.uploadAId));
  const b = useAppStore((s) => s.uploads.find((u) => u.id === pair?.uploadBId));
  const merged = useAppStore((s) => (pair?.outputUploadId ? s.uploads.find((u) => u.id === pair.outputUploadId) : undefined));
  const [read, setRead] = useState(false);
  const key = pair ? [pair.uploadAId, pair.uploadBId, pair.outputUploadId].filter(Boolean).join('|') : '';
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    setRead(false);
    Promise.all(key.split('|').map((id) => useAppStore.getState().refreshUpload(id))).then(() => !cancelled && setRead(true));
    return () => {
      cancelled = true;
    };
  }, [key]);
  // Not in the store once read: removed from the history
  const found = (u: typeof a) => u ?? (read ? null : undefined);
  return { inputs: [found(a), found(b)], merged: pair?.outputUploadId ? found(merged) : null };
}

/** The files by role, for the clips at the points of the report (#148) */
const spotFiles = (report: DyadrrReport, uploads: ReturnType<typeof usePairUploads>): SpotFiles | null => {
  const roles = report.roles;
  if (!roles) return null;
  return { reference: uploads.inputs[roles.reference], donor: uploads.inputs[roles.donor], merged: uploads.merged };
};

/** What a point saved by hand means for the pair (#200): saved, not analyzed */
const savedNote = (pair: MergePair): string =>
  !pair.marksPending
    ? t('The last analysis was already given these points: there is nothing new to analyze.')
    : pair.status === 'ELIGIBLE'
      ? t('Not analyzed yet: the merge uses the points and checks them.')
      : t('Not analyzed yet: only an eligible pair is merged, so analyze it again with these points.');

/** A report tab: read when opened, and again when the pair's job ends */
export function MergeReportPage({ id, merge }: { id: string; merge: boolean }) {
  const { pair } = usePair(id);
  const uploads = usePairUploads(pair);
  const [report, setReport] = useState<DyadrrReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // A new report comes with the end of a job: completedAt for an analysis, the merge's outcome otherwise
  const version = merge ? `${pair?.mergedAt}|${pair?.mergeReasonCode}|${pair?.status}` : `${pair?.completedAt}|${pair?.status}`;

  // The start of the end credits marked by hand (#164): on the analysis, with a Dyadrr that takes
  // it, while the pair is not being analyzed or merged. The same for the boundaries of the film
  // in common (#168), from Dyadrr 0.36.0. A merged pair too, while both its files are kept (#173).
  // Each point is saved on the pair (#175), never with an analysis (#194): the merge of an eligible
  // pair checks the points, and a pair refused, failed or stopped is analyzed again only by hand
  const markable = !merge && report && pair && (MARKABLE.includes(pair.status) || reopenable(pair));
  const saveMarks = async (marks: Partial<HandMarks>) => {
    const { data } = await mergeApi.setMarks(id, marks);
    await useAppStore.getState().refreshMergePair(id);
    // Only saved, never analyzed (#194): said here, the pair's status has not changed (#200)
    toast.success(t('Saved on the pair'), { description: savedNote(data) });
  };
  const creditsStart = markable && versionAtLeast(report.dyadrr, CREDITS_START_SINCE) ? (ms: number | null) => saveMarks({ creditsStartMs: ms }) : null;
  const commonBounds = markable && versionAtLeast(report.dyadrr, COMMON_BOUNDS_SINCE) ? saveMarks : null;
  // Every point saved on the pair is on the timeline, also one the last analysis did not use (#201)
  const saved = !merge && pair ? savedMarks(pair, pair.analyzedMarks, report) : [];

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (merge ? mergeApi.getMergeReport(id) : mergeApi.getReport(id))
      .then(({ data }) => {
        if (cancelled) return;
        setReport(data);
        setError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setReport(null);
        const status = (err as { response?: { status?: number } })?.response?.status;
        setError(status === 404 ? null : errorMessage(err, t('The report could not be read')));
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [id, merge, version]);

  return (
    <MergePairShell id={id} tab={merge ? 'merge-report' : 'report'} actions={report ? <RawLinks id={id} merge={merge} /> : undefined}>
      {loading && !report ? (
        <div className="space-y-3">
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : report ? (
        <div className="space-y-4">
          {!merge && pair && MARKABLE.includes(pair.status) && <SavedMarksNote pair={pair} />}
          <ReportView report={report} files={spotFiles(report, uploads)} onCreditsStart={creditsStart} onCommonBounds={commonBounds} savedMarks={saved} />
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={ScrollText}
            title={error ? t('The report could not be read') : merge ? t('No merge report') : t('No report yet')}
            description={
              error ??
              (pair?.status === 'ANALYZING' || pair?.status === 'MERGING'
                ? t('Dyadrr is still working on it: the report comes when it ends.')
                : merge
                  ? t('The pair has not been merged yet.')
                  : t('The analysis has not ended, or ended without a report: see the logs.'))
            }
            className="py-8"
          />
        </Card>
      )}
    </MergePairShell>
  );
}
