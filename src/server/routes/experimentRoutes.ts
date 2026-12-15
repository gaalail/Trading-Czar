import express from 'express';
import type { StoredExperiment } from '../config';
import type { SqlitePersistence } from '../persistence';

export function registerExperimentRoutes(
  app: express.Express,
  persistence: SqlitePersistence
): void {
  app.get('/api/experiments', (_req, res) => {
    const records = persistence.listExperiments();
    res.json({ experiments: records });
  });

  app.post('/api/experiments', (req, res) => {
    const record = req.body as StoredExperiment | undefined;
    if (!record || typeof record.id !== 'string' || typeof record.title !== 'string') {
      return res
        .status(400)
        .json({ error: 'Invalid experiment payload: id and title are required.' });
    }
    const saved = persistence.upsertExperiment(record);
    return res.status(201).json({ experiment: saved });
  });

  app.patch('/api/experiments/:id', (req, res) => {
    const id = req.params.id;
    const patch = req.body as Record<string, unknown> | undefined;
    if (!patch || typeof patch !== 'object') {
      return res.status(400).json({ error: 'Invalid patch body.' });
    }
    const allowedKeys = new Set(['verdict', 'hypothesis', 'limitations']);
    const safePatch: Record<string, string> = {};
    for (const [k, v] of Object.entries(patch)) {
      if (allowedKeys.has(k) && typeof v === 'string') {
        safePatch[k] = v;
      }
    }
    const updated = persistence.patchExperiment(id, safePatch);
    if (!updated) {
      return res.status(404).json({ error: 'Experiment record not found.' });
    }
    return res.json({ experiment: updated });
  });

  app.delete('/api/experiments/:id', (req, res) => {
    const id = req.params.id;
    persistence.deleteExperiment(id);
    return res.json({ deleted: id });
  });
}
