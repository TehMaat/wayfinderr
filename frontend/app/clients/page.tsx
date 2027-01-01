'use client';

import { useState } from 'react';
import {
  Activity,
  Clapperboard,
  FolderOpen,
  HardDrive,
  HardDriveDownload,
  KeyRound,
  Link2,
  Magnet,
  MoreHorizontal,
  Pencil,
  Plus,
  ShieldCheck,
  Tag,
  Trash2,
  TriangleAlert,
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
import { ClientDialog } from '@/components/client-dialog';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { EmptyState } from '@/components/empty-state';
import { PageHeader } from '@/components/page-header';
import { SourceTorrentsCard } from '@/components/source-torrents-card';
import { deleteClient, testClient } from '@/lib/actions';
import { useAppStore, type TorrentClient } from '@/lib/store';
import { cn, timeAgo } from '@/lib/utils';
import { t } from '@/lib/i18n';

function Detail({ icon: Icon, children }: { icon: typeof Magnet; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <Icon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{children}</span>
    </div>
  );
}

function ClientCard({ client, onEdit }: { client: TorrentClient; onEdit: () => void }) {
  const [testing, setTesting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const auth = client.hasApiKey ? t('API key') : client.username ? t('login as {username}', { username: client.username }) : t('no login');

  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3 p-4 pb-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Magnet className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate font-semibold">{client.name}</p>
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  client.enabled ? 'bg-success shadow-[0_0_6px_hsl(var(--success))]' : 'bg-muted-foreground/40'
                )}
              />
              {t('qBittorrent ·')}{' '}{client.enabled ? t('Enabled') : t('Disabled')}
              {client.searchOnly && (
                <Badge variant="info" className="ml-1">
                  {t('Search only')}
                </Badge>
              )}
            </p>
          </div>
        </div>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t('Client actions')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>
              <Pencil />
              {t('Edit')}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={() => setConfirmOpen(true)}>
              <Trash2 />
              {t('Delete')}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="grid gap-2 border-t px-4 py-3">
        <Detail icon={Link2}>{client.url}</Detail>
        <Detail icon={KeyRound}>{auth}</Detail>
        <Detail icon={Tag}>
          {client.category ? `Category "${client.category}"` : client.searchOnly ? t('All torrents') : t('All finished torrents')}
        </Detail>
        {client.searchOnly ? (
          // Another machine (issue #85): only searched for twins, never changed
          <>
            <Detail icon={ShieldCheck}>{t('Only searched for twins: never changed')}</Detail>
            <Detail icon={HardDriveDownload}>
              {client.sshHost && client.sshUsername
                ? t('Twins fetched over SSH ({sshUsername}@{sshHost})', { sshUsername: client.sshUsername, sshHost: client.sshHost })
                : t('No SSH login: twins are found, not fetched')}
            </Detail>
            {client.qbitDir && client.sshDir && (
              <Detail icon={FolderOpen}>{t('{qbitDir} in qBittorrent is {sshDir} over SSH', { qbitDir: client.qbitDir, sshDir: client.sshDir })}</Detail>
            )}
          </>
        ) : (
          <>
            <Detail icon={ShieldCheck}>
              {client.autoRemove ? t('Removes automatically when 100% certain') : t('Only suggests, you remove')}
            </Detail>
            <Detail icon={FolderOpen}>{client.deleteFiles ? t('Deletes the downloaded files too') : t('Keeps the downloaded files')}</Detail>
            <Detail icon={HardDrive}>
              {client.minFreeGB ? t('Pauses all torrents below {minFreeGB} GB free', { minFreeGB: client.minFreeGB }) : t('No disk space check')}
            </Detail>
            <Detail icon={HardDriveDownload}>
              {client.localRelease && client.localVia === 'ITTUP'
                ? t('Local release with ITTUP, into the seeding folder')
                : client.localRelease
                ? t('Local release into {releaseDir} ({sshUsername}@{sshHost})', { releaseDir: client.releaseDir, sshUsername: client.sshUsername, sshHost: client.sshHost })
                : t('No local release')}
            </Detail>
          </>
        )}
      </div>

      {client.spacePausedAt ? (
        <div className="flex items-start gap-2 border-t bg-warning/10 px-4 py-3 text-xs text-warning">
          <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>
            {t('Torrents paused for low disk space ·')}{' '}{timeAgo(client.spacePausedAt)}
            {client.spaceMessage && <span className="block text-muted-foreground">{client.spaceMessage}</span>}
          </span>
        </div>
      ) : (
        // Not paused, but the last pause failed (client unreachable)
        /^(Pause|Resume) failed:/.test(client.spaceMessage ?? '') && (
          <div className="flex items-start gap-2 border-t bg-destructive/10 px-4 py-3 text-xs text-destructive">
            <TriangleAlert className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>{client.spaceMessage}</span>
          </div>
        )
      )}

      <div className="mt-auto flex gap-2 border-t p-3">
        <Button
          variant="secondary"
          size="sm"
          className="flex-1"
          disabled={testing}
          onClick={async () => {
            setTesting(true);
            await testClient(client.id);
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
        title={`Delete ${client.name}?`}
        description={t('Wayfinderr stops removing torrents from this client. Nothing in qBittorrent is touched.')}
        onConfirm={() => deleteClient(client.id)}
      />
    </Card>
  );
}

// The TMDB key is the ripper's (TMDB_API_KEY): shown here because matching uses it too
function TmdbCard() {
  const ripStatus = useAppStore((s) => s.ripStatus);
  const configured = ripStatus?.tmdbConfigured;

  return (
    <Card className="p-4">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
          <Clapperboard className="h-4 w-4" />
        </div>
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 font-semibold">
            {t('TMDB')}{ripStatus === null ? null : configured ? (
              <Badge variant="success">{t('Configured')}</Badge>
            ) : (
              <Badge variant="warning">{t('TMDB_API_KEY not set')}</Badge>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t('Matches an MKV to its torrent across languages: "LA_CITTA_SOMMERSA" and "The.Sunken.City.2019.BluRay" are the same film. Without it only names in the same language match. Discs ripped by Wayfinderr are matched by their download, TMDB or not. The key is the one the ripper uses: set')}{' '}<code className="font-mono">TMDB_API_KEY</code> {' '}{t('(free from themoviedb.org → Settings → API).')}</p>
        </div>
      </div>
    </Card>
  );
}

export default function ClientsPage() {
  const clients = useAppStore((s) => s.clients);
  const loaded = useAppStore((s) => s.clientsLoaded);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<TorrentClient | undefined>(undefined);

  const openAdd = () => {
    setEditing(undefined);
    setDialogOpen(true);
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-6">
      <PageHeader
        title={t('Clients')}
        description={t('Once an MKV is uploaded, the torrent it was ripped from is found (by its download, or by name and TMDB titles) and removed.')}
        actions={
          <Button onClick={openAdd}>
            <Plus />
            {t('Add client')}</Button>
        }
      />

      <TmdbCard />

      {!loaded ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-64" />
        </div>
      ) : clients.length === 0 ? (
        <Card>
          <EmptyState
            icon={Magnet}
            title={t('No download client configured')}
            description={t('Add qBittorrent: after each upload Wayfinderr removes the source torrent, so finished rips don\'t pile up.')}
            action={
              <Button onClick={openAdd}>
                <Plus />
                {t('Add client')}</Button>
            }
          />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {clients.map((client) => (
            <ClientCard
              key={client.id}
              client={client}
              onEdit={() => {
                setEditing(client);
                setDialogOpen(true);
              }}
            />
          ))}
        </div>
      )}

      <SourceTorrentsCard />

      <ClientDialog open={dialogOpen} onOpenChange={setDialogOpen} client={editing} />
    </div>
  );
}
