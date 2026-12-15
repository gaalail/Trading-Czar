import express from 'express';
import { normalizeUsTicker } from '../../engine/data/marketData';
import { fetchPublicMacroContext, fetchYahooEquityBars } from '../../engine/data/publicFeeds';
import { STRATEGIES } from '../../engine/strategies';
import type { RiskLimits, StrategyConfig, StrategyId } from '../../engine/types';
import { getAlpacaPaperConfig, sendJsonWithGzip } from '../config';
import type { LiveDeskEngine } from '../liveEngine';

export function registerLiveRoutes(app: express.Express, engine: LiveDeskEngine): void {
  app.get('/api/live/state', async (req, res) => {
    await engine.ensureLiveStateLoaded();
    const sinceVersion = Number(req.query.sinceVersion);
    if (Number.isFinite(sinceVersion) && sinceVersion === engine.getVersion()) {
      res.json(engine.formatUnchangedResponse());
      return;
    }
    sendJsonWithGzip(req, res, engine.formatLiveStateResponse());
  });

  app.get('/api/research/state', async (req, res) => {
    const force = req.query.refresh === '1' || req.query.refresh === 'true';
    const analytics = await engine.refreshResearchState(force);
    const liveState = engine.getState();
    sendJsonWithGzip(req, res, {
      researchSymbols: liveState.researchSymbols,
      researchEligibility: analytics.researchEligibility,
      spectralControl: analytics.spectralControl,
      informationTheory: analytics.informationTheory,
      liveQuant: analytics.liveQuant,
      asOfTimestamp:
        analytics.spectralControl?.asOfTimestamp ??
        analytics.researchEligibility?.evaluatedAtTimestamp ??
        liveState.lastNewBarTimestamp,
    });
  });

  app.post('/api/live/start', async (req, res) => {
    const body = req.body as { autoExecuteAI?: boolean } | undefined;
    const responseState = await engine.startLive(body?.autoExecuteAI);
    sendJsonWithGzip(req, res, responseState);
  });

  app.post('/api/live/pause', (req, res) => {
    sendJsonWithGzip(req, res, engine.pauseLive());
  });

  app.post('/api/live/step', async (req, res) => {
    await engine.syncAndStepLiveServer({ forceStep: true });
    sendJsonWithGzip(req, res, engine.formatLiveStateResponse());
  });

  app.post('/api/live/reset', async (req, res) => {
    engine.pauseLive();
    await engine.syncAndStepLiveServer({ resetSleeves: true });
    sendJsonWithGzip(req, res, engine.formatLiveStateResponse());
  });

  app.post('/api/live/flatten', async (req, res) => {
    const responseState = await engine.flattenAllPositions();
    sendJsonWithGzip(req, res, responseState);
  });

  app.post('/api/live/order', async (req, res) => {
    const body = req.body as { strategyId?: string; symbol?: string; side?: string } | undefined;
    const strategyId = body?.strategyId as StrategyId | undefined;
    const symbol = normalizeUsTicker(String(body?.symbol || ''));
    const side = body?.side === 'BUY' || body?.side === 'SELL' ? body.side : null;

    if (!strategyId || !STRATEGIES[strategyId] || !symbol || !side) {
      return res.status(400).json({ error: 'Invalid manual order payload.' });
    }

    try {
      const responseState = await engine.executeManualOrder(strategyId, symbol, side);
      sendJsonWithGzip(req, res, responseState);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to execute live desk order.';
      const status = msg.includes('not initialized') ? 503 : 400;
      return res.status(status).json({ error: msg });
    }
  });

  app.post('/api/live/universe/add', async (req, res) => {
    const body = req.body as { symbol?: string } | undefined;
    const symbol = normalizeUsTicker(String(body?.symbol || ''));
    if (!symbol) {
      return res.status(400).json({
        error: 'Invalid ticker format. Only 1-5 letter US equity/ETF tickers are permitted.',
      });
    }
    const result = await engine.addUniverseSymbol(symbol);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    sendJsonWithGzip(req, res, result.state);
  });

  app.post('/api/live/universe/activate-eligible', async (req, res) => {
    const cfg = getAlpacaPaperConfig();
    if (!cfg.isPaperUrl) {
      return res.status(403).json({
        error: 'Fail-closed guard: non-paper Alpaca URLs are prohibited.',
      });
    }
    try {
      const state = await engine.activateEligibleUniverse();
      sendJsonWithGzip(req, res, state);
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Unable to activate eligible research equities.',
      });
    }
  });

  app.post('/api/live/universe/remove', (req, res) => {
    const body = req.body as { symbol?: string } | undefined;
    const symbol = normalizeUsTicker(String(body?.symbol || ''));
    if (!symbol) {
      return res.status(400).json({ error: 'Invalid symbol.' });
    }
    const result = engine.removeUniverseSymbol(symbol);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    sendJsonWithGzip(req, res, result.state);
  });

  app.post('/api/live/config', (req, res) => {
    const body = req.body as
      | {
          autoExecuteAI?: boolean;
          riskLimits?: Partial<RiskLimits>;
          strategyConfigs?: Partial<Record<StrategyId, Partial<StrategyConfig>>>;
          resetWeightsStrategyId?: StrategyId;
        }
      | undefined;
    const updated = engine.updateConfig(body ?? {});
    sendJsonWithGzip(req, res, updated);
  });

  app.get('/api/public/macro', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1';
      const macro = await fetchPublicMacroContext(forceRefresh);
      engine.setMacroContext(macro);
      res.json(macro);
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error ? err.message : 'Unable to fetch public macro regime feeds.',
      });
    }
  });

  app.get('/api/public/bars', async (req, res) => {
    const cleanSymbol = normalizeUsTicker(String(req.query.symbol || ''));
    if (!cleanSymbol) {
      return res.status(400).json({ error: 'Invalid US equity ticker symbol.' });
    }
    const rawRange = String(req.query.range || '5d');
    const safeRange: '1d' | '5d' | '1mo' =
      rawRange === '1d' || rawRange === '5d' || rawRange === '1mo' ? rawRange : '5d';
    try {
      const bars = await fetchYahooEquityBars(cleanSymbol, safeRange);
      return res.json({
        symbol: cleanSymbol,
        range: safeRange,
        source: 'yahoo-consolidated',
        bars,
      });
    } catch (err) {
      return res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : `Unable to fetch consolidated bars for ${cleanSymbol}.`,
      });
    }
  });
}
