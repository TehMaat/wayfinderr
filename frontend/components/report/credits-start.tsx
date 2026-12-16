'use client';

import { useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { DyadrrReport } from '@/lib/dyadrr';
import { formatMs } from '@/lib/merge';
import { markMs, refineFrames, timeline } from '@/lib/timeline';
import { cn, errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';
import { Frame, videoUpload } from './frame';
import type { SpotFiles } from './spot-clips';

/**
 * Marks the start of the end credits by hand (#164), or null to go back to the one measured:
 * saved on the pair for the merge (#175; Dyadrr's --credits-start). Absent when it cannot be done
 * now (an older Dyadrr, a pair being analyzed or merged, the merge report).
 */
export type CreditsStartSetter = (ms: number | null) => Promise<void>;

/**
 * Marks the boundaries of the film in common by hand (#168), null to go back to the one measured,
 * left out to keep the pair's: saved on the pair for the merge (#175; Dyadrr's --common-start and
 * --common-end, 0.36.0 or later). Absent when it cannot be done now.
 */
export type CommonBoundsSetter = (bounds: { commonStartMs?: number | null; commonEndMs?: number | null }) => Promise<void>;

/** The points of the film that can be marked by hand */
export type MarkKind = 'credits' | 'common-start' | 'common-end';

const KIND_LABELS: Record<MarkKind, string> = {
  'common-start': t('Film in common starts'),
  'common-end': t('Film in common ends'),
  credits: t('End credits start'),
};

const KIND_TITLES: Record<MarkKind, string> = {
  'common-start': t('Where the film in common starts'),
  'common-end': t('Where the film in common ends'),
  credits: t('Where the end credits start'),
};

const KIND_HELP: Record<MarkKind, string> = {
  'common-start': t(
    'Choose the first frame where the two files show the same film: Dyadrr looks for the film in common only from here, and the Italian starts here at the earliest. The point is saved on the pair, without an analysis: the merge uses it and checks it; on a pair that is not eligible, analyze it again with the point.'
  ),
  'common-end': t(
    'Choose the last frame where the two files show the same film: Dyadrr looks for the film in common only up to here, and the Italian stops here at the latest. The point is saved on the pair, without an analysis: the merge uses it and checks it; on a pair that is not eligible, analyze it again with the point.'
  ),
  credits: t('Choose the first frame of the end credits: the ending check and the coverage use it instead of the start Dyadrr measured. The point is saved on the pair, without an analysis: the merge uses it and checks it; on a pair that is not eligible, analyze it again with the point.'),
};

const kindAction = (kind: MarkKind, time: string) =>
  kind === 'credits'
    ? t('The end credits start at {time}', { time })
    : kind === 'common-start'
      ? t('The film in common starts at {time}', { time })
      : t('The film in common ends at {time}', { time });

/** The small flag under a frame: mark a point of the film near here */
export function MarkCreditsButton({ onClick, title = t('Mark the start of the end credits near here') }: { onClick: () => void; title?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      title={title}
      aria-label={title}
    >
      <Flag className="h-3 w-3" />
    </button>
  );
}

/**
 * The frames around one, every 5 s: the point chosen among the kinds offered (the start of the end
 * credits, #164; where the film in common starts or ends, #168) is marked at one of them, and
 * saved on the pair (#175).
 */
export function MarkPointDialog({
  report,
  files,
  atMs,
  kinds,
  initialKind,
  onMark,
  onClose,
}: {
  report: DyadrrReport;
  files: SpotFiles | null;
  atMs: number;
  kinds: MarkKind[];
  initialKind?: MarkKind;
  onMark: (kind: MarkKind, ms: number) => Promise<void>;
  onClose: () => void;
}) {
  const line = timeline(report);
  const times = line ? refineFrames(atMs, line.filmStartMs, line.filmEndMs) : [atMs];
  const [chosen, setChosen] = useState(times.includes(atMs) ? atMs : times[0]!);
  const [kind, setKind] = useState<MarkKind>(initialKind && kinds.includes(initialKind) ? initialKind : kinds[0]!);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const video = videoUpload(files);

  const mark = async () => {
    setBusy(true);
    setError(null);
    try {
      // The frames keep the report's decimals: the pair takes whole ms (#179)
      await onMark(kind, markMs(chosen));
      onClose();
    } catch (err) {
      setError(errorMessage(err, t('Could not save the point')));
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{KIND_TITLES[kind]}</DialogTitle>
          <DialogDescription>{KIND_HELP[kind]}</DialogDescription>
        </DialogHeader>
        {kinds.length > 1 && (
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t('What to mark')}>
            {kinds.map((k) => (
              <Button key={k} size="sm" variant={k === kind ? 'default' : 'outline'} className="h-7 px-2 text-xs" aria-pressed={k === kind} onClick={() => setKind(k)}>
                {KIND_LABELS[k]}
              </Button>
            ))}
          </div>
        )}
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
            {kindAction(kind, formatMs(chosen))}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The frames around one, every 5 s: the first frame of the end credits is chosen among them (#164) */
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
  return <MarkPointDialog report={report} files={files} atMs={atMs} kinds={['credits']} onMark={(_, ms) => onMark(ms)} onClose={onClose} />;
}
