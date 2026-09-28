# FactPilot

A Chrome extension that lets you select text on any webpage and get an AI-generated fact-check verdict.

## How it works

1. Select text on any webpage
2. Right-click and choose "Fact Check"
3. The selected text is sent to Gemini (which runs a real Google Search behind the scenes)
4. The verdict is shown via `alert()`

## Status

**Done:**
- [x] Context menu integration (Manifest V3)
- [x] Gemini API call with search grounding
- [x] Result displayed via `alert()`

**Not done:**
- [ ] Proper UI beyond `alert()`
- [ ] Displaying cited sources
- [ ] Error handling / user feedback on failures
- [ ] Support for multiple models

## Getting started

1. Clone the repo:
   ```
   git clone https://github.com/Builders-Collective-RCS/factpilot.git
   ```
2. Get a free Gemini API key from [https://aistudio.google.com/apikey](https://aistudio.google.com/apikey).
   > Note: brand-new free-tier projects can sometimes hit an immediate 429 quota error due to a known Google-side provisioning bug on new projects. An existing/established key tends to work fine.
3. Copy `config.example.js` to `config.js` and paste in your real key.
4. Load the extension:
   - Go to `chrome://extensions`
   - Enable Developer mode
   - Click "Load unpacked"
   - Select the project folder
   - Test by selecting text on any page and right-clicking "Fact Check"

## Prompt testing (optional)

`testing/test_prompt.py` batch-tests the same Gemini call against a fixed set of claims.

1. `pip install requests`
2. Copy `testing/config.example.py` to `testing/config.py` and add your key.
3. Run `python testing/test_prompt.py`

Results are written to `results.csv` and `hard_results.csv`, which are gitignored.

## Technical details

- Manifest V3, service worker background script
- Model: `gemini-3.5-flash-lite` via Gemini's `/v1beta/interactions` endpoint with the `google_search` tool enabled
- Permissions used and why:
  - `contextMenus` — adds the right-click option
  - `scripting` — injects `alert()` into the page since service workers have no DOM
  - `activeTab` — temporary access to the current tab only when the user invokes the context menu, instead of requesting permanent access to every site

## Roadmap

- Replace `alert()` with a proper in-page UI
- Render Markdown formatting instead of showing raw asterisks
- Surface the actual sources Gemini cited
- Add graceful error handling (rate limits, network failures, no selection)
- Add an options page for users to enter their own API key instead of a hardcoded `config.js`
