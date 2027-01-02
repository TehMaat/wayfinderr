// The Settings page (issue #223): which tabs a user sees, and which need setting up.
import { useIsAdmin } from '@/lib/auth';
import { useAppStore } from '@/lib/store';
import { tk } from '@/lib/i18n';

export const SETTINGS_TABS = ['publish', 'films', 'series', 'webhook', 'listo', 'merge', 'rips', 'release', 'folders', 'compose'] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface SettingsTabView {
  key: SettingsTab;
  label: string;
  /** Something there must be set before its module works: a red dot. */
  needsSetup: boolean;
}

/** The tabs of the user: each only with its module on, the publishing ones Folders and Compose only for administrators. */
export function useSettingsTabs(): { tabs: SettingsTabView[]; loaded: boolean } {
  const admin = useIsAdmin();
  const publish = useAppStore((s) => s.publishStatus);
  const merge = useAppStore((s) => s.mergeStatus);
  const rip = useAppStore((s) => s.ripStatus);
  const folders = useAppStore((s) => s.folders);
  const release = useAppStore((s) => s.releaseSettings);
  const tabs: SettingsTabView[] = [];
  if (admin && publish?.enabled) {
    tabs.push({ key: 'publish', label: tk('Publishing'), needsSetup: publish.missing.length > 0 });
    tabs.push({ key: 'films', label: tk('WEB-DL films'), needsSetup: false });
    tabs.push({ key: 'series', label: tk('Series'), needsSetup: false });
    tabs.push({ key: 'webhook', label: tk('Webhook'), needsSetup: false });
    tabs.push({ key: 'listo', label: tk('ListO'), needsSetup: false });
  }
  if (merge?.enabled) tabs.push({ key: 'merge', label: tk('Merge'), needsSetup: false });
  if (rip?.enabled) tabs.push({ key: 'rips', label: tk('Rips'), needsSetup: Boolean(admin && rip.runnerLocal && (!rip.runnerAlive || !rip.tmdbConfigured)) });
  // The release on this machine (issue #285): to set up only once a client is to use ITTUP
  if (admin) {
    const used = release?.clients.some((c) => c.via === 'ITTUP') ?? false;
    tabs.push({ key: 'release', label: tk('Local release'), needsSetup: used && (release!.ittup.missing.length > 0 || Boolean(release!.ittup.error)) });
  }
  // Where the folders are (issue #284)
  if (admin) tabs.push({ key: 'folders', label: tk('Folders'), needsSetup: folders?.pending === true });
  // The variables set only in the compose, read only (issue #224): last, whatever is on
  if (admin) tabs.push({ key: 'compose', label: tk('Compose'), needsSetup: false });
  return { tabs, loaded: Boolean(publish || merge || rip) };
}
