'use client';

import { use } from 'react';
import { MergeReportPage } from '@/components/merge-pair-page';
import { t } from '@/lib/i18n';

// Dyadrr's analysis report of a pair, in sections (TehMaat/wayfinderr#58)
export default function PairReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <MergeReportPage id={id} merge={false} />;
}
