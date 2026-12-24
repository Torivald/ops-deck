'use strict';
const test = require('node:test');
const assert = require('node:assert');
const TS = require('../src/core/termscroll.js');

test('Linux PRIMARY pastes once per middle click and leaves keyboard paste alone', () => {
  const events = {}, out = [];
  TS.attachPrimaryPaste({ addEventListener: (k, fn) => { events[k] = fn; } }, { paste: s => out.push(s) });
  const paste = { timeStamp: 20, clipboardData: { getData: () => 'selected' }, preventDefault() {}, stopImmediatePropagation() {} };
  for (const timeStamp of [10, 15]) {
    events.mousedown({ button: 1, timeStamp });
    events.paste(paste);
    events.paste(paste);
  }
  events.keydown();
  events.paste({ ...paste, preventDefault: () => assert.fail() });
  assert.deepStrictEqual(out, ['selected', 'selected']);
});

test('Windows right-click consumes duplicate context and native paste events without blocking Ctrl+V', () => {
  const events = {};
  let time = 100;
  let clicks = 0;
  let blocked = 0;
  const mouse = { preventDefault() {}, stopPropagation() {} };
  const paste = { preventDefault() { blocked++; }, stopImmediatePropagation() {} };
  TS.attachWindowsRightClick({ addEventListener(type, fn, capture) { assert.strictEqual(capture, true); events[type] = fn; } },
    () => { clicks++; }, () => time);
  events.mousedown({ button: 2 });
  events.paste(paste);
  events.contextmenu(mouse);
  events.contextmenu(mouse);
  events.paste(paste);
  assert.strictEqual(clicks, 1);
  assert.strictEqual(blocked, 2);
  events.keydown({ key: 'v', ctrlKey: true });
  events.paste(paste);
  assert.strictEqual(blocked, 2);
  events.mousedown({ button: 2 });
  events.contextmenu(mouse);
  assert.strictEqual(clicks, 2);
  time += 400;
  events.paste(paste);
  assert.strictEqual(blocked, 2);
});

test('right-click guard does not interfere with Linux middle-click paste', () => {
  const events = {};
  const add = (type, fn, capture) => {
    assert.strictEqual(capture, true);
    (events[type] ||= []).push(fn);
  };
  const emit = (type, ev) => { for (const fn of events[type] || []) fn(ev); };
  const host = { addEventListener: add };
  const pasted = [];
  let ctxCount = 0;
  let blocked = 0;
  TS.attachPrimaryPaste(host, { paste: (t) => pasted.push(t) });
  TS.attachWindowsRightClick(host, () => { ctxCount++; }, () => 1000);
  // Middle click: primary paste fires once, right-click guard stays out of the way.
  emit('mousedown', { button: 1, timeStamp: 10 });
  emit('paste', { timeStamp: 20, clipboardData: { getData: () => 'hello' }, preventDefault() {}, stopImmediatePropagation() {} });
  emit('paste', { timeStamp: 25, clipboardData: { getData: () => 'hello' }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepStrictEqual(pasted, ['hello']);
  assert.strictEqual(ctxCount, 0);
  // Right click: native paste blocked, context handler runs once.
  emit('mousedown', { button: 2, timeStamp: 50 });
  emit('paste', { timeStamp: 60, clipboardData: { getData: () => 'hello' }, preventDefault() { blocked++; }, stopImmediatePropagation() {} });
  emit('contextmenu', { preventDefault() {}, stopPropagation() {} });
  emit('contextmenu', { preventDefault() {}, stopPropagation() {} });
  assert.strictEqual(blocked, 1);
  assert.strictEqual(ctxCount, 1);
});

test('Linux PRIMARY desktop mode reads selection directly once per middle click and suppresses native paste/bounce', async () => {
  const events = {};
  const host = { addEventListener: (k, fn) => { (events[k] ||= []).push(fn); } };
  const emit = (k, ev) => { for (const fn of events[k] || []) fn(ev); };
  let t = 1000;
  let focused = 0;
  const pasted = [];
  const term = { textarea: { value: 'stale' }, focus() { focused++; }, paste(s) { pasted.push(s); } };
  let guard;
  TS.attachPrimaryPaste(host, term, {
    readPrimary: async () => 'primary-sel',
    guard: { suppress: (ms) => guard.suppress(ms), reset: () => guard.reset() },
    now: () => t,
    debounceMs: 60,
  });
  guard = TS.createPasteGuard(host, term, { now: () => t });

  let prevented = 0;
  let stopped = 0;
  const mk = (extra = {}) => ({
    preventDefault() { prevented++; },
    stopImmediatePropagation() { stopped++; },
    ...extra,
  });

  // Physical middle click held for 1.5s (would have bypassed old 1s mousedown-only window)
  emit('mousedown', mk({ button: 1 }));
  t += 1500;
  emit('mouseup', mk({ button: 1 }));
  emit('auxclick', mk({ button: 1 }));
  // Native Chromium PasteGlobalSelection + beforeinput/input must all be suppressed
  emit('paste', mk({ clipboardData: { getData: () => 'primary-sel' } }));
  emit('beforeinput', mk({ inputType: 'insertFromPaste' }));
  emit('input', mk({ inputType: 'insertText' }));
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(pasted, ['primary-sel']);
  assert.strictEqual(focused, 1);
  assert.strictEqual(term.textarea.value, '');
  assert.ok(prevented >= 5);
  assert.ok(stopped >= 5);

  // Switch bounce 20ms later is ignored
  t += 20;
  emit('mousedown', mk({ button: 1 }));
  emit('mouseup', mk({ button: 1 }));
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(pasted, ['primary-sel']);

  // Second intentional click 200ms later pastes once more
  t += 200;
  emit('mousedown', mk({ button: 1 }));
  emit('mouseup', mk({ button: 1 }));
  await new Promise((r) => setImmediate(r));
  assert.deepStrictEqual(pasted, ['primary-sel', 'primary-sel']);

  // Keyboard paste right after works once via paste guard (e.g. Shift+Insert)
  emit('keydown', { key: 'Insert', shiftKey: true });
  emit('paste', mk({ clipboardData: { getData: () => 'clip-text' } }));
  assert.deepStrictEqual(pasted, ['primary-sel', 'primary-sel', 'clip-text']);
});

test('Linux PRIMARY fallback tolerates mismatched X11/Wayland event.timeStamp and long holds', () => {
  const events = {};
  const host = { addEventListener: (k, fn) => { (events[k] ||= []).push(fn); } };
  const emit = (k, ev) => { for (const fn of events[k] || []) fn(ev); };
  let t = 5000;
  const pasted = [];
  TS.attachPrimaryPaste(host, { paste: (s) => pasted.push(s) }, { now: () => t });
  // Mismatched e.timeStamp (e.g. X11 clock vs performance.now()) + 1.5s hold before release
  emit('mousedown', { button: 1, timeStamp: 10 });
  t += 1500;
  emit('mouseup', { button: 1, timeStamp: 1510 });
  emit('paste', { timeStamp: 999999, clipboardData: { getData: () => 'sel' }, preventDefault() {}, stopImmediatePropagation() {} });
  emit('paste', { timeStamp: 999999, clipboardData: { getData: () => 'sel' }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepStrictEqual(pasted, ['sel']);
});

test('createPasteGuard suppresses native paste during Ctrl+V and routes files cleanly', () => {
  const events = {};
  const host = { addEventListener: (k, fn) => { (events[k] ||= []).push(fn); } };
  const emit = (k, ev) => { for (const fn of events[k] || []) fn(ev); };
  let t = 100;
  const pasted = [];
  const filesGot = [];
  const term = { textarea: { value: 'leftover' }, paste: (s) => pasted.push(s) };
  const guard = TS.createPasteGuard(host, term, { onFiles: (fs) => filesGot.push(fs), now: () => t });

  guard.suppress(400);
  emit('paste', { clipboardData: { getData: () => 'dup' }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepStrictEqual(pasted, []);
  assert.strictEqual(term.textarea.value, '');

  t += 500;
  emit('paste', { clipboardData: { getData: () => 'shift-ins' }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.deepStrictEqual(pasted, ['shift-ins']);

  emit('paste', { clipboardData: { files: [{ name: 'a.png' }], getData: () => '' }, preventDefault() {}, stopImmediatePropagation() {} });
  assert.strictEqual(filesGot.length, 1);
  assert.strictEqual(filesGot[0][0].name, 'a.png');
});

function makeFakeTerm({ offsetParent = {}, offsetHeight = 700, scrollTop = 0, scrollHeight = 4000, clientHeight = 700, baseY = 200, viewportY = 200, rowHeight = 16, float32Clamp = false, mouseActive = false, bufType = 'normal' } = {}) {
  let _scrollTop = scrollTop;
  const el = {
    offsetParent,
    offsetHeight,
    scrollHeight,
    clientHeight,
    get scrollTop() { return _scrollTop; },
    set scrollTop(v) {
      const clamped = Math.max(0, Math.min(el.scrollHeight - el.clientHeight, v));
      _scrollTop = float32Clamp ? Math.fround(clamped) : clamped;
    },
  };
  let origCalls = 0;
  let scrollToBottomCalls = 0;
  const vp = {
    _viewportElement: el,
    _currentRowHeight: rowHeight,
    _lastRecordedViewportHeight: offsetHeight,
    _lastScrollTop: scrollTop,
    _refreshAnimationFrame: 42,
    _ignoreNextScrollEvent: false,
    _innerRefresh() {
      origCalls++;
      vp._lastRecordedViewportHeight = el.offsetHeight;
      const target = term.buffer.active.viewportY * vp._currentRowHeight;
      if (el.scrollTop !== target) {
        vp._ignoreNextScrollEvent = true;
        el.scrollTop = target;
      }
      vp._refreshAnimationFrame = null;
    },
    syncScrollArea(immediate) {
      if (immediate) vp._innerRefresh();
    },
  };
  const term = {
    buffer: { active: { type: bufType, baseY, viewportY } },
    modes: { bracketedPasteMode: false },
    scrollToBottom() {
      scrollToBottomCalls++;
      term.buffer.active.viewportY = term.buffer.active.baseY;
    },
    _core: {
      viewport: vp,
      coreMouseService: { areMouseEventsActive: mouseActive },
    },
  };
  return { term, vp, el, getOrigCalls: () => origCalls, getScrollToBottomCalls: () => scrollToBottomCalls };
}

test('patchViewport skips _innerRefresh when terminal is hidden (display: none)', () => {
  const { term, vp, el, getOrigCalls } = makeFakeTerm({ offsetParent: null, offsetHeight: 0, scrollTop: 0 });
  assert.strictEqual(TS.patchViewport(term), true);
  assert.strictEqual(TS.patchViewport(term), false, 'patching is idempotent');

  vp._innerRefresh();
  assert.strictEqual(getOrigCalls(), 0, 'original _innerRefresh must not run while hidden');
  assert.strictEqual(vp._refreshAnimationFrame, null);
  assert.strictEqual(vp._opsNeedsSync, true);
  assert.strictEqual(vp._ignoreNextScrollEvent, false);

  // Once visible again, syncViewport forces a refresh and clears _opsNeedsSync
  el.offsetParent = {};
  el.offsetHeight = 700;
  assert.strictEqual(TS.syncViewport(term), true);
  assert.strictEqual(getOrigCalls(), 1);
  assert.strictEqual(vp._opsNeedsSync, false);
});

test('patchViewport clears _ignoreNextScrollEvent when fractional scrollTop did not actually change', () => {
  // 258 * 16.8 = 4334.400000000001 (float64) vs Math.fround(4334.4) = 4334.39990234375 (Chromium float32)
  const f32 = Math.fround(258 * 16.8);
  const { term, vp, el } = makeFakeTerm({
    offsetHeight: 622,
    clientHeight: 622,
    scrollHeight: 7000,
    scrollTop: f32,
    baseY: 275,
    viewportY: 258,
    rowHeight: 16.8,
    float32Clamp: true,
  });
  TS.patchViewport(term);

  vp._innerRefresh();
  assert.strictEqual(el.scrollTop, f32);
  assert.strictEqual(vp._ignoreNextScrollEvent, false, 'must not stay armed when scrollTop did not change');

  // When scrollTop genuinely changes, _ignoreNextScrollEvent must stay true so xterm ignores its own programmatic scroll
  term.buffer.active.viewportY = 260;
  vp._innerRefresh();
  assert.notStrictEqual(el.scrollTop, f32);
  assert.strictEqual(vp._ignoreNextScrollEvent, true);
});

test('syncViewport returns false while hidden and resets stale state when visible', () => {
  const { term, vp, el } = makeFakeTerm({ offsetParent: null, offsetHeight: 0 });
  vp._ignoreNextScrollEvent = true;
  assert.strictEqual(TS.syncViewport(term), false);

  el.offsetParent = {};
  el.offsetHeight = 700;
  TS.patchViewport(term);
  assert.strictEqual(TS.syncViewport(term), true);
  assert.strictEqual(vp._lastRecordedViewportHeight, 700);
});

test('attachWheelBottomGuard scrolls to bottom when wheeling down at DOM bottom while viewportY < baseY', () => {
  const listeners = new Map();
  const host = {
    addEventListener(ev, fn) { listeners.set(ev, fn); },
    removeEventListener(ev, fn) { if (listeners.get(ev) === fn) listeners.delete(ev); },
  };
  const { term, getScrollToBottomCalls } = makeFakeTerm({
    scrollTop: 3300,
    scrollHeight: 4000,
    clientHeight: 700,
    baseY: 250,
    viewportY: 200,
  });
  TS.patchViewport(term);
  const cleanup = TS.attachWheelBottomGuard(term, host);

  // Upward wheel must not jump to bottom
  listeners.get('wheel')({ deltaY: -120 });
  assert.strictEqual(getScrollToBottomCalls(), 0);

  // Downward wheel at DOM bottom with viewportY < baseY jumps to bottom
  listeners.get('wheel')({ deltaY: 120 });
  assert.strictEqual(getScrollToBottomCalls(), 1);
  assert.strictEqual(term.buffer.active.viewportY, 250);

  cleanup();
  assert.strictEqual(listeners.size, 0);
});

test('attachWheelBottomGuard ignores alternate screen and active mouse tracking', () => {
  const listeners = new Map();
  const host = { addEventListener(ev, fn) { listeners.set(ev, fn); }, removeEventListener() {} };

  const alt = makeFakeTerm({ scrollTop: 3300, scrollHeight: 4000, clientHeight: 700, baseY: 250, viewportY: 200, bufType: 'alternate' });
  TS.attachWheelBottomGuard(alt.term, host);
  listeners.get('wheel')({ deltaY: 120 });
  assert.strictEqual(alt.getScrollToBottomCalls(), 0);

  const mouse = makeFakeTerm({ scrollTop: 3300, scrollHeight: 4000, clientHeight: 700, baseY: 250, viewportY: 200, mouseActive: true });
  TS.attachWheelBottomGuard(mouse.term, host);
  listeners.get('wheel')({ deltaY: 120 });
  assert.strictEqual(mouse.getScrollToBottomCalls(), 0);
});

test('isShiftEnter and shouldSendNewlineOnShiftEnter', () => {
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: true }), true);
  assert.strictEqual(TS.isShiftEnter({ code: 'NumpadEnter', shiftKey: true }), true);
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: false }), false);
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: true, ctrlKey: true }), false);
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: true, altKey: true }), false);
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: true, metaKey: true }), false);
  assert.strictEqual(TS.isShiftEnter({ key: 'Enter', shiftKey: true, isComposing: true }), false);
  assert.strictEqual(TS.isShiftEnter({ key: 'Tab', shiftKey: true }), false);

  assert.strictEqual(TS.shouldSendNewlineOnShiftEnter('claude', { modes: { bracketedPasteMode: false } }), true);
  assert.strictEqual(TS.shouldSendNewlineOnShiftEnter('shell', { modes: { bracketedPasteMode: false } }), false);
  assert.strictEqual(TS.shouldSendNewlineOnShiftEnter('shell', { modes: { bracketedPasteMode: true } }), true);
  assert.strictEqual(TS.shouldSendNewlineOnShiftEnter('ssh', { modes: { bracketedPasteMode: true } }), true);
});
