import { Router, type Request, type Response, type NextFunction } from 'express';
import bcrypt from 'bcryptjs';
import fs from 'fs';
import { z } from 'zod';
import { getDb, withTransaction } from '../../../database/db.ts';
import {
  authenticate,
  loadAuthUser,
  requirePermission,
  requireSuperAdmin,
  signChallengeToken,
  signToken,
  verifyChallengeToken,
} from '../security/auth.ts';
import {
  buildOtpAuthUri,
  decryptTotpSecret,
  encryptTotpSecret,
  formatManualKey,
  generateBackupCodes,
  generateQrDataUrl,
  generateTotpSecret,
  hashBackupCode,
  normalizeTotpPeriod,
  verifyBackupCode,
  verifyTotpCode,
} from '../security/totp.ts';
import crypto from 'crypto';
import { sendSuccess } from '../dto/apiResponse.ts';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../exception/AppError.ts';
import { getUploadFilePath, uploadMiddleware, tenderImportUploadMiddleware } from '../config/upload.ts';
import { logAudit, peekNextCode } from '../util/sequence.ts';
import * as procurementService from '../service/procurementService.ts';
import * as tenderService from '../service/tenderService.ts';
import * as tenderExcelService from '../service/tenderExcelService.ts';
import * as operationsService from '../service/operationsService.ts';
import * as inventoryService from '../service/inventoryService.ts';
import * as dashboardReportService from '../service/dashboardReportService.ts';
import * as masterAdminService from '../service/masterAdminService.ts';

const router = Router();

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void> | void) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

// ======================== HEALTH & OPENAPI DOCS ========================

router.get('/health', (_req, res) => {
  const db = getDb();
  const row = db.prepare('SELECT 1 AS ok').get();
  sendSuccess(res, { status: 'UP', database: row ? 'CONNECTED' : 'ERROR' }, 'DIPEN SYSTEM API healthy');
});

router.get('/docs', (_req, res) => {
  res.json({
    openapi: '3.0.3',
    info: { title: 'DIPEN SYSTEM Enterprise Manufacturing ERP API', version: '1.0.0' },
    paths: {
      '/api/auth/login': { post: { summary: 'Authenticate user and obtain JWT' } },
      '/api/dashboard': { get: { summary: 'Dynamic ERP KPIs & Date-filtered Charts' } },
      '/api/indents': { get: { summary: 'List indents' }, post: { summary: 'Create indent' } },
      '/api/quotations': { get: { summary: 'List quotations' }, post: { summary: 'Create quotation' } },
      '/api/purchase-orders': { get: { summary: 'List POs' }, post: { summary: 'Create PO' } },
      '/api/payments': { get: { summary: 'List LC/TT & customer payments' }, post: { summary: 'Record payment' } },
      '/api/shipments': { get: { summary: 'List import shipments' }, post: { summary: 'Create shipment' } },
      '/api/tenders': { get: { summary: 'List tenders' }, post: { summary: 'Register tender' } },
      '/api/tender-tracking': { get: { summary: 'List won tender tracking' } },
      '/api/bom': { get: { summary: 'List BOMs' }, post: { summary: 'Create multi-input/output BOM' } },
      '/api/production': { get: { summary: 'List production orders' }, post: { summary: 'Create production order' } },
      '/api/grn': { get: { summary: 'List GRNs' }, post: { summary: 'Post GRN against PO' } },
      '/api/inventory/balances': { get: { summary: 'Real-time warehouse stock balances' } },
      '/api/inventory/ledger': { get: { summary: 'Item-wise inventory transaction ledger' } },
      '/api/dispatch': { get: { summary: 'List dispatches' }, post: { summary: 'Confirm dispatch & deduct stock' } },
      '/api/reports/:type': { get: { summary: 'Generate filtered ERP report dataset' } },
    },
  });
});

// ======================== AUTHENTICATION ========================

function resolveAuthOrChallengeUserId(
  req: Request,
  challengeToken: string | undefined,
  allowedPurposes: Array<'TOTP_VERIFY' | 'TOTP_SETUP'>
): { userId: string; isChallenge: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    try {
      // Check if it's a valid challenge token first
      const ch = verifyChallengeToken(bearer, allowedPurposes);
      return { userId: ch.userId, isChallenge: true };
    } catch {
      // Fall through to check access token via jwt verify in authenticate helper style
      let resolved: string | null = null;
      let errOut: unknown = null;
      authenticate(req, {} as Response, (e?: unknown) => {
        if (e) errOut = e;
        else if (req.user) resolved = req.user.id;
      });
      if (!errOut && resolved) {
        return { userId: resolved, isChallenge: false };
      }
    }
  }
  if (challengeToken?.trim()) {
    const ch = verifyChallengeToken(challengeToken.trim(), allowedPurposes);
    return { userId: ch.userId, isChallenge: true };
  }
  throw new UnauthorizedError('Authentication or verification session required. Please sign in again.');
}

function getLockoutRemainingSeconds(lockedUntil?: string | null): number {
  if (!lockedUntil) return 0;
  const normalized = lockedUntil.includes('T') ? lockedUntil : `${lockedUntil.replace(' ', 'T')}Z`;
  const untilMs = new Date(normalized).getTime();
  if (Number.isNaN(untilMs)) return 0;
  return Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
}

function saveNewBackupCodes(db: ReturnType<typeof getDb>, userId: string): string[] {
  const plainCodes = generateBackupCodes(8);
  db.prepare('DELETE FROM user_backup_codes WHERE user_id = ?').run(userId);
  const insert = db.prepare(
    'INSERT INTO user_backup_codes (id, user_id, code_hash) VALUES (?, ?, ?)'
  );
  for (const code of plainCodes) {
    insert.run(crypto.randomUUID(), userId, hashBackupCode(code));
  }
  return plainCodes;
}

router.post(
  '/auth/login',
  asyncHandler((req, res) => {
    const schema = z.object({
      username: z.string().trim().email('Please enter a valid email address'),
      password: z.string().min(1),
    });
    const { username, password } = schema.parse(req.body);
    const loginEmail = username.toLowerCase();
    const db = getDb();
    const userRow = db
      .prepare(
        `SELECT id, username, full_name, email, password_hash, is_active,
                COALESCE(totp_enabled, 0) AS totp_enabled,
                COALESCE(totp_period, 30) AS totp_period,
                totp_locked_until
         FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)`
      )
      .get(loginEmail, loginEmail) as
      | {
          id: string;
          username: string;
          full_name: string;
          email: string;
          password_hash: string;
          is_active: number;
          totp_enabled: number;
          totp_period: number;
          totp_locked_until: string | null;
        }
      | undefined;

    if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
      throw new UnauthorizedError('Invalid email or password');
    }
    if (userRow.is_active !== 1) {
      throw new UnauthorizedError('Your account has been deactivated by an administrator');
    }

    const lockSecs = getLockoutRemainingSeconds(userRow.totp_locked_until);
    if (lockSecs > 0) {
      throw new UnauthorizedError(`Too many invalid OTP attempts. Please try again in ${lockSecs} seconds.`);
    }

    const setupRequired = userRow.totp_enabled !== 1;
    const purpose = setupRequired ? 'TOTP_SETUP' : 'TOTP_VERIFY';
    const challengeToken = signChallengeToken(userRow.id, userRow.username, purpose);

    sendSuccess(
      res,
      {
        requiresTwoFactor: true,
        setupRequired,
        challengeToken,
        period: userRow.totp_period === 60 ? 60 : 30,
        user: {
          id: userRow.id,
          username: userRow.username,
          fullName: userRow.full_name,
          email: userRow.email,
        },
      },
      setupRequired
        ? 'Authenticator app setup required to complete sign-in'
        : 'Enter the 6-digit OTP code from your authenticator app'
    );
  })
);

router.post(
  '/auth/2fa/setup-init',
  asyncHandler(async (req, res) => {
    const schema = z.object({
      challengeToken: z.string().optional(),
      period: z.union([z.literal(30), z.literal(60)]).optional().default(30),
    });
    const parsed = schema.parse(req.body || {});
    const { userId, isChallenge } = resolveAuthOrChallengeUserId(req, parsed.challengeToken, ['TOTP_SETUP']);

    const db = getDb();
    const userRow = db
      .prepare('SELECT id, username, email, is_active, COALESCE(totp_enabled, 0) AS totp_enabled FROM users WHERE id = ?')
      .get(userId) as
      | { id: string; username: string; email: string; is_active: number; totp_enabled: number }
      | undefined;

    if (!userRow || userRow.is_active !== 1) {
      throw new UnauthorizedError('User account is disabled or no longer exists');
    }
    if (isChallenge && userRow.totp_enabled === 1) {
      throw new BadRequestError('Authenticator app is already configured for this account.');
    }

    const period = normalizeTotpPeriod(parsed.period);
    const secretBase32 = generateTotpSecret();
    const encryptedSecret = encryptTotpSecret(secretBase32);

    db.prepare(
      `UPDATE users SET totp_pending_secret_enc = ?, totp_pending_period = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(encryptedSecret, period, userRow.id);

    const accountName = userRow.username || userRow.email;
    const otpAuthUri = buildOtpAuthUri({
      secretBase32,
      accountName,
      issuer: 'Yantra ERP',
      period,
    });
    const qrDataUrl = await generateQrDataUrl(otpAuthUri);

    sendSuccess(
      res,
      {
        qrDataUrl,
        manualKey: formatManualKey(secretBase32),
        period,
        accountName,
        issuer: 'Yantra ERP',
      },
      'Scan this QR code with your authenticator app'
    );
  })
);

router.post(
  '/auth/2fa/setup-confirm',
  asyncHandler((req, res) => {
    const schema = z.object({
      challengeToken: z.string().optional(),
      otpCode: z.string().min(6).max(12),
    });
    const parsed = schema.parse(req.body);
    const { userId } = resolveAuthOrChallengeUserId(req, parsed.challengeToken, ['TOTP_SETUP']);

    const db = getDb();
    const userRow = db
      .prepare(
        `SELECT id, username, is_active, totp_pending_secret_enc, COALESCE(totp_pending_period, 30) AS totp_pending_period
         FROM users WHERE id = ?`
      )
      .get(userId) as
      | {
          id: string;
          username: string;
          is_active: number;
          totp_pending_secret_enc: string | null;
          totp_pending_period: number;
        }
      | undefined;

    if (!userRow || userRow.is_active !== 1) {
      throw new UnauthorizedError('User account is disabled or no longer exists');
    }
    if (!userRow.totp_pending_secret_enc) {
      throw new BadRequestError('Authenticator setup has not been started. Generate a QR code first.');
    }

    const period = normalizeTotpPeriod(userRow.totp_pending_period);
    const secretBase32 = decryptTotpSecret(userRow.totp_pending_secret_enc);
    const check = verifyTotpCode(secretBase32, parsed.otpCode, period, 0);
    if (!check.valid || check.matchedStep === null) {
      throw new UnauthorizedError(
        period === 60
          ? 'Invalid 6-digit code. If using Google/Microsoft Authenticator, switch to the 30-second option and scan again.'
          : 'Invalid 6-digit code. Confirm your phone time is set to automatic and try the latest code.'
      );
    }

    const backupCodes = withTransaction((txDb) => {
      txDb
        .prepare(
          `UPDATE users SET
            totp_enabled = 1,
            totp_secret_enc = ?,
            totp_pending_secret_enc = NULL,
            totp_period = ?,
            totp_pending_period = ?,
            totp_last_used_step = ?,
            totp_failed_attempts = 0,
            totp_locked_until = NULL,
            totp_verified_at = datetime('now'),
            last_login_at = datetime('now'),
            updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(userRow.totp_pending_secret_enc, period, period, check.matchedStep, userRow.id);

      const generated = saveNewBackupCodes(txDb, userRow.id);
      logAudit(
        txDb,
        userRow.id,
        userRow.username,
        'ENABLE_2FA',
        'AUTH',
        userRow.id,
        `Enabled authenticator app 2FA (${period}s cycle)`
      );
      return generated;
    });

    const authUser = loadAuthUser(userRow.id);
    if (!authUser) throw new UnauthorizedError('Unable to load user permissions');
    const token = signToken(authUser.id, authUser.username);

    sendSuccess(
      res,
      { token, user: authUser, backupCodes },
      'Authenticator app configured successfully'
    );
  })
);

router.post(
  '/auth/2fa/verify',
  asyncHandler((req, res) => {
    const schema = z.object({
      challengeToken: z.string().min(1),
      code: z.string().min(6).max(20),
    });
    const parsed = schema.parse(req.body);
    const ch = verifyChallengeToken(parsed.challengeToken, ['TOTP_VERIFY']);

    const db = getDb();
    const userRow = db
      .prepare(
        `SELECT id, username, is_active,
                COALESCE(totp_enabled, 0) AS totp_enabled,
                totp_secret_enc,
                COALESCE(totp_period, 30) AS totp_period,
                COALESCE(totp_last_used_step, 0) AS totp_last_used_step,
                COALESCE(totp_failed_attempts, 0) AS totp_failed_attempts,
                totp_locked_until
         FROM users WHERE id = ?`
      )
      .get(ch.userId) as
      | {
          id: string;
          username: string;
          is_active: number;
          totp_enabled: number;
          totp_secret_enc: string | null;
          totp_period: number;
          totp_last_used_step: number;
          totp_failed_attempts: number;
          totp_locked_until: string | null;
        }
      | undefined;

    if (!userRow || userRow.is_active !== 1) {
      throw new UnauthorizedError('User account is disabled or no longer exists');
    }
    if (userRow.totp_enabled !== 1 || !userRow.totp_secret_enc) {
      throw new UnauthorizedError('Authenticator app is not configured. Please sign in again to set it up.');
    }

    const lockSecs = getLockoutRemainingSeconds(userRow.totp_locked_until);
    if (lockSecs > 0) {
      throw new UnauthorizedError(`Too many invalid OTP attempts. Please try again in ${lockSecs} seconds.`);
    }

    const cleanInput = parsed.code.trim();
    let method: 'TOTP' | 'BACKUP' | null = null;
    let matchedStep: number | null = null;
    let usedBackupId: string | null = null;
    let replayed = false;

    if (/^\d{6}$/.test(cleanInput.replace(/\s+/g, ''))) {
      const secretBase32 = decryptTotpSecret(userRow.totp_secret_enc);
      const period = normalizeTotpPeriod(userRow.totp_period);
      const result = verifyTotpCode(secretBase32, cleanInput, period, userRow.totp_last_used_step);
      if (result.valid && result.matchedStep !== null) {
        method = 'TOTP';
        matchedStep = result.matchedStep;
      } else {
        replayed = result.replayed;
      }
    } else {
      const unusedCodes = db
        .prepare('SELECT id, code_hash FROM user_backup_codes WHERE user_id = ? AND used_at IS NULL')
        .all(userRow.id) as Array<{ id: string; code_hash: string }>;
      for (const row of unusedCodes) {
        if (verifyBackupCode(cleanInput, row.code_hash)) {
          method = 'BACKUP';
          usedBackupId = row.id;
          break;
        }
      }
    }

    if (!method) {
      const nextAttempts = userRow.totp_failed_attempts + 1;
      if (nextAttempts >= 5) {
        db.prepare(
          `UPDATE users SET totp_failed_attempts = 0, totp_locked_until = datetime('now', '+5 minutes'), updated_at = datetime('now') WHERE id = ?`
        ).run(userRow.id);
        throw new UnauthorizedError('Too many invalid OTP attempts. Account verification locked for 5 minutes.');
      }
      db.prepare(
        `UPDATE users SET totp_failed_attempts = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(nextAttempts, userRow.id);
      throw new UnauthorizedError(
        replayed
          ? 'This OTP code was already used. Wait for the next code in your authenticator app.'
          : `Invalid verification code. ${5 - nextAttempts} attempt(s) remaining.`
      );
    }

    withTransaction((txDb) => {
      if (method === 'TOTP' && matchedStep !== null) {
        txDb
          .prepare(
            `UPDATE users SET totp_last_used_step = ?, totp_failed_attempts = 0, totp_locked_until = NULL, last_login_at = datetime('now') WHERE id = ?`
          )
          .run(matchedStep, userRow.id);
        logAudit(txDb, userRow.id, userRow.username, 'LOGIN', 'AUTH', userRow.id, 'User authenticated via password + 2FA OTP');
      } else if (method === 'BACKUP' && usedBackupId) {
        txDb.prepare("UPDATE user_backup_codes SET used_at = datetime('now') WHERE id = ?").run(usedBackupId);
        txDb
          .prepare(
            `UPDATE users SET totp_failed_attempts = 0, totp_locked_until = NULL, last_login_at = datetime('now') WHERE id = ?`
          )
          .run(userRow.id);
        logAudit(txDb, userRow.id, userRow.username, 'LOGIN', 'AUTH', userRow.id, 'User authenticated via password + recovery backup code');
      }
    });

    const authUser = loadAuthUser(userRow.id);
    if (!authUser) throw new UnauthorizedError('Unable to load user permissions');
    const remainingBackupCodes = (
      db
        .prepare('SELECT COUNT(*) AS cnt FROM user_backup_codes WHERE user_id = ? AND used_at IS NULL')
        .get(userRow.id) as { cnt: number }
    ).cnt;
    const token = signToken(authUser.id, authUser.username);

    sendSuccess(
      res,
      { token, user: authUser, usedBackupCode: method === 'BACKUP', remainingBackupCodes },
      method === 'BACKUP'
        ? `Signed in using a recovery code (${remainingBackupCodes} left)`
        : 'Login successful'
    );
  })
);

router.get(
  '/auth/2fa/status',
  authenticate,
  asyncHandler((req, res) => {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT COALESCE(totp_enabled, 0) AS totp_enabled,
                COALESCE(totp_period, 30) AS totp_period,
                totp_verified_at
         FROM users WHERE id = ?`
      )
      .get(req.user!.id) as { totp_enabled: number; totp_period: number; totp_verified_at: string | null } | undefined;
    const remainingBackupCodes = (
      db
        .prepare('SELECT COUNT(*) AS cnt FROM user_backup_codes WHERE user_id = ? AND used_at IS NULL')
        .get(req.user!.id) as { cnt: number }
    ).cnt;
    sendSuccess(res, {
      enabled: row?.totp_enabled === 1,
      period: row?.totp_period === 60 ? 60 : 30,
      verifiedAt: row?.totp_verified_at || null,
      remainingBackupCodes,
    });
  })
);

router.post(
  '/auth/2fa/regenerate-backup-codes',
  authenticate,
  asyncHandler((req, res) => {
    const schema = z.object({
      password: z.string().min(1),
    });
    const { password } = schema.parse(req.body);
    const db = getDb();
    const userRow = db
      .prepare('SELECT id, username, password_hash FROM users WHERE id = ?')
      .get(req.user!.id) as { id: string; username: string; password_hash: string } | undefined;
    if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
      throw new UnauthorizedError('Current password is incorrect');
    }
    const backupCodes = withTransaction((txDb) => {
      const codes = saveNewBackupCodes(txDb, userRow.id);
      logAudit(txDb, userRow.id, userRow.username, 'REGENERATE_BACKUP_CODES', 'AUTH', userRow.id, 'Generated 8 new 2FA recovery codes');
      return codes;
    });
    sendSuccess(res, { backupCodes }, 'New recovery backup codes generated');
  })
);

router.get(
  '/auth/me',
  authenticate,
  asyncHandler((req, res) => {
    sendSuccess(res, req.user, 'Authenticated session valid');
  })
);

router.post(
  '/auth/logout',
  authenticate,
  asyncHandler((req, res) => {
    const db = getDb();
    logAudit(db, req.user!.id, req.user!.username, 'LOGOUT', 'AUTH', req.user!.id, 'User logged out');
    sendSuccess(res, null, 'Logged out successfully');
  })
);

// ======================== MASTER BUNDLE ========================

router.get(
  '/master/bundle',
  authenticate,
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.getMasterBundle());
  })
);

router.get(
  '/next-code/:entity',
  authenticate,
  asyncHandler((req, res) => {
    const db = getDb();
    const entity = String(req.params.entity);
    const code = peekNextCode(db, entity);
    if (!code) throw new BadRequestError(`Unknown code sequence entity: ${entity}`);
    sendSuccess(res, { entity, code });
  })
);

// ======================== DASHBOARD ========================

router.get(
  '/dashboard',
  authenticate,
  requirePermission('DASHBOARD_VIEW'),
  asyncHandler((req, res) => {
    const data = dashboardReportService.getDashboardData({
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      paymentPeriod:
        req.query.paymentPeriod === 'daily' || req.query.paymentPeriod === 'yearly'
          ? req.query.paymentPeriod
          : 'monthly',
    });
    sendSuccess(res, data);
  })
);

// ======================== PURCHASE INDENTS ========================

router.get(
  '/indents',
  authenticate,
  requirePermission('INDENT_MANAGE', 'INDENT_APPROVE', 'QUOTATION_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, procurementService.listIndents());
  })
);

router.post(
  '/indents',
  authenticate,
  requirePermission('INDENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      indentDate: z.string().min(10),
      departmentId: z.string().min(1),
      requiredDeliveryDate: z.string().min(10),
      priority: z.enum(['Low', 'Medium', 'High', 'Urgent']),
      remarks: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().min(1),
            requiredQty: z.number().positive(),
            unitId: z.string().min(1),
            specification: z.string().optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    const result = procurementService.createIndent(parsed, req.user!);
    sendSuccess(res, result, 'Purchase indent created successfully', 201);
  })
);

router.post(
  '/indents/:id/decision',
  authenticate,
  requirePermission('INDENT_APPROVE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      action: z.enum(['APPROVED', 'REJECTED']),
      remarks: z.string().optional(),
    });
    const { action, remarks } = schema.parse(req.body);
    const result = procurementService.approveOrRejectIndent(String(req.params.id), action, remarks, req.user!);
    sendSuccess(res, result, `Indent ${action.toLowerCase()} successfully`);
  })
);

// ======================== SUPPLIERS & FREIGHT FORWARDERS ========================

router.get(
  '/suppliers',
  authenticate,
  requirePermission('SUPPLIER_MANAGE', 'QUOTATION_MANAGE', 'PO_MANAGE', 'SHIPMENT_MANAGE', 'GRN_POST'),
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.listSuppliersWithStats());
  })
);

router.get(
  '/suppliers/:id/performance',
  authenticate,
  requirePermission('SUPPLIER_MANAGE', 'PO_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, masterAdminService.getSupplierPerformance(String(req.params.id)));
  })
);

router.post(
  '/suppliers',
  authenticate,
  requirePermission('SUPPLIER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      supplierCode: z.string().optional().default(''),
      name: z.string().min(2),
      panNumber: z.string().optional(),
      gstNumber: z.string().optional(),
      contactPerson: z.string().min(2),
      phone: z.string().min(5),
      email: z.string().optional(),
      country: z.string().min(2),
      address: z.string().min(2),
      paymentTerms: z.string().min(2),
      currency: z.string().min(3),
      leadTimeDays: z.number().int().min(1),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, masterAdminService.upsertSupplier(parsed, req.user!), 'Supplier saved successfully', 201);
  })
);

router.get(
  '/freight-forwarders',
  authenticate,
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.getMasterBundle().freightForwarders);
  })
);

router.post(
  '/freight-forwarders',
  authenticate,
  requirePermission('SUPPLIER_MANAGE', 'SHIPMENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      code: z.string().optional().default(''),
      name: z.string().min(2),
      address: z.string().min(2),
      contactPerson: z.string().min(2),
      phone: z.string().min(5),
      email: z.string().email(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, masterAdminService.upsertFreightForwarder(parsed, req.user!), 'Freight forwarder saved', 201);
  })
);

// ======================== QUOTATIONS & ATTACHMENTS ========================

router.get(
  '/quotations',
  authenticate,
  requirePermission('QUOTATION_MANAGE', 'QUOTATION_MD_APPROVE', 'PO_MANAGE'),
  asyncHandler((req, res) => {
    const indentId = typeof req.query.indentId === 'string' ? req.query.indentId : undefined;
    sendSuccess(res, procurementService.listQuotations(indentId));
  })
);

router.post(
  '/quotations',
  authenticate,
  requirePermission('QUOTATION_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      quotationDate: z.string().min(10),
      indentId: z.string().min(1),
      supplierId: z.string().min(1),
      currency: z.string().min(3),
      incoterms: z.string().min(2),
      freightCharges: z.number().min(0),
      otherCharges: z.number().min(0),
      validityDate: z.string().min(10),
      mdRemarks: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().min(1),
            quantity: z.number().positive(),
            unitId: z.string().min(1),
            unitPrice: z.number().min(0),
            remarks: z.string().optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, procurementService.createQuotation(parsed, req.user!), 'Quotation created successfully', 201);
  })
);

router.post(
  '/quotations/:id/md-decision',
  authenticate,
  requirePermission('QUOTATION_MD_APPROVE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      action: z.enum(['APPROVED', 'REJECTED']),
      remarks: z.string().optional(),
    });
    const { action, remarks } = schema.parse(req.body);
    sendSuccess(
      res,
      procurementService.mdApproveOrRejectQuotation(String(req.params.id), action, remarks, req.user!),
      `Quotation ${action === 'APPROVED' ? 'MD Approved' : 'Rejected'}`
    );
  })
);

router.post(
  '/quotations/:id/attachment',
  authenticate,
  requirePermission('QUOTATION_MANAGE'),
  uploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) {
      throw new BadRequestError('Attachment file is required');
    }
    const replaceExisting = req.body.replace === 'true';
    const result = procurementService.attachDocumentToQuotation(
      String(req.params.id),
      req.file,
      replaceExisting,
      req.user!
    );
    sendSuccess(res, result, 'Quotation document uploaded successfully', 201);
  })
);

router.get(
  '/attachments/:id/file',
  authenticate,
  asyncHandler((req, res) => {
    const db = getDb();
    const att = db.prepare('SELECT * FROM attachments WHERE id = ?').get(String(req.params.id)) as
      | { file_name: string; stored_name: string; mime_type: string }
      | undefined;
    if (!att) throw new NotFoundError('Attachment not found');
    const filePath = getUploadFilePath(att.stored_name);
    if (!fs.existsSync(filePath)) throw new NotFoundError('Attachment file missing on server');
    res.setHeader('Content-Type', att.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${att.file_name}"`);
    res.sendFile(filePath);
  })
);

// ======================== PURCHASE ORDERS ========================

router.get(
  '/purchase-orders',
  authenticate,
  requirePermission('PO_MANAGE', 'PO_APPROVE', 'GRN_POST', 'PAYMENT_MANAGE', 'SHIPMENT_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, procurementService.listPurchaseOrders());
  })
);

router.get(
  '/purchase-orders/:id',
  authenticate,
  asyncHandler((req, res) => {
    sendSuccess(res, procurementService.getPurchaseOrderDetail(String(req.params.id)));
  })
);

router.post(
  '/purchase-orders',
  authenticate,
  requirePermission('PO_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      poDate: z.string().min(10),
      quotationId: z.string().optional(),
      indentId: z.string().optional(),
      supplierId: z.string().min(1),
      currency: z.string().min(3),
      incoterms: z.string().min(2),
      deliveryTerms: z.string().min(2),
      paymentTerms: z.string().min(2),
      expectedDeliveryDate: z.string().min(10),
      freightCharges: z.number().min(0),
      otherCharges: z.number().min(0),
      remarks: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().min(1),
            orderedQty: z.number().positive(),
            unitId: z.string().min(1),
            unitPrice: z.number().min(0),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, procurementService.createPurchaseOrder(parsed, req.user!), 'Purchase Order created', 201);
  })
);

router.post(
  '/purchase-orders/:id/decision',
  authenticate,
  requirePermission('PO_APPROVE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      action: z.enum(['APPROVED', 'CANCELLED']),
      remarks: z.string().optional(),
    });
    const { action, remarks } = schema.parse(req.body);
    sendSuccess(res, procurementService.approvePurchaseOrder(String(req.params.id), action, remarks, req.user!), `Purchase Order ${action.toLowerCase()}`);
  })
);

// ======================== PAYMENTS (LC / TT & RECEIVABLES) ========================

router.get(
  '/payments',
  authenticate,
  requirePermission('PAYMENT_MANAGE', 'PO_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, procurementService.listPayments());
  })
);

router.post(
  '/payments',
  authenticate,
  requirePermission('PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      paymentDirection: z.enum(['SUPPLIER', 'CUSTOMER']),
      poId: z.string().optional(),
      supplierId: z.string().optional(),
      customerId: z.string().optional(),
      bankId: z.string().optional(),
      paymentType: z.enum(['LC', 'TT', 'Advance', 'Balance', 'Customer Receipt', 'Others']),
      currency: z.string().min(3),
      amount: z.number().positive(),
      lcNumber: z.string().optional(),
      lcOpeningDate: z.string().optional(),
      maturityDate: z.string().optional(),
      paymentDate: z.string().min(10),
      isAdvance: z.boolean().optional(),
      status: z.enum(['Pending', 'In Progress', 'Completed']),
      remarks: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, procurementService.createPayment(parsed, req.user!), 'Payment record saved', 201);
  })
);

router.patch(
  '/payments/:id/status',
  authenticate,
  requirePermission('PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const { status } = z.object({ status: z.enum(['Pending', 'In Progress', 'Completed']) }).parse(req.body);
    sendSuccess(res, procurementService.updatePaymentStatus(String(req.params.id), status, req.user!), 'Payment status updated');
  })
);

// ======================== FREIGHT FORWARDER QUOTATIONS ========================

router.get(
  '/freight-quotations',
  authenticate,
  requirePermission('SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE', 'SUPPLIER_MANAGE'),
  asyncHandler((req, res) => {
    const paymentId = typeof req.query.paymentId === 'string' ? req.query.paymentId : undefined;
    sendSuccess(res, procurementService.listFreightQuotations(paymentId));
  })
);

router.post(
  '/freight-quotations',
  authenticate,
  requirePermission('SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      quotationDate: z.string().min(10),
      etdDate: z.string().optional(),
      paymentId: z.string().min(1),
      freightForwarderId: z.string().min(1),
      dealingPersonName: z.string().min(1),
      contactNumber: z.string().min(3),
      originLabel: z.string().optional(),
      containerInfo: z.string().optional(),
      seaFreightUsd: z.number().min(0),
      lorryFreightInr: z.number().min(0),
      shippingLine: z.string().optional(),
      freeTimeDays: z.number().int().min(0).default(14),
      remarks: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(
      res,
      procurementService.createFreightQuotation(parsed, req.user!),
      'Freight forwarder quotation created',
      201
    );
  })
);

router.post(
  '/freight-quotations/:id/decision',
  authenticate,
  requirePermission('SHIPMENT_MANAGE', 'QUOTATION_MD_APPROVE', 'PO_APPROVE', 'PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      action: z.enum(['APPROVED', 'REJECTED']),
      remarks: z.string().optional(),
    });
    const { action, remarks } = schema.parse(req.body);
    sendSuccess(
      res,
      procurementService.decideFreightQuotation(String(req.params.id), action, remarks, req.user!),
      `Freight quotation ${action === 'APPROVED' ? 'approved' : 'rejected'}`
    );
  })
);

router.post(
  '/freight-quotations/:id/attachment',
  authenticate,
  requirePermission('SHIPMENT_MANAGE', 'PAYMENT_MANAGE', 'PO_MANAGE'),
  uploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) {
      throw new BadRequestError('PDF attachment file is required');
    }
    const replaceExisting = req.body.replace === 'true';
    const result = procurementService.attachDocumentToFreightQuotation(
      String(req.params.id),
      req.file,
      replaceExisting,
      req.user!
    );
    sendSuccess(res, result, 'Freight quotation PDF uploaded successfully', 201);
  })
);

// ======================== IMPORT SHIPMENTS ========================

router.get(
  '/shipments',
  authenticate,
  requirePermission('SHIPMENT_MANAGE', 'PO_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, procurementService.listShipments());
  })
);

router.post(
  '/shipments',
  authenticate,
  requirePermission('SHIPMENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      poId: z.string().min(1),
      freightForwarderId: z.string().min(1),
      freightQuotationId: z.string().optional(),
      originRegion: z.enum(['India', 'Third Country']),
      shippingLine: z.string().min(2),
      pol: z.string().min(2),
      pod: z.string().min(2),
      containerNumber: z.string().optional(),
      blAwbNumber: z.string().min(2),
      etd: z.string().min(10),
      eta: z.string().min(10),
      actualDepartureDate: z.string().optional(),
      actualArrivalDate: z.string().optional(),
      customsClearanceStatus: z.enum(['Pending', 'In Process', 'Cleared']),
      customsClearanceDate: z.string().optional(),
      approxFreightNpr: z.number().min(0),
      customsDutyNpr: z.number().min(0).optional(),
      otherLandingCostNpr: z.number().min(0).optional(),
      shipmentStatus: z.enum(['Booked', 'In Transit', 'Arrived at Port', 'Customs Clearance', 'Delivered']),
      remarks: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, procurementService.createShipment(parsed, req.user!), 'Shipment created', 201);
  })
);

router.patch(
  '/shipments/:id',
  authenticate,
  requirePermission('SHIPMENT_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, procurementService.updateShipment(String(req.params.id), req.body, req.user!), 'Shipment updated');
  })
);

// ======================== TENDERS & TENDER TRACKING ========================

router.get(
  '/tenders',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      tenderService.listTenders({
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        sourceType: typeof req.query.sourceType === 'string' ? req.query.sourceType : undefined,
        lifecycleStatus: typeof req.query.lifecycleStatus === 'string' ? req.query.lifecycleStatus : undefined,
        eligibilityStatus: typeof req.query.eligibilityStatus === 'string' ? req.query.eligibilityStatus : undefined,
        province: typeof req.query.province === 'string' ? req.query.province : undefined,
        district: typeof req.query.district === 'string' ? req.query.district : undefined,
        productCategory: typeof req.query.productCategory === 'string' ? req.query.productCategory : undefined,
        dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      })
    );
  })
);

router.get(
  '/tenders/assignees',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderService.listEligibleAssignees());
  })
);

router.get(
  '/tenders/company-profile',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderService.getCompanyTenderProfile());
  })
);

router.patch(
  '/tenders/company-profile',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      companyName: z.string().min(2),
      targetProducts: z.array(z.string().min(1)).min(1),
      documents: z.array(
        z.object({
          key: z.string().min(1),
          label: z.string().min(1),
          available: z.boolean(),
          refNo: z.string().default(''),
          expiryDate: z.string().default(''),
          notes: z.string().default(''),
        })
      ),
    });
    sendSuccess(
      res,
      tenderService.updateCompanyTenderProfile(schema.parse(req.body), req.user!),
      'Company tender profile updated & pending tenders re-evaluated'
    );
  })
);

// ---- Direct Excel Integration & Competitor Bidding Intelligence ----

router.get(
  '/tenders/excel/summary',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderExcelService.getExcelSummary());
  })
);

router.get(
  '/tenders/excel/settings',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderExcelService.getExcelSettings());
  })
);

router.patch(
  '/tenders/excel/settings',
  authenticate,
  requirePermission('USER_ADMIN'),
  asyncHandler((req, res) => {
    const schema = z.object({
      companyHeading: z.string().min(2).max(160).optional(),
      activeFiscalYear: z.string().min(2).max(40).optional(),
      defaultVatRate: z.number().min(0).max(50).optional(),
      defaultEvaluationMethod: z.enum(['lowest_price', 'average_rate']).optional(),
    });
    sendSuccess(
      res,
      tenderExcelService.updateExcelSettings(schema.parse(req.body), req.user!),
      'Excel settings updated'
    );
  })
);

router.post(
  '/tenders/excel/import/analyze',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  tenderImportUploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) {
      throw new BadRequestError('Please upload an Excel (.xlsx, .xls) or CSV file.');
    }
    const analysis = tenderExcelService.analyzeExcelUpload(
      req.file.buffer,
      req.file.originalname,
      req.user!
    );
    sendSuccess(
      res,
      analysis,
      `Analyzed ${analysis.totalRows} row(s): ${analysis.newCount} new tender(s), ${analysis.updatedCount} updated, ${analysis.quoteNewCount} new quote(s), ${analysis.invalidCount} invalid, ${analysis.manualReviewCount} manual review.`,
      200
    );
  })
);

router.post(
  '/tenders/excel/import/:jobId/commit',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const result = tenderExcelService.commitExcelImportJob(String(req.params.jobId), req.user!);
    sendSuccess(
      res,
      result,
      `Import ${result.jobCode} committed: +${result.tendersInserted}/~${result.tendersUpdated} tenders, +${result.quotesInserted}/~${result.quotesUpdated} quotes.`,
      201
    );
  })
);

router.post(
  '/tenders/excel/import/:jobId/rollback',
  authenticate,
  requirePermission('USER_ADMIN'),
  asyncHandler((req, res) => {
    const result = tenderExcelService.rollbackExcelImportJob(String(req.params.jobId), req.user!);
    sendSuccess(res, result, `Import ${result.jobCode} rolled back (${result.revertedCount} record(s) restored).`);
  })
);

router.get(
  '/tenders/excel/import/jobs',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 40;
    sendSuccess(res, tenderExcelService.listExcelImportJobs(Number.isFinite(limit) ? limit : 40));
  })
);

router.get(
  '/tenders/excel/import/jobs/:jobId',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, tenderExcelService.getExcelImportJobDetail(String(req.params.jobId)));
  })
);

router.post(
  '/tenders/excel/export',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler(async (req, res) => {
    const schema = z.object({
      format: z.enum(['bhi6', 'simple16']).default('bhi6'),
      fiscalYear: z.string().max(40).optional(),
      tenderStatus: z.string().max(60).optional(),
      publicEntity: z.string().max(120).optional(),
      province: z.string().max(80).optional(),
      product: z.string().max(80).optional(),
      procurementType: z.string().max(60).optional(),
      submittedYn: z.enum(['Y', 'N']).optional(),
      bidYn: z.enum(['Y', 'N']).optional(),
      dateFrom: z.string().max(20).optional(),
      dateTo: z.string().max(20).optional(),
    });
    const parsed = schema.parse(req.body || {});
    const result =
      parsed.format === 'simple16'
        ? await tenderExcelService.exportSimple16ColWorkbook(parsed, req.user!, false)
        : await tenderExcelService.exportBhi6SheetWorkbook(parsed, req.user!, false);

    const safeFile = result.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-File-Name', safeFile);
    res.setHeader('X-Export-Record-Count', String(result.recordCount));
    res.setHeader('Access-Control-Expose-Headers', 'X-Export-File-Name, X-Export-Record-Count, Content-Disposition');
    res.status(200).send(result.buffer);
  })
);

router.get(
  '/tenders/excel/template',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler(async (req, res) => {
    const format = req.query.format === 'simple16' ? 'simple16' : 'bhi6';
    const result =
      format === 'simple16'
        ? await tenderExcelService.exportSimple16ColWorkbook({}, req.user!, true)
        : await tenderExcelService.exportBhi6SheetWorkbook({}, req.user!, true);
    const safeFile = result.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Export-File-Name', safeFile);
    res.setHeader('Access-Control-Expose-Headers', 'X-Export-File-Name, Content-Disposition');
    res.status(200).send(result.buffer);
  })
);

router.get(
  '/tenders/excel/export/jobs',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 40;
    sendSuccess(res, tenderExcelService.listExcelExportJobs(Number.isFinite(limit) ? limit : 40));
  })
);

router.get(
  '/tenders/excel/sync-logs',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 60;
    sendSuccess(res, tenderExcelService.listExcelSyncLogs(Number.isFinite(limit) ? limit : 60));
  })
);

router.get(
  '/tenders/excel/history',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 40;
    sendSuccess(res, tenderExcelService.listExchangeHistory(Number.isFinite(limit) ? limit : 40));
  })
);

router.get(
  '/tenders/excel/mappings',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderExcelService.listColumnMappings());
  })
);

router.patch(
  '/tenders/excel/mappings',
  authenticate,
  requirePermission('USER_ADMIN'),
  asyncHandler((req, res) => {
    const schema = z.object({
      id: z.string().min(1),
      erpField: z.string().min(1).max(80),
      notes: z.string().max(240).optional(),
    });
    sendSuccess(
      res,
      tenderExcelService.updateColumnMapping(schema.parse(req.body), req.user!),
      'Column mapping updated'
    );
  })
);

router.get(
  '/tenders/excel/templates',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderExcelService.listTemplateVersions());
  })
);

router.post(
  '/tenders/excel/templates',
  authenticate,
  requirePermission('USER_ADMIN'),
  tenderImportUploadMiddleware.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      throw new BadRequestError('Please upload an .xlsx or .xls template file.');
    }
    const kind =
      req.body?.templateKind === 'SIMPLE_16COL'
        ? 'SIMPLE_16COL'
        : req.body?.templateKind === 'BHI_6SHEET'
          ? 'BHI_6SHEET'
          : undefined;
    const saved = await tenderExcelService.saveTemplateVersion(
      req.file.buffer,
      req.file.originalname,
      {
        templateName: typeof req.body?.templateName === 'string' ? req.body.templateName : undefined,
        templateKind: kind,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
      },
      req.user!
    );
    sendSuccess(res, saved, 'Template version uploaded and activated', 201);
  })
);

router.patch(
  '/tenders/excel/templates/:id/activate',
  authenticate,
  requirePermission('USER_ADMIN'),
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      tenderExcelService.activateTemplateVersion(String(req.params.id), req.user!),
      'Template version activated'
    );
  })
);

router.get(
  '/tenders/excel/reports/:reportKey',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const data = tenderExcelService.generateInModuleTenderReport(String(req.params.reportKey), {
      dateFrom: str(req.query.dateFrom),
      dateTo: str(req.query.dateTo),
      category: str(req.query.category),
      province: str(req.query.province),
      district: str(req.query.district),
      organization: str(req.query.organization),
      verificationStatus: str(req.query.verificationStatus),
    });
    sendSuccess(res, data);
  })
);

router.get(
  '/tenders/quotes/all',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderExcelService.listBidderQuotes());
  })
);

router.get(
  '/tenders/:id/quotes',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, tenderExcelService.listBidderQuotes(String(req.params.id)));
  })
);

router.post(
  '/tenders/:id/quotes',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const itemSchema = z.object({
      itemName: z.string().min(1),
      unitName: z.string().optional().nullable(),
      qty: z.number().min(0),
      rate: z.number().min(0),
    });
    const schema = z.object({
      bidderName: z.string().min(1),
      expiryDate: z.string().optional().nullable(),
      unitName: z.string().optional().nullable(),
      qty: z.number().min(0).optional(),
      rate: z.number().min(0).optional(),
      vatIncluded: z.boolean().optional(),
      vatRate: z.number().min(0).max(50).optional(),
      supplierRate: z.number().min(0).optional().nullable(),
      billingAmt: z.number().min(0).optional().nullable(),
      groupLabel: z.string().optional().nullable(),
      officialResult: z.string().optional().nullable(),
      tenderType: z.string().optional().nullable(),
      loiLoaStatus: z.string().optional().nullable(),
      pgStatus: z.string().optional().nullable(),
      quoteStatus: z.string().optional().nullable(),
      verifyStatus: z.string().optional().nullable(),
      includeInCalc: z.boolean().optional(),
      notes: z.string().optional().nullable(),
      items: z.array(itemSchema).optional(),
    });
    sendSuccess(
      res,
      tenderExcelService.saveBidderQuote(String(req.params.id), schema.parse(req.body), req.user!),
      'Bidder quote saved & rankings recalculated',
      201
    );
  })
);

router.delete(
  '/tenders/:id/quotes/:quoteId',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      tenderExcelService.deleteBidderQuote(String(req.params.id), String(req.params.quoteId), req.user!),
      'Bidder quote deleted'
    );
  })
);

router.post(
  '/tenders/:id/quotes/recalculate',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      evaluationMethod: z.enum(['lowest_price', 'average_rate']).optional(),
    });
    const parsed = schema.parse(req.body || {});
    sendSuccess(
      res,
      tenderExcelService.recalculateTenderQuotes(String(req.params.id), parsed.evaluationMethod),
      'Bidder rankings recalculated'
    );
  })
);

router.patch(
  '/tenders/:id/verification',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      verificationStatus: z.enum(['Unverified', 'Verified', 'Needs Review']),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(
      res,
      tenderExcelService.updateTenderVerificationStatus(
        String(req.params.id),
        parsed.verificationStatus,
        req.user!
      ),
      'Verification status updated'
    );
  })
);


router.get(
  '/tenders/detail/:id',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, tenderService.getTenderDetail(String(req.params.id)));
  })
);

router.post(
  '/tenders',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      tenderNumber: z.string().optional(),
      ifbNumber: z.string().optional(),
      tenderType: z.enum(['BOQ', 'SOR']).optional(),
      tenderName: z.string().min(2),
      organizationName: z.string().min(2),
      address: z.string().min(2),
      contactInfo: z.string().min(2),
      publicationDate: z.string().min(10),
      submissionDeadline: z.string().min(10),
      bidSecurityAmount: z.number().min(0),
      bidSecurityStatus: z.enum(['Pending', 'Submitted', 'Released', 'Forfeited']),
      tenderResult: z.enum(['Pending', 'Win', 'Lose']),
      remarks: z.string().optional(),
      province: z.string().optional(),
      district: z.string().optional(),
      municipality: z.string().optional(),
      productCategory: z.string().optional(),
      fiscalYear: z.string().optional(),
      estimatedBudget: z.number().min(0).optional(),
      sourceUrl: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().optional(),
            itemName: z.string().min(1),
            unitName: z.string().min(1),
            quantity: z.number().positive(),
            rate: z.number().min(0),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, tenderService.createTender(parsed, req.user!), 'Tender registered', 201);
  })
);

router.patch(
  '/tenders/:id',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      tenderNumber: z.string().optional(),
      ifbNumber: z.string().optional(),
      tenderType: z.enum(['BOQ', 'SOR']).optional(),
      tenderName: z.string().min(2),
      organizationName: z.string().min(2),
      address: z.string().min(2),
      contactInfo: z.string().min(2),
      province: z.string().nullable().optional(),
      district: z.string().nullable().optional(),
      municipality: z.string().nullable().optional(),
      productCategory: z.string().nullable().optional(),
      fiscalYear: z.string().nullable().optional(),
      publicationDate: z.string().min(10),
      submissionDeadline: z.string().min(10),
      estimatedBudget: z.number().min(0).nullable().optional(),
      bidSecurityAmount: z.number().min(0).optional(),
      bidSecurityStatus: z.enum(['Pending', 'Submitted', 'Released', 'Forfeited']).optional(),
      sourceUrl: z.string().nullable().optional(),
      remarks: z.string().nullable().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().optional(),
            itemName: z.string().min(1),
            unitName: z.string().min(1),
            quantity: z.number().positive(),
            rate: z.number().min(0),
          })
        )
        .optional(),
    });
    sendSuccess(
      res,
      tenderService.updateTender(String(req.params.id), schema.parse(req.body), req.user!),
      'Tender updated successfully'
    );
  })
);

router.patch(
  '/tenders/:id/bid-line',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      bidItemId: z.string().nullable().optional(),
      bidItemName: z.string().max(300),
      bidUnitName: z.string().max(50).default('PCS'),
      bidQuantity: z.number().min(0),
      bidRateExclVat: z.number().min(0),
      bidStatus: z.enum(['Pending', 'Bided']).optional(),
    });
    sendSuccess(
      res,
      tenderService.saveTenderBidLine(String(req.params.id), schema.parse(req.body), req.user!),
      'Bid item saved'
    );
  })
);

router.post(
  '/tenders/:id/result-attachment',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  uploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    if (!req.file) {
      throw new BadRequestError('Please upload a PDF, JPEG, or PNG file.');
    }
    const allowedResultMimes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!allowedResultMimes.has(req.file.mimetype)) {
      fs.unlinkSync(req.file.path);
      throw new BadRequestError('Only PDF, JPEG, or PNG files are allowed for result data source.');
    }
    sendSuccess(
      res,
      tenderService.attachTenderResultFile(String(req.params.id), req.file, req.user!),
      'Result data source uploaded',
      201
    );
  })
);

router.get(
  '/tenders/:id/result-attachment',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const att = tenderService.getTenderResultAttachment(String(req.params.id));
    const filePath = getUploadFilePath(att.storedName);
    if (!fs.existsSync(filePath)) throw new NotFoundError('Result data source file missing on server');
    const safeDownloadName = att.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    res.sendFile(filePath);
  })
);

router.patch(
  '/tenders/:id/result',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      tenderResult: z.enum(['Pending', 'Win', 'Lose']),
      bidSecurityStatus: z.enum(['Pending', 'Submitted', 'Released', 'Forfeited']).optional(),
      remarks: z.string().optional(),
      winningBidder: z.string().optional(),
      contractAwardAmount: z.number().min(0).nullable().optional(),
      awardDate: z.string().optional(),
      isPubliclyDisclosed: z.boolean().optional(),
      lossReason: z.string().optional(),
      evaluationSummary: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(res, tenderService.updateTenderResult(String(req.params.id), parsed, req.user!), 'Tender result updated');
  })
);

router.patch(
  '/tenders/:id/eligibility',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      eligibilityStatus: z.enum([
        'Potentially Eligible',
        'Not Eligible',
        'Manual Verification Required',
        'Approved for Participation',
        'Not Selected',
      ]),
      reviewNotes: z.string().optional(),
      nonParticipationReason: z.string().optional(),
    });
    sendSuccess(
      res,
      tenderService.updateTenderEligibility(String(req.params.id), schema.parse(req.body), req.user!),
      'Tender eligibility updated'
    );
  })
);

router.patch(
  '/tenders/:id/bid',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      lifecycleStatus: z.enum([
        'Published',
        'Identified',
        'Eligibility Review',
        'Approved',
        'Bid Preparation',
        'Submitted',
        'Under Evaluation',
        'Won',
        'Lost',
        'Cancelled',
      ]),
      responsibleEmployeeId: z.string().nullable().optional(),
      bidPrepStatus: z.enum(['Not Started', 'In Progress', 'Ready', 'Not Participating']).optional(),
      bidSubmissionStatus: z.enum(['Pending', 'Submitted', 'Withdrawn', 'Not Participated']).optional(),
      submissionDate: z.string().nullable().optional(),
      quotedBidAmount: z.number().min(0).optional(),
      bidSecurityAmount: z.number().min(0).optional(),
      bidSecurityStatus: z.enum(['Pending', 'Submitted', 'Released', 'Forfeited']).optional(),
      nonParticipationReason: z.string().nullable().optional(),
      remarks: z.string().nullable().optional(),
    });
    sendSuccess(
      res,
      tenderService.updateTenderBid(String(req.params.id), schema.parse(req.body), req.user!),
      'Bid & lifecycle updated'
    );
  })
);

router.post(
  '/tenders/:id/amendments',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      amendmentNumber: z.string().optional(),
      amendmentType: z.enum(['Deadline Extension', 'Corrigendum', 'Cancellation', 'Clarification', 'Other']),
      newDeadline: z.string().optional(),
      description: z.string().min(2),
      publishedDate: z.string().optional(),
      sourceUrl: z.string().optional(),
    });
    sendSuccess(
      res,
      tenderService.addTenderAmendment(String(req.params.id), schema.parse(req.body), req.user!),
      'Amendment recorded',
      201
    );
  })
);

router.post(
  '/tenders/:id/documents',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  uploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    if (!title) throw new BadRequestError('Document title is required.');
    const docType = typeof req.body?.docType === 'string' ? req.body.docType.trim() : 'Attachment';
    const sourceUrl = typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl.trim() : undefined;
    const saved = tenderService.addTenderDocument(
      String(req.params.id),
      {
        docType,
        title,
        sourceUrl,
        fileName: req.file?.originalname,
        storedName: req.file?.filename,
        mimeType: req.file?.mimetype,
        fileSize: req.file?.size,
      },
      req.user!
    );
    sendSuccess(res, saved, 'Document attached', 201);
  })
);

router.get(
  '/tenders/:id/documents/:docId/download',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const att = tenderService.getTenderDocumentAttachment(String(req.params.id), String(req.params.docId));
    const filePath = getUploadFilePath(att.storedName);
    if (!fs.existsSync(filePath)) throw new NotFoundError('Document file missing on server');
    const safeDownloadName = att.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    res.sendFile(filePath);
  })
);

router.delete(
  '/tenders/:id/documents/:docId',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      tenderService.deleteTenderDocument(String(req.params.id), String(req.params.docId), req.user!),
      'Document removed'
    );
  })
);

router.get(
  '/tender-tracking',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, tenderService.listTenderTracking());
  })
);

router.patch(
  '/tender-tracking/:id',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, tenderService.updateTenderTracking(String(req.params.id), req.body, req.user!), 'Tender tracking updated');
  })
);

router.post(
  '/tender-tracking/:id/attachments/:milestone',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  uploadMiddleware.single('file'),
  asyncHandler((req, res) => {
    const milestoneSchema = z.enum(['loi', 'loa', 'pg', 'sample', 'dispatch']);
    const milestone = milestoneSchema.parse(String(req.params.milestone));
    if (!req.file) {
      throw new BadRequestError('Please upload a PDF, JPEG, or PNG file.');
    }
    const allowedMimes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
    if (!allowedMimes.has(req.file.mimetype)) {
      fs.unlinkSync(req.file.path);
      throw new BadRequestError('Only PDF, JPEG, or PNG attachments are allowed for tracking milestones.');
    }
    sendSuccess(
      res,
      tenderService.attachTrackingMilestoneFile(String(req.params.id), milestone, req.file, req.user!),
      'Milestone attachment uploaded',
      201
    );
  })
);

router.get(
  '/tender-tracking/:id/attachments/:milestone',
  authenticate,
  requirePermission('TENDER_MANAGE'),
  asyncHandler((req, res) => {
    const milestoneSchema = z.enum(['loi', 'loa', 'pg', 'sample', 'dispatch']);
    const milestone = milestoneSchema.parse(String(req.params.milestone));
    const att = tenderService.getTrackingMilestoneAttachment(String(req.params.id), milestone);
    const filePath = getUploadFilePath(att.storedName);
    if (!fs.existsSync(filePath)) throw new NotFoundError('Milestone attachment missing on server');
    const safeDownloadName = att.fileName.replace(/[\r\n"]/g, '_');
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
    res.sendFile(filePath);
  })
);

// ======================== ITEMS, WAREHOUSES, CUSTOMERS ========================

router.get(
  '/items',
  authenticate,
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.listItemsWithConversions());
  })
);

router.post(
  '/items',
  authenticate,
  requirePermission('ITEM_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      itemCode: z.string().optional().default(''),
      itemName: z.string().min(2),
      categoryId: z.string().min(1),
      categoryCode: z.string().optional(),
      categoryType: z.string().optional(),
      categoryName: z.string().optional(),
      unitId: z.string().min(1),
      unitSymbol: z.string().optional(),
      hsnCode: z.string().optional(),
      reorderLevel: z.number().min(0),
      standardRate: z.number().min(0),
      description: z.string().optional(),
      conversion: z
        .object({
          fromUnitId: z.string().min(1),
          fromUnitSymbol: z.string().optional(),
          toUnitId: z.string().min(1),
          toUnitSymbol: z.string().optional(),
          factor: z.number().positive(),
          description: z.string().optional(),
        })
        .nullable()
        .optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(
      res,
      masterAdminService.upsertItem(parsed, req.user!),
      parsed.id ? 'Item updated successfully' : 'Item created successfully',
      parsed.id ? 200 : 201
    );
  })
);

router.post(
  '/items/bulk-import',
  authenticate,
  requirePermission('ITEM_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      rows: z
        .array(
          z.object({
            itemCode: z.string(),
            hsnCode: z.string().optional(),
            itemName: z.string(),
            category: z.string(),
            baseUnit: z.string(),
            conversionUnit: z.string().optional(),
            conversionQty: z.union([z.number(), z.string()]).optional(),
            reorderLevel: z.union([z.number(), z.string()]).optional(),
          })
        )
        .min(1),
    });
    const parsed = schema.parse(req.body);
    const result = masterAdminService.bulkImportItems(parsed.rows, req.user!);
    sendSuccess(
      res,
      result,
      `Imported ${result.importedCount} new, updated ${result.updatedCount} existing item(s)`,
      201
    );
  })
);

router.get(
  '/warehouses',
  authenticate,
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.listWarehousesWithStats());
  })
);

router.post(
  '/warehouses',
  authenticate,
  requirePermission('ITEM_MANAGE', 'USER_ADMIN'),
  asyncHandler((req, res) => {
    const schema = z.object({
      id: z.string().optional(),
      code: z.string().optional().default(''),
      name: z.string().min(2),
      location: z.string().min(2),
      managerName: z.string().optional(),
    });
    const parsed = schema.parse(req.body);
    sendSuccess(
      res,
      masterAdminService.createWarehouse(parsed, req.user!),
      parsed.id ? 'Warehouse updated' : 'Warehouse created',
      201
    );
  })
);

router.post(
  '/customers',
  authenticate,
  requirePermission('DISPATCH_MANAGE', 'USER_ADMIN'),
  asyncHandler((req, res) => {
    const schema = z.object({
      code: z.string().optional().default(''),
      name: z.string().min(2),
      panVatNumber: z.string().optional(),
      contactPerson: z.string().min(2),
      phone: z.string().min(5),
      email: z.string().optional(),
      address: z.string().min(2),
    });
    sendSuccess(res, masterAdminService.createCustomer(schema.parse(req.body), req.user!), 'Customer created', 201);
  })
);

// ======================== INVENTORY BALANCES & LEDGER ========================

router.get(
  '/inventory/balances',
  authenticate,
  requirePermission('INVENTORY_VIEW'),
  asyncHandler((req, res) => {
    const db = getDb();
    const data = inventoryService.getStockBalances({
      db,
      warehouseId: typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined,
      categoryType: typeof req.query.categoryType === 'string' ? req.query.categoryType : undefined,
      lowStockOnly: req.query.lowStockOnly === 'true',
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      uomFilter: typeof req.query.uomFilter === 'string' ? req.query.uomFilter : undefined,
    });
    sendSuccess(res, data);
  })
);

router.get(
  '/inventory/ledger',
  authenticate,
  requirePermission('INVENTORY_VIEW'),
  asyncHandler((req, res) => {
    const db = getDb();
    const data = inventoryService.getInventoryLedger({
      db,
      itemId: typeof req.query.itemId === 'string' ? req.query.itemId : undefined,
      warehouseId: typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      txnType: typeof req.query.txnType === 'string' ? req.query.txnType : undefined,
    });
    sendSuccess(res, data);
  })
);

router.get(
  '/inventory/item/:itemId',
  authenticate,
  requirePermission('INVENTORY_VIEW'),
  asyncHandler((req, res) => {
    const db = getDb();
    const data = inventoryService.getIndividualItemLedger({
      db,
      itemId: String(req.params.itemId),
      warehouseId: typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    });
    sendSuccess(res, data);
  })
);

router.get(
  '/inventory/default-rate/:itemId',
  authenticate,
  requirePermission('INVENTORY_VIEW', 'GRN_POST', 'ITEM_MANAGE', 'PRODUCTION_MANAGE'),
  asyncHandler((req, res) => {
    const db = getDb();
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined;
    const rate = inventoryService.getLatestGrnOrOpeningRate(db, String(req.params.itemId), warehouseId);
    sendSuccess(res, { itemId: String(req.params.itemId), defaultRate: rate });
  })
);

router.post(
  '/inventory/adjustment',
  authenticate,
  requirePermission('GRN_POST', 'ITEM_MANAGE', 'PRODUCTION_MANAGE', 'INVENTORY_VIEW'),
  asyncHandler((req, res) => {
    const schema = z.object({
      adjustmentDate: z.string().min(10),
      itemId: z.string().min(1),
      warehouseId: z.string().min(1),
      direction: z.enum(['IN', 'OUT']),
      quantity: z.number().positive(),
      unitRate: z.number().min(0).optional(),
      batchNumber: z.string().optional(),
      remarks: z.string().min(1),
    });
    const parsed = schema.parse(req.body);
    const result = withTransaction((txDb) => inventoryService.postInventoryAdjustment(txDb, parsed, req.user!));
    sendSuccess(res, result, 'Inventory adjustment posted successfully', 201);
  })
);

// ======================== BOM ========================

router.get(
  '/bom',
  authenticate,
  requirePermission('BOM_MANAGE', 'PRODUCTION_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, operationsService.listBoms());
  })
);

router.get(
  '/bom/item-fifo-rates',
  authenticate,
  requirePermission('BOM_MANAGE', 'PRODUCTION_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, operationsService.getBomItemFifoRates());
  })
);

const bomOptionalSpecSchema = z
  .union([z.string(), z.number()])
  .optional()
  .nullable()
  .transform((v) => {
    if (v === null || v === undefined) return null;
    const trimmed = String(v).trim();
    return trimmed === '' ? null : trimmed;
  });

const bomLineSchema = z.object({
  itemId: z.string().min(1),
  quantity: z.number().positive(),
  rate: z.number().min(0),
  specWidth: bomOptionalSpecSchema,
  specLength: bomOptionalSpecSchema,
  specGsm: bomOptionalSpecSchema,
  rateSource: z.enum(['FIFO', 'MANUAL']).optional().default('FIFO'),
  overheadPerUnit: z.number().min(0).optional().default(0),
  actualQty: z.number().positive().optional().nullable(),
});

const bomPayloadSchema = z.object({
  bomType: z.enum(['WIP', 'FG']).optional().default('FG'),
  bomName: z.string().min(2),
  finishedItemId: z.string().min(1),
  notes: z.string().optional(),
  inputs: z.array(bomLineSchema).min(1),
  outputs: z.array(bomLineSchema).min(1),
});

router.post(
  '/bom',
  authenticate,
  requirePermission('BOM_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(res, operationsService.createBom(bomPayloadSchema.parse(req.body), req.user!), 'BOM created successfully', 201);
  })
);

router.patch(
  '/bom/:id',
  authenticate,
  requirePermission('BOM_MANAGE'),
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      operationsService.updateBom(String(req.params.id), bomPayloadSchema.parse(req.body), req.user!),
      'BOM updated successfully'
    );
  })
);

// ======================== PRODUCTION ========================

router.get(
  '/production',
  authenticate,
  requirePermission('PRODUCTION_MANAGE'),
  asyncHandler((_req, res) => {
    sendSuccess(res, operationsService.listProductionOrders());
  })
);

router.post(
  '/production',
  authenticate,
  requirePermission('PRODUCTION_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      bomId: z.string().min(1),
      warehouseId: z.string().min(1),
      plannedDate: z.string().min(10),
      plannedQty: z.number().positive(),
      batchNumber: z.string().min(2),
      remarks: z.string().optional(),
    });
    sendSuccess(res, operationsService.createProductionOrder(schema.parse(req.body), req.user!), 'Production order planned', 201);
  })
);

router.post(
  '/production/:id/issue',
  authenticate,
  requirePermission('PRODUCTION_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      issueDate: z.string().min(10),
      sourceWarehouseId: z.string().min(1),
      items: z
        .array(
          z.object({
            itemId: z.string().min(1),
            quantity: z.number().positive(),
            wastageQty: z.number().min(0).optional(),
            batchNumber: z.string().optional(),
            unitRate: z.number().min(0).optional(),
            rateSource: z.enum(['FIFO', 'MANUAL']).optional(),
          })
        )
        .min(1),
    });
    sendSuccess(
      res,
      operationsService.issueProductionMaterials(String(req.params.id), schema.parse(req.body), req.user!),
      'Production materials issued & deducted from inventory'
    );
  })
);

router.post(
  '/production/:id/receipt',
  authenticate,
  requirePermission('PRODUCTION_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      receiptDate: z.string().min(10),
      targetWarehouseId: z.string().min(1),
      producedQty: z.number().positive(),
      rejectedQty: z.number().min(0),
      wastageQty: z.number().min(0),
      packingCostPerUnit: z.number().min(0).optional(),
      electricityCostPerUnit: z.number().min(0).optional(),
      transportCostPerUnit: z.number().min(0).optional(),
      batchNumber: z.string().optional(),
    });
    sendSuccess(
      res,
      operationsService.completeProductionReceipt(String(req.params.id), schema.parse(req.body), req.user!),
      'Production completed & finished goods added to inventory'
    );
  })
);

// ======================== GRN ========================

router.get(
  '/grn',
  authenticate,
  requirePermission('GRN_POST', 'INVENTORY_VIEW'),
  asyncHandler((_req, res) => {
    sendSuccess(res, operationsService.listGrns());
  })
);

router.post(
  '/grn',
  authenticate,
  requirePermission('GRN_POST'),
  asyncHandler((req, res) => {
    const schema = z.object({
      grnDate: z.string().min(10),
      poId: z.string().min(1),
      warehouseId: z.string().min(1),
      invoiceNumber: z.string().min(1),
      invoiceDate: z.string().min(10),
      remarks: z.string().optional(),
      items: z
        .array(
          z.object({
            poItemId: z.string().min(1),
            quantity: z.number().positive(),
            batchNumber: z.string().min(1),
            storageLocation: z.string().min(1),
            manufacturingDate: z.string().optional(),
            expiryDate: z.string().optional(),
          })
        )
        .min(1),
    });
    sendSuccess(res, operationsService.createAndPostGrn(schema.parse(req.body), req.user!), 'GRN posted & inventory updated', 201);
  })
);

// ======================== DISPATCH ========================

router.get(
  '/dispatch',
  authenticate,
  requirePermission('DISPATCH_MANAGE', 'INVENTORY_VIEW'),
  asyncHandler((_req, res) => {
    sendSuccess(res, operationsService.listDispatches());
  })
);

router.post(
  '/dispatch',
  authenticate,
  requirePermission('DISPATCH_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      dispatchDate: z.string().min(10),
      customerId: z.string().min(1),
      warehouseId: z.string().min(1),
      vehicleNumber: z.string().min(2),
      driverName: z.string().min(2),
      driverPhone: z.string().min(5),
      deliveryChallanNumber: z.string().optional(),
      remarks: z.string().optional(),
      items: z
        .array(
          z.object({
            itemId: z.string().min(1),
            quantity: z.number().positive(),
            unitRate: z.number().min(0).optional(),
            batchNumber: z.string().optional(),
          })
        )
        .min(1),
    });
    sendSuccess(
      res,
      operationsService.createAndConfirmDispatch(schema.parse(req.body), req.user!),
      'Dispatch confirmed & finished goods stock deducted',
      201
    );
  })
);

// ======================== REPORTS ========================

router.get(
  '/reports/tender-meta',
  authenticate,
  requirePermission('REPORT_VIEW'),
  asyncHandler((_req, res) => {
    sendSuccess(res, dashboardReportService.getTenderReportFilterOptions());
  })
);

router.get(
  '/reports/tender-suite/:type',
  authenticate,
  requirePermission('REPORT_VIEW'),
  asyncHandler((req, res) => {
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
    const data = dashboardReportService.generateTenderManagementReport(String(req.params.type), {
      dateFrom: str(req.query.dateFrom),
      dateTo: str(req.query.dateTo),
      fiscalYear: str(req.query.fiscalYear),
      month: str(req.query.month),
      productCategory: str(req.query.productCategory),
      tenderType: str(req.query.tenderType),
      province: str(req.query.province),
      district: str(req.query.district),
      municipality: str(req.query.municipality),
      organizationName: str(req.query.organizationName),
      tenderStatus: str(req.query.tenderStatus),
      eligibilityStatus: str(req.query.eligibilityStatus),
      bidResult: str(req.query.bidResult),
    });
    sendSuccess(res, data);
  })
);

router.get(
  '/reports/:type',
  authenticate,
  requirePermission('REPORT_VIEW'),
  asyncHandler((req, res) => {
    const data = dashboardReportService.generateReport(String(req.params.type), {
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      itemId: typeof req.query.itemId === 'string' ? req.query.itemId : undefined,
      supplierId: typeof req.query.supplierId === 'string' ? req.query.supplierId : undefined,
      categoryType: typeof req.query.categoryType === 'string' ? req.query.categoryType : undefined,
      warehouseId: typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined,
    });
    sendSuccess(res, data);
  })
);

// ======================== USERS, ROLES, SETTINGS & AUDIT ========================

router.get(
  '/users',
  authenticate,
  requireSuperAdmin,
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.listUsersAndRoles());
  })
);

router.post(
  '/users',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    const schema = z.object({
      username: z.string().trim().email('Login ID must be a valid email address'),
      email: z.string().trim().email('Email must be a valid email address'),
      fullName: z.string().min(2),
      password: z.string().min(6),
      departmentId: z.string().optional(),
      phone: z.string().optional(),
      roleId: z.string().optional(),
      roleIds: z.array(z.string().min(1)).optional(),
    });
    sendSuccess(res, masterAdminService.createUser(schema.parse(req.body), req.user!), 'User created successfully', 201);
  })
);

router.patch(
  '/users/:id',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    const schema = z.object({
      username: z.string().trim().email('Login ID must be a valid email address'),
      email: z.string().trim().email('Email must be a valid email address'),
      fullName: z.string().min(2),
      password: z.string().optional(),
      departmentId: z.string().optional(),
      phone: z.string().optional(),
      roleIds: z.array(z.string().min(1)).default([]),
      isActive: z.boolean().optional(),
    });
    sendSuccess(
      res,
      masterAdminService.updateUser(String(req.params.id), schema.parse(req.body), req.user!),
      'User account updated successfully'
    );
  })
);

router.patch(
  '/users/:id/status',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    sendSuccess(res, masterAdminService.toggleUserActive(String(req.params.id), isActive, req.user!), 'User status updated');
  })
);

router.post(
  '/users/:id/reset-2fa',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      masterAdminService.resetUserTwoFactor(String(req.params.id), req.user!),
      'Authenticator app 2FA reset. The user will set up a new authenticator on next sign-in.'
    );
  })
);

router.post(
  '/roles',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      code: z.string().optional(),
      description: z.string().optional(),
      permissionIds: z.array(z.string().min(1)),
    });
    sendSuccess(res, masterAdminService.createRole(schema.parse(req.body), req.user!), 'Role created successfully', 201);
  })
);

router.patch(
  '/roles/:id',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    const schema = z.object({
      name: z.string().min(2),
      description: z.string().optional(),
      permissionIds: z.array(z.string().min(1)),
    });
    sendSuccess(
      res,
      masterAdminService.updateRole(String(req.params.id), schema.parse(req.body), req.user!),
      'Role permissions updated successfully'
    );
  })
);

router.delete(
  '/roles/:id',
  authenticate,
  requireSuperAdmin,
  asyncHandler((req, res) => {
    sendSuccess(
      res,
      masterAdminService.deleteRole(String(req.params.id), req.user!),
      'Role deleted successfully'
    );
  })
);

router.get(
  '/settings/exchange-rate-history',
  authenticate,
  asyncHandler((req, res) => {
    const dateParam = typeof req.query.date === 'string' ? req.query.date : '';
    if (dateParam) {
      sendSuccess(res, masterAdminService.getExchangeRateForDate(dateParam));
      return;
    }
    sendSuccess(res, masterAdminService.listExchangeRateHistory());
  })
);

router.post(
  '/settings/exchange-rate-history',
  authenticate,
  requirePermission('USER_ADMIN', 'PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const schema = z.object({
      effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD date format'),
      usdRate: z.number().positive(),
      inrRate: z.number().positive(),
      eurRate: z.number().positive(),
      gbpRate: z.number().positive(),
      cnyRate: z.number().positive(),
      remarks: z.string().optional(),
      recalculateExisting: z.boolean().optional(),
    });
    sendSuccess(
      res,
      masterAdminService.upsertExchangeRateHistory(schema.parse(req.body), req.user!),
      'Exchange rates saved for selected effective date'
    );
  })
);

router.delete(
  '/settings/exchange-rate-history/:effectiveDate',
  authenticate,
  requirePermission('USER_ADMIN', 'PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const dateStr = String(req.params.effectiveDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      res.status(400).json({ success: false, message: 'Invalid effective date format' });
      return;
    }
    sendSuccess(
      res,
      masterAdminService.deleteExchangeRateHistory(dateStr, req.user!),
      'Date-wise exchange rate entry deleted'
    );
  })
);

router.patch(
  '/settings/exchange-rates/:currency',
  authenticate,
  requirePermission('USER_ADMIN', 'PAYMENT_MANAGE'),
  asyncHandler((req, res) => {
    const { rateToNpr } = z.object({ rateToNpr: z.number().positive() }).parse(req.body);
    sendSuccess(
      res,
      masterAdminService.updateExchangeRate(String(req.params.currency).toUpperCase(), rateToNpr, req.user!),
      'Exchange rate updated'
    );
  })
);

router.get(
  '/audit-logs',
  authenticate,
  requirePermission('USER_ADMIN'),
  asyncHandler((_req, res) => {
    sendSuccess(res, masterAdminService.listAuditLogs());
  })
);

export default router;
