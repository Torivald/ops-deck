'use strict';
// Fixes for xterm.js 5.5.0 viewport scroll desync and Shift+Enter multiline input in AI terminals.
//
// Why this exists:
// 1) Hidden terminals (display: none while another tab/mode/dock is active) have offsetHeight === 0.
//    When background output arrives, xterm's Viewport._innerRefresh computes scrollArea height with
//    offsetHeight = 0, shrinking it by an entire viewport height (rows * rowHeight) and leaving
//    _ignoreNextScrollEvent armed. Switching back with unchanged cols/rows makes fitAddon.fit() a no-op,
//    so wheeling to the bottom hits maxScrollTop a full screen above baseY (hiding the chat input)
//    until keyboard input triggers scrollOnUserInput -> scrollToBottom().
// 2) On fractional DPR / zoom (e.g. 125% / 150%), ydisp * _currentRowHeight is float64 while Chromium
//    stores scrollTop as float32 or clamps it to maxScrollTop. xterm's `if (scrollTop !== target)`
//    arms _ignoreNextScrollEvent = true even when scrollTop does not actually change (no scroll event
//    fires), swallowing the next user wheel/scrollbar scroll.
// 3) xterm.js 5.5.0 sends plain CR (\r) for both Enter and Shift+Enter. Sending LF (\n) on Shift+Enter
//    inserts a newline without submitting in both Claude Code and Antigravity CLI (agy).

function isVisibleViewport(el) {
  return !!(el && el.offsetParent && el.offsetHeight > 0);
}

function patchViewport(term) {
  const vp = term && term._core && term._core.viewport;
  if (!vp || vp.__opsScrollPatched || typeof vp._innerRefresh !== 'function') return false;
  vp.__opsScrollPatched = true;
  const origInnerRefresh = vp._innerRefresh.bind(vp);
  vp._innerRefresh = function () {
    const el = vp._viewportElement;
    if (!isVisibleViewport(el)) {
      vp._refreshAnimationFrame = null;
      vp._opsNeedsSync = true;
      return;
    }
    const before = el.scrollTop;
    const hadIgnore = !!vp._ignoreNextScrollEvent;
    origInnerRefresh();
    if (!hadIgnore && vp._ignoreNextScrollEvent && el.scrollTop === before) {
      vp._ignoreNextScrollEvent = false;
    }
    vp._opsNeedsSync = false;
  };
  return true;
}

function syncViewport(term) {
  const vp = term && term._core && term._core.viewport;
  const el = vp && vp._viewportElement;
  if (!vp || !isVisibleViewport(el)) return false;
  // Force full recalculation even if buffer.lines.length did not change while hidden
  // (Chromium resets scrollTop on display: none, while xterm caches _lastScrollTop).
  vp._lastRecordedViewportHeight = 0;
  vp._lastScrollTop = -1;
  vp._ignoreNextScrollEvent = false;
  if (typeof vp.syncScrollArea === 'function') vp.syncScrollArea(true);
  else if (typeof vp._innerRefresh === 'function') vp._innerRefresh();
  return true;
}

function attachWheelBottomGuard(term, host) {
  if (!term || !host || typeof host.addEventListener !== 'function') return () => {};
  let rafId = 0;
  const check = () => {
    rafId = 0;
    const core = term._core;
    const vp = core && core.viewport;
    const el = vp && vp._viewportElement;
    if (!isVisibleViewport(el)) return;
    if (core.coreMouseService && core.coreMouseService.areMouseEventsActive) return;
    const b = term.buffer && term.buffer.active;
    if (!b || b.type !== 'normal' || b.baseY <= 0 || b.viewportY >= b.baseY) return;
    const prevMax = el.scrollHeight - el.clientHeight;
    if (prevMax > 0 && prevMax - el.scrollTop <= 1.5) {
      const rowH = vp._currentRowHeight || 0;
      const expectedMax = rowH > 0 ? Math.round(b.baseY * rowH) : prevMax;
      if (rowH > 0 && expectedMax - prevMax > rowH * 0.5) syncViewport(term);
      if (typeof term.scrollToBottom === 'function') term.scrollToBottom();
    }
  };
  const onWheel = (e) => {
    if (!e || !(e.deltaY > 0)) return;
    const core = term._core;
    const vp = core && core.viewport;
    const el = vp && vp._viewportElement;
    if (!isVisibleViewport(el)) return;
    if (core.coreMouseService && core.coreMouseService.areMouseEventsActive) return;
    const b = term.buffer && term.buffer.active;
    if (!b || b.type !== 'normal' || b.baseY <= 0) return;
    if (vp._opsNeedsSync) syncViewport(term);
    if (typeof requestAnimationFrame === 'function') {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(check);
    } else {
      check();
    }
  };
  host.addEventListener('wheel', onWheel, { passive: true, capture: true });
  return () => {
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
    host.removeEventListener('wheel', onWheel, { capture: true });
  };
}

function isShiftEnter(ev) {
  if (!ev || ev.isComposing) return false;
  const isEnter = ev.key === 'Enter' || ev.code === 'Enter' || ev.code === 'NumpadEnter' || ev.keyCode === 13;
  return !!(isEnter && ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey);
}

function shouldSendNewlineOnShiftEnter(tabKind, term) {
  if (tabKind === 'claude') return true;
  return !!(term && term.modes && term.modes.bracketedPasteMode);
}

// Single-owner paste guard for an xterm host:
// - Intercepts every native `paste` in capture phase so xterm's own `handlePasteEvent`
//   (which omits `preventDefault()`, leaving pasted text in `.xterm-helper-textarea`) never double-fires.
// - Lets programmatic callers (Ctrl+V, Ctrl+Shift+V, right-click, Linux middle-click) suppress any
//   native `paste` / `beforeinput` / `input` fired for the same gesture using monotonic wall time (`now()`).
function createPasteGuard(host, term, { onFiles, now = Date.now } = {}) {
  let suppressUntil = 0;
  const clearTextarea = () => {
    try { if (term && term.textarea) term.textarea.value = ''; } catch (e) { /* ignore */ }
  };
  const suppress = (ms = 500) => {
    const until = now() + ms;
    if (until > suppressUntil) suppressUntil = until;
  };
  const isSuppressed = () => now() < suppressUntil;
  const reset = () => { suppressUntil = 0; };

  host.addEventListener('paste', (e) => {
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) {
      e.preventDefault();
      e.stopImmediatePropagation();
      clearTextarea();
      if (!isSuppressed() && typeof onFiles === 'function') onFiles([...files]);
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    clearTextarea();
    if (isSuppressed()) return;
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    if (text && term && typeof term.paste === 'function') term.paste(text);
  }, true);

  for (const type of ['beforeinput', 'input']) {
    host.addEventListener(type, (e) => {
      if (!isSuppressed()) return;
      if (e.inputType && e.inputType !== 'insertFromPaste' && e.inputType !== 'insertText') return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      clearTextarea();
    }, true);
  }

  return { suppress, isSuppressed, reset };
}

// Linux middle-click PRIMARY selection paste.
// When `readPrimary` is provided (Electron desktop: `clipboard.readText('selection')`), we block
// Chromium's native PasteGlobalSelection, xterm's auxclick textarea reposition, and xterm's mouse
// reporting for button 1, then read PRIMARY directly and paste once per physical click.
// Without `readPrimary` (web/test fallback), we capture the native paste event using `now()`
// instead of `e.timeStamp` (which can diverge between X11/Wayland input events and Blink events).
function attachPrimaryPaste(host, term, opts = {}) {
  const { readPrimary, guard, now = Date.now, debounceMs = 60 } = opts || {};
  if (typeof readPrimary === 'function') {
    let midDown = false;
    let reading = false;
    let lastPasteAt = -Infinity;
    let suppressUntil = 0;
    const armSuppress = (ms = 1000) => {
      suppressUntil = Math.max(suppressUntil, now() + ms);
      if (guard && typeof guard.suppress === 'function') guard.suppress(ms);
    };
    host.addEventListener('mousedown', (e) => {
      if (e.button !== 1) { midDown = false; return; }
      midDown = true;
      armSuppress(1000);
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      else if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (term && typeof term.focus === 'function') term.focus();
    }, true);
    host.addEventListener('mouseup', (e) => {
      if (e.button !== 1) return;
      armSuppress(1000);
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      else if (typeof e.stopPropagation === 'function') e.stopPropagation();
      if (!midDown) return;
      midDown = false;
      const t = now();
      if (reading || t - lastPasteAt < debounceMs) return;
      reading = true;
      lastPasteAt = t;
      Promise.resolve().then(() => readPrimary()).then((text) => {
        if (text && term && typeof term.paste === 'function') term.paste(text);
        try { if (term && term.textarea) term.textarea.value = ''; } catch (er) { /* ignore */ }
      }).catch(() => {}).finally(() => { reading = false; });
    }, true);
    host.addEventListener('auxclick', (e) => {
      if (e.button !== 1) return;
      armSuppress(1000);
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      else if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }, true);
    host.addEventListener('keydown', () => {
      midDown = false;
      suppressUntil = 0;
      if (guard && typeof guard.reset === 'function') guard.reset();
    }, true);
    if (!guard) {
      host.addEventListener('paste', (e) => {
        if (now() >= suppressUntil) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      }, true);
    }
    return;
  }

  let until = 0;
  let handled = false;
  host.addEventListener('mousedown', (e) => {
    until = e.button === 1 ? now() + 1000 : 0;
    handled = false;
  }, true);
  host.addEventListener('mouseup', (e) => {
    if (e.button === 1 && until) until = now() + 1000;
  }, true);
  host.addEventListener('keydown', () => { until = 0; }, true);
  host.addEventListener('paste', (e) => {
    if (!until || now() > until || e.clipboardData?.files?.length) return;
    const text = e.clipboardData?.getData('text/plain');
    if (!text) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    else if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (guard && typeof guard.suppress === 'function') guard.suppress(1000);
    if (!handled) {
      handled = true;
      term.paste(text);
    }
  }, true);
}

// Capture right-clicks before xterm focuses its clipboard textarea.
// Drop any native paste for the same gesture, leaving keyboard paste alone.
function attachWindowsRightClick(host, handleContext, now = Date.now, opts = {}) {
  const guard = opts && opts.guard;
  let expires = 0;
  let handled = false;
  const arm = () => {
    expires = now() + 350;
    if (guard && typeof guard.suppress === 'function') guard.suppress(350);
  };
  host.addEventListener('mousedown', (event) => {
    if (event.button !== 2) { expires = 0; return; }
    arm();
    handled = false;
  }, true);
  host.addEventListener('keydown', () => {
    expires = 0;
    if (guard && typeof guard.reset === 'function') guard.reset();
  }, true);
  host.addEventListener('contextmenu', (event) => {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    else if (typeof event.stopPropagation === 'function') event.stopPropagation();
    if (handled && now() < expires) return;
    handled = true;
    arm();
    handleContext(event);
  }, true);
  host.addEventListener('paste', (event) => {
    if (now() >= expires) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
    else if (typeof event.stopPropagation === 'function') event.stopPropagation();
  }, true);
}

module.exports = { patchViewport, syncViewport, attachWheelBottomGuard, createPasteGuard, attachPrimaryPaste, attachWindowsRightClick, isShiftEnter, shouldSendNewlineOnShiftEnter };
