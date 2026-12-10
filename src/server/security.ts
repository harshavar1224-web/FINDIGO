import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { db, mapProfileRow } from './db.ts';
import type { UserProfile } from '../types/reclaim.ts';

const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16 ? configured : EPHEMERAL_SECRET;
}

function getEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(getSigningSecret()).digest();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function encryptSensitiveJson(data: unknown): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const plaintext = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSensitiveJson<T = Record<string, string>>(payload: string): T | null {
  try {
    const [ivHex, tagHex, dataHex] = payload.split(':');
    if (!ivHex || !tagHex || !dataHex) return null;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

export interface SessionPayload {
  userId: string;
  role: 'user' | 'admin';
  exp: number;
}

export function createSessionToken(userId: string, role: 'user' | 'admin'): string {
  const payload: SessionPayload = {
    userId,
    role,
    exp: Date.now() + 7 * 24 * 60 * 60 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.exp || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export const SESSION_COOKIE_NAME = 'reclaim_session';

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

export function isHttpsRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (process.env['APP_URL'] ?? '').startsWith('https://')
  );
}

export function setSessionCookie(res: Response, req: Request, token: string): void {
  const isHttps = isHttpsRequest(req);

  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${7 * 24 * 60 * 60}`,
  ];

  if (isHttps) {
    attrs.push('SameSite=None', 'Secure');
  } else {
    attrs.push('SameSite=Lax');
  }

  res.append('Set-Cookie', attrs.join('; '));
}

export function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = isHttpsRequest(req);
  const attrs = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    const base = [...attrs, 'SameSite=None', 'Secure'];
    res.append('Set-Cookie', base.join('; '));
    res.append('Set-Cookie', [...base, 'Partitioned'].join('; '));
  } else {
    res.append('Set-Cookie', [...attrs, 'SameSite=Lax'].join('; '));
  }
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
}

export function extractSessionUser(req: Request): UserProfile | null {
  const authHeader = req.headers.authorization;
  let token: string | undefined;
  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE_NAME];
  }
  if (!token) return null;
  const payload = verifySessionToken(token);
  if (!payload) return null;

  const row = db
    .prepare(
      'SELECT id, full_name, email, avatar_url, role, contact_preference, show_overview, is_suspended, created_at FROM profiles WHERE id = ?'
    )
    .get(payload.userId);
  if (!row) return null;
  const user = mapProfileRow(row);
  if (user.isSuspended) return null;
  return user;
}

export function optionalAuth(req: AuthedRequest, _res: Response, next: NextFunction): void {
  req.user = extractSessionUser(req) ?? undefined;
  next();
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const user = extractSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in to continue.' });
    return;
  }
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const originMatchesHost = origin && host ? new URL(origin).host === host : false;
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    if (!hasCustomHeader && !originMatchesHost && !hasBearer) {
      res.status(403).json({ error: 'Request origin verification failed.' });
      return;
    }
  }
  req.user = user;
  next();
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  requireAuth(req, res, () => {
    if (req.user?.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    next();
  });
}

// Sliding window rate limiter
const rateBuckets = new Map<string, number[]>();

export function rateLimit(keyPrefix: string, maxRequests: number, windowMs: number) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    const actorKey = req.user?.id || req.ip || 'anon';
    const bucketKey = `${keyPrefix}:${actorKey}`;
    const now = Date.now();
    const recent = (rateBuckets.get(bucketKey) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests in a short period. Please wait a moment and try again.',
      });
      return;
    }
    recent.push(now);
    rateBuckets.set(bucketKey, recent);
    next();
  };
}

// Secure upload validation (magic bytes + MIME + size limit + path confinement)
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

export function validateAndSaveBase64Image(dataUrl: string): { url: string; mimeType: string } {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([\s\S]+)$/i.exec(dataUrl.trim());
  if (!match) {
    throw new Error('Only JPG, JPEG, PNG, and WEBP image uploads are supported.');
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const cleanB64 = match[2].replace(/\s+/g, '');
  if (!cleanB64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(cleanB64)) {
    throw new Error('Uploaded image contains invalid Base64 data.');
  }
  const buffer = Buffer.from(cleanB64, 'base64');

  if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('Image must be smaller than 5 MB.');
  }

  // Magic byte verification
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (
    (mimeType === 'image/jpeg' && !isJpeg) ||
    (mimeType === 'image/png' && !isPng) ||
    (mimeType === 'image/webp' && !isWebp)
  ) {
    throw new Error('Uploaded file signature does not match declared image MIME type.');
  }

  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  const filename = `${crypto.randomUUID()}.${ext}`;
  const targetPath = path.resolve(UPLOADS_DIR, filename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    throw new Error('Invalid upload destination.');
  }

  fs.writeFileSync(targetPath, buffer);
  return { url: `/uploads/${filename}`, mimeType };
}

export function resolveSafeUploadPath(filename: string): string | null {
  const clean = path.basename(filename);
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/i.test(clean)) {
    return null;
  }
  const resolved = path.resolve(UPLOADS_DIR, clean);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

export function recordAuditLog(
  actorId: string | null,
  action: string,
  entityType: string,
  entityId: string,
  detail = ''
): void {
  db.prepare(
    'INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), actorId, action, entityType, entityId, detail, new Date().toISOString());
}
