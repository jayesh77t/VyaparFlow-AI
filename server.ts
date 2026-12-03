import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { getDb } from './server/db/schema.ts';
import { seedIfEmpty } from './server/db/seed.ts';
import { businessRouter } from './server/routes/business.ts';
import { intelligenceRouter } from './server/routes/intelligence.ts';

async function startServer() {
  // Initialize SQLite database & seed Shree Ganesh Distributors if empty
  const db = getDb();
  seedIfEmpty(db);

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'vyaparflow-ai', timestamp: new Date().toISOString() });
  });

  // Mount API routers
  app.use('/api', businessRouter);
  app.use('/api', intelligenceRouter);

  // API 404 handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`VyaparFlow AI server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VyaparFlow AI server:', err);
  process.exit(1);
});
