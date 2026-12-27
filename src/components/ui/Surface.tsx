import React from 'react';
import { cn } from '../../lib/utils';

interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'section' | 'article';
  bracketed?: boolean;
}

export const Surface: React.FC<SurfaceProps> = ({
  as: Component = 'div',
  bracketed = true,
  className,
  children,
  ...props
}) => {
  return (
    <Component
      className={cn(
        'desk-surface rounded-[2px]',
        bracketed && 'hud-brackets',
        className
      )}
      {...props}
    >
      {children}
    </Component>
  );
};

export const SurfaceHeader: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => (
  <div
    className={cn(
      'px-5 py-3.5 border-b border-stone-200/90 dark:border-amber-500/15 flex flex-wrap items-center justify-between gap-3',
      className
    )}
    {...props}
  >
    {children}
  </div>
);

export const SurfaceTitle: React.FC<React.HTMLAttributes<HTMLHeadingElement>> = ({
  className,
  children,
  ...props
}) => (
  <h2
    className={cn(
      'font-display text-sm font-semibold text-stone-900 dark:text-amber-50 tracking-tight',
      className
    )}
    {...props}
  >
    {children}
  </h2>
);

export const SurfaceDescription: React.FC<React.HTMLAttributes<HTMLParagraphElement>> = ({
  className,
  children,
  ...props
}) => (
  <p
    className={cn('text-xs text-stone-500 dark:text-stone-400 mt-0.5', className)}
    {...props}
  >
    {children}
  </p>
);

export const SurfaceContent: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  className,
  children,
  ...props
}) => (
  <div className={cn('p-5', className)} {...props}>
    {children}
  </div>
);
