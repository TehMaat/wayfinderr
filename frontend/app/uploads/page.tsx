'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus, FolderSearch, ListFilter, RefreshCw, Search, Server as ServerIcon, UploadCloud, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip } from '@/components/ui/tooltip';
import { ColumnPicker } from '@/components/column-layout';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { SelectionBar } from '@/components/selection';
import { STATUS_META } from '@/components/status-badge';
import { canDelete } from '@/components/upload-actions';
import { UploadTable, useUploadColumns } from '@/components/upload-table';
import { deleteUploads, importTorrentFiles } from '@/lib/actions';
import { matchesSearch } from '@/lib/release';
import { useSelection } from '@/lib/selection';
import { UPLOAD_STATUSES, useAppStore, type Filters } from '@/lib/store';
import { SERVER_STATES, serverState } from '@/lib/server-status';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

function FilterItem({
  active,
  onClick,
  icon,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  count: number;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px] transition-colors [&_svg]:h-3.5 [&_svg]:w-3.5',
        active ? 'bg-primary/15 text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
      )}
    >
      {icon}
      <span className="flex-1 truncate">{label}</span>
      <span className="text-xs tabular opacity-80">{count}</span>
    </button>
  );
}

function FilterSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border bg-card p-2">
      <p className="px-2.5 pb-1.5 pt-1 text-xs font-medium text-foreground">{title}</p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

export default function UploadsPage() {
  const uploads = useAppStore((s) => s.uploads);
  const loaded = useAppStore((s) => s.uploadsLoaded);
  const servers = useAppStore((s) => s.servers);
  const filters = useAppStore((s) => s.filters);
  const setFilters = useAppStore((s) => s.setFilters);
  const [refreshing, setRefreshing] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const torrentsRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const columns = useUploadColumns();

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const u of uploads) counts[u.status] = (counts[u.status] ?? 0) + 1;
    return counts;
  }, [uploads]);

  const serverCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const u of uploads) if (u.serverId) counts[u.serverId] = (counts[u.serverId] ?? 0) + 1;
    return counts;
  }, [uploads]);

  const filtered = useMemo(() => {
    const q = filters.search.trim().toLowerCase();
    return uploads.filter(
      (u) =>
        (filters.status === 'ALL' || u.status === filters.status) &&
        (filters.serverId === 'ALL' || u.serverId === filters.serverId) &&
        (!q || matchesSearch(u, q))
    );
  }, [uploads, filters]);

  // Only the rows in view, and only those that can be removed, can be selected
  const selection = useSelection(filtered, canDelete);
  const clearSelection = selection.clear;

  // "/" focuses the search box, Esc clears it (or else the selection)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input:not([type=checkbox]),textarea,select');
      if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'Escape' && e.target === searchRef.current) {
        setFilters({ search: '' });
        searchRef.current?.blur();
      } else if (e.key === 'Escape' && !typing && !document.querySelector('[role=dialog],[role=menu]')) {
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setFilters, clearSelection]);

  const hasFilters = filters.status !== 'ALL' || filters.serverId !== 'ALL' || filters.search !== '';
  const set = (f: Partial<Filters>) => setFilters(f);

  const refresh = async () => {
    setRefreshing(true);
    await useAppStore.getState().loadAll();
    setRefreshing(false);
  };

  return (
    <div className="flex h-full">
      {/* Filters panel */}
      <aside className="hidden w-60 shrink-0 space-y-3 overflow-y-auto border-r p-3 scrollbar-thin lg:block">
        <div className="flex items-center justify-between px-1 pt-1">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ListFilter className="h-4 w-4 text-muted-foreground" />
            {t('Filters')}</h2>
          {hasFilters && (
            <button
              onClick={() => set({ status: 'ALL', serverId: 'ALL', search: '' })}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {t('Clear')}</button>
          )}
        </div>

        <FilterSection title={t('Status')}>
          <FilterItem
            active={filters.status === 'ALL'}
            onClick={() => set({ status: 'ALL' })}
            icon={<UploadCloud />}
            label={t('All')}
            count={uploads.length}
          />
          {UPLOAD_STATUSES.map((status) => {
            const meta = STATUS_META[status];
            const Icon = meta.icon;
            return (
              <FilterItem
                key={status}
                active={filters.status === status}
                onClick={() => set({ status })}
                icon={<Icon className={filters.status === status ? '' : meta.color} />}
                label={meta.label}
                count={statusCounts[status] ?? 0}
              />
            );
          })}
        </FilterSection>

        <FilterSection title={t('Servers')}>
          <FilterItem
            active={filters.serverId === 'ALL'}
            onClick={() => set({ serverId: 'ALL' })}
            icon={<ServerIcon />}
            label={t('All servers')}
            count={uploads.length}
          />
          {servers.map((server) => (
            <FilterItem
              key={server.id}
              active={filters.serverId === server.id}
              onClick={() => set({ serverId: server.id })}
              icon={
                <span
                  className={cn('mx-[3px] !h-2 !w-2 rounded-full', SERVER_STATES[serverState(server)].dot)}
                />
              }
              label={server.name}
              count={serverCounts[server.id] ?? 0}
            />
          ))}
        </FilterSection>
      </aside>

      {/* Table */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              value={filters.search}
              onChange={(e) => set({ search: e.target.value })}
              placeholder={t('Search by file, release or torrent name…')}
              className="h-8 pl-8 pr-10"
            />
            <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
              /
            </kbd>
          </div>

          {/* Compact filters for small screens */}
          <select
            value={filters.status}
            onChange={(e) => set({ status: e.target.value as Filters['status'] })}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs lg:hidden"
          >
            <option value="ALL">{t('All statuses')}</option>
            {UPLOAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>

          {filters.serverId !== 'ALL' && (
            <button
              onClick={() => set({ serverId: 'ALL' })}
              className="flex h-8 items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 text-xs text-primary"
            >
              {servers.find((s) => s.id === filters.serverId)?.name ?? t('Server')}
              <X className="h-3 w-3" />
            </button>
          )}

          <div className="ml-auto flex items-center gap-1">
            <Tooltip content="Add source .torrents: each is kept with the removed source torrents with its info hash, and fills their tracker">
              <Button variant="ghost" size="icon" disabled={importing} onClick={() => torrentsRef.current?.click()} aria-label={t('Add source .torrents')}>
                <FilePlus />
              </Button>
            </Tooltip>
            <input
              ref={torrentsRef}
              type="file"
              accept=".torrent,application/x-bittorrent"
              multiple
              className="hidden"
              onChange={async (e) => {
                const files = [...(e.target.files ?? [])];
                e.target.value = '';
                if (files.length === 0) return;
                setImporting(true);
                await importTorrentFiles(files);
                setImporting(false);
              }}
            />
            <ColumnPicker layout={columns} />
            <Tooltip content="Refresh">
              <Button variant="ghost" size="icon" onClick={refresh} aria-label={t('Refresh')}>
                <RefreshCw className={cn(refreshing && 'animate-spin')} />
              </Button>
            </Tooltip>
          </div>
        </div>

        {/* The table scrolls on its own (both ways, under its header); the selection bar stays above it */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {!loaded ? (
            <div className="space-y-2 p-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Skeleton key={i} className="h-9 w-full" />
              ))}
            </div>
          ) : filtered.length === 0 ? (
            hasFilters ? (
              <EmptyState
                icon={FolderSearch}
                title={t('No uploads match the filters')}
                action={
                  <Button variant="outline" size="sm" onClick={() => set({ status: 'ALL', serverId: 'ALL', search: '' })}>
                    {t('Clear filters')}</Button>
                }
              />
            ) : (
              <EmptyState
                icon={UploadCloud}
                title={t('No uploads yet')}
                description={t('New .mkv files saved by MakeMKV in the watch folder show up here automatically.')}
              />
            )
          ) : (
            <>
              {selection.ids.length > 0 && (
                <SelectionBar
                  count={selection.ids.length}
                  noun={['upload', 'uploads']}
                  actionLabel={t('Remove from history')}
                  onAction={() => setRemoveOpen(true)}
                  onClear={selection.clear}
                />
              )}
              <UploadTable uploads={filtered} columns={columns} selection={selection} fill />
            </>
          )}
        </div>

        <div className="border-t px-4 py-1.5 text-[11px] text-muted-foreground">
          
          {t('{length} of {length2} uploads', { length: filtered.length, length2: uploads.length })}
        </div>
      </div>

      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={selection.ids.length === 1 ? t('Remove 1 upload from history?') : t('Remove {count} uploads from history?', { count: selection.ids.length })}
        description={t('They are removed from the list. The files themselves (local and remote) are not touched.')}
        confirmLabel={t('Remove')}
        onConfirm={async () => {
          await deleteUploads(selection.ids);
          selection.clear();
        }}
      />
    </div>
  );
}
