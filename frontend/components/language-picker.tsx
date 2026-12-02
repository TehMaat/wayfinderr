'use client';

import { Check, Languages } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { chooseLang, lang, t, type Lang } from '@/lib/i18n';

// Each language in its own name, as language pickers usually show them (#120)
const LANG_NAMES: [Lang, string][] = [
  ['en', 'English'],
  ['it', 'Italiano'],
];

export function LanguagePicker() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t('Language')}>
          <Languages />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end">
        {LANG_NAMES.map(([id, name]) => (
          <DropdownMenuItem key={id} lang={id} onSelect={() => id !== lang() && chooseLang(id)}>
            <span className="flex-1">{name}</span>
            {lang() === id && <Check />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
