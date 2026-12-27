import React from 'react';
import { cn } from '../../lib/utils';

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'positive'
  | 'destructive'
  | 'amber';

type ButtonSize = 'xs' | 'sm' | 'md' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-[#05070B] dark:hover:bg-amber-400 shadow-[0_0_16px_-6px_rgba(245,158,11,0.55)] font-semibold',
  secondary:
    'bg-stone-100 text-stone-900 hover:bg-stone-200/80 dark:bg-amber-500/10 dark:text-amber-100 dark:border dark:border-amber-500/20 dark:hover:bg-amber-500/18',
  outline:
    'border border-stone-300/90 bg-white text-stone-800 hover:bg-stone-50 hover:border-amber-600/45 dark:border-amber-500/22 dark:bg-[#080B12] dark:text-stone-200 dark:hover:bg-amber-500/10 dark:hover:border-amber-400/50 dark:hover:text-amber-200',
  ghost:
    'text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-amber-500/10 dark:hover:text-amber-200',
  positive:
    'bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 shadow-xs font-semibold',
  destructive:
    'bg-rose-600 text-white hover:bg-rose-700 dark:bg-rose-500 dark:text-white dark:hover:bg-rose-400 shadow-xs font-semibold',
  amber:
    'border border-amber-600/45 bg-amber-500/14 text-amber-900 hover:bg-amber-500/22 dark:text-amber-300 dark:border-amber-400/45 dark:hover:bg-amber-400/22',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-[11px] rounded-[2px]',
  sm: 'h-8 px-3 text-xs rounded-[2px]',
  md: 'h-9 px-4 text-xs rounded-[2px]',
  icon: 'h-8 w-8 p-0 rounded-[2px] justify-center',
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'outline', size = 'sm', type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap shrink-0 cursor-pointer select-none',
          'transition-[background-color,border-color,color,opacity,transform,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.97]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/50 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#05070B]',
          'disabled:opacity-45 disabled:pointer-events-none',
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          className
        )}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
