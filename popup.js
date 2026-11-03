// Runs inside the popup (the small window that opens when the toolbar icon is clicked).
// This is a normal web page, so unlike background.js it can see its own buttons.
// getElementById finds the button in popup.html by its id.
document.getElementById("how-to-use").addEventListener("click", () => {
  // chrome.runtime.getURL turns the file name into the full address of that page inside
  // the extension, and chrome.tabs.create opens it in a new tab. No extra permission is
  // needed to open one of our own pages.
  chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
});
