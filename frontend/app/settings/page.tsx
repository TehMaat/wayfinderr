'use client';

// The Settings page (issue #223): the settings of each module in one place, a tab each. The pages
// of the modules have no settings button: what must be set is a red dot here and in the sidebar.
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { MergeChoicesPanel } from '@/components/settings/merge-choices';
import { ListoPanel, PublishSettingsPanel, WebhookPanel } from '@/components/settings/publish-panels';
import { WebFilmsPanel } from '@/components/settings/web-films-panel';
import { SeriesSettingsPanel } from '@/components/settings/series-panel';
import { ReleasePanel } from '@/components/settings/release-panel';
import { FoldersPanel } from '@/components/settings/folders-panel';
import { ComposePanel } from '@/components/settings/compose-panel';
import { RipExclusionsPanel } from '@/components/settings/rip-exclusions';
import { RipKeysPanel } from '@/components/settings/rip-keys';
import { useIsAdmin } from '@/lib/auth';
import { SETTINGS_TABS, useSettingsTabs, type SettingsTab } from '@/lib/settings';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

const isTab = (v: string | null): v is SettingsTab => (SETTINGS_TABS as readonly string[]).includes(v ?? '');

export default function SettingsPage() {
  const admin = useIsAdmin();
  const { tabs, loaded } = useSettingsTabs();
  const [asked, setAsked] = useState<SettingsTab | null>(null);

  useEffect(() => {
    const v = new URLSearchParams(window.location.search).get('tab');
    if (isTab(v)) setAsked(v);
  }, []);

  const openTab = (k: SettingsTab) => {
    setAsked(k);
    window.history.replaceState(null, '', `/settings?tab=${k}`);
  };

  const tab = tabs.find((x) => x.key === asked)?.key ?? tabs[0]?.key;

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
      <PageHeader
        title={t('Settings')}
        description={t('The settings of each part of Wayfinderr, in one place.')}
        actions={
          admin && (
            <Button variant="outline" size="sm" asChild>
              <Link href="/access">
                <ShieldCheck />
                {t('Access')}
              </Link>
            </Button>
          )
        }
      />

      {!loaded ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : tabs.length === 0 ? (
        <Card>
          <EmptyState
            icon={SlidersHorizontal}
            title={t('Nothing to set here')}
            description={t('Merge and rips are off, and the publishing settings are for administrators.')}
          />
        </Card>
      ) : (
        <>
          <div role="tablist" aria-label={t('Settings')} className="flex gap-1 overflow-x-auto scrollbar-thin">
            {tabs.map(({ key, label, needsSetup }) => {
              const active = key === tab;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => openTab(key)}
                  className={cn(
                    'flex shrink-0 items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors',
                    active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                  )}
                >
                  {t(label)}
                  {needsSetup && <span className="h-2 w-2 rounded-full bg-destructive" aria-label={t('To set up')} />}
                </button>
              );
            })}
          </div>
          <div role="tabpanel">
            {tab === 'publish' && <PublishSettingsPanel />}
            {tab === 'films' && <WebFilmsPanel />}
            {tab === 'series' && <SeriesSettingsPanel />}
            {tab === 'webhook' && <WebhookPanel />}
            {tab === 'listo' && <ListoPanel />}
            {tab === 'merge' && <MergeChoicesPanel />}
            {tab === 'rips' && (
              <div className="space-y-4">
                {admin && <RipKeysPanel />}
                <RipExclusionsPanel />
              </div>
            )}
            {tab === 'release' && <ReleasePanel />}
            {tab === 'folders' && <FoldersPanel />}
            {tab === 'compose' && <ComposePanel />}
          </div>
        </>
      )}
    </div>
  );
}
