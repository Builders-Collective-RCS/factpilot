# FactPilot for Safari

This folder holds the Safari port of FactPilot (macOS, and iOS for iPhone and iPad):

- `extension/`: the Safari copy of the web extension (manifest, `background.js`, popup, welcome page, icons).
- `FactPilot/`: the Xcode project (app name `FactPilot`, bundle identifiers `com.builderscollective.factpilot` for the app and
  `com.builderscollective.factpilot.extension` for the extension, the same on iOS and macOS), made with `xcrun safari-web-extension-converter`. It does not copy the extension files: it points to `../extension` by relative path, so edits in `extension/` show up in the next build.

## Safari-only manifest: do not swap it into Chrome

`extension/manifest.json` is for Safari only. Its background uses
`"background": { "scripts": ["config.js", "background.js"], "persistent": false }`
instead of Chrome's `"service_worker"`, and `extension/background.js` has Safari and iOS guards
(for example `chrome.contextMenus?.`). **Never copy this manifest over the Chrome `manifest.json` in the
repo root**, and don't package it with `tools/package.py`. The Chrome extension and the Safari extension
are kept as separate copies on purpose.

(The converter warns that Safari doesn't support `persistent`. That warning is expected and harmless.)

## Before you start

You need a Mac with Xcode installed, and an Apple ID added in Xcode > Settings > Accounts.

## 1. Add config.js

`extension/config.js` holds `FACTPILOT_URL` and `FACTPILOT_SECRET`. It is git-ignored and must stay that
way. Never commit it. Create it in one of two ways:

```sh
# from the repo root, reuse your Chrome config
cp config.js safari/extension/config.js

# or start from the template and fill in the values
cp config.example.js safari/extension/config.js
```

If you don't have a Chrome config, ask the project owner for the two values privately. Never paste them into
chat or commit them.

Check that it is ignored: `git check-ignore -v safari/extension/config.js` should print a `.gitignore` rule.
The Xcode project already lists `config.js` as a resource. Without the file the build fails.

## 2. Build in Xcode

1. Open `safari/FactPilot/FactPilot.xcodeproj`.
2. The project is set up for the Paced Breathing LLC team (`ZL88YNBZC6`) with the bundle identifiers
   `com.builderscollective.factpilot` (app) and `com.builderscollective.factpilot.extension` (extension). Your
   Apple ID must be a member of that team: add it in Xcode > Settings > Accounts.
3. Pick the `FactPilot (macOS)` scheme and "My Mac" (or `FactPilot (iOS)` and a simulator or device),
   then press Run (⌘R). The FactPilot app opens. Its job is to install the extension.

The committed bundle identifiers belong to the publisher's Apple team and are the ones used for release
builds. To test with your own team, change them locally: the app's (for example `com.yourname.factpilot`) and
the extension's, which must stay prefixed by the app's (for example `com.yourname.factpilot.Extension`). Also
change `extensionBundleIdentifier` in `FactPilot/Shared (App)/ViewController.swift` to match the extension's,
or the macOS app looks for the wrong extension. Don't commit these changes or your DEVELOPMENT_TEAM.

Don't commit team or bundle identifier changes. Before committing, look at `git diff safari/FactPilot` and
undo only those lines. Keep ENABLE_OUTGOING_NETWORK_CONNECTIONS = YES on the macOS extension target, because
the extension needs it to reach the server.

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
websites. iOS Safari has no right-click menu, so use the floating button or the popup there.

### The floating button

`extension/content.js` adds a round FactPilot button to https pages. It still needs website access: it
appears only on websites you allow, so to get it everywhere, choose Allow for all websites.

- It stays on screen and can be dragged anywhere on the visible screen, up to 10px from each edge (plus the
  safe areas). It starts near the bottom-right corner. A press that moves more than 6px is a drag, never a tap.
  Resizing, rotating, zooming or Safari's toolbar only pull it inside when needed; it then goes back to where
  you put it. The position is kept per page only, in memory; the `storage` permission is used only for the
  button setting in the popup.
- With text selected, it pulses gently. One tap checks the selected text, and the text stays selected.
- With nothing selected, a tap turns on "tap a paragraph" mode: the button turns into an X, the paragraphs
  on screen are tinted, and tapping one checks it (links in it don't open). The mode stays on for the next
  paragraph and ends with the X, Escape, a new selection or leaving the page. A block with under 20 or over
  6,000 characters doesn't count as a paragraph: it isn't tinted and a tap on it is ignored. Neither does a
  block that only wraps other blocks (like the table cell around a list of stories); the blocks inside it do.
- The result card has a Share button that opens the share sheet (or copies the text if there is none). It
  shares the site name, the claim, the verdict, the explanation and the source sites, never the page address.
- On iPhone and iPad (touch screens) the card is a sheet at the bottom of the screen; on the Mac it is a card at
  the top right. On the sheet, the X has a 44px tap area and stays above the card's animated content.
- On any touch screen, the sheet has a grey drag handle at the top that stays visible while the text scrolls.
  Drag it up to make the sheet taller (up to the visible window height minus the top safe area and 48px) or
  down to make it shorter (never below the height it opened at). It stays where you let go. Dragging the
  handle doesn't scroll the page behind it. The Mac card has no handle.

## 4. Test it

Select a sentence on a page, right-click and choose **Fact Check**. A verdict card should appear. "Couldn't
reach the fact-check service" means the request failed: check your connection, that `FACTPILOT_URL` is right,
and that the extension is allowed to reach the service. "Can't find variable: FACTPILOT_URL" means `config.js`
is not loading.

## 5. iPhone and iPad

To run FactPilot on a real iPhone or iPad:

1. Connect the phone to the Mac once with a data cable (not a charge-only one), and tap **Trust** when the
   phone asks whether to trust this Mac.
2. On the phone: Settings → Privacy & Security → **Developer Mode**: turn it on. The phone restarts.
3. In Xcode, open `safari/FactPilot/FactPilot.xcodeproj` (it already uses the Paced Breathing LLC team, see
   step 2 of "Build in Xcode").
4. Pick the `FactPilot (iOS)` scheme, choose your phone as the destination and press Run (⌘R).
5. If the phone won't open the app: Settings → General → VPN & Device Management, choose your developer
   account and trust it. Then press Run again.
6. Settings → Apps → Safari → Extensions → FactPilot: turn it on and allow websites.

To use it: select text on a page, tap the menu button next to the address bar, choose **FactPilot**, then tap
**Check**. The popup fills in the selected text, and nothing is sent until you tap Check. Or, on https pages,
select text and tap the round floating button, or tap the button and then tap a paragraph (see "The floating
button" above): both start the check right away.

## 6. TestFlight

Version 1.0 is live on the App Store for iPhone and iPad; the Mac version is in TestFlight only. Builds for both
are uploaded as described here. Don't connect Xcode Cloud: it builds from git, where the gitignored `config.js`
doesn't exist, so the build would fail.

**Build number.** Each upload needs a build number that has not been used on that platform before (iOS and
macOS count separately). Check the builds already in App Store Connect and pick an unused one. The number is
`CURRENT_PROJECT_VERSION` on four lines of `FactPilot/FactPilot.xcodeproj/project.xcproj`: change all four.
`MARKETING_VERSION` (1.0) is on four lines too. Once a version is released on the App Store, the next update on
that platform needs a higher one.

**Archive.** For us, Xcode Organizer's "Distribute App" button did nothing on both platforms (cause unknown),
so archive and upload from the terminal instead. Archive in Xcode (Product > Archive) or, with Xcode quit,
from the repo root:

```sh
mkdir -p ~/Library/Developer/Xcode/Archives/$(date +%Y-%m-%d)

# macOS (verified)
xcodebuild archive -project safari/FactPilot/FactPilot.xcodeproj -scheme "FactPilot (macOS)" \
  -destination 'generic/platform=macOS' \
  -archivePath ~/Library/Developer/Xcode/Archives/$(date +%Y-%m-%d)/"FactPilot (macOS) build N.xcarchive" \
  -allowProvisioningUpdates

# iOS (verified)
xcodebuild archive -project safari/FactPilot/FactPilot.xcodeproj -scheme "FactPilot (iOS)" \
  -destination 'generic/platform=iOS' \
  -archivePath ~/Library/Developer/Xcode/Archives/$(date +%Y-%m-%d)/"FactPilot (iOS) build N.xcarchive" \
  -allowProvisioningUpdates
```

Replace `N` with the build number. Success ends with `** ARCHIVE SUCCEEDED **`. These commands need the
scheme to exist as a shared scheme on your Mac; if xcodebuild says it can't find the scheme, archive in Xcode.

**Upload.** Run the export from a folder outside the repo. It uploads straight to App Store Connect:

```sh
ARCHIVE=$(ls -dt ~/Library/Developer/Xcode/Archives/*/"FactPilot (macOS)"*.xcarchive | head -1)  # or "FactPilot (iOS)"
echo "$ARCHIVE"
xcodebuild -exportArchive -archivePath "$ARCHIVE" -exportOptionsPlist ~/ExportOptions-testflight.plist \
  -exportPath ./export -allowProvisioningUpdates
```

Success ends with `Upload succeeded.` and `** EXPORT SUCCEEDED **`; then the build appears in TestFlight.

`~/ExportOptions-testflight.plist` lives in your home folder, not in the repo. It has six keys:

- `method`: `app-store-connect`
- `destination`: `upload`
- `teamID`: `ZL88YNBZC6`
- `signingStyle`: `automatic`
- `uploadSymbols`: true
- `manageAppVersionAndBuildNumber`: false

**Permission.** The person uploading needs "Access to Cloud Managed Distribution Certificate". An Admin ticks it
for them in App Store Connect (Users and Access).

## Known limitations

- iOS Safari has no right-click menu, so on iPhone and iPad checks go through the floating button or the popup.
- The floating button does not appear on http pages or inside iframes, and it never checks text in input boxes
  or editable areas. Like the popup, it sends only the selected text or the tapped paragraph, with no page
  context.
- Sources are often missing. The result may show only what was searched for.
- The Mac version is not on the App Store. It is in TestFlight only (see "6. TestFlight"); otherwise build it
  yourself in Xcode.
- After a Mac TestFlight update, we saw Safari leave the extension switched off (cause unknown). Turn it back on
  in Safari > Settings > Extensions.

## Troubleshooting

If the phone shows old behavior, check that Xcode opened `safari/FactPilot` in this repo (not another copy of
the project), then delete the FactPilot app from the phone and run it again from Xcode.

If Safari lists FactPilot twice, quit Safari and Xcode, run
`rm -rf ~/Library/Developer/Xcode/DerivedData/FactPilot*`, rebuild, and uninstall any leftover entry in
Safari > Settings > Extensions.

## Regenerating the Xcode project

Only do this if you need to. It overwrites `FactPilot/`:

```sh
cd safari
xcrun safari-web-extension-converter extension --project-location . --app-name FactPilot \
  --bundle-identifier com.builderscollective.factpilot --swift --no-open --no-prompt --force
```

Don't pass `--copy-resources`, so the project keeps pointing to `extension/`.
