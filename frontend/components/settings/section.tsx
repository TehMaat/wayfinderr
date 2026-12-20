'use client';

// A section of the Settings page (issue #223): a title, what it is for, its fields and its buttons.
import { Card } from '@/components/ui/card';

export function SettingsSection({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <Card className="space-y-4 p-5">
      <div className="space-y-1">
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
      {footer && <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">{footer}</div>}
    </Card>
  );
}
