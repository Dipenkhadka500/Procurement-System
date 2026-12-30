import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import QRCode from 'qrcode';
import { env } from '../config/env.ts';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i += 1) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(encoded: string): Buffer {
  const clean = encoded.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];

  for (let i = 0; i < clean.length; i += 1) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function formatManualKey(secretBase32: string): string {
  return secretBase32.match(/.{1,4}/g)?.join(' ') || secretBase32;
}

export function generateTotpSecret(): string {
  // 20 bytes = 160-bit RFC 6238 recommended HMAC-SHA1 secret
  return base32Encode(crypto.randomBytes(20));
}

function getTotpAesKey(): Buffer {
  const root = env.totpEncryptionKey || env.jwtSecret;
  return crypto.createHmac('sha256', root).update('yantra-totp-aes256gcm-v1').digest();
}

export function encryptTotpSecret(secretBase32: string): string {
  const key = getTotpAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptTotpSecret(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Stored authenticator secret format is invalid. Reset 2FA and set up again.');
  }
  const key = getTotpAesKey();
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function generateTotpAtCounter(secretBase32: string, counter: number, digits = 6): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, '0');
}

export function normalizeTotpPeriod(period?: number): 30 | 60 {
  return period === 60 ? 60 : 30;
}

export function verifyTotpCode(
  secretBase32: string,
  submittedCode: string,
  period: 30 | 60,
  lastUsedStep = 0,
  nowMs = Date.now()
): { valid: boolean; matchedStep: number | null; replayed: boolean } {
  const cleanCode = submittedCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleanCode)) {
    return { valid: false, matchedStep: null, replayed: false };
  }

  const currentStep = Math.floor(nowMs / 1000 / period);
  // Tolerate ~60 seconds of phone/PC clock drift in both directions
  const windowSteps = period === 30 ? 2 : 1;
  const submittedBuf = Buffer.from(cleanCode, 'utf8');

  let matchedStep: number | null = null;
  for (let offset = -windowSteps; offset <= windowSteps; offset += 1) {
    const step = currentStep + offset;
    if (step < 0) continue;
    const expected = generateTotpAtCounter(secretBase32, step, 6);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (expectedBuf.length === submittedBuf.length && crypto.timingSafeEqual(expectedBuf, submittedBuf)) {
      matchedStep = step;
      break;
    }
  }

  if (matchedStep === null) {
    return { valid: false, matchedStep: null, replayed: false };
  }
  if (matchedStep <= lastUsedStep) {
    return { valid: false, matchedStep, replayed: true };
  }
  return { valid: true, matchedStep, replayed: false };
}

export function buildOtpAuthUri(params: {
  secretBase32: string;
  accountName: string;
  issuer?: string;
  period: 30 | 60;
}): string {
  const issuer = params.issuer || 'Yantra ERP';
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(params.accountName)}`;
  const query = new URLSearchParams({
    secret: params.secretBase32,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: String(params.period),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

export async function generateQrDataUrl(otpAuthUri: string): Promise<string> {
  return QRCode.toDataURL(otpAuthUri, {
    width: 240,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0d2b22',
      light: '#ffffff',
    },
  });
}

const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const bytes = crypto.randomBytes(8);
    let raw = '';
    for (let j = 0; j < 8; j += 1) {
      raw += BACKUP_ALPHABET[bytes[j] % BACKUP_ALPHABET.length];
    }
    codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
  }
  return codes;
}

export function normalizeBackupCode(input: string): string {
  return input.trim().toUpperCase().replace(/\s+/g, '');
}

export function hashBackupCode(code: string): string {
  return bcrypt.hashSync(normalizeBackupCode(code), 10);
}

export function verifyBackupCode(input: string, hash: string): boolean {
  return bcrypt.compareSync(normalizeBackupCode(input), hash);
}
