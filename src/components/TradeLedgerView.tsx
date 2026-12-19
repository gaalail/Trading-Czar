import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { buildCompetingRisksShadowCsv } from '../engine/intelligence/competingRisks';
import { summarizeCzarAttributionLog } from '../engine/intelligence/czarHook';
import type { CzarAttributionRecord, StrategyId, TradeFill } from '../engine/types';
import { downloadTextFile } from '../lib/download';
import { Button } from './ui/Button';
import { SegmentedControl } from './ui/SegmentedControl';
import { Surface, SurfaceDescription, SurfaceHeader, SurfaceTitle } from './ui/Surface';

interface SleeveTradeBundle {
  strategyId: StrategyId;
  strategyName: string;
  trades: TradeFill[];
}

interface SleeveAttributionBundle {
  strategyId: StrategyId;
  strategyName: string;
  records: CzarAttributionRecord[];
}

interface TradeLedgerViewProps {
  trades: TradeFill[];
  activeStrategyId?: StrategyId;
  allSleeveTrades?: SleeveTradeBundle[];
  allSleeveAttribution?: SleeveAttributionBundle[];
  onStepMarket: () => void;
}

export const TradeLedgerView: React.FC<TradeLedgerViewProps> = ({
  trades,
  activeStrategyId,
  allSleeveTrades,
  allSleeveAttribution,
  onStepMarket,
}) => {
  const [query, setQuery] = useState('');
  const [sideFilter, setSideFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [originFilter, setOriginFilter] = useState<'ALL' | 'AI' | 'MANUAL'>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return trades.filter((t) => {
      if (sideFilter !== 'ALL' && t.side !== sideFilter) return false;
      if (originFilter !== 'ALL' && t.origin !== originFilter) return false;
      if (
        q &&
        !t.symbol.toLowerCase().includes(q) &&
        !t.reason.toLowerCase().includes(q) &&
        !t.timestamp.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [trades, query, sideFilter, originFilter]);

  const totalAllSleeveFills = useMemo(
    () => (allSleeveTrades ? allSleeveTrades.reduce((acc, s) => acc + s.trades.length, 0) : 0),
    [allSleeveTrades]
  );

  const totalAttributionRecords = useMemo(
    () =>
      allSleeveAttribution
        ? allSleeveAttribution.reduce((acc, s) => acc + s.records.length, 0)
        : 0,
    [allSleeveAttribution]
  );

  const attributionSummary = useMemo(() => {
    if (!allSleeveAttribution || allSleeveAttribution.length === 0) return null;
    const combined = allSleeveAttribution.flatMap((s) => s.records);
    if (combined.length === 0) return null;
    const activeBundle = activeStrategyId
      ? allSleeveAttribution.find((s) => s.strategyId === activeStrategyId)
      : undefined;
    return {
      desk: summarizeCzarAttributionLog(combined),
      activeSleeve:
        activeBundle && activeBundle.records.length > 0
          ? {
              name: activeBundle.strategyName,
              summary: summarizeCzarAttributionLog(activeBundle.records),
            }
          : null,
    };
  }, [allSleeveAttribution, activeStrategyId]);

  const buildLedgerCsv = (items: Array<{ sleeve: string; fill: TradeFill }>): string => {
    const header = [
      'Sleeve',
      'ID',
      'Timestamp',
      'Symbol',
      'Side',
      'Origin',
      'Quantity',
      'FillPrice',
      'EntryTimestamp',
      'EntryPrice',
      'BarsHeld',
      'Fee',
      'EntryFee',
      'ImpactBps',
      'IEXParticipationPct',
      'RealizedPnL_NetRoundTrip',
      'Confidence',
      'BuyProb',
      'MetaPassProb',
      'EntryGate',
      'PreCzarBuyProb',
      'CzarBuyProbDelta',
      'PreCzarGate',
      'CzarGateEffect',
      'NetEvBps',
      'KellyScale',
      'RawVolume',
      'VolNormTier',
      'CzarFactorDisplay',
      'CzarFactorRaw',
      'CzarTrend',
      'CzarTrendChange',
      'CzarTrendDelta',
      'CzarImpulse',
      'CzarLegacy_v1',
      'CzarPriceZ_Prior20',
      'CzarEmaAtr',
      'CzarVolZ_LogMAD',
      'CzarAtrRatio',
      'CzarRegimeScale_R',
      'CzarTailExcess',
      'CzarYield_Y',
      'CzarElasticEnergy',
      'CzarFracturePower',
      'CzarLiquidityFriction',
      'CzarLiquidityRegime',
      'CzarElasticState',
      'CzarMode',
      'CzarAppliedDelta',
      'CzarSizeScale',
      'ER5',
      'ER20',
      'ADX14',
      'RSI14',
      'VWAPDistPct',
      'RVOL20',
      'ZScore20',
      'VolumeZ',
      'Regime',
      'Obs_SectorBench',
      'Obs_SectorBeta',
      'Obs_SectorRes1_bps',
      'Obs_SectorRes4_bps',
      'Obs_SectorRes8_bps',
      'Obs_SectorRes16_bps',
      'Obs_DispersionMAD_bps',
      'Obs_DispersionN',
      'Obs_TrAtrRatio',
      'Obs_BodyTrRatio',
      'Obs_CLV',
      'Obs_UpperWickPct',
      'Obs_LowerWickPct',
      'Obs_ClockAdjDollarVol',
      'Obs_ReturnImpact_bps',
      'Obs_RangeImpact_bps',
      'Obs_ReturnImpactZ',
      'Obs_RangeImpactZ',
      'Obs_ImpactNormTier',
      'RLE',
      'RLE_Z',
      'RLE_RankPct',
      'RLE_Persistence',
      'RLE_InfoRatio',
      'LAA',
      'CIS',
      'VTP',
      'PreQuantProb',
      'PostQuantProb',
      'QuantScoreDelta',
      'QuantSizeScale',
      'QuantAdmissionEffect',
      'Rationale',
    ];
    const fmt = (v: number | undefined, decimals = 3) =>
      typeof v === 'number' && Number.isFinite(v) ? v.toFixed(decimals) : '';
    const fmtPct = (v: number | undefined, decimals = 1) =>
      typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(decimals)}%` : '';
    const rows = items.map(({ sleeve, fill: t }) => [
      sleeve || t.strategyId || '',
      t.id,
      t.timestamp,
      t.symbol,
      t.side,
      t.origin,
      t.quantity,
      t.price.toFixed(4),
      t.entryTimestamp ?? '',
      fmt(t.entryPrice, 4),
      typeof t.barsHeld === 'number' && Number.isFinite(t.barsHeld) ? Math.round(t.barsHeld) : '',
      t.fee.toFixed(2),
      fmt(t.entryFee, 2),
      t.impactBps.toFixed(2),
      t.iexParticipationPct !== undefined ? `${t.iexParticipationPct.toFixed(2)}%` : '',
      t.realizedPnl !== null ? t.realizedPnl.toFixed(2) : '',
      t.confidence !== null ? `${(t.confidence * 100).toFixed(1)}%` : '',
      fmtPct(t.buyProb, 1),
      fmtPct(t.metaPassProb, 1),
      fmtPct(t.effectiveEntryThreshold, 1),
      fmtPct(t.preCzarBuyProb, 1),
      fmtPct(t.czarBuyProbDelta, 2),
      fmtPct(t.preCzarGate, 1),
      t.czarAdmissionEffect ?? '',
      fmt(t.netEvBps, 2),
      fmt(t.kellyScale, 3),
      typeof t.rawVolume === 'number' && Number.isFinite(t.rawVolume) ? Math.round(t.rawVolume) : '',
      t.czarVolNormTier ?? '',
      fmt(t.czarFactor, 3),
      fmt(t.czarFactorRaw, 3),
      fmt(t.czarTrend, 3),
      fmt(t.czarTrendChange, 3),
      fmt(t.czarTrendDelta, 3),
      fmt(t.czarImpulse, 3),
      fmt(t.czarLegacy, 3),
      fmt(t.czarPriceZ, 3),
      fmt(t.czarEmaAtr, 3),
      fmt(t.czarVolZ, 3),
      fmt(t.czarAtrRatio, 4),
      fmt(t.czarRegimeScale, 4),
      fmt(t.czarTailExcess, 4),
      fmt(t.czarYield, 4),
      fmt(t.czarElasticEnergy, 4),
      fmt(t.czarFracturePower, 4),
      fmt(t.czarLiquidityFriction, 4),
      t.czarLiquidityRegime ?? '',
      t.czarElasticState ?? '',
      t.czarMode ?? '',
      fmt(t.czarAppliedDelta, 3),
      fmt(t.czarSizeScale, 3),
      fmt(t.er5, 4),
      fmt(t.er20, 4),
      fmt(t.adx14, 2),
      fmt(t.rsi14, 2),
      fmt(t.vwapDistancePct, 3),
      fmt(t.rvol20, 3),
      fmt(t.zScore20, 3),
      fmt(t.volumeZ, 3),
      t.regime ?? '',
      t.obsSectorBench ?? '',
      fmt(t.obsSectorBeta, 3),
      fmt(t.obsSectorRes1Bps, 2),
      fmt(t.obsSectorRes4Bps, 2),
      fmt(t.obsSectorRes8Bps, 2),
      fmt(t.obsSectorRes16Bps, 2),
      fmt(t.obsDispersionMadBps, 2),
      typeof t.obsDispersionN === 'number' && Number.isFinite(t.obsDispersionN)
        ? Math.round(t.obsDispersionN)
        : '',
      fmt(t.obsTrAtrRatio, 4),
      fmt(t.obsBodyTrRatio, 4),
      fmt(t.obsClv, 4),
      fmt(t.obsUpperWickPct, 4),
      fmt(t.obsLowerWickPct, 4),
      fmt(t.obsClockAdjDollarVol, 3),
      fmt(t.obsReturnImpactBps, 3),
      fmt(t.obsRangeImpactBps, 3),
      fmt(t.obsReturnImpactZ, 3),
      fmt(t.obsRangeImpactZ, 3),
      t.obsImpactNormTier ?? '',
      fmt(t.rleScore, 4),
      fmt(t.rleZ, 3),
      fmt(t.rleRankPct, 1),
      fmt(t.rlePersistence, 3),
      fmt(t.rleInfoRatio, 3),
      fmt(t.laaScore, 3),
      fmt(t.cisScore, 3),
      fmt(t.vtpScore, 3),
      fmtPct(t.preQuantBuyProb, 1),
      fmtPct(t.postQuantBuyProb, 1),
      fmt(t.quantScoreDelta, 3),
      fmt(t.quantSizeScale, 3),
      t.quantAdmissionEffect ?? '',
      `"${t.reason.replace(/"/g, '""')}"`,
    ]);
    return [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
  };

  const handleExportCsv = () => {
    const csv = buildLedgerCsv(
      filtered.map((fill) => ({ sleeve: fill.strategyId ?? activeStrategyId ?? '', fill }))
    );
    const suffix = activeStrategyId ? `-${activeStrategyId}` : '';
    downloadTextFile(`trading-czar-ledger${suffix}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const handleExportAllSleevesCsv = () => {
    if (!allSleeveTrades) return;
    const combined = allSleeveTrades
      .flatMap((bundle) =>
        bundle.trades.map((fill) => ({ sleeve: bundle.strategyId, fill }))
      )
      .sort((a, b) => b.fill.timestamp.localeCompare(a.fill.timestamp));
    const csv = buildLedgerCsv(combined);
    downloadTextFile('trading-czar-all-sleeves-ledger.csv', csv, 'text/csv;charset=utf-8;');
  };

  const handleExportAttributionCsv = () => {
    if (!allSleeveAttribution) return;
    const header = [
      'Sleeve',
      'ID',
      'OpenedAt',
      'Symbol',
      'Status',
      'FinalAction',
      'BlockedStage',
      'CzarGateEffect',
      'PreCzarBuyProb',
      'PostCzarBuyProb',
      'BuyProbDelta',
      'PreCzarGate',
      'PostCzarGate',
      'GateShift',
      'CzarScoreDelta',
      'CzarSizeScale',
      'MetaPassProb',
      'NetEvBps',
      'KellyScale',
      'CzarFactor',
      'CzarYield_Y',
      'CzarElasticEnergy',
      'CzarFracturePower',
      'CzarLiquidityFriction',
      'CzarLiquidityRegime',
      'CzarElasticState',
      'CzarVolZ',
      'CzarTrendDelta',
      'CzarRegimeScale_R',
      'Regime',
      'AtrPct20Norm',
      'BreadthSupport',
      'VolumeSource',
      'MetaThreshold',
      'Obs_RangeImpactZ',
      'Obs_ReturnImpactZ',
      'Obs_SectorBench',
      'Obs_SectorRes4_bps',
      'RLE',
      'RLE_Z',
      'RLE_RankPct',
      'RLE_Persistence',
      'RLE_InfoRatio',
      'LAA',
      'CIS',
      'VTP',
      'PreQuantProb',
      'PostQuantProb',
      'QuantScoreDelta',
      'QuantSizeScale',
      'QuantAdmissionEffect',
      'EntryPrice',
      'StopLossPct',
      'TakeProfitPct',
      'MaxHoldingBars',
      'BarsHeld',
      'ExitTimestamp',
      'ExitPrice',
      'ExitReason',
      'VirtualNetPnlPct',
      'OutcomeLabel',
      'CR_HorizonBars',
      'CR_RemainingMins',
      'CR_TruncMode',
      'CR_P_TP',
      'CR_P_SL',
      'CR_S_H',
      'CR_P_TruncPos',
      'CR_P_Win',
      'CR_P_Loss',
      'CR_NetEvBps',
      'CR_Brier',
      'Meta_Brier',
    ];
    const fmt = (v: number | undefined, d = 3) =>
      typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '';
    const fmtPct = (v: number | undefined, d = 1) =>
      typeof v === 'number' && Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : '';
    const combined = allSleeveAttribution
      .flatMap((bundle) => bundle.records)
      .sort((a, b) => b.openedAtTimestamp.localeCompare(a.openedAtTimestamp));
    const rows = combined.map((r) => [
      r.strategyId,
      r.id,
      r.openedAtTimestamp,
      r.symbol,
      r.status,
      r.finalAction,
      r.blockedStage,
      r.admissionEffect,
      fmtPct(r.preCzarBuyProb, 1),
      fmtPct(r.postCzarBuyProb, 1),
      fmtPct(r.buyProbDelta, 2),
      fmtPct(r.preCzarGate, 1),
      fmtPct(r.postCzarGate, 1),
      fmtPct(r.gateShift, 2),
      fmt(r.czarScoreDelta, 3),
      fmt(r.czarSizeScale, 3),
      fmtPct(r.metaPassProb, 1),
      fmt(r.netEvBps, 2),
      fmt(r.kellyScale, 3),
      fmt(r.czarFactor, 3),
      fmt(r.czarYield, 4),
      fmt(r.czarElasticEnergy, 4),
      fmt(r.czarFracturePower, 4),
      fmt(r.czarLiquidityFriction, 4),
      r.czarLiquidityRegime ?? '',
      r.czarElasticState ?? '',
      fmt(r.czarVolZ, 3),
      fmt(r.czarTrendDelta, 4),
      fmt(r.czarRegimeScale, 4),
      r.regime ?? '',
      fmt(r.atrPct20Norm, 3),
      fmtPct(r.breadthSupport, 1),
      r.volumeSource ?? '',
      fmtPct(r.metaThreshold, 1),
      fmt(r.obsRangeImpactZ, 3),
      fmt(r.obsReturnImpactZ, 3),
      r.obsSectorBench ?? '',
      fmt(r.obsSectorRes4Bps, 2),
      fmt(r.rleRaw, 4),
      fmt(r.rleZ, 3),
      fmt(r.rleRankPct, 1),
      fmt(r.rlePersistence, 3),
      fmt(r.rleInfoRatio, 3),
      fmt(r.laaScore, 3),
      fmt(r.cisScore, 3),
      fmt(r.vtpScore, 3),
      fmtPct(r.preQuantBuyProb, 1),
      fmtPct(r.postQuantBuyProb, 1),
      fmt(r.quantScoreDelta, 3),
      fmt(r.quantSizeScale, 3),
      r.quantAdmissionEffect ?? '',
      r.entryPrice.toFixed(4),
      fmtPct(r.stopLossPct, 2),
      fmtPct(r.takeProfitPct, 2),
      r.maxHoldingBars,
      r.barsHeld,
      r.exitTimestamp ?? '',
      fmt(r.exitPrice, 4),
      r.exitReason ?? '',
      fmt(r.virtualNetPnlPct, 3),
      r.outcomeLabel !== undefined ? r.outcomeLabel : '',
      r.competingRisksShadow ? r.competingRisksShadow.horizonBars : '',
      r.competingRisksShadow ? r.competingRisksShadow.remainingMinutesToFlatten : '',
      r.competingRisksShadow ? r.competingRisksShadow.truncationMode : '',
      fmt(r.competingRisksShadow?.pTpBeforeSl, 4),
      fmt(r.competingRisksShadow?.pSlBeforeTp, 4),
      fmt(r.competingRisksShadow?.survivalProbH, 4),
      fmt(r.competingRisksShadow?.pTruncPositive, 4),
      fmt(r.competingRisksShadow?.pWin, 4),
      fmt(r.competingRisksShadow?.pLoss, 4),
      fmt(r.competingRisksShadow?.shadowNetEvBps, 2),
      r.competingRisksShadow && r.status === 'RESOLVED' && (r.outcomeLabel === 0 || r.outcomeLabel === 1)
        ? fmt((r.competingRisksShadow.pWin - r.outcomeLabel) ** 2, 4)
        : '',
      typeof r.metaPassProb === 'number' &&
      r.status === 'RESOLVED' &&
      (r.outcomeLabel === 0 || r.outcomeLabel === 1)
        ? fmt((r.metaPassProb - r.outcomeLabel) ** 2, 4)
        : '',
    ]);
    const csv = [header.join(','), ...rows.map((row) => row.join(','))].join('\n');
    downloadTextFile('trading-czar-gate-attribution.csv', csv, 'text/csv;charset=utf-8;');
  };

  const totalCompetingRisksRecords = useMemo(
    () =>
      allSleeveAttribution
        ? allSleeveAttribution.reduce(
            (acc, bundle) =>
              acc + bundle.records.filter((rec) => Boolean(rec.competingRisksShadow)).length,
            0
          )
        : 0,
    [allSleeveAttribution]
  );

  const handleExportCompetingRisksCsv = () => {
    if (!allSleeveAttribution) return;
    const combined = allSleeveAttribution.flatMap((bundle) => bundle.records);
    const csv = buildCompetingRisksShadowCsv(combined);
    downloadTextFile('trading-czar-competing-risks-shadow.csv', csv, 'text/csv;charset=utf-8;');
  };

  return (
    <Surface>
      <SurfaceHeader>
        <div>
          <SurfaceTitle className="text-base">Execution Ledger</SurfaceTitle>
          <SurfaceDescription>
            {filtered.length} recorded fills · Realized fees and slippage included
          </SurfaceDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter symbol or rationale..."
              aria-label="Filter execution ledger"
              className="h-8 pl-8 pr-3 text-xs bg-slate-50 dark:bg-[#070B12] border border-slate-200 dark:border-slate-800 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/35"
            />
          </div>

          <SegmentedControl<'ALL' | 'BUY' | 'SELL'>
            ariaLabel="Filter ledger by order side"
            value={sideFilter}
            onChange={setSideFilter}
            options={[
              { value: 'ALL', label: 'All Sides' },
              { value: 'BUY', label: 'BUY' },
              { value: 'SELL', label: 'SELL' },
            ]}
          />

          <SegmentedControl<'ALL' | 'AI' | 'MANUAL'>
            ariaLabel="Filter ledger by order origin"
            value={originFilter}
            onChange={setOriginFilter}
            options={[
              { value: 'ALL', label: 'All Origins' },
              { value: 'AI', label: 'AI Engine' },
              { value: 'MANUAL', label: 'Manual' },
            ]}
          />

          <Button
            variant="outline"
            size="sm"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </Button>
          {allSleeveTrades && (
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportAllSleevesCsv}
              disabled={totalAllSleeveFills === 0}
            >
              <Download className="w-3.5 h-3.5" />
              All Sleeves ({totalAllSleeveFills})
            </Button>
          )}
          {allSleeveAttribution && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportAttributionCsv}
                disabled={totalAttributionRecords === 0}
              >
                <Download className="w-3.5 h-3.5" />
                Gate Attribution ({totalAttributionRecords})
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleExportCompetingRisksCsv}
                disabled={totalCompetingRisksRecords === 0}
              >
                <Download className="w-3.5 h-3.5" />
                Competing Risks ({totalCompetingRisksRecords})
              </Button>
            </>
          )}
        </div>
      </SurfaceHeader>

      {attributionSummary && (
        <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800/80 desk-surface-muted space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-slate-800 dark:text-slate-200">
              Gate &amp; Czar Intervention Attribution{' '}
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                ({attributionSummary.activeSleeve
                  ? `${attributionSummary.activeSleeve.name}: ${attributionSummary.activeSleeve.summary.totalCandidates} eval`
                  : `All Sleeves: ${attributionSummary.desk.totalCandidates} eval`}{' '}
                · Desk Total {attributionSummary.desk.totalCandidates} candidates /{' '}
                {attributionSummary.desk.executedBuys} executed)
              </span>
            </div>
            <div className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              Resolved {attributionSummary.desk.resolvedCandidates} · Czar-Admitted{' '}
              {attributionSummary.desk.admittedByCzarCount} (WR{' '}
              {attributionSummary.desk.admittedByCzarWinRatePct !== null
                ? `${attributionSummary.desk.admittedByCzarWinRatePct.toFixed(0)}%`
                : '--'}
              , Avg{' '}
              {attributionSummary.desk.admittedByCzarAvgPnlPct !== null
                ? `${attributionSummary.desk.admittedByCzarAvgPnlPct >= 0 ? '+' : ''}${attributionSummary.desk.admittedByCzarAvgPnlPct.toFixed(2)}%`
                : '--'}
              ) · Czar-Rejected {attributionSummary.desk.rejectedByCzarCount} (WR{' '}
              {attributionSummary.desk.rejectedByCzarWinRatePct !== null
                ? `${attributionSummary.desk.rejectedByCzarWinRatePct.toFixed(0)}%`
                : '--'}
              , Avg{' '}
              {attributionSummary.desk.rejectedByCzarAvgPnlPct !== null
                ? `${attributionSummary.desk.rejectedByCzarAvgPnlPct >= 0 ? '+' : ''}${attributionSummary.desk.rejectedByCzarAvgPnlPct.toFixed(2)}%`
                : '--'}
              )
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200/80 dark:border-slate-800/80 rounded-md bg-slate-200/80 dark:bg-slate-800/80">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:[grid-template-columns:repeat(auto-fit,minmax(145px,1fr))] gap-px font-mono text-[11px] tabular-nums">
              {attributionSummary.desk.byBlockedStage.map((st) => (
                <div key={st.stage} className="px-3 py-2 bg-white/95 dark:bg-[#080D16]/95">
                  <div className="text-[10px] font-sans font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                    {st.stage}
                  </div>
                  <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                    {st.count}{' '}
                    <span className="font-normal text-slate-500 dark:text-slate-400">
                      ·{' '}
                      {st.resolvedCount > 0 && st.winRatePct !== null
                        ? `${st.winRatePct.toFixed(0)}% WR`
                        : 'Pending'}
                    </span>
                  </div>
                  <div
                    className={`mt-0.5 ${
                      st.avgNetPnlPct === null
                        ? 'text-slate-500 dark:text-slate-400'
                        : st.avgNetPnlPct >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {st.avgNetPnlPct !== null
                      ? `${st.avgNetPnlPct >= 0 ? '+' : ''}${st.avgNetPnlPct.toFixed(2)}% avg`
                      : '—'}
                  </div>
                </div>
              ))}
              <div className="px-3 py-2 bg-white/95 dark:bg-[#080D16]/95">
                <div className="text-[10px] font-sans font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 truncate">
                  Range Impact &ge; 1Z
                </div>
                <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                  {attributionSummary.desk.highImpactCount}{' '}
                  <span className="font-normal text-slate-500 dark:text-slate-400">resolved</span>
                </div>
                <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                  {attributionSummary.desk.highImpactWinRatePct !== null
                    ? `Hi ${attributionSummary.desk.highImpactWinRatePct.toFixed(0)}% · Lo ${attributionSummary.desk.lowImpactWinRatePct !== null ? `${attributionSummary.desk.lowImpactWinRatePct.toFixed(0)}%` : '—'}`
                    : 'Imp. pending'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="py-16 px-6 text-center">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            No executions match the current filter
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Advance the market clock or start the AI Trader to generate order fills across watched symbols.
          </p>
          <Button variant="primary" size="md" onClick={onStepMarket} className="mt-4">
            Advance 1 Market Bar
          </Button>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400 desk-surface-muted">
                <th scope="col" className="py-2.5 px-4">Timestamp</th>
                <th scope="col" className="py-2.5 px-4">Symbol</th>
                <th scope="col" className="py-2.5 px-4">Side</th>
                <th scope="col" className="py-2.5 px-4">Source</th>
                <th scope="col" className="py-2.5 px-4 text-right">Qty</th>
                <th scope="col" className="py-2.5 px-4 text-right">Fill Price</th>
                <th scope="col" className="py-2.5 px-4 text-right">Fee</th>
                <th scope="col" className="py-2.5 px-4 text-right">Impact (IEX Proxy)</th>
                <th scope="col" className="py-2.5 px-4 text-right">Czar Factor</th>
                <th scope="col" className="py-2.5 px-4 text-right">RLE / LAA / VTP</th>
                <th scope="col" className="py-2.5 px-4 text-right">Realized P&amp;L</th>
                <th scope="col" className="py-2.5 px-4">Decision Rationale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 text-xs">
              {filtered.map((t) => (
                <tr
                  key={t.id}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {t.timestamp}
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {t.symbol}
                  </td>
                  <td
                    className={`py-2.5 px-4 font-mono font-semibold whitespace-nowrap ${
                      t.side === 'BUY'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {t.side}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap font-mono tabular-nums">
                    {t.origin === 'AI' ? 'AI Engine' : 'Manual'}
                    {t.confidence !== null ? ` · ${(t.confidence * 100).toFixed(0)}%` : ''}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {t.quantity}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    ${t.price.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    ${t.fee.toFixed(2)}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {t.impactBps.toFixed(1)}bp
                    {typeof t.iexParticipationPct === 'number' && (
                      <span className="ml-1 text-[10px] text-slate-500 dark:text-slate-400">
                        ({t.iexParticipationPct.toFixed(1)}% IEX)
                      </span>
                    )}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                      typeof t.czarFactor !== 'number'
                        ? 'text-slate-500 dark:text-slate-400'
                        : t.czarFactor >= 1.75
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : t.czarFactor <= -1.75
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-600 dark:text-slate-300'
                    }`}
                    title={
                      typeof t.czarFactor === 'number'
                        ? [
                            `Display=${t.czarFactor.toFixed(2)}`,
                            typeof t.czarFactorRaw === 'number' ? `Raw=${t.czarFactorRaw.toFixed(2)}` : null,
                            typeof t.czarYield === 'number' ? `Y=${t.czarYield.toFixed(3)}` : null,
                            typeof t.czarElasticEnergy === 'number' ? `E=${t.czarElasticEnergy.toFixed(2)}` : null,
                            typeof t.czarFracturePower === 'number'
                              ? `P=${t.czarFracturePower >= 0 ? '+' : ''}${t.czarFracturePower.toFixed(2)}`
                              : null,
                            t.czarLiquidityRegime ? `Liq=${t.czarLiquidityRegime}` : null,
                            t.czarElasticState ? `State=${t.czarElasticState}` : null,
                            t.czarMode ? `Mode=${t.czarMode}` : null,
                            typeof t.czarAppliedDelta === 'number' && t.czarAppliedDelta !== 0
                              ? `ΔScore=${t.czarAppliedDelta >= 0 ? '+' : ''}${t.czarAppliedDelta.toFixed(2)}`
                              : null,
                            typeof t.czarSizeScale === 'number' && t.czarSizeScale !== 1
                              ? `Size=${t.czarSizeScale.toFixed(2)}x`
                              : null,
                            typeof t.czarTrend === 'number' ? `Trend=${t.czarTrend.toFixed(2)}` : null,
                            typeof t.czarTrendDelta === 'number' ? `ΔT=${t.czarTrendDelta.toFixed(2)}` : null,
                            typeof t.czarVolZ === 'number'
                              ? `logV=${t.czarVolZ.toFixed(2)}${t.czarVolNormTier ? `[${t.czarVolNormTier}]` : ''}`
                              : null,
                            typeof t.czarRegimeScale === 'number' ? `R=${t.czarRegimeScale.toFixed(2)}` : null,
                            typeof t.rawVolume === 'number' ? `Vol=${t.rawVolume.toLocaleString()}` : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')
                        : undefined
                    }
                  >
                    {typeof t.czarFactor === 'number'
                      ? `${t.czarFactor >= 0 ? '+' : ''}${t.czarFactor.toFixed(2)}`
                      : '—'}
                  </td>
                  <td
                    className="py-2.5 px-4 text-right font-mono tabular-nums text-[11px] whitespace-nowrap text-slate-600 dark:text-slate-300"
                    title={
                      typeof t.rleScore === 'number'
                        ? `RLE=${t.rleScore.toFixed(3)} (Z=${(t.rleZ ?? 0).toFixed(2)}, Pers=${(t.rlePersistence ?? 0).toFixed(2)}, IR=${(t.rleInfoRatio ?? 0).toFixed(2)}) · LAA=${(t.laaScore ?? 0).toFixed(2)} · CIS=${(t.cisScore ?? 0).toFixed(2)} · VTP=${(t.vtpScore ?? 0).toFixed(2)}${typeof t.quantScoreDelta === 'number' ? ` · ΔQuant=${t.quantScoreDelta >= 0 ? '+' : ''}${t.quantScoreDelta.toFixed(2)}` : ''}${t.quantAdmissionEffect ? ` (${t.quantAdmissionEffect})` : ''}`
                        : undefined
                    }
                  >
                    {typeof t.rleScore === 'number'
                      ? `${t.rleScore >= 0 ? '+' : ''}${t.rleScore.toFixed(2)} / ${typeof t.laaScore === 'number' ? t.laaScore.toFixed(2) : '—'} / ${typeof t.vtpScore === 'number' ? t.vtpScore.toFixed(2) : '—'}`
                      : '—'}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-right font-mono tabular-nums font-medium whitespace-nowrap ${
                      t.realizedPnl === null
                        ? 'text-slate-500 dark:text-slate-400'
                        : t.realizedPnl >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {t.realizedPnl === null
                      ? 'Open'
                      : `${t.realizedPnl >= 0 ? '+' : ''}$${t.realizedPnl.toFixed(2)}`}
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 max-w-md truncate">
                    {t.reason}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Surface>
  );
};
