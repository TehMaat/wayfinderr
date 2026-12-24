'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, ScrollText } from 'lucide-react';
import { joinPlace, type Join } from '@/lib/series';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/**
 * Where a join for Dolby Vision 8.1 is and for how long, with what Dyadrr writes of it: its lines in
 * the Logs page while it goes, its report too once it ended (issue #271).
 */
export function JoinInfo({ join, className }: { join: Join | null | undefined; className?: string }) {
  const working = join?.status === 'JOINING';
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [working]);

  if (!join?.job) return null;
  const place = working ? joinPlace(join, now) : '';
  const link = 'inline-flex items-center gap-1 text-primary hover:underline';
  return (
    <span className={cn('flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground', className)}>
      {place && <span className="tabular">{place}</span>}
      <Link href={`/logs?job=${encodeURIComponent(join.job)}`} className={link}>
        <ScrollText className="h-3.5 w-3.5" />
        {t('Its log')}
      </Link>
      {!working && (
        <Link href={`/merge/reports/${encodeURIComponent(join.job)}`} className={link}>
          <FileText className="h-3.5 w-3.5" />
          {t('Its report')}
        </Link>
      )}
    </span>
  );
}
