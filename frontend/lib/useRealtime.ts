import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useAppStore, type RipStatus, type TwinFetch } from './store';
import { checkSession } from './api';
import type { PublishStatus } from './publish';
import { useAuthStore } from './auth';
import { getWsUrl } from './config';
import { isArchivedMkv, ripName } from './rips';
import { t, tr } from '@/lib/i18n';

const RECONNECT_DELAY_MS = 3000;
const SESSION_REVOKED = 4401; // close code sent by the backend

/**
 * Single WebSocket connection for the whole app (mounted once in the app shell).
 * Status events refetch the affected upload or rip; progress events update it in place.
 */
export const useRealtime = () => {
  // The toasts outlive renders: keep the latest router for their actions
  const router = useRouter();
  const routerRef = useRef(router);
  routerRef.current = router;

  useEffect(() => {
    const wsUrl = getWsUrl();
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let statsTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;
    let wasConnected = false;

    // Coalesce bursts of events into one stats/space refresh
    const scheduleStats = (withSpace = false) => {
      if (statsTimer) clearTimeout(statsTimer);
      statsTimer = setTimeout(() => {
        const store = useAppStore.getState();
        store.loadStats().catch(() => undefined);
        if (withSpace) store.loadSpace().catch(() => undefined);
      }, 800);
    };

    const nameOf = (uploadId: string) =>
      useAppStore.getState().uploads.find((u) => u.id === uploadId)?.filename ?? t('File');

    // Toast on a rip's change of status (the same status sent again is not news)
    const onRipUpdated = async (ripId: string, status: RipStatus | 'DELETED') => {
      const store = useAppStore.getState();
      if (status === 'DELETED') {
        store.removeRip(ripId);
        return;
      }
      const previous = store.rips.find((r) => r.id === ripId)?.status;
      await store.refreshRip(ripId);
      if (previous === status) return;

      const rip = useAppStore.getState().rips.find((r) => r.id === ripId);
      const name = rip ? ripName(rip) : t('Disc');
      if (status === 'NEEDS_ATTENTION') {
        toast.warning(t('Rip needs a choice'), {
          description: name,
          duration: 15_000,
          action: { label: t('Choose'), onClick: () => routerRef.current.push('/rips') },
        });
      } else if (status === 'DONE') {
        toast.success(rip && isArchivedMkv(rip) ? t('Archive unpacked') : t('Rip completed'), { description: name });
      } else if (status === 'FAILED') {
        toast.error(t('Rip failed'), { description: rip?.reason ? `${name}: ${rip.reason}` : name });
      }
    };

    const connect = () => {
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        const store = useAppStore.getState();
        store.setConnected(true);
        // After a reconnect, catch up on anything missed
        if (wasConnected) store.loadAll();
        wasConnected = true;
      };

      ws.onmessage = async (event) => {
        const store = useAppStore.getState();
        const message = JSON.parse(event.data) as Record<string, unknown>;
        const uploadId = message.uploadId as string;

        switch (message.type) {
          case 'progress':
            store.applyProgress(uploadId, message.progress as number, Number(message.bytes));
            break;

          case 'upload-detected':
            await store.refreshUpload(uploadId);
            toast.info(t('New file detected'), { description: message.filename as string });
            scheduleStats();
            break;

          case 'upload-queued':
          case 'upload-started':
            await store.refreshUpload(uploadId);
            scheduleStats();
            break;

          case 'upload-completed':
            await store.refreshUpload(uploadId);
            toast.success(t('Upload completed'), { description: nameOf(uploadId) });
            scheduleStats(true);
            break;

          // Ultra-API restart: by hand the button has its own toast, automatic ones get one here
          case 'server-api-restart': {
            await store.loadServers();
            if (!message.auto) break;
            const name = useAppStore.getState().servers.find((s) => s.id === message.serverId)?.name ?? t('Server');
            if (message.running) {
              toast.info(t('{name}: Ultra-API unreachable, restarting it', { name }));
            } else if (message.ok) {
              toast.success(t('{name}: Ultra-API restarted automatically', { name }));
            } else {
              toast.error(t('{name}: automatic Ultra-API restart failed', { name }), { description: tr(message.message as string) });
            }
            break;
          }

          // Moved on a client's machine instead of uploaded (the dialog has its own toast)
          case 'released-locally':
            await store.refreshUpload(uploadId);
            scheduleStats(true);
            break;

          case 'upload-failed': {
            await store.refreshUpload(uploadId);
            const upload = useAppStore.getState().uploads.find((u) => u.id === uploadId);
            toast.error(t('Upload failed'), { description: upload?.error ?? nameOf(uploadId) });
            scheduleStats();
            break;
          }

          case 'torrent-updated':
            await store.refreshUpload(uploadId);
            // byHand: a .torrent given for a torrent removed before, nothing removed now
            if (message.torrentStatus === 'REMOVED' && !message.byHand) {
              toast.success(t('Torrent removed from the client'), { description: nameOf(uploadId) });
            }
            break;

          case 'upload-cancelled':
            await store.refreshUpload(uploadId);
            scheduleStats(true);
            break;

          case 'upload-held':
            await store.refreshUpload(uploadId);
            toast.info(t('Held for a merge'), { description: nameOf(uploadId) });
            scheduleStats();
            break;

          // An episode ready, of a series that waits for the user (issue #236)
          case 'upload-paused':
            await store.refreshUpload(uploadId);
            toast.info(t('Ready: it waits for you'), {
              description: nameOf(uploadId),
              action: { label: t('Open'), onClick: () => routerRef.current.push(`/uploads/${uploadId}`) },
            });
            scheduleStats();
            break;

          case 'upload-skipped':
            await store.refreshUpload(uploadId);
            toast.warning(t('Skipped: no Italian audio or subtitles'), { description: nameOf(uploadId) });
            scheduleStats();
            break;

          // The copy of a twin from another machine (issue #85): its progress in place, the end with a toast
          case 'twin-fetch': {
            const fetch = message as unknown as TwinFetch;
            store.setTwinFetch(fetch);
            if (fetch.status === 'DONE') {
              await store.refreshUpload(uploadId);
              toast.success(t('Twin fetched: it arrives in the watch folder'), { description: nameOf(uploadId) });
            } else if (fetch.status === 'FAILED') {
              toast.error(t('Fetching the twin failed'), { description: fetch.message ? tr(fetch.message) : nameOf(uploadId) });
            }
            break;
          }

          case 'release-output':
            store.setReleaseLog(uploadId, message.log as string);
            break;

          case 'release-updated': {
            await store.refreshUpload(uploadId);
            const open = { label: t('Open'), onClick: () => routerRef.current.push(`/uploads/${uploadId}`) };
            const upload = useAppStore.getState().uploads.find((u) => u.id === uploadId);
            const name = upload?.releaseName ?? nameOf(uploadId);
            // A release linked by hand: no tracker run ended, its own toast says what was found
            if (message.linked) break;
            switch (message.releaseStatus) {
              case 'CONFIRM':
                toast.info(t('Confirm the name for the tracker'), { description: name, duration: 15_000, action: open });
                break;
              case 'NEEDS_INPUT':
                toast.warning(t('The tracker upload needs an answer'), {
                  description: (message.prompt as { text?: string } | null)?.text ?? name,
                  duration: 30_000,
                  action: open,
                });
                break;
              case 'DONE':
                toast.success(t('Uploaded to the tracker'), { description: upload?.releaseMessage ?? name });
                break;
              case 'FAILED':
              case 'UNKNOWN':
                toast.error(message.releaseStatus === 'FAILED' ? t('Tracker upload failed') : t('Tracker upload: outcome unknown'), {
                  description: upload?.releaseMessage ?? name,
                  action: open,
                });
                break;
            }
            break;
          }

          case 'client-updated': {
            await store.loadClients();
            const name = useAppStore.getState().clients.find((c) => c.id === message.clientId)?.name ?? t('Client');
            // Torrents started while paused are paused again without a toast
            if (message.first && message.paused) {
              toast.warning(t('{name}: torrents paused, disk almost full', { name }), { description: tr(message.message as string) });
            } else if (message.first) {
              toast.success(t('{name}: torrents resumed', { name }), { description: tr(message.message as string) });
            }
            break;
          }

          case 'merge-pair-progress':
            store.applyMergeProgress(message.pairId as string, (message.phase as string) ?? null, (message.progress as number) ?? null);
            break;

          case 'merge-pair-updated': {
            const pairId = message.pairId as string;
            await store.refreshMergePair(pairId);
            // How an analysis or a merge ended, only when one has just ended (#200): a point
            // saved by hand, a file deleted or the merged file picked up change the pair, not its outcome
            if (message.ended !== true) break;
            const status = message.status as string;
            const pair = useAppStore.getState().mergePairs.find((p) => p.id === pairId);
            if (status === 'MERGED') toast.success(t('Merged'), { description: pair?.outputPath?.split(/[\\/]/).pop() ?? t('The merged file is uploaded next') });
            else if (status === 'ELIGIBLE' && pair?.mergeReasonCode) toast.error(t('Merge not done'), { description: pair.mergeReasonMessage ?? pair.mergeReasonCode });
            else if (status === 'ELIGIBLE') toast.success(t('Pair can be merged'), { description: t('Dyadrr analysis passed') });
            else if (status === 'REFUSED') toast.warning(t('Pair refused by Dyadrr'), { description: t('See why on the Merge page') });
            else if (status === 'ERROR') toast.error(t('Dyadrr analysis failed'), { description: t('See why on the Merge page') });
            break;
          }

          // An input of a merge: done through the merged file; renamed when paired
          case 'upload-merged':
          case 'upload-renamed':
            await store.refreshUpload(uploadId);
            scheduleStats();
            break;

          // A held file ripped again (issue #184): without its file, then with the new one
          case 'upload-ripped-again':
            await store.refreshUpload(uploadId);
            break;

          // Planned pairs: the list is short, loaded again
          case 'merge-plan-updated':
          case 'merge-plan-removed':
            await store.loadMergePlans();
            if (message.status === 'ERROR') toast.error(t('Planned pair not created'), { description: t('See why on the Merge page') });
            break;

          // A disc and a WEB-DL joined for Dolby Vision 8.1 (issue #272)
          case 'dv-pairs':
            await store.loadDvPairs();
            break;

          // The publishing module: its check started, moved on or ended (issue #205)
          case 'publish-status':
            store.setPublishStatus(message.status as PublishStatus);
            break;
          // The release plan changed: the Plan page reads it again (issue #206)
          case 'publish-plan':
            store.bumpPlan();
            break;
          // The series of the plan changed (issue #236)
          case 'publish-series':
            store.bumpSeries();
            break;

          case 'merge-pair-removed':
            store.removeMergePair(message.pairId as string);
            break;

          case 'rip-progress':
            store.applyRipProgress(
              message.ripId as string,
              message.progress as number,
              (message.status as 'UNPACKING' | 'RIPPING' | 'JOINING' | undefined) ?? 'RIPPING'
            );
            break;

          case 'rip-updated':
            await onRipUpdated(message.ripId as string, message.status as RipStatus | 'DELETED');
            break;
        }
      };

      ws.onclose = (event) => {
        // A socket closed by the cleanup may close after its replacement has
        // opened (React dev mounts effects twice): it must not touch the state
        if (disposed) return;
        useAppStore.getState().setConnected(false);
        // Session revoked or expired: the login screen if it was this page's,
        // otherwise (password just changed here) reconnect with the new cookie
        if (event.code === SESSION_REVOKED) {
          checkSession().then(() => {
            if (!disposed && useAuthStore.getState().status === 'ready') connect();
          });
          return;
        }
        reconnectTimer = setTimeout(connect, RECONNECT_DELAY_MS);
      };
    };

    connect();

    return () => {
      disposed = true;
      useAppStore.getState().setConnected(false);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (statsTimer) clearTimeout(statsTimer);
      ws?.close();
    };
  }, []);
};
