import React, { useId } from 'react';
import { cn } from '../../lib/utils';

interface BorderBeamProps {
  active?: boolean;
  className?: string;
}

export const BorderBeam: React.FC<BorderBeamProps> = ({ active = false, className }) => {
  const gradId = useId();
  if (!active) return null;

  return (
    <svg
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 h-full w-full rounded-[inherit]',
        className
      )}
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="rgba(251, 191, 36, 0)" />
          <stop offset="50%" stopColor="rgba(251, 191, 36, 0.88)" />
          <stop offset="100%" stopColor="rgba(245, 158, 11, 0)" />
        </linearGradient>
      </defs>
      <rect
        x="0.5"
        y="0.5"
        width="calc(100% - 1px)"
        height="calc(100% - 1px)"
        rx="2"
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth="1.5"
        pathLength="100"
        strokeDasharray="24 76"
        className="tc-beam-stroke"
      />
    </svg>
  );
};
