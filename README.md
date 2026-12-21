# FactPilot

A browser extension for Chrome and Safari that lets you select text on any webpage, or paste text into its toolbar popup, and get an AI-generated fact-check verdict. Live on the Chrome Web Store (unlisted) as version 0.1.4, and on the App Store for iPhone and iPad as version 1.0.

## How it works

1. Select text on any webpage
2. Right-click and choose "Fact Check"
3. A loading card appears right away. The extension sends the selected text and some page context (title, URL, publish date and article text) to the FactPilot Worker, a small Cloudflare Worker (`POST /check`)
4. The Worker holds the Gemini API key as a secret. It builds the prompt on the server, asks Gemini (which runs a real Google Search behind the scenes) for a verdict in a fixed JSON format, checks the answer, and returns the verdict, justification, missing context and sources
5. The loading card is replaced in place by the result. Errors also show inside the card

**Toolbar popup (0.1.4).** For places where right-click doesn't work (Google Docs, for example), click the FactPilot icon in the toolbar, paste text into the box and press Check. The popup does not call the Worker itself: it sends the text to the service worker (`background.js`) with `chrome.runtime.sendMessage`, which makes the same `/check` request (with no page details) and sends back the verdict, explanation, sources and a tip. The result is shown in the popup. The popup also has a "How to use" button that reopens the welcome page.

Users need no API key: the Gemini key lives only in the Worker.

## Status

**Done:**
- [x] Context menu integration (Manifest V3)
- [x] Cloudflare Worker proxy (`worker/`) that holds the Gemini API key, builds the prompt, calls Gemini with search grounding and a JSON schema, and validates the answer
- [x] Result shown in an on-page card: a loading card appears right away and is replaced in place
- [x] Prompt tested on 26 claims with `testing/test_prompt.py`
- [x] Verdict labels TRUE / FALSE / MISLEADING / OUTDATED / UNCLEAR / OPINION / NOT_CHECKABLE
- [x] Sources shown in the card: up to 3, clickable (https only, opening in a new tab), or the search queries when the model gives no citations (citations are optional)
- [x] Page title, URL, publish date and article text sent with the claim (the title, URL and published date are also sent when the page has no article text; the article text itself is only sent when it exists)
- [x] Friendly error messages, shown inside the card
- [x] 25-second timeout and a stale-result guard, so only the latest check per tab is shown
- [x] Worker guardrails: shared-secret check, rate limit, size limits, and a cap on the reply length
- [x] Toolbar popup (0.1.4): a "How to use" button and a paste-and-check box for places where right-click doesn't work, like Google Docs
- [x] Published on the Chrome Web Store as 0.1.4 (unlisted), with a new screenshot and promo tile
- [x] Tips worded to fit pasted text too, and a hint to turn on "Allow access to file URLs" for files on your computer (in the blocked-page tooltip and on the welcome page)
- [x] Safari version (`safari/`) published on the App Store for iPhone and iPad as 1.0, with a support page (`support/`)

**Not done:**
- [ ] Support for multiple models
- [ ] Release of the Mac Safari version (in TestFlight only)

## Getting started

The extension talks to a deployed FactPilot Worker, not to Gemini directly. If someone already runs a Worker for you, skip to step 4 and use their Worker URL and shared secret.

1. Clone the repo:
   ```
   git clone https://github.com/Builders-Collective-RCS/factpilot.git
   ```
2. Get a free Gemini API key from [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey).
   > Note: brand-new free-tier projects can sometimes hit an immediate 429 quota error due to a known Google-side provisioning bug on new projects. An existing/established key tends to work fine.
3. Deploy the Worker (from the `worker/` folder, using the local Wrangler, so no global install is needed):
   ```
   cd worker
   npm install
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put FACTPILOT_SECRET
   npx wrangler secret put GEMINI_API_KEY
   ```
   `FACTPILOT_SECRET` is a shared secret you make up; the extension sends it in an `X-FactPilot-Key` header. `GEMINI_API_KEY` is the key from step 2. Without `FACTPILOT_SECRET` the Worker rejects every request with 401, and without `GEMINI_API_KEY` it answers 502.
4. Copy `config.example.js` to `config.js` (gitignored) and set:
   - `FACTPILOT_URL` to your Worker's address (it looks like `https://factpilot-proxy.<your-subdomain>.workers.dev`)
   - `FACTPILOT_SECRET` to the same secret you gave the Worker

   If your Worker URL differs from the one in `manifest.json`, update `host_permissions` there too.
5. Load the extension:
   - Go to `chrome://extensions`
   - Enable Developer mode
   - Click "Load unpacked"
   - Select the project folder
   - Test by selecting text on any page and right-clicking "Fact Check"
   - Also click the FactPilot toolbar icon, paste a sentence into the box and press Check

## Safari (iPhone, iPad and Mac)

The Safari version of FactPilot lives in `safari/`. Version 1.0 is live on [the App Store](https://apps.apple.com/us/app/factpilot/id6835760474) for iPhone and iPad, published by Paced Breathing LLC. The Mac version is in TestFlight only, not released yet. See `safari/README.md` for the build steps.

The App Store support page is in `support/`, a separate Cloudflare Worker (`factpilot-support`) at https://factpilot-support.factpilot.workers.dev/.

The "Get FactPilot" landing page is in `get/`, a separate Cloudflare Worker (`factpilot`) at https://factpilot.factpilot.workers.dev/.

## Worker local testing (optional)

1. `cd worker` and `npm install`
2. Create `worker/.dev.vars` (gitignored) with your local secrets:
   ```
   FACTPILOT_SECRET="any-local-value"
   GEMINI_API_KEY="your-key"
   ```
3. Run `npx wrangler dev`, which serves `http://localhost:8787`
4. In another window, send the sample request (PowerShell, from `worker/`; use `curl.exe`, because plain `curl` is an alias for something else):
   ```
   curl.exe -s -X POST http://localhost:8787/check -H "X-FactPilot-Key: any-local-value" -H "Content-Type: application/json" --data "@test/sample-request.json"
   ```

Each valid request makes a real Gemini call.

## Prompt testing (optional)

`testing/test_prompt.py` batch-tests Gemini directly (not through the Worker) against a fixed set of claims, using a simple early prompt (a verdict label plus a short explanation).

1. `pip install requests`
2. Copy `testing/config.example.py` to `testing/config.py` and add your Gemini key. This is the harness's own gitignored file, separate from the extension's `config.js`.
3. Run `python testing/test_prompt.py`

Results are written to `results.csv` and `hard_results.csv`, which are gitignored.

**Cost note:** eval runs call a paid API. Scripts must have a call cap and log usage, and there are no unattended loops.

## Testing

`testing/cases.json` holds 25 cases (19 dev, 6 holdout). `testing/run_eval.py` runs them against Gemini directly (not through the Worker), using its own copy of the prompt (`PROMPT_TEMPLATE`):

```
python run_eval.py --dry-run
python run_eval.py --split dev --max-calls 18
python run_eval.py --split holdout --max-calls 6
python run_eval.py --split dev --repeats 3 --max-calls 54   # repeats count toward --max-calls (3 x 18)
```

Needs `testing/config.py` (copied from `config.example.py`). `run_*.json` outputs are gitignored.

**v1 results** (on the original 14 dev cases and 6 holdout cases; the dev set now has 18): dev 14/14, holdout 5/6 — small sample, a single run is noisy.

**v2 results** (after the "judge the claim, not the discussion" prompt change): dev 18/19 (the miss is forum-burst-01, a niche-fact case the search doesn't surface), holdout 5/6 (the miss is diet-01, the same as v1) — single run, small sample, noisy.

Each run prints an estimated cost and logs it to `testing/spend_log.jsonl` (gitignored). The real balance is in AI Studio.

## Technical details

**Extension** (Manifest V3, plain JavaScript, service worker `background.js`)
- Settings come from `config.js` (gitignored; copy from `config.example.js`): `FACTPILOT_URL` and `FACTPILOT_SECRET`, not a Gemini key.
- The shared secret is sent as the `X-FactPilot-Key` header. It ships inside the extension, so anyone who unpacks the extension can read it. It is only a speed bump, not real security. The real protections are on the Worker: the rate limit, the size limits, the fixed server-side prompt and schema, and the cap on reply length.
- The result card is built with a closed Shadow DOM. Sources are clickable only when the URL is https, and open in a new tab. The request to the Worker has a 25-second timeout (below Chrome's 30-second limit for a service-worker fetch), and a stale-result guard drops an older answer when a newer check has started on the same tab.
- The toolbar popup (`popup.html`, `popup.css`, `popup.js`) is a separate page with its own script. Chrome's extension policy blocks inline scripts, so its code lives in `popup.js`, and it builds the result with `textContent` (never `innerHTML`). It needs no extra permission. `MAX_CHARS` in `popup.js` and `maxlength` in `popup.html` (2000) must match the Worker's claim limit. A popup closes when it loses focus, so a check still running when you click away is lost.
- The page URL is sent without its query string or fragment (only the origin and path), and only for http and https pages.
- Permissions used and why:
  - `contextMenus` — adds the right-click option
  - `scripting` — reads the page and injects the loading, result and error card into it, since service workers have no DOM
  - `activeTab` — temporary access to the current tab only when the user invokes the context menu, instead of requesting permanent access to every site
  - `host_permissions` for the Worker URL (`https://factpilot-proxy.factpilot.workers.dev/*`) — lets the extension call the Worker

**Worker** (Cloudflare Worker in `worker/`: `src/index.js`, the prompt in `src/prompt.js`, config in `wrangler.jsonc`)
- Secrets: `FACTPILOT_SECRET` and `GEMINI_API_KEY`, set with `npx wrangler secret put` (or `worker/.dev.vars` for local development).
- Gemini: model `gemini-3.5-flash-lite` via the `/v1beta/interactions` endpoint with the `google_search` tool, a JSON schema for the reply (`response_format`), and `max_output_tokens` set to 1024.
- Checks, in order: shared secret, route and method (only `POST /check`), rate limit, size limits and body parse, then the Gemini call.
- Error codes: 401 (unauthorized), 404 (not found), 405 (method not allowed), 429 (rate limited), 400 (bad request), 413 (too large), 502 (upstream error).
- Rate limit: 20 requests per 60 seconds per caller IP, counted per Cloudflare location, so it is approximate (a brake, not a precise counter).
- Size limits (over-limit values are rejected, never truncated): body 64,000 bytes; claim 2,100 characters; article text 10,000; title 300; URL 2,000; publish date 100.
- The Worker never logs the claim, page text, request or response bodies, or keys.

**Verdict labels:** TRUE, FALSE, MISLEADING, OUTDATED, UNCLEAR, OPINION, NOT_CHECKABLE.

## Packaging and releasing

1. Raise `version` in `manifest.json`.
2. Run `python tools/package.py`. It builds `dist/factpilot-<version>.zip` (`dist/` is gitignored) and checks `config.js` first without printing its values. The script lists the files to include explicitly, so a new runtime file (like the popup files) must be added to `files` in `tools/package.py`, or it will be missing from the zip.
3. Test the zip, not just the project folder: unzip it into a fresh folder outside the project, load it unpacked, try the popup (one paste check) and one right-click check, then delete the folder and remove the test extension. The zip contains the real `config.js`, so never share it or commit it.
4. Upload the zip in the Chrome Web Store Developer Dashboard. If behavior changed, update the listing text, the test instructions and the Privacy practices answers too.
5. The privacy policy page is not in this repo (it lives in the separate `factpilot-privacy` Worker). It also covers the Safari app. Update and redeploy it when what either version sends changes.

Line endings: the repo uses LF. Set `"files.eol": "\n"` in VS Code so editors on Windows don't save CRLF and create whole-file diffs.

## Known limitations

- The same text can get a different verdict on different runs, especially a pasted passage that quotes a myth.
- Source quality varies: some results cite weak sites, and some answers show only the search queries.
- Chrome blocks extensions on some pages (the Web Store, `chrome://` pages). Files on your computer work only after turning on "Allow access to file URLs" for FactPilot on the extensions page.
- The rate limit counts per caller IP, so many people on one network (a school, for example) share it.
- Page text is sent for context, so FactPilot should not be used on private or sensitive pages.

## Roadmap

1. Evaluation harness (`testing/`): about 20 test cases built from articles (true, full lies, half-truths, misleading, outdated), each with an expected verdict and a handwritten justification. The model returns JSON `{verdict, justification}`. The script reports a score like 17/20, and a second model call grades the justification against the handwritten one. About 6 cases are held out and never used for tuning. — **Done, without the judge step** (justifications reviewed by hand; judge step deferred).
2. Improve the prompt against the harness: compare claim-only vs claim plus article text, and add a "what's missing" line. Keep only changes that raise the score, and check the holdout. — **Partly done (v1):** label definitions tightened. The claim-only vs claim plus article comparison is done: the article only helped context-dependent claims.
3. Show cited sources, taken from the `url_citation` annotations in the response, not from model-written text. — **Done:** up to 3 sources, clickable (https only), or the search queries when there are no citations.
4. Bring the winning prompt into the product: send page title, URL and article text, and parse the JSON response. — **Done:** the prompt now lives in the Worker, and the extension validates the Worker's reply.
5. Experiment: missing context and base rates. Every number must come from a cited source, and "no reliable data found" is an allowed answer. Build it only if the experiment finds real, citable numbers.
6. Later: the in-page panel is done (loading, result and error states, closing with Escape, and a "Report a problem" link added in 0.1.2). Version 0.1.3 added a welcome page that opens once on first install, short tips in the card for very long or very short selections, and a "!" toolbar badge on pages where Chrome blocks extensions. Version 0.1.4 added the toolbar popup with a paste-and-check box and is live on the Chrome Web Store (unlisted). Remaining: a decision about how much page text to send, since pages can be logged-in or private, and a possible whole-article check (an idea for 0.2.0).

## License

FactPilot is released under the [MIT License](LICENSE).

## Acknowledgments

Credit to Mihai for guidance.
