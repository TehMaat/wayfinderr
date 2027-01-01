'use client';

// Where the folders are (issue #284): chosen here with DATA_DIR, one folder mounted for everything;
// read only when each one has its own mount and variable.
import { useEffect, useState } from 'react';
import { Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { SettingsSection } from '@/components/settings/section';
import { systemApi, type FolderKey, type FoldersView } from '@/lib/api';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t, tk, tn } from '@/lib/i18n';

const LABELS: Record<FolderKey, { label: string; hint: string }> = {
  downloads: { label: tk('Downloads'), hint: tk('Where the full discs and the archives arrive. Nothing in it is ever changed or deleted') },
  rip: { label: tk('Rips'), hint: tk('The watch folder: the .mkv files made from the discs') },
  webdl: { label: tk('WEB-DL'), hint: tk('Where the WEB-DL films and the episodes of the series arrive') },
  merge: { label: tk('Merged films'), hint: tk('Where Dyadrr writes the films it merges. The two files stay where they are') },
  seeding: { label: tk('Seeding'), hint: tk('Where the films released on this machine seed. A release puts its file here; what is already here is never deleted on its own') },
};

const valuesOf = (view: FoldersView) => Object.fromEntries(view.folders.map((f) => [f.key, f.value])) as Record<FolderKey, string>;

export function FoldersPanel() {
  const [view, setView] = useState<FoldersView | null>(null);
  const [values, setValues] = useState<Record<FolderKey, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wrong, setWrong] = useState<FolderKey | null>(null);
  const [saving, setSaving] = useState(false);

  const show = (data: FoldersView) => {
    setView(data);
    setValues(valuesOf(data));
    useAppStore.setState({ folders: data });
  };

  useEffect(() => {
    let cancelled = false;
    systemApi
      .getFolders()
      .then(({ data }) => !cancelled && show(data))
      .catch((err) => !cancelled && setError(errorMessage(err, t('Failed to read the folders'))));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!view || !values) {
    return (
      <SettingsSection title={t('Folders')}>
        {error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
        ) : (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        )}
      </SettingsSection>
    );
  }

  const changed = view.folders.some((f) => values[f.key].trim() !== f.value);

  const save = async () => {
    setSaving(true);
    setError(null);
    setWrong(null);
    try {
      const { data } = await systemApi.setFolders(values);
      show(data);
      const description = [
        data.moved > 0 && tn(data.moved, '{n} saved path follows its folder', '{n} saved paths follow their folder'),
        data.left > 0 && tn(data.left, '{n} file is still in the folder of before, and is read from there', '{n} files are still in the folder of before, and are read from there'),
        data.unknown > 0 && tn(data.unknown, '{n} saved path is in none of the folders: see the Logs page', '{n} saved paths are in none of the folders: see the Logs page'),
      ]
        .filter(Boolean)
        .join(' · ');
      toast.success(t('Folders saved'), description ? { description, duration: 15_000 } : undefined);
      useAppStore.getState().loadAll();
    } catch (err) {
      setError(errorMessage(err, t('Failed to change the folders')));
      setWrong((err as { response?: { data?: { folder?: FolderKey } } }).response?.data?.folder ?? null);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SettingsSection
      title={t('Folders')}
      description={
        view.root
          ? t('Where each folder is, inside {root}. A missing one is created. The files are not moved: rename the folder on the disk first, then here.', { root: view.root })
          : t('Each folder has its own mount in the compose, so here they are read only. To choose them here, mount one folder that holds them all and set DATA_DIR.')
      }
      footer={
        view.root && (
          <>
            <Button variant="ghost" onClick={() => setValues(valuesOf(view))} disabled={saving || !changed}>
              {t('Undo the changes')}
            </Button>
            <Button onClick={save} disabled={saving || (!changed && !view.pending)}>
              {saving && <Loader2 className="animate-spin" />}
              {view.pending ? t('Confirm the folders') : t('Save')}
            </Button>
          </>
        )
      }
    >
      {view.pending && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          <span>{t('The compose now mounts one folder for everything. Say where your folders are in it, then confirm: rips, merges and uploads wait until then.')}</span>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      <datalist id="data-folders">
        {view.available.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <div className="space-y-4">
        {view.folders.map(({ key, value }) => (
          <div key={key}>
            <Label htmlFor={`folder-${key}`}>{t(LABELS[key].label)}</Label>
            {view.root ? (
              <div className="flex items-center gap-2">
                <span className="shrink-0 font-mono text-sm text-muted-foreground">{view.root}/</span>
                <Input
                  id={`folder-${key}`}
                  list="data-folders"
                  className="font-mono"
                  value={values[key]}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                  aria-invalid={wrong === key}
                  disabled={saving}
                />
              </div>
            ) : (
              <p id={`folder-${key}`} className="font-mono text-sm wrap-anywhere">
                {value || t('Not mounted')}
              </p>
            )}
            <p className="mt-1 text-xs text-muted-foreground">{t(LABELS[key].hint)}</p>
          </div>
        ))}
      </div>
    </SettingsSection>
  );
}
