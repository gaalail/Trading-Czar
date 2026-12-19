import {
  runPortfolioWalkForward,
  runPortfolioWalkForwardWithDiagnostics,
  runWalkForwardMatrix,
  type CustomDatasetMap,
} from '../engine/portfolio';
import type {
  BacktestRow,
  CzarWalkForwardDiagnostics,
  PortfolioBacktestSummary,
  RiskLimits,
  StrategyConfig,
  StrategyId,
  SymbolId,
} from '../engine/types';

export interface WfoWorkerRequest {
  requestId: number;
  initialCapital: number;
  horizonBars: number;
  inSamplePct: number;
  feeBps: number;
  customDatasets: CustomDatasetMap;
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  universeSymbols: SymbolId[];
  showDiagnostics: boolean;
  diagnosticScope: 'OOS' | 'ALL';
  skipMatrix?: boolean;
}

export interface WfoWorkerResponse {
  requestId: number;
  portfolioRun: {
    summaries: PortfolioBacktestSummary[];
    diagnostics: CzarWalkForwardDiagnostics | null;
  };
  rawRows: BacktestRow[];
  skipMatrix?: boolean;
  error?: string;
}

self.onmessage = (event: MessageEvent<WfoWorkerRequest>) => {
  const {
    requestId,
    initialCapital,
    horizonBars,
    inSamplePct,
    feeBps,
    customDatasets,
    strategyConfigs,
    riskLimits,
    universeSymbols,
    showDiagnostics,
    diagnosticScope,
    skipMatrix = false,
  } = event.data;

  try {
    const portfolioRun = showDiagnostics
      ? runPortfolioWalkForwardWithDiagnostics(
          initialCapital,
          horizonBars,
          inSamplePct,
          feeBps,
          customDatasets,
          strategyConfigs,
          riskLimits,
          universeSymbols,
          diagnosticScope
        )
      : {
          summaries: runPortfolioWalkForward(
            initialCapital,
            horizonBars,
            inSamplePct,
            feeBps,
            customDatasets,
            strategyConfigs,
            riskLimits,
            universeSymbols
          ),
          diagnostics: null,
        };

    const rawRows = skipMatrix
      ? []
      : runWalkForwardMatrix(
          initialCapital,
          horizonBars,
          inSamplePct,
          feeBps,
          customDatasets,
          strategyConfigs,
          riskLimits,
          universeSymbols
        );

    const response: WfoWorkerResponse = {
      requestId,
      portfolioRun,
      rawRows,
      skipMatrix,
    };
    self.postMessage(response);
  } catch (err) {
    const response: WfoWorkerResponse = {
      requestId,
      portfolioRun: { summaries: [], diagnostics: null },
      rawRows: [],
      error: err instanceof Error ? err.message : 'Walk-Forward Optimization worker failed.',
    };
    self.postMessage(response);
  }
};
