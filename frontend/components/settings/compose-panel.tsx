'use client';

// The variables set only in the compose (issue #224), read only: the value in use and where it comes from.
import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { SettingsSection } from '@/components/settings/section';
import { systemApi, type ComposeSetting } from '@/lib/api';
import { errorMessage } from '@/lib/utils';
import { t, tk } from '@/lib/i18n';

const GROUPS: { key: ComposeSetting['group']; label: string }[] = [
  { key: 'modules', label: tk('Modules') },
  { key: 'folders', label: tk('Folders, inside the container') },
  { key: 'uploads', label: tk('Uploads') },
  { key: 'rips', label: tk('Rips') },
  { key: 'tmdb', label: tk('TMDB') },
  { key: 'logs', label: tk('Log history') },
  { key: 'other', label: tk('Backend and programs') },
];

/** What each variable is for. */
const HINTS: Record<string, string> = {
  RIP_ENABLED: tk('Automatic rips of the discs in the downloads'),
  MERGE_ENABLED: tk('Merge of two rips with Dyadrr'),
  PUBLISH_ENABLED: tk('Publishing: Missing and Plan'),
  DATA_DIR: tk('One folder mounted for everything: the others are chosen in the Folders tab'),
  WATCH_DIR: tk('Watch folder: the new .mkv files'),
  WATCH_USE_POLLING: tk('Reads the folder over and over, for network shares and Docker Desktop'),
  SERIES_WATCH_DIR: tk('Folder of the WEB-DL episodes'),
  RIP_SOURCE_DIR: tk('Downloads folder'),
  RIP_WORK_DIR: tk('Work folder of the rips'),
  LOCAL_RELEASE_DIR: tk('Folder of the films released locally'),
  DATABASE_URL: tk('Database'),
  MAX_CONCURRENT_UPLOADS: tk('Uploads at the same time'),
  DELETE_AFTER_UPLOAD: tk('Deletes the local file once uploaded'),
  SSH_PRIVATE_KEY_PATH: tk('SSH key for servers and clients without a password'),
  RIP_EXISTING: tk('Also rips the downloads already there at the first start'),
  RIP_QUIET_MINUTES: tk('Minutes without changes before a download counts as complete'),
  RIP_MIN_LENGTH: tk('Shortest film, in seconds'),
  RIP_LANGUAGE: tk('Language always kept'),
  TMDB_API_KEY: tk('TMDB key'),
  TMDB_LANGUAGE: tk('Language of the titles'),
  TMDB_API_URL: tk('Address of TMDB'),
  LOG_LEVEL: tk('Level of the log'),
  LOG_RETENTION_DAYS: tk('Days of history kept (0: forever)'),
  LOG_MAX_SIZE_MB: tk('Most space of the history, in MB (0: no limit)'),
  LOG_DIR: tk('Folder of the history'),
  PORT: tk('Port of the backend, inside the container'),
  WAYFINDERR_SETUP_CODE: tk('Code to create the first administrator'),
  UNRAR_PATH: tk('unrar program'),
  MKVMERGE_PATH: tk('mkvmerge program'),
  SEVENZIP_PATH: tk('7-Zip program'),
  FFMPEG_PATH: tk('ffmpeg program'),
  FFPROBE_PATH: tk('ffprobe program'),
};

function valueText({ value, isSet }: ComposeSetting): string {
  if (isSet !== undefined) return isSet ? t('Set (never shown)') : t('Not set');
  if (value === 'true') return t('On');
  if (value === 'false') return t('Off');
  return value || '—';
}

function Row({ setting }: { setting: ComposeSetting }) {
  const hint = HINTS[setting.key];
  // Paths and numbers as they are written; words in the font of the page
  const plain = setting.isSet !== undefined || setting.value === 'true' || setting.value === 'false';
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_7.5rem]">
      <div className="col-span-2 min-w-0 sm:col-span-1">
        <code className="font-mono text-[13px] wrap-anywhere">{setting.key}</code>
        {hint && <p className="text-xs text-muted-foreground">{t(hint)}</p>}
      </div>
      <span className={plain ? 'text-sm' : 'font-mono text-[13px] wrap-anywhere'}>{valueText(setting)}</span>
      <span className="justify-self-end">
        {setting.source === 'compose' ? <Badge variant="info">{t('From the compose')}</Badge> : <Badge variant="secondary">{t('Default')}</Badge>}
      </span>
      {setting.ignored !== undefined && (
        <p className="flex items-start gap-1.5 col-span-full text-xs text-warning">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
          <span>{t('The compose says “{value}”, which is not understood.', { value: setting.ignored })}</span>
        </p>
      )}
    </li>
  );
}

export function ComposePanel() {
  const [settings, setSettings] = useState<ComposeSetting[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    systemApi
      .getCompose()
      .then(({ data }) => !cancelled && setSettings(data))
      .catch((err) => !cancelled && setError(errorMessage(err, t('Failed to read the variables of the compose'))));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <SettingsSection
      title={t('Variables of the compose')}
      description={t('The ones set only in .env or in the compose, with the value in use. Read only: change them there, then recreate the backend. The others are in their own tab, or in Access.')}
    >
      {error ? (
        <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
      ) : settings === null ? (
        <div className="flex justify-center py-6">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : (
        GROUPS.map(({ key, label }) => (
          <section key={key} aria-label={t(label)}>
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t(label)}</h3>
            <ul className="divide-y">
              {settings.filter((s) => s.group === key).map((s) => (
                <Row key={s.key} setting={s} />
              ))}
            </ul>
          </section>
        ))
      )}
    </SettingsSection>
  );
}
