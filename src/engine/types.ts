export type SymbolId = string;

export type MarketRegime =
  | 'Trend Up'
  | 'Trend Down'
  | 'Mean Reverting'
  | 'High Volatility'
  | 'Consolidation';

export type ExecutionMode = 'PAPER_ONLY';

export interface SymbolProfile {
  id: SymbolId;
  name: string;
  assetClass: 'Equity' | 'Index ETF' | 'Sector ETF';
  sector: string;
  industry?: string;
  marketCapTier?: 'Mega' | 'Large' | 'Mid';
  volatilityTier?: 'Low' | 'Moderate' | 'High';
  liquidityTier?: 'Core' | 'Standard' | 'Selective';
  initialPrice: number;
  annualDrift: number;
  baseVolatility: number;
  tickDecimals: number;
}

export interface UniverseEligibilityRecord {
  symbol: SymbolId;
  name: string;
  assetClass: SymbolProfile['assetClass'];
  sector: string;
  industry: string;
  marketCapTier: 'Mega' | 'Large' | 'Mid';
  volatilityTier: 'Low' | 'Moderate' | 'High';
  liquidityTier: 'Core' | 'Standard' | 'Selective';
  inResearchUniverse: boolean;
  eligibleForTrading: boolean;
  isBenchmark: boolean;
  exclusionReasons: string[];
  barCount: number;
  rthBarCount: number;
  latestClose: number;
  medianBarDollarVol: number;
  realizedBarVolBps: number;
  zeroRangePct: number;
}

export interface UniverseEligibilitySummary {
  evaluatedAtTimestamp: string;
  researchCount: number;
  researchEquityCount: number;
  eligibleCount: number;
  eligibleEquityCount: number;
  excludedCount: number;
  eligibleSymbols: SymbolId[];
  tradableEquitySymbols: SymbolId[];
  sectorDistribution: Array<{ sector: string; researchCount: number; eligibleCount: number }>;
  capTierDistribution: Record<'Mega' | 'Large' | 'Mid', number>;
  volatilityTierDistribution: Record<'Low' | 'Moderate' | 'High', number>;
  records: UniverseEligibilityRecord[];
}

export interface SpectralClusterInfo {
  clusterId: number;
  label: string;
  members: SymbolId[];
  meanInternalCorr: number;
  portfolioExposurePct: number;
}

export interface SpectralSymbolMetrics {
  symbol: SymbolId;
  clusterId: number;
  clusterLabel: string;
  eigenvectorCentrality: number;
  pc1Loading: number;
  avgSignedCorr: number;
  avgPositiveCorr: number;
  minSignedCorr: number;
  mostDiversifyingPeer: SymbolId | null;
}

export interface SpectralPortfolioContribution {
  symbol: SymbolId;
  weightPct: number;
  standaloneVolBps: number;
  marginalRiskBps: number;
  componentRiskBps: number;
  riskContributionPct: number;
  clusterId: number;
}

export interface SpectralLedoitWolfShadow {
  priority: 'Priority Shadow';
  observationalOnly: true;
  shrinkageTarget: 'identity';
  shrinkageDelta: number;
  avgOffDiagCorr: number;
  rawConditionNumber: number;
  shrunkConditionNumber: number;
  effectiveIndependentBets: number;
  diversificationRatio: number;
  topEigenvalueShare: number;
  signalEigenvalueCount: number;
  diversificationScaleRaw: number;
  diversificationScaleShadow: number;
  scaleDelta: number;
  portfolioVolBps: number;
  signedHedgeReductionPct: number;
}

export interface CfQuadrantHorizonStats {
  horizonBars: number;
  horizonLabel: string;
  sampleBars: number;
  totalBars: number;
  dipEventCount: number;
  dipHedAvgBps: number | null;
  dipRawAvgBps: number | null;
  baseDipHedAvgBps: number | null;
  spyAbsAvgBps: number | null;
  baseSpyAbsAvgBps: number | null;
  avgMfeBps: number | null;
  avgMaeBps: number | null;
}

export interface CfCrossSectionalDecomposition {
  priority: 'Priority Shadow';
  observationalOnly: true;
  shrinkageTarget: 'scaled-identity' | 'identity';
  coordinateBasis?: 'covariance-centered';
  asOfTimestamp: string;
  asOfEpochMs: number | null;
  barIntervalLabel: string;
  // Estimation context
  covarianceWindowTarget: number;
  covarianceWindowUsed: number;
  alignedSymbols: number;
  eligibleSymbols: number;
  coveragePct: number;
  shrinkageDelta: number;
  meanCfVariance: number;
  rawConditionNumber: number;
  shrunkConditionNumber: number;
  isComplete: boolean;
  qualityWarning: string | null;
  // Vector magnitude reference (centered c̃_t = c_t − μ_c, algebraic context only)
  normSq: number;
  // Three separate measurements (never collapsed into a single score)
  commonModeStrain: number;       // A: (v₁ᵀ c̃_t)² using leading eigenvector v₁ of Σ_c
  commonModeSigned: number;       // v₁ᵀ c̃_t (orientation: sum(v₁) >= 0)
  commonModeShare: number;        // A / ||c̃_t||²
  topCovModeShare?: number;       // λ₁(Σ_c) / tr(Σ_c)
  topCorrModeShare: number;       // λ₁(R_c) / N (reference comparator)
  orthogonalStrain: number;       // B: ||c̃_t - (v₁ᵀ c̃_t) v₁||²
  orthogonalShare: number;        // B / ||c̃_t||²
  mahalanobisLwId: number;        // C (primary, default target): c̃_tᵀ Σ̂_c⁻¹ c̃_t using active shrinkageTarget (μI)
  mahalanobisLwIdentity?: number; // Historical canonical identity-target (I) comparator
  mahalanobisRaw: number;         // unshrunk c̃_tᵀ Σ_c⁻¹ c̃_t (diagnostic comparison)
  // Pairwise Spearman independence over the causal covariance window
  corrAB: number | null;
  corrAC: number | null;
  corrBC: number | null;
  // Research quadrant hypothesis (strictly observational, frozen boundaries — kept for compatibility)
  researchQuadrant: {
    id: 'LOW_B_HIGH_M2';
    label: 'Low B / High M²';
    status: 'Shadow hypothesis';
    boundaryMode: 'Frozen initial calibration median';
    calibrationBars: number;
    bThreshold: number | null;
    m2Threshold: number | null;
    activeOnLatestBar: boolean | null;
    horizons: CfQuadrantHorizonStats[];
  };
  // Eigenvalue-mode share of M²_LW (diagnoses Mode 1 vs orthogonal tail-mode drivers)
  mode1M2Share?: number;
  tailHalfM2Share?: number;
  // Causal rolling percentile ranks P_t(X) = PercentileRank(X_t | X_{t-W}..X_{t-1}) — zero lookahead
  causalRankTelemetry?: {
    windowTarget: number;
    windowUsed: number;
    pA: number | null;
    pB: number | null;
    pM2: number | null;
    rankQuadrant: 'LB_LM' | 'LB_HM' | 'HB_LM' | 'HB_HM' | null;
    lowBHighM2Active: boolean | null;
    mode1M2Share: number | null;
    tailHalfM2Share: number | null;
  };
}

export interface SpectralControlSummary {
  asOfTimestamp: string;
  symbolCount: number;
  sampleObservations: number;
  effectiveObservations: number;
  meanLag1Autocorr: number;
  qRatio: number;
  rmtReliability: 'Reliable' | 'Cautionary' | 'Low-Sample / Noisy';
  stationarityRatio: number;
  stationarityWarning: boolean;
  mpUpperEdge: number;
  mpLowerEdge: number;
  signalEigenvalueCount: number;
  topEigenvalue: number;
  topEigenvalueShare: number;
  top3EigenvalueShare: number;
  spectralEntropy: number;
  effectiveIndependentBets: number;
  participationRatioBets: number;
  diversificationRatio: number;
  eigenvectorStability: number | null;
  subspaceOverlapTop2: number | null;
  fiedlerValue: number;
  diversificationScale: number;
  portfolioVolBps: number;
  positiveOnlyVolBps: number;
  signedHedgeReductionPct: number;
  clusters: SpectralClusterInfo[];
  symbolMetrics: Record<SymbolId, SpectralSymbolMetrics>;
  contributions: SpectralPortfolioContribution[];
  ledoitWolfShadow?: SpectralLedoitWolfShadow | null;
  cfDecomposition?: CfCrossSectionalDecomposition | null;
}

export interface SymbolPermutationEntropy {
  symbol: SymbolId;
  sector: string;
  hNorm4: number;
  hNorm5: number | null;
  windowBars: number;
  sampleAdequate4: boolean;
  sampleAdequate5: boolean;
}

export interface ConditionalInformationMetric {
  id: string;
  label: string;
  targetLabel: string;
  conditioningLabel: string;
  sampleCount: number;
  baseEntropyBits: number;
  fullEntropyBits: number;
  cmiRawBits: number;
  cmiBiasCorrectedBits: number;
  shuffleNullMeanBits: number;
  shuffleNullP95Bits: number;
  entropyReductionPct: number;
  incrementalSignalDetected: boolean;
}

export interface InformationTheoryDiagnostics {
  observationalOnly: true;
  asOfTimestamp: string;
  symbolCount: number;
  observationCount: number;
  meanPermutationEntropy4: number;
  meanPermutationEntropy5: number | null;
  lowestEntropySymbols: SymbolPermutationEntropy[];
  highestEntropySymbols: SymbolPermutationEntropy[];
  metrics: ConditionalInformationMetric[];
  metaErrorInfoMetric: ConditionalInformationMetric | null;
}

export interface QuantSignalSnapshot {
  symbol: SymbolId;
  timestamp: string;
  sector: string;
  /** Orthogonalized 2-factor Residual Leadership Efficiency RLE = sign(R) * P * log(1 + E_res). */
  rleRaw: number;
  /** Cross-sectionally standardized RLE z-score across live peer equities. */
  rleZ: number;
  /** Cross-sectional RLE percentile rank [0, 100] (100 = strongest leader). */
  rleRankPct: number;
  /** Trailing 16-bar cumulative 2-factor residual return in bps. */
  rleCumulativeResBps: number;
  /** Directional persistence P_i in [0, 1] across trailing residual returns. */
  rlePersistence: number;
  /** Scale-invariant residual efficiency (idiosyncratic IR = |R_i| / (sqrt(n) * sigma_eps)). */
  rleInfoRatio: number;
  /** Causal market beta to SPY estimated strictly on prior bars. */
  rleMarketBeta: number;
  /** Causal orthogonalized sector beta estimated strictly on prior bars. */
  rleSectorBeta: number;
  /** Factor source used for sector residualization (e.g. 'XLK' or 'PeerBasket'). */
  rleSectorSource: string;
  /** Signed Liquidity Absorption Asymmetry [-1, +1] (up-move per ClockAdjDV vs down-move). */
  laaScore: number;
  laaZ: number;
  /** Cross-Sectional Information Surprise (signed outlier surprise vs peers, [-4, +4]). */
  cisScore: number;
  cisMagnitude: number;
  /** Volatility Transition Pressure (signed compression -> expansion release [-3, +3]). */
  vtpScore: number;
  vtpCompressionRatio: number;
  isSqueezeRelease: boolean;
  /** Combined bounded live adjustment applied when strategy useLiveQuantSignals !== false. */
  quantCompositeScore: number;
  quantScoreDelta: number;
  quantSizeScale: number;
  quantConvictionNudge: number;
  sampleBars: number;
}

export interface QuantHorizonValidationRow {
  horizonBars: 1 | 2 | 4 | 8;
  sampleObservations: number;
  icRle: number | null;
  icLaa: number | null;
  icCis: number | null;
  icVtp: number | null;
  rleTopQuintileNetBps: number | null;
  rleBottomQuintileNetBps: number | null;
  rleQ5MinusQ1Bps: number | null;
  rleLeaderHitRatePct: number | null;
}

export interface QuantOutcomeBucket {
  id: string;
  label: string;
  tradeCount: number;
  winCount: number;
  winRatePct: number | null;
  totalNetPnl: number | null;
  avgNetPnlPct: number | null;
  diagnosticNote: string;
}

export interface LiveQuantControlSummary {
  asOfTimestamp: string;
  universeCount: number;
  equityCount: number;
  meanRle: number;
  meanPersistence: number;
  squeezeReleaseCount: number;
  symbols: Record<SymbolId, QuantSignalSnapshot>;
  topLeaders: QuantSignalSnapshot[];
  weakestLaggards: QuantSignalSnapshot[];
  horizonValidation: QuantHorizonValidationRow[];
  liveOutcomeAttribution: QuantOutcomeBucket[];
}

export interface RawCandle {
  index: number;
  timestamp: string;
  barEpochMs?: number;
  isRegularHours: boolean;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  volumeSource?: 'alpaca-iex' | 'alpaca-sip' | 'yahoo-consolidated' | 'sim';
}

export type SessionWindow = 'Open Drive' | 'Midday Chop' | 'Power Hour' | 'Extended';

export interface Candle extends RawCandle {
  regime: MarketRegime;
  sessionWindow: SessionWindow;
  ema9: number;
  ema21: number;
  rsi14: number;
  macdHist: number;
  zScore20: number;
  bbUpper20: number;
  bbMiddle20: number;
  bbLower20: number;
  atr14: number;
  volumeZ: number;
  vwap: number;
  vwapDistancePct: number;
  adx14: number;
  plusDi14: number;
  minusDi14: number;
  er5: number;
  er20: number;
  atrPct20Norm: number;
  rvol20?: number;
  clv?: number;
  intradayReturnPct?: number;
  gapPct?: number;
  vwapReclaim?: boolean;
  liquiditySweepReclaim?: boolean;
  czarFactor?: number;
  czarFactorRaw?: number;
  czarUnnorm?: number;
  czarAtrOnly?: number;
  czarTrend?: number;
  czarTrendChange?: number;
  czarTrendDelta?: number;
  czarImpulse?: number;
  czarLegacy?: number;
  czarPriceZ?: number;
  czarEmaAtr?: number;
  czarVolZ?: number;
  czarVolNormTier?: CzarVolNormTier;
  czarAtrRatio?: number;
  czarRegimeScale?: number;
  /** Unclipped tail excess discarded by softClipCzar: max(0, |Zp| - |3*tanh(Zp/3)|). */
  czarTailExcess?: number;
  /** Continuous viscous-elastic fracture yield Y_t = 0.25 * max(0, P_t) (zero clip dead-zone). */
  czarYield?: number;
  /** Dimensionless phase-space elastic energy E_t = 0.5*Zp^2 + 2*deltaT^2 (>= 0). */
  czarElasticEnergy?: number;
  /** Signed viscous-elastic fracture power P_t = phi_t * Zp * (2*deltaT); >0 stretching away, <0 elastic snap-back. */
  czarFracturePower?: number;
  /** Dimensionless liquidity friction ratio R_t = M_v / max(r_t, 0.35); high = absorption, low = unresisted move. */
  czarLiquidityFriction?: number;
  /** Disambiguates high-volume absorption from thin-book fragile vacuums and high-volume participation expansion. */
  czarLiquidityRegime?: CzarLiquidityRegime;
  czarElasticState?: CzarElasticState;
  /** Strictly causal log-range price-impact Z-score (clock-adjusted dollar volume normalized). */
  obsRangeImpactZ?: number;
}

export type CzarLiquidityRegime =
  | 'neutral'
  | 'absorption'
  | 'fragile-vacuum'
  | 'participation';

export interface CzarViscousElasticPhase {
  /** Dimensionless phase-space displacement q_t = prior-20 Z_p (sigma units). */
  displacement: number;
  /** Dimensionless phase-space velocity qDot_t = frozen-ATR deltaT (ATR_{t-1} units/bar). */
  velocity: number;
  /** Phase-space radius r_t = sqrt(q_t^2 + 4*qDot_t^2) (>= 0). */
  phaseRadius: number;
  /** Dimensionless elastic energy E_t = 0.5*q_t^2 + 2*qDot_t^2 (>= 0). */
  elasticEnergy: number;
  /** Signed fracture power P_t = phi_t * q_t * (2*qDot_t). >0 stretching away, <0 snapping back. */
  fracturePower: number;
  /** Dimensionless liquidity friction ratio R_t = M_v / max(r_t, 0.35). */
  liquidityFriction: number;
  /** Bounded inverse-damping multiplier phi_t in [0.80, 1.25]. */
  fragilityMult: number;
  /** Economic damping regime separating absorption, fragile vacuum, and participation. */
  liquidityRegime: CzarLiquidityRegime;
  /** Continuous non-negative yield scalar Y_t = 0.25 * max(0, P_t) for backward-compatible thresholds. */
  yieldIndex: number;
}

export type CzarElasticState =
  | 'neutral'
  | 'elastic-dip'
  | 'dip-tension'
  | 'dip-fracture'
  | 'elastic-stall'
  | 'upside-breakout';

export type CzarVolNormTier = 'slot' | 'slot3' | 'window' | 'session' | 'rolling' | 'warmup';

export interface CzarAblationRow {
  id:
    | 'legacy'
    | 'stretch'
    | 'atr-only'
    | 'unnorm'
    | 'trend'
    | 'trend-delta'
    | 'impulse'
    | 'price-only';
  label: string;
  sampleSize: number;
  signalCount4: number;
  ic1: number | null;
  ic2: number | null;
  ic4: number | null;
  ic8: number | null;
  hitRate4Pct: number | null;
  avgNetRet4Bps: number | null;
  mfeMaeRatio4: number | null;
  corrWithRawZ: number | null;
}

export type StrategyId = 'neural-perceptron' | 'mean-reversion' | 'regime-ensemble';

export type DeskRegime = 'TREND' | 'MEAN_REVERT' | 'CHOP';

export interface DeskMetaAllocatorState {
  initialCapital: number;
  equity: number;
  peakEquity: number;
  maxDrawdownPct: number;
  activeRegime: DeskRegime;
  regimeWeights: Record<DeskRegime, Record<StrategyId, number>>;
  currentWeights: Record<StrategyId, number>;
  equityCurve: EquityPoint[];
  updates: number;
  spectralSummary?: SpectralControlSummary | null;
}

export interface StrategyWeights {
  emaCross: number;
  rsi: number;
  macd: number;
  zScore: number;
  volume: number;
  bias: number;
}

export interface MetaLabelWeights {
  primaryConviction: number;
  trendRegimeFit: number;
  vwapFairness: number;
  breadthAlignment: number;
  residualSpread: number;
  volatilityPenalty: number;
  overlayAlignment?: number;
  sessionCensoringPenalty?: number;
  bias: number;
}

export interface StrategyConfig {
  id: StrategyId;
  version: string;
  name: string;
  summary: string;
  confidenceThreshold: number;
  maxPositionPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  learningRate: number;
  feeBps: number;
  useAtrSizingAndStops: boolean;
  useBreadthFilter: boolean;
  useTimeOfDayFilter: boolean;
  useVwapAnchor: boolean;
  useAdxRegimeGate: boolean;
  useBetaResidualSpread: boolean;
  useMetaLabeling: boolean;
  useEvKellyGate?: boolean;
  /** Enables active Czar Factor 2.1 (CF₂ + Yield/Fracture Y_t) scoring, veto, and sizing adjustments. */
  useCzarFactor?: boolean;
  /** Enables live cross-sectional RLE, LAA, CIS, and VTP overlay adjustments in live & WFO paper evaluation. */
  useLiveQuantSignals?: boolean;
  metaThreshold: number;
  maxHoldingBars: number;
  /**
   * Integration mode for Czar Factor 2.1:
   * - 'active': modifies entry scores, blocks elastic rally stalls & plastic dip fractures, and applies bounded sizing
   * - 'observational' | 'shadow-gate' | 'shadow-score': strictly read-only shadow telemetry
   */
  czarIntegrationMode?: CzarIntegrationMode;
  /**
   * Execution lane separating live paper testing from strictly observational shadow data collection:
   * - 'live': participates in live capital allocation, shared desk exposure caps, and Alpaca OMS targets
   * - 'shadow-only': evaluates signals, shadow trades, competing risks, and Czar attribution with zero live BUY execution, zero allocator weight, and zero broker OMS targets
   */
  sleeveMode?: SleeveExecutionMode;
  /** Multiplier on round-trip cost (bps) for the EV admission floor (default 0.35). */
  evBufferMultiplier?: number;
  /** Minimum EV floor (bps) required to admit a new BUY (default 5). */
  minEvFloorBps?: number;
}

export type SleeveExecutionMode = 'live' | 'shadow-only';

export type CzarIntegrationMode = 'observational' | 'shadow-gate' | 'shadow-score' | 'active';

export type CzarBand = 'deep-dip' | 'dip' | 'neutral' | 'rally' | 'extended-rally';

export type CzarTurnState = 'curling-up' | 'falling' | 'accelerating' | 'cooling' | 'flat';

export interface CzarSignalContext {
  czarFactor: number;
  czarFactorRaw: number;
  czarPriceZ: number;
  czarTrend: number;
  czarTrendChange: number;
  czarTrendDelta: number;
  czarImpulse: number;
  czarVolZ: number;
  czarVolMult: number;
  czarVolNormTier?: CzarVolNormTier;
  czarRegimeScale: number;
  czarTailExcess: number;
  czarYield: number;
  czarElasticEnergy: number;
  czarFracturePower: number;
  czarLiquidityFriction: number;
  czarLiquidityRegime: CzarLiquidityRegime;
  elasticState: CzarElasticState;
  band: CzarBand;
  turnState: CzarTurnState;
  thinTape: boolean;
  pullbackInUptrend: boolean;
}

export interface CzarAdvisoryAssessment {
  mode: CzarIntegrationMode;
  /** True when mode === 'active' and the factor actively influenced strategy evaluation. */
  applied: boolean;
  stance: 'supportive' | 'neutral' | 'caution';
  wouldFavorDip: boolean;
  wouldFlagFallingKnife: boolean;
  wouldFlagDipFracture: boolean;
  wouldFlagChasing: boolean;
  wouldFlagUpsideBreakout: boolean;
  wouldFlagThinTape: boolean;
  wouldVetoBuy: boolean;
  /** Bounded score adjustment computed for this strategy sleeve. Applied to rawScore only when applied === true. */
  shadowScoreDelta: number;
  /** Actual threshold shift applied when active (e.g. +0.04 on dip-tension). */
  thresholdShift: number;
  /** Bounded position size multiplier [0.75, 1.12]. Applied only when applied === true. */
  sizeScale: number;
  /** Optional rationale explaining why Czar vetoed a BUY candidate. */
  vetoReason?: string;
  summary: string;
  context: CzarSignalContext;
}

export interface CzarCounterfactualBucket {
  id: string;
  label: string;
  tradeCount: number;
  winCount: number;
  winRatePct: number | null;
  totalNetPnl: number;
  avgNetPnl: number | null;
}

export interface CzarAttributionStageStats {
  stage: string;
  count: number;
  resolvedCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
}

export interface CzarAttributionSummary {
  totalCandidates: number;
  resolvedCandidates: number;
  executedBuys: number;
  admittedByCzarCount: number;
  admittedByCzarWinRatePct: number | null;
  admittedByCzarAvgPnlPct: number | null;
  rejectedByCzarCount: number;
  rejectedByCzarWinRatePct: number | null;
  rejectedByCzarAvgPnlPct: number | null;
  byBlockedStage: CzarAttributionStageStats[];
  highImpactCount: number;
  highImpactWinRatePct: number | null;
  lowImpactWinRatePct: number | null;
}

export interface CzarConditionSlice {
  id: string;
  label: string;
  count: number;
  winCount: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
}

export interface CzarScoreDeltaRegimeRow {
  regime: MarketRegime;
  negCount: number;
  negWinRatePct: number | null;
  negAvgPnlPct: number | null;
  posCount: number;
  posWinRatePct: number | null;
  posAvgPnlPct: number | null;
}

export interface CzarStallExitHorizonStats {
  horizonBars: 1 | 2 | 4 | 8;
  stallCount: number;
  stallValueAddedPct: number | null;
  stallWinBeatPct: number | null;
  elasticStateExitCount: number;
  elasticStateValueAddedPct: number | null;
  otherExitCount: number;
  otherValueAddedPct: number | null;
}

export interface CzarStateDwellRow {
  state: CzarElasticState;
  barCount: number;
  sharePct: number;
  episodeCount: number;
  avgDwellBars: number;
}

export interface CzarStateTransitionStats {
  totalBars: number;
  totalTransitions: number;
  pingPongFlips: number;
  pingPongRatePct: number;
  byState: CzarStateDwellRow[];
  topTransitions: Array<{ from: CzarElasticState; to: CzarElasticState; count: number }>;
}

export interface CzarThinTapeAttributionRow {
  id: string;
  label: string;
  count: number;
  winRatePct: number | null;
  avgNetPnlPct: number | null;
  avgRangeImpactZ: number | null;
  avgImpactBps: number | null;
}

export type ValidationStatus =
  | 'ENGINEERING_CHECK'
  | 'SHORT_HORIZON_BEHAVIORAL'
  | 'STATISTICAL_OOS_READY';

export interface ModelProvenance {
  strategyVersion: string;
  czarModel: string;
  czarFactorVersion: string;
  yieldFractureVersion: string;
  competingRisksMode: 'shadow-only';
  codeFingerprint: string;
  experimentId?: string;
}

export interface CzarWalkForwardDiagnostics {
  scopeLabel: 'OOS' | 'ALL';
  splitIndex: number;
  modelProvenance?: ModelProvenance;
  attributionSummary: CzarAttributionSummary;
  attributionRecords: CzarAttributionRecord[];
  stallExitHorizons: CzarStallExitHorizonStats[];
  elasticDipSlices: CzarConditionSlice[];
  scoreDeltaByRegime: CzarScoreDeltaRegimeRow[];
  stateStability: CzarStateTransitionStats;
  thinTapeAttribution: CzarThinTapeAttributionRow[];
  spectralControl?: SpectralControlSummary | null;
  informationTheory?: InformationTheoryDiagnostics | null;
  liveQuant?: LiveQuantControlSummary | null;
}

export type MacroStance = 'Calm' | 'Elevated' | 'Stress';

export interface MacroRegimeContext {
  fetchedAtIso: string;
  vixLevel: number | null;
  vixChangePct: number | null;
  yield10yPct: number | null;
  yieldCurve10y2yPct: number | null;
  hyCreditSpreadPct: number | null;
  dxyLevel: number | null;
  hygTltRatioDeltaPct: number | null;
  macroStance: MacroStance;
  exposureScale: number;
  sources: string[];
}

export type SignalAction = 'BUY' | 'SELL' | 'HOLD';

export interface FeatureContribution {
  label: string;
  rawValue: string;
  contribution: number;
}

export type CzarBlockedStage =
  | 'NONE'
  | 'OPEN_STABILIZATION'
  | 'LIQUIDITY_CHOP_GUARD'
  | 'CONFIDENCE_GATE'
  | 'META_LABELER'
  | 'CZAR_HARD_VETO'
  | 'EV_GATE'
  | 'BOLLINGER_GATE'
  | 'ORDER_FLOW_GATE'
  | 'COOLDOWN_GUARD'
  | 'RISK_GATEWAY';

export type CzarAdmissionEffect =
  | 'admitted-by-czar'
  | 'rejected-by-czar-score'
  | 'pass-unchanged'
  | 'fail-unchanged';

export interface CzarAttributionSnapshot {
  preCzarBuyProb: number;
  postCzarBuyProb: number;
  buyProbDelta: number;
  preCzarGate: number;
  postCzarGate: number;
  gateShift: number;
  scoreDelta: number;
  sizeScale: number;
  admissionEffect: CzarAdmissionEffect;
  blockedStage: CzarBlockedStage;
}

export interface CzarAttributionRecord {
  id: string;
  strategyId: StrategyId;
  symbol: SymbolId;
  openedAtTimestamp: string;
  openedAtIndex: number;
  status: 'OPEN' | 'RESOLVED';
  finalAction: SignalAction;
  blockedStage: CzarBlockedStage;
  admissionEffect: CzarAdmissionEffect;
  preCzarBuyProb: number;
  postCzarBuyProb: number;
  buyProbDelta: number;
  preCzarGate: number;
  postCzarGate: number;
  gateShift: number;
  czarScoreDelta: number;
  czarSizeScale: number;
  metaPassProb?: number;
  /** Strictly read-only shadow Meta probability evaluated with sessionCensoring = 0. */
  metaUncensoredProb?: number;
  metaSessionCensoring?: number;
  /** Strictly read-only shadow decision isolating Czar hard fracture/stall veto from score-shifts. */
  czarVetoOnlyAction?: 'HOLD' | 'PASS';
  netEvBps?: number;
  kellyScale?: number;
  czarFactor?: number;
  czarYield?: number;
  czarElasticEnergy?: number;
  czarFracturePower?: number;
  czarLiquidityFriction?: number;
  czarLiquidityRegime?: CzarLiquidityRegime;
  czarElasticState?: CzarElasticState;
  czarVolZ?: number;
  czarTrendDelta?: number;
  czarRegimeScale?: number;
  regime?: MarketRegime;
  atrPct20Norm?: number;
  breadthSupport?: number;
  volumeSource?: RawCandle['volumeSource'];
  metaThreshold?: number;
  obsRangeImpactZ?: number;
  obsReturnImpactZ?: number;
  obsSectorBench?: string;
  obsSectorRes4Bps?: number;
  rleRaw?: number;
  rleZ?: number;
  rleRankPct?: number;
  rlePersistence?: number;
  rleInfoRatio?: number;
  laaScore?: number;
  cisScore?: number;
  vtpScore?: number;
  preQuantBuyProb?: number;
  postQuantBuyProb?: number;
  quantScoreDelta?: number;
  quantSizeScale?: number;
  quantAdmissionEffect?: QuantAdmissionEffect;
  entryPrice: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldingBars: number;
  barsHeld: number;
  lastEvaluatedTimestamp?: string;
  exitTimestamp?: string;
  exitPrice?: number;
  exitReason?: 'TP' | 'SL' | 'VERTICAL' | 'EOD';
  virtualNetPnlPct?: number;
  outcomeLabel?: 0 | 1;
  /** Strictly read-only shadow competing-risks barrier probability prediction (never alters execution). */
  competingRisksShadow?: CompetingRisksShadowPrediction;
}

export interface CompetingRisksShadowPrediction {
  horizonBars: number;
  remainingMinutesToFlatten: number;
  truncationMode: 'EOD' | 'VERTICAL';
  sessionWindow?: 'MORNING' | 'MIDDAY' | 'LATE';
  pTpBeforeSl: number;
  pSlBeforeTp: number;
  survivalProbH: number;
  pTruncPositive: number;
  pWin: number;
  pLoss: number;
  shadowNetEvBps: number;
  roundTripCostBps: number;
  features?: [number, number, number, number, number];
}

export interface CompetingRisksShadowState {
  betaTp: number[];
  betaSl: number[];
  betaEodPos: number[];
  betaVertPos: number[];
  updates: number;
  eodTruncCount: number;
  vertTruncCount: number;
  eodPosEma: number;
  vertPosEma: number;
  eodWinMagEma: number;
  eodLossMagEma: number;
  vertWinMagEma: number;
  vertLossMagEma: number;
  /** Strictly shadow TOD-conditioned empirical-Bayes TR calibration (Morning/Midday/Late). */
  todCounts?: { MORNING: number; MIDDAY: number; LATE: number };
  todPosEma?: { MORNING: number; MIDDAY: number; LATE: number };
  todWinMagEma?: { MORNING: number; MIDDAY: number; LATE: number };
  todLossMagEma?: { MORNING: number; MIDDAY: number; LATE: number };
}

export type QuantAdmissionEffect =
  | 'admitted-by-quant'
  | 'rejected-by-quant'
  | 'pass-unchanged'
  | 'fail-unchanged';

export interface ModelDecision {
  symbol: string;
  candleIndex: number;
  timestamp: string;
  action: SignalAction;
  confidence: number;
  score: number;
  rationale: string;
  contributions: FeatureContribution[];
  buyProb?: number;
  /** Actual shifted BUY probability gate after time-of-day, ADX, breadth, and Czar shifts. */
  effectiveEntryThreshold?: number;
  metaPassProb?: number;
  /** Strictly read-only shadow Meta probability with EOD sessionCensoring set to 0. */
  metaUncensoredProb?: number;
  metaSessionCensoring?: number;
  metaVetoed?: boolean;
  kellyScale?: number;
  czarSizeScale?: number;
  czarVetoed?: boolean;
  netEvBps?: number;
  /** Optional stop/fill price override when an intrabar hard stop triggers at stop level or open gap. */
  executionPriceOverride?: number;
  /** Czar Factor 2.1 evaluation (active when strategy czarIntegrationMode === 'active', read-only otherwise). */
  czarAdvisory?: CzarAdvisoryAssessment;
  /** Strictly passive intervention attribution snapshot comparing pre-Czar vs post-Czar/Meta/EV evaluation. */
  czarAttribution?: CzarAttributionSnapshot;
  /** Live cross-sectional RLE / LAA / CIS / VTP snapshot and pre/post admission delta. */
  quantSignal?: QuantSignalSnapshot;
  preQuantBuyProb?: number;
  postQuantBuyProb?: number;
  quantScoreDelta?: number;
  quantSizeScale?: number;
  quantAdmissionEffect?: QuantAdmissionEffect;
}

export interface EntryFeatureSnapshot {
  emaSpread: number;
  rsiCentered: number;
  macdNorm: number;
  zScore20: number;
  volAligned: number;
  vwapDistPct?: number;
  adx14?: number;
  plusDi14?: number;
  minusDi14?: number;
  regime?: MarketRegime;
  macdHist?: number;
  breadthRollingTop?: boolean;
  isBearishTrend?: boolean;
  atrPct?: number;
  atrPct20Norm?: number;
  er5?: number;
  er20?: number;
  betaToSpy?: number;
  corrToSpy?: number;
  residualZScore20?: number;
  intradayRelStrengthVsSpy?: number;
  breadthSupport?: number;
  clv?: number;
  rvol20?: number;
  obsRangeImpactZ?: number;
  vwapReclaim?: boolean;
  liquiditySweepReclaim?: boolean;
  primaryConfidence?: number;
  metaPassProb?: number;
  sessionCensoring?: number;
  /** Read-only Czar Factor 2.0 telemetry captured on entry & vetoed shadow trades for future credit assignment. */
  czarFactor?: number;
  czarFactorRaw?: number;
  czarTrend?: number;
  czarTrendDelta?: number;
  czarImpulse?: number;
  czarVolZ?: number;
  czarVolNormTier?: CzarVolNormTier;
  czarRegimeScale?: number;
  czarTailExcess?: number;
  czarYield?: number;
  czarElasticEnergy?: number;
  czarFracturePower?: number;
  czarLiquidityFriction?: number;
  czarLiquidityRegime?: CzarLiquidityRegime;
  czarElasticState?: CzarElasticState;
  /** Live cross-sectional Quant signals captured on entry for attribution diagnostics. */
  rleRaw?: number;
  rleZ?: number;
  rleRankPct?: number;
  rlePersistence?: number;
  rleInfoRatio?: number;
  laaScore?: number;
  cisScore?: number;
  vtpScore?: number;
  quantScoreDelta?: number;
  quantSizeScale?: number;
  overlayAlignment?: number;
}

export interface ShadowTrade {
  id: string;
  symbol: SymbolId;
  source: 'META_VETO' | 'CONFIDENCE_GATE';
  openedAtTimestamp: string;
  openedAtIndex: number;
  barsHeld: number;
  lastEvaluatedTimestamp?: string;
  entryPrice: number;
  stopLossPct: number;
  takeProfitPct: number;
  maxHoldingBars: number;
  predictedProb: number;
  maxOverlap: number;
  entryFeatures: EntryFeatureSnapshot;
}

export interface Position {
  symbol: SymbolId;
  quantity: number;
  avgEntryPrice: number;
  marketPrice: number;
  openedAtIndex: number;
  openedAtTimestamp?: string;
  highWaterPrice?: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  /** Cumulative entry commission already paid on open shares so SELL realizedPnl reflects true round-trip net P&L. */
  entryFeesPaid?: number;
  entryFeatures?: EntryFeatureSnapshot;
}

export interface TradeFill {
  id: string;
  clientOrderId: string;
  strategyId?: StrategyId;
  timestamp: string;
  candleIndex: number;
  symbol: SymbolId;
  side: 'BUY' | 'SELL';
  origin: 'AI' | 'MANUAL';
  quantity: number;
  price: number;
  fee: number;
  entryFee?: number;
  entryPrice?: number;
  entryTimestamp?: string;
  barsHeld?: number;
  impactBps: number;
  iexParticipationPct?: number;
  realizedPnl: number | null;
  confidence: number | null;
  buyProb?: number;
  metaPassProb?: number;
  effectiveEntryThreshold?: number;
  preCzarBuyProb?: number;
  czarBuyProbDelta?: number;
  preCzarGate?: number;
  czarAdmissionEffect?: CzarAdmissionEffect;
  netEvBps?: number;
  kellyScale?: number;
  reason: string;
  rawVolume?: number;
  czarFactor?: number;
  czarFactorRaw?: number;
  czarTrend?: number;
  czarTrendChange?: number;
  czarTrendDelta?: number;
  czarImpulse?: number;
  czarLegacy?: number;
  czarPriceZ?: number;
  czarEmaAtr?: number;
  czarVolZ?: number;
  czarVolNormTier?: CzarVolNormTier;
  czarAtrRatio?: number;
  czarRegimeScale?: number;
  czarTailExcess?: number;
  czarYield?: number;
  czarElasticEnergy?: number;
  czarFracturePower?: number;
  czarLiquidityFriction?: number;
  czarLiquidityRegime?: CzarLiquidityRegime;
  czarElasticState?: CzarElasticState;
  czarMode?: CzarIntegrationMode;
  czarAppliedDelta?: number;
  czarSizeScale?: number;
  er5?: number;
  er20?: number;
  adx14?: number;
  rsi14?: number;
  vwapDistancePct?: number;
  rvol20?: number;
  zScore20?: number;
  volumeZ?: number;
  regime?: MarketRegime;
  /** Strictly passive Week 2 research telemetry (never alters signals, gates, weights, or sizing). */
  obsSectorBench?: string;
  obsSectorBeta?: number;
  obsSectorRes1Bps?: number;
  obsSectorRes4Bps?: number;
  obsSectorRes8Bps?: number;
  obsSectorRes16Bps?: number;
  obsDispersionMadBps?: number;
  obsDispersionN?: number;
  obsTrAtrRatio?: number;
  obsBodyTrRatio?: number;
  obsClv?: number;
  obsUpperWickPct?: number;
  obsLowerWickPct?: number;
  obsClockAdjDollarVol?: number;
  obsReturnImpactBps?: number;
  obsRangeImpactBps?: number;
  obsReturnImpactZ?: number;
  obsRangeImpactZ?: number;
  obsImpactNormTier?: CzarVolNormTier;
  /** Live cross-sectional RLE / LAA / CIS / VTP attribution fields stamped onto TradeFill. */
  rleScore?: number;
  rleZ?: number;
  rleRankPct?: number;
  rlePersistence?: number;
  rleInfoRatio?: number;
  laaScore?: number;
  cisScore?: number;
  vtpScore?: number;
  preQuantBuyProb?: number;
  postQuantBuyProb?: number;
  quantScoreDelta?: number;
  quantSizeScale?: number;
  quantAdmissionEffect?: QuantAdmissionEffect;
}

export interface RiskLimits {
  executionMode: ExecutionMode;
  maxPortfolioExposurePct: number;
  maxSinglePositionPct: number;
  maxCorrelatedExposurePct: number;
  maxSectorExposurePct?: number;
  enableSpectralControl?: boolean;
  maxSpectralClusterExposurePct?: number;
  maxDailyLossPct?: number;
  enableMacroRegimeThrottle?: boolean;
  maxDeskAggregateExposurePct?: number;
  maxDeskSymbolStackPct?: number;
  maxOrderNotional: number;
  maxBarVolumePct: number;
  enforceMarketHours: boolean;
  flattenBeforeClose: boolean;
  maxBarAgeMinutes: number;
  allowShortSelling: false;
  allowMargin: false;
  halted: boolean;
}

export interface RiskEvent {
  id: string;
  timestamp: string;
  symbol: SymbolId;
  side: 'BUY' | 'SELL';
  origin: 'AI' | 'MANUAL';
  status: 'APPROVED' | 'BLOCKED';
  rule: string;
  detail: string;
}

export interface EquityPoint {
  index: number;
  timestamp: string;
  equity: number;
  benchmarkEquity: number;
  drawdownPct: number;
}

export interface PortfolioState {
  strategyId: StrategyId;
  initialCapital: number;
  cash: number;
  realizedPnl: number;
  totalFees: number;
  peakEquity: number;
  maxDrawdownPct: number;
  positions: Record<SymbolId, Position>;
  trades: TradeFill[];
  riskEvents: RiskEvent[];
  equityCurve: EquityPoint[];
  benchmarkShares: Record<SymbolId, number>;
  weights: StrategyWeights;
  weightUpdates: number;
  metaWeights: MetaLabelWeights;
  metaUpdates: number;
  metaTruePositives: number;
  metaTotalEvaluated: number;
  metaBrierSum?: number;
  brierCusum?: number;
  rollingBrierEma?: number;
  cusumLocked?: boolean;
  cusumLockTrips?: number;
  shadowTrades?: ShadowTrade[];
  shadowUpdates?: number;
  shadowEvaluated?: number;
  shadowFalseNegatives?: number;
  shadowBrierSum?: number;
  /** Bayesian online outcome calibration (win rate & average win/loss magnitudes) per sleeve. */
  emaWinRate?: number;
  emaAvgWinPct?: number;
  emaAvgLossPct?: number;
  resolvedOutcomeCount?: number;
  /** Strictly passive candidate & veto intervention attribution log (never adapts weights or alters signals). */
  attributionLog?: CzarAttributionRecord[];
  /** Strictly passive competing-risks barrier shadow learner state (never adapts live trading parameters). */
  competingRisksState?: CompetingRisksShadowState;
  /** Per-symbol bar index until which autonomous AI re-entry is paused after a losing exit. */
  cooldownUntilIndexBySymbol?: Record<SymbolId, number>;
  /** Per-symbol bar timestamp when the losing-exit cooldown started (handles sliding-window live feeds cleanly). */
  cooldownTriggeredAtTimestampBySymbol?: Record<SymbolId, string>;
  /** Current session date key & equity snapshot for intraday daily drawdown circuit-breaker. */
  sessionDateKey?: string;
  sessionStartEquity?: number;
}

export interface OmsOrderRecord {
  clientOrderId: string;
  alpacaOrderId?: string | null;
  strategyId?: StrategyId | null;
  symbol: SymbolId;
  side: 'buy' | 'sell';
  orderType: 'market' | 'stop';
  qty: number;
  stopPrice?: number | null;
  status: string;
  filledQty: number;
  filledAvgPrice?: number | null;
  protectiveStopOrderId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdoptedBrokerPosition {
  symbol: SymbolId;
  qty: number;
  avgEntryPrice: number;
  originStrategyId: StrategyId | null;
  originClientOrderId: string | null;
  priorStopPrice: number | null;
  protectiveStopPrice: number | null;
  belowPriorStop: boolean;
  adoptedAtIso: string;
}

export interface OmsPositionDiff {
  symbol: SymbolId;
  deskQty: number;
  brokerQty: number;
  deltaQty: number;
  protectiveStopPrice?: number | null;
  protectiveStopOrderId?: string | null;
  avgEntryPrice?: number | null;
  currentPrice?: number | null;
  marketValue?: number | null;
  unrealizedPl?: number | null;
  unrealizedIntradayPl?: number | null;
  originStrategyId?: StrategyId | null;
  adopted?: boolean;
  belowPriorStop?: boolean;
  status: 'MATCHED' | 'ADOPTED' | 'DESK_ONLY' | 'BROKER_ONLY' | 'QTY_MISMATCH';
}

export interface OmsReconciliationSnapshot {
  syncedAtIso: string;
  brokerConnected: boolean;
  paperOnlyLocked: boolean;
  brokerEquity: number | null;
  brokerLastEquity?: number | null;
  brokerDayPnl?: number | null;
  brokerDayPnlPct?: number | null;
  brokerLongMarketValue?: number | null;
  brokerShortMarketValue?: number | null;
  brokerCash: number | null;
  brokerBuyingPower: number | null;
  openOrderCount: number;
  openStopCount: number;
  discrepancyCount: number;
  adoptedCount?: number;
  routedOrdersCount: number;
  latestBrokerOrderDate?: string | null;
  positionDiffs: OmsPositionDiff[];
  lastSyncError?: string | null;
}

export interface LiveDeskServerState {
  initialized: boolean;
  active: boolean;
  autoExecuteAI: boolean;
  activeSymbols?: SymbolId[];
  researchSymbols?: SymbolId[];
  researchEligibility?: UniverseEligibilitySummary | null;
  spectralControl?: SpectralControlSummary | null;
  informationTheory?: InformationTheoryDiagnostics | null;
  liveQuant?: LiveQuantControlSummary | null;
  omsStatus?: OmsReconciliationSnapshot | null;
  adoptedBrokerPositions?: AdoptedBrokerPosition[];
  strategyConfigs: Record<StrategyId, StrategyConfig>;
  riskLimits: RiskLimits;
  candlesBySymbol: Record<SymbolId, Candle[]> | null;
  sleeves: Record<StrategyId, PortfolioState> | null;
  metaAllocator?: DeskMetaAllocatorState | null;
  decisionsByStrategy: Record<StrategyId, Record<SymbolId, ModelDecision>> | null;
  lastPollAtIso: string | null;
  lastNewBarTimestamp: string | null;
  lastFlattenDateEt: string | null;
  serverTimeEt: string;
  heartbeatAlert: string | null;
  macroContext?: MacroRegimeContext | null;
  volumeFeedMode?: 'alpaca-iex+yahoo' | 'alpaca-sip' | 'alpaca-iex' | 'public-yahoo' | 'simulated';
  stateVersion?: number;
  unchanged?: boolean;
}

export interface BacktestRow {
  strategyId: StrategyId;
  strategyVersion: string;
  strategyName: string;
  symbol: SymbolId;
  horizonBars: number;
  inSamplePct: number;
  feeBps: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  benchmarkOosReturnPct: number;
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  oosBars?: number;
  oosActiveBars?: number;
  oosSessionCount?: number;
  totalSessionCount?: number;
  oosGuardedSharpe?: number | null;
  oosDailySharpe?: number | null;
  oosSharpeSampleReady?: boolean;
  oosDailySharpeSampleReady?: boolean;
  validationStatus?: ValidationStatus;
  modelProvenance?: ModelProvenance;
  maxDrawdownPct: number;
  winRatePct: number;
  tradeCount: number;
  profitFactor: number;
  finalEquity: number;
  datasetFingerprint: string;
  validationFlags: string[];
}

export interface PortfolioBacktestSummary {
  strategyId: StrategyId;
  strategyVersion: string;
  strategyName: string;
  horizonBars: number;
  inSamplePct: number;
  feeBps: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  benchmarkOosReturnPct: number;
  outOfSampleSharpe: number;
  outOfSampleSortino: number;
  oosBars?: number;
  oosActiveBars?: number;
  oosSessionCount?: number;
  totalSessionCount?: number;
  oosGuardedSharpe?: number | null;
  oosDailySharpe?: number | null;
  oosSharpeSampleReady?: boolean;
  oosDailySharpeSampleReady?: boolean;
  validationStatus?: ValidationStatus;
  modelProvenance?: ModelProvenance;
  maxDrawdownPct: number;
  /** Legacy combined (IS + OOS) closed-trade stats kept for backward compatibility; prefer explicit oos* / is* / combined* fields. */
  winRatePct: number;
  profitFactor: number;
  tradeCount: number;
  /** Explicit IS-only closed trades (exitBar < splitIndex). */
  isTradeCount?: number;
  isWinRatePct?: number;
  isProfitFactor?: number;
  /** Explicit OOS-only closed trades (exitBar >= splitIndex, exit-date attribution). */
  oosTradeCount?: number;
  /** OOS trades both entered and exited inside OOS (entryBar >= splitIndex && exitBar >= splitIndex). */
  oosEnteredTradeCount?: number;
  /** Boundary carry-over trades opened in IS (entryBar < splitIndex) and closed in OOS (exitBar >= splitIndex). */
  oosBoundaryCarryOverCount?: number;
  oosWinRatePct?: number;
  oosProfitFactor?: number;
  oosMaxDrawdownPct?: number;
  oosGrossPnl?: number;
  oosFees?: number;
  oosSlippage?: number;
  oosNetPnl?: number;
  oosDailyReturnMeanPct?: number | null;
  oosDailyReturnStdPct?: number | null;
  oosDailyReturnCount?: number;
  /** Explicit combined (IS + OOS) closed-trade stats (isTradeCount + oosTradeCount === combinedTradeCount). */
  combinedTradeCount?: number;
  combinedWinRatePct?: number;
  combinedProfitFactor?: number;
  /** Separate IS and OOS equity curves (bar-close marked). */
  isEquityCurve?: number[];
  oosEquityCurve?: number[];
  riskBlockedCount: number;
  finalEquity: number;
  validationFlags: string[];
}

export type ExperimentVerdict = 'Pending Review' | 'Validated' | 'Inconclusive' | 'Rejected';

export interface ExperimentRecord {
  id: string;
  createdAt: string;
  title: string;
  hypothesis: string;
  limitations: string;
  verdict: ExperimentVerdict;
  strategyId: StrategyId;
  strategyName: string;
  strategyVersion: string;
  modelProvenance?: ModelProvenance;
  validationStatus?: ValidationStatus;
  oosSessionCount?: number;
  symbol: string;
  datasetFingerprint: string;
  horizonBars: number;
  feeBps: number;
  parameters: {
    confidenceThreshold: number;
    maxPositionPct: number;
    stopLossPct: number;
    takeProfitPct: number;
    learningRate: number;
  };
  metrics: {
    inSampleReturnPct: number;
    outOfSampleReturnPct: number;
    benchmarkReturnPct: number;
    sharpeRatio: number;
    guardedSharpeRatio?: number | null;
    dailySharpeRatio?: number | null;
    maxDrawdownPct: number;
    winRatePct: number;
    profitFactor: number;
    tradeCount: number;
  };
}
