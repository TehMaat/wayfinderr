'use client';

// The tab "To improve" of the Missing page (issue #206): the films the user uploaded that exist in a
// better version, found with Prowlarr, with a button to put each in the plan.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { ArrowRight, CircleCheck, ExternalLink, ListChecks, Loader2, Plus, SearchX, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { bestLabel, planApi, type ImproveFilm, type ImproveResult } from '@/lib/plan';
import { useAppStore } from '@/lib/store';
import { errorMessage, timeAgo } from '@/lib/utils';
import { t, tn, tr } from '@/lib/i18n';

/** Why the one found is better, in words. */
function why(f: ImproveFilm) {
  const rank = (r: string) => parseInt(r, 10) || 0;
  const typeBetter = Boolean(f.type && f.mineType && f.type !== f.mineType);
  const resBetter = rank(f.resolution) > rank(f.mine);
  if (typeBetter && resBetter) return t('a better type and a higher resolution');
  if (typeBetter) return t('a better type: {type} beats {mine}', { type: f.type, mine: f.mineType });
  return t('a higher resolution, same type');
}

export function ImprovePanel({ query }: { query: string }) {
  const tick = useAppStore((s) => s.planTick);
  const searchRun = useAppStore((s) => s.publishStatus?.search?.lastRunAt ?? null);
  const [data, setData] = useState<ImproveResult | null>(null);
  const [failed, setFailed] = useState('');
  const [adding, setAdding] = useState<number | null>(null);
  const [all, setAll] = useState(false);

  const load = useCallback(async () => {
    try {
      setData((await planApi.improve()).data);
      setFailed('');
    } catch (err) {
      setFailed(errorMessage(err));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load, tick, searchRun]);

  const add = async (f: ImproveFilm) => {
    setAdding(f.tmdbId);
    try {
      await planApi.add({ tmdb: f.tmdbId, source: 'improve', sourceTitle: f.upload.name });
      toast.success(t('{title} added to the plan', { title: f.title }));
      await load();
    } catch (err) {
      toast.error(t('Film not added'), { description: errorMessage(err) });
    } finally {
      setAdding(null);
    }
  };

  if (failed && !data) return <Card className="border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">{tr(failed)}</Card>;
  if (!data) return <Skeleton className="h-96" />;
  if (!data.enabled) {
    return (
      <Card>
        <EmptyState icon={SearchX} title={t('Prowlarr is not set')} description={t('Set PROWLARR_URL and PROWLARR_API_KEY in the publishing settings: the best version of each film you uploaded is searched there.')} />
      </Card>
    );
  }

  const q = query.trim().toLowerCase();
  const films = data.films.filter((f) => !q || f.title.toLowerCase().includes(q) || f.upload.name.toLowerCase().includes(q));
  const shown = all ? films : films.slice(0, 50);
  const s = data.search;
  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        {t('Only the ladder of the films counts, best first: {ladder}. In any language: the Italian you add with a merge. Upscales do not count.', { ladder: data.ladder.split(', ').join(' → ') })}
      </p>
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3">
          <div>
            <h2 className="font-semibold">
              {t('Your films in a better version')} <span className="font-normal text-muted-foreground">({data.films.length})</span>
            </h2>
            <p className="text-xs text-muted-foreground">
              {[
                s && t('Searched on Prowlarr once a day, each film every {every}', { every: s.recheck }),
                s?.lastRunAt && t('last {ago}', { ago: timeAgo(s.lastRunAt) }),
                data.tracker.error && t('The tracker does not answer: your uploads of {ago}', { ago: timeAgo(data.tracker.readAt) }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          {s?.running && (
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('Searching: {done}/{total}', { done: s.done, total: s.total })}
            </span>
          )}
        </div>

        {films.length === 0 ? (
          <EmptyState icon={CircleCheck} title={q ? t('Nothing matches the search.') : t('Nothing to improve: you have the best version found of each film.')} />
        ) : (
          <ul className="divide-y">
            {shown.map((f) => (
              <li key={f.film} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-[1_1_220px]">
                  <p className="truncate font-medium">
                    {f.title} {f.year && <span className="font-normal text-muted-foreground">({f.year})</span>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground" title={f.upload.name}>
                    {why(f)}
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <div className="space-y-0.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('Yours')}</p>
                    <Badge variant="secondary">{f.mine || '—'}</Badge>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                  <div className="space-y-0.5">
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground">{t('The best')}</p>
                    <span className="flex items-center gap-1.5">
                      <Badge variant="warning">
                        <Sparkles />
                        {bestLabel(f)}
                      </Badge>
                      <span className="text-muted-foreground">{[f.indexer, tn(f.seeders, '{n} seeder', '{n} seeders')].filter(Boolean).join(' · ')}</span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {f.plan ? (
                    <Link href="/publish/plan" className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-1 text-xs font-medium text-primary hover:bg-primary/25">
                      <ListChecks className="h-3.5 w-3.5" />
                      {f.done ? t('Done in the plan') : t('In the plan')}
                    </Link>
                  ) : (
                    <Button size="sm" variant="outline" disabled={adding !== null || !f.tmdbId} onClick={() => add(f)}>
                      {adding === f.tmdbId ? <Loader2 className="animate-spin" /> : <Plus />}
                      {t('To the plan')}
                    </Button>
                  )}
                  {f.url && (
                    <Button asChild variant="ghost" size="icon" className="h-8 w-8">
                      <a href={f.url} target="_blank" rel="noreferrer" aria-label={t('The best version on its indexer')}>
                        <ExternalLink />
                      </a>
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 text-xs text-muted-foreground">
          <span className="flex flex-wrap gap-x-4 gap-y-1">
            <span className="flex items-center gap-1">
              <CircleCheck className="h-3.5 w-3.5 text-success" />
              {tn(data.counts.best, '{n} film: you have the best one', '{n} films: you have the best one')}
            </span>
            {data.counts.notFound > 0 && <span>{tn(data.counts.notFound, '{n} not found on Prowlarr', '{n} not found on Prowlarr')}</span>}
            {data.counts.top > 0 && <span>{tn(data.counts.top, '{n} already on the first step of the ladder, not searched', '{n} already on the first step of the ladder, not searched')}</span>}
          </span>
          {films.length > shown.length && (
            <button type="button" className="text-primary hover:underline" onClick={() => setAll(true)}>
              {t('Show all ({n})', { n: films.length })}
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}
