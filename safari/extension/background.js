// After a Mac TestFlight install, the right-click "Fact Check" item was missing. So
// createContextMenu() (just above the onInstalled listener) creates it on every start of
// this background script, which is not persistent. removeAll() runs first, so create()
// does not fail with a "duplicate id" error.
// TODO(Safari): importScripts only exists when the background runs as a service worker. If
// Safari runs it as a page instead, the line below is skipped and FACTPILOT_URL and
// FACTPILOT_SECRET would be missing: list config.js before background.js under
// "background": { "scripts": [...] } in manifest.json to fix that.
if (typeof importScripts === "function") importScripts('config.js');

// Limits used by tipFor() to decide when the result card shows a short tip.
const TIP_LONG_SELECTION_CHARS = 600; // a selection longer than this gets the "one claim" tip
const TIP_SHORT_SELECTION_CHARS = 25; // shorter than this, with an unhelpful verdict, gets the "full sentence" tip
const MAX_CHARS = 2000; // longest selected text accepted; matches MAX_CHARS in content.js and popup.js (the Worker allows 2,100)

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
  // The page's own overflow value, saved by an earlier sheet that this one replaces
  // (loading -> result), so the lock below is not saved twice and is released only once.
  const savedLock = existing ? existing.factpilotLock : null;
  if (existing) existing.remove();
  // On touch screens (no mouse to hover with) the card is a sheet at the bottom of the screen.
  // When a card replaces another (loading -> result), the sheet doesn't slide in again.
  const sheet = window.matchMedia("(hover: none)").matches;
  const replacing = Boolean(existing);

  const host = document.createElement("div");
  host.id = "factpilot-host";
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: "closed" });

  // While the sheet is open, the page behind it must not scroll: overflow: hidden on <html>.
  // lock holds the page's own inline value, put back by closeCard().
  const root = document.documentElement;
  let lock = null;
  if (sheet) {
    lock = savedLock || {
      value: root.style.getPropertyValue("overflow"),
      priority: root.style.getPropertyPriority("overflow")
    };
    root.style.setProperty("overflow", "hidden", "important");
    host.factpilotLock = lock;
  }
  const releaseLock = (saved) => {
    if (!saved) return;
    if (saved.value) {
      root.style.setProperty("overflow", saved.value, saved.priority);
    } else {
      root.style.removeProperty("overflow");
    }
  };
  // A card that is not a sheet never locks; if it replaces a sheet, release that sheet's lock.
  if (!sheet) releaseLock(savedLock);

  // Stops the sheet's layer from following the visible area (set up below, sheet only).
  let stopFollowing = () => {};

  // Every way of closing the card (the \u00d7 button, a tap outside the sheet, Escape) comes
  // here. It runs once: later calls find the host already gone.
  const closeCard = () => {
    if (!host.isConnected) return;
    host.remove();
    releaseLock(lock);
    stopFollowing();
  };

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

    /* The short tip (same small, muted look) sits just above the report link. */
    p.tip { margin-top: 12px; font-size: 12px; color: #57606a; }
    p.tip + p.report { margin-top: 6px; }

    /* "Checked:" and the start of the checked text, above the badge. At most two lines; the
       second ends with an ellipsis if the text is still too long. */
    p.checked {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      overflow: hidden;
      margin: 0 0 8px;
      font-size: 12px;
      line-height: 1.45;
      color: #57606a;
    }

    /* The small, muted "Report a problem" link under the sources. */
    p.report { margin-top: 12px; font-size: 12px; }
    .report a { color: #57606a; }
    .report a:hover { color: #1f2328; }

    /* "loading" state: a spinner (a circle whose top border is a different colour) next to a short text. */
    .loading { display: flex; align-items: center; gap: 10px; padding-right: 24px; }
    .spinner {
      flex: none;
      width: 18px;
      height: 18px;
      box-sizing: border-box;
      border: 3px solid #d0d7de;
      border-top-color: #0969da;
      border-radius: 50%;
      animation: factpilot-spin 0.8s linear infinite;
    }
    @keyframes factpilot-spin { to { transform: rotate(360deg); } }
    /* For people who ask their system to reduce motion: no spinning, just a still ring. */
    @media (prefers-reduced-motion: reduce) {
      .spinner { animation: none; border-color: #0969da; }
    }

    /* The FactPilot name and logo at the top of the card. */
    .brand { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; padding-right: 28px; }
    .brand-logo {
      display: flex;
      align-items: center;
      justify-content: center;
      flex: none;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: #0b4a7e;
      color: #ffffff;
    }
    .brand-logo svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; }
    .brand-name { color: #0b4a7e; font-weight: 700; font-size: 15px; }

    /* "Report a problem" on the left, Share on the right. */
    .footer { display: flex; align-items: center; gap: 12px; margin-top: 12px; }
    .footer p.report { margin: 0; }
    .share {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      margin-left: auto;
      padding: 10px 16px;
      border: none;
      border-radius: 999px;
      background: #0b4a7e;
      color: #ffffff;
      font: 600 14px/1 system-ui, -apple-system, "Segoe UI", sans-serif;
      cursor: pointer;
      transition: transform .15s;
    }
    .share:active { transform: scale(.95); }
    .share:focus-visible { outline: 2px solid #0969da; outline-offset: 2px; }
    .share svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }

    /* Touch screens: a sheet that slides up from the bottom over a dimmed page. */
    /* The sheet's container is a modal <dialog> (above every page layer, page made inert).
       Its browser defaults are all reset: it is a see-through frame that only holds .dim and
       .card, with a see-through backdrop (.dim does the dimming).
       It covers exactly the visible part of the page, also while the page is pinch-zoomed:
       --x and --y are where that part starts, --vw and --vh its size in screen points, and
       --k (1 / zoom) shrinks it back onto that part, so the sheet keeps its size on screen.
       The script sets them from visualViewport; without it the fallbacks give a plain
       full-screen frame. Because the frame is transformed, the position: fixed .dim and .card
       are placed inside it, not on the page. overflow: hidden keeps the card's slide-in
       from making the frame scrollable. */
    .layer {
      position: fixed;
      left: 0;
      top: 0;
      right: auto;
      bottom: auto;
      width: var(--vw, 100%);
      height: var(--vh, 100%);
      max-width: none;
      max-height: none;
      margin: 0;
      padding: 0;
      border: none;
      background: transparent;
      color: inherit;
      overflow: hidden;
      transform: translate(var(--x, 0px), var(--y, 0px)) scale(var(--k, 1));
      transform-origin: 0 0;
    }
    .layer:focus, .layer:focus-visible { outline: none; }
    .layer::backdrop { background: transparent; }
    .dim {
      position: fixed;
      inset: 0;
      z-index: 2147483647;
      background: rgba(0, 0, 0, .4);
      animation: factpilot-fade-in .35s ease-out both;
      /* A one-finger swipe here does nothing (the page behind stays put); a pinch still zooms
         the page, and a tap still closes the sheet. */
      touch-action: pinch-zoom;
    }
    .card.sheet {
      top: auto;
      left: 0;
      right: 0;
      bottom: 0;
      width: auto;
      /* Percentages are of the layer's height, which is the visible part of the page. */
      max-height: 85%;
      /* --h is the height the drag handle asks for (unset until the first drag). Where
         min-height is larger than max-height, min-height wins, so the card is as tall as the
         larger of min-height and its content (capped at 85%). That gives:
         - opening (no --h): at least 250px, otherwise its content height up to 85%;
         - --h below that: no effect, so a drag down stops at the height it opened at;
         - --h above it: the card follows --h, up to the layer's height minus the top safe
           area minus a 48px margin. */
      min-height: max(250px, min(var(--h, 0px), 100% - env(safe-area-inset-top, 0px) - 48px));
      /* A column: the header (.head) on top, then .body, the only part that scrolls. The card
         itself never scrolls; its padding has moved to .body. */
      display: flex;
      flex-direction: column;
      overflow: hidden;
      padding: 0;
      border: none;
      border-radius: 24px 24px 0 0;
      box-shadow: 0 -6px 24px rgba(0, 0, 0, .13);
      animation: factpilot-slide-up .45s cubic-bezier(.2, .8, .2, 1) both;
    }
    /* The header: the drag handle and the \u00d7 button. It is outside .body, so it stays at
       the top without sticky and the text never scrolls above or under it. */
    .sheet .head {
      position: relative;
      flex: none;
    }
    /* The drag handle: a 44px strip across the full width of the header (a finger-sized
       target) with the grey bar drawn in it. touch-action: none stops iOS from scrolling the
       page or the card when the drag starts here. */
    .grabber {
      height: 44px;
      touch-action: none;
      -webkit-user-select: none;
      user-select: none;
      cursor: grab;
    }
    .grabber::before { content: ""; display: block; width: 38px; height: 5px; margin: 10px auto 0; border-radius: 3px; background: #ccc; }
    .sheet .close {
      top: 16px;
      right: 16px;
      width: 30px;
      height: 30px;
      padding: 0;
      border-radius: 50%;
      background: #eee;
      color: #444;
      font: 20px/30px system-ui, sans-serif;
      /* The button and its tap area reach a little below the header. The animated body comes
         later in the page and gets its own layer, so it would sit on top of that part and
         catch the taps. z-index keeps the button above it. */
      z-index: 2;
      touch-action: manipulation;
      -webkit-tap-highlight-color: transparent;
    }
    /* An invisible frame 7px wide around the 30px circle: a 44px area that a finger can hit. */
    .sheet .close::before { content: ""; position: absolute; inset: -7px; }
    /* The only scroller in the sheet. flex: 1 fills the card when the handle makes it taller;
       min-height: 0 lets it shrink below its content (and scroll) at the card's max-height.
       The 34px at the bottom keeps the last line clear of the home indicator.
       overscroll-behavior: contain keeps a scroll that reaches the top or the end of the text
       inside the sheet, instead of passing on to the page behind.
       touch-action: only vertical scrolling of the text and pinch zoom of the page start
       here (no sideways pan, no double-tap zoom). */
    .sheet .body {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      touch-action: pan-y pinch-zoom;
      padding: 0 20px 34px;
      animation: factpilot-rise .35s ease-out both;
    }
    .sheet .badge { padding: 4px 14px; font-size: 13px; font-weight: 700; }
    .sheet p { font-size: 15px; line-height: 1.45; }
    .sheet p.searched { font-size: 13px; color: #555; }
    .sheet p.checked { font-size: 13px; }
    .sheet p.tip, .sheet p.report { font-size: 12px; }
    .big-spinner {
      width: 34px;
      height: 34px;
      box-sizing: border-box;
      margin: 56px auto 12px;
      border: 3.5px solid rgba(11, 74, 126, .15);
      border-top-color: #0b4a7e;
      border-radius: 50%;
      animation: factpilot-spin .8s linear infinite;
    }
    .sheet p.checking { margin: 0; text-align: center; color: #57606a; font-size: 14px; }
    .dim.no-anim, .card.sheet.no-anim { animation: none; }
    @keyframes factpilot-fade-in { from { opacity: 0; } }
    @keyframes factpilot-slide-up { from { transform: translateY(105%); } }
    @keyframes factpilot-rise { from { opacity: 0; transform: translateY(8px); } }
    @media (prefers-reduced-motion: reduce) {
      .card.sheet, .sheet .body { animation: factpilot-fade-in .2s ease-out both; }
      .big-spinner { animation: none; border-color: #0b4a7e; }
      .share { transition: none; }
      .share:active { transform: none; }
    }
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

  // Where the card goes: on the sheet a modal <dialog>, on the Mac the shadow root as before.
  // showModal() runs while the dialog is still empty, so it does not move focus to the
  // \u00d7 button. Escape on a modal dialog fires "cancel"; its default would only hide the
  // dialog, so it is replaced by closeCard().
  let layer = shadow;
  if (sheet) {
    layer = document.createElement("dialog");
    layer.className = "layer";
    layer.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeCard();
    });
    layer.addEventListener("close", closeCard);
    shadow.appendChild(layer);
    try {
      layer.showModal();
    } catch (e) {
      layer.setAttribute("open", ""); // not modal, but the sheet still shows
    }

    // Keep the layer on the visible part of the page (see .layer in the CSS): once now, then
    // at most once per frame after zoom, panning, Safari's toolbar or rotation change it.
    // closeCard() stops this. A card replaced by a newer one is removed without closeCard(),
    // so the next event or frame finds the host gone and stops it then.
    const viewport = window.visualViewport;
    if (viewport) {
      let frame = 0;
      const follow = () => {
        frame = 0;
        if (!host.isConnected) {
          stopFollowing();
          return;
        }
        const zoom = viewport.scale || 1;
        layer.style.setProperty("--x", viewport.offsetLeft + "px");
        layer.style.setProperty("--y", viewport.offsetTop + "px");
        layer.style.setProperty("--vw", (viewport.width * zoom) + "px");
        layer.style.setProperty("--vh", (viewport.height * zoom) + "px");
        layer.style.setProperty("--k", String(1 / zoom));
      };
      const scheduleFollow = () => {
        if (!host.isConnected) {
          stopFollowing();
          return;
        }
        if (!frame) frame = requestAnimationFrame(follow);
      };
      stopFollowing = () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        viewport.removeEventListener("resize", scheduleFollow);
        viewport.removeEventListener("scroll", scheduleFollow);
        window.removeEventListener("resize", scheduleFollow);
      };
      viewport.addEventListener("resize", scheduleFollow);
      viewport.addEventListener("scroll", scheduleFollow);
      window.addEventListener("resize", scheduleFollow);
      follow();
    }
  }

  // A tap on the dim layer closes the sheet, like the \u00d7 button.
  if (sheet) {
    const dim = document.createElement("div");
    dim.className = "dim" + (replacing ? " no-anim" : "");
    dim.addEventListener("click", closeCard);
    layer.appendChild(dim);
  }

  const card = document.createElement("div");
  card.className = "card" + (sheet ? " sheet" : "") + (sheet && replacing ? " no-anim" : "");
  // Where the \u00d7 button goes: on the sheet a header above the body (with the drag handle),
  // on the Mac the card itself as before.
  let head = card;
  if (sheet) {
    head = document.createElement("div");
    head.className = "head";
    card.appendChild(head);
    const grabber = document.createElement("div");
    grabber.className = "grabber";
    head.appendChild(grabber);

    // Dragging the handle changes the sheet's height: up makes it taller (to a maximum that
    // leaves part of the page visible at the top), down makes it shorter (never below the
    // height it opened at). It stays where the finger lifts; there is no snapping.
    // The drag only sets --h; the CSS of .card.sheet keeps the height between those limits.
    let resize = null; // { id, startY, startHeight, zoom } while dragging
    grabber.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
      event.preventDefault();
      // The one height reading: the drag moves --h from the card's height now. That height
      // and clientY are in page pixels; --h is in the layer's screen points, so the drag
      // multiplies by the page zoom (1 when the page is not zoomed).
      resize = {
        id: event.pointerId,
        startY: event.clientY,
        startHeight: card.getBoundingClientRect().height,
        zoom: window.visualViewport ? window.visualViewport.scale : 1
      };
      try {
        grabber.setPointerCapture(event.pointerId);
      } catch (e) {
        // Capture is only a help; the drag still works without it.
      }
    });
    grabber.addEventListener("pointermove", (event) => {
      if (!resize || event.pointerId !== resize.id) return;
      // Moving up (smaller clientY) makes the card taller.
      card.style.setProperty("--h", ((resize.startHeight + (resize.startY - event.clientY)) * resize.zoom) + "px");
    });
    const endResize = (event) => {
      if (!resize || event.pointerId !== resize.id) return;
      resize = null;
    };
    grabber.addEventListener("pointerup", endResize);
    grabber.addEventListener("pointercancel", endResize);
  }

  // Draws an SVG icon from [tag, attributes] parts (this function can't share code with content.js).
  const icon = (viewBox, parts) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attributes] of parts) {
      const part = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value);
      svg.appendChild(part);
    }
    return svg;
  };

  const close = document.createElement("button");
  close.className = "close";
  close.setAttribute("aria-label", "Close");
  close.textContent = "\u00d7";
  close.addEventListener("click", closeCard);
  head.appendChild(close);

  // Escape closes the card. The listener removes itself once the card is gone (closed with
  // Escape, with the \u00d7 button, or replaced by a newer card), so old listeners don't pile up.
  // We don't call preventDefault or stopPropagation, so the page still gets the key too.
  const onKeydown = (event) => {
    if (!host.isConnected) {
      document.removeEventListener("keydown", onKeydown);
      return;
    }
    if (event.key === "Escape") {
      closeCard();
      document.removeEventListener("keydown", onKeydown);
    }
  };
  document.addEventListener("keydown", onKeydown);

  // Everything below the close button goes in body (on the sheet it fades in).
  const body = document.createElement("div");
  body.className = "body";
  card.appendChild(body);

  const brand = document.createElement("div");
  brand.className = "brand";
  const brandLogo = document.createElement("span");
  brandLogo.className = "brand-logo";
  brandLogo.appendChild(icon("0 0 32 32", [
    ["circle", { cx: "14", cy: "14", r: "9", "stroke-width": "3.5" }],
    ["path", { d: "M10 14l3 3 5-6", "stroke-width": "3.2" }],
    ["path", { d: "M21 21l6 6", "stroke-width": "4.5" }]
  ]));
  const brandName = document.createElement("span");
  brandName.className = "brand-name";
  brandName.textContent = "FactPilot";
  brand.appendChild(brandLogo);
  brand.appendChild(brandName);
  body.appendChild(brand);

  // data.state is "loading", "error" or "result". "loading" shows a spinner and stops here.
  // role="status" with aria-live="polite" makes screen readers announce the text
  // without interrupting what they are reading.
  if (data.state === "loading") {
    card.setAttribute("role", "status");
    card.setAttribute("aria-live", "polite");
    if (sheet) {
      const spinner = document.createElement("div");
      spinner.className = "big-spinner";
      const label = document.createElement("p");
      label.className = "checking";
      label.textContent = "Checking claim...";
      body.appendChild(spinner);
      body.appendChild(label);
    } else {
      const row = document.createElement("div");
      row.className = "loading";
      const spinner = document.createElement("span");
      spinner.className = "spinner";
      const label = document.createElement("span");
      label.textContent = "Checking\u2026";
      row.appendChild(spinner);
      row.appendChild(label);
      body.appendChild(row);
    }
    layer.appendChild(card);
    return;
  }

  // On result cards only: the start of the text that was checked (data.claim, the text sent
  // for this check), so it is clear what the verdict is about. About 140 characters, cut at a
  // word, with "..." only when something was cut. Error cards never get this line.
  if (data.state === "result" && typeof data.claim === "string") {
    let excerpt = data.claim.replace(/\s+/g, " ").trim();
    if (excerpt.length > 140) {
      const head = excerpt.slice(0, 140);
      const space = head.lastIndexOf(" ");
      excerpt = (space > 60 ? head.slice(0, space) : head).replace(/[\s.,;:!?-]+$/, "") + "...";
    }
    if (excerpt) {
      const checked = document.createElement("p");
      checked.className = "checked";
      const checkedLabel = document.createElement("strong");
      checkedLabel.textContent = "Checked: ";
      checked.appendChild(checkedLabel);
      checked.appendChild(document.createTextNode("\u201C" + excerpt + "\u201D"));
      body.appendChild(checked);
    }
  }

  const badge = document.createElement("span");
  badge.className = "badge";
  if (data.state === "error") {
    badge.style.background = "#57606a";
    badge.textContent = "COULDN'T CHECK";
  } else {
    badge.style.background = colors[data.verdict] || "#57606a";
    badge.textContent = data.verdict === "NOT_CHECKABLE" ? "CAN'T CHECK" : data.verdict;
  }
  body.appendChild(badge);

  // Text is always set with textContent / text nodes, never innerHTML: it comes from a model and from web pages.
  const addLine = (label, value, className) => {
    const p = document.createElement("p");
    if (className) p.className = className;
    if (label) {
      const strong = document.createElement("strong");
      strong.textContent = label;
      p.appendChild(strong);
    }
    p.appendChild(document.createTextNode(value));
    body.appendChild(p);
  };

  // "error" state: show the message and stop. role="alert" makes screen readers announce
  // it straight away. Anything else is the "result" state and continues below.
  if (data.state === "error") {
    card.setAttribute("role", "alert");
    addLine("", data.message);
    layer.appendChild(card);
    return;
  }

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
      if (i > 0) p.appendChild(document.createTextNode(" \u00b7 "));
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
    body.appendChild(p);
  } else if (data.queries.length) {
    addLine("Searched for: ", data.queries.join("; "), "searched");
  }

  // Short tip. The text is made by tipFor() in the service worker; "" means no tip.
  // The loading and error states returned earlier, so they never get here.
  if (typeof data.tip === "string" && data.tip) {
    const tip = document.createElement("p");
    tip.className = "tip";
    tip.textContent = data.tip;
    body.appendChild(tip);
  }

  // Footer: the "Report a problem" link on the left and Share on the right.
  const footer = document.createElement("div");
  footer.className = "footer";

  // "Report a problem" link. feedbackUrl is built in the service worker (this function runs
  // inside the page and can't call buildFeedbackUrl). Still, only a string that starts with
  // the Google Forms address becomes a link, so a wrong value can never turn into one.
  if (typeof data.feedbackUrl === "string" && data.feedbackUrl.startsWith("https://docs.google.com/forms/")) {
    const p = document.createElement("p");
    p.className = "report";
    const link = document.createElement("a");
    link.href = data.feedbackUrl;
    link.textContent = "Report a problem";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    p.appendChild(link);
    footer.appendChild(p);
  }

  // Share. The text says where the claim was seen (the site name only, never the page address
  // or title), the claim, the verdict, the explanation and the source sites.
  if (typeof data.shareUrl === "string" && data.shareUrl.startsWith("https://")) {
    // Runs of spaces become one; longer text is cut at a word and gets "..." (max characters in all).
    const cut = (value, max) => {
      const text = String(value ?? "").replace(/\s+/g, " ").trim();
      if (text.length <= max) return text;
      const room = text.slice(0, max - 3);
      const space = room.lastIndexOf(" ");
      return (space > 0 ? room.slice(0, space) : room).replace(/[\s,;:]+$/, "") + "...";
    };
    const site = location.hostname.replace(/^www\./, "") || "a web page";
    const verdict = String(data.verdict).replace(/_/g, " ");
    const domains = [];
    for (const source of data.sources.slice(0, 3)) {
      try {
        const parsed = new URL(source.url);
        const name = parsed.hostname.replace(/^www\./, "");
        if (parsed.protocol === "https:" && name && !domains.includes(name)) domains.push(name);
      } catch (e) {
        // Not a valid URL: left out.
      }
    }
    const shareText = "Check this out:\n"
      + "Seen on " + site + ": \"" + cut(data.claim, 200) + "\"\n\n"
      + "FactPilot says this is " + verdict + ". " + cut(data.justification, 280)
      + (domains.length ? "\nSources: " + domains.join(", ") : "");
    const payload = { title: verdict + " - FactPilot check", text: shareText, url: data.shareUrl };

    const share = document.createElement("button");
    share.type = "button";
    share.className = "share";
    share.appendChild(icon("0 0 24 24", [
      ["path", { d: "M12 3v12M7 8l5-5 5 5" }],
      ["path", { d: "M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" }]
    ]));
    const shareLabel = document.createElement("span");
    shareLabel.textContent = "Share";
    share.appendChild(shareLabel);

    let labelTimer = 0;
    const flash = (label) => {
      clearTimeout(labelTimer);
      shareLabel.textContent = label;
      labelTimer = setTimeout(() => { shareLabel.textContent = "Share"; }, 2000);
    };
    // Without a share sheet: copy the text and the link instead.
    const copy = () => {
      try {
        navigator.clipboard.writeText(shareText + "\n\n" + data.shareUrl)
          .then(() => flash("Copied"), () => flash("Couldn't share"));
      } catch (e) {
        flash("Couldn't share");
      }
    };
    // navigator.share() is called right away, before any await: Safari only opens the share
    // sheet during the tap itself. Closing the sheet (AbortError) is not an error.
    share.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      try {
        if (typeof navigator.share !== "function") {
          copy();
          return;
        }
        Promise.resolve(navigator.share(payload)).catch((error) => {
          if (!error || error.name !== "AbortError") copy();
        });
      } catch (e) {
        copy();
      }
    });
    footer.appendChild(share);
  }

  if (footer.children.length) body.appendChild(footer);

  layer.appendChild(card);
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

// Keep only the origin and path of a page URL (no query string, no fragment), because
// those parts can hold private data such as tokens or search terms. Only http and https
// pages are kept; an empty, unparseable or other-scheme URL becomes "" instead of throwing.
// The URL class splits the address for us (u.origin is "https://host", u.pathname is "/path"),
// and u.origin also leaves out any user:password part.
function stripUrl(value) {
  try {
    const u = new URL(value); // throws if value is empty or not a valid URL
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    return u.origin + u.pathname;
  } catch (e) {
    return "";
  }
}

// The link added to shared results. This page must exist (with a title, description and image)
// before release.
const SHARE_URL = "https://factpilot.com";

// The "Report a problem" Google Form. The entry.NNN numbers are the form's question ids.
const FEEDBACK_FORM_URL = "https://docs.google.com/forms/d/e/1FAIpQLSdj9YW37vM3BfB5JyCwbuULlXIajAkcMN7ZSAbRzBUvQx5VJA/viewform";

// Build the link that opens the feedback form with the claim, verdict, explanation and
// site already filled in. This runs here in the service worker because showPanel runs
// inside the web page and cannot call it; the finished link is passed to showPanel as data.
// searchParams.set() encodes each value (& becomes %26, # becomes %23, quotes and spaces
// are encoded too), so text typed by the user can't break or split the link the way
// gluing strings together with "&" would.
function buildFeedbackUrl(claim, reply, pageUrl) {
  const cut = (value, max) => String(value ?? "").slice(0, max);

  // Only the hostname (like "example.com") is sent, never the path or query string.
  let site = "";
  try {
    site = new URL(pageUrl).hostname; // throws if pageUrl is empty or not a valid URL
  } catch (e) {
    site = "";
  }

  // Build the whole link, keeping at most claimMax characters of the claim.
  const build = (claimMax) => {
    const url = new URL(FEEDBACK_FORM_URL);
    url.searchParams.set("usp", "pp_url");
    url.searchParams.set("entry.160105618", cut(claim, claimMax));
    url.searchParams.set("entry.2056935040", cut(reply && reply.verdict, 50));
    url.searchParams.set("entry.1455691261", cut(reply && reply.justification, 600));
    url.searchParams.set("entry.1188261308", site);
    return url.href;
  };

  // If the encoded link is over 2,000 characters, halve the claim and build again. A loop
  // (not one retry) because encoding can make text several times longer, e.g. an emoji.
  let claimMax = 400;
  let href = build(claimMax);
  while (href.length > 2000 && claimMax > 0) {
    claimMax = Math.floor(claimMax / 2);
    href = build(claimMax);
  }
  return href;
}

// A short tip for the result card, or "" when none applies. It runs here in the service
// worker because showPanel runs inside the page and can't call it; the text is passed
// to showPanel as data. trim() removes spaces at both ends so they don't count as length.
function tipFor(selection, verdict) {
  const text = (selection || "").trim();
  if (text.length > TIP_LONG_SELECTION_CHARS) {
    return "Tip: use just the one claim you want checked. Shorter works better.";
  }
  if (text.length < TIP_SHORT_SELECTION_CHARS && (verdict === "NOT_CHECKABLE" || verdict === "UNCLEAR")) {
    return "Tip: use a full sentence so there's enough to check.";
  }
  return "";
}

// Cut each page field to the Worker's size limits (it answers 400 for anything longer).
// cut() turns a missing value into "" so an unusual page can't make this throw.
function trimPage(page) {
  const cut = (value, max) => String(value ?? "").slice(0, max);
  const p = page || {};
  return {
    title: cut(p.title, 300),
    url: cut(stripUrl(p.url), 2000),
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

// Create the right-click "Fact Check" item. It was missing after a Mac TestFlight install,
// so this runs on every start of this non-persistent background script. removeAll() runs
// first, so create() does not fail with a "duplicate id" error.
function createContextMenu() {
  // TODO(iOS): iOS Safari has no context menu, so chrome.contextMenus is missing there.
  // The "?." skips the call instead of throwing when it is missing. The iOS replacement
  // for right-click goes here (for now the popup's paste-and-check box is the only way).
  chrome.contextMenus?.removeAll(() => {
    chrome.contextMenus.create({
      id: "fact-check",
      title: "Fact Check",
      contexts: ["selection"]
    });
  });
}

// Top level, so it runs on every start of this background script, not only on install.
createContextMenu();

// Runs when the extension is installed or updated. It only opens the welcome page, and
// only on a fresh install; the menu item is created above.
chrome.runtime.onInstalled.addListener((details) => {
  // details.reason is "install" for a first install, and "update" or "chrome_update" for
  // updates (reloading an unpacked extension counts as an update). chrome.runtime.getURL
  // turns the file name into the full address of that page inside the extension.
  if (details.reason === "install") {
    chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
  }
});

// How long to wait for the Worker before giving up. Chrome stops an extension service
// worker when a fetch() takes more than 30 seconds to get a reply, so keep this
// below 30,000 or the timeout could never fire.
const CHECK_TIMEOUT_MS = 25000;

// Ask the Worker to fact-check a claim and return the cleaned reply (see readReply).
// It throws if anything goes wrong; userMessageFor() turns that error into a message.
// Both the right-click menu and the popup call this, so the request is built in one place.
async function askWorker(claim, page) {
  // fetch() makes an HTTP request (like requests.post). The secret goes in a header so
  // the Worker knows the request comes from this extension. The host is allowed by
  // "host_permissions" in manifest.json, which is why no CORS setup is needed.
  const response = await fetch(FACTPILOT_URL + "/check", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-FactPilot-Key": FACTPILOT_SECRET
    },
    body: JSON.stringify({ claim: prepareClaim(claim), page: trimPage(page) }),
    // AbortSignal.timeout(ms) makes a signal that cancels the request after ms
    // milliseconds; fetch() then throws an error whose name is "TimeoutError".
    signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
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
    // The timeout signal also covers reading the body, so let that error through.
    // Any other failure here just means the body was not JSON.
    if (e.name === "TimeoutError") throw e;
  }
  return readReply(data);
}

// Pick the message to show the user for an error thrown by askWorker(): a timeout (see
// AbortSignal.timeout above), then a network failure (fetch() throws a TypeError),
// otherwise the message of the Error thrown by askWorker() itself.
function userMessageFor(error) {
  if (error.name === "TimeoutError") return "The check took too long. Try again.";
  if (error instanceof TypeError) return "Couldn't reach the fact-check service. Check your connection.";
  return error.message;
}

// Every click gets the next number from this counter. latestRequest remembers, for each
// tab, the number of the newest check. A Map is like a Python dict: here it maps
// tab id -> request number. (Global variables are lost if Chrome restarts the service
// worker, which is fine here: a restart also drops any check that was still running.)
let nextRequestId = 0;
const latestRequest = new Map();

// Fires when the user clicks our menu item: show a spinner card, read the page, ask the
// Worker to fact-check the selection, and replace the card with the result (or an error).
// async/await works like in Python's asyncio: `await` pauses this function until the
// call finishes, and any error it throws lands in the catch block at the bottom.
// It is a named function so it can be registered only when the context menu exists (below).
const onMenuClicked = async (info, tab) => {
  // Number this check and record it as the newest one for this tab. If the user starts
  // another check on the same tab while this one is still waiting, the newer number
  // replaces this one in the Map, and the checks below use that to notice that this
  // check is out of date.
  const id = ++nextRequestId;
  latestRequest.set(tab.id, id);

  // Show the spinner card right away. Pages that block injection (like
  // chrome://extensions or the Chrome Web Store) make this throw. Then no card can be
  // shown, so tell the user with a "!" on the toolbar icon and stop: nothing is sent to
  // the Worker. Passing tabId makes these settings apply to this tab only, and Chrome
  // resets them when the tab navigates.
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: showPanel,
      args: [{ state: "loading" }]
    });
  } catch (e) {
    try {
      await chrome.action.setBadgeText({ tabId: tab.id, text: "!" });
      await chrome.action.setBadgeBackgroundColor({ tabId: tab.id, color: "#57606a" });
      await chrome.action.setTitle({
        tabId: tab.id,
        title: "FactPilot can't run on this page. Chrome blocks extensions on some pages. For a file on your computer, turn on 'Allow access to file URLs' in the extension's settings."
      });
    } catch (err) {
      // The tab may have closed in the meantime; nothing more to do.
    }
    return;
  }

  // Injection worked, so clear any "!" left on this tab by an earlier blocked attempt.
  // (.catch ignores the error if the tab has closed.)
  // (The "?." parts skip the call if chrome.action or this badge function is missing.)
  chrome.action?.setBadgeText?.({ tabId: tab.id, text: "" })?.catch(() => {});

  try {
    // readPage runs inside the page; whatever it returns comes back as injection.result.
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: readPage
    });
    const page = injection.result;

    // Ask the Worker (see askWorker above); this throws if the check fails.
    const reply = await askWorker(info.selectionText, page);

    // If the user started a newer check on this tab while we were waiting, the panel
    // now belongs to that newer check. Showing this older answer would overwrite the
    // newer one (or its spinner), so quietly stop here.
    if (latestRequest.get(tab.id) !== id) return;

    // {...reply} copies the reply's fields into a new object (like {**reply} in Python)
    // and we add state: "result" so showPanel draws the verdict card. feedbackUrl is the
    // prefilled "Report a problem" link. It is built here because showPanel runs inside
    // the page and can't call buildFeedbackUrl. info.selectionText is the highlighted text,
    // reply is the checked answer, and page.url is the page address (only its hostname is
    // used). "page &&" keeps this from throwing if readPage returned nothing. tip is a short
    // hint from tipFor(), or "" when none applies (showPanel shows nothing for "").
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: showPanel,
      args: [{
        state: "result",
        ...reply,
        feedbackUrl: buildFeedbackUrl(info.selectionText, reply, page && page.url),
        tip: tipFor(info.selectionText, reply.verdict),
        claim: info.selectionText, // for the Share text
        shareUrl: SHARE_URL
      }]
    });

  } catch (error) {
    console.error("Fact check failed:", error);
    console.error("Fact check error:", error.name, error.message);

    // Same check as above: an error from an out-of-date check must not replace the
    // panel of the newer one.
    if (latestRequest.get(tab.id) !== id) return;

    const userMessage = userMessageFor(error);

    // Show the error inside the panel. Pages that block injection (like
    // chrome://extensions) can't show it; ignore that.
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: showPanel,
        args: [{ state: "error", message: userMessage }]
      });
    } catch (e) {
      // Nothing more we can do on this page.
    }
  }
};

// Register the click handler only if this browser has context menus. Without this check a
// missing chrome.contextMenus would throw here and stop the whole script, including the
// popup's message listener at the bottom of this file.
if (chrome.contextMenus && chrome.contextMenus.onClicked) {
  chrome.contextMenus.onClicked.addListener(onMenuClicked);
} else {
  // TODO(iOS): no right-click menu here. Replace it with something iOS has (for example a
  // Safari share or action extension that passes the selected text to onMenuClicked's
  // logic); until then the popup's paste-and-check box is the way to run a check.
}

// ---- Text pasted into the popup -----------------------------------------------
// The popup is a separate page that can't call the Worker itself (the secret in config.js
// is loaded here), so it sends the pasted text to this service worker as a message.

// Fact-check pasted text the same way as a selection, but with no page context (a pasted
// text has no page). Always returns an object for the popup instead of throwing:
// { ok: true, reply, tip, feedbackUrl } or { ok: false, message }.
async function checkPastedText(text) {
  const claim = typeof text === "string" ? text.trim() : "";
  if (!claim) return { ok: false, message: "Paste some text to check first." };

  try {
    const reply = await askWorker(claim, { title: "", url: "", published: "", text: "" });
    return {
      ok: true,
      reply,
      tip: tipFor(claim, reply.verdict),
      feedbackUrl: buildFeedbackUrl(claim, reply, "")
    };
  } catch (error) {
    // Only the error is logged, never the pasted text or the Worker's answer.
    console.error("Fact check failed:", error);
    console.error("Fact check error:", error.name, error.message);
    return { ok: false, message: userMessageFor(error) };
  }
}

// Runs when the popup sends a message. Messages of any other kind, or from anywhere other
// than this extension, are ignored. sendResponse is how we answer; because the answer is
// ready only after the Worker replies, we return true, which tells Chrome to keep the
// reply channel open. Without it the channel closes at once and the popup gets nothing.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !message || message.type !== "check-pasted-text") return;
  checkPastedText(message.text).then(sendResponse);
  return true;
});

// ---- The floating button (content.js) -----------------------------------------
// Same check as the popup (checkPastedText, so no page text is sent), but the answer is
// drawn with showPanel, the card on the page. The request number works as in onMenuClicked:
// an older answer never replaces a newer check on the same tab.
async function checkSelectedText(text, tab) {
  const id = ++nextRequestId;
  latestRequest.set(tab.id, id);
  const draw = (data) => chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: showPanel,
    args: [data]
  });

  try {
    // If the card can't be drawn this throws, and nothing is sent to the Worker.
    await draw({ state: "loading" });
    const answer = await checkPastedText(text);
    if (latestRequest.get(tab.id) !== id) return;
    await draw(answer.ok
      ? { state: "result", ...answer.reply, tip: answer.tip, feedbackUrl: answer.feedbackUrl, claim: text, shareUrl: SHARE_URL }
      : { state: "error", message: answer.message });
  } catch (error) {
    // Only the error is logged, never the selected text.
    console.error("Fact check card failed:", error.name, error.message);
  }
}

// Only accepts messages from this extension's content script (sender.tab is the tab it runs
// in). Answering when the check is done keeps Safari from stopping this script before that.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !sender.tab || !message || message.type !== "check-selected-text") return;
  checkSelectedText(typeof message.text === "string" ? message.text.slice(0, MAX_CHARS) : "", sender.tab).then(() => sendResponse());
  return true;
});
