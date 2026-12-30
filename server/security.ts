import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';

const EPHEMERAL_MASTER_KEY = crypto.randomBytes(32);
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32);

export function hasConfiguredVaultMasterKey(): boolean {
  return Boolean(process.env.VAULT_MASTER_KEY && process.env.VAULT_MASTER_KEY.trim().length >= 16);
}

function getDerivedVaultKey(): Buffer {
  const configured = process.env.VAULT_MASTER_KEY?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`nxt-vault:${configured}`).digest();
  }
  return EPHEMERAL_MASTER_KEY;
}

function getSessionSecret(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return crypto.createHash('sha256').update(`nxt-session:${configured}`).digest();
  }
  return EPHEMERAL_SESSION_SECRET;
}

/* ---------- Password Hashing (scrypt, salted, timing-safe) ---------- */

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/* ---------- Opaque Session Token Hashing ---------- */

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(token).digest('hex');
}

/* ---------- AES-256-GCM Authenticated Encryption for API Key Vault ---------- */

export interface EncryptedPayload {
  alg: 'aes-256-gcm';
  iv: string;
  authTag: string;
  ciphertext: string;
}

export function encryptSecret(plaintext: string): EncryptedPayload {
  const key = getDerivedVaultKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

export function decryptSecret(payload: EncryptedPayload): string {
  if (!payload || payload.alg !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted payload format.');
  }
  const key = getDerivedVaultKey();
  const iv = Buffer.from(payload.iv, 'base64');
  const authTag = Buffer.from(payload.authTag, 'base64');
  const ciphertext = Buffer.from(payload.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '••••••';
  return `••••••${trimmed.slice(-4)}`;
}

/* ---------- Path Traversal & Filename Validation ---------- */

export function resolveSafeChildPath(baseDir: string, relativeInput: string): string {
  const normalizedBase = path.resolve(baseDir);
  if (relativeInput.includes('\0') || path.isAbsolute(relativeInput)) {
    throw new Error('Invalid file path.');
  }
  const resolved = path.resolve(normalizedBase, relativeInput);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked.');
  }
  return resolved;
}

export function sanitizeBackupFilename(name: string): string {
  const clean = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  return clean.slice(0, 120) || 'untitled-project';
}

/* ---------- SSRF Protection for Custom AI Endpoints ---------- */

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '::' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // Block RFC1918, loopback, link-local IPv4 ranges
  const ipv4 = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  // Block unique-local & link-local IPv6 prefixes
  if (lower.includes(':')) {
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80') || lower.startsWith('::ffff:')) {
      return true;
    }
  }
  return false;
}

export function validateExternalAiUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('Invalid endpoint URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Custom AI endpoints must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in endpoint URLs are not allowed.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Private, loopback, and metadata addresses are blocked for security.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

/* ---------- Sliding-Window Rate Limiter ---------- */

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: { windowMs: number; max: number; message?: string }) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    // Periodically clean stale buckets
    if (buckets.size > 2000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const authUser = (req as Request & { authUser?: { id: string } }).authUser;
    const key = authUser ? `u:${authUser.id}` : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - bucket.count)));
    if (bucket.count > options.max) {
      res.status(429).json({
        error: options.message || 'Too many requests. Please wait a moment and try again.',
      });
      return;
    }
    next();
  };
}

/* ---------- Security Headers & CSP ---------- */

export function applySecurityHeaders(isProd: boolean) {
  return (_req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    // CSP compatible with Monaco Editor workers, Google Fonts, and isolated srcdoc preview iframes.
    // Note: Do NOT set X-Frame-Options: DENY so the AI Studio preview iframe continues working.
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
        "img-src 'self' data: blob: https:",
        "connect-src 'self' https: wss: ws:",
        "worker-src 'self' blob:",
        "child-src 'self' blob:",
        "frame-src 'self' blob: data:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ].join('; ')
    );
    next();
  };
}

/* ---------- Strip Secret-Looking Fields from Backups ---------- */

const SECRET_FIELD_REGEX = /(api[_-]?key|secret|password|auth[_-]?token|private[_-]?key|access[_-]?token|session[_-]?token|^token$|^authorization$|^encryptedkey$)/i;

export function sanitizeProjectExport<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => sanitizeProjectExport(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_FIELD_REGEX.test(k) && typeof v === 'string') {
      continue;
    }
    out[k] = sanitizeProjectExport(v);
  }
  return out as T;
}
