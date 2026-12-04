# ADR 0009: ER×ATR Dead-Zone Fix, Chandelier Trailing Stops, Dynamic ER×RVOL Barrier, Brier CUSUM Drift Lock, Cost-Cleared EV/Kelly Gate & Causal Desk Meta-Allocator

## Status
Accepted (v1.6.0)

## Context
Live IEX paper-session telemetry (`v1.5.1` on `2026-12-03`) surfaced five specific structural weaknesses across the three isolated strategy sleeves:
1. **ER×ATR Dead-Zone Collapse**: Using `Math.max(0, atrNorm - 0.85)` caused compressed low-efficiency chop (`ER5=43%, ER20=5%, atrPct20Norm=0.81x`) to score `chop=0.00` instead of penalizing dead sideways churn.
2. **1-Bar Micro-Dip Whipsaws**: Immediate `strongBearExit` exits on single bearish candles closed momentum and ensemble trades prematurely before structural breakdown.
3. **Static Vertical Barrier**: Fixed `maxHoldingBars` held low-efficiency chop too long while cutting expanding high-RVOL, high-ER breakouts early.
4. **Unbounded Online Perceptron Drift**: Sustained calibration errors could nudge primary perceptron weights during regime shifts without hysteresis protection.
5. **Unfiltered Late-Session / Thin-Liquidity Entries & Unblended Sleeves**: Marginal late-day (`15:15 ET`) flips into the `15:45 ET` flatten or thin-IEX midday entries lacked cost-cleared expected-value gating, and the desk lacked a causal capital allocator combining sleeves by live regime.

## Decisions
1. **ER×ATR Dead-Zone Fix (`src/engine/strategies.ts`)**:
   - Replaced the `0.85` ATR dead-zone clamp with `computeErAtrChopPenalty(er5, er20, atrNorm)` combining a continuous `deadChop` term (`Math.max(0, 0.55 - erBlend) * 1.4`) with `highVolChop` (`Math.max(0, atrNorm - 0.9) * (1 - erBlend) * 1.5`) across both live evaluation and online Meta-Labeler training.
2. **ATR Chandelier Trailing Stop & Confirmed Breakdown (`src/engine/strategies.ts`, `src/engine/portfolio.ts`)**:
   - Tracked causal `highWaterPrice` on open `Position` state (frozen OOS updates still track `highWaterPrice` per position lifecycle).
   - Enforced ATR Chandelier trailing stops after positive excursion (`peakGainPct >= 0.008`, `drawdownFromPeak >= max(atrPct * 2.1, guards.stopLossPct * 0.72)`) and replaced 1-bar `strongBearExit` with confirmed `trendBroken` (`barsHeld >= 2 && close < ema21 && emaSpread < -0.25 && macdNorm < -0.45 && momentumFading`).
3. **Joint ER×RVOL Dynamic Vertical Barrier (`src/engine/intelligence/indicators.ts`, `src/engine/strategies.ts`, `src/engine/portfolio.ts`)**:
   - Added causal `rvol20` (`volume / mean20Volume`) and `computeDynamicVerticalBarrier()` scaling holding horizon to `0.52x–0.62x` in chop (`erBlend < 0.32`) and `1.25x` for genuine breakouts (`erBlend >= 0.58 && rvol >= 1.25`) across live exits and counterfactual shadow tracking.
4. **Brier CUSUM Drift Lock with Hysteresis (`src/engine/portfolio.ts`, `src/engine/strategies.ts`)**:
   - Added `updateBrierCusumState()` tracking one-sided CUSUM `S` against baseline `b0 = 0.24, slack = 0.04` and EMA Brier. Trips `cusumLocked = true` when `totalEvaluated >= 3 && S >= 0.45`, freezing primary `adaptPerceptronWeights` updates, tightening `metaThreshold` by `+0.02`, and keeping Meta-Labeler adaptation active at `0.5x` lr until hysteresis recovery (`S <= 0.18 && rollingBrierEma < 0.23`).
5. **Cost-Cleared Fractional Kelly & Session-Horizon EV Gate (`src/engine/strategies.ts`, `src/engine/portfolio.ts`)**:
   - Added `useEvKellyGate` (`computeSessionEvAndKelly()`), scaling expected TP reward by remaining bars before `15:45 ET` flatten and `er5`, deducting 2× `(feeBps + estImpactBps)`, blocking `BUY` signals below the cost floor, and scaling share sizing by `kellyScale` in `[0.55, 1.15]`.
6. **Causal Regime-Conditioned Meta-Allocator (`src/engine/intelligence/allocator.ts`, `src/engine/portfolio.ts`, `server.ts`, `src/App.tsx`)**:
   - Maintained a virtual 4th desk overlay (`DeskMetaAllocatorState`) using Online Exponential Weights (Hedge) conditioned on `TREND` / `MEAN_REVERT` / `CHOP` plus inverse-drawdown parity, computing next-bar blended returns strictly from pre-bar causal weights and ordering cross-sleeve execution priority under shared desk exposure contention.

## Consequences
- All `v1.6.0` mechanisms remain strictly causal, toggleable via `useEvKellyGate` (with `!== false` backward compatibility for persisted configs), and frozen for OOS Walk-Forward Evaluation.
- All hard paper-only safety invariants (`PAPER_ONLY`, `https://paper-api.alpaca.markets`, `allowShortSelling: false`, `allowMargin: false`, `15:45 ET` flatten) remain unchanged and enforced.
