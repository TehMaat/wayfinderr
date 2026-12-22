'use client';

import { use } from 'react';
import { MergeReportPage } from '@/components/merge-pair-page';
import { t } from '@/lib/i18n';

// Dyadrr's merge report of a pair: the analysis again, the build and the verification
export default function PairMergeReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <MergeReportPage id={id} merge />;
}
