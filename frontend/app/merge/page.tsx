'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarPlus, Combine, Cpu, FileText, Languages, Link2, Merge, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Chip } from '@/components/chip';
import { EmptyState } from '@/components/empty-state';
import { HeldNotice } from '@/components/held-notice';
import { MergePairCard } from '@/components/merge-pair-card';
import { MergePairDialog } from '@/components/merge-pair-dialog';
import { DiscDvCard, DiscDvDialog } from '@/components/disc-dv';
import { MergedTable } from '@/components/merge-table';
import { MergePlanCard, MergePlanDialog } from '@/components/merge-plan';
import { Switch } from '@/components/ui/switch';
import { PageHeader } from '@/components/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { mergeApi } from '@/lib/api';
import { isMergeTab, MERGE_TABS, mergeTabHref, unpairedHeld, type MergeTab } from '@/lib/merge';
import { languageName } from '@/lib/rips';
import { useAppStore, type DvPair, type MergePair, type MergePairStatus, type MergePlan, type MergeStatus, type Upload } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

// The dyadrr container starts and stops outside Wayfinderr: refresh while the page is open
const STATUS_REFRESH_MS = 10_000;

function SetupStrip({ status }: { status: MergeStatus }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status.runnerAlive ? (
        <Chip icon={Cpu} tone="ok">
          {t('Dyadrr runner online')}</Chip>
      ) : (
        <Chip icon={Cpu} tone="error">
          {t('Dyadrr runner offline')}<span className="opacity-80">
            ·{' '}
            {status.runnerLastSeen === null
              ? status.singleFolder
                ? t('The dyadrr container is not running, or is older than {version}', { version: '0.44.0' })
                : t('The dyadrr container is not running')
              : t('Last seen {runnerLastSeen} s ago', { runnerLastSeen: status.runnerLastSeen })}
          </span>
        </Chip>
      )}
      {status.languageSupported ? (
        <Tooltip content="Dyadrr adds the Italian audio and subtitles of one file to the video of the other">
          <span>
            <Chip icon={Languages} tone="ok">
              {t('Italian')}</Chip>
          </span>
        </Tooltip>
      ) : (
        <Chip icon={Languages} tone="error">
          {languageName(status.language)}
          <span className="opacity-80">{t('· Dyadrr only works with Italian: set RIP_LANGUAGE=it')}</span>
        </Chip>
      )}
    </div>
  );
}

/** "Hold every new file": while on, every file that arrives is held, for a time when many films to merge come in */
function HoldAllSwitch() {
  const [holdAll, setHoldAll] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    mergeApi
      .getSettings()
      .then(({ data }) => setHoldAll(data.holdAll))
      .catch(() => setHoldAll(null));
  }, []);

  const change = async (value: boolean) => {
    setBusy(true);
    try {
      const { data } = await mergeApi.saveSettings({ holdAll: value });
      setHoldAll(data.holdAll);
      toast.success(data.holdAll ? t('Every new file is held') : t('New files are handled as usual'));
    } catch (err) {
      toast.error(t('Could not change the setting'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  if (holdAll === null) return null;
  return (
    <Tooltip content="While on, every file that arrives waits here instead of being uploaded: for a time when many films to merge come in">
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <Switch checked={holdAll} onCheckedChange={change} disabled={busy} aria-label={t('Hold every new file')} />
        <span className={cn(holdAll ? 'text-foreground' : 'text-muted-foreground')}>{t('Hold every new file')}</span>
      </label>
    </Tooltip>
  );
}

/** Pairs planned before their files arrive (by hand, by the plan or a script), still waiting or not paired */
function PlannedPairs({ plans }: { plans: MergePlan[] }) {
  return (
    <section className="flex flex-col gap-3">
      <GroupTitle
        title={t('Planned')}
        count={plans.length}
        hint={t('Each file is held as it arrives; once both are there the pair is created and analyzed')}
      />
      {plans.map((plan) => (
        <MergePlanCard key={plan.id} plan={plan} />
      ))}
    </section>
  );
}

/** The files held for a merge and not in a pair, newest first, with why and what to do with each */
function HeldFiles({ uploads, onPair }: { uploads: Upload[]; onPair?: (uploadId: string) => void }) {
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="space-y-1">
        <h2 className="text-sm font-medium">{t('Held for a merge ({length})', { length: uploads.length })}</h2>
        <p className="text-xs text-muted-foreground">
          {t('Not uploaded until you say so: files without Italian audio, files whose twin of the same film (another file, a rip or a torrent, by its titles in every language) is around, for sure or maybe, and files held by hand or for a planned pair. Leave them here to wait for the twin, upload them as they are, or delete them. Once paired, a file is followed on its pair\'s card, and comes back here when the pair is removed.')}</p>
      </div>
      {uploads.map((upload) => (
        <HeldNotice key={upload.id} upload={upload} showName onPair={onPair ? () => onPair(upload.id) : undefined} />
      ))}
    </Card>
  );
}

// The pairs by what they wait for: Dyadrr, a merge, nothing (refused, failed, stopped), or done
const GROUPS: { key: string; title: string; hint: string; statuses: MergePairStatus[] }[] = [
  { key: 'active', title: t('In progress'), hint: t('Dyadrr is analyzing or merging them, or they wait their turn'), statuses: ['ANALYZING', 'MERGING'] },
  { key: 'ready', title: t('Ready to merge'), hint: t('The analysis passed: merge them, after the choices left to make'), statuses: ['ELIGIBLE'] },
  { key: 'stuck', title: t('Refused, errors and stopped'), hint: t('Open the report to see why; analyze again once sorted out'), statuses: ['REFUSED', 'ERROR', 'CANCELLED'] },
  { key: 'merged', title: t('Merged'), hint: t('The merged file is uploaded by hand or at once, as the merge settings say'), statuses: ['MERGED'] },
];

function GroupTitle({ title, count, hint, action }: { title: string; count: number; hint: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-2 pt-1">
      <div>
        <h2 className="text-sm font-medium">
          {title} <span className="text-muted-foreground tabular">({count})</span>
        </h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {action}
    </div>
  );
}

const inGroup = (pairs: MergePair[], key: string) =>
  pairs.filter((p) => GROUPS.find((g) => g.key === key)!.statuses.includes(p.status));

/** Active, Refused, Merged, with their counts, like the filters of the Rips page */
function MergeTabBar({ tab, onTab, counts }: { tab: MergeTab; onTab: (tab: MergeTab) => void; counts: Record<MergeTab, number> }) {
  return (
    <div role="tablist" aria-label={t('Merge')} className="flex gap-1 overflow-x-auto scrollbar-thin">
      {MERGE_TABS.map((tt) => {
        const active = tt.value === tab;
        return (
          <button
            key={tt.value}
            role="tab"
            aria-selected={active}
            onClick={() => onTab(tt.value)}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
              active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {tt.label}
            <span
              className={cn(
                'text-xs tabular opacity-80',
                // Refused pairs keep their files held: not to be missed from the other tabs
                tt.value === 'refused' && counts.refused > 0 && !active && 'font-semibold text-warning opacity-100'
              )}
            >
              {counts[tt.value]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function TabEmpty({ title, description }: { title: string; description: string }) {
  return (
    <Card>
      <EmptyState icon={Merge} title={title} description={description} className="py-8" />
    </Card>
  );
}

/** The discs that get the Dolby Vision of a WEB-DL (issue #272), by the tab their join is in */
const dvInTab = (pairs: DvPair[], tab: MergeTab): DvPair[] =>
  pairs.filter((p) => tab === (p.join.status === 'JOINING' ? 'active' : p.join.status === 'JOINED' ? 'merged' : 'refused'));

function DvPairs({ pairs }: { pairs: DvPair[] }) {
  if (pairs.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <GroupTitle
        title={t('Dolby Vision from a WEB-DL')}
        count={pairs.length}
        hint={t('The video and the tracks are those of the first file, the Dolby Vision is the one of the second')}
      />
      {pairs.map((pair) => (
        <DiscDvCard key={pair.id} pair={pair} />
      ))}
    </section>
  );
}

/** One tab: the pairs to follow and the held files, the pairs stuck, or the merged ones in a table */
function TabContent({
  tab,
  pairs,
  plans = [],
  dvPairs,
  held,
  runnerAlive,
  onPair,
}: {
  tab: MergeTab;
  pairs: MergePair[];
  plans?: MergePlan[];
  dvPairs: DvPair[];
  held: Upload[];
  runnerAlive: boolean;
  onPair?: (uploadId: string) => void;
}) {
  const cards = (list: MergePair[]) =>
    list.map((pair) => <MergePairCard key={pair.id} pair={pair} runnerAlive={runnerAlive} onPair={onPair} />);

  if (tab === 'refused') {
    const list = inGroup(pairs, 'stuck');
    const dv = dvInTab(dvPairs, 'refused');
    if (list.length === 0 && dv.length === 0) {
      return <TabEmpty title={t('Nothing refused')} description={t('A pair Dyadrr refuses, or whose analysis fails or is stopped, shows here.')} />;
    }
    return (
      <section className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          {t('Refused, failed or stopped: open the report to see why, analyze again once sorted out. Their files stay held until you pair them with another, upload them as they are, or delete them.')}</p>
        {cards(list)}
        <DvPairs pairs={dv} />
      </section>
    );
  }

  if (tab === 'merged') {
    const list = inGroup(pairs, 'merged');
    const dv = dvInTab(dvPairs, 'merged');
    if (list.length === 0 && dv.length === 0) return <TabEmpty title={t('Nothing merged yet')} description={t('Once merged, a pair shows here.')} />;
    return (
      <section className="flex flex-col gap-3">
        <p className="text-xs text-muted-foreground">
          {t('Newest first; a row opens the pair, with its reports and logs. The merged file is held until you upload it, unless the merge settings say to upload it at once.')}</p>
        {list.length > 0 && (
          <Card className="overflow-hidden">
            <MergedTable pairs={list} />
          </Card>
        )}
        <DvPairs pairs={dv} />
      </section>
    );
  }

  const section = (key: string) => {
    const { title, hint } = GROUPS.find((g) => g.key === key)!;
    const list = inGroup(pairs, key);
    if (list.length === 0) return null;
    return (
      <section key={key} className="flex flex-col gap-3">
        <GroupTitle title={title} count={list.length} hint={hint} />
        {cards(list)}
      </section>
    );
  };
  const active = section('active');
  const ready = section('ready');
  const joining = dvInTab(dvPairs, 'active');
  if (!active && !ready && joining.length === 0 && plans.length === 0 && held.length === 0) {
    return (
      <TabEmpty
        title={t('Nothing held for a merge')}
        description={t('A new file without Italian audio, or with a twin of the same film around, waits here instead of being uploaded.')}
      />
    );
  }
  return (
    <>
      {active}
      {ready}
      <DvPairs pairs={joining} />
      {plans.length > 0 && <PlannedPairs plans={plans} />}
      {held.length > 0 && <HeldFiles uploads={held} onPair={onPair} />}
    </>
  );
}

export default function MergePage() {
  const [status, setStatus] = useState<MergeStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const allUploads = useAppStore((s) => s.uploads);
  const pairs = useAppStore((s) => s.mergePairs);
  // A held file in a pair still on the page is followed on the pair's card
  const dvPairs = useAppStore((s) => s.dvPairs);
  const held = unpairedHeld(allUploads, pairs, dvPairs);
  // Paired plans are in the pairs: only the ones still waiting or not paired
  const allPlans = useAppStore((s) => s.mergePlans);
  const plans = allPlans.filter((p) => p.status !== 'PAIRED');
  const [pairOpen, setPairOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [dvOpen, setDvOpen] = useState(false);
  const [pairFirst, setPairFirst] = useState<string | null>(null);
  const [tab, setTab] = useState<MergeTab>('active');
  const counts: Record<MergeTab, number> = {
    active: inGroup(pairs, 'active').length + inGroup(pairs, 'ready').length + plans.length + held.length + dvInTab(dvPairs, 'active').length,
    refused: inGroup(pairs, 'stuck').length + dvInTab(dvPairs, 'refused').length,
    merged: inGroup(pairs, 'merged').length + dvInTab(dvPairs, 'merged').length,
  };

  // /merge?tab=refused, /merge?tab=merged (the back link of a pair's page): that tab; else Active
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('tab');
    if (isMergeTab(asked)) setTab(asked);
  }, []);

  // Kept in the address, so reload and Back come back to it
  const openTab = (next: MergeTab) => {
    setTab(next);
    window.history.replaceState(null, '', mergeTabHref(next));
  };

  const openPair = (uploadId: string | null) => {
    setPairFirst(uploadId);
    setPairOpen(true);
  };

  const load = useCallback(async () => {
    try {
      const { data } = await mergeApi.getStatus();
      setStatus(data.status);
      useAppStore.setState({ mergeStatus: data.status });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, STATUS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([
      load(),
      useAppStore
        .getState()
        .loadUploads()
        .catch(() => undefined),
      useAppStore.getState().loadMergePairs(),
      useAppStore.getState().loadMergePlans(),
      useAppStore.getState().loadDvPairs(),
    ]);
    setRefreshing(false);
  };

  return (
    <div className="flex flex-col gap-5 p-4 md:p-6">
      <PageHeader
        title={t('Merge')}
        description={t('Two rips of the same film, one with the better video and one with the Italian audio, become one file with Dyadrr: the Italian audio is lined up with the better video and added to it, without re-encoding.')}
        actions={
          <>
            <Tooltip content="Every report of Dyadrr: analyses, merges and joins for Dolby Vision 8.1">
              <Button variant="outline" size="sm" asChild>
                <Link href="/merge/reports">
                  <FileText />
                  {t('Reports')}
                </Link>
              </Button>
            </Tooltip>
            {status?.enabled && (
              <>
                <Tooltip content={t('A UHD in HDR10 from a disc takes the Dolby Vision of a WEB-DL of the same film, without re-encoding')}>
                  <Button variant="outline" size="sm" onClick={() => setDvOpen(true)}>
                    <Combine />
                    {t('Dolby Vision from a WEB-DL…')}</Button>
                </Tooltip>
                <Tooltip content="Two downloads that will become a pair: each file is held as it arrives">
                  <Button variant="outline" size="sm" onClick={() => setPlanOpen(true)} disabled={!status.languageSupported}>
                    <CalendarPlus />
                    {t('Plan a pair…')}</Button>
                </Tooltip>
                <Button size="sm" onClick={() => openPair(null)} disabled={!status.languageSupported}>
                  <Link2 />
                  {t('Pair files…')}</Button>
              </>
            )}
            <Tooltip content="Refresh">
              <Button variant="ghost" size="icon" onClick={refresh} aria-label={t('Refresh')}>
                <RefreshCw className={cn(refreshing && 'animate-spin')} />
              </Button>
            </Tooltip>
          </>
        }
      />

      {!status && !failed ? (
        <Skeleton className="h-7 w-full max-w-xl" />
      ) : !status ? (
        <Card>
          <EmptyState
            icon={Merge}
            title={t('Merge status unavailable')}
            description={t('The backend did not answer.')}
            className="py-8"
          />
        </Card>
      ) : status.enabled ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SetupStrip status={status} />
            {status.languageSupported && <HoldAllSwitch />}
          </div>
          <MergeTabBar tab={tab} onTab={openTab} counts={counts} />
          <TabContent
            tab={tab}
            pairs={pairs}
            plans={plans}
            dvPairs={dvPairs}
            held={held}
            runnerAlive={status.runnerAlive}
            onPair={status.languageSupported ? openPair : undefined}
          />
        </>
      ) : (
        <Card>
          <EmptyState
            icon={Merge}
            title={t('Merging is off')}
            description={
              <>
                {t('Set')}{' '}<code className="font-mono">MERGE_ENABLED=true</code> {' '}{t('and start the')}{' '}
                <code className="font-mono">dyadrr</code> {' '}{t('service with')}{' '}
                <code className="font-mono">docker compose --profile merge up -d</code>.
              </>
            }
            className="py-8"
          />
        </Card>
      )}

      {/* Held and paired while merging was on: still here to upload, delete or look at */}
      {status && !status.enabled && (held.length > 0 || pairs.length > 0 || plans.length > 0 || dvPairs.length > 0) && (
        <>
          <MergeTabBar tab={tab} onTab={openTab} counts={counts} />
          <TabContent tab={tab} pairs={pairs} plans={plans} dvPairs={dvPairs} held={held} runnerAlive={status.runnerAlive} />
        </>
      )}

      <MergePairDialog open={pairOpen} onOpenChange={setPairOpen} firstId={pairFirst} />
      <MergePlanDialog open={planOpen} onOpenChange={setPlanOpen} />
      <DiscDvDialog open={dvOpen} onOpenChange={setDvOpen} />
    </div>
  );
}
