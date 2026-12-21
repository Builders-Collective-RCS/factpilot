# FactPilot — Agent Instructions

FactPilot is a **prototype** Chrome extension (Manifest V3) that lets users select text on any webpage, right-click, and get an AI fact-check verdict in an on-page card. A Safari version lives in `safari/` and is on the App Store for iPhone and iPad. The extension calls a small Cloudflare Worker (in `worker/`) that holds the Gemini API key and does the fact-checking, so users need no API key. See `README.md` for the full project overview, setup steps, and Roadmap.

## Project philosophy — read this first

This is a learning-focused portfolio project, not a production codebase. Keep changes **minimal and scoped** to whatever the issue/PR comment actually asks for — don't refactor unrelated code, don't introduce new frameworks or dependencies, and don't "improve" things beyond what was requested. If a task seems to call for a significant architecture change, flag that in a comment instead of just doing it.

## Tech stack

- **Extension:** Manifest V3, plain JavaScript (no build step, no frameworks, no TypeScript). Background logic lives in `background.js` as a service worker. It reads the page, shows a loading card, sends the selected text and page context to the Worker (`POST /check`, with the `X-FactPilot-Key` header), and shows the result or an error in an on-page card built with a closed Shadow DOM. Its settings are `FACTPILOT_URL` and `FACTPILOT_SECRET` in the gitignored `config.js` (copy from `config.example.js`). The toolbar popup is `popup.html`, `popup.css` and `popup.js`: a "How to use" button (opens `welcome.html`) and a paste-and-check box. The popup never calls the Worker itself (the secret is loaded only in the service worker): it sends `{ type: "check-pasted-text", text }` to `background.js` with `chrome.runtime.sendMessage`. Inline scripts are blocked in extension pages, so popup code stays in `popup.js`, and the popup builds its result with `textContent`, never `innerHTML`. `MAX_CHARS` in `popup.js` and `maxlength` in `popup.html` must match the Worker's claim limit.
- **Worker:** `worker/` is a Cloudflare Worker: `worker/src/index.js`, the prompt in `worker/src/prompt.js`, config in `worker/wrangler.jsonc`, a sample request in `worker/test/sample-request.json`. Use `npx wrangler` from `worker/` (Wrangler is a local devDependency, no global install). The secrets `FACTPILOT_SECRET` and `GEMINI_API_KEY` are set with `npx wrangler secret put` when deployed, or in `worker/.dev.vars` (gitignored) for local development. Checks run in this order: secret, route and method, rate limit, size limits and body parse, then Gemini. Error codes: 401, 404, 405, 429, 400, 413, 502. The rate limit is set in `wrangler.jsonc` and the size limits are constants at the top of `index.js`; the extension's cuts in `background.js` (`readPage`, `prepareClaim`, `trimPage`) must stay in step with those size limits. The Worker never logs the claim, page text, request or response bodies, or keys.
- **Support page:** `support/` is a separate Cloudflare Worker (`factpilot-support`, https://factpilot-support.factpilot.workers.dev/) that returns one static HTML page for the App Store listing: `support/src/index.js`, config in `support/wrangler.jsonc`. It has no secrets and no dependencies of its own. Keep it separate from the fact-check Worker.
- **Get page:** `get/` is the "Get FactPilot" landing page Worker (`factpilot`, https://factpilot.factpilot.workers.dev/), built like `support/`: one static HTML page in `get/src/index.js`, config in `get/wrangler.jsonc`.
- **AI model:** Google Gemini, called by the Worker via the `/v1beta/interactions` endpoint (not the older `/v1beta/models/{model}:generateContent` pattern — that's deprecated for this project). Auth is via an `x-goog-api-key` header (the value comes from the Worker secret `GEMINI_API_KEY`), not a `?key=` query param. The Worker asks for structured output with a JSON schema (`response_format`) and caps the reply length with `generation_config.max_output_tokens`.
- **Search grounding:** enabled via `tools: [{ type: "google_search" }]` in the request body built in `worker/src/index.js` — this is core to the product, don't remove it.
- **Testing tooling:** `testing/test_prompt.py`, `testing/run_eval.py`, and `testing/cases.json` — standalone Python tooling (uses `requests`) that calls Gemini directly (not through the Worker) against a fixed set of claims with expected answers, saving results to gitignored CSV and JSON files. `run_eval.py` keeps its own copy of the prompt (`PROMPT_TEMPLATE`), `test_prompt.py` uses an older, simpler prompt, and both read the key from their own gitignored `testing/config.py`. This is dev tooling only — it never runs inside the extension itself, since browsers have no Python runtime.

## Important: this API has changed multiple times already

During development, Google deprecated a model name, then changed the entire API endpoint shape (from `generateContent` to `/v1beta/interactions`) within the same project's lifetime. **Do not assume any previously-working model name or request shape is still current.** If a task involves touching the Gemini API call (now in `worker/src/index.js`, plus the harness scripts in `testing/`), verify against current documentation (`https://ai.google.dev/gemini-api/docs/models` and `https://ai.google.dev/gemini-api/docs/google-search`) rather than pattern-matching to what's already in the code.

## Security — never violate these

- **Never put API keys or secrets in the repo, and never print them.** `config.js` (holds `FACTPILOT_SECRET`), `testing/config.py` (holds a real Gemini key) and `worker/.dev.vars` (local Worker secrets) are gitignored — keep it that way. Never hardcode a key or secret directly into `background.js`, anything in `worker/`, `test_prompt.py`, or any tracked file, even temporarily, and don't echo them in commands, logs or chat. The deployed Worker's secrets (`FACTPILOT_SECRET`, `GEMINI_API_KEY`) are set only with `npx wrangler secret put`.
- `FACTPILOT_SECRET` ships inside the packaged extension, so anyone who unpacks it can read it: it is only a speed bump, not real security. The real protections are on the Worker: the rate limit, the size limits, the fixed server-side prompt and schema, and the `max_output_tokens` cap. Don't weaken them.
- `config.example.js` and `testing/config.example.py` are the tracked placeholder templates (no real key, safe to commit). The real `config.js` and `testing/config.py` stay gitignored.
- If a task requires referencing where a key or secret comes from, reference the existing patterns — `FACTPILOT_URL` and `FACTPILOT_SECRET` in the extension, `env.FACTPILOT_SECRET` and `env.GEMINI_API_KEY` in the Worker, `GEMINI_API_KEY` in `testing/config.py` — don't invent a new config mechanism.

## Response parsing pattern

Gemini's response has an `interaction.steps` array. The Worker (`readAnswer` in `worker/src/index.js`) extracts the actual answer like this:
1. Find the step where `type === "model_output"`
2. Within its `content` array, find the block where `type === "text"`
3. That block's `text` field is the answer

This logic is duplicated intentionally in `worker/src/index.js` (JS), `testing/run_eval.py` (`extract_text`) and `testing/test_prompt.py` (`extract_answer`) — keep them in sync if it changes.

The extension does not parse Gemini's reply itself. It validates the Worker's reply with `readReply` in `background.js`. The reply shape (`verdict`, `justification`, `missing_context`, `sources`, `queries`) is a contract between `readAnswer` in `worker/src/index.js` and `readReply` — change them together. The popup message has a contract too: `checkPastedText` in `background.js` answers `{ ok: true, reply, tip, feedbackUrl }` or `{ ok: false, message }`, and `popup.js` reads exactly those fields, so change them together.

## Permissions

`manifest.json` requests three permissions plus one host permission, each for a specific reason:
- `contextMenus` — adds the right-click "Fact Check" option
- `scripting` — reads the page and injects the loading, result and error card into it (service workers have no DOM)
- `activeTab` — temporary access to the current tab, granted only on the user's context-menu click, instead of requesting permanent access to every site (`<all_urls>`)
- `host_permissions` for the Worker URL (`https://factpilot-proxy.factpilot.workers.dev/*`) — lets the extension call the Worker; if the Worker is deployed elsewhere, change this and `FACTPILOT_URL` together

The toolbar popup needs no extra permission: it opens the welcome page with `chrome.tabs.create` and talks to the service worker with `chrome.runtime.sendMessage`.

Don't add broader permissions than a task actually requires.

## Current status

The prototype works end to end: select text, right-click Fact Check, a loading card appears right away and is replaced in place by the verdict (TRUE, FALSE, MISLEADING, OUTDATED, UNCLEAR, OPINION or NOT_CHECKABLE), justification, missing context and clickable sources (https only, up to 3, or the search queries when the model gives no citations), plus a small "Report a problem" link to a prefilled feedback form (0.1.2). The extension calls the Cloudflare Worker in `worker/`, which holds the Gemini key and does the fact-checking with Google Search grounding. Errors show inside the card (no `alert()`), and the request has a 25-second timeout and a stale-result guard, so only the latest check per tab is shown. The evaluation harness and prompt v1 (Roadmap items 1-2 in `README.md`) are done, and sources and the prompt are in the product (Roadmap items 3-4). Escape closes the card, and version 0.1.3 added a welcome page that opens once on first install, short tips in the card for very long or very short selections, and a "!" toolbar badge on pages where Chrome blocks extensions. Version 0.1.4 (live on the Chrome Web Store, unlisted) adds the toolbar popup (a "How to use" button and a paste-and-check box for places where right-click doesn't work, like Google Docs), tips worded to fit pasted text too, and a hint to turn on "Allow access to file URLs" for files on your computer. What remains in Roadmap item 6: a decision about how much page text to send, since pages can be logged-in or private. See the "Status" and "Roadmap" sections in `README.md` for the full order of what's built versus what's still open. Keep `README.md` in sync if you complete a Roadmap item. The Safari port (`safari/`) is version 1.0: live on the App Store for iPhone and iPad (published by Paced Breathing LLC), and in TestFlight only on the Mac. Its support page is in `support/`.

## Safari port

The Safari version (macOS and iOS) lives in `safari/`; see `safari/README.md` for build steps.

- `safari/extension/` is a separate copy of the extension. Change the Chrome files at the repo root and the Safari files separately: a change to one does not reach the other.
- The Safari manifest uses `"background": {"scripts": ["config.js", "background.js"], "persistent": false}`. Never copy it to the Chrome manifest, and never switch it back to `service_worker`.
- All text files in `safari/extension/` must stay ASCII-only (use `\u` escapes in JavaScript or HTML entities in HTML); Safari garbles non-ASCII characters.
- iOS is detected by `chrome.contextMenus` being undefined (`isIOS` in `popup.js`, with the user agent as a fallback). `popup.js` gives `body` the class `ios` or `safari`, and the `ios-only` / `desktop-only` classes switch the text.
- The Xcode project lists each extension file by name, so a new file needs an Xcode project change. That is why `welcome.html` loads `popup.js` instead of its own script.
- `safari/extension/config.js` is gitignored. The Xcode project's development team is `ZL88YNBZC6`; don't change it or the bundle identifiers. Keep `ENABLE_OUTGOING_NETWORK_CONNECTIONS = YES` on the macOS extension target, because the extension needs it to reach the server.
- The bundle identifiers are `com.builderscollective.factpilot` (app) and `com.builderscollective.factpilot.extension` (extension), the same on iOS and macOS; they belong to the publisher's Apple team and are used for release builds. `extensionBundleIdentifier` in `safari/FactPilot/Shared (App)/ViewController.swift` must always match the extension's identifier.
- After a Mac TestFlight install, the right-click "Fact Check" item was missing while it was created only in `onInstalled`. Creating it on every start fixed that: `createContextMenu()` runs at the top level of `safari/extension/background.js` (`removeAll` first, so there is no duplicate id error). Don't move it back into `onInstalled`.
- On any touch screen, the result sheet has a drag handle that resizes it (code in `showPanel` in `safari/extension/background.js`, only when `(hover: none)` matches); the Mac card has none.
- TestFlight builds: see "6. TestFlight" in `safari/README.md`. Build numbers must be unused on each platform; `CURRENT_PROJECT_VERSION` is on four lines of `safari/FactPilot/FactPilot.xcodeproj/project.xcproj`. The next iOS update also needs a higher `MARKETING_VERSION`, because 1.0 is already released. Don't connect Xcode Cloud: it can't see the gitignored `config.js`.

## Releasing

- Raise `version` in `manifest.json`, then run `python tools/package.py` to build `dist/factpilot-<version>.zip`.
- `tools/package.py` lists the packaged files explicitly. When you add a runtime file to the extension (a page, script or stylesheet), add it to `files` there too, or the zip will not contain it.
- Test the zip by unzipping it into a fresh folder outside the project and loading that unpacked. The zip holds the real `config.js`, so never commit or share it, and delete the test folder afterward.
- The privacy policy is not in this repo (it is the separate `factpilot-privacy` Worker) and also covers the Safari app. When what either version sends changes, say so in a comment so the policy and the store's Privacy practices answers get updated.
- The repo uses LF line endings. Don't convert files to CRLF.

## Evaluation and cost rules

- `worker/src/prompt.js` (the prompt the product uses) and `PROMPT_TEMPLATE` in `testing/run_eval.py` must be kept in sync. Any prompt change must be run through the eval harness in `testing/` before merging.
- Never use the holdout cases for tuning or as prompt examples.
- Scripts that call the Gemini API must have a hard `max_calls` limit and log token usage and search-query counts. Never write unattended or endless loops.
- Grounded requests are billed per search query. A spending budget has been agreed with the team, so keep runs deliberate and check the real balance in AI Studio.
- Repeat runs are allowed through `run_eval.py --repeats N`, always together with a `--max-calls` limit that covers the total number of calls (cases x repeats). `run_eval.py` prints an estimated cost for every run and appends it to the gitignored `testing/spend_log.jsonl`.
- Do not add automated tuning loops or unattended runs unless the issue explicitly asks for them.
- Never commit API keys, secrets or copyrighted article text, and never print keys or secrets.
