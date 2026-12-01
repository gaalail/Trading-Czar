# ADR 0008: Cross-Asset SPY Beta-Residual Mean Reversion & Causal Triple-Barrier Meta-Labeling

## Status
Accepted (v1.4.0)

## Context
Single-stock technical indicators (EMA, RSI, Z-Score) frequently fire false-positive `BUY` signals during market-wide beta drawdowns or choppy low-precision regimes. Meanwhile, standard stop-loss / take-profit exits without a bounded holding horizon or secondary precision classifier allow marginal primary setups to dilute portfolio Sharpe.

## Decisions
1. **Cross-Asset SPY Beta-Residual Mean Reversion (`src/engine/intelligence/breadth.ts`)**:
   - Extended `MarketBreadthSnapshot` with strictly causal rolling 20-bar `betaToSpy` ($\text{Cov}(r_i, r_{\text{SPY}}) / \text{Var}(r_{\text{SPY}})$, clamped to `[-0.5, 3.0]`) and cumulative market-neutral residual Z-score (`residualZScore20`, clamped to `[-4, 4]`, `0` for `SPY`).
   - Integrated `useBetaResidualSpread` into `evaluateModel()` (`src/engine/strategies.ts`) so non-SPY symbols harvest idiosyncratic residual dislocations rather than blindly buying market-wide beta selloffs.

2. **Causal Triple-Barrier Meta-Labeling (`src/engine/strategies.ts`, `src/engine/portfolio.ts`)**:
   - Defined the **Triple-Barrier Outcome** per AI trade: Upper Take-Profit (`y = 1` / profitable exit), Lower Stop-Loss (`y = 0`), and Vertical Time-Horizon Barrier (`maxHoldingBars = 16`, closing stagnant trades and assigning `y = realized > 0 ? 1 : 0`).
   - Added a secondary online logistic meta-model (`MetaLabelWeights`, `extractMetaFeatures`, `evaluateMetaProbability`, `adaptMetaWeights`) that gates primary `BUY` signals when `metaPassProb < config.metaThreshold` (`metaVetoed = true`) while never impairing protective `SELL` exits (Stop-Loss, Take-Profit, Vertical Time Barrier, or `15:45 ET` Pre-Close Flatten).
   - Frozen both primary `weights` and secondary `metaWeights` during Out-of-Sample (`inOos`) windows in both single-symbol and shared-pool multi-asset Walk-Forward Validation.

## Consequences
- Every strategy (`v1.4.0`) supports toggling both `useBetaResidualSpread` and `useMetaLabeling`, plus tuning `metaThreshold` and `maxHoldingBars` in Strategy Config and A/B benchmarking in the Walk-Forward Lab.
- Strictly zero look-ahead leakage: all beta/residual calculations and meta-weight updates consume only causal prefix bars and resolved round-trip outcomes.
