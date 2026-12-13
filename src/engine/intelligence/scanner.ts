import type {
  Candle,
  MarketRegime,
  ModelDecision,
  QuantSignalSnapshot,
  SessionWindow,
  SymbolId,
} from '../types';

export interface OpportunityRank {
  symbol: SymbolId;
  price: number;
  regime: MarketRegime;
  sessionWindow: SessionWindow;
  zScore20: number;
  volumeZ: number;
  atrPct: number;
  action: ModelDecision['action'];
  confidence: number;
  rleRaw?: number;
  rlePersistence?: number;
  laaScore?: number;
  vtpScore?: number;
  cisScore?: number;
  opportunityScore: number;
}

/**
 * Pure Market Intelligence Scanner:
 * Ranks the tracked US equity & ETF universe by setup quality, conviction,
 * and live cross-sectional RLE / LAA / VTP leadership.
 * Read-only: emits ranked observations only, never triggers orders.
 */
export function rankMarketOpportunities(
  candlesBySymbol: Record<SymbolId, Candle[]>,
  decisionsBySymbol: Record<SymbolId, ModelDecision>,
  quantBySymbol?: Record<SymbolId, QuantSignalSnapshot>
): OpportunityRank[] {
  const ranked: OpportunityRank[] = [];

  for (const symbol of Object.keys(candlesBySymbol) as SymbolId[]) {
    const series = candlesBySymbol[symbol];
    const bar = series[series.length - 1];
    const decision = decisionsBySymbol[symbol];
    if (!bar || !decision) continue;

    const q = quantBySymbol?.[symbol] ?? decision.quantSignal;
    const atrPct = (bar.atr14 / Math.max(0.01, bar.close)) * 100;
    const stretchScore = Math.min(25, Math.abs(bar.zScore20) * 10);
    const volumeScore = Math.min(20, Math.max(0, bar.volumeZ) * 10);
    const convictionScore = decision.confidence * 55;
    const quantBonus = q
      ? Math.max(-8, Math.min(10, q.rleZ * 3.5 + q.laaScore * 4 + (q.isSqueezeRelease && q.vtpScore > 0 ? 3 : 0)))
      : 0;
    const actionBonus = decision.action === 'BUY' ? 12 : decision.action === 'SELL' ? 6 : 0;
    const opportunityScore = Number(
      Math.max(
        0,
        Math.min(100, convictionScore + stretchScore * 0.6 + volumeScore * 0.5 + actionBonus + quantBonus)
      ).toFixed(1)
    );

    ranked.push({
      symbol,
      price: bar.close,
      regime: bar.regime,
      sessionWindow: bar.sessionWindow,
      zScore20: bar.zScore20,
      volumeZ: bar.volumeZ,
      atrPct,
      action: decision.action,
      confidence: decision.confidence,
      ...(q
        ? {
            rleRaw: q.rleRaw,
            rlePersistence: q.rlePersistence,
            laaScore: q.laaScore,
            vtpScore: q.vtpScore,
            cisScore: q.cisScore,
          }
        : {}),
      opportunityScore,
    });
  }

  return ranked.sort((a, b) => b.opportunityScore - a.opportunityScore);
}
