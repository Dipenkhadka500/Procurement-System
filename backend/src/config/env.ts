import crypto from 'crypto';
import dotenv from 'dotenv';
import { getDb } from '../../../database/db.ts';

dotenv.config();

const defaultUploadDir = process.env.VERCEL ? '/tmp/dipen_uploads' : './backend/uploads';

let cachedJwtSecret: string | null = null;

/**
 * Resolves a stable, cryptographically strong JWT signing secret:
 * 1. Explicit JWT_SECRET env var (recommended for production/Vercel).
 * 2. On Vercel without JWT_SECRET: deterministic HMAC derived from project/deployment
 *    system environment variables so parallel serverless instances share the exact same key.
 * 3. On persistent single-node / Desktop (.exe) / VPS: random 256-bit secret generated once
 *    and persisted in SQLite `_internal_runtime` so restarts never log users out.
 * 4. Pure in-memory random 256-bit fallback if no env or persistent store is available.
 */
export function getJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET?.trim();
  if (fromEnv) {
    return fromEnv;
  }

  if (cachedJwtSecret) {
    return cachedJwtSecret;
  }

  if (process.env.VERCEL) {
    const projectAnchor = [
      process.env.VERCEL_PROJECT_ID,
      process.env.VERCEL_ORG_ID,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]
      .filter(Boolean)
      .join('|');
    const deploymentAnchor = [process.env.VERCEL_DEPLOYMENT_ID, process.env.VERCEL_URL]
      .filter(Boolean)
      .join('|');
    const anchor = projectAnchor || deploymentAnchor;

    if (anchor) {
      cachedJwtSecret = crypto
        .createHmac('sha256', anchor)
        .update(`yantra-erp-jwt-v1:${process.env.VERCEL_ENV || 'production'}`)
        .digest('hex');
      return cachedJwtSecret;
    }
  }

  try {
    const db = getDb();
    const row = db
      .prepare('SELECT value FROM _internal_runtime WHERE key = ?')
      .get('jwt_secret') as { value: string } | undefined;
    if (row?.value && row.value.length >= 32) {
      cachedJwtSecret = row.value;
      return cachedJwtSecret;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    db.prepare(
      'INSERT OR IGNORE INTO _internal_runtime (key, value) VALUES (?, ?)'
    ).run('jwt_secret', generated);
    const saved = db
      .prepare('SELECT value FROM _internal_runtime WHERE key = ?')
      .get('jwt_secret') as { value: string } | undefined;
    cachedJwtSecret = saved?.value || generated;
    return cachedJwtSecret;
  } catch {
    cachedJwtSecret = crypto.randomBytes(32).toString('hex');
    return cachedJwtSecret;
  }
}

/**
 * Resolves an optional official PPMO / e-GP API key from deployment environment secrets.
 * Always returns null when unset or containing a placeholder string so Yantra ERP
 * never requires PPMO credentials to start, run, or serve any module.
 */
export function getPpmoApiKey(): string | null {
  const raw = process.env.PPMO_API_KEY?.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (
    lower.startsWith('my_') ||
    lower.startsWith('change') ||
    lower.includes('placeholder') ||
    lower.includes('dummy') ||
    lower.includes('example') ||
    lower === 'your_api_key' ||
    lower === 'none' ||
    lower === 'null'
  ) {
    return null;
  }
  return raw;
}

export const env = {
  port: Number(process.env.PORT || 3000),
  get jwtSecret(): string {
    return getJwtSecret();
  },
  get totpEncryptionKey(): string {
    return process.env.TOTP_ENCRYPTION_KEY?.trim() || '';
  },
  get ppmoApiKey(): string | null {
    return getPpmoApiKey();
  },
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  uploadDir: process.env.UPLOAD_DIR || defaultUploadDir,
  nodeEnv: process.env.NODE_ENV || 'development',
};

