import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import {
  applySecurityHeaders,
  createRateLimiter,
  decryptSecret,
  encryptSecret,
  generateSessionToken,
  hasConfiguredVaultMasterKey,
  hashPassword,
  hashSessionToken,
  maskApiKey,
  sanitizeBackupFilename,
  sanitizeProjectExport,
  validateExternalAiUrl,
  verifyPassword,
} from './server/security.ts';
import {
  loadDb,
  pruneExpiredSessions,
  recordAudit,
  saveDb,
  type ProviderId,
  type StoredUser,
} from './server/store.ts';
import {
  PROVIDER_CATALOG,
  fetchProviderModels,
  generateSurgicalText,
  streamChatCompletion,
  testProviderConnection,
} from './server/aiProviders.ts';

const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days

const VALID_PROVIDER_IDS = new Set<ProviderId>([
  'gemini',
  'anthropic',
  'openai',
  'openrouter',
  'openai_compat',
  'custom',
]);

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authSessionId?: string;
}

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(applySecurityHeaders(isProd));

// Strict JSON body size limits
app.use('/api/projects/backups', express.json({ limit: '4mb' }));
app.use('/api/ai', express.json({ limit: '512kb' }));
app.use('/api', express.json({ limit: '64kb' }));

// Global API rate limiters
const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 25,
  message: 'Too many authentication attempts. Please wait a minute.',
});
const aiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: 'AI rate limit reached (30 requests per minute). Please wait briefly.',
});
const apiLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 120,
});

app.use('/api', apiLimiter);

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+([A-Za-z0-9\-_]{20,120})$/);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Please sign in to NXT Code.' });
    return;
  }
  const db = loadDb();
  if (pruneExpiredSessions(db)) {
    saveDb(db);
  }
  const tokenHash = hashSessionToken(match[1]);
  const session = db.sessions.find((s) => s.tokenHash === tokenHash);
  if (!session) {
    res.status(401).json({ error: 'Session expired or revoked. Please sign in again.' });
    return;
  }
  const user = db.users.find((u) => u.id === session.userId);
  if (!user) {
    res.status(401).json({ error: 'Account not found. Please sign in again.' });
    return;
  }
  session.lastSeenAt = new Date().toISOString();
  req.authUser = user;
  req.authSessionId = session.id;
  next();
}

function getDeviceLabel(req: Request): string {
  const ua = String(req.headers['user-agent'] || 'Unknown browser');
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Windows/i.test(ua)) return 'Windows Browser';
  if (/Macintosh/i.test(ua)) return 'macOS Browser';
  if (/Linux/i.test(ua)) return 'Linux Browser';
  return 'Web Browser';
}

/* ---------- Health & Capabilities ---------- */

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    vaultMasterKeyConfigured: hasConfiguredVaultMasterKey(),
    terminalRuntimeAvailable: false,
    serverCodeExecutionAvailable: false,
    providers: PROVIDER_CATALOG.map((p) => ({
      id: p.id,
      name: p.name,
      requiresBaseUrl: p.requiresBaseUrl,
      defaultBaseUrl: p.defaultBaseUrl,
      defaultModel: p.defaultModel,
      models: p.models,
      notes: p.notes,
    })),
  });
});

/* ---------- Authentication & Device Sessions ---------- */

app.get('/api/auth/status', (_req, res) => {
  const db = loadDb();
  res.json({
    hasUsers: db.users.length > 0,
    vaultMasterKeyConfigured: hasConfiguredVaultMasterKey(),
  });
});

app.post('/api/auth/register', authLimiter, (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const displayName = String(req.body?.displayName || '').trim().slice(0, 60) || email.split('@')[0] || 'Developer';

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
    return;
  }
  const db = loadDb();
  if (db.users.some((u) => u.email === email)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const user: StoredUser = {
    id: crypto.randomUUID(),
    email,
    displayName,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  db.users.push(user);

  const token = generateSessionToken();
  const session = {
    id: crypto.randomUUID(),
    tokenHash: hashSessionToken(token),
    userId: user.id,
    deviceLabel: getDeviceLabel(req),
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  };
  db.sessions.push(session);
  saveDb(db);
  recordAudit(user.id, 'auth.register', email, 'ok');

  res.status(201).json({
    token,
    sessionId: session.id,
    user: { id: user.id, email: user.email, displayName: user.displayName, createdAt: user.createdAt },
  });
});

app.post('/api/auth/login', authLimiter, (req: Request, res: Response) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const db = loadDb();
  const user = db.users.find((u) => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash)) {
    recordAudit(user?.id || null, 'auth.login', email || 'unknown', 'denied');
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  pruneExpiredSessions(db);
  const token = generateSessionToken();
  const session = {
    id: crypto.randomUUID(),
    tokenHash: hashSessionToken(token),
    userId: user.id,
    deviceLabel: getDeviceLabel(req),
    createdAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + SESSION_TTL_MS).toISOString(),
  };
  db.sessions.push(session);
  saveDb(db);
  recordAudit(user.id, 'auth.login', email, 'ok');

  res.json({
    token,
    sessionId: session.id,
    user: { id: user.id, email: user.email, displayName: user.displayName, createdAt: user.createdAt },
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  db.sessions = db.sessions.filter((s) => s.id !== req.authSessionId);
  saveDb(db);
  recordAudit(req.authUser!.id, 'auth.logout', req.authSessionId || '', 'ok');
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
  const u = req.authUser!;
  res.json({
    user: { id: u.id, email: u.email, displayName: u.displayName, createdAt: u.createdAt },
    sessionId: req.authSessionId,
    vaultMasterKeyConfigured: hasConfiguredVaultMasterKey(),
  });
});

app.get('/api/auth/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const list = db.sessions
    .filter((s) => s.userId === req.authUser!.id)
    .map((s) => ({
      id: s.id,
      deviceLabel: s.deviceLabel,
      createdAt: s.createdAt,
      lastSeenAt: s.lastSeenAt,
      expiresAt: s.expiresAt,
      current: s.id === req.authSessionId,
    }));
  res.json({ sessions: list });
});

app.delete('/api/auth/sessions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const target = db.sessions.find((s) => s.id === req.params.id);
  if (!target || target.userId !== req.authUser!.id) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  db.sessions = db.sessions.filter((s) => s.id !== target.id);
  saveDb(db);
  recordAudit(req.authUser!.id, 'auth.session.revoke', target.id, 'ok');
  res.json({ ok: true });
});

/* ---------- AES-256-GCM Encrypted AI Provider Key Vault ---------- */

app.get('/api/vault/providers', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const userKeys = db.providerKeys.filter((k) => k.userId === req.authUser!.id);
  const providers = PROVIDER_CATALOG.map((meta) => {
    const saved = userKeys.find((k) => k.providerId === meta.id);
    return {
      id: meta.id,
      name: meta.name,
      requiresBaseUrl: meta.requiresBaseUrl,
      defaultBaseUrl: meta.defaultBaseUrl,
      defaultModel: meta.defaultModel,
      models: meta.models,
      notes: meta.notes,
      hasKey: Boolean(saved),
      keyMask: saved?.keyMask || '',
      model: saved?.model || meta.defaultModel,
      baseUrl: saved?.baseUrl || meta.defaultBaseUrl,
      connected: Boolean(saved?.connected),
      lastTestedAt: saved?.lastTestedAt || null,
      lastError: saved?.lastError || null,
      updatedAt: saved?.updatedAt || null,
    };
  });
  res.json({ providers, vaultMasterKeyConfigured: hasConfiguredVaultMasterKey() });
});

app.put('/api/vault/providers/:providerId', requireAuth, (req: AuthedRequest, res: Response) => {
  const providerId = String(req.params.providerId) as ProviderId;
  if (!VALID_PROVIDER_IDS.has(providerId)) {
    res.status(400).json({ error: 'Unknown provider ID.' });
    return;
  }
  const meta = PROVIDER_CATALOG.find((p) => p.id === providerId)!;
  const rawApiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  const model = String(req.body?.model || meta.defaultModel).trim().slice(0, 140) || meta.defaultModel;
  let baseUrl = String(req.body?.baseUrl || meta.defaultBaseUrl).trim();

  if (meta.requiresBaseUrl || (baseUrl && baseUrl !== meta.defaultBaseUrl)) {
    try {
      baseUrl = validateExternalAiUrl(baseUrl);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid endpoint URL.' });
      return;
    }
  }

  const db = loadDb();
  const existingIdx = db.providerKeys.findIndex(
    (k) => k.userId === req.authUser!.id && k.providerId === providerId
  );

  if (!rawApiKey && existingIdx === -1) {
    res.status(400).json({ error: 'API key is required to configure this provider.' });
    return;
  }
  if (rawApiKey && (rawApiKey.length < 8 || rawApiKey.length > 512)) {
    res.status(400).json({ error: 'API key length looks invalid.' });
    return;
  }

  const existing = existingIdx >= 0 ? db.providerKeys[existingIdx] : null;
  const encryptedKey = rawApiKey ? encryptSecret(rawApiKey) : existing!.encryptedKey;
  const keyMask = rawApiKey ? maskApiKey(rawApiKey) : existing!.keyMask;
  const entryChangedCreds = Boolean(rawApiKey) || (existing && existing.baseUrl !== baseUrl);

  const record = {
    userId: req.authUser!.id,
    providerId,
    label: meta.name,
    model,
    baseUrl,
    keyMask,
    encryptedKey,
    // Never mark a newly saved or changed key as connected until Test Connection succeeds
    connected: entryChangedCreds ? false : Boolean(existing?.connected),
    lastTestedAt: entryChangedCreds ? null : existing?.lastTestedAt || null,
    lastError: entryChangedCreds ? null : existing?.lastError || null,
    updatedAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) db.providerKeys[existingIdx] = record;
  else db.providerKeys.push(record);
  saveDb(db);
  recordAudit(req.authUser!.id, 'vault.save', providerId, 'ok');

  res.json({
    ok: true,
    provider: {
      id: providerId,
      name: meta.name,
      hasKey: true,
      keyMask: record.keyMask,
      model: record.model,
      baseUrl: record.baseUrl,
      connected: record.connected,
      lastTestedAt: record.lastTestedAt,
      lastError: record.lastError,
      updatedAt: record.updatedAt,
    },
  });
});

app.post('/api/vault/providers/:providerId/test', requireAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  const providerId = String(req.params.providerId) as ProviderId;
  if (!VALID_PROVIDER_IDS.has(providerId)) {
    res.status(400).json({ error: 'Unknown provider ID.' });
    return;
  }
  const db = loadDb();
  const saved = db.providerKeys.find(
    (k) => k.userId === req.authUser!.id && k.providerId === providerId
  );
  const inlineKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';
  const apiKey = inlineKey || (saved ? decryptSecret(saved.encryptedKey) : '');
  if (!apiKey) {
    res.status(400).json({ error: 'No API key saved or supplied for this provider.' });
    return;
  }
  const model = String(req.body?.model || saved?.model || '').trim();
  const baseUrl = String(req.body?.baseUrl || saved?.baseUrl || '').trim();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const result = await testProviderConnection({ providerId, apiKey, model, baseUrl, signal: controller.signal });
    if (saved && !inlineKey) {
      saved.connected = result.ok;
      saved.lastTestedAt = new Date().toISOString();
      saved.lastError = result.ok ? null : result.error;
      saveDb(db);
    }
    recordAudit(req.authUser!.id, 'vault.test', providerId, result.ok ? 'ok' : 'error');
    if (result.ok) {
      res.json({ ok: true, connected: true, detail: result.detail });
    } else {
      res.status(400).json({ ok: false, connected: false, error: result.error });
    }
  } finally {
    clearTimeout(timer);
  }
});

app.get('/api/vault/providers/:providerId/models', requireAuth, async (req: AuthedRequest, res: Response) => {
  const providerId = String(req.params.providerId) as ProviderId;
  if (!VALID_PROVIDER_IDS.has(providerId)) {
    res.status(400).json({ error: 'Unknown provider ID.' });
    return;
  }
  const db = loadDb();
  const saved = db.providerKeys.find(
    (k) => k.userId === req.authUser!.id && k.providerId === providerId
  );
  const meta = PROVIDER_CATALOG.find((p) => p.id === providerId)!;
  if (!saved) {
    res.json({ models: meta.models, live: false });
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const apiKey = decryptSecret(saved.encryptedKey);
    const models = await fetchProviderModels({
      providerId,
      apiKey,
      baseUrl: saved.baseUrl,
      signal: controller.signal,
    });
    res.json({ models: models.length ? models : meta.models, live: models.length > 0 });
  } catch (err) {
    res.json({ models: meta.models, live: false, error: err instanceof Error ? err.message : 'Fallback catalog used.' });
  } finally {
    clearTimeout(timer);
  }
});

app.delete('/api/vault/providers/:providerId', requireAuth, (req: AuthedRequest, res: Response) => {
  const providerId = String(req.params.providerId) as ProviderId;
  const db = loadDb();
  const before = db.providerKeys.length;
  db.providerKeys = db.providerKeys.filter(
    (k) => !(k.userId === req.authUser!.id && k.providerId === providerId)
  );
  saveDb(db);
  recordAudit(req.authUser!.id, 'vault.delete', providerId, before !== db.providerKeys.length ? 'ok' : 'error');
  res.json({ ok: true });
});

/* ---------- AI Streaming Chat Proxy ---------- */

app.post('/api/ai/chat', requireAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  const providerId = String(req.body?.providerId || '') as ProviderId;
  if (!VALID_PROVIDER_IDS.has(providerId)) {
    res.status(400).json({ error: 'Select a valid AI provider first.' });
    return;
  }
  const db = loadDb();
  const saved = db.providerKeys.find(
    (k) => k.userId === req.authUser!.id && k.providerId === providerId
  );
  if (!saved) {
    res.status(400).json({ error: `No API key configured for ${providerId}. Open AI Provider Settings to add one.` });
    return;
  }
  const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  const messages = rawMessages
    .filter((m: unknown) => m && typeof m === 'object')
    .slice(-16)
    .map((m: { role?: unknown; content?: unknown }) => ({
      role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
      content: String(m.content || '').slice(0, 60_000),
    }))
    .filter((m: { content: string }) => m.content.trim().length > 0);

  if (!messages.length) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  const responseStyle = String(req.body?.responseStyle || 'concise');
  const styleHint =
    responseStyle === 'detailed'
      ? 'Provide thorough technical explanations with clear step-by-step reasoning.'
      : responseStyle === 'code-first'
      ? 'Lead with clean working code blocks followed by brief notes.'
      : 'Keep responses concise, structured, and easy to read on a mobile screen.';

  const systemInstruction = [
    'You are NXT Code AI, a precise coding assistant inside the NXT Code mobile-first IDE.',
    styleHint,
    'Never rewrite entire unrelated files for a small change. Provide targeted, minimal patches.',
    'Do not include fabricated telemetry or pretend to execute shell commands you cannot run.',
  ].join(' ');

  const model = String(req.body?.model || saved.model).trim();
  let apiKey = '';
  try {
    apiKey = decryptSecret(saved.encryptedKey);
  } catch {
    res.status(500).json({ error: 'Could not decrypt saved API key. Please re-save your key in Provider Settings.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const controller = new AbortController();
  req.on('close', () => controller.abort());
  const timer = setTimeout(() => controller.abort(), 90_000);

  const sendEvent = (event: string, data: Record<string, unknown>) => {
    if (res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await streamChatCompletion(
      {
        providerId,
        apiKey,
        model,
        baseUrl: saved.baseUrl,
        systemInstruction,
        messages,
        signal: controller.signal,
      },
      (chunk) => sendEvent('delta', { text: chunk })
    );
    sendEvent('done', { ok: true });
    recordAudit(req.authUser!.id, 'ai.chat', `${providerId}:${model}`, 'ok');
  } catch (err) {
    if (!controller.signal.aborted) {
      const msg = err instanceof Error ? err.message : 'AI request failed.';
      sendEvent('error', { error: msg.split(apiKey).join('[REDACTED]') });
      recordAudit(req.authUser!.id, 'ai.chat', `${providerId}:${model}`, 'error');
    }
  } finally {
    clearTimeout(timer);
    if (!res.writableEnded) res.end();
  }
});

/* ---------- Surgical AI Error Fix Route ---------- */

app.post('/api/ai/fix', requireAuth, aiLimiter, async (req: AuthedRequest, res: Response) => {
  const providerId = String(req.body?.providerId || '') as ProviderId;
  if (!VALID_PROVIDER_IDS.has(providerId)) {
    res.status(400).json({ error: 'Select a valid AI provider first.' });
    return;
  }
  const db = loadDb();
  const saved = db.providerKeys.find(
    (k) => k.userId === req.authUser!.id && k.providerId === providerId
  );
  if (!saved) {
    res.status(400).json({ error: `No API key configured for ${providerId}.` });
    return;
  }

  const fileName = String(req.body?.fileName || 'file').slice(0, 180);
  const language = String(req.body?.language || 'plaintext').slice(0, 40);
  const errorMessage = String(req.body?.errorMessage || '').slice(0, 1000);
  const startLine = Math.max(1, Number(req.body?.startLine || 1));
  const snippet = String(req.body?.snippet || '').slice(0, 18_000);
  const action = String(req.body?.action || 'fix').slice(0, 40);

  if (!snippet.trim()) {
    res.status(400).json({ error: 'No code context provided for surgical fix.' });
    return;
  }

  const model = String(req.body?.model || saved.model).trim();
  let apiKey = '';
  try {
    apiKey = decryptSecret(saved.encryptedKey);
  } catch {
    res.status(500).json({ error: 'Could not decrypt saved API key. Please re-save it.' });
    return;
  }

  const systemInstruction = [
    'You are a surgical code patch engine for NXT Code IDE.',
    'Return ONLY a single raw JSON object with keys: confident (boolean), explanation (string), startLine (integer), endLine (integer), originalSnippet (string), replacementSnippet (string).',
    'Make the SMALLEST possible change. Never rewrite unrelated functions, comments, or formatting.',
    'originalSnippet MUST match exact lines from the provided numbered context (without the line-number prefix).',
    'If unsure, set confident to false and explain why.',
  ].join(' ');

  const userPrompt = [
    `Task: ${action}`,
    `File: ${fileName} (${language})`,
    `Error / Request: ${errorMessage}`,
    `Snippet starts at line ${startLine}:`,
    '```',
    snippet,
    '```',
  ].join('\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const raw = await generateSurgicalText({
      providerId,
      apiKey,
      model,
      baseUrl: saved.baseUrl,
      systemInstruction,
      messages: [{ role: 'user', content: userPrompt }],
      signal: controller.signal,
    });
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const jsonStart = cleaned.indexOf('{');
    const jsonEnd = cleaned.lastIndexOf('}');
    if (jsonStart === -1 || jsonEnd === -1) {
      res.status(422).json({ error: 'Provider did not return a structured patch. Try Ask AI instead.' });
      return;
    }
    const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>;
    recordAudit(req.authUser!.id, 'ai.fix', `${providerId}:${fileName}`, 'ok');
    res.json({
      patch: {
        confident: Boolean(parsed.confident),
        explanation: String(parsed.explanation || '').slice(0, 1200),
        startLine: Math.max(1, Number(parsed.startLine || startLine)),
        endLine: Math.max(1, Number(parsed.endLine || startLine)),
        originalSnippet: String(parsed.originalSnippet ?? ''),
        replacementSnippet: String(parsed.replacementSnippet ?? ''),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Surgical fix request failed.';
    res.status(502).json({ error: msg.split(apiKey).join('[REDACTED]') });
  } finally {
    clearTimeout(timer);
  }
});

/* ---------- Private Server Backups (Owner-Verified, Secret-Stripped) ---------- */

app.get('/api/projects/backups', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const backups = db.backups
    .filter((b) => b.userId === req.authUser!.id)
    .map((b) => ({
      id: b.id,
      name: b.name,
      createdAt: b.createdAt,
      sizeBytes: b.sizeBytes,
      fileCount: b.fileCount,
    }));
  res.json({ backups });
});

app.post('/api/projects/backups', requireAuth, (req: AuthedRequest, res: Response) => {
  const rawWorkspace = req.body?.workspace;
  if (!rawWorkspace || typeof rawWorkspace !== 'object') {
    res.status(400).json({ error: 'Workspace snapshot object is required.' });
    return;
  }
  const safeWorkspace = sanitizeProjectExport(rawWorkspace);
  const workspaceJson = JSON.stringify(safeWorkspace);
  const sizeBytes = Buffer.byteLength(workspaceJson, 'utf8');
  if (sizeBytes > 3_500_000) {
    res.status(413).json({ error: 'Backup exceeds the 3.5 MB server backup limit. Use Download Project ZIP for large workspaces.' });
    return;
  }
  const nodes = (safeWorkspace as { nodes?: Record<string, { type?: string }> }).nodes || {};
  const fileCount = Object.values(nodes).filter((n) => n && n.type === 'file').length;
  const name = sanitizeBackupFilename(String(req.body?.name || 'NXT Code Backup'));

  const db = loadDb();
  const backup = {
    id: crypto.randomUUID(),
    userId: req.authUser!.id,
    name,
    createdAt: new Date().toISOString(),
    sizeBytes,
    fileCount,
    workspaceJson,
  };
  db.backups.unshift(backup);
  // Keep latest 10 backups per user
  const owned = db.backups.filter((b) => b.userId === req.authUser!.id);
  if (owned.length > 10) {
    const dropIds = new Set(owned.slice(10).map((b) => b.id));
    db.backups = db.backups.filter((b) => !dropIds.has(b.id));
  }
  saveDb(db);
  recordAudit(req.authUser!.id, 'backup.create', name, 'ok');

  res.status(201).json({
    backup: { id: backup.id, name: backup.name, createdAt: backup.createdAt, sizeBytes, fileCount },
  });
});

app.get('/api/projects/backups/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const backup = db.backups.find((b) => b.id === req.params.id);
  if (!backup || backup.userId !== req.authUser!.id) {
    recordAudit(req.authUser!.id, 'backup.restore', String(req.params.id), 'denied');
    res.status(404).json({ error: 'Backup not found or access denied.' });
    return;
  }
  recordAudit(req.authUser!.id, 'backup.restore', backup.name, 'ok');
  res.json({
    backup: {
      id: backup.id,
      name: backup.name,
      createdAt: backup.createdAt,
      fileCount: backup.fileCount,
      workspace: JSON.parse(backup.workspaceJson),
    },
  });
});

app.delete('/api/projects/backups/:id', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const backup = db.backups.find((b) => b.id === req.params.id);
  if (!backup || backup.userId !== req.authUser!.id) {
    res.status(404).json({ error: 'Backup not found or access denied.' });
    return;
  }
  db.backups = db.backups.filter((b) => b.id !== backup.id);
  saveDb(db);
  recordAudit(req.authUser!.id, 'backup.delete', backup.name, 'ok');
  res.json({ ok: true });
});

/* ---------- Audit Log (Owner-Scoped Metadata Only) ---------- */

app.get('/api/audit', requireAuth, (req: AuthedRequest, res: Response) => {
  const db = loadDb();
  const events = db.auditEvents
    .filter((e) => e.userId === req.authUser!.id)
    .slice(0, 50);
  res.json({ events });
});

/* ---------- Catch-all for Unknown API Routes ---------- */

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

/* ---------- Serve Vite in Dev / Built Assets in Production ---------- */

async function startServer() {
  if (!isProd) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { dotfiles: 'ignore', index: false }));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(503).send('Build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`NXT Code server listening on http://0.0.0.0:${PORT} (${isProd ? 'production' : 'development'})`);
    if (!hasConfiguredVaultMasterKey()) {
      console.log('Notice: VAULT_MASTER_KEY is unset; using an ephemeral in-memory key for this process.');
    }
  });
}

// Vercel imports the Express app as a serverless function; local Termux/dev
// continues to start the same app on 0.0.0.0:3000.
export default app;

if (process.env.VERCEL !== '1') {
  startServer().catch((err) => {
    console.error('Failed to start NXT Code server:', err);
    process.exit(1);
  });
}
