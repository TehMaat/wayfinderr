'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { SshHostKey } from '@/components/ssh-host-key';
import { clientsApi } from '@/lib/api';
import { useAppStore, type TorrentClient } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

const emptyForm = (client?: TorrentClient) => ({
  name: client?.name ?? '',
  url: client?.url ?? '',
  username: client?.username ?? '',
  password: '',
  apiKey: '',
  category: client?.category ?? '',
  enabled: client?.enabled ?? true,
  autoRemove: client?.autoRemove ?? true,
  deleteFiles: client?.deleteFiles ?? false,
  minFreeGB: client?.minFreeGB != null ? String(client.minFreeGB) : '',
  localRelease: client?.localRelease ?? false,
  localVia: client?.localRelease ? client.localVia : 'ITTUP',
  sshHost: client?.sshHost ?? '',
  sshPort: String(client?.sshPort ?? 22),
  sshUsername: client?.sshUsername ?? '',
  sshPassword: '',
  hostWatchDir: client?.hostWatchDir ?? '',
  hostSeriesDir: client?.hostSeriesDir ?? '',
  releaseDir: client?.releaseDir ?? '',
  releaseTag: client?.releaseTag ?? '',
  trackerCommand: client?.trackerCommand ?? '',
  packCommand: client?.packCommand ?? '',
  searchOnly: client?.searchOnly ?? false,
  qbitDir: client?.qbitDir ?? '',
  sshDir: client?.sshDir ?? '',
});

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function ClientDialog({
  open,
  onOpenChange,
  client,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client?: TorrentClient;
}) {
  const isEdit = Boolean(client);
  const [form, setForm] = useState(emptyForm(client));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForm(emptyForm(client));
      setError(null);
    }
  }, [open, client]);

  const update = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  // Booleans are edited with selects: "true" / "false"
  const updateFlag = (e: React.ChangeEvent<HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value === 'true' }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    // Blank = no disk space check
    const data = {
      ...form,
      minFreeGB: form.minFreeGB.trim() === '' ? null : Number(form.minFreeGB),
      sshPort: form.sshPort.trim() === '' ? 22 : Number(form.sshPort),
    };
    try {
      if (client) {
        await clientsApi.updateClient(client.id, data);
      } else {
        await clientsApi.createClient(data);
      }
      await useAppStore.getState().loadClients();
      useAppStore.getState().loadReleaseSettings();
      toast.success(isEdit ? t('Client updated') : t('Client added'), { description: form.name });
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err, t('Failed to save client')));
    } finally {
      setSaving(false);
    }
  };

  // The SSH login of the client's machine: required for local release, optional to fetch twins (#85)
  const sshFields = (required: boolean) => (
    <>
      <div className="grid gap-3 sm:grid-cols-[1fr_6rem]">
        <Field label={t('SSH host')} hint={t('The machine qBittorrent runs on; from Docker, its address on the Docker network')}>
          <Input name="sshHost" value={form.sshHost} onChange={update} placeholder="172.19.19.1" required={required} />
        </Field>
        <Field label={t('SSH port')}>
          <Input name="sshPort" type="number" min="1" max="65535" value={form.sshPort} onChange={update} />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('SSH username')}>
          <Input name="sshUsername" value={form.sshUsername} onChange={update} autoComplete="off" required={required} />
        </Field>
        <Field label={t('SSH password')} hint={t('Blank: the key in SSH_PRIVATE_KEY_PATH')}>
          <Input
            name="sshPassword"
            type="password"
            value={form.sshPassword}
            onChange={update}
            autoComplete="new-password"
            placeholder={isEdit && client?.hasSshPassword ? t('Unchanged') : ''}
          />
        </Field>
      </div>
      {client && (
        <SshHostKey
          hostKey={client.sshHostKey}
          moved={
            form.sshHost.trim() !== (client.sshHost ?? '') ||
            (form.sshPort.trim() === '' ? 22 : Number(form.sshPort)) !== client.sshPort
          }
          onForget={async () => {
            await clientsApi.forgetHostKey(client.id);
          }}
        />
      )}
    </>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{isEdit ? `Edit ${client?.name}` : t('Add qBittorrent client')}</DialogTitle>
          <DialogDescription>
            {form.searchOnly
              ? t('A client of another machine: only searched for the twin of a held file, and its twin fetched from there.')
              : t('After an upload, the torrent the MKV was ripped from is found here and removed.')}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={submit} className="space-y-5">
          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          <Field label={t('Name')}>
            <Input name="name" value={form.name} onChange={update} placeholder="qBittorrent" required autoFocus />
          </Field>

          <Field
            label={t('Role')}
            hint={
              form.searchOnly
                ? t('Another machine: only searched for the twin of a held file, never changed (no cleanup, no pause, no local release). With an SSH login its twin can be fetched into the watch folder')
                : t('The torrents ripped by this Wayfinderr: cleanup after the upload, pause for low disk space, local release')
            }
          >
            <Select name="searchOnly" value={String(form.searchOnly)} onChange={updateFlag}>
              <option value="false">{t('This machine')}</option>
              <option value="true">{t('Another machine: search only')}</option>
            </Select>
          </Field>

          <div className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('WebUI')}</p>
            <Field
              label="URL"
              hint={t('From Docker use http://host.docker.internal:8080 to reach qBittorrent on this PC')}
            >
              <Input
                name="url"
                type="url"
                value={form.url}
                onChange={update}
                placeholder="http://localhost:8080"
                required
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t('Username')} hint={t('Blank if the WebUI skips login for this host')}>
                <Input name="username" value={form.username} onChange={update} autoComplete="off" />
              </Field>
              <Field label={t('Password')}>
                <Input
                  name="password"
                  type="password"
                  value={form.password}
                  onChange={update}
                  autoComplete="new-password"
                  placeholder={isEdit && client?.hasPassword ? t('Unchanged') : ''}
                />
              </Field>
            </div>
            <Field label={t('API key')} hint={t('qBittorrent 5.2+: replaces username and password')}>
              <Input
                name="apiKey"
                type="password"
                value={form.apiKey}
                onChange={update}
                autoComplete="new-password"
                placeholder={isEdit && client?.hasApiKey ? t('Unchanged') : t('Optional')}
              />
            </Field>
          </div>

          <div className="space-y-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {form.searchOnly ? t('Twin search') : t('Cleanup')}
            </p>
            <Field
              label={t('Category')}
              hint={
                form.searchOnly
                  ? t('Only torrents in this category are searched. Blank = all')
                  : t('Only torrents in this category are considered. Blank = all finished torrents')
              }
            >
              <Input name="category" value={form.category} onChange={update} placeholder={form.searchOnly ? '' : 'rip'} />
            </Field>
            {!form.searchOnly && (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('When matched')}>
                  <Select name="autoRemove" value={String(form.autoRemove)} onChange={updateFlag}>
                    <option value="true">{t('Remove automatically if 100% certain')}</option>
                    <option value="false">{t('Only suggest, I remove it')}</option>
                  </Select>
                </Field>
                <Field label={t('Downloaded files')}>
                  <Select name="deleteFiles" value={String(form.deleteFiles)} onChange={updateFlag}>
                    <option value="false">{t('Keep (remove the torrent only)')}</option>
                    <option value="true">{t('Delete with the torrent')}</option>
                  </Select>
                </Field>
              </div>
            )}
          </div>

          {form.searchOnly ? (
            <div className="space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Fetch the twin')}</p>
              <p className="text-[11px] text-muted-foreground">
                {t('Over SSH the twin is copied from that machine into the watch folder, to merge it here; the file there is only read. Blank: twins are found, not fetched')}
              </p>
              {sshFields(false)}
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={t('Downloads folder in qBittorrent')}
                  hint={t('As qBittorrent sees it, if it runs in a container (e.g. /downloads). Blank: the same paths over SSH')}
                >
                  <Input name="qbitDir" value={form.qbitDir} onChange={update} placeholder="/downloads" />
                </Field>
                <Field label={t('The same folder over SSH')}>
                  <Input name="sshDir" value={form.sshDir} onChange={update} placeholder="/srv/torrents" required={form.qbitDir.trim() !== ''} />
                </Field>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Disk space')}</p>
                <Field
                  label={t('Pause all torrents below (GB free)')}
                  hint={t('When a disk of this machine (watch folder, downloads, database) has less free space, every torrent is paused; they resume with 10% more free (at least 1 GB). Blank = off')}
                >
                  <Input
                    name="minFreeGB"
                    type="number"
                    inputMode="decimal"
                    min="0.1"
                    step="any"
                    value={form.minFreeGB}
                    onChange={update}
                    placeholder={t('Off')}
                  />
                </Field>
              </div>

              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('Local release')}</p>
                <Field
                  label={t('Release on this client\'s machine')}
                  hint={t('Adds Release locally to files not uploaded yet: the file is moved into the seeding folder, then uploaded to the tracker and seeded from this client')}
                >
                  <Select name="localRelease" value={String(form.localRelease)} onChange={updateFlag}>
                    <option value="false">{t('Off')}</option>
                    <option value="true">{t('On')}</option>
                  </Select>
                </Field>
                {form.localRelease && (
                  <Field
                    label={t('How')}
                    hint={
                      form.localVia === 'ITTUP'
                        ? t('Its keys are in Settings, Local release. qBittorrent must see the folder of everything at the same path, and have a username and a password (or no login): an API key is not enough for ITTUP')
                        : t('The file is moved and the tracker command run over SSH on the machine qBittorrent runs on')
                    }
                  >
                    <Select name="localVia" value={form.localVia} onChange={update}>
                      <option value="ITTUP">{t('ITTUP in its container (no SSH)')}</option>
                      <option value="SSH">{t('A command over SSH')}</option>
                    </Select>
                  </Field>
                )}
                {form.localRelease && form.localVia === 'ITTUP' && (
                  <Field label={t('Release tag')} hint={t('-TAG at the end')}>
                    <Input name="releaseTag" value={form.releaseTag} onChange={update} placeholder={t('None')} />
                  </Field>
                )}
                {form.localRelease && form.localVia === 'SSH' && (
                  <>
                    {sshFields(true)}
                    <Field
                      label={t('Watch folder on that machine')}
                      hint={t('The folder Wayfinderr watches (Settings, Folders), as that machine sees it. It must be on the same disk as the release folder')}
                    >
                      <Input name="hostWatchDir" value={form.hostWatchDir} onChange={update} placeholder="/mnt/data/extracted-mkv" required />
                    </Field>
                    <Field
                      label={t('WEB-DL folder on that machine')}
                      hint={t('The WEB-DL folder (Settings, Folders), as that machine sees it, on the same disk as the release folder. Only to release episodes and WEB-DL films locally; blank: next to the watch folder, as it is here')}
                    >
                      <Input name="hostSeriesDir" value={form.hostSeriesDir} onChange={update} placeholder="/mnt/data/series" />
                    </Field>
                    <Field label={t('Release folder')} hint={t('Where the release folders go, seen by qBittorrent too. Relative to the SSH home, or absolute')}>
                      <Input name="releaseDir" value={form.releaseDir} onChange={update} placeholder="/mnt/data/downloads/releases" required />
                    </Field>
                    <div className="grid gap-3 sm:grid-cols-[8rem_1fr]">
                      <Field label={t('Release tag')} hint={t('-TAG at the end')}>
                        <Input name="releaseTag" value={form.releaseTag} onChange={update} placeholder={t('None')} />
                      </Field>
                      <Field label={t('Tracker command')} hint={t('{path} {folder} {name} are replaced. Blank: move only')}>
                        <Input name="trackerCommand" value={form.trackerCommand} onChange={update} placeholder={t('uploader -u {path}')} className="font-mono" />
                      </Field>
                    </div>
                    <Field
                      label={t('Tracker command for the season packs')}
                      hint={t('The same for a pack: {path} is the folder with its episodes. Unit3Dup wants -f for a folder. Blank = rename only')}
                    >
                      <Input name="packCommand" value={form.packCommand} onChange={update} placeholder={t('uploader -f {path}')} className="font-mono" />
                    </Field>
                  </>
                )}
              </div>
            </>
          )}

          <div className="space-y-3">
            <Field label={t('Status')}>
              <Select name="enabled" value={String(form.enabled)} onChange={updateFlag}>
                <option value="true">{t('Enabled')}</option>
                <option value="false">{t('Disabled')}</option>
              </Select>
            </Field>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              {t('Cancel')}</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {isEdit ? t('Save changes') : t('Add client')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
