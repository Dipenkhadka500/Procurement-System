import dotenv from 'dotenv';

dotenv.config();

export const env = {
  port: Number(process.env.PORT || 3000),
  jwtSecret: process.env.JWT_SECRET || 'dipen-erp-dev-runtime-secret-key-2026',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '12h',
  uploadDir: process.env.UPLOAD_DIR || './backend/uploads',
  nodeEnv: process.env.NODE_ENV || 'development',
};
