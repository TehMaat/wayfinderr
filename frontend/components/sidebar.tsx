'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowUpFromLine, Disc3, LayoutDashboard, ListChecks, Loader2, Magnet, Merge, Plus, ScrollText, SearchX, Server as ServerIcon, Settings, ShieldCheck, UploadCloud, Users } from 'lucide-react';
import { useIsAdmin } from '@/lib/auth';
import { useSettingsTabs } from '@/lib/settings';
import { unpairedHeld } from '@/lib/merge';
import { useAppStore } from '@/lib/store';
import { SERVER_STATES, serverState } from '@/lib/server-status';
import { cn } from '@/lib/utils';
import { AccentPicker } from '@/components/accent-picker';
import { LanguagePicker } from '@/components/language-picker';
import { AccountMenu } from '@/components/account-menu';
import { Logo } from '@/components/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { Tooltip } from '@/components/ui/tooltip';
import { t, tx } from '@/lib/i18n';

/*
 * The menu in three groups (issue #239), after the Dashboard: Planning (what to do, only with the
 * publishing module on), Production (the files, in the order they go through) and System. The plan
 * acts until a file exists; from then on the work is in Rips, Merge and Uploads.
 */
const HOME = { href: '/', label: t('Dashboard'), icon: LayoutDashboard };

// The publishing module, only when it is on (PUBLISH_ENABLED, issues #205 and #206)
const PLANNING_NAV = [
  { href: '/publish/missing', label: tx('page', 'Missing'), icon: SearchX },
  { href: '/publish/plan', label: t('Plan'), icon: ListChecks },
];

const PRODUCTION_NAV = [
  { href: '/rips', label: t('Rips'), icon: Disc3 },
  { href: '/merge', label: t('Merge'), icon: Merge },
  { href: '/uploads', label: t('Uploads'), icon: UploadCloud },
];

const SYSTEM_NAV = [
  { href: '/servers', label: t('Servers'), icon: ServerIcon },
  { href: '/clients', label: t('Clients'), icon: Magnet },
  { href: '/logs', label: t('Logs'), icon: ScrollText },
  { href: '/settings', label: t('Settings'), icon: Settings },
];

// Only for administrators (issue #183)
const ADMIN_NAV = [
  { href: '/users', label: t('Users'), icon: Users },
  { href: '/access', label: t('Access'), icon: ShieldCheck },
];

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION;
const APP_COMMIT = process.env.NEXT_PUBLIC_APP_COMMIT;

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const servers = useAppStore((s) => s.servers);
  const uploads = useAppStore((s) => s.uploads);
  const filters = useAppStore((s) => s.filters);
  const setFilters = useAppStore((s) => s.setFilters);
  const ripsToChoose = useAppStore((s) => s.rips.filter((r) => r.status === 'NEEDS_ATTENTION').length);
  // The held files not in a pair, as on the Merge page
  const heldForMerge = useAppStore((s) => unpairedHeld(s.uploads, s.mergePairs, s.dvPairs).length);
  const admin = useIsAdmin();
  const publish = useAppStore((s) => s.publishStatus);
  // A red dot on Settings while a module waits for its settings (issue #223)
  const toSetUp = useSettingsTabs().tabs.filter((x) => x.needsSetup).length;

  const activeServerIds = new Set(uploads.filter((u) => u.status === 'UPLOADING').map((u) => u.serverId));

  const openServer = (serverId: string) => {
    setFilters({ serverId, status: 'ALL' });
    router.push('/uploads');
    onNavigate?.();
  };

  const navLink = ({ href, label, icon: Icon }: typeof HOME) => {
    const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
    return (
      <Link
        key={href}
        href={href}
        onClick={onNavigate}
        className={cn(
          'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
          active
            ? 'bg-accent font-medium text-foreground'
            : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
        )}
      >
        <Icon className="h-4 w-4" />
        {label}
        {href === '/rips' && ripsToChoose > 0 && (
          <Tooltip content={t('{ripsToChoose} need a choice', { ripsToChoose })} side="right">
            <span className="ml-auto rounded-full bg-warning/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-warning tabular">
              {ripsToChoose}
            </span>
          </Tooltip>
        )}
        {href === '/publish/missing' && publish?.check?.running && (
          <Tooltip content={t('Checking the missing films')} side="right">
            <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-muted-foreground" />
          </Tooltip>
        )}
        {href === '/publish/plan' && publish?.search?.running && (
          <Tooltip content={t('Searching the best versions on Prowlarr')} side="right">
            <Loader2 className="ml-auto h-3.5 w-3.5 animate-spin text-muted-foreground" />
          </Tooltip>
        )}
        {href === '/settings' && toSetUp > 0 && (
          <Tooltip content={t('Something must be set up')} side="right">
            <span className="ml-auto h-2 w-2 rounded-full bg-destructive" aria-label={t('To set up')} />
          </Tooltip>
        )}
        {href === '/merge' && heldForMerge > 0 && (
          <Tooltip content={t('{heldForMerge} held for a merge', { heldForMerge })} side="right">
            <span className="ml-auto rounded-full bg-info/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-info tabular">
              {heldForMerge}
            </span>
          </Tooltip>
        )}
      </Link>
    );
  };

  return (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 shrink-0 items-center gap-2.5 px-5">
        <Logo className="h-7 w-7" />
        <span className="text-[15px] font-semibold tracking-tight text-foreground">{t('wayfinderr')}</span>
      </div>

      {/* One scrolling area, pages and servers together: on a low window the list of the servers alone had no room left (issue #263) */}
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 scrollbar-thin">
        <nav className="space-y-0.5 px-3 pt-2">{navLink(HOME)}</nav>

        {publish?.enabled && <NavGroup title={tx('menu', 'Planning')}>{PLANNING_NAV.map(navLink)}</NavGroup>}
        <NavGroup title={tx('menu', 'Production')}>{PRODUCTION_NAV.map(navLink)}</NavGroup>
        <NavGroup title={tx('menu', 'System')}>{(admin ? [...SYSTEM_NAV, ...ADMIN_NAV] : SYSTEM_NAV).map(navLink)}</NavGroup>

        <div className="mx-5 my-4 h-px bg-border" />

        <div className="flex items-center justify-between px-5 pb-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Servers')}</span>
          <Tooltip content="Add server" side="right">
            <Link
              href="/servers?add=1"
              onClick={onNavigate}
              className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
            </Link>
          </Tooltip>
        </div>

        <div className="space-y-0.5 px-3">
          {servers.length === 0 && <p className="px-3 py-1 text-xs text-muted-foreground">{t('No servers yet')}</p>}
          {servers.map((server) => {
            const selected = pathname.startsWith('/uploads') && filters.serverId === server.id;
            const uploading = activeServerIds.has(server.id);
            return (
              <button
                key={server.id}
                onClick={() => openServer(server.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors',
                  selected
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                <ServerIcon className="h-4 w-4 shrink-0" />
                <span className="flex-1 truncate">{server.name}</span>
                {uploading && (
                  <ArrowUpFromLine className={cn('h-3.5 w-3.5 animate-pulse', !selected && 'text-primary')} />
                )}
                <span
                  className={cn('h-2 w-2 shrink-0 rounded-full', SERVER_STATES[serverState(server)].dot)}
                  title={SERVER_STATES[serverState(server)].label}
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t px-3 py-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <AccountMenu />
          {APP_VERSION && (
            <Tooltip content={APP_COMMIT ? `Commit ${APP_COMMIT}` : `Version ${APP_VERSION}`} side="top">
              <span className="shrink-0 cursor-default text-[11px] text-muted-foreground/70 tabular">v{APP_VERSION}</span>
            </Tooltip>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          <LanguagePicker />
          <AccentPicker />
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}

/** A group of the menu, with its title (issue #239). */
function NavGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <div className="px-5 pb-1.5 pt-4">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</span>
      </div>
      <nav className="space-y-0.5 px-3">{children}</nav>
    </>
  );
}
