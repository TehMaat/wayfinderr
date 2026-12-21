'use client';

// The dialogs of the Missing page (issue #205): minimum quality, banned groups and lists from
// MDBList. The settings of the module are on the Settings page (issue #223).
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, ExternalLink, Loader2, Plus, Trash2, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label, Select } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { publishApi, thresholdLabel, type Group, type ListPreview, type ListSource, type MediaType, type Side, type Threshold } from '@/lib/publish';
import { cn, errorMessage } from '@/lib/utils';
import { t, tn, tr, tx } from '@/lib/i18n';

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
          {t('Only Remux (a Full Disc counts as one) and WEB-DL count, as on the ladders of the qualities. Releases with unknown languages, or only MULTI, count as if they had it.')}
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

/** How a list stands, under its name: how many parts, how many missing. */
const listState = (l: ListSource, g: Group | undefined) => {
  if (!g) return t('not checked yet');
  if (g.status === 'unverifiable') return tr(g.note) || t('not found on MDBList');
  const missing = g.parts ? g.partTotals.missing : g.missing;
  const parts = l.mediatype === 'show' ? tn(g.units.length, '{n} series', '{n} series') : tn(g.units.length, '{n} film', '{n} films');
  const left = missing === 0 ? t('complete') : missing === 1 ? tx('one', '{n} missing', { n: missing }) : t('{n} missing', { n: missing });
  return `${parts} · ${left}`;
};

/**
 * The lists followed on MDBList (issue #205), of films or of series (issue #229): a list is read
 * first, to tell how many films and series it holds, and followed as one kind or the other.
 */
export function ListsDialog({
  open,
  onOpenChange,
  sources,
  groups,
  disabledReason,
  side,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ListSource[];
  groups: Record<MediaType, Group[]>;
  disabledReason: string;
  /** The half of the page open: the kind chosen when the list holds as many films as series. */
  side: Side;
  /** After a change; with the kind of the list just followed. */
  onChanged: (followed?: MediaType) => void;
}) {
  const [url, setUrl] = useState('');
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<ListPreview | null>(null);
  const [kind, setKind] = useState<MediaType>('movie');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);

  useEffect(() => {
    if (!open) {
      setUrl('');
      setPreview(null);
    }
  }, [open]);

  const read = async () => {
    setReading(true);
    setPreview(null);
    try {
      const { data } = await publishApi.previewList(url.trim());
      setPreview(data);
      // What the list holds most, unless it is followed so already
      const most: MediaType = data.shows > data.movies || (data.shows === data.movies && side === 'series') ? 'show' : 'movie';
      const other: MediaType = most === 'show' ? 'movie' : 'show';
      setKind(data.followed.includes(most) && !data.followed.includes(other) ? other : most);
    } catch (err) {
      toast.error(t('List not read'), { description: errorMessage(err) });
    } finally {
      setReading(false);
    }
  };

  const follow = async () => {
    setBusy(true);
    try {
      const { data } = await publishApi.addList(url.trim(), kind);
      toast.success(t('Following {title}', { title: data.title || data.path }), { description: t('The list is checked now') });
      setUrl('');
      setPreview(null);
      onChanged(kind);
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

  const options: { value: MediaType; label: string; detail: (p: ListPreview) => string }[] = [
    {
      value: 'movie',
      label: t('List of films'),
      detail: (p) => [tn(p.movies, '{n} film', '{n} films', { n: p.movies }), p.shows > 0 && tn(p.shows, 'the {n} series is left out', 'the {n} series are left out', { n: p.shows })].filter(Boolean).join(' · '),
    },
    {
      value: 'show',
      label: t('List of series'),
      detail: (p) => [tn(p.shows, '{n} series', '{n} series', { n: p.shows }), p.movies > 0 && tn(p.movies, 'the {n} film is left out', 'the {n} films are left out', { n: p.movies })].filter(Boolean).join(' · '),
    },
  ];
  const followedAs = (m: MediaType) => preview?.followed.includes(m) ?? false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('Lists from MDBList')}</DialogTitle>
          <DialogDescription>{t('A list of films becomes a collection under Films, a list of series a collection under Series.')}</DialogDescription>
        </DialogHeader>
        {disabledReason ? (
          <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">{tr(disabledReason)}</p>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="list-url">{t('Link of the list')}</Label>
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void read();
                }}
              >
                <Input
                  id="list-url"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setPreview(null);
                  }}
                  placeholder="https://mdblist.com/lists/user/list"
                />
                <Button type="submit" variant={preview ? 'outline' : 'default'} disabled={reading || !url.trim()}>
                  {reading && <Loader2 className="animate-spin" />}
                  {t('Read')}
                </Button>
              </form>
              <p className="text-xs text-muted-foreground">{t('A public list; an IMDb or Trakt list copied to MDBList works too.')}</p>
            </div>
            {preview && (
              <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                <p className="flex flex-wrap items-center gap-x-2 text-sm">
                  <Check className="h-4 w-4 text-success" aria-hidden />
                  <span className="font-medium">{preview.name || preview.path}</span>
                  <span className="text-muted-foreground">
                    {t('{films} and {series}', {
                      films: tn(preview.movies, '{n} film', '{n} films', { n: preview.movies }),
                      series: tn(preview.shows, '{n} series', '{n} series', { n: preview.shows }),
                    })}
                  </span>
                </p>
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-xs font-medium">{t('Follow it as')}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {options.map((o) => {
                      const done = followedAs(o.value);
                      return (
                        <label
                          key={o.value}
                          className={cn(
                            'flex cursor-pointer gap-2.5 rounded-md border p-3 text-sm',
                            kind === o.value && !done ? 'border-primary bg-primary/10' : 'hover:bg-accent/60',
                            done && 'cursor-not-allowed opacity-60'
                          )}
                        >
                          <input
                            type="radio"
                            name="list-kind"
                            className="mt-0.5 accent-[hsl(var(--primary))]"
                            checked={kind === o.value}
                            disabled={done}
                            onChange={() => setKind(o.value)}
                          />
                          <span className="flex flex-col gap-0.5">
                            <span className="font-medium">{o.label}</span>
                            <span className="text-xs text-muted-foreground">{done ? t('followed already') : o.detail(preview)}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">{t('Chosen by what the list holds most. A list with both can be followed twice, once per kind.')}</p>
                  <Button onClick={follow} disabled={busy || followedAs(kind)}>
                    {busy && <Loader2 className="animate-spin" />}
                    {t('Follow')}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
        <div className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('The lists you follow')}</p>
          {sources.length === 0 && <p className="text-xs text-muted-foreground">{t('None yet')}</p>}
          {sources.map((l) => (
            <div key={l.id} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <Badge variant={l.mediatype === 'show' ? 'info' : 'secondary'} className="w-16 shrink-0 justify-center">
                {l.mediatype === 'show' ? t('Series') : t('Films')}
              </Badge>
              <div className="min-w-0 flex-1">
                <a href={l.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 truncate text-sm font-medium hover:underline">
                  {l.title || l.path}
                  <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground" />
                </a>
                <p className="truncate text-xs text-muted-foreground">
                  {l.path} · {listState(l, groups[l.mediatype].find((x) => x.key === `${l.source}:${l.path}`))}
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
          {t('A new list is checked at once, the others every night: one request to MDBList per list. Unfollowing removes the collection and the choices made on its films or series; the list on MDBList does not change.')}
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
