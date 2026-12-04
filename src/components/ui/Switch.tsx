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
              ? 'text-sky-700 dark:text-sky-300 font-medium'
              : 'text-slate-500 dark:text-slate-400'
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
          'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/45 focus-visible:ring-offset-1 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#0B111C]',
          'disabled:opacity-45 disabled:cursor-not-allowed',
          checked
            ? 'bg-sky-600 border-sky-600 dark:bg-sky-500 dark:border-sky-400'
            : 'bg-slate-200 border-slate-300 dark:bg-slate-800 dark:border-slate-700'
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
            checked ? 'translate-x-4.5' : 'translate-x-0.5'
          )}
        />
      </button>
    </div>
  );
};
