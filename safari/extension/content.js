// Content script: Safari loads this file into every https page (see "content_scripts" in
// manifest.json). It shows a round FactPilot button that stays on screen and can be dragged
// anywhere. Tapping it checks the selected text, or, with nothing selected, turns on
// "tap a paragraph" mode. The text goes to background.js, which does the check and draws the
// card. This file can't see config.js, and it never talks to the Worker itself. The popup's
// "Show the FactPilot button" setting can keep the button off the page (see "Start" below).
(() => {
  const MAX_CHARS = 2000; // keep in step with MAX_CHARS in popup.js and background.js
  const DEBOUNCE_MS = 150;

  // The button and where it may go, in CSS pixels.
  const SIZE = 56; // keep in step with the button's width and height in the CSS below
  const EDGE = 10; // closest the button gets to each edge of the visible area (plus safe areas)
  const DEFAULT_RIGHT = 24; // first position: this far from the right edge...
  const DEFAULT_BOTTOM = 96; // ...and this far above the bottom edge
  const DRAG_THRESHOLD = 6; // a press that moves further than this is a drag, not a tap
  const NUDGE = 14; // in paragraph mode the button moves this far toward the middle

  // Tooltip timing, in milliseconds.
  const TIP_DELAY_MS = 250;
  const TIP_MODE_MS = 5000; // "Tap any paragraph"
  const TIP_READY_MS = 3000; // "Tap to check the selected text"

  // Paragraph mode.
  const PARAGRAPH_TAGS = "p, li, blockquote, h1, h2, h3, h4, h5, h6, figcaption, dd, dt, td, th";
  const MIN_TEXT = 20; // characters a block needs to count as a paragraph
  const MAX_PARAGRAPH_CHARS = 6000; // a block with more is a page section (a layout table, say), not a paragraph
  const NESTED_BLOCKS = PARAGRAPH_TAGS + ", table"; // blocks a layout wrapper is made of (see isLayoutWrapper)
  const WALK_UP = 6; // levels to walk up when no paragraph tag is found
  const TAP_SLOP = 10; // px a finger may move during a tap on a paragraph
  const MAX_OVERLAYS = 40;
  const LIST_EVERY_MS = 100; // how often the list of tinted paragraphs is rebuilt while scrolling
  const GRID_X = 6; // the visible area is sampled at GRID_X columns...
  const GRID_STEP = 12; // ...every GRID_STEP px down, to find the paragraphs that are in view

  // The "ready" drift while text is selected. Tune the radius, speed and calm-down time here.
  const DRIFT_X = 4; // px to the left and right
  const DRIFT_Y = 4; // px up and down
  const DRIFT_TURN = 3; // degrees of rotation to each side
  const DRIFT_SPEED = 1; // 2 is twice as fast, 0.5 is half as fast
  const CALM_AFTER_MS = 8000; // after this long, calm down...
  const CALM_AMOUNT = 1 / 3; // ...to this part of the full drift
  const AMOUNT_EASE_MS = 700; // how gently the drift grows and calms down

  // ---- The button ----------------------------------------------------------------------
  // A closed Shadow DOM, like the result card: the page's CSS and scripts can't reach inside.
  // "!important" on :host also stops the page from styling the host element itself (for
  // example making it invisible so that someone taps it by accident).
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "closed" });
  const SPRING = "cubic-bezier(.34, 1.4, .5, 1)";

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial !important; }
    /* Layers: .fab is placed with left/top and nudged with its transform; .drift is moved by
       the drift code; .face is the visible circle and is scaled when pressed or dragged. */
    .fab {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 2147483647;
      box-sizing: border-box;
      width: 56px;
      height: 56px;
      margin: 0;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: transparent;
      outline: none;
      cursor: grab;
      -webkit-appearance: none;
      appearance: none;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
      touch-action: none;
      transition: transform .45s ease-out;
      /* On touch screens the script shrinks the button with the CSS scale property while the
         page is zoomed (see buttonZoom), from its top-left corner, where left/top place it.
         scale is not in the transition, so zoom changes show at once. */
      transform-origin: 0 0;
    }
    .fab.active { transition: transform .45s ${SPRING}; }
    .fab.dragging { cursor: grabbing; }
    .drift { display: block; width: 56px; height: 56px; pointer-events: none; will-change: transform; }
    .face {
      position: relative;
      display: block;
      box-sizing: border-box;
      width: 56px;
      height: 56px;
      border-radius: 50%;
      background: #0b4a7e;
      color: #ffffff;
      opacity: .85;
      box-shadow: 0 6px 16px rgba(11, 74, 126, .35);
      transition: transform .25s ${SPRING}, opacity .2s, color .2s, box-shadow .2s;
      animation: fp-fade .2s ease-out backwards;
    }
    .fab.pressed .face { transform: scale(.92); }
    .fab.dragging .face { transform: scale(1.08); box-shadow: 0 12px 28px rgba(11, 74, 126, .45); }
    .fab.active .face {
      background: linear-gradient(180deg, rgba(255, 255, 255, .75), rgba(255, 255, 255, .4));
      -webkit-backdrop-filter: blur(14px) saturate(180%);
      backdrop-filter: blur(14px) saturate(180%);
      color: #0b4a7e;
      opacity: 1;
      box-shadow: inset 0 1px 0 #fff, inset 0 0 0 1px rgba(255, 255, 255, .7), 0 4px 12px rgba(11, 74, 126, .18);
    }
    .fab:focus-visible .face { outline: 3px solid #0969da; outline-offset: 3px; }
    .face svg {
      position: absolute;
      left: 13px;
      top: 13px;
      width: 30px;
      height: 30px;
      fill: none;
      stroke: currentColor;
      stroke-linecap: round;
      stroke-linejoin: round;
      transition: transform .25s ${SPRING}, opacity .2s;
    }
    .face .x { opacity: 0; transform: rotate(-90deg) scale(.5); }
    .fab.active .face .logo { opacity: 0; transform: rotate(90deg) scale(.5); }
    .fab.active .face .x { opacity: 1; transform: none; }
    /* "Ready" (text is selected): a soft ring that pulses outward. */
    .face::after {
      content: "";
      position: absolute;
      inset: 0;
      border-radius: 50%;
      pointer-events: none;
    }
    .fab.ready .face::after { animation: fp-pulse 1.8s ease-out infinite; }
    @keyframes fp-pulse {
      from { box-shadow: 0 0 0 0 rgba(11, 74, 126, .45); }
      to { box-shadow: 0 0 0 12px rgba(11, 74, 126, 0); }
    }
    @keyframes fp-fade { from { opacity: 0; } }

    .tip {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 2147483647;
      padding: 9px 13px;
      border-radius: 999px;
      background: rgba(20, 20, 22, .85);
      color: #ffffff;
      font: 500 13px/1 system-ui, -apple-system, sans-serif;
      white-space: nowrap;
      pointer-events: none;
      opacity: 0;
      transform: translateX(var(--from, 6px));
      transition: opacity .2s ease-out, transform .25s ease-out;
      transform-origin: 0 0; /* shrunk like the button while the page is zoomed */
    }
    .tip.show { opacity: 1; transform: none; }

    /* Paragraph tints. They are drawn here, over the page, and never touch the page itself. */
    .tint {
      position: fixed;
      z-index: 2147483646;
      box-sizing: border-box;
      pointer-events: none;
      border-left: 3px solid rgba(11, 74, 126, .35);
      border-radius: 2px;
      background: rgba(11, 74, 126, .05);
    }
    .tint.pressed { background: rgba(11, 74, 126, .10); }
    .tint.tapped { background: rgba(11, 74, 126, .12); border-left-color: #0b4a7e; }

    /* Finds the safe areas (rounded corners, camera): only CSS can read env(). */
    .probe {
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      visibility: hidden;
      pointer-events: none;
      padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px)
        env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
    }

    /* For people who ask their system to reduce motion: no spring, turning, pulse or drift,
       only quick fades. */
    @media (prefers-reduced-motion: reduce) {
      .fab, .fab.active { transition: none; }
      .face { transition: opacity .15s, color .15s, box-shadow .15s; }
      .fab.pressed .face, .fab.dragging .face { transform: none; }
      .face svg, .face .x, .fab.active .face .logo { transform: none; transition: opacity .15s; }
      .fab.ready .face::after { animation: none; }
      .tip { transform: none; transition: opacity .15s; }
    }
  `;
  shadow.appendChild(style);

  const probe = document.createElement("div");
  probe.className = "probe";
  shadow.appendChild(probe);

  const tints = document.createElement("div");
  shadow.appendChild(tints);

  // Draws an SVG icon from [tag, attributes] parts.
  const SVG = "http://www.w3.org/2000/svg";
  function icon(className, viewBox, parts) {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("class", className);
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("aria-hidden", "true");
    for (const [tag, attributes] of parts) {
      const part = document.createElementNS(SVG, tag);
      for (const [name, value] of Object.entries(attributes)) part.setAttribute(name, value);
      svg.appendChild(part);
    }
    return svg;
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "fab";
  button.setAttribute("aria-label", "Fact check");
  const drift = document.createElement("span");
  drift.className = "drift";
  const face = document.createElement("span");
  face.className = "face";
  face.appendChild(icon("logo", "0 0 32 32", [
    ["circle", { cx: "14", cy: "14", r: "9", "stroke-width": "3" }],
    ["path", { d: "M10 14l3 3 5-6", "stroke-width": "2.8" }],
    ["path", { d: "M21 21l6 6", "stroke-width": "4" }]
  ]));
  face.appendChild(icon("x", "0 0 24 24", [["path", { d: "M6 6l12 12M18 6L6 18", "stroke-width": "2.6" }]]));
  drift.appendChild(face);
  button.appendChild(drift);
  shadow.appendChild(button);

  const tip = document.createElement("div");
  tip.className = "tip";
  tip.setAttribute("role", "status");
  shadow.appendChild(tip);

  // ---- Selected text -------------------------------------------------------------------
  // True when the selection is in a text box (password fields included). The focused
  // element covers the normal case; the two ends of the selection cover the rest.
  function inTextField(selection) {
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return [active, selection.anchorNode, selection.focusNode].some(node => {
      const element = node && (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement);
      return Boolean(element && element.closest("input, textarea"));
    });
  }

  // Only looks at whether something is selected and where, never at the text itself.
  function canCheck(selection) {
    return Boolean(selection) && selection.rangeCount > 0 && !selection.isCollapsed
      && !inTextField(selection);
  }

  // Where the selection starts and ends (no text), to notice when it is a new one.
  function ends(selection) {
    return [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
  }

  function sameEnds(a, b) {
    return Boolean(a && b) && a.every((value, i) => value === b[i]);
  }

  // ---- Where the button may go -----------------------------------------------------------
  // Keep value between min and max (or halfway, if there is no room for both).
  function clamp(value, min, max) {
    return max < min ? (min + max) / 2 : Math.min(Math.max(value, min), max);
  }

  let insets = { top: 0, right: 0, bottom: 0, left: 0 };
  function readInsets() {
    if (!host.isConnected) return;
    const computed = getComputedStyle(probe);
    insets = {
      top: parseFloat(computed.paddingTop) || 0,
      right: parseFloat(computed.paddingRight) || 0,
      bottom: parseFloat(computed.paddingBottom) || 0,
      left: parseFloat(computed.paddingLeft) || 0
    };
  }

  // On touch screens the button and its tooltip keep their size on screen while the page is
  // pinch-zoomed: they are shrunk by 1 / zoom (the CSS scale property), and SIZE, EDGE,
  // DEFAULT_RIGHT, DEFAULT_BOTTOM, NUDGE and the tooltip's gap, which are distances on
  // screen, are divided by the zoom to get page pixels. On a Mac (a mouse that can hover)
  // this is always 1, so the button there zooms with the page as before.
  const touchScreen = window.matchMedia("(hover: none)");
  function buttonZoom() {
    const v = window.visualViewport;
    return touchScreen.matches && v && v.scale ? v.scale : 1;
  }

  // Where the button's top-left corner may be, in position: fixed coordinates: the visible
  // part of the page (visualViewport, which follows pinch zoom and the keyboard) minus the
  // safe areas and EDGE. There are no other reserved bands. The safe areas are in unzoomed
  // pixels, so they are divided by the zoom.
  function allowedArea() {
    const v = window.visualViewport;
    const scale = (v && v.scale) || 1;
    const zoom = buttonZoom();
    const left = v ? v.offsetLeft : 0;
    const top = v ? v.offsetTop : 0;
    const width = v ? v.width : window.innerWidth;
    const height = v ? v.height : window.innerHeight;
    return {
      minX: left + insets.left / scale + EDGE / zoom,
      minY: top + insets.top / scale + EDGE / zoom,
      maxX: left + width - insets.right / scale - (EDGE + SIZE) / zoom,
      maxY: top + height - insets.bottom / scale - (EDGE + SIZE) / zoom,
      middle: left + width / 2
    };
  }

  // Where the user put the button (its top-left corner), or null before the first drag: then
  // it sits at the default spot near the bottom-right corner, worked out again for the current
  // screen. Only a drag changes it. Kept in memory only (the "storage" permission is used just
  // for the button setting, never for this), so each page starts at the default spot.
  let pos = null;
  // Where the button is drawn: pos pulled inside the allowed area. Resize, rotation, zoom and
  // Safari's toolbar change only this, so the button goes back to the user's spot once that
  // fits again (for example after rotating back).
  let shown = null;
  let nudged = 0; // the current nudge in px (negative is to the left)

  function defaultSpot() {
    const v = window.visualViewport;
    const scale = (v && v.scale) || 1;
    const right = (v ? v.offsetLeft + v.width : window.innerWidth) - insets.right / scale;
    const bottom = (v ? v.offsetTop + v.height : window.innerHeight) - insets.bottom / scale;
    const zoom = buttonZoom();
    return { x: right - (DEFAULT_RIGHT + SIZE) / zoom, y: bottom - (DEFAULT_BOTTOM + SIZE) / zoom };
  }

  function clampToArea(point) {
    const area = allowedArea();
    return { x: clamp(point.x, area.minX, area.maxX), y: clamp(point.y, area.minY, area.maxY) };
  }

  function onRightHalf() {
    return shown.x + SIZE / 2 / buttonZoom() > allowedArea().middle;
  }

  function applyPosition() {
    const zoom = buttonZoom();
    shown = clampToArea(pos || defaultSpot());
    button.style.left = shown.x + "px";
    button.style.top = shown.y + "px";
    // Keeps the button's size on screen while a touch screen page is zoomed (see buttonZoom).
    if (zoom === 1) {
      button.style.removeProperty("scale");
    } else {
      button.style.setProperty("scale", String(1 / zoom));
    }
    // In paragraph mode, nudge toward the middle, but never out of the allowed area.
    nudged = 0;
    if (mode) {
      const area = allowedArea();
      nudged = onRightHalf() ? -Math.min(NUDGE / zoom, Math.max(0, shown.x - area.minX))
        : Math.min(NUDGE / zoom, Math.max(0, area.maxX - shown.x));
    }
    // nudged is in page pixels; the transform comes before the scale, so it is in screen pixels.
    button.style.transform = nudged ? "translateX(" + (nudged * zoom) + "px)" : "";
    placeTip();
  }

  // Resize, rotation, zoom, keyboard or toolbar: draw the button at the user's spot again,
  // pulled inside the new area only where needed. It is never moved anywhere else.
  let reclampFrame = 0;
  function scheduleReclamp() {
    if (reclampFrame) return;
    reclampFrame = requestAnimationFrame(() => {
      reclampFrame = 0;
      if (!host.isConnected && !fullscreen()) document.documentElement.appendChild(host);
      readInsets();
      if (drag) return; // the drag clamps on every move
      applyPosition();
    });
  }
  // Attached in showButton() (see "Start" below): window resize, and the visualViewport's
  // resize and scroll.

  // ---- Tooltip -------------------------------------------------------------------------
  let tipTimers = [];
  function showTip(text, delay, duration) {
    hideTip();
    tipTimers.push(setTimeout(() => {
      if (drag) return;
      tip.textContent = text;
      placeTip();
      tip.classList.add("show");
      tipTimers.push(setTimeout(hideTip, duration));
    }, delay));
  }

  function hideTip() {
    tipTimers.forEach(clearTimeout);
    tipTimers = [];
    tip.classList.remove("show");
  }

  // 10px to the side of the button that faces the middle of the screen, vertically centered.
  function placeTip() {
    if (!shown || !host.isConnected) return;
    const right = onRightHalf();
    const x = shown.x + nudged;
    // Shrunk like the button (see buttonZoom). offsetWidth and offsetHeight are the tooltip's
    // size before that, in screen pixels, like SIZE and the 10px gap.
    const zoom = buttonZoom();
    if (zoom === 1) {
      tip.style.removeProperty("scale");
    } else {
      tip.style.setProperty("scale", String(1 / zoom));
    }
    tip.style.setProperty("--from", right ? "6px" : "-6px");
    tip.style.left = (right ? x - (10 + tip.offsetWidth) / zoom : x + (SIZE + 10) / zoom) + "px";
    tip.style.top = (shown.y + (SIZE - tip.offsetHeight) / 2 / zoom) + "px";
  }

  // ---- The "ready" drift ---------------------------------------------------------------
  // While text is selected, the circle drifts a little, like a balloon in light air. Each
  // direction is a sum of slow sine waves with different periods, so the path is smooth but
  // doesn't visibly repeat.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // [period in seconds, weight]. The weights add up to 1, so a sum always stays in -1..1.
  const WAVES = {
    x: [[4.3, 0.55], [6.7, 0.3], [2.9, 0.15]],
    y: [[3.7, 0.55], [5.9, 0.3], [2.6, 0.15]],
    turn: [[4.9, 0.65], [7.3, 0.35]]
  };
  let phases = {}; // where each wave starts; chosen again for each new selection

  let ready = false; // true while there is selected text that can be checked
  let motionFrame = 0; // the waiting requestAnimationFrame, or 0 when the loop is stopped
  let lastStep = 0; // time of the previous step, or 0 after a stop
  let driftMs = 0; // time spent drifting
  let visibleMs = 0; // time ready for this selection, for calming down
  let amount = 0; // how much of the drift is used now: 0 is none, 1 is full
  let frozen = false; // true after a press, until a new selection
  let motionEnds = null; // the selection this motion belongs to

  function wave(name, seconds) {
    return WAVES[name].reduce((sum, [period, weight], i) =>
      sum + weight * Math.sin(2 * Math.PI * seconds / period + phases[name][i]), 0);
  }

  function step(now) {
    motionFrame = 0;
    if (reduceMotion.matches) { // turned on while drifting
      amount = 0;
      drift.style.transform = "";
      return;
    }
    // At most 50 ms per step, so a slow moment can't make the circle jump.
    const dt = lastStep ? Math.min(now - lastStep, 50) : 0;
    lastStep = now;
    driftMs += dt;
    visibleMs += dt;
    const target = !ready ? 0 : visibleMs > CALM_AFTER_MS ? CALM_AMOUNT : 1;
    amount += (target - amount) * (1 - Math.exp(-dt / AMOUNT_EASE_MS));
    if (!ready && amount < 0.02) { // eased out after the selection went away
      amount = 0;
      drift.style.transform = "";
      stopMotion();
      return;
    }

    // The drift also stays inside the allowed area. The drift is inside the button, so it is
    // in screen pixels; the room around the button is in page pixels, so it is multiplied by
    // the zoom (1 except on a zoomed touch screen page, see buttonZoom).
    const area = allowedArea();
    const zoom = buttonZoom();
    const seconds = driftMs / 1000 * DRIFT_SPEED;
    const x = clamp(amount * DRIFT_X * wave("x", seconds),
      (area.minX - shown.x - nudged) * zoom, (area.maxX - shown.x - nudged) * zoom);
    const y = clamp(amount * DRIFT_Y * wave("y", seconds),
      (area.minY - shown.y) * zoom, (area.maxY - shown.y) * zoom);
    const turn = amount * DRIFT_TURN * wave("turn", seconds);
    drift.style.transform = "translate(" + x.toFixed(2) + "px, " + y.toFixed(2) + "px) rotate("
      + turn.toFixed(2) + "deg)";
    runMotion();
  }

  // The loop runs only while the button is shown, the tab is visible and nothing is pressed.
  function runMotion() {
    if (motionFrame || frozen || document.hidden || reduceMotion.matches || !host.isConnected) return;
    if (!ready && !amount) return;
    motionFrame = requestAnimationFrame(step);
  }

  function stopMotion() {
    cancelAnimationFrame(motionFrame);
    motionFrame = 0;
    lastStep = 0;
  }

  // Called when the button is pressed: hold still exactly where it is.
  function freeze() {
    frozen = true;
    stopMotion();
  }

  function setReady(on, at) {
    ready = on;
    button.classList.toggle("ready", on);
    if (on && !sameEnds(at, motionEnds)) { // a new selection: full drift and the tooltip once
      motionEnds = at;
      frozen = false;
      visibleMs = 0;
      if (!amount) {
        driftMs = 0;
        for (const name of Object.keys(WAVES)) {
          phases[name] = WAVES[name].map(() => Math.random() * 2 * Math.PI);
        }
      }
      if (!mode) showTip("Tap to check the selected text", TIP_DELAY_MS, TIP_READY_MS);
    }
    if (!on) motionEnds = null;
    runMotion();
  }

  let checkedEnds = null; // the selection that was already sent; no "ready" look for it
  let timer = 0;

  // Only isCollapsed and rangeCount (through canCheck) are used here, never the text.
  function update() {
    const selection = document.getSelection();
    if (!canCheck(selection)) {
      checkedEnds = null;
      setReady(false);
      return;
    }
    if (mode) endMode(); // a new text selection ends paragraph mode
    const at = ends(selection);
    if (sameEnds(at, checkedEnds)) {
      setReady(false);
      return;
    }
    checkedEnds = null;
    setReady(true, at);
  }

  // selectionchange fires many times while a selection is dragged, so wait for a short pause.
  // Attached in showButton().
  function onSelectionChange() {
    clearTimeout(timer);
    timer = setTimeout(update, DEBOUNCE_MS);
  }

  // ---- Sending text --------------------------------------------------------------------
  function send(text) {
    try {
      chrome.runtime.sendMessage({ type: "check-selected-text", text }).catch(() => {});
    } catch (e) {
      // The extension was updated or turned off while this page stayed open.
    }
  }

  // The only place that reads the selected text, after a trusted tap on the button.
  function checkSelection(selection) {
    const text = selection.toString().trim().slice(0, MAX_CHARS);
    if (!text) return;
    clearTimeout(timer);
    checkedEnds = ends(selection);
    setReady(false);
    hideTip();
    send(text);
  }

  // What a tap (not a drag) on the button does.
  function tapButton() {
    const selection = document.getSelection();
    if (canCheck(selection)) {
      if (mode) endMode();
      checkSelection(selection);
    } else if (mode) {
      endMode();
    } else {
      startMode();
    }
  }

  // ---- Pressing and dragging the button --------------------------------------------------
  // A press becomes a drag once it moves more than DRAG_THRESHOLD; a drag is never a tap.
  // preventDefault() on the press keeps the page's selection, and on touch it also stops the
  // page from scrolling. isTrusted is false for events made by a script.
  let drag = null; // { id, startX, startY, fromX, fromY, before, moved } while a pointer is down
  let dragMoved = false; // the last press was a drag (or was cancelled): don't treat it as a tap

  button.addEventListener("pointerdown", (event) => {
    if (!event.isTrusted || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.preventDefault();
    freeze();
    dragMoved = false;
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, fromX: shown.x, fromY: shown.y, before: pos, moved: false };
    try {
      button.setPointerCapture(event.pointerId);
    } catch (e) {
      // Capture is only a help; the drag still works without it.
    }
    button.classList.add("pressed");
  }, { passive: false });

  button.addEventListener("pointermove", (event) => {
    if (!event.isTrusted || !drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) <= DRAG_THRESHOLD) return;
    event.preventDefault();
    if (!drag.moved) {
      drag.moved = true;
      dragMoved = true;
      button.classList.remove("pressed");
      button.classList.add("dragging");
      hideTip();
    }
    // Past an edge, the button stops at that edge and keeps following on the other axis.
    pos = clampToArea({ x: drag.fromX + dx, y: drag.fromY + dy });
    applyPosition();
  }, { passive: false });

  function endDrag(cancelled) {
    if (!drag) return;
    if (cancelled) {
      pos = drag.before; // back to where it was before the press
      dragMoved = true; // a cancelled press is never a tap
      applyPosition();
    }
    drag = null;
    button.classList.remove("pressed", "dragging");
  }

  button.addEventListener("pointerup", (event) => {
    if (event.isTrusted && drag && event.pointerId === drag.id) endDrag(false);
  });
  button.addEventListener("pointercancel", (event) => {
    if (event.isTrusted && drag && event.pointerId === drag.id) endDrag(true);
  });
  button.addEventListener("lostpointercapture", (event) => {
    if (event.isTrusted && drag && event.pointerId === drag.id) endDrag(false);
  });

  // passive: false is needed because Safari may ignore preventDefault() on touch events otherwise.
  for (const type of ["mousedown", "touchstart", "touchmove"]) {
    button.addEventListener(type, (event) => {
      if (event.isTrusted) event.preventDefault();
    }, { passive: false });
  }

  // Touch: cancelling touchstart also cancels the click, so the tap happens on touchend, if
  // it was not a drag and the finger is still on the button.
  button.addEventListener("touchend", (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    if (dragMoved) return;
    const touch = event.changedTouches[0];
    const box = button.getBoundingClientRect();
    if (touch && touch.clientX >= box.left && touch.clientX <= box.right
      && touch.clientY >= box.top && touch.clientY <= box.bottom) tapButton();
  }, { passive: false });

  // Mouse, keyboard (Enter and Space) and VoiceOver. A keyboard click has detail 0 and is
  // never a drag.
  button.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const wasDrag = dragMoved && event.detail !== 0;
    dragMoved = false;
    if (!wasDrag) tapButton();
  });

  // ---- Paragraph mode ------------------------------------------------------------------
  let mode = false;

  // The card that background.js draws has this id; taps on it, and on our button, are ours.
  function isOurs(element) {
    return element === host || Boolean(element && element.id === "factpilot-host");
  }

  // Inside a text box, a form control, an editable region or one of our own elements.
  function isBlocked(element) {
    return isOurs(element) || element.isContentEditable
      || Boolean(element.closest("input, textarea, select, [contenteditable]"));
  }

  // Characters in an element's own text (not its children's), with runs of spaces counted once.
  function ownTextLength(element) {
    let length = 0;
    for (const node of element.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) length += node.data.replace(/\s+/g, " ").trim().length;
    }
    return length;
  }

  // The block an element belongs to: the nearest paragraph tag, or else the first of the
  // element and up to WALK_UP parents with at least MIN_TEXT characters of its own text.
  // It only counts as a paragraph if isParagraph() agrees too.
  function paragraphFor(start) {
    if (!start || start.nodeType !== Node.ELEMENT_NODE || isBlocked(start)) return null;
    const tagged = start.closest(PARAGRAPH_TAGS);
    if (tagged) return tagged;
    let element = start;
    for (let level = 0; level <= WALK_UP && element; level++) {
      if (element === document.body || element === document.documentElement) return null;
      if (ownTextLength(element) >= MIN_TEXT) return element;
      element = element.parentElement;
    }
    return null;
  }

  function paragraphAt(x, y) {
    return paragraphFor(document.elementFromPoint(x, y));
  }

  // The one length rule for tints and taps: at least MIN_TEXT and at most MAX_PARAGRAPH_CHARS
  // characters, runs of spaces counted once. It reads textContent (only its length is used),
  // never innerText, so it is safe before a tap.
  function textLength(element) {
    return element.textContent.replace(/\s+/g, " ").trim().length;
  }

  function hasParagraphLength(length) {
    return length >= MIN_TEXT && length <= MAX_PARAGRAPH_CHARS;
  }

  // Characters of a block's text that are not inside a nested block, counted only up to
  // MIN_TEXT: enough to know whether the block has text of its own. Nested blocks are
  // skipped whole, so a wrapper around a big table costs a few steps, not a full read.
  function looseTextLength(block) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) =>
      node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT
        : node.matches(NESTED_BLOCKS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP);
    let length = 0;
    while (length < MIN_TEXT && walker.nextNode()) {
      length += walker.currentNode.data.replace(/\s+/g, " ").trim().length;
    }
    return length;
  }

  // A layout wrapper holds other blocks but has almost no text of its own, like the table
  // cell around a list of stories. It is not a paragraph; the blocks inside it are.
  function isLayoutWrapper(block) {
    return Boolean(block.querySelector(NESTED_BLOCKS)) && looseTextLength(block) < MIN_TEXT;
  }

  // The one rule for tints, presses, taps and clicks.
  function isParagraph(block) {
    return hasParagraphLength(textLength(block)) && !isLayoutWrapper(block);
  }

  // The paragraph an element belongs to, or null when there is none or isParagraph() says no.
  function checkedParagraphFor(start) {
    const block = paragraphFor(start);
    return block && isParagraph(block) ? block : null;
  }

  function checkedParagraphAt(x, y) {
    return checkedParagraphFor(document.elementFromPoint(x, y));
  }

  // The visible area in the coordinates of getBoundingClientRect() and elementFromPoint(),
  // and the shift to position: fixed coordinates (not 0 only while an iPhone page is zoomed).
  function clientArea() {
    const v = window.visualViewport;
    const left = v ? v.pageLeft - window.scrollX : 0;
    const top = v ? v.pageTop - window.scrollY : 0;
    return {
      left,
      top,
      width: v ? v.width : window.innerWidth,
      height: v ? v.height : window.innerHeight,
      fixedX: v ? v.offsetLeft - left : 0,
      fixedY: v ? v.offsetTop - top : 0
    };
  }

  // The paragraphs to tint: found by sampling points over the visible area with the same rule
  // a tap uses, so the work depends on the screen size, not on the length of the page. The
  // check reads only the length of the text, never sends it. checked keeps each block's
  // answer for this pass only (the page may change before the next one), so a big block
  // that covers many sample points is checked once, whether it is a paragraph or not.
  function visibleParagraphs() {
    const area = clientArea();
    const checked = new Map(); // block -> isParagraph(block)
    const found = [];
    for (let y = area.top + GRID_STEP / 2; y < area.top + area.height; y += GRID_STEP) {
      for (let column = 0; column < GRID_X; column++) {
        const block = paragraphAt(area.left + area.width * (column + 0.5) / GRID_X, y);
        if (!block || checked.has(block)) continue;
        const ok = isParagraph(block);
        checked.set(block, ok);
        if (ok) {
          found.push(block);
          if (found.length >= MAX_OVERLAYS) return found;
        }
      }
    }
    return found;
  }

  let candidates = [];
  let pressedParagraph = null;
  let tappedParagraph = null;
  let listAt = 0; // when the list was last rebuilt
  let tintFrame = 0;
  let listTimer = 0;

  // Draw the tints over the paragraphs. Only rectangles are read here.
  function drawTints() {
    tintFrame = 0;
    if (!mode) return;
    const area = clientArea();
    // The tapped and pressed paragraphs first, then the others, MAX_OVERLAYS in all.
    const shown = [tappedParagraph, pressedParagraph].filter(p => p && p.isConnected);
    for (const paragraph of candidates) {
      if (shown.length >= MAX_OVERLAYS) break;
      if (!shown.includes(paragraph)) shown.push(paragraph);
    }
    while (tints.children.length < shown.length) {
      const tint = document.createElement("div");
      tint.className = "tint";
      tints.appendChild(tint);
    }
    while (tints.children.length > shown.length) tints.lastChild.remove();
    shown.forEach((paragraph, i) => {
      const tint = tints.children[i];
      const box = paragraph.getBoundingClientRect();
      tint.className = "tint" + (paragraph === tappedParagraph ? " tapped"
        : paragraph === pressedParagraph ? " pressed" : "");
      tint.style.left = (box.left + area.fixedX) + "px";
      tint.style.top = (box.top + area.fixedY) + "px";
      tint.style.width = box.width + "px";
      tint.style.height = box.height + "px";
    });
  }

  // Positions follow every frame; the list itself is rebuilt at most every LIST_EVERY_MS.
  function scheduleTints() {
    if (!mode) return;
    if (!tintFrame) tintFrame = requestAnimationFrame(drawTints);
    const wait = LIST_EVERY_MS - (performance.now() - listAt);
    if (wait <= 0) {
      rebuildList();
    } else if (!listTimer) {
      listTimer = setTimeout(rebuildList, wait);
    }
  }

  function rebuildList() {
    clearTimeout(listTimer);
    listTimer = 0;
    if (!mode) return;
    listAt = performance.now();
    candidates = visibleParagraphs();
    if (!tintFrame) tintFrame = requestAnimationFrame(drawTints);
  }

  // The tapped paragraph stays highlighted while its card is open. background.js draws the
  // card in an element with the id "factpilot-host", so watch for it to come and go.
  let cardSeen = false;
  let cardTimer = 0;
  const cardWatch = new MutationObserver(() => {
    if (document.getElementById("factpilot-host")) {
      cardSeen = true;
    } else if (cardSeen) {
      clearTapped();
    }
  });

  function setTapped(paragraph) {
    tappedParagraph = paragraph;
    cardSeen = false; // set once a card for this check has been drawn
    cardWatch.disconnect();
    cardWatch.observe(document.documentElement, { childList: true });
    clearTimeout(cardTimer);
    cardTimer = setTimeout(() => { if (!cardSeen) clearTapped(); }, 3000); // no card came
  }

  function clearTapped() {
    tappedParagraph = null;
    cardWatch.disconnect();
    clearTimeout(cardTimer);
    scheduleTints();
  }

  // ---- Taps on the page while paragraph mode is on ---------------------------------------
  let press = null; // { id, x, y, moved, fired, at } for the current press on the page

  function swallow(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function onPageDown(event) {
    if (!event.isTrusted || !event.isPrimary || isOurs(event.target)
      || (event.pointerType === "mouse" && event.button !== 0)) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, fired: false, at: 0 };
    pressedParagraph = checkedParagraphAt(press.x, press.y);
    scheduleTints();
  }

  function onPageMove(event) {
    if (!event.isTrusted || !press || event.pointerId !== press.id || press.moved) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP) {
      press.moved = true;
      pressedParagraph = null;
      scheduleTints();
    }
  }

  function onPageCancel(event) {
    if (!event.isTrusted) return;
    press = null;
    pressedParagraph = null;
    scheduleTints();
  }

  // pointerup, mouseup and touchend of one tap: the first one starts the check, and all of
  // them are kept from the page. The paragraph is the one where the press started.
  function onPageRelease(event) {
    if (!event.isTrusted || !press || press.moved || isOurs(event.target)) return;
    const paragraph = checkedParagraphAt(press.x, press.y);
    pressedParagraph = null;
    if (!paragraph) {
      scheduleTints();
      return;
    }
    swallow(event);
    if (press.fired) return;
    press.fired = true;
    press.at = performance.now();
    // The only place that reads a paragraph's text, after a trusted tap.
    const text = paragraph.innerText.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
    if (!text) return;
    setTapped(paragraph);
    scheduleTints();
    send(text);
  }

  // The click that follows a tap (and any click on a paragraph) must not reach the page, so a
  // link inside the paragraph doesn't open while the mode is on.
  function onPageClick(event) {
    if (!event.isTrusted || isOurs(event.target)) return;
    const justTapped = press && press.fired && performance.now() - press.at < 1000;
    if (justTapped || checkedParagraphFor(event.target)) swallow(event);
  }

  function onPageKey(event) {
    if (event.isTrusted && event.key === "Escape") endMode();
  }

  // [target, type, listener, options] for everything that runs only while the mode is on.
  const modeListeners = [
    [document, "pointerdown", onPageDown, true],
    [document, "pointermove", onPageMove, true],
    [document, "pointercancel", onPageCancel, true],
    [document, "pointerup", onPageRelease, true],
    [document, "mouseup", onPageRelease, true],
    [document, "touchend", onPageRelease, { capture: true, passive: false }],
    [document, "click", onPageClick, true],
    [document, "keydown", onPageKey, true],
    [window, "scroll", scheduleTints, { capture: true, passive: true }],
    [window, "resize", scheduleTints, false]
  ];

  function startMode() {
    if (mode) return;
    mode = true;
    button.classList.add("active");
    button.setAttribute("aria-label", "Exit fact check");
    for (const [target, type, listener, options] of modeListeners) target.addEventListener(type, listener, options);
    if (window.visualViewport) window.visualViewport.addEventListener("scroll", scheduleTints);
    applyPosition();
    showTip("Tap any paragraph", TIP_DELAY_MS, TIP_MODE_MS);
    rebuildList();
  }

  function endMode() {
    if (!mode) return;
    mode = false;
    button.classList.remove("active");
    button.setAttribute("aria-label", "Fact check");
    for (const [target, type, listener, options] of modeListeners) target.removeEventListener(type, listener, options);
    if (window.visualViewport) window.visualViewport.removeEventListener("scroll", scheduleTints);
    cancelAnimationFrame(tintFrame);
    tintFrame = 0;
    clearTimeout(listTimer);
    listTimer = 0;
    press = null;
    candidates = [];
    pressedParagraph = null;
    tappedParagraph = null;
    cardWatch.disconnect();
    clearTimeout(cardTimer);
    tints.replaceChildren();
    hideTip();
    applyPosition();
  }

  // ---- Page hidden, full screen ----------------------------------------------------------
  function fullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function onFullscreen() {
    if (fullscreen()) {
      endMode();
      hideTip();
      stopMotion();
      host.remove();
    } else {
      scheduleReclamp();
      runMotion();
    }
  }
  function onVisibility() {
    if (document.hidden) {
      endMode();
      stopMotion();
    } else {
      runMotion();
    }
  }
  // onFullscreen, onVisibility and pagehide (which ends paragraph mode) are attached in
  // showButton().

  // ---- Start, and the button setting ------------------------------------------------------
  // The popup saves "Show the FactPilot button" in chrome.storage.local, on this device only.
  // While the button is off, the host element is not on the page and none of the listeners
  // below are attached (the button's own listeners can't fire without the button).
  const SETTINGS_KEY = "buttonSettings"; // keep in step with popup.js

  // [target, type, listener, options] for everything that runs only while the button is on.
  // (Paragraph mode adds its own on top, in startMode().)
  const pageListeners = [
    [window, "resize", scheduleReclamp, false],
    [document, "selectionchange", onSelectionChange, false],
    [document, "fullscreenchange", onFullscreen, false],
    [document, "webkitfullscreenchange", onFullscreen, false],
    [document, "visibilitychange", onVisibility, false],
    [window, "pagehide", endMode, false]
  ];
  if (window.visualViewport) {
    pageListeners.push(
      [window.visualViewport, "resize", scheduleReclamp, false],
      [window.visualViewport, "scroll", scheduleReclamp, false]
    );
  }

  let buttonOn = false;

  // Put the button on the page, like on a freshly loaded page (at the default spot).
  function showButton() {
    if (buttonOn) return;
    buttonOn = true;
    pos = null;
    for (const [target, type, listener, options] of pageListeners) target.addEventListener(type, listener, options);
    if (!fullscreen()) document.documentElement.appendChild(host);
    readInsets();
    applyPosition();
  }

  // Take the button off the page: end paragraph mode (which clears its tints), hide the
  // tooltip, stop every timer and animation, and forget the selection state.
  function hideButton() {
    if (!buttonOn) return;
    buttonOn = false;
    for (const [target, type, listener, options] of pageListeners) target.removeEventListener(type, listener, options);
    endMode();
    hideTip();
    clearTimeout(timer);
    cancelAnimationFrame(reclampFrame);
    reclampFrame = 0;
    stopMotion();
    drag = null;
    dragMoved = false;
    ready = false;
    amount = 0;
    frozen = false;
    motionEnds = null;
    checkedEnds = null;
    button.classList.remove("ready", "pressed", "dragging");
    drift.style.transform = "";
    host.remove();
  }

  // Site names are kept lowercased, without a leading "www." (or a trailing dot). Keep in step
  // with normalizeSite in popup.js.
  function normalizeSite(name) {
    return String(name).trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  }

  // A page matches a saved site when its name is the same, or ends with "." plus the saved
  // name (so "example.com" also covers "news.example.com"). No public-suffix list.
  function onMySites(sites) {
    if (!Array.isArray(sites)) return false;
    const here = normalizeSite(location.hostname);
    return sites.some(site => {
      if (typeof site !== "string") return false;
      const saved = normalizeSite(site);
      return Boolean(saved) && (here === saved || here.endsWith("." + saved));
    });
  }

  // Anything missing or unexpected counts as the default ("On every site"), so the button
  // stays visible. "never" hides it; "sites" shows it only on the saved sites.
  function wantsButton(settings) {
    if (!settings || typeof settings !== "object") return true;
    if (settings.buttonMode === "never") return false;
    if (settings.buttonMode === "sites") return onMySites(settings.sites);
    return true;
  }

  function applySettings(settings) {
    if (wantsButton(settings)) {
      showButton();
    } else {
      hideButton();
    }
  }

  // Changes made in the popup apply right away, without reloading the page.
  let changedEarly = false; // a change came in before the first read finished; it is newer
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !(SETTINGS_KEY in changes)) return;
      changedEarly = true;
      applySettings(changes[SETTINGS_KEY].newValue);
    });
  } catch (e) {
    // No storage events: the setting read at start still applies.
  }

  (async () => {
    let settings;
    try {
      settings = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY];
    } catch (e) {
      settings = undefined; // the read failed: use the default
    }
    if (!changedEarly) applySettings(settings);
  })();

  // The popup asks for this page's name to offer "Add this site". Only the hostname is
  // answered (no path or query), and only to this extension. This runs even while the button
  // is off, so a site can be added from a page where the button isn't shown yet.
  try {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message || message.type !== "get-hostname" || sender.id !== chrome.runtime.id) return;
      sendResponse({ hostname: location.hostname });
    });
  } catch (e) {
    // No messaging: the popup then treats this page as one where the button can't run.
  }
})();
