import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.ts';
import { getDb } from '../../../database/db.ts';
import { ForbiddenError, UnauthorizedError } from '../exception/AppError.ts';

export interface AuthUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  roles: string[];
  roleNames: string[];
  permissions: string[];
  totpEnabled: boolean;
  totpPeriod: number;
}

export type ChallengePurpose = 'TOTP_VERIFY' | 'TOTP_SETUP';

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function signToken(userId: string, username: string): string {
  return jwt.sign({ sub: userId, username, typ: 'access' }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signChallengeToken(userId: string, username: string, purpose: ChallengePurpose): string {
  return jwt.sign({ sub: userId, username, typ: '2fa_challenge', purpose }, env.jwtSecret, {
    expiresIn: '10m',
  });
}

export function verifyChallengeToken(
  token: string,
  allowedPurposes?: ChallengePurpose[]
): { userId: string; username: string; purpose: ChallengePurpose } {
  try {
    const decoded = jwt.verify(token, env.jwtSecret, { clockTolerance: 120 }) as {
      sub?: string;
      username?: string;
      typ?: string;
      purpose?: ChallengePurpose;
    };
    if (decoded.typ !== '2fa_challenge' || !decoded.sub || !decoded.purpose) {
      throw new UnauthorizedError('Invalid verification session. Please sign in again.');
    }
    if (allowedPurposes && !allowedPurposes.includes(decoded.purpose)) {
      throw new UnauthorizedError('Verification session does not permit this action. Please sign in again.');
    }
    return {
      userId: decoded.sub,
      username: decoded.username || '',
      purpose: decoded.purpose,
    };
  } catch (err) {
    if (err instanceof UnauthorizedError) throw err;
    if (err instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError('Verification session expired. Please enter your password again.');
    }
    throw new UnauthorizedError('Invalid verification session. Please sign in again.');
  }
}

export function loadAuthUser(userId: string): AuthUser | null {
  const db = getDb();
  const userRow = db
    .prepare(
      'SELECT id, username, email, full_name, is_active, COALESCE(totp_enabled, 0) AS totp_enabled, COALESCE(totp_period, 30) AS totp_period FROM users WHERE id = ?'
    )
    .get(userId) as
    | {
        id: string;
        username: string;
        email: string;
        full_name: string;
        is_active: number;
        totp_enabled: number;
        totp_period: number;
      }
    | undefined;

  if (!userRow || userRow.is_active !== 1) {
    return null;
  }

  const roleRows = db
    .prepare(
      `SELECT r.code, r.name FROM roles r
       JOIN user_roles ur ON ur.role_id = r.id
       WHERE ur.user_id = ?`
    )
    .all(userId) as Array<{ code: string; name: string }>;

  const permRows = db
    .prepare(
      `SELECT DISTINCT p.code FROM permissions p
       JOIN role_permissions rp ON rp.permission_id = p.id
       JOIN user_roles ur ON ur.role_id = rp.role_id
       WHERE ur.user_id = ?`
    )
    .all(userId) as Array<{ code: string }>;

  return {
    id: userRow.id,
    username: userRow.username,
    email: userRow.email,
    fullName: userRow.full_name,
    roles: roleRows.map((r) => r.code),
    roleNames: roleRows.map((r) => r.name),
    permissions: permRows.map((p) => p.code),
    totpEnabled: userRow.totp_enabled === 1,
    totpPeriod: userRow.totp_period === 60 ? 60 : 30,
  };
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : queryToken?.trim();

  if (!token) {
    next(new UnauthorizedError('Missing authentication token'));
    return;
  }

  try {
    const decoded = jwt.verify(token, env.jwtSecret, { clockTolerance: 120 }) as {
      sub: string;
      username?: string;
      typ?: string;
    };
    if (decoded.typ && decoded.typ !== 'access') {
      next(new UnauthorizedError('Complete authenticator verification to continue.'));
      return;
    }
    const authUser = loadAuthUser(decoded.sub);
    if (!authUser) {
      next(new UnauthorizedError('User account is disabled or no longer exists'));
      return;
    }
    req.user = authUser;
    next();
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) {
      next(new UnauthorizedError('Session expired. Please sign in again.'));
      return;
    }
    next(new UnauthorizedError('Invalid or expired authentication token'));
  }
}

export function requirePermission(...requiredPerms: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (req.user.roles.includes('SUPER_ADMIN')) {
      next();
      return;
    }
    const hasAny = requiredPerms.some((p) => req.user!.permissions.includes(p));
    if (!hasAny) {
      next(new ForbiddenError(`Requires permission: ${requiredPerms.join(' or ')}`));
      return;
    }
    next();
  };
}

export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new UnauthorizedError());
    return;
  }
  if (!req.user.roles.includes('SUPER_ADMIN')) {
    next(new ForbiddenError('Only the Super Admin account can create, edit, or reset user passwords and roles.'));
    return;
  }
  next();
}
