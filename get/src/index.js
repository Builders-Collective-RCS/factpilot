const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get FactPilot</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 20px 48px; color: #1d1d1f; background: #fff; line-height: 1.5; }
  h1 { font-size: 32px; margin: 0 0 12px; }
  .lead { font-size: 19px; margin: 0 0 16px; }
  ul { padding-left: 22px; margin: 0 0 28px; }
  li { margin-bottom: 6px; }
  .buttons { display: flex; flex-direction: column; gap: 12px; }
  .button { display: block; min-height: 52px; padding: 14px 20px; box-sizing: border-box; border-radius: 12px; background: #0b4a7e; color: #fff; font-size: 18px; font-weight: 600; text-align: center; text-decoration: none; }
  .button span { display: block; font-size: 14px; font-weight: 400; }
  .button:focus-visible { outline: 3px solid #1d1d1f; outline-offset: 3px; }
  .note { color: #555; margin: 20px 0 0; }
  footer { margin-top: 40px; padding-top: 16px; border-top: 1px solid #ddd; font-size: 15px; }
  footer a { color: #0b5cad; margin-right: 20px; }
</style>
</head>
<body>
<h1>Get FactPilot</h1>
<p class="lead">Select a claim on any web page and get an AI fact-check with sources.</p>
<ul>
  <li>A verdict with a short explanation</li>
  <li>Links to the sources it found</li>
  <li>No account or sign-up needed</li>
</ul>

<div class="buttons" id="buttons">
  <a class="button" id="chrome" href="https://chromewebstore.google.com/detail/factpilot/calkjejaiiljjclbfklmeomjkfimknaa">Add to Chrome<span>For computers</span></a>
  <a class="button" id="appstore" href="https://apps.apple.com/us/app/factpilot/id6835760474">Download on the App Store<span>For iPhone and iPad</span></a>
</div>

<p class="note">Mac Safari version coming soon.</p>

<footer>
  <a href="https://factpilot-support.factpilot.workers.dev/">Support</a>
  <a href="https://factpilot-privacy.factpilot.workers.dev/">Privacy</a>
  <a href="https://github.com/Builders-Collective-RCS/factpilot">GitHub</a>
</footer>

<script>
  // App Store Connect provider token. Leave empty to skip App Store tagging.
  const PT = "";

  const chromeLink = document.getElementById("chrome");
  const appStoreLink = document.getElementById("appstore");

  // iPhone and iPad first get the App Store button. iPadOS reports itself as a Mac, so check for touch too.
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (isIOS) {
    document.getElementById("buttons").insertBefore(appStoreLink, chromeLink);
  }

  // Only letters, digits, "_" and "-", up to 40 characters. Anything else is ignored.
  let src = new URLSearchParams(location.search).get("src");
  if (src === null || !/^[A-Za-z0-9_-]{1,40}$/.test(src)) {
    src = "";
  }

  const chromeUrl = new URL(chromeLink.href);
  chromeUrl.searchParams.set("utm_source", src || "get_page");
  chromeUrl.searchParams.set("utm_medium", src ? "qr" : "web");
  chromeUrl.searchParams.set("utm_campaign", "get_page");
  chromeLink.href = chromeUrl.toString();

  if (src && PT) {
    const appUrl = new URL(appStoreLink.href);
    appUrl.searchParams.set("ct", src);
    appUrl.searchParams.set("pt", PT);
    appStoreLink.href = appUrl.toString();
  }
</script>
</body>
</html>
`;

export default {
  async fetch() {
    return new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  },
};
