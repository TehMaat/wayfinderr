'use client';

import { useEffect, useState } from 'react';
import {
  Activity,
  FolderOpen,
  HardDrive,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Server as ServerIcon,
  ShieldCheck,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { ServerDialog } from '@/components/server-dialog';
import { StorageBar } from '@/components/storage-bar';
import { Switch } from '@/components/ui/switch';
import { deleteServer, refreshServerSpace, restartServerApi, setAutoRestartApi, testServer } from '@/lib/actions';
import { useAppStore, type Server } from '@/lib/store';
import { SERVER_STATES, serverState, sshSpaceLabel } from '@/lib/server-status';
import { serverTypeInfo } from '@/lib/server-types';
import { cn, timeAgo } from '@/lib/utils';
import { t } from '@/lib/i18n';

function Detail({ icon: Icon, children }: { icon: typeof ServerIcon; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </div>
  );
}

/** Ultra-API restart over SSH: the button runs it now, the switch when the API is unreachable */
function UltraApiRestart({ server }: { server: Server }) {
  const [restarting, setRestarting] = useState(false);
  const [saving, setSaving] = useState(false);
  const running = restarting || server.apiRestarting;
  // The API, not the server: with the space read over SSH it still takes uploads
  const unreachable = server.apiReachable === false;

  return (
    <div className="space-y-2 border-t px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium">{t('Ultra-API')}</p>
          <p className="truncate text-[11px] text-muted-foreground">
            {running
              ? t('Restarting…')
              : server.apiRestartAt
                ? `${server.apiRestartError ? t('Restart failed') : t('Restarted')} ${timeAgo(server.apiRestartAt)}`
                : t('Restart it over SSH when unreachable')}
          </p>
        </div>
        <Button
          variant={unreachable ? 'default' : 'outline'}
          size="sm"
          disabled={running}
          title={t('Runs Ultra\'s Ultra-API script on the server and picks Restart')}
          onClick={async () => {
            setRestarting(true);
            await restartServerApi(server.id);
            setRestarting(false);
          }}
        >
          <RotateCw className={cn(running && 'animate-spin')} />
          {running ? t('Restarting…') : t('Restart API')}
        </Button>
      </div>
      {server.apiRestartError && !running && (
        <p className="line-clamp-2 text-[11px] text-destructive" title={server.apiRestartError}>
          {server.apiRestartError}
        </p>
      )}
      <label className="flex cursor-pointer items-center justify-between gap-3 text-xs text-muted-foreground">
        <span>{t('Restart automatically when unreachable (at most every 15 min)')}</span>
        <Switch
          checked={server.autoRestartApi}
          disabled={saving}
          aria-label={t('Restart the Ultra-API automatically')}
          onCheckedChange={async (checked) => {
            setSaving(true);
            await setAutoRestartApi(server.id, checked);
            setSaving(false);
          }}
        />
      </label>
    </div>
  );
}

function ServerCard({ server, onEdit }: { server: Server; onEdit: () => void }) {
  const stats = useAppStore((s) => s.stats);
  const uploading = useAppStore((s) => s.uploads.some((u) => u.serverId === server.id && u.status === 'UPLOADING'));
  const [testing, setTesting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const status = SERVER_STATES[serverState(server)];
  const viaSsh = sshSpaceLabel(server.spaceSource);
  const isUltra = server.type === 'ULTRA';

  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            <ServerIcon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{server.name}</p>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>{serverTypeInfo(server.type).label}</span>
              <span aria-hidden="true">·</span>
              <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} />
              {status.label}
              {uploading && (
                <Badge className="ml-1">
                  <UploadCloud />
                  {t('Uploading')}</Badge>
              )}
            </p>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('Server actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil />
              {t('Edit')}</DropdownMenuItem>
            <DropdownMenuItem
              onSelect={async () => {
                setRefreshing(true);
                await refreshServerSpace(server.id);
                setRefreshing(false);
              }}
            >
              <RefreshCw />
              {t('Refresh space')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setConfirmOpen(true)}>
              <Trash2 />
              {t('Delete')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="px-4 pb-4">
        <StorageBar server={server} />
      </div>

      <div className="grid gap-2 border-t px-4 py-3">
        <Detail icon={KeyRound}>
          {server.sshUsername}@{server.sshHost}:{server.sshPort} · {server.hasSshPassword ? 'password' : t('SSH key')}
        </Detail>
        <Detail icon={FolderOpen}>{server.sshPath}</Detail>
        <Detail icon={ShieldCheck}>
          {server.mediaCheckPolicy === 'SKIP_NO_ITA' ? t('Only files with Italian audio/subs') : t('Uploads every file')} ·{' '}
          {server.maxRetries} {' '}{t('retries')}</Detail>
        <Detail icon={Activity}>
          {stats?.byServer[server.id] ?? 0} {' '}{t('uploads · space checked')}{' '}{timeAgo(server.lastSpaceCheckAt)}
          {viaSsh && (isUltra ? t(' {viaSsh}: Ultra-API unreachable', { viaSsh }) : ` ${viaSsh}`)}
          {refreshing && '…'}
        </Detail>
      </div>

      {isUltra && <UltraApiRestart server={server} />}

      <div className="mt-auto flex gap-2 border-t p-3">
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          disabled={testing}
          onClick={async () => {
            setTesting(true);
            await testServer(server.id);
            setTesting(false);
          }}
        >
          <Activity className={cn(testing && 'animate-pulse')} />
          {testing ? t('Testing…') : t('Test connection')}
        </Button>
        <Button variant="ghost" size="sm" onClick={onEdit}>
          <Pencil />
          {t('Edit')}</Button>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete ${server.name}?`}
        description={t('The server is removed from Wayfinderr. Upload history is kept, files on the server are not touched.')}
        onConfirm={() => deleteServer(server.id)}
      />
    </Card>
  );
}

export default function ServersPage() {
  const servers = useAppStore((s) => s.servers);
  const loaded = useAppStore((s) => s.serversLoaded);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Server | undefined>(undefined);

  // /servers?add=1 (sidebar "+" and dashboard) opens the add dialog
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('add')) {
      setEditing(undefined);
      setDialogOpen(true);
      window.history.replaceState(null, '', '/servers');
    }
  }, []);

  const openAdd = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
      <PageHeader
        title={t('Servers')}
        description={t('Uploads go to the reachable server with the most free space, one file per server at a time.')}
        actions={
          <Button onClick={openAdd}>
            <Plus />
            {t('Add server')}</Button>
        }
      />

      {!loaded ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      ) : servers.length === 0 ? (
        <Card>
          <EmptyState
            icon={HardDrive}
            title={t('No servers configured')}
            description={t('Add an Ultra.cc slot, another seedbox or any server with SSH: Wayfinderr checks its free space and uploads over SFTP.')}
            action={
              <Button onClick={openAdd}>
                <Plus />
                {t('Add server')}</Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {servers.map((server) => (
            <ServerCard
              key={server.id}
              server={server}
              onEdit={() => {
                setEditing(server);
                setDialogOpen(true);
              }}
            />
          ))}
        </div>
      )}

      <ServerDialog open={dialogOpen} onOpenChange={setDialogOpen} server={editing} />
    </div>
  );
}
