import { toast } from 'sonner';
import { clientsApi, releaseApi, ripsApi, serversApi, uploadsApi } from './api';
import { useAppStore, type RipAgainChoice } from './store';
import { sshSpaceLabel } from './server-status';
import { versionLabel } from './release';
import { errorMessage } from './utils';
import { t, tn } from '@/lib/i18n';

export async function retryUpload(id: string) {
  try {
    await uploadsApi.retryUpload(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(t('Upload queued again'));
  } catch (err) {
    toast.error(t('Retry failed'), { description: errorMessage(err) });
  }
}

export async function stopUpload(id: string) {
  try {
    const { data } = await uploadsApi.cancelUpload(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    if (data.status === 'CANCELLED') toast.success(t('Upload stopped'));
    else if (data.status === 'COMPLETED') toast.info(t('The upload finished before it could be stopped'));
    else toast.info(t('Stopping the upload…'));
  } catch (err) {
    toast.error(t('Stop failed'), { description: errorMessage(err) });
  }
}

export async function deleteUpload(id: string): Promise<boolean> {
  try {
    await uploadsApi.deleteUpload(id);
    useAppStore.getState().removeUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(t('Removed from history'));
    return true;
  } catch (err) {
    toast.error(t('Delete failed'), { description: errorMessage(err) });
    return false;
  }
}

/** A file held for a merge goes to the upload queue as it is */
export async function uploadHeld(id: string) {
  try {
    await uploadsApi.uploadHeld(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    // Released on this machine by default (issue #285): it now waits for its name, as the event says
    const upload = useAppStore.getState().uploads.find((u) => u.id === id);
    if (upload?.status !== 'PAUSED') toast.success(t('Upload queued'));
  } catch (err) {
    toast.error(t('Upload failed'), { description: errorMessage(err) });
  }
}

/** An episode that waits goes to the upload queue; quiet: one of many, only a failure is told */
export async function uploadPaused(id: string, quiet = false) {
  try {
    await uploadsApi.uploadPaused(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    if (!quiet) toast.success(t('Upload queued'));
  } catch (err) {
    toast.error(t('Upload failed'), { description: errorMessage(err) });
  }
}

/** The two versions of a WEB-DL film are sent to Dyadrr again (issue #238) */
export async function joinAgain(id: string) {
  try {
    await uploadsApi.joinAgain(id);
    await useAppStore.getState().refreshUpload(id);
  } catch (err) {
    toast.error(t('Not joined'), { description: errorMessage(err) });
  }
}

/** What to do with a WEB-DL film in Dolby Vision profile 5 (issue #286): its HDR10 version is waited for, or it goes as it is */
export async function answerDv5(id: string, wait: boolean) {
  try {
    await uploadsApi.answerDv5(id, wait);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(wait ? t('It waits for its HDR10 version') : t('It goes on as it is'));
  } catch (err) {
    toast.error(t('Not done'), { description: errorMessage(err) });
  }
}

/** A paused film that is not a WEB-DL (issue #237) goes on as the file of a rip */
export async function notWebDl(id: string) {
  try {
    await uploadsApi.notWebDl(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(t('It goes on as a rip'));
  } catch (err) {
    toast.error(t('Not done'), { description: errorMessage(err) });
  }
}

/** A file not on a server yet is held for a merge, by hand */
export async function holdUpload(id: string) {
  try {
    await uploadsApi.hold(id);
    await useAppStore.getState().refreshUpload(id);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(t('Held for a merge'), { description: t('Pair it on the Merge page, or upload it as it is') });
  } catch (err) {
    toast.error(t('Could not hold the file'), { description: errorMessage(err) });
  }
}

/** The version the release name starts from: null back to its rip, source .torrent or merge plan, "" none */
export async function setUploadVersion(id: string, version: string | null): Promise<boolean> {
  try {
    await uploadsApi.setVersion(id, version);
    await useAppStore.getState().refreshUpload(id);
    toast.success(version === null ? t('Version from its sources') : `Version: ${versionLabel(version)}`);
    return true;
  } catch (err) {
    toast.error(t('Could not set the version'), { description: errorMessage(err) });
    return false;
  }
}

/** A file held for a merge is deleted, file and record */
export async function deleteHeld(id: string): Promise<boolean> {
  try {
    await uploadsApi.deleteHeld(id);
    useAppStore.getState().removeUpload(id);
    // Its pairs still to act on went with it
    useAppStore.getState().loadMergePairs().catch(() => undefined);
    useAppStore.getState().loadStats().catch(() => undefined);
    toast.success(t('File deleted'));
    return true;
  } catch (err) {
    toast.error(t('Delete failed'), { description: errorMessage(err) });
    return false;
  }
}

/** Several uploads removed from the history at once */
export async function deleteUploads(ids: string[]) {
  const results = await Promise.allSettled(ids.map((id) => uploadsApi.deleteUpload(id)));
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') useAppStore.getState().removeUpload(ids[i]);
    else failed.push(errorMessage(r.reason));
  });
  useAppStore.getState().loadStats().catch(() => undefined);
  const removed = ids.length - failed.length;
  if (failed.length === 0) {
    toast.success(removed === 1 ? t('1 upload removed from history') : t('{removed} uploads removed from history', { removed }));
  } else {
    toast.error(t('{count} of {count2} uploads not removed', { count: failed.length, count2: ids.length }), { description: [...new Set(failed)].join(' · ') });
  }
}

/** Hold for merge on a rip: its file is held as it arrives */
export async function setRipHold(id: string, hold: boolean) {
  try {
    await ripsApi.setHold(id, hold);
    await useAppStore.getState().refreshRip(id);
    toast.success(hold ? t('Its file will be held for a merge') : t('Its file will be handled as usual'));
  } catch (err) {
    toast.error(t('Could not change Hold for merge'), { description: errorMessage(err) });
  }
}

/** The film's version for the release name: null not chosen, "" none (its upload follows it) */
export async function setRipVersion(id: string, version: string | null): Promise<boolean> {
  try {
    const { data } = await ripsApi.setVersion(id, version);
    await useAppStore.getState().refreshRip(id);
    if (data.upload) await useAppStore.getState().refreshUpload(data.upload.id);
    toast.success(version === null ? t('Version not chosen') : `Version: ${versionLabel(version)}`);
    return true;
  } catch (err) {
    toast.error(t('Could not set the version'), { description: errorMessage(err) });
    return false;
  }
}

export async function retryRip(id: string) {
  try {
    const { data } = await ripsApi.retryRip(id);
    await useAppStore.getState().refreshRip(id);
    // An archive not unpacked yet is read again; once unpacked, its disc is scanned again
    const again =
      data.status === 'JOINING'
        ? t('The ripped parts are joined again')
        : data.sourceType === 'RAR' && !data.unpackedTo
          ? t('The archive is read and unpacked again')
          : t('The disc is scanned again');
    toast.success(t('Rip queued again'), { description: again });
  } catch (err) {
    toast.error(t('Retry failed'), { description: errorMessage(err) });
  }
}

export async function remuxRip(id: string) {
  try {
    await ripsApi.remuxRip(id);
    await useAppStore.getState().refreshRip(id);
    toast.success(t('Ripping without MakeMKV'), { description: t('The disc is read again with mkvmerge or ffmpeg') });
  } catch (err) {
    toast.error(t('Rip without MakeMKV failed'), { description: errorMessage(err) });
  }
}

/** Rips a done film again; with a choice (issue #189) the dialog shows the error itself (it is thrown) */
export async function ripAgain(id: string, choice?: RipAgainChoice) {
  try {
    const { data } = await ripsApi.ripAgain(id, choice);
    await useAppStore.getState().loadRips();
    toast.success(t('Ripping the film again'), {
      description: data.joinId
        ? t('Every disc is ripped and joined again')
        : choice?.rescan
          ? t('The disc is read again, then you choose the title in Rips')
          : choice && Object.keys(choice).length > 0
            ? t('With your choice and the current settings')
            : t('Same film and title, with the current settings'),
    });
  } catch (err) {
    if (choice) throw err;
    toast.error(t('Rip again failed'), { description: errorMessage(err) });
  }
}

export async function skipRip(id: string) {
  try {
    await ripsApi.skipRip(id);
    await useAppStore.getState().refreshRip(id);
    toast.success(t('Rip skipped'));
  } catch (err) {
    toast.error(t('Skip failed'), { description: errorMessage(err) });
  }
}

export async function removeRip(id: string) {
  try {
    await ripsApi.removeRip(id);
    useAppStore.getState().removeRip(id);
    toast.success(t('Removed from the list'));
  } catch (err) {
    toast.error(t('Remove failed'), { description: errorMessage(err) });
  }
}

/** Several skipped rips removed from the list at once */
export async function removeRips(ids: string[]) {
  const results = await Promise.allSettled(ids.map((id) => ripsApi.removeRip(id)));
  const failed: string[] = [];
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') useAppStore.getState().removeRip(ids[i]);
    else failed.push(errorMessage(r.reason));
  });
  const removed = ids.length - failed.length;
  if (failed.length === 0) {
    toast.success(removed === 1 ? t('1 rip removed from the list') : t('{removed} rips removed from the list', { removed }));
  } else {
    toast.error(t('{count} of {count2} rips not removed', { count: failed.length, count2: ids.length }), { description: [...new Set(failed)].join(' · ') });
  }
}

export async function clearSkippedRips() {
  try {
    const { data } = await ripsApi.clearSkippedRips();
    await useAppStore.getState().loadRips();
    toast.success(data.removed === 1 ? t('1 skipped rip removed') : t('{removed} skipped rips removed', { removed: data.removed }));
  } catch (err) {
    toast.error(t('Remove failed'), { description: errorMessage(err) });
  }
}

export async function testServer(id: string) {
  const server = useAppStore.getState().servers.find((s) => s.id === id);
  const name = server?.name ?? t('Server');
  const isUltra = server?.type !== 'SEEDBOX' && server?.type !== 'SSH';
  const pending = toast.loading(`Testing ${name}…`, {
    description: isUltra ? t('Ultra.cc API and SSH/SFTP login') : t('Free space and SSH/SFTP login'),
  });
  try {
    const { data } = await serversApi.testServer(id);
    const viaSsh = sshSpaceLabel(data.spaceSource);
    if (!isUltra) {
      toast.success(t('{name} is working', { name }), { id: pending, description: `${data.freeSpaceGB} GB free, read ${viaSsh ?? t('over SSH')}` });
    } else if (viaSsh) {
      toast.warning(t('{name} works, but its Ultra-API is unreachable', { name }), {
        id: pending,
        description: t('{freeSpaceGB} GB free, read {viaSsh}: uploads go on. Restart the API from its card.', { freeSpaceGB: data.freeSpaceGB, viaSsh }),
      });
    } else {
      toast.success(t('{name} is working', { name }), { id: pending, description: t('{freeSpaceGB} GB free', { freeSpaceGB: data.freeSpaceGB }) });
    }
  } catch (err) {
    toast.error(t('{name} test failed', { name }), { id: pending, description: errorMessage(err) });
  } finally {
    useAppStore.getState().loadServers().catch(() => undefined);
  }
}

/** Runs Ultra's Ultra-API script on the server ("Restart"), then checks the API again */
export async function restartServerApi(id: string) {
  const name = useAppStore.getState().servers.find((s) => s.id === id)?.name ?? t('Server');
  const pending = toast.loading(t('Restarting the Ultra-API on {name}…', { name }), {
    description: t('Can take a couple of minutes'),
  });
  try {
    const { data } = await serversApi.restartApi(id);
    toast.success(t('{name}: Ultra-API restarted', { name }), { id: pending, description: t('{freeSpaceGB} GB free', { freeSpaceGB: data.freeSpaceGB }) });
  } catch (err) {
    toast.error(t('{name}: Ultra-API restart failed', { name }), { id: pending, description: errorMessage(err) });
  } finally {
    useAppStore.getState().loadServers().catch(() => undefined);
  }
}

export async function setAutoRestartApi(id: string, autoRestartApi: boolean) {
  try {
    await serversApi.updateServer(id, { autoRestartApi });
    await useAppStore.getState().loadServers();
  } catch (err) {
    toast.error(t('Could not change the automatic restart'), { description: errorMessage(err) });
  }
}

export async function refreshServerSpace(id: string) {
  try {
    await serversApi.refreshSpace(id);
    await useAppStore.getState().loadSpace();
  } catch (err) {
    toast.error(t('Could not refresh space'), { description: errorMessage(err) });
  }
}

export async function deleteServer(id: string): Promise<boolean> {
  try {
    await serversApi.deleteServer(id);
    await useAppStore.getState().loadServers();
    toast.success(t('Server removed'));
    return true;
  } catch (err) {
    toast.error(t('Delete failed'), { description: errorMessage(err) });
    return false;
  }
}

export async function testClient(id: string) {
  const name = useAppStore.getState().clients.find((c) => c.id === id)?.name ?? t('Client');
  const pending = toast.loading(`Testing ${name}…`, { description: t('qBittorrent WebUI login') });
  try {
    const { data } = await clientsApi.testClient(id);
    toast.success(t('{name} is working', { name }), {
      id: pending,
      description: `qBittorrent ${data.version} · ${data.completedTorrents} finished torrents in scope${
        data.localRelease ? t(' · local release OK') : ''
      }${data.ssh ? t(' · twin fetch: SSH and folder OK') : ''}`,
    });
  } catch (err) {
    toast.error(t('{name} test failed', { name }), { id: pending, description: errorMessage(err) });
  }
}

export async function deleteClient(id: string): Promise<boolean> {
  try {
    await clientsApi.deleteClient(id);
    await useAppStore.getState().loadClients();
    toast.success(t('Client removed'));
    return true;
  } catch (err) {
    toast.error(t('Delete failed'), { description: errorMessage(err) });
    return false;
  }
}

export async function checkTorrent(id: string) {
  const pending = toast.loading(t('Looking for the torrent…'));
  try {
    await uploadsApi.checkTorrent(id);
    await useAppStore.getState().refreshUpload(id);
    toast.dismiss(pending);
  } catch (err) {
    toast.error(t('Torrent check failed'), { id: pending, description: errorMessage(err) });
  }
}

export async function removeTorrent(id: string) {
  try {
    await uploadsApi.removeTorrent(id);
    await useAppStore.getState().refreshUpload(id);
    toast.success(t('Torrent removed from the client'));
  } catch (err) {
    toast.error(t('Could not remove the torrent'), { description: errorMessage(err) });
  }
}

/** The source .torrent of a torrent removed before its tracker was kept */
export async function addTorrentFile(id: string, file: File) {
  try {
    const { data } = await uploadsApi.addTorrentFile(id, file);
    await useAppStore.getState().refreshUpload(id);
    toast.success(t('Source torrent added'), { description: [data.torrentName, data.torrentTracker].filter(Boolean).join(' · ') || undefined });
  } catch (err) {
    toast.error(t('{name} not added', { name: file.name }), { description: errorMessage(err) });
  }
}

/** Several source .torrents at once: each goes to the removed source torrents with its info hash */
export async function importTorrentFiles(files: File[]) {
  const pending = toast.loading(tn(files.length, 'Reading {n} .torrent file…', 'Reading {n} .torrent files…'));
  const updated = new Set<string>();
  const failed: string[] = [];
  for (const file of files) {
    try {
      const { data } = await uploadsApi.importTorrentFile(file);
      data.uploadIds.forEach((id) => updated.add(id));
    } catch (err) {
      failed.push(`${file.name}: ${errorMessage(err)}`);
    }
  }
  await Promise.all([...updated].map((id) => useAppStore.getState().refreshUpload(id)));
  const summary = tn(updated.size, 'Source tracker added to {n} upload', 'Source tracker added to {n} uploads');
  if (failed.length === 0) {
    toast.success(summary, { id: pending });
  } else {
    // The files that matched no removed source torrent, or are no .torrent
    const shown = failed.slice(0, 5).join(' · ') + (failed.length > 5 ? t(' · and {value} more', { value: failed.length - 5 }) : '');
    toast.warning(t('{summary}, {count} not used', { summary, count: failed.length }), { id: pending, description: shown, duration: 20_000 });
  }
}

// Release: the tracker command on the renamed file (see the rename dialog for the rename)
export async function runRelease(id: string) {
  try {
    const { data } = await releaseApi.run(id);
    await useAppStore.getState().refreshUpload(id);
    // Its .torrent already made: the message says it does not wait for the queue
    toast.success(t('Tracker upload queued'), { description: data.releaseMessage ?? undefined });
  } catch (err) {
    toast.error(t('Tracker upload failed to start'), { description: errorMessage(err) });
  }
}

export async function stopRelease(id: string) {
  try {
    await releaseApi.stop(id);
    await useAppStore.getState().refreshUpload(id);
    toast.info(t('Stopping the tracker upload…'));
  } catch (err) {
    toast.error(t('Stop failed'), { description: errorMessage(err) });
  }
}

export async function answerRelease(id: string, text: string): Promise<boolean> {
  try {
    await releaseApi.answer(id, text);
    await useAppStore.getState().refreshUpload(id);
    return true;
  } catch (err) {
    toast.error(t('Answer not sent'), { description: errorMessage(err) });
    return false;
  }
}

export async function dismissRelease(id: string) {
  try {
    await releaseApi.dismiss(id);
    await useAppStore.getState().refreshUpload(id);
  } catch (err) {
    toast.error(t('Failed'), { description: errorMessage(err) });
  }
}

export async function linkRelease(id: string) {
  const pending = toast.loading(t('Looking for the file and its .torrent on the server…'));
  try {
    const { data } = await releaseApi.link(id);
    toast.success(t('Release linked'), { id: pending, description: data.releaseMessage ?? undefined });
  } catch (err) {
    toast.error(t('Link failed'), { id: pending, description: errorMessage(err) });
  } finally {
    await useAppStore.getState().refreshUpload(id);
  }
}

/** Looks again for the torrent of a local release in its client (issue #285) */
export async function checkReleaseSeeding(id: string) {
  try {
    const { data } = await releaseApi.seeding(id);
    if (data.releaseSeeding === 'OK') toast.success(t('It is seeding'));
  } catch (err) {
    toast.error(t('Could not look for the torrent'), { description: errorMessage(err) });
  } finally {
    await useAppStore.getState().refreshUpload(id);
  }
}

export async function addReleaseTorrent(id: string, file: File) {
  try {
    const { data } = await releaseApi.addTorrent(id, file);
    toast.success(t('.torrent added'), { description: data.releaseTorrentName ?? file.name });
  } catch (err) {
    toast.error(t('Could not add the .torrent'), { description: errorMessage(err) });
  } finally {
    await useAppStore.getState().refreshUpload(id);
  }
}
