'use client';

// The settings of the publishing module (issue #205) and the plan's webhook (issue #218), on the
// Settings page (issue #223). Administrators only: the backend refuses the others.
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FileUp, Loader2, Lock, Send } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Label, Select } from '@/components/ui/input';
import { LadderEditor } from '@/components/settings/quality-ladder';
import { SettingsSection } from '@/components/settings/section';
import { planApi } from '@/lib/plan';
import { publishApi, type SettingView } from '@/lib/publish';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t, tk, tn, tr } from '@/lib/i18n';

/** The fields of the settings, in the order shown, with their label and hint. */
export type Field = {
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  /** More lines: a text area across the section. */
  lines?: boolean;
  options?: readonly string[];
  /** What the options are called, when not as they are written. */
  optionLabels?: Record<string, string>;
  /** One line across the section. */
  wide?: boolean;
};
const FIELDS: Field[] = [
  { key: 'UNIT3D_URL', label: tk('Tracker address'), placeholder: 'https://tracker.example.invalid' },
  { key: 'UNIT3D_API_KEY', label: tk('Tracker API key') },
  { key: 'MDBLIST_API_KEY', label: tk('MDBList API key'), hint: tk('Only for the collections from MDBList') },
  { key: 'PROWLARR_URL', label: tk('Prowlarr address'), hint: tk('Used by the plan'), placeholder: 'http://192.0.2.10:9696' },
  { key: 'PROWLARR_API_KEY', label: tk('Prowlarr API key') },
  { key: 'PROWLARR_RECHECK', label: tk('Search each film again every'), hint: tk('7d, or 36h'), placeholder: '7d' },
  { key: 'PUBLISH_CHECK_AT', label: tk('Nightly check time'), placeholder: '04:00' },
];
/** The webhook of the plan (issue #218), a tab of its own. */
const WEBHOOK_FIELDS: Field[] = [
  { key: 'PLAN_WEBHOOK_URL', label: tk('Webhook address'), hint: tk('Empty: no call'), placeholder: 'https://list.example.org/api/entries' },
  { key: 'PLAN_WEBHOOK_METHOD', label: tk('Method'), options: ['POST', 'PUT', 'PATCH', 'GET'] },
  { key: 'PLAN_WEBHOOK_HEADERS', label: tk('Headers'), hint: tk('One "Name: value" a line'), placeholder: 'Authorization: Bearer …', lines: true },
  {
    key: 'PLAN_WEBHOOK_BODY',
    label: tk('Body'),
    hint: tk('Empty: every value as JSON'),
    placeholder: '{"media_type":"movie","tmdb_id":{{tmdb_id}},"status":"todo"}',
    lines: true,
  },
];
/** ListO (issue #234): the address only, each user connects their own list from the account menu. */
const LISTO_FIELDS: Field[] = [{ key: 'LISTO_URL', label: tk('ListO address'), hint: tk('Empty: off'), placeholder: 'https://list.example.org', wide: true }];
const PLACEHOLDERS = ['event', 'tmdb_id', 'imdb_id', 'title', 'original_title', 'year', 'release_date', 'status', 'source', 'note'];
const LABELS: Record<string, string> = Object.fromEntries([...FIELDS, ...WEBHOOK_FIELDS, ...LISTO_FIELDS].map((f) => [f.key, f.label]));

/** The name of a setting for the user. */
export const settingLabel = (key: string) => (LABELS[key] ? t(LABELS[key]) : key);

/** The saved settings, the changes typed and their saving. */
export function usePublishSettings() {
  const [settings, setSettings] = useState<SettingView[] | null>(null);
  const [tmdb, setTmdb] = useState(true);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const setPublishStatus = useAppStore((s) => s.setPublishStatus);

  useEffect(() => {
    publishApi
      .settings()
      .then(({ data }) => {
        setSettings(data.settings);
        setTmdb(data.tmdb);
      })
      .catch((err) => toast.error(t('Settings not read'), { description: errorMessage(err) }));
  }, []);

  const save = async (quiet = false) => {
    setBusy(true);
    try {
      const { data } = await publishApi.saveSettings(values);
      setSettings(data.settings);
      setPublishStatus(data.status);
      setValues({});
      if (!quiet) toast.success(t('Settings saved'));
      return true;
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { settings, tmdb, values, setValues, busy, save, changed: Object.keys(values).length > 0 };
}

type Settings = ReturnType<typeof usePublishSettings>;

function SettingField({ f, s, values, setValues }: { f: Field; s: SettingView; values: Settings['values']; setValues: Settings['setValues'] }) {
  const common = {
    id: `setting-${f.key}`,
    disabled: s.locked,
    value: values[f.key] ?? (s.secret ? '' : s.value),
    onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [f.key]: e.target.value })),
  };
  const placeholder = s.secret ? (s.set ? t('set: leave empty to keep it') : t('not set')) : f.placeholder;
  return (
    <div className={f.lines || f.wide ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}>
      <Label htmlFor={`setting-${f.key}`} className="flex items-center gap-1.5 leading-4">
        {t(f.label)}
        {s.locked && (
          <Badge variant="outline" className="gap-1">
            <Lock />
            {t('from the environment')}
          </Badge>
        )}
      </Label>
      {f.options ? (
        <Select {...common}>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {f.optionLabels ? t(f.optionLabels[o]) : o}
            </option>
          ))}
        </Select>
      ) : f.lines ? (
        <textarea
          {...common}
          rows={3}
          spellCheck={false}
          autoComplete="off"
          placeholder={placeholder}
          className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
      ) : (
        <Input {...common} type={s.secret ? 'password' : 'text'} autoComplete="off" placeholder={placeholder} />
      )}
      <p className="text-[11px] text-muted-foreground">
        {f.key}
        {f.hint ? ` · ${t(f.hint)}` : ''}
      </p>
    </div>
  );
}

export function Fields({ fields, st }: { fields: Field[]; st: Settings }) {
  if (!st.settings) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }
  const byKey = new Map(st.settings.map((s) => [s.key, s]));
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map((f) => {
        const s = byKey.get(f.key);
        return s ? <SettingField key={f.key} f={f} s={s} values={st.values} setValues={st.setValues} /> : null;
      })}
    </div>
  );
}

export function SaveButtons({ st }: { st: Settings }) {
  return (
    <>
      <Button variant="ghost" onClick={() => st.setValues({})} disabled={st.busy || !st.changed}>
        {t('Undo the changes')}
      </Button>
      <Button onClick={() => st.save()} disabled={st.busy || !st.changed}>
        {st.busy && <Loader2 className="animate-spin" />}
        {t('Save')}
      </Button>
    </>
  );
}

/** The ladders of the qualities (issue #219), films and series. */
const LADDERS = [
  { key: 'QUALITY_LADDER_MOVIES', label: tk('Films'), hint: tk('Sagas, collections, lists and To improve') },
  { key: 'QUALITY_LADDER_SERIES', label: tk('Series'), hint: tk('The series of the missing films') },
];

function Ladders({ st }: { st: Settings }) {
  if (!st.settings) return null;
  const byKey = new Map(st.settings.map((s) => [s.key, s]));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {LADDERS.map((l) => {
        const s = byKey.get(l.key);
        if (!s) return null;
        return (
          <LadderEditor
            key={l.key}
            s={s}
            label={t(l.label)}
            hint={t(l.hint)}
            value={st.values[l.key] ?? s.value}
            onChange={(v) => st.setValues((x) => ({ ...x, [l.key]: v }))}
          />
        );
      })}
    </div>
  );
}

const DESCRIPTION = tk('A setting given by its environment variable wins and is locked here. Keys are never shown: leave them empty to keep them.');

/** Tracker, MDBList, Prowlarr and the nightly check, with the import from bookrr. */
export function PublishSettingsPanel() {
  const st = usePublishSettings();
  const missing = useAppStore((s) => s.publishStatus?.missing ?? []);
  const [importing, setImporting] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  const importFile = async (f: File) => {
    setImporting(true);
    try {
      const data = JSON.parse(await f.text());
      const { data: counts } = await publishApi.importBookrr(data);
      const { data: plan } = await planApi.importBookrr(data);
      toast.success(t('Imported from bookrr'), {
        description: [
          t('{groups} collections, {marks} choices, {lists} lists', { groups: counts.groups, marks: counts.marks, lists: counts.lists }),
          tn(plan.films, '{n} film in the plan', '{n} films in the plan'),
          plan.merges > 0 && tn(plan.merges, '{n} pair linked again', '{n} pairs linked again'),
        ]
          .filter(Boolean)
          .join(' · '),
      });
      if (plan.missingFiles > 0) {
        toast.warning(tn(plan.missingFiles, '{n} .torrent file to load again', '{n} .torrent files to load again'), {
          description: t('bookrr no longer had them and they are not in Wayfinderr: load them on their films in the plan.'),
        });
      }
      useAppStore.getState().bumpPlan();
    } catch (err) {
      toast.error(t('Import failed'), { description: err instanceof SyntaxError ? t('The file is not JSON') : errorMessage(err) });
    } finally {
      setImporting(false);
      if (file.current) file.current.value = '';
    }
  };

  return (
    <div className="space-y-4">
      <SettingsSection title={t('Publishing settings')} description={t(DESCRIPTION)} footer={<SaveButtons st={st} />}>
        {missing.length > 0 && (
          <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
            {t('The check needs: {list}', { list: missing.map(settingLabel).join(', ') })}
          </p>
        )}
        <Fields fields={FIELDS} st={st} />
        {!st.tmdb && (
          <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
            {t('TMDB_API_KEY is not set: the check needs it (it is the same key of the rips).')}
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        title={t('Ladders of the qualities')}
        description={t(
          'What counts, best first: a step holds that type from that resolution up, a Full Disc counts as a Remux. A release on no step does not count: in the missing films it is below the minimum, in To improve it is never the best. After a change every film is searched again on Prowlarr.'
        )}
        footer={<SaveButtons st={st} />}
      >
        <Ladders st={st} />
      </SettingsSection>

      <SettingsSection
        title={t('Import from bookrr')}
        description={t(
          'The file bookrr exports in its settings (Plan tab, "Export plan and missing films"). The missing films, the choices on them, the lists and the options replace those here; the films of the plan are matched again with their .torrent files and their pairs in Merge: the import can be repeated.'
        )}
      >
        <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
        <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={importing}>
          {importing ? <Loader2 className="animate-spin" /> : <FileUp />}
          {t('Choose the file')}
        </Button>
      </SettingsSection>
    </div>
  );
}

/** The call made for each film added to the plan (issue #218). */
export function WebhookPanel() {
  const st = usePublishSettings();
  const [testing, setTesting] = useState(false);
  const saved = st.settings?.find((s) => s.key === 'PLAN_WEBHOOK_URL')?.value ?? '';

  /** Saves what changed, then calls the webhook with a made-up film. */
  const test = async () => {
    if (st.changed && !(await st.save(true))) return;
    setTesting(true);
    try {
      const { data } = await publishApi.testWebhook();
      if (data.ok) toast.success(t('Webhook answered'), { description: `HTTP ${data.status}` });
      else
        toast.error(t('Webhook failed'), {
          // the test sends a made-up film: a service that checks its ids may refuse it (issue #233)
          description:
            data.status >= 400 && data.status < 500
              ? `${tr(data.error)} · ${t('The test sends a made-up film: a service that checks its TMDB or IMDb id may refuse it.')}`
              : tr(data.error),
        });
    } catch (err) {
      toast.error(t('Webhook failed'), { description: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  return (
    <SettingsSection
      title={t('Webhook when a film is added to the plan')}
      description={
        <>
          {t('A call for each film added by hand or in bulk, not by the import from bookrr. In the address, the headers and the body:')}{' '}
          {PLACEHOLDERS.map((p, i) => (
            <span key={p}>
              {i > 0 && ' '}
              <code className="rounded bg-muted px-1 text-xs">{`{{${p}}}`}</code>
            </span>
          ))}
        </>
      }
      footer={
        <>
          <Button variant="outline" className="mr-auto" onClick={test} disabled={testing || st.busy || !(st.values.PLAN_WEBHOOK_URL ?? saved)}>
            {testing ? <Loader2 className="animate-spin" /> : <Send />}
            {t('Try it')}
          </Button>
          <SaveButtons st={st} />
        </>
      }
    >
      <Fields fields={WEBHOOK_FIELDS} st={st} />
    </SettingsSection>
  );
}

/** ListO's address (issue #234). */
export function ListoPanel() {
  const st = usePublishSettings();
  return (
    <SettingsSection
      title={t('ListO')}
      description={t('What a user adds to the plan goes to their list on ListO and follows its status up to the tracker. Here only the address: each user connects their own list with a token, from the account menu (their name in the sidebar) → ListO.')}
      footer={<SaveButtons st={st} />}
    >
      <Fields fields={LISTO_FIELDS} st={st} />
    </SettingsSection>
  );
}
