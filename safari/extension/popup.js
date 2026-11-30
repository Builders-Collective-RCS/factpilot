// ---- Platform ------------------------------------------------------------------------
// This file is loaded by popup.html and by welcome.html (which only needs this first part).
// They share one file because the Xcode project lists every extension file by name, so a
// new script would be missing from the app until it is added there too.

// iOS Safari has no context menus, so chrome.contextMenus is undefined there. The user agent
// is only a fallback. This copy of the extension is Safari-only, so anything else is
// Safari on a Mac.
function isIOS() {
  return typeof chrome.contextMenus === "undefined" || /iPhone|iPad/.test(navigator.userAgent);
}

// The CSS files use this class to adapt. The script is at the end of <body>, so body exists.
document.body.classList.add(isIOS() ? "ios" : "safari");

// welcome.html has no text box, so the popup code below starts only in popup.html.
if (document.getElementById("claim")) startPopup();

// ---- Popup ---------------------------------------------------------------------------
// (The body of this function is not indented, to stay easy to compare with the Chrome popup.js.)
function startPopup() {

// Runs inside the popup (the small window that opens when the toolbar icon is clicked).
// This is a normal web page, so unlike background.js it can see its own buttons.
// getElementById finds the button in popup.html by its id.
document.getElementById("how-to-use").addEventListener("click", () => {
  // chrome.runtime.getURL turns the file name into the full address of that page inside
  // the extension, and chrome.tabs.create opens it in a new tab. No extra permission is
  // needed to open one of our own pages.
  chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
});

// ---- Check pasted text -------------------------------------------------------------
// For places where select + right-click doesn't work (Google Docs, PDFs, ...). This page
// can't call the Worker itself (the secret lives in the service worker's config.js), so
// it sends the text to background.js as a message and shows the answer it gets back.
// If the popup is closed while a check is running, the result is lost; that is accepted.

const MAX_CHARS = 2000; // keep in step with maxlength in popup.html
const SOMETHING_WRONG = "Something went wrong. Try again.";

const input = document.getElementById("claim");
const counter = document.getElementById("counter");
const checkButton = document.getElementById("check");
const result = document.getElementById("result");
let running = false; // true while a check is waiting for its answer

// Update the character counter, and turn the Check button on only when there is text
// (not just spaces) and no check is already running.
function updateControls() {
  counter.textContent = input.value.length + " / " + MAX_CHARS;
  checkButton.disabled = running || !input.value.trim();
}
input.addEventListener("input", updateControls);

// Colour of the badge for each verdict, as CSS class names from popup.css (the same
// colours as the card on the page). An unknown verdict falls back to grey.
const BADGE_CLASS = {
  TRUE: "green",
  FALSE: "red",
  MISLEADING: "orange",
  OUTDATED: "orange",
  UNCLEAR: "grey",
  OPINION: "blue",
  NOT_CHECKABLE: "grey"
};

// Text is always set with textContent / text nodes, never innerHTML: it comes from a model.
// Add a paragraph to the result. label (optional) is shown in bold before the text.
function addLine(label, value, className) {
  const p = document.createElement("p");
  if (className) p.className = className;
  if (label) {
    const strong = document.createElement("strong");
    strong.textContent = label;
    p.appendChild(strong);
  }
  p.appendChild(document.createTextNode(value));
  result.appendChild(p);
}

// Replace the result with one message. role="status" (for "Checking...") is announced by
// screen readers politely; role="alert" (for errors) is announced straight away.
function showMessage(text, role) {
  result.replaceChildren();
  addLine("", text, role === "alert" ? "error" : "");
  result.firstChild.setAttribute("role", role);
}

// Draw the answer the same way the card on the page does: badge, justification, missing
// context, up to 3 sources (or what was searched for), a tip, and the report link.
function renderResult(answer) {
  const reply = answer.reply;
  result.replaceChildren();

  const badge = document.createElement("span");
  badge.className = "badge " + (BADGE_CLASS[reply.verdict] || "grey");
  badge.textContent = reply.verdict === "NOT_CHECKABLE" ? "CAN'T CHECK" : reply.verdict;
  result.appendChild(badge);

  addLine("", String(reply.justification));
  if (reply.missing_context && reply.missing_context.trim()) {
    addLine("Missing context: ", reply.missing_context);
  }

  const sources = Array.isArray(reply.sources) ? reply.sources.slice(0, 3) : [];
  const queries = Array.isArray(reply.queries) ? reply.queries : [];
  if (sources.length) {
    const p = document.createElement("p");
    const label = document.createElement("strong");
    label.textContent = "Sources: ";
    p.appendChild(label);
    sources.forEach((source, i) => {
      if (i > 0) p.appendChild(document.createTextNode(" \u00b7 "));
      // Only https links become clickable; anything else stays plain text.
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
        link.textContent = String(source.title);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        p.appendChild(link);
      } else {
        p.appendChild(document.createTextNode(String(source.title)));
      }
    });
    result.appendChild(p);
  } else if (queries.length) {
    addLine("Searched for: ", queries.join("; "));
  }

  // The tip and the feedback link are made by background.js. Only a link to Google Forms
  // is shown, so a wrong value can never turn into a clickable link.
  if (typeof answer.tip === "string" && answer.tip) {
    addLine("", answer.tip, "tip");
  }
  if (typeof answer.feedbackUrl === "string" && answer.feedbackUrl.startsWith("https://docs.google.com/forms/")) {
    const p = document.createElement("p");
    p.className = "report";
    const link = document.createElement("a");
    link.href = answer.feedbackUrl;
    link.textContent = "Report a problem";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    p.appendChild(link);
    result.appendChild(p);
  }
}

// Scroll the result into view so it isn't hidden below the bottom of the popup.
// block: "nearest" scrolls only as far as needed (and not at all if it is already visible).
// People who ask their system to reduce motion get an instant jump instead of a smooth scroll.
function scrollToResult() {
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  result.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
}

checkButton.addEventListener("click", async () => {
  if (running || !input.value.trim()) return;
  running = true;
  updateControls();
  showMessage("Checking\u2026", "status");

  try {
    // The answer is { ok: true, reply, tip, feedbackUrl } or { ok: false, message }.
    // sendMessage throws if the service worker can't be reached.
    const answer = await chrome.runtime.sendMessage({ type: "check-pasted-text", text: input.value });
    if (answer && answer.ok && answer.reply) {
      renderResult(answer);
    } else {
      showMessage((answer && answer.message) || SOMETHING_WRONG, "alert");
    }
  } catch (e) {
    showMessage(SOMETHING_WRONG, "alert");
  } finally {
    running = false;
    updateControls();
    scrollToResult(); // the result or the error has been drawn by now
  }
});

updateControls(); // sets the counter to "0 / 2000" and keeps Check disabled while empty

// ---- Selected text -------------------------------------------------------------------
// Fill the box with the text selected on the page. Nothing is sent until Check is pressed.
// activeTab (granted when the popup is opened) is what allows reading the page.
const selectionNote = document.getElementById("selection-note");

async function useSelection() {
  let selected = "";
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.getSelection().toString() // runs INSIDE the web page
    });
    selected = String(injection.result || "").trim().slice(0, MAX_CHARS);
  } catch (e) {
    return; // a page the extension can't read: leave the box empty and show no error
  }
  // Don't overwrite anything typed or pasted while we were waiting.
  if (!selected || input.value) return;
  input.value = selected;
  selectionNote.textContent = "Using your selected text";
  selectionNote.hidden = false;
  updateControls();
}

// Once the text is edited, the note may no longer be true.
input.addEventListener("input", () => { selectionNote.hidden = true; });

useSelection();

// ---- Safari only: button setting ----------------------------------------------------
// Where the round button appears on pages: "always" (the default), "sites" or "never".
// Saved on this device only, with chrome.storage.local; content.js reads it and listens
// for changes, so open pages update right away. Nothing here is ever sent anywhere.
const SETTINGS_KEY = "buttonSettings"; // keep in step with content.js
const BUTTON_MODES = ["always", "sites", "never"];
const modeInputs = document.querySelectorAll('input[name="button-mode"]');
const modeError = document.getElementById("button-mode-error");

// The saved object, with anything missing or invalid replaced by the default.
async function readSettings() {
  let saved;
  try {
    saved = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
  } catch (e) {
    saved = undefined;
  }
  saved = saved && typeof saved === "object" ? saved : {};
  return {
    buttonMode: BUTTON_MODES.includes(saved.buttonMode) ? saved.buttonMode : "always",
    sites: Array.isArray(saved.sites) ? saved.sites.filter(site => typeof site === "string") : []
  };
}

async function saveButtonMode(buttonMode) {
  modeError.hidden = true;
  try {
    const settings = await readSettings(); // keeps the saved sites as they are
    settings.buttonMode = buttonMode;
    await chrome.storage.local.set({ [SETTINGS_KEY]: settings });
  } catch (e) {
    modeError.textContent = "Couldn\u2019t save the setting. Try again.";
    modeError.hidden = false;
  }
}

let modeTouched = false; // the user chose before the saved value was read: keep their choice

modeInputs.forEach(radio => {
  radio.addEventListener("change", () => {
    if (!radio.checked) return;
    modeTouched = true;
    saveButtonMode(radio.value);
  });
});

readSettings().then(settings => {
  if (modeTouched) return;
  modeInputs.forEach(radio => { radio.checked = radio.value === settings.buttonMode; });
});
// ---- end Safari only ------------------------------------------------------------------

} // end of startPopup
