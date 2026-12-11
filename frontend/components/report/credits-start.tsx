'use client';

import { useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { DyadrrReport } from '@/lib/dyadrr';
import { formatMs } from '@/lib/merge';
import { refineFrames, timeline } from '@/lib/timeline';
import { cn, errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Frame, videoUpload } from './frame';
import type { SpotFiles } from './spot-clips';

/**
 * Marks the start of the end credits by hand (#164), or null to go back to the one measured:
 * the pair is analyzed again with it (Dyadrr's --credits-start). Absent when it cannot be done
 * now (an older Dyadrr, a pair being analyzed or merged, the merge report).
 */
export type CreditsStartSetter = (ms: number | null) => Promise<void>;

/** The small flag under a frame: mark the start of the end credits near here */
export function MarkCreditsButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      title={t('Mark the start of the end credits near here')}
      aria-label={t('Mark the start of the end credits near here')}
    >
      <Flag className="h-3 w-3" />
    </button>
  );
}

/**
 * The frames around one, every 5 s: the first frame of the end credits is chosen among them, and
 * the pair is analyzed again with it (#164).
 */
export function CreditsStartDialog({
  report,
  files,
  atMs,
  onMark,
  onClose,
}: {
  report: DyadrrReport;
  files: SpotFiles | null;
  atMs: number;
  onMark: CreditsStartSetter;
  onClose: () => void;
}) {
  const line = timeline(report);
  const times = line ? refineFrames(atMs, line.filmStartMs, line.filmEndMs) : [atMs];
  const [chosen, setChosen] = useState(times.includes(atMs) ? atMs : times[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = videoUpload(files);

  const mark = async () => {
    setBusy(true);
    setError(null);
    try {
      await onMark(chosen);
      onClose();
    } catch (err) {
      setError(errorMessage(err, t('Could not analyze again')));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('Where the end credits start')}</DialogTitle>
          <DialogDescription>
            {t('Choose the first frame of the end credits. Dyadrr analyzes the pair again from it: the ending check and the coverage use it instead of the start it measured.')}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {times.map((ms) => (
            <button
              key={ms}
              type="button"
              onClick={() => setChosen(ms)}
              aria-pressed={ms === chosen}
              className={cn('rounded-md p-1 text-left', ms === chosen ? 'bg-primary/15 ring-2 ring-primary' : 'hover:bg-accent/50')}
            >
              <Frame upload={video} atMs={ms} caption={formatMs(ms)} />
            </button>
          ))}
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t('Cancel')}
          </Button>
          <Button onClick={mark} disabled={busy}>
            <Flag />
            {t('The end credits start at {time}', { time: formatMs(chosen) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
