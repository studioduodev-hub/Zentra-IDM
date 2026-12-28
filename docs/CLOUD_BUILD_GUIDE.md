# Cloud Build Guide (GitHub Actions)

## 1. Upload Project to GitHub
Create a new repository on GitHub (e.g. `zentra`), then upload all files from this folder (or push with Git):

```bash
git init
git add .
git commit -m "chore: Phase 0 + Phase 1 Zentra Doom Green UI and cloud build"
git branch -M main
git remote add origin https://github.com/<your-username>/zentra.git
git push -u origin main
```

## 2. Run a Cloud Build
- **Automatic (Windows only):** Every push to `main` builds the Windows `.exe` / `.msi` installer.
- **Manual (Choose OS):** Open **GitHub → Actions → Build Zentra (Cloud) → Run workflow** and tick Windows, macOS, and/or Linux.
- **Release Tag (All 3 OS):**
  ```bash
  git tag v0.1.0
  git push origin v0.1.0
  ```

## 3. Download Your Installer
1. Open the finished run under **Actions**.
2. Scroll down to **Artifacts**.
3. Download `zentra-windows-x64`, `zentra-macos-universal`, or `zentra-linux-x64`.

## Free Tier Tip
For private repositories, macOS runners consume GitHub Actions minutes faster than Windows/Linux. Keep `build_macos` unchecked during everyday development and enable it only when cutting a milestone/release build.
