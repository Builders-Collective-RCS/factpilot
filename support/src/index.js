const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>FactPilot Support</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 720px; margin: 0 auto; padding: 32px 20px 64px; color: #1d1d1f; line-height: 1.55; }
  h1 { font-size: 32px; margin-bottom: 4px; }
  h2 { font-size: 21px; margin-top: 36px; }
  .lead { color: #555; margin-top: 0; }
  a { color: #0b5cad; }
  .contact { background: #f2f6fb; border-radius: 12px; padding: 16px 20px; }
  li { margin-bottom: 6px; }
</style>
</head>
<body>
<h1>FactPilot Support</h1>
<p class="lead">Help for the FactPilot app for iPhone, iPad and Mac, and the FactPilot Chrome extension.</p>

<div class="contact">
  <strong>Contact us:</strong> email <a href="mailto:muhilvannan.elavazhagan@gmail.com">muhilvannan.elavazhagan@gmail.com</a>. We usually reply within a few days.
</div>

<h2>Turn on FactPilot in Safari</h2>
<ol>
  <li>Install FactPilot from the App Store.</li>
  <li>On iPhone or iPad, open Settings &gt; Apps &gt; Safari &gt; Extensions &gt; FactPilot and turn it on. On Mac, open Safari &gt; Settings &gt; Extensions and tick FactPilot.</li>
  <li>Allow FactPilot on websites when Safari asks.</li>
</ol>

<h2>Check a claim</h2>
<ol>
  <li>Select the text you want to check on any web page.</li>
  <li>Tap the round FactPilot button (on Mac you can also right-click the selection and choose Fact Check).</li>
  <li>Read the verdict, the explanation, any missing context and the source links.</li>
</ol>
<p>Where you cannot select text, open FactPilot from the Safari extensions menu and paste the text into the check box.</p>

<h2>Common questions</h2>
<p><strong>I don't see the FactPilot button.</strong> Make sure the extension is turned on and allowed for the website, then reload the page. Some pages block extensions.</p>
<p><strong>I see "too many requests".</strong> Checks are limited per minute. Wait a minute and try again.</p>
<p><strong>The verdict looks wrong.</strong> Results are written by AI and can be wrong, so use the source links to confirm anything important. Tap "Report a problem" in the result to tell us.</p>
<p><strong>Do I need an account?</strong> No. FactPilot has no accounts, ads or sign-up.</p>

<h2>Privacy</h2>
<p>FactPilot sends text only when you ask for a check. Read the full <a href="https://factpilot-privacy.factpilot.workers.dev/">privacy policy</a>.</p>
</body>
</html>`;

export default {
  async fetch() {
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};
