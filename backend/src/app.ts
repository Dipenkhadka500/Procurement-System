import express from 'express';
import cors from 'cors';
import zlib from 'node:zlib';
import apiRoutes from './routes/apiRoutes.ts';
import { errorHandler } from './exception/AppError.ts';

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true; // Same-origin requests, server-to-server, Electron file/local fetches

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  const originHost = parsedOrigin.host.toLowerCase();
  const originHostname = parsedOrigin.hostname.toLowerCase();

  // Allow local desktop / dev hosts
  if (originHostname === 'localhost' || originHostname === '127.0.0.1') {
    return true;
  }

  // Allow same host (including reverse proxies, LAN hosts, custom domains, and preview URLs)
  const normalizeHost = (raw: string) =>
    raw.trim().toLowerCase().replace(/:(80|443)$/, '');
  if (hostHeader) {
    const normalizedOriginHost = normalizeHost(originHost);
    const allowedHosts = hostHeader
      .split(',')
      .map(normalizeHost)
      .filter(Boolean);
    if (allowedHosts.includes(normalizedOriginHost)) {
      return true;
    }
  }

  // Allow explicitly configured deployment origins
  const configured = [
    process.env.APP_URL,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
  ].filter(Boolean) as string[];

  for (const candidate of configured) {
    try {
      if (new URL(candidate).origin.toLowerCase() === parsedOrigin.origin.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore malformed env URL
    }
  }

  return false;
}

const GZIP_MIN_BYTES = 1024;

function jsonGzipMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  if (process.env.VERCEL) {
    next();
    return;
  }
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding) || req.method === 'HEAD') {
    next();
    return;
  }

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.headersSent || res.getHeader('Content-Encoding')) {
      return originalJson(body);
    }

    let serialized: Buffer;
    try {
      serialized = Buffer.from(JSON.stringify(body), 'utf8');
    } catch {
      return originalJson(body);
    }

    if (serialized.length < GZIP_MIN_BYTES) {
      return originalJson(body);
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.vary('Accept-Encoding');

    zlib.gzip(serialized, { level: 5 }, (err, compressed) => {
      if (res.headersSent) return;
      if (err) {
        res.end(serialized);
        return;
      }
      res.setHeader('Content-Encoding', 'gzip');
      res.removeHeader('Content-Length');
      res.end(compressed);
    });
    return res;
  }) as express.Response['json'];

  next();
}

export function createBackendApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    cors((req, callback) => {
      const forwardedHost =
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host']
          : undefined;
      const host = [forwardedHost, req.headers.host].filter(Boolean).join(',');
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;

      callback(null, {
        origin: isAllowedOrigin(origin, host),
        credentials: false,
        allowedHeaders: ['Content-Type', 'Authorization'],
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      });
    })
  );

  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  app.use('/api', jsonGzipMiddleware);
  app.use('/api', apiRoutes);
  app.use(errorHandler);

  return app;
}
