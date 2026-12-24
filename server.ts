import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { createBackendApp } from './backend/src/app.ts';
import { env } from './backend/src/config/env.ts';
import { getDb } from './database/db.ts';
import { startPpmoSyncScheduler } from './backend/src/service/ppmoSyncService.ts';

async function bootstrap() {
  // Initialize relational database & safe idempotent seed before accepting traffic
  getDb();
  startPpmoSyncScheduler();

  const app = createBackendApp();

  if (env.nodeEnv === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(env.port, '0.0.0.0', () => {
    console.log(`[DIPEN SYSTEM] Full-Stack ERP running at http://localhost:${env.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('[DIPEN SYSTEM] Fatal startup error:', err);
  process.exit(1);
});
