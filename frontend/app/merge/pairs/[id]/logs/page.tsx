'use client';

import { use } from 'react';
import { LogViewer } from '@/components/log-viewer';
import { MergePairShell } from '@/components/merge-pair-page';
import { t } from '@/lib/i18n';

// The pair's lines: Wayfinderr's (queued, ended, removed) and its Dyadrr jobs', as long as retention keeps them
export default function PairLogsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <MergePairShell id={id} tab="logs">
      <LogViewer
        fixed={{ pair: id }}
        sources={['wayfinderr', 'dyadrr-job']}
        defaultRange="all"
        emptyHint="No lines of this pair: its jobs ended before the log history, or retention deleted them."
      />
    </MergePairShell>
  );
}
