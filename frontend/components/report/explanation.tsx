'use client';

import { useState } from 'react';
import { ChevronDown, ChevronRight, Lightbulb } from 'lucide-react';
import { CODE_MEANINGS, withClock } from '@/lib/dyadrr';
import { explained, type Explanation } from '@/lib/explain';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

// What a refusal or a warning of Dyadrr means for the film (issue #192): the sentence and the
// advice in front, the code's meaning and Dyadrr's technical message in a detail that opens.
// Without an explanation (Dyadrr before 0.39.0) the technical message shows as before.

export function ExplainedCode({
  code,
  message,
  explanation,
  className,
  size = 'sm',
}: {
  code: string;
  message: string;
  explanation?: Explanation | null;
  className?: string;
  size?: 'sm' | 'xs';
}) {
  const e = explained(explanation);
  const meaning = CODE_MEANINGS[code];
  if (!e) return <p className={cn('wrap-break-word', className)}>{withClock(message)}</p>;
  return (
    <div className={cn('space-y-1', className)}>
      <p className={cn('wrap-break-word', size === 'xs' ? 'text-xs' : 'text-sm')}>{e.text}</p>
      {e.advice && (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="wrap-break-word">{e.advice}</span>
        </p>
      )}
      <TechnicalDetail>
        {meaning && <p>{meaning}</p>}
        <p className="wrap-break-word font-mono">
          {code}: {withClock(message)}
        </p>
      </TechnicalDetail>
    </div>
  );
}

/** Dyadrr's summary of an eligible pair, in the interface language */
export function SummaryLine({ summary, className }: { summary?: Explanation | null; className?: string }) {
  const e = explained(summary);
  if (!e) return null;
  return <p className={cn('wrap-break-word text-sm', className)}>{e.text}</p>;
}

function TechnicalDetail({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-[11px] text-muted-foreground">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-1 hover:text-foreground"
      >
        {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {t('Technical detail')}
      </button>
      {open && <div className="mt-1 space-y-0.5 border-l pl-2">{children}</div>}
    </div>
  );
}
