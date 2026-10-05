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
- [x] Prompt tested on 26 claims with `testing/test_prompt.py`; verdict labels TRUE / FALSE / MISLEADING / OPINION / OUTDATED / UNCLEAR
- [x] Sources shown in the alert: up to 3 domains, or the search queries when the model gives no citations (citations are optional)
- [x] Page title, URL and article text sent to the model (only when the page has real article paragraphs)
- [x] Error handling with friendly messages

**Not done:**
- [ ] Proper UI beyond `alert()`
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

**Cost note:** eval runs call a paid API. Scripts must have a call cap and log usage, and there are no unattended loops until a budget is agreed.

## Testing

`testing/cases.json` holds 20 cases (14 dev, 6 holdout). `testing/run_eval.py` runs them against Gemini:

```
python run_eval.py --dry-run
python run_eval.py --split dev --max-calls 14
python run_eval.py --split holdout --max-calls 6
python run_eval.py --split dev --repeats 3 --max-calls 42   # repeats count toward --max-calls
```

Needs `testing/config.py` (copied from `config.example.py`). `run_*.json` outputs are gitignored.

**v1 results:** dev 14/14, holdout 5/6 — small sample, a single run is noisy.

**Cost:** roughly $0.25 per dev run and $0.10 per holdout run, mostly search queries. Each run prints an estimated cost and logs it to `testing/spend_log.jsonl` (gitignored). The real balance is in AI Studio.

## Technical details

- Manifest V3, service worker background script
- Model: `gemini-3.5-flash-lite` via Gemini's `/v1beta/interactions` endpoint with the `google_search` tool enabled
- Permissions used and why:
  - `contextMenus` — adds the right-click option
  - `scripting` — injects `alert()` into the page since service workers have no DOM
  - `activeTab` — temporary access to the current tab only when the user invokes the context menu, instead of requesting permanent access to every site

## Roadmap

1. Evaluation harness (`testing/`): about 20 test cases built from articles (true, full lies, half-truths, misleading, outdated), each with an expected verdict and a handwritten justification. The model returns JSON `{verdict, justification}`. The script reports a score like 17/20, and a second model call grades the justification against the handwritten one. About 6 cases are held out and never used for tuning. — **Done, without the judge step** (justifications reviewed by hand; judge deferred until a budget is agreed).
2. Improve the prompt against the harness: compare claim-only vs claim plus article text, and add a "what's missing" line. Keep only changes that raise the score, and check the holdout. — **Partly done (v1):** label definitions tightened. The claim-only vs claim plus article comparison is done: the article only helped context-dependent claims.
3. Show cited sources, taken from the `url_citation` annotations in the response, not from model-written text. — **Done (simple form).**
4. Bring the winning prompt into the extension: send page title, URL and article text, and parse the JSON response. — **Done.**
5. Experiment: missing context and base rates. Every number must come from a cited source, and "no reliable data found" is an allowed answer. Build it only if the experiment finds real, citable numbers.
6. Later: an in-page panel to replace `alert()`, a date detection fallback (`time[datetime]`, `meta name=date`, JSON-LD `datePublished`), a cap on very long selections, and an options page for the user's own API key. Before relying on user-supplied keys, verify whether free-tier keys can use Google Search grounding on Gemini 3.x models.
