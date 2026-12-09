'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { mergeApi } from '@/lib/api';
import { useAppStore, type MergeInputNow, type MergeInputState, type MergePair } from '@/lib/store';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

// Why a file cannot be chosen: said next to it
const WHY: Partial<Record<MergeInputState, string>> = {
  deleted: t('Already deleted'),
  seeding: t('A film released locally seeds from it: never deleted'),
  downloads: t('Not in the watch folder: the downloads belong to the torrent client'),
  removed: t('Its upload was removed from the history'),
  moved: t('Its upload is another file now'),
};
const deletable = (input: MergeInputNow) => input.state === 'present' || input.state === 'missing';

/** A merged pair has files left to delete: one of the two in the watch folder, not deleted yet */
export const hasFilesToDelete = (pair: MergePair) =>
  pair.status === 'MERGED' && (pair.inputFiles ?? []).some((f) => f.where === 'watch' && !f.deletedAt);

/**
 * "Delete files…" on a merged pair (issue #144): the two files it was merged from, kept
 * after the merge, to tick (one, the other or both). The ones that cannot go are greyed
 * out with the reason. `initial`: the file ticked when it opens (from its upload's page).
 */
export function DeleteInputsDialog({
  pair,
  open,
  onOpenChange,
  initial,
}: {
  pair: MergePair;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: string;
}) {
  const [inputs, setInputs] = useState<MergeInputNow[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setInputs(null);
    mergeApi
      .pairInputs(pair.id)
      .then(({ data }) => {
        if (!alive) return;
        setInputs(data);
        const can = data.filter(deletable).map((i) => i.uploadId);
        setChosen(initial ? can.filter((id) => id === initial) : can);
      })
      .catch((err) => {
        toast.error(t('Could not read the files of the pair'), { description: errorMessage(err) });
        onOpenChange(false);
      });
    return () => {
      alive = false;
    };
  }, [open, pair.id, initial, onOpenChange]);

  const toggle = (id: string, on: boolean) => setChosen((c) => (on ? [...c, id] : c.filter((x) => x !== id)));

  const confirm = async () => {
    setBusy(true);
    try {
      const { data } = await mergeApi.deleteInputs(pair.id, chosen);
      const store = useAppStore.getState();
      store.refreshMergePair(data.id);
      chosen.forEach((id) => store.refreshUpload(id));
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Could not delete the files'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Delete the files of the merge?')}</DialogTitle>
          <DialogDescription>
            {t('The files ticked are deleted from the watch folder. The merged file stays, and so does a copy already on a server.')}
          </DialogDescription>
        </DialogHeader>
        {!inputs ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <ul className="space-y-2">
            {inputs.map((input) => {
              const can = deletable(input);
              return (
                <li key={input.side} className="rounded-md border border-border/60 p-3">
                  <label className={`flex items-start gap-3 ${can ? 'cursor-pointer' : 'cursor-not-allowed'}`}>
                    <Checkbox
                      className="mt-0.5"
                      checked={chosen.includes(input.uploadId)}
                      disabled={!can || busy}
                      onChange={(e) => toggle(input.uploadId, e.target.checked)}
                    />
                    <span className="min-w-0 space-y-0.5">
                      <span className={`block break-all text-sm font-medium ${can ? '' : 'text-muted-foreground'}`}>{input.filename}</span>
                      {input.state === 'missing' && (
                        <span className="block text-xs text-muted-foreground">{t('Already gone from the watch folder: only recorded as deleted')}</span>
                      )}
                      {can && input.uploadStatus === 'COMPLETED' && (
                        <span className="block text-xs text-muted-foreground">{t('Already on a server: only the copy here goes')}</span>
                      )}
                      {!can && WHY[input.state] && <span className="block text-xs text-muted-foreground">{WHY[input.state]}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={busy || chosen.length === 0}>
            {busy && <Loader2 className="animate-spin" />}
            {chosen.length === 2 ? t('Delete both') : t('Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
