import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EncryptedPayload } from './security.ts';

export type ProviderId =
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'openrouter'
  | 'openai_compat'
  | 'custom';

export interface StoredUser {
  id: string;
  email: string;
  displayName: string;
  passwordHash: string;
  createdAt: string;
}

export interface StoredSession {
  id: string;
  tokenHash: string;
  userId: string;
  deviceLabel: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface StoredProviderKey {
  userId: string;
  providerId: ProviderId;
  label: string;
  model: string;
  baseUrl: string;
  keyMask: string;
  encryptedKey: EncryptedPayload;
  connected: boolean;
  lastTestedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

export interface StoredBackup {
  id: string;
  userId: string;
  name: string;
  createdAt: string;
  sizeBytes: number;
  fileCount: number;
  workspaceJson: string;
}

export interface AuditEvent {
  id: string;
  userId: string | null;
  action: string;
  target: string;
  status: 'ok' | 'denied' | 'error';
  createdAt: string;
}

interface ServerDatabase {
  version: 1;
  users: StoredUser[];
  sessions: StoredSession[];
  providerKeys: StoredProviderKey[];
  backups: StoredBackup[];
  auditEvents: AuditEvent[];
}

const DATA_DIR = process.env.NXT_DATA_DIR || (process.env.VERCEL === '1'
  ? path.join('/tmp', 'nxt-server-data')
  : path.resolve(process.cwd(), '.nxt-server-data'));
const STORE_PATH = path.join(DATA_DIR, 'store.json');

function emptyDb(): ServerDatabase {
  return {
    version: 1,
    users: [],
    sessions: [],
    providerKeys: [],
    backups: [],
    auditEvents: [],
  };
}

let dbCache: ServerDatabase | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

export function loadDb(): ServerDatabase {
  if (dbCache) return dbCache;
  ensureDataDir();
  if (!fs.existsSync(STORE_PATH)) {
    dbCache = emptyDb();
    saveDb(dbCache);
    return dbCache;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerDatabase>;
    dbCache = {
      version: 1,
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      providerKeys: Array.isArray(parsed.providerKeys) ? parsed.providerKeys : [],
      backups: Array.isArray(parsed.backups) ? parsed.backups : [],
      auditEvents: Array.isArray(parsed.auditEvents) ? parsed.auditEvents : [],
    };
  } catch {
    dbCache = emptyDb();
  }
  return dbCache;
}

export function saveDb(db: ServerDatabase): void {
  ensureDataDir();
  const tmpPath = `${STORE_PATH}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
  dbCache = db;
}

export function pruneExpiredSessions(db: ServerDatabase): boolean {
  const now = Date.now();
  const before = db.sessions.length;
  db.sessions = db.sessions.filter((s) => new Date(s.expiresAt).getTime() > now);
  return db.sessions.length !== before;
}

export function recordAudit(
  userId: string | null,
  action: string,
  target: string,
  status: 'ok' | 'denied' | 'error'
): void {
  const db = loadDb();
  db.auditEvents.unshift({
    id: crypto.randomUUID(),
    userId,
    action,
    target: target.slice(0, 120),
    status,
    createdAt: new Date().toISOString(),
  });
  if (db.auditEvents.length > 400) {
    db.auditEvents.length = 400;
  }
  saveDb(db);
}
