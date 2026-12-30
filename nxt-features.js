/* ==========================================================================
   NXT Code — Studio Features Module
   - 10 Optional Theme/Accent Color Palettes (exact user-provided swatches;
     #1F1F1F stays default)
   - Local Custom Font Importer (.ttf/.otf/.woff/.woff2 in IndexedDB)
   - 10-Category Searchable Settings Center (drill-down sub-views) + About Page
   - Local extension import and management
   - Modern Console Enhancements (Search, Copy, Word Wrap)
   ========================================================================== */

import {
  STORE_CUSTOM_FONTS,
  CURRENT_NXT_VERSION,
  SUPPORTED_NCE_FORMAT,
  SUPPORTED_NCE_VERSION,
  PERMISSION_DESCRIPTIONS,
  idbGet,
  idbPut,
  idbDelete,
  idbGetAll,
  generateExtensionIconPng,
  formatDetailsTxt,
  buildNxtPackageBytes,
  validateNcePayload,
} from './nxt-ext-engine.js';

/* ---------- 10 Attached Color Palette Presets ---------- */

export const NXT_COLOR_PALETTES = [
  { id: 'default', name: 'Classic Dark', colors: ['#1F1F1F', '#181818', '#007ACC', '#3794FF', '#9CDCFE', '#D4D4D4'], accent: '#007ACC', accentHover: '#1A8AD4', tintBg: '#1F1F1F', tintSidebar: '#181818', tintPanel: '#252526', tintBorder: '#333333' },
  { id: 'glacier-blue', name: 'Glacier Blue', colors: ['#0A1F44', '#0D3E7C', '#1579E6', '#5BAFF9', '#B9DEFF', '#EAF6FF'], accent: '#1579E6', accentHover: '#5BAFF9', tintBg: '#0E1726', tintSidebar: '#0A1320', tintPanel: '#132033', tintBorder: '#1E3352' },
  { id: 'cherry-cola', name: 'Cherry Cola', colors: ['#2B010B', '#540012', '#8F001A', '#D4193C', '#FF6B7A', '#FFE7EA'], accent: '#D4193C', accentHover: '#FF6B7A', tintBg: '#1B0D11', tintSidebar: '#14080B', tintPanel: '#261217', tintBorder: '#421A24' },
  { id: 'pistachio', name: 'Pistachio', colors: ['#1B3B1A', '#2E5D2C', '#5B8F43', '#8FCF6A', '#C7E9A5', '#F3FBE6'], accent: '#5B8F43', accentHover: '#8FCF6A', tintBg: '#131C12', tintSidebar: '#0E150D', tintPanel: '#1B271A', tintBorder: '#2E432C' },
  { id: 'lavender', name: 'Lavender', colors: ['#4B2E83', '#6C44D9', '#9671F6', '#BCA6FF', '#DDD0FF', '#F5F2FF'], accent: '#9671F6', accentHover: '#BCA6FF', tintBg: '#171422', tintSidebar: '#120F1B', tintPanel: '#211C30', tintBorder: '#372D52' },
  { id: 'tropical-aqua', name: 'Tropical Aqua', colors: ['#004D4D', '#007E7A', '#00B3A6', '#34DCC7', '#A6F4EA', '#E8FFFB'], accent: '#00B3A6', accentHover: '#34DCC7', tintBg: '#0D1B1B', tintSidebar: '#081414', tintPanel: '#132626', tintBorder: '#1E3F3E' },
  { id: 'ruby-red', name: 'Ruby Red', colors: ['#5B0A14', '#8F0417', '#E11D3A', '#FF4757', '#FFA3AE', '#FFE8EB'], accent: '#E11D3A', accentHover: '#FF4757', tintBg: '#1D1013', tintSidebar: '#150A0D', tintPanel: '#281519', tintBorder: '#462129' },
  { id: 'desert-sand', name: 'Desert Sand', colors: ['#3E2A1F', '#6B4426', '#A0673A', '#D9A870', '#F4D9B6', '#FFF6E8'], accent: '#D9A870', accentHover: '#F4D9B6', tintBg: '#1C1612', tintSidebar: '#14100D', tintPanel: '#261E18', tintBorder: '#403126' },
  { id: 'electric-cyan', name: 'Electric Cyan', colors: ['#001F2E', '#003E5C', '#007EA7', '#00C2FF', '#7BEFFF', '#E6FCFF'], accent: '#00C2FF', accentHover: '#7BEFFF', tintBg: '#0B171E', tintSidebar: '#071117', tintPanel: '#11222C', tintBorder: '#1A384A' },
  { id: 'olive-luxe', name: 'Olive Luxe', colors: ['#2B3A0A', '#4D6B17', '#7A9F2A', '#B4D658', '#D9EC9A', '#F5FAE6'], accent: '#7A9F2A', accentHover: '#B4D658', tintBg: '#15190E', tintSidebar: '#10130A', tintPanel: '#1E2414', tintBorder: '#343F22' },
  { id: 'peach-sorbet', name: 'Peach Sorbet', colors: ['#7A2E1E', '#C24D33', '#FF7A59', '#FFA98A', '#FFD6C2', '#FFF4EF'], accent: '#FF7A59', accentHover: '#FFA98A', tintBg: '#1E1411', tintSidebar: '#160E0C', tintPanel: '#291B17', tintBorder: '#452C25' },
];

function hexToRgb(hex) {
  const clean = String(hex || '').replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return { r: 31, g: 31, b: 31 };
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function bytesToBase64(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

function sanitizeFontFamilyName(fileName) {
  const base = String(fileName || 'CustomFont')
    .replace(/\.(ttf|otf|woff2?)$/i, '')
    .replace(/[^a-zA-Z0-9 _-]+/g, ' ')
    .trim()
    .slice(0, 40);
  return base || 'Custom Font';
}

function getFontFormat(fileName) {
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (ext === 'woff2') return 'woff2';
  if (ext === 'woff') return 'woff';
  if (ext === 'otf') return 'opentype';
  if (ext === 'ttf') return 'truetype';
  return '';
}

async function computeQuickHash(uint8Bytes) {
  if (globalThis.crypto?.subtle) {
    const dig = await crypto.subtle.digest('SHA-256', uint8Bytes);
    return Array.from(new Uint8Array(dig)).slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${uint8Bytes.byteLength}-${uint8Bytes[0] || 0}-${uint8Bytes[uint8Bytes.byteLength - 1] || 0}`;
}

/* ---------- Palette, Glassmorphism & Visual Preferences ---------- */

export function applyStudioVisualSettings(NXT) {
  const s = NXT.state.settings;
  const root = document.documentElement;

  // 1. Optional Palette Preset (default keeps solid #1F1F1F)
  const paletteId = s.palettePreset || 'default';
  const mode = s.paletteApplyMode === 'tinted' ? 'tinted' : 'accent';
  const palette = NXT_COLOR_PALETTES.find((p) => p.id === paletteId) || NXT_COLOR_PALETTES[0];

  if (palette.id !== 'default') {
    root.style.setProperty('--accent', palette.accent);
    root.style.setProperty('--accent-hover', palette.accentHover);
    if (mode === 'tinted' && s.theme !== 'light' && !s.highContrast) {
      root.style.setProperty('--bg-editor', palette.tintBg);
      root.style.setProperty('--bg-app', palette.tintBg);
      root.style.setProperty('--bg-panel', palette.tintSidebar);
      root.style.setProperty('--bg-bar', palette.tintSidebar);
      root.style.setProperty('--bg-elevated', palette.tintPanel);
      root.style.setProperty('--border', palette.tintBorder);
    } else if (!s.customEditorBg && !s.customSidebarBg) {
      root.style.removeProperty('--bg-editor');
      root.style.removeProperty('--bg-app');
      root.style.removeProperty('--bg-panel');
      root.style.removeProperty('--bg-bar');
      root.style.removeProperty('--bg-elevated');
      root.style.removeProperty('--border');
    }
  } else {
    if (s.accentColor) {
      root.style.setProperty('--accent', s.accentColor);
    } else {
      root.style.removeProperty('--accent');
    }
    if (!s.customEditorBg) {
      root.style.removeProperty('--bg-editor');
      root.style.removeProperty('--bg-app');
    }
    if (!s.customSidebarBg) {
      root.style.removeProperty('--bg-panel');
      root.style.removeProperty('--bg-bar');
      root.style.removeProperty('--bg-elevated');
      root.style.removeProperty('--border');
    }
  }

  // Respect explicit custom editor/sidebar bg overrides
  if (s.customEditorBg && /^#[0-9a-f]{6}$/i.test(s.customEditorBg)) {
    root.style.setProperty('--bg-editor', s.customEditorBg);
  }
  if (s.customSidebarBg && /^#[0-9a-f]{6}$/i.test(s.customSidebarBg)) {
    root.style.setProperty('--bg-panel', s.customSidebarBg);
  }

  // 2. UI Density & Border Radius & Animations
  const density = s.uiDensity || 'compact';
  root.dataset.density = density;
  const radius = Number.isFinite(Number(s.panelRadius)) ? Math.min(16, Math.max(0, Number(s.panelRadius))) : 6;
  root.style.setProperty('--nxt-radius', `${radius}px`);
  root.classList.toggle('nxt-no-motion', s.animationsEnabled === false || Boolean(s.reducedMotion));

  // Glass UI has been retired in this build. Keep the interface crisp and opaque.
  if (s.glassEnabled) {
    s.glassEnabled = false;
    NXT.persistSettings();
  }
  root.classList.remove('nxt-glass-on');
  root.style.removeProperty('--nxt-glass-bg');
  root.style.removeProperty('--nxt-glass-blur');
  root.style.removeProperty('--nxt-glass-border');

  // 4. Console & Terminal visual settings
  const consoleSize = Math.min(20, Math.max(10, Number(s.consoleFontSize || 12)));
  root.style.setProperty('--nxt-console-font-size', `${consoleSize}px`);
  root.dataset.consoleTheme = s.consoleTheme || 'dark';
  const wrapOn = s.consoleWrap !== false;
  root.classList.toggle('nxt-console-nowrap', !wrapOn);
  const wrapBtn = document.getElementById('nxt-console-wrap-btn');
  if (wrapBtn) wrapBtn.setAttribute('aria-pressed', String(wrapOn));

  // 5. Custom UI Font
  const uiFont = String(s.uiCustomFont || '').trim();
  if (uiFont) {
    root.style.setProperty('--font-sans', `'${uiFont}', system-ui, -apple-system, sans-serif`);
  } else {
    root.style.removeProperty('--font-sans');
  }
}

/* ---------- Custom Fonts Manager (IndexedDB) ---------- */

const loadedFontFaces = new Map();
let cachedFonts = [];

export async function loadCustomFontsFromDb(NXT) {
  try {
    const records = await idbGetAll(STORE_CUSTOM_FONTS);
    cachedFonts = Array.isArray(records) ? records : [];
    for (const rec of cachedFonts) {
      await registerLocalFontFace(rec);
    }
    applySavedEditorFont(NXT);
    applyStudioVisualSettings(NXT);
  } catch {
    cachedFonts = [];
  }
  return cachedFonts;
}

async function registerLocalFontFace(rec) {
  if (!rec || !rec.family || !rec.bytes || typeof FontFace === 'undefined') return false;
  if (loadedFontFaces.has(rec.id)) return true;
  try {
    const buffer = rec.bytes instanceof ArrayBuffer ? rec.bytes : rec.bytes.buffer || rec.bytes;
    const face = new FontFace(rec.family, buffer);
    await face.load();
    document.fonts.add(face);
    loadedFontFaces.set(rec.id, face);
    return true;
  } catch {
    return false;
  }
}

function applySavedEditorFont(NXT) {
  const family = String(NXT.state.settings.editorCustomFont || '').trim();
  const fallback = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (family && cachedFonts.some((f) => f.family === family)) {
    NXT.state.settings.fontFamily = `'${family}', ${fallback}`;
  }
}

export async function importCustomFontFile(file, NXT) {
  if (!file) throw new Error('Select a font file to import.');
  const format = getFontFormat(file.name);
  if (!format) {
    throw new Error('Unsupported font format. Use .ttf, .otf, .woff, or .woff2.');
  }
  const MAX_FONT_BYTES = 10 * 1024 * 1024;
  if (file.size <= 0 || file.size > MAX_FONT_BYTES) {
    throw new Error('Font file must be between 1 byte and 10 MB.');
  }
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const hash = await computeQuickHash(bytes);
  if (cachedFonts.some((f) => f.hash === hash)) {
    throw new Error(`"${file.name}" is already imported.`);
  }
  let family = sanitizeFontFamilyName(file.name);
  if (cachedFonts.some((f) => f.family.toLowerCase() === family.toLowerCase())) {
    family = `${family} ${cachedFonts.length + 1}`;
  }
  const rec = {
    id: `font-${hash}`,
    family,
    fileName: file.name,
    format,
    size: file.size,
    hash,
    bytes: buf,
    importedAt: new Date().toISOString(),
  };
  const okFace = await registerLocalFontFace(rec);
  if (!okFace) {
    throw new Error('This file could not be loaded as a valid font.');
  }
  await idbPut(STORE_CUSTOM_FONTS, rec);
  cachedFonts.push(rec);
  return rec;
}

export async function removeCustomFont(fontId, NXT) {
  const rec = cachedFonts.find((f) => f.id === fontId);
  if (!rec) return;
  const face = loadedFontFaces.get(fontId);
  if (face && typeof document !== 'undefined' && document.fonts?.delete) {
    try { document.fonts.delete(face); } catch {}
    loadedFontFaces.delete(fontId);
  }
  await idbDelete(STORE_CUSTOM_FONTS, fontId);
  cachedFonts = cachedFonts.filter((f) => f.id !== fontId);
  const defaultMono = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  if (NXT.state.settings.editorCustomFont === rec.family) {
    delete NXT.state.settings.editorCustomFont;
    NXT.state.settings.fontFamily = defaultMono;
  }
  if (NXT.state.settings.uiCustomFont === rec.family) {
    delete NXT.state.settings.uiCustomFont;
  }
  NXT.persistSettings();
  applyStudioVisualSettings(NXT);
  NXT.applySettingsToMonaco();
}

export function getImportedFonts() {
  return cachedFonts.slice();
}

/* ---------- Modern About Page Modal (Factual Metadata Only) ---------- */

export function openAboutModal(NXT) {
  // Full documentation lives on its own page, like a product documentation site.
  window.location.assign('/About.html');

}

/* ---------- 10-Category Drill-Down Settings Center ---------- */

const SETTINGS_CATEGORIES = [
  { id: 'appearance', label: 'Appearance', summary: 'Theme, 10 palettes, accent, animations' },
  { id: 'editor', label: 'Editor', summary: 'Font size, wrap, minimap, brackets, formatting' },
  { id: 'fonts', label: 'Fonts', summary: 'Import local fonts, live preview, apply' },
  { id: 'preview', label: 'Preview', summary: 'Default device, auto-refresh, console' },
  { id: 'terminal', label: 'Terminal & Console', summary: 'Font size, theme, wrap, clear behavior' },
  { id: 'extensions', label: 'Extensions', summary: 'Installed packs, permissions, dev mode' },
  { id: 'privacy', label: 'Privacy & Storage', summary: 'Storage usage, backup, export, reset' },
  { id: 'shortcuts', label: 'Keyboard & Shortcuts', summary: 'Shortcut list and reset defaults' },
  { id: 'performance', label: 'Performance', summary: 'Rendering, animations, memory options' },
];

export function initCategorizedSettingsCenter({ NXT, getExtSummary }) {
  const panel = document.getElementById('panel-settings');
  const legacyBody = panel?.querySelector('.settings-body');
  if (!panel || !legacyBody || panel.dataset.nxtCatCenter === 'true') return;
  panel.dataset.nxtCatCenter = 'true';

  const esc = (v) => NXT.escapeHtml(String(v ?? ''));
  let activeCategory = null; // null = home view
  let searchQuery = '';

  // Hide legacy flat dump without deleting DOM elements so script.js listeners stay 100% intact!
  legacyBody.hidden = true;

  const container = document.createElement('div');
  container.className = 'nxt-settings-center';
  panel.appendChild(container);

  const saveSetting = (key, value, refreshMonaco = true) => {
    NXT.state.settings[key] = value;
    NXT.persistSettings();
    applyStudioVisualSettings(NXT);
    if (refreshMonaco) NXT.applySettingsToMonaco();
  };

  function renderCategoryContent(catId) {
    const s = NXT.state.settings;

    if (catId === 'appearance') {
      const paletteTiles = NXT_COLOR_PALETTES.map((p) => {
        const active = (s.palettePreset || 'default') === p.id;
        return `
          <button type="button" class="nxt-palette-tile ${active ? 'is-active' : ''}" data-pal-id="${esc(p.id)}">
            <span class="nxt-palette-swatches">${p.colors.slice(0, 5).map((c) => `<i style="background:${c}"></i>`).join('')}</span>
            <span class="nxt-palette-name">${esc(p.name)}</span>
          </button>`;
      }).join('');
      return `
        <div class="nxt-set-section">
          <div class="nxt-detail-heading">Theme &amp; Canvas</div>
          <label class="setting-row"><span class="setting-label">Base Theme</span>
            <select id="cat-theme" class="setting-select">
              <option value="dark" ${s.theme !== 'light' && !s.highContrast ? 'selected' : ''}>Dark (#1F1F1F)</option>
              <option value="light" ${s.theme === 'light' ? 'selected' : ''}>Light</option>
              <option value="high-contrast" ${s.highContrast || s.theme === 'high-contrast' ? 'selected' : ''}>High Contrast</option>
            </select>
          </label>
          <label class="setting-row"><span class="setting-label">Accent Color</span><input id="cat-accent" type="color" class="setting-color" value="${esc(s.accentColor || '#007acc')}" /></label>
          <label class="setting-row"><span class="setting-label">UI Density</span>
            <select id="cat-density" class="setting-select">
              <option value="compact" ${(s.uiDensity || 'compact') === 'compact' ? 'selected' : ''}>Compact</option>
              <option value="comfortable" ${s.uiDensity === 'comfortable' ? 'selected' : ''}>Comfortable</option>
            </select>
          </label>
          <label class="setting-row"><span class="setting-label">Border Radius (${Number(s.panelRadius ?? 6)}px)</span>
            <input id="cat-radius" type="range" class="setting-range" min="0" max="14" step="1" value="${esc(s.panelRadius ?? 6)}" />
          </label>
          <label class="setting-toggle"><span>Show NXT watermark</span><input id="cat-wm-on" type="checkbox" ${s.watermarkEnabled !== false ? 'checked' : ''} /></label>
          <label class="setting-row"><span class="setting-label">Watermark opacity</span>
            <input id="cat-wm-op" type="range" class="setting-range" min="0" max="0.24" step="0.01" value="${esc(s.watermarkOpacity ?? 0.11)}" />
          </label>
          <label class="setting-toggle"><span>Interface animations</span><input id="cat-anims" type="checkbox" ${s.animationsEnabled !== false ? 'checked' : ''} /></label>
        </div>
        <div class="nxt-set-section">
          <div class="nxt-detail-heading">Color Palettes (Optional)</div>
          <label class="setting-row"><span class="setting-label">Apply Mode</span>
            <select id="cat-pal-mode" class="setting-select">
              <option value="accent" ${(s.paletteApplyMode || 'accent') === 'accent' ? 'selected' : ''}>Accent only (#1F1F1F bg)</option>
              <option value="tinted" ${s.paletteApplyMode === 'tinted' ? 'selected' : ''}>Full tinted dark theme</option>
            </select>
          </label>
          <div class="nxt-palette-grid">${paletteTiles}</div>
          <button type="button" id="cat-reset-colors" class="action-btn" style="margin-top:8px;">Reset to Classic #1F1F1F</button>
        </div>
`;
    }

    if (catId === 'editor') {
      return `
        <div class="nxt-set-section">
          <label class="setting-row"><span class="setting-label">Font size (${esc(s.fontSize)}px)</span>
            <input id="cat-ed-size" type="range" class="setting-range" min="10" max="28" step="1" value="${esc(s.fontSize || 14)}" />
          </label>
          <label class="setting-row"><span class="setting-label">Line height (0 = auto)</span>
            <input id="cat-ed-lh" type="number" class="setting-select" min="0" max="60" value="${esc(s.lineHeight || 0)}" style="width:74px;" />
          </label>
          <label class="setting-row"><span class="setting-label">Tab size</span>
            <select id="cat-ed-tab" class="setting-select">
              <option value="2" ${Number(s.tabSize) === 2 ? 'selected' : ''}>2 spaces</option>
              <option value="4" ${Number(s.tabSize) === 4 ? 'selected' : ''}>4 spaces</option>
              <option value="8" ${Number(s.tabSize) === 8 ? 'selected' : ''}>8 spaces</option>
            </select>
          </label>
          <label class="setting-row"><span class="setting-label">Line numbers</span>
            <select id="cat-ed-ln" class="setting-select">
              <option value="on" ${s.lineNumbers === 'on' ? 'selected' : ''}>On</option>
              <option value="relative" ${s.lineNumbers === 'relative' ? 'selected' : ''}>Relative</option>
              <option value="off" ${s.lineNumbers === 'off' ? 'selected' : ''}>Off</option>
            </select>
          </label>
          <label class="setting-row"><span class="setting-label">Cursor style</span>
            <select id="cat-ed-cursor" class="setting-select">
              <option value="line" ${(s.cursorStyle || 'line') === 'line' ? 'selected' : ''}>Line</option>
              <option value="block" ${s.cursorStyle === 'block' ? 'selected' : ''}>Block</option>
              <option value="underline" ${s.cursorStyle === 'underline' ? 'selected' : ''}>Underline</option>
            </select>
          </label>
          <label class="setting-toggle"><span>Word wrap</span><input id="cat-ed-wrap" type="checkbox" ${s.wordWrap === 'on' ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Show minimap</span><input id="cat-ed-map" type="checkbox" ${s.minimap ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Auto-closing brackets</span><input id="cat-ed-brackets" type="checkbox" ${s.autoCloseBrackets !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Auto-close HTML tags</span><input id="cat-ed-tags" type="checkbox" ${s.autoCloseHtmlTags !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Autocomplete suggestions</span><input id="cat-ed-ac" type="checkbox" ${s.autocompleteEnabled !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Format on save</span><input id="cat-ed-fmt" type="checkbox" ${s.formatOnSave ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Smooth scrolling</span><input id="cat-ed-smooth" type="checkbox" ${s.smoothScrolling !== false ? 'checked' : ''} /></label>
        </div>`;
    }

    if (catId === 'fonts') {
      const fonts = getImportedFonts();
      const rows = fonts.length
        ? fonts.map((f) => {
          const isEd = s.editorCustomFont === f.family;
          const isUi = s.uiCustomFont === f.family;
          return `
            <div class="nxt-font-item">
              <div class="nxt-font-head">
                <strong>${esc(f.family)}</strong>
                <span class="nxt-ext-meta">${esc(f.format)} · ${(f.size / 1024).toFixed(1)} KB</span>
              </div>
              <div class="nxt-font-sample" style="font-family:'${esc(f.family)}',monospace;">const code = "Hello NXT 0123456789";</div>
              <div class="nxt-ext-actions">
                <button type="button" class="action-btn ${isEd && !isUi ? 'action-btn-primary' : ''}" data-font-apply-ed="${esc(f.id)}">Editor</button>
                <button type="button" class="action-btn ${isUi && !isEd ? 'action-btn-primary' : ''}" data-font-apply-ui="${esc(f.id)}">Interface</button>
                <button type="button" class="action-btn ${isEd && isUi ? 'action-btn-primary' : ''}" data-font-apply-both="${esc(f.id)}">Both</button>
                <button type="button" class="action-btn action-btn-danger" data-font-del="${esc(f.id)}">Remove</button>
              </div>
            </div>`;
        }).join('')
        : '<p class="nxt-muted-note">No imported fonts yet. Fonts stay stored locally in IndexedDB and are never uploaded.</p>';
      return `
        <div class="nxt-set-section">
          <div class="nxt-ext-top-actions">
            <button type="button" id="cat-font-import" class="action-btn action-btn-primary">Import Font</button>
            <button type="button" id="cat-font-reset" class="action-btn">Restore Default</button>
          </div>
          <p class="nxt-muted-note" style="margin-bottom:8px;">Supports .ttf, .otf, .woff, and .woff2 (max 10 MB).</p>
          <div class="nxt-font-list">${rows}</div>
        </div>`;
    }


    if (catId === 'preview') {
      return `
        <div class="nxt-set-section">
          <label class="setting-toggle"><span>Live preview</span><input id="cat-pv-live" type="checkbox" ${s.livePreview !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Auto-refresh on edit</span><input id="cat-pv-auto" type="checkbox" ${s.previewAutoRefresh ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Open console by default</span><input id="cat-pv-con" type="checkbox" ${s.previewConsoleDefault ? 'checked' : ''} /></label>
          <label class="setting-row"><span class="setting-label">Default device</span>
            <select id="cat-pv-dev" class="setting-select">
              <option value="responsive" ${(s.previewDefaultDevice || 'responsive') === 'responsive' ? 'selected' : ''}>Responsive</option>
              <option value="mobile-std" ${s.previewDefaultDevice === 'mobile-std' ? 'selected' : ''}>Standard Phone</option>
              <option value="tablet-sm" ${s.previewDefaultDevice === 'tablet-sm' ? 'selected' : ''}>Tablet</option>
              <option value="desktop-laptop" ${s.previewDefaultDevice === 'desktop-laptop' ? 'selected' : ''}>Laptop</option>
            </select>
          </label>
        </div>`;
    }

    if (catId === 'terminal') {
      return `
        <div class="nxt-set-section">
          <label class="setting-row"><span class="setting-label">Console font size (${Number(s.consoleFontSize || 12)}px)</span>
            <input id="cat-con-size" type="range" class="setting-range" min="10" max="18" step="1" value="${esc(s.consoleFontSize || 12)}" />
          </label>
          <label class="setting-row"><span class="setting-label">Console theme</span>
            <select id="cat-con-theme" class="setting-select">
              <option value="dark" ${(s.consoleTheme || 'dark') === 'dark' ? 'selected' : ''}>Classic Dark</option>
              <option value="deep" ${s.consoleTheme === 'deep' ? 'selected' : ''}>Deep Contrast</option>
            </select>
          </label>
          <label class="setting-toggle"><span>Wrap console output</span><input id="cat-con-wrap" type="checkbox" ${s.consoleWrap !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Auto-clear on JS Run</span><input id="cat-con-autoclear" type="checkbox" ${s.consoleAutoClear ? 'checked' : ''} /></label>
          <div class="settings-actions" style="margin-top:8px;">
            <button type="button" id="cat-open-console" class="action-btn">Open JS Console</button>
            <button type="button" id="cat-open-term-info" class="action-btn">Terminal Capabilities</button>
          </div>
        </div>`;
    }

    if (catId === 'extensions') {
      return `
        <div class="nxt-set-section">
          <p class="nxt-muted-note">${esc(getExtSummary())}</p>
          <label class="setting-toggle"><span>Extension developer mode</span><input id="cat-ext-dev" type="checkbox" ${s.extDevMode ? 'checked' : ''} /></label>
          <div class="settings-actions" style="margin-top:8px;">
            <button type="button" id="cat-ext-open" class="action-btn action-btn-primary">Open Extensions</button>
            <button type="button" id="cat-ext-import" class="action-btn">Import .nxt</button>
          </div>
        </div>`;
    }

    if (catId === 'privacy') {
      const kb = (() => {
        try {
          let bytes = 0;
          for (let i = 0; i < localStorage.length; i += 1) {
            const k = localStorage.key(i) || '';
            bytes += (k.length + (localStorage.getItem(k) || '').length) * 2;
          }
          return (bytes / 1024).toFixed(1);
        } catch { return '0.0'; }
      })();
      return `
        <div class="nxt-set-section">
          <div class="nxt-about-row"><span>localStorage used</span><span class="tabular">${kb} KB</span></div>
          <label class="setting-toggle"><span>Restore previous session</span><input id="cat-priv-restore" type="checkbox" ${s.restoreSession !== false ? 'checked' : ''} /></label>
          <label class="setting-toggle"><span>Confirm before deleting files</span><input id="cat-priv-del" type="checkbox" ${s.confirmBeforeDelete !== false ? 'checked' : ''} /></label>
          <div class="settings-actions" style="margin-top:8px;">
            <button type="button" id="cat-priv-export" class="action-btn">Export Workspace (ZIP)</button>
          </div>
          <p class="nxt-muted-note" style="margin-top:8px;">Workspace exports never include your encrypted API keys.</p>
        </div>`;
    }

    if (catId === 'shortcuts') {
      const list = [
        ['Save File', 'Ctrl+S'], ['Command Palette', 'Ctrl+Shift+P'],
        ['Quick Open', 'Ctrl+P'], ['Toggle Console', 'Ctrl+`'],
        ['Find / Replace', 'Ctrl+F / H'], ['Go to Line', 'Ctrl+G'],
        ['Select Next Match', 'Ctrl+D'], ['Line Comment', 'Ctrl+/'],
      ];
      return `
        <div class="nxt-set-section">
          ${list.map(([k, v]) => `<div class="nxt-about-row"><span>${esc(k)}</span><kbd>${esc(v)}</kbd></div>`).join('')}
          <button type="button" id="cat-reset-shortcuts" class="action-btn" style="margin-top:10px;">Reset Default Preferences</button>
        </div>`;
    }

    // performance
    return `
      <div class="nxt-set-section">
        <label class="setting-toggle"><span>Interface animations</span><input id="cat-perf-anims" type="checkbox" ${s.animationsEnabled !== false ? 'checked' : ''} /></label>
        <label class="setting-toggle"><span>Reduced motion</span><input id="cat-perf-red" type="checkbox" ${s.reducedMotion ? 'checked' : ''} /></label>
        <label class="setting-toggle"><span>Editor minimap</span><input id="cat-perf-map" type="checkbox" ${s.minimap ? 'checked' : ''} /></label>
        <label class="setting-toggle"><span>Memory optimization</span><input id="cat-perf-mem" type="checkbox" ${s.memoryOptMode ? 'checked' : ''} /></label>
      </div>`;
  }

  function render() {
    if (activeCategory) {
      const cat = SETTINGS_CATEGORIES.find((c) => c.id === activeCategory);
      container.innerHTML = `
        <div class="nxt-set-subhead">
          <button type="button" id="nxt-set-back" class="action-btn nxt-back-btn">← Categories</button>
          <span class="nxt-set-subtitle">${esc(cat?.label || 'Settings')}</span>
        </div>
        <div class="nxt-set-scroll">${renderCategoryContent(activeCategory)}</div>`;
      bindSubViewEvents(activeCategory);
      container.querySelector('#nxt-set-back')?.addEventListener('click', () => {
        activeCategory = null;
        render();
      });
      return;
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? SETTINGS_CATEGORIES.filter((c) => `${c.label} ${c.summary}`.toLowerCase().includes(q))
      : SETTINGS_CATEGORIES;

    container.innerHTML = `
      <div class="nxt-set-home-top">
        <button type="button" id="nxt-btn-about" class="action-btn nxt-about-btn">About NXT Code</button>
        <input id="nxt-set-home-search" type="search" class="ide-input" placeholder="Search settings..." value="${esc(searchQuery)}" aria-label="Search settings" />
      </div>
      <div class="nxt-set-cat-list">
        ${filtered.length
          ? filtered.map((c) => `
              <button type="button" class="nxt-set-cat-row" data-cat-open="${esc(c.id)}">
                <div>
                  <div class="nxt-set-cat-title">${esc(c.label)}</div>
                  <div class="nxt-ext-meta">${esc(c.summary)}</div>
                </div>
                <span class="nxt-set-chev" aria-hidden="true">›</span>
              </button>`).join('')
          : `<div class="nxt-muted-note" style="padding:12px;">No categories match "${esc(searchQuery)}".</div>`}
      </div>`;

    container.querySelector('#nxt-btn-about')?.addEventListener('click', () => openAboutModal(NXT));
    const searchEl = container.querySelector('#nxt-set-home-search');
    searchEl?.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const nf = container.querySelector('#nxt-set-home-search');
      if (nf) { nf.focus(); try { nf.setSelectionRange(pos, pos); } catch {} }
    });
    container.querySelectorAll('[data-cat-open]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeCategory = btn.getAttribute('data-cat-open');
        render();
      });
    });
  }

  function bindSubViewEvents(catId) {
    const q = (id) => container.querySelector(`#${id}`);
    const on = (id, ev, fn) => q(id)?.addEventListener(ev, fn);

    if (catId === 'appearance') {
      on('cat-theme', 'change', (e) => {
        const v = e.target.value;
        NXT.state.settings.theme = v;
        NXT.state.settings.highContrast = v === 'high-contrast';
        NXT.persistSettings();
        applyStudioVisualSettings(NXT);
        NXT.applySettingsToMonaco();
      });
      on('cat-accent', 'input', (e) => {
        NXT.state.settings.palettePreset = 'default';
        saveSetting('accentColor', e.target.value);
      });
      on('cat-density', 'change', (e) => saveSetting('uiDensity', e.target.value, false));
      on('cat-radius', 'input', (e) => {
        saveSetting('panelRadius', Number(e.target.value), false);
      });
      on('cat-wm-on', 'change', (e) => saveSetting('watermarkEnabled', e.target.checked));
      on('cat-wm-op', 'input', (e) => saveSetting('watermarkOpacity', Number(e.target.value)));
      on('cat-anims', 'change', (e) => saveSetting('animationsEnabled', e.target.checked, false));
      on('cat-pal-mode', 'change', (e) => saveSetting('paletteApplyMode', e.target.value));
      container.querySelectorAll('[data-pal-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-pal-id');
          const pal = NXT_COLOR_PALETTES.find((p) => p.id === id);
          if (!pal) return;
          NXT.state.settings.palettePreset = pal.id;
          NXT.state.settings.accentColor = pal.accent;
          delete NXT.state.settings.customEditorBg;
          delete NXT.state.settings.customSidebarBg;
          NXT.persistSettings();
          applyStudioVisualSettings(NXT);
          NXT.applySettingsToMonaco();
          render();
        });
      });
      on('cat-reset-colors', 'click', () => {
        NXT.state.settings.palettePreset = 'default';
        NXT.state.settings.paletteApplyMode = 'accent';
        NXT.state.settings.accentColor = '#007ACC';
        NXT.state.settings.theme = 'dark';
        NXT.state.settings.highContrast = false;
        delete NXT.state.settings.customEditorBg;
        delete NXT.state.settings.customSidebarBg;
        NXT.persistSettings();
        applyStudioVisualSettings(NXT);
        NXT.applySettingsToMonaco();
        NXT.showToast('Reset to Classic #1F1F1F.', 'info', 1800);
        render();
      });
    }

    if (catId === 'editor') {
      on('cat-ed-size', 'input', (e) => saveSetting('fontSize', Number(e.target.value)));
      on('cat-ed-lh', 'change', (e) => saveSetting('lineHeight', Number(e.target.value)));
      on('cat-ed-tab', 'change', (e) => saveSetting('tabSize', Number(e.target.value)));
      on('cat-ed-ln', 'change', (e) => saveSetting('lineNumbers', e.target.value));
      on('cat-ed-cursor', 'change', (e) => saveSetting('cursorStyle', e.target.value));
      on('cat-ed-wrap', 'change', (e) => saveSetting('wordWrap', e.target.checked ? 'on' : 'off'));
      on('cat-ed-map', 'change', (e) => saveSetting('minimap', e.target.checked));
      on('cat-ed-brackets', 'change', (e) => saveSetting('autoCloseBrackets', e.target.checked));
      on('cat-ed-tags', 'change', (e) => saveSetting('autoCloseHtmlTags', e.target.checked, false));
      on('cat-ed-ac', 'change', (e) => saveSetting('autocompleteEnabled', e.target.checked));
      on('cat-ed-fmt', 'change', (e) => saveSetting('formatOnSave', e.target.checked, false));
      on('cat-ed-smooth', 'change', (e) => saveSetting('smoothScrolling', e.target.checked));
    }

    if (catId === 'fonts') {
      on('cat-font-import', 'click', () => {
        const inp = document.getElementById('nxt-font-file-input');
        if (inp) { inp.value = ''; inp.click(); }
      });
      on('cat-font-reset', 'click', () => {
        const def = "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
        delete NXT.state.settings.editorCustomFont;
        delete NXT.state.settings.uiCustomFont;
        saveSetting('fontFamily', def);
        NXT.showToast('Default fonts restored.', 'info', 1800);
        render();
      });
      const applyFont = (id, mode) => {
        const rec = cachedFonts.find((f) => f.id === id);
        if (!rec) return;
        const monoStack = `'${rec.family}', 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
        if (mode === 'ed' || mode === 'both') {
          NXT.state.settings.editorCustomFont = rec.family;
          NXT.state.settings.fontFamily = monoStack;
        }
        if (mode === 'ui' || mode === 'both') {
          NXT.state.settings.uiCustomFont = rec.family;
        }
        NXT.persistSettings();
        applyStudioVisualSettings(NXT);
        NXT.applySettingsToMonaco();
        NXT.showToast(`Applied ${rec.family}.`, 'success', 1800);
        render();
      };
      container.querySelectorAll('[data-font-apply-ed]').forEach((b) => b.addEventListener('click', () => applyFont(b.getAttribute('data-font-apply-ed'), 'ed')));
      container.querySelectorAll('[data-font-apply-ui]').forEach((b) => b.addEventListener('click', () => applyFont(b.getAttribute('data-font-apply-ui'), 'ui')));
      container.querySelectorAll('[data-font-apply-both]').forEach((b) => b.addEventListener('click', () => applyFont(b.getAttribute('data-font-apply-both'), 'both')));
      container.querySelectorAll('[data-font-del]').forEach((b) => b.addEventListener('click', async () => {
        await removeCustomFont(b.getAttribute('data-font-del'), NXT);
        NXT.showToast('Font removed.', 'info', 1600);
        render();
      }));
    }


    if (catId === 'preview') {
      on('cat-pv-live', 'change', (e) => saveSetting('livePreview', e.target.checked, false));
      on('cat-pv-auto', 'change', (e) => saveSetting('previewAutoRefresh', e.target.checked, false));
      on('cat-pv-con', 'change', (e) => saveSetting('previewConsoleDefault', e.target.checked, false));
      on('cat-pv-dev', 'change', (e) => saveSetting('previewDefaultDevice', e.target.value, false));
    }

    if (catId === 'terminal') {
      on('cat-con-size', 'input', (e) => saveSetting('consoleFontSize', Number(e.target.value), false));
      on('cat-con-theme', 'change', (e) => saveSetting('consoleTheme', e.target.value, false));
      on('cat-con-wrap', 'change', (e) => saveSetting('consoleWrap', e.target.checked, false));
      on('cat-con-autoclear', 'change', (e) => saveSetting('consoleAutoClear', e.target.checked, false));
      on('cat-open-console', 'click', () => NXT.openBottomPanel?.('console'));
      on('cat-open-term-info', 'click', () => window.NXTUpgrade?.openTerminalInfoModal?.());
    }

    if (catId === 'extensions') {
      on('cat-ext-dev', 'change', (e) => saveSetting('extDevMode', e.target.checked, false));
      on('cat-ext-open', 'click', () => NXT.setActiveSidebarPanel('extensions'));
      on('cat-ext-import', 'click', () => {
        NXT.setActiveSidebarPanel('extensions');
        const inp = document.getElementById('nxt-ext-file-input');
        if (inp) { inp.value = ''; inp.click(); }
      });
    }

    if (catId === 'privacy') {
      on('cat-priv-restore', 'change', (e) => saveSetting('restoreSession', e.target.checked, false));
      on('cat-priv-del', 'change', (e) => saveSetting('confirmBeforeDelete', e.target.checked, false));
      on('cat-priv-export', 'click', () => NXT.downloadProjectZip?.());
    }

    if (catId === 'shortcuts') {
      on('cat-reset-shortcuts', 'click', () => {
        NXT.state.settings.animationsEnabled = true;
        NXT.state.settings.reducedMotion = false;
        NXT.state.settings.uiDensity = 'compact';
        NXT.persistSettings();
        applyStudioVisualSettings(NXT);
        NXT.showToast('Default preferences restored.', 'info', 1800);
      });
    }

    if (catId === 'performance') {
      on('cat-perf-anims', 'change', (e) => saveSetting('animationsEnabled', e.target.checked, false));
      on('cat-perf-red', 'change', (e) => saveSetting('reducedMotion', e.target.checked, false));
      on('cat-perf-map', 'change', (e) => saveSetting('minimap', e.target.checked));
      on('cat-perf-mem', 'change', (e) => {
        saveSetting('memoryOptMode', e.target.checked, false);
        saveSetting('aiContextLimit', e.target.checked ? 8000 : 18000, false);
      });
    }
  }

  // Hook hidden font importer once
  const fontInput = document.getElementById('nxt-font-file-input');
  if (fontInput && fontInput.dataset.nxtBound !== 'true') {
    fontInput.dataset.nxtBound = 'true';
    fontInput.addEventListener('change', async () => {
      const file = fontInput.files?.[0];
      if (!file) return;
      try {
        const rec = await importCustomFontFile(file, NXT);
        NXT.showToast(`Imported font "${rec.family}".`, 'success', 2200);
        if (activeCategory === 'fonts') render();
      } catch (err) {
        NXT.showToast(err?.message || 'Could not import font.', 'error', 3600);
      }
    });
  }

  render();
  return {
    refresh: () => render(),
    openCategory: (catId) => {
      activeCategory = catId || null;
      NXT.setActiveSidebarPanel('settings');
      render();
    },
  };
}

export function detectExtensionConflicts(nce, installedList) {
  const warnings = [];
  const errors = [];
  const existing = installedList.find((e) => e.id === nce.manifest?.id);
  if (existing) {
    warnings.push(`Extension ID "${nce.manifest.id}" is already installed (installing will update it).`);
  }
  const takenCmds = new Set();
  for (const ext of installedList) {
    if (ext.id === nce.manifest?.id) continue;
    for (const c of (ext.nce?.contributions?.commands || [])) takenCmds.add(`${ext.id}:${c.id}`);
  }
  const valid = validateNcePayload(nce);
  if (!valid.ok) errors.push(...valid.errors);
  return { errors, warnings };
}

export async function buildFinalNxtPackage({ nce, customIconBytes, accentHex }) {
  const cleanNce = {
    format: SUPPORTED_NCE_FORMAT,
    formatVersion: SUPPORTED_NCE_VERSION,
    manifest: nce.manifest,
    activationEvents: nce.activationEvents || ['onStartup'],
    contributions: nce.contributions || { commands: [], buttons: [], panels: [], themes: [], settings: [], contextMenu: [] },
    source: nce.source || { main: '' },
  };
  const iconBytes = customIconBytes || generateExtensionIconPng(accentHex || '#1579E6', 'bolt');
  const detailsText = formatDetailsTxt(cleanNce.manifest);
  const bytes = await buildNxtPackageBytes({ iconPngBytes: iconBytes, detailsText, nce: cleanNce });
  return {
    id: cleanNce.manifest.id,
    iconDataUrl: `data:image/png;base64,${bytesToBase64(iconBytes)}`,
    detailsText,
    nce: cleanNce,
    bytes,
  };
}

/* ---------- Modern Console Search, Copy & Wrap Wiring ---------- */

export function initModernConsoleControls(NXT) {
  const searchInput = document.getElementById('nxt-console-search');
  const copyBtn = document.getElementById('nxt-console-copy-btn');
  const wrapBtn = document.getElementById('nxt-console-wrap-btn');
  const outputEl = document.getElementById('console-output');

  if (searchInput && searchInput.dataset.nxtBound !== 'true') {
    searchInput.dataset.nxtBound = 'true';
    const applyFilter = () => {
      const q = searchInput.value.trim().toLowerCase();
      document.querySelectorAll('#console-output .console-entry, #output-log-list .console-entry').forEach((row) => {
        const hit = !q || (row.textContent || '').toLowerCase().includes(q);
        row.style.display = hit ? '' : 'none';
      });
    };
    searchInput.addEventListener('input', applyFilter);
    if (outputEl && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => {
        if (searchInput.value.trim()) applyFilter();
      }).observe(outputEl, { childList: true });
    }
  }

  if (copyBtn && copyBtn.dataset.nxtBound !== 'true') {
    copyBtn.dataset.nxtBound = 'true';
    copyBtn.addEventListener('click', () => {
      const visible = Array.from(document.querySelectorAll('#console-output .console-entry, #output-log-list .console-entry'))
        .filter((el) => el.style.display !== 'none' && !el.closest('[hidden]'))
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean)
        .join('\n');
      if (!visible) {
        NXT.showToast('No visible console output to copy.', 'info', 1600);
        return;
      }
      navigator.clipboard?.writeText(visible).then(
        () => NXT.showToast('Console output copied.', 'success', 1600),
        () => NXT.showToast('Clipboard unavailable.', 'warning', 1800)
      );
    });
  }

  if (wrapBtn && wrapBtn.dataset.nxtBound !== 'true') {
    wrapBtn.dataset.nxtBound = 'true';
    wrapBtn.addEventListener('click', () => {
      NXT.state.settings.consoleWrap = NXT.state.settings.consoleWrap === false;
      NXT.persistSettings();
      applyStudioVisualSettings(NXT);
    });
  }
}

export { PERMISSION_DESCRIPTIONS };
