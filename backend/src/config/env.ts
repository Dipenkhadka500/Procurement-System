import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

const defaultUploadDir = process.env.VERCEL ? '/tmp/dipen_uploads' : './backend/uploads';

export const env = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex'),
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  uploadDir: process.env.UPLOAD_DIR || defaultUploadDir,
  nodeEnv: process.env.NODE_ENV || 'development',
};

