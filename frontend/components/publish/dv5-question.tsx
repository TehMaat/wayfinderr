'use client';

import { useState } from 'react';
import { Hourglass, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { t, tr } from '@/lib/i18n';

/**
 * The two answers for a file in Dolby Vision profile 5 that is not to be joined (issue #286), of a film
 * or of a season. problem: why its HDR10 version cannot be waited for, "" when it can.
 */
export function Dv5Answers({ problem, onAnswer }: { problem: string; onAnswer: (wait: boolean) => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  const answer = async (wait: boolean) => {
    setBusy(true);
    await onAnswer(wait).finally(() => setBusy(false));
  };
  const wait = (
    <Button size="sm" disabled={busy || Boolean(problem)} onClick={() => answer(true)}>
      <Hourglass />
      {t('Wait for the HDR10 version')}
    </Button>
  );
  return (
    <div className="flex shrink-0 flex-wrap gap-2">
      {problem ? (
        <Tooltip content={tr(problem)}>
          <span>{wait}</span>
        </Tooltip>
      ) : (
        wait
      )}
      <Button size="sm" variant="outline" disabled={busy} onClick={() => answer(false)}>
        <Play />
        {t('Publish it as it is')}
      </Button>
    </div>
  );
}

/** Under the question, why only one of the two answers can be given. */
export function Dv5Problem({ problem }: { problem: string }) {
  if (!problem) return null;
  return <span className="block text-xs text-muted-foreground">{t('Its HDR10 version cannot be waited for: {reason}', { reason: tr(problem) })}</span>;
}
