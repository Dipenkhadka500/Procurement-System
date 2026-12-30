import type { Request, Response } from 'express';
import { getDb } from '../database/db.ts';
import { createBackendApp } from '../backend/src/app.ts';

let cachedApp: ReturnType<typeof createBackendApp> | null = null;

function getApp() {
  if (!cachedApp) {
    getDb();
    cachedApp = createBackendApp();
  }
  return cachedApp;
}

export default function handler(req: Request, res: Response) {
  try {
    const app = getApp();
    return app(req, res);
  } catch (err) {
    console.error('[Yantra ERP] Serverless initialization error:', err);
    res.status(500).json({
      success: false,
      message: 'Server initialization failed. Please try again in a moment.',
      data: null,
      timestamp: new Date().toISOString(),
    });
  }
}
