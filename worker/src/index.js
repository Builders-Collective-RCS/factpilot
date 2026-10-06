// FactPilot proxy. POST /check takes a claim plus some page context, asks Gemini
// (with Google Search) to fact-check it, and returns a small JSON verdict.
// The Gemini API key lives only here, as a Worker secret, never in the extension.

import { buildPrompt } from "./prompt.js";

const GEMINI_MODEL = "gemini-3.5-flash-lite";
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/interactions";

// Cap on how long Gemini's reply can be. In past eval runs the answers were 43-161
// output tokens with 0 thinking tokens, so 1024 leaves about 6x headroom in case the
// model starts thinking. If the cap were too low the JSON would be cut off in the
// middle, JSON.parse would fail, and we would return 502.
const MAX_OUTPUT_TOKENS = 1024;

const VERDICTS = ["TRUE", "FALSE", "MISLEADING", "OUTDATED", "UNCLEAR", "OPINION", "NOT_CHECKABLE"];

// ---- Guardrails -------------------------------------------------------------
// The rate limit itself (3 requests per 60 seconds) is set in wrangler.jsonc under
// "ratelimits". Everyone who has no CF-Connecting-IP header (for example local
// `wrangler dev`) shares this one bucket.
const RATE_LIMIT_FALLBACK_KEY = "no-ip";

// Size limits. "Characters" means JavaScript string length, the same unit that
// slice() uses in the extension. Values over a limit are rejected, never truncated.
//
// Largest whole request body. The biggest normal body is about 9,000 characters
// (see below), so 20,000 bytes is generous for Latin-script pages. Note that UTF-8
// uses 3-4 bytes per CJK or emoji character, so a page whose 6,000 characters of text
// are all CJK, plus a long claim, can come close to or pass 20,000 bytes and be
// rejected with 413. Raise this number if that matters.
const MAX_BODY_BYTES = 20000;
const MAX_CLAIM_CHARS = 600; // the extension cuts claims to 500 and adds " [selection truncated]" (522 in all)
const MAX_TEXT_CHARS = 6000; // the extension cuts the article text to 6,000 characters
const MAX_TITLE_CHARS = 300; // page titles are normally under 100; 300 is generous
const MAX_URL_CHARS = 2000; // a common practical ceiling for URL length
const MAX_PUBLISHED_CHARS = 100; // an ISO date-time is about 25; this allows other date formats

// JSON Schema for structured output: Gemini must reply with a JSON object of this shape.
const RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string", enum: VERDICTS },
    justification: { type: "string" },
    missing_context: { type: "string" },
  },
  required: ["verdict", "justification", "missing_context"],
};

// Build a Response whose body is JSON. A Response is the standard web object a
// Worker returns: a status code, headers and a body (like a Flask/Django response).
// JSON.stringify is JavaScript's json.dumps.
function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

// Anything that is not a string becomes "" (so missing page fields are just empty).
function asString(value) {
  return typeof value === "string" ? value : "";
}

// Results that readRequestBody can return when the body is not acceptable.
const TOO_LARGE = { ok: false, status: 413, error: "too large" };
const BAD_REQUEST = { ok: false, status: 400, error: "bad request" };

// Read the request body as text, but give up if it is bigger than MAX_BODY_BYTES.
// Returns the text, or null if it is too large. Reading it as a stream (chunks of
// bytes) lets us stop early instead of loading a huge upload into memory.
async function readBodyText(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel(); // stop downloading the rest
      return null;
    }
    chunks.push(value);
  }
  // Join the chunks into one byte array and decode it as UTF-8 text.
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// Read and validate the request body: { claim: string, page: { title, url, published, text } }.
// Returns { ok: true, input: { claim, page } }, or { ok: false, status, error } to send back.
async function readRequestBody(request) {
  // Cheap check first: reject by the declared size without reading anything.
  // Number(null) is 0 and Number("abc") is NaN; neither is > MAX_BODY_BYTES, so a
  // missing or bad header falls through to the real check in readBodyText().
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) {
    return TOO_LARGE;
  }

  const text = await readBodyText(request);
  if (text === null) {
    return TOO_LARGE;
  }

  let body;
  try {
    body = JSON.parse(text); // like json.loads; throws if the text is not valid JSON
  } catch {
    // "catch {" with no variable is allowed when we don't need the error.
    return BAD_REQUEST;
  }
  if (!body || typeof body !== "object" || typeof body.claim !== "string" || !body.claim.trim()) {
    return BAD_REQUEST;
  }
  if (body.claim.length > MAX_CLAIM_CHARS) {
    return BAD_REQUEST;
  }

  // Missing or non-string page fields become "". Values over the limits are rejected.
  const source = body.page && typeof body.page === "object" ? body.page : {};
  const page = {
    title: asString(source.title),
    url: asString(source.url),
    published: asString(source.published),
    text: asString(source.text),
  };
  if (
    page.title.length > MAX_TITLE_CHARS ||
    page.url.length > MAX_URL_CHARS ||
    page.published.length > MAX_PUBLISHED_CHARS ||
    page.text.length > MAX_TEXT_CHARS
  ) {
    return BAD_REQUEST;
  }

  return { ok: true, input: { claim: body.claim, page } };
}

// Send the claim to Gemini. Returns { status, data }:
//   data is the parsed Gemini reply on success, or null on any failure;
//   status is Gemini's HTTP status (0 if we could not reach it at all).
// We only log short fixed messages, never the reply body, the claim or the API key.
async function askGemini(apiKey, claim, page) {
  let response;
  try {
    // fetch() makes an HTTP request; `await` pauses this function until it finishes
    // (like await in Python's asyncio, but it works on any "promise").
    response = await fetch(GEMINI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        model: GEMINI_MODEL,
        input: buildPrompt(claim, page),
        tools: [{ type: "google_search" }],
        response_format: { type: "text", mime_type: "application/json", schema: RESPONSE_SCHEMA },
        generation_config: { max_output_tokens: MAX_OUTPUT_TOKENS },
      }),
    });
  } catch {
    // fetch() throws only when the network request itself fails.
    console.error("Gemini network error");
    return { status: 0, data: null };
  }

  if (!response.ok) {
    console.error("Gemini request failed: HTTP " + response.status);
    return { status: response.status, data: null };
  }

  try {
    return { status: response.status, data: await response.json() };
  } catch {
    console.error("Gemini reply was not JSON");
    return { status: response.status, data: null };
  }
}

// Pull the answer out of Gemini's reply, the same way background.js does:
// first "model_output" step -> first "text" block. Returns
// { verdict, justification, missing_context, sources, queries }, or null if the
// reply does not have the expected shape.
function readAnswer(data) {
  // `?.` is optional chaining: data?.steps is undefined (not an error) if data is null.
  const steps = Array.isArray(data?.steps) ? data.steps : [];
  const outputStep = steps.find((step) => step?.type === "model_output");
  const textBlock = Array.isArray(outputStep?.content)
    ? outputStep.content.find((block) => block?.type === "text" && typeof block.text === "string")
    : undefined;
  if (!textBlock) return null;

  // Structured output should already give valid JSON, but check anyway.
  let answer;
  try {
    answer = JSON.parse(textBlock.text); // like json.loads
  } catch {
    return null;
  }
  if (!answer || !VERDICTS.includes(answer.verdict)) return null;

  // Sources come from "url_citation" annotations. The annotations field is optional:
  // the model may answer without citing anything. Keep only entries with a title and
  // a valid https URL, and only the first one for each title.
  const sources = [];
  const annotations = Array.isArray(textBlock.annotations) ? textBlock.annotations : [];
  for (const a of annotations) {
    if (a?.type !== "url_citation") continue;
    if (typeof a.title !== "string" || !a.title || typeof a.url !== "string" || !a.url) continue;
    if (sources.some((s) => s.title === a.title)) continue;
    let url;
    try {
      url = new URL(a.url); // throws if a.url is not a valid URL
    } catch {
      continue;
    }
    if (url.protocol !== "https:") continue;
    sources.push({ title: a.title, url: url.href });
  }

  // Queries are the searches Gemini ran, listed in the "google_search_call" steps.
  const queries = [];
  for (const step of steps) {
    if (step?.type === "google_search_call" && Array.isArray(step.arguments?.queries)) {
      for (const q of step.arguments.queries) {
        if (typeof q === "string") queries.push(q);
      }
    }
  }

  return {
    verdict: answer.verdict,
    justification: asString(answer.justification),
    missing_context: asString(answer.missing_context),
    sources,
    queries,
  };
}

export default {
  // Cloudflare calls fetch() once for every HTTP request that reaches this Worker.
  //   request: the incoming Request (method, url, headers, body).
  //   env:     values given to the Worker, such as secrets. env.FACTPILOT_SECRET and
  //            env.GEMINI_API_KEY are set with `wrangler secret put` when deployed and
  //            read from worker/.dev.vars in local dev. Think os.environ, but passed in.
  async fetch(request, env) {
    // The secret check runs first, before routing or any other work, so a caller
    // without the key learns nothing (not even which paths exist) and nothing else
    // runs on their behalf. If the secret was never configured, everything is
    // rejected rather than letting requests through.
    // headers.get() returns null when the header is missing; !== is strict comparison.
    const provided = request.headers.get("X-FactPilot-Key");
    if (!env.FACTPILOT_SECRET || !provided || provided !== env.FACTPILOT_SECRET) {
      return jsonResponse({ error: "unauthorized" }, 401);
    }

    // Only POST /check is allowed. Wrong path -> 404, wrong method -> 405.
    const { pathname } = new URL(request.url);
    if (pathname !== "/check") {
      return jsonResponse({ error: "not found" }, 404);
    }
    if (request.method !== "POST") {
      return jsonResponse({ error: "method not allowed" }, 405, { Allow: "POST" });
    }

    // Rate limit, before the body is read, so malformed or oversized requests count
    // too. The key is the caller's IP address (Cloudflare puts it in CF-Connecting-IP).
    // The limit (3 per 60 seconds) is set in wrangler.jsonc. It is counted per
    // Cloudflare location and is approximate and eventually consistent, so treat it as
    // a brake, not a precise counter.
    const key = request.headers.get("CF-Connecting-IP") || RATE_LIMIT_FALLBACK_KEY;
    const { success } = await env.RATE_LIMITER.limit({ key });
    if (!success) {
      return jsonResponse({ error: "rate limited" }, 429);
    }

    // Size and field limits are enforced while reading the body.
    const parsed = await readRequestBody(request);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, parsed.status);
    }
    const input = parsed.input;

    // A server setup problem, reported to the caller as the same generic upstream error.
    if (!env.GEMINI_API_KEY) {
      console.error("GEMINI_API_KEY is not set");
      return jsonResponse({ error: "upstream error" }, 502);
    }

    const upstream = await askGemini(env.GEMINI_API_KEY, input.claim, input.page);
    if (upstream.status === 429) {
      return jsonResponse({ error: "rate limited" }, 429);
    }

    const result = upstream.data ? readAnswer(upstream.data) : null;
    if (!result) {
      if (upstream.data) console.error("Gemini reply had an unexpected shape");
      return jsonResponse({ error: "upstream error" }, 502);
    }

    return jsonResponse(result);
  },
};
