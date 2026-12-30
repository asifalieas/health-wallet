import express from 'express';

export function createApp({ pingDatabase, authRouter, recordsRouter }) {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await pingDatabase();
      res.status(200).json({ status: 'ok', service: 'health-wallet-backend', database: 'connected' });
    } catch {
      res.status(503).json({ status: 'unhealthy', service: 'health-wallet-backend', database: 'unavailable' });
    }
  });

  if (authRouter) app.use('/api/auth', express.json({ limit: '16kb' }), authRouter);
  if (recordsRouter) app.use('/api/records', recordsRouter);
  app.use((_req, res) => res.status(404).json({ error: 'Not found' }));
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body.' });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large.' });
    res.status(500).json({ error: 'An internal error occurred.' });
  });
  return app;
}
