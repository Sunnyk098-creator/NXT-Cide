/* ==========================================================================
   NXT Code — Master Upgrade Client Module (V9)
   - Clean Activity Bar (Explorer, Search, Extensions, Settings)
   - Official .nxt Extension Library (Minecraft-style visual cards, sidebar Details,
     Import/Export .nxt, Sample Generator, Sandboxed Iframe Runtime, Permissions)
   - Enhanced Project Search & Replace + Categorized Searchable Settings
   - Buffer polyfill retained at module top so no "Buffer is not defined" errors occur
   ========================================================================== */

import { Buffer } from 'buffer';
import git from 'isomorphic-git';
import LightningFS from '@isomorphic-git/lightning-fs';
import {
  STORE_EXTENSIONS,
  STORE_AI_VAULT,
  EXT_CATEGORIES,
  PERMISSION_DESCRIPTIONS,
  idbGet,
  idbPut,
  idbDelete,
  idbGetAll,
  parseNxtPackage,
  buildNxtPackageBytes,
  dataUrlToUint8Array,
  getBuiltInCatalog,
  createExtensionRuntime,
} from './nxt-ext-engine.js';
import {
  applyStudioVisualSettings,
  loadCustomFontsFromDb,
  initCategorizedSettingsCenter,
  openAboutModal,
  initModernConsoleControls,
} from './nxt-features.js';

if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = Buffer;
if (typeof window !== 'undefined' && typeof window.Buffer === 'undefined') window.Buffer = Buffer;

(() => {
  'use strict';

  const NXT = window.NXT;
  if (!NXT || !NXT.state || !NXT.dom) {
    console.warn('NXT Upgrade: core window.NXT bridge not found.');
    return;
  }

  const LEGACY_STORAGE_AI_VAULT = 'nxtcode.v1.aiVault';
  const STORAGE_AI_CHATS = 'draftcode.v1.aiChats';
  const VAULT_DB_KEY = 'primary';
  const VAULT_DEVICE_KEY_ID = 'deviceKey';
  const VAULT_CHECK_TEXT = 'NXT_CODE_VAULT_VERIFIED_V1';
  const PBKDF2_ITERATIONS = 250000;
  const MAX_CHAT_HISTORY = 24;

  /* ---------- Safe Utilities ---------- */

  const esc = (v) => NXT.escapeHtml(String(v ?? ''));

  function formatSafeError(err, fallback = 'An unexpected error occurred.') {
    if (!err) return fallback;
    const raw = typeof err === 'string' ? err : (err.message || '');
    const cleaned = String(raw).trim();
    if (!cleaned || cleaned === 'undefined' || cleaned === 'null' || cleaned === '[object Object]') {
      return fallback;
    }
    return cleaned;
  }

  function safeJsonParse(raw, fallback) {
    try {
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch {
      return fallback;
    }
  }

  function loadLocal(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? safeJsonParse(raw, fallback) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveLocal(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  function stripSecretsFromObject(obj) {
    const forbidden = /^(api[-_]?key|apikey|token|sessionToken|secret|password|passphrase|authorization|encryptedKey)$/i;
    if (Array.isArray(obj)) return obj.map(stripSecretsFromObject);
    if (!obj || typeof obj !== 'object') return obj;
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (forbidden.test(k)) continue;
      out[k] = stripSecretsFromObject(v);
    }
    return out;
  }

  function copyText(text, label = 'Copied') {
    const value = String(text ?? '');
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(value).then(
        () => NXT.showToast(label, 'success', 1800),
        () => fallbackCopy(value, label)
      );
    } else {
      fallbackCopy(value, label);
    }
  }

  function fallbackCopy(text, label) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      NXT.showToast(label, 'success', 1800);
    } catch {
      NXT.showToast('Clipboard unavailable in this browser.', 'warning');
    }
    ta.remove();
  }

  function downloadBinaryFile(fileName, uint8Bytes, mime = 'application/octet-stream') {
    const blob = new Blob([uint8Bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function maskKey(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (s.length <= 6) return '••••••';
    return `••••••${s.slice(-4)}`;
  }

  function redactKey(text, key) {
    const msg = String(text || '');
    if (!key || key.length < 4) return msg;
    return msg.split(key).join('[REDACTED]');
  }

  function bytesToB64(bytes) {
    let bin = '';
    const arr = new Uint8Array(bytes);
    for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }

  function b64ToBytes(b64) {
    const bin = atob(String(b64 || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function validateHttpsUrl(urlStr) {
    let parsed;
    try {
      parsed = new URL(String(urlStr || '').trim());
    } catch {
      throw new Error('Enter a valid HTTPS endpoint URL.');
    }
    if (parsed.protocol !== 'https:') {
      throw new Error('Only HTTPS API endpoints are permitted for security.');
    }
    if (parsed.username || parsed.password) {
      throw new Error('Embedded credentials in endpoint URLs are not allowed.');
    }
    return parsed.toString().replace(/\/+$/, '');
  }

  function friendlyProviderError(status, message, providerName) {
    const lower = String(message || '').toLowerCase();
    if (status === 401 || status === 403 || lower.includes('invalid api key') || lower.includes('api_key_invalid')) {
      return `Invalid or unauthorized API key for ${providerName}. Check your key in AI Provider Settings.`;
    }
    if (status === 429 || lower.includes('quota') || lower.includes('rate limit')) {
      return `${providerName} rate limit or quota reached. Wait a moment or check your provider billing.`;
    }
    if (status === 404 || lower.includes('not found') || lower.includes('unsupported model')) {
      return `Model or endpoint not found on ${providerName}. Verify the model ID and custom endpoint.`;
    }
    if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('cors')) {
      return `Network or browser CORS error contacting ${providerName}. Verify your connection and endpoint CORS policy.`;
    }
    return message || `${providerName} returned HTTP ${status || 'error'}.`;
  }

  /* ==========================================================================
     1. Provider Catalog (Zero Account Login Required)
     ========================================================================== */

  const PROVIDER_CATALOG = [
    {
      id: 'gemini',
      name: 'Google Gemini',
      requiresBaseUrl: false,
      defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: '',
      models: [{ id: '', label: 'Fetch current models with your API key' }],
      notes: 'Loads model IDs currently exposed by the official Gemini API for your key.',
    },
    {
      id: 'anthropic',
      name: 'Anthropic Claude',
      requiresBaseUrl: false,
      defaultBaseUrl: 'https://api.anthropic.com/v1',
      defaultModel: '',
      models: [{ id: '', label: 'Fetch current models with your API key' }],
      notes: 'Loads model IDs currently exposed by the Anthropic Models API when browser access is allowed.',
    },
    {
      id: 'openai',
      name: 'OpenAI ChatGPT',
      requiresBaseUrl: false,
      defaultBaseUrl: 'https://api.openai.com/v1',
      defaultModel: '',
      models: [{ id: '', label: 'Fetch current models with your API key' }],
      notes: 'Loads available model IDs from the official OpenAI Models API.',
    },
    {
      id: 'openrouter',
      name: 'OpenRouter',
      requiresBaseUrl: false,
      defaultBaseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: '',
      models: [{ id: '', label: 'Fetch current models with your API key' }],
      notes: 'Loads the current OpenRouter model catalogue using your API key.',
    },
    {
      id: 'openai_compat',
      name: 'OpenAI-Compatible Endpoint',
      requiresBaseUrl: true,
      defaultBaseUrl: '',
      defaultModel: '',
      models: [{ id: '', label: 'Fetch models or enter a model ID manually' }],
      notes: 'Fetches /models when supported by the HTTPS endpoint; manual model IDs remain available.',
    },
    {
      id: 'custom',
      name: 'Custom HTTPS Provider',
      requiresBaseUrl: true,
      defaultBaseUrl: '',
      defaultModel: '',
      models: [{ id: '', label: 'Enter the model ID manually' }],
      notes: 'Uses your custom HTTPS endpoint and manually supplied model ID.',
    },
  ];

  /* ==========================================================================\n     2. Local Encrypted API Key Vault — Auto-Unlock Device Key in IndexedDB
        - Non-extractable AES-256-GCM CryptoKey stored in IndexedDB ('deviceKey')
        - Zero passphrase prompt & zero account login on this device
        - Unique random 12-byte IV per encrypted API key
        - Preserves legacy passphrase-encrypted vaults ('salt' + 'check') and
          offers one-click migration without losing saved keys
        - Never stores plaintext keys in localStorage, logs, URLs, or exports
     ========================================================================== */

  const vaultMem = {
    unlocked: false,
    mode: 'device', // 'device' | 'legacy-locked' | 'unavailable'
    derivedKey: null,
    deviceKey: null,
    decryptedKeys: {},
    testStatus: {},
    storageMode: 'indexeddb', // 'indexeddb' | 'localstorage-fallback' | 'memory-only'
    legacyPendingVault: null,
    cachedVault: {
      id: VAULT_DB_KEY,
      version: 2,
      scheme: 'device-aes-gcm',
      defaultProvider: '',
      providers: {},
    },
    ready: false,
    migratedFromLegacy: false,
  };

  function normalizeVaultObj(raw) {
    if (!raw || typeof raw !== 'object') {
      return {
        id: VAULT_DB_KEY,
        version: 2,
        scheme: 'device-aes-gcm',
        defaultProvider: '',
        providers: {},
      };
    }
    return {
      id: VAULT_DB_KEY,
      version: raw.version === 1 && raw.salt && raw.check ? 1 : 2,
      scheme: raw.scheme || (raw.salt && raw.check ? 'passphrase-pbkdf2' : 'device-aes-gcm'),
      salt: raw.salt || null,
      check: raw.check || null,
      defaultProvider: raw.defaultProvider || '',
      providers: (raw.providers && typeof raw.providers === 'object') ? raw.providers : {},
    };
  }

  async function ensureDeviceCryptoKey() {
    if (!globalThis.crypto || !globalThis.crypto.subtle) {
      throw new Error('Web Crypto API is unavailable in this browser context (requires HTTPS or localhost).');
    }
    const existing = await idbGet(STORE_AI_VAULT, VAULT_DEVICE_KEY_ID).catch(() => null);
    if (existing && existing.key && existing.key.type === 'secret') {
      vaultMem.storageMode = 'indexeddb';
      return existing.key;
    }
    const generated = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false, // non-extractable device key
      ['encrypt', 'decrypt']
    );
    const saved = await idbPut(STORE_AI_VAULT, {
      id: VAULT_DEVICE_KEY_ID,
      key: generated,
      createdAt: new Date().toISOString(),
    }).catch(() => false);
    vaultMem.storageMode = saved ? 'indexeddb' : 'memory-only';
    return generated;
  }

  async function initVaultStore() {
    try {
      const fromIdb = await idbGet(STORE_AI_VAULT, VAULT_DB_KEY);
      const legacyRaw = !fromIdb ? loadLocal(LEGACY_STORAGE_AI_VAULT, null) : null;
      const loaded = normalizeVaultObj(fromIdb || legacyRaw);

      if (legacyRaw && !fromIdb && loaded.version === 1 && loaded.salt && loaded.check) {
        const migrated = await idbPut(STORE_AI_VAULT, loaded).catch(() => false);
        if (migrated) vaultMem.migratedFromLegacy = true;
      }

      if (loaded.version === 1 && loaded.salt && loaded.check) {
        // Legacy passphrase-encrypted vault detected: preserve it safely without overwriting!
        vaultMem.legacyPendingVault = loaded;
        vaultMem.cachedVault = {
          id: VAULT_DB_KEY,
          version: 2,
          scheme: 'device-aes-gcm',
          defaultProvider: loaded.defaultProvider || '',
          providers: {},
        };
        vaultMem.mode = 'legacy-locked';
        // Also prepare device key so the user can either unlock & migrate legacy OR save new keys immediately
        try {
          vaultMem.deviceKey = await ensureDeviceCryptoKey();
          vaultMem.derivedKey = vaultMem.deviceKey;
          vaultMem.unlocked = true;
        } catch {
          vaultMem.unlocked = false;
        }
      } else {
        // Auto-unlock non-extractable AES-256-GCM device key in IndexedDB
        const key = await ensureDeviceCryptoKey();
        vaultMem.deviceKey = key;
        vaultMem.derivedKey = key;
        vaultMem.cachedVault = loaded;
        const decrypted = {};
        for (const [pid, meta] of Object.entries(loaded.providers || {})) {
          if (meta && meta.encryptedKey) {
            try {
              decrypted[pid] = await decryptWithKey(key, meta.encryptedKey);
            } catch {
              // Skip unreadable entry without affecting other saved keys
            }
          }
        }
        vaultMem.decryptedKeys = decrypted;
        vaultMem.unlocked = true;
        vaultMem.mode = 'device';
      }
    } catch {
      vaultMem.unlocked = false;
      vaultMem.mode = 'unavailable';
      vaultMem.storageMode = 'memory-only';
    }
    vaultMem.ready = true;
    updateAiHeaderStatus();
    populateAiProviderSelectors();
  }

  async function persistVault(vaultObj) {
    const clean = normalizeVaultObj(vaultObj);
    vaultMem.cachedVault = clean;
    try {
      const ok = await idbPut(STORE_AI_VAULT, clean);
      if (ok) {
        vaultMem.storageMode = 'indexeddb';
        return;
      }
    } catch {
      // Fallback below (ciphertext only, never plaintext)
    }
    vaultMem.storageMode = 'localstorage-fallback';
    saveLocal(LEGACY_STORAGE_AI_VAULT, clean);
  }

  function hasVaultInitialized() {
    if (vaultMem.unlocked && vaultMem.derivedKey) return true;
    const v = vaultMem.cachedVault;
    return Boolean(v && v.salt && v.check && v.check.iv && v.check.ciphertext);
  }

  async function deriveAesKey(passphrase, saltBytes) {
    if (!globalThis.crypto || !globalThis.crypto.subtle) {
      throw new Error('Web Crypto API is unavailable in this browser context (requires HTTPS or localhost).');
    }
    const baseKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(String(passphrase)),
      'PBKDF2',
      false,
      ['deriveKey']
    );
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  async function encryptWithKey(aesKey, plaintext) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      new TextEncoder().encode(String(plaintext))
    );
    return { iv: bytesToB64(iv), ciphertext: bytesToB64(ct) };
  }

  async function decryptWithKey(aesKey, payload) {
    if (!payload || !payload.iv || !payload.ciphertext) {
      throw new Error('Corrupted encrypted vault entry.');
    }
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(payload.iv) },
      aesKey,
      b64ToBytes(payload.ciphertext)
    );
    return new TextDecoder().decode(pt);
  }

  async function createVault(passphrase) {
    if (!passphrase || passphrase.length < 6) {
      throw new Error('Vault passphrase must be at least 6 characters.');
    }
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const aesKey = await deriveAesKey(passphrase, salt);
    const check = await encryptWithKey(aesKey, VAULT_CHECK_TEXT);
    const vault = {
      id: VAULT_DB_KEY,
      version: 1,
      salt: bytesToB64(salt),
      check,
      defaultProvider: vaultMem.cachedVault.defaultProvider || '',
      providers: vaultMem.cachedVault.providers || {},
    };
    await persistVault(vault);
    vaultMem.unlocked = true;
    vaultMem.derivedKey = aesKey;
    vaultMem.decryptedKeys = {};
    updateAiHeaderStatus();
  }

  async function unlockAndMigrateLegacyVault(passphrase) {
    const legacy = vaultMem.legacyPendingVault;
    if (!legacy || !legacy.salt || !legacy.check) {
      throw new Error('No legacy passphrase vault found.');
    }
    const oldKey = await deriveAesKey(passphrase, b64ToBytes(legacy.salt));
    let checkText = '';
    try {
      checkText = await decryptWithKey(oldKey, legacy.check);
    } catch {
      throw new Error('Incorrect legacy passphrase.');
    }
    if (checkText !== VAULT_CHECK_TEXT) throw new Error('Incorrect legacy passphrase.');

    const deviceKey = vaultMem.deviceKey || await ensureDeviceCryptoKey();
    const migratedProviders = { ...(vaultMem.cachedVault.providers || {}) };
    const decrypted = { ...vaultMem.decryptedKeys };
    let count = 0;

    for (const [pid, meta] of Object.entries(legacy.providers || {})) {
      if (meta && meta.encryptedKey) {
        try {
          const plain = await decryptWithKey(oldKey, meta.encryptedKey);
          decrypted[pid] = plain;
          migratedProviders[pid] = {
            ...meta,
            encryptedKey: await encryptWithKey(deviceKey, plain),
            keyMask: maskKey(plain),
            updatedAt: new Date().toISOString(),
          };
          count += 1;
        } catch {
          // Leave corrupted legacy entry skipped
        }
      }
    }

    const nextVault = {
      id: VAULT_DB_KEY,
      version: 2,
      scheme: 'device-aes-gcm',
      defaultProvider: vaultMem.cachedVault.defaultProvider || legacy.defaultProvider || '',
      providers: migratedProviders,
    };
    await persistVault(nextVault);
    vaultMem.legacyPendingVault = null;
    vaultMem.deviceKey = deviceKey;
    vaultMem.derivedKey = deviceKey;
    vaultMem.decryptedKeys = decrypted;
    vaultMem.unlocked = true;
    vaultMem.mode = 'device';
    vaultMem.migratedFromLegacy = true;
    updateAiHeaderStatus();
    populateAiProviderSelectors();
    return count;
  }

  async function unlockVault(passphrase) {
    if (vaultMem.legacyPendingVault) {
      return unlockAndMigrateLegacyVault(passphrase);
    }
    const vault = vaultMem.cachedVault;
    if (!vault.salt || !vault.check) {
      const key = await ensureDeviceCryptoKey();
      vaultMem.deviceKey = key;
      vaultMem.derivedKey = key;
      vaultMem.unlocked = true;
      vaultMem.mode = 'device';
      updateAiHeaderStatus();
      populateAiProviderSelectors();
      return;
    }
    const aesKey = await deriveAesKey(passphrase, b64ToBytes(vault.salt));
    let checkText = '';
    try {
      checkText = await decryptWithKey(aesKey, vault.check);
    } catch {
      throw new Error('Incorrect passphrase or corrupted vault data.');
    }
    if (checkText !== VAULT_CHECK_TEXT) throw new Error('Incorrect vault passphrase.');
    const decrypted = {};
    for (const [pid, meta] of Object.entries(vault.providers || {})) {
      if (meta && meta.encryptedKey) {
        try {
          decrypted[pid] = await decryptWithKey(aesKey, meta.encryptedKey);
        } catch {
          // Leave corrupted entry unreadable without breaking other keys
        }
      }
    }
    vaultMem.unlocked = true;
    vaultMem.derivedKey = aesKey;
    vaultMem.decryptedKeys = decrypted;
    updateAiHeaderStatus();
    populateAiProviderSelectors();
  }

  function lockVault() {
    vaultMem.unlocked = false;
    vaultMem.derivedKey = null;
    vaultMem.decryptedKeys = {};
    updateAiHeaderStatus();
    populateAiProviderSelectors();
  }

  async function changeVaultPassphrase(newPassphrase) {
    if (!vaultMem.unlocked || !vaultMem.derivedKey) {
      throw new Error('Unlock your vault first before changing the passphrase.');
    }
    if (!newPassphrase || newPassphrase.length < 6) {
      throw new Error('New passphrase must be at least 6 characters.');
    }
    const vault = structuredClone(vaultMem.cachedVault);
    const newSalt = crypto.getRandomValues(new Uint8Array(16));
    const newKey = await deriveAesKey(newPassphrase, newSalt);
    const newCheck = await encryptWithKey(newKey, VAULT_CHECK_TEXT);
    for (const [pid, meta] of Object.entries(vault.providers || {})) {
      const plain = vaultMem.decryptedKeys[pid];
      if (plain) {
        meta.encryptedKey = await encryptWithKey(newKey, plain);
        meta.keyMask = maskKey(plain);
      }
    }
    vault.salt = bytesToB64(newSalt);
    vault.check = newCheck;
    await persistVault(vault);
    vaultMem.derivedKey = newKey;
  }

  async function saveProviderToVault({ providerId, apiKey, model, customModel, baseUrl, setDefault }) {
    if (!globalThis.crypto?.subtle || !globalThis.isSecureContext) {
      throw new Error('Secure credential storage requires HTTPS or localhost with Web Crypto enabled.');
    }
    if (!vaultMem.unlocked || !vaultMem.derivedKey) {
      const key = await ensureDeviceCryptoKey();
      vaultMem.deviceKey = key;
      vaultMem.derivedKey = key;
      vaultMem.unlocked = true;
      vaultMem.mode = 'device';
    }
    const meta = PROVIDER_CATALOG.find((p) => p.id === providerId);
    if (!meta) throw new Error('Unknown AI provider.');
    const vault = structuredClone(vaultMem.cachedVault);
    const existing = vault.providers[providerId] || {};

    let cleanBaseUrl = String(baseUrl ?? existing.baseUrl ?? meta.defaultBaseUrl).trim();
    if (meta.requiresBaseUrl || (cleanBaseUrl && cleanBaseUrl !== meta.defaultBaseUrl)) {
      cleanBaseUrl = validateHttpsUrl(cleanBaseUrl);
    }

    let encryptedKey = existing.encryptedKey || null;
    let keyMask = existing.keyMask || '';
    const trimmedKey = String(apiKey || '').trim();
    if (trimmedKey) {
      encryptedKey = await encryptWithKey(vaultMem.derivedKey, trimmedKey);
      keyMask = maskKey(trimmedKey);
      vaultMem.decryptedKeys[providerId] = trimmedKey;
    }

    vault.providers[providerId] = {
      model: String(model || existing.model || meta.defaultModel).trim(),
      customModel: String(customModel ?? existing.customModel ?? '').trim(),
      baseUrl: cleanBaseUrl,
      encryptedKey,
      keyMask,
      updatedAt: new Date().toISOString(),
    };
    if (setDefault) vault.defaultProvider = providerId;
    await persistVault(vault);
    if (vaultMem.storageMode !== 'indexeddb') {
      throw new Error('IndexedDB secure storage is unavailable. The key was not confirmed as persistently saved; use a supported browser in HTTPS or localhost.');
    }
    populateAiProviderSelectors();
    updateAiHeaderStatus();
  }

  async function removeProviderFromVault(providerId) {
    const vault = structuredClone(vaultMem.cachedVault);
    delete vault.providers[providerId];
    if (vault.defaultProvider === providerId) vault.defaultProvider = '';
    await persistVault(vault);
    delete vaultMem.decryptedKeys[providerId];
    delete vaultMem.testStatus[providerId];
    populateAiProviderSelectors();
    updateAiHeaderStatus();
  }

  async function deleteAllProviderKeys() {
    const vault = structuredClone(vaultMem.cachedVault);
    vault.providers = {};
    vault.defaultProvider = '';
    await persistVault(vault);
    vaultMem.decryptedKeys = {};
    vaultMem.testStatus = {};
    populateAiProviderSelectors();
    updateAiHeaderStatus();
  }

  function getEffectiveProviderInfo(providerId) {
    const meta = PROVIDER_CATALOG.find((p) => p.id === providerId);
    if (!meta) return null;
    const vault = vaultMem.cachedVault;
    const saved = (vault.providers && vault.providers[providerId]) || {};
    const activeModel = saved.customModel || saved.model || meta.defaultModel;
    return {
      ...meta,
      savedModel: saved.model || meta.defaultModel,
      customModel: saved.customModel || '',
      activeModel,
      baseUrl: saved.baseUrl || meta.defaultBaseUrl,
      hasSavedKey: Boolean(saved.encryptedKey),
      keyMask: saved.keyMask || '',
      isDefault: vault.defaultProvider === providerId,
      unlockedKey: vaultMem.decryptedKeys[providerId] || '',
      testStatus: vaultMem.testStatus[providerId] || null,
    };
  }

  /* ==========================================================================
     3. Direct Browser AI Adapters (Streaming SSE + Non-Streaming Fallback)
     ========================================================================== */

  async function consumeSseStream(response, extractDelta, onChunk) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let full = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          const delta = extractDelta(json);
          if (delta) {
            full += delta;
            if (onChunk) onChunk(full);
          }
        } catch {
          // Skip partial/keepalive JSON frames
        }
      }
    }
    return full;
  }

  async function callProviderChat({ providerId, model, messages, systemInstruction, signal, stream = false, onChunk }) {
    const info = getEffectiveProviderInfo(providerId);
    if (!info) throw new Error('Select a valid AI provider.');
    const apiKey = info.unlockedKey;
    if (!apiKey) {
      throw new Error(
        vaultMem.unlocked
          ? `No API key saved for ${info.name}. Open AI Provider Settings to add one.`
          : 'Encrypted device vault is unavailable in this browser context.'
      );
    }
    const targetModel = String(model || info.activeModel).trim();
    const base = info.baseUrl.replace(/\/+$/, '');

    try {
      // 1) Google Gemini
      if (providerId === 'gemini') {
        const useStream = Boolean(stream && onChunk);
        const action = useStream ? 'streamGenerateContent?alt=sse' : 'generateContent';
        const url = `${base}/models/${encodeURIComponent(targetModel)}:${action}`;
        const contents = messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.content || '') }],
        }));
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            systemInstruction: systemInstruction ? { parts: [{ text: systemInstruction }] } : undefined,
            contents,
            generationConfig: { temperature: 0.3 },
          }),
          signal,
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(friendlyProviderError(res.status, data.error?.message, info.name));
        }
        if (useStream && res.body && (res.headers.get('content-type') || '').includes('event-stream')) {
          const streamed = await consumeSseStream(
            res,
            (j) => (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join(''),
            onChunk
          );
          if (streamed) return streamed;
        }
        const data = await res.json().catch(() => ({}));
        return (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('') || 'No text returned by Gemini.';
      }

      // 2) Anthropic Claude
      if (providerId === 'anthropic') {
        const useStream = Boolean(stream && onChunk);
        const res = await fetch(`${base}/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
            'anthropic-dangerous-direct-browser-access': 'true',
          },
          body: JSON.stringify({
            model: targetModel,
            max_tokens: 2048,
            stream: useStream,
            system: systemInstruction || undefined,
            messages: messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') })),
          }),
          signal,
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(friendlyProviderError(res.status, data.error?.message, info.name));
        }
        if (useStream && res.body && (res.headers.get('content-type') || '').includes('event-stream')) {
          const streamed = await consumeSseStream(
            res,
            (j) => (j.type === 'content_block_delta' && j.delta?.text) ? j.delta.text : '',
            onChunk
          );
          if (streamed) return streamed;
        }
        const data = await res.json().catch(() => ({}));
        return (data.content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('') || 'No text returned by Claude.';
      }

      // 3) OpenAI / OpenRouter / OpenAI-Compatible / Custom HTTPS
      const endpoint = providerId === 'custom'
        ? validateHttpsUrl(base)
        : `${validateHttpsUrl(base)}/chat/completions`;
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };
      if (providerId === 'openrouter') headers['X-Title'] = 'NXT Code Editor';
      const chatMessages = [];
      if (systemInstruction) chatMessages.push({ role: 'system', content: systemInstruction });
      messages.forEach((m) => chatMessages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') }));

      const useStream = Boolean(stream && onChunk && providerId !== 'custom');
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: targetModel, messages: chatMessages, temperature: 0.3, stream: useStream }),
        signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(friendlyProviderError(res.status, data.error?.message || data.message, info.name));
      }
      if (useStream && res.body && (res.headers.get('content-type') || '').includes('event-stream')) {
        const streamed = await consumeSseStream(
          res,
          (j) => j.choices?.[0]?.delta?.content || '',
          onChunk
        );
        if (streamed) return streamed;
      }
      const data = await res.json().catch(() => ({}));
      return String(data.choices?.[0]?.message?.content || data.output_text || data.reply || data.text || 'No text returned by provider.');
    } catch (err) {
      if (err && err.name === 'AbortError') throw err;
      throw new Error(redactKey(friendlyProviderError(0, err?.message, info.name), apiKey));
    }
  }

  /* ==========================================================================
     4. Local AI Provider Settings & IndexedDB Vault Modal (No Login!)
     ========================================================================== */

  let activeModalProviderId = '';

  function openProviderSettingsModal(preferredPid) {
    if (preferredPid && PROVIDER_CATALOG.some((p) => p.id === preferredPid)) {
      activeModalProviderId = preferredPid;
    } else if (!activeModalProviderId || !PROVIDER_CATALOG.some((p) => p.id === activeModalProviderId)) {
      activeModalProviderId = aiDom?.providerSelect?.value || vaultMem.cachedVault.defaultProvider || 'gemini';
    }

    const renderBody = () => {
      if (!vaultMem.unlocked && !vaultMem.deviceKey) {
        return `
          <div class="nxt-vault-setup">
            <p class="nxt-muted-note nxt-warn-text">
              Secure key storage is unavailable on this page. On this phone, open <strong>http://localhost:${esc(location.port || '3000')}</strong> (not the phone's 192.168… network address). For another device, deploy NXT Code over HTTPS. API keys are not saved in an insecure browser context.
              <div style="margin-top:12px"><a class="action-btn action-btn-primary" href="http://localhost:${esc(location.port || '3000')}">Open secure local address</a></div>
            </p>
          </div>`;
      }

      const legacyBanner = vaultMem.legacyPendingVault ? `
        <div class="nxt-vault-legacy-banner">
          <p class="nxt-muted-note">
            An earlier passphrase-protected vault was found on this device. Unlock it once to automatically re-encrypt and migrate those keys into the auto-unlocking device vault.
          </p>
          <div class="nxt-vault-legacy-row">
            <input id="nxt-vault-unlock-pass" type="password" class="modal-input" autocomplete="current-password" placeholder="Legacy vault passphrase" />
            <button type="button" id="nxt-vault-unlock-btn" class="action-btn action-btn-primary">Migrate Legacy Keys</button>
            <button type="button" id="nxt-vault-reset-btn" class="action-btn action-btn-danger">Discard Legacy</button>
          </div>
        </div>` : '';

      const tabsHtml = PROVIDER_CATALOG.map((meta) => {
        const info = getEffectiveProviderInfo(meta.id);
        const active = meta.id === activeModalProviderId;
        const badge = info.testStatus?.ok ? '✓' : info.hasSavedKey ? '•' : '';
        return `<button type="button" class="nxt-tab-btn ${active ? 'is-active' : ''}" data-p-tab="${esc(meta.id)}">${esc(meta.name)}${badge ? ` <span>${badge}</span>` : ''}</button>`;
      }).join('');

      const meta = PROVIDER_CATALOG.find((p) => p.id === activeModalProviderId) || PROVIDER_CATALOG[0];
      const info = getEffectiveProviderInfo(meta.id);
      const statusText = info.testStatus
        ? (info.testStatus.ok ? `Connected · ${esc(info.testStatus.detail)}` : `Failed · ${esc(info.testStatus.detail)}`)
        : info.hasSavedKey
          ? `Key saved · connection not verified (${esc(info.keyMask)})`
          : 'No API key saved yet';
      const statusCls = info.testStatus ? (info.testStatus.ok ? 'is-ok' : 'is-err') : '';

      const savedSummaryRows = PROVIDER_CATALOG
        .map((m) => ({ m, info: getEffectiveProviderInfo(m.id) }))
        .filter((x) => x.info.hasSavedKey)
        .map(({ m, info: pInfo }) => `
          <div class="nxt-vault-saved-row">
            <span><strong>${esc(m.name)}</strong>${pInfo.isDefault ? ' · Default' : ''}</span>
            <span class="nxt-ext-meta">${esc(pInfo.keyMask)} · ${esc(pInfo.activeModel)}</span>
          </div>`)
        .join('');

      return `
        <div class="nxt-vault-bar">
          <span class="nxt-ext-meta">Encrypted locally · ${vaultMem.storageMode === 'indexeddb' ? 'IndexedDB' : 'fallback'} · AES-256-GCM (auto-unlock)</span>
          <button type="button" id="nxt-vault-delall-btn" class="action-btn action-btn-danger">Delete All Keys</button>
        </div>
        ${legacyBanner}
        <div class="nxt-tabs nxt-provider-tabs" role="tablist" aria-label="AI Providers">${tabsHtml}</div>
        <div id="nxt-vault-err" class="nxt-inline-err" hidden></div>
        <div id="nxt-vault-ok" class="nxt-inline-ok" hidden></div>
        <section class="nxt-provider-card" data-pid="${esc(meta.id)}">
          <div class="nxt-provider-head">
            <div>
              <div class="nxt-provider-name">${esc(meta.name)}${info.isDefault ? ' · Default' : ''}</div>
              <div class="nxt-ext-meta ${statusCls}">${statusText}</div>
            </div>
            <button type="button" class="action-btn" data-p-default="${esc(meta.id)}">${info.isDefault ? 'Default Provider' : 'Set Default'}</button>
          </div>
          <div class="nxt-provider-grid">
            <label class="modal-label" for="nxt-active-api-key">Step 1 · API Key</label>
            <div class="nxt-key-row">
              <input id="nxt-active-api-key" type="password" class="modal-input" data-p-key="${esc(meta.id)}" placeholder="${info.hasSavedKey ? `Saved (${esc(info.keyMask)}) — leave blank to keep` : `Paste your ${esc(meta.name)} API key`}" autocomplete="off" />
              <button type="button" class="action-btn" data-p-toggle-vis="${esc(meta.id)}">Show</button>
            </div>
            <div class="nxt-two-col">
              <div>
                <label class="modal-label" for="nxt-active-model-sel">Step 2 · Model</label>
                <div class="nxt-model-picker-row">
                  <select id="nxt-active-model-sel" class="setting-select nxt-full-select" data-p-model="${esc(meta.id)}">
                    ${meta.models.map((m) => `<option value="${esc(m.id)}" ${m.id === info.savedModel ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}
                  </select>
                  <button type="button" class="action-btn nxt-fetch-models-btn" data-p-fetchmodels="${esc(meta.id)}" title="Fetch current models from provider">↻ Fetch</button>
                </div>
              </div>
              <div>
                <label class="modal-label" for="nxt-active-cmodel">Custom Model ID (Optional)</label>
                <input id="nxt-active-cmodel" type="text" class="modal-input" data-p-cmodel="${esc(meta.id)}" value="${esc(info.customModel)}" placeholder="e.g. model-id" />
              </div>
            </div>
            ${meta.requiresBaseUrl ? `
              <label class="modal-label" for="nxt-active-base-url">HTTPS Endpoint URL</label>
              <input id="nxt-active-base-url" type="url" class="modal-input" data-p-url="${esc(meta.id)}" value="${esc(info.baseUrl)}" placeholder="https://api.example.com/v1" />
            ` : ''}
          </div>
          <div class="nxt-ext-actions">
            <button type="button" class="action-btn action-btn-primary" data-p-save="${esc(meta.id)}">Save Connection</button>
            <button type="button" class="action-btn" data-p-test="${esc(meta.id)}">Test Connection</button>
            ${info.hasSavedKey ? `<button type="button" class="action-btn action-btn-danger" data-p-remove="${esc(meta.id)}">Delete Key</button>` : ''}
          </div>
          <p class="nxt-muted-note">${esc(meta.notes)}</p>
        </section>
        ${savedSummaryRows ? `
          <div class="nxt-vault-saved-box">
            <div class="nxt-detail-heading">Configured Providers on This Device</div>
            ${savedSummaryRows}
          </div>` : ''}
        <div class="nxt-vault-foot">
          <p class="nxt-muted-note">
            Keys are encrypted with a non-extractable device key in IndexedDB and never sent to any NXT Code server, log, URL, export, or extension. Browser-side storage cannot protect against malicious same-origin scripts or an unlocked compromised device profile.
          </p>
          <button type="button" id="nxt-vault-done-btn" class="action-btn">Done</button>
        </div>`;
    };

    const bindModal = () => {
      const errEl = document.getElementById('nxt-vault-err');
      const okEl = document.getElementById('nxt-vault-ok');
      const showErr = (msg) => {
        if (okEl) okEl.hidden = true;
        if (!errEl) return;
        const safe = formatSafeError(msg, 'Unable to save provider settings.');
        errEl.textContent = safe;
        errEl.hidden = !safe;
      };
      const showOk = (msg) => {
        if (errEl) errEl.hidden = true;
        if (!okEl) return;
        okEl.textContent = msg;
        okEl.hidden = !msg;
      };

      document.getElementById('nxt-vault-done-btn')?.addEventListener('click', () => NXT.closeModal());

      document.querySelectorAll('[data-p-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeModalProviderId = btn.getAttribute('data-p-tab') || 'gemini';
          openProviderSettingsModal(activeModalProviderId);
        });
      });

      document.getElementById('nxt-vault-unlock-btn')?.addEventListener('click', async () => {
        const p = document.getElementById('nxt-vault-unlock-pass')?.value || '';
        try {
          const count = await unlockAndMigrateLegacyVault(p);
          NXT.showToast(`Migrated ${count} key${count === 1 ? '' : 's'} into device vault.`, 'success', 2400);
          openProviderSettingsModal(activeModalProviderId);
        } catch (e) { showErr(e); }
      });

      document.getElementById('nxt-vault-reset-btn')?.addEventListener('click', async () => {
        if (!window.confirm('Discard legacy passphrase vault? Those old encrypted keys will be deleted.')) return;
        await idbDelete(STORE_AI_VAULT, VAULT_DB_KEY).catch(() => {});
        localStorage.removeItem(LEGACY_STORAGE_AI_VAULT);
        vaultMem.legacyPendingVault = null;
        vaultMem.mode = 'device';
        openProviderSettingsModal(activeModalProviderId);
      });

      document.getElementById('nxt-vault-delall-btn')?.addEventListener('click', async () => {
        if (!window.confirm('Delete all saved provider API keys?')) return;
        await deleteAllProviderKeys();
        NXT.showToast('All API keys deleted.', 'info', 1800);
        openProviderSettingsModal(activeModalProviderId);
      });

      document.querySelectorAll('[data-p-toggle-vis]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.getAttribute('data-p-toggle-vis');
          const input = document.querySelector(`[data-p-key="${pid}"]`);
          if (!input) return;
          const show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          btn.textContent = show ? 'Hide' : 'Show';
        });
      });

      const readForm = (pid) => ({
        providerId: pid,
        apiKey: document.querySelector(`[data-p-key="${pid}"]`)?.value || '',
        model: document.querySelector(`[data-p-model="${pid}"]`)?.value || '',
        customModel: document.querySelector(`[data-p-cmodel="${pid}"]`)?.value || '',
        baseUrl: document.querySelector(`[data-p-url="${pid}"]`)?.value ?? undefined,
      });

      const modelFetchBusy = new Set();
      const fetchAndPopulateModels = async (pid, quiet = false) => {
        if (modelFetchBusy.has(pid)) return;
        const metaForModels = PROVIDER_CATALOG.find((p) => p.id === pid);
        const form = readForm(pid);
        const apiKey = String(form.apiKey || vaultMem.decryptedKeys[pid] || '').trim();
        if (!metaForModels) return;
        if (!apiKey) {
          if (!quiet) showErr('Enter or save this provider API key first, then tap Fetch.');
          return;
        }
        const fetchBtn = document.querySelector(`[data-p-fetchmodels="${pid}"]`);
        const select = document.querySelector(`[data-p-model="${pid}"]`);
        const oldLabel = fetchBtn?.textContent || '↻ Fetch';
        modelFetchBusy.add(pid);
        if (fetchBtn) { fetchBtn.disabled = true; fetchBtn.textContent = 'Loading…'; }
        try {
          const base = String(form.baseUrl || getEffectiveProviderInfo(pid)?.baseUrl || metaForModels.defaultBaseUrl || '').replace(/\/+$/, '');
          let endpoint = '';
          const headers = {};
          if (pid === 'gemini') {
            endpoint = `${base}/models`;
            headers['x-goog-api-key'] = apiKey;
          } else if (pid === 'anthropic') {
            endpoint = `${base}/models?limit=1000`;
            headers['x-api-key'] = apiKey;
            headers['anthropic-version'] = '2023-06-01';
            headers['anthropic-dangerous-direct-browser-access'] = 'true';
          } else {
            const normalizedBase = base.replace(/\/chat\/completions$/i, '');
            endpoint = `${normalizedBase}/models`;
            headers.Authorization = `Bearer ${apiKey}`;
          }
          const controller = new AbortController();
          const timer = window.setTimeout(() => controller.abort(), 18000);
          let response;
          try { response = await fetch(endpoint, { method: 'GET', headers, signal: controller.signal }); }
          finally { window.clearTimeout(timer); }
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) {
            const message = payload?.error?.message || payload?.message || `Provider returned HTTP ${response.status}.`;
            throw new Error(String(message).slice(0, 240));
          }
          let rawModels = Array.isArray(payload.models) ? payload.models : Array.isArray(payload.data) ? payload.data : [];
          let models = rawModels.map((item) => {
            const rawId = String(item?.name || item?.id || '').trim();
            const id = pid === 'gemini' ? rawId.replace(/^models\//, '') : rawId;
            const label = String(item?.displayName || item?.name || item?.id || id).replace(/^models\//, '');
            return { id, label: label || id, supported: item?.supportedGenerationMethods };
          }).filter((item) => item.id && (pid !== 'gemini' || !Array.isArray(item.supported) || item.supported.includes('generateContent')));
          const unique = Array.from(new Map(models.map((item) => [item.id, item])).values())
            .sort((a, b) => a.label.localeCompare(b.label));
          if (!unique.length) throw new Error('No usable models were returned. You can enter the exact model ID manually.');
          metaForModels.models = unique.map(({ id, label }) => ({ id, label }));
          if (select) {
            const previous = select.value;
            select.innerHTML = unique.map((item) => `<option value="${esc(item.id)}">${esc(item.label)}</option>`).join('');
            select.value = unique.some((item) => item.id === previous) ? previous : unique[0].id;
          }
          populateAiModelSelector();
          if (!quiet) showOk(`Loaded ${unique.length} current model${unique.length === 1 ? '' : 's'} from ${metaForModels.name}.`);
        } catch (error) {
          if (!quiet) showErr(error instanceof Error ? error.message : 'Could not fetch provider models. Enter a model ID manually.');
        } finally {
          modelFetchBusy.delete(pid);
          if (fetchBtn) { fetchBtn.disabled = false; fetchBtn.textContent = oldLabel; }
        }
      };

      document.querySelectorAll('[data-p-fetchmodels]').forEach((btn) => {
        btn.addEventListener('click', () => fetchAndPopulateModels(btn.getAttribute('data-p-fetchmodels')));
      });
      const apiKeyInput = document.querySelector(`[data-p-key="${meta.id}"]`);
      apiKeyInput?.addEventListener('blur', () => {
        if (apiKeyInput.value.trim()) fetchAndPopulateModels(meta.id, true);
      });
      if (vaultMem.decryptedKeys[meta.id]) {
        fetchAndPopulateModels(meta.id, true);
      }

      const validateForm = (pid, form, requireKey) => {
        const meta = PROVIDER_CATALOG.find((p) => p.id === pid);
        if (!meta) return 'Please select a valid AI provider.';
        const trimmedKey = form.apiKey.trim();
        const existing = getEffectiveProviderInfo(pid);
        if (requireKey && !trimmedKey && !existing?.hasSavedKey) {
          return `Enter an API key for ${meta.name} before saving.`;
        }
        if (trimmedKey && trimmedKey.length < 8) {
          return 'API key looks too short. Paste the full key from your provider dashboard.';
        }
        if (meta.requiresBaseUrl) {
          const rawUrl = String(form.baseUrl || '').trim();
          if (!rawUrl) return `Enter an HTTPS endpoint URL for ${meta.name}.`;
          try {
            const parsed = new URL(rawUrl);
            if (parsed.protocol !== 'https:') return 'Endpoint URL must start with https://.';
          } catch {
            return 'Enter a valid HTTPS endpoint URL (for example: https://api.example.com/v1).';
          }
        }
        if (!form.model && !form.customModel.trim()) {
          return 'Select a model or enter a custom model ID.';
        }
        return '';
      };

      document.querySelectorAll('[data-p-save]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.getAttribute('data-p-save');
          const form = readForm(pid);
          const validationMsg = validateForm(pid, form, true);
          if (validationMsg) { showErr(validationMsg); return; }
          const originalLabel = btn.textContent;
          btn.disabled = true;
          btn.setAttribute('aria-busy', 'true');
          btn.textContent = 'Saving & testing…';
          vaultMem.testStatus[pid] = { ok: false, detail: 'Connecting…', at: new Date().toISOString(), pending: true };
          const liveStatus = document.querySelector('.nxt-provider-head .nxt-ext-meta');
          if (liveStatus) { liveStatus.textContent = 'Connecting…'; liveStatus.className = 'nxt-ext-meta'; }
          try {
            if (!globalThis.crypto?.subtle) throw new Error('Secure credential storage requires HTTPS or localhost with Web Crypto support.');
            await saveProviderToVault({ ...form, setDefault: true });
            if (aiDom.providerSelect) aiDom.providerSelect.value = pid;
            populateAiModelSelector();
            const selectedModel = String(form.customModel || form.model || '').trim();
            if (!selectedModel) throw new Error('Select an available model or enter its exact model ID before connecting.');
            const reply = await callProviderChat({
              providerId: pid,
              model: selectedModel,
              messages: [{ role: 'user', content: 'Reply with exactly OK.' }],
              systemInstruction: 'Respond with exactly OK.',
              stream: false,
            });
            vaultMem.testStatus[pid] = { ok: true, detail: `${selectedModel} verified`, at: new Date().toISOString() };
            updateAiHeaderStatus();
            populateAiProviderSelectors();
            renderMessages();
            const liveStatus = document.querySelector('.nxt-provider-head .nxt-ext-meta');
            if (liveStatus) { liveStatus.textContent = `Connected · ${selectedModel} verified`; liveStatus.className = 'nxt-ext-meta is-ok'; }
            showOk(`${PROVIDER_CATALOG.find((p) => p.id === pid)?.name || pid} connected and encrypted credentials saved.`);
            NXT.showToast('Connection verified. Encrypted credentials saved.', 'success', 2400);
          } catch (e) {
            const safe = formatSafeError(e, 'Connection failed.');
            vaultMem.testStatus[pid] = { ok: false, detail: safe.slice(0, 100), at: new Date().toISOString() };
            updateAiHeaderStatus();
            populateAiProviderSelectors();
            const liveStatus = document.querySelector('.nxt-provider-head .nxt-ext-meta');
            if (liveStatus) { liveStatus.textContent = `Connection failed · ${safe}`; liveStatus.className = 'nxt-ext-meta is-err'; }
            showErr(safe);
          } finally {
            btn.disabled = false;
            btn.removeAttribute('aria-busy');
            btn.textContent = originalLabel;
          }
        });
      });

      document.querySelectorAll('[data-p-default]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.getAttribute('data-p-default');
          const form = readForm(pid);
          const validationMsg = validateForm(pid, form, false);
          if (validationMsg) { showErr(validationMsg); return; }
          try {
            await saveProviderToVault({ ...form, setDefault: true });
            updateAiHeaderStatus();
            populateAiProviderSelectors();
            openProviderSettingsModal(pid);
          } catch (e) { showErr(e); }
        });
      });

      document.querySelectorAll('[data-p-remove]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.getAttribute('data-p-remove');
          if (!window.confirm('Delete the saved API key for this provider?')) return;
          await removeProviderFromVault(pid);
          updateAiHeaderStatus();
          populateAiProviderSelectors();
          renderMessages();
          NXT.showToast('Key deleted.', 'info', 1800);
          openProviderSettingsModal(pid);
        });
      });

      document.querySelectorAll('[data-p-test]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pid = btn.getAttribute('data-p-test');
          const form = readForm(pid);
          const validationMsg = validateForm(pid, form, true);
          if (validationMsg) { showErr(validationMsg); return; }
          const original = btn.textContent;
          btn.disabled = true;
          btn.textContent = 'Testing...';
          try {
            if (form.apiKey.trim()) await saveProviderToVault({ ...form, setDefault: !vaultMem.cachedVault.defaultProvider });
            const info = getEffectiveProviderInfo(pid);
            const reply = await callProviderChat({
              providerId: pid,
              model: info.activeModel,
              messages: [{ role: 'user', content: 'Reply with OK.' }],
              systemInstruction: 'Respond with exactly OK.',
              stream: false,
            });
            vaultMem.testStatus[pid] = { ok: true, detail: reply.slice(0, 32), at: new Date().toISOString() };
            NXT.showToast(`${info.name} connection verified.`, 'success', 2200);
            showOk(`${info.name} connected successfully.`);
          } catch (e) {
            const safe = formatSafeError(e, 'Connection test failed.');
            vaultMem.testStatus[pid] = { ok: false, detail: safe.slice(0, 80), at: new Date().toISOString() };
            const liveStatus = document.querySelector('.nxt-provider-head .nxt-ext-meta');
            if (liveStatus) { liveStatus.textContent = `Connection failed · ${safe}`; liveStatus.className = 'nxt-ext-meta is-err'; }
            showErr(safe);
          } finally {
            btn.disabled = false;
            btn.textContent = original;
            updateAiHeaderStatus();
            populateAiProviderSelectors();
          }
        });
      });
    };

    NXT.openModal({
      title: 'AI Providers & API Keys',
      bodyHtml: renderBody(),
      wide: true,
      hideFooter: true,
      onOpen: bindModal,
    });
  }

  /* ==========================================================================
     5. AI Assistant Side Panel (Streaming + Targeted AI Fix + No Login)
     ========================================================================== */

  const aiState = {
    open: false,
    chats: loadLocal(STORAGE_AI_CHATS, []),
    activeChatId: null,
    controller: null,
    lastPrompt: '',
    consentByChat: new Set(),
  };

  if (!Array.isArray(aiState.chats) || !aiState.chats.length) {
    aiState.chats = [{ id: NXT.generateId('chat'), title: 'New Chat', createdAt: new Date().toISOString(), messages: [] }];
  }
  aiState.activeChatId = aiState.chats[0].id;

  const aiDom = {
    toggleBtn: document.getElementById('activity-btn-ai'),
    resizer: document.getElementById('resizer-ai'),
    panel: document.getElementById('ai-side-panel'),
    authStatus: document.getElementById('ai-auth-status-text'),
    btnProviders: document.getElementById('ai-btn-providers'),
    btnAddKey: document.getElementById('ai-btn-add-key'),
    btnToggleHistory: document.getElementById('ai-btn-toggle-history'),
    historyDrawer: document.getElementById('ai-history-drawer'),
    btnQuickMenu: document.getElementById('ai-btn-quick-menu'),
    quickTray: document.getElementById('ai-quick-actions-tray'),
    privacyHint: document.getElementById('ai-privacy-hint'),
    btnNewChat: document.getElementById('ai-btn-new-chat'),
    btnClearChat: document.getElementById('ai-btn-clear-chat'),
    btnClose: document.getElementById('ai-btn-close'),
    historySelect: document.getElementById('ai-chat-history-select'),
    providerSelect: document.getElementById('ai-provider-select'),
    modelSelect: document.getElementById('ai-model-select'),
    contextMode: document.getElementById('ai-context-mode'),
    btnAttachFile: document.getElementById('ai-btn-attach-file'),
    btnAttachSel: document.getElementById('ai-btn-attach-sel'),
    btnExplainSel: document.getElementById('ai-btn-explain-sel'),
    btnExplainErr: document.getElementById('ai-btn-explain-err'),
    btnFixSel: document.getElementById('ai-btn-fix-sel'),
    btnRefactorSel: document.getElementById('ai-btn-refactor-sel'),
    btnCommentsSel: document.getElementById('ai-btn-comments-sel'),
    btnOptimizeSel: document.getElementById('ai-btn-optimize-sel'),
    btnImproveSel: document.getElementById('ai-btn-improve-sel'),
    attachedFiles: document.getElementById('ai-attached-files'),
    messages: document.getElementById('ai-messages'),
    input: document.getElementById('ai-input'),
    btnStop: document.getElementById('ai-btn-stop'),
    btnRetry: document.getElementById('ai-btn-retry'),
    btnSend: document.getElementById('ai-btn-send'),
  };

  function getActiveChat() {
    let c = aiState.chats.find((x) => x.id === aiState.activeChatId);
    if (!c) {
      c = aiState.chats[0];
      aiState.activeChatId = c.id;
    }
    return c;
  }

  function persistChats() {
    saveLocal(STORAGE_AI_CHATS, stripSecretsFromObject(aiState.chats.slice(0, MAX_CHAT_HISTORY)));
  }

  function updateAiHeaderStatus() {
    if (!aiDom.authStatus) return;
    if (!vaultMem.unlocked && vaultMem.mode === 'unavailable') {
      aiDom.authStatus.textContent = 'Vault unavailable';
      return;
    }
    const configured = PROVIDER_CATALOG.filter((p) => Boolean(vaultMem.decryptedKeys[p.id])).length;
    if (configured === 0) {
      aiDom.authStatus.textContent = vaultMem.legacyPendingVault ? 'Legacy vault found' : 'No API key — tap settings';
      return;
    }
    aiDom.authStatus.textContent = `${configured} key${configured === 1 ? '' : 's'} ready`;
  }

  function populateAiProviderSelectors() {
    if (!aiDom.providerSelect || !aiDom.modelSelect) return;
    const prev = aiDom.providerSelect.value || vaultMem.cachedVault.defaultProvider || 'gemini';
    aiDom.providerSelect.innerHTML = PROVIDER_CATALOG.map((meta) => {
      const info = getEffectiveProviderInfo(meta.id);
      const marker = info?.testStatus?.ok ? ' ✓' : info?.hasSavedKey ? ' •' : '';
      return `<option value="${esc(meta.id)}" ${meta.id === prev ? 'selected' : ''}>${esc(meta.name)}${marker}</option>`;
    }).join('');
    populateAiModelSelector();
  }

  function populateAiModelSelector() {
    if (!aiDom.providerSelect || !aiDom.modelSelect) return;
    const info = getEffectiveProviderInfo(aiDom.providerSelect.value);
    if (!info) return;
    const options = [...info.models];
    if (info.customModel && !options.some((m) => m.id === info.customModel)) {
      options.unshift({ id: info.customModel, label: `${info.customModel} (Custom)` });
    }
    aiDom.modelSelect.innerHTML = options
      .map((m) => `<option value="${esc(m.id)}" ${m.id === info.activeModel ? 'selected' : ''}>${esc(m.label || m.id)}</option>`)
      .join('');
    if (aiDom.privacyHint) {
      aiDom.privacyHint.textContent = `Only the context above is sent to ${info.name}.`;
    }
    if (aiDom.btnAddKey) {
      aiDom.btnAddKey.textContent = info.hasSavedKey ? 'Manage Key' : 'Add API Key';
      aiDom.btnAddKey.classList.toggle('is-connected', Boolean(info.hasSavedKey));
    }
  }

  function renderChatHistorySelect() {
    if (!aiDom.historySelect) return;
    aiDom.historySelect.innerHTML = aiState.chats
      .map((c) => `<option value="${esc(c.id)}" ${c.id === aiState.activeChatId ? 'selected' : ''}>${esc(c.title)}</option>`)
      .join('');
  }

  function renderSafeAiMarkdown(text) {
    const raw = String(text ?? '');
    const segments = raw.split(/```([A-Za-z0-9_+-]*)\n([\s\S]*?)```/g);
    let html = '';
    for (let i = 0; i < segments.length; i += 3) {
      const prose = segments[i];
      if (prose) {
        html += `<div class="ai-prose">${esc(prose)
          .replace(/`([^`\n]+)`/g, '<code>$1</code>')
          .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
          .replace(/\n/g, '<br />')}</div>`;
      }
      if (i + 2 < segments.length) {
        const lang = segments[i + 1] || 'code';
        const code = segments[i + 2] || '';
        const id = NXT.generateId('blk');
        html += `
          <div class="ai-code-block">
            <div class="ai-code-head">
              <span>${esc(lang)}</span>
              <div class="ai-code-head-actions">
                <button type="button" class="ai-code-btn" data-ai-copy="${esc(id)}">Copy</button>
                <button type="button" class="ai-code-btn" data-ai-insert="${esc(id)}">Insert</button>
                <button type="button" class="ai-code-btn" data-ai-apply="${esc(id)}">Apply</button>
                <button type="button" class="ai-code-btn" data-ai-explain="${esc(id)}">Explain</button>
              </div>
            </div>
            <pre><code id="${esc(id)}">${esc(code)}</code></pre>
          </div>`;
      }
    }
    return html;
  }

  function renderMessages() {
    if (!aiDom.messages) return;
    renderChatHistorySelect();
    const chat = getActiveChat();
    if (!chat.messages.length) {
      const pid = aiDom.providerSelect?.value || 'gemini';
      const info = getEffectiveProviderInfo(pid);
      const needsKey = !info?.unlockedKey;
      aiDom.messages.innerHTML = `
        <div class="ai-empty-state">
          <div class="ai-empty-title">NXT AI Assistant</div>
          <p class="nxt-muted-note">
            ${needsKey
              ? 'Add your own API key (Gemini, Claude, OpenAI, OpenRouter, or custom HTTPS) to chat alongside your code. No account login required.'
              : 'Ask questions, explain snippets, or fix diagnostics directly beside your editor.'}
          </p>
          ${needsKey ? `<button type="button" id="ai-inline-add-key" class="action-btn action-btn-primary">${vaultMem.legacyPendingVault ? 'Migrate Legacy Keys' : 'Add API Key'}</button>` : ''}
        </div>`;
      aiDom.messages.querySelector('#ai-inline-add-key')?.addEventListener('click', openProviderSettingsModal);
      return;
    }

    aiDom.messages.innerHTML = chat.messages.map((m) => `
      <article class="ai-msg ai-msg-${m.role === 'user' ? 'user' : 'assistant'}">
        <div class="ai-msg-meta">
          <span>${m.role === 'user' ? 'You' : esc(m.providerLabel || 'Assistant')}</span>
          ${m.role !== 'user' && m.content ? `<button type="button" class="ai-code-btn" data-ai-copy-msg="${esc(m.id || '')}">Copy</button>` : ''}
        </div>
        <div class="ai-msg-body">${m.role === 'user' ? esc(m.content).replace(/\n/g, '<br />') : renderSafeAiMarkdown(m.content)}</div>
      </article>`).join('');

    aiDom.messages.querySelectorAll('[data-ai-copy-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mid = btn.getAttribute('data-ai-copy-msg');
        const msg = chat.messages.find((x) => x.id === mid);
        if (msg) copyText(msg.content, 'Response copied');
      });
    });

    aiDom.messages.querySelectorAll('[data-ai-copy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.getAttribute('data-ai-copy'));
        if (el) copyText(el.textContent, 'Code copied');
      });
    });

    aiDom.messages.querySelectorAll('[data-ai-insert]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.getAttribute('data-ai-insert'));
        if (!el) return;
        if (NXT.insertTextAtCursor(el.textContent)) NXT.showToast('Inserted at cursor.', 'success', 1800);
        else NXT.showToast('Open a file first to insert code.', 'warning');
      });
    });

    aiDom.messages.querySelectorAll('[data-ai-apply]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.getAttribute('data-ai-apply'));
        if (!el) return;
        const active = NXT.getActiveFileInfo();
        if (!active) { NXT.showToast('Open a file first.', 'warning'); return; }
        openDiffModal({
          title: `Apply Snippet to ${active.name}`,
          original: NXT.getSelectedText() || active.content,
          proposed: el.textContent,
          onApply: () => {
            if (NXT.getSelectedText()) NXT.replaceSelectedRange(el.textContent);
            else {
              const m = NXT.editor.getModel();
              NXT.editor.executeEdits('nxt-ai-apply', [{ range: m.getFullModelRange(), text: el.textContent, forceMoveMarkers: true }]);
              NXT.editor.pushUndoStop();
            }
            NXT.showToast('Applied code (Ctrl+Z to undo).', 'success', 2000);
          },
        });
      });
    });

    aiDom.messages.querySelectorAll('[data-ai-explain]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = document.getElementById(btn.getAttribute('data-ai-explain'));
        if (!el || !aiDom.input) return;
        aiDom.input.value = `Explain what this code does concisely:\n\`\`\`\n${el.textContent.slice(0, 4000)}\n\`\`\``;
        sendAiMessage();
      });
    });

    aiDom.messages.scrollTop = aiDom.messages.scrollHeight;
  }

  function buildContextSnippet(mode) {
    const active = NXT.getActiveFileInfo();
    const limit = Math.max(2000, Number(NXT.state.settings.aiContextLimit || 18000));
    if (mode === 'none') return '';
    if (mode === 'selection') {
      const sel = NXT.getSelectedText();
      return sel ? `Selected code from ${active?.name || 'active file'}:\n\`\`\`\n${sel.slice(0, limit)}\n\`\`\`` : '';
    }
    if (mode === 'current' && active) {
      return `Active file (${active.path}):\n\`\`\`${active.language}\n${active.content.slice(0, limit)}\n\`\`\``;
    }
    if (mode === 'project') {
      const files = Object.values(NXT.state.workspace.nodes || {}).filter((n) => n.type === 'file');
      let out = '';
      for (const f of files) {
        const chunk = `\n--- ${NXT.getNodePath(f.id)} ---\n${NXT.getLiveContent(f.id)}\n`;
        if (out.length + chunk.length > limit) break;
        out += chunk;
      }
      return out ? `Project context:\n${out}` : '';
    }
    return '';
  }

  function updateAttachedFilesSummary() {
    if (!aiDom.attachedFiles) return;
    const mode = aiDom.contextMode?.value || 'none';
    const active = NXT.getActiveFileInfo();
    if (mode === 'current' && active) aiDom.attachedFiles.textContent = active.name;
    else if (mode === 'selection') aiDom.attachedFiles.textContent = NXT.getSelectedText() ? 'Selection attached' : 'No selection';
    else if (mode === 'project') aiDom.attachedFiles.textContent = 'Project summary';
    else aiDom.attachedFiles.textContent = '';
  }

  function setAiPanelOpen(open) {
    aiState.open = Boolean(open);
    if (aiDom.panel) aiDom.panel.hidden = !aiState.open;
    if (aiDom.resizer) aiDom.resizer.hidden = !aiState.open;
    if (aiDom.toggleBtn) {
      aiDom.toggleBtn.classList.toggle('is-active', aiState.open);
      aiDom.toggleBtn.setAttribute('aria-pressed', String(aiState.open));
    }
    if (aiState.open) {
      updateAiHeaderStatus();
      populateAiProviderSelectors();
      renderMessages();
      updateAttachedFilesSummary();
    }
    if (NXT.editor) window.requestAnimationFrame(() => NXT.editor.layout());
  }

  async function sendAiMessage(overridePrompt) {
    const prompt = String(overridePrompt ?? aiDom.input?.value ?? '').trim();
    if (!prompt) return;
    const pid = aiDom.providerSelect?.value || 'gemini';
    const model = aiDom.modelSelect?.value || '';
    const info = getEffectiveProviderInfo(pid);
    if (!info?.unlockedKey) {
      openProviderSettingsModal();
      return;
    }

    const mode = aiDom.contextMode?.value || 'none';
    const context = buildContextSnippet(mode);
    if (context && NXT.state.settings.aiRequireConsent !== false && !aiState.consentByChat.has(getActiveChat().id)) {
      const ok = window.confirm(`Send ${mode === 'project' ? 'project files' : mode === 'selection' ? 'selected code' : 'active file'} to ${info.name}?`);
      if (!ok) return;
      aiState.consentByChat.add(getActiveChat().id);
    }

    const chat = getActiveChat();
    if (chat.title === 'New Chat') chat.title = prompt.slice(0, 32);
    chat.messages.push({ id: NXT.generateId('m'), role: 'user', content: prompt });
    const assistantMsg = { id: NXT.generateId('m'), role: 'assistant', providerLabel: `${info.name} · ${model || info.activeModel}`, content: 'Thinking...' };
    chat.messages.push(assistantMsg);
    if (!overridePrompt && aiDom.input) aiDom.input.value = '';
    aiState.lastPrompt = prompt;
    renderMessages();
    persistChats();

    if (aiState.controller) aiState.controller.abort();
    aiState.controller = new AbortController();
    if (aiDom.btnStop) aiDom.btnStop.hidden = false;
    if (aiDom.btnRetry) aiDom.btnRetry.hidden = true;
    if (aiDom.btnSend) aiDom.btnSend.disabled = true;

    const styleHint = NXT.state.settings.aiResponseStyle === 'code-first'
      ? 'Lead with clean code, then a brief note.'
      : NXT.state.settings.aiResponseStyle === 'detailed'
        ? 'Provide thorough technical explanations.'
        : 'Be concise, direct, and practical.';

    try {
      const msgs = chat.messages
        .slice(0, -1)
        .slice(-10)
        .map((m, idx, arr) => ({
          role: m.role,
          content: idx === arr.length - 1 && context ? `${context}\n\nUser request:\n${m.content}` : m.content,
        }));
      const reply = await callProviderChat({
        providerId: pid,
        model: model || info.activeModel,
        messages: msgs,
        systemInstruction: `You are NXT Code AI Assistant inside a mobile-first web IDE. ${styleHint} Never suggest replacing an entire file when a targeted change works.`,
        signal: aiState.controller.signal,
        stream: true,
        onChunk: (partial) => {
          assistantMsg.content = partial;
          renderMessages();
        },
      });
      assistantMsg.content = reply;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        assistantMsg.content = assistantMsg.content === 'Thinking...' ? 'Stopped.' : `${assistantMsg.content}\n\n*(Stopped)*`;
      } else {
        assistantMsg.content = `**Error:** ${err?.message || 'Request failed.'}`;
        if (aiDom.btnRetry) aiDom.btnRetry.hidden = false;
      }
    } finally {
      aiState.controller = null;
      if (aiDom.btnStop) aiDom.btnStop.hidden = true;
      if (aiDom.btnSend) aiDom.btnSend.disabled = false;
      persistChats();
      renderMessages();
    }
  }

  function openDiffModal({ title, original, proposed, onApply }) {
    const bodyHtml = `
      <div class="nxt-diff-grid">
        <div>
          <div class="modal-label">Original</div>
          <pre class="nxt-diff-pane nxt-diff-old">${esc(original)}</pre>
        </div>
        <div>
          <div class="modal-label">Proposed</div>
          <pre class="nxt-diff-pane nxt-diff-new">${esc(proposed)}</pre>
        </div>
      </div>`;
    NXT.openModal({
      title: title || 'Review Code Changes',
      bodyHtml,
      confirmLabel: 'Apply Changes',
      secondaryLabel: 'Copy Proposed',
      cancelLabel: 'Cancel',
      wide: true,
      onSecondary: () => copyText(proposed, 'Proposed code copied'),
      onConfirm: () => {
        if (typeof onApply === 'function') onApply();
      },
    });
  }

  async function requestSurgicalAiFix(diagnostic) {
    const active = NXT.getActiveFileInfo();
    if (!active || !NXT.editor) {
      NXT.showToast('Open the affected file first.', 'warning');
      return;
    }
    const pid = aiDom.providerSelect?.value || vaultMem.cachedVault.defaultProvider || 'gemini';
    const info = getEffectiveProviderInfo(pid);
    if (!info?.unlockedKey) {
      setAiPanelOpen(true);
      openProviderSettingsModal();
      return;
    }
    const model = NXT.editor.getModel();
    const targetLine = Number(diagnostic?.line || NXT.editor.getPosition()?.lineNumber || 1);
    const startLine = Math.max(1, targetLine - 5);
    const endLine = Math.min(model.getLineCount(), targetLine + 5);
    const original = model.getValueInRange({ startLineNumber: startLine, startColumn: 1, endLineNumber: endLine, endColumn: model.getLineMaxColumn(endLine) });
    const issueDesc = diagnostic?.message || 'Fix syntax or logic issue in the snippet below.';

    NXT.showToast('Requesting targeted fix...', 'info', 2200);
    try {
      const reply = await callProviderChat({
        providerId: pid,
        model: info.activeModel,
        systemInstruction: 'Return ONLY the fixed code for the provided line range inside a single markdown code block. Do not rewrite unrelated lines.',
        messages: [{ role: 'user', content: `File: ${active.name} (lines ${startLine}-${endLine})\nDiagnostic: ${issueDesc}\n\nCode:\n\`\`\`${active.language}\n${original}\n\`\`\`` }],
        stream: false,
      });
      const match = reply.match(/```[A-Za-z0-9_+-]*\n([\s\S]*?)```/);
      const proposed = (match ? match[1] : reply).replace(/\n$/, '');
      if (!proposed.trim()) throw new Error('Provider returned an empty patch.');
      openDiffModal({
        title: `AI Fix · ${active.name} (L${startLine}–L${endLine})`,
        original,
        proposed,
        onApply: () => {
          NXT.editor.executeEdits('nxt-ai-fix', [{
            range: { startLineNumber: startLine, startColumn: 1, endLineNumber: endLine, endColumn: model.getLineMaxColumn(endLine) },
            text: proposed,
            forceMoveMarkers: true,
          }]);
          NXT.editor.pushUndoStop();
          NXT.showToast('Targeted fix applied (Ctrl+Z to undo).', 'success', 2200);
        },
      });
    } catch (err) {
      NXT.showToast(err.message, 'error', 3600);
    }
  }

  function bindAiPanelEvents() {
    aiDom.toggleBtn?.addEventListener('click', () => setAiPanelOpen(!aiState.open));
    aiDom.btnClose?.addEventListener('click', () => setAiPanelOpen(false));
    aiDom.btnProviders?.addEventListener('click', () => openProviderSettingsModal());
    aiDom.btnAddKey?.addEventListener('click', () => openProviderSettingsModal(aiDom.providerSelect?.value));
    aiDom.btnToggleHistory?.addEventListener('click', () => {
      if (!aiDom.historyDrawer) return;
      const open = aiDom.historyDrawer.hidden;
      aiDom.historyDrawer.hidden = !open;
      aiDom.btnToggleHistory.setAttribute('aria-expanded', String(open));
    });
    aiDom.btnQuickMenu?.addEventListener('click', () => {
      if (!aiDom.quickTray) return;
      const open = aiDom.quickTray.hidden;
      aiDom.quickTray.hidden = !open;
      aiDom.btnQuickMenu.setAttribute('aria-expanded', String(open));
      aiDom.btnQuickMenu.textContent = open ? 'Actions ▴' : 'Actions ▾';
    });
    aiDom.providerSelect?.addEventListener('change', populateAiModelSelector);
    aiDom.contextMode?.addEventListener('change', updateAttachedFilesSummary);
    aiDom.historySelect?.addEventListener('change', () => {
      aiState.activeChatId = aiDom.historySelect.value;
      renderMessages();
    });
    aiDom.btnNewChat?.addEventListener('click', () => {
      const chat = { id: NXT.generateId('chat'), title: 'New Chat', createdAt: new Date().toISOString(), messages: [] };
      aiState.chats.unshift(chat);
      aiState.activeChatId = chat.id;
      persistChats();
      renderMessages();
    });
    aiDom.btnClearChat?.addEventListener('click', () => {
      const chat = getActiveChat();
      chat.messages = [];
      chat.title = 'New Chat';
      persistChats();
      renderMessages();
    });
    aiDom.btnAttachFile?.addEventListener('click', () => {
      if (aiDom.contextMode) aiDom.contextMode.value = 'current';
      updateAttachedFilesSummary();
      NXT.showToast('Active file attached as context.', 'info', 1400);
    });
    aiDom.btnAttachSel?.addEventListener('click', () => {
      if (aiDom.contextMode) aiDom.contextMode.value = 'selection';
      updateAttachedFilesSummary();
      NXT.showToast(NXT.getSelectedText() ? 'Selection attached.' : 'Highlight text in editor first.', 'info', 1600);
    });
    aiDom.btnExplainSel?.addEventListener('click', () => {
      const sel = NXT.getSelectedText();
      if (sel) {
        if (aiDom.contextMode) aiDom.contextMode.value = 'selection';
        updateAttachedFilesSummary();
        sendAiMessage('Explain the selected code clearly and concisely.');
      } else {
        if (aiDom.contextMode) aiDom.contextMode.value = 'current';
        updateAttachedFilesSummary();
        sendAiMessage('Explain the active file clearly and concisely.');
      }
    });
    aiDom.btnExplainErr?.addEventListener('click', () => {
      const diags = NXT.getDiagnosticsSummary();
      const firstDiag = diags.find((d) => d.severity === 'error') || diags[0] || null;
      if (aiDom.contextMode) aiDom.contextMode.value = 'current';
      updateAttachedFilesSummary();
      if (firstDiag) {
        sendAiMessage(`Explain this ${firstDiag.severity} on line ${firstDiag.line}: "${firstDiag.message}" and show the minimal fix.`);
      } else {
        sendAiMessage('Check the active file for any bugs, syntax errors, or edge-case issues and explain them clearly.');
      }
    });
    aiDom.btnFixSel?.addEventListener('click', () => {
      const diags = NXT.getDiagnosticsSummary();
      const firstDiag = diags.find((d) => d.severity === 'error') || diags[0] || null;
      requestSurgicalAiFix(firstDiag);
    });
    const bindQuickAction = (btn, selPrompt, filePrompt) => {
      btn?.addEventListener('click', () => {
        const hasSel = Boolean(NXT.getSelectedText());
        if (aiDom.contextMode) aiDom.contextMode.value = hasSel ? 'selection' : 'current';
        updateAttachedFilesSummary();
        sendAiMessage(hasSel ? selPrompt : filePrompt);
      });
    };
    bindQuickAction(
      aiDom.btnRefactorSel,
      'Refactor the selected code for clarity and maintainability without changing behavior. Return targeted code only.',
      'Suggest a clean, minimal refactor for the active file without changing behavior.'
    );
    bindQuickAction(
      aiDom.btnCommentsSel,
      'Add concise, helpful comments explaining the non-obvious parts of the selected code.',
      'Add concise, helpful comments for the key sections of the active file.'
    );
    bindQuickAction(
      aiDom.btnOptimizeSel,
      'Optimize the selected code for performance and readability. Explain briefly what improved.',
      'Identify and optimize any performance bottlenecks in the active file.'
    );
    bindQuickAction(
      aiDom.btnImproveSel,
      'Review the selected code and suggest concrete, practical improvements.',
      'Review the active file and list the top concrete improvements in priority order.'
    );
    aiDom.btnSend?.addEventListener('click', () => sendAiMessage());
    aiDom.btnRetry?.addEventListener('click', () => { if (aiState.lastPrompt) sendAiMessage(aiState.lastPrompt); });
    aiDom.btnStop?.addEventListener('click', () => { if (aiState.controller) aiState.controller.abort(); });
    aiDom.input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (!e.shiftKey && window.innerWidth > 820))) {
        e.preventDefault();
        sendAiMessage();
      }
    });
  }

  // Handle all 8 Monaco editor context-menu AI actions cleanly
  window.__nxtTriggerAiAction = (actionId) => {
    setAiPanelOpen(true);
    const hasSel = Boolean(NXT.getSelectedText());
    const scope = hasSel ? 'selection' : 'current';
    if (aiDom.contextMode) aiDom.contextMode.value = scope;
    updateAttachedFilesSummary();

    if (actionId === 'ask') {
      aiDom.input?.focus();
      return;
    }
    if (actionId === 'fix') {
      const diags = NXT.getDiagnosticsSummary();
      const firstDiag = diags.find((d) => d.severity === 'error') || diags[0] || null;
      requestSurgicalAiFix(firstDiag);
      return;
    }
    const prompts = {
      explain: hasSel ? 'Explain the selected code clearly and concisely.' : 'Explain the active file clearly and concisely.',
      refactor: hasSel ? 'Refactor the selected code for clarity and maintainability without changing behavior.' : 'Suggest a clean, minimal refactor for the active file without changing behavior.',
      comments: hasSel ? 'Add concise, helpful comments explaining the non-obvious parts of the selected code.' : 'Add concise, helpful comments for the key sections of the active file.',
      tests: hasSel ? 'Write focused unit tests covering the main paths and edge cases of the selected code.' : 'Write focused unit tests covering the key logic of the active file.',
      improve: hasSel ? 'Review the selected code and suggest concrete, practical improvements.' : 'Review the active file and list the top concrete improvements in priority order.',
      optimize: hasSel ? 'Optimize the selected code for performance and readability. Briefly explain what changed.' : 'Identify and optimize any performance bottlenecks in the active file.',
    };
    const prompt = prompts[actionId];
    if (prompt) sendAiMessage(prompt);
  };

  /* ==========================================================================
     6. Minecraft-Style Visual NXT Extensions Library (.nxt Format)
     ========================================================================== */

  const builtInCatalog = getBuiltInCatalog();
  const extManager = {
    installed: [], // records from IndexedDB
    tab: 'available', // 'installed' | 'imported' | 'available' | 'disabled'
    query: '',
    category: 'All',
    detailsExt: null, // ext record when viewing Details in sidebar
    importPreview: null, // parsed .nxt pkg awaiting confirmation
    importError: '',
  };

  const extRuntime = createExtensionRuntime({
    host: NXT,
    onStateChanged: () => {
      updateSettingsExtSummary();
    },
  });

  async function loadInstalledExtensions() {
    try {
      const records = await idbGetAll(STORE_EXTENSIONS);
      extManager.installed = Array.isArray(records) ? records : [];
    } catch {
      extManager.installed = [];
    }
    extRuntime.syncActiveExtensions(extManager.installed);
    renderExtensionsPanel();
  }

  function isInstalled(extId) {
    return extManager.installed.some((e) => e.id === extId);
  }

  async function installExtensionPackage(pkg, origin = 'imported') {
    const permissions = pkg.nce.manifest.permissions || [];
    const existingIdx = extManager.installed.findIndex((e) => e.id === pkg.id);
    const record = {
      id: pkg.id,
      origin,
      iconDataUrl: pkg.iconDataUrl,
      detailsText: pkg.detailsText,
      nce: pkg.nce,
      enabled: true,
      grantedPermissions: [...permissions],
      revokedPermissions: [],
      installedAt: new Date().toISOString(),
      storage: existingIdx >= 0 ? (extManager.installed[existingIdx].storage || {}) : {},
    };
    await idbPut(STORE_EXTENSIONS, record);
    if (existingIdx >= 0) extManager.installed[existingIdx] = record;
    else extManager.installed.push(record);
    extRuntime.syncActiveExtensions(extManager.installed);
    extManager.importPreview = null;
    extManager.importError = '';
    NXT.showToast(`Installed "${record.nce.manifest.name}".`, 'success', 2200);
    renderExtensionsPanel();
  }

  async function toggleExtensionEnabled(extId, enable) {
    const ext = extManager.installed.find((e) => e.id === extId);
    if (!ext) return;
    ext.enabled = Boolean(enable);
    await idbPut(STORE_EXTENSIONS, ext);
    extRuntime.syncActiveExtensions(extManager.installed);
    renderExtensionsPanel();
  }

  async function toggleExtensionPermission(extId, perm, granted) {
    const ext = extManager.installed.find((e) => e.id === extId);
    if (!ext) return;
    const gSet = new Set(ext.grantedPermissions || []);
    const rSet = new Set(ext.revokedPermissions || []);
    if (granted) {
      gSet.add(perm);
      rSet.delete(perm);
    } else {
      gSet.delete(perm);
      rSet.add(perm);
    }
    ext.grantedPermissions = [...gSet];
    ext.revokedPermissions = [...rSet];
    await idbPut(STORE_EXTENSIONS, ext);
    extRuntime.syncActiveExtensions(extManager.installed);
    renderExtensionsPanel();
  }

  async function uninstallExtension(extId) {
    const ext = extManager.installed.find((e) => e.id === extId);
    if (!ext) return;
    if (!window.confirm(`Uninstall "${ext.nce.manifest.name}"? Its saved extension data will be removed.`)) return;
    await idbDelete(STORE_EXTENSIONS, extId);
    extManager.installed = extManager.installed.filter((e) => e.id !== extId);
    if (extManager.detailsExt?.id === extId) extManager.detailsExt = null;
    extRuntime.syncActiveExtensions(extManager.installed);
    NXT.showToast(`Uninstalled "${ext.nce.manifest.name}".`, 'info', 2000);
    renderExtensionsPanel();
  }

  async function exportExtensionAsNxt(ext) {
    const iconBytes = dataUrlToUint8Array(ext.iconDataUrl);
    const bytes = await buildNxtPackageBytes({
      iconPngBytes: iconBytes,
      detailsText: ext.detailsText,
      nce: ext.nce,
    });
    const safeName = ext.nce.manifest.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || ext.id;
    downloadBinaryFile(`${safeName}.nxt`, bytes, 'application/zip');
    NXT.showToast(`Exported ${safeName}.nxt`, 'success', 2000);
  }

  function applyExtensionIfPossible(ext) {
    if (!ext.enabled) {
      toggleExtensionEnabled(ext.id, true);
      return;
    }
    if (ext.nce.contributions.themes?.length) {
      extRuntime.applyExtensionTheme(ext);
      return;
    }
    const firstPanel = ext.nce.contributions.panels?.[0];
    if (firstPanel && extRuntime.hasPermission(ext, 'ui.addPanel')) {
      NXT.setActiveSidebarPanel(`ext:${ext.id}:${firstPanel.id}`);
      return;
    }
    const firstCmd = ext.nce.contributions.commands?.[0];
    if (firstCmd) {
      extRuntime.executeDeclarativeCommand(ext, firstCmd.id);
      return;
    }
    NXT.showToast(`${ext.nce.manifest.name} is active.`, 'info', 1800);
  }

  function renderExtensionImportPreview(body, pkg) {
    const m = pkg.nce.manifest;
    const permsHtml = m.permissions.length
      ? m.permissions.map((p) => {
        const info = PERMISSION_DESCRIPTIONS[p] || { label: p, detail: '' };
        return `<li class="nxt-perm-item"><strong>${esc(info.label)}</strong><span>${esc(info.detail)}</span></li>`;
      }).join('')
      : '<li class="nxt-perm-item"><span>No special permissions requested.</span></li>';

    body.innerHTML = `
      <div class="nxt-ext-detail">
        <button type="button" class="action-btn nxt-back-btn" id="nxt-imp-cancel">← Back to Library</button>
        <div class="nxt-ext-detail-hero">
          <img class="nxt-ext-detail-icon" src="${esc(pkg.iconDataUrl)}" alt="${esc(m.name)} icon" />
          <div>
            <h3 class="nxt-ext-detail-title">${esc(m.name)}</h3>
            <div class="nxt-ext-meta">v${esc(m.version)} · ${esc(m.author)} · ${esc(m.category)}</div>
            <div class="nxt-ext-meta">${isInstalled(pkg.id) ? 'Already installed (will update)' : 'Ready to install from .nxt package'}</div>
          </div>
        </div>
        <p class="nxt-ext-detail-desc">${esc(m.description || 'No description provided.')}</p>
        <div class="nxt-detail-section">
          <div class="nxt-detail-heading">Requested Permissions</div>
          <ul class="nxt-perm-list">${permsHtml}</ul>
        </div>
        <div class="nxt-detail-actions">
          <button type="button" id="nxt-imp-install" class="action-btn action-btn-primary">Install Extension</button>
          <button type="button" id="nxt-imp-discard" class="action-btn">Cancel</button>
        </div>
      </div>`;

    body.querySelector('#nxt-imp-cancel')?.addEventListener('click', () => { extManager.importPreview = null; renderExtensionsPanel(); });
    body.querySelector('#nxt-imp-discard')?.addEventListener('click', () => { extManager.importPreview = null; renderExtensionsPanel(); });
    body.querySelector('#nxt-imp-install')?.addEventListener('click', () => installExtensionPackage(pkg, 'imported'));
  }

  function renderExtensionDetails(body, ext) {
    const installedRec = extManager.installed.find((e) => e.id === ext.id);
    const m = ext.nce.manifest;
    const isInst = Boolean(installedRec);
    const target = installedRec || ext;
    const perms = m.permissions || [];
    const permsHtml = perms.length
      ? perms.map((p) => {
        const info = PERMISSION_DESCRIPTIONS[p] || { label: p, detail: '' };
        const checked = isInst ? extRuntime.hasPermission(target, p) : true;
        return `
          <label class="nxt-perm-toggle">
            <div>
              <strong>${esc(info.label)}</strong>
              <span class="nxt-ext-meta">${esc(info.detail)}</span>
            </div>
            ${isInst ? `<input type="checkbox" data-perm-toggle="${esc(p)}" ${checked ? 'checked' : ''} />` : ''}
          </label>`;
      }).join('')
      : '<p class="nxt-muted-note">No special permissions requested.</p>';

    const contribs = ext.nce.contributions || {};
    const summaryParts = [];
    if (contribs.themes?.length) summaryParts.push(`${contribs.themes.length} theme`);
    if (contribs.buttons?.length) summaryParts.push(`${contribs.buttons.length} button${contribs.buttons.length === 1 ? '' : 's'}`);
    if (contribs.panels?.length) summaryParts.push(`${contribs.panels.length} panel${contribs.panels.length === 1 ? '' : 's'}`);
    if (contribs.commands?.length) summaryParts.push(`${contribs.commands.length} command${contribs.commands.length === 1 ? '' : 's'}`);

    body.innerHTML = `
      <div class="nxt-ext-detail">
        <button type="button" class="action-btn nxt-back-btn" id="nxt-det-back">← Back to Library</button>
        <div class="nxt-ext-detail-hero">
          <img class="nxt-ext-detail-icon" src="${esc(target.iconDataUrl)}" alt="${esc(m.name)} icon" />
          <div>
            <h3 class="nxt-ext-detail-title">${esc(m.name)}</h3>
            <div class="nxt-ext-meta">v${esc(m.version)} · ${esc(m.author)}</div>
            <div class="nxt-ext-meta">${esc(m.category)} · ${isInst ? (target.enabled ? 'Installed · Enabled' : 'Installed · Disabled') : 'Not Installed'}</div>
          </div>
        </div>
        <p class="nxt-ext-detail-desc">${esc(m.description || 'No description provided.')}</p>
        ${summaryParts.length ? `<div class="nxt-ext-meta">Adds: ${esc(summaryParts.join(' · '))}</div>` : ''}
        ${isInst ? `<div class="nxt-ext-meta">Installed: ${esc(new Date(target.installedAt).toLocaleDateString())} · Source: ${esc(target.origin)}</div>` : ''}
        <div class="nxt-detail-actions">
          ${!isInst ? `<button type="button" class="action-btn action-btn-primary" id="nxt-det-install">Install</button>` : `
            <button type="button" class="action-btn action-btn-primary" id="nxt-det-apply">Apply</button>
            <button type="button" class="action-btn" id="nxt-det-toggle">${target.enabled ? 'Disable' : 'Enable'}</button>
            <button type="button" class="action-btn action-btn-danger" id="nxt-det-uninstall">Uninstall</button>
          `}
          <button type="button" class="action-btn" id="nxt-det-export">Export .nxt</button>
        </div>
        <div class="nxt-detail-section">
          <div class="nxt-detail-heading">Permissions${isInst ? ' (toggle to revoke)' : ''}</div>
          <div class="nxt-perm-list">${permsHtml}</div>
        </div>
      </div>`;

    body.querySelector('#nxt-det-back')?.addEventListener('click', () => { extManager.detailsExt = null; renderExtensionsPanel(); });
    body.querySelector('#nxt-det-install')?.addEventListener('click', async () => {
      await installExtensionPackage(ext, 'builtin');
      extManager.detailsExt = extManager.installed.find((e) => e.id === ext.id) || null;
      renderExtensionsPanel();
    });
    body.querySelector('#nxt-det-apply')?.addEventListener('click', () => applyExtensionIfPossible(target));
    body.querySelector('#nxt-det-toggle')?.addEventListener('click', () => toggleExtensionEnabled(target.id, !target.enabled));
    body.querySelector('#nxt-det-uninstall')?.addEventListener('click', () => uninstallExtension(target.id));
    body.querySelector('#nxt-det-export')?.addEventListener('click', () => exportExtensionAsNxt(target));
    body.querySelectorAll('[data-perm-toggle]').forEach((chk) => {
      chk.addEventListener('change', () => toggleExtensionPermission(target.id, chk.getAttribute('data-perm-toggle'), chk.checked));
    });
  }

  function renderExtensionsPanel() {
    const body = document.getElementById('extensions-body');
    if (!body) return;

    if (extManager.importPreview) {
      renderExtensionImportPreview(body, extManager.importPreview);
      return;
    }
    if (extManager.detailsExt) {
      renderExtensionDetails(body, extManager.detailsExt);
      return;
    }

    const q = extManager.query.trim().toLowerCase();
    const cat = extManager.category;

    const matchFilter = (ext) => {
      if (cat !== 'All' && ext.nce.manifest.category !== cat) return false;
      if (!q) return true;
      const m = ext.nce.manifest;
      return `${m.name} ${m.description} ${m.author} ${m.category}`.toLowerCase().includes(q);
    };

    let list = [];
    if (extManager.tab === 'installed') {
      list = extManager.installed.filter(matchFilter);
    } else if (extManager.tab === 'imported') {
      list = extManager.installed.filter((e) => e.origin === 'imported').filter(matchFilter);
    } else if (extManager.tab === 'disabled') {
      list = extManager.installed.filter((e) => !e.enabled).filter(matchFilter);
    } else {
      // 'available': built-in packs + any uninstalled display
      list = builtInCatalog.map((b) => extManager.installed.find((e) => e.id === b.id) || b).filter(matchFilter);
    }

    const importedCount = extManager.installed.filter((e) => e.origin === 'imported').length;
    const disabledCount = extManager.installed.filter((e) => !e.enabled).length;

    const cardsHtml = list.length
      ? list.map((ext) => {
        const installedRec = extManager.installed.find((e) => e.id === ext.id);
        const m = ext.nce.manifest;
        const statusLine = installedRec
          ? `v${esc(m.version)} · ${esc(m.category)} · ${installedRec.enabled ? 'Enabled' : 'Disabled'}`
          : `v${esc(m.version)} · ${esc(m.category)} · Not Installed`;
        return `
          <article class="nxt-ext-tile" data-ext-open="${esc(ext.id)}">
            <div class="nxt-ext-tile-top">
              <img class="nxt-ext-tile-icon" src="${esc(ext.iconDataUrl)}" alt="${esc(m.name)} icon" />
              <div class="nxt-ext-tile-info">
                <div class="nxt-ext-name">${esc(m.name)}</div>
                <div class="nxt-ext-meta">${statusLine}</div>
              </div>
            </div>
            <p class="nxt-ext-desc">${esc(m.description)}</p>
            <div class="nxt-ext-actions">
              <button type="button" class="action-btn" data-ext-details="${esc(ext.id)}">Details</button>
              ${installedRec ? `
                <button type="button" class="action-btn action-btn-primary" data-ext-apply="${esc(ext.id)}">Apply</button>
                <button type="button" class="action-btn" data-ext-toggle="${esc(ext.id)}">${installedRec.enabled ? 'Disable' : 'Enable'}</button>
                <button type="button" class="action-btn action-btn-danger" data-ext-uninstall="${esc(ext.id)}">Uninstall</button>
              ` : `
                <button type="button" class="action-btn action-btn-primary" data-ext-install="${esc(ext.id)}">Install</button>
              `}
            </div>
          </article>`;
      }).join('')
      : `<div class="nxt-ext-empty">No extensions in ${esc(extManager.tab)}${q ? ` matching "${esc(q)}"` : ''}. Tap <strong>Import .nxt</strong> to add your own package.</div>`;

    body.innerHTML = `
      <div class="nxt-ext-top-actions">
        <button type="button" id="nxt-btn-import-ext" class="action-btn action-btn-primary">Import Extension (.nxt)</button>
        <a class="action-btn" href="/About.html#extensions">Extension Developer Guide</a>
      </div>
      ${extManager.importError ? `<div class="nxt-inline-err">${esc(extManager.importError)}</div>` : ''}
      <div class="nxt-tabs" role="tablist">
        <button type="button" class="nxt-tab-btn ${extManager.tab === 'installed' ? 'is-active' : ''}" data-ext-tab="installed">Installed (${extManager.installed.length})</button>
        <button type="button" class="nxt-tab-btn ${extManager.tab === 'imported' ? 'is-active' : ''}" data-ext-tab="imported">Imported (${importedCount})</button>
        <button type="button" class="nxt-tab-btn ${extManager.tab === 'available' ? 'is-active' : ''}" data-ext-tab="available">Available</button>
        <button type="button" class="nxt-tab-btn ${extManager.tab === 'disabled' ? 'is-active' : ''}" data-ext-tab="disabled">Disabled (${disabledCount})</button>
      </div>
      <div class="nxt-ext-filters">
        <input id="nxt-ext-search" class="ide-input" value="${esc(extManager.query)}" placeholder="Search extensions..." aria-label="Search extensions" />
        <select id="nxt-ext-cat" class="setting-select" aria-label="Filter by category">
          ${EXT_CATEGORIES.map((c) => `<option value="${esc(c)}" ${cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        </select>
      </div>
      <div class="nxt-ext-grid">${cardsHtml}</div>`;

    body.querySelector('#nxt-btn-import-ext')?.addEventListener('click', () => {
      const inp = document.getElementById('nxt-ext-file-input');
      if (inp) { inp.value = ''; inp.click(); }
    });

    body.querySelectorAll('[data-ext-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        extManager.tab = btn.getAttribute('data-ext-tab');
        renderExtensionsPanel();
      });
    });
    body.querySelector('#nxt-ext-search')?.addEventListener('input', (e) => {
      extManager.query = e.target.value;
      const pos = e.target.selectionStart;
      renderExtensionsPanel();
      const nf = body.querySelector('#nxt-ext-search');
      if (nf) { nf.focus(); try { nf.setSelectionRange(pos, pos); } catch {} }
    });
    body.querySelector('#nxt-ext-cat')?.addEventListener('change', (e) => {
      extManager.category = e.target.value;
      renderExtensionsPanel();
    });

    const findExt = (id) => extManager.installed.find((e) => e.id === id) || builtInCatalog.find((e) => e.id === id);

    body.querySelectorAll('[data-ext-details]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        extManager.detailsExt = findExt(btn.getAttribute('data-ext-details')) || null;
        renderExtensionsPanel();
      });
    });
    body.querySelectorAll('[data-ext-open]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        extManager.detailsExt = findExt(card.getAttribute('data-ext-open')) || null;
        renderExtensionsPanel();
      });
    });
    body.querySelectorAll('[data-ext-install]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pkg = builtInCatalog.find((b) => b.id === btn.getAttribute('data-ext-install'));
        if (pkg) installExtensionPackage(pkg, 'builtin');
      });
    });
    body.querySelectorAll('[data-ext-apply]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ext = extManager.installed.find((x) => x.id === btn.getAttribute('data-ext-apply'));
        if (ext) applyExtensionIfPossible(ext);
      });
    });
    body.querySelectorAll('[data-ext-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const ext = extManager.installed.find((x) => x.id === btn.getAttribute('data-ext-toggle'));
        if (ext) toggleExtensionEnabled(ext.id, !ext.enabled);
      });
    });
    body.querySelectorAll('[data-ext-uninstall]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        uninstallExtension(btn.getAttribute('data-ext-uninstall'));
      });
    });
  }

  function bindExtensionFilePicker() {
    const inp = document.getElementById('nxt-ext-file-input');
    if (!inp) return;
    inp.addEventListener('change', async () => {
      const file = inp.files?.[0];
      if (!file) return;
      extManager.importError = '';
      try {
        const buf = await file.arrayBuffer();
        const result = await parseNxtPackage(buf);
        if (!result.ok) {
          extManager.importError = `Could not import "${file.name}": ${result.errors.join(' ')}`;
          extManager.importPreview = null;
          NXT.showToast(extManager.importError, 'error', 4200);
        } else {
          extManager.importPreview = result.pkg;
          extManager.detailsExt = null;
        }
      } catch (err) {
        extManager.importError = `Failed reading "${file.name}": ${err.message}`;
        NXT.showToast(extManager.importError, 'error', 4000);
      }
      renderExtensionsPanel();
    });
  }

  function updateSettingsExtSummary() {
    const el = document.getElementById('nxt-settings-ext-summary');
    if (!el) return;
    const en = extManager.installed.filter((e) => e.enabled).length;
    el.textContent = `${extManager.installed.length} installed · ${en} enabled. Manage permissions in Extensions.`;
  }

  /* ==========================================================================
     7. Enhanced Project Search & Replace
     ========================================================================== */

  function bindEnhancedSearch() {
    const panel = document.getElementById('panel-search');
    const input = document.getElementById('search-input');
    if (!panel || !input || panel.dataset.nxtSearchBound === 'true') return;
    panel.dataset.nxtSearchBound = 'true';

    const bar = document.createElement('div');
    bar.className = 'nxt-search-replace';
    bar.innerHTML = `
      <input id="nxt-replace-input" class="ide-input" placeholder="Replace with..." aria-label="Replace text" />
      <div class="nxt-search-opts">
        <label><input type="checkbox" id="nxt-sr-case" /> Aa</label>
        <label><input type="checkbox" id="nxt-sr-word" /> Word</label>
        <label><input type="checkbox" id="nxt-sr-regex" /> Regex</label>
        <button type="button" id="nxt-sr-replace-all" class="action-btn">Replace All</button>
      </div>`;
    const results = document.getElementById('search-results');
    if (results) panel.insertBefore(bar, results);

    bar.querySelector('#nxt-sr-replace-all')?.addEventListener('click', () => {
      const needle = input.value;
      const replacement = bar.querySelector('#nxt-replace-input').value;
      if (!needle) { NXT.showToast('Enter search text first.', 'warning'); return; }
      const cs = bar.querySelector('#nxt-sr-case').checked;
      const ww = bar.querySelector('#nxt-sr-word').checked;
      const rx = bar.querySelector('#nxt-sr-regex').checked;
      let pattern;
      try {
        const src = rx ? needle : needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        pattern = new RegExp(ww ? `\\b${src}\\b` : src, cs ? 'g' : 'gi');
      } catch (err) {
        NXT.showToast(`Invalid regex: ${err.message}`, 'error');
        return;
      }
      let total = 0;
      let filesChanged = 0;
      const files = Object.values(NXT.state.workspace.nodes || {}).filter((n) => n.type === 'file');
      for (const f of files) {
        const cur = NXT.getLiveContent(f.id);
        const matches = cur.match(pattern);
        if (!matches || !matches.length) continue;
        const next = cur.replace(pattern, replacement);
        total += matches.length;
        filesChanged += 1;
        f.content = next;
        const model = NXT.state.models?.get(f.id);
        if (model) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: next }], () => null);
        }
      }
      if (total > 0) {
        NXT.persistWorkspace();
        NXT.runSearch();
        NXT.showToast(`Replaced ${total} match${total === 1 ? '' : 'es'} in ${filesChanged} file${filesChanged === 1 ? '' : 's'}.`, 'success', 2200);
      } else {
        NXT.showToast('No matches found to replace.', 'info', 1800);
      }
    });
  }

  /* ==========================================================================
     8. Categorized Searchable Settings & Close Buttons on Sidebar Panels
     ========================================================================== */

  function addPanelCloseButtons() {
    document.querySelectorAll('#side-panel .panel-view .panel-header').forEach((header) => {
      if (header.querySelector('.nxt-panel-close-btn')) return;
      let actions = header.querySelector('.panel-actions');
      if (!actions) {
        actions = document.createElement('div');
        actions.className = 'panel-actions';
        header.appendChild(actions);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-btn-sm nxt-panel-close-btn';
      btn.title = 'Close sidebar';
      btn.setAttribute('aria-label', 'Close sidebar');
      btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
      btn.addEventListener('click', () => {
        if (window.innerWidth <= 820) {
          NXT.setMobileDrawerOpen(false);
        } else {
          NXT.state.layout.sidebarCollapsed = true;
          NXT.persistLayout();
          NXT.applyLayoutState();
        }
      });
      actions.appendChild(btn);
    });
  }

  function enhanceSettingsPanel() {
    const panel = document.getElementById('panel-settings');
    const body = panel?.querySelector('.settings-body');
    if (!panel || !body || body.dataset.nxtV9 === 'true') return;
    body.dataset.nxtV9 = 'true';

    const s = NXT.state.settings;
    const apply = (k, v) => { NXT.state.settings[k] = v; NXT.persistSettings(); NXT.applySettingsToMonaco(); };
    const groups = Array.from(body.querySelectorAll('.settings-group'));
    const findGroup = (title) => groups.find((g) => (g.querySelector('.settings-heading')?.textContent || '').trim().toLowerCase() === title.toLowerCase());
    const appendHtml = (group, html) => {
      if (!group) return;
      const w = document.createElement('div');
      w.innerHTML = html;
      while (w.firstChild) group.appendChild(w.firstChild);
    };

    appendHtml(findGroup('Editor'), `
      <label class="setting-row"><span class="setting-label">Cursor style</span>
        <select id="nxt-set-cursor-style" class="setting-select">
          <option value="line" ${s.cursorStyle === 'line' ? 'selected' : ''}>Line</option>
          <option value="block" ${s.cursorStyle === 'block' ? 'selected' : ''}>Block</option>
          <option value="underline" ${s.cursorStyle === 'underline' ? 'selected' : ''}>Underline</option>
        </select>
      </label>
      <label class="setting-toggle"><span>Code folding</span><input type="checkbox" id="nxt-set-folding" ${s.codeFolding !== false ? 'checked' : ''} /></label>
      <label class="setting-toggle"><span>Smooth scrolling</span><input type="checkbox" id="nxt-set-smooth-scroll" ${s.smoothScrolling !== false ? 'checked' : ''} /></label>
    `);

    appendHtml(findGroup('Appearance'), `
      <label class="setting-row"><span class="setting-label">Accent color</span><input type="color" id="nxt-set-accent" class="setting-color" value="${esc(s.accentColor || '#007acc')}" /></label>
      <label class="setting-row"><span class="setting-label">Custom editor bg</span><input type="color" id="nxt-set-ed-bg" class="setting-color" value="${esc(s.customEditorBg || '#1f1f1f')}" /></label>
      <label class="setting-row"><span class="setting-label">Custom sidebar bg</span><input type="color" id="nxt-set-sb-bg" class="setting-color" value="${esc(s.customSidebarBg || '#181818')}" /></label>
      <button type="button" id="nxt-set-reset-colors" class="action-btn">Reset Custom Colors</button>
      <label class="setting-toggle"><span>Show NXT watermark</span><input type="checkbox" id="nxt-set-wm-on" ${s.watermarkEnabled !== false ? 'checked' : ''} /></label>
      <label class="setting-row"><span class="setting-label">Watermark opacity</span><input type="range" id="nxt-set-wm-op" class="setting-range" min="0" max="0.24" step="0.01" value="${esc(s.watermarkOpacity ?? 0.11)}" /></label>
      <label class="setting-toggle"><span>Smooth animations</span><input type="checkbox" id="nxt-set-anims" ${s.animationsEnabled !== false ? 'checked' : ''} /></label>
      <label class="setting-toggle"><span>Reduced motion</span><input type="checkbox" id="nxt-set-reduced" ${s.reducedMotion ? 'checked' : ''} /></label>
    `);

    appendHtml(findGroup('Files'), `
      <label class="setting-toggle"><span>Restore previous session</span><input type="checkbox" id="nxt-set-restore" ${s.restoreSession !== false ? 'checked' : ''} /></label>
      <label class="setting-toggle"><span>Confirm before delete</span><input type="checkbox" id="nxt-set-conf-del" ${s.confirmBeforeDelete !== false ? 'checked' : ''} /></label>
    `);

    const extGroup = document.createElement('div');
    extGroup.className = 'settings-group';
    extGroup.innerHTML = `
      <h3 class="settings-heading">Extensions</h3>
      <p id="nxt-settings-ext-summary" class="storage-note">0 installed · 0 enabled. Manage permissions in Extensions.</p>
      <div class="settings-actions">
        <button type="button" id="nxt-btn-open-ext" class="action-btn">Open Extensions</button>
        <button type="button" id="nxt-btn-import-ext-set" class="action-btn">Import .nxt</button>
      </div>
    `;
    body.appendChild(extGroup);

    const searchWrap = document.createElement('div');
    searchWrap.className = 'nxt-settings-search-wrap';
    searchWrap.innerHTML = '<input id="nxt-settings-search" class="ide-input" placeholder="Search settings..." aria-label="Search settings" />';
    panel.insertBefore(searchWrap, body);
    searchWrap.querySelector('#nxt-settings-search').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      body.querySelectorAll('.settings-group').forEach((grp) => {
        if (!q) {
          grp.style.display = '';
          grp.querySelectorAll('.setting-row, .setting-toggle').forEach((r) => { r.style.display = ''; });
          return;
        }
        const heading = (grp.querySelector('.settings-heading')?.textContent || '').toLowerCase();
        let hitGroup = heading.includes(q);
        grp.querySelectorAll('.setting-row, .setting-toggle').forEach((r) => {
          const hit = (r.textContent || '').toLowerCase().includes(q) || heading.includes(q);
          r.style.display = hit ? '' : 'none';
          if (hit) hitGroup = true;
        });
        grp.style.display = hitGroup ? '' : 'none';
      });
    });

    const bind = (id, fn) => document.getElementById(id)?.addEventListener('change', fn);
    bind('nxt-set-cursor-style', (e) => apply('cursorStyle', e.target.value));
    bind('nxt-set-folding', (e) => apply('codeFolding', e.target.checked));
    bind('nxt-set-smooth-scroll', (e) => apply('smoothScrolling', e.target.checked));
    bind('nxt-set-accent', (e) => apply('accentColor', e.target.value));
    bind('nxt-set-ed-bg', (e) => apply('customEditorBg', e.target.value));
    bind('nxt-set-sb-bg', (e) => apply('customSidebarBg', e.target.value));
    document.getElementById('nxt-set-reset-colors')?.addEventListener('click', () => {
      delete NXT.state.settings.customEditorBg;
      delete NXT.state.settings.customSidebarBg;
      NXT.state.settings.accentColor = '#007acc';
      document.documentElement.style.removeProperty('--bg-editor');
      document.documentElement.style.removeProperty('--bg-panel');
      document.documentElement.style.removeProperty('--bg-bar');
      extRuntime.clearThemeOverrides();
      NXT.persistSettings();
      NXT.applySettingsToMonaco();
      NXT.showToast('Custom colors reset.', 'info', 1800);
    });
    bind('nxt-set-wm-on', (e) => apply('watermarkEnabled', e.target.checked));
    document.getElementById('nxt-set-wm-op')?.addEventListener('input', (e) => apply('watermarkOpacity', Number(e.target.value)));
    bind('nxt-set-anims', (e) => apply('animationsEnabled', e.target.checked));
    bind('nxt-set-reduced', (e) => apply('reducedMotion', e.target.checked));
    bind('nxt-set-restore', (e) => apply('restoreSession', e.target.checked));
    bind('nxt-set-conf-del', (e) => apply('confirmBeforeDelete', e.target.checked));
    document.getElementById('nxt-btn-clear-ai-chats')?.addEventListener('click', () => {
      aiState.chats = [{ id: NXT.generateId('chat'), title: 'New Chat', createdAt: new Date().toISOString(), messages: [] }];
      aiState.activeChatId = aiState.chats[0].id;
      persistChats();
      renderMessages();
      NXT.showToast('AI conversations cleared.', 'info', 1800);
    });
    document.getElementById('nxt-btn-open-ext')?.addEventListener('click', () => NXT.setActiveSidebarPanel('extensions'));
    document.getElementById('nxt-btn-import-ext-set')?.addEventListener('click', () => {
      NXT.setActiveSidebarPanel('extensions');
      const inp = document.getElementById('nxt-ext-file-input');
      if (inp) { inp.value = ''; inp.click(); }
    });
    updateSettingsExtSummary();
  }

  /* ==========================================================================
     8B. Menu-Accessible Source Control (Git) & Terminal Capabilities Modals
     ========================================================================== */

  const SCM_FS_NAME = 'nxtcode-git-fs';
  const SCM_DIR = '/repo';
  let scmFs = null;
  let scmPfs = null;

  function ensureScmFs() {
    if (!scmFs) {
      scmFs = new LightningFS(SCM_FS_NAME);
      scmPfs = scmFs.promises;
    }
    return { fs: scmFs, pfs: scmPfs };
  }

  async function ensureDirRecursive(pfs, dirPath) {
    const parts = dirPath.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur += `/${part}`;
      try {
        await pfs.mkdir(cur);
      } catch (err) {
        if (err?.code !== 'EEXIST') throw err;
      }
    }
  }

  async function syncWorkspaceToGitFs(pfs) {
    await ensureDirRecursive(pfs, SCM_DIR);
    const nodes = Object.values(NXT.state.workspace.nodes || {}).filter((n) => n.type === 'file');
    for (const f of nodes) {
      const rel = String(NXT.getNodePath(f.id) || f.name).replace(/^\/+/, '');
      if (!rel || rel.startsWith('.git/')) continue;
      const full = `${SCM_DIR}/${rel}`;
      const slashIdx = full.lastIndexOf('/');
      if (slashIdx > SCM_DIR.length) {
        await ensureDirRecursive(pfs, full.slice(0, slashIdx));
      }
      await pfs.writeFile(full, String(NXT.getLiveContent(f.id) ?? ''), 'utf8');
    }
  }

  function statusLabelFromMatrixRow(row) {
    const [, head, workdir, stage] = row;
    if (head === 0 && workdir === 2 && stage === 0) return { label: 'Untracked', cls: 'is-new', staged: false };
    if (head === 0 && workdir === 2 && stage === 2) return { label: 'Staged (New)', cls: 'is-staged', staged: true };
    if (head === 1 && workdir === 2 && stage === 2) return { label: 'Staged (Mod)', cls: 'is-staged', staged: true };
    if (head === 1 && workdir === 2 && stage === 1) return { label: 'Modified', cls: 'is-mod', staged: false };
    if (head === 1 && workdir === 2 && stage === 3) return { label: 'Staged + Mod', cls: 'is-mod', staged: true };
    if (head === 1 && workdir === 0 && stage === 0) return { label: 'Staged (Del)', cls: 'is-staged', staged: true };
    if (head === 1 && workdir === 0 && stage === 1) return { label: 'Deleted', cls: 'is-mod', staged: false };
    return null;
  }

  async function isGitRepoInitialized(fs) {
    try {
      const branch = await git.currentBranch({ fs, dir: SCM_DIR, fullname: false });
      return Boolean(branch || true);
    } catch {
      try {
        await ensureScmFs().pfs.stat(`${SCM_DIR}/.git/HEAD`);
        return true;
      } catch {
        return false;
      }
    }
  }

  function openSourceControlModal() {
    const { fs, pfs } = ensureScmFs();

    const renderScm = async (notice = '', noticeErr = false) => {
      let initialized = false;
      let branch = 'main';
      let changes = [];
      let commits = [];

      try {
        await ensureDirRecursive(pfs, SCM_DIR);
        initialized = await isGitRepoInitialized(fs);
        if (initialized) {
          await syncWorkspaceToGitFs(pfs);
          branch = (await git.currentBranch({ fs, dir: SCM_DIR, fullname: false }).catch(() => 'main')) || 'main';
          const matrix = await git.statusMatrix({ fs, dir: SCM_DIR });
          changes = matrix
            .filter((r) => !String(r[0]).startsWith('.git'))
            .map((r) => ({ filepath: r[0], info: statusLabelFromMatrixRow(r) }))
            .filter((x) => Boolean(x.info));
          commits = await git.log({ fs, dir: SCM_DIR, depth: 8 }).catch(() => []);
        }
      } catch (err) {
        notice = err?.message || 'Git operation error.';
        noticeErr = true;
      }

      const changesHtml = changes.length
        ? changes.map((c) => `
            <div class="nxt-scm-row">
              <span class="nxt-scm-path" title="${esc(c.filepath)}">${esc(c.filepath)}</span>
              <span class="nxt-scm-badge ${c.info.cls}">${esc(c.info.label)}</span>
              ${c.info.staged
                ? `<button type="button" class="action-btn" data-scm-unstage="${esc(c.filepath)}">Unstage</button>`
                : `<button type="button" class="action-btn" data-scm-stage="${esc(c.filepath)}">Stage</button>`}
            </div>`).join('')
        : '<div class="nxt-muted-note" style="padding:6px;">Working tree clean — no uncommitted changes.</div>';

      const commitsHtml = commits.length
        ? commits.map((c) => `
            <div class="nxt-scm-log-item">
              <div><strong>${esc(String(c.commit.message || '').trim())}</strong></div>
              <div class="nxt-ext-meta">${esc(c.oid.slice(0, 7))} · ${esc(c.commit.author?.name || 'Developer')} · ${esc(new Date((c.commit.author?.timestamp || 0) * 1000).toLocaleString())}</div>
            </div>`).join('')
        : '<div class="nxt-muted-note">No commits yet.</div>';

      const bodyHtml = !initialized
        ? `
          <p class="nxt-muted-note">Initialize a local browser Git repository to track workspace changes, stage files, commit snapshots, and browse history (stored locally via IndexedDB).</p>
          <p class="nxt-muted-note" style="margin-top:6px;">Note: Remote push/pull/clone require a CORS-enabled Git proxy server and are not enabled in standalone browser mode.</p>
          ${notice ? `<div class="${noticeErr ? 'nxt-inline-err' : 'nxt-ext-meta'}" style="margin-top:8px;">${esc(notice)}</div>` : ''}
          <div class="modal-actions" style="margin-top:12px;">
            <button type="button" id="nxt-scm-init" class="action-btn action-btn-primary">Initialize Repository</button>
          </div>`
        : `
          <div class="nxt-scm-toolbar">
            <span class="nxt-ext-meta">Branch: <strong>${esc(branch)}</strong></span>
            <button type="button" id="nxt-scm-refresh" class="action-btn">Refresh</button>
            <button type="button" id="nxt-scm-stage-all" class="action-btn">Stage All</button>
          </div>
          ${notice ? `<div class="${noticeErr ? 'nxt-inline-err' : 'nxt-ext-meta'}" style="margin-bottom:8px;">${esc(notice)}</div>` : ''}
          <div class="nxt-scm-section-title">Changes (${changes.length})</div>
          <div class="nxt-scm-list">${changesHtml}</div>
          <div class="nxt-scm-commit-row">
            <input id="nxt-scm-msg" type="text" class="modal-input" placeholder="Commit message..." />
            <button type="button" id="nxt-scm-commit" class="action-btn action-btn-primary">Commit</button>
          </div>
          <div class="nxt-scm-section-title">Recent Commits</div>
          <div class="nxt-scm-list">${commitsHtml}</div>
          <p class="nxt-muted-note" style="margin-top:8px;">Local browser Git powered by isomorphic-git. Remote push/pull require a CORS-enabled Git proxy.</p>`;

      NXT.openModal({
        title: 'Source Control (Local Git)',
        bodyHtml,
        wide: true,
        hideFooter: true,
        onOpen: () => {
          document.getElementById('nxt-scm-init')?.addEventListener('click', async () => {
            try {
              await git.init({ fs, dir: SCM_DIR, defaultBranch: 'main' });
              await syncWorkspaceToGitFs(pfs);
              renderScm('Initialized local Git repository on branch main.');
            } catch (err) { renderScm(formatSafeError(err, 'Git init failed.'), true); }
          });
          document.getElementById('nxt-scm-refresh')?.addEventListener('click', () => renderScm('Status refreshed.'));
          document.getElementById('nxt-scm-stage-all')?.addEventListener('click', async () => {
            try {
              await syncWorkspaceToGitFs(pfs);
              for (const c of changes) {
                if (c.info.label === 'Deleted') await git.remove({ fs, dir: SCM_DIR, filepath: c.filepath });
                else await git.add({ fs, dir: SCM_DIR, filepath: c.filepath });
              }
              renderScm('All workspace changes staged.');
            } catch (err) { renderScm(formatSafeError(err, 'Stage all failed.'), true); }
          });
          document.querySelectorAll('[data-scm-stage]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const fp = btn.getAttribute('data-scm-stage');
              try {
                await git.add({ fs, dir: SCM_DIR, filepath: fp });
                renderScm(`Staged ${fp}`);
              } catch (err) { renderScm(formatSafeError(err, 'Stage failed.'), true); }
            });
          });
          document.querySelectorAll('[data-scm-unstage]').forEach((btn) => {
            btn.addEventListener('click', async () => {
              const fp = btn.getAttribute('data-scm-unstage');
              try {
                await git.resetIndex({ fs, dir: SCM_DIR, filepath: fp });
                renderScm(`Unstaged ${fp}`);
              } catch (err) { renderScm(formatSafeError(err, 'Unstage failed.'), true); }
            });
          });
          document.getElementById('nxt-scm-commit')?.addEventListener('click', async () => {
            const message = String(document.getElementById('nxt-scm-msg')?.value || '').trim();
            if (!message) { renderScm('Enter a commit message first.', true); return; }
            try {
              const sha = await git.commit({
                fs,
                dir: SCM_DIR,
                message,
                author: { name: 'NXT Developer', email: 'developer@local.nxt' },
              });
              renderScm(`Committed ${sha.slice(0, 7)}: ${message}`);
            } catch (err) { renderScm(formatSafeError(err, 'Commit failed.'), true); }
          });
        },
      });
    };

    renderScm();
  }

  function openTerminalInfoModal() {
    NXT.openModal({
      title: 'Terminal & Runtime Capabilities',
      bodyHtml: `
        <p class="nxt-muted-note">NXT Code runs directly inside your browser so your projects stay fast, private, and offline-friendly.</p>
        <div class="nxt-cap-list">
          <div class="nxt-cap-item">
            <strong>HTML, CSS &amp; SVG Live Preview (Available)</strong>
            <span class="nxt-muted-note">Run and inspect responsive layouts, device presets, and inline styles in a sandboxed preview frame.</span>
          </div>
          <div class="nxt-cap-item">
            <strong>JavaScript Console &amp; Sandbox Runner (Available)</strong>
            <span class="nxt-muted-note">Execute JS files and evaluate expressions inside the built-in bottom Console panel (<code>Ctrl+\`</code>).</span>
          </div>
          <div class="nxt-cap-item">
            <strong>Local Git Version Control (Available)</strong>
            <span class="nxt-muted-note">Initialize, stage, commit, and view history locally from <em>View → Source Control (Git)...</em>.</span>
          </div>
          <div class="nxt-cap-item">
            <strong>Native OS Shell &amp; Compilers (Not available in browser)</strong>
            <span class="nxt-muted-note">Bash/PowerShell, npm CLI, Python, C/C++, and Java native runtimes cannot execute directly inside a mobile or desktop web browser without an external remote server.</span>
          </div>
        </div>`,
      confirmLabel: 'Open JS Console',
      cancelLabel: 'Close',
      onConfirm: () => {
        const consoleTab = document.getElementById('tab-console');
        if (consoleTab) consoleTab.click();
        else NXT.setBottomTab?.('console');
      },
    });
  }

  /* ==========================================================================
     9. Boot Everything Cleanly
     ========================================================================== */

  document.querySelectorAll('.activity-btn[data-panel="extensions"]').forEach((btn) => {
    btn.addEventListener('click', () => renderExtensionsPanel());
  });

  addPanelCloseButtons();
  bindEnhancedSearch();
  bindExtensionFilePicker();
  applyStudioVisualSettings(NXT);
  loadCustomFontsFromDb(NXT);
  initModernConsoleControls(NXT);
  const settingsCenter = initCategorizedSettingsCenter({
    NXT,
    getExtSummary: () => {
      const en = extManager.installed.filter((e) => e.enabled).length;
      return `${extManager.installed.length} installed · ${en} enabled. Manage permissions in Extensions.`;
    },
  });
  loadInstalledExtensions();

  // Keep public bridge clean for debugging and automated verification
  window.NXTUpgrade = {
    openSourceControlModal,
    openTerminalInfoModal,
    openAboutModal: () => openAboutModal(NXT),
    settingsCenter,
    extensions: {
      renderExtensionsPanel,
      installExtensionPackage,
      toggleExtensionEnabled,
      toggleExtensionPermission,
      uninstallExtension,
      exportExtensionAsNxt,
      parseNxtPackage,
          getInstalled: () => extManager.installed.slice(),
    },
  };
})();
