'use strict';

const crypto = require('crypto');
const { clipboard, powerMonitor, screen } = require('electron');

let uiohookMod = null;
try {
  uiohookMod = require('uiohook-napi');
} catch (err) {
  console.warn('[desktop-pet] uiohook-napi unavailable:', err?.message || err);
}

const UiohookKey = uiohookMod?.UiohookKey || {};

// Keys that are pure modifiers / navigation / system keys (not prose typing)
const NON_TYPING_KEYCODES = new Set(
  [
    UiohookKey.Shift,
    UiohookKey.ShiftRight,
    UiohookKey.Ctrl,
    UiohookKey.CtrlRight,
    UiohookKey.Alt,
    UiohookKey.AltRight,
    UiohookKey.Meta,
    UiohookKey.MetaRight,
    UiohookKey.CapsLock,
    UiohookKey.NumLock,
    UiohookKey.ScrollLock,
    UiohookKey.Escape,
    UiohookKey.Tab,
    UiohookKey.PrintScreen,
    UiohookKey.Insert,
    UiohookKey.Home,
    UiohookKey.End,
    UiohookKey.PageUp,
    UiohookKey.PageDown,
    UiohookKey.ArrowUp,
    UiohookKey.ArrowDown,
    UiohookKey.ArrowLeft,
    UiohookKey.ArrowRight,
    UiohookKey.F1,
    UiohookKey.F2,
    UiohookKey.F3,
    UiohookKey.F4,
    UiohookKey.F5,
    UiohookKey.F6,
    UiohookKey.F7,
    UiohookKey.F8,
    UiohookKey.F9,
    UiohookKey.F10,
    UiohookKey.F11,
    UiohookKey.F12,
  ].filter((v) => typeof v === 'number')
);

const IDLE_DOZE_SECONDS = 120;
const STREAMING_WINDOW_MS = 3000;
const STREAMING_MIN_KEYS = 10;
const STREAMING_FAST_KEYS = 18;
const STREAMING_IDLE_EXIT_MS = 2600;

function hashClipboardText(text) {
  if (typeof text !== 'string' || !text.length) return '';
  // Hash only — never store or log raw clipboard content
  return crypto.createHash('sha1').update(text).digest('hex');
}

/**
 * Privacy-safe global input sensor for desktop pets.
 * Tracks only typing cadence, punctuation/enter/copy events, cursor gaze X, and idle time.
 * Never logs, stores, or forwards typed characters or clipboard text.
 */
function createInputMonitor(options = {}) {
  const onReaction = typeof options.onReaction === 'function' ? options.onReaction : () => {};
  const getWindowContext =
    typeof options.getWindowContext === 'function'
      ? options.getWindowContext
      : () => ({ bounds: { x: 0, y: 0, width: 1920, height: 320 }, scale: 1, ignoringMouse: true });

  let running = false;
  let hookBound = false;
  let hookStarted = false;

  let lastAnyInputAt = Date.now();
  let lastTypeEmitAt = 0;
  let lastPunctEmitAt = 0;
  let lastSendEmitAt = 0;
  let lastCopyEmitAt = 0;
  let lastRippleEmitAt = 0;

  let lastKeycode = -1;
  let lastSameKeyAt = 0;
  let recentTypedCount = 0;
  let lastTypedAt = 0;
  const typingTimes = [];

  let streamingActive = false;
  let streamingTier = 2;
  let streamingExitTimer = null;

  let idleDozing = false;
  let lastCursorX = -9999;
  let lastCursorY = -9999;
  let lastClipHash = '';

  let clipPollTimer = null;
  let idlePollTimer = null;

  function emit(kind, data = {}) {
    if (!running) return;
    try {
      onReaction({ kind, ...data });
    } catch {}
  }

  function clearStreamingTimer() {
    if (streamingExitTimer) {
      clearTimeout(streamingExitTimer);
      streamingExitTimer = null;
    }
  }

  function setStreaming(on, tier = 2) {
    const nextOn = Boolean(on);
    const nextTier = tier >= 3 ? 3 : 2;
    if (streamingActive === nextOn && (!nextOn || streamingTier === nextTier)) return;
    streamingActive = nextOn;
    streamingTier = nextTier;
    emit('streaming', { on: streamingActive, tier: streamingTier });
  }

  function scheduleStreamingExit() {
    clearStreamingTimer();
    streamingExitTimer = setTimeout(() => {
      streamingExitTimer = null;
      if (streamingActive) setStreaming(false);
    }, STREAMING_IDLE_EXIT_MS);
  }

  function wakeFromIdleIfNeeded() {
    lastAnyInputAt = Date.now();
    if (idleDozing) {
      idleDozing = false;
      emit('idle-wake');
    }
  }

  function computeLocalCursorPos(screenX, screenY) {
    const ctx = getWindowContext();
    const bx = ctx?.bounds?.x || 0;
    const by = ctx?.bounds?.y || 0;
    const scale = Number(ctx?.scale) > 0 ? Number(ctx.scale) : 1;
    return {
      x: Math.round((screenX - bx) / scale),
      y: Math.round((screenY - by) / scale),
    };
  }

  function isCursorOverPetWindow(screenX, screenY) {
    const ctx = getWindowContext();
    const b = ctx?.bounds;
    if (!b) return false;
    return screenX >= b.x && screenX <= b.x + b.width && screenY >= b.y && screenY <= b.y + b.height;
  }

  function maybeTriggerCopy(now) {
    if (now - lastCopyEmitAt < 3000) return;
    lastCopyEmitAt = now;
    emit('copied');
  }

  function handleKeyDown(e) {
    if (!running) return;
    const now = Date.now();
    wakeFromIdleIfNeeded();

    const code = e.keycode;
    const hasCtrl = Boolean(e.ctrlKey);
    const hasAlt = Boolean(e.altKey);
    const hasMeta = Boolean(e.metaKey);
    const hasShift = Boolean(e.shiftKey);

    // 1. Ctrl+C -> code-copied reaction
    if (hasCtrl && !hasAlt && !hasMeta && code === UiohookKey.C) {
      maybeTriggerCopy(now);
      // Refresh clipboard hash slightly later so the poll does not double-fire
      setTimeout(() => {
        if (!running) return;
        try {
          lastClipHash = hashClipboardText(clipboard.readText());
        } catch {}
      }, 150);
      return;
    }

    // 2. Enter (plain Enter or Ctrl+Enter after recent typing) -> send salute
    if (
      (code === UiohookKey.Enter || code === UiohookKey.NumpadEnter) &&
      !hasAlt &&
      !hasMeta
    ) {
      const hadRecentTyping = recentTypedCount >= 2 && now - lastTypedAt < 8000;
      if (hadRecentTyping && now - lastSendEmitAt >= 3500) {
        lastSendEmitAt = now;
        recentTypedCount = 0;
        typingTimes.length = 0;
        clearStreamingTimer();
        if (streamingActive) setStreaming(false);
        emit('send');
      }
      return;
    }

    // Ignore pure modifiers, navigation keys, and Ctrl/Alt/Win shortcuts
    if (hasCtrl || hasAlt || hasMeta || NON_TYPING_KEYCODES.has(code)) {
      return;
    }

    // Filter out OS key-repeat holds (e.g. holding WASD in a game or holding Backspace)
    if (code === lastKeycode && now - lastSameKeyAt < 240) {
      return;
    }
    lastKeycode = code;
    lastSameKeyAt = now;

    // 3. Punctuation: '?' (Shift+/) and '!' (Shift+1)
    if (hasShift && (code === UiohookKey.Slash || code === UiohookKey['1'])) {
      if (now - lastPunctEmitAt >= 2200) {
        lastPunctEmitAt = now;
        recentTypedCount += 1;
        lastTypedAt = now;
        emit('punct', { char: code === UiohookKey.Slash ? '?' : '!' });
        return;
      }
    }

    // 4. Normal typing cadence & sustained fast-typing streaming mode
    recentTypedCount += 1;
    lastTypedAt = now;
    typingTimes.push(now);
    while (typingTimes.length && now - typingTimes[0] > STREAMING_WINDOW_MS) {
      typingTimes.shift();
    }

    if (typingTimes.length >= STREAMING_MIN_KEYS) {
      const tier = typingTimes.length >= STREAMING_FAST_KEYS ? 3 : 2;
      setStreaming(true, tier);
      scheduleStreamingExit();
      return;
    }

    if (streamingActive) {
      scheduleStreamingExit();
      return;
    }

    if (now - lastTypeEmitAt >= 480) {
      lastTypeEmitAt = now;
      emit('type');
    }
  }

  function handleMouseDown(e) {
    if (!running) return;
    const now = Date.now();
    wakeFromIdleIfNeeded();

    const pt = screen.getCursorScreenPoint();
    const sx = Number.isFinite(pt?.x) ? pt.x : e.x;
    const sy = Number.isFinite(pt?.y) ? pt.y : e.y;
    lastCursorX = sx;
    lastCursorY = sy;

    // Do not steal gaze when clicking directly on an interactive pet
    const ctx = getWindowContext();
    if (!ctx.ignoringMouse && isCursorOverPetWindow(sx, sy)) return;

    if (!streamingActive && now - lastRippleEmitAt >= 4500) {
      lastRippleEmitAt = now;
      emit('ripple', computeLocalCursorPos(sx, sy));
    }
  }

  function handleWheel() {
    if (!running) return;
    wakeFromIdleIfNeeded();
  }

  function pollClipboard() {
    if (!running) return;
    try {
      const hash = hashClipboardText(clipboard.readText());
      if (hash && hash !== lastClipHash) {
        const hadBaseline = lastClipHash !== '';
        lastClipHash = hash;
        if (hadBaseline) {
          maybeTriggerCopy(Date.now());
        }
      }
    } catch {}
  }

  function pollIdleAndCursor() {
    if (!running) return;
    const now = Date.now();

    // Check cursor movement (covers mouse moves without subscribing to high-frequency global mousemove hook)
    try {
      const pt = screen.getCursorScreenPoint();
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        const dx = pt.x - lastCursorX;
        const dy = pt.y - lastCursorY;
        const dist = Math.hypot(dx, dy);
        if (lastCursorX > -9000 && dist > 14) {
          wakeFromIdleIfNeeded();
          // Occasional glance on large cursor sweep across desktop
          if (!streamingActive && dist > 260 && now - lastRippleEmitAt >= 6500) {
            lastRippleEmitAt = now;
            emit('ripple', computeLocalCursorPos(pt.x, pt.y));
          }
        }
        lastCursorX = pt.x;
        lastCursorY = pt.y;
      }
    } catch {}

    // Reset stale typing burst count if user hasn't typed for a while
    if (recentTypedCount > 0 && now - lastTypedAt > 10000) {
      recentTypedCount = 0;
    }

    // Check system idle for peaceful auto-doze
    try {
      const osIdleSec = powerMonitor.getSystemIdleTime();
      const localIdleSec = (now - lastAnyInputAt) / 1000;
      const effectiveIdleSec = Math.min(osIdleSec, localIdleSec);
      if (!idleDozing && effectiveIdleSec >= IDLE_DOZE_SECONDS) {
        clearStreamingTimer();
        if (streamingActive) setStreaming(false);
        idleDozing = true;
        emit('idle-doze');
      }
    } catch {}
  }

  function bindHookListenersOnce() {
    if (hookBound || !uiohookMod?.uIOhook) return;
    hookBound = true;
    uiohookMod.uIOhook.on('keydown', handleKeyDown);
    uiohookMod.uIOhook.on('mousedown', handleMouseDown);
    uiohookMod.uIOhook.on('wheel', handleWheel);
  }

  function start() {
    if (running) return true;
    running = true;
    lastAnyInputAt = Date.now();
    idleDozing = false;
    typingTimes.length = 0;
    recentTypedCount = 0;

    try {
      const pt = screen.getCursorScreenPoint();
      lastCursorX = pt.x;
      lastCursorY = pt.y;
    } catch {}
    try {
      lastClipHash = hashClipboardText(clipboard.readText());
    } catch {
      lastClipHash = '';
    }

    if (uiohookMod?.uIOhook) {
      bindHookListenersOnce();
      if (!hookStarted) {
        try {
          uiohookMod.uIOhook.start();
          hookStarted = true;
        } catch (err) {
          console.warn('[desktop-pet] uIOhook.start failed:', err?.message || err);
        }
      }
    }

    clipPollTimer = setInterval(pollClipboard, 1200);
    idlePollTimer = setInterval(pollIdleAndCursor, 1500);
    return true;
  }

  function stop() {
    if (!running) return;
    running = false;
    clearStreamingTimer();
    if (streamingActive) {
      streamingActive = false;
      try {
        onReaction({ kind: 'streaming', on: false, tier: 2 });
      } catch {}
    }
    if (clipPollTimer) {
      clearInterval(clipPollTimer);
      clipPollTimer = null;
    }
    if (idlePollTimer) {
      clearInterval(idlePollTimer);
      idlePollTimer = null;
    }
    if (hookStarted && uiohookMod?.uIOhook) {
      try {
        uiohookMod.uIOhook.stop();
      } catch {}
      hookStarted = false;
    }
  }

  function isAvailable() {
    return Boolean(uiohookMod?.uIOhook);
  }

  return {
    start,
    stop,
    isRunning: () => running,
    isAvailable,
  };
}

module.exports = { createInputMonitor };
