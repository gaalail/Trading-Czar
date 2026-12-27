import React from 'react';
import { cn } from '../../lib/utils';

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  id?: string;
  ariaLabel?: string;
  statusLabel?: string;
  disabled?: boolean;
}

export const Switch: React.FC<SwitchProps> = ({
  checked,
  onCheckedChange,
  id,
  ariaLabel,
  statusLabel,
  disabled = false,
}) => {
  return (
    <div className="inline-flex items-center gap-2.5 shrink-0">
      {statusLabel && (
        <span
          className={cn(
            'text-[11px] font-mono tabular-nums',
            checked
              ? 'text-amber-700 dark:text-amber-300 font-semibold'
              : 'text-stone-500 dark:text-stone-400'
          )}
        >
          {statusLabel}
        </span>
      )}
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => onCheckedChange(!checked)}
        className={cn(
          'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-[2px] border transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#05070B]',
          'disabled:opacity-45 disabled:cursor-not-allowed',
          checked
            ? 'bg-amber-600 border-amber-600 dark:bg-amber-500 dark:border-amber-300/80 shadow-[0_0_10px_-2px_rgba(245,158,11,0.5)]'
            : 'bg-stone-200 border-stone-300 dark:bg-stone-900 dark:border-amber-500/20'
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none inline-block h-3.5 w-3.5 rounded-[1px] bg-white dark:bg-[#05070B] shadow-xs transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          )}
        />
      </button>
    </div>
  );
};
