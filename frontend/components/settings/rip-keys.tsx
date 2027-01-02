'use client';

// The keys of the rips (issue #198): TMDB's, which names the films, and MakeMKV's, when it is
// installed on this PC instead of running in its container. They never come back here, only
// whether they are set.
import { useEffect, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { SettingsSection } from '@/components/settings/section';
import { ripsApi, type RipKeys } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

const link = (href: string, text: string) => (
  <a href={href} target="_blank" rel="noreferrer" className="text-primary hover:underline">
    {text}
  </a>
);

export function RipKeysPanel() {
  const [keys, setKeys] = useState<RipKeys | null>(null);
  const [values, setValues] = useState<{ tmdb?: string; makemkv?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    ripsApi
      .getKeys()
      .then(({ data }) => setKeys(data))
      .catch((err) => setError(errorMessage(err, t('Failed to read the keys'))));
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { data } = await ripsApi.setKeys(Object.fromEntries(Object.entries(values).filter(([, v]) => v?.trim())));
      setKeys(data);
      setValues({});
      await useAppStore.getState().loadRips();
      toast.success(t('Keys saved'));
    } catch (err) {
      setError(errorMessage(err, t('Failed to save the keys')));
    } finally {
      setSaving(false);
    }
  };

  const placeholder = (isSet: boolean) => (isSet ? t('Unchanged') : t('Not set'));
  const changed = Object.values(values).some((v) => v?.trim());

  return (
    <SettingsSection
      title={t('Keys of the rips')}
      description={t('Without TMDB every rip waits for you to choose its film.')}
      footer={
        <Button size="sm" onClick={save} disabled={!changed || saving}>
          {saving && <Loader2 className="animate-spin" />}
          {t('Save')}
        </Button>
      }
    >
      {error && <p className="text-sm text-destructive">{error}</p>}
      {keys && (
        <div className="space-y-4">
          {keys.makemkv && (
            <div className="space-y-1.5">
              {!keys.makemkv.installed && (
                <p className="flex items-start gap-2 text-sm text-warning">
                  <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {t('MakeMKV is not installed on this PC.')} {link('https://www.makemkv.com/download/', t('Download it'))}
                  </span>
                </p>
              )}
              <Label htmlFor="key-makemkv">{t('MakeMKV key')}</Label>
              <Input
                id="key-makemkv"
                type="password"
                autoComplete="off"
                value={values.makemkv ?? ''}
                placeholder={placeholder(keys.makemkv.isSet)}
                onChange={(e) => setValues((prev) => ({ ...prev, makemkv: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">
                {t('The one you bought, or the free one of the beta, which changes every month or two. Write it here too: the one typed in MakeMKV is only for its window.')}{' '}
                {link('https://forum.makemkv.com/forum/viewtopic.php?t=1053', t('Key of the beta'))}
              </p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="key-tmdb">{t('TMDB key')}</Label>
            <Input
              id="key-tmdb"
              type="password"
              autoComplete="off"
              disabled={keys.tmdb.fromEnv}
              value={values.tmdb ?? ''}
              placeholder={placeholder(keys.tmdb.isSet)}
              onChange={(e) => setValues((prev) => ({ ...prev, tmdb: e.target.value }))}
            />
            <p className="text-xs text-muted-foreground">
              {keys.tmdb.fromEnv ? t('Set with TMDB_API_KEY in the compose: it changes there.') : t('It gives the films their name and their language. It is free.')}{' '}
              {!keys.tmdb.fromEnv && link('https://www.themoviedb.org/settings/api', t('Get one'))}
            </p>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
