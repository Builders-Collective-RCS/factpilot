# FactPilot for Safari

This folder holds the Safari port of FactPilot (macOS and iOS):

- `extension/`: the Safari copy of the web extension (manifest, `background.js`, popup, welcome page, icons).
- `FactPilot/`: the Xcode project (app name `FactPilot`, bundle identifier `com.example.factpilot`), made with `xcrun safari-web-extension-converter`. It does not copy the extension files: it points to `../extension` by relative path, so edits in `extension/` show up in the next build.

## Safari-only manifest: do not swap it into Chrome

`extension/manifest.json` is for Safari only. Its background uses
`"background": { "scripts": ["config.js", "background.js"], "persistent": false }`
instead of Chrome's `"service_worker"`, and `extension/background.js` has Safari and iOS guards
(for example `chrome.contextMenus?.`). **Never copy this manifest over the Chrome `manifest.json` in the
repo root**, and don't package it with `tools/package.py`. The Chrome extension and the Safari extension
are kept as separate copies on purpose.

(The converter warns that Safari doesn't support `persistent`. That warning is expected and harmless.)

## 1. Add config.js

`extension/config.js` holds `FACTPILOT_URL` and `FACTPILOT_SECRET`. It is git-ignored and must stay that
way. Never commit it. Create it in one of two ways:

```sh
# from the repo root, reuse your Chrome config
cp config.js safari/extension/config.js

# or start from the template and fill in the values
cp config.example.js safari/extension/config.js
```

Check that it is ignored: `git check-ignore -v safari/extension/config.js` should print a `.gitignore` rule.
The Xcode project already lists `config.js` as a resource. Without the file the build fails.

## 2. Build in Xcode

1. Open `safari/FactPilot/FactPilot.xcodeproj`.
2. For each target (`FactPilot (macOS)`, `FactPilot Extension (macOS)`, and the iOS ones), open
   Signing & Capabilities and pick your Team.
3. Pick the `FactPilot (macOS)` scheme and "My Mac" (or `FactPilot (iOS)` and a simulator or device),
   then press Run (⌘R). The FactPilot app opens. Its job is to install the extension.

From the command line (no signing, a quick check that it builds):

```sh
cd safari/FactPilot
xcodebuild -project FactPilot.xcodeproj -scheme "FactPilot (macOS)" -destination 'platform=macOS' CODE_SIGNING_ALLOWED=NO build
xcodebuild -project FactPilot.xcodeproj -scheme "FactPilot (iOS)" -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

## 3. Enable the extension in Safari (macOS)

1. Safari → Settings → Advanced: turn on "Show features for web developers".
2. Safari → Settings → Developer: turn on **Allow unsigned extensions** (in older Safari: the Develop menu
   → Allow Unsigned Extensions). You have to do this again each time Safari restarts.
3. Safari → Settings → Extensions: tick **FactPilot**.
4. Allow it on websites when Safari asks, or set it under "Edit Websites…".

On iOS (simulator or device): Settings → Apps → Safari → Extensions → FactPilot → turn it on and allow
websites. iOS Safari has no right-click menu, so use the popup's paste-and-check box there.

## Regenerating the Xcode project

Only do this if you need to. It overwrites `FactPilot/`:

```sh
cd safari
xcrun safari-web-extension-converter extension --project-location . --app-name FactPilot \
  --bundle-identifier com.example.factpilot --swift --no-open --no-prompt --force
```

Don't pass `--copy-resources`, so the project keeps pointing to `extension/`.
