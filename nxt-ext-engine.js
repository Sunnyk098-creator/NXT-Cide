/* ==========================================================================
   NXT Code — Official .nxt Extension System, IndexedDB Store & Sandbox Runtime
   - ZIP-compatible .nxt package format:
       Extension-icon.png (PNG, transparent background supported)
       Details.txt        (readable key: value metadata)
       Extension.nce      (versioned JSON schema: format "NXT-NCE", formatVersion 1)
   - Persistent IndexedDB storage ('nxtcode-db' v1): 'extensions' & 'aiVault' stores
   - Controlled runtime: declarative contributions + opaque-origin sandboxed
     iframe worker (sandbox="allow-scripts", NO allow-same-origin, NO eval in main window)
   - Strict per-extension revocable permission checks on every API call
   - Built-in Starter Packs + Sample .nxt Generator for user-created extensions
   ========================================================================== */

import JSZip from 'jszip';

export const NXT_DB_NAME = 'nxtcode-db';
export const NXT_DB_VERSION = 2;
export const STORE_EXTENSIONS = 'extensions';
export const STORE_AI_VAULT = 'aiVault';
export const STORE_CUSTOM_FONTS = 'customFonts';
export const CURRENT_NXT_VERSION = '1.0.0';
export const SUPPORTED_NCE_FORMAT = 'NXT-NCE';
export const SUPPORTED_NCE_VERSION = 1;

export const EXT_CATEGORIES = [
  'All',
  'Themes',
  'Editor Tools',
  'Language Support',
  'Productivity',
  'Preview Tools',
  'UI Customization',
  'Other',
];

export const PERMISSION_DESCRIPTIONS = {
  'editor.read': {
    label: 'Read active file',
    detail: 'Inspect the name, path, language, and contents of the currently open file.',
    sensitive: false,
  },
  'editor.selection': {
    label: 'Read selected text',
    detail: 'Read text currently highlighted by the user in the editor.',
    sensitive: false,
  },
  'editor.write': {
    label: 'Edit active file',
    detail: 'Insert text at the cursor or replace the currently selected range.',
    sensitive: true,
  },
  'editor.createFile': {
    label: 'Create new files',
    detail: 'Create a new file inside the root workspace folder (never overwrites existing files).',
    sensitive: true,
  },
  'editor.openFile': {
    label: 'Open files',
    detail: 'Switch the editor to an existing project file by relative path.',
    sensitive: false,
  },
  'editor.diagnostics': {
    label: 'Read diagnostics',
    detail: 'Read current error and warning messages for the active editor.',
    sensitive: false,
  },
  'ui.addButton': {
    label: 'Add buttons & icons',
    detail: 'Add toolbar, Activity Bar, context menu, or status bar controls.',
    sensitive: false,
  },
  'ui.addPanel': {
    label: 'Add sidebar panel',
    detail: 'Register a custom panel inside the NXT Code sidebar.',
    sensitive: false,
  },
  'ui.notify': {
    label: 'Show notifications',
    detail: 'Display brief toast notifications inside the workspace.',
    sensitive: false,
  },
  'theme.customize': {
    label: 'Customize theme colors',
    detail: 'Apply custom color tokens for editor, sidebar, toolbar, tabs, and accents.',
    sensitive: false,
  },
  'storage.local': {
    label: 'Extension local storage',
    detail: 'Save isolated key-value settings scoped strictly to this extension.',
    sensitive: false,
  },
  'ui.modifyButton': {
    label: 'Customize approved buttons',
    detail: 'Change color, text label, or icon on approved workspace buttons (such as Run).',
    sensitive: false,
  },
  'ui.addMenuItem': {
    label: 'Add menu items',
    detail: 'Add custom commands and actions to extension menus.',
    sensitive: false,
  },
  'font.customize': {
    label: 'Suggest font families',
    detail: 'Apply an approved font family to the editor or interface.',
    sensitive: false,
  },
  'settings.addCategory': {
    label: 'Add extension settings',
    detail: 'Expose extension-specific configuration rows inside Extensions.',
    sensitive: false,
  },
};

const VALID_PERMISSIONS = new Set(Object.keys(PERMISSION_DESCRIPTIONS));
const VALID_CATEGORIES = new Set(EXT_CATEGORIES.filter((c) => c !== 'All'));
const ALLOWED_THEME_KEYS = {
  appBackground: '--bg-app',
  editorBackground: '--bg-editor',
  sidebarBackground: '--bg-panel',
  toolbarBackground: '--bg-bar',
  textColor: '--text-primary',
  mutedTextColor: '--text-muted',
  accentColor: '--accent',
  borderColor: '--border',
  selectionColor: '--bg-active',
  activeTabColor: '--bg-elevated',
  buttonColor: '--accent-hover',
};

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/;
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/i;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/* ==========================================================================
   1. IndexedDB Persistence Layer (with graceful fallback)
   ========================================================================== */

let dbPromise = null;

export function openNxtDb() {
  if (dbPromise) return dbPromise;
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(NXT_DB_NAME, NXT_DB_VERSION);
      req.onupgradeneeded = (ev) => {
        const db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_EXTENSIONS)) {
          db.createObjectStore(STORE_EXTENSIONS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_AI_VAULT)) {
          db.createObjectStore(STORE_AI_VAULT, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_CUSTOM_FONTS)) {
          db.createObjectStore(STORE_CUSTOM_FONTS, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

export async function idbGet(storeName, key) {
  const db = await openNxtDb();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbPut(storeName, value) {
  const db = await openNxtDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).put(value);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbDelete(storeName, key) {
  const db = await openNxtDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const req = tx.objectStore(storeName).delete(key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbGetAll(storeName) {
  const db = await openNxtDb();
  if (!db) return [];
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error);
    } catch (err) {
      reject(err);
    }
  });
}

/* ==========================================================================
   2. Safe Pure-JS PNG Icon Generator (Transparent RGBA, Zero Canvas/DOM Dep)
   ========================================================================== */

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
    return btoa(bin);
  }
  return globalThis.Buffer.from(arr).toString('base64');
}

function hexToRgb(hex) {
  const clean = String(hex || '#007acc').replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) || 0,
    parseInt(clean.slice(2, 4), 16) || 122,
    parseInt(clean.slice(4, 6), 16) || 204,
  ];
}

// Lightweight uncompressed PNG writer (works in both Node & browser with zero dependencies)
function adler32(data) {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i += 1) {
    a = (a + data[i]) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32Bytes(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(n) {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}

function concatBytes(parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function pngChunk(type, data) {
  const t = new TextEncoder().encode(type);
  const body = concatBytes([t, data]);
  return concatBytes([u32be(data.length), t, data, u32be(crc32Bytes(body))]);
}

function zlibStore(raw) {
  const blocks = [new Uint8Array([0x78, 0x01])];
  const maxBlock = 65535;
  for (let i = 0; i < raw.length; i += maxBlock) {
    const end = Math.min(raw.length, i + maxBlock);
    const len = end - i;
    const isLast = end === raw.length ? 1 : 0;
    const nlen = (~len) & 0xffff;
    blocks.push(new Uint8Array([isLast, len & 255, (len >>> 8) & 255, nlen & 255, (nlen >>> 8) & 255]));
    blocks.push(raw.subarray(i, end));
  }
  blocks.push(u32be(adler32(raw)));
  return concatBytes(blocks);
}

/**
 * Generates a crisp 96x96 transparent-corner rounded-tile PNG icon with geometric glyph.
 * glyph: 'theme' | 'code' | 'bolt' | 'eye' | 'spark' | 'grid'
 */
export function generateExtensionIconPng(accentHex = '#007acc', glyph = 'grid') {
  const size = 96;
  const [r, g, b] = hexToRgb(accentHex);
  const raw = new Uint8Array(size * (size * 4 + 1));
  const rad = 20;
  const pad = 6;

  const insideRounded = (x, y) => {
    const dx = Math.max(pad + rad - x, 0, x - (size - 1 - pad - rad));
    const dy = Math.max(pad + rad - y, 0, y - (size - 1 - pad - rad));
    return (dx * dx + dy * dy) <= rad * rad;
  };

  const inGlyph = (nx, ny) => {
    // Normalized coords -1..1
    if (glyph === 'theme') {
      const outer = (nx * nx + ny * ny) < 0.34;
      const hole = (nx - 0.18) ** 2 + (ny + 0.18) ** 2 < 0.05;
      return outer && !hole;
    }
    if (glyph === 'code') {
      const left = Math.abs(Math.abs(ny) - (-nx - 0.12)) < 0.09 && nx < -0.05 && nx > -0.62 && Math.abs(ny) < 0.44;
      const right = Math.abs(Math.abs(ny) - (nx - 0.12)) < 0.09 && nx > 0.05 && nx < 0.62 && Math.abs(ny) < 0.44;
      return left || right;
    }
    if (glyph === 'bolt') {
      const top = ny >= -0.58 && ny <= 0.04 && Math.abs(nx - (-ny * 0.42 - 0.04)) < 0.16;
      const bot = ny >= -0.04 && ny <= 0.58 && Math.abs(nx - (-ny * 0.42 + 0.1)) < 0.16;
      return top || bot;
    }
    if (glyph === 'eye') {
      const lens = (nx * nx) / 0.36 + (ny * ny) / 0.14 < 1 && (nx * nx) / 0.25 + (ny * ny) / 0.08 > 0.85;
      const pupil = nx * nx + ny * ny < 0.032;
      return lens || pupil;
    }
    if (glyph === 'spark') {
      return Math.pow(Math.abs(nx), 0.55) + Math.pow(Math.abs(ny), 0.55) < 0.82;
    }
    // default 'grid'
    const sq = (cx, cy) => Math.abs(nx - cx) < 0.19 && Math.abs(ny - cy) < 0.19;
    return sq(-0.27, -0.27) || sq(0.27, -0.27) || sq(-0.27, 0.27) || (Math.abs(nx - 0.27) < 0.07 && Math.abs(ny - 0.27) < 0.21) || (Math.abs(ny - 0.27) < 0.07 && Math.abs(nx - 0.27) < 0.21);
  };

  for (let y = 0; y < size; y += 1) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x += 1) {
      const p = row + 1 + x * 4;
      if (!insideRounded(x, y)) {
        raw[p + 3] = 0;
        continue;
      }
      const nx = (x - size / 2) / (size * 0.42);
      const ny = (y - size / 2) / (size * 0.42);
      const shade = 1 - ((y - pad) / size) * 0.28;
      if (inGlyph(nx, ny)) {
        raw[p] = 248;
        raw[p + 1] = 250;
        raw[p + 2] = 252;
        raw[p + 3] = 255;
      } else {
        raw[p] = Math.round(r * shade);
        raw[p + 1] = Math.round(g * shade);
        raw[p + 2] = Math.round(b * shade);
        raw[p + 3] = 255;
      }
    }
  }

  const ihdr = concatBytes([u32be(size), u32be(size), new Uint8Array([8, 6, 0, 0, 0])]);
  return concatBytes([
    new Uint8Array(PNG_MAGIC),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlibStore(raw)),
    pngChunk('IEND', new Uint8Array(0)),
  ]);
}

/* ==========================================================================
   3. Official .nxt Archive Parser, Validator & Packager
   ========================================================================== */

export function parseDetailsTxt(rawText) {
  const out = {};
  const lines = String(rawText || '').split(/\r?\n/);
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (!val) continue;
    if (key === 'extension name' || key === 'name') out.name = val;
    else if (key === 'version') out.version = val;
    else if (key === 'author') out.author = val;
    else if (key === 'description') out.description = val;
    else if (key === 'category') out.category = val;
    else if (key === 'entry file' || key === 'entry') out.entryFile = val;
    else if (key === 'minimum nxt version' || key === 'min nxt version') out.minNxtVersion = val;
  }
  return out;
}

export function formatDetailsTxt(manifest) {
  return [
    `Extension Name: ${manifest.name}`,
    `Version: ${manifest.version}`,
    `Author: ${manifest.author}`,
    `Description: ${manifest.description || ''}`,
    `Category: ${manifest.category}`,
    `Entry File: Extension.nce`,
    `Minimum NXT Version: ${manifest.minNxtVersion || CURRENT_NXT_VERSION}`,
  ].join('\n');
}

function compareSemver(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

function isValidPngBytes(bytes) {
  if (!bytes || bytes.length < 24) return false;
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC[i]) return false;
  }
  return true;
}

function sanitizeThemeTokens(tokens) {
  if (!tokens || typeof tokens !== 'object') return null;
  const clean = {};
  for (const [k, v] of Object.entries(tokens)) {
    if (ALLOWED_THEME_KEYS[k] && typeof v === 'string' && HEX_COLOR_RE.test(v.trim())) {
      clean[k] = v.trim();
    }
  }
  return Object.keys(clean).length ? clean : null;
}

export function validateNcePayload(nceObj) {
  const errors = [];
  if (!nceObj || typeof nceObj !== 'object' || Array.isArray(nceObj)) {
    return { ok: false, errors: ['Extension.nce must contain a valid JSON object.'] };
  }
  if (nceObj.format !== SUPPORTED_NCE_FORMAT) {
    errors.push(`Unsupported format "${String(nceObj.format || '')}". Expected "${SUPPORTED_NCE_FORMAT}".`);
  }
  if (nceObj.formatVersion !== SUPPORTED_NCE_VERSION) {
    errors.push(`Unsupported formatVersion (${String(nceObj.formatVersion)}). This version of NXT Code supports formatVersion ${SUPPORTED_NCE_VERSION}.`);
  }

  const m = nceObj.manifest;
  if (!m || typeof m !== 'object') {
    errors.push('Missing required "manifest" object in Extension.nce.');
    return { ok: false, errors };
  }
  if (!m.id || typeof m.id !== 'string' || !SAFE_ID_RE.test(m.id)) {
    errors.push('Manifest "id" must be 2–64 alphanumeric characters (dots, dashes, or underscores allowed).');
  }
  if (!m.name || typeof m.name !== 'string' || m.name.trim().length < 2) {
    errors.push('Manifest "name" is required.');
  }
  if (!m.version || typeof m.version !== 'string') {
    errors.push('Manifest "version" is required.');
  }
  if (!m.author || typeof m.author !== 'string') {
    errors.push('Manifest "author" is required.');
  }
  if (m.minNxtVersion && compareSemver(m.minNxtVersion, CURRENT_NXT_VERSION) > 0) {
    errors.push(`Extension requires NXT Code ${m.minNxtVersion} or newer (current: ${CURRENT_NXT_VERSION}).`);
  }

  const category = VALID_CATEGORIES.has(m.category) ? m.category : 'Other';
  const rawPerms = Array.isArray(m.permissions) ? m.permissions : [];
  const unknownPerms = rawPerms.filter((p) => !VALID_PERMISSIONS.has(p));
  if (unknownPerms.length) {
    errors.push(`Unknown permission(s) requested: ${unknownPerms.join(', ')}.`);
  }
  const permissions = [...new Set(rawPerms.filter((p) => VALID_PERMISSIONS.has(p)))];

  // Validate declarative contributions
  const rawContrib = (nceObj.contributions && typeof nceObj.contributions === 'object') ? nceObj.contributions : {};
  const commands = Array.isArray(rawContrib.commands)
    ? rawContrib.commands
      .filter((c) => c && typeof c.id === 'string' && typeof c.title === 'string')
      .map((c) => ({
        id: c.id.trim().slice(0, 64),
        title: c.title.trim().slice(0, 64),
        insertText: typeof c.insertText === 'string' ? c.insertText.slice(0, 8000) : '',
        createFile: c.createFile && typeof c.createFile.name === 'string'
          ? { name: c.createFile.name.trim().slice(0, 64), content: String(c.createFile.content || '').slice(0, 20000) }
          : null,
        notify: typeof c.notify === 'string' ? c.notify.slice(0, 200) : '',
      }))
    : [];

  const buttons = Array.isArray(rawContrib.buttons)
    ? rawContrib.buttons
      .filter((b) => b && typeof b.label === 'string')
      .slice(0, 6)
      .map((b) => ({
        id: String(b.id || b.label).trim().slice(0, 48),
        label: b.label.trim().slice(0, 24),
        title: String(b.title || b.label).trim().slice(0, 80),
        location: ['toolbar', 'activityBar', 'statusBar'].includes(b.location) ? b.location : 'toolbar',
        command: typeof b.command === 'string' ? b.command.trim() : '',
        panelId: typeof b.panelId === 'string' ? b.panelId.trim() : '',
        accent: typeof b.accent === 'string' && HEX_COLOR_RE.test(b.accent) ? b.accent : '',
      }))
    : [];

  const themes = Array.isArray(rawContrib.themes)
    ? rawContrib.themes
      .filter((t) => t && typeof t.name === 'string')
      .map((t) => ({
        id: String(t.id || t.name).trim().slice(0, 48),
        name: t.name.trim().slice(0, 48),
        type: t.type === 'light' ? 'light' : 'dark',
        colors: sanitizeThemeTokens(t.colors),
      }))
      .filter((t) => t.colors)
    : [];

  const panels = Array.isArray(rawContrib.panels)
    ? rawContrib.panels
      .filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string')
      .slice(0, 3)
      .map((p) => ({
        id: p.id.trim().slice(0, 48),
        title: p.title.trim().slice(0, 40),
        description: String(p.description || '').trim().slice(0, 200),
      }))
    : [];

  const settings = Array.isArray(rawContrib.settings)
    ? rawContrib.settings
      .filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string')
      .slice(0, 12)
      .map((s) => ({
        key: s.key.trim().slice(0, 48),
        label: s.label.trim().slice(0, 64),
        type: s.type === 'boolean' ? 'boolean' : s.type === 'number' ? 'number' : 'string',
        default: s.default ?? (s.type === 'boolean' ? false : ''),
      }))
    : [];

  const contextMenu = Array.isArray(rawContrib.contextMenu)
    ? rawContrib.contextMenu
      .filter((c) => c && typeof c.label === 'string' && typeof c.command === 'string')
      .slice(0, 6)
      .map((c) => ({ label: c.label.trim().slice(0, 40), command: c.command.trim().slice(0, 64) }))
    : [];

  const ALLOWED_BTN_TARGETS = new Set(['run', 'save']);
  const buttonOverrides = Array.isArray(rawContrib.buttonOverrides)
    ? rawContrib.buttonOverrides
      .filter((o) => o && typeof o.target === 'string' && ALLOWED_BTN_TARGETS.has(o.target.trim().toLowerCase()))
      .slice(0, 6)
      .map((o) => {
        const entry = { target: o.target.trim().toLowerCase() };
        if (typeof o.color === 'string' && HEX_COLOR_RE.test(o.color.trim())) entry.color = o.color.trim();
        if (typeof o.textColor === 'string' && HEX_COLOR_RE.test(o.textColor.trim())) entry.textColor = o.textColor.trim();
        if (typeof o.label === 'string' && o.label.trim()) entry.label = o.label.trim().slice(0, 18);
        return entry;
      })
    : [];

  if (errors.length) return { ok: false, errors };

  return {
    ok: true,
    nce: {
      format: SUPPORTED_NCE_FORMAT,
      formatVersion: SUPPORTED_NCE_VERSION,
      manifest: {
        id: m.id.trim(),
        name: m.name.trim(),
        version: m.version.trim(),
        author: m.author.trim(),
        description: String(m.description || '').trim(),
        category,
        minNxtVersion: String(m.minNxtVersion || CURRENT_NXT_VERSION).trim(),
        permissions,
      },
      activationEvents: Array.isArray(nceObj.activationEvents)
        ? nceObj.activationEvents.filter((e) => typeof e === 'string').slice(0, 8)
        : ['onStartup'],
      contributions: { commands, buttons, themes, panels, settings, contextMenu, buttonOverrides },
      source: {
        main: nceObj.source && typeof nceObj.source.main === 'string'
          ? nceObj.source.main.slice(0, 64000)
          : '',
      },
      aiConfig: nceObj.aiConfig && typeof nceObj.aiConfig === 'object' ? {
        suggestedProvider: typeof nceObj.aiConfig.suggestedProvider === 'string' ? nceObj.aiConfig.suggestedProvider : '',
        systemPromptHint: typeof nceObj.aiConfig.systemPromptHint === 'string' ? nceObj.aiConfig.systemPromptHint.slice(0, 1200) : '',
      } : null,
    },
  };
}

function findZipEntryCaseInsensitive(zip, targetName) {
  const lower = targetName.toLowerCase();
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  // Exact root match first
  const exact = entries.find((f) => f.name.toLowerCase() === lower);
  if (exact) return exact;
  // Single nested folder wrapper match (e.g., MyExt/Extension.nce)
  const nested = entries.find((f) => {
    const parts = f.name.split('/').filter(Boolean);
    return parts.length === 2 && parts[1].toLowerCase() === lower;
  });
  return nested || null;
}

/**
 * Parses and strictly validates a .nxt ZIP archive (ArrayBuffer / Uint8Array / Blob / File).
 */
export async function parseNxtPackage(input) {
  let zip;
  try {
    zip = await JSZip.loadAsync(input);
  } catch {
    return { ok: false, errors: ['File is not a valid .nxt (ZIP-compatible) archive.'] };
  }

  const iconEntry = findZipEntryCaseInsensitive(zip, 'Extension-icon.png');
  const detailsEntry = findZipEntryCaseInsensitive(zip, 'Details.txt');
  const nceEntry = findZipEntryCaseInsensitive(zip, 'Extension.nce');

  const missing = [];
  if (!iconEntry) missing.push('Extension-icon.png');
  if (!detailsEntry) missing.push('Details.txt');
  if (!nceEntry) missing.push('Extension.nce');
  if (missing.length) {
    return {
      ok: false,
      errors: [`Missing required file(s) inside .nxt package: ${missing.join(', ')}.`],
    };
  }

  const iconBytes = await iconEntry.async('uint8array');
  if (!isValidPngBytes(iconBytes)) {
    return { ok: false, errors: ['Extension-icon.png is not a valid PNG image file.'] };
  }
  if (iconBytes.length > 512 * 1024) {
    return { ok: false, errors: ['Extension-icon.png exceeds the 512 KB package icon limit.'] };
  }

  const detailsText = await detailsEntry.async('string');
  const details = parseDetailsTxt(detailsText);
  if (!details.name && !details.version) {
    return { ok: false, errors: ['Details.txt is empty or missing required metadata fields (Extension Name, Version).'] };
  }

  const nceRaw = await nceEntry.async('string');
  let nceObj;
  try {
    nceObj = JSON.parse(nceRaw);
  } catch (err) {
    return { ok: false, errors: [`Extension.nce contains invalid JSON: ${err.message}`] };
  }

  const validation = validateNcePayload(nceObj);
  if (!validation.ok) return validation;

  const { nce } = validation;
  // Backfill description from Details.txt if omitted in manifest
  if (!nce.manifest.description && details.description) {
    nce.manifest.description = details.description;
  }

  const iconDataUrl = `data:image/png;base64,${bytesToBase64(iconBytes)}`;

  return {
    ok: true,
    pkg: {
      id: nce.manifest.id,
      iconDataUrl,
      detailsText,
      details,
      nce,
    },
  };
}

/**
 * Packs an extension record back into a valid downloadable .nxt ZIP Blob/Uint8Array.
 */
export async function buildNxtPackageBytes({ iconPngBytes, detailsText, nce }) {
  const zip = new JSZip();
  zip.file('Extension-icon.png', iconPngBytes);
  zip.file('Details.txt', detailsText || formatDetailsTxt(nce.manifest));
  zip.file('Extension.nce', JSON.stringify(nce, null, 2));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function dataUrlToUint8Array(dataUrl) {
  const b64 = String(dataUrl || '').split(',')[1] || '';
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(globalThis.Buffer.from(b64, 'base64'));
}

/* ==========================================================================
   4. Built-in Starter Packs & Sample .nxt Templates
   ========================================================================== */

export function getBuiltInCatalog() {
  const packs = [
    {
      id: 'nxt.theme.midnight-carbon',
      name: 'Midnight Carbon Theme',
      version: '1.0.0',
      author: 'NXT Studio',
      category: 'Themes',
      description: 'Deep carbon editor canvas with crisp steel borders and electric sky accents.',
      accent: '#38bdf8',
      glyph: 'theme',
      permissions: ['theme.customize', 'ui.notify'],
      contributions: {
        themes: [
          {
            id: 'midnight-carbon',
            name: 'Midnight Carbon',
            type: 'dark',
            colors: {
              appBackground: '#101318',
              editorBackground: '#141820',
              sidebarBackground: '#0d1015',
              toolbarBackground: '#101318',
              textColor: '#e2e8f0',
              mutedTextColor: '#8b9bb4',
              accentColor: '#38bdf8',
              borderColor: '#242c3a',
              selectionColor: '#1e3a5f',
              activeTabColor: '#1b2230',
              buttonColor: '#0284c7',
            },
          },
        ],
        commands: [
          { id: 'notify', title: 'About Midnight Carbon', notify: 'Midnight Carbon theme is active.' },
        ],
        buttons: [],
        panels: [],
        settings: [],
        contextMenu: [],
      },
      sourceMain: '',
    },
    {
      id: 'nxt.tool.html-boilerplate',
      name: 'Quick HTML5 Starter',
      version: '1.0.0',
      author: 'NXT Studio',
      category: 'Editor Tools',
      description: 'Adds a one-tap toolbar button to insert a clean responsive HTML5 boilerplate.',
      accent: '#f97316',
      glyph: 'code',
      permissions: ['editor.write', 'ui.addButton', 'ui.notify'],
      contributions: {
        commands: [
          {
            id: 'insert-html5',
            title: 'Insert HTML5 Boilerplate',
            insertText: `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8" />\n  <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n  <title>My App</title>\n</head>\n<body>\n  <main>\n    <h1>Hello NXT Code</h1>\n  </main>\n</body>\n</html>\n`,
            notify: 'Inserted HTML5 boilerplate.',
          },
        ],
        buttons: [
          {
            id: 'html5-btn',
            label: 'HTML5',
            title: 'Insert HTML5 Boilerplate',
            location: 'toolbar',
            command: 'insert-html5',
            accent: '#f97316',
          },
        ],
        themes: [],
        panels: [],
        settings: [],
        contextMenu: [
          { label: 'Insert HTML5 Boilerplate', command: 'insert-html5' },
        ],
      },
      sourceMain: '',
    },
    {
      id: 'nxt.preview.file-stats',
      name: 'Active File Inspector',
      version: '1.0.0',
      author: 'NXT Studio',
      category: 'Productivity',
      description: 'Adds a sidebar panel and status item that inspect lines, words, and diagnostics via the sandboxed API.',
      accent: '#10b981',
      glyph: 'eye',
      permissions: ['editor.read', 'editor.diagnostics', 'ui.addButton', 'ui.addPanel', 'ui.notify'],
      contributions: {
        commands: [
          { id: 'inspect', title: 'Inspect Active File' },
        ],
        buttons: [
          { id: 'stats-rail', label: 'Stats', title: 'Active File Inspector', location: 'activityBar', panelId: 'inspector', accent: '#10b981' },
          { id: 'stats-status', label: 'File Stats', title: 'Inspect active file', location: 'statusBar', command: 'inspect' },
        ],
        panels: [
          { id: 'inspector', title: 'File Inspector', description: 'Live sandboxed metrics for your active file.' },
        ],
        themes: [],
        settings: [],
        contextMenu: [],
      },
      sourceMain: `
        nxt.onCommand('inspect', async () => {
          const file = await nxt.editor.readActiveFile();
          const diags = await nxt.editor.getDiagnostics();
          if (!file) {
            nxt.ui.notify('Open a file first to inspect it.');
            return;
          }
          const lines = file.content.split('\\n').length;
          const words = file.content.trim() ? file.content.trim().split(/\\s+/).length : 0;
          nxt.ui.setPanelContent('inspector', file.name + '\\nLanguage: ' + file.language + '\\nLines: ' + lines + '\\nWords: ' + words + '\\nChars: ' + file.content.length + '\\nDiagnostics: ' + diags.length);
          nxt.ui.notify(file.name + ': ' + lines + ' lines, ' + words + ' words.');
        });
        nxt.onActivate(async () => {
          const file = await nxt.editor.readActiveFile();
          if (!file) {
            nxt.ui.setPanelContent('inspector', 'Open a file and tap Inspect Active File.');
            return;
          }
          const lines = file.content.split('\\n').length;
          const words = file.content.trim() ? file.content.trim().split(/\\s+/).length : 0;
          nxt.ui.setPanelContent('inspector', file.name + '\\nLanguage: ' + file.language + '\\nLines: ' + lines + '\\nWords: ' + words + '\\nChars: ' + file.content.length);
        });
      `.trim(),
    },
    {
      id: 'nxt.theme.forest-emerald',
      name: 'Emerald Terminal Theme',
      version: '1.0.0',
      author: 'NXT Studio',
      category: 'Themes',
      description: 'Low-glare charcoal canvas with subtle emerald accents for long night sessions.',
      accent: '#22c55e',
      glyph: 'spark',
      permissions: ['theme.customize'],
      contributions: {
        themes: [
          {
            id: 'emerald-terminal',
            name: 'Emerald Terminal',
            type: 'dark',
            colors: {
              appBackground: '#141916',
              editorBackground: '#181e1a',
              sidebarBackground: '#121614',
              toolbarBackground: '#141916',
              textColor: '#d9e6dc',
              mutedTextColor: '#7d9382',
              accentColor: '#22c55e',
              borderColor: '#26332a',
              selectionColor: '#1f3b29',
              activeTabColor: '#202a23',
              buttonColor: '#16a34a',
            },
          },
        ],
        commands: [],
        buttons: [],
        panels: [],
        settings: [],
        contextMenu: [],
      },
      sourceMain: '',
    },
  ];

  return packs.map((p) => {
    const iconBytes = generateExtensionIconPng(p.accent, p.glyph);
    const nce = {
      format: SUPPORTED_NCE_FORMAT,
      formatVersion: SUPPORTED_NCE_VERSION,
      manifest: {
        id: p.id,
        name: p.name,
        version: p.version,
        author: p.author,
        description: p.description,
        category: p.category,
        minNxtVersion: CURRENT_NXT_VERSION,
        permissions: p.permissions,
      },
      activationEvents: ['onStartup'],
      contributions: p.contributions,
      source: { main: p.sourceMain || '' },
    };
    return {
      id: p.id,
      origin: 'builtin',
      iconDataUrl: `data:image/png;base64,${bytesToBase64(iconBytes)}`,
      detailsText: formatDetailsTxt(nce.manifest),
      nce,
    };
  });
}

export async function generateSampleNxtPackage(kind = 'button') {
  if (kind === 'theme') {
    const iconBytes = generateExtensionIconPng('#a855f7', 'theme');
    const nce = {
      format: SUPPORTED_NCE_FORMAT,
      formatVersion: SUPPORTED_NCE_VERSION,
      manifest: {
        id: 'community.theme.plum-slate',
        name: 'Plum Slate Custom Theme',
        version: '1.0.0',
        author: 'NXT Creator',
        description: 'Sample theme .nxt extension customizing editor background, borders, and accent color.',
        category: 'Themes',
        minNxtVersion: CURRENT_NXT_VERSION,
        permissions: ['theme.customize', 'ui.notify'],
      },
      activationEvents: ['onStartup'],
      contributions: {
        themes: [{
          id: 'plum-slate',
          name: 'Plum Slate',
          type: 'dark',
          colors: {
            appBackground: '#17151f',
            editorBackground: '#1b1824',
            sidebarBackground: '#14121b',
            toolbarBackground: '#17151f',
            textColor: '#e6e1f0',
            mutedTextColor: '#988fb0',
            accentColor: '#a855f7',
            borderColor: '#2e293d',
            selectionColor: '#36274f',
            activeTabColor: '#242031',
            buttonColor: '#9333ea',
          },
        }],
        commands: [{ id: 'hello', title: 'Apply Greeting', notify: 'Plum Slate theme loaded!' }],
        buttons: [],
        panels: [],
        settings: [],
        contextMenu: [],
      },
      source: { main: '' },
    };
    const bytes = await buildNxtPackageBytes({ iconPngBytes: iconBytes, detailsText: formatDetailsTxt(nce.manifest), nce });
    return { fileName: 'Plum-Slate-Theme.nxt', bytes };
  }

  // Default: interactive sandboxed toolbar button + panel sample
  const iconBytes = generateExtensionIconPng('#0ea5e9', 'bolt');
  const nce = {
    format: SUPPORTED_NCE_FORMAT,
    formatVersion: SUPPORTED_NCE_VERSION,
    manifest: {
      id: 'community.tool.snippet-helper',
      name: 'Snippet Helper Sample',
      version: '1.0.0',
      author: 'NXT Creator',
      description: 'Sample .nxt extension showing how to add a toolbar button, panel, and sandboxed editor action.',
      category: 'Editor Tools',
      minNxtVersion: CURRENT_NXT_VERSION,
      permissions: ['editor.read', 'editor.write', 'ui.addButton', 'ui.addPanel', 'ui.notify', 'storage.local'],
    },
    activationEvents: ['onStartup'],
    contributions: {
      commands: [{ id: 'stamp-header', title: 'Insert File Header Comment' }],
      buttons: [
        { id: 'stamp-btn', label: 'Stamp', title: 'Insert file header comment', location: 'toolbar', command: 'stamp-header', accent: '#0ea5e9' },
        { id: 'sample-panel-btn', label: 'Helper', title: 'Open Snippet Helper Panel', location: 'activityBar', panelId: 'helper' },
      ],
      panels: [
        { id: 'helper', title: 'Snippet Helper', description: 'Built with the official NXT .nxt extension API.' },
      ],
      themes: [],
      settings: [
        { key: 'authorTag', label: 'Header Author Name', type: 'string', default: 'Developer' },
      ],
      contextMenu: [{ label: 'Insert Header Stamp', command: 'stamp-header' }],
    },
    source: {
      main: `
        nxt.onCommand('stamp-header', async () => {
          const active = await nxt.editor.readActiveFile();
          const name = active ? active.name : 'untitled';
          const date = new Date().toISOString().slice(0, 10);
          await nxt.editor.insertText('/* ' + name + ' — updated ' + date + ' */\\n');
          nxt.ui.notify('Inserted header for ' + name);
        });
        nxt.onActivate(async () => {
          nxt.ui.setPanelContent('helper', 'Tap the Stamp button in the toolbar to insert a dated header comment into your active file.');
        });
      `.trim(),
    },
  };
  const bytes = await buildNxtPackageBytes({ iconPngBytes: iconBytes, detailsText: formatDetailsTxt(nce.manifest), nce });
  return { fileName: 'Snippet-Helper-Sample.nxt', bytes };
}

/* ==========================================================================
   5. Sandboxed Extension Runtime (Opaque-Origin Iframe Worker + Permission Gate)
   ========================================================================== */

const WORKER_BOOTSTRAP_SRC = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; connect-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; object-src 'none'; base-uri 'none'; form-action 'none'"></head>
<body><script>
(function(){
  var extId = '';
  var nonce = '';
  var seq = 0;
  var pending = {};
  var cmdHandlers = {};
  var activateHandler = null;

  function call(method, payload) {
    return new Promise(function(resolve, reject) {
      var id = 'req_' + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      parent.postMessage({ source: 'nxt-ext-worker', extId: extId, nonce: nonce, id: id, method: method, payload: payload || {} }, '*');
      setTimeout(function() {
        if (pending[id]) {
          delete pending[id];
          reject(new Error('Extension API request timed out: ' + method));
        }
      }, 6000);
    });
  }

  var nxtApi = {
    editor: {
      readActiveFile: function() { return call('editor.readActiveFile'); },
      getSelection: function() { return call('editor.getSelection'); },
      insertText: function(text) { return call('editor.insertText', { text: String(text || '') }); },
      replaceSelection: function(text) { return call('editor.replaceSelection', { text: String(text || '') }); },
      createFile: function(name, content) { return call('editor.createFile', { name: String(name || ''), content: String(content || '') }); },
      openFile: function(path) { return call('editor.openFile', { path: String(path || '') }); },
      getDiagnostics: function() { return call('editor.getDiagnostics'); },
    },
    ui: {
      notify: function(message, type) { return call('ui.notify', { message: String(message || ''), type: type || 'info' }); },
      setPanelContent: function(panelId, text) { return call('ui.setPanelContent', { panelId: String(panelId || ''), text: String(text || '') }); },
    },
    storage: {
      get: function(key) { return call('storage.get', { key: String(key || '') }); },
      set: function(key, value) { return call('storage.set', { key: String(key || ''), value: value }); },
    },
    onCommand: function(cmdId, fn) { if (typeof fn === 'function') cmdHandlers[String(cmdId)] = fn; },
    onActivate: function(fn) { if (typeof fn === 'function') activateHandler = fn; },
  };

  window.addEventListener('message', function(ev) {
    var msg = ev.data;
    if (!msg || msg.source !== 'nxt-host') return;
    if (msg.type === 'init') {
      extId = msg.extId;
      nonce = msg.nonce;
      try {
        var run = new Function('nxt', String(msg.code || ''));
        run(nxtApi);
        if (activateHandler) Promise.resolve(activateHandler()).catch(function(e){ call('ui.notify', { message: 'Extension error: ' + (e && e.message || e), type: 'error' }); });
        parent.postMessage({ source: 'nxt-ext-worker', extId: extId, nonce: nonce, type: 'ready' }, '*');
      } catch (err) {
        parent.postMessage({ source: 'nxt-ext-worker', extId: extId, nonce: nonce, type: 'error', error: String(err && err.message || err) }, '*');
      }
      return;
    }
    if (msg.nonce !== nonce) return;
    if (msg.type === 'reply' && pending[msg.id]) {
      var p = pending[msg.id];
      delete pending[msg.id];
      if (msg.ok) p.resolve(msg.result);
      else p.reject(new Error(msg.error || 'Permission denied'));
      return;
    }
    if (msg.type === 'command') {
      var fn = cmdHandlers[msg.commandId];
      if (fn) {
        Promise.resolve(fn(msg.args || {})).catch(function(e){
          call('ui.notify', { message: 'Command error: ' + (e && e.message || e), type: 'error' });
        });
      }
    }
  });
})();
</script></body></html>`;

export function createExtensionRuntime({ host, onStateChanged }) {
  const workers = new Map(); // extId -> { iframe, nonce, ext }
  const activePanelContent = new Map(); // `${extId}:${panelId}` -> text
  let activeThemeExtId = null;
  let appliedThemeVars = [];

  function hasPermission(ext, perm) {
    const granted = Array.isArray(ext.grantedPermissions) ? ext.grantedPermissions : [];
    const revoked = Array.isArray(ext.revokedPermissions) ? ext.revokedPermissions : [];
    return granted.includes(perm) && !revoked.includes(perm);
  }

  function clearThemeOverrides() {
    const root = document.documentElement;
    for (const cssVar of appliedThemeVars) root.style.removeProperty(cssVar);
    appliedThemeVars = [];
    activeThemeExtId = null;
    host.applyThemeAndAppearance();
  }

  function applyExtensionTheme(ext) {
    if (!hasPermission(ext, 'theme.customize')) {
      host.showToast(`${ext.nce.manifest.name}: "Customize theme colors" permission is revoked.`, 'warning');
      return false;
    }
    const theme = ext.nce.contributions.themes?.[0];
    if (!theme || !theme.colors) return false;
    clearThemeOverrides();
    const root = document.documentElement;
    for (const [k, hex] of Object.entries(theme.colors)) {
      const cssVar = ALLOWED_THEME_KEYS[k];
      if (cssVar && HEX_COLOR_RE.test(hex)) {
        root.style.setProperty(cssVar, hex);
        appliedThemeVars.push(cssVar);
      }
    }
    activeThemeExtId = ext.id;
    host.showToast(`Applied theme: ${theme.name}`, 'success', 2000);
    return true;
  }

  function executeDeclarativeCommand(ext, cmdId) {
    const cmd = (ext.nce.contributions.commands || []).find((c) => c.id === cmdId);
    if (cmd) {
      if (cmd.insertText) {
        if (!hasPermission(ext, 'editor.write')) {
          host.showToast(`Permission denied: "${ext.nce.manifest.name}" needs Edit active file.`, 'warning');
          return;
        }
        host.insertTextAtCursor(cmd.insertText);
      }
      if (cmd.createFile) {
        if (!hasPermission(ext, 'editor.createFile')) {
          host.showToast(`Permission denied: "${ext.nce.manifest.name}" needs Create new files.`, 'warning');
          return;
        }
        try {
          host.createWorkspaceFile(cmd.createFile.name, cmd.createFile.content);
        } catch (err) {
          host.showToast(err.message, 'warning');
        }
      }
      if (cmd.notify && hasPermission(ext, 'ui.notify')) {
        host.showToast(cmd.notify, 'info', 2200);
      }
    }

    // Forward to sandboxed iframe worker if running
    const worker = workers.get(ext.id);
    if (worker && worker.iframe && worker.iframe.contentWindow) {
      worker.iframe.contentWindow.postMessage({
        source: 'nxt-host',
        nonce: worker.nonce,
        type: 'command',
        commandId: cmdId,
      }, '*');
    }
  }

  async function handleWorkerRequest(ext, msg) {
    const { method, payload } = msg;
    const requirePerm = (perm) => {
      if (!hasPermission(ext, perm)) {
        throw new Error(`Permission "${perm}" is not granted to ${ext.nce.manifest.name}.`);
      }
    };

    switch (method) {
      case 'editor.readActiveFile':
        requirePerm('editor.read');
        return host.getActiveFileInfo();
      case 'editor.getSelection':
        requirePerm('editor.selection');
        return host.getSelectedText();
      case 'editor.insertText':
        requirePerm('editor.write');
        return host.insertTextAtCursor(String(payload?.text ?? ''));
      case 'editor.replaceSelection':
        requirePerm('editor.write');
        return host.replaceSelectedRange(String(payload?.text ?? ''));
      case 'editor.createFile':
        requirePerm('editor.createFile');
        return host.createWorkspaceFile(String(payload?.name ?? ''), String(payload?.content ?? ''));
      case 'editor.openFile':
        requirePerm('editor.openFile');
        return host.openWorkspaceFileByPath(String(payload?.path ?? ''));
      case 'editor.getDiagnostics':
        requirePerm('editor.diagnostics');
        return host.getDiagnosticsSummary();
      case 'ui.notify':
        requirePerm('ui.notify');
        host.showToast(String(payload?.message ?? '').slice(0, 220), payload?.type === 'error' ? 'error' : 'info', 2600);
        return true;
      case 'ui.setPanelContent': {
        requirePerm('ui.addPanel');
        const pid = String(payload?.panelId || '').trim();
        const text = String(payload?.text || '').slice(0, 4000);
        activePanelContent.set(`${ext.id}:${pid}`, text);
        const bodyEl = document.getElementById(`nxt-ext-panel-body-${ext.id}-${pid}`);
        if (bodyEl) bodyEl.textContent = text;
        return true;
      }
      case 'storage.get': {
        requirePerm('storage.local');
        const k = String(payload?.key || '');
        return ext.storage ? ext.storage[k] ?? null : null;
      }
      case 'storage.set': {
        requirePerm('storage.local');
        const k = String(payload?.key || '').slice(0, 64);
        if (!ext.storage) ext.storage = {};
        ext.storage[k] = payload?.value;
        await idbPut(STORE_EXTENSIONS, ext);
        return true;
      }
      default:
        throw new Error(`Unsupported extension API method: ${method}`);
    }
  }

  window.addEventListener('message', async (ev) => {
    const msg = ev.data;
    if (!msg || msg.source !== 'nxt-ext-worker' || !msg.extId) return;
    const worker = workers.get(msg.extId);
    if (!worker || ev.source !== worker.iframe.contentWindow || msg.nonce !== worker.nonce) return;

    if (msg.type === 'error') {
      host.showToast(`${worker.ext.nce.manifest.name}: ${msg.error}`, 'error', 3500);
      return;
    }
    if (msg.type === 'ready' || !msg.id) return;

    try {
      const result = await handleWorkerRequest(worker.ext, msg);
      worker.iframe.contentWindow?.postMessage({ source: 'nxt-host', nonce: worker.nonce, type: 'reply', id: msg.id, ok: true, result }, '*');
    } catch (err) {
      worker.iframe.contentWindow?.postMessage({ source: 'nxt-host', nonce: worker.nonce, type: 'reply', id: msg.id, ok: false, error: err?.message || 'Error' }, '*');
    }
  });

  function spawnWorker(ext) {
    stopWorker(ext.id);
    const code = String(ext.nce.source?.main || '').trim();
    if (!code) return;
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.display = 'none';
    const nonce = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID() : String(Math.random()).slice(2);
    iframe.srcdoc = WORKER_BOOTSTRAP_SRC;
    iframe.addEventListener('load', () => {
      iframe.contentWindow?.postMessage({
        source: 'nxt-host',
        type: 'init',
        extId: ext.id,
        nonce,
        code,
      }, '*');
    }, { once: true });
    document.body.appendChild(iframe);
    workers.set(ext.id, { iframe, nonce, ext });
  }

  function stopWorker(extId) {
    const w = workers.get(extId);
    if (w) {
      w.iframe.remove();
      workers.delete(extId);
    }
  }

  function syncUI(enabledExts) {
    const toolbarSlot = document.getElementById('nxt-ext-toolbar-slot');
    const activitySlot = document.getElementById('nxt-ext-activity-slot');
    const statusSlot = document.getElementById('nxt-ext-status-slot');
    const panelsSlot = document.getElementById('nxt-ext-panels-slot');

    if (toolbarSlot) toolbarSlot.innerHTML = '';
    if (activitySlot) activitySlot.innerHTML = '';
    if (statusSlot) statusSlot.innerHTML = '';
    if (panelsSlot) panelsSlot.innerHTML = '';

    let hasToolbar = false;
    let hasStatus = false;

    for (const ext of enabledExts) {
      const c = ext.nce.contributions || {};
      const canAddBtn = hasPermission(ext, 'ui.addButton');
      const canAddPanel = hasPermission(ext, 'ui.addPanel');

      if (canAddPanel && panelsSlot) {
        for (const p of (c.panels || [])) {
          const panelKey = `ext:${ext.id}:${p.id}`;
          const section = document.createElement('section');
          section.id = `panel-${panelKey}`;
          section.className = 'panel-view';
          if (host.state.layout.activePanel === panelKey) section.classList.add('is-active');

          const header = document.createElement('div');
          header.className = 'panel-header';
          const h2 = document.createElement('h2');
          h2.className = 'panel-title';
          h2.textContent = p.title;
          header.appendChild(h2);

          const body = document.createElement('div');
          body.className = 'ide-panel-body';
          const desc = document.createElement('p');
          desc.className = 'nxt-ext-panel-desc';
          desc.textContent = p.description || ext.nce.manifest.description;
          const output = document.createElement('pre');
          output.id = `nxt-ext-panel-body-${ext.id}-${p.id}`;
          output.className = 'nxt-ext-panel-out';
          output.textContent = activePanelContent.get(`${ext.id}:${p.id}`) || 'Extension ready.';
          body.appendChild(desc);
          body.appendChild(output);

          // Add action buttons for commands belonging to this extension
          for (const cmd of (c.commands || [])) {
            const runBtn = document.createElement('button');
            runBtn.type = 'button';
            runBtn.className = 'action-btn action-btn-primary';
            runBtn.style.marginTop = '8px';
            runBtn.textContent = cmd.title;
            runBtn.addEventListener('click', () => executeDeclarativeCommand(ext, cmd.id));
            body.appendChild(runBtn);
          }

          section.appendChild(header);
          section.appendChild(body);
          panelsSlot.appendChild(section);
        }
      }

      if (canAddBtn) {
        for (const b of (c.buttons || [])) {
          if (b.location === 'toolbar' && toolbarSlot) {
            hasToolbar = true;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'topbar-btn topbar-btn-secondary nxt-ext-tb-btn';
            btn.title = b.title;
            btn.textContent = b.label;
            btn.addEventListener('click', () => {
              if (b.panelId) host.setActiveSidebarPanel(`ext:${ext.id}:${b.panelId}`);
              else if (b.command) executeDeclarativeCommand(ext, b.command);
            });
            toolbarSlot.appendChild(btn);
          } else if (b.location === 'activityBar' && activitySlot) {
            const panelKey = b.panelId ? `ext:${ext.id}:${b.panelId}` : '';
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'activity-btn nxt-ext-rail-btn';
            if (panelKey) btn.setAttribute('data-panel', panelKey);
            btn.title = b.title;
            btn.setAttribute('aria-label', b.title);
            const txt = document.createElement('span');
            txt.className = 'nxt-ext-rail-glyph';
            txt.textContent = b.label.slice(0, 2).toUpperCase();
            btn.appendChild(txt);
            btn.addEventListener('click', () => {
              if (panelKey) host.setActiveSidebarPanel(panelKey);
              else if (b.command) executeDeclarativeCommand(ext, b.command);
            });
            activitySlot.appendChild(btn);
          } else if (b.location === 'statusBar' && statusSlot) {
            hasStatus = true;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'status-item status-btn';
            btn.title = b.title;
            btn.textContent = b.label;
            btn.addEventListener('click', () => {
              if (b.panelId) host.setActiveSidebarPanel(`ext:${ext.id}:${b.panelId}`);
              else if (b.command) executeDeclarativeCommand(ext, b.command);
            });
            statusSlot.appendChild(btn);
          }
        }
      }
    }

    if (toolbarSlot) toolbarSlot.hidden = !hasToolbar;
    if (statusSlot) statusSlot.hidden = !hasStatus;
    applyButtonOverrides(enabledExts);
    if (typeof onStateChanged === 'function') onStateChanged();
  }

  const APPROVED_BUTTON_SELECTORS = {
    run: '#btn-run',
    save: '#btn-save',
  };
  const savedButtonDefaults = new Map();

  function captureButtonDefault(key, el) {
    if (savedButtonDefaults.has(key) || !el) return;
    const span = el.querySelector('span');
    savedButtonDefaults.set(key, {
      bg: el.style.backgroundColor,
      border: el.style.borderColor,
      color: el.style.color,
      label: span ? span.textContent : '',
      hasSpan: Boolean(span),
    });
  }

  function clearButtonOverrides() {
    for (const [key, sel] of Object.entries(APPROVED_BUTTON_SELECTORS)) {
      const el = document.querySelector(sel);
      const def = savedButtonDefaults.get(key);
      if (!el || !def) continue;
      el.style.backgroundColor = def.bg;
      el.style.borderColor = def.border;
      el.style.color = def.color;
      if (def.hasSpan) {
        const span = el.querySelector('span');
        if (span) span.textContent = def.label;
      }
    }
  }

  function applyButtonOverrides(enabledExts) {
    clearButtonOverrides();
    for (const ext of enabledExts) {
      if (!hasPermission(ext, 'ui.modifyButton')) continue;
      const overrides = ext.nce.contributions?.buttonOverrides || [];
      for (const ov of overrides) {
        const sel = APPROVED_BUTTON_SELECTORS[String(ov?.target || '').toLowerCase()];
        if (!sel) continue;
        const el = document.querySelector(sel);
        if (!el) continue;
        captureButtonDefault(String(ov.target).toLowerCase(), el);
        if (ov.color && HEX_COLOR_RE.test(String(ov.color))) {
          el.style.backgroundColor = String(ov.color);
          el.style.borderColor = String(ov.color);
        }
        if (ov.textColor && HEX_COLOR_RE.test(String(ov.textColor))) {
          el.style.color = String(ov.textColor);
        }
        if (ov.label) {
          const span = el.querySelector('span');
          if (span) span.textContent = String(ov.label).slice(0, 18);
        }
      }
    }
  }

  function syncActiveExtensions(allExtensions) {
    const enabled = allExtensions.filter((e) => e.enabled);
    const enabledIds = new Set(enabled.map((e) => e.id));

    // Stop workers for disabled/removed extensions
    for (const extId of Array.from(workers.keys())) {
      if (!enabledIds.has(extId)) stopWorker(extId);
    }
    if (activeThemeExtId && !enabledIds.has(activeThemeExtId)) {
      clearThemeOverrides();
    }

    // Start workers for newly enabled extensions
    for (const ext of enabled) {
      if (ext.nce.source?.main && !workers.has(ext.id)) {
        spawnWorker(ext);
      } else if (workers.has(ext.id)) {
        workers.get(ext.id).ext = ext;
      }
    }
    syncUI(enabled);
  }

  return {
    syncActiveExtensions,
    applyExtensionTheme,
    clearThemeOverrides,
    clearButtonOverrides,
    executeDeclarativeCommand,
    stopWorker,
    getActiveThemeExtId: () => activeThemeExtId,
    hasPermission,
  };
}
