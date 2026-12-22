'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { MergeTracks } from '@/components/merge-tracks';
import { InfoHint } from '@/components/ui/info-hint';
import { Input } from '@/components/ui/input';
import { mergeApi } from '@/lib/api';
import { choiceValueHint, choiceValueLabel, fileName, formatMs, MERGE_CHOICES } from '@/lib/merge';
import { answeredChoices, type MergeTracks as Tracks, type TrackPicks } from '@/lib/merge-tracks';
import { useAppStore, type MergeInputsAfter, type MergePair } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { t, tn } from '@/lib/i18n';

interface Existing {
  fileName: string;
  existsLocally: boolean;
  existsOnServer: boolean;
}

const conflictOf = (err: unknown): Existing | null => {
  const data = (err as { response?: { status?: number; data?: Record<string, unknown> } })?.response;
  if (data?.status !== 409 || data.data?.code !== 'OUTPUT_EXISTS') return null;
  return {
    fileName: String(data.data.fileName ?? ''),
    existsLocally: Boolean(data.data.existsLocally),
    existsOnServer: Boolean(data.data.existsOnServer),
  };
};

/**
 * The merge, once the analysis passed: the choices it left pending (with what each value
 * does), the tracks it gets (#253), the merged file's name (the film's usual name), and, when a file with that name
 * is already there, whether to replace it or stop to check.
 */
export function MergeConfirmDialog({
  pair,
  open,
  onOpenChange,
}: {
  pair: MergePair;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  // The tracks of the two files (null: Dyadrr is too old to choose them), and those chosen by hand (#253)
  const [tracks, setTracks] = useState<Tracks | null>(null);
  const [picks, setPicks] = useState<TrackPicks>({});
  const [tracksOpen, setTracksOpen] = useState(false);
  // The tracks chosen by hand answer the choices about them
  const answered = answeredChoices(picks);
  const choices = (pair.summary?.choices ?? []).filter((c) => !answered.includes(c.name));
  const pending = choices.filter((c) => c.status === 'pending');
  const decided = choices.filter((c) => c.status === 'decided');
  const [name, setName] = useState('');
  const [inputsAfter, setInputsAfter] = useState<MergeInputsAfter>('keep');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<Existing | null>(null);

  useEffect(() => {
    if (!open) return;
    setValues({});
    setTracks(null);
    setPicks({});
    setTracksOpen(false);
    setExisting(null);
    setLoading(true);
    mergeApi
      .mergePreview(pair.id)
      .then(({ data }) => {
        setName(data.outputName);
        setInputsAfter(data.inputsAfter);
        setTracks(data.tracks ?? null);
        if (data.existsLocally || data.existsOnServer) {
          setExisting({
            fileName: `${data.outputName}.mkv`,
            existsLocally: data.existsLocally,
            existsOnServer: data.existsOnServer,
          });
        }
      })
      .catch((err) => toast.error(t('Could not prepare the merge'), { description: errorMessage(err) }))
      .finally(() => setLoading(false));
  }, [open, pair.id]);

  const inputs = [pair.fileA, pair.fileB];
  const roles = pair.summary?.roles;
  const missing = pending.filter((c) => !values[c.name]);

  const merge = async (replaceExisting: boolean) => {
    setBusy(true);
    try {
      await mergeApi.mergePair(pair.id, {
        choices: Object.fromEntries(Object.entries(values).filter(([choice]) => !answered.includes(choice))),
        ...(answered.length > 0 ? { tracks: picks } : {}),
        outputName: name,
        replaceExisting,
      });
      await useAppStore.getState().refreshMergePair(pair.id);
      toast.success(t('Merge started'), { description: `${name}.mkv` });
      onOpenChange(false);
    } catch (err) {
      const conflict = conflictOf(err);
      if (conflict) setExisting(conflict);
      else toast.error(t('Could not start the merge'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* Wider with the tracks open: the two files side by side (#261) */}
      <DialogContent className={cn(tracks ? 'max-w-2xl' : 'max-w-lg', tracksOpen && 'lg:max-w-5xl')}>
        <DialogHeader>
          <DialogTitle>{t('Merge')}</DialogTitle>
          <DialogDescription>
            {t('Dyadrr checks that nothing changed since the analysis, adds the Italian audio and subtitles to the better video without re-encoding, and verifies the result. The merged file is then held until you upload it, or goes to the upload queue, as the merge settings say.')}</DialogDescription>
        </DialogHeader>
        {pair.marksPending && (
          <p className="rounded-md border border-info/40 bg-info/10 p-2 text-xs">
            {t('Points marked by hand are saved and not analyzed yet: Dyadrr analyzes the pair with them before it merges, and stops if they make it not eligible or need a choice not made here. The choices below are those of the last analysis.')}
          </p>
        )}

        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {pending.map((c) => (
              <div key={c.name} className="space-y-1.5">
                <p className="text-sm font-medium">{MERGE_CHOICES[c.name]?.label ?? c.name}</p>
                <div role="radiogroup" aria-label={MERGE_CHOICES[c.name]?.label ?? c.name} className="space-y-1">
                  {c.effects.map((e) => {
                    const hint = choiceValueHint(c.name, e.value);
                    return (
                      <div
                        key={e.value}
                        className={cn(
                          'flex items-start rounded-md border pr-3 transition-colors',
                          values[c.name] === e.value ? 'border-primary bg-primary/10' : 'hover:bg-accent'
                        )}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={values[c.name] === e.value}
                          onClick={() => setValues({ ...values, [c.name]: e.value })}
                          className="flex min-w-0 flex-1 flex-col items-start px-3 py-2 text-left text-xs"
                        >
                          <span className="text-sm text-foreground">{choiceValueLabel(c.name, e.value)}</span>
                          <span className="text-muted-foreground">
                            {t('Italian')}{' '}{formatMs(e.italianStartMs)} – {formatMs(e.italianEndMs)}
                            {e.warnings.length > 0 && ` · ${e.warnings.join(', ')}`}
                          </span>
                        </button>
                        {hint && (
                          <InfoHint label={t('What “{choiceValueLabel}” does', { choiceValueLabel: choiceValueLabel(c.name, e.value) })} className="mt-2.5">
                            {hint}
                          </InfoHint>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {decided.length > 0 && (
              <p className="text-xs text-muted-foreground">
                {t('Set in the merge settings:')}{' '}
                {decided
                  .map((c) => `${MERGE_CHOICES[c.name]?.label ?? c.name}: ${choiceValueLabel(c.name, c.value)}`)
                  .join(' · ')}
              </p>
            )}

            {tracks && roles && (
              <MergeTracks
                tracks={tracks}
                files={{ reference: inputs[roles.reference], donor: inputs[roles.donor] }}
                picks={picks}
                choices={values}
                onChange={setPicks}
                open={tracksOpen}
                onOpenChange={setTracksOpen}
              />
            )}

            <div className="space-y-1.5">
              <p className="text-sm font-medium">{t('Merged file')}</p>
              <div className="flex items-center gap-1">
                <Input
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setExisting(null);
                  }}
                  className="h-8 text-sm"
                />
                <span className="text-sm text-muted-foreground">{t('.mkv')}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {t('In the watch folder, next to')}{' '}{fileName(pair.fileA)} {' '}{t('and')}{' '}{fileName(pair.fileB)}.{' '}
                {inputsAfter === 'delete'
                  ? t('Once verified, those two files are deleted (the ones in the watch folder).')
                  : t('Those two files are kept: delete them later.')}
              </p>
            </div>

            {existing && (
              <div className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  <span className="font-medium">{existing.fileName}</span> {' '}{t('is already')}{' '}
                  {existing.existsLocally && existing.existsOnServer
                    ? t('in the watch folder and on a server')
                    : existing.existsLocally
                      ? t('in the watch folder')
                      : t('on a server')}
                  {t('. Replace it (')}{existing.existsLocally ? t('the local file is deleted') : ''}
                  {existing.existsLocally && existing.existsOnServer ? ', ' : ''}
                  {existing.existsOnServer ? t('the upload replaces the one on the server') : ''}{t('), or stop to check.')}</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {existing ? t('Stop to check') : t('Cancel')}
          </Button>
          {existing ? (
            <Button
              variant="destructive"
              onClick={() => merge(true)}
              disabled={busy || loading || missing.length > 0 || !name.trim()}
            >
              {busy && <Loader2 className="animate-spin" />}
              {t('Replace and merge')}</Button>
          ) : (
            <Button onClick={() => merge(false)} disabled={busy || loading || missing.length > 0 || !name.trim()}>
              {busy && <Loader2 className="animate-spin" />}
              {missing.length > 0 ? tn(missing.length, 'Choose one more', 'Choose {n} more') : t('Merge')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
