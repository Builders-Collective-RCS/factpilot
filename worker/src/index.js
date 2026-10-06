// FactPilot proxy, milestone 1: a skeleton that only checks a shared secret.
// It does not call Gemini yet.

// Build a Response whose body is JSON. A Response is the standard web object a
// Worker returns: a status code, headers and a body (like a Flask/Django response).
// JSON.stringify is JavaScript's json.dumps.
function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders },
  });
}

export default {
  // Cloudflare calls fetch() once for every HTTP request that reaches this Worker.
  //   request: the incoming Request (method, url, headers, body).
  //   env:     values given to the Worker, such as secrets. env.FACTPILOT_SECRET is
  //            set with `wrangler secret put` when deployed and read from
  //            worker/.dev.vars in local dev. Think os.environ, but passed in.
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

    return jsonResponse({ message: "hello" });
  },
};
