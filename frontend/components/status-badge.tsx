import {
  CheckCircle2,
  CircleDashed,
  CirclePause,
  CircleStop,
  Clock,
  Combine,
  Hourglass,
  Merge,
  Loader2,
  PackageOpen,
  ScanSearch,
  SkipForward,
  TriangleAlert,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import type { RipStatus, UploadStatus } from '@/lib/store';
import { cn } from '@/lib/utils';
import { t } from '@/lib/i18n';

export const STATUS_META: Record<
  UploadStatus,
  { label: string; icon: LucideIcon; variant: NonNullable<BadgeProps['variant']>; color: string }
> = {
  UPLOADING: { label: t('Uploading'), icon: Loader2, variant: 'default', color: 'text-primary' },
  QUEUED: { label: t('Queued'), icon: Clock, variant: 'info', color: 'text-info' },
  PENDING: { label: t('Analyzing'), icon: CircleDashed, variant: 'secondary', color: 'text-muted-foreground' },
  COMPLETED: { label: t('Completed'), icon: CheckCircle2, variant: 'success', color: 'text-success' },
  FAILED: { label: t('Failed'), icon: XCircle, variant: 'destructive', color: 'text-destructive' },
  CANCELLED: { label: t('Stopped'), icon: CircleStop, variant: 'secondary', color: 'text-muted-foreground' },
  SKIPPED: { label: t('Skipped'), icon: SkipForward, variant: 'warning', color: 'text-warning' },
  PAUSED: { label: t('Waits for you'), icon: CirclePause, variant: 'warning', color: 'text-warning' },
  HELD: { label: t('Held for merge'), icon: Merge, variant: 'info', color: 'text-info' },
  MERGED: { label: t('Merged'), icon: Merge, variant: 'success', color: 'text-success' },
};

export function StatusBadge({ status, className }: { status: UploadStatus; className?: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.PENDING;
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} className={className}>
      <Icon className={cn(status === 'UPLOADING' && 'animate-spin')} />
      {meta.label}
    </Badge>
  );
}

export const RIP_STATUS_META: Record<
  RipStatus,
  { label: string; icon: LucideIcon; variant: NonNullable<BadgeProps['variant']>; color: string }
> = {
  WAITING: { label: t('Downloading'), icon: Hourglass, variant: 'secondary', color: 'text-muted-foreground' },
  QUEUED: { label: t('Queued'), icon: Clock, variant: 'info', color: 'text-info' },
  UNPACKING: { label: t('Unpacking'), icon: PackageOpen, variant: 'default', color: 'text-primary' },
  SCANNING: { label: t('Scanning'), icon: ScanSearch, variant: 'default', color: 'text-primary' },
  RIPPING: { label: t('Ripping'), icon: Loader2, variant: 'default', color: 'text-primary' },
  JOINING: { label: t('Joining'), icon: Combine, variant: 'default', color: 'text-primary' },
  DONE: { label: t('Done'), icon: CheckCircle2, variant: 'success', color: 'text-success' },
  NEEDS_ATTENTION: { label: t('Needs attention'), icon: TriangleAlert, variant: 'warning', color: 'text-warning' },
  FAILED: { label: t('Failed'), icon: XCircle, variant: 'destructive', color: 'text-destructive' },
  SKIPPED: { label: t('Skipped'), icon: SkipForward, variant: 'secondary', color: 'text-muted-foreground' },
};

export function RipStatusBadge({ status, className }: { status: RipStatus; className?: string }) {
  const meta = RIP_STATUS_META[status] ?? RIP_STATUS_META.QUEUED;
  const Icon = meta.icon;
  return (
    <Badge variant={meta.variant} className={className}>
      <Icon className={cn(status === 'RIPPING' && 'animate-spin', (status === 'SCANNING' || status === 'UNPACKING') && 'animate-pulse')} />
      {meta.label}
    </Badge>
  );
}
