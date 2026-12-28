# Zentra — Open-Source Download Manager

A fast, clean, open-source **desktop download manager** for Windows, macOS, and Linux — built with **Tauri 2, Rust, React, and TypeScript**.

**Version:** `0.3.0` · **License:** [MIT License](LICENSE) · **Privacy:** Local-first, zero tracking ([PRIVACY.md](PRIVACY.md))

---

## Download & Install (Desktop App)

1. Go to the [**Releases**](https://github.com/studioduodev-hub/Zentra-IDM/releases) page (or the latest run in the [**Actions**](https://github.com/studioduodev-hub/Zentra-IDM/actions) tab while building).
2. Download the installer for your OS:
   - **Windows:** `Zentra_*_x64-setup.exe` (or `.msi`)
   - **macOS:** `Zentra_*.dmg` *(on tagged releases / manual cloud build)*
   - **Linux:** `Zentra_*.AppImage` or `.deb` *(on tagged releases / manual cloud build)*
3. Double-click to install and launch **Zentra** directly from your Start Menu / Applications folder — **no terminal window or browser tab required**.

### Browser Extension (Microsoft Edge / Chrome / Brave / Opera)

1. Download **`zentra-extension-v0.3.0.zip`** from Releases / Actions artifacts and extract it.
2. Open `edge://extensions` (Edge) or `chrome://extensions` (Chrome).
3. Turn on **Developer mode** → click **Load unpacked** → select the extracted folder.
4. Click the **Zentra** toolbar icon to confirm **Auto-capture downloads** is **ON**.

---

## Key Features

- **Native Desktop App + System Tray:** Runs quietly in the background when minimized/closed (`Open Zentra` / `Quit Zentra` tray menu) with native OS completion notifications outside the app.
- **Multi-Connection Download Engine:** Parallel byte-range chunking, HTTP/HTTPS keep-alive pooling, speed limiter, auto-retry, and **reboot-persistent pause & resume**.
- **Smart 7-Folder Sorting:** Automatically organizes downloads into `Downloads/Zentra/` across `Applications`, `Videos`, `Pictures`, `Music`, `Documents`, `Games`, and `Others`.
- **Clean Completion Pop-up:** Big, distraction-free **`Your video / song / file has been downloaded`** dialog with **Open**, **Show in folder**, and **Close** (never exposes full `C:\Users\...` paths in the UI).
- **Queue, Scheduler & Live Monitors:** Priority queues, scheduled start times, live CPU usage and auto-scaling Internet speed graphs, plus persistent **Statistics**.
- **Built-in MCP Server (`server/zentra-mcp.mjs`):** Zero-dependency stdio MCP server exposing 7 tools (`zentra_status`, `zentra_list`, `zentra_probe`, `zentra_add`, `zentra_pause`, `zentra_resume`, `zentra_stats`) for local AI tools.
- **Honest Site Handling:** Automatically detects supported open media and direct files; shows a calm **`Download not allowed`** notice when a website blocks access or requires sign-in verification.

---

## Cloud Build (Standalone Installers — Zero Local Rust Needed)

All native installers are built automatically in the cloud via [`.github/workflows/build.yml`](.github/workflows/build.yml):

- **Push to `main`:** Runs frontend typecheck, Rust unit tests, packages `zentra-extension-v*.zip`, and builds the **Windows `.exe` / `.msi` installer**.
- **Push a tag (e.g. `v0.3.0`) or manual Dispatch:** Builds Windows, macOS, and Linux installers and attaches them to a draft GitHub Release.

---

## Project Structure

```text
├── src-tauri/               # Native Rust + Tauri 2 desktop backend, SQLite & System Tray
├── src/                     # React + TypeScript + Tailwind desktop UI
├── extensions/chromium/     # Chrome & Microsoft Edge MV3 browser extension
├── server/
│   ├── zentra-mcp.mjs       # Zero-dependency stdio MCP server
│   └── zentra-server.mjs    # Optional local Node.js engine for dev mode
├── scripts/                 # Icon generators (#12 Split Wedge mark)
├── .github/workflows/       # Cloud CI/CD installer build workflow
├── LICENSE                  # MIT open-source license
└── PRIVACY.md               # Local-first privacy policy
```

---

## For Developers (Contributing / Local Dev)

### Build Desktop App Locally (Requires Rust + Node.js)

```bash
npm ci
npm run tauri build
```

### UI Dev Mode Without Rust Installed

If you want to contribute UI changes on Windows without installing Rust/C++ Build Tools:

1. Run `npm install`.
2. Run `START-ZENTRA.bat` (starts the optional local Node engine on `127.0.0.1:49322` + Vite UI on `localhost:1420`).

*This fallback is strictly for developers working on the UI without Rust — end users install the native **Zentra** desktop app above.*

---

## Security & Privacy

- Accepts **`http://` and `https://` only** (blocks loopback, embedded credentials, `file:`, `javascript:`, `data:`).
- Never bypasses DRM, paywalls, CAPTCHAs, or sign-in verification checks.
- Never collects telemetry, browsing history, or browser cookies. See [PRIVACY.md](PRIVACY.md).
- Auto-renames conflicting filenames instead of overwriting completed files.
