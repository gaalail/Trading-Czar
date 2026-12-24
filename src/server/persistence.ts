import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CORE_SYMBOL_IDS } from '../engine/data/marketData';
import { hydrateCandleSeries, stripCandleToRaw } from '../engine/intelligence/indicators';
import { DEFAULT_RISK_LIMITS } from '../engine/risk';
import {
  getDefaultMetaWeightsForStrategy,
  getDefaultWeightsForStrategy,
  STRATEGIES,
  STRATEGY_LIST,
} from '../engine/strategies';
import type {
  Candle,
  CzarAttributionRecord,
  LiveDeskServerState,
  OmsOrderRecord,
  PortfolioState,
  RawCandle,
  RiskLimits,
  StrategyId,
  SymbolId,
  TradeFill,
} from '../engine/types';
import {
  cloneDefaultStrategyConfigs,
  createEmptyLiveState,
  LIVE_STATE_PATH,
  normalizeSymbolList,
  REGISTRY_PATH,
  resolveSafeKnowledgePath,
  SQLITE_DB_PATH,
  type StoredExperiment,
} from './config';

export interface SqlitePersistenceOptions {
  dbPath?: string;
  legacyWorkspacePath?: string;
  legacyRegistryPath?: string;
  mirrorWorkspaceJson?: boolean;
}

export interface SqlitePersistence {
  readonly dbPath: string;
  readLiveState: () => LiveDeskServerState;
  writeLiveState: (state: LiveDeskServerState) => void;
  listExperiments: () => StoredExperiment[];
  upsertExperiment: (record: StoredExperiment) => StoredExperiment;
  patchExperiment: (id: string, patch: Record<string, string>) => StoredExperiment | null;
  deleteExperiment: (id: string) => void;
  getOmsOrder: (clientOrderId: string) => OmsOrderRecord | null;
  upsertOmsOrder: (order: OmsOrderRecord, rawJson?: unknown) => void;
  listOmsOrdersByStatuses: (statuses: ReadonlyArray<string>) => OmsOrderRecord[];
  listRecentOmsOrders: (limit?: number) => OmsOrderRecord[];
  close: () => void;
}

export function hydrateParsedLiveState(
  parsed: Partial<LiveDeskServerState>
): LiveDeskServerState {
  const defaults = createEmptyLiveState();
  const strategyConfigs = cloneDefaultStrategyConfigs();

  if (parsed.strategyConfigs) {
    for (const strat of STRATEGY_LIST) {
      const savedCfg = parsed.strategyConfigs[strat.id];
      if (savedCfg) {
        const upgradingVersion = savedCfg.version !== STRATEGIES[strat.id].version;
        strategyConfigs[strat.id] = {
          ...strategyConfigs[strat.id],
          ...savedCfg,
          ...(upgradingVersion
            ? {
                confidenceThreshold: STRATEGIES[strat.id].confidenceThreshold,
                metaThreshold: STRATEGIES[strat.id].metaThreshold,
                stopLossPct: STRATEGIES[strat.id].stopLossPct,
                takeProfitPct: STRATEGIES[strat.id].takeProfitPct,
                useCzarFactor: STRATEGIES[strat.id].useCzarFactor,
                useLiveQuantSignals: STRATEGIES[strat.id].useLiveQuantSignals,
                czarIntegrationMode: STRATEGIES[strat.id].czarIntegrationMode,
                summary: STRATEGIES[strat.id].summary,
              }
            : {}),
          useLiveQuantSignals: upgradingVersion
            ? STRATEGIES[strat.id].useLiveQuantSignals
            : (savedCfg.useLiveQuantSignals ?? STRATEGIES[strat.id].useLiveQuantSignals),
          version: STRATEGIES[strat.id].version,
        };
      }
    }
  }

  const riskLimits: RiskLimits = {
    ...DEFAULT_RISK_LIMITS,
    ...(parsed.riskLimits ?? {}),
    executionMode: 'PAPER_ONLY',
    allowShortSelling: false,
    allowMargin: false,
  };

  let hydratedCandlesBySymbol: Record<SymbolId, Candle[]> | null = null;
  if (parsed.candlesBySymbol && typeof parsed.candlesBySymbol === 'object') {
    hydratedCandlesBySymbol = {};
    for (const [sym, bars] of Object.entries(parsed.candlesBySymbol)) {
      if (Array.isArray(bars) && bars.length > 0) {
        hydratedCandlesBySymbol[sym] = hydrateCandleSeries(bars);
      } else {
        hydratedCandlesBySymbol[sym] = [];
      }
    }
  }

  let hydratedSleeves = parsed.sleeves;
  if (hydratedSleeves && typeof hydratedSleeves === 'object') {
    const upgradedSleeves = { ...hydratedSleeves } as Record<StrategyId, PortfolioState>;
    for (const strat of STRATEGY_LIST) {
      const savedPf = upgradedSleeves[strat.id];
      if (!savedPf) continue;
      const savedVersion = parsed.strategyConfigs?.[strat.id]?.version;
      const upgradingVersion = savedVersion !== STRATEGIES[strat.id].version;
      const defaultCal = {
        emaWinRate: savedPf.emaWinRate ?? 0.5,
        emaAvgWinPct: savedPf.emaAvgWinPct ?? STRATEGIES[strat.id].takeProfitPct,
        emaAvgLossPct: savedPf.emaAvgLossPct ?? STRATEGIES[strat.id].stopLossPct,
        resolvedOutcomeCount: savedPf.resolvedOutcomeCount ?? 0,
      };
      upgradedSleeves[strat.id] = {
        ...savedPf,
        ...defaultCal,
        cooldownUntilIndexBySymbol: savedPf.cooldownUntilIndexBySymbol ?? {},
        cooldownTriggeredAtTimestampBySymbol:
          savedPf.cooldownTriggeredAtTimestampBySymbol ?? {},
        competingRisksState: savedPf.competingRisksState ?? undefined,
        ...(upgradingVersion
          ? {
              weights:
                savedPf.weightUpdates === 0
                  ? getDefaultWeightsForStrategy(strat.id)
                  : savedPf.weights,
              metaWeights: getDefaultMetaWeightsForStrategy(strat.id),
            }
          : {}),
      };
    }
    hydratedSleeves = upgradedSleeves;
  }

  const mergedSymbols = normalizeSymbolList([
    ...CORE_SYMBOL_IDS,
    ...(Array.isArray(parsed.activeSymbols) ? parsed.activeSymbols : []),
    ...(hydratedCandlesBySymbol ? Object.keys(hydratedCandlesBySymbol) : []),
  ]);

  return {
    ...defaults,
    ...parsed,
    sleeves: hydratedSleeves ?? null,
    candlesBySymbol: hydratedCandlesBySymbol,
    activeSymbols:
      Array.isArray(parsed.activeSymbols) &&
      parsed.activeSymbols.length >= CORE_SYMBOL_IDS.length
        ? normalizeSymbolList(parsed.activeSymbols)
        : mergedSymbols,
    strategyConfigs,
    riskLimits,
    initialized: Boolean(hydratedCandlesBySymbol && hydratedSleeves),
  };
}

export function createSqlitePersistence(
  options: SqlitePersistenceOptions = {}
): SqlitePersistence {
  const safeDbPath = resolveSafeKnowledgePath(options.dbPath ?? SQLITE_DB_PATH);
  const safeLegacyWorkspace = resolveSafeKnowledgePath(
    options.legacyWorkspacePath ?? LIVE_STATE_PATH
  );
  const safeLegacyRegistry = resolveSafeKnowledgePath(
    options.legacyRegistryPath ?? REGISTRY_PATH
  );

  if (safeDbPath !== ':memory:') {
    const dir = path.dirname(safeDbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const mainMissingOrEmpty =
      !fs.existsSync(safeDbPath) || fs.statSync(safeDbPath).size === 0;
    if (mainMissingOrEmpty) {
      for (const sidecar of [`${safeDbPath}-wal`, `${safeDbPath}-shm`]) {
        if (fs.existsSync(sidecar)) {
          try {
            fs.unlinkSync(sidecar);
          } catch {
            // Ignore orphaned sidecar cleanup failure
          }
        }
      }
    }
  }

  const db = new DatabaseSync(safeDbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS kv_state (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candles (
      symbol TEXT NOT NULL,
      bar_index INTEGER NOT NULL,
      timestamp TEXT NOT NULL,
      bar_epoch_ms INTEGER,
      is_regular_hours INTEGER NOT NULL,
      open REAL NOT NULL,
      high REAL NOT NULL,
      low REAL NOT NULL,
      close REAL NOT NULL,
      volume REAL NOT NULL,
      volume_source TEXT,
      PRIMARY KEY (symbol, bar_index)
    );
    CREATE INDEX IF NOT EXISTS idx_candles_symbol ON candles(symbol, bar_index);

    CREATE TABLE IF NOT EXISTS sleeves (
      strategy_id TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      strategy_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      client_order_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      origin TEXT NOT NULL,
      quantity REAL NOT NULL,
      price REAL NOT NULL,
      realized_pnl REAL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trades_strategy_seq ON trades(strategy_id, seq);
    CREATE INDEX IF NOT EXISTS idx_trades_symbol ON trades(symbol, timestamp);

    CREATE TABLE IF NOT EXISTS attribution_records (
      id TEXT PRIMARY KEY,
      strategy_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      opened_at_ts TEXT NOT NULL,
      symbol TEXT NOT NULL,
      status TEXT NOT NULL,
      blocked_stage TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_attr_strategy_seq ON attribution_records(strategy_id, seq);
    CREATE INDEX IF NOT EXISTS idx_attr_status ON attribution_records(status, symbol);

    CREATE TABLE IF NOT EXISTS experiments (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      strategy_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      verdict TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_experiments_created ON experiments(created_at DESC);

    CREATE TABLE IF NOT EXISTS oms_orders (
      client_order_id TEXT PRIMARY KEY,
      alpaca_order_id TEXT,
      strategy_id TEXT,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      order_type TEXT NOT NULL,
      qty REAL NOT NULL,
      stop_price REAL,
      status TEXT NOT NULL,
      filled_qty REAL NOT NULL DEFAULT 0,
      filled_avg_price REAL,
      protective_stop_order_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      raw_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_oms_orders_symbol_status ON oms_orders(symbol, status);
    CREATE INDEX IF NOT EXISTS idx_oms_orders_updated ON oms_orders(updated_at DESC);
  `);

  const stmtGetKv = db.prepare('SELECT value_json FROM kv_state WHERE key = ?');
  const stmtSetKv = db.prepare(
    `INSERT INTO kv_state (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  );
  const stmtDeleteAllCandles = db.prepare('DELETE FROM candles');
  const stmtInsertCandle = db.prepare(
    `INSERT INTO candles (
      symbol, bar_index, timestamp, bar_epoch_ms, is_regular_hours,
      open, high, low, close, volume, volume_source
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stmtSelectAllCandles = db.prepare(
    `SELECT symbol, bar_index, timestamp, bar_epoch_ms, is_regular_hours,
            open, high, low, close, volume, volume_source
     FROM candles
     ORDER BY symbol ASC, bar_index ASC`
  );

  const stmtDeleteAllSleeves = db.prepare('DELETE FROM sleeves');
  const stmtUpsertSleeve = db.prepare(
    `INSERT INTO sleeves (strategy_id, state_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(strategy_id) DO UPDATE SET
       state_json = excluded.state_json,
       updated_at = excluded.updated_at`
  );
  const stmtSelectSleeves = db.prepare('SELECT strategy_id, state_json FROM sleeves');

  const stmtDeleteAllTrades = db.prepare('DELETE FROM trades');
  const stmtInsertTrade = db.prepare(
    `INSERT OR REPLACE INTO trades (
      id, strategy_id, seq, client_order_id, timestamp, symbol, side,
      origin, quantity, price, realized_pnl, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stmtSelectTradesByStrategy = db.prepare(
    'SELECT payload_json FROM trades WHERE strategy_id = ? ORDER BY seq ASC'
  );

  const stmtDeleteAllAttr = db.prepare('DELETE FROM attribution_records');
  const stmtInsertAttr = db.prepare(
    `INSERT OR REPLACE INTO attribution_records (
      id, strategy_id, seq, opened_at_ts, symbol, status, blocked_stage, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const stmtSelectAttrByStrategy = db.prepare(
    'SELECT payload_json FROM attribution_records WHERE strategy_id = ? ORDER BY seq ASC'
  );

  const stmtListExperiments = db.prepare(
    'SELECT payload_json FROM experiments ORDER BY created_at DESC LIMIT 200'
  );
  const stmtGetExperiment = db.prepare('SELECT payload_json FROM experiments WHERE id = ?');
  const stmtUpsertExperiment = db.prepare(
    `INSERT INTO experiments (id, created_at, strategy_id, symbol, verdict, payload_json)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       created_at = excluded.created_at,
       strategy_id = excluded.strategy_id,
       symbol = excluded.symbol,
       verdict = excluded.verdict,
       payload_json = excluded.payload_json`
  );
  const stmtTrimExperiments = db.prepare(
    `DELETE FROM experiments WHERE id NOT IN (
       SELECT id FROM experiments ORDER BY created_at DESC LIMIT 200
     )`
  );
  const stmtDeleteExperiment = db.prepare('DELETE FROM experiments WHERE id = ?');

  const stmtGetOmsOrder = db.prepare(
    `SELECT client_order_id, alpaca_order_id, strategy_id, symbol, side, order_type,
            qty, stop_price, status, filled_qty, filled_avg_price,
            protective_stop_order_id, created_at, updated_at
     FROM oms_orders WHERE client_order_id = ?`
  );
  const stmtUpsertOmsOrder = db.prepare(
    `INSERT INTO oms_orders (
      client_order_id, alpaca_order_id, strategy_id, symbol, side, order_type,
      qty, stop_price, status, filled_qty, filled_avg_price,
      protective_stop_order_id, created_at, updated_at, raw_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(client_order_id) DO UPDATE SET
      alpaca_order_id = COALESCE(excluded.alpaca_order_id, oms_orders.alpaca_order_id),
      strategy_id = COALESCE(excluded.strategy_id, oms_orders.strategy_id),
      symbol = excluded.symbol,
      side = excluded.side,
      order_type = excluded.order_type,
      qty = excluded.qty,
      stop_price = COALESCE(excluded.stop_price, oms_orders.stop_price),
      status = excluded.status,
      filled_qty = excluded.filled_qty,
      filled_avg_price = COALESCE(excluded.filled_avg_price, oms_orders.filled_avg_price),
      protective_stop_order_id = COALESCE(excluded.protective_stop_order_id, oms_orders.protective_stop_order_id),
      updated_at = excluded.updated_at,
      raw_json = COALESCE(excluded.raw_json, oms_orders.raw_json)`
  );
  const stmtListRecentOmsOrders = db.prepare(
    `SELECT client_order_id, alpaca_order_id, strategy_id, symbol, side, order_type,
            qty, stop_price, status, filled_qty, filled_avg_price,
            protective_stop_order_id, created_at, updated_at
     FROM oms_orders ORDER BY updated_at DESC LIMIT ?`
  );

  function mapOmsRow(row: Record<string, unknown>): OmsOrderRecord {
    return {
      clientOrderId: String(row.client_order_id),
      alpacaOrderId: row.alpaca_order_id ? String(row.alpaca_order_id) : null,
      strategyId: row.strategy_id ? (String(row.strategy_id) as StrategyId) : null,
      symbol: String(row.symbol),
      side: String(row.side) === 'sell' ? 'sell' : 'buy',
      orderType: String(row.order_type) === 'stop' ? 'stop' : 'market',
      qty: Number(row.qty ?? 0),
      stopPrice: row.stop_price !== null && row.stop_price !== undefined ? Number(row.stop_price) : null,
      status: String(row.status),
      filledQty: Number(row.filled_qty ?? 0),
      filledAvgPrice:
        row.filled_avg_price !== null && row.filled_avg_price !== undefined
          ? Number(row.filled_avg_price)
          : null,
      protectiveStopOrderId: row.protective_stop_order_id
        ? String(row.protective_stop_order_id)
        : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  let isMigrating = false;

  function checkpointWal(): void {
    if (safeDbPath === ':memory:') return;
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Ignore checkpoint errors if database is closing
    }
  }

  function mirrorWorkspaceToJson(state: LiveDeskServerState): void {
    if (
      isMigrating ||
      options.mirrorWorkspaceJson === false ||
      safeLegacyWorkspace === ':memory:' ||
      !state.initialized ||
      !state.candlesBySymbol ||
      !state.sleeves
    ) {
      return;
    }
    try {
      const dir = path.dirname(safeLegacyWorkspace);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const compactCandles: Record<SymbolId, RawCandle[]> = {};
      for (const [sym, bars] of Object.entries(state.candlesBySymbol)) {
        if (!Array.isArray(bars)) continue;
        compactCandles[sym] = bars.map((b) => stripCandleToRaw(b));
      }
      const snapshot = {
        ...state,
        candlesBySymbol: compactCandles,
      };
      const tmpPath = `${safeLegacyWorkspace}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(snapshot), 'utf8');
      fs.renameSync(tmpPath, safeLegacyWorkspace);
    } catch (err) {
      console.error('Failed mirroring live state backup to workspace.json:', err);
    }
  }

  function mirrorExperimentsToJson(): void {
    if (
      isMigrating ||
      options.mirrorWorkspaceJson === false ||
      safeLegacyRegistry === ':memory:'
    ) {
      return;
    }
    try {
      const dir = path.dirname(safeLegacyRegistry);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const rows = (stmtListExperiments.all() as Array<{ payload_json: string }>).map((r) =>
        JSON.parse(r.payload_json)
      );
      const tmpPath = `${safeLegacyRegistry}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(rows, null, 2), 'utf8');
      fs.renameSync(tmpPath, safeLegacyRegistry);
    } catch (err) {
      console.error('Failed mirroring experiments backup to registry.json:', err);
    }
  }

  function runInTransaction(fn: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
      fn();
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback failure after error
      }
      throw err;
    }
  }

  function writeLiveState(state: LiveDeskServerState): void {
    const nowIso = new Date().toISOString();
    runInTransaction(() => {
      const metaPayload = {
        initialized: state.initialized,
        active: state.active,
        autoExecuteAI: state.autoExecuteAI,
        activeSymbols: state.activeSymbols ?? [],
        researchSymbols: state.researchSymbols ?? [],
        lastPollAtIso: state.lastPollAtIso,
        lastNewBarTimestamp: state.lastNewBarTimestamp,
        lastFlattenDateEt: state.lastFlattenDateEt,
        serverTimeEt: state.serverTimeEt,
        heartbeatAlert: state.heartbeatAlert,
        volumeFeedMode: state.volumeFeedMode,
      };
      stmtSetKv.run('desk_meta', JSON.stringify(metaPayload), nowIso);
      stmtSetKv.run('strategyConfigs', JSON.stringify(state.strategyConfigs), nowIso);
      stmtSetKv.run('riskLimits', JSON.stringify(state.riskLimits), nowIso);
      stmtSetKv.run('metaAllocator', JSON.stringify(state.metaAllocator ?? null), nowIso);
      stmtSetKv.run('decisionsByStrategy', JSON.stringify(state.decisionsByStrategy ?? null), nowIso);
      stmtSetKv.run('macroContext', JSON.stringify(state.macroContext ?? null), nowIso);
      stmtSetKv.run('omsStatus', JSON.stringify(state.omsStatus ?? null), nowIso);
      stmtSetKv.run(
        'adoptedBrokerPositions',
        JSON.stringify(state.adoptedBrokerPositions ?? []),
        nowIso
      );
      stmtSetKv.run(
        'analytics',
        JSON.stringify({
          researchEligibility: state.researchEligibility ?? null,
          spectralControl: state.spectralControl ?? null,
          informationTheory: state.informationTheory ?? null,
          liveQuant: state.liveQuant ?? null,
        }),
        nowIso
      );

      stmtDeleteAllCandles.run();
      if (state.candlesBySymbol) {
        for (const [sym, bars] of Object.entries(state.candlesBySymbol)) {
          if (!Array.isArray(bars)) continue;
          for (let i = 0; i < bars.length; i++) {
            const raw = stripCandleToRaw(bars[i]);
            stmtInsertCandle.run(
              sym,
              raw.index ?? i,
              raw.timestamp,
              raw.barEpochMs ?? null,
              raw.isRegularHours ? 1 : 0,
              raw.open,
              raw.high,
              raw.low,
              raw.close,
              raw.volume,
              raw.volumeSource ?? null
            );
          }
        }
      }

      stmtDeleteAllSleeves.run();
      stmtDeleteAllTrades.run();
      stmtDeleteAllAttr.run();
      if (state.sleeves) {
        for (const strat of STRATEGY_LIST) {
          const pf = state.sleeves[strat.id];
          if (!pf) continue;
          const trades = pf.trades ?? [];
          const attributionLog = pf.attributionLog ?? [];
          const compactSleeve: PortfolioState = {
            ...pf,
            trades: [],
            attributionLog: [],
          };
          stmtUpsertSleeve.run(strat.id, JSON.stringify(compactSleeve), nowIso);

          for (let seq = 0; seq < trades.length; seq++) {
            const tr = trades[seq];
            const tradeRowId = `${strat.id}:${tr.id}`;
            stmtInsertTrade.run(
              tradeRowId,
              strat.id,
              seq,
              tr.clientOrderId,
              tr.timestamp,
              tr.symbol,
              tr.side,
              tr.origin,
              tr.quantity,
              tr.price,
              tr.realizedPnl,
              JSON.stringify(tr)
            );
          }

          for (let seq = 0; seq < attributionLog.length; seq++) {
            const rec = attributionLog[seq];
            const attrRowId = `${strat.id}:${rec.id}`;
            stmtInsertAttr.run(
              attrRowId,
              strat.id,
              seq,
              rec.openedAtTimestamp,
              rec.symbol,
              rec.status,
              rec.blockedStage,
              JSON.stringify(rec)
            );
          }
        }
      }
    });
    checkpointWal();
    mirrorWorkspaceToJson(state);
  }

  function migrateLegacyJsonIfNeeded(): void {
    const hasDeskMeta = Boolean(stmtGetKv.get('desk_meta'));
    if (!hasDeskMeta && safeLegacyWorkspace !== ':memory:' && fs.existsSync(safeLegacyWorkspace)) {
      isMigrating = true;
      try {
        const raw = fs.readFileSync(safeLegacyWorkspace, 'utf8');
        const parsed = JSON.parse(raw) as Partial<LiveDeskServerState>;
        const hydrated = hydrateParsedLiveState(parsed);
        writeLiveState(hydrated);
      } catch (err) {
        console.error('Failed migrating legacy workspace.json into SQLite:', err);
      } finally {
        isMigrating = false;
      }
      checkpointWal();
    }
    if (!stmtGetKv.get('migration_workspace_done') && stmtGetKv.get('desk_meta')) {
      stmtSetKv.run(
        'migration_workspace_done',
        JSON.stringify({ migratedAt: new Date().toISOString() }),
        new Date().toISOString()
      );
    }

    const existingRows = stmtListExperiments.all() as Array<{ payload_json: string }>;
    if (
      existingRows.length === 0 &&
      safeLegacyRegistry !== ':memory:' &&
      fs.existsSync(safeLegacyRegistry)
    ) {
      try {
        const raw = fs.readFileSync(safeLegacyRegistry, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          runInTransaction(() => {
            for (const item of parsed.slice(0, 200)) {
              if (item && typeof item.id === 'string') {
                stmtUpsertExperiment.run(
                  item.id,
                  String(item.createdAt ?? new Date().toISOString()),
                  String(item.strategyId ?? 'neural-perceptron'),
                  String(item.symbol ?? 'PORTFOLIO'),
                  String(item.verdict ?? 'Pending Review'),
                  JSON.stringify(item)
                );
              }
            }
          });
          checkpointWal();
        }
      } catch (err) {
        console.error('Failed migrating legacy registry.json into SQLite:', err);
      }
    }
    if (!stmtGetKv.get('migration_registry_done')) {
      stmtSetKv.run(
        'migration_registry_done',
        JSON.stringify({ migratedAt: new Date().toISOString() }),
        new Date().toISOString()
      );
    }
  }

  migrateLegacyJsonIfNeeded();

  function getKvJson<T>(key: string): T | null {
    const row = stmtGetKv.get(key) as { value_json?: string } | undefined;
    if (!row?.value_json) return null;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return null;
    }
  }

  function readLiveState(): LiveDeskServerState {
    const meta = getKvJson<Partial<LiveDeskServerState>>('desk_meta');
    if (!meta) {
      return createEmptyLiveState();
    }

    const defaultStrategyConfigs = cloneDefaultStrategyConfigs();
    const savedStrategyConfigs =
      getKvJson<LiveDeskServerState['strategyConfigs']>('strategyConfigs');
    const strategyConfigs = { ...defaultStrategyConfigs };
    if (savedStrategyConfigs && typeof savedStrategyConfigs === 'object') {
      for (const strat of STRATEGY_LIST) {
        const savedCfg = savedStrategyConfigs[strat.id];
        if (savedCfg && typeof savedCfg === 'object') {
          const upgradingVersion = savedCfg.version !== STRATEGIES[strat.id].version;
          strategyConfigs[strat.id] = {
            ...defaultStrategyConfigs[strat.id],
            ...savedCfg,
            ...(upgradingVersion
              ? {
                  confidenceThreshold: STRATEGIES[strat.id].confidenceThreshold,
                  metaThreshold: STRATEGIES[strat.id].metaThreshold,
                  stopLossPct: STRATEGIES[strat.id].stopLossPct,
                  takeProfitPct: STRATEGIES[strat.id].takeProfitPct,
                  useCzarFactor: STRATEGIES[strat.id].useCzarFactor,
                  useLiveQuantSignals: STRATEGIES[strat.id].useLiveQuantSignals,
                  czarIntegrationMode: STRATEGIES[strat.id].czarIntegrationMode,
                  summary: STRATEGIES[strat.id].summary,
                }
              : {}),
            useLiveQuantSignals: upgradingVersion
              ? STRATEGIES[strat.id].useLiveQuantSignals
              : (savedCfg.useLiveQuantSignals ?? STRATEGIES[strat.id].useLiveQuantSignals),
            version: STRATEGIES[strat.id].version,
          };
        }
      }
    }
    const riskLimits =
      getKvJson<RiskLimits>('riskLimits') ?? { ...DEFAULT_RISK_LIMITS };
    const metaAllocator =
      getKvJson<LiveDeskServerState['metaAllocator']>('metaAllocator') ?? null;
    const decisionsByStrategy =
      getKvJson<LiveDeskServerState['decisionsByStrategy']>('decisionsByStrategy') ?? null;
    const macroContext =
      getKvJson<LiveDeskServerState['macroContext']>('macroContext') ?? null;
    const omsStatus =
      getKvJson<LiveDeskServerState['omsStatus']>('omsStatus') ?? null;
    const adoptedBrokerPositions =
      getKvJson<NonNullable<LiveDeskServerState['adoptedBrokerPositions']>>(
        'adoptedBrokerPositions'
      ) ?? [];
    const analytics = getKvJson<{
      researchEligibility?: LiveDeskServerState['researchEligibility'];
      spectralControl?: LiveDeskServerState['spectralControl'];
      informationTheory?: LiveDeskServerState['informationTheory'];
      liveQuant?: LiveDeskServerState['liveQuant'];
    }>('analytics');

    const candleRows = stmtSelectAllCandles.all() as Array<{
      symbol: string;
      bar_index: number;
      timestamp: string;
      bar_epoch_ms: number | null;
      is_regular_hours: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      volume_source: string | null;
    }>;

    let candlesBySymbol: Record<SymbolId, RawCandle[]> | null = null;
    if (candleRows.length > 0) {
      candlesBySymbol = {};
      for (const r of candleRows) {
        const list = candlesBySymbol[r.symbol] ?? (candlesBySymbol[r.symbol] = []);
        list.push({
          index: r.bar_index,
          timestamp: r.timestamp,
          ...(r.bar_epoch_ms !== null ? { barEpochMs: r.bar_epoch_ms } : {}),
          isRegularHours: r.is_regular_hours === 1,
          open: r.open,
          high: r.high,
          low: r.low,
          close: r.close,
          volume: r.volume,
          ...(r.volume_source
            ? { volumeSource: r.volume_source as RawCandle['volumeSource'] }
            : {}),
        });
      }
    }

    const sleeveRows = stmtSelectSleeves.all() as Array<{
      strategy_id: string;
      state_json: string;
    }>;
    let sleeves: Record<StrategyId, PortfolioState> | null = null;
    if (sleeveRows.length > 0) {
      sleeves = {} as Record<StrategyId, PortfolioState>;
      for (const row of sleeveRows) {
        const sid = row.strategy_id as StrategyId;
        const pf = JSON.parse(row.state_json) as PortfolioState;
        const tradeRows = stmtSelectTradesByStrategy.all(sid) as Array<{ payload_json: string }>;
        const attrRows = stmtSelectAttrByStrategy.all(sid) as Array<{ payload_json: string }>;
        sleeves[sid] = {
          ...pf,
          trades: tradeRows.map((tr) => JSON.parse(tr.payload_json) as TradeFill),
          attributionLog: attrRows.map((ar) => JSON.parse(ar.payload_json) as CzarAttributionRecord),
        };
      }
    }

    return hydrateParsedLiveState({
      ...meta,
      strategyConfigs,
      riskLimits,
      metaAllocator,
      decisionsByStrategy,
      macroContext,
      omsStatus,
      adoptedBrokerPositions,
      researchEligibility: analytics?.researchEligibility ?? null,
      spectralControl: analytics?.spectralControl ?? null,
      informationTheory: analytics?.informationTheory ?? null,
      liveQuant: analytics?.liveQuant ?? null,
      candlesBySymbol: candlesBySymbol as unknown as Record<SymbolId, Candle[]> | null,
      sleeves,
    });
  }

  function listExperiments(): StoredExperiment[] {
    const rows = stmtListExperiments.all() as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as StoredExperiment);
  }

  function upsertExperiment(record: StoredExperiment): StoredExperiment {
    runInTransaction(() => {
      stmtUpsertExperiment.run(
        record.id,
        String(record.createdAt ?? new Date().toISOString()),
        String(record.strategyId ?? 'neural-perceptron'),
        String(record.symbol ?? 'PORTFOLIO'),
        String(record.verdict ?? 'Pending Review'),
        JSON.stringify(record)
      );
      stmtTrimExperiments.run();
    });
    checkpointWal();
    mirrorExperimentsToJson();
    return record;
  }

  function patchExperiment(id: string, patch: Record<string, string>): StoredExperiment | null {
    const existing = stmtGetExperiment.get(id) as { payload_json?: string } | undefined;
    if (!existing?.payload_json) return null;
    const updated = {
      ...(JSON.parse(existing.payload_json) as StoredExperiment),
      ...patch,
    };
    upsertExperiment(updated);
    return updated;
  }

  function deleteExperiment(id: string): void {
    stmtDeleteExperiment.run(id);
    checkpointWal();
    mirrorExperimentsToJson();
  }

  function getOmsOrder(clientOrderId: string): OmsOrderRecord | null {
    const row = stmtGetOmsOrder.get(clientOrderId) as Record<string, unknown> | undefined;
    return row ? mapOmsRow(row) : null;
  }

  function upsertOmsOrder(order: OmsOrderRecord, rawJson?: unknown): void {
    stmtUpsertOmsOrder.run(
      order.clientOrderId,
      order.alpacaOrderId ?? null,
      order.strategyId ?? null,
      order.symbol,
      order.side,
      order.orderType,
      order.qty,
      order.stopPrice ?? null,
      order.status,
      order.filledQty,
      order.filledAvgPrice ?? null,
      order.protectiveStopOrderId ?? null,
      order.createdAt,
      order.updatedAt,
      rawJson !== undefined ? JSON.stringify(rawJson) : null
    );
    checkpointWal();
  }

  function listOmsOrdersByStatuses(statuses: ReadonlyArray<string>): OmsOrderRecord[] {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT client_order_id, alpaca_order_id, strategy_id, symbol, side, order_type,
              qty, stop_price, status, filled_qty, filled_avg_price,
              protective_stop_order_id, created_at, updated_at
       FROM oms_orders WHERE status IN (${placeholders}) ORDER BY updated_at DESC`
    );
    const rows = stmt.all(...statuses) as Array<Record<string, unknown>>;
    return rows.map(mapOmsRow);
  }

  function listRecentOmsOrders(limit = 50): OmsOrderRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const rows = stmtListRecentOmsOrders.all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map(mapOmsRow);
  }

  return {
    dbPath: safeDbPath,
    readLiveState,
    writeLiveState,
    listExperiments,
    upsertExperiment,
    patchExperiment,
    deleteExperiment,
    getOmsOrder,
    upsertOmsOrder,
    listOmsOrdersByStatuses,
    listRecentOmsOrders,
    close: () => {
      try {
        checkpointWal();
      } finally {
        try {
          db.close();
        } catch {
          // Already closed
        }
      }
    },
  };
}
