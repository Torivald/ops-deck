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

// Chromium supplies PRIMARY in the native paste event. Keep the system clipboard
// separate and let only one insertion through per physical middle click.
function attachPrimaryPaste(host, term) {
  let until = 0, handled = false;
  host.addEventListener('mousedown', (e) => {
    until = e.button === 1 ? e.timeStamp + 1000 : 0;
    handled = false;
  }, true);
  host.addEventListener('keydown', () => { until = 0; }, true);
  host.addEventListener('paste', (e) => {
    if (!until || e.timeStamp > until || e.clipboardData?.files?.length) return;
    const text = e.clipboardData?.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!handled) {
      handled = true;
      term.paste(text);
    }
  }, true);
}

// Capture Windows right-clicks before xterm focuses its clipboard textarea.
// Drop a native paste for the same gesture, leaving keyboard paste alone.
function attachWindowsRightClick(host, handleContext, now = Date.now) {
  let expires = 0;
  let handled = false;
  host.addEventListener('mousedown', (event) => {
    if (event.button !== 2) { expires = 0; return; }
    expires = now() + 350;
    handled = false;
  }, true);
  host.addEventListener('keydown', () => { expires = 0; }, true);
  host.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (handled && now() < expires) return;
    handled = true;
    expires = now() + 350;
    handleContext(event);
  }, true);
  host.addEventListener('paste', (event) => {
    if (now() >= expires) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

module.exports = { patchViewport, syncViewport, attachWheelBottomGuard, attachPrimaryPaste, attachWindowsRightClick, isShiftEnter, shouldSendNewlineOnShiftEnter };
