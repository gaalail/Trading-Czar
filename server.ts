import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOST, PORT } from './src/server/config';
import { createLiveDeskEngine } from './src/server/liveEngine';
import { createSqlitePersistence } from './src/server/persistence';
import { registerAlpacaRoutes } from './src/server/routes/alpacaRoutes';
import { registerExperimentRoutes } from './src/server/routes/experimentRoutes';
import { registerLiveRoutes } from './src/server/routes/liveRoutes';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const persistence = createSqlitePersistence();
  const engine = createLiveDeskEngine(persistence);

  registerAlpacaRoutes(app, engine, persistence);
  registerExperimentRoutes(app, persistence);
  registerLiveRoutes(app, engine);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        const msg = err instanceof Error ? err.message : 'Unexpected server error.';
        return res.status(500).json({ error: msg });
      }
      return next(err);
    }
  );

  let viteServer: { close: () => Promise<void> } | null = null;
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: {
          ignored: ['**/knowledge/**'],
        },
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  engine.startScheduler();

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`Trading-Czar server listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal: string) => {
    engine.stop();
    console.log(`Trading-Czar server shutting down on ${signal}`);
    void Promise.resolve(viteServer?.close())
      .catch(() => {})
      .finally(() => {
        httpServer.close(() => {
          persistence.close();
          process.exit(0);
        });
        setTimeout(() => {
          persistence.close();
          process.exit(0);
        }, 1500).unref();
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection in Trading-Czar server:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start Trading-Czar server:', err);
  process.exit(1);
});
