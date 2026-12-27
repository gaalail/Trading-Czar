import { cn } from '../../lib/utils';

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  mono?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  mono = false,
  className,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 p-0.5 rounded-[2px] border border-stone-300/80 dark:border-amber-500/20 bg-stone-100/90 dark:bg-[#05070B]',
        className
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'px-2.5 py-1 text-xs font-medium rounded-[1px] whitespace-nowrap shrink-0 cursor-pointer',
              'transition-[background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)]',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/45',
              mono && 'font-mono tabular-nums',
              active
                ? 'bg-white text-amber-800 shadow-xs ring-1 ring-amber-600/25 dark:bg-amber-500/18 dark:text-amber-300 dark:ring-amber-400/35'
                : 'text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-amber-100'
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
