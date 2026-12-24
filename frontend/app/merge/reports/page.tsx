'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileText, RefreshCw, Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { DECISION_LABEL, DECISION_TONE } from '@/components/report/report-view';
import { mergeApi } from '@/lib/api';
import { CODE_MEANINGS, COMMAND_LABEL, type JobCommand, type JobReportRow } from '@/lib/dyadrr';
import { cn, errorMessage } from '@/lib/utils';
import { locale, t, tx } from '@/lib/i18n';

const COMMANDS: (JobCommand | null)[] = [null, 'analyze', 'merge', 'dovi'];

/** An eligible analysis can be merged; an eligible merge or join was done. */
const outcomeLabel = (r: JobReportRow) =>
  r.decision === 'eligible' && r.command !== 'analyze' ? (r.command === 'merge' ? tx('report', 'Merged') : t('Joined')) : DECISION_LABEL[r.decision] ?? r.decision;

// Every report Dyadrr wrote for Wayfinderr: analyses, merges and joins for Dolby Vision 8.1 (issue #271)
export default function ReportsPage() {
  const [command, setCommand] = useState<JobCommand | null>(null);
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<JobReportRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);

  // Typing settles before the query goes out
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 350);
    return () => clearTimeout(timer);
  }, [text]);

  const load = useCallback(
    async (before?: string) => {
      const mine = ++generation.current;
      setLoading(true);
      try {
        const { data } = await mergeApi.reports({ command: command ?? undefined, q: q || undefined, before });
        if (mine !== generation.current) return;
        setRows((prev) => (before && prev ? [...prev, ...data.reports] : data.reports));
        setNext(data.next);
        setError(null);
      } catch (err) {
        if (mine === generation.current) setError(errorMessage(err, t('The reports could not be read')));
      } finally {
        if (mine === generation.current) setLoading(false);
      }
    },
    [command, q]
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex flex-col gap-5 p-4 md:p-6">
      <Link href="/merge" className="flex w-fit items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> {t('Merge')}
      </Link>
      <PageHeader
        title={t('Reports')}
        description={t('Every report of Dyadrr, newest first: the analyses, the merges and the joins for Dolby Vision 8.1 of films and episodes. They stay here also when a pair is analyzed again or removed.')}
        actions={
          <Tooltip content="Refresh">
            <Button variant="ghost" size="icon" onClick={() => load()} aria-label={t('Refresh')}>
              <RefreshCw className={cn(loading && 'animate-spin')} />
            </Button>
          </Tooltip>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {COMMANDS.map((c) => (
          <Button key={c ?? 'all'} size="sm" variant={command === c ? 'secondary' : 'ghost'} aria-pressed={command === c} onClick={() => setCommand(c)}>
            {c ? COMMAND_LABEL[c] : t('All')}
          </Button>
        ))}
        <div className="relative min-w-48 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder={t('Name of a file')} aria-label={t('Name of a file')} className="h-8 pl-8" />
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}
      {rows === null ? (
        !error && <Skeleton className="h-48 w-full" />
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={FileText}
            title={command || q ? t('No report like this') : t('No report yet')}
            description={command || q ? t('Try another kind or another name.') : t('The first one comes with the first analysis, merge or join that ends.')}
            className="py-8"
          />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y">
            {rows.map((r) => (
              <li key={r.job}>
                <Link href={`/merge/reports/${encodeURIComponent(r.job)}`} className="flex flex-col gap-1.5 px-4 py-3 hover:bg-accent/50 sm:flex-row sm:items-center sm:gap-4">
                  <span className="shrink-0 text-xs text-muted-foreground tabular sm:w-36">{new Date(r.createdAt).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'short' })}</span>
                  <span className="shrink-0 text-xs font-medium sm:w-28">{COMMAND_LABEL[r.command]}</span>
                  <span className="min-w-0 flex-1 text-sm">
                    {r.files.map((f, i) => (
                      <span key={i} className="block truncate" title={f}>
                        {f}
                      </span>
                    ))}
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {r.code && (
                      <Badge variant="secondary" className="font-mono" title={CODE_MEANINGS[r.code]}>
                        {r.code}
                      </Badge>
                    )}
                    <Badge variant={DECISION_TONE[r.decision] ?? 'secondary'}>{outcomeLabel(r)}</Badge>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {next && (
        <Button variant="outline" size="sm" className="self-center" disabled={loading} onClick={() => load(next)}>
          {t('Older reports')}
        </Button>
      )}
    </div>
  );
}
