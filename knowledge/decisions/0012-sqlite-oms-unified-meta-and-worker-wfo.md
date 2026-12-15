# ADR 0012: SQLite WAL Persistence, Two-Way Alpaca Paper OMS, Unified Meta-Estimator & Web Worker WFO

## Status
Accepted (v1.9.1)

## Context
A structural comparison against institutional-grade algorithmic trading platforms (NautilusTrader, QuantConnect LEAN, Freqtrade/FreqAI, VectorBT) highlighted four architectural gaps around single-point persistence, broker synchronization, gate stacking, and UI-thread responsiveness:
1. **Atomic Whole-File JSON Rewrites (`workspace.json` / `registry.json`)**: Serializing the entire ~2.15 MB workspace on every poll risked write amplification and lacked queryable normalized tables for trades, attribution logs, experiments, and order intents.
2. **One-Way Broker Routing**: Desk sleeve fills existed solely inside local simulation state without tracking `client_order_id` idempotency, broker-side `/v2/orders` & `/v2/positions` diffs, or broker-side protective stop-loss resting orders.
3. **Stacked Gate Collinearity (`CF2.1`, `Quant`, `obsRangeImpactZ`)**: Multiple sequential heuristic vetoes attenuated marginal setups independently without joint regularization inside the Meta-Labeler.
4. **Main-Thread Synchronous WFO Sweeps**: Running multi-symbol walk-forward sweeps and diagnostic counterfactual replays inside `BacktestMatrixView.tsx` blocked the browser UI thread during heavy 20-symbol runs.

## Decisions
1. **SQLite WAL Persistence & Auto-Migration (`src/server/persistence.ts`)**:
   - Replaced `workspace.json` & `registry.json` rewrites with `node:sqlite` (`DatabaseSync` in `WAL` mode, `synchronous = NORMAL`, `foreign_keys = ON`) stored at `knowledge/live/trading-czar.db`.
   - Normalized tables (`kv_state`, `candles`, `sleeves`, `trades`, `attribution_records`, `experiments`, `oms_orders`) with parameterized prepared statements, path-confinement validation (`resolveSafeKnowledgePath`), and automatic idempotent migration on first boot when legacy JSON files exist.
2. **Modular Express Server (`src/server/{config,persistence,alpacaOms,liveEngine}.ts`, `src/server/routes/*.ts`, `/server.ts`)**:
   - Split the 2,899-LOC `/server.ts` monolith into focused modules with explicit fail-closed boundaries (`PAPER_ONLY`, `allowShortSelling === false`, `allowMargin === false`).
3. **Two-Way Alpaca Paper OMS & Protective Stops (`src/server/alpacaOms.ts`, `RiskGovernanceView.tsx`)**:
   - Implemented `aggregateDeskTargetPositions`, `reconcileBrokerHoldings`, `submitAlpacaPaperOrder`, and `syncSleeveDeltasWithAlpaca` with idempotent `client_order_id` routing of **newly generated** live fills (excluding historical backfill fills), broker `/v2/orders` + `/v2/positions` status syncing, automatic tick-rounded protective `stop` orders for open longs, and live OMS discrepancy readout (`GET/POST /api/alpaca/reconcile`).
4. **Unified Calibrated Meta-Estimator (`src/engine/strategies.ts`, `src/engine/types.ts`)**:
   - Combined `CF2.1`, `Quant (RLE/LAA/VTP)`, and `obsRangeImpactZ` into centered `overlayAlignment` (`computeOverlayAlignmentFromPrimitives`) inside `MetaFeatureVector` / `MetaLabelWeights`, added offline ridge-logistic calibration (`fitRegularizedMetaWeights`), and relaxed secondary impact/open-expansion/Czar vetoes to safety circuit breakers so the calibrated Meta-Labeler arbitrates borderline setups cleanly.
5. **Web Worker WFO Offloading (`src/workers/wfo.worker.ts`, `src/components/BacktestMatrixView.tsx`)**:
   - Moved `runPortfolioWalkForward`, `runPortfolioWalkForwardWithDiagnostics`, and `runWalkForwardMatrix` into a dedicated ES module Web Worker with monotonically increasing `requestId` stale-result cancellation and automatic synchronous fallback when `Worker` is unavailable.

## Verification
- **240-Bar WFO OOS Ablation (`ALL ON` vs Single-Layer Drops)**:
  - `ALL ON`: `neural-perceptron +2.09%` (`79t, 57% WR, PF 1.40`), executed shadow `69t, 50.0% WR, +0.362%` — strictly outperforming `NO QUANT` (`+1.94%`, `47.6% WR`), `NO EV` (`+1.79%`, `46.7% WR`), `NO META` (`-0.79%`, `36.3% WR`), `NO CZAR` (`+2.02%`, `48.6% WR`), and `CF2.1 ONLY` (`-1.15%`, `33.3% WR`).
- Unit tests verify SQLite WAL round-trip & legacy migration, OMS reconciliation & fail-closed guards, and `overlayAlignment` + `fitRegularizedMetaWeights` ridge convergence.
