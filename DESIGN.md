# Trading-Czar Design System Specification

## 1. Aesthetic Direction & Visual Philosophy
Trading-Czar is an institutional-grade quantitative trading workbench and walk-forward research terminal. Its design system combines deterministic precision, ultra-low visual noise, strict 1px hairline architecture, and tabular numerical alignment across light and dark workspaces.

- **60-30-10 Allocation**:
  - **60% Canvas**: Neutral obsidian (`#06090F`) in dark mode, cool alabaster (`#F4F6FA`) in light mode.
  - **30% Structural Surfaces**: Single-elevation panels (`#0B111C` dark / `#FFFFFF` light) bounded by 1px hairlines (`rgba(30, 41, 59, 0.9)` dark / `rgba(203, 213, 225, 0.85)` light).
  - **10% Accent & Semantic State**: Sky (`#38BDF8` dark / `#0284C7` light) reserved strictly for active focus, active selection, and primary simulation actions; Emerald (`#10B981`/`#34D399`) and Rose (`#E11D48`/`#FB7185`) strictly for P&L, fills, and risk state paired with text labels.

## 2. Typography & Tabular Discipline
- **Display & Headings**: `Plus Jakarta Sans` (`--font-display`), tracking `-0.015em`, balanced wrapping on headings.
- **Body & Controls**: `DM Sans` (`--font-sans`), optimized for dense 12px–14px institutional legibility.
- **Numerical Telemetry & Tables**: `IBM Plex Mono` (`--font-mono`) with enforced `font-variant-numeric: tabular-nums` on every price, percentage, ratio, timestamp, and table column.

## 3. Spatial, Elevation & Component Rules
- **Single-Elevation Depth**: Maximum one container elevation per screen; separate inner sub-sections using whitespace and 1px hairline horizontal dividers (`border-t` / `border-b`) rather than nested cards.
- **No Asymmetric Thick Left Accent Borders**: All panels use uniform 1px hairline borders; never use `border-l-2` or `border-l-4` stripes.
- **Zero-Pill Static Metadata**: Informational tags, timestamps, regimes, and statuses render as unboxed text separated by `·` or `/`. Capsule pills are banned for static metadata; interactive segmented controls use crisp `<button>` segments.
- **Radius Math**: Outer workspace panels use `8px` (`rounded-lg`); nested interactive controls (`SegmentedControl`, `Button`, inputs) use `6px` (`rounded-md`) or `4px` (`rounded-sm`).

## 4. Motion & Accessibility Contract
- **Latency Budget**: Routine state transitions settle in `150ms`–`200ms` using `cubic-bezier(0.16, 1, 0.3, 1)`.
- **Compositor-Only**: Subtle transitions animate only `transform` and `opacity`; `prefers-reduced-motion: reduce` disables continuous and stepped animations immediately.
- **Contrast & Focus**: WCAG AA contrast (>= 4.5:1 text) across both light and dark modes, with explicit `focus-visible` ring styling on every interactive button, switch, slider, select, and input.
