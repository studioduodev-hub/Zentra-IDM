# Zentra Chrome & Edge Extension — Setup Guide

## What Is Built
This folder contains a complete **Manifest V3** browser extension for Google Chrome and Microsoft Edge:
- `manifest.json` — least-privilege permissions (`downloads`, `contextMenus`, `nativeMessaging`, `storage`)
- `background.js` — right-click **"Send link to Zentra"**, optional download interception, and HTTP/HTTPS safety checks
- `popup.html` / `popup.css` / `popup.js` — Light Mode extension popup with connection status, Auto-Capture toggle, and manual URL sender
- `icons/` — `16px`, `48px`, and `128px` Zentra icons
- `native-host/` — Native Messaging host manifest template + Windows registration script

> **Important Note:** The Chrome extension **is built and loads cleanly right now**. Live handoff into the desktop app requires the built **`zentra.exe`** native messaging stdio bridge to be installed and registered with your Extension ID.

## Step 1 — Load the Extension in Chrome (or Edge)
1. Open Chrome and navigate to `chrome://extensions` (Edge: `edge://extensions`).
2. Turn **ON** **Developer mode** (top-right toggle).
3. Click **Load unpacked**.
4. Select this folder:
   ```text
   D:\Zentra IDM\extensions\chromium
   ```
5. Pin **Zentra Download Bridge** to your toolbar and copy its **Extension ID** shown on the card.

## Step 2 — Register the Native Messaging Host (After Installing Zentra `.exe`)
Run this command in PowerShell (no admin needed):

```powershell
powershell -ExecutionPolicy Bypass -File "D:\Zentra IDM\extensions\chromium\native-host\register-windows.ps1" -ExtensionId "YOUR_EXTENSION_ID_HERE"
```

If `zentra.exe` is installed in a custom path, pass `-ZentraExePath "C:\path\to\zentra.exe"`.

## Step 3 — Verify
1. Click the **Zentra** icon in Chrome's toolbar.
2. Click **Check connection**.
3. Right-click any downloadable HTTP/HTTPS link → **Send link to Zentra**.
4. Optionally turn on **Auto-capture downloads** to hand off new downloads automatically.
