'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Download, FileText, Merge, ScrollText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/empty-state';
import { ReportView } from '@/components/report/report-view';
import { mergeApi } from '@/lib/api';
import { COMMAND_LABEL, type DyadrrReport, type JobReportRow } from '@/lib/dyadrr';
import { errorMessage } from '@/lib/utils';
import { locale, t } from '@/lib/i18n';

// One report of the history (issue #271), as it was when its job ended
export default function JobReportPage({ params }: { params: Promise<{ job: string }> }) {
  const job = decodeURIComponent(use(params).job);
  const [found, setFound] = useState<{ row: JobReportRow; report: DyadrrReport } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mergeApi
      .jobReport(job)
      .then(({ data }) => setFound(data))
      .catch((err) => {
        const status = (err as { response?: { status?: number } })?.response?.status;
        setError(status === 404 ? t('Its job ended without a report, or before Wayfinderr kept them: see its log.') : errorMessage(err, t('The report could not be read')));
      });
  }, [job]);

  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <Link href="/merge/reports" className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> {t('Reports')}
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          {found && (
            <>
              {found.row.files.map((f, i) => (
                <p key={i} className="truncate text-sm font-medium" title={f}>
                  {f}
                </p>
              ))}
              <p className="text-xs text-muted-foreground">
                {COMMAND_LABEL[found.row.command]} · {new Date(found.row.createdAt).toLocaleString(locale())}
              </p>
            </>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {found?.row.pairId && (
            <Button variant="outline" size="sm" className="h-7" asChild>
              <Link href={`/merge/pairs/${found.row.pairId}`}>
                <Merge />
                {t('Merge pair')}
              </Link>
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-7" asChild>
            <Link href={`/logs?job=${encodeURIComponent(job)}`}>
              <ScrollText />
              {t('Its log')}
            </Link>
          </Button>
          {found && (
            <Button variant="outline" size="sm" className="h-7" asChild>
              <a href={mergeApi.jobReportUrl(job)} download>
                <Download />
                {t('Download')}
              </a>
            </Button>
          )}
        </div>
      </div>
      {found ? (
        <ReportView report={found.report} />
      ) : error ? (
        <Card>
          <EmptyState icon={FileText} title={t('No report here')} description={error} className="py-8" />
        </Card>
      ) : (
        <Skeleton className="h-64 w-full" />
      )}
    </div>
  );
}
