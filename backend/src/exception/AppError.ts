import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(message: string, statusCode = 500, details?: unknown) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 400, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required or session expired') {
    super(message, 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, 403);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Requested resource was not found') {
    super(message, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, 409, details);
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      data: err.details ?? null,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  if (err instanceof ZodError) {
    const firstIssue = err.issues[0];
    res.status(400).json({
      success: false,
      message: firstIssue ? `${firstIssue.path.join('.') || 'Input'}: ${firstIssue.message}` : 'Validation failed',
      data: err.issues,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  const message = err instanceof Error ? err.message : 'Internal server error';
  if (message.includes('UNIQUE constraint failed')) {
    res.status(409).json({
      success: false,
      message: 'A record with this unique identifier already exists',
      data: null,
      timestamp: new Date().toISOString(),
    });
    return;
  }

  console.error('[DIPEN ERP Error]', err);
  res.status(500).json({
    success: false,
    message: 'An unexpected server error occurred',
    data: null,
    timestamp: new Date().toISOString(),
  });
}
