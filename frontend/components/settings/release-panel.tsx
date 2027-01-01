'use client';

// The release on this machine (issue #285): where the films go once ready, and ITTUP in its
// container. Its keys are only in its own volume: they never come back here, only whether they are set.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FileUp, Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Label, Select } from '@/components/ui/input';
import { SettingsSection } from '@/components/settings/section';
import { systemApi, type ReleaseSettings } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t, tk, tr } from '@/lib/i18n';

const KEYS = [
  { key: 'ITT_APIKEY', label: tk('API key of the tracker'), hint: tk('From your profile on the tracker') },
  { key: 'ITT_PID', label: tk('PID of the tracker'), hint: tk('The one in the announce address of your torrents') },
  { key: 'TMDB_APIKEY', label: tk('TMDB API key (v3)'), hint: tk('ITTUP looks for the film with it') },
  { key: 'TVDB_APIKEY', label: tk('TheTVDB API key (v4)'), hint: tk('ITTUP signs in there for every upload, the films too: without it, it stops') },
];
const IMAGE_HOSTS = [
  { key: 'PTSCREENS_KEY', label: 'PTScreens' },
  { key: 'LENSDUMP_KEY', label: 'Lensdump' },
  { key: 'FREE_IMAGE_KEY', label: 'Freeimage' },
  { key: 'IMGBB_KEY', label: 'ImgBB' },
  { key: 'ONLYIMAGE_KEY', label: 'OnlyImage' },
  { key: 'PASSIMA_KEY', label: 'PassTheImage' },
  { key: 'IMARIDE_KEY', label: 'ImaRide' },
];

const ErrorBox = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
    {children}
  </p>
);

const Notice = ({ children }: { children: React.ReactNode }) => (
  <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
    <span>{children}</span>
  </div>
);

export function ReleasePanel() {
  const [view, setView] = useState<ReleaseSettings | null>(null);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const show = (data: ReleaseSettings) => {
    setView(data);
    setValues({});
    setError(null);
    useAppStore.setState({ releaseSettings: data });
  };

  useEffect(() => {
    let cancelled = false;
    systemApi
      .getRelease()
      .then(({ data }) => !cancelled && show(data))
      .catch((err) => !cancelled && setError(errorMessage(err, t('Failed to read the settings'))));
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async (work: () => Promise<{ data: ReleaseSettings }>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      show((await work()).data);
      toast.success(done);
    } catch (err) {
      setError(errorMessage(err, t('Failed to save the settings')));
    } finally {
      setBusy(false);
    }
  };

  if (!view) {
    return (
      <SettingsSection title={t('Local release')}>
        {error ? (
          <ErrorBox>{error}</ErrorBox>
        ) : (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </SettingsSection>
    );
  }

  const { ittup, clients, destination } = view;
  const set = (key: string, value: string | boolean) => setValues((prev) => ({ ...prev, [key]: value }));
  const text = (key: string) => String(values[key] ?? ittup.options[key] ?? '');
  const flag = (key: string) => (values[key] ?? ittup.options[key]) === true;
  const disabled = busy || !ittup.available;
  const dirty = Object.values(values).some((v) => v !== '');

  const secret = ({ key, label, hint }: { key: string; label: string; hint?: string }) => (
    <div key={key} className="space-y-1.5">
      <Label htmlFor={`ittup-${key}`}>{t(label)}</Label>
      <Input
        id={`ittup-${key}`}
        type="password"
        autoComplete="new-password"
        className="font-mono"
        value={String(values[key] ?? '')}
        onChange={(e) => set(key, e.target.value)}
        placeholder={ittup.options[key] ? t('Unchanged') : key === 'TMDB_APIKEY' && ittup.sharedTmdb ? t('The one of Wayfinderr') : t('Not set')}
        aria-invalid={ittup.missing.includes(key)}
        disabled={disabled}
      />
      {hint && <p className="text-xs text-muted-foreground">{t(hint)}</p>}
    </div>
  );

  return (
    <div className="space-y-4">
      <SettingsSection
        title={t('Where the films go')}
        description={t('A ripped or merged film, once ready. The WEB-DL films and the series have a choice of their own, in their tabs; each file can still go the other way from its page.')}
      >
        {clients.length === 0 && (
          <Notice>
            {t('No download client releases on this machine yet: turn Local release on for one in')}{' '}
            <Link href="/clients" className="underline">
              {t('Clients')}
            </Link>
            .
          </Notice>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="release-destination">{t('When a film is ready')}</Label>
          <Select
            id="release-destination"
            value={destination}
            disabled={busy || (clients.length === 0 && destination === 'server')}
            onChange={(e) => save(() => systemApi.setRelease({ destination: e.target.value as ReleaseSettings['destination'] }), t('Settings saved'))}
          >
            <option value="server">{t('Upload it to a server')}</option>
            <option value="local">{t('Release it on this machine')}</option>
          </Select>
          <p className="text-xs text-muted-foreground">
            {destination === 'local'
              ? t('It waits for its name to be confirmed, then it is moved into the seeding folder and uploaded to the tracker from here.')
              : t('To the server with the most free space.')}
          </p>
        </div>
      </SettingsSection>

      <SettingsSection
        title="ITTUP"
        description={t('The program that uploads to the tracker and adds the torrent to qBittorrent, in its own container. Its keys stay in its own volume: they are not in the folder of everything, nor in the logs.')}
        footer={
          <>
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = ''; // the same file can be picked again
                if (!file) return;
                const config = await file.text();
                save(() => systemApi.importIttup(config), t('Configuration imported'));
              }}
            />
            <Button variant="ghost" className="mr-auto" disabled={disabled} onClick={() => fileInput.current?.click()}>
              <FileUp />
              {t('Import ittup.json…')}
            </Button>
            <Button variant="ghost" onClick={() => setValues({})} disabled={busy || !dirty}>
              {t('Undo the changes')}
            </Button>
            <Button disabled={disabled || !dirty} onClick={() => save(() => systemApi.setRelease({ ittup: values }), t('Settings saved'))}>
              {busy && <Loader2 className="animate-spin" />}
              {t('Save')}
            </Button>
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {ittup.alive ? <Badge variant="success">{t('Running')}</Badge> : <Badge variant="warning">{t('Not running')}</Badge>}
          {ittup.version && <span className="text-muted-foreground">ITTUP {ittup.version}</span>}
        </div>
        {!ittup.available ? (
          <Notice>{t('It needs one folder for everything (DATA_DIR) and the volume of ITTUP in the compose: see the installation page of the documentation.')}</Notice>
        ) : (
          !ittup.alive && (
            <Notice>
              {t('Start its container:')} <code className="font-mono text-xs">docker compose --profile ittup up -d</code>
            </Notice>
          )
        )}
        {error && <ErrorBox>{error}</ErrorBox>}
        {ittup.error && <ErrorBox>{tr(ittup.error)}</ErrorBox>}

        <div className="grid gap-4 sm:grid-cols-2">{KEYS.map(secret)}</div>

        <div className="space-y-2">
          <p className="text-sm font-medium">{t('Image hosts')}</p>
          <p className={ittup.missing.includes('IMAGE_HOST') ? 'text-xs text-warning' : 'text-xs text-muted-foreground'}>
            {t('Where the screenshots go: the key of at least one. With more, ITTUP goes on to the next when one fails.')}
          </p>
          <div className="grid gap-4 sm:grid-cols-2">{IMAGE_HOSTS.map(secret)}</div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ittup-NUMBER_OF_SCREENSHOTS">{t('Screenshots')}</Label>
            <Input
              id="ittup-NUMBER_OF_SCREENSHOTS"
              type="number"
              min="2"
              max="10"
              value={text('NUMBER_OF_SCREENSHOTS')}
              onChange={(e) => set('NUMBER_OF_SCREENSHOTS', e.target.value)}
              disabled={disabled}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ittup-ANON">{t('Upload as')}</Label>
            <Select id="ittup-ANON" value={String(flag('ANON'))} onChange={(e) => set('ANON', e.target.value === 'true')} disabled={disabled}>
              <option value="false">{t('My user')}</option>
              <option value="true">{t('Anonymous')}</option>
            </Select>
          </div>
          {[
            { key: 'CATEGORY_MOVIE', label: tk('Category of the films in qBittorrent') },
            { key: 'CATEGORY_TV', label: tk('Category of the series in qBittorrent') },
            { key: 'TAG', label: tk('Tag in qBittorrent') },
          ].map(({ key, label }) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`ittup-${key}`}>{t(label)}</Label>
              <Input id={`ittup-${key}`} value={text(key)} onChange={(e) => set(key, e.target.value)} disabled={disabled} />
            </div>
          ))}
        </div>
      </SettingsSection>
    </div>
  );
}
