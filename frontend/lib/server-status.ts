import type { Server, SpaceSource } from './store';
import { t } from '@/lib/i18n';

/**
 * A server's state from /api/space: online (space from its storage API), online via
 * SSH (API unreachable, space read over SSH: still takes uploads), or unreachable.
 */
export type ServerState = 'checking' | 'online' | 'ssh' | 'unreachable';

export const serverState = (server: Pick<Server, 'reachable' | 'apiReachable'>): ServerState =>
  server.reachable === undefined
    ? 'checking'
    : !server.reachable
      ? 'unreachable'
      : server.apiReachable === false
        ? 'ssh'
        : 'online';

export const SERVER_STATES: Record<ServerState, { label: string; dot: string }> = {
  checking: { label: t('Checking'), dot: 'bg-muted-foreground/40' },
  online: { label: t('Online'), dot: 'bg-success shadow-[0_0_6px_hsl(var(--success))]' },
  ssh: { label: t('Online via SSH'), dot: 'bg-warning' },
  unreachable: { label: t('Unreachable'), dot: 'bg-destructive' },
};

/** How the space was read over SSH (null: from the API, or not read) */
export const sshSpaceLabel = (source: SpaceSource | null | undefined) =>
  source === 'quota' ? t('over SSH (quota)') : source === 'disk' ? t('over SSH (disk)') : null;
