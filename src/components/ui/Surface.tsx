import React from 'react';
import { cn } from '../../lib/utils';

interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  as?: 'div' | 'section' | 'article';
}

export const Surface: React.FC<SurfaceProps> = ({
  as: Component = 'div',
  className,
  children,
  ...props
}) => {
  return (
    <Component
      className={cn('desk-surface rounded-lg overflow-hidden', className)}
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
      'px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3',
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
      'text-sm font-semibold text-slate-900 dark:text-slate-100 tracking-tight',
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
    className={cn('text-xs text-slate-500 dark:text-slate-400 mt-0.5', className)}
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
