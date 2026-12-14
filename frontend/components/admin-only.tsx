'use client';

import { ShieldAlert } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useIsAdmin } from '@/lib/auth';
import { t } from '@/lib/i18n';

/** A page for administrators only (issue #183): the others see why it is empty. */
export function AdminOnly({ children }: { children: React.ReactNode }) {
  const admin = useIsAdmin();
  if (admin) return <>{children}</>;
  return (
    <div className="mx-auto max-w-7xl p-4 md:p-6">
      <Card>
        <EmptyState
          icon={ShieldAlert}
          title={t('Only for administrators')}
          description={t('Ask an administrator of this Wayfinderr to change users or access settings.')}
        />
      </Card>
    </div>
  );
}
