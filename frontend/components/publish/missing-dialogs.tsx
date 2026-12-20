'use client';

// The dialogs of the Missing page (issue #205): minimum quality, banned groups, lists from
// MDBList, and the settings of the publishing module with the import from bookrr.
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, FileUp, Loader2, Lock, Plus, Send, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { planApi } from '@/lib/plan';
import { publishApi, thresholdLabel, type Group, type ListSource, type SettingView, type Threshold } from '@/lib/publish';
import { useAppStore } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t, tk, tn, tr } from '@/lib/i18n';

const NONE: Threshold = { type: '', resolution: '', lang: '' };
const LANGS = ['ITA', 'ENG'];

/** The three fields of a minimum quality. */
function ThresholdFields({
  value,
  onChange,
  types,
  resolutions,
  disabled,
}: {
  value: Threshold;
  onChange: (t: Threshold) => void;
  types: string[];
  resolutions: string[];
  disabled?: boolean;
}) {
  const langs = value.lang && !LANGS.includes(value.lang) ? [...LANGS, value.lang] : LANGS;
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor="min-type">{t('Minimum type')}</Label>
        <Select id="min-type" value={value.type} disabled={disabled} onChange={(e) => onChange({ ...value, type: e.target.value })}>
          <option value="">{t('Any')}</option>
          {types.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="min-resolution">{t('Minimum resolution')}</Label>
        <Select id="min-resolution" value={value.resolution} disabled={disabled} onChange={(e) => onChange({ ...value, resolution: e.target.value })}>
          <option value="">{t('Any')}</option>
          {resolutions.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="min-lang">{t('Audio language')}</Label>
        <Select id="min-lang" value={value.lang} disabled={disabled} onChange={(e) => onChange({ ...value, lang: e.target.value })}>
          <option value="">{t('Any')}</option>
          {langs.map((v) => (
            <option key={v} value={v}>
              {v === 'ITA' ? t('Italian') : v === 'ENG' ? t('English') : v}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/** What the minimum quality is for: a kind of check, one collection, or one of its parts. */
export type ThresholdTarget =
  | { scope: 'kind'; kindLabel: string; othersCount: boolean }
  | { scope: 'group'; group: Group; kindLabel: string }
  | { scope: 'part'; group: Group; unit: number; unitName: string; own: Threshold | null };

export function ThresholdDialog({
  open,
  onOpenChange,
  target,
  kindThreshold,
  types,
  resolutions,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ThresholdTarget | null;
  /** The minimum of the kind of check, which a collection without one of its own follows. */
  kindThreshold: Threshold;
  types: string[];
  resolutions: string[];
  /** own: null follows the kind (or the collection); othersCount for the kind only. */
  onSave: (own: Threshold | null, othersCount?: boolean) => Promise<void>;
}) {
  const [own, setOwn] = useState(false);
  const [value, setValue] = useState<Threshold>(NONE);
  const [othersCount, setOthersCount] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !target) return;
    if (target.scope === 'kind') {
      setOwn(true);
      setValue(kindThreshold);
      setOthersCount(target.othersCount);
    } else if (target.scope === 'group') {
      setOwn(target.group.customThreshold);
      setValue(target.group.customThreshold ? target.group.threshold : kindThreshold);
    } else {
      setOwn(target.own !== null);
      setValue(target.own ?? target.group.threshold);
    }
  }, [open, target, kindThreshold]);

  if (!target) return null;
  const inherited = target.scope === 'part' ? target.group.threshold : kindThreshold;
  const title =
    target.scope === 'kind'
      ? t('Minimum quality · {kind}', { kind: target.kindLabel })
      : target.scope === 'group'
        ? t('Minimum quality · {title}', { title: target.group.title })
        : t('Minimum quality · {title}', { title: target.unitName });

  const save = async () => {
    setBusy(true);
    try {
      await onSave(own ? value : null, target.scope === 'kind' ? othersCount : undefined);
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t('Below this quality a film does not count as yours, nor as already uploaded by others.')}</DialogDescription>
        </DialogHeader>

        {target.scope !== 'kind' && (
          <div className="grid gap-2">
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-[:checked]:border-primary">
              <input type="radio" className="mt-1" checked={!own} onChange={() => setOwn(false)} />
              <span>
                <span className="font-medium">{target.scope === 'part' ? t('The one of the collection') : t('The one of the {kind}', { kind: target.kindLabel })}</span>
                <span className="block text-xs text-muted-foreground">{thresholdLabel(inherited) || t('any quality')}</span>
              </span>
            </label>
            <label className="flex cursor-pointer items-start gap-3 rounded-md border p-3 text-sm has-[:checked]:border-primary">
              <input type="radio" className="mt-1" checked={own} onChange={() => setOwn(true)} />
              <span>
                <span className="font-medium">{t('Its own')}</span>
                <span className="block text-xs text-muted-foreground">
                  {target.scope === 'part' ? t('only for this film or season') : t('only for {title}', { title: target.group.title })}
                </span>
              </span>
            </label>
          </div>
        )}

        <ThresholdFields value={value} onChange={setValue} types={types} resolutions={resolutions} disabled={!own} />
        <p className="text-xs text-muted-foreground">
          {t('In order: HDTV, WEBRip, WEB-DL, Encode, Remux, Full Disc. Releases with unknown languages, or only MULTI, count as if they had it.')}
        </p>

        {target.scope === 'kind' && (
          <label className="flex items-center justify-between gap-4 rounded-md border p-3 text-sm">
            <span>
              <span className="font-medium">{t('What others uploaded counts as present')}</span>
              <span className="block text-xs text-muted-foreground">{t('A part only others uploaded, at least in the minimum quality, is not missing.')}</span>
            </span>
            <Switch checked={othersCount} onCheckedChange={setOthersCount} aria-label={t('What others uploaded counts as present')} />
          </label>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function BannedGroupsDialog({
  open,
  onOpenChange,
  groups,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: string[];
  onSaved: () => void;
}) {
  const [list, setList] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setList(groups);
      setDraft('');
    }
  }, [open, groups]);

  const add = () => {
    const names = draft
      .split(/[\s,]+/)
      .map((g) => g.replace(/^-+/, '').trim())
      .filter(Boolean);
    setList((l) => [...l, ...names.filter((n) => !l.some((x) => x.toLowerCase() === n.toLowerCase()))]);
    setDraft('');
  };

  const save = async () => {
    setBusy(true);
    try {
      await publishApi.saveBanned(draft.trim() ? [...list, draft.trim()] : list);
      onSaved();
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('Banned groups')}</DialogTitle>
          <DialogDescription>
            {t('A release of these groups does not count: if the tracker has only theirs, the part stays missing as "Banned groups only".')}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-1.5">
          {list.length === 0 && <p className="text-xs text-muted-foreground">{t('No group banned')}</p>}
          {list.map((g) => (
            <Badge key={g} variant="secondary" className="gap-1 py-1 pl-2 pr-1 text-xs text-foreground">
              {g}
              <button type="button" aria-label={t('Remove {group}', { group: g })} onClick={() => setList((l) => l.filter((x) => x !== g))}>
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            placeholder={t('Group name')}
            aria-label={t('Group name')}
          />
          <Button variant="outline" onClick={add} disabled={!draft.trim()}>
            <Plus />
            {t('Add')}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {t('The group is the part after the last dash of the name (…-GROUP), whatever the case. It applies to series, sagas and collections.')}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button onClick={save} disabled={busy}>
            {busy && <Loader2 className="animate-spin" />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ListsDialog({
  open,
  onOpenChange,
  sources,
  groups,
  disabledReason,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ListSource[];
  groups: Group[];
  disabledReason: string;
  onChanged: () => void;
}) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);

  const follow = async () => {
    setBusy(true);
    try {
      const { data } = await publishApi.addList(url.trim());
      toast.success(t('Following {title}', { title: data.title || data.path }), { description: t('The list is checked now') });
      setUrl('');
      onChanged();
    } catch (err) {
      toast.error(t('List not added'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const unfollow = async (l: ListSource) => {
    setRemoving(l.id);
    try {
      await publishApi.deleteList(l.id);
      onChanged();
    } catch (err) {
      toast.error(t('List not removed'), { description: errorMessage(err) });
    } finally {
      setRemoving(null);
    }
  };

  const stateOf = (l: ListSource) => {
    const g = groups.find((x) => x.key === `${l.source}:${l.path}`);
    if (!g) return t('not checked yet');
    if (g.status === 'unverifiable') return tr(g.note) || t('not found on MDBList');
    const missing = g.parts ? g.partTotals.missing : g.missing;
    return `${tn(g.units.length, '{n} film', '{n} films')} · ${missing ? tn(missing, '{n} missing film', '{n} missing films') : t('complete')}`;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Collections from MDBList')}</DialogTitle>
          <DialogDescription>{t('The lists of films you follow become collections in the Collections tab.')}</DialogDescription>
        </DialogHeader>
        {disabledReason ? (
          <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">{tr(disabledReason)}</p>
        ) : (
          <div className="space-y-1.5">
            <Label htmlFor="list-url">{t('Link of the list')}</Label>
            <div className="flex gap-2">
              <Input id="list-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mdblist.com/lists/user/list" />
              <Button onClick={follow} disabled={busy || !url.trim()}>
                {busy && <Loader2 className="animate-spin" />}
                {t('Follow')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{t('A public list; an IMDb or Trakt list copied to MDBList works too.')}</p>
          </div>
        )}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('The lists you follow')}</p>
          {sources.length === 0 && <p className="text-xs text-muted-foreground">{t('None yet')}</p>}
          {sources.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <div className="min-w-0">
                <a href={l.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-sm font-medium hover:underline">
                  {l.title || l.path}
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </a>
                <p className="truncate text-xs text-muted-foreground">
                  {l.path} · {stateOf(l)}
                </p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => unfollow(l)} disabled={removing === l.id}>
                {removing === l.id ? <Loader2 className="animate-spin" /> : <Trash2 />}
                {t('Unfollow')}
              </Button>
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {t('A new list is checked at once, the others every night: one request to MDBList per list. Unfollowing removes the collection and the choices made on its films; the list on MDBList does not change.')}
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The fields of the settings, in the order shown, with their label and hint. */
type Field = {
  key: string;
  label: string;
  hint?: string;
  placeholder?: string;
  /** More lines: a text area across the dialog. */
  lines?: boolean;
  options?: readonly string[];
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
/** The webhook of the plan (issue #218), in a section of its own. */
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
const PLACEHOLDERS = ['event', 'tmdb_id', 'imdb_id', 'title', 'original_title', 'year', 'release_date', 'status', 'source', 'note'];
const LABELS: Record<string, string> = Object.fromEntries([...FIELDS, ...WEBHOOK_FIELDS].map((f) => [f.key, f.label]));

/** The name of a setting for the user. */
export const settingLabel = (key: string) => (LABELS[key] ? t(LABELS[key]) : key);

export function PublishSettingsDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (open: boolean) => void; onSaved: () => void }) {
  const [settings, setSettings] = useState<SettingView[] | null>(null);
  const [tmdb, setTmdb] = useState(true);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [testing, setTesting] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const setPublishStatus = useAppStore((s) => s.setPublishStatus);

  useEffect(() => {
    if (!open) return;
    setValues({});
    publishApi
      .settings()
      .then(({ data }) => {
        setSettings(data.settings);
        setTmdb(data.tmdb);
      })
      .catch((err) => toast.error(t('Settings not read'), { description: errorMessage(err) }));
  }, [open]);

  const save = async (quiet = false) => {
    setBusy(true);
    try {
      const { data } = await publishApi.saveSettings(values);
      setSettings(data.settings);
      setPublishStatus(data.status);
      setValues({});
      if (!quiet) toast.success(t('Settings saved'));
      onSaved();
      return true;
    } catch (err) {
      toast.error(t('Not saved'), { description: errorMessage(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** Saves what changed, then calls the webhook with a made-up film. */
  const testWebhook = async () => {
    if (Object.keys(values).length > 0 && !(await save(true))) return;
    setTesting(true);
    try {
      const { data } = await publishApi.testWebhook();
      if (data.ok) toast.success(t('Webhook answered'), { description: `HTTP ${data.status}` });
      else toast.error(t('Webhook failed'), { description: tr(data.error) });
    } catch (err) {
      toast.error(t('Webhook failed'), { description: errorMessage(err) });
    } finally {
      setTesting(false);
    }
  };

  const field = (f: Field) => {
    const s = byKey.get(f.key);
    if (!s) return null;
    const common = {
      id: `setting-${f.key}`,
      disabled: s.locked,
      value: values[f.key] ?? (s.secret ? '' : s.value),
      onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [f.key]: e.target.value })),
    };
    const placeholder = s.secret ? (s.set ? t('set: leave empty to keep it') : t('not set')) : f.placeholder;
    return (
      <div key={f.key} className={f.lines ? 'space-y-1.5 sm:col-span-2' : 'space-y-1.5'}>
        <Label htmlFor={`setting-${f.key}`} className="flex items-center gap-1.5">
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
                {o}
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
            className="flex w-full rounded-md border border-input bg-transparent px-3 py-2 font-mono text-xs placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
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
  };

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
      onSaved();
    } catch (err) {
      toast.error(t('Import failed'), { description: err instanceof SyntaxError ? t('The file is not JSON') : errorMessage(err) });
    } finally {
      setImporting(false);
      if (file.current) file.current.value = '';
    }
  };

  const byKey = new Map((settings ?? []).map((s) => [s.key, s]));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Publishing settings')}</DialogTitle>
          <DialogDescription>
            {t('A setting given by its environment variable wins and is locked here. Keys are never shown: leave them empty to keep them.')}
          </DialogDescription>
        </DialogHeader>
        {!settings ? (
          <div className="flex justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">{FIELDS.map(field)}</div>
            <div className="space-y-3 rounded-md border p-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">{t('Webhook when a film is added to the plan')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('A call for each film added by hand or in bulk, not by the import from bookrr. In the address, the headers and the body:')}{' '}
                  {PLACEHOLDERS.map((p, i) => (
                    <span key={p}>
                      {i > 0 && ' '}
                      <code className="rounded bg-muted px-1">{`{{${p}}}`}</code>
                    </span>
                  ))}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">{WEBHOOK_FIELDS.map(field)}</div>
              <Button variant="outline" size="sm" onClick={testWebhook} disabled={testing || busy || !(values.PLAN_WEBHOOK_URL ?? byKey.get('PLAN_WEBHOOK_URL')?.value)}>
                {testing ? <Loader2 className="animate-spin" /> : <Send />}
                {t('Try it')}
              </Button>
            </div>
          </>
        )}
        {!tmdb && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">{t('TMDB_API_KEY is not set: the check needs it (it is the same key of the rips).')}</p>}

        <div className="space-y-2 rounded-md border p-3">
          <p className="text-sm font-medium">{t('Import from bookrr')}</p>
          <p className="text-xs text-muted-foreground">
            {t('The file bookrr exports in its settings (Plan tab, "Export plan and missing films"). The missing films, the choices on them, the lists and the options replace those here; the films of the plan are matched again with their .torrent files and their pairs in Merge: the import can be repeated.')}
          </p>
          <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
          <Button variant="outline" size="sm" onClick={() => file.current?.click()} disabled={importing}>
            {importing ? <Loader2 className="animate-spin" /> : <FileUp />}
            {t('Choose the file')}
          </Button>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('Close')}
          </Button>
          <Button onClick={() => save()} disabled={busy || Object.keys(values).length === 0}>
            {busy && <Loader2 className="animate-spin" />}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
