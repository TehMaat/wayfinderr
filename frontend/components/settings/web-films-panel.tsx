'use client';

// The settings of the films that arrive as a WEB-DL (issue #237): how their files are named, the
// release name and what happens once one is ready.
import { useEffect, useState } from 'react';
import { Input, Label } from '@/components/ui/input';
import { SettingsSection } from '@/components/settings/section';
import { Fields, SaveButtons, usePublishSettings, type Field } from '@/components/settings/publish-panels';
import { SERVICES } from '@/components/settings/series-panel';
import { planApi, type TriedFilm } from '@/lib/plan';
import { AFTER_LABEL, SERIES_AFTER } from '@/lib/series';
import { errorMessage } from '@/lib/utils';
import { t, tk, tr } from '@/lib/i18n';

const ARRIVES: Field[] = [
  { key: 'FILM_WEB_FILE_NAME', label: tk('Name of the files that arrive'), hint: '{titolo} {anno} {servizio}', wide: true },
  SERVICES,
];
const RELEASE: Field[] = [
  {
    key: 'FILM_WEB_RELEASE_NAME',
    label: tk('Release name'),
    hint: '{titolo} {anno} {versione} {risoluzione} {servizio} {DV} {HDR} {audio} {lingue} {sottotitoli} {video} {tag}',
    wide: true,
  },
  { key: 'FILM_WEB_AFTER', label: tk('When a film is ready'), options: SERIES_AFTER, optionLabels: AFTER_LABEL },
];

/** A file name read with the template being typed, before saving it. */
function TryName({ template, services }: { template: string; services: string }) {
  const [name, setName] = useState('');
  const [tried, setTried] = useState<TriedFilm | null>(null);
  useEffect(() => {
    if (!name.trim()) return setTried(null);
    let late = false;
    const timer = setTimeout(
      () =>
        planApi
          .tryWebName({ template, services, name })
          .then(({ data }) => !late && setTried(data))
          .catch((err) => !late && setTried({ film: null, error: errorMessage(err) })),
      300
    );
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [name, template, services]);
  const f = tried?.film;
  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 p-3">
      <Label htmlFor="web-film-try">{t('Try it with a file name')}</Label>
      <Input id="web-film-try" value={name} onChange={(x) => setName(x.target.value)} placeholder="Il Faro Spento_2021.Amazon.mkv" className="font-mono text-xs" />
      {tried?.error && <p className="text-xs text-warning">{tr(tried.error)}</p>}
      {f && (
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>
            {t('Film')}: <span className="text-foreground">{f.title}</span>
          </span>
          <span>
            {t('Year')}: <span className="text-foreground">{f.year ?? '–'}</span>
          </span>
          <span>
            {t('Service')}: <span className={f.tag ? 'text-foreground' : 'text-warning'}>{`${f.service} → ${f.tag || t('not in the table')}`}</span>
          </span>
        </p>
      )}
    </div>
  );
}

export function WebFilmsPanel() {
  const st = usePublishSettings();
  const value = (key: string) => st.values[key] ?? st.settings?.find((s) => s.key === key)?.value ?? '';
  return (
    <div className="space-y-4">
      <SettingsSection
        title={t('What arrives')}
        description={t('The WEB-DL films arrive in the WEB-DL folder, with the episodes, or in the one of the rips: a name written like this tells them apart. A file with the signs of a disc (MakeMKV, TrueHD, DTS, PGS) waits for you.')}
        footer={<SaveButtons st={st} />}
      >
        <Fields fields={ARRIVES} st={st} />
        <TryName template={value('FILM_WEB_FILE_NAME')} services={value('SERIES_SERVICES')} />
      </SettingsSection>

      <SettingsSection
        title={t('How they are released')}
        description={t('An empty part goes with its dot. The ripped films keep the release name they have today.')}
        footer={<SaveButtons st={st} />}
      >
        <Fields fields={RELEASE} st={st} />
      </SettingsSection>
    </div>
  );
}
