// Content script: Safari loads this file into every https page (see "content_scripts" in
// manifest.json). It shows a round "Fact Check" button while text is selected, and when the
// button is tapped it sends the selected text to background.js, which does the check and
// draws the card. This file can't see config.js, and it never talks to the Worker itself.
(() => {
  const MAX_CHARS = 2000; // keep in step with MAX_CHARS in popup.js
  const DEBOUNCE_MS = 150;

  // Positioning, in CSS pixels.
  const SIZE = 48; // keep in step with the button's width and height below
  const GAP = 8; // between the button and the selected text (desktop)
  const MARGIN = 8; // between the button and the edges of the viewport
  const TOUCH_GAP = 66; // between the button and the selected text (touch), to clear the handles and Safari's menu
  const TOUCH_CLEARANCE = 90; // at least this far from the top and bottom (touch)

  // Motion: tune the radius, speed and calm-down time here. The drift is lopsided on purpose:
  // Safari's menu is only about 6px from the button, so DRIFT_TOWARD must stay below that.
  // The furthest the button can get from its spot is sqrt(DRIFT_X^2 + DRIFT_AWAY^2), under 14px.
  const DRIFT_X = 8; // px to the left and right (keep it at or below MARGIN)
  const DRIFT_TOWARD = 3; // px toward the selected text
  const DRIFT_AWAY = 11; // px away from the selected text
  const DRIFT_TURN = 6; // degrees of rotation to each side
  const DRIFT_SPEED = 1; // 2 is twice as fast, 0.5 is half as fast
  const CALM_AFTER_MS = 8000; // after this long visible, calm down...
  const CALM_AMOUNT = 1 / 3; // ...to this part of the full drift
  const AMOUNT_EASE_MS = 700; // how gently the drift grows and calms down
  const ENTER_MS = 200; // the entrance: rise, fade and scale
  const ENTER_RISE = 14; // px below its spot where the entrance starts

  // ---- The button ----------------------------------------------------------------------
  // A closed Shadow DOM, like the result card: the page's CSS and scripts can't reach inside.
  // "!important" on :host also stops the page from styling the host element itself (for
  // example making it invisible so that someone taps it by accident).
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "closed" });

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial !important; }
    /* place() moves the button. The circle inside it (.face) is moved only by its transform (see
       "The motion" below), so the position and the motion never fight each other. */
    button {
      position: fixed;
      z-index: 2147483647;
      box-sizing: border-box;
      width: 48px;
      height: 48px;
      margin: 0;
      padding: 0;
      border: none;
      border-radius: 50%;
      background: transparent;
      cursor: pointer;
      -webkit-appearance: none;
      -webkit-tap-highlight-color: transparent;
      -webkit-touch-callout: none;
      -webkit-user-select: none;
      user-select: none;
      touch-action: none;
    }
    .face {
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      width: 48px;
      height: 48px;
      border: 2px solid #ffffff;
      border-radius: 50%;
      background: #094b82;
      color: #ffffff;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      will-change: transform;
    }
    /* For people who ask their system to reduce motion: no movement, only a plain fade. */
    @keyframes factpilot-fade { from { opacity: 0; } }
    @media (prefers-reduced-motion: reduce) {
      .face { animation: factpilot-fade 150ms ease-out backwards; }
    }
    button:hover .face { filter: brightness(1.15); }
    button:focus-visible { outline: none; }
    button:focus-visible .face { outline: 3px solid #0969da; outline-offset: 2px; }
    svg { width: 26px; height: 26px; pointer-events: none; }
  `;
  shadow.appendChild(style);

  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", "Fact check selected text");

  // The FactPilot icon (a magnifying glass with a check mark), drawn as one SVG path.
  const SVG = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(SVG, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", "M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M15.2 15.2L21 21M7 10l2.2 2.2L13 8");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "2.2");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  icon.appendChild(path);
  const face = document.createElement("span");
  face.className = "face";
  face.appendChild(icon);
  button.appendChild(face);
  shadow.appendChild(button);

  let active = false; // true while the button belongs to a selection (even one scrolled out of view)

  function show() {
    active = true;
    noteSelection(ends(document.getSelection()));
    place();
  }

  function hide() {
    active = false;
    motionEnds = null;
    stopMotion();
    host.remove();
  }

  // ---- When to show it -----------------------------------------------------------------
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

  // ---- Where to show it ----------------------------------------------------------------
  const canHover = window.matchMedia("(hover: hover)"); // true with a mouse, false on an iPhone

  // Keep value between min and max (or halfway, if the viewport is too small for both).
  function clamp(value, min, max) {
    return max < min ? (min + max) / 2 : Math.min(Math.max(value, min), max);
  }

  // The visible part of the page, in the coordinates of getBoundingClientRect().
  // visualViewport also accounts for pinch zoom and the iPhone keyboard. While an iPhone page
  // is zoomed, getBoundingClientRect() counts from the visible part but position: fixed counts
  // from the unzoomed viewport, so fixedX and fixedY convert from the first to the second
  // (both are 0 when not zoomed).
  function visibleArea() {
    const v = window.visualViewport;
    const left = v ? v.pageLeft - window.scrollX : 0;
    const top = v ? v.pageTop - window.scrollY : 0;
    return {
      left,
      top,
      right: left + (v ? v.width : window.innerWidth),
      bottom: top + (v ? v.height : window.innerHeight),
      fixedX: v ? v.offsetLeft - left : 0,
      fixedY: v ? v.offsetTop - top : 0
    };
  }

  // Put the button next to the selection. This uses only rectangles, never the text itself.
  function place() {
    if (!active) return;
    const selection = document.getSelection();
    if (!canCheck(selection)) return; // update() hides the button after the debounce

    const range = selection.getRangeAt(0);
    const box = range.getBoundingClientRect();
    const area = visibleArea();
    if ((!box.width && !box.height) || box.bottom <= area.top || box.top >= area.bottom
      || box.right <= area.left || box.left >= area.right) {
      stopMotion();
      host.remove(); // out of view: active stays true, so scrolling back shows it again
      return;
    }

    // The end of the selection. The last rectangle can be an empty one (for example a line
    // break), so skip those.
    const rects = Array.from(range.getClientRects()).filter(r => r.width && r.height);
    const end = rects[rects.length - 1] || box;

    let top;
    if (canHover.matches) {
      // Just above the end of the selection, or below it if there is no room above.
      top = end.top - GAP - SIZE;
      away = -1;
      if (top < area.top + MARGIN) {
        top = end.bottom + GAP;
        away = 1;
      }
      top = clamp(top, area.top + MARGIN, area.bottom - MARGIN - SIZE);
      const left = clamp(end.right - SIZE, area.left + MARGIN, area.right - MARGIN - SIZE);
      button.style.left = (left + area.fixedX) + "px";
    } else {
      // Below the selection, or above it if only that fits. If neither fits (a very tall
      // selection), as low as allowed.
      const min = area.top + TOUCH_CLEARANCE;
      const max = area.bottom - TOUCH_CLEARANCE - SIZE;
      const above = box.top - TOUCH_GAP - SIZE;
      top = box.bottom + TOUCH_GAP;
      if (top <= max) {
        away = 1;
      } else if (above >= min) {
        top = above;
        away = -1;
      }
      top = clamp(top, min, max);
      // Centered on the end of the selection, but inside the viewport. This is the CSS clamp()
      // because only CSS can read the safe areas (rounded corners, camera) with env().
      button.style.left = "clamp("
        + (area.left + MARGIN + area.fixedX) + "px + env(safe-area-inset-left, 0px), "
        + (end.right - SIZE / 2 + area.fixedX) + "px, "
        + (area.right - MARGIN - SIZE + area.fixedX) + "px - env(safe-area-inset-right, 0px))";
    }
    button.style.top = (top + area.fixedY) + "px";
    if (!host.isConnected) {
      appear();
      document.documentElement.appendChild(host);
    }
  }

  // Move the button at most once per screen frame, however many events arrive.
  let frame = 0;
  function schedulePlace() {
    if (!active || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      place();
    });
  }

  // capture: true also catches scrolling inside parts of the page.
  window.addEventListener("scroll", schedulePlace, { capture: true, passive: true });
  window.addEventListener("resize", schedulePlace);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", schedulePlace);
    window.visualViewport.addEventListener("scroll", schedulePlace);
  }

  // ---- The motion ----------------------------------------------------------------------
  // The circle rises in, then drifts like a balloon in light air. Each direction is a sum of
  // slow sine waves with different periods, so the path is smooth but doesn't visibly repeat.
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // [period in seconds, weight]. The weights add up to 1, so a sum always stays in -1..1.
  const WAVES = {
    x: [[4.3, 0.55], [6.7, 0.3], [2.9, 0.15]],
    y: [[3.7, 0.55], [5.9, 0.3], [2.6, 0.15]],
    turn: [[4.9, 0.65], [7.3, 0.35]]
  };
  let phases = {}; // where each wave starts; chosen again each time the button appears

  let away = 1; // 1 if the selected text is above the button, -1 if below (set by place())
  let motionFrame = 0; // the waiting requestAnimationFrame, or 0 when the loop is stopped
  let lastStep = 0; // time of the previous step, or 0 after a stop
  let enterMs = 0; // time since the button appeared
  let driftMs = 0; // time spent drifting
  let visibleMs = 0; // time visible for this selection, for calming down
  let amount = 0; // how much of the drift is used now: 0 is none, 1 is full
  let frozen = false; // true after a press, until a new selection
  let motionEnds = null; // the selection this motion belongs to

  function wave(name, seconds) {
    return WAVES[name].reduce((sum, [period, weight], i) =>
      sum + weight * Math.sin(2 * Math.PI * seconds / period + phases[name][i]), 0);
  }

  function step(now) {
    motionFrame = 0;
    if (reduceMotion.matches) { // turned on while the button was drifting
      face.style.transform = "none";
      face.style.opacity = "1";
      return;
    }
    // At most 50 ms per step, so a slow moment can't make the circle jump.
    const dt = lastStep ? Math.min(now - lastStep, 50) : 0;
    lastStep = now;
    enterMs += dt;
    visibleMs += dt;
    if (enterMs > ENTER_MS) {
      driftMs += dt;
      const target = visibleMs > CALM_AFTER_MS ? CALM_AMOUNT : 1;
      amount += (target - amount) * (1 - Math.exp(-dt / AMOUNT_EASE_MS));
    }

    const seconds = driftMs / 1000 * DRIFT_SPEED;
    const entered = 1 - Math.pow(1 - Math.min(enterMs / ENTER_MS, 1), 3); // 0 to 1, slowing down
    const x = amount * DRIFT_X * wave("x", seconds);
    const y = amount * away * ((DRIFT_AWAY - DRIFT_TOWARD) / 2
      + (DRIFT_AWAY + DRIFT_TOWARD) / 2 * wave("y", seconds))
      + ENTER_RISE * (1 - entered);
    const turn = amount * DRIFT_TURN * wave("turn", seconds);
    const scale = 0.8 + 0.2 * entered;
    face.style.transform = "translate(" + x.toFixed(2) + "px, " + y.toFixed(2) + "px) rotate("
      + turn.toFixed(2) + "deg) scale(" + scale.toFixed(3) + ")";
    // The fade starts a little late: above the text, the start of the rise could touch the menu.
    face.style.opacity = Math.max(0, (entered - 0.4) / 0.6).toFixed(3);
    runMotion();
  }

  // The loop runs only while the button is on the page, the tab is visible and nothing is pressed.
  function runMotion() {
    if (motionFrame || frozen || !active || document.hidden || reduceMotion.matches) return;
    motionFrame = requestAnimationFrame(step);
  }

  function stopMotion() {
    cancelAnimationFrame(motionFrame);
    motionFrame = 0;
    lastStep = 0;
  }

  // Called by place() just before the button is added to the page.
  function appear() {
    if (reduceMotion.matches) {
      face.style.transform = "none";
      face.style.opacity = "";
      return;
    }
    if (frozen) return; // scrolled out and back after a press: stay as it was
    for (const name of Object.keys(WAVES)) {
      phases[name] = WAVES[name].map(() => Math.random() * 2 * Math.PI);
    }
    enterMs = 0;
    driftMs = 0;
    amount = 0;
    face.style.opacity = "0";
    runMotion();
  }

  // Called for every selection the button is shown for. Only a new one restarts the full motion.
  function noteSelection(at) {
    if (motionEnds && at.every((value, i) => value === motionEnds[i])) return;
    motionEnds = at;
    frozen = false;
    visibleMs = 0;
    if (host.isConnected) runMotion();
  }

  // Called when the button is pressed: hold still exactly where it is.
  function freeze() {
    frozen = true;
    stopMotion();
    face.style.opacity = "1";
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopMotion();
    else if (host.isConnected) runMotion();
  });

  let checkedEnds = null; // the selection that was already sent; the button stays away for it
  let timer = 0;

  function update() {
    const selection = document.getSelection();
    if (!canCheck(selection)) {
      checkedEnds = null;
      hide();
      return;
    }
    if (checkedEnds && ends(selection).every((value, i) => value === checkedEnds[i])) return;
    checkedEnds = null;
    show();
  }

  // selectionchange fires many times while a selection is dragged, so wait for a short pause.
  document.addEventListener("selectionchange", () => {
    schedulePlace();
    clearTimeout(timer);
    timer = setTimeout(update, DEBOUNCE_MS);
  });

  // ---- The tap -------------------------------------------------------------------------
  // The only place that reads the selected text.
  function startCheck() {
    if (!host.isConnected) return; // already started by an earlier event of the same tap
    clearTimeout(timer);
    const selection = document.getSelection();
    if (!canCheck(selection)) {
      hide();
      return;
    }
    const text = selection.toString().trim().slice(0, MAX_CHARS);
    if (!text) return;
    checkedEnds = ends(selection);
    hide();
    try {
      chrome.runtime.sendMessage({ type: "check-selected-text", text }).catch(() => {});
    } catch (e) {
      // The extension was updated or turned off while this page stayed open.
    }
  }

  // Pressing on a page normally clears the selection. preventDefault() cancels that, so the
  // text is still selected when the tap ends. isTrusted is false for events made by a script.
  // passive: false is needed because Safari may ignore preventDefault() on touch events otherwise.
  for (const type of ["pointerdown", "mousedown", "touchstart"]) {
    button.addEventListener(type, (event) => {
      if (!event.isTrusted) return;
      event.preventDefault();
      freeze();
    }, { passive: false });
  }

  // Touch: cancelling touchstart also cancels the click, so the check starts on touchend,
  // but only if the finger is still on the button (sliding off cancels the tap).
  button.addEventListener("touchend", (event) => {
    if (!event.isTrusted) return;
    event.preventDefault();
    const touch = event.changedTouches[0];
    // The drifting circle can stick out of the button, so either one counts.
    const inside = [button, face].some(element => {
      const box = element.getBoundingClientRect();
      return touch.clientX >= box.left && touch.clientX <= box.right
        && touch.clientY >= box.top && touch.clientY <= box.bottom;
    });
    if (inside) startCheck();
  }, { passive: false });

  // Mouse, keyboard and VoiceOver.
  button.addEventListener("click", (event) => {
    if (event.isTrusted) startCheck();
  });
})();
