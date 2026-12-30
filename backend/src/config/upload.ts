import multer from 'multer';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { env } from './env.ts';
import { BadRequestError } from '../exception/AppError.ts';

let uploadRoot = path.isAbsolute(env.uploadDir)
  ? env.uploadDir
  : path.resolve(process.cwd(), env.uploadDir);
try {
  if (!fs.existsSync(uploadRoot)) {
    fs.mkdirSync(uploadRoot, { recursive: true });
  }
} catch {
  uploadRoot = '/tmp/dipen_uploads';
  if (!fs.existsSync(uploadRoot)) {
    fs.mkdirSync(uploadRoot, { recursive: true });
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, uploadRoot);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`);
  },
});

const allowedMimeTypes = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

export const uploadMiddleware = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
  fileFilter: (_req, file, cb) => {
    if (!allowedMimeTypes.has(file.mimetype)) {
      cb(new BadRequestError('Only PDF, PNG, JPEG, or WEBP attachments are allowed'));
      return;
    }
    cb(null, true);
  },
});

export function getUploadFilePath(storedName: string): string {
  const safeName = path.basename(storedName);
  const resolvedRoot = path.resolve(uploadRoot);
  const resolvedPath = path.resolve(resolvedRoot, safeName);
  if (!resolvedPath.startsWith(resolvedRoot + path.sep)) {
    throw new BadRequestError('Invalid attachment file path');
  }
  return resolvedPath;
}

const allowedImportExtensions = new Set(['.csv', '.json', '.xlsx', '.xls']);

export const tenderImportUploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!allowedImportExtensions.has(ext)) {
      cb(new BadRequestError('Only .xlsx, .xls, or .csv files are allowed for Excel data imports'));
      return;
    }
    cb(null, true);
  },
});

