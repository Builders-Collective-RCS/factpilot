// Runs once when the extension is installed, updated, or Chrome is updated.
// We register the context menu here rather than at the top level because MV3
// service workers are torn down and restarted frequently. Top-level code re-runs
// on every restart, and calling contextMenus.create() again with the same id
// throws a "duplicate id" error. Menu items persist across restarts, so
// creating them once on install is enough.
importScripts('config.js');

// This function runs INSIDE the web page, not in the service worker.
function readPage() {
  const root = document.querySelector("article") || document.querySelector("main") || document.body;
  const paragraphs = Array.from(root.querySelectorAll("p"))
    .map(p => p.innerText.trim())
    .filter(t => t.length > 40);
  let text = paragraphs.join("\n\n");
  if (text.length < 200) {
    text = "";
  }
  const dateEl = document.querySelector('meta[property="article:published_time"]')
    || document.querySelector("time[datetime]")
    || document.querySelector('meta[name="date"]');
  let published = dateEl ? (dateEl.content || dateEl.getAttribute("datetime")) : null;
  if (!published) {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      const match = script.textContent.match(/"datePublished"\s*:\s*"([^"]+)"/);
      if (match) {
        published = match[1];
        break;
      }
    }
  }
  return {
    title: document.title,
    url: location.href,
    published: published || "unknown",
    text: text.slice(0, 10000)
  };
}

// This function also runs INSIDE the web page, so it must not use anything defined elsewhere in this file.
function showPanel(data) {
  const existing = document.getElementById("factpilot-host");
  if (existing) existing.remove();

  const host = document.createElement("div");
  host.id = "factpilot-host";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .card {
      position: fixed;
      top: 16px;
      right: 16px;
      width: 340px;
      max-height: 80vh;
      overflow: auto;
      z-index: 2147483647;
      box-sizing: border-box;
      padding: 14px 16px;
      background: #ffffff;
      color: #1f2328;
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
      border: 1px solid #d0d7de;
      border-radius: 12px;
      box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28);
    }
    .badge {
      display: inline-block;
      padding: 2px 10px;
      border-radius: 999px;
      color: #ffffff;
      font-weight: 700;
      font-size: 13px;
      letter-spacing: 0.02em;
    }
    p { margin: 10px 0 0; color: #1f2328; }
    .close {
      position: absolute;
      top: 6px;
      right: 8px;
      padding: 0 6px;
      border: none;
      background: transparent;
      color: #57606a;
      font: 20px/1.2 system-ui, sans-serif;
      cursor: pointer;
    }
    .close:hover { color: #1f2328; }
    a { color: #0969da; text-decoration: underline; cursor: pointer; }
    a:hover { color: #0550ae; }
    a:focus-visible { outline: 2px solid #0969da; outline-offset: 2px; border-radius: 2px; }
  `;
  shadow.appendChild(style);

  const colors = {
    TRUE: "#1a7f37",
    FALSE: "#cf222e",
    MISLEADING: "#bc4c00",
    OUTDATED: "#bc4c00",
    UNCLEAR: "#57606a",
    OPINION: "#0969da",
    NOT_CHECKABLE: "#57606a"
  };

  const card = document.createElement("div");
  card.className = "card";

  const close = document.createElement("button");
  close.className = "close";
  close.setAttribute("aria-label", "Close");
  close.textContent = "×";
  close.addEventListener("click", () => host.remove());
  card.appendChild(close);

  const badge = document.createElement("span");
  badge.className = "badge";
  badge.style.background = colors[data.verdict] || "#57606a";
  badge.textContent = data.verdict === "NOT_CHECKABLE" ? "CAN'T CHECK" : data.verdict;
  card.appendChild(badge);

  // Text is always set with textContent / text nodes, never innerHTML: it comes from a model and from web pages.
  const addLine = (label, value) => {
    const p = document.createElement("p");
    if (label) {
      const strong = document.createElement("strong");
      strong.textContent = label;
      p.appendChild(strong);
    }
    p.appendChild(document.createTextNode(value));
    card.appendChild(p);
  };

  addLine("", data.justification);
  if (data.missing_context && data.missing_context.trim()) {
    addLine("Missing context: ", data.missing_context);
  }
  if (data.sources.length) {
    const p = document.createElement("p");
    const label = document.createElement("strong");
    label.textContent = "Sources: ";
    p.appendChild(label);
    data.sources.slice(0, 3).forEach((source, i) => {
      if (i > 0) p.appendChild(document.createTextNode(" · "));
      // Only https links become clickable; anything else (javascript:, http:, garbage) stays plain text.
      let safeUrl = null;
      try {
        const parsed = new URL(source.url);
        if (parsed.protocol === "https:") safeUrl = parsed.href;
      } catch (e) {
        // Not a valid URL.
      }
      if (safeUrl) {
        const link = document.createElement("a");
        link.href = safeUrl;
        link.textContent = source.title;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        p.appendChild(link);
      } else {
        p.appendChild(document.createTextNode(source.title));
      }
    });
    card.appendChild(p);
  } else if (data.queries.length) {
    addLine("Searched for: ", data.queries.join("; "));
  }

  shadow.appendChild(card);
}

// ---- Talking to the FactPilot Worker ---------------------------------------
// The Worker holds the Gemini key and does the fact-checking. FACTPILOT_URL and
// FACTPILOT_SECRET come from config.js (loaded by importScripts at the top).

// Cut a long selection to 2,000 characters and say so, so the model knows the text was
// shortened. This adds at most 22 characters (" [selection truncated]"), so the
// result stays under the Worker's 2,100-character limit for claims.
function prepareClaim(claim) {
  return claim.length > 2000 ? claim.slice(0, 2000) + " [selection truncated]" : claim;
}

// Cut each page field to the Worker's size limits (it answers 400 for anything longer).
// cut() turns a missing value into "" so an unusual page can't make this throw.
function trimPage(page) {
  const cut = (value, max) => String(value ?? "").slice(0, max);
  const p = page || {};
  return {
    title: cut(p.title, 300),
    url: cut(p.url, 2000),
    published: cut(p.published, 100),
    text: cut(p.text, 10000)
  };
}

// Turn the HTTP status of a failed Worker call into a message for the user.
// The response body is never shown to the user.
function errorMessageForStatus(status) {
  if (status === 401) return "This copy of FactPilot isn't set up correctly.";
  if (status === 400 || status === 413) return "That selection couldn't be checked. Try selecting less text.";
  if (status === 429) return "Too many checks too quickly. Try again in a minute.";
  if (status === 502) return "The fact-check service had a problem. Try again in a moment.";
  return "Something went wrong (code " + status + ").";
}

const VERDICTS = ["TRUE", "FALSE", "MISLEADING", "OUTDATED", "UNCLEAR", "OPINION", "NOT_CHECKABLE"];

// Check the Worker's JSON reply before using it, so a wrong or missing field becomes a
// clear error instead of a crash later. Returns a cleaned object, or throws.
function readReply(data) {
  const bad = () => new Error("Unexpected response from the fact-check service.");
  if (!data || typeof data !== "object") throw bad();
  if (typeof data.verdict !== "string" || !VERDICTS.includes(data.verdict)) throw bad();
  if (typeof data.justification !== "string") throw bad();

  // missing_context may be absent (treated as ""), but if it is present it must be a string.
  const missingContext = data.missing_context === undefined ? "" : data.missing_context;
  if (typeof missingContext !== "string") throw bad();

  if (!Array.isArray(data.sources)) throw bad();
  if (data.queries !== undefined && !Array.isArray(data.queries)) throw bad();

  return {
    verdict: data.verdict,
    justification: data.justification,
    missing_context: missingContext,
    // Keep only well-formed sources (string title and url), at most 3.
    sources: data.sources
      .filter(s => s && typeof s.title === "string" && typeof s.url === "string")
      .slice(0, 3)
      .map(s => ({ title: s.title, url: s.url })),
    queries: (data.queries || []).filter(q => typeof q === "string")
  };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "fact-check",
      title: "Fact Check",
      contexts: ["selection"]
    });
  });
});

// Fires when the user clicks our menu item: read the page, ask the Worker to
// fact-check the selection, and show the result as a card on the page.
// async/await works like in Python's asyncio: `await` pauses this function until the
// call finishes, and any error it throws lands in the catch block at the bottom.
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  try {
    // readPage runs inside the page; whatever it returns comes back as injection.result.
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPage
    });
    const page = injection.result;

    // fetch() makes an HTTP request (like requests.post). The secret goes in a header so
    // the Worker knows the request comes from this extension. The host is allowed by
    // "host_permissions" in manifest.json, which is why no CORS setup is needed.
    const response = await fetch(FACTPILOT_URL + "/check", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-FactPilot-Key": FACTPILOT_SECRET
      },
      body: JSON.stringify({ claim: prepareClaim(info.selectionText), page: trimPage(page) })
    });

    if (!response.ok) {
      // Log only the status, never the response body.
      console.error("FactPilot proxy error: HTTP " + response.status);
      throw new Error(errorMessageForStatus(response.status));
    }

    // If the body is not JSON, data stays null and readReply() rejects it below.
    let data = null;
    try {
      data = await response.json();
    } catch (e) {
      // Not JSON.
    }
    const reply = readReply(data);

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: showPanel,
      args: [reply]
    });

  } catch (error) {
    console.error("Fact check failed:", error);

    // fetch() throws a TypeError on network failure. Other messages come from the Errors thrown above.
    const userMessage = error instanceof TypeError
      ? "Couldn't reach the fact-check service. Check your connection."
      : error.message;

    // Pages that block injection (like chrome://extensions) can't show the alert either; ignore that.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: (text) => alert(text),
        args: [userMessage]
      });
    } catch (e) {
      // Nothing more we can do on this page.
    }
  }
});
