/* ==========================================================================
   NXT Code Editor — Core Application Logic (Pure Vanilla JS + Monaco Editor)
   Preserves backward-compatible storage keys (draftcode.v1.*)
   ========================================================================== */

import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker?worker';
import JSZip from 'jszip';

/* --------------------------------------------------------------------------
   1. Constants & Storage Keys (kept compatible with existing saved work)
   -------------------------------------------------------------------------- */

const STORAGE_KEYS = {
  workspace: 'draftcode.v1.workspace',
  settings: 'draftcode.v1.settings',
  layout: 'draftcode.v1.layout',
};

const STORAGE_QUOTA_BYTES = 5 * 1024 * 1024;
const MAX_IMPORT_FILE_BYTES = 1.5 * 1024 * 1024;
const MAX_COLOR_SCAN_BYTES = 120 * 1024; // Avoid slowing large files
const INVALID_NAME_CHARS = /[\\/:*?"<>|]/;

const SUPPORTED_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'sass', 'less',
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx',
  'json', 'jsonc', 'xml', 'svg',
  'py', 'java', 'c', 'cpp', 'h', 'hpp', 'cs', 'php', 'go', 'rs', 'kt', 'swift', 'dart',
  'sql', 'yaml', 'yml', 'toml', 'csv', 'md', 'mdx', 'txt',
  'sh', 'bash', 'ps1', 'bat', 'dockerfile', 'env', 'ini',
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'avif',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif']);
const RASTER_IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'avif']);
const JS_LINK_EXTENSIONS = new Set(['js', 'mjs', 'cjs']);
const CSS_LINK_EXTENSIONS = new Set(['css', 'scss']);
const RUNNABLE_JS_EXTENSIONS = new Set(['js', 'mjs', 'cjs']);
const BROWSER_STYLE_EXTENSIONS = new Set(['css', 'scss', 'sass', 'less']);
const STORAGE_KEY_RECENT_PROJECTS = 'draftcode.v1.recentProjects';

const SVG_ELEMENTS = [
  'svg', 'path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline',
  'text', 'tspan', 'g', 'defs', 'linearGradient', 'radialGradient', 'stop',
  'clipPath', 'mask', 'pattern', 'use', 'symbol', 'filter', 'title', 'desc',
];

const SVG_ATTRS = [
  'viewBox', 'width', 'height', 'xmlns', 'd', 'fill', 'fill-opacity', 'fill-rule',
  'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin',
  'stroke-dasharray', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2',
  'points', 'transform', 'opacity', 'stop-color', 'stop-opacity', 'offset',
  'gradientUnits', 'clip-path', 'mask', 'id', 'class', 'font-size', 'font-family',
  'text-anchor', 'dominant-baseline', 'preserveAspectRatio',
];

const HTML_VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const HTML_KNOWN_TAGS = new Set([
  'a', 'abbr', 'address', 'article', 'aside', 'audio', 'b', 'blockquote', 'body',
  'br', 'button', 'canvas', 'caption', 'code', 'col', 'colgroup', 'datalist',
  'dd', 'del', 'details', 'dialog', 'div', 'dl', 'dt', 'em', 'embed', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'head', 'header', 'hr', 'html', 'i', 'iframe', 'img', 'input', 'ins', 'kbd',
  'label', 'legend', 'li', 'link', 'main', 'map', 'mark', 'meta', 'meter', 'nav',
  'noscript', 'object', 'ol', 'optgroup', 'option', 'output', 'p', 'picture',
  'pre', 'progress', 'q', 's', 'samp', 'script', 'section', 'select', 'small',
  'source', 'span', 'strong', 'style', 'sub', 'summary', 'sup', 'svg', 'table',
  'tbody', 'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'time', 'title',
  'tr', 'track', 'u', 'ul', 'var', 'video', 'wbr',
]);

const HTML_INPUT_TYPES = [
  ['text', 'Single-line plain text field'],
  ['email', 'Email address input with validation'],
  ['password', 'Masked password entry field'],
  ['number', 'Numeric input with spinner controls'],
  ['tel', 'Telephone number field'],
  ['url', 'Web URL input field'],
  ['search', 'Search query field'],
  ['date', 'Calendar date picker'],
  ['time', 'Time of day selector'],
  ['checkbox', 'Binary toggle checkbox'],
  ['radio', 'Single-choice radio button'],
  ['file', 'File upload selector'],
  ['submit', 'Form submit button input'],
  ['button', 'Clickable push button input'],
];

const HTML_INPUT_TYPE_SET = new Set(HTML_INPUT_TYPES.map(([t]) => t));

const HTML_ELEMENT_SNIPPETS = [
  ['button', '<button type="${1:button}">${2:Click me}</button>', 'Interactive clickable button element', 'button input submit'],
  ['input', '<input type="${1:text}" name="${2}" placeholder="${3}" />', 'Form input control', 'input button field form'],
  ['textarea', '<textarea name="${1}" rows="${2:4}" cols="${3:30}" placeholder="${4}"></textarea>', 'Multi-line text input area', 'textarea input form'],
  ['select', '<select name="${1}">\n  <option value="${2}">${3:Option 1}</option>\n</select>', 'Dropdown selection menu', 'select input option form'],
  ['option', '<option value="${1}">${2:Option}</option>', 'Option inside a <select> menu', 'option select'],
  ['img', '<img src="${1}" alt="${2}" />', 'Embed an image with src and alt attributes', 'img image'],
  ['a', '<a href="${1}">${2:Link}</a>', 'Hyperlink anchor element', 'a link href'],
  ['form', '<form action="${1}" method="${2:post}">\n  ${3}\n  <button type="submit">${4:Submit}</button>\n</form>', 'HTML form container with submit button', 'form input button'],
  ['label', '<label for="${1}">${2:Label}</label>', 'Accessible label for a form control', 'label form input'],
  ['div', '<div class="${1}">\n  ${2}\n</div>', 'Generic block container', 'div container'],
  ['span', '<span>${1}</span>', 'Generic inline container', 'span inline'],
  ['p', '<p>${1}</p>', 'Paragraph of text', 'p paragraph'],
  ['h1', '<h1>${1}</h1>', 'Top-level heading', 'h1 heading'],
  ['h2', '<h2>${1}</h2>', 'Section heading', 'h2 heading'],
  ['h3', '<h3>${1}</h3>', 'Subsection heading', 'h3 heading'],
  ['section', '<section>\n  ${1}\n</section>', 'Thematic document section', 'section layout'],
  ['header', '<header>\n  ${1}\n</header>', 'Page or section header', 'header layout'],
  ['footer', '<footer>\n  ${1}\n</footer>', 'Page or section footer', 'footer layout'],
  ['nav', '<nav>\n  ${1}\n</nav>', 'Navigation links section', 'nav layout'],
  ['main', '<main>\n  ${1}\n</main>', 'Main document content', 'main layout'],
  ['ul', '<ul>\n  <li>${1}</li>\n</ul>', 'Unordered bulleted list', 'ul list'],
  ['ol', '<ol>\n  <li>${1}</li>\n</ol>', 'Ordered numbered list', 'ol list'],
  ['li', '<li>${1}</li>', 'List item', 'li list'],
  ['table', '<table>\n  <thead>\n    <tr><th>${1:Header}</th></tr>\n  </thead>\n  <tbody>\n    <tr><td>${2:Cell}</td></tr>\n  </tbody>\n</table>', 'HTML data table', 'table grid'],
  ['style', '<style>\n  ${1}\n</style>', 'Embedded CSS stylesheet block', 'style css'],
  ['script', '<script>\n  ${1}\n</script>', 'Inline JavaScript block', 'script js'],
  ['meta', '<meta name="${1:description}" content="${2}" />', 'Document metadata tag', 'meta head'],
  ['link', '<link rel="${1:stylesheet}" href="${2:style.css}" />', 'External resource link', 'link css head'],
];

const CSS_NAMED_COLORS = {
  aliceblue: '#f0f8ff', antiquewhite: '#faebd7', aqua: '#00ffff', aquamarine: '#7fffd4',
  azure: '#f0ffff', beige: '#f5f5dc', bisque: '#ffe4c4', black: '#000000',
  blanchedalmond: '#ffebcd', blue: '#0000ff', blueviolet: '#8a2be2', brown: '#a52a2a',
  burlywood: '#deb887', cadetblue: '#5f9ea0', chartreuse: '#7fff00', chocolate: '#d2691e',
  coral: '#ff7f50', cornflowerblue: '#6495ed', cornsilk: '#fff8dc', crimson: '#dc143c',
  cyan: '#00ffff', darkblue: '#00008b', darkcyan: '#008b8b', darkgoldenrod: '#b8860b',
  darkgray: '#a9a9a9', darkgreen: '#006400', darkgrey: '#a9a9a9', darkkhaki: '#bdb76b',
  darkmagenta: '#8b008b', darkolivegreen: '#556b2f', darkorange: '#ff8c00', darkorchid: '#9932cc',
  darkred: '#8b0000', darksalmon: '#e9967a', darkseagreen: '#8fbc8f', darkslateblue: '#483d8b',
  darkslategray: '#2f4f4f', darkslategrey: '#2f4f4f', darkturquoise: '#00ced1', darkviolet: '#9400d3',
  deeppink: '#ff1493', deepskyblue: '#00bfff', dimgray: '#696969', dimgrey: '#696969', dodgerblue: '#1e90ff',
  firebrick: '#b22222', floralwhite: '#fffaf0', forestgreen: '#228b22', fuchsia: '#ff00ff',
  gainsboro: '#dcdcdc', ghostwhite: '#f8f8ff', gold: '#ffd700', goldenrod: '#daa520',
  gray: '#808080', green: '#008000', greenyellow: '#adff2f', grey: '#808080',
  honeydew: '#f0fff0', hotpink: '#ff69b4', indianred: '#cd5c5c', indigo: '#4b0082',
  ivory: '#fffff0', khaki: '#f0e68c', lavender: '#e6e6fa', lawngreen: '#7cfc00',
  lightblue: '#add8e6', lightcoral: '#f08080', lightcyan: '#e0ffff', lightgray: '#d3d3d3', lightgrey: '#d3d3d3',
  lightgreen: '#90ee90', lightpink: '#ffb6c1', lightsalmon: '#ffa07a', lightseagreen: '#20b2aa',
  lightskyblue: '#87cefa', lightslategray: '#778899', lightslategrey: '#778899', lightsteelblue: '#b0c4de', lime: '#00ff00',
  limegreen: '#32cd32', linen: '#faf0e6', magenta: '#ff00ff', maroon: '#800000',
  mediumaquamarine: '#66cdaa', mediumblue: '#0000cd', mediumorchid: '#ba55d3', mediumpurple: '#9370db',
  mediumseagreen: '#3cb371', mediumslateblue: '#7b68ee', mediumspringgreen: '#00fa9a',
  mediumturquoise: '#48d1cc', mediumvioletred: '#c71585', midnightblue: '#191970',
  mintcream: '#f5fffa', mistyrose: '#ffe4e1', moccasin: '#ffe4b5', navajowhite: '#ffdead',
  navy: '#000080', oldlace: '#fdf5e6', olive: '#808000', olivedrab: '#6b8e23',
  orange: '#ffa500', orangered: '#ff4500', orchid: '#da70d6', palegoldenrod: '#eee8aa',
  palegreen: '#98fb98', paleturquoise: '#afeeee', palevioletred: '#db7093', papayawhip: '#ffefd5',
  peachpuff: '#ffdab9', peru: '#cd853f', pink: '#ffc0cb', plum: '#dda0dd',
  powderblue: '#b0e0e6', purple: '#800080', rebeccapurple: '#663399', red: '#ff0000',
  rosybrown: '#bc8f8f', royalblue: '#4169e1', saddlebrown: '#8b4513', salmon: '#fa8072',
  sandybrown: '#f4a460', seagreen: '#2e8b57', seashell: '#fff5ee', sienna: '#a0522d',
  silver: '#c0c0c0', skyblue: '#87ceeb', slateblue: '#6a5acd', slategray: '#708090', slategrey: '#708090',
  snow: '#fffafa', springgreen: '#00ff7f', steelblue: '#4682b4', tan: '#d2b48c',
  teal: '#008080', thistle: '#d8bfd8', tomato: '#ff6347', turquoise: '#40e0d0',
  violet: '#ee82ee', wheat: '#f5deb3', white: '#ffffff', whitesmoke: '#f5f5f5',
  yellow: '#ffff00', yellowgreen: '#9acd32',
};

const DEFAULT_SETTINGS = {
  fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  fontSize: 14,
  lineHeight: 0,
  tabSize: 2,
  insertSpaces: true,
  autoIndent: 'full',
  wordWrap: 'off',
  minimap: true,
  stickyScroll: false,
  lineNumbers: 'on',
  fontLigatures: true,
  bracketPairColorization: true,
  autoCloseBrackets: true,
  autoClosingQuotes: true,
  autoCloseHtmlTags: true,
  colorPreviews: true,
  formatOnPaste: false,
  formatOnSave: false,
  theme: 'dark',
  fontRendering: 'smooth',
  editorBackground: 'default',
  autocompleteEnabled: true,
  autoSuggestions: true,
  snippetSuggestions: true,
  parameterHints: true,
  quickSuggestions: true,
  autoSave: false,
  defaultFileType: 'html',
  explorerCompact: false,
  livePreview: true,
  previewAutoRefresh: true,
  previewOrientation: 'desktop',
  previewConsoleDefault: false,
  // Additive NXT Ultimate Master Upgrade settings
  watermarkEnabled: true,
  watermarkOpacity: 0.11,
  accentColor: '#007acc',
  sidebarPosition: 'left',
  reducedMotion: false,
  animationsEnabled: true,
  density: 'compact',
  cursorStyle: 'line',
  cursorBlinking: 'smooth',
  codeFolding: true,
  suggestDelay: 80,
  aiDefaultProvider: '',
  aiDefaultModel: '',
  aiResponseStyle: 'concise',
  aiAutoErrorAnalysis: false,
  aiContextLimit: 18000,
  aiRequireConsent: true,
  previewDefaultDevice: 'responsive',
  previewZoom: 1,
  fileExclusions: '.git,node_modules',
  saveConfirmation: false,
  defaultEncoding: 'utf-8',
  restoreSession: true,
  confirmBeforeDelete: true,
  highContrast: false,
};

const DEFAULT_LAYOUT = {
  activePanel: 'explorer',
  sidebarCollapsed: false,
  sidebarWidth: 260,
  previewOpen: false,
  previewViewport: 'desktop',
  previewConsoleOpen: false,
  previewConsoleHeight: 210,
  consoleOpen: false,
  consoleExpanded: false,
  consoleHeight: 210,
  symbolsBarOverride: null, // null = mobile/touch only, true/false = explicit toggle
  multicursorBarOverride: null, // null = mobile/touch only, true/false = explicit toggle
  bottomTab: 'console', // 'console' | 'problems' | 'output' | 'debug'
  lastHtmlEntryId: null,
  lastOpenedJsId: null,
  lastOpenedCssId: null,
  recentFileIds: [],
  previewDevice: {
    presetId: 'responsive',
    width: 390,
    height: 844,
    orientation: 'portrait',
  },
};

const DEVICE_PRESET_GROUPS = [
  {
    group: 'Responsive',
    items: [
      { id: 'responsive', name: 'Responsive / Auto', width: null, height: null, label: 'Auto' },
    ],
  },
  {
    group: 'Mobile',
    items: [
      { id: 'mobile-sm', name: 'Small Phone', width: 360, height: 640 },
      { id: 'mobile-std', name: 'Standard Phone', width: 390, height: 844 },
      { id: 'mobile-lg', name: 'Large Phone', width: 430, height: 932 },
    ],
  },
  {
    group: 'Tablet',
    items: [
      { id: 'tablet-sm', name: 'Small Tablet', width: 768, height: 1024 },
      { id: 'tablet-lg', name: 'Large Tablet', width: 1024, height: 1366 },
    ],
  },
  {
    group: 'Desktop',
    items: [
      { id: 'desktop-laptop', name: 'Laptop', width: 1280, height: 720 },
      { id: 'desktop-monitor', name: 'Desktop Monitor', width: 1920, height: 1080 },
    ],
  },
  {
    group: 'TV',
    items: [
      { id: 'tv-smart', name: 'Smart TV', width: 1920, height: 1080 },
      { id: 'tv-large', name: 'Large TV', width: 3840, height: 2160 },
    ],
  },
];

const ALL_DEVICE_PRESETS = DEVICE_PRESET_GROUPS.flatMap((g) => g.items);

/* --------------------------------------------------------------------------
   2. Default Starter Project (My Project/)
   -------------------------------------------------------------------------- */

function createDefaultWorkspace() {
  const rootId = 'folder-root';
  const htmlId = 'file-index-html';
  const cssId = 'file-style-css';
  const jsId = 'file-script-js';
  const now = Date.now();

  return {
    rootId,
    nodes: {
      [rootId]: {
        id: rootId,
        name: 'My Project',
        type: 'folder',
        parentId: null,
        isExpanded: true,
        updatedAt: now,
      },
      [htmlId]: {
        id: htmlId,
        name: 'index.html',
        type: 'file',
        parentId: rootId,
        updatedAt: now,
        content: `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>My Project</title>
    <link rel="stylesheet" href="style.css" />
  </head>
  <body>
    <main class="card">
      <h1>Welcome to NXT Code Editor</h1>
      <p class="subtitle">
        Edit <code>index.html</code>, <code>style.css</code>, or
        <code>script.js</code> and tap <strong>Run</strong> to launch the full-screen preview.
      </p>

      <div class="counter-panel">
        <span class="counter-label">Interactive counter</span>
        <div class="counter-controls">
          <button id="decrement-btn" type="button" aria-label="Decrease">−</button>
          <span id="counter-value" class="counter-value">0</span>
          <button id="increment-btn" type="button" aria-label="Increase">+</button>
        </div>
        <button id="reset-btn" class="reset-btn" type="button">Reset counter</button>
      </div>
    </main>

    <script src="script.js"></script>
  </body>
</html>
`,
      },
      [cssId]: {
        id: cssId,
        name: 'style.css',
        type: 'file',
        parentId: rootId,
        updatedAt: now,
        content: `:root {
  --bg: #0f1217;
  --surface: #181d26;
  --border: #2a3140;
  --text: #e6eaf0;
  --muted: #98a2b3;
  --accent: #3b82f6;
  --accent-hover: #60a5fa;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.card {
  width: 100%;
  max-width: 420px;
  padding: 28px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 12px;
}

h1 {
  margin: 0 0 8px;
  font-size: 22px;
  letter-spacing: -0.02em;
}

.subtitle {
  margin: 0 0 24px;
  color: var(--muted);
  font-size: 14px;
  line-height: 1.55;
}

code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  color: var(--accent-hover);
}

.counter-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 18px;
  border-top: 1px solid var(--border);
}

.counter-label {
  font-size: 12px;
  color: var(--muted);
}

.counter-controls {
  display: flex;
  align-items: center;
  gap: 16px;
}

.counter-controls button {
  width: 40px;
  height: 40px;
  border: none;
  border-radius: 8px;
  background: var(--accent);
  color: #ffffff;
  font-size: 20px;
  font-weight: 600;
  cursor: pointer;
}

.counter-controls button:hover {
  background: var(--accent-hover);
  color: #0b1120;
}

.counter-value {
  min-width: 48px;
  text-align: center;
  font-size: 28px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.reset-btn {
  align-self: flex-start;
  padding: 7px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 12.5px;
  cursor: pointer;
}

.reset-btn:hover {
  color: var(--text);
  border-color: var(--muted);
}
`,
      },
      [jsId]: {
        id: jsId,
        name: 'script.js',
        type: 'file',
        parentId: rootId,
        updatedAt: now,
        content: `const valueEl = document.getElementById('counter-value');
const incrementBtn = document.getElementById('increment-btn');
const decrementBtn = document.getElementById('decrement-btn');
const resetBtn = document.getElementById('reset-btn');

let count = 0;

function render(action) {
  if (!valueEl) return;
  valueEl.textContent = String(count);
  console.log(\`Counter \${action}:\`, count);
}

if (incrementBtn && decrementBtn && resetBtn) {
  incrementBtn.addEventListener('click', () => {
    count += 1;
    render('incremented');
  });

  decrementBtn.addEventListener('click', () => {
    count -= 1;
    render('decremented');
  });

  resetBtn.addEventListener('click', () => {
    count = 0;
    render('reset');
  });
}

console.info('My Project loaded successfully.');
`,
      },
    },
    openTabs: [htmlId, cssId, jsId],
    activeFileId: htmlId,
  };
}

/* --------------------------------------------------------------------------
   3. Application State
   -------------------------------------------------------------------------- */

const state = {
  workspace: loadFromStorage(STORAGE_KEYS.workspace, null) || createDefaultWorkspace(),
  settings: { ...DEFAULT_SETTINGS, ...loadFromStorage(STORAGE_KEYS.settings, {}) },
  layout: { ...DEFAULT_LAYOUT, ...loadFromStorage(STORAGE_KEYS.layout, {}) },
  editor: null,
  models: new Map(),
  viewStates: new Map(),
  dirtyFiles: new Set(),
  renamingId: null,
  selectedTreeId: null,

  // Console & Output buffers
  consoleEntries: [],
  consoleFilter: 'all',
  previewConsoleEntries: [],
  previewConsoleFilter: 'all',
  outputEntries: [],
  debugConsoleEntries: [],
  consoleHistory: [],
  consoleHistoryIndex: -1,
  activeConsoleSource: 'preview', // 'preview' | 'js-runner'

  // Cached project file index (invalidated on workspace mutations, never per keystroke)
  fileIndex: null,

  // Session clipboard fallback (ensures Cut/Copy/Paste works safely when browser denies permissions)
  clipboardBuffer: '',

  // Two-level full-screen category Menu page state (separate from Command Palette)
  menuNav: { open: false, category: null },

  // Device Preview panel & pre-preview focus/selection snapshot
  devicePanelOpen: false,
  deviceResizeObserver: null,
  prePreviewSnapshot: null,

  // Diagnostics & Search
  lastDiagnostics: [],
  gutterDecorations: null,
  currentDiagIndex: -1,
  diagnosticsFilter: 'all', // 'all' | 'error' | 'warning'
  expandedDiagnosticId: null,
  diagnosticDetailsByKey: new Map(),
  searchCaseSensitive: false,

  // Multi-cursor mode
  multiCursorMode: false,
  multiCursorDecorations: null,
  multiCursorCount: 1,

  // Centralized Editor Interaction Manager (prevents scroll/focus/selection conflicts)
  interaction: {
    isScrolling: false,
    isHandleDragging: false,
    isLongPressActive: false,
    isToolbarInteracting: false,
    keyboardOpen: false,
    baseViewportHeight: 0,
    suppressReleaseUntil: 0,
    suppressFocusUntil: 0,
    scrollClearTimer: null,
    mcToolbarBuilt: false,
  },

  // Touch selection handles & line-number menu
  selHandleDrag: null,
  lineMenu: { open: false, lineNumber: 1 },

  // Run 3s hold gesture state
  runHold: {
    timer: null,
    raf: null,
    startTime: 0,
    completed: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    suppressClick: false,
  },

  // Floating live preview (session-only geometry, independent from full-screen preview)
  floatingPreview: {
    open: false,
    minimized: false,
    maximized: false,
    mode: 'html', // 'html' | 'svg'
    entryId: null,
    svgFileId: null,
    rect: null,
    restoreRect: null,
    scrollY: 0,
    blobUrl: null,
    timer: null,
  },

  // Timers & Flags
  autoSaveTimer: null,
  previewTimer: null,
  saveFlashTimer: null,
  selectionToolbarRaf: null,
  colorDecorateTimer: null,
  htmlValidateTimer: null,
  svgValidateTimer: null,
  longPressTimer: null,
  activeMenu: null,
  contextTargetId: null,
  isApplyingAutoTag: false,
  lastPreviewBlobUrl: null,
  lastPreviewEntryId: null,
  previewMode: 'html', // 'html' | 'svg'
  lastSvgFileId: null,
  lastEditorSelection: null,
  colorDecorations: null,
  colorMatches: [],
  colorPicker: {
    open: false,
    targetRange: null,
    savedSelections: null,
    hue: 217,
    sat: 0.76,
    val: 0.96,
    alpha: 1,
    originalFormat: 'hex',
    isDraggingSV: false,
  },
  palette: {
    open: false,
    mode: 'files', // 'files' | 'outline' | 'commands'
    items: [],
    selectedIndex: 0,
  },
  disposables: [],
};

function sanitizeWorkspace() {
  if (!state.workspace || !state.workspace.nodes || !state.workspace.nodes[state.workspace.rootId]) {
    state.workspace = createDefaultWorkspace();
  }
  const nodes = state.workspace.nodes;
  state.workspace.openTabs = (state.workspace.openTabs || []).filter(
    (id) => nodes[id] && nodes[id].type === 'file'
  );
  if (!nodes[state.workspace.activeFileId] || nodes[state.workspace.activeFileId].type !== 'file') {
    state.workspace.activeFileId = state.workspace.openTabs[0] || null;
  }
  state.layout.recentFileIds = (Array.isArray(state.layout.recentFileIds) ? state.layout.recentFileIds : []).filter(
    (id) => nodes[id] && nodes[id].type === 'file'
  );
  if (state.layout.lastHtmlEntryId && (!nodes[state.layout.lastHtmlEntryId] || nodes[state.layout.lastHtmlEntryId].type !== 'file')) {
    state.layout.lastHtmlEntryId = null;
  }
  state.selectedTreeId = state.workspace.activeFileId || state.workspace.rootId;
}

sanitizeWorkspace();

function isMobileOrTouch() {
  return (
    window.innerWidth <= 820 ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
  );
}

function shouldShowSymbolsBar() {
  if (typeof state.layout.symbolsBarOverride === 'boolean') {
    return state.layout.symbolsBarOverride;
  }
  return isMobileOrTouch();
}

function shouldShowMultiCursorBar() {
  if (typeof state.layout.multicursorBarOverride === 'boolean') {
    return state.layout.multicursorBarOverride;
  }
  return isMobileOrTouch();
}

/* --------------------------------------------------------------------------
   4. Monaco Environment, Theme, Color Providers & Language Autocomplete
   -------------------------------------------------------------------------- */

self.MonacoEnvironment = {
  getWorker(_, label) {
    if (label === 'json') return new jsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less') return new cssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor') return new htmlWorker();
    if (label === 'typescript' || label === 'javascript') return new tsWorker();
    return new editorWorker();
  },
};

function configureMonacoServices() {
  monaco.editor.defineTheme('draftcode-dark', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'E6E6E6', background: '1F1F1F' },
      { token: 'comment', foreground: '7A7A7A', fontStyle: 'italic' },
      { token: 'comment.html', foreground: '7A7A7A', fontStyle: 'italic' },
      { token: 'comment.css', foreground: '7A7A7A', fontStyle: 'italic' },
      { token: 'comment.js', foreground: '7A7A7A', fontStyle: 'italic' },
      { token: 'tag', foreground: 'F47067' },
      { token: 'tag.html', foreground: 'F47067' },
      { token: 'metatag.html', foreground: '9E9E9E' },
      { token: 'delimiter.html', foreground: '858585' },
      { token: 'attribute.name.html', foreground: '79C0FF' },
      { token: 'attribute.value.html', foreground: 'A5D6A7' },
      { token: 'attribute.name.css', foreground: '79C0FF' },
      { token: 'attribute.value.css', foreground: 'E6B450' },
      { token: 'attribute.value.number.css', foreground: 'F08D49' },
      { token: 'attribute.value.unit.css', foreground: 'F08D49' },
      { token: 'attribute.value.hex.css', foreground: 'B8E986' },
      { token: 'variable.css', foreground: 'D2A8FF' },
      { token: 'keyword.css', foreground: 'FF7B72' },
      { token: 'keyword', foreground: 'C792EA' },
      { token: 'keyword.js', foreground: 'C792EA' },
      { token: 'keyword.python', foreground: 'C792EA' },
      { token: 'storage.type', foreground: 'C792EA' },
      { token: 'identifier', foreground: 'E6E6E6' },
      { token: 'type.identifier', foreground: '79C0FF' },
      { token: 'string', foreground: '98C379' },
      { token: 'string.js', foreground: '98C379' },
      { token: 'number', foreground: 'F08D49' },
      { token: 'regexp', foreground: '56B6C2' },
      { token: 'operator', foreground: '89DDFF' },
      { token: 'delimiter', foreground: 'A8A8A8' },
      { token: 'string.key.json', foreground: '79C0FF' },
      { token: 'string.value.json', foreground: '98C379' },
      { token: 'number.json', foreground: 'F08D49' },
      { token: 'keyword.json', foreground: 'FF9D5C' },
      { token: 'keyword.md', foreground: '60A5FA', fontStyle: 'bold' },
      { token: 'string.link.md', foreground: '79C0FF' },
      { token: 'variable.source.md', foreground: '98C379' },
    ],
    colors: {
      'editor.background': '#00000000',
      'editor.foreground': '#E6E6E6',
      'editor.lineHighlightBackground': '#28282888',
      'editor.selectionBackground': '#264F78AA',
      'editor.inactiveSelectionBackground': '#264F7855',
      'editor.wordHighlightBackground': '#3B82F626',
      'editor.findMatchBackground': '#3B82F655',
      'editor.findMatchHighlightBackground': '#3B82F630',
      'editorCursor.foreground': '#60A5FA',
      'editorLineNumber.foreground': '#666666',
      'editorLineNumber.activeForeground': '#D4D4D4',
      'editorIndentGuide.background1': '#2C2C2C',
      'editorIndentGuide.activeBackground1': '#444444',
      'editorWhitespace.foreground': '#333333',
      'editorBracketMatch.background': '#3B82F633',
      'editorBracketMatch.border': '#60A5FA99',
      'editorBracketHighlight.foreground1': '#79C0FF',
      'editorBracketHighlight.foreground2': '#D2A8FF',
      'editorBracketHighlight.foreground3': '#E6B450',
      'editorWidget.background': '#252526',
      'editorWidget.border': '#38383C',
      'editorSuggestWidget.background': '#252526',
      'editorSuggestWidget.border': '#3C3C42',
      'editorSuggestWidget.selectedBackground': '#2D3A4F',
      'editorSuggestWidget.highlightForeground': '#60A5FA',
      'editorHoverWidget.background': '#252526',
      'editorHoverWidget.border': '#3C3C42',
      'minimap.background': '#1F1F1F99',
      'scrollbarSlider.background': '#88888833',
      'scrollbarSlider.hoverBackground': '#88888855',
      'scrollbarSlider.activeBackground': '#88888877',
      'editorGutter.background': '#00000000',
      'editorOverviewRuler.border': '#2B2B2E',
    },
  });

  monaco.editor.defineTheme('draftcode-light', {
    base: 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: '111827', background: 'FFFFFF' },
      { token: 'comment', foreground: '6B7280', fontStyle: 'italic' },
      { token: 'tag', foreground: 'B91C1C' },
      { token: 'tag.html', foreground: 'B91C1C' },
      { token: 'attribute.name.html', foreground: '1D4ED8' },
      { token: 'attribute.value.html', foreground: '047857' },
      { token: 'keyword', foreground: '7C3AED' },
      { token: 'string', foreground: '047857' },
      { token: 'number', foreground: 'C2410C' },
      { token: 'type.identifier', foreground: '0369A1' },
    ],
    colors: {
      'editor.background': '#00000000',
      'editor.foreground': '#111827',
      'editor.lineHighlightBackground': '#F3F4F6AA',
      'editor.selectionBackground': '#BFDBFEAA',
      'editorCursor.foreground': '#2563EB',
      'editorLineNumber.foreground': '#9CA3AF',
      'editorLineNumber.activeForeground': '#111827',
      'editorGutter.background': '#00000000',
      'editorWidget.background': '#F8F9FB',
      'editorWidget.border': '#D7DCE4',
    },
  });

  monaco.editor.defineTheme('draftcode-hc', {
    base: 'hc-black',
    inherit: true,
    rules: [
      { token: '', foreground: 'FFFFFF', background: '000000' },
      { token: 'comment', foreground: 'A3E635', fontStyle: 'italic' },
      { token: 'string', foreground: 'FDE047' },
      { token: 'keyword', foreground: '7DD3FC', fontStyle: 'bold' },
      { token: 'number', foreground: 'FDBA74' },
    ],
    colors: {
      'editor.background': '#00000000',
      'editor.foreground': '#FFFFFF',
      'editor.lineHighlightBorder': '#007ACC',
      'editor.selectionBackground': '#007ACC88',
      'editorCursor.foreground': '#FFFFFF',
      'editorLineNumber.foreground': '#D4D4D4',
      'editorLineNumber.activeForeground': '#FFFFFF',
      'editorGutter.background': '#00000000',
      'editorWidget.background': '#0A0A0A',
      'editorWidget.border': '#6FC3DF',
    },
  });

  // Language workers & diagnostics
  monaco.typescript.javascriptDefaults.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ES2022,
    allowNonTsExtensions: true,
    allowJs: true,
    checkJs: false,
    lib: ['es2022', 'dom', 'dom.iterable'],
  });
  monaco.typescript.javascriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });

  monaco.typescript.typescriptDefaults.setCompilerOptions({
    target: monaco.typescript.ScriptTarget.ES2022,
    allowNonTsExtensions: true,
    strict: false,
    lib: ['es2022', 'dom', 'dom.iterable'],
  });
  monaco.typescript.typescriptDefaults.setDiagnosticsOptions({
    noSemanticValidation: false,
    noSyntaxValidation: false,
  });

  monaco.html.htmlDefaults.setOptions({
    suggest: { html5: true },
    format: { wrapLineLength: 100, indentInnerHtml: true },
  });
  // Disable built-in HTML/CSS color decorators so our single swatch engine never duplicates squares
  monaco.html.htmlDefaults.setModeConfiguration({
    ...monaco.html.htmlDefaults.modeConfiguration,
    colors: false,
  });

  monaco.css.cssDefaults.setOptions({
    validate: true,
    lint: {
      unknownProperties: 'warning',
      duplicateProperties: 'warning',
    },
  });
  monaco.css.cssDefaults.setModeConfiguration({
    ...monaco.css.cssDefaults.modeConfiguration,
    colors: false,
  });

  monaco.json.jsonDefaults.setDiagnosticsOptions({
    validate: true,
    allowComments: false,
  });

  registerLanguageCompletions();
  registerXmlSvgFormatter();
}

/* ---------- XML / SVG Indentation Formatter ---------- */

function formatXmlSvgString(source, indentUnit = '  ') {
  const normalized = source.replace(/>\s+</g, '><').trim();
  if (!normalized) return '';
  const tokens = normalized.match(/(<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/?[^>]+>|[^<]+)/gi);
  if (!tokens) return source;

  const lines = [];
  let depth = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const raw = tokens[i].trim();
    if (!raw) continue;

    if (/^<\//.test(raw)) {
      depth = Math.max(0, depth - 1);
      lines.push(`${indentUnit.repeat(depth)}${raw}`);
    } else if (/^<!--|^<\?|^<!DOCTYPE/i.test(raw) || /\/>$/.test(raw)) {
      lines.push(`${indentUnit.repeat(depth)}${raw}`);
    } else if (/^<[a-zA-Z][\w:-]*(\s+[^>]*)?>$/.test(raw)) {
      // Keep short leaf text inline: <title>Logo</title>
      const next = tokens[i + 1] ? tokens[i + 1].trim() : '';
      const next2 = tokens[i + 2] ? tokens[i + 2].trim() : '';
      const openName = (raw.match(/^<([a-zA-Z][\w:-]*)/) || [])[1];
      if (next && !next.startsWith('<') && next2.toLowerCase() === `</${openName.toLowerCase()}>` && next.length <= 60) {
        lines.push(`${indentUnit.repeat(depth)}${raw}${next}${next2}`);
        i += 2;
      } else {
        lines.push(`${indentUnit.repeat(depth)}${raw}`);
        depth += 1;
      }
    } else {
      lines.push(`${indentUnit.repeat(depth)}${raw}`);
    }
  }
  return lines.join('\n');
}

function registerXmlSvgFormatter() {
  monaco.languages.registerDocumentFormattingEditProvider('xml', {
    provideDocumentFormattingEdits(model, options) {
      const indentUnit = options.insertSpaces ? ' '.repeat(options.tabSize || 2) : '\t';
      const formatted = formatXmlSvgString(model.getValue(), indentUnit);
      return [
        {
          range: model.getFullModelRange(),
          text: formatted,
        },
      ];
    },
  });
  monaco.languages.registerDocumentRangeFormattingEditProvider('xml', {
    provideDocumentRangeFormattingEdits(model, range, options) {
      const indentUnit = options.insertSpaces ? ' '.repeat(options.tabSize || 2) : '\t';
      const slice = model.getValueInRange(range);
      const formatted = formatXmlSvgString(slice, indentUnit);
      return [{ range, text: formatted }];
    },
  });
}

/* ---------- Language-Isolated Autocomplete & Snippets ---------- */

function registerLanguageCompletions() {
  const K = monaco.languages.CompletionItemKind;
  const INS = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;

  const makeRange = (model, position) => {
    const word = model.getWordUntilPosition(position);
    return {
      startLineNumber: position.lineNumber,
      endLineNumber: position.lineNumber,
      startColumn: word.startColumn,
      endColumn: word.endColumn,
    };
  };

  // Common HTML attributes with docs
  const HTML_ATTR_LIST = [
    ['id', 'Unique identifier for the element'],
    ['class', 'Space-separated CSS class names'],
    ['style', 'Inline CSS declarations'],
    ['title', 'Tooltip advisory text'],
    ['lang', 'Primary language code (e.g. en)'],
    ['dir', 'Text directionality (ltr, rtl, auto)'],
    ['hidden', 'Hide element from rendering'],
    ['tabindex', 'Keyboard focus tab order'],
    ['role', 'ARIA semantic role'],
    ['href', 'Hyperlink URL destination'],
    ['src', 'Embedded resource URL'],
    ['alt', 'Alternative text for images'],
    ['target', 'Link browsing context (_blank, _self)'],
    ['rel', 'Relationship of linked resource'],
    ['type', 'Control or script/link MIME type'],
    ['name', 'Form control name'],
    ['value', 'Current or initial control value'],
    ['placeholder', 'Hint text shown when empty'],
    ['disabled', 'Disable interactive element'],
    ['required', 'Mark form field required'],
    ['checked', 'Checkbox or radio checked state'],
    ['selected', 'Default selected option'],
    ['onclick', 'Click inline event handler'],
    ['aria-label', 'Accessible name label'],
    ['data-', 'Custom data attribute prefix'],
  ];

  // Comprehensive CSS properties for style="" and <style> blocks
  const CSS_PROP_DOCS = [
    ['background', 'Shorthand for background color, image, repeat, position'],
    ['background-color', 'Sets background color of an element'],
    ['background-image', 'Sets background image or gradient'],
    ['background-size', 'Controls background image sizing (cover, contain)'],
    ['background-position', 'Sets starting position of background image'],
    ['color', 'Sets foreground text color'],
    ['font-size', 'Sets size of the font'],
    ['font-family', 'Specifies prioritized typeface list'],
    ['font-weight', 'Sets font thickness (400, 600, bold)'],
    ['font-style', 'Normal, italic, or oblique text style'],
    ['line-height', 'Sets vertical height of text lines'],
    ['letter-spacing', 'Adjusts spacing between characters'],
    ['text-align', 'Horizontal text alignment (left, center, right)'],
    ['text-decoration', 'Text underline, overline, or none'],
    ['text-transform', 'Uppercase, lowercase, or capitalize text'],
    ['margin', 'Outer spacing around an element'],
    ['margin-top', 'Top outer margin'],
    ['margin-right', 'Right outer margin'],
    ['margin-bottom', 'Bottom outer margin'],
    ['margin-left', 'Left outer margin'],
    ['padding', 'Inner spacing inside an element border'],
    ['padding-top', 'Top inner padding'],
    ['padding-right', 'Right inner padding'],
    ['padding-bottom', 'Bottom inner padding'],
    ['padding-left', 'Left inner padding'],
    ['display', 'Layout display type (block, flex, grid, inline-flex, none)'],
    ['position', 'Positioning scheme (relative, absolute, fixed, sticky)'],
    ['top', 'Top offset for positioned element'],
    ['right', 'Right offset for positioned element'],
    ['bottom', 'Bottom offset for positioned element'],
    ['left', 'Left offset for positioned element'],
    ['z-index', 'Stacking order along Z-axis'],
    ['width', 'Width of element box'],
    ['height', 'Height of element box'],
    ['min-width', 'Minimum element width'],
    ['max-width', 'Maximum element width'],
    ['min-height', 'Minimum element height'],
    ['max-height', 'Maximum element height'],
    ['overflow', 'Behavior for overflowing content'],
    ['border', 'Shorthand for width, style, and color'],
    ['border-color', 'Border line color'],
    ['border-width', 'Border line thickness'],
    ['border-style', 'Border style (solid, dashed, dotted, none)'],
    ['border-radius', 'Rounded corner radius'],
    ['box-shadow', 'Outer or inner drop shadow'],
    ['box-sizing', 'Box sizing model (border-box, content-box)'],
    ['opacity', 'Element transparency (0 to 1)'],
    ['flex', 'Flex grow, shrink, and basis shorthand'],
    ['flex-direction', 'Main axis direction (row, column)'],
    ['flex-wrap', 'Controls wrapping of flex items'],
    ['justify-content', 'Alignment along main flex/grid axis'],
    ['align-items', 'Alignment along cross flex/grid axis'],
    ['gap', 'Spacing between flex or grid tracks'],
    ['grid-template-columns', 'Defines column track sizes'],
    ['cursor', 'Mouse pointer cursor style'],
    ['transition', 'Smooth property change animation'],
    ['transform', '2D/3D scale, rotate, or translate'],
    ['visibility', 'Element visibility (visible, hidden)'],
  ];

  const CSS_VALUE_MAP = {
    display: ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'none'],
    position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
    'text-align': ['left', 'center', 'right', 'justify'],
    'font-weight': ['400', '500', '600', '700', 'normal', 'bold', 'lighter'],
    'font-style': ['normal', 'italic', 'oblique'],
    'justify-content': ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly'],
    'align-items': ['stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
    'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
    'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
    'box-sizing': ['border-box', 'content-box'],
    overflow: ['visible', 'hidden', 'auto', 'scroll', 'clip'],
    cursor: ['pointer', 'default', 'text', 'move', 'not-allowed', 'grab'],
    visibility: ['visible', 'hidden', 'collapse'],
    'text-decoration': ['none', 'underline', 'line-through', 'overline'],
    'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
    'border-style': ['none', 'solid', 'dashed', 'dotted', 'double'],
    'background-size': ['auto', 'cover', 'contain'],
    'background-position': ['center', 'top', 'bottom', 'left', 'right'],
  };

  const CSS_COLOR_PROPS = new Set([
    'color', 'background', 'background-color', 'border-color', 'outline-color',
    'fill', 'stroke', 'accent-color', 'caret-color', 'text-decoration-color',
  ]);

  const HTML_CONTEXT_TAGS_INFO = {
    body: 'Document body container',
    head: 'Document metadata container',
    html: 'Root HTML element',
    div: 'Generic block container',
    span: 'Generic inline container',
    button: 'Interactive clickable button',
    a: 'Anchor hyperlink',
    p: 'Paragraph text block',
    h1: 'Level 1 heading',
    h2: 'Level 2 heading',
    h3: 'Level 3 heading',
    h4: 'Level 4 heading',
    h5: 'Level 5 heading',
    h6: 'Level 6 heading',
    img: 'Embedded image (void)',
    input: 'Form input control (void)',
    form: 'Interactive form container',
    label: 'Form control label',
    select: 'Dropdown selection control',
    option: 'Option item inside <select>',
    textarea: 'Multi-line text input',
    section: 'Thematic document section',
    article: 'Self-contained content article',
    header: 'Introductory or nav header',
    footer: 'Closing footer section',
    nav: 'Navigation links region',
    main: 'Primary document content',
    ul: 'Unordered bulleted list',
    ol: 'Ordered numbered list',
    li: 'List item',
    style: 'Embedded CSS stylesheet block',
    script: 'Embedded or linked JavaScript',
    link: 'External resource link (void)',
    meta: 'Document metadata tag (void)',
  };

  const detectHtmlCtx = (fullBefore) => {
    // Skip inside HTML comments
    const lastCommentOpen = fullBefore.lastIndexOf('<!--');
    const lastCommentClose = fullBefore.lastIndexOf('-->');
    if (lastCommentOpen > lastCommentClose) return { kind: 'comment' };

    // Inside <style>...</style> block
    const styleOpens = fullBefore.match(/<style\b[^>]*>/gi);
    const styleCloses = fullBefore.match(/<\/style>/gi);
    if (styleOpens && (!styleCloses || styleOpens.length > styleCloses.length)) {
      const lastStyleEnd = fullBefore.toLowerCase().lastIndexOf('<style');
      const cssChunk = fullBefore.slice(lastStyleEnd);
      const afterCloseBracket = cssChunk.indexOf('>');
      if (afterCloseBracket !== -1) {
        const innerCss = cssChunk.slice(afterCloseBracket + 1);
        const lastDeclSep = Math.max(innerCss.lastIndexOf('{'), innerCss.lastIndexOf(';'), innerCss.lastIndexOf('}'));
        const currentDecl = innerCss.slice(lastDeclSep + 1);
        const colonIdx = currentDecl.indexOf(':');
        if (colonIdx !== -1) {
          const prop = currentDecl.slice(0, colonIdx).trim().toLowerCase();
          return { kind: 'css-value', prop };
        }
        return { kind: 'css-prop' };
      }
    }

    // Inside an open HTML tag `<tag ...`
    const lastLt = fullBefore.lastIndexOf('<');
    const lastGt = fullBefore.lastIndexOf('>');
    if (lastLt > lastGt) {
      const insideTag = fullBefore.slice(lastLt + 1);
      if (/^\//.test(insideTag)) return { kind: 'close-tag' };

      // Check if cursor is inside style="..." or style='...'
      const styleAttrMatch = insideTag.match(/\bstyle\s*=\s*(["'])([^"']*)$/i);
      if (styleAttrMatch) {
        const styleContent = styleAttrMatch[2];
        const parts = styleContent.split(';');
        const currentPart = parts[parts.length - 1];
        const colonIdx = currentPart.indexOf(':');
        if (colonIdx !== -1) {
          const prop = currentPart.slice(0, colonIdx).trim().toLowerCase();
          return { kind: 'css-value', prop };
        }
        return { kind: 'css-prop' };
      }

      // Check if inside an attribute value (e.g. <input type="...">)
      const attrValMatch = insideTag.match(/([\w:-]+)\s*=\s*(["'])([^"']*)$/);
      if (attrValMatch) {
        const tagM = insideTag.match(/^([a-zA-Z][\w-]*)/);
        return {
          kind: 'attr-value',
          tag: tagM ? tagM[1].toLowerCase() : '',
          attr: attrValMatch[1].toLowerCase(),
          prefix: attrValMatch[3] || '',
        };
      }

      // Tag name vs attribute name (case-insensitive for <Body style)
      const tagMatch = insideTag.match(/^([a-zA-Z][\w-]*)(\s+[\s\S]*)?$/);
      if (tagMatch && tagMatch[2] !== undefined) {
        return { kind: 'attr-name', tag: tagMatch[1].toLowerCase() };
      }
      return { kind: 'tag-name' };
    }

    return { kind: 'content' };
  };

  const buildCssPropSuggestions = (model, position, addTrailingSemi = true) => {
    const lineBefore = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
    const propMatch = lineBefore.match(/([a-zA-Z-]+)$/);
    const startCol = propMatch ? position.column - propMatch[1].length : position.column;
    const replaceRange = {
      startLineNumber: position.lineNumber,
      endLineNumber: position.lineNumber,
      startColumn: startCol,
      endColumn: position.column,
    };
    return CSS_PROP_DOCS.map(([prop, doc]) => ({
      label: prop,
      kind: K.Property,
      detail: 'CSS property',
      documentation: doc,
      insertText: addTrailingSemi ? `${prop}: $1;` : `${prop}: `,
      insertTextRules: addTrailingSemi ? INS : undefined,
      range: replaceRange,
    }));
  };

  const buildCssValueSuggestions = (model, position, prop) => {
    const lineBefore = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
    const valMatch = lineBefore.match(/([#a-zA-Z0-9_-]*)$/);
    const startCol = valMatch ? position.column - valMatch[1].length : position.column;
    const replaceRange = {
      startLineNumber: position.lineNumber,
      endLineNumber: position.lineNumber,
      startColumn: startCol,
      endColumn: position.column,
    };
    const items = [];
    const knownVals = CSS_VALUE_MAP[prop] || [];
    for (const v of knownVals) {
      items.push({ label: v, kind: K.Value, detail: `${prop} value`, insertText: v, range: replaceRange });
    }
    if (CSS_COLOR_PROPS.has(prop)) {
      const commonFormats = [
        ['transparent', 'Fully transparent color'],
        ['currentColor', 'Inherits text color'],
        ['#3b82f6', 'HEX accent blue example'],
        ['rgb(${1:59}, ${2:130}, ${3:246})', 'RGB color function'],
        ['rgba(${1:59}, ${2:130}, ${3:246}, ${4:0.5})', 'RGBA color with opacity'],
        ['hsl(${1:217}, ${2:91}%, ${3:60}%)', 'HSL color function'],
        ['hsla(${1:217}, ${2:91}%, ${3:60}%, ${4:0.5})', 'HSLA color with opacity'],
      ];
      for (const [val, doc] of commonFormats) {
        const isSnippet = val.includes('${');
        items.push({
          label: isSnippet ? val.replace(/\$\{\d+:([^}]+)\}/g, '$1') : val,
          kind: K.Color,
          detail: 'color',
          documentation: doc,
          insertText: val,
          insertTextRules: isSnippet ? INS : undefined,
          range: replaceRange,
        });
      }
      const popularColors = [
        'white', 'black', 'red', 'green', 'blue', 'yellow', 'orange', 'purple',
        'pink', 'cyan', 'gray', 'slate', 'crimson', 'coral', 'gold', 'teal',
        'navy', 'indigo', 'rebeccapurple', 'tomato', 'skyblue', 'limegreen',
      ];
      for (const cName of popularColors) {
        if (!CSS_NAMED_COLORS[cName]) continue;
        items.push({
          label: cName,
          kind: K.Color,
          detail: CSS_NAMED_COLORS[cName],
          documentation: `Named CSS color (${CSS_NAMED_COLORS[cName]})`,
          insertText: cName,
          range: replaceRange,
        });
      }
    }
    items.push(
      { label: 'inherit', kind: K.Keyword, detail: 'CSS keyword', insertText: 'inherit', range: replaceRange },
      { label: 'initial', kind: K.Keyword, detail: 'CSS keyword', insertText: 'initial', range: replaceRange },
      { label: 'unset', kind: K.Keyword, detail: 'CSS keyword', insertText: 'unset', range: replaceRange }
    );
    return items;
  };

  // HTML context-aware provider (tags, case-insensitive attributes, style="" CSS, <style> CSS, dynamic Emmet)
  monaco.languages.registerCompletionItemProvider('html', {
    triggerCharacters: ['<', ' ', ':', '"', "'", '.', '#', '>', '+', '*', ')', ']', '}'],
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      const lineBefore = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const fullBefore = model.getValueInRange({
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column,
      });

      const ctx = detectHtmlCtx(fullBefore);
      if (ctx.kind === 'comment') return { suggestions: [] };

      if (ctx.kind === 'css-prop') {
        return { suggestions: buildCssPropSuggestions(model, position, true) };
      }

      if (ctx.kind === 'css-value') {
        return { suggestions: buildCssValueSuggestions(model, position, ctx.prop) };
      }

      if (ctx.kind === 'attr-value') {
        const valStart = position.column - (ctx.prefix ? ctx.prefix.length : 0);
        const valRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: valStart,
          endColumn: position.column,
        };
        if (ctx.tag === 'input' && ctx.attr === 'type') {
          return {
            suggestions: HTML_INPUT_TYPES.map(([t, doc], idx) => ({
              label: t,
              kind: K.EnumMember,
              detail: '<input type="...">',
              documentation: doc,
              insertText: t,
              sortText: String(idx).padStart(2, '0'),
              range: valRange,
            })),
          };
        }
        // Automatic project image src completion (ONLY matching project image files, relative paths)
        if (ctx.tag === 'img' && ctx.attr === 'src') {
          const activeId = state.workspace.activeFileId;
          const images = getProjectFileIndex().images;
          const prefixLower = (ctx.prefix || '').toLowerCase();
          const matched = images
            .map((f) => ({
              file: f,
              rel: computeRelativePathBetweenFiles(activeId, f.id),
            }))
            .filter(({ rel, file }) => !prefixLower || rel.toLowerCase().includes(prefixLower) || file.name.toLowerCase().includes(prefixLower));
          return {
            suggestions: matched.map(({ file, rel }, idx) => ({
              label: rel,
              kind: K.File,
              detail: `Project image (${getExtension(file.name).toUpperCase()})`,
              documentation: `Relative path: ${rel}`,
              insertText: rel,
              filterText: `${rel} ${file.name}`,
              sortText: String(idx).padStart(3, '0'),
              range: valRange,
            })),
          };
        }
        // Smart JS file path completion inside <script src="">
        if (ctx.tag === 'script' && ctx.attr === 'src') {
          const activeId = state.workspace.activeFileId;
          const jsFiles = getSortedJsLinkCandidates();
          const prefixLower = (ctx.prefix || '').toLowerCase();
          return {
            suggestions: jsFiles
              .map((f) => ({ file: f, rel: computeRelativePathBetweenFiles(activeId, f.id) }))
              .filter(({ rel, file }) => !prefixLower || rel.toLowerCase().includes(prefixLower) || file.name.toLowerCase().includes(prefixLower))
              .map(({ file, rel }, idx) => ({
                label: rel,
                kind: K.File,
                detail: file.id === state.layout.lastOpenedJsId ? 'Last-opened JS file' : 'Project JS file',
                insertText: rel,
                sortText: String(idx).padStart(3, '0'),
                range: valRange,
              })),
          };
        }
        // Smart CSS file path completion inside <link href="">
        if (ctx.tag === 'link' && ctx.attr === 'href') {
          const activeId = state.workspace.activeFileId;
          const cssFiles = getSortedCssLinkCandidates();
          const prefixLower = (ctx.prefix || '').toLowerCase();
          return {
            suggestions: cssFiles
              .map((f) => ({ file: f, rel: computeRelativePathBetweenFiles(activeId, f.id) }))
              .filter(({ rel, file }) => !prefixLower || rel.toLowerCase().includes(prefixLower) || file.name.toLowerCase().includes(prefixLower))
              .map(({ file, rel }, idx) => ({
                label: rel,
                kind: K.File,
                detail: file.id === state.layout.lastOpenedCssId ? 'Last-opened CSS file' : 'Project CSS file',
                insertText: rel,
                sortText: String(idx).padStart(3, '0'),
                range: valRange,
              })),
          };
        }
        return { suggestions: [] };
      }

      if (ctx.kind === 'attr-name') {
        const imgPriority = ['src', 'alt', 'width', 'height', 'loading', 'title'];
        const isImg = ctx.tag === 'img';
        const attrPool = isImg
          ? [
              ...imgPriority.map((name) => {
                const found = HTML_ATTR_LIST.find(([a]) => a === name);
                return found || [name, `HTML <img> ${name} attribute`];
              }),
              ...HTML_ATTR_LIST.filter(([a]) => !imgPriority.includes(a)),
            ]
          : HTML_ATTR_LIST;
        return {
          suggestions: attrPool.map(([attr, doc], idx) => {
            let insertText = attr === 'hidden' || attr === 'disabled' || attr === 'required' || attr === 'checked' || attr === 'selected'
              ? attr
              : attr === 'data-'
              ? 'data-${1:name}="${2:value}"'
              : `${attr}="$1"`;
            if (isImg && attr === 'src') {
              insertText = 'src="$1" alt="$2"';
            }
            return {
              label: attr,
              kind: K.Property,
              detail: `<${ctx.tag}> attribute`,
              documentation: doc,
              insertText,
              insertTextRules: INS,
              sortText: isImg && imgPriority.includes(attr)
                ? `0_${String(idx).padStart(2, '0')}`
                : attr === 'style' || attr === 'class' || attr === 'id' || attr === 'type'
                ? `0_${attr}`
                : `1_${attr}`,
              range,
            };
          }),
        };
      }

      if (ctx.kind === 'tag-name') {
        const items = [];
        for (const tag of HTML_KNOWN_TAGS) {
          const isVoid = HTML_VOID_ELEMENTS.has(tag);
          const customSnippet = tag === 'img'
            ? 'img src="$1" alt="$2" />'
            : tag === 'a'
            ? 'a href="$1">$2</a>'
            : tag === 'button'
            ? 'button type="${1:button}">$2</button>'
            : tag === 'input'
            ? 'input type="${1:text}" name="$2" />'
            : isVoid ? `${tag} $1 />` : `${tag}>$1</${tag}>`;
          items.push({
            label: tag,
            kind: K.Class,
            detail: isVoid ? 'HTML void tag' : 'HTML element',
            documentation: HTML_CONTEXT_TAGS_INFO[tag] || `HTML <${tag}> element`,
            insertText: customSnippet,
            insertTextRules: INS,
            sortText: HTML_CONTEXT_TAGS_INFO[tag] ? `0_${tag}` : `1_${tag}`,
            range,
          });
        }
        return { suggestions: items };
      }

      if (ctx.kind !== 'content') return { suggestions: [] };

      const isBang = /!\s*$/.test(lineBefore);
      const tokenRange = (() => {
        const m = lineBefore.match(/([a-zA-Z0-9._-]+)$/);
        return {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: m ? position.column - m[1].length : position.column,
          endColumn: position.column,
        };
      })();

      const items = [
        {
          label: 'html5',
          kind: K.Snippet,
          documentation: 'Complete HTML5 document boilerplate',
          insertText:
            '<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${1:Document}</title>\n    <link rel="stylesheet" href="${2:style.css}" />\n  </head>\n  <body>\n    ${3}\n    <script src="${4:script.js}"></script>\n  </body>\n</html>',
          insertTextRules: INS,
          range: tokenRange,
        },
        {
          label: 'script',
          kind: K.Snippet,
          detail: 'HTML script tag',
          documentation: 'Inserts <script src=""></script> with cursor inside src',
          insertText: '<script src="$1"></script>',
          insertTextRules: INS,
          filterText: 'script script:src js',
          sortText: '00_script_1',
          range: tokenRange,
        },
        {
          label: 'Link JS File',
          kind: K.Reference,
          detail: 'Pick or auto-link project JS file',
          documentation: 'Inspects project .js/.mjs/.cjs files and links into <script src="">',
          insertText: '<script src=""></script>',
          filterText: 'script link js file',
          sortText: '00_script_2',
          range: tokenRange,
          command: { id: 'nxt.linkJsFile', title: 'Link JS File' },
        },
        {
          label: 'link',
          kind: K.Snippet,
          detail: 'HTML stylesheet link',
          documentation: 'Inserts <link rel="stylesheet" href="" /> with cursor inside href',
          insertText: '<link rel="stylesheet" href="$1" />',
          insertTextRules: INS,
          filterText: 'link link:css style css stylesheet',
          sortText: '00_link_1',
          range: tokenRange,
        },
        {
          label: 'style',
          kind: K.Snippet,
          detail: 'HTML stylesheet link / <style>',
          documentation: 'Inserts <link rel="stylesheet" href="" /> with cursor inside href',
          insertText: '<link rel="stylesheet" href="$1" />',
          insertTextRules: INS,
          filterText: 'style link:css css stylesheet',
          sortText: '00_link_2',
          range: tokenRange,
        },
        {
          label: 'Link CSS File',
          kind: K.Reference,
          detail: 'Pick or auto-link project CSS file',
          documentation: 'Inspects project .css/.scss files and links into <link rel="stylesheet" href="">',
          insertText: '<link rel="stylesheet" href="" />',
          filterText: 'link style css file stylesheet',
          sortText: '00_link_3',
          range: tokenRange,
          command: { id: 'nxt.linkCssFile', title: 'Link CSS File' },
        },
      ];

      // Rich element snippets with editable Tab stops (so typing `but` suggests button, input, textarea, select, option)
      for (const [label, snippet, doc, filterKeys] of HTML_ELEMENT_SNIPPETS) {
        items.push({
          label,
          kind: K.Snippet,
          detail: `<${label}> snippet`,
          documentation: { value: `**${doc}**\n\n\`\`\`html\n${snippet.replace(/\$\{\d+:?([^}]*)\}/g, '$1').replace(/\$\d+/g, '')}\n\`\`\`` },
          insertText: snippet,
          insertTextRules: INS,
          filterText: `${label} ${filterKeys}`,
          sortText: `1_${label}`,
          range: tokenRange,
        });
      }

      // Input shorthand variations: input.email, input.number, input.text, etc.
      for (const [t, doc] of HTML_INPUT_TYPES) {
        const isCheckOrRadio = t === 'checkbox' || t === 'radio';
        const isBtn = t === 'submit' || t === 'button';
        const snippet = isBtn
          ? `<input type="${t}" value="\${1:${t === 'submit' ? 'Submit' : 'Button'}}" />`
          : isCheckOrRadio
          ? `<input type="${t}" name="\${1:${t}}" id="\${2:${t}}" />`
          : `<input type="${t}" name="\${1:${t}}" placeholder="\${2}" />`;
        items.push({
          label: `input.${t}`,
          kind: K.Snippet,
          detail: `Typed ${t} input`,
          documentation: { value: `${doc}\n\n\`\`\`html\n<input type="${t}" />\n\`\`\`` },
          insertText: snippet,
          insertTextRules: INS,
          filterText: `input.${t} input:${t} ${t}`,
          sortText: `0_input_${t}`,
          range: tokenRange,
        });
      }

      // Dynamic Emmet preview matching the exact expression before cursor
      const emmetMatch = extractEmmetTokenBeforeCursor(lineBefore);
      if (emmetMatch && emmetMatch.token !== '!') {
        const isInputTypeShortcut = /^input\.([a-z]+)$/i.test(emmetMatch.token) && HTML_INPUT_TYPE_SET.has(emmetMatch.token.split('.')[1].toLowerCase());
        const isValidCandidate =
          !isInputTypeShortcut &&
          (/[.#>*+()\[\{]/.test(emmetMatch.token) ||
            HTML_KNOWN_TAGS.has(emmetMatch.token.toLowerCase()));
        if (isValidCandidate) {
          const indentUnit = state.settings.insertSpaces ? ' '.repeat(Number(state.settings.tabSize)) : '\t';
          const expanded = expandEmmetAbbreviation(emmetMatch.token, indentUnit);
          if (expanded) {
            const baseIndent = (lineBefore.match(/^\s*/) || [''])[0];
            const indented = expanded.text
              .split('\n')
              .map((l, idx) => (idx === 0 ? l : `${baseIndent}${l}`))
              .join('\n');
            items.unshift({
              label: emmetMatch.token,
              kind: K.Snippet,
              detail: 'Emmet abbreviation',
              documentation: { value: '```html\n' + indented + '\n```' },
              insertText: indented,
              sortText: '0000',
              preselect: true,
              filterText: emmetMatch.token,
              range: {
                startLineNumber: position.lineNumber,
                endLineNumber: position.lineNumber,
                startColumn: emmetMatch.startCol,
                endColumn: position.column,
              },
            });
          }
        }
      }

      if (isBang) {
        items.unshift({
          label: '!',
          kind: K.Snippet,
          detail: 'Emmet HTML5 boilerplate',
          documentation: 'Expand HTML5 document skeleton',
          insertText:
            '<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${1:Document}</title>\n  </head>\n  <body>\n    ${2}\n  </body>\n</html>',
          insertTextRules: INS,
          sortText: '0000',
          preselect: true,
          range: {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: position.column - 1,
            endColumn: position.column,
          },
        });
      }
      return { suggestions: items };
    },
  });

  // SVG element & attribute autocomplete (XML models used for .svg files)
  monaco.languages.registerCompletionItemProvider('xml', {
    triggerCharacters: ['<', ' '],
    provideCompletionItems(model, position) {
      const activeNode = state.workspace.activeFileId ? state.workspace.nodes[state.workspace.activeFileId] : null;
      if (activeNode && getExtension(activeNode.name) !== 'svg' && !model.uri.path.toLowerCase().endsWith('.svg')) {
        return { suggestions: [] };
      }
      const range = makeRange(model, position);
      const lineBefore = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const inTag = /<[^>]*$/.test(lineBefore);
      const afterTagName = /<[a-zA-Z][\w:-]*\s+[^>]*$/.test(lineBefore);

      if (afterTagName) {
        return {
          suggestions: SVG_ATTRS.map((attr) => ({
            label: attr,
            kind: K.Property,
            documentation: `SVG attribute: ${attr}`,
            insertText: `${attr}="$1"`,
            insertTextRules: INS,
            range,
          })),
        };
      }

      const suggestions = SVG_ELEMENTS.map((el) => {
        if (el === 'svg') {
          return {
            label: 'svg',
            kind: K.Snippet,
            documentation: 'SVG root container with viewBox',
            insertText: inTag
              ? 'svg viewBox="0 0 ${1:120} ${2:120}" width="${3:120}" height="${4:120}" xmlns="http://www.w3.org/2000/svg">\n  ${5}\n</svg>'
              : '<svg viewBox="0 0 ${1:120} ${2:120}" width="${3:120}" height="${4:120}" xmlns="http://www.w3.org/2000/svg">\n  ${5}\n</svg>',
            insertTextRules: INS,
            range,
          };
        }
        const selfClose = ['path', 'rect', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'stop', 'use'].includes(el);
        const body = selfClose ? `${el} $1 />` : `${el}>\n  $1\n</${el}>`;
        return {
          label: el,
          kind: K.Class,
          documentation: `SVG element <${el}>`,
          insertText: inTag ? body : `<${body}`,
          insertTextRules: INS,
          range,
        };
      });
      return { suggestions };
    },
  });

  // Complete CSS IntelliSense: properties, values, colors, functions, pseudo-classes, at-rules, variables (CSS files ONLY)
  const cssValueMap = {
    display: ['flex', 'grid', 'block', 'inline', 'inline-block', 'inline-flex', 'inline-grid', 'none', 'contents', 'flow-root', 'table', 'list-item'],
    position: ['relative', 'absolute', 'fixed', 'sticky', 'static'],
    'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
    'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
    'justify-content': ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly', 'start', 'end'],
    'align-items': ['stretch', 'center', 'flex-start', 'flex-end', 'baseline', 'start', 'end'],
    'align-content': ['stretch', 'center', 'flex-start', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
    'align-self': ['auto', 'stretch', 'center', 'flex-start', 'flex-end', 'baseline'],
    overflow: ['auto', 'hidden', 'scroll', 'visible', 'clip'],
    'overflow-x': ['auto', 'hidden', 'scroll', 'visible', 'clip'],
    'overflow-y': ['auto', 'hidden', 'scroll', 'visible', 'clip'],
    'text-align': ['left', 'center', 'right', 'justify', 'start', 'end'],
    'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
    'text-decoration': ['none', 'underline', 'line-through', 'overline'],
    'font-weight': ['100', '200', '300', '400', '500', '600', '700', '800', '900', 'normal', 'bold', 'lighter', 'bolder'],
    'font-style': ['normal', 'italic', 'oblique'],
    'box-sizing': ['border-box', 'content-box'],
    cursor: ['pointer', 'default', 'text', 'move', 'grab', 'grabbing', 'not-allowed', 'crosshair', 'zoom-in', 'zoom-out', 'wait', 'none'],
    'pointer-events': ['auto', 'none', 'all'],
    'user-select': ['none', 'auto', 'text', 'all'],
    visibility: ['visible', 'hidden', 'collapse'],
    'object-fit': ['cover', 'contain', 'fill', 'scale-down', 'none'],
    'background-size': ['cover', 'contain', 'auto', '100% 100%'],
    'background-repeat': ['no-repeat', 'repeat', 'repeat-x', 'repeat-y', 'space', 'round'],
    'background-position': ['center', 'top', 'bottom', 'left', 'right', 'top left', 'bottom right'],
    'border-style': ['solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'none'],
    'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
    'word-break': ['normal', 'break-all', 'keep-all', 'break-word'],
    'grid-auto-flow': ['row', 'column', 'dense', 'row dense', 'column dense'],
    'scroll-behavior': ['smooth', 'auto'],
    'mix-blend-mode': ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference'],
    'transition-timing-function': ['ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear', 'cubic-bezier(0.16, 1, 0.3, 1)'],
    'animation-fill-mode': ['none', 'forwards', 'backwards', 'both'],
    'animation-direction': ['normal', 'reverse', 'alternate', 'alternate-reverse'],
    float: ['left', 'right', 'none'],
    clear: ['left', 'right', 'both', 'none'],
    resize: ['none', 'both', 'horizontal', 'vertical'],
    appearance: ['none', 'auto'],
    'touch-action': ['auto', 'none', 'pan-x', 'pan-y', 'manipulation'],
  };
  const cssColorProps = new Set([
    'color', 'background', 'background-color', 'background-image', 'border', 'border-color',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'outline', 'outline-color', 'fill', 'stroke', 'accent-color', 'caret-color',
    'box-shadow', 'text-shadow', 'text-decoration-color', 'column-rule-color',
  ]);
  const cssAllProperties = [
    'accent-color', 'align-content', 'align-items', 'align-self', 'all', 'animation', 'animation-delay',
    'animation-direction', 'animation-duration', 'animation-fill-mode', 'animation-iteration-count',
    'animation-name', 'animation-play-state', 'animation-timing-function', 'appearance', 'aspect-ratio',
    'backdrop-filter', 'backface-visibility', 'background', 'background-attachment', 'background-clip',
    'background-color', 'background-image', 'background-origin', 'background-position', 'background-repeat',
    'background-size', 'border', 'border-bottom', 'border-bottom-color', 'border-bottom-left-radius',
    'border-bottom-right-radius', 'border-collapse', 'border-color', 'border-left', 'border-left-color',
    'border-radius', 'border-right', 'border-right-color', 'border-spacing', 'border-style', 'border-top',
    'border-top-color', 'border-width', 'bottom', 'box-shadow', 'box-sizing', 'caret-color', 'clear',
    'clip-path', 'color', 'color-scheme', 'column-gap', 'columns', 'contain', 'container-name',
    'container-type', 'content', 'cursor', 'direction', 'display', 'fill', 'filter', 'flex', 'flex-basis',
    'flex-direction', 'flex-flow', 'flex-grow', 'flex-shrink', 'flex-wrap', 'float', 'font', 'font-family',
    'font-size', 'font-style', 'font-variant-numeric', 'font-weight', 'gap', 'grid', 'grid-area',
    'grid-auto-columns', 'grid-auto-flow', 'grid-auto-rows', 'grid-column', 'grid-row', 'grid-template',
    'grid-template-areas', 'grid-template-columns', 'grid-template-rows', 'height', 'inset', 'isolation',
    'justify-content', 'justify-items', 'justify-self', 'left', 'letter-spacing', 'line-height',
    'list-style', 'list-style-type', 'margin', 'margin-bottom', 'margin-inline', 'margin-left',
    'margin-right', 'margin-top', 'max-height', 'max-width', 'min-height', 'min-width', 'mix-blend-mode',
    'object-fit', 'object-position', 'opacity', 'order', 'outline', 'outline-color', 'outline-offset',
    'overflow', 'overflow-wrap', 'overflow-x', 'overflow-y', 'padding', 'padding-block', 'padding-bottom',
    'padding-inline', 'padding-left', 'padding-right', 'padding-top', 'perspective', 'place-content',
    'place-items', 'pointer-events', 'position', 'resize', 'right', 'rotate', 'row-gap', 'scale',
    'scroll-behavior', 'scroll-snap-align', 'scroll-snap-type', 'scrollbar-width', 'stroke', 'stroke-width',
    'tab-size', 'table-layout', 'text-align', 'text-decoration', 'text-overflow', 'text-shadow',
    'text-transform', 'text-wrap', 'top', 'touch-action', 'transform', 'transform-origin', 'transition',
    'transition-delay', 'transition-duration', 'transition-property', 'transition-timing-function',
    'translate', 'user-select', 'vertical-align', 'visibility', 'white-space', 'width', 'will-change',
    'word-break', 'word-spacing', 'writing-mode', 'z-index',
  ];
  const cssPseudos = [
    ':hover', ':focus', ':focus-visible', ':focus-within', ':active', ':visited', ':disabled', ':enabled',
    ':checked', ':first-child', ':last-child', ':nth-child(n)', ':not(selector)', ':is(selector)',
    ':where(selector)', ':has(selector)', ':empty', ':root', '::before', '::after', '::placeholder',
    '::selection', '::marker', '::backdrop', '::scrollbar',
  ];
  const cssAtRules = [
    ['@media', '@media (max-width: ${1:768px}) {\n  ${2}\n}', 'Media query rule'],
    ['@keyframes', '@keyframes ${1:fadeIn} {\n  from { opacity: 0; }\n  to { opacity: 1; }\n}', 'Keyframe animation'],
    ['@supports', '@supports (${1:display: grid}) {\n  ${2}\n}', 'Feature query'],
    ['@layer', '@layer ${1:components} {\n  ${2}\n}', 'Cascade layer'],
    ['@container', '@container (min-width: ${1:400px}) {\n  ${2}\n}', 'Container query'],
    ['@import', "@import url('${1:styles.css}');", 'Import stylesheet'],
    ['@font-face', "@font-face {\n  font-family: '${1:Name}';\n  src: url('${2:font.woff2}') format('woff2');\n}", 'Custom webfont'],
  ];
  const cssFunctions = [
    ['rgb', 'rgb(${1:255}, ${2:0}, ${3:0})', 'RGB color'],
    ['rgba', 'rgba(${1:0}, ${2:122}, ${3:204}, ${4:0.5})', 'RGBA color with alpha'],
    ['hsl', 'hsl(${1:210}, ${2:100%}, ${3:50%})', 'HSL color'],
    ['hsla', 'hsla(${1:210}, ${2:100%}, ${3:50%}, ${4:0.5})', 'HSLA color with alpha'],
    ['oklch', 'oklch(${1:0.7} ${2:0.15} ${3:240})', 'OKLCH perceptual color'],
    ['hwb', 'hwb(${1:200} ${2:10%} ${3:10%})', 'HWB color'],
    ['linear-gradient', 'linear-gradient(${1:135deg}, ${2:#007acc}, ${3:#38bdf8})', 'Linear gradient'],
    ['radial-gradient', 'radial-gradient(circle, ${1:#007acc}, ${2:#1f1f1f})', 'Radial gradient'],
    ['conic-gradient', 'conic-gradient(${1:#007acc}, ${2:#38bdf8}, ${1:#007acc})', 'Conic gradient'],
    ['calc', 'calc(${1:100%} - ${2:24px})', 'CSS math expression'],
    ['clamp', 'clamp(${1:1rem}, ${2:2vw}, ${3:2rem})', 'Responsive clamped value'],
    ['min', 'min(${1:100%}, ${2:640px})', 'Minimum value'],
    ['max', 'max(${1:200px}, ${2:25%})', 'Maximum value'],
    ['minmax', 'minmax(${1:200px}, ${2:1fr})', 'Grid track range'],
    ['repeat', 'repeat(${1:auto-fit}, minmax(${2:220px}, 1fr))', 'Grid track repeat'],
    ['var', 'var(--${1:accent})', 'CSS custom property'],
  ];

  monaco.languages.registerCompletionItemProvider('css', {
    triggerCharacters: [':', '-', ' ', '@', '.', '#', '('],
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      const lineText = model.getLineContent(position.lineNumber);
      const lineBefore = lineText.slice(0, position.column - 1);
      const suggestions = [];

      // Value context: property: <value>
      const propMatch = lineBefore.match(/^\s*([a-z-]+)\s*:\s*([^;]*)$/i);
      if (propMatch) {
        const propName = propMatch[1].toLowerCase();
        const vals = cssValueMap[propName] || [];
        vals.forEach((v, idx) => {
          suggestions.push({
            label: v,
            kind: K.Value,
            detail: propName,
            insertText: v,
            sortText: `0_${String(idx).padStart(3, '0')}_${v}`,
            range,
          });
        });

        // Color values & functions for color properties
        if (cssColorProps.has(propName) || propName.startsWith('--')) {
          suggestions.push(
            { label: 'transparent', kind: K.Color, detail: 'Transparent', insertText: 'transparent', sortText: '0_color_0', range },
            { label: 'currentColor', kind: K.Color, detail: 'Inherited text color', insertText: 'currentColor', sortText: '0_color_1', range },
            { label: '#rrggbb', kind: K.Snippet, detail: 'HEX color', insertText: '#${1:007acc}', insertTextRules: INS, sortText: '0_color_2', range },
          );
          for (const [fn, snip, doc] of cssFunctions) {
            suggestions.push({ label: `${fn}()`, kind: K.Function, documentation: doc, insertText: snip, insertTextRules: INS, sortText: `1_fn_${fn}`, range });
          }
          if (typeof CSS_NAMED_COLORS === 'object') {
            for (const [name, hex] of Object.entries(CSS_NAMED_COLORS)) {
              suggestions.push({
                label: name,
                kind: K.Color,
                detail: hex,
                documentation: `${name} (${hex})`,
                insertText: name,
                sortText: `2_named_${name}`,
                range,
              });
            }
          }
        } else {
          for (const [fn, snip, doc] of cssFunctions.filter(([n]) => ['calc', 'clamp', 'min', 'max', 'minmax', 'repeat', 'var'].includes(n))) {
            suggestions.push({ label: `${fn}()`, kind: K.Function, documentation: doc, insertText: snip, insertTextRules: INS, sortText: `2_fn_${fn}`, range });
          }
        }

        // Workspace custom properties var(--...)
        if (typeof collectCssCustomProperties === 'function') {
          const varsMap = collectCssCustomProperties(model.getValue());
          for (const [varName, varVal] of varsMap.entries()) {
            suggestions.push({
              label: `var(${varName})`,
              kind: K.Variable,
              detail: varVal.slice(0, 32),
              insertText: `var(${varName})`,
              sortText: `1_var_${varName}`,
              range,
            });
          }
        }

        // Common universal keywords
        ['inherit', 'initial', 'unset', 'revert'].forEach((kw) => {
          suggestions.push({ label: kw, kind: K.Keyword, insertText: kw, sortText: `9_${kw}`, range });
        });
        return { suggestions };
      }

      // At-rule context
      if (/^\s*@[a-z-]*$/i.test(lineBefore)) {
        for (const [label, snip, doc] of cssAtRules) {
          suggestions.push({ label, kind: K.Keyword, documentation: doc, insertText: snip, insertTextRules: INS, range });
        }
        return { suggestions };
      }

      // Pseudo-class / pseudo-element context
      if (/:{1,2}[a-z-]*$/i.test(lineBefore)) {
        const beforeColon = lineBefore.replace(/:{1,2}[a-z-]*$/i, '');
        if (beforeColon.trim().length > 0 && !beforeColon.includes(';')) {
          for (const ps of cssPseudos) {
            suggestions.push({ label: ps, kind: K.Keyword, detail: 'pseudo selector', insertText: ps, range });
          }
          return { suggestions };
        }
      }

      // Property & snippet context
      for (const prop of cssAllProperties) {
        const hasSpace = lineText.slice(position.column - 1).trimStart().startsWith(':');
        suggestions.push({
          label: prop,
          kind: K.Property,
          detail: 'CSS property',
          insertText: hasSpace ? prop : `${prop}: `,
          sortText: `0_prop_${prop}`,
          command: hasSpace ? undefined : { id: 'editor.action.triggerSuggest', title: 'Suggest value' },
          range,
        });
      }

      suggestions.push(
        { label: 'flex-center', kind: K.Snippet, documentation: 'Center children with Flexbox', insertText: 'display: flex;\nalign-items: center;\njustify-content: center;', insertTextRules: INS, range },
        { label: 'grid-auto', kind: K.Snippet, documentation: 'Responsive CSS Grid auto-fit layout', insertText: 'display: grid;\ngrid-template-columns: repeat(auto-fit, minmax(${1:220px}, 1fr));\ngap: ${2:16px};', insertTextRules: INS, range },
        { label: 'media-mobile', kind: K.Snippet, documentation: 'Mobile breakpoint media query', insertText: '@media (max-width: ${1:768px}) {\n  ${2}\n}', insertTextRules: INS, range },
        { label: ':root variables', kind: K.Snippet, documentation: 'CSS custom properties block', insertText: ':root {\n  --${1:primary}: ${2:#007acc};\n}', insertTextRules: INS, range }
      );
      return { suggestions };
    },
  });

  // Context-aware JavaScript IntelliSense (JS files ONLY — no HTML leakage)
  const jsStatementKeywords = [
    ['let', 'Block-scoped mutable variable declaration'],
    ['const', 'Block-scoped constant declaration'],
    ['var', 'Function-scoped variable declaration'],
    ['function', 'Declare a function'],
    ['class', 'Declare a class'],
    ['async', 'Declare an async function'],
    ['await', 'Await a Promise resolution'],
    ['if', 'Conditional statement'],
    ['else', 'Alternative conditional branch'],
    ['for', 'Loop statement'],
    ['while', 'While loop statement'],
    ['switch', 'Switch statement'],
    ['try', 'Try/catch error handling block'],
    ['catch', 'Handle error thrown in try block'],
    ['return', 'Return value from function'],
    ['import', 'Import module bindings'],
    ['export', 'Export module bindings'],
  ];
  const jsArrayMethods = [
    ['map', 'map((item, index) => ...)', 'Creates a new array with transformed items'],
    ['filter', 'filter((item, index) => ...)', 'Creates a new array with matching items'],
    ['reduce', 'reduce((acc, item) => ..., initial)', 'Reduces array to a single value'],
    ['forEach', 'forEach((item, index) => ...)', 'Runs callback for each element'],
    ['find', 'find((item) => ...)', 'Returns first matching element'],
    ['some', 'some((item) => ...)', 'Checks if any element matches'],
    ['every', 'every((item) => ...)', 'Checks if all elements match'],
    ['includes', 'includes(value)', 'Checks if array contains value'],
    ['push', 'push(item)', 'Appends item(s) to end of array'],
    ['pop', 'pop()', 'Removes and returns last item'],
    ['slice', 'slice(start, end)', 'Returns shallow copy slice'],
    ['splice', 'splice(start, deleteCount)', 'Changes contents by removing/adding'],
    ['join', 'join(separator)', 'Joins elements into a string'],
    ['sort', 'sort((a, b) => a - b)', 'Sorts elements in place'],
  ];
  const jsStringMethods = [
    ['trim', 'trim()', 'Removes whitespace from both ends'],
    ['split', 'split(separator)', 'Splits string into array'],
    ['replace', 'replace(search, replacement)', 'Replaces first match'],
    ['replaceAll', 'replaceAll(search, replacement)', 'Replaces all matches'],
    ['toLowerCase', 'toLowerCase()', 'Converts to lowercase'],
    ['toUpperCase', 'toUpperCase()', 'Converts to uppercase'],
    ['startsWith', 'startsWith(prefix)', 'Checks start of string'],
    ['endsWith', 'endsWith(suffix)', 'Checks end of string'],
    ['substring', 'substring(start, end)', 'Extracts characters between indices'],
    ['padStart', 'padStart(length, pad)', 'Pads beginning of string'],
  ];
  const jsObjectPromiseDomMethods = [
    ['then', 'then((value) => ...)', 'Promise fulfillment handler'],
    ['catch', 'catch((err) => ...)', 'Promise rejection handler'],
    ['finally', 'finally(() => ...)', 'Runs after Promise settles'],
    ['keys', 'Object.keys(obj)', 'Array of own enumerable property names'],
    ['values', 'Object.values(obj)', 'Array of own enumerable property values'],
    ['entries', 'Object.entries(obj)', 'Array of [key, value] pairs'],
    ['assign', 'Object.assign(target, ...sources)', 'Copies properties onto target object'],
    ['querySelector', 'querySelector(selector)', 'Returns first matching element'],
    ['querySelectorAll', 'querySelectorAll(selector)', 'Returns NodeList of matching elements'],
    ['getElementById', 'getElementById(id)', 'Returns element by ID'],
    ['createElement', 'createElement(tagName)', 'Creates a new DOM element'],
    ['addEventListener', 'addEventListener(type, listener)', 'Registers event handler'],
    ['removeEventListener', 'removeEventListener(type, listener)', 'Removes event handler'],
    ['appendChild', 'appendChild(node)', 'Appends child node'],
    ['classList', 'element.classList', 'Access add/remove/toggle CSS classes'],
  ];

  monaco.languages.registerCompletionItemProvider('javascript', {
    triggerCharacters: ['.'],
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      const lineBefore = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const suggestions = [];

      // Skip comments & strings
      if (/\/\/.*$/.test(lineBefore)) return { suggestions: [] };

      const wordUntil = model.getWordUntilPosition(position);
      const prefixBeforeWord = lineBefore.slice(0, Math.max(0, wordUntil.startColumn - 1)).trimEnd();
      const isMemberAccess = prefixBeforeWord.endsWith('.');

      // At valid statement start only: start of line, after ';', '{', or '}' (not after `let age = 15`)
      const isStatementStart =
        !isMemberAccess &&
        (prefixBeforeWord === '' || /[;{}]$/.test(prefixBeforeWord));

      if (isMemberAccess) {
        for (const [name, detail, doc] of [...jsArrayMethods, ...jsStringMethods, ...jsObjectPromiseDomMethods]) {
          suggestions.push({
            label: name,
            kind: K.Method,
            detail,
            documentation: doc,
            insertText: name,
            range,
          });
        }
        return { suggestions };
      }

      if (isStatementStart) {
        for (const [kw, doc] of jsStatementKeywords) {
          suggestions.push({
            label: kw,
            kind: K.Keyword,
            detail: 'keyword',
            documentation: doc,
            insertText: kw,
            range,
          });
        }
      }

      // Snippets (statement start preferred)
      if (isStatementStart) {
        suggestions.push(
          { label: 'clg', kind: K.Snippet, detail: 'console.log()', documentation: 'Log value to console', insertText: 'console.log(${1});', insertTextRules: INS, range },
          { label: 'qs', kind: K.Snippet, detail: 'document.querySelector()', documentation: 'Select first matching DOM element', insertText: "document.querySelector('${1:selector}')", insertTextRules: INS, range },
          { label: 'ael', kind: K.Snippet, detail: 'addEventListener', documentation: 'Attach DOM event listener', insertText: "${1:element}.addEventListener('${2:click}', (${3:event}) => {\n  ${4}\n});", insertTextRules: INS, range },
          { label: 'fn', kind: K.Snippet, detail: 'function declaration', documentation: 'Create a named function', insertText: 'function ${1:name}(${2:params}) {\n  ${3}\n}', insertTextRules: INS, range },
          { label: 'afn', kind: K.Snippet, detail: 'arrow function', documentation: 'Create a const arrow function', insertText: 'const ${1:name} = (${2:params}) => {\n  ${3}\n};', insertTextRules: INS, range },
          { label: 'trycatch', kind: K.Snippet, detail: 'try / catch', documentation: 'Handle runtime errors', insertText: 'try {\n  ${1}\n} catch (${2:error}) {\n  console.error(${2:error});\n}', insertTextRules: INS, range },
          { label: 'fetch-json', kind: K.Snippet, detail: 'async fetch JSON', documentation: 'Fetch and parse JSON response', insertText: "async function ${1:fetchData}(${2:url}) {\n  const res = await fetch(${2:url});\n  if (!res.ok) throw new Error(\\`HTTP \\${res.status}\\`);\n  return res.json();\n}", insertTextRules: INS, range }
        );
      }

      // Current-file symbols (variables, functions, classes)
      const fullText = model.getValue();
      const seenSyms = new Set();
      const symRegex = /\b(?:const|let|var|function|class)\s+([a-zA-Z_$][\w$]*)/g;
      let sm;
      while ((sm = symRegex.exec(fullText)) !== null) {
        const name = sm[1];
        if (seenSyms.has(name) || name === wordUntil.word) continue;
        seenSyms.add(name);
        suggestions.push({
          label: name,
          kind: sm[0].startsWith('function') ? K.Function : sm[0].startsWith('class') ? K.Class : K.Variable,
          detail: 'Current file',
          insertText: name,
          range,
        });
      }

      // Core built-in globals (when not at trailing declaration value nonsense)
      if (isStatementStart || /[=(,:+?\[]$/.test(prefixBeforeWord)) {
        const builtins = [
          ['document', K.Variable, 'DOM document root'],
          ['window', K.Variable, 'Browser window object'],
          ['console', K.Variable, 'Console logging API'],
          ['Math', K.Variable, 'Standard Math utilities'],
          ['JSON', K.Variable, 'JSON.parse / JSON.stringify'],
          ['Array', K.Class, 'Array constructor & helpers'],
          ['Object', K.Class, 'Object constructor & helpers'],
          ['Promise', K.Class, 'Asynchronous Promise'],
          ['Date', K.Class, 'Date & time constructor'],
          ['Map', K.Class, 'Key-value Map collection'],
          ['Set', K.Class, 'Unique value Set collection'],
          ['fetch', K.Function, 'Network request returning Promise<Response>'],
          ['localStorage', K.Variable, 'Persistent browser key-value storage'],
          ['sessionStorage', K.Variable, 'Tab-scoped browser storage'],
          ['navigator', K.Variable, 'Browser navigator APIs'],
          ['location', K.Variable, 'Current URL location API'],
          ['history', K.Variable, 'Browser history API'],
          ['URL', K.Class, 'URL parser & builder'],
          ['URLSearchParams', K.Class, 'Query string helper'],
          ['FormData', K.Class, 'Form payload builder'],
          ['AbortController', K.Class, 'Cancel fetch or async work'],
          ['crypto', K.Variable, 'Web Crypto API'],
          ['requestAnimationFrame', K.Function, 'Schedule frame callback'],
          ['setTimeout', K.Function, 'Schedule callback after delay (ms)'],
          ['setInterval', K.Function, 'Repeat callback every interval (ms)'],
          ['parseInt', K.Function, 'Parse integer from string'],
          ['parseFloat', K.Function, 'Parse floating-point number'],
        ];
        for (const [label, kind, doc] of builtins) {
          suggestions.push({ label, kind, documentation: doc, insertText: label, range });
        }
      }

      return { suggestions };
    },
  });

  // TypeScript types & snippets (TS files ONLY)
  monaco.languages.registerCompletionItemProvider('typescript', {
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      return {
        suggestions: [
          { label: 'interface', kind: K.Snippet, documentation: 'TypeScript interface', insertText: 'interface ${1:Name} {\n  ${2:id}: ${3:string};\n}', insertTextRules: INS, range },
          { label: 'type', kind: K.Snippet, documentation: 'TypeScript type alias', insertText: 'type ${1:Name} = ${2:string};', insertTextRules: INS, range },
          { label: 'clg', kind: K.Snippet, documentation: 'console.log()', insertText: 'console.log(${1});', insertTextRules: INS, range },
          { label: 'tfn', kind: K.Snippet, documentation: 'Typed function', insertText: 'function ${1:name}(${2:value}: ${3:string}): ${4:void} {\n  ${5}\n}', insertTextRules: INS, range },
        ],
      };
    },
  });

  // JSON structure snippets
  monaco.languages.registerCompletionItemProvider('json', {
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      return {
        suggestions: [
          { label: 'object', kind: K.Snippet, documentation: 'JSON key-value object', insertText: '{\n  "${1:key}": "${2:value}"\n}', insertTextRules: INS, range },
          { label: 'array', kind: K.Snippet, documentation: 'JSON array property', insertText: '"${1:items}": [\n  ${2}\n]', insertTextRules: INS, range },
        ],
      };
    },
  });

  // Python keywords & common syntax (Python files ONLY)
  const pyKeywords = [
    'def', 'class', 'import', 'from', 'as', 'if', 'elif', 'else', 'for', 'while',
    'return', 'break', 'continue', 'pass', 'try', 'except', 'finally', 'raise',
    'with', 'lambda', 'yield', 'True', 'False', 'None', 'and', 'or', 'not', 'in',
    'is', 'global', 'nonlocal', 'async', 'await', 'print', 'len', 'range', 'list',
    'dict', 'set', 'tuple', 'str', 'int', 'float', 'bool', 'enumerate', 'zip',
  ];
  monaco.languages.registerCompletionItemProvider('python', {
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      const suggestions = pyKeywords.map((kw) => ({
        label: kw,
        kind: K.Keyword,
        insertText: kw,
        range,
      }));
      suggestions.push(
        { label: 'def fn', kind: K.Snippet, documentation: 'Define Python function', insertText: 'def ${1:name}(${2:args}):\n    ${3:pass}', insertTextRules: INS, range },
        { label: 'ifmain', kind: K.Snippet, documentation: 'Main entry guard', insertText: 'if __name__ == "__main__":\n    ${1:main()}', insertTextRules: INS, range },
        { label: 'forrange', kind: K.Snippet, documentation: 'For loop over range', insertText: 'for ${1:i} in range(${2:10}):\n    ${3:print(i)}', insertTextRules: INS, range }
      );
      return { suggestions };
    },
  });

  // Java keywords & snippets
  const javaKeywords = [
    'public', 'private', 'protected', 'class', 'interface', 'static', 'final', 'void',
    'int', 'double', 'boolean', 'char', 'String', 'new', 'return', 'if', 'else',
    'for', 'while', 'switch', 'case', 'break', 'continue', 'try', 'catch', 'finally',
    'import', 'package', 'extends', 'implements', 'this', 'super', 'null', 'true', 'false',
  ];
  monaco.languages.registerCompletionItemProvider('java', {
    provideCompletionItems(model, position) {
      const range = makeRange(model, position);
      const suggestions = javaKeywords.map((kw) => ({ label: kw, kind: K.Keyword, insertText: kw, range }));
      suggestions.push(
        { label: 'main', kind: K.Snippet, documentation: 'Java main method', insertText: 'public static void main(String[] args) {\n  ${1}\n}', insertTextRules: INS, range },
        { label: 'sout', kind: K.Snippet, documentation: 'System.out.println()', insertText: 'System.out.println(${1});', insertTextRules: INS, range }
      );
      return { suggestions };
    },
  });

  // C & C++ keywords & snippets
  const cKeywords = [
    'int', 'float', 'double', 'char', 'void', 'const', 'struct', 'typedef', 'enum',
    'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'break', 'continue', 'return',
    'sizeof', 'NULL', 'static', 'extern', 'printf', 'scanf', 'malloc', 'free',
  ];
  const cppExtra = ['class', 'public', 'private', 'protected', 'namespace', 'using', 'std', 'cout', 'cin', 'endl', 'vector', 'string', 'auto', 'nullptr', 'true', 'false', 'bool', 'template'];

  for (const lang of ['c', 'cpp']) {
    const words = lang === 'cpp' ? [...cKeywords, ...cppExtra] : cKeywords;
    monaco.languages.registerCompletionItemProvider(lang, {
      provideCompletionItems(model, position) {
        const range = makeRange(model, position);
        const suggestions = words.map((kw) => ({ label: kw, kind: K.Keyword, insertText: kw, range }));
        if (lang === 'c') {
          suggestions.push({ label: 'main', kind: K.Snippet, documentation: 'C main function', insertText: '#include <stdio.h>\n\nint main(void) {\n  ${1:printf("Hello\\n");}\n  return 0;\n}', insertTextRules: INS, range });
        } else {
          suggestions.push({ label: 'main', kind: K.Snippet, documentation: 'C++ main function', insertText: '#include <iostream>\n\nint main() {\n  ${1:std::cout << "Hello" << std::endl;}\n  return 0;\n}', insertTextRules: INS, range });
        }
        return { suggestions };
      },
    });
  }
}

/* ---------- Inline Color Preview Decorations & Native Picker ---------- */

let _colorProbeEl = null;
let _colorCanvasCtx = null;

function getColorProbeContext() {
  if (!_colorCanvasCtx && typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    _colorCanvasCtx = c.getContext('2d');
  }
  return _colorCanvasCtx;
}

function getColorProbeElement() {
  if (!_colorProbeEl && typeof document !== 'undefined' && document.body) {
    _colorProbeEl = document.createElement('span');
    _colorProbeEl.setAttribute('aria-hidden', 'true');
    _colorProbeEl.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;left:-9999px;top:-9999px;';
    document.body.appendChild(_colorProbeEl);
  }
  return _colorProbeEl;
}

// Parse standard CSS colors via browser CSS parser (handles all named colors, hex 3/4/6/8,
// comma & space-separated rgb/rgba/hsl/hsla, hwb, lab, lch, oklab, oklch, color())
function parseStandardCssColorViaBrowser(raw) {
  const s = raw.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'transparent') return { red: 0, green: 0, blue: 0, alpha: 0 };

  if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function') {
    if (!CSS.supports('color', s)) return null;
  }

  // Try 2D canvas first for fast sRGB extraction
  const ctx = getColorProbeContext();
  if (ctx) {
    ctx.fillStyle = '#010203';
    ctx.fillStyle = s;
    const norm = ctx.fillStyle;
    // Detect unchanged sentinel unless user actually typed #010203
    if (norm !== '#010203' || /^#0?10?20?3$/i.test(lower)) {
      if (norm.startsWith('#')) {
        const parsedHex = parseHexToRgba01(norm);
        if (parsedHex) return parsedHex;
      }
      const m = norm.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i);
      if (m) {
        return {
          red: Math.min(255, Math.max(0, Number(m[1]))) / 255,
          green: Math.min(255, Math.max(0, Number(m[2]))) / 255,
          blue: Math.min(255, Math.max(0, Number(m[3]))) / 255,
          alpha: m[4] !== undefined ? Math.min(1, Math.max(0, Number(m[4]))) : 1,
        };
      }
    }
  }

  // Fallback to computed style on detached probe element (handles color(), oklch(), lab(), lch(), hwb())
  const el = getColorProbeElement();
  if (el && typeof window !== 'undefined' && window.getComputedStyle) {
    el.style.color = '';
    el.style.color = s;
    if (el.style.color) {
      const comp = window.getComputedStyle(el).color;
      const m = comp && comp.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/i);
      if (m) {
        return {
          red: Math.min(255, Math.max(0, Number(m[1]))) / 255,
          green: Math.min(255, Math.max(0, Number(m[2]))) / 255,
          blue: Math.min(255, Math.max(0, Number(m[3]))) / 255,
          alpha: m[4] !== undefined ? Math.min(1, Math.max(0, Number(m[4]))) : 1,
        };
      }
    }
  }
  return null;
}

function parseCssColorToRgba01(raw) {
  const s = raw.trim().toLowerCase();

  if (s === 'transparent') {
    return { red: 0, green: 0, blue: 0, alpha: 0 };
  }
  // Named color (instant map lookup covering all standard CSS names)
  if (CSS_NAMED_COLORS[s]) {
    return parseHexToRgba01(CSS_NAMED_COLORS[s]);
  }
  // Hex (3, 4, 6, 8 digits)
  if (s.startsWith('#')) {
    return parseHexToRgba01(s);
  }
  // rgb() / rgba() (comma & modern space/slash syntax)
  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+%?)\s*(?:,\s*|\s+)([\d.]+%?)\s*(?:,\s*|\s+)([\d.]+%?)(?:\s*(?:,|\/)\s*([\d.]+%?))?\s*\)$/);
  if (rgbMatch) {
    const ch = (v) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const al = (v) => (v === undefined ? 1 : v.endsWith('%') ? parseFloat(v) / 100 : parseFloat(v));
    return {
      red: Math.min(255, Math.max(0, ch(rgbMatch[1]))) / 255,
      green: Math.min(255, Math.max(0, ch(rgbMatch[2]))) / 255,
      blue: Math.min(255, Math.max(0, ch(rgbMatch[3]))) / 255,
      alpha: Math.min(1, Math.max(0, al(rgbMatch[4]))),
    };
  }
  // hsl() / hsla() (comma & modern space/slash syntax)
  const hslMatch = s.match(/^hsla?\(\s*([-\d.]+)(?:deg|grad|rad|turn)?\s*(?:,\s*|\s+)([\d.]+)%\s*(?:,\s*|\s+)([\d.]+)%(?:\s*(?:,|\/)\s*([\d.]+%?))?\s*\)$/);
  if (hslMatch) {
    let rawH = parseFloat(hslMatch[1]);
    if (/turn/.test(s)) rawH *= 360;
    else if (/rad/.test(s)) rawH *= (180 / Math.PI);
    else if (/grad/.test(s)) rawH *= 0.9;
    const h = ((rawH % 360) + 360) % 360;
    const sat = Math.min(100, Math.max(0, Number(hslMatch[2]))) / 100;
    const lig = Math.min(100, Math.max(0, Number(hslMatch[3]))) / 100;
    const alpha = hslMatch[4] !== undefined
      ? Math.min(1, Math.max(0, hslMatch[4].endsWith('%') ? parseFloat(hslMatch[4]) / 100 : parseFloat(hslMatch[4])))
      : 1;
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = lig - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return { red: r + m, green: g + m, blue: b + m, alpha };
  }
  // hwb() fallback math (also works in environments without CSS.supports)
  const hwbMatch = s.match(/^hwb\(\s*([-\d.]+)(?:deg)?\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+%?))?\s*\)$/);
  if (hwbMatch) {
    const h = ((parseFloat(hwbMatch[1]) % 360) + 360) % 360;
    let w = Math.max(0, Math.min(100, parseFloat(hwbMatch[2]))) / 100;
    let bk = Math.max(0, Math.min(100, parseFloat(hwbMatch[3]))) / 100;
    const alpha = hwbMatch[4] !== undefined
      ? Math.min(1, Math.max(0, hwbMatch[4].endsWith('%') ? parseFloat(hwbMatch[4]) / 100 : parseFloat(hwbMatch[4])))
      : 1;
    if (w + bk >= 1) {
      const gray = w / (w + bk);
      return { red: gray, green: gray, blue: gray, alpha };
    }
    const pure = hsvToRgba01(h, 1, 1, alpha);
    const scale = 1 - w - bk;
    return {
      red: pure.red * scale + w,
      green: pure.green * scale + w,
      blue: pure.blue * scale + w,
      alpha,
    };
  }
  // Delegate lab(), lch(), oklab(), oklch(), color(), and any other valid CSS Color 4 syntax to browser parser
  if (/^(lab|lch|oklab|oklch|color|color-mix)\(/i.test(s)) {
    return parseStandardCssColorViaBrowser(raw);
  }
  return null;
}

/* ---------- Separate Intelligent Descriptive Color-Name Resolver ----------
   Strictly distinct from valid CSS keywords. Returns { rgba, label, isSuggestion: true }. */

const DESCRIPTIVE_COLOR_ALIASES = {
  'sky blue': '#87CEEB',
  'ocean blue': '#006994',
  'navy blue': '#000080',
  'baby blue': '#89CFF0',
  'ice blue': '#D6F0FF',
  'midnight blue': '#191970',
  'electric blue': '#2563EB',
  'blue violet': '#8A2BE2',
  'purple blue': '#6366F1',
  'bluish yellow': '#B8D43A',
  'yellowish blue': '#6DA3A1',
  'greenish yellow': '#ADFF2F',
  'yellowish green': '#9ACD32',
  'bluish green': '#0D9488',
  'greenish blue': '#0E7490',
  'reddish orange': '#FF5349',
  'orangish red': '#FF4500',
  'reddish purple': '#9D174D',
  'purplish red': '#BE185D',
  'reddish brown': '#8B3A3A',
  'pinkish red': '#E11D48',
  'light purple': '#C084FC',
  'dark purple': '#581C87',
  'light pink': '#FFB6C1',
  'dark pink': '#BE185D',
  'hot pink': '#FF69B4',
  'warm orange': '#F97316',
  'burnt orange': '#CC5500',
  'pale green': '#98FB98',
  'mint green': '#6EE7B7',
  'emerald green': '#10B981',
  'forest green': '#228B22',
  'sage green': '#9CAF88',
  'deep red': '#8B0000',
  'blood red': '#7F1D1D',
  'bright red': '#EF4444',
  'soft red': '#F87171',
  'warm red': '#DC2626',
  'bright yellow': '#FACC15',
  'warm yellow': '#FBBF24',
  'pale yellow': '#FEF08A',
  'golden yellow': '#FFD700',
  'light gray': '#D3D3D3',
  'light grey': '#D3D3D3',
  'dark gray': '#4B5563',
  'dark grey': '#4B5563',
  'charcoal gray': '#36454F',
  'charcoal': '#36454F',
  'off white': '#F8FAFC',
  'cream white': '#FFFDD0',
  'soft white': '#F1F5F9',
  'rose gold': '#B76E79',
  'dusty rose': '#C08081',
  'teal blue': '#0F766E',
  'royal purple': '#6D28D9',
  'soft lavender': '#D8B4FE',
  'light brown': '#C4A484',
  'dark brown': '#4A2C2A',
  'coffee brown': '#6F4E37',
  'sunset orange': '#FB7185',
  'peach orange': '#FDBA74',
  'aqua blue': '#22D3EE',
};

const BASE_COLOR_WORDS = {
  red: '#EF4444', blue: '#3B82F6', green: '#22C55E', yellow: '#EAB308',
  orange: '#F97316', purple: '#A855F7', violet: '#8B5CF6', pink: '#EC4899',
  cyan: '#06B6D4', teal: '#14B8A6', indigo: '#6366F1', brown: '#92400E',
  gray: '#6B7280', grey: '#6B7280', black: '#111827', white: '#FFFFFF',
  lime: '#84CC16', gold: '#F59E0B', silver: '#CBD5E1', coral: '#FB7185',
  magenta: '#D946EF', turquoise: '#2DD4BF', navy: '#1E3A8A', amber: '#F59E0B',
};

function mixRgba01(a, b, weightB = 0.5) {
  const wA = 1 - weightB;
  return {
    red: Math.min(1, Math.max(0, a.red * wA + b.red * weightB)),
    green: Math.min(1, Math.max(0, a.green * wA + b.green * weightB)),
    blue: Math.min(1, Math.max(0, a.blue * wA + b.blue * weightB)),
    alpha: 1,
  };
}

function resolveDescriptiveColorName(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length < 3 || cleaned.length > 32) return null;
  // Never intercept exact valid CSS named colors
  if (CSS_NAMED_COLORS[cleaned]) return null;
  // Also skip joined single CSS color keywords (e.g. "blueviolet") — those are standard valid CSS
  if (CSS_NAMED_COLORS[cleaned.replace(/\s+/g, '')]) {
    const joined = cleaned.replace(/\s+/g, '');
    return {
      rgba: parseHexToRgba01(CSS_NAMED_COLORS[joined]),
      label: joined,
      note: `Did you mean valid CSS "${joined}"? "${raw.trim()}" is not a valid CSS keyword.`,
      isSuggestion: true,
    };
  }

  if (DESCRIPTIVE_COLOR_ALIASES[cleaned]) {
    const hex = DESCRIPTIVE_COLOR_ALIASES[cleaned];
    return {
      rgba: parseHexToRgba01(hex),
      label: hex,
      note: `Suggested match ${hex} (not valid CSS). Click Apply to replace.`,
      isSuggestion: true,
    };
  }

  const tokens = cleaned.split(' ');
  if (tokens.length === 2) {
    const [mod, base] = tokens;
    const baseHex = BASE_COLOR_WORDS[base] || CSS_NAMED_COLORS[base];
    // Handle "<x>ish <y>" blends like "bluish yellow", "reddish green"
    const ishMatch = mod.match(/^([a-z]+)ish$/);
    if (ishMatch && baseHex) {
      const tintHex = BASE_COLOR_WORDS[ishMatch[1]] || CSS_NAMED_COLORS[ishMatch[1]];
      if (tintHex) {
        const blended = mixRgba01(parseHexToRgba01(baseHex), parseHexToRgba01(tintHex), 0.36);
        const hex = rgba01ToHex(blended);
        return {
          rgba: blended,
          label: hex,
          note: `Suggested blend ${hex} (not valid CSS). Click Apply to replace.`,
          isSuggestion: true,
        };
      }
    }
    if (baseHex) {
      const baseRgba = parseHexToRgba01(baseHex);
      if (['light', 'pale', 'soft', 'pastel', 'bright'].includes(mod)) {
        const weight = mod === 'pale' ? 0.55 : mod === 'soft' ? 0.42 : mod === 'pastel' ? 0.48 : mod === 'bright' ? 0.16 : 0.34;
        const blended = mixRgba01(baseRgba, { red: 1, green: 1, blue: 1, alpha: 1 }, weight);
        const hex = rgba01ToHex(blended);
        return { rgba: blended, label: hex, note: `Suggested match ${hex} (not valid CSS).`, isSuggestion: true };
      }
      if (['dark', 'deep', 'muted'].includes(mod)) {
        const weight = mod === 'deep' ? 0.48 : mod === 'muted' ? 0.28 : 0.38;
        const blended = mixRgba01(baseRgba, { red: 0, green: 0, blue: 0, alpha: 1 }, weight);
        const hex = rgba01ToHex(blended);
        return { rgba: blended, label: hex, note: `Suggested match ${hex} (not valid CSS).`, isSuggestion: true };
      }
      if (['warm'].includes(mod)) {
        const blended = mixRgba01(baseRgba, { red: 0.98, green: 0.55, blue: 0.15, alpha: 1 }, 0.22);
        const hex = rgba01ToHex(blended);
        return { rgba: blended, label: hex, note: `Suggested match ${hex} (not valid CSS).`, isSuggestion: true };
      }
      if (['cool'].includes(mod)) {
        const blended = mixRgba01(baseRgba, { red: 0.15, green: 0.55, blue: 0.95, alpha: 1 }, 0.22);
        const hex = rgba01ToHex(blended);
        return { rgba: blended, label: hex, note: `Suggested match ${hex} (not valid CSS).`, isSuggestion: true };
      }
      const modHex = BASE_COLOR_WORDS[mod] || CSS_NAMED_COLORS[mod];
      if (modHex) {
        const blended = mixRgba01(parseHexToRgba01(modHex), baseRgba, 0.52);
        const hex = rgba01ToHex(blended);
        return { rgba: blended, label: hex, note: `Suggested blend ${hex} (not valid CSS).`, isSuggestion: true };
      }
    }
  }
  return null;
}

function collectCssCustomProperties(activeText) {
  const vars = new Map();
  const extract = (src) => {
    const re = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;}\n]+)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const name = m[1].trim();
      const val = m[2].trim();
      if (!vars.has(name)) vars.set(name, val);
    }
  };
  extract(activeText);
  // Also resolve variables from linked project CSS files
  const cssFiles = typeof getProjectFileIndex === 'function' ? getProjectFileIndex().css : [];
  for (const f of cssFiles) {
    if (f.id === state.workspace.activeFileId) continue;
    try {
      extract(getLiveContent(f.id));
    } catch {
      // ignore unreadable file
    }
  }
  return vars;
}

function resolveCssVarColor(varName, varsMap, depth = 0) {
  if (depth > 4 || !varsMap.has(varName)) return null;
  const raw = varsMap.get(varName).trim();
  const nested = raw.match(/^var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)]+))?\s*\)$/);
  if (nested) {
    return resolveCssVarColor(nested[1], varsMap, depth + 1)
      || (nested[2] ? parseCssColorToRgba01(nested[2].trim()) : null);
  }
  return parseCssColorToRgba01(raw);
}

function parseHexToRgba01(hex) {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-f]+$/i.test(clean)) return null;
  let r, g, b, a = 255;
  if (clean.length === 3 || clean.length === 4) {
    r = parseInt(clean[0] + clean[0], 16);
    g = parseInt(clean[1] + clean[1], 16);
    b = parseInt(clean[2] + clean[2], 16);
    if (clean.length === 4) a = parseInt(clean[3] + clean[3], 16);
  } else if (clean.length === 6 || clean.length === 8) {
    r = parseInt(clean.slice(0, 2), 16);
    g = parseInt(clean.slice(2, 4), 16);
    b = parseInt(clean.slice(4, 6), 16);
    if (clean.length === 8) a = parseInt(clean.slice(6, 8), 16);
  } else {
    return null;
  }
  return { red: r / 255, green: g / 255, blue: b / 255, alpha: a / 255 };
}

function formatColorPresentation(color, originalText) {
  const r = Math.round(color.red * 255);
  const g = Math.round(color.green * 255);
  const b = Math.round(color.blue * 255);
  const a = Math.round(color.alpha * 100) / 100;
  const toHex = (n) => n.toString(16).padStart(2, '0');
  const hex = a < 1 ? `#${toHex(r)}${toHex(g)}${toHex(b)}${toHex(Math.round(a * 255))}` : `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  const rgb = a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`;

  if (originalText && /^rgb/i.test(originalText.trim())) {
    return [{ label: rgb }, { label: hex }];
  }
  return [{ label: hex }, { label: rgb }];
}

/* ---------- Single Authoritative Inline Color Swatches & NXT Color Picker ---------- */

function rgba01ToHsv(rgba) {
  const r = rgba.red;
  const g = rgba.green;
  const b = rgba.blue;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = ((h * 60) + 360) % 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max, a: rgba.alpha ?? 1 };
}

function hsvToRgba01(h, s, v, a = 1) {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  return { red: r + m, green: g + m, blue: b + m, alpha: Math.min(1, Math.max(0, a)) };
}

function rgba01ToHex(rgba) {
  const toHex = (n) => Math.round(Math.min(1, Math.max(0, n)) * 255).toString(16).padStart(2, '0');
  const base = `#${toHex(rgba.red)}${toHex(rgba.green)}${toHex(rgba.blue)}`;
  if (rgba.alpha < 0.999) {
    return `${base}${toHex(rgba.alpha)}`.toUpperCase();
  }
  return base.toUpperCase();
}

function rgba01ToCssString(rgba) {
  const r = Math.round(rgba.red * 255);
  const g = Math.round(rgba.green * 255);
  const b = Math.round(rgba.blue * 255);
  const a = Math.round(rgba.alpha * 100) / 100;
  return a < 1 ? `rgba(${r}, ${g}, ${b}, ${a})` : `rgb(${r}, ${g}, ${b})`;
}

const NAMED_COLOR_KEYS = [...Object.keys(CSS_NAMED_COLORS), 'transparent'];
const COLOR_TOKEN_REGEX = new RegExp(
  `(#[0-9a-fA-F]{3,8}\\b|(?:rgba?|hsla?|hwb|oklab|oklch|lab|lch|color)\\([^)\\n]+\\))`,
  'gi'
);
const CSS_VAR_COLOR_REGEX = /var\(\s*(--[a-zA-Z0-9_-]+)(?:\s*,\s*([^)\n]+))?\s*\)/g;
const NAMED_CSS_PROP_REGEX = new RegExp(`([:\\s,])(${NAMED_COLOR_KEYS.join('|')})(?=\\s*[;,})"'\\n!])`, 'gi');
const NAMED_ATTR_COLOR_REGEX = new RegExp(`((?:fill|stroke|stop-color|color|bgcolor)\\s*=\\s*["'])(${NAMED_COLOR_KEYS.join('|')})(["'])`, 'gi');
const NAMED_QUOTED_REGEX = new RegExp(`(["'])\\s*(${NAMED_COLOR_KEYS.join('|')})\\s*\\1`, 'gi');
const DESCRIPTIVE_CSS_VALUE_REGEX = /(:\s*)([a-zA-Z]+(?:[ -][a-zA-Z]+){1,2})(?=\s*[;}"'\n!])/g;

function scanDocumentColors(model) {
  if (!model || !state.settings.colorPreviews) return [];
  const langId = model.getLanguageId();
  if (!['css', 'scss', 'less', 'html', 'javascript', 'typescript', 'xml', 'json'].includes(langId)) return [];
  const text = model.getValue();
  if (text.length > MAX_COLOR_SCAN_BYTES) return [];

  const matches = [];
  const seenOffsets = new Set();
  const varsMap = ['css', 'scss', 'less', 'html'].includes(langId) ? collectCssCustomProperties(text) : new Map();

  const pushMatch = (startOffset, length, raw, meta = {}) => {
    for (let i = 0; i < matches.length; i += 1) {
      const existing = matches[i];
      if (startOffset < existing.endOffset && startOffset + length > existing.startOffset) return;
    }
    const key = `${startOffset}:${length}`;
    if (seenOffsets.has(key)) return;
    const rgba = meta.rgba || parseCssColorToRgba01(raw);
    if (!rgba) return;
    seenOffsets.add(key);
    const start = model.getPositionAt(startOffset);
    const end = model.getPositionAt(startOffset + length);
    matches.push({
      startOffset,
      endOffset: startOffset + length,
      raw,
      rgba,
      hex: rgba01ToHex(rgba),
      css: rgba01ToCssString(rgba),
      isSuggestion: Boolean(meta.isSuggestion),
      note: meta.note || null,
      source: meta.source || 'standard',
      range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
    });
  };

  let m;
  // 1. Hex & functional CSS colors (rgb/rgba/hsl/hsla/hwb/lab/lch/oklab/oklch/color)
  COLOR_TOKEN_REGEX.lastIndex = 0;
  while ((m = COLOR_TOKEN_REGEX.exec(text)) !== null) {
    const token = m[1];
    if (token.startsWith('#')) {
      const prev = text[m.index - 1] || '';
      if (langId === 'javascript' || langId === 'typescript') {
        if (!/["'`:\s,(]/.test(prev)) continue;
      } else if (langId === 'html' || langId === 'xml') {
        if (!/["':=\s,(]/.test(prev)) continue;
      }
      const cleanLen = token.length - 1;
      if (![3, 4, 6, 8].includes(cleanLen)) continue;
    }
    pushMatch(m.index, token.length, token, { source: 'standard' });
  }

  // 2. Resolvable CSS custom properties var(--primary-color)
  if (varsMap.size > 0) {
    CSS_VAR_COLOR_REGEX.lastIndex = 0;
    while ((m = CSS_VAR_COLOR_REGEX.exec(text)) !== null) {
      const resolved = resolveCssVarColor(m[1], varsMap)
        || (m[2] ? parseCssColorToRgba01(m[2].trim()) : null);
      if (resolved) {
        pushMatch(m.index, m[0].length, m[0], {
          rgba: resolved,
          source: 'variable',
          note: `${m[1]} → ${rgba01ToHex(resolved)}`,
        });
      }
    }
  }

  // 3. Descriptive non-standard multi-word color-name suggestions (run BEFORE single-word named colors
  // so phrases like "Bluish Yellow" get ONE dashed swatch instead of matching only "Yellow")
  if (['css', 'scss', 'less', 'html'].includes(langId)) {
    DESCRIPTIVE_CSS_VALUE_REGEX.lastIndex = 0;
    while ((m = DESCRIPTIVE_CSS_VALUE_REGEX.exec(text)) !== null) {
      const before = text.slice(Math.max(0, m.index - 45), m.index).toLowerCase();
      if (!/(color|background|border|fill|stroke|outline|accent|caret)/.test(before)) continue;
      const suggestion = resolveDescriptiveColorName(m[2]);
      if (suggestion) {
        pushMatch(m.index + m[1].length, m[2].length, m[2], {
          rgba: suggestion.rgba,
          isSuggestion: true,
          note: suggestion.note,
          source: 'suggestion',
        });
      }
    }

    // 4. Standard CSS named colors inside CSS/HTML declarations & gradients
    NAMED_CSS_PROP_REGEX.lastIndex = 0;
    while ((m = NAMED_CSS_PROP_REGEX.exec(text)) !== null) {
      const before = text.slice(Math.max(0, m.index - 80), m.index + 1).toLowerCase();
      if (!/(color|background|border|fill|stroke|outline|shadow|accent|caret|gradient|stop)/.test(before)) continue;
      pushMatch(m.index + m[1].length, m[2].length, m[2], { source: 'standard' });
    }
  }

  // 5. HTML/SVG color attributes
  if (langId === 'html' || langId === 'xml') {
    NAMED_ATTR_COLOR_REGEX.lastIndex = 0;
    while ((m = NAMED_ATTR_COLOR_REGEX.exec(text)) !== null) {
      pushMatch(m.index + m[1].length, m[2].length, m[2], { source: 'standard' });
    }
  }

  // 6. JS/TS quoted color literals
  if (langId === 'javascript' || langId === 'typescript') {
    NAMED_QUOTED_REGEX.lastIndex = 0;
    while ((m = NAMED_QUOTED_REGEX.exec(text)) !== null) {
      const innerStart = m.index + m[0].indexOf(m[2]);
      pushMatch(innerStart, m[2].length, m[2], { source: 'standard' });
    }
  }

  return matches.sort((a, b) => a.startOffset - b.startOffset);
}

function getSwatchStyleSheet() {
  let el = document.getElementById('nxt-swatch-styles');
  if (!el) {
    el = document.createElement('style');
    el.id = 'nxt-swatch-styles';
    document.head.appendChild(el);
  }
  return el;
}

function updateColorDecorationsNow() {
  if (!state.editor) return;
  if (!state.colorDecorations) {
    state.colorDecorations = state.editor.createDecorationsCollection([]);
  }

  const model = state.editor.getModel();
  if (!model || !state.settings.colorPreviews) {
    state.colorMatches = [];
    state.colorDecorations.set([]);
    return;
  }

  const matches = scanDocumentColors(model);
  state.colorMatches = matches;

  const classMap = new Map();
  const cssRules = [];
  const decorations = matches.map((entry) => {
    const safeKey = entry.hex.replace('#', '').toLowerCase();
    const cls = `nxt-sw-${safeKey}`;
    if (!classMap.has(cls)) {
      classMap.set(cls, true);
      cssRules.push(`.${cls} { --nxt-swatch: ${entry.css}; }`);
    }
    const hoverText = entry.isSuggestion
      ? `${entry.note} (Click to open Color Picker)`
      : entry.source === 'variable'
      ? `CSS variable ${entry.note}`
      : `${entry.raw} (${entry.hex}) — Click to pick color`;
    return {
      // Decorate the actual color token, not a zero-width anchor. This keeps
      // the preview visible directly beside/behind named colors and hex values.
      range: entry.range,
      options: {
        inlineClassName: `nxt-color-token ${cls}${entry.isSuggestion ? ' is-suggestion' : ''}`,
        hoverMessage: { value: hoverText },
      },
    };
  });

  getSwatchStyleSheet().textContent = cssRules.join('\n');
  state.colorDecorations.set(decorations);
}

function scheduleColorDecorations() {
  window.clearTimeout(state.colorDecorateTimer);
  state.colorDecorateTimer = window.setTimeout(updateColorDecorationsNow, 90);
}

function findColorMatchAtPosition(pos) {
  if (!pos || !state.colorMatches.length) return null;
  for (const m of state.colorMatches) {
    if (pos.lineNumber !== m.range.startLineNumber) continue;
    if (pos.column >= m.range.startColumn - 1 && pos.column <= m.range.endColumn) {
      return m;
    }
  }
  return null;
}

/* ---------- Custom NXT Interactive Color Picker Popover ---------- */

function drawColorPickerSV() {
  const canvas = dom.cpSvCanvas;
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const { hue, sat, val } = state.colorPicker;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = `hsl(${hue}, 100%, 50%)`;
  ctx.fillRect(0, 0, w, h);

  const whiteGrad = ctx.createLinearGradient(0, 0, w, 0);
  whiteGrad.addColorStop(0, '#ffffff');
  whiteGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = whiteGrad;
  ctx.fillRect(0, 0, w, h);

  const blackGrad = ctx.createLinearGradient(0, 0, 0, h);
  blackGrad.addColorStop(0, 'rgba(0,0,0,0)');
  blackGrad.addColorStop(1, '#000000');
  ctx.fillStyle = blackGrad;
  ctx.fillRect(0, 0, w, h);

  dom.cpSvThumb.style.left = `${sat * 100}%`;
  dom.cpSvThumb.style.top = `${(1 - val) * 100}%`;
}

function syncColorPickerUI(skipHexInput = false) {
  const { hue, sat, val, alpha } = state.colorPicker;
  const rgba = hsvToRgba01(hue, sat, val, alpha);
  const hex = rgba01ToHex(rgba);
  const solidCss = rgba01ToCssString({ ...rgba, alpha: 1 });
  const alphaCss = rgba01ToCssString(rgba);

  drawColorPickerSV();
  dom.cpHueSlider.value = String(Math.round(hue));
  dom.cpAlphaSlider.value = String(Math.round(alpha * 100) / 100);
  dom.cpAlphaSlider.style.background = `linear-gradient(to right, rgba(0,0,0,0), ${solidCss})`;
  dom.cpPreviewSwatch.style.background = alphaCss;
  if (!skipHexInput) {
    dom.cpHexInput.value = hex;
  }
}

function openColorPicker({ anchorX = null, anchorY = null, match = null } = {}) {
  if (!state.editor || !state.editor.getModel()) {
    showToast('Open a file first to use the Color Picker.', 'warning', 2000);
    return;
  }

  let targetMatch = match;
  if (!targetMatch) {
    const pos = state.editor.getPosition();
    targetMatch = findColorMatchAtPosition(pos);
  }

  const savedSels = (state.editor.getSelections() || []).slice();
  const initialRgba = targetMatch ? targetMatch.rgba : parseHexToRgba01('#3B82F6');
  const hsv = rgba01ToHsv(initialRgba);
  state.colorPicker.open = true;
  state.colorPicker.targetRange = targetMatch ? targetMatch.range : null;
  state.colorPicker.savedSelections = savedSels;
  state.colorPicker.hue = hsv.h;
  state.colorPicker.sat = hsv.s;
  state.colorPicker.val = hsv.v;
  state.colorPicker.alpha = hsv.a;
  state.colorPicker.originalFormat = targetMatch && /^rgb/i.test(targetMatch.raw) ? 'rgb' : 'hex';

  if (dom.cpSuggestionNote) {
    if (targetMatch && targetMatch.isSuggestion) {
      dom.cpSuggestionNote.textContent = targetMatch.note || 'Suggested match (not a valid CSS color keyword).';
      dom.cpSuggestionNote.hidden = false;
    } else if (targetMatch && targetMatch.source === 'variable') {
      dom.cpSuggestionNote.textContent = `Resolved CSS variable: ${targetMatch.note}`;
      dom.cpSuggestionNote.hidden = false;
    } else {
      dom.cpSuggestionNote.hidden = true;
    }
  }

  syncColorPickerUI(false);
  dom.colorPickerPopover.hidden = false;

  const popW = dom.colorPickerPopover.offsetWidth || 264;
  const popH = dom.colorPickerPopover.offsetHeight || 310;

  let x = anchorX;
  let y = anchorY;
  if (x === null || y === null) {
    const pos = state.editor.getPosition();
    const px = pos ? state.editor.getScrolledVisiblePosition(pos) : null;
    const wrapRect = dom.editorMountWrap.getBoundingClientRect();
    x = px ? wrapRect.left + px.left : (window.innerWidth - popW) / 2;
    y = px ? wrapRect.top + px.top + 26 : (window.innerHeight - popH) / 2;
  }

  x = Math.max(10, Math.min(window.innerWidth - popW - 10, x));
  y = Math.max(10, Math.min(window.innerHeight - popH - 10, y));
  dom.colorPickerPopover.style.left = `${Math.round(x)}px`;
  dom.colorPickerPopover.style.top = `${Math.round(y)}px`;
}

function closeColorPicker() {
  state.colorPicker.open = false;
  state.colorPicker.targetRange = null;
  state.colorPicker.isDraggingSV = false;
  if (dom.cpSuggestionNote) dom.cpSuggestionNote.hidden = true;
  dom.colorPickerPopover.hidden = true;
}

function applyColorPickerValue() {
  if (!state.editor || !state.editor.getModel()) {
    closeColorPicker();
    return;
  }
  const { hue, sat, val, alpha, targetRange, savedSelections } = state.colorPicker;
  const rgba = hsvToRgba01(hue, sat, val, alpha);
  const manual = dom.cpHexInput.value.trim();
  const parsedManual = parseHexToRgba01(manual);
  const outputHex = parsedManual ? rgba01ToHex(parsedManual) : rgba01ToHex(rgba);
  const finalText = alpha < 0.999 && state.colorPicker.originalFormat === 'rgb'
    ? rgba01ToCssString(rgba)
    : outputHex;

  const range = targetRange || state.lastEditorSelection || state.editor.getSelection();
  if (range) {
    state.editor.executeEdits('nxt-color-picker', [
      { range, text: finalText, forceMoveMarkers: true },
    ]);
    state.editor.pushUndoStop();
    if (savedSelections && savedSelections.length) {
      state.editor.setSelections(savedSelections);
    }
    scheduleColorDecorations();
    updateUndoRedoState();
  }
  closeColorPicker();
  focusEditorWithKeyboardPolicy(false);
}

/* --------------------------------------------------------------------------
   5. HTML Emmet Abbreviation Expander (Recursive Descent) & Auto Tag Closer
   -------------------------------------------------------------------------- */

function extractEmmetTokenBeforeCursor(before) {
  if (before.endsWith('!')) {
    const prev = before.length > 1 ? before[before.length - 2] : '';
    if (!prev || /[\s>]/.test(prev)) {
      return { token: '!', startCol: before.length };
    }
  }
  // Walk backwards over valid Emmet characters, tracking [] and {} depth so URLs/spaces inside work
  let i = before.length - 1;
  let bracketDepth = 0;
  let braceDepth = 0;
  while (i >= 0) {
    const ch = before[i];
    if (ch === ']') bracketDepth += 1;
    else if (ch === '[') bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === '}') braceDepth += 1;
    else if (ch === '{') braceDepth = Math.max(0, braceDepth - 1);

    if (bracketDepth > 0 || braceDepth > 0) {
      i -= 1;
    } else if (/[a-zA-Z0-9.#>*+()_\-:=[\]'"\{\}]/.test(ch)) {
      i -= 1;
    } else {
      break;
    }
  }
  const raw = before.slice(i + 1);
  if (!raw) return null;
  // Don't expand inside HTML tag open syntax like `<div class="foo`
  const prefix = before.slice(0, i + 1);
  if (/<[^>]*$/.test(prefix)) return null;
  return { token: raw, startCol: i + 2 };
}

function expandEmmetAbbreviation(rawAbbr, indentUnit) {
  const abbr = rawAbbr.trim();
  if (!abbr) return null;

  // Complete HTML5 boilerplate
  if (abbr === '!') {
    const text =
      `<!DOCTYPE html>\n<html lang="en">\n${indentUnit}<head>\n${indentUnit}${indentUnit}<meta charset="UTF-8" />\n${indentUnit}${indentUnit}<meta name="viewport" content="width=device-width, initial-scale=1.0" />\n${indentUnit}${indentUnit}<title>Document</title>\n${indentUnit}</head>\n${indentUnit}<body>\n${indentUnit}${indentUnit}\n${indentUnit}</body>\n</html>`;
    return { text, cursorLineOffset: 8, cursorCol: indentUnit.length * 2 + 1 };
  }

  // Only allow safe Emmet syntax characters (including / and ? for URLs inside attributes)
  if (!/^[a-zA-Z0-9.#>*+()_\-:=[\]'"\s{}/?&,%!@]+$/.test(abbr)) return null;

  let pos = 0;

  const peek = () => abbr[pos] || '';

  const parseAtom = () => {
    let tag = '';
    const tagMatch = abbr.slice(pos).match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
      tag = tagMatch[0].toLowerCase();
      pos += tagMatch[0].length;
    }

    let id = '';
    const classes = [];
    const attrs = [];
    let innerText = '';
    let hasExplicitSelector = false;

    while (pos < abbr.length) {
      const ch = peek();
      if (ch === '.' || ch === '#') {
        const m = abbr.slice(pos).match(/^([.#][\w-]+)/);
        if (!m) return null;
        hasExplicitSelector = true;
        if (ch === '#') id = m[1].slice(1);
        else classes.push(m[1].slice(1));
        pos += m[1].length;
      } else if (ch === '[') {
        const closeIdx = abbr.indexOf(']', pos + 1);
        if (closeIdx === -1) return null;
        hasExplicitSelector = true;
        const inner = abbr.slice(pos + 1, closeIdx).trim();
        if (inner) attrs.push(inner);
        pos = closeIdx + 1;
      } else if (ch === '{') {
        const closeIdx = abbr.indexOf('}', pos + 1);
        if (closeIdx === -1) return null;
        hasExplicitSelector = true;
        innerText = abbr.slice(pos + 1, closeIdx);
        pos = closeIdx + 1;
      } else {
        break;
      }
    }

    if (!tag && !hasExplicitSelector) return null;
    const finalTag = tag || 'div';
    if (!hasExplicitSelector && !HTML_KNOWN_TAGS.has(finalTag)) return null;

    const finalAttrs = [];
    if (id) finalAttrs.push(`id="${id}"`);
    if (classes.length) finalAttrs.push(`class="${classes.join(' ')}"`);
    finalAttrs.push(...attrs);

    let count = 1;
    if (peek() === '*') {
      pos += 1;
      const cm = abbr.slice(pos).match(/^(\d+)/);
      if (!cm) return null;
      count = Math.max(1, Math.min(25, parseInt(cm[1], 10)));
      pos += cm[1].length;
    }

    return { type: 'node', tag: finalTag, attrs: finalAttrs, innerText, count, children: [] };
  };

  const parsePrimary = () => {
    if (peek() === '(') {
      pos += 1;
      const groupNodes = parseExpr();
      if (!groupNodes || peek() !== ')') return null;
      pos += 1;
      let count = 1;
      if (peek() === '*') {
        pos += 1;
        const cm = abbr.slice(pos).match(/^(\d+)/);
        if (!cm) return null;
        count = Math.max(1, Math.min(25, parseInt(cm[1], 10)));
        pos += cm[1].length;
      }
      return { type: 'group', nodes: groupNodes, count };
    }
    return parseAtom();
  };

  const parseChildChain = () => {
    const first = parsePrimary();
    if (!first) return null;
    if (peek() === '>') {
      pos += 1;
      const children = parseExpr();
      if (!children) return null;
      if (first.type === 'node') {
        first.children = children;
      } else if (first.type === 'group' && first.nodes.length > 0) {
        const last = first.nodes[first.nodes.length - 1];
        if (last.type === 'node') last.children = children;
      }
    }
    return first;
  };

  const parseExpr = () => {
    const siblings = [];
    while (pos < abbr.length) {
      const node = parseChildChain();
      if (!node) return null;
      siblings.push(node);
      if (peek() === '+') {
        pos += 1;
        continue;
      }
      break;
    }
    return siblings.length ? siblings : null;
  };

  const ast = parseExpr();
  if (!ast || pos !== abbr.length) return null;

  const outputLines = [];
  let cursorLineOffset = 0;
  let cursorCol = 1;
  let cursorSet = false;

  const renderNodes = (nodes, depth) => {
    for (const item of nodes) {
      if (item.type === 'group') {
        for (let i = 0; i < item.count; i += 1) {
          renderNodes(item.nodes, depth);
        }
        continue;
      }

      const pad = indentUnit.repeat(depth);
      const attrStr = item.attrs.length ? ` ${item.attrs.join(' ')}` : '';
      for (let i = 0; i < item.count; i += 1) {
        if (HTML_VOID_ELEMENTS.has(item.tag)) {
          let extra = '';
          let customCol = null;
          if (item.tag === 'img' && !attrStr.includes('src=')) {
            extra = ' src="" alt=""';
            customCol = `${pad}<img${attrStr} src="`.length + 1;
          } else if (item.tag === 'input' && !attrStr.includes('type=')) {
            // Convert `input.email` or `input.email.form-field` shorthand into clean typed input
            const classIdx = item.attrs.findIndex((a) => /^class="[^"]+"$/.test(a));
            if (classIdx !== -1) {
              const clsList = item.attrs[classIdx].slice(7, -1).split(/\s+/).filter(Boolean);
              const tIdx = clsList.findIndex((c) => HTML_INPUT_TYPE_SET.has(c.toLowerCase()));
              if (tIdx !== -1) {
                const t = clsList[tIdx].toLowerCase();
                const otherClasses = clsList.filter((_, idx) => idx !== tIdx);
                const remainingAttrs = [];
                for (let idx = 0; idx < item.attrs.length; idx += 1) {
                  if (idx === classIdx) {
                    if (otherClasses.length) remainingAttrs.push(`class="${otherClasses.join(' ')}"`);
                  } else {
                    remainingAttrs.push(item.attrs[idx]);
                  }
                }
                const remStr = remainingAttrs.length ? ` ${remainingAttrs.join(' ')}` : '';
                const line = `${pad}<input type="${t}"${remStr} />`;
                outputLines.push(line);
                if (!cursorSet) {
                  cursorSet = true;
                  cursorLineOffset = outputLines.length - 1;
                  cursorCol = line.length - 2;
                }
                continue;
              }
            }
            extra = ' type="text"';
            customCol = `${pad}<input${attrStr} type="text"`.length + 1;
          }
          const line = `${pad}<${item.tag}${attrStr}${extra} />`;
          outputLines.push(line);
          if (!cursorSet) {
            cursorSet = true;
            cursorLineOffset = outputLines.length - 1;
            cursorCol = customCol !== null ? customCol : line.length + 1;
          }
        } else if (item.children && item.children.length > 0) {
          outputLines.push(`${pad}<${item.tag}${attrStr}>`);
          renderNodes(item.children, depth + 1);
          outputLines.push(`${pad}</${item.tag}>`);
        } else {
          const openTag = `${pad}<${item.tag}${attrStr}>`;
          const closeTag = `</${item.tag}>`;
          outputLines.push(`${openTag}${item.innerText}${closeTag}`);
          if (!cursorSet) {
            cursorSet = true;
            cursorLineOffset = outputLines.length - 1;
            cursorCol = openTag.length + item.innerText.length + 1;
          }
        }
      }
    }
  };

  renderNodes(ast, 0);
  if (outputLines.length === 0) return null;
  if (!cursorSet) {
    cursorLineOffset = outputLines.length - 1;
    cursorCol = outputLines[outputLines.length - 1].length + 1;
  }
  return { text: outputLines.join('\n'), cursorLineOffset, cursorCol };
}

function tryExpandEmmetAtCursor(triggerKey) {
  if (!state.editor) return false;
  const model = state.editor.getModel();
  if (!model || model.getLanguageId() !== 'html') return false;

  const rawSelections = (state.editor.getSelections() || []).slice();
  if (!rawSelections.length) return false;
  // Require all selections to be empty carets so text replacements aren't accidentally overwritten
  if (rawSelections.some((s) => !s.isEmpty())) return false;

  const indentUnit = state.settings.insertSpaces ? ' '.repeat(Number(state.settings.tabSize)) : '\t';
  const operations = [];

  for (const sel of rawSelections) {
    const pos = sel.getPosition();
    const line = model.getLineContent(pos.lineNumber);
    const before = line.slice(0, pos.column - 1);

    if (before.includes('<!--') && !before.includes('-->')) continue;

    // Skip inside <style> or <script> blocks in HTML
    const fullBefore = model.getValueInRange({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: pos.lineNumber,
      endColumn: pos.column,
    });
    const styleOpens = fullBefore.match(/<style\b[^>]*>/gi);
    const styleCloses = fullBefore.match(/<\/style>/gi);
    if (styleOpens && (!styleCloses || styleOpens.length > styleCloses.length)) continue;
    const scriptOpens = fullBefore.match(/<script\b[^>]*>/gi);
    const scriptCloses = fullBefore.match(/<\/script>/gi);
    if (scriptOpens && (!scriptCloses || scriptOpens.length > scriptCloses.length)) continue;

    const match = extractEmmetTokenBeforeCursor(before);
    if (!match) continue;
    const rawToken = match.token;
    const isCompound = rawToken === '!' || /[.#>*+()\[\{]/.test(rawToken);
    const isKnownPlainTag = /^[a-zA-Z][a-zA-Z0-9-]*$/.test(rawToken) && HTML_KNOWN_TAGS.has(rawToken.toLowerCase());
    const prefixBeforeToken = before.slice(0, match.startCol - 1);

    if (!isCompound && !isKnownPlainTag) continue;
    if (triggerKey === 'enter' && !isCompound) {
      if (!/^\s*$/.test(prefixBeforeToken) && !/>$/.test(prefixBeforeToken.trimEnd())) {
        continue;
      }
    }

    const baseIndent = (before.match(/^\s*/) || [''])[0];
    const expanded = expandEmmetAbbreviation(rawToken, indentUnit);
    if (!expanded) continue;

    const indentedText = expanded.text
      .split('\n')
      .map((l, idx) => (idx === 0 ? l : `${baseIndent}${l}`))
      .join('\n');

    operations.push({
      sel,
      lineNumber: pos.lineNumber,
      startCol: match.startCol,
      endCol: pos.column,
      baseIndent,
      indentedText,
      expanded,
    });
  }

  if (operations.length === 0) return false;

  // Sort top-to-bottom so multi-line delta tracking maps EVERY cursor accurately
  operations.sort((a, b) => a.lineNumber - b.lineNumber || a.startCol - b.startCol);

  const edits = operations.map((op) => ({
    range: new monaco.Range(op.lineNumber, op.startCol, op.lineNumber, op.endCol),
    text: op.indentedText,
    forceMoveMarkers: true,
  }));

  state.isApplyingAutoTag = true;
  state.editor.executeEdits('nxt-emmet', edits);
  state.editor.pushUndoStop();
  state.isApplyingAutoTag = false;

  // Compute exact synchronized cursor position for EVERY expanded line (preserving multi-cursor!)
  let lineDelta = 0;
  const colDeltaByLine = new Map();
  const nextSelections = [];

  for (const op of operations) {
    const newLines = op.indentedText.split('\n');
    const addedLines = newLines.length - 1;
    const prevColDelta = colDeltaByLine.get(op.lineNumber) || 0;
    const shiftedStartCol = op.startCol + prevColDelta;
    const targetLine = op.lineNumber + lineDelta + op.expanded.cursorLineOffset;
    const targetCol = op.expanded.cursorLineOffset === 0
      ? shiftedStartCol + op.expanded.cursorCol - 1
      : op.baseIndent.length + op.expanded.cursorCol;

    nextSelections.push(new monaco.Selection(targetLine, targetCol, targetLine, targetCol));

    if (addedLines === 0) {
      const lenDelta = newLines[0].length - (op.endCol - op.startCol);
      colDeltaByLine.set(op.lineNumber, prevColDelta + lenDelta);
    } else {
      lineDelta += addedLines;
    }
  }

  if (nextSelections.length > 0) {
    state.editor.setSelections(nextSelections);
  }
  updateMultiCursorDecorations();
  renderMultiCursorToolbar();
  focusEditorWithKeyboardPolicy(false);
  updateUndoRedoState();
  return true;
}

function handleHtmlAutoCloseTag(event) {
  if (!state.settings.autoCloseHtmlTags || state.isApplyingAutoTag || !state.editor) return;
  const model = state.editor.getModel();
  if (!model || model.getLanguageId() !== 'html') return;

  const changes = event.changes || [];
  if (changes.length !== 1 || changes[0].text !== '>') return;

  const change = changes[0];
  const insertLine = change.range.startLineNumber;
  const afterCol = change.range.startColumn + 1;
  const lineText = model.getLineContent(insertLine);
  const beforeCursor = lineText.slice(0, afterCol - 1);

  // Skip comments, closing tags, self-closing tags, doctype
  if (/<!--[^>]*$/.test(beforeCursor)) return;
  if (/<\/[a-zA-Z0-9-]+\s*>$/.test(beforeCursor)) return;
  if (/\/\s*>$/.test(beforeCursor)) return;
  if (/<!DOCTYPE[^>]*>$/i.test(beforeCursor)) return;

  // Match the opening tag immediately before cursor
  const openMatch = beforeCursor.match(/<([a-zA-Z][a-zA-Z0-9-]*)(?:\s+[^<>]*)?>$/);
  if (!openMatch) return;

  const tagName = openMatch[1];
  if (HTML_VOID_ELEMENTS.has(tagName.toLowerCase())) return;

  // Avoid duplicate closing tag if `</tagName>` already follows immediately
  const afterCursor = lineText.slice(afterCol - 1);
  if (new RegExp(`^\\s*</${tagName}\\s*>`, 'i').test(afterCursor)) return;

  const closeTag = `</${tagName}>`;
  state.isApplyingAutoTag = true;
  model.pushEditOperations(
    [],
    [
      {
        range: new monaco.Range(insertLine, afterCol, insertLine, afterCol),
        text: closeTag,
      },
    ],
    () => null
  );
  state.isApplyingAutoTag = false;
  state.editor.setPosition({ lineNumber: insertLine, column: afterCol });
}

/* --------------------------------------------------------------------------
   6. DOM References
   -------------------------------------------------------------------------- */

const dom = {
  workspace: document.querySelector('.workspace'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  mobileActionsBtn: document.getElementById('mobile-actions-btn'),
  drawerBackdrop: document.getElementById('drawer-backdrop'),
  activeFileDisplay: document.getElementById('active-file-display'),
  activeFilePath: document.getElementById('active-file-path'),
  activeFileDirty: document.getElementById('active-file-dirty'),
  btnSave: document.getElementById('btn-save'),
  btnRun: document.getElementById('btn-run'),
  runHoldProgress: document.getElementById('run-hold-progress'),
  activityBtns: document.querySelectorAll('.activity-btn[data-panel]'),
  sidePanel: document.getElementById('side-panel'),
  panelViews: document.querySelectorAll('.panel-view'),
  resizerSidebar: document.getElementById('resizer-sidebar'),
  resizerConsole: document.getElementById('resizer-console'),

  // Explorer
  fileTree: document.getElementById('file-tree'),
  dropzone: document.getElementById('file-tree-dropzone'),
  dropOverlay: document.getElementById('drop-overlay'),
  btnNewFile: document.getElementById('btn-new-file'),
  btnNewFolder: document.getElementById('btn-new-folder'),
  btnImportFiles: document.getElementById('btn-import-files'),
  btnDownloadZip: document.getElementById('btn-download-zip'),
  btnCollapseAll: document.getElementById('btn-collapse-all'),
  btnExportCurrent: document.getElementById('btn-export-current'),
  btnStorageInfo: document.getElementById('btn-storage-info'),

  // Search
  searchInput: document.getElementById('search-input'),
  btnSearchCase: document.getElementById('btn-search-case'),
  btnSearchClear: document.getElementById('btn-search-clear'),
  searchSummary: document.getElementById('search-summary'),
  searchResults: document.getElementById('search-results'),

  // Settings
  settingFontFamily: document.getElementById('setting-font-family'),
  settingFontSize: document.getElementById('setting-font-size'),
  settingLineHeight: document.getElementById('setting-line-height'),
  settingTabSize: document.getElementById('setting-tab-size'),
  settingIndentMode: document.getElementById('setting-indent-mode'),
  settingLineNumbers: document.getElementById('setting-line-numbers'),
  settingAutoIndent: document.getElementById('setting-auto-indent'),
  settingWordWrap: document.getElementById('setting-word-wrap'),
  settingMinimap: document.getElementById('setting-minimap'),
  settingStickyScroll: document.getElementById('setting-sticky-scroll'),
  settingLigatures: document.getElementById('setting-ligatures'),
  settingBracketColor: document.getElementById('setting-bracket-color'),
  settingAutoClose: document.getElementById('setting-auto-close'),
  settingAutoQuotes: document.getElementById('setting-auto-quotes'),
  settingAutoTag: document.getElementById('setting-auto-tag'),
  settingColorPreviews: document.getElementById('setting-color-previews'),
  settingFormatPaste: document.getElementById('setting-format-paste'),
  settingFormatSave: document.getElementById('setting-format-save'),
  settingTheme: document.getElementById('setting-theme'),
  settingFontRendering: document.getElementById('setting-font-rendering'),
  settingEditorBg: document.getElementById('setting-editor-bg'),
  settingSidebarVisible: document.getElementById('setting-sidebar-visible'),
  settingSymbolsBar: document.getElementById('setting-symbols-bar'),
  settingMulticursorBar: document.getElementById('setting-multicursor-bar'),
  settingAutocompleteEnabled: document.getElementById('setting-autocomplete-enabled'),
  settingAutoSuggestions: document.getElementById('setting-auto-suggestions'),
  settingSnippetSuggestions: document.getElementById('setting-snippet-suggestions'),
  settingParameterHints: document.getElementById('setting-parameter-hints'),
  settingQuickSuggestions: document.getElementById('setting-quick-suggestions'),
  settingAutoSave: document.getElementById('setting-auto-save'),
  settingDefaultFileType: document.getElementById('setting-default-file-type'),
  settingExplorerCompact: document.getElementById('setting-explorer-compact'),
  btnSettingsRecentFiles: document.getElementById('btn-settings-recent-files'),
  settingLivePreview: document.getElementById('setting-live-preview'),
  settingPreviewAuto: document.getElementById('setting-preview-auto'),
  settingPreviewOrientation: document.getElementById('setting-preview-orientation'),
  settingPreviewConsoleDefault: document.getElementById('setting-preview-console-default'),
  settingsStorageValue: document.getElementById('settings-storage-value'),
  settingsStorageFill: document.getElementById('settings-storage-fill'),
  btnSettingsZip: document.getElementById('btn-settings-zip'),
  btnSettingsReset: document.getElementById('btn-settings-reset'),

  // App Root & Editor & Tabs
  appShell: document.getElementById('app'),
  tabBar: document.getElementById('tab-bar'),
  breadcrumbBar: document.getElementById('breadcrumb-bar'),
  btnUndoTab: document.getElementById('btn-undo-tab'),
  btnRedoTab: document.getElementById('btn-redo-tab'),
  btnToggleConsoleTab: document.getElementById('btn-toggle-console-tab'),
  editorMountWrap: document.getElementById('editor-mount-wrap'),
  monacoContainer: document.getElementById('monaco-container'),
  imageAssetViewer: document.getElementById('image-asset-viewer'),
  imageAssetPreview: document.getElementById('image-asset-preview'),
  imageAssetMeta: document.getElementById('image-asset-meta'),
  selHandleStart: document.getElementById('sel-handle-start'),
  selHandleEnd: document.getElementById('sel-handle-end'),
  lineActionMenu: document.getElementById('line-action-menu'),
  selectionToolbar: document.getElementById('selection-toolbar'),
  multicursorToolbar: document.getElementById('multicursor-toolbar'),
  symbolsToolbar: document.getElementById('symbols-toolbar'),
  floatingPreview: document.getElementById('floating-preview'),
  fpTitlebar: document.getElementById('fp-titlebar'),
  fpTitle: document.getElementById('fp-title'),
  fpBtnRefresh: document.getElementById('fp-btn-refresh'),
  fpBtnMinimize: document.getElementById('fp-btn-minimize'),
  fpBtnMaximize: document.getElementById('fp-btn-maximize'),
  fpBtnClose: document.getElementById('fp-btn-close'),
  fpBody: document.getElementById('fp-body'),
  fpIframe: document.getElementById('fp-iframe'),
  fpSvgIframe: document.getElementById('fp-svg-iframe'),
  fpSvgError: document.getElementById('fp-svg-error'),
  fpSvgErrorMsg: document.getElementById('fp-svg-error-msg'),
  fpDragShield: document.getElementById('fp-drag-shield'),
  fpResizeSe: document.getElementById('fp-resize-se'),
  editorEmptyState: document.getElementById('editor-empty-state'),
  btnEmptyNew: document.getElementById('btn-empty-new'),
  btnEmptyImport: document.getElementById('btn-empty-import'),

  // Full-Screen Preview Workspace
  previewWorkspace: document.getElementById('preview-workspace'),
  btnPreviewBack: document.getElementById('btn-preview-back'),
  previewLiveStatus: document.getElementById('preview-live-status'),
  previewEntryLabel: document.getElementById('preview-entry-label'),
  btnPreviewDevice: document.getElementById('btn-preview-device'),
  previewDeviceLabel: document.getElementById('preview-device-label'),
  btnPreviewSwitch: document.getElementById('btn-preview-switch'),
  btnPreviewConsole: document.getElementById('btn-preview-console'),
  previewConsoleBadge: document.getElementById('preview-console-badge'),
  btnPreviewRefresh: document.getElementById('btn-preview-refresh'),
  btnPreviewNewTab: document.getElementById('btn-preview-newtab'),
  devicePanel: document.getElementById('device-panel'),
  deviceActiveMeta: document.getElementById('device-active-meta'),
  btnDeviceRotate: document.getElementById('btn-device-rotate'),
  deviceOrientLabel: document.getElementById('device-orient-label'),
  btnDeviceReset: document.getElementById('btn-device-reset'),
  btnDeviceClose: document.getElementById('btn-device-close'),
  devicePresetList: document.getElementById('device-preset-list'),
  deviceCustomForm: document.getElementById('device-custom-form'),
  deviceCustomW: document.getElementById('device-custom-w'),
  deviceCustomH: document.getElementById('device-custom-h'),
  previewStage: document.getElementById('preview-stage'),
  previewDimBadge: document.getElementById('preview-dim-badge'),
  previewDeviceFrame: document.getElementById('preview-device-frame'),
  previewDeviceScaler: document.getElementById('preview-device-scaler'),
  previewIframe: document.getElementById('preview-iframe'),
  svgPreviewIframe: document.getElementById('svg-preview-iframe'),
  svgPreviewError: document.getElementById('svg-preview-error'),
  svgErrorMessage: document.getElementById('svg-error-message'),
  btnSvgErrorEdit: document.getElementById('btn-svg-error-edit'),
  resizerPreviewConsole: document.getElementById('resizer-preview-console'),
  previewConsolePanel: document.getElementById('preview-console-panel'),
  previewConsoleOutput: document.getElementById('preview-console-output'),
  previewConsoleForm: document.getElementById('preview-console-form'),
  previewConsoleInput: document.getElementById('preview-console-input'),
  previewFilterBtns: document.querySelectorAll('.preview-filter-btn[data-pfilter]'),
  pcountAll: document.getElementById('pcount-all'),
  pcountWarn: document.getElementById('pcount-warn'),
  pcountError: document.getElementById('pcount-error'),
  btnPConsoleClear: document.getElementById('btn-pconsole-clear'),
  btnPConsoleClose: document.getElementById('btn-pconsole-close'),

  // Tabbed Problems, Console, Output & Debug Drawer (Editor Mode)
  consoleDrawer: document.getElementById('console-drawer'),
  tabProblems: document.getElementById('tab-problems'),
  tabConsole: document.getElementById('tab-console'),
  tabOutput: document.getElementById('tab-output'),
  tabDebug: document.getElementById('tab-debug'),
  problemsBadge: document.getElementById('problems-badge'),
  consoleFiltersGroup: document.getElementById('console-filters-group'),
  problemsFiltersGroup: document.getElementById('problems-filters-group'),
  problemsBody: document.getElementById('problems-body'),
  problemsList: document.getElementById('problems-list'),
  pdiagFilterBtns: document.querySelectorAll('.pdiag-filter-btn[data-dfilter]'),
  dcountAll: document.getElementById('dcount-all'),
  dcountError: document.getElementById('dcount-error'),
  dcountWarn: document.getElementById('dcount-warn'),
  consoleBody: document.getElementById('console-body'),
  consoleContextLabel: document.getElementById('console-context-label'),
  consoleOutput: document.getElementById('console-output'),
  consoleInputForm: document.getElementById('console-input-form'),
  consoleInput: document.getElementById('console-input'),
  outputBody: document.getElementById('output-body'),
  outputLogList: document.getElementById('output-log-list'),
  debugBody: document.getElementById('debug-body'),
  debugOutputList: document.getElementById('debug-output-list'),
  debugInputForm: document.getElementById('debug-input-form'),
  debugInput: document.getElementById('debug-input'),
  consoleFilterBtns: document.querySelectorAll('.filter-btn[data-filter]'),
  countAll: document.getElementById('count-all'),
  countWarn: document.getElementById('count-warn'),
  countError: document.getElementById('count-error'),
  btnConsoleRerun: document.getElementById('btn-console-rerun'),
  btnConsoleExpand: document.getElementById('btn-console-expand'),
  btnConsoleClear: document.getElementById('btn-console-clear'),
  btnConsoleClose: document.getElementById('btn-console-close'),

  // Full-Screen Two-Level Category Menu Page
  workspaceMenuBackdrop: document.getElementById('workspace-menu-backdrop'),
  workspaceMenu: document.getElementById('workspace-menu'),
  wmBtnBack: document.getElementById('wm-btn-back'),
  wmBtnHome: document.getElementById('wm-btn-home'),
  workspaceMenuTitle: document.getElementById('workspace-menu-title'),
  workspaceMenuClose: document.getElementById('workspace-menu-close'),
  workspaceMenuBody: document.getElementById('workspace-menu-body'),

  // Hidden JS Runner
  jsRunnerIframe: document.getElementById('js-runner-iframe'),

  // Status Bar
  statusState: document.getElementById('status-state'),
  statusDiagnostics: document.getElementById('status-diagnostics'),
  statusZoomOut: document.getElementById('status-zoom-out'),
  statusZoomReset: document.getElementById('status-zoom-reset'),
  statusZoomIn: document.getElementById('status-zoom-in'),
  statusCursor: document.getElementById('status-cursor'),
  statusIndent: document.getElementById('status-indent'),
  statusEncoding: document.getElementById('status-encoding'),
  statusExt: document.getElementById('status-ext'),
  statusLanguage: document.getElementById('status-language'),

  // Color Picker Popover
  colorPickerPopover: document.getElementById('color-picker-popover'),
  cpCloseBtn: document.getElementById('cp-close-btn'),
  cpSuggestionNote: document.getElementById('cp-suggestion-note'),
  cpSvCanvas: document.getElementById('cp-sv-canvas'),
  cpSvThumb: document.getElementById('cp-sv-thumb'),
  cpHueSlider: document.getElementById('cp-hue-slider'),
  cpAlphaSlider: document.getElementById('cp-alpha-slider'),
  cpPreviewSwatch: document.getElementById('cp-preview-swatch'),
  cpHexInput: document.getElementById('cp-hex-input'),
  cpCopyBtn: document.getElementById('cp-copy-btn'),
  cpCancelBtn: document.getElementById('cp-cancel-btn'),
  cpApplyBtn: document.getElementById('cp-apply-btn'),

  // Quick Open / Document Outline Palette
  paletteOverlay: document.getElementById('palette-overlay'),
  palettePrefix: document.getElementById('palette-prefix'),
  paletteInput: document.getElementById('palette-input'),
  paletteResults: document.getElementById('palette-results'),

  // Overlays
  fileImportInput: document.getElementById('file-import-input'),
  contextMenu: document.getElementById('context-menu'),
  modalOverlay: document.getElementById('modal-overlay'),
  modalTitle: document.getElementById('modal-title'),
  modalBody: document.getElementById('modal-body'),
  modalFooter: document.getElementById('modal-footer'),
  modalCloseBtn: document.getElementById('modal-close-btn'),
  toastContainer: document.getElementById('toast-container'),
};

/* --------------------------------------------------------------------------
   7. Utility Helpers
   -------------------------------------------------------------------------- */

function loadFromStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function saveToStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    updateStorageMeter();
    return true;
  } catch (err) {
    if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
      showToast('Browser storage quota exceeded. Export your project as a ZIP to avoid data loss.', 'error', 5200);
      setStatusState('Storage full', 'is-error');
    } else {
      showToast('Could not save data to localStorage.', 'error');
    }
    return false;
  }
}

function invalidateFileIndex() {
  state.fileIndex = null;
}

function getProjectFileIndex() {
  if (state.fileIndex) return state.fileIndex;
  const allFiles = getAllFiles();
  const html = [];
  const js = [];
  const css = [];
  const images = [];
  for (const f of allFiles) {
    const ext = getExtension(f.name);
    if (ext === 'html' || ext === 'htm') html.push(f);
    if (JS_LINK_EXTENSIONS.has(ext)) js.push(f);
    if (CSS_LINK_EXTENSIONS.has(ext)) css.push(f);
    if (IMAGE_EXTENSIONS.has(ext)) images.push(f);
  }
  state.fileIndex = { allFiles, html, js, css, images };
  return state.fileIndex;
}

function computeRelativePathBetweenFiles(fromFileId, toFileId) {
  const toRel = getRelativePathFromRoot(toFileId);
  if (!fromFileId || !state.workspace.nodes[fromFileId]) return toRel;
  const fromRel = getRelativePathFromRoot(fromFileId);
  const fromParts = fromRel.split('/');
  fromParts.pop(); // directory of active file
  const toParts = toRel.split('/');
  let common = 0;
  while (common < fromParts.length && common < toParts.length && fromParts[common].toLowerCase() === toParts[common].toLowerCase()) {
    common += 1;
  }
  const ups = fromParts.length - common;
  const rest = toParts.slice(common);
  if (ups === 0) return rest.join('/');
  return `${'../'.repeat(ups)}${rest.join('/')}`;
}

function getSortedJsLinkCandidates() {
  const list = getProjectFileIndex().js.slice();
  const lastId = state.layout.lastOpenedJsId;
  list.sort((a, b) => {
    if (a.id === lastId) return -1;
    if (b.id === lastId) return 1;
    return getRelativePathFromRoot(a.id).localeCompare(getRelativePathFromRoot(b.id));
  });
  return list;
}

function getSortedCssLinkCandidates() {
  const list = getProjectFileIndex().css.slice();
  const lastId = state.layout.lastOpenedCssId;
  list.sort((a, b) => {
    if (a.id === lastId) return -1;
    if (b.id === lastId) return 1;
    return getRelativePathFromRoot(a.id).localeCompare(getRelativePathFromRoot(b.id));
  });
  return list;
}

function logOutput(level, message) {
  state.outputEntries.push({
    id: generateId('out'),
    level: level || 'info',
    message: String(message),
    time: formatTimeNow(),
  });
  if (state.outputEntries.length > 250) state.outputEntries.shift();
  if (dom.outputLogList && state.layout.bottomTab === 'output') {
    renderOutputLog();
  }
}

function renderOutputLog() {
  if (!dom.outputLogList) return;
  renderConsoleList(state.outputEntries, 'all', dom.outputLogList, 'No build, link, or formatting output yet.');
}

function renderDebugLog() {
  if (!dom.debugOutputList) return;
  renderConsoleList(state.debugConsoleEntries, 'all', dom.debugOutputList, 'Run a file or evaluate an expression below.');
}

function insertLinkedAssetPath(kind, targetFileId) {
  if (!state.editor || !state.editor.getModel()) return;
  const activeId = state.workspace.activeFileId;
  const relPath = computeRelativePathBetweenFiles(activeId, targetFileId);
  const model = state.editor.getModel();
  const pos = state.editor.getPosition();
  if (!pos) return;
  const line = model.getLineContent(pos.lineNumber);
  const attrName = kind === 'js' ? 'src' : 'href';

  // Preserve existing non-empty value if cursor is inside an already-populated attr, else populate empty ""
  const emptyAttrRe = kind === 'js'
    ? /<script\b([^>]*?)\bsrc\s*=\s*(["'])\s*\2/i
    : /<link\b([^>]*?)\bhref\s*=\s*(["'])\s*\2/i;
  const populatedAttrRe = kind === 'js'
    ? /<script\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1/i
    : /<link\b[^>]*?\bhref\s*=\s*(["'])([^"']+)\1/i;

  if (emptyAttrRe.test(line)) {
    const m = emptyAttrRe.exec(line);
    const quoteIdx = line.indexOf(`${m[2]}${m[2]}`, m.index);
    if (quoteIdx !== -1) {
      const insertCol = quoteIdx + 2; // between the empty quotes
      state.editor.executeEdits(`nxt-link-${kind}`, [
        { range: new monaco.Range(pos.lineNumber, insertCol, pos.lineNumber, insertCol), text: relPath, forceMoveMarkers: true },
      ]);
      state.editor.pushUndoStop();
      logOutput('info', `Linked ${kind.toUpperCase()} file: ${relPath}`);
      showToast(`Linked ${relPath}`, 'success', 2000);
      return;
    }
  } else if (populatedAttrRe.test(line)) {
    const m = populatedAttrRe.exec(line);
    if (m && m[2]) {
      // Preserve user's existing value unless they explicitly replace it via chooser
      showToast(`Kept existing ${attrName}="${m[2]}".`, 'info', 2200);
      return;
    }
  }

  // Fallback: insert full tag with linked relative path
  const snippet = kind === 'js'
    ? `<script src="${relPath}"></script>`
    : `<link rel="stylesheet" href="${relPath}" />`;
  state.editor.executeEdits(`nxt-link-${kind}`, [
    { range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column), text: snippet, forceMoveMarkers: true },
  ]);
  state.editor.pushUndoStop();
  logOutput('info', `Linked ${kind.toUpperCase()} file: ${relPath}`);
  showToast(`Linked ${relPath}`, 'success', 2000);
}

function triggerSmartAssetLink(kind) {
  const isJs = kind === 'js';
  const candidates = isJs ? getSortedJsLinkCandidates() : getSortedCssLinkCandidates();
  const label = isJs ? 'JavaScript' : 'CSS';
  const defaultName = isJs ? 'script.js' : 'style.css';
  const defaultExt = isJs ? 'js' : 'css';
  const lastId = isJs ? state.layout.lastOpenedJsId : state.layout.lastOpenedCssId;

  if (candidates.length === 0) {
    openConfirmModal({
      title: `No ${label} File Found`,
      message: `This project doesn't have any ${isJs ? '.js, .mjs, or .cjs' : '.css or .scss'} files yet. Create ${defaultName} and link it now?`,
      confirmLabel: `Create ${defaultName}`,
      onConfirm: () => {
        const id = generateId('file');
        const now = Date.now();
        state.workspace.nodes[id] = {
          id,
          name: defaultName,
          type: 'file',
          parentId: state.workspace.rootId,
          content: getStarterContentForFile(defaultName, defaultExt),
          createdAt: now,
          updatedAt: now,
        };
        persistWorkspace();
        renderFileTree();
        insertLinkedAssetPath(kind, id);
        return true;
      },
    });
    return;
  }

  if (candidates.length === 1) {
    insertLinkedAssetPath(kind, candidates[0].id);
    return;
  }

  const activeId = state.workspace.activeFileId;
  const rowsHtml = candidates.map((f) => {
    const rel = computeRelativePathBetweenFiles(activeId, f.id);
    const isLast = f.id === lastId;
    return `
      <button type="button" class="html-chooser-item${isLast ? ' is-last-used' : ''}" data-link-file-id="${escapeHtml(f.id)}">
        <span class="html-chooser-path">${escapeHtml(rel)}</span>
        ${isLast ? '<span class="html-chooser-tag">Last opened</span>' : ''}
      </button>
    `;
  }).join('');

  openModal({
    title: `Link ${label} File`,
    bodyHtml: `
      <p style="margin:0;font-size:12.5px;color:var(--text-muted);">
        Choose which ${label} file to link (relative path from the active HTML file):
      </p>
      <div class="html-chooser-list" id="asset-link-chooser-list">${rowsHtml}</div>
    `,
    confirmLabel: 'Cancel',
    cancelLabel: null,
    onOpen: () => {
      const list = document.getElementById('asset-link-chooser-list');
      if (!list) return;
      list.querySelectorAll('[data-link-file-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-link-file-id');
          closeModal();
          insertLinkedAssetPath(kind, id);
        });
      });
    },
    onConfirm: () => true,
  });
}

function saveRecentProjectSnapshot() {
  try {
    const list = loadFromStorage(STORAGE_KEY_RECENT_PROJECTS, []);
    const rootNode = state.workspace.nodes[state.workspace.rootId];
    const name = rootNode ? rootNode.name : 'My Project';
    const fileCount = getProjectFileIndex().allFiles.length;
    const entry = {
      name,
      fileCount,
      updatedAt: Date.now(),
      snapshot: JSON.stringify(state.workspace).length < 1800000 ? state.workspace : null,
    };
    const next = [entry, ...(Array.isArray(list) ? list : []).filter((p) => p && p.name !== name)].slice(0, 6);
    saveToStorage(STORAGE_KEY_RECENT_PROJECTS, next);
  } catch {
    // Ignore storage quota errors for optional history snapshots
  }
}

function persistWorkspace() {
  invalidateFileIndex();
  saveToStorage(STORAGE_KEYS.workspace, state.workspace);
}
function persistSettings() { saveToStorage(STORAGE_KEYS.settings, state.settings); }
function persistLayout() { saveToStorage(STORAGE_KEYS.layout, state.layout); }

function generateId(prefix = 'node') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getExtension(filename) {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

function getLanguageId(filename) {
  const lowerName = String(filename || '').toLowerCase();
  if (lowerName === 'dockerfile' || lowerName.startsWith('dockerfile.')) return 'dockerfile';
  if (lowerName === '.env' || lowerName.startsWith('.env.')) return 'ini';
  const ext = getExtension(filename);
  switch (ext) {
    case 'html':
    case 'htm': return 'html';
    case 'css': return 'css';
    case 'scss':
    case 'sass': return 'scss';
    case 'less': return 'less';
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx': return 'javascript';
    case 'ts':
    case 'tsx': return 'typescript';
    case 'json':
    case 'jsonc': return 'json';
    case 'svg':
    case 'xml': return 'xml';
    case 'md':
    case 'mdx': return 'markdown';
    case 'py': return 'python';
    case 'java': return 'java';
    case 'c':
    case 'h': return 'c';
    case 'cpp':
    case 'hpp': return 'cpp';
    case 'cs': return 'csharp';
    case 'php': return 'php';
    case 'go': return 'go';
    case 'rs': return 'rust';
    case 'kt': return 'kotlin';
    case 'swift': return 'swift';
    case 'dart': return 'dart';
    case 'sql': return 'sql';
    case 'yaml':
    case 'yml': return 'yaml';
    case 'toml':
    case 'ini':
    case 'env': return 'ini';
    case 'sh':
    case 'bash': return 'shell';
    case 'ps1': return 'powershell';
    case 'bat': return 'bat';
    case 'dockerfile': return 'dockerfile';
    case 'csv':
    case 'txt':
    default: return 'plaintext';
  }
}

function getLanguageLabel(langId) {
  const labels = {
    html: 'HTML',
    css: 'CSS',
    scss: 'SCSS',
    less: 'LESS',
    javascript: 'JavaScript',
    typescript: 'TypeScript',
    json: 'JSON / JSONC',
    xml: 'XML / SVG',
    markdown: 'Markdown / MDX',
    python: 'Python',
    java: 'Java',
    c: 'C',
    cpp: 'C++',
    csharp: 'C#',
    php: 'PHP',
    go: 'Go',
    rust: 'Rust',
    kotlin: 'Kotlin',
    swift: 'Swift',
    dart: 'Dart',
    sql: 'SQL',
    yaml: 'YAML',
    ini: 'Config / INI / ENV',
    shell: 'Shell / Bash',
    powershell: 'PowerShell',
    bat: 'Batch',
    dockerfile: 'Dockerfile',
    plaintext: 'Plain Text',
  };
  return labels[langId] || 'Plain Text';
}

function getNodePath(nodeId) {
  const parts = [];
  let current = state.workspace.nodes[nodeId];
  let guard = 0;
  while (current && guard < 100) {
    parts.unshift(current.name);
    current = current.parentId ? state.workspace.nodes[current.parentId] : null;
    guard += 1;
  }
  return parts.join('/');
}

function getNodeBreadcrumb(nodeId) {
  return getNodePath(nodeId).split('/').join(' / ');
}

function getRelativePathFromRoot(nodeId) {
  const parts = [];
  let current = state.workspace.nodes[nodeId];
  let guard = 0;
  while (current && current.id !== state.workspace.rootId && guard < 100) {
    parts.unshift(current.name);
    current = current.parentId ? state.workspace.nodes[current.parentId] : null;
    guard += 1;
  }
  return parts.join('/');
}

function getChildren(parentId) {
  return Object.values(state.workspace.nodes)
    .filter((node) => node.parentId === parentId)
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
}

function getAllFolders() {
  return Object.values(state.workspace.nodes)
    .filter((n) => n.type === 'folder')
    .sort((a, b) => getNodePath(a.id).localeCompare(getNodePath(b.id)));
}

function getAllFiles() {
  return Object.values(state.workspace.nodes)
    .filter((n) => n.type === 'file')
    .sort((a, b) => getNodePath(a.id).localeCompare(getNodePath(b.id)));
}

function getDescendantIds(folderId) {
  const result = [];
  const stack = [folderId];
  while (stack.length > 0) {
    const id = stack.pop();
    for (const node of Object.values(state.workspace.nodes)) {
      if (node.parentId === id) {
        result.push(node.id);
        if (node.type === 'folder') stack.push(node.id);
      }
    }
  }
  return result;
}

function getLiveContent(fileId) {
  const model = state.models.get(fileId);
  if (model) return model.getValue();
  const node = state.workspace.nodes[fileId];
  return node && node.type === 'file' ? node.content : '';
}

function validateSiblingName(parentId, rawName, ignoreId = null) {
  const name = rawName.trim();
  if (!name) return 'Please enter a name.';
  if (name === '.' || name === '..') return 'Name cannot be "." or "..".';
  if (INVALID_NAME_CHARS.test(name)) return 'Name cannot contain \\ / : * ? " < > |';
  const conflict = Object.values(state.workspace.nodes).find(
    (n) => n.parentId === parentId && n.id !== ignoreId && n.name.toLowerCase() === name.toLowerCase()
  );
  if (conflict) return `A ${conflict.type} named "${name}" already exists here.`;
  return null;
}

function getFileIconSvg(filename) {
  const ext = getExtension(filename);
  let color = 'var(--icon-txt)';
  let badge = '≡';
  switch (ext) {
    case 'html':
    case 'htm': color = 'var(--icon-html)'; badge = '</>'; break;
    case 'css': color = 'var(--icon-css)'; badge = '#'; break;
    case 'scss':
    case 'sass': color = '#f472b6'; badge = 'SC'; break;
    case 'less': color = '#60a5fa'; badge = 'LE'; break;
    case 'js':
    case 'mjs':
    case 'cjs': color = 'var(--icon-js)'; badge = 'JS'; break;
    case 'jsx': color = '#38bdf8'; badge = 'JX'; break;
    case 'ts': color = '#60a5fa'; badge = 'TS'; break;
    case 'tsx': color = '#38bdf8'; badge = 'TX'; break;
    case 'json': color = 'var(--icon-json)'; badge = '{}'; break;
    case 'svg': color = '#2dd4bf'; badge = 'SG'; break;
    case 'xml': color = '#fb923c'; badge = 'XM'; break;
    case 'md': color = 'var(--icon-md)'; badge = 'MD'; break;
    case 'py': color = '#38bdf8'; badge = 'PY'; break;
    case 'java': color = '#fb923c'; badge = 'JV'; break;
    case 'c':
    case 'h': color = '#94a3b8'; badge = 'C'; break;
    case 'cpp':
    case 'hpp': color = '#818cf8'; badge = 'C+'; break;
    case 'cs': color = '#a78bfa'; badge = 'C#'; break;
    case 'php': color = '#818cf8'; badge = 'PH'; break;
    case 'go': color = '#22d3ee'; badge = 'GO'; break;
    case 'rs': color = '#fb923c'; badge = 'RS'; break;
    case 'kt': color = '#c084fc'; badge = 'KT'; break;
    case 'swift': color = '#f97316'; badge = 'SW'; break;
    case 'dart': color = '#38bdf8'; badge = 'DT'; break;
    case 'sql': color = '#facc15'; badge = 'SQ'; break;
    case 'yaml':
    case 'yml': color = '#f472b6'; badge = 'YM'; break;
    case 'toml':
    case 'ini':
    case 'env': color = '#94a3b8'; badge = 'CF'; break;
    case 'sh': color = '#4ade80'; badge = 'SH'; break;
    case 'bat': color = '#a3e635'; badge = 'BT'; break;
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'webp':
    case 'gif':
    case 'ico':
    case 'avif': color = '#34d399'; badge = 'IM'; break;
    default: break;
  }
  return `<span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;font-family:var(--font-mono);font-size:9px;font-weight:700;color:${color};line-height:1;" aria-hidden="true">${escapeHtml(badge)}</span>`;
}

function getFolderIconSvg(isOpen) {
  if (isOpen) {
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--accent-hover)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2v1"></path><path d="M2 10h20l-2 9H4l-2-9z"></path></svg>`;
  }
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--icon-folder)" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>`;
}

function showToast(message, type = 'info', duration = 3000) {
  const el = document.createElement('div');
  el.className = `toast is-${type}`;
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  window.setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 160ms ease, transform 160ms ease';
    window.setTimeout(() => el.remove(), 180);
  }, duration);
}

function formatTimeNow() {
  return new Date().toTimeString().slice(0, 8);
}

function calculateLocalStorageBytes() {
  let bytes = 0;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('draftcode.')) {
        const v = localStorage.getItem(k) || '';
        bytes += (k.length + v.length) * 2;
      }
    }
  } catch {
    return 0;
  }
  return bytes;
}

function updateStorageMeter() {
  const bytes = calculateLocalStorageBytes();
  const kb = Math.round((bytes / 1024) * 10) / 10;
  const maxKb = Math.round(STORAGE_QUOTA_BYTES / 1024);
  const pct = Math.min(100, Math.round((bytes / STORAGE_QUOTA_BYTES) * 100));

  dom.settingsStorageValue.textContent = `${kb.toLocaleString()} KB / ${maxKb.toLocaleString()} KB`;
  dom.settingsStorageFill.style.width = `${Math.max(pct, bytes > 0 ? 2 : 0)}%`;
  dom.settingsStorageFill.classList.toggle('is-warn', pct >= 65 && pct < 88);
  dom.settingsStorageFill.classList.toggle('is-danger', pct >= 88);
}

function setStatusState(text, modifier = '') {
  dom.statusState.textContent = text;
  dom.statusState.className = `status-item status-ready ${modifier}`.trim();
}

/* --------------------------------------------------------------------------
   8. Convert to Comment (Language-Aware)
   -------------------------------------------------------------------------- */

function toggleCommentForActiveFile() {
  if (!state.editor) return;
  const model = state.editor.getModel();
  if (!model) {
    showToast('Open a file first to comment lines.', 'warning', 2000);
    return;
  }

  const langId = model.getLanguageId();
  if (langId === 'json') {
    showToast('JSON does not support comments.', 'warning', 3000);
    return;
  }

  const selection = state.editor.getSelection();
  if (!selection) return;

  const startLine = selection.startLineNumber;
  let endLine = selection.endLineNumber;
  if (!selection.isEmpty() && selection.endColumn === 1 && endLine > startLine) {
    endLine -= 1;
  }

  const commentStyle =
    langId === 'python' || langId === 'shell' || langId === 'yaml' || langId === 'ini'
      ? { type: 'line', token: '#' }
      : langId === 'sql'
        ? { type: 'line', token: '--' }
        : langId === 'bat'
          ? { type: 'line', token: 'REM' }
          : langId === 'html' || langId === 'xml'
            ? { type: 'block', open: '<!-- ', close: ' -->', re: /^\s*<!--\s?(.*?)\s?-->\s*$/ }
            : langId === 'css' || langId === 'scss' || langId === 'less'
              ? { type: 'block', open: '/* ', close: ' */', re: /^\s*\/\*\s?(.*?)\s?\*\/\s*$/ }
              : { type: 'line', token: '//' };

  const lines = [];
  for (let ln = startLine; ln <= endLine; ln += 1) {
    lines.push(model.getLineContent(ln));
  }

  const nonEmptyLines = lines.filter((l) => l.trim().length > 0);
  if (nonEmptyLines.length === 0) return;

  let newLines;
  if (commentStyle.type === 'line') {
    const escaped = commentStyle.token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const isCommentedRe = new RegExp(`^(\\s*)${escaped}\\s?`);
    const allCommented = nonEmptyLines.every((l) => isCommentedRe.test(l));

    if (allCommented) {
      newLines = lines.map((l) => l.replace(isCommentedRe, '$1'));
    } else {
      // Find minimum leading indentation across non-empty lines
      const minIndent = nonEmptyLines.reduce((min, l) => {
        const len = (l.match(/^\s*/) || [''])[0].length;
        return Math.min(min, len);
      }, Infinity);
      newLines = lines.map((l) => {
        if (l.trim().length === 0) return l;
        return `${l.slice(0, minIndent)}${commentStyle.token} ${l.slice(minIndent)}`;
      });
    }
  } else {
    // HTML <!-- --> and CSS /* */ toggle
    const allCommented = nonEmptyLines.every((l) => commentStyle.re.test(l));
    if (allCommented) {
      newLines = lines.map((l) => {
        if (l.trim().length === 0) return l;
        const indent = (l.match(/^\s*/) || [''])[0];
        const m = l.match(commentStyle.re);
        return m ? `${indent}${m[1]}` : l;
      });
    } else {
      newLines = lines.map((l) => {
        if (l.trim().length === 0) return l;
        const indent = (l.match(/^\s*/) || [''])[0];
        const body = l.slice(indent.length);
        return `${indent}${commentStyle.open}${body}${commentStyle.close}`;
      });
    }
  }

  const endLineMaxCol = model.getLineMaxColumn(endLine);
  const fullRange = new monaco.Range(startLine, 1, endLine, endLineMaxCol);
  state.editor.executeEdits('nxt-comment', [
    { range: fullRange, text: newLines.join('\n'), forceMoveMarkers: true },
  ]);
  state.editor.focus();
}

/* --------------------------------------------------------------------------
   9. Mobile Selection Toolbar & Clipboard Engine
   -------------------------------------------------------------------------- */

function hideSelectionHandles() {
  if (dom.selHandleStart) dom.selHandleStart.hidden = true;
  if (dom.selHandleEnd) dom.selHandleEnd.hidden = true;
}

function closeLineActionMenu() {
  if (dom.lineActionMenu) dom.lineActionMenu.hidden = true;
  state.lineMenu.open = false;
}

function openLineActionMenu(lineNumber, clientX, clientY) {
  if (!dom.lineActionMenu || !state.editor || !state.editor.getModel()) return;
  const maxLines = state.editor.getModel().getLineCount();
  const ln = Math.max(1, Math.min(maxLines, lineNumber));
  state.lineMenu.open = true;
  state.lineMenu.lineNumber = ln;

  dom.lineActionMenu.hidden = false;
  const wrapRect = dom.editorMountWrap.getBoundingClientRect();
  const menuW = dom.lineActionMenu.offsetWidth || 176;
  const menuH = dom.lineActionMenu.offsetHeight || 124;
  let left = clientX - wrapRect.left + 8;
  let top = clientY - wrapRect.top - 12;
  left = Math.max(8, Math.min(wrapRect.width - menuW - 8, left));
  top = Math.max(6, Math.min(wrapRect.height - menuH - 6, top));
  dom.lineActionMenu.style.left = `${Math.round(left)}px`;
  dom.lineActionMenu.style.top = `${Math.round(top)}px`;
}

function handleLineAction(action) {
  if (!state.editor || !state.editor.getModel()) {
    closeLineActionMenu();
    return;
  }
  const model = state.editor.getModel();
  const maxLines = model.getLineCount();
  const ln = Math.max(1, Math.min(maxLines, state.lineMenu.lineNumber || state.editor.getPosition().lineNumber));

  if (action === 'selectLine') {
    const endCol = model.getLineMaxColumn(ln);
    state.editor.setSelection(new monaco.Selection(ln, 1, ln, endCol));
    state.editor.focus();
  } else if (action === 'selectNextLine') {
    const cur = state.editor.getSelection();
    const startLn = cur && !cur.isEmpty() ? cur.getStartPosition().lineNumber : ln;
    const endLn = Math.min(maxLines, (cur && !cur.isEmpty() ? cur.getEndPosition().lineNumber : ln) + 1);
    state.editor.setSelection(new monaco.Selection(startLn, 1, endLn, model.getLineMaxColumn(endLn)));
    state.editor.revealLine(endLn);
    state.editor.focus();
  } else if (action === 'selectMultipleLines') {
    const endLn = Math.min(maxLines, ln + 2);
    state.editor.setSelection(new monaco.Selection(ln, 1, endLn, model.getLineMaxColumn(endLn)));
    state.editor.revealLine(endLn);
    state.editor.focus();
    showToast('Drag either blue handle to adjust the selected lines.', 'info', 2200);
  }
  closeLineActionMenu();
  scheduleSelectionToolbarUpdate();
}

function positionSelectionHandles(selection) {
  if (!dom.selHandleStart || !dom.selHandleEnd || !state.editor || !state.workspace.activeFileId || state.layout.previewOpen) {
    hideSelectionHandles();
    return;
  }
  // Show real draggable handles on touch screens whenever text is selected
  if (!isMobileOrTouch() || !selection || selection.isEmpty()) {
    hideSelectionHandles();
    return;
  }

  const wrapRect = dom.editorMountWrap.getBoundingClientRect();
  const startPos = selection.getStartPosition();
  const endPos = selection.getEndPosition();
  const startPx = state.editor.getScrolledVisiblePosition(startPos);
  const endPx = state.editor.getScrolledVisiblePosition(endPos);

  const placeHandle = (el, px) => {
    if (!px || px.top + (px.height || 18) < 0 || px.top > wrapRect.height || px.left < 0 || px.left > wrapRect.width) {
      el.hidden = true;
      return;
    }
    const lineH = px.height || 20;
    const clampedTop = Math.max(0, Math.min(wrapRect.height - 22, px.top + lineH - 2));
    const clampedLeft = Math.max(12, Math.min(wrapRect.width - 12, px.left));
    el.style.top = `${Math.round(clampedTop)}px`;
    el.style.left = `${Math.round(clampedLeft)}px`;
    el.hidden = false;
  };

  placeHandle(dom.selHandleStart, startPx);
  placeHandle(dom.selHandleEnd, endPx);
}

function stopHandleAutoScroll() {
  if (state.selHandleDrag && state.selHandleDrag.autoScrollTimer) {
    window.clearInterval(state.selHandleDrag.autoScrollTimer);
    state.selHandleDrag.autoScrollTimer = null;
  }
}

function updateSelectionFromHandleDrag() {
  const drag = state.selHandleDrag;
  if (!drag || !state.editor || !state.editor.getModel()) return;
  const hit = state.editor.getTargetAtClientPoint(drag.lastClientX, drag.lastClientY);
  if (!hit || !hit.position) return;

  const targetPos = hit.position;
  const anchor = drag.anchor;
  state.editor.setSelection(new monaco.Selection(
    anchor.lineNumber,
    anchor.column,
    targetPos.lineNumber,
    targetPos.column
  ));
  scheduleSelectionToolbarUpdate();
}

function setupSelectionHandles() {
  if (!dom.selHandleStart || !dom.selHandleEnd) return;

  const bindHandle = (el, side) => {
    el.addEventListener('pointerdown', (e) => {
      if (!state.editor || !state.editor.getModel()) return;
      const sel = state.editor.getSelection();
      if (!sel || sel.isEmpty()) return;
      e.preventDefault();
      e.stopPropagation();
      closeLineActionMenu();

      const anchor = side === 'start' ? sel.getEndPosition() : sel.getStartPosition();
      state.interaction.isHandleDragging = true;
      state.selHandleDrag = {
        side,
        anchor,
        pointerId: e.pointerId,
        lastClientX: e.clientX,
        lastClientY: e.clientY,
        autoScrollTimer: null,
      };
      el.classList.add('is-dragging');
      try { el.setPointerCapture(e.pointerId); } catch {}

      state.selHandleDrag.autoScrollTimer = window.setInterval(() => {
        const d = state.selHandleDrag;
        if (!d || !state.editor) return;
        const rect = dom.editorMountWrap.getBoundingClientRect();
        const edge = 36;
        let dx = 0;
        let dy = 0;
        if (d.lastClientY < rect.top + edge) dy = -26;
        else if (d.lastClientY > rect.bottom - edge) dy = 26;
        if (d.lastClientX < rect.left + edge) dx = -24;
        else if (d.lastClientX > rect.right - edge) dx = 24;
        if (dx !== 0 || dy !== 0) {
          state.editor.setScrollPosition({
            scrollTop: Math.max(0, state.editor.getScrollTop() + dy),
            scrollLeft: Math.max(0, state.editor.getScrollLeft() + dx),
          });
          updateSelectionFromHandleDrag();
        }
      }, 60);
    });

    el.addEventListener('pointermove', (e) => {
      const d = state.selHandleDrag;
      if (!d || e.pointerId !== d.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      d.lastClientX = e.clientX;
      d.lastClientY = e.clientY;
      updateSelectionFromHandleDrag();
    });

    const endDrag = (e) => {
      const d = state.selHandleDrag;
      if (!d || (e && e.pointerId !== d.pointerId)) return;
      stopHandleAutoScroll();
      el.classList.remove('is-dragging');
      try { if (e) el.releasePointerCapture(e.pointerId); } catch {}
      state.selHandleDrag = null;
      state.interaction.isHandleDragging = false;
      focusEditorWithKeyboardPolicy(false);
      scheduleSelectionToolbarUpdate();
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
  };

  bindHandle(dom.selHandleStart, 'start');
  bindHandle(dom.selHandleEnd, 'end');
}

function positionSelectionToolbar() {
  if (!state.editor || !state.workspace.activeFileId || state.layout.previewOpen) {
    dom.selectionToolbar.hidden = true;
    hideSelectionHandles();
    return;
  }

  const selection = state.editor.getSelection();
  positionSelectionHandles(selection);

  if (!selection || selection.isEmpty()) {
    dom.selectionToolbar.hidden = true;
    return;
  }

  const startPos = selection.getStartPosition();
  const endPos = selection.getEndPosition();
  const startPx = state.editor.getScrolledVisiblePosition(startPos);
  const endPx = state.editor.getScrolledVisiblePosition(endPos);
  const wrapRect = dom.editorMountWrap.getBoundingClientRect();

  if (!startPx && !endPx) {
    dom.selectionToolbar.hidden = true;
    return;
  }

  // Sync action availability without wiping focus
  const model = state.editor.getModel();
  const canUndo = Boolean(model && typeof model.canUndo === 'function' && model.canUndo());
  const canRedo = Boolean(model && typeof model.canRedo === 'function' && model.canRedo());
  dom.selectionToolbar.querySelectorAll('.sel-tool-btn').forEach((btn) => {
    const act = btn.getAttribute('data-sel-action');
    if (act === 'undo') btn.disabled = !canUndo;
    else if (act === 'redo') btn.disabled = !canRedo;
  });

  const anchor = startPx || endPx;
  const bottomAnchor = endPx || startPx;

  dom.selectionToolbar.hidden = false;
  const tbW = dom.selectionToolbar.offsetWidth || 300;
  const tbH = dom.selectionToolbar.offsetHeight || 40;

  // Place toolbar cleanly above selection with extra clearance on touch so handles never collide
  const touchClearance = isMobileOrTouch() ? 18 : 10;
  let top = anchor.top - tbH - touchClearance;
  if (top < 6) {
    top = bottomAnchor.top + (bottomAnchor.height || 20) + (isMobileOrTouch() ? 46 : 12);
  }
  top = Math.max(6, Math.min(wrapRect.height - tbH - 6, top));

  let left = anchor.left - 8;
  left = Math.max(8, Math.min(wrapRect.width - tbW - 8, left));

  dom.selectionToolbar.style.top = `${Math.round(top)}px`;
  dom.selectionToolbar.style.left = `${Math.round(left)}px`;
}

function scheduleSelectionToolbarUpdate() {
  if (state.selectionToolbarRaf) return;
  state.selectionToolbarRaf = window.requestAnimationFrame(() => {
    state.selectionToolbarRaf = null;
    positionSelectionToolbar();
  });
}

async function copyTextSafe(text) {
  // Always update internal session clipboard buffer for reliable in-app Android Paste fallback
  state.clipboardBuffer = String(text ?? '');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function getSelectedTextAcrossCursors(model) {
  const sels = (state.editor.getSelections() || []).filter((s) => s && !s.isEmpty());
  if (!sels.length) return { sels: [], text: '' };
  const sorted = sels.slice().sort((a, b) => a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
  return {
    sels: sorted,
    text: sorted.map((s) => model.getValueInRange(s)).join('\n'),
  };
}

function insertTextAtSelection(text, source = 'nxt-edit') {
  if (!state.editor) return;
  const sels = (state.editor.getSelections() || []).slice();
  if (!sels.length) return;
  const edits = sels.map((sel) => ({ range: sel, text, forceMoveMarkers: true }));
  state.editor.executeEdits(source, edits);
  state.editor.pushUndoStop();
  focusEditorWithKeyboardPolicy(false);
}

async function handleClipboardAction(action) {
  if (!state.editor || !state.editor.getModel()) return;
  const model = state.editor.getModel();
  const sel = state.editor.getSelection();

  switch (action) {
    case 'copy': {
      const { sels, text } = getSelectedTextAcrossCursors(model);
      if (!sels.length) {
        showToast('Select text to copy.', 'info', 1800);
        return;
      }
      const endPos = sels[sels.length - 1].getEndPosition();
      const ok = await copyTextSafe(text);
      showToast(ok ? 'Copied to clipboard' : 'Saved inside app clipboard (browser denied system copy).', ok ? 'success' : 'warning', 2000);
      if (state.editor && !state.editor.getModel()?.isDisposed()) {
        state.editor.setSelections([new monaco.Selection(endPos.lineNumber, endPos.column, endPos.lineNumber, endPos.column)]);
      }
      dom.selectionToolbar.hidden = true;
      hideSelectionHandles();
      break;
    }
    case 'cut': {
      const { sels, text } = getSelectedTextAcrossCursors(model);
      if (!sels.length) {
        showToast('Select text to cut.', 'info', 1800);
        return;
      }
      const ok = await copyTextSafe(text);
      if (ok) {
        // Only delete selected text AFTER copy succeeded!
        const edits = sels.map((s) => ({ range: s, text: '', forceMoveMarkers: true }));
        state.editor.executeEdits('nxt-cut', edits);
        state.editor.pushUndoStop();
        updateUndoRedoState();
        showToast('Cut to clipboard', 'success', 1600);
        dom.selectionToolbar.hidden = true;
        hideSelectionHandles();
        focusEditorWithKeyboardPolicy(false);
      } else {
        // Preserve selected text when system clipboard permission fails
        showToast('Clipboard blocked — selected text was kept.', 'warning', 2800);
      }
      break;
    }
    case 'paste': {
      dom.selectionToolbar.hidden = true;
      if (navigator.clipboard && navigator.clipboard.readText) {
        try {
          const text = await navigator.clipboard.readText();
          if (typeof text === 'string' && text.length > 0) {
            state.clipboardBuffer = text;
            insertTextAtSelection(text, 'nxt-paste');
            showToast('Pasted from clipboard', 'success', 1400);
            return;
          }
        } catch {
          // Fall through to in-app buffer or fallback dialog
        }
      }
      if (state.clipboardBuffer && state.clipboardBuffer.length > 0) {
        insertTextAtSelection(state.clipboardBuffer, 'nxt-paste-buffer');
        showToast('Pasted from app clipboard', 'success', 1500);
        return;
      }
      openPasteFallbackModal();
      break;
    }
    case 'selectAll': {
      const fullRange = model.getFullModelRange();
      state.editor.setSelection(fullRange);
      focusEditorWithKeyboardPolicy(false);
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'selectLine': {
      const sels = state.editor.getSelections() || (sel ? [sel] : []);
      if (sels.length) {
        const lineSels = sels.map((s) => {
          const sLn = s.getStartPosition().lineNumber;
          const eLn = s.getEndPosition().lineNumber;
          return new monaco.Selection(sLn, 1, eLn, model.getLineMaxColumn(eLn));
        });
        state.editor.setSelections(lineSels);
      }
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'duplicate': {
      state.editor.trigger('nxt-dup', 'editor.action.copyLinesDownAction', null);
      updateUndoRedoState();
      focusEditorWithKeyboardPolicy(false);
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'undo': {
      triggerEditorAction('undo');
      updateUndoRedoState();
      focusEditorWithKeyboardPolicy(false);
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'redo': {
      triggerEditorAction('redo');
      updateUndoRedoState();
      focusEditorWithKeyboardPolicy(false);
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'delete': {
      const { sels } = getSelectedTextAcrossCursors(model);
      if (sels.length) {
        const edits = sels.map((s) => ({ range: s, text: '', forceMoveMarkers: true }));
        state.editor.executeEdits('nxt-delete', edits);
        state.editor.pushUndoStop();
        updateUndoRedoState();
      }
      dom.selectionToolbar.hidden = true;
      hideSelectionHandles();
      break;
    }
    case 'comment': {
      toggleCommentForActiveFile();
      scheduleSelectionToolbarUpdate();
      break;
    }
    default:
      break;
  }
}

function openPasteFallbackModal() {
  openModal({
    title: 'Paste Text',
    bodyHtml: `
      <p style="margin:0;font-size:12.5px;color:var(--text-muted);">
        Your browser blocked direct clipboard reading. Paste your text below (long-press or Ctrl+V), then tap Insert.
      </p>
      <textarea id="paste-fallback-input" class="modal-input" rows="5" style="height:auto;padding:10px;font-family:var(--font-mono);resize:vertical;" placeholder="Paste text here..."></textarea>
    `,
    confirmLabel: 'Insert',
    onOpen: () => {
      const el = document.getElementById('paste-fallback-input');
      if (el) el.focus();
    },
    onConfirm: () => {
      const el = document.getElementById('paste-fallback-input');
      if (el && el.value) {
        insertTextAtSelection(el.value, 'nxt-paste-fallback');
      }
      return true;
    },
  });
}

/* --------------------------------------------------------------------------
   10. Most-Used Coding Symbols Toolbar
   -------------------------------------------------------------------------- */

function getSymbolsForLanguage(langId) {
  const base = [
    { label: '{}', pair: ['{', '}'] },
    { label: '()', pair: ['(', ')'] },
    { label: '[]', pair: ['[', ']'] },
    { label: '<>', pair: ['<', '>'] },
    { label: ';', text: ';' },
    { label: ':', text: ':' },
    { label: '=', text: '=' },
    { label: '=>', text: '=>' },
    { label: ',', text: ',' },
    { label: '.', text: '.' },
    { label: "'", pair: ["'", "'"] },
    { label: '"', pair: ['"', '"'] },
    { label: '\\', text: '\\' },
    { label: '!', text: '!' },
    { label: '&', text: '&' },
    { label: '|', text: '|' },
  ];

  if (langId === 'html') {
    return [
      { label: '<>', pair: ['<', '>'] },
      { label: '</', text: '</' },
      { label: '/>', text: ' />' },
      { label: '=', text: '=' },
      { label: '"', pair: ['"', '"'] },
      { label: "'", pair: ["'", "'"] },
      { label: '.', text: '.' },
      { label: '#', text: '#' },
      { label: '!', text: '!' },
      { label: '-', text: '-' },
      { label: '()', pair: ['(', ')'] },
      { label: '{}', pair: ['{', '}'] },
      { label: '[]', pair: ['[', ']'] },
      { label: ';', text: ';' },
      { label: ':', text: ':' },
      { label: '&', text: '&' },
      { label: '|', text: '|' },
      { label: '\\', text: '\\' },
    ];
  }
  if (langId === 'python') {
    return [
      { label: ':', text: ':' },
      { label: '()', pair: ['(', ')'] },
      { label: '[]', pair: ['[', ']'] },
      { label: '{}', pair: ['{', '}'] },
      { label: '#', text: '# ' },
      { label: '=', text: '=' },
      { label: '"', pair: ['"', '"'] },
      { label: "'", pair: ["'", "'"] },
      { label: ',', text: ',' },
      { label: '.', text: '.' },
      { label: '->', text: '->' },
      { label: '_', text: '_' },
      { label: '!=', text: '!=' },
      { label: '\\', text: '\\' },
      { label: '&', text: '&' },
      { label: '|', text: '|' },
    ];
  }
  if (langId === 'c' || langId === 'cpp') {
    return [
      ...base.slice(0, 6),
      { label: '->', text: '->' },
      { label: '::', text: '::' },
      ...base.slice(6),
    ];
  }
  return base;
}

/* --------------------------------------------------------------------------
   10b. Toolbar A: Multi-Cursor / Column Editing Mode
   -------------------------------------------------------------------------- */

function updateMultiCursorDecorations() {
  if (!state.editor) return;
  const selections = state.editor.getSelections() || [];
  state.multiCursorCount = selections.length || 1;
  if (!state.multiCursorDecorations) {
    state.multiCursorDecorations = state.editor.createDecorationsCollection([]);
  }
  if (selections.length > 1 || state.multiCursorMode) {
    const decs = selections.map((s) => ({
      range: new monaco.Range(s.positionLineNumber, 1, s.positionLineNumber, 1),
      options: {
        isWholeLine: true,
        className: 'nxt-mc-line-highlight',
        linesDecorationsClassName: 'nxt-mc-gutter-dot',
      },
    }));
    state.multiCursorDecorations.set(decs);
  } else {
    state.multiCursorDecorations.set([]);
  }
}

function setMultiCursorMode(enabled, notify = false) {
  state.multiCursorMode = Boolean(enabled);
  if (dom.editorMountWrap) {
    dom.editorMountWrap.classList.toggle('is-multicursor-active', state.multiCursorMode);
  }
  updateMultiCursorDecorations();
  if (state.multiCursorMode && notify) {
    showToast('Multi-Cursor ON — tap anywhere in the editor or gutter to add cursors.', 'info', 2800);
  }
  renderMultiCursorToolbar();
}

function clearExtraCursors(exitMode = false) {
  if (!state.editor) return;
  const primary = state.editor.getSelection();
  if (primary) {
    state.editor.setSelections([primary]);
  }
  if (exitMode) {
    state.multiCursorMode = false;
    if (dom.editorMountWrap) dom.editorMountWrap.classList.remove('is-multicursor-active');
  }
  updateMultiCursorDecorations();
  renderMultiCursorToolbar();
  state.editor.focus();
}

function togglePositionCursor(position) {
  if (!state.editor || !state.editor.getModel() || !position) return;
  const model = state.editor.getModel();
  const ln = Math.max(1, Math.min(model.getLineCount(), position.lineNumber));
  const col = Math.max(1, Math.min(model.getLineMaxColumn(ln), position.column));
  const current = (state.editor.getSelections() || []).slice();

  const existingIdx = current.findIndex(
    (s) => s.isEmpty() && s.positionLineNumber === ln && s.positionColumn === col
  );
  if (existingIdx !== -1 && current.length > 1) {
    current.splice(existingIdx, 1);
  } else if (existingIdx === -1) {
    current.push(new monaco.Selection(ln, col, ln, col));
  }
  state.editor.setSelections(current);
  state.editor.focus();
  updateMultiCursorDecorations();
  renderMultiCursorToolbar();
}

function toggleGutterLineCursor(lineNumber) {
  if (!state.editor || !state.editor.getModel()) return;
  const model = state.editor.getModel();
  const maxLines = model.getLineCount();
  const ln = Math.max(1, Math.min(maxLines, lineNumber));
  const current = (state.editor.getSelections() || []).slice();
  const primaryCol = current[0] ? current[0].positionColumn : 1;
  const targetCol = Math.min(model.getLineMaxColumn(ln), primaryCol);

  const existingIdx = current.findIndex((s) => s.positionLineNumber === ln);
  if (existingIdx !== -1 && current.length > 1) {
    current.splice(existingIdx, 1);
  } else if (existingIdx === -1) {
    current.push(new monaco.Selection(ln, targetCol, ln, targetCol));
  }
  state.editor.setSelections(current);
  state.editor.focus();
  updateMultiCursorDecorations();
  renderMultiCursorToolbar();
}

function getEditorInputArea() {
  if (!dom.monacoContainer) return null;
  return dom.monacoContainer.querySelector('textarea.inputarea');
}

function setEditorInputMode(mode) {
  const ta = getEditorInputArea();
  if (!ta) return;
  if (ta.getAttribute('inputmode') !== mode) {
    ta.setAttribute('inputmode', mode);
  }
}

function focusEditorWithKeyboardPolicy(openKeyboard = false) {
  if (!state.editor) return;
  if (openKeyboard) {
    state.interaction.suppressFocusUntil = 0;
    setEditorInputMode('text');
    state.editor.focus();
  } else if (state.interaction.keyboardOpen) {
    // Keyboard already open: keep input active without causing blink/blur
    setEditorInputMode('text');
    if (document.activeElement !== getEditorInputArea()) {
      state.editor.focus();
    }
  }
}

function computeExpandedCursors(selections, maxLineCount, getMaxCol, direction) {
  const base = (selections || []).slice();
  if (!base.length) return [];
  const delta = direction === 'above' ? -1 : 1;
  const seen = new Set(base.map((s) => `${s.positionLineNumber}:${s.positionColumn}:${s.selectionStartLineNumber}:${s.selectionStartColumn}`));
  const added = [];
  for (const s of base) {
    const targetLn = s.positionLineNumber + delta;
    if (targetLn < 1 || targetLn > maxLineCount) continue;
    const maxCol = getMaxCol(targetLn);
    const targetCol = Math.max(1, Math.min(maxCol, s.positionColumn));
    const key = `${targetLn}:${targetCol}:${targetLn}:${targetCol}`;
    if (!seen.has(key)) {
      seen.add(key);
      added.push({ ln: targetLn, col: targetCol });
    }
  }
  return added;
}

function handleMultiCursorAction(action) {
  if (!state.editor || !state.editor.getModel()) return;
  const model = state.editor.getModel();
  switch (action) {
    case 'toggle':
      setMultiCursorMode(!state.multiCursorMode, true);
      focusEditorWithKeyboardPolicy(false);
      break;
    case 'above':
    case 'below': {
      // Preserve ALL existing cursors via getSelections/setSelections and open keyboard automatically (confirmed preference)
      const current = (state.editor.getSelections() || []).slice();
      const added = computeExpandedCursors(
        current,
        model.getLineCount(),
        (ln) => model.getLineMaxColumn(ln),
        action
      );
      const next = current.concat(added.map((p) => new monaco.Selection(p.ln, p.col, p.ln, p.col)));
      if (next.length) {
        state.editor.setSelections(next);
        const last = added.length ? added[added.length - 1] : null;
        if (last) state.editor.revealLine(last.ln);
      }
      updateMultiCursorDecorations();
      renderMultiCursorToolbar();
      focusEditorWithKeyboardPolicy(true);
      break;
    }
    case 'next':
      state.editor.trigger('nxt-mc', 'editor.action.addSelectionToNextFindMatch', null);
      updateMultiCursorDecorations();
      renderMultiCursorToolbar();
      focusEditorWithKeyboardPolicy(false);
      break;
    case 'all':
      state.editor.trigger('nxt-mc', 'editor.action.selectHighlights', null);
      updateMultiCursorDecorations();
      renderMultiCursorToolbar();
      focusEditorWithKeyboardPolicy(false);
      break;
    case 'duplicate':
      state.editor.trigger('nxt-mc', 'editor.action.copyLinesDownAction', null);
      updateUndoRedoState();
      focusEditorWithKeyboardPolicy(false);
      break;
    case 'deleteLine':
      state.editor.trigger('nxt-mc', 'editor.action.deleteLines', null);
      updateUndoRedoState();
      updateMultiCursorDecorations();
      renderMultiCursorToolbar();
      focusEditorWithKeyboardPolicy(false);
      break;
    case 'selectLine': {
      const sels = state.editor.getSelections() || [];
      const lineSels = sels.map((s) => new monaco.Selection(
        s.getStartPosition().lineNumber,
        1,
        s.getEndPosition().lineNumber,
        model.getLineMaxColumn(s.getEndPosition().lineNumber)
      ));
      if (lineSels.length) state.editor.setSelections(lineSels);
      scheduleSelectionToolbarUpdate();
      break;
    }
    case 'clear':
      clearExtraCursors(false);
      break;
    case 'exit':
      clearExtraCursors(true);
      break;
    default:
      break;
  }
}

/**
 * Unified Swipe-Safe Tap Gesture Controller for all horizontally scrollable toolbars.
 * - Never executes on pointerdown.
 * - Cancels tap if movement exceeds 10px OR parent container scrolls.
 * - Prevents focus steal via mousedown preventDefault + tabIndex = -1 while keeping pan-x scrolling native.
 * - Deduplicates synthetic clicks after touch taps while preserving mouse clicks & keyboard Enter/Space.
 */
function attachSwipeSafeTap(btn, onTap, scrollContainer = null) {
  const DRAG_THRESHOLD_PX = 10;
  let activePointer = null;
  let suppressNextClick = false;
  btn.tabIndex = -1;

  // Keep Monaco's hidden textarea focused (prevents Android keyboard from disappearing on toolbar tap)
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });

  btn.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    state.interaction.isToolbarInteracting = true;
    const scroller = scrollContainer || btn.parentElement;
    activePointer = {
      id: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: scroller ? scroller.scrollLeft : 0,
      scroller,
      moved: false,
    };
  });

  btn.addEventListener('pointermove', (e) => {
    if (!activePointer || e.pointerId !== activePointer.id) return;
    const dist = Math.hypot(e.clientX - activePointer.startX, e.clientY - activePointer.startY);
    const scrolled = activePointer.scroller
      ? Math.abs(activePointer.scroller.scrollLeft - activePointer.startScrollLeft) > 2
      : false;
    if (dist > DRAG_THRESHOLD_PX || scrolled) {
      activePointer.moved = true;
    }
  });

  const cancelPointer = (e) => {
    if (activePointer && (!e || e.pointerId === activePointer.id)) activePointer = null;
    window.setTimeout(() => { state.interaction.isToolbarInteracting = false; }, 60);
  };
  btn.addEventListener('pointercancel', cancelPointer);
  btn.addEventListener('pointerleave', (e) => {
    if (activePointer && e.pointerId === activePointer.id && e.pointerType === 'mouse') {
      activePointer.moved = true;
    }
  });

  btn.addEventListener('pointerup', (e) => {
    if (!activePointer || e.pointerId !== activePointer.id) return;
    const scrolled = activePointer.scroller
      ? Math.abs(activePointer.scroller.scrollLeft - activePointer.startScrollLeft) > 2
      : false;
    const wasTap = !activePointer.moved && !scrolled;
    activePointer = null;
    window.setTimeout(() => { state.interaction.isToolbarInteracting = false; }, 60);
    if (wasTap) {
      suppressNextClick = true;
      window.setTimeout(() => { suppressNextClick = false; }, 380);
      onTap();
    }
  });

  btn.addEventListener('click', (e) => {
    if (suppressNextClick || e.detail > 0) {
      suppressNextClick = false;
      return;
    }
    onTap();
  });
}

const MC_ICONS = {
  toggle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="7" y1="4" x2="7" y2="20"></line><line x1="17" y1="4" x2="17" y2="20"></line><line x1="4" y1="4" x2="10" y2="4"></line><line x1="4" y1="20" x2="10" y2="20"></line><line x1="14" y1="4" x2="20" y2="4"></line><line x1="14" y1="20" x2="20" y2="20"></line></svg>',
  above: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline></svg>',
  below: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><polyline points="6 13 12 19 18 13"></polyline></svg>',
  next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6"></circle><line x1="20" y1="20" x2="15.5" y2="15.5"></line><line x1="11" y1="8.5" x2="11" y2="13.5"></line><line x1="8.5" y1="11" x2="13.5" y2="11"></line></svg>',
  all: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="4" rx="1"></rect><rect x="3" y="10" width="18" height="4" rx="1"></rect><rect x="3" y="16" width="18" height="4" rx="1"></rect></svg>',
  duplicate: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"></rect><path d="M4 16V4a2 2 0 0 1 2-2h10"></path></svg>',
  deleteLine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path></svg>',
  selectLine: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="9" width="18" height="6" rx="1.5"></rect><line x1="6" y1="5" x2="18" y2="5" opacity="0.5"></line><line x1="6" y1="19" x2="18" y2="19" opacity="0.5"></line></svg>',
  clear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 4H8l-7 8 7 8h13a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2z"></path><line x1="18" y1="9" x2="12" y2="15"></line><line x1="12" y1="9" x2="18" y2="15"></line></svg>',
  exit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>',
};

const MC_ACTIONS_META = [
  { id: 'toggle', label: 'Multi-Cursor', title: 'Toggle tap-anywhere Multi-Cursor mode' },
  { id: 'above', label: 'Above', title: 'Add Cursor Above' },
  { id: 'below', label: 'Below', title: 'Add Cursor Below' },
  { id: 'next', label: 'Next Match', title: 'Select Next Occurrence (Ctrl+D)' },
  { id: 'all', label: 'All Matches', title: 'Select All Occurrences (Ctrl+Shift+L)' },
  { id: 'duplicate', label: 'Duplicate', title: 'Duplicate Selection / Line (Shift+Alt+Down)' },
  { id: 'clear', label: 'Clear All', title: 'Clear All Extra Cursors' },
  { id: 'deleteLine', label: 'Delete Line', title: 'Delete Current Line(s) (Ctrl+Shift+K)' },
  { id: 'selectLine', label: 'Select Line', title: 'Select Full Line(s)' },
  { id: 'exit', label: 'Exit', danger: true, title: 'Exit Multi-Cursor Mode (Escape)' },
];

function renderMultiCursorToolbar() {
  if (!dom.multicursorToolbar) return;
  const show = shouldShowMultiCursorBar() && !state.layout.previewOpen && Boolean(state.workspace.activeFileId);
  dom.multicursorToolbar.hidden = !show;
  if (!show) return;

  // Build buttons ONCE and update states in place so active touch gestures never break on selection change!
  if (!state.interaction.mcToolbarBuilt || dom.multicursorToolbar.children.length === 0) {
    dom.multicursorToolbar.innerHTML = '';
    for (const act of MC_ACTIONS_META) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `mc-btn${act.danger ? ' is-danger-subtle' : ''}`;
      btn.setAttribute('data-mc-id', act.id);
      btn.title = act.title;
      btn.setAttribute('aria-label', act.title);
      btn.innerHTML = `${MC_ICONS[act.id] || ''}<span class="mc-btn-label">${escapeHtml(act.label)}</span>${act.id === 'toggle' ? '<span class="mc-count-badge tabular" hidden>0</span>' : ''}`;
      attachSwipeSafeTap(btn, () => handleMultiCursorAction(act.id), dom.multicursorToolbar);
      dom.multicursorToolbar.appendChild(btn);
    }
    state.interaction.mcToolbarBuilt = true;
  }

  const count = state.multiCursorCount || 1;
  const hasMulti = count > 1;
  dom.multicursorToolbar.querySelectorAll('.mc-btn').forEach((btn) => {
    const id = btn.getAttribute('data-mc-id');
    if (id === 'toggle') {
      btn.classList.toggle('is-active', Boolean(state.multiCursorMode));
      btn.setAttribute('aria-pressed', String(Boolean(state.multiCursorMode)));
      const labelEl = btn.querySelector('.mc-btn-label');
      if (labelEl) labelEl.textContent = state.multiCursorMode ? 'Multi-Cursor ON' : 'Multi-Cursor';
      const badge = btn.querySelector('.mc-count-badge');
      if (badge) {
        badge.hidden = !hasMulti;
        badge.textContent = String(count);
      }
    } else if (id === 'clear') {
      btn.disabled = !hasMulti;
    } else if (id === 'exit') {
      btn.disabled = !state.multiCursorMode && !hasMulti;
    }
  });
}

function renderSymbolsToolbar() {
  renderMultiCursorToolbar();
  const show = shouldShowSymbolsBar() && !state.layout.previewOpen && Boolean(state.workspace.activeFileId);
  dom.symbolsToolbar.hidden = !show;
  if (!show) return;

  const model = state.editor ? state.editor.getModel() : null;
  const langId = model ? model.getLanguageId() : 'javascript';
  const symbols = getSymbolsForLanguage(langId === 'xml' ? 'html' : langId);

  dom.symbolsToolbar.innerHTML = '';
  for (const sym of symbols) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'symbol-btn';
    btn.textContent = sym.label;
    btn.setAttribute('aria-label', `Insert ${sym.label}`);
    attachSwipeSafeTap(btn, () => insertSymbol(sym), dom.symbolsToolbar);
    dom.symbolsToolbar.appendChild(btn);
  }
}

function insertSymbol(sym) {
  if (!state.editor || !state.editor.getModel()) return;
  const model = state.editor.getModel();
  // Preserve ALL active multi-cursor selections (never overwrite multiple cursors with one!)
  const selections = (state.editor.getSelections() || []).slice();
  if (!selections.length) return;

  if (sym.pair) {
    const [open, close] = sym.pair;
    const edits = selections.map((sel) => ({
      range: sel,
      text: `${open}${model.getValueInRange(sel)}${close}`,
      forceMoveMarkers: true,
    }));
    const nextSelections = selections.map((sel) => {
      const selected = model.getValueInRange(sel);
      if (!selected) {
        return new monaco.Selection(
          sel.startLineNumber,
          sel.startColumn + open.length,
          sel.startLineNumber,
          sel.startColumn + open.length
        );
      }
      return null;
    }).filter(Boolean);
    state.editor.executeEdits('nxt-symbol', edits);
    state.editor.pushUndoStop();
    if (nextSelections.length === selections.length) {
      state.editor.setSelections(nextSelections);
    }
  } else {
    const edits = selections.map((sel) => ({
      range: sel,
      text: sym.text,
      forceMoveMarkers: true,
    }));
    state.editor.executeEdits('nxt-symbol', edits);
    state.editor.pushUndoStop();
  }
  state.lastEditorSelection = state.editor.getSelection();
  updateMultiCursorDecorations();
  renderMultiCursorToolbar();
  focusEditorWithKeyboardPolicy(false);
  updateUndoRedoState();
}

/* --------------------------------------------------------------------------
   11. Monaco Editor Lifecycle & Extra IDE Commands
   -------------------------------------------------------------------------- */

function getMonacoEditorOptions() {
  const touch = isMobileOrTouch();
  const acEnabled = state.settings.autocompleteEnabled !== false;
  const quickOn = acEnabled && state.settings.quickSuggestions !== false && state.settings.autoSuggestions !== false;
  const isHC = Boolean(state.settings.highContrast) || state.settings.theme === 'high-contrast';
  return {
    theme: isHC ? 'draftcode-hc' : state.settings.theme === 'light' ? 'draftcode-light' : 'draftcode-dark',
    fontFamily: state.settings.fontFamily || "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    fontSize: Number(state.settings.fontSize),
    lineHeight: Number(state.settings.lineHeight) || 0,
    fontLigatures: Boolean(state.settings.fontLigatures),
    tabSize: Number(state.settings.tabSize),
    insertSpaces: Boolean(state.settings.insertSpaces),
    wordWrap: state.settings.wordWrap,
    lineNumbers: state.settings.lineNumbers,
    glyphMargin: true, // Required so red/yellow error & warning markers appear beside line numbers
    minimap: { enabled: Boolean(state.settings.minimap) && !touch },
    stickyScroll: { enabled: Boolean(state.settings.stickyScroll) },
    automaticLayout: true,
    autoIndent: state.settings.autoIndent || 'full',
    detectIndentation: false,
    matchBrackets: 'always',
    bracketPairColorization: { enabled: Boolean(state.settings.bracketPairColorization) },
    autoClosingBrackets: state.settings.autoCloseBrackets ? 'always' : 'never',
    autoClosingQuotes: state.settings.autoClosingQuotes !== false ? 'always' : 'never',
    autoSurround: state.settings.autoCloseBrackets ? 'languageDefined' : 'never',
    formatOnPaste: Boolean(state.settings.formatOnPaste),
    colorDecorators: false, // Single authoritative swatch engine replaces built-in duplicate squares
    defaultColorDecorators: 'never',
    editContext: false, // Improves Android touch selection & virtual keyboard stability
    contextmenu: !touch, // Suppress desktop context menu on touch in favor of custom toolbar
    dragAndDrop: !touch, // Keep touch selection handles smooth
    folding: state.settings.codeFolding !== false,
    foldingStrategy: 'auto',
    showFoldingControls: 'mouseover',
    multiCursorModifier: 'alt',
    quickSuggestions: quickOn ? { other: true, comments: false, strings: true } : false,
    quickSuggestionsDelay: Math.max(0, Math.min(1000, Number(state.settings.suggestDelay ?? 80))),
    suggestOnTriggerCharacters: acEnabled && state.settings.autoSuggestions !== false,
    wordBasedSuggestions: acEnabled ? 'currentDocument' : 'off',
    suggest: {
      snippetsPreventQuickSuggestions: false,
      showSnippets: acEnabled && state.settings.snippetSuggestions !== false,
    },
    acceptSuggestionOnEnter: acEnabled ? 'on' : 'off',
    tabCompletion: acEnabled ? 'on' : 'off',
    hover: { enabled: true },
    parameterHints: { enabled: Boolean(state.settings.parameterHints !== false) },
    smoothScrolling: !state.settings.reducedMotion && state.settings.animationsEnabled !== false,
    cursorStyle: state.settings.cursorStyle || 'line',
    cursorBlinking: state.settings.cursorBlinking || 'smooth',
    cursorSmoothCaretAnimation: state.settings.reducedMotion ? 'off' : 'on',
    scrollBeyondLastLine: false,
    renderLineHighlight: 'line',
    padding: { top: 10, bottom: 18 },
    fixedOverflowWidgets: true,
  };
}

function getOrCreateModel(fileId) {
  if (state.models.has(fileId)) return state.models.get(fileId);
  const node = state.workspace.nodes[fileId];
  if (!node || node.type !== 'file') return null;

  const langId = getLanguageId(node.name);
  const safePath = getNodePath(fileId)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const uri = monaco.Uri.parse(`inmemory://draftcode/${fileId}/${safePath}`);

  const existing = monaco.editor.getModel(uri);
  const model = existing || monaco.editor.createModel(node.content || '', langId, uri);

  model.updateOptions({
    tabSize: Number(state.settings.tabSize),
    insertSpaces: Boolean(state.settings.insertSpaces),
  });

  model.onDidChangeContent((event) => {
    if (state.suppressModelDirtyCheck) return;

    // Auto-close HTML tags cleanly
    if (fileId === state.workspace.activeFileId) {
      handleHtmlAutoCloseTag(event);
    }

    const target = state.workspace.nodes[fileId];
    if (!target) return;
    const isDirty = model.getValue() !== (target.content || '');
    const hadDirty = state.dirtyFiles.has(fileId);
    if (isDirty) state.dirtyFiles.add(fileId);
    else state.dirtyFiles.delete(fileId);

    if (hadDirty !== isDirty) {
      renderTabs();
      renderFileTree();
      updateTopbarFileInfo();
    }

    if (fileId === state.workspace.activeFileId) {
      if (isDirty) setStatusState('Modified', 'is-modified');
      else setStatusState('Ready');
      scheduleColorDecorations();
      scheduleHtmlValidation(model);
      scheduleSvgValidation(model);
      updateUndoRedoState();
      syncWatermarkVisibility();
    }

    if (state.settings.autoSave && isDirty) {
      window.clearTimeout(state.autoSaveTimer);
      state.autoSaveTimer = window.setTimeout(() => saveFile(fileId, true), 900);
    }

    if (state.layout.previewOpen && state.settings.previewAutoRefresh) {
      window.clearTimeout(state.previewTimer);
      state.previewTimer = window.setTimeout(() => {
        if (state.previewMode === 'svg' && state.lastSvgFileId) {
          const svgNode = state.workspace.nodes[state.lastSvgFileId];
          if (svgNode) runSvgPreview(svgNode, false);
        } else {
          runHtmlPreview(false);
        }
      }, 480);
    }

    if (state.floatingPreview.open && !state.floatingPreview.minimized && state.settings.previewAutoRefresh) {
      scheduleFloatingPreviewRefresh();
    }
  });

  state.models.set(fileId, model);
  return model;
}

function disposeModel(fileId) {
  const model = state.models.get(fileId);
  if (model) {
    if (state.editor && state.editor.getModel() === model) {
      state.editor.setModel(null);
    }
    model.dispose();
    state.models.delete(fileId);
  }
  state.viewStates.delete(fileId);
  state.dirtyFiles.delete(fileId);
}

function recreateModelForRename(fileId) {
  const node = state.workspace.nodes[fileId];
  if (!node || node.type !== 'file') return;

  const currentContent = getLiveContent(fileId);
  const wasDirty = state.dirtyFiles.has(fileId);
  const wasActive = state.workspace.activeFileId === fileId;
  const savedViewState = wasActive && state.editor ? state.editor.saveViewState() : state.viewStates.get(fileId);

  disposeModel(fileId);
  const newModel = getOrCreateModel(fileId);
  if (newModel && currentContent !== newModel.getValue()) {
    state.suppressModelDirtyCheck = true;
    newModel.setValue(currentContent);
    state.suppressModelDirtyCheck = false;
  }
  if (wasDirty) state.dirtyFiles.add(fileId);

  if (wasActive && state.editor && newModel) {
    state.editor.setModel(newModel);
    if (savedViewState) state.editor.restoreViewState(savedViewState);
    updateStatusBar();
    renderSymbolsToolbar();
  }
}

function initMonacoEditor() {
  configureMonacoServices();

  // Register clickable completion commands & HTML quick-fix code-action provider ONCE
  if (!state._nxtCommandsRegistered) {
    state._nxtCommandsRegistered = true;
    monaco.editor.registerCommand('nxt.linkJsFile', () => triggerSmartAssetLink('js'));
    monaco.editor.registerCommand('nxt.linkCssFile', () => triggerSmartAssetLink('css'));
    monaco.languages.registerCodeActionProvider('html', {
      provideCodeActions(model, range, context) {
        const actions = [];
        for (const marker of context.markers || []) {
          const key = `${marker.startLineNumber}:${marker.startColumn}:${marker.message}`;
          const detail = state.diagnosticDetailsByKey.get(key);
          if (detail && detail.fix) {
            actions.push({
              title: detail.fix.label,
              kind: 'quickfix',
              diagnostics: [marker],
              edit: {
                edits: [
                  {
                    resource: model.uri,
                    textEdit: {
                      range: new monaco.Range(
                        detail.fix.range.startLineNumber,
                        detail.fix.range.startColumn,
                        detail.fix.range.endLineNumber,
                        detail.fix.range.endColumn
                      ),
                      text: detail.fix.text,
                    },
                  },
                ],
              },
              isPreferred: true,
            });
          }
        }
        return { actions, dispose: () => {} };
      },
    });
  }

  state.editor = monaco.editor.create(dom.monacoContainer, {
    ...getMonacoEditorOptions(),
    model: null,
  });
  state.gutterDecorations = state.editor.createDecorationsCollection([]);

  // Add reliable Cut, Copy, Paste, Select All to the editor context menu (desktop & hybrid devices)
  state.editor.addAction({
    id: 'nxt.ctx.cut',
    label: 'Cut',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 1,
    run: () => handleClipboardAction('cut'),
  });
  state.editor.addAction({
    id: 'nxt.ctx.copy',
    label: 'Copy',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 2,
    run: () => handleClipboardAction('copy'),
  });
  state.editor.addAction({
    id: 'nxt.ctx.paste',
    label: 'Paste',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 3,
    run: () => handleClipboardAction('paste'),
  });
  state.editor.addAction({
    id: 'nxt.ctx.selectAll',
    label: 'Select All',
    contextMenuGroupId: '9_cutcopypaste',
    contextMenuOrder: 4,
    run: () => handleClipboardAction('selectAll'),
  });


  state.editor.onDidChangeCursorPosition(() => updateStatusBar());
  state.editor.onDidChangeCursorSelection((e) => {
    if (e && e.selection) state.lastEditorSelection = e.selection;
    updateStatusBar();
    updateMultiCursorDecorations();
    renderMultiCursorToolbar();
    scheduleSelectionToolbarUpdate();
  });
  state.editor.onDidScrollChange(() => {
    closeLineActionMenu();
    scheduleSelectionToolbarUpdate();
  });

  // Color picker swatch click + Multi-Cursor tap-anywhere & gutter-tap placement
  let mcTapOrigin = null;
  let lastTouchMcTime = 0;
  state.editor.onMouseDown((e) => {
    const rawTargetEl = e.event && e.event.target;
    const targetEl = rawTargetEl && rawTargetEl.closest
      ? rawTargetEl.closest('.nxt-color-token, .nxt-color-swatch')
      : rawTargetEl;
    if (targetEl && targetEl.classList && (targetEl.classList.contains('nxt-color-token') || targetEl.classList.contains('nxt-color-swatch'))) {
      const match = findColorMatchAtPosition(e.target && e.target.position);
      if (match) {
        e.event.preventDefault();
        e.event.stopPropagation();
        openColorPicker({
          anchorX: e.event.posx,
          anchorY: e.event.posy + 18,
          match,
        });
      }
      return;
    }

    if (state.lineMenu.open) closeLineActionMenu();

    // Clicking a diagnostic glyph icon in the line-number gutter opens its explanation card in Problems!
    if (
      e.target &&
      e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
      e.target.position
    ) {
      const clickedLine = e.target.position.lineNumber;
      const marker = (state.lastDiagnostics || []).find((m) => m.startLineNumber === clickedLine);
      if (marker) {
        e.event.preventDefault();
        e.event.stopPropagation();
        state.expandedDiagnosticId = `${marker.startLineNumber}:${marker.startColumn}:${marker.message}`;
        openBottomPanel('problems');
        state.editor.revealPositionInCenter({ lineNumber: marker.startLineNumber, column: marker.startColumn });
        state.editor.setPosition({ lineNumber: marker.startLineNumber, column: marker.startColumn });
        return;
      }
    }

    if (
      state.multiCursorMode &&
      !state.selHandleDrag &&
      e.target &&
      e.target.position
    ) {
      const isGutter =
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        e.target.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS;
      if (isGutter) {
        e.event.preventDefault();
        e.event.stopPropagation();
        toggleGutterLineCursor(e.target.position.lineNumber);
        return;
      }
      const isContent =
        e.target.type === monaco.editor.MouseTargetType.CONTENT_TEXT ||
        e.target.type === monaco.editor.MouseTargetType.CONTENT_EMPTY;
      if (isContent && (!e.event.browserEvent || e.event.browserEvent.button === 0)) {
        mcTapOrigin = {
          x: e.event.posx,
          y: e.event.posy,
          position: e.target.position,
        };
      }
    }
  });

  state.editor.onMouseUp((e) => {
    if (!mcTapOrigin || !state.multiCursorMode || state.selHandleDrag) {
      mcTapOrigin = null;
      return;
    }
    if (Date.now() - lastTouchMcTime < 450) {
      mcTapOrigin = null;
      return;
    }
    const dx = (e.event ? e.event.posx : 0) - mcTapOrigin.x;
    const dy = (e.event ? e.event.posy : 0) - mcTapOrigin.y;
    const tapPos = mcTapOrigin.position;
    mcTapOrigin = null;
    if (Math.hypot(dx, dy) <= 8) {
      togglePositionCursor(tapPos);
    }
  });

  // Guard scroll gestures from accidentally opening the Android virtual keyboard
  const scrollFocusGuard = (ev) => {
    if (!isMobileOrTouch()) return;
    if (ev.target && ev.target.classList && ev.target.classList.contains('inputarea')) {
      if (
        !state.interaction.keyboardOpen &&
        (state.interaction.isScrolling || Date.now() < state.interaction.suppressFocusUntil)
      ) {
        ev.target.setAttribute('inputmode', 'none');
        ev.target.blur();
      }
    }
  };
  dom.monacoContainer.addEventListener('focus', scrollFocusGuard, true);

  // Swallow trailing release/synthetic click right after a successful 300ms long-press
  // so Android never immediately collapses the newly selected word!
  const swallowPostLongPress = (ev) => {
    if (Date.now() < state.interaction.suppressReleaseUntil) {
      ev.stopPropagation();
      if (ev.cancelable) ev.preventDefault();
    }
  };
  dom.monacoContainer.addEventListener('mouseup', swallowPostLongPress, true);
  dom.monacoContainer.addEventListener('click', swallowPostLongPress, true);

  // Track touch scroll vs intentional short tap vs fast 300ms long-press in ONE coordinated pipeline
  let lpStart = null;
  let touchMcStart = null;
  let scrollTouchStart = null;
  const clearLp = () => {
    if (state.longPressTimer) {
      window.clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
    }
    lpStart = null;
  };

  dom.monacoContainer.addEventListener('pointerdown', (ev) => {
    if (!state.multiCursorMode || ev.pointerType !== 'touch' || state.selHandleDrag) return;
    if (ev.target && ev.target.closest && (ev.target.closest('.selection-toolbar') || ev.target.closest('.sel-handle'))) return;
    touchMcStart = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, moved: false };
  }, { passive: true });
  dom.monacoContainer.addEventListener('pointermove', (ev) => {
    if (!touchMcStart || ev.pointerId !== touchMcStart.id) return;
    if (Math.hypot(ev.clientX - touchMcStart.x, ev.clientY - touchMcStart.y) > 10) {
      touchMcStart.moved = true;
    }
  }, { passive: true });
  dom.monacoContainer.addEventListener('pointerup', (ev) => {
    if (!touchMcStart || ev.pointerId !== touchMcStart.id) return;
    const start = touchMcStart;
    touchMcStart = null;
    if (Date.now() < state.interaction.suppressReleaseUntil) return;
    if (start.moved || !state.multiCursorMode || !state.editor || state.selHandleDrag || state.interaction.isLongPressActive) return;
    lastTouchMcTime = Date.now();
    const hit = state.editor.getTargetAtClientPoint(ev.clientX, ev.clientY);
    if (!hit || !hit.position) return;
    const isGutter =
      hit.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS ||
      hit.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
      hit.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS;
    if (isGutter) {
      toggleGutterLineCursor(hit.position.lineNumber);
    } else if (
      hit.type === monaco.editor.MouseTargetType.CONTENT_TEXT ||
      hit.type === monaco.editor.MouseTargetType.CONTENT_EMPTY
    ) {
      window.requestAnimationFrame(() => togglePositionCursor(hit.position));
    }
  }, { passive: true });
  dom.monacoContainer.addEventListener('pointercancel', () => { touchMcStart = null; }, { passive: true });

  dom.monacoContainer.addEventListener('touchstart', (ev) => {
    if (ev.touches.length !== 1 || state.selHandleDrag) { clearLp(); scrollTouchStart = null; return; }
    const t = ev.touches[0];
    scrollTouchStart = { x: t.clientX, y: t.clientY, moved: false };
    state.interaction.isLongPressActive = false;

    // Keep text input enabled for a real tap. Scroll detection below suppresses focus
    // only after the gesture has actually become a scroll.
    if (isMobileOrTouch() && !state.interaction.keyboardOpen) setEditorInputMode('text');

    lpStart = { x: t.clientX, y: t.clientY };
    clearTimeout(state.longPressTimer);
    state.longPressTimer = window.setTimeout(() => {
      if (!state.editor || !state.editor.getModel() || !lpStart || state.selHandleDrag || state.interaction.isScrolling) return;
      const hit = state.editor.getTargetAtClientPoint(lpStart.x, lpStart.y);
      if (!hit || !hit.position) return;

      // Cancel any pending tap/multi-cursor placement and swallow the trailing release event
      state.interaction.isLongPressActive = true;
      state.interaction.suppressReleaseUntil = Date.now() + 550;
      touchMcStart = null;
      mcTapOrigin = null;

      // Long-press on line-number gutter → select line & open compact line-selection menu
      const isGutterLine =
        hit.type === monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS ||
        hit.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN ||
        hit.type === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS;
      if (isGutterLine) {
        const model = state.editor.getModel();
        const ln = hit.position.lineNumber;
        state.editor.setSelection(new monaco.Selection(ln, 1, ln, model.getLineMaxColumn(ln)));
        openLineActionMenu(ln, lpStart.x, lpStart.y);
        scheduleSelectionToolbarUpdate();
        return;
      }

      const sel = state.editor.getSelection();
      if (sel && !sel.isEmpty()) return;
      const word = state.editor.getModel().getWordAtPosition(hit.position);
      if (word) {
        state.editor.setSelection(new monaco.Selection(
          hit.position.lineNumber,
          word.startColumn,
          hit.position.lineNumber,
          word.endColumn
        ));
      } else {
        state.editor.setSelection(new monaco.Selection(
          hit.position.lineNumber,
          hit.position.column,
          hit.position.lineNumber,
          hit.position.column
        ));
      }
      scheduleSelectionToolbarUpdate();
    }, 300); // Fast 300ms long-press (confirmed user preference)
  }, { passive: true });

  dom.monacoContainer.addEventListener('touchmove', (ev) => {
    if (!ev.touches.length) { clearLp(); return; }
    const t = ev.touches[0];
    if (scrollTouchStart && Math.hypot(t.clientX - scrollTouchStart.x, t.clientY - scrollTouchStart.y) > 10) {
      scrollTouchStart.moved = true;
      state.interaction.isScrolling = true;
      if (!state.interaction.keyboardOpen) {
        state.interaction.suppressFocusUntil = Date.now() + 450;
        setEditorInputMode('none');
        const input = getEditorInputArea();
        if (input && document.activeElement === input) input.blur();
      }
      clearTimeout(state.longPressTimer);
      state.longPressTimer = null;
      if (state.interaction.scrollClearTimer) window.clearTimeout(state.interaction.scrollClearTimer);
      state.interaction.scrollClearTimer = window.setTimeout(() => {
        state.interaction.isScrolling = false;
      }, 280);
    }
    if (lpStart && Math.hypot(t.clientX - lpStart.x, t.clientY - lpStart.y) > 10) {
      clearLp();
    }
  }, { passive: true });

  dom.monacoContainer.addEventListener('touchend', () => {
    const wasScroll = Boolean(scrollTouchStart && scrollTouchStart.moved);
    const wasLp = state.interaction.isLongPressActive;
    clearLp();
    scrollTouchStart = null;

    if (wasScroll) {
      // Scrolling ended: block accidental focus/keyboard popup while keyboard was closed
      if (!state.interaction.keyboardOpen) {
        state.interaction.suppressFocusUntil = Date.now() + 450;
        setEditorInputMode('none');
      }
      return;
    }

    if (wasLp) {
      // Long-press just selected a word: NEVER clear selection or run delayed tap focus!
      state.interaction.isLongPressActive = false;
      return;
    }

    // Intentional short tap inside editor: allow keyboard input cleanly
    if (isMobileOrTouch() && !state.multiCursorMode && !state.selHandleDrag) {
      state.interaction.suppressFocusUntil = 0;
      setEditorInputMode('text');
      if (state.editor && document.activeElement !== getEditorInputArea()) {
        state.editor.focus();
      }
    }
  }, { passive: true });

  // Android: focus Monaco's real hidden textarea during the trusted tap event.
  // Calling focus later from touchend/requestAnimationFrame can be ignored by mobile browsers.
  dom.monacoContainer.addEventListener('pointerdown', (ev) => {
    if (!isMobileOrTouch() || state.multiCursorMode || state.selHandleDrag) return;
    if (ev.target && ev.target.closest && (ev.target.closest('.selection-toolbar') || ev.target.closest('.sel-handle'))) return;
    state.interaction.suppressFocusUntil = 0;
    const input = getEditorInputArea();
    if (input) {
      input.setAttribute('inputmode', 'text');
      try { input.focus({ preventScroll: true }); } catch { input.focus(); }
    } else if (state.editor) {
      state.editor.focus();
    }
  }, { capture: true, passive: true });

  // Also ensure pointer taps after exiting preview/sidebars always restore text inputmode
  dom.monacoContainer.addEventListener('pointerdown', (ev) => {
    if (ev.target && ev.target.closest && (ev.target.closest('.selection-toolbar') || ev.target.closest('.sel-handle'))) return;
    if (!state.multiCursorMode && !state.selHandleDrag) {
      state.interaction.suppressFocusUntil = 0;
      setEditorInputMode('text');
    }
  }, { passive: true });

  dom.monacoContainer.addEventListener('touchcancel', () => {
    clearLp();
    scrollTouchStart = null;
    state.interaction.isLongPressActive = false;
  }, { passive: true });

  monaco.editor.onDidChangeMarkers(() => refreshDiagnostics());

  // Commands: Save / Save All / Undo / Redo / Go to Line / Comment / Quick Open / Command Palette / Outline / Multi-Cursor
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, saveActiveFile);
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyS, saveAllFiles);
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => { triggerEditorAction('redo'); updateUndoRedoState(); });
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyZ, () => { triggerEditorAction('redo'); updateUndoRedoState(); });
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyG, openGoToLineModal);
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyF, () => triggerEditorAction('actions.find'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyH, () => triggerEditorAction('editor.action.startFindReplaceAction'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyN, () => openCreateNodeModal('file'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyO, triggerImportFiles);
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyK, () => triggerEditorAction('editor.action.deleteLines'));
  state.editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.KeyF, () => runSmartFormat('document'));
  state.editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.UpArrow, () => triggerEditorAction('editor.action.moveLinesUpAction'));
  state.editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.DownArrow, () => triggerEditorAction('editor.action.moveLinesDownAction'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Slash, toggleCommentForActiveFile);
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => openPalette('files'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyP, () => openPalette('commands'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyO, () => openPalette('outline'));
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyD, () => {
    triggerEditorAction('editor.action.addSelectionToNextFindMatch');
    updateMultiCursorDecorations();
    renderMultiCursorToolbar();
  });
  state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Shift | monaco.KeyCode.KeyL, () => {
    triggerEditorAction('editor.action.selectHighlights');
    updateMultiCursorDecorations();
    renderMultiCursorToolbar();
  });
  state.editor.addCommand(monaco.KeyMod.Shift | monaco.KeyMod.Alt | monaco.KeyCode.DownArrow, () => {
    triggerEditorAction('editor.action.copyLinesDownAction');
    updateUndoRedoState();
  });
  state.editor.addCommand(monaco.KeyCode.F2, () => triggerEditorAction('editor.action.rename'));

  // Emmet expansion on Tab & Enter
  const suggestVisible = () => Boolean(dom.monacoContainer.querySelector('.suggest-widget.visible'));

  state.editor.addCommand(
    monaco.KeyCode.Tab,
    () => {
      if (tryExpandEmmetAtCursor('tab')) return;
      state.editor.trigger('keyboard', 'tab', null);
    },
    '!suggestWidgetVisible && !inSnippetMode'
  );

  // Keep normal HTML typing & Enter newlines natural; expand Emmet on Tab or explicit suggestion acceptance
  state.editor.onKeyDown((e) => {
    if (e.keyCode === monaco.KeyCode.Enter && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Never hijack Enter while Monaco's autocomplete popup is open or on plain HTML words/tags
      if (suggestVisible()) return;
      const model = state.editor.getModel();
      if (model && model.getLanguageId() === 'html') {
        const pos = state.editor.getPosition();
        const before = pos ? model.getLineContent(pos.lineNumber).slice(0, pos.column - 1) : '';
        const em = extractEmmetTokenBeforeCursor(before);
        // Expand the HTML5 boilerplate trigger as well as explicit Emmet
        // abbreviations. Keep plain tag names and normal Enter untouched.
        const isBangBoilerplate = Boolean(em && em.token === '!');
        const isExplicitCompound = Boolean(em && /[.#>*+()\[\{]/.test(em.token) && !/[<>"']/.test(em.token));
        if ((isBangBoilerplate || isExplicitCompound) && /^\s*$/.test(before.slice(0, em.startCol - 1)) && tryExpandEmmetAtCursor('enter')) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    }
  });

  // Pre-create models for all workspace files
  for (const file of getAllFiles()) {
    getOrCreateModel(file.id);
  }

  if (state.workspace.activeFileId && state.workspace.nodes[state.workspace.activeFileId]) {
    openFile(state.workspace.activeFileId, false);
  } else {
    showEmptyState();
  }
  updateUndoRedoState();
  scheduleColorDecorations();
}

function updateUndoRedoState() {
  const model = state.editor ? state.editor.getModel() : null;
  const canUndo = Boolean(model && typeof model.canUndo === 'function' && model.canUndo());
  const canRedo = Boolean(model && typeof model.canRedo === 'function' && model.canRedo());
  if (dom.btnUndoTab) dom.btnUndoTab.disabled = !canUndo;
  if (dom.btnRedoTab) dom.btnRedoTab.disabled = !canRedo;
}

function syncWatermarkVisibility() {
  const wmEl = document.getElementById('nxt-editor-watermark');
  if (!wmEl) return;
  const wmOpacity = Math.max(0, Math.min(0.28, Number(state.settings.watermarkOpacity ?? 0.11)));
  if (state.settings.watermarkEnabled === false || wmOpacity <= 0) {
    wmEl.hidden = true;
    return;
  }
  const activeId = state.workspace.activeFileId;
  const model = state.editor ? state.editor.getModel() : null;
  const isEmptyEditor = !activeId || !model || model.getValueLength() === 0 || model.getValue().trim().length === 0;
  wmEl.hidden = false;
  wmEl.setAttribute('data-wm-state', isEmptyEditor ? 'empty' : 'code');
  const effectiveOpacity = isEmptyEditor ? wmOpacity : Math.max(0.02, Math.round(wmOpacity * 0.32 * 1000) / 1000);
  wmEl.style.setProperty('--nxt-watermark-effective-opacity', String(effectiveOpacity));
}

function applyThemeAndAppearance() {
  const isHC = Boolean(state.settings.highContrast) || state.settings.theme === 'high-contrast';
  const isLight = !isHC && state.settings.theme === 'light';
  const root = document.documentElement;
  root.setAttribute('data-theme', isHC ? 'high-contrast' : isLight ? 'light' : 'dark');
  root.setAttribute('data-font-rendering', state.settings.fontRendering === 'crisp' ? 'crisp' : 'smooth');
  root.setAttribute('data-reduced-motion', state.settings.reducedMotion ? 'true' : 'false');
  root.setAttribute('data-animations', state.settings.animationsEnabled === false ? 'false' : 'true');
  root.setAttribute('data-density', state.settings.density === 'comfortable' ? 'comfortable' : 'compact');
  root.setAttribute('data-sidebar-pos', state.settings.sidebarPosition === 'right' ? 'right' : 'left');

  const bgMode = state.settings.editorBackground || 'default';
  if (isHC) {
    root.style.setProperty('--bg-editor', '#000000');
  } else if (bgMode === 'oled' && !isLight) {
    root.style.setProperty('--bg-editor', '#121212');
  } else if (bgMode === 'soft' && !isLight) {
    root.style.setProperty('--bg-editor', '#242426');
  } else if (bgMode === 'soft' && isLight) {
    root.style.setProperty('--bg-editor', '#f7f8fa');
  } else {
    root.style.removeProperty('--bg-editor');
  }

  const accent = typeof state.settings.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.settings.accentColor)
    ? state.settings.accentColor
    : '';
  if (accent) {
    const r = parseInt(accent.slice(1, 3), 16);
    const g = parseInt(accent.slice(3, 5), 16);
    const b = parseInt(accent.slice(5, 7), 16);
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-hover', `rgb(${Math.min(255, r + 28)}, ${Math.min(255, g + 28)}, ${Math.min(255, b + 28)})`);
    root.style.setProperty('--accent-press', `rgb(${Math.max(0, r - 22)}, ${Math.max(0, g - 22)}, ${Math.max(0, b - 22)})`);
    root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, 0.16)`);
    root.style.setProperty('--bg-active', `rgba(${r}, ${g}, ${b}, 0.14)`);
  }

  if (typeof state.settings.customEditorBg === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.settings.customEditorBg)) {
    root.style.setProperty('--bg-editor', state.settings.customEditorBg);
  }
  if (typeof state.settings.customSidebarBg === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.settings.customSidebarBg)) {
    root.style.setProperty('--bg-panel', state.settings.customSidebarBg);
    root.style.setProperty('--bg-bar', state.settings.customSidebarBg);
  }

  const wmOpacity = Math.max(0, Math.min(0.28, Number(state.settings.watermarkOpacity ?? 0.11)));
  root.style.setProperty('--nxt-watermark-opacity', String(wmOpacity));
  syncWatermarkVisibility();

  if (dom.appShell) {
    dom.appShell.classList.toggle('is-explorer-compact', Boolean(state.settings.explorerCompact));
  }
  if (state.editor) {
    monaco.editor.setTheme(isHC ? 'draftcode-hc' : isLight ? 'draftcode-light' : 'draftcode-dark');
  }
}

function syncZoomLabel() {
  const size = Math.min(28, Math.max(10, Math.round(Number(state.settings.fontSize) || 14)));
  if (dom.statusZoomReset) {
    dom.statusZoomReset.textContent = `${size}px`;
    dom.statusZoomReset.title = `Reset Zoom (14px) — current ${size}px`;
  }
}

function setEditorZoom(nextSize) {
  const clamped = Math.min(28, Math.max(10, Math.round(Number(nextSize) || 14)));
  if (state.settings.fontSize === clamped) {
    syncZoomLabel();
    return;
  }
  state.settings.fontSize = clamped;
  if (dom.settingFontSize) dom.settingFontSize.value = String(clamped);
  persistSettings();
  applySettingsToMonaco();
  if (state.editor) state.editor.layout();
}

function applySettingsToMonaco() {
  applyThemeAndAppearance();
  syncZoomLabel();
  if (!state.editor) return;
  state.editor.updateOptions(getMonacoEditorOptions());
  for (const model of state.models.values()) {
    model.updateOptions({
      tabSize: Number(state.settings.tabSize),
      insertSpaces: Boolean(state.settings.insertSpaces),
    });
  }
  updateStatusBar();
  renderSymbolsToolbar();
  scheduleColorDecorations();
}

/* ---------- Real Stack-Based HTML Validator & Problems Panel ---------- */

function validateHtmlSource(source) {
  const issues = [];
  const stack = [];
  const seenIds = new Map();
  const lines = source.split('\n');
  const lineOffsets = [0];
  for (let i = 0; i < lines.length; i += 1) {
    lineOffsets.push(lineOffsets[i] + lines[i].length + 1);
  }
  const offsetToLineCol = (offset) => {
    let low = 0;
    let high = lineOffsets.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineOffsets[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return { line: low + 1, col: offset - lineOffsets[low] + 1 };
  };

  // Match HTML comments, doctype, script/style raw blocks, and tags while skipping quoted '>'
  const tokenRegex = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?([a-zA-Z][a-zA-Z0-9-]*)(?:"[^"]*"|'[^']*'|[^>"'])*\/?>/gi;
  let match;
  while ((match = tokenRegex.exec(source)) !== null) {
    const raw = match[0];
    if (raw.startsWith('<!--') || /^<!DOCTYPE/i.test(raw)) continue;
    if (/^<(script|style)\b/i.test(raw) && /<\/(script|style)\s*>$/i.test(raw)) continue;

    const tagName = (match[2] || '').toLowerCase();
    if (!tagName) continue;
    const isClose = raw.startsWith('</');
    const isSelfClose = /\/>\s*$/.test(raw) || HTML_VOID_ELEMENTS.has(tagName);
    const startPos = offsetToLineCol(match.index);
    const endPos = offsetToLineCol(match.index + raw.length);

    if (!isClose) {
      // Duplicate ID check
      const idMatch = raw.match(/\bid\s*=\s*(["'])([^"']+)\1/i);
      if (idMatch) {
        const idVal = idMatch[2];
        if (seenIds.has(idVal)) {
          issues.push({
            severity: 'warning',
            code: 'duplicate-id',
            message: `Duplicate id "${idVal}" (already used on line ${seenIds.get(idVal)})`,
            startLineNumber: startPos.line,
            startColumn: startPos.col,
            endLineNumber: endPos.line,
            endColumn: endPos.col,
            what: `The HTML id attribute "${idVal}" appears more than once in this document.`,
            why: 'IDs must be unique so CSS #selectors, document.getElementById(), and accessibility labels target the right element.',
            solution: `Rename one of the "${idVal}" attributes to a unique ID or switch shared styling to a class.`,
            fix: null,
          });
        } else {
          seenIds.set(idVal, startPos.line);
        }
      }

      // Empty critical href / src warning
      const emptyAttr = raw.match(/\b(href|src)\s*=\s*(["'])\s*\2/i);
      if (emptyAttr) {
        issues.push({
          severity: 'warning',
          code: 'empty-attr',
          message: `Empty "${emptyAttr[1]}" attribute on <${tagName}>`,
          startLineNumber: startPos.line,
          startColumn: startPos.col,
          endLineNumber: endPos.line,
          endColumn: endPos.col,
          what: `The <${tagName}> element has an empty ${emptyAttr[1]}="" value.`,
          why: 'Empty src or href attributes can cause unnecessary reloads or broken links.',
          solution: `Add a valid URL or file path inside ${emptyAttr[1]}="...".`,
          fix: null,
        });
      }

      if (!isSelfClose) {
        // Common bug like <h1>Hello<h1> or <p>text<p>: auto-close same-level heading/p before reopening
        if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'button', 'li'].includes(tagName) && stack.length > 0 && stack[stack.length - 1].tag === tagName) {
          const prev = stack.pop();
          issues.push({
            severity: 'error',
            code: 'unclosed-tag',
            message: `Missing closing tag </${tagName}> before line ${startPos.line}`,
            startLineNumber: prev.line,
            startColumn: prev.col,
            endLineNumber: endPos.line,
            endColumn: endPos.col,
            what: `Opening <${tagName}> on line ${prev.line} was followed by another <${tagName}> without closing the first one.`,
            why: `Forgetting the slash in </${tagName}> creates unclosed or nested elements and breaks layout and styling.`,
            solution: `Replace the second <${tagName}> with </${tagName}> or close the first element before starting a new one.`,
            fix: {
              label: `Replace with </${tagName}>`,
              range: {
                startLineNumber: startPos.line,
                startColumn: startPos.col,
                endLineNumber: endPos.line,
                endColumn: endPos.col,
              },
              text: `</${tagName}>`,
            },
          });
          // Do not push the likely-typo second tag as a brand new unclosed element
          continue;
        }
        stack.push({ tag: tagName, line: startPos.line, col: startPos.col, endLine: endPos.line, endCol: endPos.col, offset: match.index + raw.length });
      }
    } else {
      // Closing tag
      if (stack.length === 0) {
        issues.push({
          severity: 'error',
          code: 'stray-close',
          message: `Unexpected closing tag </${tagName}>`,
          startLineNumber: startPos.line,
          startColumn: startPos.col,
          endLineNumber: endPos.line,
          endColumn: endPos.col,
          what: `Found </${tagName}> with no matching opening <${tagName}> tag.`,
          why: 'A stray closing tag usually comes from deleting an opening tag or pasting partial markup.',
          solution: `Remove the extra </${tagName}> tag or add its matching opening <${tagName}>.`,
          fix: {
            label: `Remove </${tagName}>`,
            range: {
              startLineNumber: startPos.line,
              startColumn: startPos.col,
              endLineNumber: endPos.line,
              endColumn: endPos.col,
            },
            text: '',
          },
        });
      } else {
        const top = stack[stack.length - 1];
        if (top.tag === tagName) {
          stack.pop();
        } else {
          // Check if matching tag exists deeper on the stack
          const matchIdx = stack.map((s) => s.tag).lastIndexOf(tagName);
          if (matchIdx !== -1) {
            while (stack.length - 1 > matchIdx) {
              const unclosed = stack.pop();
              issues.push({
                severity: 'error',
                code: 'mismatched-tag',
                message: `Missing closing tag </${unclosed.tag}> (closed </${tagName}> instead)`,
                startLineNumber: unclosed.line,
                startColumn: unclosed.col,
                endLineNumber: unclosed.endLine,
                endColumn: unclosed.endCol,
                what: `<${unclosed.tag}> opened on line ${unclosed.line} was never closed before </${tagName}> on line ${startPos.line}.`,
                why: 'Overlapping or mismatched tags corrupt the DOM tree and cause unexpected CSS inheritance.',
                solution: `Insert </${unclosed.tag}> before </${tagName}>.`,
                fix: {
                  label: `Insert </${unclosed.tag}>`,
                  range: {
                    startLineNumber: startPos.line,
                    startColumn: startPos.col,
                    endLineNumber: startPos.line,
                    endColumn: startPos.col,
                  },
                  text: `</${unclosed.tag}>`,
                },
              });
            }
            stack.pop();
          } else {
            issues.push({
              severity: 'error',
              code: 'stray-close',
              message: `Unexpected closing tag </${tagName}> (expected </${top.tag}>)`,
              startLineNumber: startPos.line,
              startColumn: startPos.col,
              endLineNumber: endPos.line,
              endColumn: endPos.col,
              what: `Found </${tagName}> while <${top.tag}> (opened on line ${top.line}) is still open.`,
              why: 'This tag may be misspelled or placed in the wrong order.',
              solution: `Remove </${tagName}> or change it to </${top.tag}>.`,
              fix: {
                label: `Replace with </${top.tag}>`,
                range: {
                  startLineNumber: startPos.line,
                  startColumn: startPos.col,
                  endLineNumber: endPos.line,
                  endColumn: endPos.col,
                },
                text: `</${top.tag}>`,
              },
            });
          }
        }
      }
    }
  }

  // Remaining unclosed tags at EOF
  const lastLineNum = lines.length;
  const lastLineCol = lines[lines.length - 1].length + 1;
  while (stack.length > 0) {
    const unclosed = stack.pop();
    issues.push({
      severity: 'error',
      code: 'unclosed-eof',
      message: `Missing closing tag </${unclosed.tag}>`,
      startLineNumber: unclosed.line,
      startColumn: unclosed.col,
      endLineNumber: unclosed.endLine,
      endColumn: unclosed.endCol,
      what: `Opening <${unclosed.tag}> on line ${unclosed.line} has no matching </${unclosed.tag}> closing tag.`,
      why: 'Every non-void HTML element should be closed so the browser structures the document predictably.',
      solution: `Add </${unclosed.tag}> where this element ends.`,
      fix: {
        label: `Append </${unclosed.tag}>`,
        range: {
          startLineNumber: lastLineNum,
          startColumn: lastLineCol,
          endLineNumber: lastLineNum,
          endColumn: lastLineCol,
        },
        text: `</${unclosed.tag}>`,
      },
    });
  }

  // Detect raw CSS rule blocks written directly in HTML outside <style> / <script> / comments
  const rawCssIssues = detectCssOutsideStyleBlocks(source, offsetToLineCol);
  for (const cssIss of rawCssIssues) issues.push(cssIss);

  return issues;
}

function detectCssOutsideStyleBlocks(source, offsetToLineCol) {
  const issues = [];
  // Mask out comments, doctype, <style>, <script>, and HTML tags with \0 while preserving length & newlines
  const masked = source.replace(
    /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>|<\/?[a-zA-Z][a-zA-Z0-9-]*(?:"[^"]*"|'[^']*'|[^>"'])*\/?>/gi,
    (seg) => seg.replace(/[^\n]/g, '\0')
  );

  // Match CSS selector { property: value; } blocks without crossing newlines (except comma-separated selector lists) or masked tags
  const cssBlockRegex = /(?:^|[\n\0])[ \t]*((?:@[a-z-]+|[.#*:]?[a-zA-Z][a-zA-Z0-9_\-.*#: \t,>+~[\]="'()]*(?:,[ \t]*\r?\n[ \t]*[.#*:a-zA-Z][a-zA-Z0-9_\-.*#: \t,>+~[\]="'()]*)*)\{[^{}\0]*:[^{};\0]+[^{}\0]*\})/g;
  const cssPropHint = /\b(color|background|margin|padding|display|font|border|width|height|flex|grid|position|text-align|gap|opacity|z-index|box-shadow|border-radius|align-items|justify-content|overflow|cursor|transition|transform)\s*:/i;

  let m;
  while ((m = cssBlockRegex.exec(masked)) !== null) {
    const prefixChar = m[0][0];
    const afterBoundary = (prefixChar === '\n' || prefixChar === '\0') ? m.index + 1 : m.index;
    const rawFromBoundary = masked.slice(afterBoundary, m.index + m[0].length);
    const trimmedLead = rawFromBoundary.search(/[^ \t]/);
    const exactStart = trimmedLead >= 0 ? afterBoundary + trimmedLead : afterBoundary;
    const rawBlock = source.slice(exactStart, m.index + m[0].length);
    if (!cssPropHint.test(rawBlock)) continue;
    // Skip accidental JS/template expressions like {{ value }}
    if (rawBlock.includes('{{') || rawBlock.includes('}}')) continue;

    const exactEnd = m.index + m[0].length;
    const startPos = offsetToLineCol(exactStart);
    const endPos = offsetToLineCol(exactEnd);
    const indentMatch = (source.slice(source.lastIndexOf('\n', exactStart - 1) + 1, exactStart).match(/^[ \t]*/) || [''])[0];

    issues.push({
      severity: 'error',
      code: 'css-outside-style',
      message: 'CSS rule appears outside a <style> tag in HTML',
      startLineNumber: startPos.line,
      startColumn: startPos.col,
      endLineNumber: endPos.line,
      endColumn: endPos.col,
      what: 'Raw CSS syntax was found directly inside the HTML document outside any <style>...</style> element.',
      why: 'Browsers render text outside <style> tags as ordinary webpage content instead of applying CSS styles.',
      solution: 'Wrap this CSS block inside <style>...</style> tags (or move it into a linked .css file).',
      fix: {
        label: 'Wrap in <style>...</style>',
        range: {
          startLineNumber: startPos.line,
          startColumn: startPos.col,
          endLineNumber: endPos.line,
          endColumn: endPos.col,
        },
        text: `<style>\n${indentMatch}${rawBlock.trim()}\n${indentMatch}</style>`,
      },
    });
  }
  return issues;
}

function validateSvgSource(source) {
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(source, 'image/svg+xml');
    const parseErr = doc.querySelector('parsererror');
    if (parseErr) {
      const text = (parseErr.textContent || 'Invalid XML syntax in SVG file.').replace(/\s+/g, ' ').trim();
      const lineMatch = text.match(/line\s+(\d+)/i);
      const colMatch = text.match(/column\s+(\d+)/i);
      const line = lineMatch ? Math.max(1, parseInt(lineMatch[1], 10)) : 1;
      const col = colMatch ? Math.max(1, parseInt(colMatch[1], 10)) : 1;
      return [{
        severity: 'error',
        code: 'svg-xml-error',
        message: text.slice(0, 180),
        startLineNumber: line,
        startColumn: col,
        endLineNumber: line,
        endColumn: col + 1,
        what: 'The SVG file contains invalid XML syntax and cannot render properly.',
        why: 'SVG uses strict XML parsing; every tag must be properly closed and every attribute value quoted.',
        solution: 'Inspect the reported line and fix unclosed tags, stray characters, or malformed attributes.',
        fix: null,
      }];
    }
    const root = doc.documentElement;
    if (!root || root.nodeName.toLowerCase() !== 'svg') {
      return [{
        severity: 'error',
        code: 'svg-root-missing',
        message: 'Root element must be <svg>.',
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: Math.min(20, (source.split('\n')[0] || '').length + 1),
        what: `Found <${root ? root.nodeName : 'unknown'}> instead of <svg> as the root element.`,
        why: 'Browsers require the root element of an SVG document to be <svg>.',
        solution: 'Wrap your vector markup in an <svg xmlns="http://www.w3.org/2000/svg">...</svg> tag.',
        fix: null,
      }];
    }
    return [];
  } catch {
    return [];
  }
}

function scheduleSvgValidation(model) {
  if (!model || model.getLanguageId() !== 'xml') return;
  window.clearTimeout(state.svgValidateTimer);
  state.svgValidateTimer = window.setTimeout(() => {
    runSvgValidation(model);
  }, 260);
}

function runSvgValidation(model) {
  if (!model || model.isDisposed() || model.getLanguageId() !== 'xml') {
    if (model && !model.isDisposed()) monaco.editor.setModelMarkers(model, 'nxt-svg-validator', []);
    return;
  }
  const issues = validateSvgSource(model.getValue());
  const markers = issues.map((iss) => ({
    severity: monaco.MarkerSeverity.Error,
    message: iss.message,
    source: 'NXT SVG',
    code: iss.code,
    startLineNumber: iss.startLineNumber,
    startColumn: iss.startColumn,
    endLineNumber: iss.endLineNumber,
    endColumn: iss.endColumn,
  }));
  for (const iss of issues) {
    state.diagnosticDetailsByKey.set(`${iss.startLineNumber}:${iss.startColumn}:${iss.message}`, iss);
  }
  monaco.editor.setModelMarkers(model, 'nxt-svg-validator', markers);
}

function scheduleHtmlValidation(model) {
  if (!model || model.getLanguageId() !== 'html') return;
  window.clearTimeout(state.htmlValidateTimer);
  state.htmlValidateTimer = window.setTimeout(() => {
    runHtmlValidation(model);
  }, 260);
}

function runHtmlValidation(model) {
  if (!model || model.isDisposed() || model.getLanguageId() !== 'html') {
    if (model && !model.isDisposed()) monaco.editor.setModelMarkers(model, 'nxt-html-validator', []);
    return;
  }
  const issues = validateHtmlSource(model.getValue());
  const markers = issues.map((iss) => ({
    severity: iss.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    message: iss.message,
    source: 'NXT HTML',
    code: iss.code,
    startLineNumber: iss.startLineNumber,
    startColumn: iss.startColumn,
    endLineNumber: iss.endLineNumber,
    endColumn: iss.endColumn,
  }));

  state.diagnosticDetailsByKey.clear();
  for (const iss of issues) {
    const key = `${iss.startLineNumber}:${iss.startColumn}:${iss.message}`;
    state.diagnosticDetailsByKey.set(key, iss);
  }

  monaco.editor.setModelMarkers(model, 'nxt-html-validator', markers);
}

function explainDiagnostic(marker) {
  const key = `${marker.startLineNumber}:${marker.startColumn}:${marker.message}`;
  if (state.diagnosticDetailsByKey.has(key)) {
    return state.diagnosticDetailsByKey.get(key);
  }
  const msg = String(marker.message || '');
  const lang = state.editor && state.editor.getModel() ? state.editor.getModel().getLanguageId() : '';
  let what = msg;
  let why = `The ${lang ? lang.toUpperCase() : 'code'} analyzer flagged an issue at line ${marker.startLineNumber}, column ${marker.startColumn}.`;
  let solution = 'Inspect the highlighted range and adjust the syntax or value.';

  if (/expected|';'|'\}'|'\)'/i.test(msg)) {
    why = 'A required punctuation character, bracket, or semicolon appears to be missing or misplaced.';
    solution = 'Check the end of this line and the line directly above for missing brackets, quotes, or semicolons.';
  } else if (/unknown property/i.test(msg)) {
    why = 'This CSS property name is not recognized as a standard CSS property.';
    solution = 'Check the spelling of the property name (for example, background-color instead of bg-color).';
  } else if (/duplicate/i.test(msg)) {
    why = 'Defining the same property twice causes the later declaration to override the earlier one.';
    solution = 'Keep only the intended declaration and remove the duplicate line.';
  } else if (/json|comma|colon|end of file/i.test(msg)) {
    why = 'JSON requires double-quoted keys, valid values, and no trailing commas.';
    solution = 'Verify every key uses double quotes and check commas between entries.';
  } else if (/cannot find name|is not defined/i.test(msg)) {
    why = 'This variable or function name has not been declared in the current scope.';
    solution = 'Check the spelling or declare it with const/let/function before using it.';
  }

  return {
    severity: marker.severity === monaco.MarkerSeverity.Error ? 'error' : 'warning',
    message: msg,
    what,
    why,
    solution,
    fix: null,
  };
}

function applyDiagnosticFix(detail) {
  if (!detail || !detail.fix || !state.editor || !state.editor.getModel()) return;
  const r = detail.fix.range;
  state.editor.executeEdits('nxt-autofix', [
    {
      range: new monaco.Range(r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn),
      text: detail.fix.text,
      forceMoveMarkers: true,
    },
  ]);
  state.editor.pushUndoStop();
  state.editor.focus();
  updateUndoRedoState();
  scheduleHtmlValidation(state.editor.getModel());
  showToast(`Applied fix: ${detail.fix.label}`, 'success', 2000);
}

function openBottomPanel(tabName = 'console') {
  state.layout.previewOpen = false;
  state.layout.consoleOpen = true;
  state.layout.bottomTab = tabName;
  persistLayout();
  applyLayoutState();
  if (tabName === 'problems') renderProblemsPanel();
}

function renderProblemsPanel() {
  if (!dom.problemsList) return;
  const markers = state.lastDiagnostics || [];
  const activeNode = state.workspace.activeFileId ? state.workspace.nodes[state.workspace.activeFileId] : null;
  const fileName = activeNode ? activeNode.name : 'file';

  const errorCount = markers.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
  const warnCount = markers.filter((m) => m.severity === monaco.MarkerSeverity.Warning).length;

  if (dom.dcountAll) dom.dcountAll.textContent = String(markers.length);
  if (dom.dcountError) dom.dcountError.textContent = String(errorCount);
  if (dom.dcountWarn) dom.dcountWarn.textContent = String(warnCount);

  if (dom.problemsBadge) {
    const total = errorCount + warnCount;
    dom.problemsBadge.hidden = total === 0;
    dom.problemsBadge.textContent = String(total);
    dom.problemsBadge.classList.toggle('is-warn-only', errorCount === 0 && warnCount > 0);
  }

  const filtered = markers.filter((m) => {
    if (state.diagnosticsFilter === 'error') return m.severity === monaco.MarkerSeverity.Error;
    if (state.diagnosticsFilter === 'warning') return m.severity === monaco.MarkerSeverity.Warning;
    return true;
  });

  dom.problemsList.innerHTML = '';
  if (filtered.length === 0) {
    dom.problemsList.innerHTML = `<div class="problem-empty">${markers.length === 0 ? 'No problems detected in this file.' : 'No matching diagnostics for the selected filter.'}</div>`;
    return;
  }

  filtered.forEach((marker) => {
    const isErr = marker.severity === monaco.MarkerSeverity.Error;
    const id = `${marker.startLineNumber}:${marker.startColumn}:${marker.message}`;
    const isExpanded = state.expandedDiagnosticId === id;
    const detail = explainDiagnostic(marker);

    const wrap = document.createElement('div');
    wrap.className = `problem-item${isExpanded ? ' is-expanded' : ''}`;
    wrap.setAttribute('role', 'listitem');

    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'problem-row';
    row.innerHTML = `
      <span class="problem-row-main">
        <span class="problem-sev-icon ${isErr ? 'is-error' : 'is-warning'}" aria-hidden="true">${isErr ? '×' : '!'}</span>
        <span class="problem-msg">${escapeHtml(marker.message)}</span>
      </span>
      <span class="problem-loc tabular">${escapeHtml(fileName)} · ${marker.startLineNumber}:${marker.startColumn}</span>
    `;
    row.addEventListener('click', () => {
      state.expandedDiagnosticId = isExpanded ? null : id;
      renderProblemsPanel();
      if (state.editor) {
        state.editor.revealPositionInCenter({ lineNumber: marker.startLineNumber, column: marker.startColumn });
        state.editor.setPosition({ lineNumber: marker.startLineNumber, column: marker.startColumn });
      }
    });
    wrap.appendChild(row);

    if (isExpanded) {
      const card = document.createElement('div');
      card.className = `problem-detail-card ${isErr ? 'is-error' : 'is-warning'}`;
      card.innerHTML = `
        <div class="problem-detail-row"><strong>What's wrong:</strong> ${escapeHtml(detail.what)}</div>
        <div class="problem-detail-row"><strong>Why it happened:</strong> ${escapeHtml(detail.why)}</div>
        <div class="problem-detail-row"><strong>Suggested fix:</strong> ${escapeHtml(detail.solution)}</div>
        <div class="problem-detail-row"><strong>Location:</strong> ${escapeHtml(fileName)}, Line ${marker.startLineNumber}, Col ${marker.startColumn}</div>
      `;
      const actions = document.createElement('div');
      actions.className = 'problem-detail-actions';

      if (detail.fix) {
        const fixBtn = document.createElement('button');
        fixBtn.type = 'button';
        fixBtn.className = 'problem-action-btn is-primary';
        fixBtn.textContent = `Apply Fix (${detail.fix.label})`;
        fixBtn.addEventListener('click', () => applyDiagnosticFix(detail));
        actions.appendChild(fixBtn);
      }

      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'problem-action-btn';
      goBtn.textContent = 'Go to Line';
      goBtn.addEventListener('click', () => {
        if (!state.editor) return;
        state.editor.revealPositionInCenter({ lineNumber: marker.startLineNumber, column: marker.startColumn });
        state.editor.setPosition({ lineNumber: marker.startLineNumber, column: marker.startColumn });
        state.editor.focus();
      });
      actions.appendChild(goBtn);


      card.appendChild(actions);
      wrap.appendChild(card);
    }

    dom.problemsList.appendChild(wrap);
  });
}

function refreshDiagnostics() {
  const activeModel = state.editor ? state.editor.getModel() : null;
  const markers = activeModel ? monaco.editor.getModelMarkers({ resource: activeModel.uri }) : [];
  // Sort by severity then line number
  const sorted = markers.slice().sort((a, b) => b.severity - a.severity || a.startLineNumber - b.startLineNumber || a.startColumn - b.startColumn);
  state.lastDiagnostics = sorted;

  const errors = sorted.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
  const warnings = sorted.filter((m) => m.severity === monaco.MarkerSeverity.Warning).length;

  const errEl = dom.statusDiagnostics.querySelector('.diag-err');
  const warnEl = dom.statusDiagnostics.querySelector('.diag-warn');
  errEl.textContent = `${errors} ${errors === 1 ? 'error' : 'errors'}`;
  warnEl.textContent = `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`;
  errEl.classList.toggle('has-count', errors > 0);
  warnEl.classList.toggle('has-count', warnings > 0);

  // Sync real clickable red/yellow gutter icons beside the line numbers
  if (state.gutterDecorations) {
    const byLine = new Map();
    for (const m of sorted) {
      const ln = m.startLineNumber;
      const existing = byLine.get(ln);
      if (!existing || m.severity > existing.severity) {
        byLine.set(ln, m);
      }
    }
    const decorations = [];
    for (const [ln, m] of byLine.entries()) {
      const isErr = m.severity === monaco.MarkerSeverity.Error;
      decorations.push({
        range: new monaco.Range(ln, 1, ln, 1),
        options: {
          glyphMarginClassName: isErr ? 'nxt-gutter-error' : 'nxt-gutter-warning',
          glyphMarginHoverMessage: { value: `${isErr ? 'Error' : 'Warning'}: ${m.message}` },
        },
      });
    }
    state.gutterDecorations.set(decorations);
  }

  state.diagnosticsChecked = Boolean(activeModel);
  renderProblemsPanel();
  window.dispatchEvent(new CustomEvent('nxt:diagnostics-updated', { detail: { markers: sorted, errors, warnings, checked: Boolean(activeModel) } }));
}

function jumpToNextDiagnostic() {
  openBottomPanel('problems');
  if (state.editor && state.lastDiagnostics.length > 0) {
    state.currentDiagIndex = (state.currentDiagIndex + 1) % state.lastDiagnostics.length;
    const marker = state.lastDiagnostics[state.currentDiagIndex];
    state.expandedDiagnosticId = `${marker.startLineNumber}:${marker.startColumn}:${marker.message}`;
    renderProblemsPanel();
    state.editor.revealPositionInCenter({ lineNumber: marker.startLineNumber, column: marker.startColumn });
    state.editor.setPosition({ lineNumber: marker.startLineNumber, column: marker.startColumn });
  }
}

function openGoToLineModal() {
  if (!state.editor || !state.editor.getModel()) {
    showToast('Open a file first.', 'warning', 1800);
    return;
  }
  const maxLines = state.editor.getModel().getLineCount();
  const currentLine = state.editor.getPosition() ? state.editor.getPosition().lineNumber : 1;
  openModal({
    title: 'Go to Line',
    bodyHtml: `
      <div class="modal-field">
        <label class="modal-label" for="goto-line-input">Line number (1 – ${maxLines})</label>
        <input id="goto-line-input" class="modal-input tabular" type="number" min="1" max="${maxLines}" value="${currentLine}" />
      </div>
    `,
    confirmLabel: 'Go',
    onOpen: () => {
      const inp = document.getElementById('goto-line-input');
      inp.focus();
      inp.select();
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const btn = dom.modalFooter.querySelector('[data-modal-action="confirm"]');
          if (btn) btn.click();
        }
      });
    },
    onConfirm: () => {
      const inp = document.getElementById('goto-line-input');
      const ln = Math.max(1, Math.min(maxLines, parseInt(inp.value, 10) || 1));
      state.editor.revealLineInCenter(ln);
      state.editor.setPosition({ lineNumber: ln, column: 1 });
      state.editor.focus();
      return true;
    },
  });
}

/* --------------------------------------------------------------------------
   12. Tab & File Operations
   -------------------------------------------------------------------------- */

function showEmptyState() {
  dom.editorEmptyState.hidden = false;
  dom.selectionToolbar.hidden = true;
  if (state.editor) state.editor.setModel(null);
  updateTopbarFileInfo();
  updateStatusBar();
  refreshDiagnostics();
  renderSymbolsToolbar();
  syncWatermarkVisibility();
}

function openFile(fileId, focusEditor = true) {
  const node = state.workspace.nodes[fileId];
  if (!node || node.type !== 'file') return;

  if (state.workspace.activeFileId && state.editor && state.editor.getModel()) {
    state.viewStates.set(state.workspace.activeFileId, state.editor.saveViewState());
  }

  if (!state.workspace.openTabs.includes(fileId)) {
    state.workspace.openTabs.push(fileId);
  }

  state.workspace.activeFileId = fileId;
  state.selectedTreeId = fileId;
  dom.editorEmptyState.hidden = true;
  dom.selectionToolbar.hidden = true;
  closeColorPicker();

  const ext = getExtension(node.name);
  if (JS_LINK_EXTENSIONS.has(ext)) state.layout.lastOpenedJsId = fileId;
  if (CSS_LINK_EXTENSIONS.has(ext)) state.layout.lastOpenedCssId = fileId;

  // Track MRU recent files for Quick Open (Ctrl+P)
  const recents = (state.layout.recentFileIds || []).filter((id) => id !== fileId);
  recents.unshift(fileId);
  state.layout.recentFileIds = recents.slice(0, 12);
  persistLayout();

  // If raster image asset, show image preview card instead of raw base64 in Monaco
  const isRasterImg = RASTER_IMAGE_EXTENSIONS.has(ext);
  if (dom.imageAssetViewer && dom.monacoContainer) {
    dom.imageAssetViewer.hidden = !isRasterImg;
    dom.monacoContainer.hidden = isRasterImg;
    if (isRasterImg) {
      dom.imageAssetPreview.src = node.content || '';
      const approxKb = Math.round(((node.content || '').length * 0.75) / 1024);
      dom.imageAssetMeta.textContent = `${getRelativePathFromRoot(fileId)} · ${ext.toUpperCase()} · ~${approxKb} KB`;
    }
  }

  const model = isRasterImg ? null : getOrCreateModel(fileId);
  if (state.editor && model) {
    state.editor.setModel(model);
    const savedState = state.viewStates.get(fileId);
    if (savedState) state.editor.restoreViewState(savedState);
    state.lastEditorSelection = state.editor.getSelection();
    if (focusEditor) state.editor.focus();
  } else if (state.editor && isRasterImg) {
    state.editor.setModel(null);
  }

  let parentId = node.parentId;
  while (parentId && state.workspace.nodes[parentId]) {
    state.workspace.nodes[parentId].isExpanded = true;
    parentId = state.workspace.nodes[parentId].parentId;
  }

  state.multiCursorMode = false;
  state.expandedDiagnosticId = null;

  renderTabs();
  renderFileTree();
  renderSymbolsToolbar();
  updateTopbarFileInfo();
  updateStatusBar();
  if (model && model.getLanguageId() === 'html') {
    runHtmlValidation(model);
  } else if (model && model.getLanguageId() === 'xml') {
    runSvgValidation(model);
  }
  refreshDiagnostics();
  scheduleColorDecorations();
  updateUndoRedoState();
  persistWorkspace();

  setStatusState(state.dirtyFiles.has(fileId) ? 'Modified' : 'Ready', state.dirtyFiles.has(fileId) ? 'is-modified' : '');
  syncWatermarkVisibility();

  if (window.innerWidth <= 820) setMobileDrawerOpen(false);
}

function closeTab(fileId, event) {
  if (event) event.stopPropagation();

  const finishClose = () => {
    const idx = state.workspace.openTabs.indexOf(fileId);
    if (idx === -1) return;
    state.workspace.openTabs.splice(idx, 1);

    if (state.workspace.activeFileId === fileId) {
      const nextId = state.workspace.openTabs[idx] || state.workspace.openTabs[idx - 1] || null;
      state.workspace.activeFileId = nextId;
      if (nextId) openFile(nextId, true);
      else showEmptyState();
    }

    renderTabs();
    renderFileTree();
    persistWorkspace();
  };

  if (state.dirtyFiles.has(fileId)) {
    const file = state.workspace.nodes[fileId];
    openConfirmModal({
      title: 'Unsaved changes',
      message: `"${file ? file.name : 'This file'}" has unsaved changes. Save before closing?`,
      confirmLabel: 'Save & Close',
      secondaryLabel: 'Discard',
      onConfirm: () => {
        saveFile(fileId, true);
        finishClose();
      },
      onSecondary: () => {
        const node = state.workspace.nodes[fileId];
        const model = state.models.get(fileId);
        if (node && model) {
          state.suppressModelDirtyCheck = true;
          model.setValue(node.content || '');
          state.suppressModelDirtyCheck = false;
        }
        state.dirtyFiles.delete(fileId);
        finishClose();
      },
    });
    return;
  }
  finishClose();
}

async function saveFile(fileId, silent = false) {
  const node = state.workspace.nodes[fileId];
  if (!node || node.type !== 'file') return false;

  if (state.settings.formatOnSave && state.editor && fileId === state.workspace.activeFileId) {
    const formatAction = state.editor.getAction('editor.action.formatDocument');
    if (formatAction) {
      try { await formatAction.run(); } catch { /* ignore unsupported formatter */ }
    }
  }

  node.content = getLiveContent(fileId);
  node.updatedAt = Date.now();
  state.dirtyFiles.delete(fileId);
  persistWorkspace();

  renderTabs();
  renderFileTree();
  updateTopbarFileInfo();

  if (fileId === state.workspace.activeFileId) {
    setStatusState('Saved', 'is-saved');
    window.clearTimeout(state.saveFlashTimer);
    state.saveFlashTimer = window.setTimeout(() => {
      if (!state.dirtyFiles.has(state.workspace.activeFileId)) setStatusState('Ready');
    }, 1800);
  }
  if (!silent) showToast(`Saved ${node.name}`, 'success', 1800);
  return true;
}

function saveActiveFile() {
  if (!state.workspace.activeFileId) {
    showToast('No active file to save.', 'warning', 2000);
    return;
  }
  saveFile(state.workspace.activeFileId, false);
}

function saveAllFiles() {
  const dirtyIds = Array.from(state.dirtyFiles);
  if (dirtyIds.length === 0) {
    showToast('All files are already saved.', 'info', 1800);
    return;
  }
  for (const id of dirtyIds) {
    const node = state.workspace.nodes[id];
    if (node && node.type === 'file') {
      node.content = getLiveContent(id);
      node.updatedAt = Date.now();
    }
    state.dirtyFiles.delete(id);
  }
  persistWorkspace();
  renderTabs();
  renderFileTree();
  updateTopbarFileInfo();
  setStatusState('Saved all', 'is-saved');
  showToast(`Saved ${dirtyIds.length} ${dirtyIds.length === 1 ? 'file' : 'files'}.`, 'success', 2000);
}

function getDefaultTargetFolderId() {
  if (state.selectedTreeId && state.workspace.nodes[state.selectedTreeId]) {
    const node = state.workspace.nodes[state.selectedTreeId];
    return node.type === 'folder' ? node.id : node.parentId || state.workspace.rootId;
  }
  if (state.workspace.activeFileId && state.workspace.nodes[state.workspace.activeFileId]) {
    return state.workspace.nodes[state.workspace.activeFileId].parentId || state.workspace.rootId;
  }
  return state.workspace.rootId;
}

function openCreateNodeModal(type, parentIdOverride = null) {
  const defaultParent = parentIdOverride || getDefaultTargetFolderId();
  const folders = getAllFolders();
  const isFile = type === 'file';

  const bodyHtml = `
    <div class="modal-field">
      <label class="modal-label" for="create-node-name">${isFile ? 'File name' : 'Folder name'}</label>
      <input id="create-node-name" class="modal-input" type="text" placeholder="${isFile ? 'e.g. app.js, main.py, index.ts' : 'e.g. components, assets'}" autocomplete="off" spellcheck="false" />
    </div>
    <div class="modal-field">
      <label class="modal-label" for="create-node-parent">Location</label>
      <select id="create-node-parent" class="modal-select">
        ${folders.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === defaultParent ? 'selected' : ''}>${escapeHtml(getNodePath(f.id))}</option>`).join('')}
      </select>
    </div>
    ${isFile ? '<div style="font-size:11.5px;color:var(--text-muted);">Supported: .html, .css, .js, .ts, .json, .py, .java, .c, .cpp, .md, .txt</div>' : ''}
    <div id="create-node-error" class="modal-error" hidden></div>
  `;

  openModal({
    title: isFile ? 'Create New File' : 'Create New Folder',
    bodyHtml,
    confirmLabel: isFile ? 'Create File' : 'Create Folder',
    onOpen: () => {
      const input = document.getElementById('create-node-name');
      input.focus();
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const btn = dom.modalFooter.querySelector('[data-modal-action="confirm"]');
          if (btn) btn.click();
        }
      });
    },
    onConfirm: () => {
      const nameInput = document.getElementById('create-node-name');
      const parentSelect = document.getElementById('create-node-parent');
      const errorEl = document.getElementById('create-node-error');

      const name = nameInput.value.trim();
      const parentId = parentSelect.value;
      const err = validateSiblingName(parentId, name);
      if (err) {
        errorEl.textContent = err;
        errorEl.hidden = false;
        nameInput.focus();
        return false;
      }

      const id = generateId(type);
      const now = Date.now();
      if (isFile) {
        const ext = getExtension(name);
        state.workspace.nodes[id] = {
          id,
          name,
          type: 'file',
          parentId,
          content: getStarterContentForFile(name, ext),
          updatedAt: now,
        };
        if (state.workspace.nodes[parentId]) state.workspace.nodes[parentId].isExpanded = true;
        getOrCreateModel(id);
        persistWorkspace();
        openFile(id, true);
        showToast(`Created ${name}`, 'success', 2000);
      } else {
        state.workspace.nodes[id] = {
          id,
          name,
          type: 'folder',
          parentId,
          isExpanded: true,
          updatedAt: now,
        };
        if (state.workspace.nodes[parentId]) state.workspace.nodes[parentId].isExpanded = true;
        state.selectedTreeId = id;
        persistWorkspace();
        renderFileTree();
        showToast(`Created folder ${name}`, 'success', 2000);
      }
      return true;
    },
  });
}

function getStarterContentForFile(name, ext) {
  const base = name.replace(/\.[^.]+$/, '');
  switch (ext) {
    case 'html':
    case 'htm':
      return `<!DOCTYPE html>\n<html lang="en">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title>${base}</title>\n  </head>\n  <body>\n    <h1>${base}</h1>\n  </body>\n</html>\n`;
    case 'css': return `/* Styles for ${name} */\n\n`;
    case 'js':
    case 'mjs': return `// Script: ${name}\n\nconsole.log('Running ${name}');\n`;
    case 'ts': return `// TypeScript: ${name}\n\nexport {};\n`;
    case 'json': return `{\n  "name": "${base}"\n}\n`;
    case 'svg': return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" width="160" height="160">\n  <rect x="16" y="16" width="128" height="128" rx="24" fill="#3B82F6" />\n  <circle cx="80" cy="80" r="34" fill="#FFFFFF" />\n</svg>\n`;
    case 'py': return `# Python script: ${name}\n\ndef main():\n    print("Hello from ${name}")\n\nif __name__ == "__main__":\n    main()\n`;
    case 'java': return `public class ${base.replace(/[^a-zA-Z0-9_]/g, '') || 'Main'} {\n  public static void main(String[] args) {\n    System.out.println("Hello from ${name}");\n  }\n}\n`;
    case 'c':
    case 'h': return `#include <stdio.h>\n\nint main(void) {\n  printf("Hello from ${name}\\n");\n  return 0;\n}\n`;
    case 'cpp':
    case 'hpp': return `#include <iostream>\n\nint main() {\n  std::cout << "Hello from ${name}" << std::endl;\n  return 0;\n}\n`;
    case 'md': return `# ${base}\n\n`;
    default: return '';
  }
}

function startInlineRename(nodeId) {
  const node = state.workspace.nodes[nodeId];
  if (!node) return;
  state.renamingId = nodeId;
  renderFileTree();
  window.requestAnimationFrame(() => {
    const input = dom.fileTree.querySelector('.tree-inline-input');
    if (input) {
      input.focus();
      const dotIdx = node.type === 'file' ? node.name.lastIndexOf('.') : -1;
      if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
      else input.select();
    }
  });
}

function commitInlineRename(nodeId, newRawName) {
  state.renamingId = null;
  const node = state.workspace.nodes[nodeId];
  if (!node) {
    renderFileTree();
    return;
  }

  const trimmed = newRawName.trim();
  if (!trimmed || trimmed === node.name) {
    renderFileTree();
    return;
  }

  const err = node.parentId
    ? validateSiblingName(node.parentId, trimmed, nodeId)
    : INVALID_NAME_CHARS.test(trimmed)
      ? 'Name cannot contain \\ / : * ? " < > |'
      : null;

  if (err) {
    showToast(err, 'error');
    renderFileTree();
    return;
  }

  const oldName = node.name;
  node.name = trimmed;
  node.updatedAt = Date.now();

  if (node.type === 'file') {
    recreateModelForRename(nodeId);
  } else {
    for (const dId of getDescendantIds(nodeId)) {
      if (state.workspace.nodes[dId] && state.workspace.nodes[dId].type === 'file') {
        recreateModelForRename(dId);
      }
    }
  }

  persistWorkspace();
  renderFileTree();
  renderTabs();
  updateTopbarFileInfo();
  updateStatusBar();
  showToast(`Renamed "${oldName}" to "${trimmed}"`, 'success', 2000);
}

function requestDeleteNode(nodeId) {
  const node = state.workspace.nodes[nodeId];
  if (!node) return;
  if (nodeId === state.workspace.rootId) {
    showToast('The root project folder cannot be deleted. Use Reset Project in Settings instead.', 'warning', 3200);
    return;
  }

  const descendants = node.type === 'folder' ? getDescendantIds(nodeId) : [];
  const message =
    node.type === 'folder'
      ? `Delete folder "${node.name}"${descendants.length ? ` and its ${descendants.length} item${descendants.length === 1 ? '' : 's'}` : ''}? This cannot be undone.`
      : `Delete file "${node.name}"? This cannot be undone.`;

  const executeDelete = () => {
    for (const id of [nodeId, ...descendants]) {
      const target = state.workspace.nodes[id];
      if (!target) continue;
      if (target.type === 'file') {
        disposeModel(id);
        state.workspace.openTabs = state.workspace.openTabs.filter((t) => t !== id);
      }
      delete state.workspace.nodes[id];
    }

    if (!state.workspace.nodes[state.workspace.activeFileId]) {
      state.workspace.activeFileId = state.workspace.openTabs[0] || null;
      if (state.workspace.activeFileId) openFile(state.workspace.activeFileId, false);
      else showEmptyState();
    }

    if (state.selectedTreeId && !state.workspace.nodes[state.selectedTreeId]) {
      state.selectedTreeId = state.workspace.activeFileId || state.workspace.rootId;
    }

    persistWorkspace();
    renderFileTree();
    renderTabs();
    updateTopbarFileInfo();
    updateStatusBar();
    runSearch();
    showToast(`Deleted "${node.name}"`, 'success', 2000);
  };

  if (state.settings.confirmBeforeDelete === false) {
    executeDelete();
    return;
  }

  openConfirmModal({
    title: node.type === 'folder' ? 'Delete Folder' : 'Delete File',
    message,
    confirmLabel: 'Delete',
    danger: true,
    onConfirm: executeDelete,
  });
}

/* --------------------------------------------------------------------------
   13. Import, Export & ZIP Download
   -------------------------------------------------------------------------- */

function triggerImportFiles() {
  dom.fileImportInput.value = '';
  dom.fileImportInput.click();
}

async function handleImportedFileList(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const targetFolderId = getDefaultTargetFolderId();
  let importedCount = 0;
  let lastOpenedId = null;

  for (const file of files) {
    const ext = getExtension(file.name);
    const lowerName = file.name.toLowerCase();
    const isSpecialName = lowerName === 'dockerfile' || lowerName.startsWith('dockerfile.') || lowerName === '.env' || lowerName.startsWith('.env.');
    if (!isSpecialName && !SUPPORTED_EXTENSIONS.has(ext)) {
      showToast(`Skipped "${file.name}" (unsupported extension).`, 'warning', 3200);
      continue;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      showToast(`Skipped "${file.name}" (larger than 1.5 MB).`, 'warning', 3200);
      continue;
    }

    let content = '';
    const isRasterImg = RASTER_IMAGE_EXTENSIONS.has(ext);
    try {
      if (isRasterImg) {
        content = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
      } else {
        content = await file.text();
      }
    } catch {
      showToast(`Could not read "${file.name}".`, 'error');
      continue;
    }

    const existing = Object.values(state.workspace.nodes).find(
      (n) => n.parentId === targetFolderId && n.type === 'file' && n.name.toLowerCase() === file.name.toLowerCase()
    );

    if (existing) {
      existing.content = content;
      existing.updatedAt = Date.now();
      const model = state.models.get(existing.id);
      if (model) {
        state.suppressModelDirtyCheck = true;
        model.setValue(content);
        state.suppressModelDirtyCheck = false;
      }
      state.dirtyFiles.delete(existing.id);
      lastOpenedId = existing.id;
      importedCount += 1;
    } else {
      const id = generateId('file');
      state.workspace.nodes[id] = {
        id,
        name: file.name,
        type: 'file',
        parentId: targetFolderId,
        content,
        updatedAt: Date.now(),
      };
      getOrCreateModel(id);
      lastOpenedId = id;
      importedCount += 1;
    }
  }

  if (importedCount > 0) {
    if (state.workspace.nodes[targetFolderId]) state.workspace.nodes[targetFolderId].isExpanded = true;
    persistWorkspace();
    renderFileTree();
    renderTabs();
    if (lastOpenedId) openFile(lastOpenedId, true);
    showToast(`Imported ${importedCount} ${importedCount === 1 ? 'file' : 'files'}.`, 'success', 2400);
  }
}

function exportSingleFile(fileId) {
  const node = state.workspace.nodes[fileId];
  if (!node || node.type !== 'file') {
    showToast('Select a file to export.', 'warning', 2000);
    return;
  }
  const blob = new Blob([getLiveContent(fileId)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = node.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`Exported ${node.name}`, 'success', 2000);
}

async function downloadProjectZip() {
  try {
    const zip = new JSZip();
    const rootNode = state.workspace.nodes[state.workspace.rootId];
    const rootName = rootNode ? rootNode.name : 'My Project';
    const rootFolder = zip.folder(rootName);

    const addFolderContents = (parentId, zipFolder) => {
      for (const child of getChildren(parentId)) {
        if (child.type === 'folder') addFolderContents(child.id, zipFolder.folder(child.name));
        else zipFolder.file(child.name, getLiveContent(child.id));
      }
    };

    addFolderContents(state.workspace.rootId, rootFolder);

    const blob = await zip.generateAsync({ type: 'blob' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rootName.replace(/\s+/g, '-').toLowerCase()}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Downloaded ${rootName}.zip`, 'success', 2400);
  } catch {
    showToast('Failed to generate ZIP archive.', 'error');
  }
}

function resetWorkspace() {
  openConfirmModal({
    title: 'Reset Default Project',
    message: 'Replace the current workspace with the default My Project files? Export your work first if you want to keep changes.',
    confirmLabel: 'Reset Workspace',
    danger: true,
    onConfirm: () => {
      for (const id of Array.from(state.models.keys())) disposeModel(id);
      state.workspace = createDefaultWorkspace();
      state.dirtyFiles.clear();
      state.selectedTreeId = state.workspace.activeFileId;
      for (const file of getAllFiles()) getOrCreateModel(file.id);
      persistWorkspace();
      renderFileTree();
      renderTabs();
      openFile(state.workspace.activeFileId, true);
      clearEditorConsole();
      clearPreviewConsole();
      if (state.layout.previewOpen) runHtmlPreview(false);
      showToast('Workspace reset to default project.', 'success', 2400);
    },
  });
}

/* --------------------------------------------------------------------------
   14. Rendering File Tree, Tabs, Topbar & Status Bar
   -------------------------------------------------------------------------- */

function renderFileTree() {
  const fragment = document.createDocumentFragment();

  const appendBranch = (parentId, depth) => {
    const items = parentId === null ? [state.workspace.nodes[state.workspace.rootId]] : getChildren(parentId);
    for (const node of items) {
      if (!node) continue;
      const row = document.createElement('div');
      row.className = 'tree-row';
      if (node.type === 'folder') row.classList.add('is-folder');
      if (state.selectedTreeId === node.id || state.workspace.activeFileId === node.id) row.classList.add('is-selected');
      row.setAttribute('role', 'treeitem');
      row.setAttribute('data-node-id', node.id);
      row.style.paddingLeft = `${10 + depth * 14}px`;

      if (node.type === 'folder') {
        row.setAttribute('aria-expanded', String(Boolean(node.isExpanded)));
        const chevron = document.createElement('span');
        chevron.className = `tree-chevron ${node.isExpanded ? 'is-expanded' : ''}`;
        chevron.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>`;
        row.appendChild(chevron);

        const icon = document.createElement('span');
        icon.className = 'tree-icon';
        icon.innerHTML = getFolderIconSvg(node.isExpanded);
        row.appendChild(icon);
      } else {
        const spacer = document.createElement('span');
        spacer.className = 'tree-chevron-spacer';
        row.appendChild(spacer);

        const icon = document.createElement('span');
        icon.className = 'tree-icon';
        if (RASTER_IMAGE_EXTENSIONS.has(getExtension(node.name)) && /^data:image\//i.test(node.content || '')) {
          icon.innerHTML = `<img class="tree-img-thumb" src="${node.content}" alt="" aria-hidden="true" />`;
        } else {
          icon.innerHTML = getFileIconSvg(node.name);
        }
        row.appendChild(icon);
      }

      if (state.renamingId === node.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'tree-inline-input';
        input.value = node.name;
        let committed = false;
        const finish = (apply) => {
          if (committed) return;
          committed = true;
          if (apply) commitInlineRename(node.id, input.value);
          else {
            state.renamingId = null;
            renderFileTree();
          }
        };
        input.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') finish(true);
          else if (e.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
        input.addEventListener('click', (e) => e.stopPropagation());
        row.appendChild(input);
      } else {
        const label = document.createElement('span');
        label.className = 'tree-label';
        label.textContent = node.name;
        row.appendChild(label);

        if (node.type === 'file' && state.dirtyFiles.has(node.id)) {
          const dot = document.createElement('span');
          dot.className = 'tree-dirty-dot';
          dot.title = 'Unsaved changes';
          row.appendChild(dot);
        }

        const actions = document.createElement('div');
        actions.className = 'tree-row-actions';
        if (node.type === 'folder') {
          const newFileBtn = document.createElement('button');
          newFileBtn.type = 'button';
          newFileBtn.title = 'New file inside folder';
          newFileBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>`;
          newFileBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openCreateNodeModal('file', node.id);
          });
          actions.appendChild(newFileBtn);
        }

        const renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.title = 'Rename';
        renameBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>`;
        renameBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          startInlineRename(node.id);
        });
        actions.appendChild(renameBtn);

        if (node.id !== state.workspace.rootId) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'is-danger';
          delBtn.title = 'Delete';
          delBtn.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6l-1 14H6L5 6"></path><path d="M10 11v6"></path><path d="M14 11v6"></path></svg>`;
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            requestDeleteNode(node.id);
          });
          actions.appendChild(delBtn);
        }
        row.appendChild(actions);
      }

      row.addEventListener('click', () => {
        if (state.renamingId === node.id) return;
        state.selectedTreeId = node.id;
        if (node.type === 'folder') {
          node.isExpanded = !node.isExpanded;
          persistWorkspace();
          renderFileTree();
        } else {
          openFile(node.id, true);
        }
      });

      row.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        state.selectedTreeId = node.id;
        renderFileTree();
        openContextMenu(e.clientX, e.clientY, node.id);
      });

      fragment.appendChild(row);
      if (node.type === 'folder' && node.isExpanded) appendBranch(node.id, depth + 1);
    }
  };

  appendBranch(null, 0);
  dom.fileTree.innerHTML = '';
  dom.fileTree.appendChild(fragment);
}

function renderTabs() {
  const fragment = document.createDocumentFragment();
  for (const fileId of state.workspace.openTabs) {
    const node = state.workspace.nodes[fileId];
    if (!node) continue;

    const isActive = fileId === state.workspace.activeFileId;
    const isDirty = state.dirtyFiles.has(fileId);

    const tab = document.createElement('div');
    tab.className = `editor-tab ${isActive ? 'is-active' : ''} ${isDirty ? 'is-dirty' : ''}`;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(isActive));
    tab.title = getNodePath(fileId);

    const icon = document.createElement('span');
    icon.className = 'tree-icon';
    icon.innerHTML = getFileIconSvg(node.name);
    tab.appendChild(icon);

    const label = document.createElement('span');
    label.className = 'tab-label';
    label.textContent = node.name;
    tab.appendChild(label);

    const indicator = document.createElement('button');
    indicator.type = 'button';
    indicator.className = 'tab-indicator';
    indicator.setAttribute('aria-label', `Close ${node.name}`);
    indicator.title = isDirty ? 'Unsaved changes — click to close' : 'Close tab';
    indicator.innerHTML = `
      ${isDirty ? '<span class="tab-dirty-dot"></span>' : ''}
      <span class="tab-close-icon">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </span>
    `;
    indicator.addEventListener('click', (e) => closeTab(fileId, e));
    tab.appendChild(indicator);

    tab.addEventListener('click', () => openFile(fileId, true));
    tab.addEventListener('auxclick', (e) => {
      if (e.button === 1) closeTab(fileId, e);
    });

    fragment.appendChild(tab);
  }

  dom.tabBar.innerHTML = '';
  dom.tabBar.appendChild(fragment);

  const activeTabEl = dom.tabBar.querySelector('.editor-tab.is-active');
  if (activeTabEl) activeTabEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function renderBreadcrumbs(fileId) {
  if (!dom.breadcrumbBar) return;
  if (!fileId || !state.workspace.nodes[fileId]) {
    dom.breadcrumbBar.innerHTML = '';
    return;
  }
  const parts = getNodePath(fileId).split('/');
  dom.breadcrumbBar.innerHTML = parts
    .map((part, idx) => {
      const isLast = idx === parts.length - 1;
      return `${idx > 0 ? '<span class="breadcrumb-sep" aria-hidden="true">›</span>' : ''}<button type="button" class="breadcrumb-seg${isLast ? ' is-current' : ''}" data-crumb-idx="${idx}">${escapeHtml(part)}</button>`;
    })
    .join('');
  dom.breadcrumbBar.querySelectorAll('.breadcrumb-seg').forEach((btn) => {
    btn.addEventListener('click', () => openPalette('files'));
  });
}

function updateTopbarFileInfo() {
  const activeId = state.workspace.activeFileId;
  const node = activeId ? state.workspace.nodes[activeId] : null;
  if (!node) {
    dom.activeFilePath.textContent = 'No file open';
    dom.activeFileDirty.hidden = true;
    dom.btnSave.classList.remove('is-dirty');
    renderBreadcrumbs(null);
    document.title = 'NXT Code Editor';
    return;
  }

  const isDirty = state.dirtyFiles.has(activeId);
  dom.activeFilePath.textContent = getNodeBreadcrumb(activeId);
  dom.activeFileDirty.hidden = !isDirty;
  dom.btnSave.classList.toggle('is-dirty', isDirty);
  renderBreadcrumbs(activeId);
  document.title = `${isDirty ? '● ' : ''}${node.name} — NXT Code Editor`;
}

function updateStatusBar() {
  const activeId = state.workspace.activeFileId;
  const node = activeId ? state.workspace.nodes[activeId] : null;
  if (!node) {
    dom.statusCursor.textContent = 'Ln —, Col —';
    dom.statusExt.textContent = '—';
    dom.statusLanguage.textContent = '—';
    dom.statusIndent.textContent = `${state.settings.insertSpaces ? 'Spaces' : 'Tabs'}: ${state.settings.tabSize}`;
    return;
  }

  const pos = state.editor ? state.editor.getPosition() : null;
  if (pos) {
    const sel = state.editor.getSelection();
    const selText = sel && !sel.isEmpty() && state.editor.getModel()
      ? state.editor.getModel().getValueInRange(sel).length
      : 0;
    dom.statusCursor.textContent = selText > 0
      ? `Ln ${pos.lineNumber}, Col ${pos.column} (${selText} sel)`
      : `Ln ${pos.lineNumber}, Col ${pos.column}`;
  }

  const ext = getExtension(node.name);
  dom.statusExt.textContent = ext ? `.${ext}` : 'none';
  dom.statusLanguage.textContent = getLanguageLabel(getLanguageId(node.name));
  dom.statusIndent.textContent = `${state.settings.insertSpaces ? 'Spaces' : 'Tabs'}: ${state.settings.tabSize}`;
}

/* --------------------------------------------------------------------------
   15. Cross-File Search
   -------------------------------------------------------------------------- */

function runSearch() {
  const query = dom.searchInput.value;
  if (!query) {
    dom.searchSummary.textContent = 'Type to search across all project files.';
    dom.searchResults.innerHTML = '';
    return;
  }

  const needle = state.searchCaseSensitive ? query : query.toLowerCase();
  const files = getAllFiles();
  let totalHits = 0;
  let matchingFiles = 0;
  const groupsHtml = [];

  for (const file of files) {
    const lines = getLiveContent(file.id).split(/\r?\n/);
    const hits = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const hay = state.searchCaseSensitive ? line : line.toLowerCase();
      let startIdx = 0;
      let matchIdx = hay.indexOf(needle, startIdx);
      if (matchIdx !== -1) {
        hits.push({ lineNumber: i + 1, col: matchIdx + 1, endCol: matchIdx + 1 + query.length, text: line, matchIdx });
        totalHits += 1;
        startIdx = matchIdx + query.length;
        while ((matchIdx = hay.indexOf(needle, startIdx)) !== -1) {
          totalHits += 1;
          startIdx = matchIdx + query.length;
        }
      }
    }

    if (hits.length > 0) {
      matchingFiles += 1;
      const hitsMarkup = hits.slice(0, 60).map((hit) => {
        const trimOffset = Math.max(0, hit.matchIdx - 22);
        const snippet = hit.text.slice(trimOffset, hit.matchIdx + query.length + 48);
        const localIdx = hit.matchIdx - trimOffset;
        return `
          <button type="button" class="search-hit" data-file-id="${escapeHtml(file.id)}" data-line="${hit.lineNumber}" data-col="${hit.col}" data-end-col="${hit.endCol}">
            <span class="search-hit-line tabular">${hit.lineNumber}</span>
            <span class="search-hit-text">${trimOffset > 0 ? '…' : ''}${escapeHtml(snippet.slice(0, localIdx))}<span class="search-hit-mark">${escapeHtml(snippet.slice(localIdx, localIdx + query.length))}</span>${escapeHtml(snippet.slice(localIdx + query.length))}</span>
          </button>
        `;
      }).join('');

      groupsHtml.push(`
        <div class="search-file-group">
          <div class="search-file-header">
            <span class="search-file-name" title="${escapeHtml(getNodePath(file.id))}">${escapeHtml(file.name)}</span>
            <span class="search-file-count tabular">${hits.length}</span>
          </div>
          ${hitsMarkup}
        </div>
      `);
    }
  }

  dom.searchSummary.textContent =
    totalHits === 0
      ? `No results found for "${query}".`
      : `${totalHits} ${totalHits === 1 ? 'match' : 'matches'} across ${matchingFiles} ${matchingFiles === 1 ? 'file' : 'files'}`;

  dom.searchResults.innerHTML = groupsHtml.join('');
  dom.searchResults.querySelectorAll('.search-hit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fId = btn.getAttribute('data-file-id');
      const line = Number(btn.getAttribute('data-line'));
      const col = Number(btn.getAttribute('data-col'));
      const endCol = Number(btn.getAttribute('data-end-col'));
      openFile(fId, true);
      if (state.editor) {
        const range = new monaco.Range(line, col, line, endCol);
        state.editor.revealRangeInCenter(range);
        state.editor.setSelection(range);
        state.editor.focus();
      }
    });
  });
}

/* --------------------------------------------------------------------------
   16. Run Router: Full-Screen HTML Preview + Standalone JS Console Runner
   -------------------------------------------------------------------------- */

function resolveVirtualAssetPath(baseFileId, rawHref) {
  if (!rawHref) return null;
  const cleaned = rawHref.split('#')[0].split('?')[0].trim();
  if (!cleaned || /^(https?:|data:|blob:|\/\/)/i.test(cleaned)) return null;

  const basePath = getRelativePathFromRoot(baseFileId);
  const baseParts = basePath.split('/');
  baseParts.pop();

  const segments = cleaned.startsWith('/') ? cleaned.slice(1).split('/') : [...baseParts, ...cleaned.split('/')];
  const resolved = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') resolved.pop();
    else resolved.push(seg);
  }
  const targetPath = resolved.join('/');
  return getAllFiles().find((f) => getRelativePathFromRoot(f.id).toLowerCase() === targetPath.toLowerCase()) || null;
}

function getAllHtmlFiles() {
  return getAllFiles().filter((f) => ['html', 'htm'].includes(getExtension(f.name)));
}

function findEntryHtmlFile() {
  const htmlFiles = getAllHtmlFiles();
  if (htmlFiles.length === 0) return null;
  if (state.layout.lastHtmlEntryId) {
    const last = htmlFiles.find((f) => f.id === state.layout.lastHtmlEntryId);
    if (last) return last;
  }
  const activeId = state.workspace.activeFileId;
  const activeHtml = htmlFiles.find((f) => f.id === activeId);
  if (activeHtml) return activeHtml;
  return (
    htmlFiles.find((f) => f.parentId === state.workspace.rootId && /^index\.html?$/i.test(f.name)) ||
    htmlFiles[0]
  );
}

function buildConsoleBridgeScript(channel) {
  return `<script>
(function() {
  var CHANNEL = ${JSON.stringify(channel)};
  function serialize(value, depth) {
    if (depth === undefined) depth = 0;
    if (value === null) return 'null';
    if (value === undefined) return 'undefined';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    if (typeof value === 'function') return '[Function: ' + (value.name || 'anonymous') + ']';
    if (value instanceof Error) return value.name + ': ' + value.message;
    if (depth >= 2) return Object.prototype.toString.call(value);
    try { return JSON.stringify(value, null, 2); } catch (e) { return String(value); }
  }
  function send(level, args) {
    try {
      parent.postMessage({
        source: 'nxtcode-sandbox',
        channel: CHANNEL,
        type: 'console',
        level: level,
        args: Array.prototype.map.call(args, function(a) { return serialize(a, 0); })
      }, '*');
    } catch (e) {}
  }
  ['log', 'info', 'warn', 'error'].forEach(function(level) {
    var orig = console[level];
    console[level] = function() {
      send(level, arguments);
      if (orig) orig.apply(console, arguments);
    };
  });
  var origClear = console.clear;
  console.clear = function() {
    parent.postMessage({ source: 'nxtcode-sandbox', channel: CHANNEL, type: 'clear' }, '*');
    if (origClear) origClear.apply(console, arguments);
  };
  window.addEventListener('error', function(event) {
    var loc = event.lineno ? ' (Line ' + event.lineno + (event.colno ? ', Col ' + event.colno : '') + ')' : '';
    send('error', [(event.message || 'Runtime error') + loc]);
  });
  window.addEventListener('unhandledrejection', function(event) {
    send('error', ['Unhandled promise rejection: ' + serialize(event.reason, 0)]);
  });
  var scrollTimer = null;
  window.addEventListener('scroll', function() {
    if (scrollTimer) clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function() {
      try {
        parent.postMessage({
          source: 'nxtcode-sandbox',
          channel: CHANNEL,
          type: 'scroll',
          scrollY: window.scrollY || document.documentElement.scrollTop || 0
        }, '*');
      } catch (e) {}
    }, 100);
  }, { passive: true });
  window.addEventListener('message', function(event) {
    if (!event.data || event.data.source !== 'nxtcode-console-eval' || event.data.channel !== CHANNEL) return;
    try {
      var result = (0, eval)(event.data.code);
      send('log', ['← ' + serialize(result, 0)]);
    } catch (err) {
      send('error', [err && err.message ? err.name + ': ' + err.message : String(err)]);
    }
  });
})();
<\/script>`;
}

/* --------------------------------------------------------------------------
   16b. Draggable & Resizable Floating Live Preview + 3s Hold Run Ring
   -------------------------------------------------------------------------- */

const RUN_HOLD_DURATION_MS = 3000;
const RUN_RING_CIRCUMFERENCE = 69.115; // 2 * Math.PI * 11

function resetRunHoldRing() {
  const rh = state.runHold;
  if (rh.timer) {
    window.clearTimeout(rh.timer);
    rh.timer = null;
  }
  if (rh.raf) {
    window.cancelAnimationFrame(rh.raf);
    rh.raf = null;
  }
  rh.pointerId = null;
  rh.completed = false;
  if (dom.btnRun) dom.btnRun.classList.remove('is-holding');
  if (dom.runHoldProgress) dom.runHoldProgress.style.strokeDashoffset = String(RUN_RING_CIRCUMFERENCE);
}

function setupRunButtonHold() {
  if (!dom.btnRun) return;

  const cancelIfActive = (e) => {
    const rh = state.runHold;
    if (rh.pointerId === null || (e && e.pointerId !== rh.pointerId)) return;
    resetRunHoldRing();
  };

  dom.btnRun.addEventListener('pointerdown', (e) => {
    if (e.button && e.button !== 0) return;
    resetRunHoldRing();
    const rh = state.runHold;
    rh.pointerId = e.pointerId;
    rh.startX = e.clientX;
    rh.startY = e.clientY;
    rh.startTime = performance.now();
    rh.completed = false;
    rh.suppressClick = false;
    dom.btnRun.classList.add('is-holding');

    const tick = (now) => {
      if (state.runHold.pointerId !== e.pointerId) return;
      const elapsed = now - state.runHold.startTime;
      const pct = Math.max(0, Math.min(1, elapsed / RUN_HOLD_DURATION_MS));
      if (dom.runHoldProgress) {
        dom.runHoldProgress.style.strokeDashoffset = String((RUN_RING_CIRCUMFERENCE * (1 - pct)).toFixed(2));
      }
      if (pct < 1) {
        state.runHold.raf = window.requestAnimationFrame(tick);
      }
    };
    rh.raf = window.requestAnimationFrame(tick);

    rh.timer = window.setTimeout(() => {
      if (state.runHold.pointerId !== e.pointerId) return;
      state.runHold.completed = true;
      state.runHold.suppressClick = true;
      resetRunHoldRing();
      openFloatingPreview();
      window.setTimeout(() => { state.runHold.suppressClick = false; }, 500);
    }, RUN_HOLD_DURATION_MS);
  });

  dom.btnRun.addEventListener('pointermove', (e) => {
    const rh = state.runHold;
    if (rh.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - rh.startX, e.clientY - rh.startY) > 12) {
      resetRunHoldRing();
    }
  });

  dom.btnRun.addEventListener('pointerup', cancelIfActive);
  dom.btnRun.addEventListener('pointercancel', cancelIfActive);
  dom.btnRun.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') cancelIfActive(e);
  });
  dom.btnRun.addEventListener('contextmenu', (e) => {
    // Prevent Android long-press context menu from interrupting the 3-second hold
    e.preventDefault();
  });
  dom.btnRun.addEventListener('click', (e) => {
    if (state.runHold.suppressClick) {
      e.preventDefault();
      e.stopPropagation();
      state.runHold.suppressClick = false;
      return;
    }
    handleRunButton();
  });
}

function clampFloatingPreviewRect(rect) {
  const vw = window.innerWidth || 1024;
  const vh = window.visualViewport ? window.visualViewport.height : (window.innerHeight || 768);
  const minW = Math.min(240, vw - 16);
  const minH = Math.min(180, vh - 56);
  const width = Math.round(Math.max(minW, Math.min(vw - 12, rect.width)));
  const height = Math.round(Math.max(minH, Math.min(vh - 48, rect.height)));
  const left = Math.round(Math.max(6, Math.min(vw - width - 6, rect.left)));
  const top = Math.round(Math.max(46, Math.min(vh - 44, rect.top)));
  return { left, top, width, height };
}

function applyFloatingPreviewRect(rect) {
  if (!dom.floatingPreview || state.floatingPreview.minimized) return;
  const clamped = clampFloatingPreviewRect(rect);
  state.floatingPreview.rect = clamped;
  dom.floatingPreview.style.left = `${clamped.left}px`;
  dom.floatingPreview.style.top = `${clamped.top}px`;
  dom.floatingPreview.style.width = `${clamped.width}px`;
  dom.floatingPreview.style.height = `${clamped.height}px`;
  dom.floatingPreview.style.right = 'auto';
  dom.floatingPreview.style.bottom = 'auto';
}

function openFloatingPreview(explicitEntryId = null) {
  if (!dom.floatingPreview) return;
  const activeId = state.workspace.activeFileId;
  const activeNode = activeId ? state.workspace.nodes[activeId] : null;
  const activeExt = activeNode ? getExtension(activeNode.name) : '';

  const fp = state.floatingPreview;
  if (activeNode && activeExt === 'svg') {
    fp.mode = 'svg';
    fp.svgFileId = activeNode.id;
  } else {
    const htmlFiles = getAllHtmlFiles();
    if (htmlFiles.length === 0) {
      openNoHtmlPromptModal();
      return;
    }
    const entry = explicitEntryId
      ? htmlFiles.find((f) => f.id === explicitEntryId)
      : (activeExt === 'html' || activeExt === 'htm' ? activeNode : findEntryHtmlFile());
    if (!entry) return;
    fp.mode = 'html';
    fp.entryId = entry.id;
    state.layout.lastHtmlEntryId = entry.id;
    persistLayout();
  }

  fp.open = true;
  fp.minimized = false;
  fp.maximized = false;
  dom.floatingPreview.classList.remove('is-minimized', 'is-maximized');
  dom.floatingPreview.hidden = false;

  if (!fp.rect) {
    const vw = window.innerWidth || 1024;
    const vh = window.visualViewport ? window.visualViewport.height : (window.innerHeight || 768);
    const defaultW = vw <= 820 ? Math.min(vw - 20, 360) : 410;
    const defaultH = vw <= 820 ? Math.min(Math.round(vh * 0.44), 320) : 340;
    fp.rect = {
      left: Math.max(8, vw - defaultW - 14),
      top: vw <= 820 ? 58 : 66,
      width: defaultW,
      height: defaultH,
    };
  }
  applyFloatingPreviewRect(fp.rect);
  refreshFloatingPreview(false);
  showToast('Floating Live Preview opened — drag title bar to move.', 'info', 2200);
}

function refreshFloatingPreview(preserveScroll = true) {
  const fp = state.floatingPreview;
  if (!fp.open || !dom.floatingPreview) return;

  if (fp.blobUrl) {
    URL.revokeObjectURL(fp.blobUrl);
    fp.blobUrl = null;
  }

  if (fp.mode === 'svg' && fp.svgFileId) {
    const svgNode = state.workspace.nodes[fp.svgFileId];
    if (!svgNode) return;
    dom.fpTitle.textContent = getRelativePathFromRoot(svgNode.id) || svgNode.name;
    dom.fpIframe.hidden = true;
    const result = sanitizeSvgForPreview(getLiveContent(svgNode.id));
    if (result.error) {
      dom.fpSvgIframe.hidden = true;
      dom.fpSvgError.hidden = false;
      dom.fpSvgErrorMsg.textContent = result.error;
      return;
    }
    dom.fpSvgError.hidden = true;
    dom.fpSvgIframe.hidden = false;
    dom.fpSvgIframe.srcdoc = `<!DOCTYPE html><html><head><meta charset="UTF-8"/><style>html,body{margin:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:auto;padding:12px;box-sizing:border-box;}svg{max-width:100%;max-height:100%;height:auto;width:auto;display:block;}</style></head><body>${result.svg}</body></html>`;
    return;
  }

  const entry = fp.entryId ? state.workspace.nodes[fp.entryId] : findEntryHtmlFile();
  if (!entry) return;
  fp.entryId = entry.id;
  dom.fpTitle.textContent = getRelativePathFromRoot(entry.id) || entry.name;
  dom.fpSvgIframe.hidden = true;
  dom.fpSvgError.hidden = true;
  dom.fpIframe.hidden = false;

  let bundled = buildBundledHtml(entry, true);
  if (preserveScroll && fp.scrollY > 0) {
    const restoreScript = `<script>window.addEventListener('DOMContentLoaded',function(){try{window.scrollTo(0,${Math.round(fp.scrollY)});}catch(e){}});<\/script>`;
    bundled = /<\/body>/i.test(bundled) ? bundled.replace(/<\/body>/i, `${restoreScript}\n</body>`) : `${bundled}\n${restoreScript}`;
  }
  dom.fpIframe.srcdoc = bundled;
}

function scheduleFloatingPreviewRefresh() {
  const fp = state.floatingPreview;
  if (!fp.open) return;
  window.clearTimeout(fp.timer);
  fp.timer = window.setTimeout(() => refreshFloatingPreview(true), 420);
}

function closeFloatingPreview() {
  const fp = state.floatingPreview;
  window.clearTimeout(fp.timer);
  fp.timer = null;
  if (fp.blobUrl) {
    URL.revokeObjectURL(fp.blobUrl);
    fp.blobUrl = null;
  }
  fp.open = false;
  fp.minimized = false;
  fp.maximized = false;
  if (dom.floatingPreview) {
    dom.floatingPreview.hidden = true;
    dom.floatingPreview.classList.remove('is-minimized', 'is-maximized');
  }
  // Clear iframe content to free memory & stop active timers/loops
  if (dom.fpIframe) dom.fpIframe.srcdoc = '';
  if (dom.fpSvgIframe) dom.fpSvgIframe.srcdoc = '';
}

function toggleMinimizeFloatingPreview() {
  const fp = state.floatingPreview;
  if (!fp.open || !dom.floatingPreview) return;
  fp.minimized = !fp.minimized;
  dom.floatingPreview.classList.toggle('is-minimized', fp.minimized);
  if (!fp.minimized) {
    dom.floatingPreview.classList.toggle('is-maximized', fp.maximized);
    if (fp.maximized) {
      const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      applyFloatingPreviewRect({ left: 8, top: 52, width: window.innerWidth - 16, height: vh - 68 });
    } else if (fp.rect) {
      applyFloatingPreviewRect(fp.rect);
    }
    refreshFloatingPreview(true);
  }
}

function toggleMaximizeFloatingPreview() {
  const fp = state.floatingPreview;
  if (!fp.open || !dom.floatingPreview) return;
  if (fp.minimized) {
    fp.minimized = false;
    dom.floatingPreview.classList.remove('is-minimized');
  }
  fp.maximized = !fp.maximized;
  dom.floatingPreview.classList.toggle('is-maximized', fp.maximized);
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  if (fp.maximized) {
    fp.restoreRect = fp.rect ? { ...fp.rect } : null;
    applyFloatingPreviewRect({ left: 8, top: 52, width: window.innerWidth - 16, height: vh - 68 });
  } else if (fp.restoreRect) {
    applyFloatingPreviewRect(fp.restoreRect);
  }
}

function setupFloatingPreviewControls() {
  if (!dom.floatingPreview) return;

  dom.fpBtnRefresh.addEventListener('click', (e) => {
    e.stopPropagation();
    refreshFloatingPreview(true);
  });
  dom.fpBtnMinimize.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMinimizeFloatingPreview();
  });
  dom.fpBtnMaximize.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMaximizeFloatingPreview();
  });
  dom.fpBtnClose.addEventListener('click', (e) => {
    e.stopPropagation();
    closeFloatingPreview();
  });

  // Restore minimized bottom-right bar when tapped
  dom.fpTitlebar.addEventListener('click', (e) => {
    if (state.floatingPreview.minimized && !e.target.closest('.fp-ctrl-btn')) {
      toggleMinimizeFloatingPreview();
    }
  });

  // Dragging via title bar
  let dragState = null;
  dom.fpTitlebar.addEventListener('pointerdown', (e) => {
    if (state.floatingPreview.minimized || e.target.closest('.fp-ctrl-btn')) return;
    if (e.button && e.button !== 0) return;
    e.preventDefault();
    const box = dom.floatingPreview.getBoundingClientRect();
    dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originLeft: box.left,
      originTop: box.top,
      width: box.width,
      height: box.height,
    };
    state.floatingPreview.maximized = false;
    dom.floatingPreview.classList.remove('is-maximized');
    dom.fpDragShield.hidden = false;
    try { dom.fpTitlebar.setPointerCapture(e.pointerId); } catch {}
  });
  dom.fpTitlebar.addEventListener('pointermove', (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    e.preventDefault();
    applyFloatingPreviewRect({
      left: dragState.originLeft + (e.clientX - dragState.startX),
      top: dragState.originTop + (e.clientY - dragState.startY),
      width: dragState.width,
      height: dragState.height,
    });
  });
  const endDrag = (e) => {
    if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
    try { if (e) dom.fpTitlebar.releasePointerCapture(e.pointerId); } catch {}
    dragState = null;
    dom.fpDragShield.hidden = true;
  };
  dom.fpTitlebar.addEventListener('pointerup', endDrag);
  dom.fpTitlebar.addEventListener('pointercancel', endDrag);

  // Resizing via bottom-right handle
  let resizeState = null;
  dom.fpResizeSe.addEventListener('pointerdown', (e) => {
    if (state.floatingPreview.minimized) return;
    e.preventDefault();
    e.stopPropagation();
    const box = dom.floatingPreview.getBoundingClientRect();
    resizeState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      left: box.left,
      top: box.top,
      originW: box.width,
      originH: box.height,
    };
    state.floatingPreview.maximized = false;
    dom.floatingPreview.classList.remove('is-maximized');
    dom.fpDragShield.hidden = false;
    try { dom.fpResizeSe.setPointerCapture(e.pointerId); } catch {}
  });
  dom.fpResizeSe.addEventListener('pointermove', (e) => {
    if (!resizeState || e.pointerId !== resizeState.pointerId) return;
    e.preventDefault();
    applyFloatingPreviewRect({
      left: resizeState.left,
      top: resizeState.top,
      width: resizeState.originW + (e.clientX - resizeState.startX),
      height: resizeState.originH + (e.clientY - resizeState.startY),
    });
  });
  const endResize = (e) => {
    if (!resizeState || (e && e.pointerId !== resizeState.pointerId)) return;
    try { if (e) dom.fpResizeSe.releasePointerCapture(e.pointerId); } catch {}
    resizeState = null;
    dom.fpDragShield.hidden = true;
  };
  dom.fpResizeSe.addEventListener('pointerup', endResize);
  dom.fpResizeSe.addEventListener('pointercancel', endResize);
}

function buildBundledHtml(entryFile, includeBridge = true) {
  let html = getLiveContent(entryFile.id);
  const missingAssets = [];

  // Resolve CSS <link rel="stylesheet" href="..."> regardless of attribute order
  html = html.replace(/<link\b([^>]*?)href\s*=\s*["']([^"']+)["']([^>]*?)>/gi, (full, pre, href, post) => {
    const attrs = `${pre} ${post}`;
    if (!/rel\s*=\s*["']?stylesheet["']?/i.test(attrs)) return full;
    if (/^(https?:|data:|blob:|\/\/)/i.test(href.trim())) return full;
    const cssFile = resolveVirtualAssetPath(entryFile.id, href);
    if (!cssFile) {
      missingAssets.push(`Missing stylesheet: ${href}`);
      return full;
    }
    let cssText = getLiveContent(cssFile.id);
    // Inline local url(...) image assets inside CSS
    cssText = cssText.replace(/url\(\s*["']?([^"')]+)["']?\s*\)/gi, (m, ref) => {
      if (/^(https?:|data:|blob:|\/\/|#)/i.test(ref.trim())) return m;
      const asset = resolveVirtualAssetPath(cssFile.id, ref);
      if (!asset) return m;
      const aExt = getExtension(asset.name);
      if (RASTER_IMAGE_EXTENSIONS.has(aExt) && /^data:image\//i.test(asset.content || '')) {
        return `url("${asset.content}")`;
      }
      if (aExt === 'svg') {
        return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(getLiveContent(asset.id))}")`;
      }
      return m;
    });
    return `<style data-source="${escapeHtml(cssFile.name)}">\n${cssText}\n</style>`;
  });

  // Resolve self-closing <script src="..." /> AND standard <script src="..."></script>
  const replaceScriptTag = (full, pre, src, post) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(src.trim())) return full;
    const jsFile = resolveVirtualAssetPath(entryFile.id, src);
    if (!jsFile) {
      missingAssets.push(`Missing script: ${src}`);
      return full;
    }
    const safeJs = getLiveContent(jsFile.id).replace(/<\/script>/gi, '<\\/script>');
    const cleanPre = pre.trim() ? ` ${pre.trim()}` : '';
    const cleanPost = post.trim() ? ` ${post.trim()}` : '';
    return `<script data-source="${escapeHtml(jsFile.name)}"${cleanPre}${cleanPost}>\n${safeJs}\n<\/script>`;
  };
  html = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*?)\/\s*>/gi, replaceScriptTag);
  html = html.replace(/<script\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*)>\s*<\/script>/gi, replaceScriptTag);

  // Resolve local <img src="..."> project images (raster data URLs & SVG)
  html = html.replace(/<img\b([^>]*?)\bsrc\s*=\s*["']([^"']+)["']([^>]*?)>/gi, (full, pre, src, post) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(src.trim())) return full;
    const imgFile = resolveVirtualAssetPath(entryFile.id, src);
    if (!imgFile) {
      missingAssets.push(`Missing image: ${src}`);
      return full;
    }
    const iExt = getExtension(imgFile.name);
    let dataSrc = '';
    if (RASTER_IMAGE_EXTENSIONS.has(iExt) && /^data:image\//i.test(imgFile.content || '')) {
      dataSrc = imgFile.content;
    } else if (iExt === 'svg') {
      dataSrc = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(getLiveContent(imgFile.id))}`;
    } else {
      return full;
    }
    return `<img${pre}src="${dataSrc}"${post}>`;
  });

  if (includeBridge) {
    const bridge = buildConsoleBridgeScript('preview');
    const missingScript = missingAssets.length > 0
      ? `<script>${missingAssets.map((msg) => `console.error(${JSON.stringify(msg)});`).join('\n')}<\/script>`
      : '';
    html = /<head[^>]*>/i.test(html)
      ? html.replace(/<head[^>]*>/i, (m) => `${m}\n${bridge}\n${missingScript}`)
      : `${bridge}\n${missingScript}\n${html}`;
  }
  return html;
}

function updatePreviewNewTabBlob(entryFile) {
  if (state.lastPreviewBlobUrl) {
    URL.revokeObjectURL(state.lastPreviewBlobUrl);
    state.lastPreviewBlobUrl = null;
  }
  try {
    const standalone = buildBundledHtml(entryFile, false);
    const blob = new Blob([standalone], { type: 'text/html;charset=utf-8' });
    state.lastPreviewBlobUrl = URL.createObjectURL(blob);
    dom.btnPreviewNewTab.href = state.lastPreviewBlobUrl;
    dom.btnPreviewNewTab.hidden = false;
  } catch {
    dom.btnPreviewNewTab.hidden = true;
  }
}

function sanitizeSvgForPreview(rawSvg) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(rawSvg, 'image/svg+xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    return { error: (parseErr.textContent || 'Invalid XML syntax in SVG file.').trim() };
  }
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') {
    return { error: 'Root element must be <svg>.' };
  }

  // Strip scripts, foreignObject, and inline event handlers
  root.querySelectorAll('script, foreignObject').forEach((el) => el.remove());
  const allEls = [root, ...root.querySelectorAll('*')];
  for (const el of allEls) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = (attr.value || '').trim().toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'xlink:href') && val.startsWith('javascript:'))) {
        el.removeAttribute(attr.name);
      }
    }
  }
  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  const serializer = new XMLSerializer();
  return { svg: serializer.serializeToString(root) };
}

function openHtmlEntryChooserModal() {
  const htmlFiles = getAllHtmlFiles();
  if (htmlFiles.length === 0) {
    openNoHtmlPromptModal();
    return;
  }
  const lastId = state.layout.lastHtmlEntryId;
  const rowsHtml = htmlFiles.map((f) => {
    const rel = getRelativePathFromRoot(f.id) || f.name;
    const isLast = f.id === lastId;
    return `
      <button type="button" class="html-chooser-item${isLast ? ' is-last-used' : ''}" data-html-id="${escapeHtml(f.id)}">
        <span class="html-chooser-path">${escapeHtml(rel)}</span>
        ${isLast ? '<span class="html-chooser-tag">Last used</span>' : ''}
      </button>
    `;
  }).join('');

  openModal({
    title: 'Choose HTML Entry File',
    bodyHtml: `
      <p style="margin:0;font-size:12.5px;color:var(--text-muted);">
        Multiple HTML files exist in this project. Select which page to open in Live Preview:
      </p>
      <div class="html-chooser-list" id="html-chooser-list">${rowsHtml}</div>
    `,
    confirmLabel: 'Close',
    cancelLabel: null,
    onOpen: () => {
      const list = document.getElementById('html-chooser-list');
      if (!list) return;
      list.querySelectorAll('.html-chooser-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.getAttribute('data-html-id');
          closeModal();
          runHtmlPreview(true, id);
        });
      });
    },
    onConfirm: () => true,
  });
}

function openNoHtmlPromptModal() {
  openConfirmModal({
    title: 'No HTML Entry File Found',
    message: 'Create an index.html file in your project root to launch Live Preview?',
    confirmLabel: 'Create index.html',
    onConfirm: () => {
      const id = generateId('file');
      const now = Date.now();
      state.workspace.nodes[id] = {
        id,
        name: 'index.html',
        type: 'file',
        parentId: state.workspace.rootId,
        content: getStarterContentForFile('index.html', 'html'),
        createdAt: now,
        updatedAt: now,
      };
      persistWorkspace();
      renderFileTree();
      openFile(id, false);
      runHtmlPreview(true, id);
      return true;
    },
  });
}

function handleRunButton() {
  const activeId = state.workspace.activeFileId;
  const activeNode = activeId ? state.workspace.nodes[activeId] : null;
  if (!activeNode) {
    showToast('Open a file to run.', 'warning', 2000);
    return;
  }

  const ext = getExtension(activeNode.name);
  if (ext === 'svg') {
    runSvgPreview(activeNode, true);
    return;
  }

  // JavaScript files execute inside the isolated JS runner sandbox & show Console output
  if (RUNNABLE_JS_EXTENSIONS.has(ext)) {
    state.layout.bottomTab = 'console';
    runStandaloneJs(activeNode);
    logOutput('info', `Executed ${activeNode.name} in isolated JS sandbox.`);
    return;
  }

  // CSS files automatically run their linked/workspace HTML entry file when available!
  if (BROWSER_STYLE_EXTENSIONS.has(ext)) {
    const htmlFiles = getAllHtmlFiles();
    if (htmlFiles.length > 0) {
      const cssName = activeNode.name.toLowerCase();
      const linked = htmlFiles.find((hf) => {
        const content = getLiveContent(hf.id).toLowerCase();
        return content.includes(cssName);
      });
      const entry = linked || findEntryHtmlFile() || htmlFiles[0];
      runHtmlPreview(true, entry.id);
      logOutput('info', `Opened Live Preview for ${entry.name} (linked with ${activeNode.name}).`);
      return;
    }
    showToast('No HTML entry file found in this project. Create an index.html file to preview styles.', 'info', 3400);
    logOutput('warn', `${activeNode.name}: No HTML entry file in workspace.`);
    return;
  }

  // HTML files run Live Preview
  if (ext === 'html' || ext === 'htm') {
    runHtmlPreview(true, activeNode.id);
    logOutput('info', `Opened Live Preview for ${activeNode.name}.`);
    return;
  }

  // Honest message for languages without an in-browser runtime
  if (!IMAGE_EXTENSIONS.has(ext)) {
    const langLabel = getLanguageLabel(getLanguageId(activeNode.name));
    showToast(`${langLabel} execution isn't available in the browser — editing, highlighting, and autocomplete are active.`, 'info', 3600);
    logOutput('warn', `Execution unavailable for ${activeNode.name} (${langLabel}).`);
    return;
  }

  const htmlFiles = getAllHtmlFiles();
  if (htmlFiles.length === 0) {
    openNoHtmlPromptModal();
    return;
  }
  runHtmlPreview(true, htmlFiles[0].id);
}

function snapshotEditorBeforePreview() {
  if (!state.editor || !state.editor.getModel()) {
    state.prePreviewSnapshot = null;
    return;
  }
  state.prePreviewSnapshot = {
    selections: (state.editor.getSelections() || []).slice(),
    scrollTop: state.editor.getScrollTop(),
    scrollLeft: state.editor.getScrollLeft(),
  };
}

function exitPreviewMode() {
  // Blur any active preview control so the keyboard does NOT pop up automatically on exit,
  // while leaving inputmode="text" ready so the user's next intentional tap opens the keyboard immediately!
  state.interaction.suppressFocusUntil = 0;
  state.interaction.isScrolling = false;
  state.interaction.keyboardOpen = false;
  const activeEl = document.activeElement;
  if (activeEl && typeof activeEl.blur === 'function') {
    activeEl.blur();
  }
  const ta = getEditorInputArea();
  if (ta && typeof ta.blur === 'function') {
    ta.blur();
  }

  state.devicePanelOpen = false;
  if (dom.devicePanel) dom.devicePanel.hidden = true;
  if (dom.btnPreviewDevice) dom.btnPreviewDevice.setAttribute('aria-expanded', 'false');

  state.layout.previewOpen = false;
  persistLayout();
  applyLayoutState();

  // Ensure Monaco container receives pointer events immediately after hiding preview
  if (dom.monacoContainer) {
    dom.monacoContainer.style.pointerEvents = 'auto';
  }

  // Restore exact pre-preview cursor/multi-cursor selections & scroll WITHOUT auto-focusing
  const snap = state.prePreviewSnapshot;
  window.requestAnimationFrame(() => {
    if (!state.editor || !state.editor.getModel()) return;
    state.editor.layout();
    if (snap) {
      if (snap.selections && snap.selections.length) {
        state.editor.setSelections(snap.selections);
      }
      state.editor.setScrollTop(snap.scrollTop || 0);
      state.editor.setScrollLeft(snap.scrollLeft || 0);
    }
    setEditorInputMode('text');
  });
}

function ensurePreviewDeviceState() {
  if (!state.layout.previewDevice || typeof state.layout.previewDevice !== 'object') {
    state.layout.previewDevice = { ...DEFAULT_LAYOUT.previewDevice };
  }
  return state.layout.previewDevice;
}

function getEffectiveDeviceDims(dev = ensurePreviewDeviceState()) {
  if (dev.presetId === 'responsive') {
    return { responsive: true, width: null, height: null, name: 'Responsive / Auto', orientation: dev.orientation || 'portrait' };
  }
  const preset = ALL_DEVICE_PRESETS.find((p) => p.id === dev.presetId);
  const baseW = Number(dev.width) || (preset ? preset.width : 390);
  const baseH = Number(dev.height) || (preset ? preset.height : 844);
  const orient = dev.orientation === 'landscape' ? 'landscape' : 'portrait';
  const isDesktopOrTv = preset && (preset.id.startsWith('desktop-') || preset.id.startsWith('tv-'));
  let w = baseW;
  let h = baseH;
  if (isDesktopOrTv) {
    // Desktop/TV start wide in landscape; rotating swaps to portrait
    if (orient === 'portrait' && w > h) { [w, h] = [h, w]; }
    else if (orient === 'landscape' && h > w) { [w, h] = [h, w]; }
  } else {
    if (orient === 'landscape' && h > w) { [w, h] = [h, w]; }
    else if (orient === 'portrait' && w > h) { [w, h] = [h, w]; }
  }
  return {
    responsive: false,
    width: Math.max(240, Math.min(5120, Math.round(w))),
    height: Math.max(240, Math.min(3840, Math.round(h))),
    name: preset ? preset.name : 'Custom',
    orientation: orient,
  };
}

function applyDevicePreviewLayout() {
  if (!dom.previewStage || !dom.previewDeviceFrame || !dom.previewDeviceScaler || !dom.previewIframe) return;
  const dev = ensurePreviewDeviceState();
  const dims = getEffectiveDeviceDims(dev);

  if (dom.deviceOrientLabel) {
    dom.deviceOrientLabel.textContent = dims.orientation === 'landscape' ? 'Landscape' : 'Portrait';
  }
  if (dom.deviceActiveMeta) {
    dom.deviceActiveMeta.textContent = dims.responsive
      ? 'Responsive / Auto'
      : `${dims.name} · ${dims.width} × ${dims.height}`;
  }
  if (dom.previewDeviceLabel) {
    dom.previewDeviceLabel.textContent = dims.responsive ? 'Device' : `${dims.width}×${dims.height}`;
  }
  if (dom.btnPreviewDevice) {
    dom.btnPreviewDevice.classList.toggle('is-active', !dims.responsive || state.devicePanelOpen);
    dom.btnPreviewDevice.setAttribute('aria-expanded', String(Boolean(state.devicePanelOpen)));
  }

  if (dims.responsive) {
    dom.previewStage.classList.remove('is-device-framed');
    dom.previewDeviceFrame.classList.add('is-responsive');
    dom.previewDeviceFrame.classList.remove('is-framed');
    dom.previewDeviceFrame.style.width = '';
    dom.previewDeviceFrame.style.height = '';
    dom.previewDeviceScaler.style.width = '';
    dom.previewDeviceScaler.style.height = '';
    dom.previewDeviceScaler.style.transform = '';
    dom.previewIframe.style.width = '100%';
    dom.previewIframe.style.height = '100%';
    if (dom.previewDimBadge) dom.previewDimBadge.hidden = true;
    return;
  }

  dom.previewStage.classList.add('is-device-framed');
  dom.previewDeviceFrame.classList.remove('is-responsive');
  dom.previewDeviceFrame.classList.add('is-framed');

  const stageRect = dom.previewStage.getBoundingClientRect();
  const availW = Math.max(200, (stageRect.width || window.innerWidth) - 24);
  const availH = Math.max(180, (stageRect.height || window.innerHeight - 100) - 44);
  const scale = Math.min(1, availW / dims.width, availH / dims.height);
  const scaledW = Math.round(dims.width * scale);
  const scaledH = Math.round(dims.height * scale);

  dom.previewDeviceFrame.style.width = `${scaledW}px`;
  dom.previewDeviceFrame.style.height = `${scaledH}px`;
  dom.previewDeviceScaler.style.width = `${dims.width}px`;
  dom.previewDeviceScaler.style.height = `${dims.height}px`;
  dom.previewDeviceScaler.style.transform = `scale(${scale.toFixed(4)})`;
  dom.previewIframe.style.width = `${dims.width}px`;
  dom.previewIframe.style.height = `${dims.height}px`;

  if (dom.previewDimBadge) {
    dom.previewDimBadge.hidden = false;
    dom.previewDimBadge.textContent = `${dims.name} · ${dims.width} × ${dims.height} · ${Math.round(scale * 100)}%`;
  }
}

function renderDevicePanel() {
  if (!dom.devicePresetList) return;
  const dev = ensurePreviewDeviceState();
  dom.devicePresetList.innerHTML = '';

  for (const g of DEVICE_PRESET_GROUPS) {
    const heading = document.createElement('div');
    heading.className = 'device-group-heading';
    heading.textContent = g.group;
    dom.devicePresetList.appendChild(heading);

    for (const preset of g.items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `device-preset-btn${dev.presetId === preset.id ? ' is-active' : ''}`;
      btn.setAttribute('data-device-preset', preset.id);
      const sizeText = preset.width ? `${preset.width} × ${preset.height}` : 'Full available area';
      btn.innerHTML = `
        <span class="device-preset-name">${escapeHtml(preset.name)}</span>
        <span class="device-preset-size tabular">${escapeHtml(sizeText)}</span>
      `;
      btn.addEventListener('click', () => {
        setDevicePreset(preset.id);
      });
      dom.devicePresetList.appendChild(btn);
    }
  }

  if (dom.deviceCustomW) dom.deviceCustomW.value = dev.presetId === 'responsive' ? '' : String(getEffectiveDeviceDims(dev).width);
  if (dom.deviceCustomH) dom.deviceCustomH.value = dev.presetId === 'responsive' ? '' : String(getEffectiveDeviceDims(dev).height);
}

function setDevicePreset(presetId) {
  const dev = ensurePreviewDeviceState();
  const preset = ALL_DEVICE_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  dev.presetId = preset.id;
  if (preset.width && preset.height) {
    dev.width = preset.width;
    dev.height = preset.height;
    dev.orientation = preset.width > preset.height ? 'landscape' : 'portrait';
  } else {
    dev.orientation = 'portrait';
  }
  state.layout.previewViewport = preset.id === 'responsive' ? 'desktop' : 'mobile';
  persistLayout();
  renderDevicePanel();
  applyDevicePreviewLayout();
}

function toggleDevicePanel(forceOpen = null) {
  if (!dom.devicePanel) return;
  state.devicePanelOpen = forceOpen === null ? !state.devicePanelOpen : Boolean(forceOpen);
  dom.devicePanel.hidden = !state.devicePanelOpen;
  if (state.devicePanelOpen) {
    renderDevicePanel();
    if (!state.deviceResizeObserver && typeof ResizeObserver === 'function' && dom.previewStage) {
      state.deviceResizeObserver = new ResizeObserver(() => {
        if (state.layout.previewOpen) applyDevicePreviewLayout();
      });
      state.deviceResizeObserver.observe(dom.previewStage);
    }
  }
  applyDevicePreviewLayout();
}

function rotateDeviceOrientation() {
  const dev = ensurePreviewDeviceState();
  if (dev.presetId === 'responsive') {
    showToast('Select a device preset or custom size to rotate.', 'info', 2000);
    return;
  }
  dev.orientation = dev.orientation === 'landscape' ? 'portrait' : 'landscape';
  persistLayout();
  renderDevicePanel();
  applyDevicePreviewLayout();
}

function resetDeviceToResponsive() {
  setDevicePreset('responsive');
  showToast('Preview reset to Responsive / Auto', 'info', 1400);
}

function runHtmlPreview(enterFullscreen = true, explicitEntryId = null) {
  const htmlFiles = getAllHtmlFiles();
  let entry = explicitEntryId ? htmlFiles.find((f) => f.id === explicitEntryId) : findEntryHtmlFile();
  if (!entry) {
    openNoHtmlPromptModal();
    return;
  }

  state.previewMode = 'html';
  state.layout.lastHtmlEntryId = entry.id;
  state.lastPreviewEntryId = entry.id;

  dom.previewIframe.hidden = false;
  if (dom.previewDeviceFrame) dom.previewDeviceFrame.hidden = false;
  if (dom.btnPreviewDevice) dom.btnPreviewDevice.hidden = false;
  dom.svgPreviewIframe.hidden = true;
  dom.svgPreviewError.hidden = true;
  dom.btnPreviewConsole.hidden = false;
  dom.btnPreviewSwitch.hidden = htmlFiles.length <= 1;

  if (enterFullscreen) {
    snapshotEditorBeforePreview();
    state.layout.previewOpen = true;
    state.activeConsoleSource = 'preview';
    dom.selectionToolbar.hidden = true;
    closeColorPicker();
    persistLayout();
    applyLayoutState();
    clearPreviewConsole();
    addConsoleEntry('preview', 'system', `Running ${entry.name}`);
  } else {
    persistLayout();
  }

  dom.previewEntryLabel.textContent = getRelativePathFromRoot(entry.id) || entry.name;
  dom.previewIframe.srcdoc = buildBundledHtml(entry, true);
  updatePreviewNewTabBlob(entry);
  window.requestAnimationFrame(applyDevicePreviewLayout);
}

function runSvgPreview(svgNode, enterFullscreen = true) {
  if (!svgNode) return;
  state.previewMode = 'svg';
  state.lastSvgFileId = svgNode.id;

  dom.previewIframe.hidden = true;
  if (dom.previewDeviceFrame) dom.previewDeviceFrame.hidden = true;
  if (dom.previewDimBadge) dom.previewDimBadge.hidden = true;
  if (dom.btnPreviewDevice) dom.btnPreviewDevice.hidden = true;
  if (dom.devicePanel) dom.devicePanel.hidden = true;
  state.devicePanelOpen = false;
  dom.btnPreviewConsole.hidden = true;
  dom.btnPreviewSwitch.hidden = true;
  state.layout.previewConsoleOpen = false;

  if (enterFullscreen) {
    snapshotEditorBeforePreview();
    state.layout.previewOpen = true;
    dom.selectionToolbar.hidden = true;
    closeColorPicker();
    persistLayout();
    applyLayoutState();
  }

  dom.previewEntryLabel.textContent = getRelativePathFromRoot(svgNode.id) || svgNode.name;
  const raw = getLiveContent(svgNode.id);
  const result = sanitizeSvgForPreview(raw);

  if (result.error) {
    dom.svgPreviewIframe.hidden = true;
    dom.svgPreviewError.hidden = false;
    dom.svgErrorMessage.textContent = result.error;
    dom.btnPreviewNewTab.hidden = true;
    return;
  }

  dom.svgPreviewError.hidden = true;
  dom.svgPreviewIframe.hidden = false;
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"/><style>html,body{margin:0;width:100%;height:100%;display:flex;align-items:center;justify-content:center;overflow:auto;padding:24px;box-sizing:border-box;}svg{max-width:100%;max-height:100%;height:auto;width:auto;display:block;}</style></head><body>${result.svg}</body></html>`;
  dom.svgPreviewIframe.srcdoc = html;

  if (state.lastPreviewBlobUrl) {
    URL.revokeObjectURL(state.lastPreviewBlobUrl);
    state.lastPreviewBlobUrl = null;
  }
  try {
    const blob = new Blob([result.svg], { type: 'image/svg+xml;charset=utf-8' });
    state.lastPreviewBlobUrl = URL.createObjectURL(blob);
    dom.btnPreviewNewTab.href = state.lastPreviewBlobUrl;
    dom.btnPreviewNewTab.hidden = false;
  } catch {
    dom.btnPreviewNewTab.hidden = true;
  }
}

function runStandaloneJs(fileNode) {
  state.layout.previewOpen = false;
  state.layout.consoleOpen = true;
  state.activeConsoleSource = 'js-runner';
  dom.consoleContextLabel.textContent = fileNode.name;
  persistLayout();
  applyLayoutState();

  clearEditorConsole();
  addConsoleEntry('js-runner', 'system', `Running ${fileNode.name}`);

  const code = getLiveContent(fileNode.id).replace(/<\/script>/gi, '<\\/script>');
  const bridge = buildConsoleBridgeScript('js-runner');
  const html = `<!DOCTYPE html><html><head><meta charset="UTF-8" />${bridge}</head><body><script>\ntry {\n${code}\n} catch (err) {\n  var ln = (err && err.stack && err.stack.match(/<anonymous>:(\\d+)/));\n  console.error((err && err.name ? err.name + ': ' : '') + (err && err.message ? err.message : String(err)) + (ln ? ' (Line ' + Math.max(1, Number(ln[1]) - 1) + ')' : ''));\n}\n<\/script></body></html>`;
  dom.jsRunnerIframe.srcdoc = html;
}

function addConsoleEntry(channel, level, message) {
  const target = channel === 'preview' ? state.previewConsoleEntries : state.consoleEntries;
  target.push({ id: generateId('log'), level, message, time: formatTimeNow() });
  if (target.length > 300) target.shift();
  if (channel === 'preview') renderPreviewConsole();
  else renderEditorConsole();
}

function clearEditorConsole() {
  state.consoleEntries = [];
  renderEditorConsole();
}

function clearPreviewConsole() {
  state.previewConsoleEntries = [];
  renderPreviewConsole();
}

function renderConsoleList(entries, filter, containerEl, emptyText) {
  const filtered = entries.filter((e) => {
    if (filter === 'all') return true;
    if (filter === 'log') return e.level === 'log' || e.level === 'info' || e.level === 'system';
    return e.level === filter;
  });

  if (filtered.length === 0) {
    containerEl.innerHTML = `<div class="console-empty">${escapeHtml(emptyText)}</div>`;
    return;
  }

  containerEl.innerHTML = filtered
    .map(
      (entry) => `
      <div class="console-line is-${escapeHtml(entry.level)}">
        <span class="console-line-time tabular">${escapeHtml(entry.time)}</span>
        <span class="console-line-level">${escapeHtml(entry.level)}</span>
        <span class="console-line-msg">${escapeHtml(entry.message)}</span>
      </div>`
    )
    .join('');

  containerEl.scrollTop = containerEl.scrollHeight;
}

function renderEditorConsole() {
  const warn = state.consoleEntries.filter((e) => e.level === 'warn').length;
  const err = state.consoleEntries.filter((e) => e.level === 'error').length;
  dom.countAll.textContent = String(state.consoleEntries.length);
  dom.countWarn.textContent = String(warn);
  dom.countError.textContent = String(err);
  renderConsoleList(
    state.consoleEntries,
    state.consoleFilter,
    dom.consoleOutput,
    'No output yet. Press Run on a .js file to execute it here.'
  );
}

function renderPreviewConsole() {
  const warn = state.previewConsoleEntries.filter((e) => e.level === 'warn').length;
  const err = state.previewConsoleEntries.filter((e) => e.level === 'error').length;
  dom.pcountAll.textContent = String(state.previewConsoleEntries.length);
  dom.pcountWarn.textContent = String(warn);
  dom.pcountError.textContent = String(err);

  const badgeCount = err + warn;
  dom.previewConsoleBadge.hidden = badgeCount === 0;
  dom.previewConsoleBadge.textContent = String(badgeCount);

  renderConsoleList(
    state.previewConsoleEntries,
    state.previewConsoleFilter,
    dom.previewConsoleOutput,
    'No preview console messages yet.'
  );
}

function evaluateConsoleExpression(channel, rawCode) {
  const code = rawCode.trim();
  if (!code) return;
  state.consoleHistory.push(code);
  state.consoleHistoryIndex = state.consoleHistory.length;
  addConsoleEntry(channel, 'info', `> ${code}`);

  const iframe = channel === 'preview' ? dom.previewIframe : dom.jsRunnerIframe;
  if (!iframe || !iframe.contentWindow) {
    addConsoleEntry(channel, 'warn', 'Run a file first to evaluate expressions in that sandbox.');
    return;
  }
  iframe.contentWindow.postMessage({ source: 'nxtcode-console-eval', channel, code }, '*');
}

/* --------------------------------------------------------------------------
   17. Layout, Drawers, Resizers & Virtual Keyboard Handling
   -------------------------------------------------------------------------- */

function applyLayoutState() {
  const corePanels = new Set(['explorer', 'search', 'extensions', 'settings']);
  const isExtPanel = typeof state.layout.activePanel === 'string' && state.layout.activePanel.startsWith('ext:');
  if (!corePanels.has(state.layout.activePanel) && !isExtPanel) {
    state.layout.activePanel = 'explorer';
  }
  document.querySelectorAll('.activity-btn[data-panel]').forEach((btn) => {
    const active = btn.getAttribute('data-panel') === state.layout.activePanel && !state.layout.sidebarCollapsed;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  document.querySelectorAll('.panel-view').forEach((view) => {
    view.classList.toggle('is-active', view.id === `panel-${state.layout.activePanel}`);
  });

  dom.sidePanel.classList.toggle('is-collapsed', Boolean(state.layout.sidebarCollapsed));
  dom.resizerSidebar.hidden = Boolean(state.layout.sidebarCollapsed);

  if (window.innerWidth > 820) {
    dom.sidePanel.style.width = `${state.layout.sidebarWidth}px`;
  } else {
    dom.sidePanel.style.width = '';
  }

  // Full-Screen Preview Workspace (hide ALL editor chrome via app-shell class)
  const previewOpen = Boolean(state.layout.previewOpen);
  if (dom.appShell) {
    dom.appShell.classList.toggle('is-preview-open', previewOpen);
  }
  dom.previewWorkspace.hidden = !previewOpen;
  if (previewOpen) {
    window.requestAnimationFrame(applyDevicePreviewLayout);
  }

  // Preview Bottom Console Panel
  dom.previewConsolePanel.hidden = !state.layout.previewConsoleOpen;
  dom.resizerPreviewConsole.hidden = !state.layout.previewConsoleOpen;
  dom.btnPreviewConsole.classList.toggle('is-active', Boolean(state.layout.previewConsoleOpen));
  dom.btnPreviewConsole.setAttribute('aria-pressed', String(Boolean(state.layout.previewConsoleOpen)));
  if (state.layout.previewConsoleOpen && window.innerWidth > 820) {
    dom.previewConsolePanel.style.height = `${state.layout.previewConsoleHeight}px`;
  } else {
    dom.previewConsolePanel.style.height = '';
  }

  // Tabbed Problems, Console, Output & Debug Drawer (Editor Mode)
  const showEditorConsole = Boolean(state.layout.consoleOpen) && !previewOpen;
  const validTabs = ['problems', 'console', 'output', 'debug'];
  const activeBottomTab = validTabs.includes(state.layout.bottomTab) ? state.layout.bottomTab : 'console';
  dom.consoleDrawer.hidden = !showEditorConsole;
  dom.resizerConsole.hidden = !showEditorConsole;
  dom.consoleDrawer.classList.toggle('is-expanded', Boolean(state.layout.consoleExpanded));
  dom.btnToggleConsoleTab.classList.toggle('is-active', showEditorConsole);

  const tabMap = [
    [dom.tabProblems, 'problems'],
    [dom.tabConsole, 'console'],
    [dom.tabOutput, 'output'],
    [dom.tabDebug, 'debug'],
  ];
  for (const [el, name] of tabMap) {
    if (!el) continue;
    const isAct = activeBottomTab === name;
    el.classList.toggle('is-active', isAct);
    el.setAttribute('aria-selected', String(isAct));
  }
  if (dom.problemsBody) dom.problemsBody.hidden = activeBottomTab !== 'problems';
  if (dom.consoleBody) dom.consoleBody.hidden = activeBottomTab !== 'console';
  if (dom.outputBody) dom.outputBody.hidden = activeBottomTab !== 'output';
  if (dom.debugBody) dom.debugBody.hidden = activeBottomTab !== 'debug';
  if (dom.problemsFiltersGroup) dom.problemsFiltersGroup.hidden = activeBottomTab !== 'problems';
  if (dom.consoleFiltersGroup) dom.consoleFiltersGroup.hidden = activeBottomTab !== 'console';
  if (dom.consoleContextLabel) dom.consoleContextLabel.hidden = activeBottomTab !== 'console';
  if (dom.btnConsoleClear) dom.btnConsoleClear.hidden = activeBottomTab === 'problems';

  if (dom.btnConsoleRerun) {
    const activeNode = state.workspace.activeFileId ? state.workspace.nodes[state.workspace.activeFileId] : null;
    const isRunnableJs = Boolean(activeNode && RUNNABLE_JS_EXTENSIONS.has(getExtension(activeNode.name)));
    dom.btnConsoleRerun.hidden = !(activeBottomTab === 'console' && isRunnableJs);
  }

  if (showEditorConsole && activeBottomTab === 'problems') {
    renderProblemsPanel();
  } else if (showEditorConsole && activeBottomTab === 'output') {
    renderOutputLog();
  } else if (showEditorConsole && activeBottomTab === 'debug') {
    renderDebugLog();
  }
  if (showEditorConsole && !state.layout.consoleExpanded && window.innerWidth > 820) {
    dom.consoleDrawer.style.height = `${state.layout.consoleHeight}px`;
  }

  renderSymbolsToolbar();
  scheduleSelectionToolbarUpdate();

  if (state.editor && !state.layout.previewOpen) {
    window.requestAnimationFrame(() => state.editor.layout());
  }
}

function setActiveSidebarPanel(panelName) {
  if (window.innerWidth <= 820) {
    if (state.layout.activePanel === panelName && dom.workspace.classList.contains('is-drawer-open')) {
      setMobileDrawerOpen(false);
      return;
    }
    state.layout.activePanel = panelName;
    state.layout.sidebarCollapsed = false;
    setMobileDrawerOpen(true);
  } else {
    if (state.layout.activePanel === panelName && !state.layout.sidebarCollapsed) {
      state.layout.sidebarCollapsed = true;
    } else {
      state.layout.activePanel = panelName;
      state.layout.sidebarCollapsed = false;
    }
  }
  persistLayout();
  applyLayoutState();

  if (panelName === 'search' && !state.layout.sidebarCollapsed) {
    window.requestAnimationFrame(() => dom.searchInput.focus());
  }
  if (panelName === 'settings') updateStorageMeter();
}

function setMobileDrawerOpen(isOpen) {
  dom.workspace.classList.toggle('is-drawer-open', isOpen);
  dom.drawerBackdrop.hidden = !isOpen;
  dom.mobileMenuBtn.setAttribute('aria-expanded', String(isOpen));
}

function setupViewportHeightSync() {
  // Keeps toolbars & bottom console visible above Android virtual keyboard AND tracks real keyboard state
  const updateHeight = () => {
    const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    if (!state.interaction.baseViewportHeight || h > state.interaction.baseViewportHeight) {
      state.interaction.baseViewportHeight = h;
    }
    const kbNowOpen = (state.interaction.baseViewportHeight - h) > 120;
    state.interaction.keyboardOpen = kbNowOpen;
    if (kbNowOpen) {
      // Keep the application layout viewport at its pre-keyboard height. Android's
      // visual viewport shrinks when the IME opens; resizing the shell here also
      // resized the editor watermark and caused it to jump.
      setEditorInputMode('text');
    } else {
      document.documentElement.style.setProperty('--app-height', `${Math.round(h)}px`);
      if (state.editor && !state.layout.previewOpen) {
        window.requestAnimationFrame(() => state.editor.layout());
      }
    }
    scheduleSelectionToolbarUpdate();
  };
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', updateHeight);
  }
  window.addEventListener('resize', () => {
    // Re-baseline on orientation change when keyboard is likely closed
    const wChanged = Math.abs(window.innerWidth - (state._lastWinW || window.innerWidth)) > 120;
    state._lastWinW = window.innerWidth;
    if (wChanged) state.interaction.baseViewportHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    updateHeight();
  });
  state._lastWinW = window.innerWidth;
  updateHeight();
}

function setupResizers() {
  // Sidebar width
  dom.resizerSidebar.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dom.resizerSidebar.classList.add('is-dragging');
    const startX = e.clientX;
    const startWidth = dom.sidePanel.getBoundingClientRect().width;
    const onMove = (ev) => {
      state.layout.sidebarWidth = Math.round(Math.max(180, Math.min(480, startWidth + (ev.clientX - startX))));
      dom.sidePanel.style.width = `${state.layout.sidebarWidth}px`;
      if (state.editor) state.editor.layout();
    };
    const onUp = () => {
      dom.resizerSidebar.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      persistLayout();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // Editor Console drawer height
  dom.resizerConsole.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.layout.consoleExpanded = false;
    dom.consoleDrawer.classList.remove('is-expanded');
    dom.resizerConsole.classList.add('is-dragging');
    const startY = e.clientY;
    const startH = dom.consoleDrawer.getBoundingClientRect().height;
    const maxH = Math.round(window.innerHeight * 0.7);
    const onMove = (ev) => {
      state.layout.consoleHeight = Math.round(Math.max(110, Math.min(maxH, startH - (ev.clientY - startY))));
      dom.consoleDrawer.style.height = `${state.layout.consoleHeight}px`;
      if (state.editor) state.editor.layout();
    };
    const onUp = () => {
      dom.resizerConsole.classList.remove('is-dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      persistLayout();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });

  // Preview Console drawer height
  dom.resizerPreviewConsole.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    dom.resizerPreviewConsole.classList.add('is-dragging');
    dom.previewIframe.style.pointerEvents = 'none';
    const startY = e.clientY;
    const startH = dom.previewConsolePanel.getBoundingClientRect().height;
    const maxH = Math.round(window.innerHeight * 0.65);
    const onMove = (ev) => {
      state.layout.previewConsoleHeight = Math.round(Math.max(120, Math.min(maxH, startH - (ev.clientY - startY))));
      dom.previewConsolePanel.style.height = `${state.layout.previewConsoleHeight}px`;
    };
    const onUp = () => {
      dom.resizerPreviewConsole.classList.remove('is-dragging');
      dom.previewIframe.style.pointerEvents = '';
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      persistLayout();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  });
}

/* --------------------------------------------------------------------------
   18. Top Menus, Context Menu & Mobile Actions Menu
   -------------------------------------------------------------------------- */

function triggerEditorAction(actionId) {
  if (!state.editor || !state.workspace.activeFileId) {
    showToast('Open a file first to run editor actions.', 'warning', 2000);
    return;
  }
  state.editor.focus();
  state.editor.trigger('nxtcode-menu', actionId, null);
  window.requestAnimationFrame(() => updateUndoRedoState());
}

function extractDocumentSymbols(model) {
  if (!model) return [];
  const langId = model.getLanguageId();
  const lines = model.getLinesContent();
  const symbols = [];
  const add = (label, detail, line) => symbols.push({ label, detail, line });

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const line = raw.trim();
    if (!line) return;

    if (langId === 'javascript' || langId === 'typescript') {
      let m;
      if ((m = line.match(/^(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_$][\w$]*)/))) {
        add(m[1], 'function', lineNum);
      } else if ((m = line.match(/^(?:export\s+)?class\s+([a-zA-Z_$][\w$]*)/))) {
        add(m[1], 'class', lineNum);
      } else if ((m = line.match(/^(?:export\s+)?(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>/))) {
        add(m[1], 'arrow fn', lineNum);
      } else if (langId === 'typescript' && (m = line.match(/^(?:export\s+)?(?:interface|type)\s+([a-zA-Z_$][\w$]*)/))) {
        add(m[1], 'type', lineNum);
      }
    } else if (langId === 'css') {
      if (/^@media\b/.test(line)) add(line.replace(/\{.*/, '').trim(), 'media', lineNum);
      else if (/^@keyframes\s+([\w-]+)/.test(line)) add(line.replace(/\{.*/, '').trim(), 'keyframes', lineNum);
      else if (/^([.#a-zA-Z:[\]][^{};]+)\{\s*$/.test(line)) add(line.replace(/\{\s*$/, '').trim(), 'selector', lineNum);
    } else if (langId === 'html') {
      let m;
      if ((m = line.match(/<(h[1-6])\b[^>]*>([^<]+)/i))) add(`${m[1].toUpperCase()}: ${m[2].trim()}`, 'heading', lineNum);
      else if ((m = line.match(/<([a-zA-Z][\w-]*)\b[^>]*\bid=["']([^"']+)["']/i))) add(`<${m[1]}#${m[2]}>`, 'id', lineNum);
    } else if (langId === 'xml') {
      let m;
      if ((m = line.match(/<([a-zA-Z][\w:-]*)\b[^>]*\bid=["']([^"']+)["']/))) add(`<${m[1]}#${m[2]}>`, 'svg id', lineNum);
      else if ((m = line.match(/<(g|defs|linearGradient|radialGradient|clipPath|symbol)\b/))) add(`<${m[1]}>`, 'svg', lineNum);
    } else if (langId === 'markdown') {
      const m = line.match(/^(#{1,6})\s+(.+)/);
      if (m) add(m[2].trim(), `H${m[1].length}`, lineNum);
    } else if (langId === 'python') {
      const m = line.match(/^(?:async\s+)?(def|class)\s+([a-zA-Z_][\w]*)/);
      if (m) add(m[2], m[1], lineNum);
    } else if (langId === 'java' || langId === 'c' || langId === 'cpp') {
      let m;
      if ((m = line.match(/^(?:public|private|protected)?\s*(?:class|interface|struct)\s+([a-zA-Z_][\w]*)/))) {
        add(m[1], 'type', lineNum);
      } else if ((m = line.match(/(?:void|int|double|float|char|bool|String|auto|static)\s+([a-zA-Z_][\w]*)\s*\(/))) {
        add(m[1], 'function', lineNum);
      }
    }
  });
  return symbols;
}

function getCommandDefinitions() {
  const hasFile = Boolean(state.workspace.activeFileId);
  return [
    { label: 'File: New File', sub: 'Ctrl+N', action: () => openCreateNodeModal('file') },
    { label: 'File: New Folder', sub: 'Workspace', action: () => openCreateNodeModal('folder') },
    { label: 'File: Quick Open...', sub: 'Ctrl+P', action: () => openPalette('files') },
    { label: 'File: Save Active File', sub: 'Ctrl+S', action: saveActiveFile },
    { label: 'File: Save All Files', sub: 'Ctrl+Shift+S', action: saveAllFiles },
    { label: 'File: Download Project ZIP', sub: 'Export', action: downloadProjectZip },
    { label: 'Preview: Full-Screen Live Preview', sub: 'Run', action: handleRunButton },
    { label: 'Preview: Floating Live Preview', sub: 'Hold Run 3s', action: () => openFloatingPreview() },
    { label: 'Editor: Format Document', sub: 'Shift+Alt+F', disabled: !hasFile, action: () => runSmartFormat('document') },
    { label: 'Editor: Format Selection', sub: 'Format', disabled: !hasFile, action: () => runSmartFormat('selection') },
    { label: 'Editor: Find', sub: 'Ctrl+F', disabled: !hasFile, action: () => triggerEditorAction('actions.find') },
    { label: 'Editor: Replace', sub: 'Ctrl+H', disabled: !hasFile, action: () => triggerEditorAction('editor.action.startFindReplaceAction') },
    { label: 'Editor: Go to Line...', sub: 'Ctrl+G', disabled: !hasFile, action: openGoToLineModal },
    { label: 'Editor: Go to Symbol (Outline)...', sub: 'Ctrl+Shift+O', disabled: !hasFile, action: () => openPalette('outline') },
    { label: 'Editor: Go to Definition', sub: 'F12', disabled: !hasFile, action: () => triggerEditorAction('editor.action.revealDefinition') },
    { label: 'Editor: Rename Symbol', sub: 'F2', disabled: !hasFile, action: () => triggerEditorAction('editor.action.rename') },
    { label: 'Editor: Toggle Line Comment', sub: 'Ctrl+/', disabled: !hasFile, action: toggleCommentForActiveFile },
    { label: 'Editor: Toggle Block Comment', sub: 'Shift+Alt+A', disabled: !hasFile, action: () => triggerEditorAction('editor.action.blockComment') },
    { label: 'Editor: Duplicate Line Down', sub: 'Shift+Alt+Down', disabled: !hasFile, action: () => triggerEditorAction('editor.action.copyLinesDownAction') },
    { label: 'Editor: Move Line Up', sub: 'Alt+Up', disabled: !hasFile, action: () => triggerEditorAction('editor.action.moveLinesUpAction') },
    { label: 'Editor: Move Line Down', sub: 'Alt+Down', disabled: !hasFile, action: () => triggerEditorAction('editor.action.moveLinesDownAction') },
    { label: 'Editor: Delete Line', sub: 'Ctrl+Shift+K', disabled: !hasFile, action: () => triggerEditorAction('editor.action.deleteLines') },
    { label: 'Editor: Select Full Line', sub: 'Selection', disabled: !hasFile, action: () => handleClipboardAction('selectLine') },
    { label: 'Editor: Select Next Occurrence', sub: 'Ctrl+D', disabled: !hasFile, action: () => handleMultiCursorAction('next') },
    { label: 'Editor: Select All Occurrences', sub: 'Ctrl+Shift+L', disabled: !hasFile, action: () => handleMultiCursorAction('all') },
    { label: 'Editor: Toggle Multi-Cursor Tap Mode', sub: 'Multi-Cursor', disabled: !hasFile, action: () => setMultiCursorMode(!state.multiCursorMode, true) },
    { label: 'Editor: Add Cursor Above', sub: 'Multi-Cursor', disabled: !hasFile, action: () => handleMultiCursorAction('above') },
    { label: 'Editor: Add Cursor Below', sub: 'Multi-Cursor', disabled: !hasFile, action: () => handleMultiCursorAction('below') },
    { label: 'Editor: Fold All Regions', sub: 'Code Folding', disabled: !hasFile, action: () => triggerEditorAction('editor.foldAll') },
    { label: 'Editor: Unfold All Regions', sub: 'Code Folding', disabled: !hasFile, action: () => triggerEditorAction('editor.unfoldAll') },
    { label: 'Editor: Color Picker...', sub: 'Color', disabled: !hasFile, action: () => openColorPicker() },
    { label: 'View: Toggle Word Wrap', sub: state.settings.wordWrap === 'on' ? 'ON' : 'OFF', action: () => { state.settings.wordWrap = state.settings.wordWrap === 'on' ? 'off' : 'on'; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
    { label: 'View: Toggle Minimap', sub: state.settings.minimap ? 'ON' : 'OFF', action: () => { state.settings.minimap = !state.settings.minimap; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
    { label: 'View: Toggle Multi-Cursor Toolbar', sub: shouldShowMultiCursorBar() ? 'ON' : 'OFF', action: () => { state.layout.multicursorBarOverride = !shouldShowMultiCursorBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
    { label: 'View: Toggle Symbols Toolbar', sub: shouldShowSymbolsBar() ? 'ON' : 'OFF', action: () => { state.layout.symbolsBarOverride = !shouldShowSymbolsBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
    { label: 'View: Open Problems Panel', sub: 'Diagnostics', action: () => openBottomPanel('problems') },
    { label: 'View: Toggle Console Panel', sub: 'Ctrl+`', action: () => { state.layout.previewOpen = false; state.layout.bottomTab = 'console'; state.layout.consoleOpen = !state.layout.consoleOpen; persistLayout(); applyLayoutState(); } },
    { label: 'View: Keyboard Shortcuts', sub: 'Help', action: openShortcutsModal },
  ].filter((c) => !c.disabled);
}

function openPalette(mode = 'files') {
  if (mode === 'outline' && (!state.editor || !state.editor.getModel())) {
    showToast('Open a file first to view its Outline.', 'warning', 2000);
    return;
  }
  closeAllMenus();
  closeContextMenu();
  closeColorPicker();
  closeLineActionMenu();
  state.palette.open = true;
  state.palette.mode = mode;
  state.palette.selectedIndex = 0;

  dom.palettePrefix.textContent = mode === 'outline' ? '@' : mode === 'commands' ? '>' : '';
  dom.paletteInput.value = '';
  dom.paletteInput.placeholder = mode === 'outline'
    ? 'Jump to symbol in active file...'
    : mode === 'commands'
    ? 'Command Palette — type a command...'
    : 'Quick Open — files, or type > for commands...';

  dom.paletteOverlay.hidden = false;
  renderPaletteResults();
  window.requestAnimationFrame(() => dom.paletteInput.focus());
}

function closePalette() {
  state.palette.open = false;
  state.palette.items = [];
  dom.paletteOverlay.hidden = true;
}

function renderPaletteResults() {
  const rawQuery = dom.paletteInput.value.trim();
  let effectiveMode = state.palette.mode;
  let query = rawQuery.toLowerCase();
  if (effectiveMode === 'files' && rawQuery.startsWith('>')) {
    effectiveMode = 'commands';
    query = rawQuery.slice(1).trim().toLowerCase();
  }
  let items = [];

  if (effectiveMode === 'commands') {
    items = getCommandDefinitions()
      .filter((cmd) => !query || cmd.label.toLowerCase().includes(query) || (cmd.sub && cmd.sub.toLowerCase().includes(query)));
  } else if (effectiveMode === 'files') {
    const allFiles = getAllFiles();
    const recentOrder = new Map((state.layout.recentFileIds || []).map((id, idx) => [id, idx]));
    items = allFiles
      .map((f) => {
        const rel = getRelativePathFromRoot(f.id) || f.name;
        const isRecent = recentOrder.has(f.id);
        return {
          label: f.name,
          sub: isRecent && !query ? `Recent · ${rel}` : rel,
          score: query
            ? (f.name.toLowerCase().includes(query) ? 2 : rel.toLowerCase().includes(query) ? 1 : 0)
            : (isRecent ? 100 - recentOrder.get(f.id) : 1),
          action: () => openFile(f.id, true),
        };
      })
      .filter((it) => it.score > 0)
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  } else {
    const model = state.editor ? state.editor.getModel() : null;
    items = extractDocumentSymbols(model)
      .filter((sym) => !query || sym.label.toLowerCase().includes(query) || sym.detail.toLowerCase().includes(query))
      .map((sym) => ({
        label: sym.label,
        sub: `${sym.detail} · Ln ${sym.line}`,
        action: () => {
          if (!state.editor) return;
          state.editor.revealLineInCenter(sym.line);
          state.editor.setPosition({ lineNumber: sym.line, column: 1 });
          state.editor.focus();
        },
      }));
  }

  state.palette.items = items;
  if (state.palette.selectedIndex >= items.length) state.palette.selectedIndex = 0;

  dom.paletteResults.innerHTML = '';
  if (items.length === 0) {
    const msg = effectiveMode === 'outline'
      ? 'No symbols found in this file.'
      : effectiveMode === 'commands'
      ? 'No matching commands found.'
      : 'No matching files found.';
    dom.paletteResults.innerHTML = `<div class="palette-empty">${msg}</div>`;
    return;
  }

  items.forEach((item, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `palette-item${idx === state.palette.selectedIndex ? ' is-selected' : ''}`;
    btn.setAttribute('role', 'option');
    btn.innerHTML = `
      <span class="palette-item-left"><span class="palette-item-name">${escapeHtml(item.label)}</span></span>
      <span class="palette-item-sub">${escapeHtml(item.sub)}</span>
    `;
    btn.addEventListener('click', () => {
      closePalette();
      item.action();
    });
    dom.paletteResults.appendChild(btn);
  });
}

function getMenuDefinitions() {
  const hasActiveFile = Boolean(state.workspace.activeFileId);
  const activeNode = hasActiveFile ? state.workspace.nodes[state.workspace.activeFileId] : null;
  const activeExt = activeNode ? getExtension(activeNode.name) : '';
  const isJsActive = activeExt === 'js' || activeExt === 'mjs';
  const htmlFiles = getAllHtmlFiles();
  const model = state.editor ? state.editor.getModel() : null;
  const canUndo = Boolean(model && typeof model.canUndo === 'function' && model.canUndo());
  const canRedo = Boolean(model && typeof model.canRedo === 'function' && model.canRedo());

  return {
    file: [
      { label: 'New File', shortcut: 'Ctrl+N', action: () => openCreateNodeModal('file') },
      { label: 'New Folder', action: () => openCreateNodeModal('folder') },
      { label: 'Quick Open File...', shortcut: 'Ctrl+P', action: () => openPalette('files') },
      { type: 'sep' },
      { label: 'Save', shortcut: 'Ctrl+S', disabled: !hasActiveFile, action: saveActiveFile },
      { label: 'Save All', shortcut: 'Ctrl+Shift+S', action: saveAllFiles },
      { type: 'sep' },
      { label: 'Import File(s)...', shortcut: 'Ctrl+O', action: triggerImportFiles },
      { label: 'Export Active File', disabled: !hasActiveFile, action: () => exportSingleFile(state.workspace.activeFileId) },
      { label: 'Download Project ZIP', action: downloadProjectZip },
      { type: 'sep' },
      { label: 'Reset Default Project', action: resetWorkspace },
    ],
    edit: [
      { label: 'Undo', shortcut: 'Ctrl+Z', disabled: !canUndo, action: () => { triggerEditorAction('undo'); updateUndoRedoState(); } },
      { label: 'Redo', shortcut: 'Ctrl+Y', disabled: !canRedo, action: () => { triggerEditorAction('redo'); updateUndoRedoState(); } },
      { type: 'sep' },
      { label: 'Copy', shortcut: 'Ctrl+C', disabled: !hasActiveFile, action: () => handleClipboardAction('copy') },
      { label: 'Cut', shortcut: 'Ctrl+X', disabled: !hasActiveFile, action: () => handleClipboardAction('cut') },
      { label: 'Paste', shortcut: 'Ctrl+V', disabled: !hasActiveFile, action: () => handleClipboardAction('paste') },
      { label: 'Select All', shortcut: 'Ctrl+A', disabled: !hasActiveFile, action: () => handleClipboardAction('selectAll') },
      { type: 'sep' },
      { label: 'Color Picker...', disabled: !hasActiveFile, action: () => openColorPicker() },
      { type: 'sep' },
      { label: 'Find', shortcut: 'Ctrl+F', disabled: !hasActiveFile, action: () => triggerEditorAction('actions.find') },
      { label: 'Replace', shortcut: 'Ctrl+H', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.startFindReplaceAction') },
      { label: 'Go to Line...', shortcut: 'Ctrl+G', disabled: !hasActiveFile, action: openGoToLineModal },
      { label: 'Go to Symbol (Outline)...', shortcut: 'Ctrl+Shift+O', disabled: !hasActiveFile, action: () => openPalette('outline') },
      { label: 'Go to Definition', shortcut: 'F12', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.revealDefinition') },
      { label: 'Rename Symbol', shortcut: 'F2', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.rename') },
      { type: 'sep' },
      { label: 'Command Palette...', shortcut: 'Ctrl+Shift+P', action: () => openPalette('commands') },
      { label: 'Select Next Occurrence', shortcut: 'Ctrl+D', disabled: !hasActiveFile, action: () => handleMultiCursorAction('next') },
      { label: 'Select All Occurrences', shortcut: 'Ctrl+Shift+L', disabled: !hasActiveFile, action: () => handleMultiCursorAction('all') },
      { type: 'sep' },
      { label: 'Toggle Line Comment', shortcut: 'Ctrl+/', disabled: !hasActiveFile, action: toggleCommentForActiveFile },
      { label: 'Toggle Block Comment', shortcut: 'Shift+Alt+A', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.blockComment') },
      { label: 'Format Document', shortcut: 'Shift+Alt+F', disabled: !hasActiveFile, action: () => runSmartFormat('document') },
      { label: 'Format Selection', disabled: !hasActiveFile, action: () => runSmartFormat('selection') },
      { label: 'Duplicate Line', shortcut: 'Shift+Alt+↓', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.copyLinesDownAction') },
      { label: 'Move Line Up', shortcut: 'Alt+↑', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.moveLinesUpAction') },
      { label: 'Move Line Down', shortcut: 'Alt+↓', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.moveLinesDownAction') },
      { label: 'Delete Line', shortcut: 'Ctrl+Shift+K', disabled: !hasActiveFile, action: () => triggerEditorAction('editor.action.deleteLines') },
    ],
    view: [
      { label: 'Command Palette...', shortcut: 'Ctrl+Shift+P', action: () => openPalette('commands') },
      { label: 'Quick Open File...', shortcut: 'Ctrl+P', action: () => openPalette('files') },
      { label: 'Outline / Symbols...', shortcut: 'Ctrl+Shift+O', disabled: !hasActiveFile, action: () => openPalette('outline') },
      { type: 'sep' },
      { label: 'Explorer', checked: state.layout.activePanel === 'explorer' && !state.layout.sidebarCollapsed, action: () => setActiveSidebarPanel('explorer') },
      { label: 'Search', checked: state.layout.activePanel === 'search' && !state.layout.sidebarCollapsed, action: () => setActiveSidebarPanel('search') },
      { label: 'Settings', checked: state.layout.activePanel === 'settings' && !state.layout.sidebarCollapsed, action: () => setActiveSidebarPanel('settings') },
      { type: 'sep' },
      { label: 'Toggle Sidebar', checked: !state.layout.sidebarCollapsed, action: () => { state.layout.sidebarCollapsed = !state.layout.sidebarCollapsed; persistLayout(); applyLayoutState(); } },
      { label: 'Multi-Cursor Toolbar', checked: shouldShowMultiCursorBar(), action: () => { state.layout.multicursorBarOverride = !shouldShowMultiCursorBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
      { label: 'Symbols Toolbar', checked: shouldShowSymbolsBar(), action: () => { state.layout.symbolsBarOverride = !shouldShowSymbolsBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
      { label: 'Problems Panel', checked: state.layout.consoleOpen && state.layout.bottomTab === 'problems' && !state.layout.previewOpen, action: () => openBottomPanel('problems') },
      { label: 'Output Panel', checked: state.layout.consoleOpen && state.layout.bottomTab === 'output' && !state.layout.previewOpen, action: () => openBottomPanel('output') },
      { label: 'Console Panel', shortcut: 'Ctrl+`', checked: state.layout.consoleOpen && state.layout.bottomTab === 'console' && !state.layout.previewOpen, action: () => { state.layout.previewOpen = false; state.layout.bottomTab = 'console'; state.layout.consoleOpen = !state.layout.consoleOpen; persistLayout(); applyLayoutState(); } },
      { label: 'Source Control (Git)...', action: () => window.NXTUpgrade?.openSourceControlModal?.() },
      { label: 'Terminal Capabilities...', action: () => window.NXTUpgrade?.openTerminalInfoModal?.() },
      { type: 'sep' },
      { label: 'Word Wrap', checked: state.settings.wordWrap === 'on', action: () => { state.settings.wordWrap = state.settings.wordWrap === 'on' ? 'off' : 'on'; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
      { label: 'Minimap', checked: state.settings.minimap, action: () => { state.settings.minimap = !state.settings.minimap; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
      { label: 'Inline Color Previews', checked: state.settings.colorPreviews, action: () => { state.settings.colorPreviews = !state.settings.colorPreviews; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
      { label: 'Auto-Close HTML Tags', checked: state.settings.autoCloseHtmlTags, action: () => { state.settings.autoCloseHtmlTags = !state.settings.autoCloseHtmlTags; syncSettingsUI(); persistSettings(); } },
    ],
    run: [
      { label: 'Run Project / Preview', action: handleRunButton },
      { label: 'Open Floating Live Preview', shortcut: 'Hold Run 3s', action: () => openFloatingPreview() },
      { label: 'Run Active JS in Console', disabled: !isJsActive, action: () => activeNode && runStandaloneJs(activeNode) },
      { label: 'Choose HTML Entry File...', disabled: htmlFiles.length <= 1, action: openHtmlEntryChooserModal },
      { type: 'sep' },
      { label: 'Clear Console', action: () => { clearEditorConsole(); clearPreviewConsole(); } },
      { label: 'Focus Console Input', action: () => { state.layout.previewOpen ? (state.layout.previewConsoleOpen = true) : (state.layout.consoleOpen = true); persistLayout(); applyLayoutState(); } },
      { type: 'sep' },
      { label: 'Auto-Refresh Preview', checked: state.settings.previewAutoRefresh, action: () => { state.settings.previewAutoRefresh = !state.settings.previewAutoRefresh; syncSettingsUI(); persistSettings(); } },
    ],
    settings: [
      { label: 'Open Editor Settings', action: () => { state.layout.activePanel = 'settings'; state.layout.sidebarCollapsed = false; persistLayout(); applyLayoutState(); updateStorageMeter(); } },
      { label: 'Keyboard Shortcuts', action: openShortcutsModal },
      { label: 'Browser Storage Info', action: openStorageModal },
      { type: 'sep' },
      { label: 'About NXT Code Editor', action: openAboutModal },
    ],
  };
}

function renderMenuDropdown(menuRoot, items) {
  const dropdown = menuRoot.querySelector('.menu-dropdown');
  dropdown.innerHTML = '';
  for (const item of items) {
    if (item.type === 'sep') {
      const sep = document.createElement('div');
      sep.className = 'menu-separator';
      dropdown.appendChild(sep);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-item';
    btn.setAttribute('role', 'menuitem');
    if (item.disabled) btn.disabled = true;
    btn.innerHTML = `
      <span class="menu-item-left">
        <span class="menu-check">${item.checked ? '✓' : ''}</span>
        <span>${escapeHtml(item.label)}</span>
      </span>
      ${item.shortcut ? `<span class="menu-shortcut">${escapeHtml(item.shortcut)}</span>` : ''}
    `;
    btn.addEventListener('click', () => {
      closeAllMenus();
      if (!item.disabled && item.action) item.action();
    });
    dropdown.appendChild(btn);
  }
}

function closeAllMenus() {
  document.querySelectorAll('.menu-root.is-open').forEach((root) => {
    root.classList.remove('is-open');
    root.querySelector('.menu-trigger').setAttribute('aria-expanded', 'false');
  });
  state.activeMenu = null;
}

function setupMenus() {
  document.querySelectorAll('.menu-root').forEach((root) => {
    const key = root.getAttribute('data-menu');
    const trigger = root.querySelector('.menu-trigger');
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !root.classList.contains('is-open');
      closeAllMenus();
      closeContextMenu();
      if (willOpen) {
        renderMenuDropdown(root, getMenuDefinitions()[key] || []);
        root.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        state.activeMenu = key;
      }
    });
    trigger.addEventListener('mouseenter', () => {
      if (state.activeMenu && state.activeMenu !== key) {
        closeAllMenus();
        renderMenuDropdown(root, getMenuDefinitions()[key] || []);
        root.classList.add('is-open');
        trigger.setAttribute('aria-expanded', 'true');
        state.activeMenu = key;
      }
    });
  });

  // Mobile Actions Menu
  dom.mobileActionsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    closeAllMenus();
    const hasFile = Boolean(state.workspace.activeFileId);
    const model = state.editor ? state.editor.getModel() : null;
    const canUndo = Boolean(model && typeof model.canUndo === 'function' && model.canUndo());
    const canRedo = Boolean(model && typeof model.canRedo === 'function' && model.canRedo());
    const rect = dom.mobileActionsBtn.getBoundingClientRect();
    openCustomMenu(rect.right - 210, rect.bottom + 6, [
      { label: 'Command Palette...', action: () => openPalette('commands') },
      { label: 'Quick Open File...', action: () => openPalette('files') },
      { label: 'Outline / Symbols...', disabled: !hasFile, action: () => openPalette('outline') },
      { label: 'Floating Live Preview', action: () => openFloatingPreview() },
      { label: 'Color Picker...', disabled: !hasFile, action: () => openColorPicker() },
      { type: 'sep' },
      { label: 'Select Next Occurrence', disabled: !hasFile, action: () => handleMultiCursorAction('next') },
      { label: 'Select All Occurrences', disabled: !hasFile, action: () => handleMultiCursorAction('all') },
      { label: 'Rename Symbol', disabled: !hasFile, action: () => triggerEditorAction('editor.action.rename') },
      { type: 'sep' },
      { label: 'Undo', disabled: !canUndo, action: () => { triggerEditorAction('undo'); updateUndoRedoState(); } },
      { label: 'Redo', disabled: !canRedo, action: () => { triggerEditorAction('redo'); updateUndoRedoState(); } },
      { type: 'sep' },
      { label: 'Find', disabled: !hasFile, action: () => triggerEditorAction('actions.find') },
      { label: 'Replace', disabled: !hasFile, action: () => triggerEditorAction('editor.action.startFindReplaceAction') },
      { label: 'Go to Line...', disabled: !hasFile, action: openGoToLineModal },
      { type: 'sep' },
      { label: 'Toggle Line Comment', disabled: !hasFile, action: toggleCommentForActiveFile },
      { label: 'Toggle Block Comment', disabled: !hasFile, action: () => triggerEditorAction('editor.action.blockComment') },
      { label: 'Format Document', disabled: !hasFile, action: () => runSmartFormat('document') },
      { label: 'Format Selection', disabled: !hasFile, action: () => runSmartFormat('selection') },
      { label: 'Duplicate Line', disabled: !hasFile, action: () => triggerEditorAction('editor.action.copyLinesDownAction') },
      { label: 'Move Line Up', disabled: !hasFile, action: () => triggerEditorAction('editor.action.moveLinesUpAction') },
      { label: 'Move Line Down', disabled: !hasFile, action: () => triggerEditorAction('editor.action.moveLinesDownAction') },
      { label: 'Delete Line', disabled: !hasFile, action: () => triggerEditorAction('editor.action.deleteLines') },
      { type: 'sep' },
      { label: 'Toggle Word Wrap', action: () => { state.settings.wordWrap = state.settings.wordWrap === 'on' ? 'off' : 'on'; syncSettingsUI(); persistSettings(); applySettingsToMonaco(); } },
      { label: 'Toggle Multi-Cursor Bar', action: () => { state.layout.multicursorBarOverride = !shouldShowMultiCursorBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
      { label: 'Toggle Symbols Bar', action: () => { state.layout.symbolsBarOverride = !shouldShowSymbolsBar(); syncSettingsUI(); persistLayout(); applyLayoutState(); } },
      { label: 'Open Problems Panel', action: () => openBottomPanel('problems') },
      { label: 'Clear Console', action: () => { clearEditorConsole(); clearPreviewConsole(); } },
    ]);
  });

  document.addEventListener('click', () => {
    closeAllMenus();
    closeContextMenu();
  });
}

function runSmartFormat(mode = 'document') {
  if (!state.editor || !state.editor.getModel()) {
    showToast('Open a file first to format.', 'warning', 1800);
    return;
  }
  const model = state.editor.getModel();
  const lang = model.getLanguageId();
  const supported = new Set(['html', 'css', 'javascript', 'typescript', 'json', 'xml']);
  if (!supported.has(lang)) {
    const msg = `Formatting is not available for ${lang.toUpperCase()} files yet.`;
    logOutput('warn', msg);
    showToast(msg, 'info', 2600);
    return;
  }
  if (mode === 'selection') {
    const sel = state.editor.getSelection();
    if (!sel || sel.isEmpty()) {
      showToast('Select text first to format selection.', 'info', 2000);
      return;
    }
    triggerEditorAction('editor.action.formatSelection');
    logOutput('info', `Formatted selection (${lang.toUpperCase()}).`);
  } else {
    triggerEditorAction('editor.action.formatDocument');
    logOutput('info', `Formatted document (${lang.toUpperCase()}).`);
  }
  window.setTimeout(() => updateUndoRedoState(), 80);
}

function openCustomMenu(x, y, items) {
  dom.contextMenu.innerHTML = '';
  for (const item of items) {
    if (item.type === 'sep') {
      const sep = document.createElement('div');
      sep.className = 'menu-separator';
      dom.contextMenu.appendChild(sep);
      continue;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-item';
    if (item.disabled) btn.disabled = true;
    btn.innerHTML = `<span>${escapeHtml(item.label)}</span>`;
    btn.addEventListener('click', () => {
      closeContextMenu();
      if (!item.disabled && item.action) item.action();
    });
    dom.contextMenu.appendChild(btn);
  }
  dom.contextMenu.hidden = false;
  const menuW = dom.contextMenu.offsetWidth || 196;
  const menuH = dom.contextMenu.offsetHeight || 220;
  dom.contextMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menuW - 8))}px`;
  dom.contextMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menuH - 8))}px`;
}

function duplicateFileNode(fileId) {
  const src = state.workspace.nodes[fileId];
  if (!src || src.type !== 'file') return;
  const dotIdx = src.name.lastIndexOf('.');
  const base = dotIdx > 0 ? src.name.slice(0, dotIdx) : src.name;
  const ext = dotIdx > 0 ? src.name.slice(dotIdx) : '';
  let candidate = `${base} copy${ext}`;
  let idx = 2;
  while (validateSiblingName(src.parentId, candidate)) {
    candidate = `${base} copy ${idx}${ext}`;
    idx += 1;
  }
  const newId = generateId('file');
  const now = Date.now();
  state.workspace.nodes[newId] = {
    id: newId,
    name: candidate,
    type: 'file',
    parentId: src.parentId,
    content: getLiveContent(src.id),
    createdAt: now,
    updatedAt: now,
  };
  persistWorkspace();
  renderFileTree();
  openFile(newId, true);
  logOutput('info', `Duplicated ${src.name} → ${candidate}`);
  showToast(`Duplicated as ${candidate}`, 'success', 2000);
}

function openFindReplaceProjectModal() {
  openModal({
    title: 'Find & Replace Across Files',
    bodyHtml: `
      <div class="fr-grid">
        <div class="modal-field">
          <label class="modal-label" for="fr-find-input">Find</label>
          <input id="fr-find-input" class="modal-input" type="text" placeholder="Text to find..." />
        </div>
        <div class="modal-field">
          <label class="modal-label" for="fr-replace-input">Replace with</label>
          <input id="fr-replace-input" class="modal-input" type="text" placeholder="Replacement text..." />
        </div>
        <div class="fr-options">
          <label><input type="checkbox" id="fr-match-case" /> Match case</label>
          <span id="fr-preview-count" class="pane-meta"></span>
        </div>
      </div>
    `,
    confirmLabel: 'Replace All',
    onOpen: () => {
      const fInp = document.getElementById('fr-find-input');
      const mc = document.getElementById('fr-match-case');
      const countEl = document.getElementById('fr-preview-count');
      const updateCount = () => {
        const q = fInp ? fInp.value : '';
        if (!q || !countEl) { if (countEl) countEl.textContent = ''; return; }
        const flags = mc && mc.checked ? 'g' : 'gi';
        const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);
        let hits = 0;
        let files = 0;
        for (const f of getProjectFileIndex().allFiles) {
          if (RASTER_IMAGE_EXTENSIONS.has(getExtension(f.name))) continue;
          const m = getLiveContent(f.id).match(re);
          if (m && m.length) { hits += m.length; files += 1; }
        }
        countEl.textContent = `${hits} match${hits === 1 ? '' : 'es'} in ${files} file${files === 1 ? '' : 's'}`;
      };
      if (fInp) { fInp.focus(); fInp.addEventListener('input', updateCount); }
      if (mc) mc.addEventListener('change', updateCount);
    },
    onConfirm: () => {
      const q = (document.getElementById('fr-find-input') || {}).value || '';
      const rep = (document.getElementById('fr-replace-input') || {}).value || '';
      const matchCase = Boolean((document.getElementById('fr-match-case') || {}).checked);
      if (!q) return false;
      const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'g' : 'gi');
      let total = 0;
      let changedFiles = 0;
      for (const f of getProjectFileIndex().allFiles) {
        if (RASTER_IMAGE_EXTENSIONS.has(getExtension(f.name))) continue;
        const orig = getLiveContent(f.id);
        const m = orig.match(re);
        if (!m || !m.length) continue;
        const next = orig.replace(re, rep);
        total += m.length;
        changedFiles += 1;
        f.content = next;
        f.updatedAt = Date.now();
        const model = state.models.get(f.id);
        if (model) {
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text: next }], () => null);
        }
        state.dirtyFiles.add(f.id);
      }
      persistWorkspace();
      renderTabs();
      logOutput('info', `Replaced ${total} occurrence(s) across ${changedFiles} file(s).`);
      showToast(`Replaced ${total} match${total === 1 ? '' : 'es'} in ${changedFiles} file${changedFiles === 1 ? '' : 's'}.`, total ? 'success' : 'info', 2600);
      return true;
    },
  });
}

function openRecentFilesModal() {
  const recents = (state.layout.recentFileIds || []).map((id) => state.workspace.nodes[id]).filter(Boolean);
  if (recents.length === 0) {
    showToast('No recent files yet.', 'info', 1800);
    return;
  }
  const rowsHtml = recents.map((f) => `
    <button type="button" class="html-chooser-item" data-recent-file-id="${escapeHtml(f.id)}">
      <span class="html-chooser-path">${escapeHtml(getRelativePathFromRoot(f.id) || f.name)}</span>
    </button>
  `).join('');
  openModal({
    title: 'Recent Files',
    bodyHtml: `<div class="html-chooser-list" id="recent-files-list">${rowsHtml}</div>`,
    confirmLabel: 'Close',
    cancelLabel: null,
    onOpen: () => {
      document.getElementById('recent-files-list')?.querySelectorAll('[data-recent-file-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          closeModal();
          openFile(btn.getAttribute('data-recent-file-id'), true);
        });
      });
    },
    onConfirm: () => true,
  });
}

function openRecentProjectsModal() {
  saveRecentProjectSnapshot();
  const projects = loadFromStorage(STORAGE_KEY_RECENT_PROJECTS, []);
  const list = Array.isArray(projects) ? projects : [];
  if (list.length === 0) {
    showToast('No recent projects recorded yet.', 'info', 2000);
    return;
  }
  const rowsHtml = list.map((p, idx) => `
    <button type="button" class="html-chooser-item${idx === 0 ? ' is-last-used' : ''}" data-recent-proj-idx="${idx}">
      <span class="html-chooser-path">${escapeHtml(p.name || 'Project')} · ${p.fileCount || 0} files</span>
      ${idx === 0 ? '<span class="html-chooser-tag">Current</span>' : ''}
    </button>
  `).join('');
  openModal({
    title: 'Recent Projects',
    bodyHtml: `<div class="html-chooser-list" id="recent-projects-list">${rowsHtml}</div>`,
    confirmLabel: 'Close',
    cancelLabel: null,
    onOpen: () => {
      document.getElementById('recent-projects-list')?.querySelectorAll('[data-recent-proj-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const i = Number(btn.getAttribute('data-recent-proj-idx'));
          const item = list[i];
          if (!item || !item.snapshot) {
            showToast('Snapshot unavailable for that project.', 'info', 2200);
            return;
          }
          closeModal();
          if (i === 0) return;
          state.workspace = item.snapshot;
          state.models.forEach((m) => m.dispose());
          state.models.clear();
          state.viewStates.clear();
          state.dirtyFiles.clear();
          persistWorkspace();
          renderFileTree();
          renderTabs();
          if (state.workspace.activeFileId) openFile(state.workspace.activeFileId, false);
          showToast(`Opened project ${item.name}`, 'success', 2200);
        });
      });
    },
    onConfirm: () => true,
  });
}

function openSettingsSection(sectionTitle) {
  setActiveSidebarPanel('settings');
  window.requestAnimationFrame(() => {
    const panel = document.getElementById('panel-settings');
    if (!panel) return;
    const headings = Array.from(panel.querySelectorAll('.settings-heading'));
    const match = headings.find((h) => h.textContent.trim().toLowerCase() === String(sectionTitle || '').toLowerCase());
    if (match) match.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function openDocumentOutline() {
  openPalette('symbols');
}

function runGoToDefinition() {
  if (!state.editor || !state.editor.getModel()) return;
  triggerEditorAction('editor.action.revealDefinition');
}

function runRenameSymbol() {
  if (!state.editor || !state.editor.getModel()) return;
  triggerEditorAction('editor.action.rename');
}

function openVersionModal() {
  openModal({
    title: 'NXT Code Version',
    bodyHtml: `
      <div class="fr-grid">
        <div style="font-size:13px;color:var(--text-primary);font-weight:600;">NXT Code Editor</div>
        <div style="font-size:12px;color:var(--text-secondary);">Mobile-first code IDE powered by Monaco Editor with isolated HTML/CSS/JS live preview, responsive device frames, smart linking, and local workspace persistence.</div>
      </div>
    `,
    confirmLabel: 'Close',
    onConfirm: () => true,
  });
}

function openCreditsModal() {
  openModal({
    title: 'Credits',
    bodyHtml: `
      <div class="fr-grid" style="font-size:12.5px;color:var(--text-secondary);line-height:1.5;">
        <div><strong>NXT Code Editor</strong> — Built for fast, calm mobile & desktop coding.</div>
        <div><strong>Monaco Editor</strong> — Code editing engine, syntax highlighting, markers & language services.</div>
        <div><strong>JSZip</strong> — Client-side project ZIP import & export.</div>
      </div>
    `,
    confirmLabel: 'Close',
    onConfirm: () => true,
  });
}

function closeWorkspaceMenu() {
  state.menuNav.open = false;
  if (dom.workspaceMenu) dom.workspaceMenu.hidden = true;
  if (dom.workspaceMenuBackdrop) dom.workspaceMenuBackdrop.hidden = true;
  if (dom.mobileMenuBtn) dom.mobileMenuBtn.setAttribute('aria-expanded', 'false');
}

function getWorkspaceMenuCategories() {
  return [
    {
      id: 'workspace',
      title: 'Workspace',
      desc: 'Explorer, search, files & saving',
      icon: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>',
      items: [
        { label: 'Explorer', icon: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>', action: () => setActiveSidebarPanel('explorer') },
        { label: 'Search in Files', icon: '<circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.2" y2="16.2"></line>', action: () => setActiveSidebarPanel('search') },
        { label: 'Recent Files', icon: '<circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15 15"></polyline>', action: openRecentFilesModal },
        { label: 'Recent Projects', icon: '<rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line>', action: openRecentProjectsModal },
        { label: 'Quick Open', kbd: 'Ctrl+P', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline>', action: () => openPalette('files') },
        { label: 'New File', kbd: 'Ctrl+N', icon: '<line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line>', action: () => openCreateNodeModal('file') },
        { label: 'Import Files', kbd: 'Ctrl+O', icon: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line>', action: triggerImportFiles },
        { label: 'Save All', kbd: 'Ctrl+Shift+S', icon: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"></path><polyline points="17 21 17 13 7 13 7 21"></polyline>', action: saveAllFiles },
      ],
    },
    {
      id: 'editing',
      title: 'Editing',
      desc: 'Clipboard, find, format & comments',
      icon: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>',
      items: [
        { label: 'Cut', kbd: 'Ctrl+X', icon: '<circle cx="6" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><line x1="20" y1="4" x2="8.12" y2="15.88"></line><line x1="14.47" y1="14.48" x2="20" y2="20"></line>', action: () => handleClipboardAction('cut') },
        { label: 'Copy', kbd: 'Ctrl+C', icon: '<rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>', action: () => handleClipboardAction('copy') },
        { label: 'Paste', kbd: 'Ctrl+V', icon: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1"></rect>', action: () => handleClipboardAction('paste') },
        { label: 'Select All', kbd: 'Ctrl+A', icon: '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 2"></rect><line x1="7" y1="9" x2="17" y2="9"></line><line x1="7" y1="13" x2="17" y2="13"></line>', action: () => handleClipboardAction('selectAll') },
        { label: 'Find and Replace', kbd: 'Ctrl+H', icon: '<circle cx="10" cy="10" r="6"></circle><line x1="15" y1="15" x2="21" y2="21"></line>', action: openFindReplaceProjectModal },
        { label: 'Go to Line', kbd: 'Ctrl+G', icon: '<line x1="4" y1="9" x2="20" y2="9"></line><line x1="4" y1="15" x2="20" y2="15"></line>', action: openGoToLineModal },
        { label: 'Format Document', kbd: 'Shift+Alt+F', icon: '<line x1="4" y1="6" x2="20" y2="6"></line><line x1="8" y1="12" x2="20" y2="12"></line><line x1="4" y1="18" x2="16" y2="18"></line>', action: () => runSmartFormat('document') },
        { label: 'Toggle Comment', kbd: 'Ctrl+/', icon: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>', action: toggleCommentForActiveFile },
        { label: 'Keyboard Shortcuts', icon: '<rect x="2" y="6" width="20" height="12" rx="2"></rect><line x1="6" y1="10" x2="6.01" y2="10"></line><line x1="10" y1="10" x2="10.01" y2="10"></line><line x1="8" y1="14" x2="16" y2="14"></line>', action: openShortcutsModal },
      ],
    },
    {
      id: 'code-tools',
      title: 'Code Tools',
      desc: 'Commands, outline, problems & debug',
      icon: '<polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline>',
      items: [
        { label: 'Command Palette', kbd: 'Ctrl+Shift+P', icon: '<polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line>', action: () => openPalette('commands') },
        { label: 'Document Outline', kbd: 'Ctrl+Shift+O', icon: '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>', action: openDocumentOutline },
        { label: 'Problems', icon: '<circle cx="12" cy="12" r="9"></circle><line x1="12" y1="8" x2="12" y2="12"></line><line x1="12" y1="16" x2="12.01" y2="16"></line>', action: () => openBottomPanel('problems') },
        { label: 'Output', icon: '<rect x="3" y="4" width="18" height="16" rx="2"></rect><line x1="7" y1="9" x2="17" y2="9"></line><line x1="7" y1="13" x2="13" y2="13"></line>', action: () => openBottomPanel('output') },
        { label: 'Debug Console', icon: '<polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line>', action: () => openBottomPanel('debug') },
        { label: 'Source Control (Git)', icon: '<circle cx="18" cy="18" r="3"></circle><circle cx="6" cy="6" r="3"></circle><path d="M6 21V9a9 9 0 0 0 9 9"></path>', action: () => window.NXTUpgrade?.openSourceControlModal?.() },
        { label: 'Terminal Info', icon: '<polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line>', action: () => window.NXTUpgrade?.openTerminalInfoModal?.() },
        { label: 'Go to Definition', kbd: 'F12', icon: '<circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>', action: runGoToDefinition },
        { label: 'Rename Symbol', kbd: 'F2', icon: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>', action: runRenameSymbol },
      ],
    },
    {
      id: 'preview',
      title: 'Preview',
      desc: 'Live preview, devices & refresh',
      icon: '<rect x="2" y="4" width="14" height="11" rx="1.5"></rect><rect x="16" y="9" width="6" height="11" rx="1"></rect>',
      items: [
        { label: 'Open Preview', icon: '<polygon points="6 4 20 12 6 20 6 4"></polygon>', action: () => runHtmlPreview(true, state.lastPreviewEntryId) },
        { label: 'Device Preview', icon: '<rect x="2" y="4" width="14" height="11" rx="1.5"></rect><rect x="16" y="9" width="6" height="11" rx="1"></rect>', action: () => { runHtmlPreview(true, state.lastPreviewEntryId); toggleDevicePanel(true); } },
        { label: 'Floating Live Preview', kbd: 'Hold Run 3s', icon: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><line x1="3" y1="10" x2="21" y2="10"></line>', action: () => openFloatingPreview() },
        { label: 'Refresh Preview', icon: '<polyline points="23 4 23 10 17 10"></polyline><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"></path>', action: () => runHtmlPreview(false, state.lastPreviewEntryId) },
        { label: 'Preview Settings', icon: '<circle cx="12" cy="12" r="3"></circle><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"></circle>', action: () => openSettingsSection('Preview') },
      ],
    },
    {
      id: 'settings',
      title: 'Settings',
      desc: 'Editor, theme, autocomplete & files',
      icon: '<circle cx="12" cy="12" r="3"></circle><circle cx="12" cy="12" r="9" stroke-dasharray="3 3"></circle>',
      items: [
        { label: 'Editor Settings', icon: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path>', action: () => openSettingsSection('Editor') },
        { label: 'Appearance', icon: '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line>', action: () => openSettingsSection('Appearance') },
        { label: 'Autocomplete', icon: '<polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline>', action: () => openSettingsSection('Autocomplete') },
        { label: 'Files', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>', action: () => openSettingsSection('Files') },
        { label: 'Preview', icon: '<rect x="2" y="4" width="20" height="14" rx="2"></rect>', action: () => openSettingsSection('Preview') },
        { label: 'Keyboard Shortcuts', icon: '<rect x="2" y="6" width="20" height="12" rx="2"></rect><line x1="8" y1="14" x2="16" y2="14"></line>', action: openShortcutsModal },
      ],
    },
    {
      id: 'about',
      title: 'About',
      desc: 'NXT Code details, version & credits',
      icon: '<circle cx="12" cy="12" r="9"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>',
      items: [
        { label: 'About NXT Code', icon: '<circle cx="12" cy="12" r="9"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>', action: openAboutModal },
        { label: 'Version', icon: '<rect x="4" y="4" width="16" height="16" rx="2"></rect><line x1="9" y1="9" x2="15" y2="9"></line><line x1="9" y1="15" x2="15" y2="15"></line>', action: openVersionModal },
        { label: 'Credits', icon: '<path d="M12 21s-7-4.35-9.5-8.5C.5 9 2.5 5 6.5 5c2 0 3.5 1 5.5 3 2-2 3.5-3 5.5-3 4 0 6 4 4 7.5C19 16.65 12 21 12 21z"></path>', action: openCreditsModal },
      ],
    },
  ];
}

function renderWorkspaceMenu() {
  if (!dom.workspaceMenu || !dom.workspaceMenuBody) return;
  const categories = getWorkspaceMenuCategories();
  const activeCat = state.menuNav.category
    ? categories.find((c) => c.id === state.menuNav.category)
    : null;

  if (dom.wmBtnBack) dom.wmBtnBack.hidden = !activeCat;
  if (dom.workspaceMenuTitle) {
    dom.workspaceMenuTitle.textContent = activeCat ? activeCat.title : 'Menu';
  }

  dom.workspaceMenuBody.innerHTML = '';

  if (!activeCat) {
    // Root compact category page
    const grid = document.createElement('div');
    grid.className = 'wm-cat-grid';
    for (const cat of categories) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'wm-cat-card';
      card.setAttribute('data-wm-cat', cat.id);
      card.innerHTML = `
        <span class="wm-cat-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${cat.icon}</svg>
        </span>
        <span class="wm-cat-meta">
          <div class="wm-cat-name">${escapeHtml(cat.title)}</div>
          <div class="wm-cat-desc">${escapeHtml(cat.desc)}</div>
        </span>
        <svg class="wm-cat-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
      `;
      card.addEventListener('click', () => {
        state.menuNav.category = cat.id;
        renderWorkspaceMenu();
      });
      grid.appendChild(card);
    }
    dom.workspaceMenuBody.appendChild(grid);
    return;
  }

  // Category options sub-page
  const list = document.createElement('div');
  list.className = 'wm-sublist';
  for (const item of activeCat.items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wm-item';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${item.icon}</svg>
      <span class="wm-item-label">${escapeHtml(item.label)}</span>
      ${item.kbd ? `<span class="wm-item-kbd">${escapeHtml(item.kbd)}</span>` : ''}
    `;
    btn.addEventListener('click', () => {
      closeWorkspaceMenu();
      item.action();
    });
    list.appendChild(btn);
  }
  dom.workspaceMenuBody.appendChild(list);
}

function openWorkspaceMenu(category = null) {
  if (!dom.workspaceMenu || !dom.workspaceMenuBody) return;
  state.menuNav.open = true;
  state.menuNav.category = category;
  renderWorkspaceMenu();
  dom.workspaceMenuBackdrop.hidden = false;
  dom.workspaceMenu.hidden = false;
  if (dom.mobileMenuBtn) dom.mobileMenuBtn.setAttribute('aria-expanded', 'true');
}

function openContextMenu(x, y, nodeId) {
  const node = state.workspace.nodes[nodeId];
  if (!node) return;
  state.contextTargetId = nodeId;
  closeAllMenus();

  const items = [];
  if (node.type === 'file') {
    items.push({ label: 'Open', action: () => openFile(node.id, true) });
    items.push({ label: 'Duplicate File', action: () => duplicateFileNode(node.id) });
    items.push({ label: 'Export File', action: () => exportSingleFile(node.id) });
    items.push({ type: 'sep' });
  } else {
    items.push({ label: 'New File Here', action: () => openCreateNodeModal('file', node.id) });
    items.push({ label: 'New Folder Here', action: () => openCreateNodeModal('folder', node.id) });
    items.push({ type: 'sep' });
  }
  items.push({ label: 'Rename', action: () => startInlineRename(node.id) });
  if (node.id !== state.workspace.rootId) {
    items.push({ label: 'Delete', action: () => requestDeleteNode(node.id) });
  }
  openCustomMenu(x, y, items);
}

function closeContextMenu() {
  dom.contextMenu.hidden = true;
  state.contextTargetId = null;
}

/* --------------------------------------------------------------------------
   19. Accessible Modals
   -------------------------------------------------------------------------- */

function closeModal() {
  dom.modalOverlay.hidden = true;
  dom.modalBody.innerHTML = '';
  dom.modalFooter.innerHTML = '';
  const dialog = dom.modalOverlay.querySelector('.modal-dialog');
  if (dialog) dialog.classList.remove('is-wide');
  dom.modalFooter.hidden = false;
}

function openModal({ title = 'Dialog', bodyHtml = '', confirmLabel = 'OK', cancelLabel = 'Cancel', secondaryLabel = null, danger = false, wide = false, hideFooter = false, onConfirm = null, onSecondary = null, onOpen = null }) {
  dom.modalTitle.textContent = String(title ?? 'Dialog');
  dom.modalBody.innerHTML = String(bodyHtml ?? '');
  dom.modalFooter.innerHTML = '';
  const dialog = dom.modalOverlay.querySelector('.modal-dialog');
  if (dialog) dialog.classList.toggle('is-wide', Boolean(wide));

  if (hideFooter) {
    dom.modalFooter.hidden = true;
  } else {
    dom.modalFooter.hidden = false;
    if (cancelLabel) {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'action-btn';
      cancelBtn.textContent = cancelLabel;
      cancelBtn.addEventListener('click', closeModal);
      dom.modalFooter.appendChild(cancelBtn);
    }

    if (secondaryLabel && onSecondary) {
      const secBtn = document.createElement('button');
      secBtn.type = 'button';
      secBtn.className = 'action-btn';
      secBtn.textContent = secondaryLabel;
      secBtn.addEventListener('click', () => {
        closeModal();
        onSecondary();
      });
      dom.modalFooter.appendChild(secBtn);
    }

    if (confirmLabel) {
      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.setAttribute('data-modal-action', 'confirm');
      confirmBtn.className = `action-btn ${danger ? 'action-btn-danger' : 'action-btn-primary'}`;
      confirmBtn.textContent = confirmLabel;
      confirmBtn.addEventListener('click', () => {
        if (onConfirm && onConfirm() === false) return;
        closeModal();
      });
      dom.modalFooter.appendChild(confirmBtn);
    }
  }

  dom.modalOverlay.hidden = false;
  if (onOpen) onOpen();
}

function openConfirmModal({ title, message, confirmLabel, secondaryLabel = null, danger = false, onConfirm, onSecondary = null }) {
  openModal({
    title,
    bodyHtml: `<p style="margin:0;">${escapeHtml(message)}</p>`,
    confirmLabel,
    secondaryLabel,
    danger,
    onConfirm,
    onSecondary,
  });
}

function openShortcutsModal() {
  const shortcuts = [
    ['Command Palette', 'Ctrl + Shift + P'],
    ['Quick Open file', 'Ctrl + P'],
    ['Document Outline / Symbols', 'Ctrl + Shift + O'],
    ['Floating Live Preview', 'Hold Run 3 seconds'],
    ['Save active file', 'Ctrl + S'],
    ['Save all modified files', 'Ctrl + Shift + S'],
    ['New file', 'Ctrl + N'],
    ['Import file(s)', 'Ctrl + O'],
    ['Find / Replace', 'Ctrl + F / Ctrl + H'],
    ['Go to line', 'Ctrl + G'],
    ['Go to definition / Rename', 'F12 / F2'],
    ['Select next / all occurrences', 'Ctrl + D / Ctrl + Shift + L'],
    ['Undo / Redo', 'Ctrl + Z / Ctrl + Y / Ctrl + Shift + Z'],
    ['Line / Block comment', 'Ctrl + /  ·  Shift + Alt + A'],
    ['Move line up / down', 'Alt + ↑ / ↓'],
    ['Duplicate line down', 'Shift + Alt + ↓'],
    ['Delete line', 'Ctrl + Shift + K'],
    ['Toggle JS Console', 'Ctrl + `'],
  ];
  const html = `<div class="shortcut-list">${shortcuts
    .map(([l, k]) => `<div class="shortcut-row"><span>${escapeHtml(l)}</span><kbd>${escapeHtml(k)}</kbd></div>`)
    .join('')}</div>`;
  openModal({ title: 'Keyboard Shortcuts', bodyHtml: html, confirmLabel: 'Done', cancelLabel: null });
}

function openStorageModal() {
  const kb = (calculateLocalStorageBytes() / 1024).toFixed(1);
  openModal({
    title: 'Browser Local Storage',
    bodyHtml: `
      <p style="margin:0;">NXT Code Editor stores your workspace files, open tabs, and preferences directly in this browser's <strong>localStorage</strong>.</p>
      <div class="storage-card">
        <div class="storage-row"><span>Current project files</span><span class="tabular">${getAllFiles().length}</span></div>
        <div class="storage-row"><span>Approximate storage used</span><span class="tabular">${kb} KB / 5,120 KB</span></div>
      </div>
      <p style="margin:0;font-size:12px;color:var(--text-muted);">Clearing browser site data removes local workspaces. Download a project ZIP regularly for backups.</p>
    `,
    confirmLabel: 'Download ZIP',
    cancelLabel: 'Close',
    onConfirm: downloadProjectZip,
  });
}

function openAboutModal() {
  openModal({
    title: 'About NXT Code Editor',
    bodyHtml: `
      <p style="margin:0;"><strong>NXT Code Editor</strong> (Next Code Editor) is a mobile-first, browser-based IDE powered by Monaco Editor with Emmet shortcuts, HTML auto-closing tags, inline color previews, language-aware commenting, quick coding symbols, and full-screen live preview.</p>
      <p style="margin:0;font-size:12px;color:var(--text-muted);">Execution runs client-side HTML, CSS, and JavaScript inside sandboxed iframes. Python, Java, C, and C++ receive editing, highlighting, commenting, and autocomplete support only.</p>
    `,
    confirmLabel: 'Close',
    cancelLabel: null,
  });
}

/* --------------------------------------------------------------------------
   20. Settings Sync
   -------------------------------------------------------------------------- */

function syncSettingsUI() {
  if (dom.settingFontFamily) dom.settingFontFamily.value = state.settings.fontFamily || "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";
  dom.settingFontSize.value = String(state.settings.fontSize);
  if (dom.settingLineHeight) dom.settingLineHeight.value = String(state.settings.lineHeight || 0);
  dom.settingTabSize.value = String(state.settings.tabSize);
  dom.settingIndentMode.value = state.settings.insertSpaces ? 'spaces' : 'tabs';
  dom.settingLineNumbers.value = state.settings.lineNumbers;
  if (dom.settingAutoIndent) dom.settingAutoIndent.value = state.settings.autoIndent || 'full';
  dom.settingWordWrap.checked = state.settings.wordWrap === 'on';
  dom.settingMinimap.checked = Boolean(state.settings.minimap);
  if (dom.settingStickyScroll) dom.settingStickyScroll.checked = Boolean(state.settings.stickyScroll);
  dom.settingLigatures.checked = Boolean(state.settings.fontLigatures);
  dom.settingBracketColor.checked = Boolean(state.settings.bracketPairColorization);
  dom.settingAutoClose.checked = Boolean(state.settings.autoCloseBrackets);
  if (dom.settingAutoQuotes) dom.settingAutoQuotes.checked = state.settings.autoClosingQuotes !== false;
  dom.settingAutoTag.checked = Boolean(state.settings.autoCloseHtmlTags);
  dom.settingColorPreviews.checked = Boolean(state.settings.colorPreviews);
  if (dom.settingFormatPaste) dom.settingFormatPaste.checked = Boolean(state.settings.formatOnPaste);
  dom.settingFormatSave.checked = Boolean(state.settings.formatOnSave);
  if (dom.settingTheme) {
    dom.settingTheme.value = state.settings.highContrast || state.settings.theme === 'high-contrast'
      ? 'high-contrast'
      : state.settings.theme === 'light'
        ? 'light'
        : 'dark';
  }
  if (dom.settingFontRendering) dom.settingFontRendering.value = state.settings.fontRendering || 'smooth';
  if (dom.settingEditorBg) dom.settingEditorBg.value = state.settings.editorBackground || 'default';
  if (dom.settingSidebarVisible) dom.settingSidebarVisible.checked = !state.layout.sidebarCollapsed;
  dom.settingSymbolsBar.checked = shouldShowSymbolsBar();
  if (dom.settingMulticursorBar) dom.settingMulticursorBar.checked = shouldShowMultiCursorBar();
  if (dom.settingAutocompleteEnabled) dom.settingAutocompleteEnabled.checked = state.settings.autocompleteEnabled !== false;
  if (dom.settingAutoSuggestions) dom.settingAutoSuggestions.checked = state.settings.autoSuggestions !== false;
  if (dom.settingSnippetSuggestions) dom.settingSnippetSuggestions.checked = state.settings.snippetSuggestions !== false;
  if (dom.settingParameterHints) dom.settingParameterHints.checked = state.settings.parameterHints !== false;
  if (dom.settingQuickSuggestions) dom.settingQuickSuggestions.checked = state.settings.quickSuggestions !== false;
  dom.settingAutoSave.checked = Boolean(state.settings.autoSave);
  if (dom.settingDefaultFileType) dom.settingDefaultFileType.value = state.settings.defaultFileType || 'html';
  if (dom.settingExplorerCompact) dom.settingExplorerCompact.checked = Boolean(state.settings.explorerCompact);
  if (dom.settingLivePreview) dom.settingLivePreview.checked = state.settings.livePreview !== false;
  dom.settingPreviewAuto.checked = Boolean(state.settings.previewAutoRefresh);
  if (dom.settingPreviewOrientation) dom.settingPreviewOrientation.value = state.settings.previewOrientation || 'desktop';
  if (dom.settingPreviewConsoleDefault) dom.settingPreviewConsoleDefault.checked = Boolean(state.settings.previewConsoleDefault);
  syncZoomLabel();
  updateStorageMeter();
}

function bindSettingsEvents() {
  const bindVal = (el, key, parse = (v) => v, refresh = true) => {
    if (!el) return;
    el.addEventListener('change', () => {
      state.settings[key] = parse(el.value);
      persistSettings();
      if (refresh) applySettingsToMonaco();
    });
  };
  const bindChk = (el, key, refresh = true) => {
    if (!el) return;
    el.addEventListener('change', () => {
      state.settings[key] = Boolean(el.checked);
      persistSettings();
      if (refresh) applySettingsToMonaco();
    });
  };

  bindVal(dom.settingFontFamily, 'fontFamily');
  bindVal(dom.settingFontSize, 'fontSize', Number);
  bindVal(dom.settingLineHeight, 'lineHeight', Number);
  bindVal(dom.settingTabSize, 'tabSize', Number);
  bindVal(dom.settingLineNumbers, 'lineNumbers');
  bindVal(dom.settingAutoIndent, 'autoIndent');
  dom.settingIndentMode.addEventListener('change', () => { state.settings.insertSpaces = dom.settingIndentMode.value === 'spaces'; persistSettings(); applySettingsToMonaco(); });
  dom.settingWordWrap.addEventListener('change', () => { state.settings.wordWrap = dom.settingWordWrap.checked ? 'on' : 'off'; persistSettings(); applySettingsToMonaco(); });
  bindChk(dom.settingMinimap, 'minimap');
  bindChk(dom.settingStickyScroll, 'stickyScroll');
  bindChk(dom.settingLigatures, 'fontLigatures');
  bindChk(dom.settingBracketColor, 'bracketPairColorization');
  bindChk(dom.settingAutoClose, 'autoCloseBrackets');
  bindChk(dom.settingAutoQuotes, 'autoClosingQuotes');
  bindChk(dom.settingAutoTag, 'autoCloseHtmlTags', false);
  bindChk(dom.settingColorPreviews, 'colorPreviews');
  bindChk(dom.settingFormatPaste, 'formatOnPaste');
  bindChk(dom.settingFormatSave, 'formatOnSave', false);
  if (dom.settingTheme) {
    dom.settingTheme.addEventListener('change', () => {
      const v = dom.settingTheme.value;
      state.settings.theme = v === 'light' ? 'light' : v === 'high-contrast' ? 'high-contrast' : 'dark';
      state.settings.highContrast = v === 'high-contrast';
      persistSettings();
      applySettingsToMonaco();
    });
  }
  bindVal(dom.settingFontRendering, 'fontRendering');
  bindVal(dom.settingEditorBg, 'editorBackground');
  if (dom.settingSidebarVisible) {
    dom.settingSidebarVisible.addEventListener('change', () => {
      state.layout.sidebarCollapsed = !dom.settingSidebarVisible.checked;
      persistLayout();
      applyLayoutState();
    });
  }
  dom.settingSymbolsBar.addEventListener('change', () => { state.layout.symbolsBarOverride = dom.settingSymbolsBar.checked; persistLayout(); applyLayoutState(); });
  if (dom.settingMulticursorBar) {
    dom.settingMulticursorBar.addEventListener('change', () => { state.layout.multicursorBarOverride = dom.settingMulticursorBar.checked; persistLayout(); applyLayoutState(); });
  }
  bindChk(dom.settingAutocompleteEnabled, 'autocompleteEnabled');
  bindChk(dom.settingAutoSuggestions, 'autoSuggestions');
  bindChk(dom.settingSnippetSuggestions, 'snippetSuggestions');
  bindChk(dom.settingParameterHints, 'parameterHints');
  bindChk(dom.settingQuickSuggestions, 'quickSuggestions');
  bindChk(dom.settingAutoSave, 'autoSave', false);
  bindVal(dom.settingDefaultFileType, 'defaultFileType', (v) => v, false);
  bindChk(dom.settingExplorerCompact, 'explorerCompact');
  if (dom.btnSettingsRecentFiles) dom.btnSettingsRecentFiles.addEventListener('click', openRecentFilesModal);
  bindChk(dom.settingLivePreview, 'livePreview', false);
  bindChk(dom.settingPreviewAuto, 'previewAutoRefresh', false);
  if (dom.settingPreviewOrientation) {
    dom.settingPreviewOrientation.addEventListener('change', () => {
      state.settings.previewOrientation = dom.settingPreviewOrientation.value;
      state.layout.previewViewport = dom.settingPreviewOrientation.value;
      const dev = ensurePreviewDeviceState();
      dev.presetId = dom.settingPreviewOrientation.value === 'mobile' ? 'mobile-std' : 'responsive';
      if (dom.settingPreviewOrientation.value === 'mobile') {
        dev.width = 390;
        dev.height = 844;
        dev.orientation = 'portrait';
      }
      persistSettings();
      persistLayout();
      applyLayoutState();
    });
  }
  if (dom.settingPreviewConsoleDefault) {
    dom.settingPreviewConsoleDefault.addEventListener('change', () => {
      state.settings.previewConsoleDefault = dom.settingPreviewConsoleDefault.checked;
      state.layout.previewConsoleOpen = dom.settingPreviewConsoleDefault.checked;
      persistSettings();
      persistLayout();
      applyLayoutState();
    });
  }
  dom.btnSettingsZip.addEventListener('click', downloadProjectZip);
  dom.btnSettingsReset.addEventListener('click', resetWorkspace);
}

/* --------------------------------------------------------------------------
   21. Event Bindings & Keyboard Shortcuts
   -------------------------------------------------------------------------- */

function toggleNxtDistractionFreeMode() {
  const shell = dom.appShell || document.querySelector('.app-shell');
  const brand = document.getElementById('nxt-brand-toggle');
  if (!shell) return;

  // If the browser is already in native fullscreen, the brand exits it.
  if (document.fullscreenElement) {
    const exitResult = document.exitFullscreen?.();
    exitResult?.catch?.(() => {});
    return;
  }

  // Exit the CSS fallback mode on the next tap.
  if (shell.classList.contains('is-distraction-free')) {
    shell.classList.remove('is-distraction-free');
    brand?.setAttribute('aria-pressed', 'false');
    return;
  }

  // Prefer real browser fullscreen. Some Android browsers deny this from
  // embedded/PWA contexts, so keep a reliable in-app fallback.
  const enterFallback = () => {
    shell.classList.add('is-distraction-free');
    brand?.setAttribute('aria-pressed', 'true');
  };
  if (document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).then(() => {
      shell.classList.add('is-distraction-free');
      brand?.setAttribute('aria-pressed', 'true');
    }).catch(enterFallback);
  } else {
    enterFallback();
  }
}

function bindEvents() {
  dom.btnSave.addEventListener('click', saveActiveFile);
  const brandToggle = document.getElementById('nxt-brand-toggle');
  if (brandToggle) {
    brandToggle.addEventListener('click', toggleNxtDistractionFreeMode);
    brandToggle.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleNxtDistractionFreeMode();
      }
    });
  }
  document.addEventListener('fullscreenchange', () => {
    const active = Boolean(document.fullscreenElement);
    dom.appShell?.classList.toggle('is-distraction-free', active);
    brandToggle?.setAttribute('aria-pressed', String(active));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !document.fullscreenElement && dom.appShell?.classList.contains('is-distraction-free')) {
      dom.appShell.classList.remove('is-distraction-free');
      brandToggle?.setAttribute('aria-pressed', 'false');
    }
  });
  // Single primary Run button tap vs 3-second hold is handled inside setupRunButtonHold()
  if (dom.activeFileDisplay) {
    dom.activeFileDisplay.addEventListener('click', () => openPalette('files'));
  }
  if (dom.btnUndoTab) {
    dom.btnUndoTab.addEventListener('click', () => { triggerEditorAction('undo'); updateUndoRedoState(); });
  }
  if (dom.btnRedoTab) {
    dom.btnRedoTab.addEventListener('click', () => { triggerEditorAction('redo'); updateUndoRedoState(); });
  }

  // Collapsible Workspace Sidebar (Hamburger button; full-screen menu stays available via Command Palette)
  dom.mobileMenuBtn.addEventListener('click', () => {
    if (window.innerWidth <= 820) {
      const open = dom.workspace.classList.contains('is-drawer-open');
      setMobileDrawerOpen(!open);
    } else {
      state.layout.sidebarCollapsed = !state.layout.sidebarCollapsed;
      persistLayout();
      applyLayoutState();
    }
  });
  if (dom.wmBtnBack) {
    dom.wmBtnBack.addEventListener('click', () => {
      state.menuNav.category = null;
      renderWorkspaceMenu();
    });
  }
  if (dom.wmBtnHome) {
    dom.wmBtnHome.addEventListener('click', closeWorkspaceMenu);
  }
  if (dom.workspaceMenuClose) dom.workspaceMenuClose.addEventListener('click', closeWorkspaceMenu);
  if (dom.workspaceMenuBackdrop) dom.workspaceMenuBackdrop.addEventListener('click', closeWorkspaceMenu);
  dom.drawerBackdrop.addEventListener('click', () => setMobileDrawerOpen(false));

  // Activity bar
  dom.activityBtns.forEach((btn) => {
    btn.addEventListener('click', () => setActiveSidebarPanel(btn.getAttribute('data-panel')));
  });

  // Floating Selection Toolbar: use unified swipe-safe tap controller so horizontal swiping NEVER triggers Copy/Cut/Paste!
  dom.selectionToolbar.querySelectorAll('.sel-tool-btn').forEach((btn) => {
    const action = btn.getAttribute('data-sel-action');
    attachSwipeSafeTap(btn, () => {
      if (btn.disabled) return;
      handleClipboardAction(action);
    }, dom.selectionToolbar);
  });

  // Long-press Line-Number Action Menu
  if (dom.lineActionMenu) {
    dom.lineActionMenu.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('.line-action-btn');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      handleLineAction(btn.getAttribute('data-line-action'));
    });
  }

  // Custom NXT Color Picker Popover events
  const updateSvFromPointer = (clientX, clientY) => {
    const rect = dom.cpSvCanvas.getBoundingClientRect();
    const s = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const v = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    state.colorPicker.sat = s;
    state.colorPicker.val = v;
    syncColorPickerUI(false);
  };
  dom.cpSvCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    state.colorPicker.isDraggingSV = true;
    dom.cpSvCanvas.setPointerCapture(e.pointerId);
    updateSvFromPointer(e.clientX, e.clientY);
  });
  dom.cpSvCanvas.addEventListener('pointermove', (e) => {
    if (!state.colorPicker.isDraggingSV) return;
    updateSvFromPointer(e.clientX, e.clientY);
  });
  dom.cpSvCanvas.addEventListener('pointerup', () => { state.colorPicker.isDraggingSV = false; });
  dom.cpSvCanvas.addEventListener('pointercancel', () => { state.colorPicker.isDraggingSV = false; });
  dom.cpHueSlider.addEventListener('input', () => {
    state.colorPicker.hue = Number(dom.cpHueSlider.value);
    syncColorPickerUI(false);
  });
  dom.cpAlphaSlider.addEventListener('input', () => {
    state.colorPicker.alpha = Number(dom.cpAlphaSlider.value);
    syncColorPickerUI(false);
  });
  dom.cpHexInput.addEventListener('input', () => {
    const parsed = parseHexToRgba01(dom.cpHexInput.value.trim());
    if (parsed) {
      const hsv = rgba01ToHsv(parsed);
      state.colorPicker.hue = hsv.h;
      state.colorPicker.sat = hsv.s;
      state.colorPicker.val = hsv.v;
      state.colorPicker.alpha = hsv.a;
      syncColorPickerUI(true);
    }
  });
  dom.cpCopyBtn.addEventListener('click', async () => {
    const ok = await copyTextSafe(dom.cpHexInput.value.trim().toUpperCase());
    showToast(ok ? `Copied ${dom.cpHexInput.value.trim().toUpperCase()}` : 'Copy blocked by browser', ok ? 'success' : 'warning', 1600);
  });
  dom.cpCloseBtn.addEventListener('click', closeColorPicker);
  dom.cpCancelBtn.addEventListener('click', closeColorPicker);
  dom.cpApplyBtn.addEventListener('click', applyColorPickerValue);

  // Quick Open / Document Outline Palette events
  dom.paletteOverlay.addEventListener('click', (e) => {
    if (e.target === dom.paletteOverlay) closePalette();
  });
  dom.paletteInput.addEventListener('input', () => {
    state.palette.selectedIndex = 0;
    renderPaletteResults();
  });
  dom.paletteInput.addEventListener('keydown', (e) => {
    const items = state.palette.items;
    if (e.key === 'ArrowDown' && items.length) {
      e.preventDefault();
      state.palette.selectedIndex = (state.palette.selectedIndex + 1) % items.length;
      renderPaletteResults();
    } else if (e.key === 'ArrowUp' && items.length) {
      e.preventDefault();
      state.palette.selectedIndex = (state.palette.selectedIndex - 1 + items.length) % items.length;
      renderPaletteResults();
    } else if (e.key === 'Enter' && items.length) {
      e.preventDefault();
      const chosen = items[state.palette.selectedIndex] || items[0];
      closePalette();
      if (chosen) chosen.action();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
    }
  });

  // Explorer toolbar
  dom.btnNewFile.addEventListener('click', () => openCreateNodeModal('file'));
  dom.btnNewFolder.addEventListener('click', () => openCreateNodeModal('folder'));
  dom.btnImportFiles.addEventListener('click', triggerImportFiles);
  dom.btnDownloadZip.addEventListener('click', downloadProjectZip);
  dom.btnCollapseAll.addEventListener('click', () => {
    for (const node of Object.values(state.workspace.nodes)) {
      if (node.type === 'folder' && node.id !== state.workspace.rootId) node.isExpanded = false;
    }
    persistWorkspace();
    renderFileTree();
  });
  dom.btnExportCurrent.addEventListener('click', () => {
    if (state.workspace.activeFileId) exportSingleFile(state.workspace.activeFileId);
    else showToast('No active file to export.', 'warning', 2000);
  });
  dom.btnStorageInfo.addEventListener('click', openStorageModal);

  // Empty state
  dom.btnEmptyNew.addEventListener('click', () => openCreateNodeModal('file'));
  dom.btnEmptyImport.addEventListener('click', triggerImportFiles);

  // File import input
  dom.fileImportInput.addEventListener('change', (e) => handleImportedFileList(e.target.files));

  // Drag & drop import on Explorer
  let dragDepth = 0;
  dom.dropzone.addEventListener('dragenter', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
      e.preventDefault();
      dragDepth += 1;
      dom.dropOverlay.hidden = false;
    }
  });
  dom.dropzone.addEventListener('dragover', (e) => {
    if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
  });
  dom.dropzone.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dom.dropOverlay.hidden = true;
  });
  dom.dropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dropOverlay.hidden = true;
    if (e.dataTransfer && e.dataTransfer.files) handleImportedFileList(e.dataTransfer.files);
  });

  // Search panel
  let searchDebounce = null;
  dom.searchInput.addEventListener('input', () => {
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(runSearch, 120);
  });
  dom.btnSearchCase.addEventListener('click', () => {
    state.searchCaseSensitive = !state.searchCaseSensitive;
    dom.btnSearchCase.classList.toggle('is-active', state.searchCaseSensitive);
    dom.btnSearchCase.setAttribute('aria-pressed', String(state.searchCaseSensitive));
    runSearch();
  });
  dom.btnSearchClear.addEventListener('click', () => {
    dom.searchInput.value = '';
    runSearch();
    dom.searchInput.focus();
  });

  // Full-Screen Preview Controls (exit NEVER forces Android keyboard open)
  dom.btnPreviewBack.addEventListener('click', exitPreviewMode);
  if (dom.btnSvgErrorEdit) {
    dom.btnSvgErrorEdit.addEventListener('click', exitPreviewMode);
  }
  if (dom.btnPreviewDevice) {
    dom.btnPreviewDevice.addEventListener('click', () => toggleDevicePanel());
  }
  if (dom.btnDeviceClose) {
    dom.btnDeviceClose.addEventListener('click', () => toggleDevicePanel(false));
  }
  if (dom.btnDeviceRotate) {
    dom.btnDeviceRotate.addEventListener('click', rotateDeviceOrientation);
  }
  if (dom.btnDeviceReset) {
    dom.btnDeviceReset.addEventListener('click', resetDeviceToResponsive);
  }
  if (dom.deviceCustomForm) {
    dom.deviceCustomForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const w = parseInt(dom.deviceCustomW.value, 10);
      const h = parseInt(dom.deviceCustomH.value, 10);
      if (!w || !h || w < 240 || h < 240) {
        showToast('Enter valid width and height (min 240px).', 'warning', 2200);
        return;
      }
      const dev = ensurePreviewDeviceState();
      dev.presetId = 'custom';
      dev.width = Math.min(5120, w);
      dev.height = Math.min(3840, h);
      dev.orientation = w > h ? 'landscape' : 'portrait';
      persistLayout();
      renderDevicePanel();
      applyDevicePreviewLayout();
    });
  }
  if (dom.btnPreviewSwitch) {
    dom.btnPreviewSwitch.addEventListener('click', openHtmlEntryChooserModal);
  }
  dom.btnPreviewRefresh.addEventListener('click', () => {
    if (state.previewMode === 'svg' && state.lastSvgFileId) {
      const svgNode = state.workspace.nodes[state.lastSvgFileId];
      if (svgNode) runSvgPreview(svgNode, false);
    } else {
      runHtmlPreview(false, state.lastPreviewEntryId);
    }
  });
  dom.btnPreviewConsole.addEventListener('click', () => {
    state.layout.previewConsoleOpen = !state.layout.previewConsoleOpen;
    persistLayout();
    applyLayoutState();
  });
  dom.btnPConsoleClose.addEventListener('click', () => {
    state.layout.previewConsoleOpen = false;
    persistLayout();
    applyLayoutState();
  });
  dom.btnPConsoleClear.addEventListener('click', clearPreviewConsole);
  dom.previewFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.previewConsoleFilter = btn.getAttribute('data-pfilter');
      dom.previewFilterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      renderPreviewConsole();
    });
  });
  dom.previewConsoleForm.addEventListener('submit', (e) => {
    e.preventDefault();
    evaluateConsoleExpression('preview', dom.previewConsoleInput.value);
    dom.previewConsoleInput.value = '';
  });

  // Tabbed Problems & Console Drawer Controls
  dom.btnToggleConsoleTab.addEventListener('click', () => {
    state.layout.consoleOpen = !state.layout.consoleOpen;
    persistLayout();
    applyLayoutState();
  });
  if (dom.tabProblems) {
    dom.tabProblems.addEventListener('click', () => openBottomPanel('problems'));
  }
  if (dom.tabConsole) {
    dom.tabConsole.addEventListener('click', () => openBottomPanel('console'));
  }
  if (dom.tabOutput) {
    dom.tabOutput.addEventListener('click', () => openBottomPanel('output'));
  }
  if (dom.tabDebug) {
    dom.tabDebug.addEventListener('click', () => openBottomPanel('debug'));
  }
  if (dom.btnConsoleRerun) {
    dom.btnConsoleRerun.addEventListener('click', () => {
      const activeNode = state.workspace.activeFileId ? state.workspace.nodes[state.workspace.activeFileId] : null;
      if (activeNode && RUNNABLE_JS_EXTENSIONS.has(getExtension(activeNode.name))) {
        runStandaloneJs(activeNode);
      }
    });
  }
  if (dom.debugInputForm) {
    dom.debugInputForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const expr = (dom.debugInput.value || '').trim();
      if (!expr) return;
      dom.debugInput.value = '';
      const channel = state.activeConsoleSource === 'preview' ? 'preview' : 'js-runner';
      const iframe = channel === 'preview' ? dom.previewIframe : dom.jsRunnerIframe;
      state.debugConsoleEntries.push({ id: generateId('dbg'), level: 'info', message: `» ${expr}`, time: formatTimeNow() });
      if (!iframe || !iframe.contentWindow) {
        state.debugConsoleEntries.push({ id: generateId('dbg'), level: 'warn', message: 'Run an HTML or JS file first to evaluate expressions in that sandbox.', time: formatTimeNow() });
        renderDebugLog();
        return;
      }
      renderDebugLog();
      state.consoleHistory.push(expr);
      state.consoleHistoryIndex = state.consoleHistory.length;
      iframe.contentWindow.postMessage({ source: 'nxtcode-console-eval', channel, code: expr }, '*');
    });
  }
  if (dom.pdiagFilterBtns) {
    dom.pdiagFilterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.diagnosticsFilter = btn.getAttribute('data-dfilter');
        dom.pdiagFilterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
        renderProblemsPanel();
      });
    });
  }
  dom.btnConsoleExpand.addEventListener('click', () => {
    state.layout.consoleExpanded = !state.layout.consoleExpanded;
    persistLayout();
    applyLayoutState();
  });
  dom.btnConsoleClose.addEventListener('click', () => {
    state.layout.consoleOpen = false;
    state.layout.consoleExpanded = false;
    persistLayout();
    applyLayoutState();
  });
  dom.btnConsoleClear.addEventListener('click', () => {
    if (state.layout.bottomTab === 'output') {
      state.outputEntries = [];
      renderOutputLog();
    } else if (state.layout.bottomTab === 'debug') {
      state.debugConsoleEntries = [];
      renderDebugLog();
    } else {
      clearEditorConsole();
    }
  });
  dom.consoleFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.consoleFilter = btn.getAttribute('data-filter');
      dom.consoleFilterBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      renderEditorConsole();
    });
  });
  dom.consoleInputForm.addEventListener('submit', (e) => {
    e.preventDefault();
    evaluateConsoleExpression('js-runner', dom.consoleInput.value);
    dom.consoleInput.value = '';
  });
  dom.consoleInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' && state.consoleHistory.length > 0) {
      e.preventDefault();
      state.consoleHistoryIndex = Math.max(0, state.consoleHistoryIndex - 1);
      dom.consoleInput.value = state.consoleHistory[state.consoleHistoryIndex] || '';
    } else if (e.key === 'ArrowDown' && state.consoleHistory.length > 0) {
      e.preventDefault();
      state.consoleHistoryIndex = Math.min(state.consoleHistory.length, state.consoleHistoryIndex + 1);
      dom.consoleInput.value = state.consoleHistory[state.consoleHistoryIndex] || '';
    }
  });

  // Sandbox console & floating scroll-sync bridge (strictly validates iframe source)
  window.addEventListener('message', (event) => {
    if (!event.data || event.data.source !== 'nxtcode-sandbox') return;
    const validSources = [
      dom.previewIframe && dom.previewIframe.contentWindow,
      dom.fpIframe && dom.fpIframe.contentWindow,
      dom.jsRunnerIframe && dom.jsRunnerIframe.contentWindow,
    ].filter(Boolean);
    if (!validSources.includes(event.source)) return;
    const channel = event.data.channel === 'preview' ? 'preview' : 'js-runner';
    if (event.data.type === 'scroll' && event.source === (dom.fpIframe && dom.fpIframe.contentWindow)) {
      state.floatingPreview.scrollY = Number(event.data.scrollY) || 0;
      return;
    }
    if (event.data.type === 'clear') {
      if (channel === 'preview') clearPreviewConsole();
      else clearEditorConsole();
      return;
    }
    if (event.data.type === 'console') {
      const level = event.data.level || 'log';
      const msg = (event.data.args || []).join(' ');
      addConsoleEntry(channel, level, msg);
      window.dispatchEvent(new CustomEvent('nxt:console-entry', { detail: { channel, level, message: msg, time: formatTimeNow() } }));
      if (state.layout.bottomTab === 'debug' || String(msg).startsWith('← ') || level === 'error') {
        state.debugConsoleEntries.push({ id: generateId('dbg'), level, message: msg, time: formatTimeNow() });
        if (state.debugConsoleEntries.length > 300) state.debugConsoleEntries.shift();
        renderDebugLog();
      }
    }
  });

  // Status bar interactive buttons
  dom.statusDiagnostics.addEventListener('click', jumpToNextDiagnostic);
  dom.statusCursor.addEventListener('click', openGoToLineModal);
  dom.statusZoomOut?.addEventListener('click', () => setEditorZoom((Number(state.settings.fontSize) || 14) - 1));
  dom.statusZoomReset?.addEventListener('click', () => setEditorZoom(14));
  dom.statusZoomIn?.addEventListener('click', () => setEditorZoom((Number(state.settings.fontSize) || 14) + 1));
  dom.statusIndent.addEventListener('click', () => {
    state.settings.insertSpaces = !state.settings.insertSpaces;
    syncSettingsUI();
    persistSettings();
    applySettingsToMonaco();
  });

  // Two-finger pinch-to-zoom on editor touch screen
  if (dom.monacoContainer) {
    let pinchStartDist = 0;
    let pinchStartFontSize = 14;
    const touchDist = (t1, t2) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    dom.monacoContainer.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        pinchStartFontSize = Number(state.settings.fontSize) || 14;
      }
    }, { passive: true });
    dom.monacoContainer.addEventListener('touchmove', (e) => {
      if (e.touches.length === 2 && pinchStartDist > 10) {
        const ratio = touchDist(e.touches[0], e.touches[1]) / pinchStartDist;
        const targetSize = Math.round(pinchStartFontSize * ratio);
        if (targetSize !== Number(state.settings.fontSize)) {
          setEditorZoom(targetSize);
        }
        e.preventDefault();
      }
    }, { passive: false });
    dom.monacoContainer.addEventListener('touchend', () => {
      if (pinchStartDist > 0) pinchStartDist = 0;
    }, { passive: true });
    dom.monacoContainer.addEventListener('touchcancel', () => {
      pinchStartDist = 0;
    }, { passive: true });
  }

  // Modal close
  dom.modalCloseBtn.addEventListener('click', closeModal);
  dom.modalOverlay.addEventListener('click', (e) => {
    if (e.target === dom.modalOverlay) closeModal();
  });

  // Resize layout sync
  window.addEventListener('resize', () => {
    if (window.innerWidth > 820) setMobileDrawerOpen(false);
    applyLayoutState();
    if (state.layout.previewOpen && state.previewMode === 'html') {
      applyDevicePreviewLayout();
    }
    if (state.floatingPreview.open && !state.floatingPreview.minimized && state.floatingPreview.rect) {
      if (state.floatingPreview.maximized) {
        const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        applyFloatingPreviewRect({ left: 8, top: 52, width: window.innerWidth - 16, height: vh - 68 });
      } else {
        applyFloatingPreviewRect(state.floatingPreview.rect);
      }
    }
  });

  // Global keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (e.key === 'Escape') {
      if (state.palette.open) { e.preventDefault(); closePalette(); return; }
      if (state.devicePanelOpen) { e.preventDefault(); toggleDevicePanel(false); return; }
      if (dom.workspaceMenu && !dom.workspaceMenu.hidden) {
        e.preventDefault();
        if (state.menuNav.category) {
          state.menuNav.category = null;
          renderWorkspaceMenu();
        } else {
          closeWorkspaceMenu();
        }
        return;
      }
      if (state.lineMenu.open) { e.preventDefault(); closeLineActionMenu(); return; }
      if (state.colorPicker.open) { e.preventDefault(); closeColorPicker(); return; }
      if (!dom.modalOverlay.hidden) { e.preventDefault(); closeModal(); return; }
      if (state.activeMenu) { closeAllMenus(); return; }
      if (!dom.contextMenu.hidden) { closeContextMenu(); return; }
      if (state.multiCursorMode || (state.multiCursorCount && state.multiCursorCount > 1)) {
        clearExtraCursors(true);
        return;
      }
      if (!dom.selectionToolbar.hidden) { dom.selectionToolbar.hidden = true; hideSelectionHandles(); return; }
      return;
    }
    // Monaco owns editor-focused shortcuts; handling them again at window
    // level can double-run actions (notably save, find, and line operations).
    if (state.editor && state.editor.hasTextFocus()) return;

    if (mod && key === 'p' && e.shiftKey) { e.preventDefault(); openPalette('commands'); return; }
    if (mod && key === 'p') { e.preventDefault(); openPalette('files'); return; }
    if (mod && key === 'o' && e.shiftKey) { e.preventDefault(); openPalette('outline'); return; }
    if (mod && key === 's' && e.shiftKey) { e.preventDefault(); saveAllFiles(); return; }
    if (mod && key === 's') { e.preventDefault(); saveActiveFile(); return; }
    if (mod && key === 'n') { e.preventDefault(); openCreateNodeModal('file'); return; }
    if (mod && key === 'o') { e.preventDefault(); triggerImportFiles(); return; }
    if (mod && key === 'g') { e.preventDefault(); openGoToLineModal(); return; }
    if (mod && (e.key === '`' || e.code === 'Backquote')) {
      e.preventDefault();
      if (state.layout.previewOpen) {
        state.layout.previewConsoleOpen = !state.layout.previewConsoleOpen;
      } else {
        state.layout.consoleOpen = !state.layout.consoleOpen;
      }
      persistLayout();
      applyLayoutState();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (state.dirtyFiles.size > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/* --------------------------------------------------------------------------
   22. Boot NXT Code Editor
   -------------------------------------------------------------------------- */

function init() {
  renderFileTree();
  renderTabs();
  renderEditorConsole();
  renderPreviewConsole();
  syncSettingsUI();
  setupMenus();
  setupResizers();
  setupViewportHeightSync();
  bindSettingsEvents();
  bindEvents();
  setupRunButtonHold();
  setupSelectionHandles();
  setupFloatingPreviewControls();
  applyThemeAndAppearance();
  applyLayoutState();
  initMonacoEditor();
  updateStorageMeter();
  saveRecentProjectSnapshot();
  const splash = document.getElementById('nxt-startup-splash');
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.setTimeout(() => splash?.classList.add('is-ready'), 180);
  }));
}

window.addEventListener('error', () => {
  document.getElementById('nxt-startup-splash')?.classList.add('is-ready');
}, { once: true });
window.setTimeout(() => document.getElementById('nxt-startup-splash')?.classList.add('is-ready'), 15000);
init();

// Clean integration bridge for NXT Ultimate Master Upgrade modules (nxt-upgrade.js)
window.NXT = {
  get monaco() { return monaco; },
  get state() { return state; },
  get dom() { return dom; },
  get editor() { return state.editor; },
  getLiveContent,
  getNodePath,
  getLanguageId,
  openFile,
  openCreateNodeModal,
  saveActiveFile,
  applySettingsToMonaco,
  applyThemeAndAppearance,
  applyLayoutState,
  syncSettingsUI,
  setActiveSidebarPanel,
  setMobileDrawerOpen,
  showToast,
  runHtmlPreview,
  runStandaloneJs,
  exitPreviewMode,
  openModal,
  closeModal,
  renderFileTree,
  renderTabs,
  updateStatusBar,
  openWorkspaceMenu,
  runSearch,
  downloadProjectZip,
  escapeHtml,
  persistWorkspace,
  persistSettings,
  persistLayout,
  invalidateFileIndex,
  updateStorageMeter,
  updateColorDecorationsNow,
  clearEditorConsole,
  clearPreviewConsole,
  addConsoleEntry,
  renderDebugLog,
  jumpToNextDiagnostic,
  refreshDiagnostics,
  getOrCreateModel,
  openBottomPanel,
  formatTimeNow,
  generateId,
  syncWatermarkVisibility,
  getExtension,
  saveFile,
  // Safe extension runtime helpers
  getActiveFileInfo() {
    const id = state.workspace.activeFileId;
    const node = id ? state.workspace.nodes[id] : null;
    if (!node) return null;
    return {
      id: node.id,
      name: node.name,
      path: getNodePath(node.id),
      language: getLanguageId(node.name),
      content: getLiveContent(node.id),
    };
  },
  getSelectedText() {
    if (!state.editor) return '';
    const model = state.editor.getModel();
    const sel = state.editor.getSelection();
    if (!model || !sel || sel.isEmpty()) return '';
    return model.getValueInRange(sel);
  },
  insertTextAtCursor(text) {
    if (!state.editor || !state.editor.getModel()) return false;
    const sel = state.editor.getSelection();
    if (!sel) return false;
    state.editor.executeEdits('nxt-extension', [{ range: sel, text: String(text ?? ''), forceMoveMarkers: true }]);
    state.editor.pushUndoStop();
    return true;
  },
  replaceSelectedRange(text) {
    if (!state.editor || !state.editor.getModel()) return false;
    const sel = state.editor.getSelection();
    if (!sel) return false;
    state.editor.executeEdits('nxt-extension', [{ range: sel, text: String(text ?? ''), forceMoveMarkers: true }]);
    state.editor.pushUndoStop();
    return true;
  },
  createWorkspaceFile(fileName, content = '') {
    const clean = String(fileName || '').trim().replace(/^[\\/]+/, '').split('/').pop();
    if (!clean) throw new Error('Invalid file name.');
    const parentId = state.workspace.rootId;
    const existing = Object.values(state.workspace.nodes).find((n) => n.parentId === parentId && n.type === 'file' && n.name.toLowerCase() === clean.toLowerCase());
    if (existing) throw new Error(`File "${clean}" already exists.`);
    const id = generateId('file');
    state.workspace.nodes[id] = { id, parentId, name: clean, type: 'file', content: String(content ?? ''), updatedAt: Date.now() };
    invalidateFileIndex();
    persistWorkspace();
    renderFileTree();
    openFile(id, true);
    return { id, name: clean, path: getNodePath(id) };
  },
  openWorkspaceFileByPath(relPath) {
    const clean = String(relPath || '').trim().replace(/^[\\/]+/, '');
    const target = Object.values(state.workspace.nodes).find((n) => n.type === 'file' && (n.name === clean || getNodePath(n.id).endsWith(clean)));
    if (!target) return false;
    openFile(target.id, true);
    return true;
  },
  getDiagnosticsSummary() {
    return (state.diagnostics || []).slice(0, 100).map((d) => ({
      file: d.fileName || '',
      line: d.line || 1,
      column: d.column || 1,
      severity: d.severity || 'info',
      message: d.message || '',
    }));
  },
};
