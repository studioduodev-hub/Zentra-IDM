# Zentra Download Manager

A fast, clean, local-first download manager for Windows (with cross-platform Tauri 2 support for macOS & Linux), smart 7-folder sorting, reboot-persistent resume, a Chromium/Edge extension, and a built-in zero-dependency MCP server.

**Version:** `0.3.0` · **License:** [MIT License](LICENSE) · **Privacy:** Local-first, zero tracking ([PRIVACY.md](PRIVACY.md)).

## Features

- **Pure Light Mode UI:** Crisp rounded floating cards, `#12 Split Wedge` geometric mark, responsive layout (docked right panel on wide screens, slide-over drawer on compact windows), custom confirmation modals, and double-click/right-click context menu.
- **Turbo Multi-Connection Engine (`server/zentra-server.mjs`):**
  - Up to **16 parallel byte-range connections** per file with HTTP/HTTPS keep-alive pooling and 1 MB disk I/O buffers.
  - **Reboot-persistent resume:** Crash-safe atomic `fsync` state writes + backup file (`zentra-state.bak.json`) + real disk byte-offset reconciliation on restart.
  - **Real Scheduler:** Hold downloads until a chosen date/time and auto-start automatically.
  - **Smart Auto-Detect:** Inspects MIME types, `Content-Disposition`, and HTML `og:image` pages; flags webpages/anti-bot checks honestly with clean error messages.
  - **Live System Monitors:** Real CPU usage and smart auto-scaling Internet speed graph (`KB/s` → `MB/s`) plus parallel chunk bars in Power user mode.
- **Smart 7-Folder Sorting:** Saves automatically into `Downloads\Zentra\` across `Applications`, `Videos`, `Pictures`, `Music`, `Documents`, `Games`, and `Others`.
- **Persistent Statistics:** Tracks Today, 7 days, 30 days, All time, Top sites, Categories, and recent completed files — kept even after files are deleted from disk or cleared from the list.
- **Browser Extension (`extensions/chromium/`):**
  - **Automatic download interception** for Chrome and Microsoft Edge (with configurable file-type filters in **Settings → Browser integration**, intercept-all ON by default).
  - **2-step YouTube flow:** Floating **`Z Download ▾`** pill → compact dropdown → Zentra's own **`Download video`** dialog (`MP4 video | Audio only`, **`Whole video | Only a part`** clip cutting, `MP3 / M4A / Opus / FLAC`, editable filename/folder, `Open when finished`, `Later ▾`). When a site blocks access or requires sign-in verification, Zentra shows a clean **`Download not allowed`** notice instead of a raw error code.
- **Built-in MCP Server (`server/zentra-mcp.mjs`):** Zero-dependency stdio JSON-RPC 2.0 MCP server with 7 tools (`zentra_status`, `zentra_list`, `zentra_probe`, `zentra_add`, `zentra_pause`, `zentra_resume`, `zentra_stats`).

## Quick Start (Windows — No Rust Required)

1. Double-click **`START-ZENTRA.bat`**.
2. Keep the console window open — Zentra launches at `http://localhost:1420` backed by the real local engine on `http://127.0.0.1:49322`.

### Load Browser Extension (Edge / Chrome)

1. Open `edge://extensions` (Microsoft Edge) or `chrome://extensions` (Google Chrome).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `extensions/chromium`.
4. Click the extension icon to verify **Connected** and **Auto-capture downloads** is **ON**.

### Optional Media Tools

For authorized non-DRM media downloads, Zentra uses system-installed **`yt-dlp`** and **`ffmpeg`** on your `PATH`.

## Cloud Build (Standalone Desktop Installers)

No local Rust/C++ toolchain is needed to produce native installers:

1. Push this repository to GitHub (includes `LICENSE`, `PRIVACY.md`, and `.github/workflows/build.yml`).
2. Open the **Actions** tab and run the workflow (pushing to `main` builds Windows `.exe`/`.msi` and packages `zentra-extension-v*.zip` automatically; tags like `v0.3.0` or manual dispatch also build macOS and Linux).
3. Download the built installer and extension ZIP from the workflow artifacts (or draft GitHub Release on tags) to test on any Windows laptop.

## Project Structure

```text
├── src/                     # React + TypeScript + Tailwind UI
├── server/
│   ├── zentra-server.mjs    # Zero-dependency real local download engine (127.0.0.1:49322)
│   └── zentra-mcp.mjs       # Zero-dependency stdio MCP server
├── extensions/chromium/     # Chrome & Microsoft Edge MV3 extension
├── src-tauri/               # Tauri 2 Rust desktop backend & icons
├── scripts/                 # Flat Split Wedge PNG icon generators
├── .github/workflows/       # Cloud CI/CD installer build workflow
├── PRIVACY.md               # Store-ready privacy policy
└── START-ZENTRA.bat         # One-click Windows launcher
```

## Security & Safety

- Accepts **`http://` and `https://` only** (blocks loopback, embedded credentials, `file:`, `javascript:`, `data:`).
- Never bypasses DRM, paywalls, CAPTCHAs, or sign-in verification checks.
- Never silently reads browser cookies or auto-executes downloaded executables.
- Auto-renames conflicting filenames instead of overwriting completed files.
