import * as React from 'react';
import { MonitorPlay } from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

/** Which file of a pair: the better video (reference) or the Italian one (donor) */
export type SourceRoleKind = 'video' | 'italian';

/** The Italian flag, three bands: the colours say «Italian» without the green of a finished state */
export function ItalianFlag({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 3 2" aria-hidden="true" className={cn('h-2.5 w-3.5 shrink-0 overflow-hidden rounded-[2px] ring-1 ring-border', className)}>
      <rect width="1" height="2" x="0" fill="#009246" />
      <rect width="1" height="2" x="1" fill="#ffffff" />
      <rect width="1" height="2" x="2" fill="#ce2b37" />
    </svg>
  );
}

/**
 * The role of a file in a pair (issue #204): the better video with its icon on blue, the
 * Italian with the flag on neutral grey. One look in Merge, the reports and the plan.
 * children replace the label ("Italian at the offset S"); variant changes the tone of a
 * column that is not the plain role (the Italian where a point matched elsewhere).
 */
export function SourceRole({
  role,
  variant,
  className,
  children,
}: {
  role: SourceRoleKind;
  variant?: BadgeProps['variant'];
  className?: string;
  children?: React.ReactNode;
}) {
  const video = role === 'video';
  return (
    <Badge variant={variant ?? (video ? 'info' : 'secondary')} className={cn(!video && !variant && 'text-foreground', className)}>
      {video ? <MonitorPlay /> : <ItalianFlag />}
      <span className="truncate">{children ?? (video ? t('Video') : t('Italian'))}</span>
    </Badge>
  );
}
