(function () {
  'use strict';

  const api = window.desktopPetAPI;
  const rig = window.__agDualMascotRig;
  const stageEl = document.getElementById('stage');

  if (!rig || !stageEl) {
    console.error('[desktop-pet] Missing dual-mascot-rig or #stage element');
    return;
  }

  const SPECIES_ORDER = [
    { id: 'clawd', key: 'c' },
    { id: 'cat', key: 'k' },
    { id: 'dragon', key: 'd' },
    { id: 'whale', key: 'w' },
  ];

  // Mount pure 4 main mascots (no mini crabs, no habitat prop, no WebGL2)
  const stage = rig.mountDualMascotStage(stageEl, {
    camp: 'claude',
    mascot: 'quad',
    quadEnabled: true,
    miniPileEnabled: false,
    winter: false,
    reducedMotion: false,
    quietAfterMs: 3600000,
  });

  const S = stageEl.__desktopPetStageInternal || null;
  window.__desktopPetStage = stage;
  window.__desktopPetActions = {
    stackAllIntoTower: () => stackAllIntoTower(),
    unstackAllTowers: () => unstackAllTowers(),
    feedTarget: (id, item) => feedTarget(id, item),
    runFunAction: (act) => runFunAction(act),
    handleInputReaction: (evt) => handleInputReaction(evt),
    toggleChroma: () => {
      if (S && S.ac.cat && typeof S.tCR === 'function') {
        S.tCR(performance.now(), S.ac.cat);
        S.rAFm();
      }
    },
  };

  let isPaused = false;
  let manualDoze = false;
  let inputSenseEnabled = true;
  let currentDragonSkinUrl = null;
  let currentlyIgnoring = true;
  let lastPointerX = -9999;
  let lastPointerY = -9999;

  // Report chroma state changes back to main process (for tray/context menu checkbox sync)
  window.__desktopPetOnChromaChange = (on) => {
    api?.reportState({ chromaCat: Boolean(on) });
  };

  function encodePetsSpec(pets) {
    const parts = [];
    for (const sp of SPECIES_ORDER) {
      if (pets && pets[sp.id]) parts.push(`${sp.key}1`);
    }
    if (parts.length === 0) return 'off';
    if (parts.length === 4) return 'quad';
    return `r:${parts.join(',')}`;
  }

  // Spread the 4 pets nicely along the desktop taskbar on initial load
  function spreadInitialPositions() {
    if (!S) return;
    const mains = S.mA();
    if (!mains.length) return;
    const w = S.rSW();
    const { lo, hi } = S.eB(false, w, true);
    const span = Math.max(0, hi - lo);
    const baseRight = Math.min(hi - 16, Math.max(lo, Math.round(w * 0.72)));
    const gap = Math.min(82, Math.max(58, Math.floor(span / Math.max(1, mains.length + 1))));
    mains.forEach((a, idx) => {
      if (a.dragging || a.stackedOn) return;
      a.x = Math.max(lo, Math.min(hi, baseRight - idx * gap));
      a.y = 0;
    });
    S.eGS();
    stage.stepTick(0);
  }

  // Keep pets lively while user works in other software (prevent 45s auto-doze freeze)
  setInterval(() => {
    if (isPaused || manualDoze || !S || S.off) return;
    if (!S.dz) {
      S.lAc = performance.now();
    }
  }, 15000);

  // =========================================================================
  // Dynamic Click-Through Hit-Testing (pixel-alpha with forgiving halo)
  // =========================================================================
  function isAnyDragging() {
    if (document.documentElement.hasAttribute('data-ag-cs-mascot-drag')) return true;
    if (!S) return false;
    return S.mA().some((a) => Boolean(a && a.dragging));
  }

  function isPointOnActor(actorEl, clientX, clientY) {
    if (!actorEl) return false;
    const rect = actorEl.getBoundingClientRect();
    if (
      rect.width <= 0 ||
      rect.height <= 0 ||
      clientX < rect.left ||
      clientX > rect.right ||
      clientY < rect.top ||
      clientY > rect.bottom
    ) {
      return false;
    }

    const canvas = actorEl.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) return false;

    const localX = clientX - rect.left;
    const localY = clientY - rect.top;

    // Sample a forgiving neighborhood on the backing canvas to match visible pixels accurately
    try {
      const ctx = canvas._ctx || canvas.getContext('2d');
      if (ctx) {
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const px = Math.floor(localX * scaleX);
        const py = Math.floor(localY * scaleY);
        const radius = Math.max(3, Math.round(5 * Math.max(scaleX, scaleY)));
        const sx = Math.max(0, px - radius);
        const sy = Math.max(0, py - radius);
        const sw = Math.min(canvas.width - sx, radius * 2 + 1);
        const sh = Math.min(canvas.height - sy, radius * 2 + 1);
        if (sw > 0 && sh > 0) {
          const data = ctx.getImageData(sx, sy, sw, sh).data;
          for (let i = 3; i < data.length; i += 4) {
            if (data[i] > 10) return true;
          }
          return false;
        }
      }
    } catch {
      // Fallback to tight pet body rectangle inside 96x84 actor frame
    }

    return localX >= 16 && localX <= 80 && localY >= 34 && localY <= 84;
  }

  function findActorAtPoint(clientX, clientY) {
    const actors = stageEl.querySelectorAll('.ag-v2-mascot-actor');
    // Check topmost z-index first
    const sorted = Array.from(actors).sort((a, b) => {
      const za = Number(a.style.zIndex || 24);
      const zb = Number(b.style.zIndex || 24);
      return zb - za;
    });
    for (const el of sorted) {
      if (isPointOnActor(el, clientX, clientY)) {
        return el.getAttribute('data-mascot-id');
      }
    }
    return null;
  }

  function setIgnore(nextIgnore) {
    const flag = Boolean(nextIgnore);
    if (flag === currentlyIgnoring) return;
    currentlyIgnoring = flag;
    api?.setIgnoreMouse(flag);
  }

  function refreshClickThrough(clientX, clientY) {
    if (isPaused) {
      setIgnore(true);
      return;
    }
    if (isAnyDragging()) {
      setIgnore(false);
      return;
    }
    const hitId = findActorAtPoint(clientX, clientY);
    setIgnore(!hitId);
  }

  window.addEventListener(
    'mousemove',
    (evt) => {
      lastPointerX = evt.clientX;
      lastPointerY = evt.clientY;
      refreshClickThrough(evt.clientX, evt.clientY);
    },
    { passive: true }
  );

  window.addEventListener(
    'pointerdown',
    (evt) => {
      manualDoze = false;
      if (evt.button === 0 && findActorAtPoint(evt.clientX, evt.clientY)) {
        setIgnore(false);
      }
    },
    { capture: true, passive: true }
  );

  const onPointerRelease = (evt) => {
    const x = Number.isFinite(evt?.clientX) ? evt.clientX : lastPointerX;
    const y = Number.isFinite(evt?.clientY) ? evt.clientY : lastPointerY;
    setTimeout(() => refreshClickThrough(x, y), 16);
  };

  window.addEventListener('pointerup', onPointerRelease, { capture: true, passive: true });
  window.addEventListener('pointercancel', onPointerRelease, { capture: true, passive: true });

  document.documentElement.addEventListener(
    'mouseleave',
    () => {
      lastPointerX = -9999;
      lastPointerY = -9999;
      if (!isAnyDragging()) setIgnore(true);
    },
    { passive: true }
  );

  window.addEventListener('blur', () => {
    if (!isAnyDragging()) setIgnore(true);
  });

  // If a pet walks away from under a stationary cursor, automatically restore click-through
  setInterval(() => {
    if (currentlyIgnoring || isPaused || isAnyDragging()) return;
    if (lastPointerX < 0 || lastPointerY < 0) {
      setIgnore(true);
      return;
    }
    refreshClickThrough(lastPointerX, lastPointerY);
  }, 400);

  // =========================================================================
  // Right-click pet context menu (intercept before vendor 09 default donut)
  // =========================================================================
  stageEl.addEventListener(
    'contextmenu',
    (evt) => {
      const hitId =
        findActorAtPoint(evt.clientX, evt.clientY) ||
        evt.target?.closest?.('.ag-v2-mascot-actor')?.getAttribute?.('data-mascot-id') ||
        null;
      if (!hitId) return;
      evt.preventDefault();
      evt.stopImmediatePropagation();
      manualDoze = false;
      setIgnore(false);
      api?.showContextMenu(hitId);
    },
    { capture: true }
  );

  // =========================================================================
  // Commands from Electron Main Process (Tray & Context Menu)
  // =========================================================================
  function wakeAllIfNeeded() {
    manualDoze = false;
    if (S && S.dz) {
      stage.triggerDemo('wake');
    } else if (S) {
      S.mAc?.();
    }
  }

  function stackAllIntoTower() {
    if (!S) return;
    wakeAllIfNeeded();
    const mains = S.mA();
    if (mains.length < 2) return;

    // Reset existing stacks first so we build a clean 1..4 layer tower
    for (const a of mains) {
      a.stackedOn = null;
      a.perchUntil = 0;
      S.rEn(a);
      a.y = 0;
    }

    // Prefer Claude or current leader as tower base, keep base cleanly inside screen
    const base = S.ac.clawd || mains[0];
    const w = S.rSW();
    const { lo, hi } = S.eB(false, w, true);
    if (base.x < lo + 40 || base.x > hi - 40) {
      base.x = Math.round((lo + hi) * 0.5);
    }

    const others = mains.filter((a) => a !== base);
    for (const rider of others) {
      stage.stackOnto(rider.id, base.id);
    }
    S.sSk();
    S.rAFm();
  }

  function unstackAllTowers() {
    if (!S) return;
    wakeAllIfNeeded();
    const towers = S.lAT();
    if (towers.length > 0) {
      for (const chain of towers) {
        if (chain.length >= 2) {
          S.dRS(chain[0]);
        }
      }
      S.rAFm();
    } else {
      stage.triggerDemo('unstack');
    }
  }

  function feedTarget(actorId, item) {
    if (!S) return;
    wakeAllIfNeeded();
    if (actorId === 'all') {
      const mains = S.mA();
      mains.forEach((a, idx) => {
        if (idx === 0) stage.feed(a.id, item);
        else setTimeout(() => { if (!S.off && S.ac[a.id]) stage.feed(a.id, item); }, idx * 140);
      });
    } else if (actorId && S.ac[actorId]) {
      stage.feed(actorId, item);
    }
  }

  function runFunAction(action) {
    if (!S) return;
    if (action === 'doze') {
      manualDoze = true;
      stage.triggerDemo('doze');
      return;
    }
    wakeAllIfNeeded();
    if (action === 'wake') {
      stage.triggerDemo('wake');
      return;
    }
    if (action === 'resetHome') {
      stage.triggerDemo('unstack');
      spreadInitialPositions();
      return;
    }
    if (action === 'dragonFlame') {
      const d = S.ac.dragon;
      if (d) {
        S.sCl(d, 'dragonFlame', 2800, { sym: 'spark' });
        S.rAFm();
      }
      return;
    }
    if (action === 'whaleSpout') {
      const w = S.ac.whale;
      if (w) {
        S.sCl(w, 'whaleSpout', 2800, { sym: 'heart' });
        S.rAFm();
      }
      return;
    }
    if (['fire', 'cheer', 'rickroll', 'siren'].includes(action)) {
      const poseMap = { fire: 'onFire', cheer: 'cheerSticks', rickroll: 'rickroll', siren: 'siren' };
      const pose = poseMap[action];
      for (const a of S.mA()) {
        if (['onFire', 'siren'].includes(pose)) S.dRS(a.id);
        S.sCl(a, pose, 3800);
      }
      S.rAFm();
      return;
    }
    stage.triggerDemo(action);
  }

  function handleInputReaction(payload) {
    if (!S || S.off || isPaused || isAnyDragging() || !payload || typeof payload !== 'object') return;
    const kind = payload.kind;
    switch (kind) {
      case 'type':
        manualDoze = false;
        stage.onUserType('a');
        if (S.__codexSkin?.getActiveSkin('dragon') && S.ac.dragon && !S.ac.dragon.dragging && !S.ac.dragon.stackedOn) {
          const d = S.ac.dragon;
          const now = performance.now();
          if (!d.overridePose || d.overridePose === 'write' || now >= d.overrideUntil) {
            S.sCl(d, 'write', 1400);
            S.rAFm(now);
          }
        }
        break;
      case 'punct':
        manualDoze = false;
        stage.onUserType(payload.char === '?' ? '?' : '!');
        break;
      case 'streaming':
        if (payload.on) {
          manualDoze = false;
          for (const w of S.wk()) {
            if (w && w.overridePose && w.overridePose !== 'tilt' && w.overridePose !== 'wow') {
              w.overridePose = null;
              w.overrideUntil = 0;
            }
          }
          stage.setState({ streaming: true, streamTier: payload.tier || 2 });
        } else {
          stage.setState({ streaming: false });
        }
        break;
      case 'send':
        manualDoze = false;
        if (S.st) stage.setState({ streaming: false });
        stage.notify('send');
        break;
      case 'copied':
        if (!manualDoze) {
          stage.notify('code-copied');
        }
        break;
      case 'ripple':
        if (!manualDoze && !S.dz && Number.isFinite(Number(payload.x))) {
          const now = performance.now();
          const anyWalking = S.mA().some((a) => a && a.overridePose === 'walk' && now < a.overrideUntil);
          if (!anyWalking) {
            stage.notify('ripple', {
              x: Number(payload.x),
              y: Number.isFinite(Number(payload.y)) ? Number(payload.y) : undefined,
            });
          }
        }
        break;
      case 'idle-doze':
        if (!S.dz && !S.sBs()) {
          stage.triggerDemo('doze');
        }
        break;
      case 'idle-wake':
        if (!manualDoze && S.dz) {
          stage.triggerDemo('wake');
        }
        break;
      default:
        break;
    }
  }

  api?.onCommand((type, payload) => {
    switch (type) {
      case 'apply-settings': {
        const spec = encodePetsSpec(payload.pets);
        isPaused = Boolean(payload.paused);
        if (typeof payload.inputSense === 'boolean') {
          inputSenseEnabled = payload.inputSense;
        }
        const nextState = {
          mascot: spec,
          miniPileEnabled: false,
          winter: Boolean(payload.winter),
        };
        if (isPaused || !inputSenseEnabled) {
          nextState.streaming = false;
        }
        stage.setState(nextState);
        if (S && S.__codexSkin) {
          const nextSkinUrl = typeof payload.dragonSkinUrl === 'string' && payload.dragonSkinUrl
            ? payload.dragonSkinUrl
            : null;
          if (nextSkinUrl !== currentDragonSkinUrl) {
            currentDragonSkinUrl = nextSkinUrl;
            if (nextSkinUrl) {
              S.__codexSkin.loadSkin('dragon', nextSkinUrl, () => {
                if (!S.off) {
                  S.sSk?.();
                  S.rAFm?.();
                }
              });
            } else {
              S.__codexSkin.clearSkin('dragon');
              S.sSk?.();
              S.rAFm?.();
            }
          }
        }
        if (isPaused) {
          stage.park(true);
          setIgnore(true);
        } else {
          stage.resume();
          if (S) S.lAc = performance.now();
        }
        break;
      }
      case 'apply-scale': {
        if (S) {
          setTimeout(() => {
            if (!S.off) {
              S.sD();
              S.rAFm();
            }
          }, 50);
        }
        break;
      }
      case 'feed':
        feedTarget(payload.actorId, payload.item || 'donut');
        break;
      case 'poke':
        wakeAllIfNeeded();
        if (payload.actorId) stage.poke(payload.actorId);
        break;
      case 'stack-tower':
        stackAllIntoTower();
        break;
      case 'unstack-tower':
        unstackAllTowers();
        break;
      case 'toggle-chroma': {
        if (S && typeof S.tCR === 'function') {
          wakeAllIfNeeded();
          const cat = S.ac.cat || null;
          if (cat) {
            S.tCR(performance.now(), cat);
            S.rAFm();
          }
        }
        break;
      }
      case 'sync-chroma': {
        if (S && Boolean(payload.on) !== Boolean(S.pc) && S.ac.cat && typeof S.tCR === 'function') {
          S.tCR(performance.now(), S.ac.cat);
          S.rAFm();
        }
        break;
      }
      case 'fun-action':
        runFunAction(payload.action);
        break;
      case 'input-reaction':
        handleInputReaction(payload);
        break;
      case 'context-menu-closed':
        currentlyIgnoring = true;
        break;
      default:
        break;
    }
  });

  // Initial spread & sync
  setTimeout(() => {
    spreadInitialPositions();
    if (S) {
      api?.reportState({ chromaCat: Boolean(S.pc) });
    }
    api?.notifyReady();
  }, 60);
})();
