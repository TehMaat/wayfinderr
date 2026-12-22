'use client';

// The settings of the series (issue #236): how their files are named, the release name, what
// happens to an episode once ready, and the series left alone.
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CircleCheck, FolderInput, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/chip';
import { Input, Label } from '@/components/ui/input';
import { SettingsSection } from '@/components/settings/section';
import { Fields, SaveButtons, usePublishSettings, type Field } from '@/components/settings/publish-panels';
import { AFTER_LABEL, METHOD_LABEL, SERIES_AFTER, SERIES_METHOD, seriesApi, type SeriesResult, type TriedName } from '@/lib/series';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t, tk, tr } from '@/lib/i18n';

/** The same table for the series and the WEB-DL films. */
export const SERVICES: Field = {
  key: 'SERIES_SERVICES',
  label: tk('Services'),
  hint: tk('One "Name = TAG" a line: the name in the file, the tag in the release name. The series and the WEB-DL films share it'),
  lines: true,
};
const ARRIVES: Field[] = [
  { key: 'SERIES_FILE_NAME', label: tk('Name of the files that arrive'), hint: '{serie} {SxxExx} {episodio} {servizio} {anno}', wide: true },
  SERVICES,
];
const RELEASE: Field[] = [
  {
    key: 'SERIES_RELEASE_NAME',
    label: tk('Release name'),
    hint: '{serie} {SxxExx} {episodio} {anno} {risoluzione} {servizio} {DV} {HDR} {audio} {lingue} {sottotitoli} {video} {tag}',
    wide: true,
  },
  { key: 'SERIES_METHOD', label: tk('How the episodes go'), options: SERIES_METHOD, optionLabels: METHOD_LABEL, hint: tk('A season pack waits for every episode of its season') },
  { key: 'SERIES_AFTER', label: tk('When an episode or a pack is ready'), options: SERIES_AFTER, optionLabels: AFTER_LABEL },
];

/** A file name read with the template being typed, before saving it. */
function TryName({ template, services }: { template: string; services: string }) {
  const [name, setName] = useState('');
  const [tried, setTried] = useState<TriedName | null>(null);
  useEffect(() => {
    if (!name.trim()) return setTried(null);
    let late = false;
    const timer = setTimeout(
      () =>
        seriesApi
          .tryName({ template, services, name })
          .then(({ data }) => !late && setTried(data))
          .catch((err) => !late && setTried({ episode: null, error: errorMessage(err) })),
      300
    );
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [name, template, services]);
  const e = tried?.episode;
  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 p-3">
      <Label htmlFor="series-try">{t('Try it with a file name')}</Label>
      <Input id="series-try" value={name} onChange={(x) => setName(x.target.value)} placeholder="La Costa Lunga_S02E03_Il molo.Netflix.mkv" className="font-mono text-xs" />
      {tried?.error && <p className="text-xs text-warning">{tr(tried.error)}</p>}
      {e && (
        <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
          <span>
            {t('Series')}: <span className="text-foreground">{e.series}</span>
          </span>
          <span>
            {t('Episode')}: <span className="text-foreground">{[e.code, e.title].filter(Boolean).join(' · ')}</span>
          </span>
          <span>
            {t('Service')}: <span className={e.tag ? 'text-foreground' : 'text-warning'}>{e.service ? `${e.service} → ${e.tag || t('not in the table')}` : '–'}</span>
          </span>
        </p>
      )}
    </div>
  );
}

export function SeriesSettingsPanel() {
  const st = usePublishSettings();
  const tick = useAppStore((s) => s.seriesTick);
  const [series, setSeries] = useState<SeriesResult | null>(null);
  const value = (key: string) => st.values[key] ?? st.settings?.find((s) => s.key === key)?.value ?? '';

  useEffect(() => {
    seriesApi
      .list()
      .then(({ data }) => setSeries(data))
      .catch((err) => toast.error(t('Series not read'), { description: errorMessage(err) }));
  }, [tick]);

  const stopIgnoring = async (key: string) => {
    try {
      await seriesApi.ignore(key, false);
      setSeries((await seriesApi.list()).data);
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
    }
  };

  return (
    <div className="space-y-4">
      <SettingsSection
        title={t('What arrives')}
        description={t('The WEB-DL episodes have a folder of their own, SERIES_DIR in the environment. Their name says the series, the episode and the service.')}
        footer={<SaveButtons st={st} />}
      >
        {series && (
          <Chip icon={series.folder.error ? TriangleAlert : FolderInput} tone={series.folder.error ? 'warning' : 'ok'}>
            {series.folder.error ? tr(series.folder.error) : series.folder.path}
          </Chip>
        )}
        <Fields fields={ARRIVES} st={st} />
        <TryName template={value('SERIES_FILE_NAME')} services={value('SERIES_SERVICES')} />
      </SettingsSection>

      <SettingsSection
        title={t('How they are released')}
        description={t('An empty part goes with its dot; for a pack {SxxExx} is the season alone. Each series of the plan can go another way, and each of its seasons too.')}
        footer={<SaveButtons st={st} />}
      >
        <Fields fields={RELEASE} st={st} />
      </SettingsSection>

      <SettingsSection title={t('Ignored series')} description={t('Their files stay in the folder and are not shown among the found ones, whatever arrives.')}>
        {series && series.ignored.length > 0 ? (
          <ul className="divide-y">
            {series.ignored.map((f) => (
              <li key={f.key} className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                <span className="min-w-0 truncate">{f.tmdb?.title ?? f.title}</span>
                <Button size="sm" variant="outline" onClick={() => stopIgnoring(f.key)}>
                  {t('Stop ignoring')}
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleCheck className="h-4 w-4" />
            {t('No series is ignored.')}
          </p>
        )}
      </SettingsSection>
    </div>
  );
}
