# ADR 0011: Empirical Realignment of Post-CF2.1 Quant, Meta-Labeler, EV/Kelly, and ATR Risk Layers

## Status
Accepted (v1.9.0)

## Context
Diagnostic forensics across the 5,276-row WFO shadow export (`trading-czar-wfo-shadow-all.csv`), the `12-14` live gate-attribution & sleeve-ledger exports, and full 20-symbol feature-flag WFO ablations showed that while Czar Factor 2.1 (`CF2.1`) provided positive signal separation (`admitted-by-czar`: `46.3%` WR, `+0.198%` avg net PnL; positive `CF`/`CTD` correlation across all 3 sleeves), several post-CF2.1 overlays were miscalibrated or inverted relative to observed market expectancy:
1. **Inverted `VTP` & Over-Broad `LAA` Quant Overlay (`quantSignals.ts`)**: `computeQuantOverlayAdjustments()` boosted `VTP` in `(0, 0.36]` (`+0.030`), even though `VTP in (0, 0.36]` averaged `-0.548%` across all three sleeves while calm compressed `VTP == 0` averaged `+0.033%`. Similarly, `LAA > 0.22` signaled one-sided buying exhaustion (`35.6%` WR in `neural-perceptron`), and non-trending `regime-ensemble` bars were scored with trend-momentum `QuantScoreDelta` rather than pullback absorption.
2. **Meta-Labeler Calm-vs-Expansion Inversion & `regime-ensemble` Sign Bug (`strategies.ts`)**:
   - In WFO CSVs, `Meta [0.54, 0.60)` underperformed (`30.5%` WR, `-0.527%`), largely because high `primaryConfidence` parabolic chases saturated `primaryConviction` while calm compressed setups (`AtrNorm < 0.85`: `61.9%–73.5%` WR) were over-penalized by `baseChop` and `regime === 'High Volatility'`.
   - `extractMetaFeatures()` and `adaptMetaWeights()` for `regime-ensemble` applied `-residualZScore20` even during uptrends (`inUptrend`), penalizing outperforming leaders and admitting laggards, while `stretchPenalty` penalized strong positive `czarFactor >= 1.25`.
3. **Aggressive ATR Stop Compression & `earlyInvalidation` Whipsaws (`strategies.ts`)**: `computeAtrScaledRiskGuards()` normalized `atrPct` against `0.0135` with a `0.75` `stopScale` floor, shrinking 15m large-cap equity stops to `1.05%–1.20%` and triggering premature noise stop-outs (`12-14` ledger `ISRG`/`TSLA`), compounded by `-0.50 * stopLossPct` `earlyInvalidation` at `-0.69%..-0.71%`.
4. **EV Probability Inflation & `10:00–10:29` Open-Expansion Traps (`strategies.ts`)**: `computeSessionEvAndKelly()` deflated Trend rewards by `0.58 + 0.38 * er5` and left `EV_GATE` inverted (`-0.18` EV correlation with PnL), while `10:00–10:15 ET` remained the weakest intraday window (`26%–33%` WFO WR; `0/28` live `12-14`) when ATR & `obsRangeImpactZ` expanded right after `OPEN_STABILIZATION`.

## Decisions
1. **Empirical Quant Realignment (`src/engine/intelligence/quantSignals.ts`, `src/engine/strategies.ts`)**:
   - Reward calm coiled compression (`VTP == 0 && compressionRatio <= 0.90`: `+0.025`) and penalize un-squeezed expansion (`VTP > 0.10`: `-0.045` to `-0.085`).
   - Narrow supportive `LAA` to `[-0.02, 0.16]` and damp exhaustion (`LAA > 0.24`, up to `-0.075`); bound `quantScoreDelta` to `[-0.22, +0.14]` and `quantSizeScale` to `[0.82, 1.10]`.
   - Route non-trending `regime-ensemble` (`!isTrendingEnsemble`) through calm negative-`RLE` + positive-`LAA` pullback scoring alongside `mean-reversion`, and cap trending `regime-ensemble` Quant boost at `+0.08`.
2. **Meta-Labeler Feature Parity & Volatility Conditioning (`src/engine/strategies.ts`, `src/engine/types.ts`)**:
   - Persist `obsRangeImpactZ` on `EntryFeatureSnapshot` for `extractMetaFeatures()` / `adaptMetaWeights()` parity.
   - Discount `baseChop` on calm low-ATR bars (`atrPct20Norm < 0.90 && erBlend >= 0.20`), add explicit `atrExpansionPenalty` (`> 1.0x`) and `impactPenalty` (`obsRangeImpactZ > 0.5`), cap `primaryConviction` at `primaryConfidence <= 0.70`, and increase `breadthAlignment` weights in `DEFAULT_STRATEGY_META_WEIGHTS`.
   - Fix `regime-ensemble` `residualSpread` sign to reward `intradayRelStrengthVsSpy` when `inUptrend` is true, remove redundant `High Volatility` label double-penalty in uptrends, and drop `czarFactor >= 1.25` from `stretchPenalty`.
3. **Calm-Climb CF2.1 Calibration (`src/engine/intelligence/czarHook.ts`)**:
   - Soften `isMildElasticStall` on calm climbs (`atrNorm < 0.90 && czarTrendDelta >= 0`: `-0.10`, zero threshold shift) and apply volatility-conditioned damping (`-0.06` to `-0.14`) on expanded-ATR `upside-breakout` bars.
4. **ATR Stop Calibration, Early-Invalidation Tolerance, EV Symmetry & Open-Expansion Guard (`src/engine/strategies.ts`)**:
   - Calibrate 15m equity baseline `atrPct` to `0.0105` with `stopScale` floor `0.92`; tighten `earlyInvalidation` to `-guards.stopLossPct * 0.58` requiring falling `ema9` (`current.ema9 < prevBar.ema9`) and `clv < -0.25`.
   - Make `computeSessionEvAndKelly()` session-horizon scaling symmetric whenever `remainingSessionBars >= 2`, soften Trend efficiency scaling (`0.72 + 0.24 * er5`), cap `rawModelProb` at `0.72`, and weight `winProbForEv` (`0.25 * min(buyProb, 0.70) + 0.75 * metaPassProb`).
   - Block `10:00–10:29 ET` opening expansion chases (`atrPct20Norm >= 1.10 && (obsRangeImpactZ >= 0.75 || clv < 0.12)`) in `LIQUIDITY_CHOP_GUARD` for momentum sleeves.

## Verification (20-Symbol WFO OOS Ablation, 240 Bars)
- **`ALL ON`**: `neural-perceptron +2.16%` (`80t, 60% WR, PF 1.69`), `mean-reversion -0.53%` (`17t, 41% WR, PF 0.83`), `regime-ensemble -0.12%` (`42t, 55% WR, PF 1.48`), executed shadow `59t, 50.8% WR, +0.439%`.
- **Single-Layer Ablations**: Every individual post-CF2.1 layer now contributes positive incremental lift over disabling it (`NO QUANT`: `ne +1.72%`, `exec +0.270%`; `NO EV`: `ne +2.07%`, `exec +0.260%`; `NO META`: `ne -0.79%`, `exec -0.272%`; `NO CZAR`: `ne +0.92%`, `exec +0.080%`; `CF2.1 ONLY`: `ne -1.15%`, `exec -0.445%`).

## Consequences
- Preserves strict bar-by-bar causality and zero-drift WFO parity.
- All `PAPER_ONLY` risk invariants (`https://paper-api.alpaca.markets`, no shorting, no margin, `15:45 ET` flatten) remain intact.
