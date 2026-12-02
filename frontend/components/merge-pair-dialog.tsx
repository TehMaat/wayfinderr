'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { mergeApi } from '@/lib/api';
import { PAIR_STATUS, pairedPartners } from '@/lib/merge';
import { useAppStore, type MergeCandidate, type MergeInputNames, type MergePair } from '@/lib/store';
import { cn, errorMessage, formatBytes } from '@/lib/utils';
import { t } from '@/lib/i18n';

// Words of a file name, for putting the likely twin first
const words = (name: string) =>
  new Set(
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\.mkv$/, '')
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1)
  );

const likeness = (a: string, b: string) => {
  const wa = words(a);
  const wb = words(b);
  let common = 0;
  for (const w of wa) if (wb.has(w)) common++;
  return common / Math.max(1, Math.min(wa.size, wb.size));
};

/** Video height of a candidate, from its media info: 2160, 1080... */
const videoHeight = (c: MergeCandidate): number | null => {
  try {
    return JSON.parse(c.mediaInfo ?? '{}')?.videoTracks?.[0]?.height ?? null;
  } catch {
    return null;
  }
};

/** A pair already made with the first file: refused (with Dyadrr's code), or its status */
function PairedBadge({ pair }: { pair: MergePair }) {
  const refused = pair.status === 'REFUSED';
  const status = PAIR_STATUS[pair.status] ?? PAIR_STATUS.ERROR;
  return (
    <Badge
      variant={refused ? 'warning' : 'secondary'}
      className="shrink-0"
      title={t('Already paired with the first file: Analyze runs that pair again')}
    >
      {refused ? `Refused${pair.reasonCode ? `: ${pair.reasonCode}` : ''}` : `Paired: ${status.label.toLowerCase()}`}
    </Badge>
  );
}

function CandidateRow({
  candidate,
  selected,
  onSelect,
  paired,
}: {
  candidate: MergeCandidate;
  selected: boolean;
  onSelect: () => void;
  // Already paired with the first file
  paired?: MergePair;
}) {
  const height = videoHeight(candidate);
  return (
    <button
      type="button"
      onClick={onSelect}
      className={cn(
        'flex w-full items-center gap-2 rounded-md border px-3 py-2 text-left text-sm transition-colors',
        selected ? 'border-primary bg-primary/10' : 'hover:bg-accent'
      )}
    >
      <span className="min-w-0 flex-1 truncate">{candidate.filename}</span>
      {height && <span className="shrink-0 text-xs text-muted-foreground">{height}p</span>}
      <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(Number(candidate.size), 1)}</span>
      {paired && <PairedBadge pair={paired} />}
      <Badge variant={candidate.hasItalianAudio ? 'success' : 'secondary'} className="shrink-0">
        {candidate.hasItalianAudio ? 'ITA' : t('no ITA')}
      </Badge>
      {candidate.status !== 'HELD' && (
        <Badge variant="secondary" className="shrink-0">
          {candidate.status.toLowerCase()}
        </Badge>
      )}
      {candidate.seeding && (
        <Badge variant="info" className="shrink-0" title={t('Released locally: read where it seeds, never moved or deleted')}>
          {t('seeding')}</Badge>
      )}
    </button>
  );
}

/**
 * The names the two files get when paired (issue #112): "<film> 2160p" and "<film> ITA",
 * editable, so that the merged file can have the film's usual name. A file read where it
 * seeds or in the downloads keeps its name.
 */
function InputNames({
  names,
  error,
  values,
  onChange,
}: {
  names: MergeInputNames | null;
  error: string | null;
  values: string[];
  onChange: (values: string[]) => void;
}) {
  if (error) return <p className="text-xs text-muted-foreground">{t('Could not propose the names ({error}): they are chosen when pairing.', { error })}</p>;
  if (!names) return <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />;
  if (names.again) return <p className="text-xs text-muted-foreground">{t('Already a pair: the two files keep their names.')}</p>;
  return (
    <div className="space-y-2">
      {names.files.map((f, i) =>
        f.proposed === null ? (
          <p key={f.uploadId} className="text-xs text-muted-foreground">
            <span className="text-foreground">{t('{current}.mkv', { current: f.current })}</span> {' '}{t('keeps its name (read where it seeds, or in the downloads).')}</p>
        ) : (
          <div key={f.uploadId} className="space-y-0.5">
            <p className="truncate text-xs text-muted-foreground" title={`${f.current}.mkv`}>
              
              {t('{current}.mkv →', { current: f.current })}
            </p>
            <div className="flex items-center gap-1">
              <Input
                value={values[i] ?? ''}
                onChange={(e) => onChange(values.map((v, j) => (j === i ? e.target.value : v)))}
                className="h-8 text-sm"
                aria-label={t('New name of {name}', { name: `${f.current}.mkv` })}
              />
              <span className="text-sm text-muted-foreground">{t('.mkv')}</span>
            </div>
          </div>
        )
      )}
      <p className="text-xs text-muted-foreground">
        {t('Named after what each brings, so that the merged file can have the film\'s usual name')}{names.film ? ` (${names.film}.mkv)` : ''}.
      </p>
    </div>
  );
}

/**
 * Pairs two files of the same film for Dyadrr: the better video and the Italian one,
 * in any order (Dyadrr tells which is which). The analysis starts right away. Two files
 * already paired are not paired twice: their pair is analyzed again. The files in the
 * watch folder are renamed first (see InputNames).
 */
export function MergePairDialog({
  open,
  onOpenChange,
  firstId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  firstId?: string | null;
}) {
  const [candidates, setCandidates] = useState<MergeCandidate[] | null>(null);
  const [first, setFirst] = useState<string | null>(null);
  const [second, setSecond] = useState<string | null>(null);
  const [language, setLanguage] = useState('');
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState(false);
  const [names, setNames] = useState<MergeInputNames | null>(null);
  const [namesError, setNamesError] = useState<string | null>(null);
  const [nameValues, setNameValues] = useState<string[]>([]);
  const pairs = useAppStore((s) => s.mergePairs);
  // The files already paired with the first one: marked, and a refused one listed last
  const partners = useMemo(() => (first ? pairedPartners(pairs, first) : new Map<string, MergePair>()), [pairs, first]);
  const again = second ? partners.get(second) : undefined;

  useEffect(() => {
    if (!open) return;
    setCandidates(null);
    setFirst(firstId ?? null);
    setSecond(null);
    setLanguage('');
    setFilter('');
    mergeApi
      .listCandidates()
      .then(({ data }) => setCandidates(data))
      .catch((err) => {
        toast.error(t('Could not list the files'), {
          description: errorMessage(err),
        });
        onOpenChange(false);
      });
  }, [open, firstId, onOpenChange]);

  // The names the two files would get, once both are chosen
  useEffect(() => {
    setNames(null);
    setNamesError(null);
    setNameValues([]);
    if (!open || !first || !second) return;
    let current = true;
    mergeApi
      .inputNames([first, second])
      .then(({ data }) => {
        if (!current) return;
        setNames(data);
        setNameValues(data.files.map((f) => f.proposed ?? ''));
      })
      .catch((err) => current && setNamesError(errorMessage(err)));
    return () => {
      current = false;
    };
  }, [open, first, second]);

  // Names to rename: null where the proposed one stays (the backend proposes it again)
  const chosenNames: [string | null, string | null] | undefined =
    names && !names.again
      ? (names.files.map((f, i) =>
          f.proposed === null || (nameValues[i] ?? '').trim() === f.proposed ? null : (nameValues[i] ?? '').trim()
        ) as [string | null, string | null])
      : undefined;
  const blankName = Boolean(names && !names.again && names.files.some((f, i) => f.proposed !== null && !(nameValues[i] ?? '').trim()));

  const firstFile = candidates?.find((c) => c.id === first) ?? null;
  // The second file: the likely twin first (similar name, the other side of the Italian audio),
  // the ones already refused with the first file last
  const others = useMemo(() => {
    if (!candidates) return [];
    const query = filter.trim().toLowerCase();
    const list = candidates.filter((c) => c.id !== first && (!query || c.filename.toLowerCase().includes(query)));
    if (!firstFile) return list;
    const score = (c: MergeCandidate) =>
      likeness(firstFile.filename, c.filename) + (c.hasItalianAudio !== firstFile.hasItalianAudio ? 0.5 : 0);
    const refused = (c: MergeCandidate) => Number(partners.get(c.id)?.status === 'REFUSED');
    return [...list].sort((a, b) => refused(a) - refused(b) || score(b) - score(a));
  }, [candidates, first, firstFile, filter, partners]);

  const analyze = async () => {
    if (!first || !second) return;
    setBusy(true);
    try {
      const { data } = await mergeApi.createPair([first, second], language.trim() || undefined, chosenNames);
      await useAppStore.getState().refreshMergePair(data.id);
      toast.success(again ? t('Analysis started again') : t('Analysis started'), {
        description: again
          ? t('The two files were already a pair: Dyadrr checks it again')
          : t('Dyadrr is checking whether the two files line up'),
      });
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Could not pair the files'), {
        description: errorMessage(err),
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('Pair two files')}</DialogTitle>
          <DialogDescription>
            {t('Two rips of the same film, same cut: one with the better video, one with the Italian audio. Dyadrr tells which is which, measures how the Italian lines up with the video and says whether they can be merged. Nothing is merged yet: the files are only renamed, as shown below.')}</DialogDescription>
        </DialogHeader>

        {!candidates ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : candidates.length < 2 ? (
          <p className="py-4 text-sm text-muted-foreground">
            {t('There are not two files to pair: a file must still be on the disk, and not being uploaded.')}</p>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t('First file')}</p>
              {firstFile ? (
                <CandidateRow candidate={firstFile} selected onSelect={() => setFirst(null)} />
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto scrollbar-thin">
                  {candidates.map((c) => (
                    <CandidateRow key={c.id} candidate={c} selected={false} onSelect={() => setFirst(c.id)} />
                  ))}
                </div>
              )}
            </div>

            {firstFile && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">{t('Its twin')}</p>
                  <div className="relative w-48">
                    <Search className="absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      placeholder={t('Filter')}
                      className="h-8 pl-7 text-xs"
                    />
                  </div>
                </div>
                <div className="max-h-56 space-y-1 overflow-y-auto scrollbar-thin">
                  {others.map((c) => (
                    <CandidateRow
                      key={c.id}
                      candidate={c}
                      selected={c.id === second}
                      onSelect={() => setSecond(c.id)}
                      paired={partners.get(c.id)}
                    />
                  ))}
                  {others.length === 0 && <p className="py-2 text-xs text-muted-foreground">{t('No other file.')}</p>}
                </div>
              </div>
            )}

            {firstFile && second && (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t('File names')}</p>
                <InputNames names={names} error={namesError} values={nameValues} onChange={setNameValues} />
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t('Original language')}</p>
              <Input
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                placeholder={again ? t('As before (e.g. en, ja, fr)') : t('From TMDB (e.g. en, ja, fr)')}
                className="h-8 w-56 text-sm"
              />
              <p className="text-xs text-muted-foreground">
                {again
                  ? t('The two files are already a pair: it is analyzed again, not paired twice. Leave the language blank to keep {what}.', { what: again.originalLanguage ? t('the one it had ({originalLanguage})', { originalLanguage: again.originalLanguage }) : t('measuring on English') })
                  : t('The sync is measured on the original language when both files have it, else on English. Leave it blank to take it from TMDB.')}
              </p>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}</Button>
          <Button onClick={analyze} disabled={!first || !second || busy || blankName}>
            {busy && <Loader2 className="animate-spin" />}
            {again ? t('Analyze again') : t('Analyze')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
