# NXT Code

NXT Code is a mobile-first browser code editor built with Monaco Editor, Vite, and an Express API.

## Run locally (Termux / Linux / macOS / Windows)

**Requirements:** Node.js 20.19+ (Node 22 LTS recommended).

### Android Termux

Keep the working project inside Termux's private home directory. Do not run the project directly from `/sdcard` or Android shared storage; shared storage can prevent normal file watching, permissions and package behavior.

```bash
pkg update && pkg upgrade
pkg install nodejs-lts unzip
mkdir -p ~/projects/nxt-code
cp /sdcard/Download/NXT-Code-UI-AI-Extensions-Fix.zip ~/projects/nxt-code/
cd ~/projects/nxt-code
unzip -o NXT-Code-UI-AI-Extensions-Fix.zip
npm install
npm run dev
```

Open `http://localhost:3000` in Android Chrome. The server binds to `0.0.0.0`, so another device on the same Wi-Fi can use `http://PHONE-IP:3000`; for encrypted AI key storage from another device, use HTTPS. Keep Termux running while using the editor.

### Desktop

```bash
npm install
npm run dev
```

For a production build on Termux or desktop:

```bash
npm run build
NODE_ENV=production npm start
```

## Deploy to Vercel

1. Push the project to a GitHub repository.
2. Import that repository in Vercel.
3. Framework preset: **Other** (Vite build command is configured below).
4. Build command: `npm run build`
5. Output directory: `dist`
6. Install command: `npm install`
7. Deploy. Vercel serves the Vite frontend as static assets and routes `/api/*` to the Express catch-all serverless function in `api/[...path].ts`.

### Environment variables

Set these in Vercel Project Settings → Environment Variables when using the server-side account/API endpoints:

- `VAULT_MASTER_KEY`: a long random secret (32+ characters). Keep it server-side; never prefix it with `VITE_`.
- `SESSION_SECRET`: a separate long random secret used for session-token hashing.
- `APP_URL`: your deployed HTTPS origin (optional; used for provider request metadata).
- `NXT_DATA_DIR`: optional writable data directory override. Vercel serverless functions do not provide durable local disk.

### Important persistence limitation

The editor workspace and the browser-side encrypted AI key vault are stored locally in the user's browser. The existing Express account/session/provider-vault/backup API uses a local JSON store. On Vercel, the code uses `/tmp/nxt-server-data` only as a writable best-effort fallback. **Vercel `/tmp` is ephemeral and may be cleared or differ between function instances.** Therefore, server-side accounts, sessions, provider-key records, and cloud backups are not production-durable on Vercel until the JSON store is migrated to a persistent database (for example, a configured Postgres or other durable database). Do not treat `/tmp` as a database. The local browser editor and local encrypted AI vault do not depend on that server-side store.

## AI model selection

Open **AI → Provider Settings**, enter an API key, then leave the API-key field or press **Fetch**. The editor requests the provider's current model catalogue using that provider's official model-list endpoint where available. If the provider blocks browser model-list requests or does not expose discovery, enter the exact model ID in **Custom Model ID**. The app does not invent or silently substitute model IDs. Your AI prompts and selected code are sent to the provider you configure; the provider's own terms and data handling apply.

## Build check

```bash
npm run build
```

## Latest UI and extension hardening update

- The NXT Code brand in the top bar is now keyboard-accessible and toggles native browser fullscreen where supported, with an in-app distraction-free fallback.
- On mobile, the brand is centered independently of the menu and Run/Save controls. Sidebar headings and action rows use safer sizing/line-height rules to prevent clipping and overlap.
- The extension worker remains in an opaque-origin sandbox. Its sandbox CSP now explicitly blocks network connections, forms, objects, and base-URL changes while permitting the extension script runtime and the documented parent-message API.
- The server-side provider vault uses AES-256-GCM. Set a stable, private `VAULT_MASTER_KEY` on the server for durable decryption across restarts. Never expose it through a `VITE_` variable or commit it to source control.

**Source protection note:** browser-delivered HTML, CSS, and JavaScript can always be inspected or copied by someone with access to the site. NXT Code cannot guarantee that client-side source is uncopyable. Keep proprietary algorithms and secrets on a trusted server, never ship private keys in frontend bundles, and use server-side authorization for protected operations.
