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
    text = root.innerText;
  }
  const meta = document.querySelector('meta[property="article:published_time"]');
  return {
    title: document.title,
    url: location.href,
    published: meta ? meta.content : "unknown",
    text: text.slice(0, 6000)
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

// Fires when the user clicks our menu item. For Milestone 1 we only log the
// selected text; fact-checking logic comes in a later milestone.
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: readPage
  });
  const page = injection.result;
  console.log(page);
  const prompt =
    "Fact check this claim: " + info.selectionText +
    "\n\nRespond concisely — 2 to 4 sentences maximum. " +
    "Start your response with exactly one of these labels followed by a colon: " +
    "TRUE, FALSE, MISLEADING, OPINION, OUTDATED, or UNCLEAR. " +
    "Then give a brief explanation.";

  try {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": GEMINI_API_KEY
        },
        body: JSON.stringify({
          model: "gemini-3.5-flash-lite",
          input: prompt,
          tools: [{ type: "google_search" }]
        })
      }
    );

    const data = await response.json();

    const modelOutputStep = data.steps.find(step => step.type === "model_output");
    const textBlock = modelOutputStep.content.find(block => block.type === "text");
    const answerText = textBlock.text;

    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (text) => alert(text),
      args: [answerText]
    });

  } catch (error) {
    console.error("Fact check failed:", error);
  }
});
