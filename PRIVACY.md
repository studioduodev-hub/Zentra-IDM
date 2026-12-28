# Zentra Privacy Policy

**Last updated:** December 27, 2026  
**Applies to:** Zentra Desktop / Local Engine (`v0.3.0`) and **Zentra Download Bridge** browser extension for Google Chrome and Microsoft Edge.

Zentra is built to be **local-first and private**. We do not run tracking servers, analytics SDKs, advertising networks, or cloud accounts.

## 1. Data Stored Locally on Your Computer Only

All operational data stays exclusively on your own device:

- **Download history & settings:** Stored locally inside `data/zentra-state.json` (and backup `data/zentra-state.bak.json`) so paused downloads can resume after closing the app or rebooting Windows.
- **Persistent statistics:** Aggregate download counts, file sizes, hostnames, categories, and recent filenames are saved locally inside `zentra-state.json` and can be cleared at any time from **Settings → Statistics → Reset**.
- **Extension preferences:** Auto-capture toggle and last connection status are stored in your browser's local `chrome.storage.local`.

No data is transmitted to the Zentra developers or any third party.

## 2. What Zentra Does NOT Collect

Zentra and the Zentra Download Bridge extension **never** collect, store, or transmit:

- Browser cookies, login sessions, or passwords
- Browsing history or visited page contents
- Payment or personal identity information
- Telemetry, crash dumps, or usage analytics

## 3. Browser Extension Permissions Explained

The **Zentra Download Bridge** extension requests only the minimum permissions needed to work:

- **`downloads`:** Detects new HTTP/HTTPS downloads when **Auto-capture** is enabled, sends the download URL to your local Zentra engine (`http://127.0.0.1:49322`), and cancels the browser's built-in download only after Zentra confirms receipt. If Zentra is offline, the browser keeps the download normally.
- **`contextMenus`:** Adds a right-click **"Send link to Zentra"** option for links.
- **`nativeMessaging`:** Optional bridge to communicate with the compiled Zentra desktop app via standard local stdio messaging.
- **`storage`:** Saves your local Auto-capture toggle and last connection status inside the browser.
- **Host permissions (`youtube.com`, `127.0.0.1:49322`, `localhost:1420`):** Used strictly to display the floating **Zentra Download** button on YouTube watch pages, talk to your local Zentra engine on loopback, and bring the open Zentra tab forward when a download is intercepted.

## 4. Network Connections

Zentra only connects to:

1. **The download URLs you explicitly choose or click** in your browser (HTTP/HTTPS only — loopback, `file:`, `data:`, and `javascript:` URLs are blocked).
2. **Your own local computer (`127.0.0.1:49322`)** between the extension, UI, optional MCP server, and local engine.

Zentra does **not** bypass DRM, paywalls, CAPTCHAs, or sign-in verification controls, and does not automatically execute downloaded executable files.

## 5. Deleting Your Data

- Delete download entries or files directly inside Zentra.
- Reset statistics via **Settings → Statistics → Reset**.
- Remove all local state permanently by deleting `D:\Zentra IDM\data\` (or uninstalling the app and extension).

## 6. Contact

For questions or privacy requests, open an issue in the official Zentra GitHub repository.
