'use client';

import { useState } from 'react';
import { Flag, Loader2, RotateCcw, ScanSearch } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { mergeApi } from '@/lib/api';
import { formatMs } from '@/lib/merge';
import { useAppStore, type MergePair } from '@/lib/store';
import type { SavedMarks } from '@/lib/timeline';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

const ROWS: [keyof SavedMarks, string][] = [
  ['commonStartMs', t('Film in common starts')],
  ['commonEndMs', t('Film in common ends')],
  ['creditsStartMs', t('End credits start')],
];

/** One point saved and not analyzed: where it is now, and what the last analysis used */
const rowText = (saved: number | null, analyzed: number | null, eligible: boolean) =>
  saved === null
    ? eligible
      ? t('taken back: the merge uses the one Dyadrr measures (the analysis used {time}, marked by hand)', { time: formatMs(analyzed!) })
      : t('taken back: Dyadrr measures it (the analysis used {time}, marked by hand)', { time: formatMs(analyzed!) })
    : analyzed === null
      ? formatMs(saved)
      : t('{time} (the analysis used {before})', { time: formatMs(saved), before: formatMs(analyzed) });

/**
 * The points marked by hand saved on the pair and not analyzed yet (#175): the merge uses them
 * and checks them, since Dyadrr analyzes the pair again before it merges. They can be analyzed
 * first, to see the report with them, or taken back. On a pair refused, failed or stopped they
 * are saved too, without an analysis (#194): only an eligible pair is merged, so there they are
 * tried by analyzing again, by hand.
 */
export function SavedMarksNote({ pair }: { pair: MergePair }) {
  const [busy, setBusy] = useState<'analyze' | 'back' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const analyzed = pair.analyzedMarks;
  if (!pair.marksPending || !analyzed) return null;
  const rows = ROWS.filter(([name]) => pair[name] !== analyzed[name]);
  const eligible = pair.status === 'ELIGIBLE';

  const act = async (what: 'analyze' | 'back') => {
    setBusy(what);
    setError(null);
    try {
      if (what === 'analyze') await mergeApi.analyzePair(pair.id);
      else await mergeApi.setMarks(pair.id, analyzed);
      await useAppStore.getState().refreshMergePair(pair.id);
    } catch (err) {
      setError(errorMessage(err, what === 'analyze' ? t('Could not analyze again') : t('Could not save the point')));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 rounded-md border border-info/40 bg-info/10 p-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Flag className="h-4 w-4 shrink-0 text-info" />
        {t('Points marked by hand, not analyzed yet')}
      </p>
      <ul className="space-y-0.5">
        {rows.map(([name, label]) => (
          <li key={name}>
            <span className="text-muted-foreground">{label}:</span> <span className="tabular">{rowText(pair[name], analyzed[name], eligible)}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        {eligible
          ? t('The merge uses them and checks them: Dyadrr analyzes the pair again before it merges, and stops if they make it not eligible. The report below is the one of the last analysis.')
          : t('Only an eligible pair is merged: analyze it again with these points to see whether they make it eligible. The report below is the one of the last analysis.')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy !== null} onClick={() => act('analyze')}>
          {busy === 'analyze' ? <Loader2 className="animate-spin" /> : <ScanSearch />}
          {t('Analyze with these points')}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy !== null} onClick={() => act('back')}>
          {busy === 'back' ? <Loader2 className="animate-spin" /> : <RotateCcw />}
          {t('Take them back')}
        </Button>
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
    </div>
  );
}
