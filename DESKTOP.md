# Video Edit Pro — Desktop App (macOS, Windows & Linux)

Video Edit Pro packages the exact offline web editor (FFmpeg WASM + Whisper + Kokoro TTS) into a free, unsigned **Electron** desktop app for **macOS**, **Windows**, and **Linux**.

It serves the bundled `dist/` folder over a custom privileged `app://video-editor/` protocol with `COOP` / `COEP` headers enabled so:
- `SharedArrayBuffer` (FFmpeg WASM) works identically to the browser.
- Downloaded Whisper & Kokoro AI models persist across restarts at a fixed origin.
- No local port is opened, and nothing leaves your device except on-demand AI model downloads.

---

## Local Development & Packaging

```bash
# Build desktop bundle and launch Electron locally
npm run desktop:dev

# Build unsigned installers locally
npm run desktop:mac    # dist -> release/*.dmg, *.zip (arm64 + x64)
npm run desktop:win    # dist -> release/*.exe (NSIS + portable, x64)
npm run desktop:linux  # dist -> release/*.AppImage, *.deb (x64)
```

> Note: Building Windows/Linux installers is best done via GitHub Actions below (native runners handle every platform cleanly).

---

## Automated Free Releases (macOS + Windows + Linux)

The workflow [`.github/workflows/release-desktop.yml`](.github/workflows/release-desktop.yml) builds all three operating systems automatically and publishes all installers + `SHA256SUMS.txt` to **GitHub Releases** — no signing certificates required.

To publish a release:

```bash
# 1. Update "version" in package.json if needed (currently 1.0.0)
# 2. Commit and push your changes
git add .
git commit -m "Add Electron desktop app for macOS, Windows, and Linux"
git push

# 3. Tag and push to trigger the multi-OS release build
git tag v1.0.0
git push origin v1.0.0
```

You can also run the workflow manually from **GitHub → Actions → Build Desktop Releases** to test builds without creating a tag.

### Generated installers
- **macOS (Apple Silicon & Intel):** `Video-Edit-Pro-<ver>-mac-arm64.dmg`, `Video-Edit-Pro-<ver>-mac-x64.dmg` (+ `.zip`)
- **Windows (x64):** `Video-Edit-Pro-<ver>-win-x64.exe` (NSIS installer & portable)
- **Linux (x64):** `Video-Edit-Pro-<ver>-linux-x64.AppImage`, `Video-Edit-Pro-<ver>-linux-x64.deb`

---

## Installing via Homebrew (macOS)

1. Create a public GitHub repo named **`bibinantony1998/homebrew-tap`**.
2. Copy [`packaging/homebrew/video-edit-pro.rb`](packaging/homebrew/video-edit-pro.rb) into that repo at `Casks/video-edit-pro.rb`.
3. Paste the `arm64` and `x64` `.dmg` checksums from the GitHub Release's `SHA256SUMS.txt`.
4. Anyone can then install with:

```bash
brew tap bibinantony1998/tap
brew install --cask video-edit-pro
```

---

## User First-Launch Notes (Unsigned Builds)

- **macOS:** If Gatekeeper says the app is damaged or from an unidentified developer:
  ```bash
  xattr -cr "/Applications/Video Edit Pro.app"
  ```
  (or Right-click the app in Applications → **Open**).
- **Windows:** On SmartScreen ("Windows protected your PC"), click **More info → Run anyway**.
- **Linux (AppImage):**
  ```bash
  chmod +x Video-Edit-Pro-*.AppImage
  ./Video-Edit-Pro-*.AppImage
  ```
- **Linux (.deb — Ubuntu/Debian):**
  ```bash
  sudo apt install ./Video-Edit-Pro-*.deb
  ```
