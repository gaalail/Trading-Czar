# ADR 0010: Shadow-Forensics EV Horizon Symmetry, Open-Drive De-Inflation, Causal Impact-Spike Guard & Attribution Honesty

## Status
Accepted (v1.7.0)

## Context
Diagnostic review of the 5,276-row Walk-Forward Optimization shadow dataset (`trading-czar-wfo-shadow-all.csv`) and engine evaluation paths surfaced five concrete distortions:
1. **`EV_GATE` Afternoon Horizon Asymmetry**: `computeSessionEvAndKelly()` scaled expected reward down by `(remainingSessionBars / effectiveMaxBars)^0.75` (`0.23x` by `15:00 ET`) while keeping downside stop risk at `1.0x`, projecting artificially negative `-40` to `-57 bps` EV on profitable afternoon setups (`13:00–15:15 ET`).
2. **Morning `Open Drive` 1.2x Inflation**: `evaluateModel()` boosted `todTrendScale` by `1.2x` during `09:30–10:29 ET`, saturating `10:00–10:30 ET` immediately after `OPEN_STABILIZATION` with low-quality morning traps (`21.8%` WR at `10:00`, `16.1%` WR at `10:15`).
3. **Unfiltered High `ObsRangeImpactZ` Whipsaws**: Fragile price-impact spikes (`ObsRangeImpactZ >= 1.35` without VWAP/sweep reclaim, or `>= 1.85` outright) suffered rapid 1-bar stop-outs on high-volatility days (`11-18`) yet were ignored by `LIQUIDITY_CHOP_GUARD`.
4. **Misleading `NONE` Attribution for Portfolio-Blocked Signals**: Phase 3 cooldown skips and Risk Gateway rejections occurred *after* `advanceAndRecordCzarAttribution()` stamped `blockedStage = 'NONE', finalAction = 'BUY'`, misattributing blocked signals as filled `NONE` trades in diagnostic CSVs.
5. **`adaptMetaWeights()` Feature Alignment**: The `neural-perceptron` branch omitted `s.emaSpread > 0` during online updates despite checking it inside `extractMetaFeatures()`.

## Decisions
1. **Symmetric Session-Horizon Scaling (`src/engine/strategies.ts`)**:
   - Scale both `rewardBps` (`horizonRatio^0.62`) and `riskBps` (`max(0.42, horizonRatio^0.45)`) in `computeSessionEvAndKelly()`, removing afternoon time-horizon distortion against EOD flatten (`15:45 ET`).
2. **Open-Drive De-Inflation (`src/engine/strategies.ts`)**:
   - Replace `1.2x` Open-Drive `todTrendScale` inflation with `todTrendScale = 0.96, todRevertScale = 0.82` and tighten `entryThresholdShift += 0.025` on low-RVOL, weak-CLV, expanded-ATR, or `High Volatility` opening bars.
3. **O(1) Causal `obsRangeImpactZ` Precomputation & Guard (`src/engine/types.ts`, `src/engine/intelligence/indicators.ts`, `src/engine/strategies.ts`)**:
   - Compute `computeCausalPriceImpactSeries(rawCandles)` once in $O(N)$ during `enrichMarketIntelligence()` and attach `Candle.obsRangeImpactZ` strictly causally.
   - Read `current.obsRangeImpactZ` in $O(1)$ inside `evaluateModel()` (`LIQUIDITY_CHOP_GUARD`, `config.id !== 'mean-reversion'`) to block fragile spikes (`>= 1.35` without reclaim or `>= 1.85`).
4. **Phase 3 Attribution Honesty & Meta-Weight Alignment (`src/engine/types.ts`, `src/engine/portfolio.ts`, `src/engine/intelligence/czarHook.ts`, `src/engine/intelligence/shadowCsvAnalyzer.ts`)**:
   - Add `'COOLDOWN_GUARD' | 'RISK_GATEWAY'` to `CzarBlockedStage` and update matching current-bar `OPEN` `attributionLog` entries in `stepAISignals()` when cooldowns or `executeOrder()` reject a `BUY` candidate.
   - Align `adaptMetaWeights()` `neural-perceptron` branch with `s.emaSpread > 0`.

## Consequences
- Preserves strict bar-by-bar causality (`enrichMarketIntelligence` prefix parity and WFO zero-drift parity) and runs without $O(N^2)$ recomputation overhead.
- All `PAPER_ONLY` risk invariants (`https://paper-api.alpaca.markets`, no shorting, no margin, `15:45 ET` flatten) remain unchanged.
