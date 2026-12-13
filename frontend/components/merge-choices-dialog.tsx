'use client';

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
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
import { InfoHint } from '@/components/ui/info-hint';
import { mergeApi } from '@/lib/api';
import { ASK_EACH_TIME, INPUTS_AFTER, MERGE_CHOICES, MERGED_UPLOAD, MERGE_SETTING_CHOICE_NAMES, VIDEO_CHECKS } from '@/lib/merge';
import type { MergeChoiceSettings, MergeInputsAfter, MergeMergedUpload, MergeVideoCheck } from '@/lib/store';
import { cn, errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** One segmented control: each value, or "Ask each time", with an (i) saying what it does */
function ChoiceButtons({
  options,
  value,
  onChange,
  ask = true,
  label,
}: {
  options: { value: string; label: string; hint: string }[];
  value: string;
  onChange: (v: string) => void;
  ask?: boolean;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1">
      {[...options, ...(ask ? [ASK_EACH_TIME] : [])].map((o) => (
        <div
          key={o.value}
          className={cn(
            'flex items-center rounded-md border pr-2 text-xs transition-colors',
            value === o.value ? 'border-primary bg-primary/10 text-foreground' : 'text-muted-foreground hover:bg-accent'
          )}
        >
          <button
            type="button"
            role="radio"
            aria-checked={value === o.value}
            onClick={() => onChange(o.value)}
            className="py-1 pl-2.5 pr-1.5"
          >
            {o.label}
          </button>
          <InfoHint label={t('What “{label}” does', { label: o.label })}>{o.hint}</InfoHint>
        </div>
      ))}
    </div>
  );
}

/**
 * Dyadrr's four choices: a fixed value passed to every analysis and merge, or asked
 * each time (left pending by the analysis, chosen before the merge). Also what happens
 * to the two files after a merge, how the merged file is uploaded (#172) and Dyadrr's video
 * check (#138).
 */
export function MergeChoicesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [choices, setChoices] = useState<MergeChoiceSettings | null>(null);
  const [inputs, setInputs] = useState<MergeInputsAfter>('keep');
  const [mergedUpload, setMergedUpload] = useState<MergeMergedUpload>('manual');
  const [videoCheck, setVideoCheck] = useState<MergeVideoCheck>('off');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChoices(null);
    mergeApi
      .getSettings()
      .then(({ data }) => {
        setChoices(data.choices);
        setInputs(data.inputs);
        setMergedUpload(data.mergedUpload ?? 'manual');
        setVideoCheck(data.videoCheck ?? 'off');
      })
      .catch((err) => {
        toast.error(t('Could not read the choices'), {
          description: errorMessage(err),
        });
        onOpenChange(false);
      });
  }, [open, onOpenChange]);

  const save = async () => {
    if (!choices) return;
    setSaving(true);
    try {
      await mergeApi.saveSettings({ choices, inputs, mergedUpload, videoCheck });
      toast.success(t('Choices saved'), {
        description: t('Used by the next analyses'),
      });
      onOpenChange(false);
    } catch (err) {
      toast.error(t('Could not save the choices'), {
        description: errorMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Merge choices')}</DialogTitle>
          <DialogDescription>
            {t('Some pairs need a decision. A fixed value is used for every pair; with “Ask each time” the analysis shows what each value would do, and you choose before the merge.')}</DialogDescription>
        </DialogHeader>
        {!choices ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <div className="space-y-4">
            {MERGE_SETTING_CHOICE_NAMES.map((name) => (
              <div key={name} className="space-y-1.5">
                <div>
                  <p className="text-sm font-medium">{MERGE_CHOICES[name].label}</p>
                  <p className="text-xs text-muted-foreground">{MERGE_CHOICES[name].when}</p>
                </div>
                <ChoiceButtons
                  label={MERGE_CHOICES[name].label}
                  options={MERGE_CHOICES[name].values}
                  value={choices[name]}
                  onChange={(value) => setChoices({ ...choices, [name]: value })}
                />
              </div>
            ))}
            <div className="space-y-1.5 border-t pt-4">
              <div>
                <p className="text-sm font-medium">{t('The two files after a merge')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('Once the merged file is verified. Files in the downloads are never deleted: they belong to the torrent client.')}</p>
              </div>
              <ChoiceButtons
                ask={false}
                label={t('The two files after a merge')}
                options={INPUTS_AFTER}
                value={inputs}
                onChange={(value) => setInputs(value as MergeInputsAfter)}
              />
            </div>
            <div className="space-y-1.5 border-t pt-4">
              <div>
                <p className="text-sm font-medium">{t('The merged file')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('Once it is verified and the watch folder picks it up.')}</p>
              </div>
              <ChoiceButtons
                ask={false}
                label={t('The merged file')}
                options={MERGED_UPLOAD}
                value={mergedUpload}
                onChange={(value) => setMergedUpload(value as MergeMergedUpload)}
              />
            </div>
            <div className="space-y-1.5 border-t pt-4">
              <div>
                <p className="text-sm font-medium">{t('Video check')}</p>
                <p className="text-xs text-muted-foreground">
                  {t('When the checkpoints disagree, the scene cuts of the two videos tell whether the film is the same at a constant offset. It decodes the video in 12 windows of a minute: minutes more on a machine with few CPUs and no hardware decoding.')}</p>
              </div>
              <ChoiceButtons
                ask={false}
                label={t('Video check')}
                options={VIDEO_CHECKS}
                value={videoCheck}
                onChange={(value) => setVideoCheck(value as MergeVideoCheck)}
              />
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t('Cancel')}</Button>
          <Button onClick={save} disabled={!choices || saving}>
            {saving && <Loader2 className="animate-spin" />}
            {t('Save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
