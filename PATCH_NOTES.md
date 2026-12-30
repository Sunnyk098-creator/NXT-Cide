# NXT Code — UI and Security Patch

- Centered the NXT Code brand in the mobile top bar without overlapping the hamburger or Run/Save controls.
- Added click, Enter, and Space support to toggle browser fullscreen, with a CSS distraction-free fallback and Escape support.
- Fixed sidebar header rhythm and content sizing to reduce text overlap and clipping on narrow screens.
- Kept the existing watermark asset, position, and fixed screen-space behavior unchanged.
- Tightened the extension iframe sandbox CSP: no outbound network, forms, objects, or base URL changes; extension communication remains through the permission-gated host message bridge.
- Preserved existing project files and features.

## Security limitation

Client-side source code cannot be made impossible to copy. Keep private logic and credentials on the server; configure `VAULT_MASTER_KEY` and `SESSION_SECRET` as server-only environment variables.

## Validation

- JavaScript syntax checked with Node for `script.js` and `nxt-ext-engine.js`.
- ZIP archive integrity checked after packaging.
- Full Vite production build was not run in this environment because dependency installation did not complete.
