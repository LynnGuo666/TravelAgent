import * as React from 'react';

import { cn } from '@/lib/utils';

function Empty({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty" className={cn('flex min-h-40 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center', className)} {...props} />;
}

function EmptyHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty-header" className={cn('flex max-w-md flex-col items-center gap-1', className)} {...props} />;
}

function EmptyMedia({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty-media" className={cn('mb-2 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground', className)} {...props} />;
}

function EmptyTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty-title" className={cn('text-sm font-medium', className)} {...props} />;
}

function EmptyDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty-description" className={cn('text-xs text-muted-foreground', className)} {...props} />;
}

function EmptyContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="empty-content" className={cn('mt-2 flex items-center gap-2', className)} {...props} />;
}

export { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle };
