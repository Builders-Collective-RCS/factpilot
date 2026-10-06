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

// Read and validate the request body: { claim: string, page: { title, url, published, text } }.
// Returns { claim, page }, or null if the body is not usable.
async function readRequestBody(request) {
  let body;
  try {
    // request.json() is like json.loads(body); it throws if the body is not valid JSON.
    body = await request.json();
  } catch {
    // "catch {" with no variable is allowed when we don't need the error.
    return null;
  }
  if (!body || typeof body !== "object" || typeof body.claim !== "string" || !body.claim.trim()) {
    return null;
  }
  const page = body.page && typeof body.page === "object" ? body.page : {};
  return {
    claim: body.claim,
    page: {
      title: asString(page.title),
      url: asString(page.url),
      published: asString(page.published),
      text: asString(page.text),
    },
  };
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

    const input = await readRequestBody(request);
    if (!input) {
      return jsonResponse({ error: "bad request" }, 400);
    }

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
