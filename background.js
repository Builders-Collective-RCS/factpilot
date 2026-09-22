// Runs once when the extension is installed, updated, or Chrome is updated.
// We register the context menu here rather than at the top level because MV3
// service workers are torn down and restarted frequently. Top-level code re-runs
// on every restart, and calling contextMenus.create() again with the same id
// throws a "duplicate id" error. Menu items persist across restarts, so
// creating them once on install is enough.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "fact-check",
    title: "Fact Check",
    contexts: ["selection"] // only show when the user has selected text
  });
});

// Fires when the user clicks our menu item. For Milestone 1 we only log the
// selected text; fact-checking logic comes in a later milestone.
chrome.contextMenus.onClicked.addListener((info, tab) => {
  console.log(info.selectionText);
});
