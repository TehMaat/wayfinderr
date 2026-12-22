'use client';

import * as React from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * An (i) that says what a choice does: it opens on hover with a mouse, and on a tap
 * (touch) or a click/Enter (keyboard), where a tooltip would not open.
 */
export function InfoHint({
  children,
  label = 'What this does',
  side = 'top',
  className,
}: {
  children: React.ReactNode;
  label?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  // A click after a hover keeps it open, instead of closing what the hover just opened
  const hovered = React.useRef(false);

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          onPointerEnter={(e) => {
            if (e.pointerType !== 'mouse') return;
            hovered.current = true;
            setOpen(true);
          }}
          onPointerLeave={(e) => {
            if (e.pointerType !== 'mouse') return;
            hovered.current = false;
            setOpen(false);
          }}
          onClick={(e) => {
            // The choice next to it is not picked by tapping its (i)
            e.stopPropagation();
            if (hovered.current) {
              e.preventDefault();
              setOpen(true);
            }
          }}
          className={cn(
            'inline-flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
            className
          )}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className="z-50 max-w-xs rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md animate-in fade-in-0 zoom-in-95"
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
