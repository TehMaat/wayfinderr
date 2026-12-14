'use client';

import { useCallback, useEffect, useState } from 'react';
import { Clock, Loader2, Lock, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { AdminOnly } from '@/components/admin-only';
import { PageHeader } from '@/components/page-header';
import { accessApi, type AccessSetting, type AccessSettings } from '@/lib/api';
import { errorMessage } from '@/lib/utils';
import { t } from '@/lib/i18n';

type Field = keyof AccessSettings;
type Draft = Partial<Record<Field, string>>;

/** Where a value comes from: compose (read only here), saved here, or the default. */
function SourceBadge({ setting }: { setting: AccessSetting }) {
  if (setting.source === 'env') {
    return (
      <Badge variant="warning" className="gap-1">
        <Lock className="h-3 w-3" />
        {t('Set in compose')} <code className="font-mono">{setting.env}</code>
      </Badge>
    );
  }
  if (setting.source === 'gui') return <Badge variant="info">{t('Saved here')}</Badge>;
  return <Badge variant="secondary">{t('Default')}</Badge>;
}

/** One setting: its label, where its value comes from, the control, and what it does. */
function SettingRow({
  id,
  label,
  setting,
  onDefault,
  children,
  hint,
}: {
  id: string;
  label: string;
  setting: AccessSetting;
  onDefault: () => void;
  children: React.ReactNode;
  hint: React.ReactNode;
}) {
  return (
    <div className="grid gap-2 border-t px-4 py-4 first:border-t-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:gap-6">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <Label htmlFor={id}>{label}</Label>
          <SourceBadge setting={setting} />
        </div>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">{children}</div>
        {setting.source === 'gui' && (
          <Button type="button" variant="ghost" size="sm" onClick={onDefault}>
            <RotateCcw />
            {t('Default')}</Button>
        )}
      </div>
      {setting.source === 'env' && (
        <p className="text-[11px] text-muted-foreground md:col-span-2">
          {t('Compose always wins: change {env} in the .env file and restart the backend, or remove it to set the value here.', { env: setting.env })}
        </p>
      )}
    </div>
  );
}

function AccessForm() {
  const [settings, setSettings] = useState<AccessSettings | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    accessApi
      .get()
      .then(({ data }) => {
        setSettings(data);
        setDraft({});
      })
      .catch((err) => setError(errorMessage(err, t('Could not load the access settings'))));
  }, []);

  useEffect(() => load(), [load]);

  const value = (field: Field) => draft[field] ?? settings?.[field].value ?? '';
  const changed = Object.entries(draft).some(([field, v]) => v !== settings?.[field as Field].value);

  const save = async (values: Draft) => {
    setBusy(true);
    try {
      const { data } = await accessApi.save(values);
      setSettings(data);
      setDraft({});
      toast.success(t('Access settings saved'), { description: t('A new duration applies at once, also to the sessions already open.') });
    } catch (err) {
      toast.error(t('Could not save the access settings'), { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Card className="p-4 text-sm text-destructive">{error}</Card>;
  if (!settings) return <Skeleton className="h-48" />;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save(Object.fromEntries(Object.entries(draft).filter(([field]) => settings[field as Field].source !== 'env')));
      }}
      className="space-y-4"
    >
      <Card>
        <div className="flex items-center gap-3 border-b px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            <Clock className="h-4 w-4" />
          </div>
          <div>
            <p className="font-semibold">{t('Session')}</p>
            <p className="text-xs text-muted-foreground">{t('How long a sign-in lasts, for every user. API keys never expire.')}</p>
          </div>
        </div>
        <SettingRow
          id="access-ttl"
          label={t('Session duration')}
          setting={settings.sessionTtl}
          onDefault={() => save({ sessionTtl: '' })}
          hint={t('A number and m, h or d: 30m, 12h, 7d (from 5m to 365d). A shorter one also ends the sessions already open that are older.')}
        >
          <Input
            id="access-ttl"
            value={value('sessionTtl')}
            onChange={(e) => setDraft((d) => ({ ...d, sessionTtl: e.target.value }))}
            disabled={settings.sessionTtl.source === 'env'}
            className="max-w-[10rem] font-mono"
            spellCheck={false}
          />
        </SettingRow>
        <SettingRow
          id="access-sliding"
          label={t('Renew while in use')}
          setting={settings.sessionSliding}
          onDefault={() => save({ sessionSliding: '' })}
          hint={t('On: the duration counts from the last time Wayfinderr was used, so a device in use stays signed in. Off: it counts from the sign-in.')}
        >
          <Switch
            id="access-sliding"
            checked={value('sessionSliding') === 'true'}
            onCheckedChange={(on) => setDraft((d) => ({ ...d, sessionSliding: String(on) }))}
            disabled={settings.sessionSliding.source === 'env'}
            aria-label={t('Renew while in use')}
          />
        </SettingRow>
      </Card>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" disabled={!changed || busy} onClick={() => setDraft({})}>
          {t('Cancel')}</Button>
        <Button type="submit" disabled={!changed || busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Save />}
          {t('Save')}</Button>
      </div>
    </form>
  );
}

export default function AccessPage() {
  return (
    <AdminOnly>
      <div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
        <PageHeader
          title={t('Access')}
          description={t('How users sign in. Each setting can also be set in compose (.env), which always wins: the field is then read only here.')}
        />
        <AccessForm />
      </div>
    </AdminOnly>
  );
}
