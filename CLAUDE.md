# FactPilot — Agent Instructions

FactPilot is a **prototype** Chrome extension (Manifest V3) that lets users select text on any webpage, right-click, and get an AI fact-check verdict in an on-page card. See `README.md` for the full project overview, setup steps, and Roadmap.

## Project philosophy — read this first

This is a learning-focused portfolio project, not a production codebase. Keep changes **minimal and scoped** to whatever the issue/PR comment actually asks for — don't refactor unrelated code, don't introduce new frameworks or dependencies, and don't "improve" things beyond what was requested. If a task seems to call for a significant architecture change, flag that in a comment instead of just doing it.

## Tech stack

- **Extension:** Manifest V3, plain JavaScript (no build step, no frameworks, no TypeScript). Background logic lives in `background.js` as a service worker.
- **AI model:** Google Gemini, called via the `/v1beta/interactions` endpoint (not the older `/v1beta/models/{model}:generateContent` pattern — that's deprecated for this project). Auth is via an `x-goog-api-key` header, not a `?key=` query param.
- **Search grounding:** enabled via `tools: [{ type: "google_search" }]` in the request body — this is core to the product, don't remove it.
- **Testing tooling:** `testing/test_prompt.py`, `testing/run_eval.py`, and `testing/cases.json` — standalone Python tooling (uses `requests`) that batch-tests the same Gemini call `background.js` makes, against a fixed set of claims with expected answers, saving results to gitignored CSV and JSON files. This is dev tooling only — it never runs inside the extension itself, since browsers have no Python runtime.

## Important: this API has changed multiple times already

During development, Google deprecated a model name, then changed the entire API endpoint shape (from `generateContent` to `/v1beta/interactions`) within the same project's lifetime. **Do not assume any previously-working model name or request shape is still current.** If a task involves touching the Gemini API call, verify against current documentation (`https://ai.google.dev/gemini-api/docs/models` and `https://ai.google.dev/gemini-api/docs/google-search`) rather than pattern-matching to what's already in the code.

## Security — never violate these

- **Never commit API keys.** `config.js` and `testing/config.py` hold real keys and are gitignored — keep it that way. Never hardcode a key directly into `background.js`, `test_prompt.py`, or any tracked file, even temporarily.
- `config.example.js` and `testing/config.example.py` are the tracked placeholder templates (no real key, safe to commit). The real `config.js` and `testing/config.py` stay gitignored.
- If a task requires referencing where the key comes from, reference the existing `GEMINI_API_KEY` variable pattern — don't invent a new config mechanism.

## Response parsing pattern

Gemini's response has an `interaction.steps` array. To extract the actual answer:
1. Find the step where `type === "model_output"`
2. Within its `content` array, find the block where `type === "text"`
3. That block's `text` field is the answer

This logic is duplicated intentionally in both `background.js` (JS) and `testing/test_prompt.py` (Python) — keep both in sync if it changes.

The verdict JSON parsing (`parseVerdict` in `background.js`) is mirrored in `testing/run_eval.py` (`parse_verdict`) — the two must stay in sync.

## Permissions

`manifest.json` requests exactly three permissions, each for a specific reason:
- `contextMenus` — adds the right-click "Fact Check" option
- `scripting` — injects the `alert()` into the page (service workers have no DOM)
- `activeTab` — temporary access to the current tab, granted only on the user's context-menu click, instead of requesting permanent access to every site (`<all_urls>`)

Don't add broader permissions than a task actually requires.

## Current status

The prototype is done: select text, right-click Fact Check, labeled verdict from Gemini with Google Search grounding, shown in an on-page card built with a Shadow DOM. Error messages and answers that can't be parsed into a verdict still use `alert()`. The evaluation harness and prompt v1 (Roadmap items 1-2 in `README.md`) are done. The prompt (page title, URL and article text sent to the model, JSON response parsed), sources and error handling are now in the extension (Roadmap items 3-4). The date fallback, the cap on long selections and a simple in-page panel are done. What remains in Roadmap item 6: clickable sources, closing with Escape, an options page for the user's own API key, and a decision about how much page text to send, since pages can be logged-in or private. See the "Status" and "Roadmap" sections in `README.md` for the full order of what's built versus what's still open. Keep `README.md` in sync if you complete a Roadmap item.

## Evaluation and cost rules

- Any prompt change must be checked with the eval harness in `testing/` before merging.
- Never use the holdout cases for tuning or as prompt examples.
- Scripts that call the Gemini API must have a hard `max_calls` limit and log token usage and search-query counts. Never write unattended or endless loops.
- Grounded requests are billed per search query. A spending budget has been agreed with the team, so keep runs deliberate and check the real balance in AI Studio.
- Repeat runs are allowed through `run_eval.py --repeats N`, always together with a `--max-calls` limit that covers the total number of calls (cases x repeats). `run_eval.py` prints an estimated cost for every run and appends it to the gitignored `testing/spend_log.jsonl`.
- Do not add automated tuning loops or unattended runs unless the issue explicitly asks for them.
- Never commit API keys or copyrighted article text.
