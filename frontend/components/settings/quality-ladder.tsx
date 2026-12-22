'use client';

// The ladders of the qualities (issue #219) on the Settings page: steps "resolution type", best
// first, to move, remove and add. Saved as text ("2160p Remux, 1080p Remux") with the other
// publishing settings; the backend checks it and writes it the usual way.
import { useState } from 'react';
import { ArrowDown, ArrowUp, Lock, Plus, RotateCcw, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label, Select } from '@/components/ui/input';
import type { SettingView } from '@/lib/publish';
import { t } from '@/lib/i18n';

/** The types a step can name, only the acceptable ones (issue #228; a Full Disc counts as a Remux), and the resolutions, best first. */
export const LADDER_TYPES = ['Remux', 'WEB-DL'] as const;
export const LADDER_RESOLUTIONS = ['4320p', '2160p', '1080p', '720p', '576p', '480p'] as const;

/** The default ladders, as the backend has them. */
export const DEFAULT_LADDERS: Record<string, string> = {
  QUALITY_LADDER_MOVIES: '2160p Remux, 1080p Remux, 2160p WEB-DL, 1080p WEB-DL',
  QUALITY_LADDER_SERIES: '2160p WEB-DL, 1080p WEB-DL',
};

/** The steps of a ladder's text, as written. */
export const ladderSteps = (text: string): string[] =>
  text
    .split(/[,\n>]+/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);

export const ladderValue = (steps: string[]) => steps.join(', ');

export function LadderEditor({
  s,
  label,
  hint,
  value,
  onChange,
}: {
  s: SettingView;
  label: string;
  hint: string;
  /** The text typed, else the one saved. */
  value: string;
  onChange: (v: string) => void;
}) {
  const steps = ladderSteps(value);
  const [res, setRes] = useState<string>('1080p');
  const [type, setType] = useState<string>('WEB-DL');
  const step = `${res} ${type}`;
  const there = steps.some((x) => x.toLowerCase() === step.toLowerCase());
  const set = (next: string[]) => onChange(ladderValue(next));
  const move = (i: number, by: number) => {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    set(next);
  };
  const id = `setting-${s.key}`;

  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-type`} className="flex items-center gap-1.5 leading-4">
        {label}
        {s.locked && (
          <Badge variant="outline" className="gap-1">
            <Lock />
            {t('from the environment')}
          </Badge>
        )}
      </Label>
      <ol className="divide-y rounded-md border">
        {steps.map((x, i) => (
          <li key={`${x}-${i}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
            <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="flex-1 font-medium">{x}</span>
            {!s.locked && (
              <span className="flex items-center">
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => move(i, -1)} disabled={i === 0} aria-label={t('Move up')}>
                  <ArrowUp />
                </Button>
                <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={t('Move down')}>
                  <ArrowDown />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7"
                  onClick={() => set(steps.filter((_, j) => j !== i))}
                  disabled={steps.length === 1}
                  aria-label={t('Remove the step {step}', { step: x })}
                >
                  <X />
                </Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      {!s.locked && (
        <div className="flex flex-wrap items-center gap-2">
          <Select aria-label={t('Resolution')} value={res} onChange={(e) => setRes(e.target.value)} className="w-24">
            {LADDER_RESOLUTIONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
          <Select id={`${id}-type`} aria-label={t('Type')} value={type} onChange={(e) => setType(e.target.value)} className="w-28">
            {LADDER_TYPES.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
          <Button variant="outline" size="sm" onClick={() => set([...steps, step])} disabled={there}>
            <Plus />
            {t('Add the step')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_LADDERS[s.key] ?? '')} disabled={value === DEFAULT_LADDERS[s.key]} className="ml-auto">
            <RotateCcw />
            {t('Back to the default')}
          </Button>
        </div>
      )}
      <p className="text-[11px] text-muted-foreground">
        {s.key} · {hint}
      </p>
    </div>
  );
}
