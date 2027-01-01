/*
 * Desktop Pet Rig Adapter
 * Runs after vendor/clawd-mascot/rig/01..09 and before vendor/dual-mascot-rig.js.
 * Keeps upstream vendor files untouched while adapting the rig for a Windows desktop overlay:
 *  1) Never freeze on window blur (05/09 modules stay alive when user switches to other apps).
 *  2) Remove & disable .ag-v2-habitat-prop and all day/night habitat light calculations.
 *  3) Disable 3 mini crabs permanently (pure 4 main mascots only).
 *  4) Unlock Gemini Rainbow Cat (Chroma Cat) gates so 4-tapping stacked Gemini Cat works on desktop.
 *  5) Expose internal stage context `S` on hostEl.__desktopPetStageInternal for menu commands.
 */
(function (root) {
  'use strict';

  // Enable fast CPU pixel readback for hit-testing on the tiny 96x84 pet canvases without Chromium warnings
  if (typeof HTMLCanvasElement === 'function' && HTMLCanvasElement.prototype?.getContext) {
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function patchedGetContext(type, attrs) {
      if (type === '2d' && attrs === undefined) {
        return origGetContext.call(this, type, { willReadFrequently: true });
      }
      return origGetContext.call(this, type, attrs);
    };
  }

  const parts = root.__agDualMascotRigParts;
  if (!parts || typeof parts.stageDom !== 'function' || typeof parts.stageLayout !== 'function' || typeof parts.stageInteract !== 'function') {
    return;
  }

  const origStageDom = parts.stageDom;
  const origStageLayout = parts.stageLayout;
  const origStageInteract = parts.stageInteract;

  const ZERO_HAB_LIGHT = Object.freeze({ lv: 0, dir: 0, tone: 'amber', dark: true, strength: 0 });

  parts.stageDom = function adaptedStageDom(S, B, A, R, P) {
    origStageDom(S, B, A, R, P);

    // Expose internal stage context for desktop pet controller
    if (S.host) {
      S.host.__desktopPetStageInternal = S;
    }

    // 1. Keep animations & theater running when window loses focus
    S.wb = false;
    S.wB = () => false;
    S.hS = () => false;

    // 2. Disable 3 mini crabs permanently
    S.mp = false;
    if (S.ros) S.ros.minis = false;
    if (S.mG) {
      try { S.mG.style.display = 'none'; } catch {}
    }

    // 3. Remove & completely disable .ag-v2-habitat-prop and habitat light calculations
    try {
      if (S.hEl) S.rmN(S.hEl);
      S.hEl = null;
      B.releaseHabitatStyle(S.doc, S.hTk);
    } catch {}
    S.rHP = () => {};
    S.rHM = () => 'none';
    S.eHL = () => ZERO_HAB_LIGHT;

    // 4. Unlock Gemini Rainbow Cat easter egg gates on standalone desktop
    if (S.cG) {
      S.cG.tuned = true;
      S.cG.forged = true;
    }
  };

  parts.stageLayout = function adaptedStageLayout(S, B, A, R, P) {
    origStageLayout(S, B, A, R, P);
    // Since habitat prop is disabled, never hold actors in a right-edge habitat prop zone
    S.iHP = () => false;

    // Prevent upstream walk / catRub / campSwitch / roster toggle callbacks from
    // teleporting already-placed pets back to the right edge or interrupting their poses.
    // Only initial mount, explicit forceAll resets, or newly re-enabled pets assign positions.
    if (typeof S.rHP0 === 'function') {
      const origResetHome = S.rHP0;
      S.rHP0 = function adaptedResetHome(animateWalk = false, forceAll = false) {
        if (forceAll) {
          origResetHome(animateWalk, true);
          for (const id of S.ids) {
            const a = S.ac[id];
            if (a) a._desktopPetPlaced = true;
          }
          return;
        }
        const mains = S.mA();
        if (!mains.length) return;
        const { lo, hi } = S.eB(false, 0, true);
        const needsPlacement = [];
        for (const a of mains) {
          if (!a || a.dragging || a.stackedOn) continue;
          if (!a._desktopPetPlaced && a.lastDomX == null) {
            needsPlacement.push(a);
          } else {
            a.x = B.clamp(a.x, lo, hi);
            if (a.y > 0) a.y = 0;
            a._desktopPetPlaced = true;
          }
        }
        if (needsPlacement.length === mains.length) {
          origResetHome(false, false);
          for (const a of mains) a._desktopPetPlaced = true;
          return;
        }
        if (needsPlacement.length > 0) {
          const placed = mains.filter((a) => a._desktopPetPlaced && !needsPlacement.includes(a));
          const anchorX = placed.length
            ? placed[0].x
            : Math.min(hi - 12, Math.max(lo, Math.round(S.rSW() * 0.92)));
          needsPlacement.forEach((a, idx) => {
            const candidate = anchorX - (idx + 1) * 68;
            a.x = B.clamp(candidate >= lo ? candidate : anchorX + (idx + 1) * 68, lo, hi);
            a.y = 0;
            a._desktopPetPlaced = true;
          });
        }
        S.eGS();
      };
    }

    // Replace upstream chroma spark spawning with a full-height, time-based rainbow trail:
    //  - Fixes stacked Rainbow Cat falsely triggering `a.y < -3` mid-air sparks while resting on a tower.
    //  - Fixes 60fps drag clumping (upstream maxLife=6 expired in 100ms & always used CHROMA_HEX[0] blue).
    //  - Fixes 160px fxCanvas vertical clipping when dragging Rainbow Cat high in the 320px window.
    if (typeof S.sCB === 'function' && S.host && S.doc) {
      const CHROMA_HEX = Array.isArray(P.CHROMA_HEX) && P.CHROMA_HEX.length
        ? P.CHROMA_HEX
        : ['#4285F4', '#9B72CB', '#EA4335', '#FBBC04', '#5CC6FC'];
      const PX = B.PX || 3;
      const trailCanvas = S.doc.createElement('canvas');
      trailCanvas.className = 'ag-v2-chroma-fx ag-v2-chroma-trail';
      if (trailCanvas.style) {
        Object.assign(trailCanvas.style, {
          position: 'absolute',
          left: '0',
          bottom: '0',
          pointerEvents: 'none',
          zIndex: '22',
          imageRendering: 'pixelated',
          display: 'none',
          width: '0px',
          height: '0px',
        });
      }
      S.host.appendChild(trailCanvas);

      const sparks = [];
      let rafId = 0;
      let lastFrameMs = 0;
      let colorIdx = 0;
      let wasDragging = false;
      let lastDragX = 0;
      let lastDragY = 0;
      let lastNonDragSpawnMs = 0;

      const clearTrailCanvas = () => {
        trailCanvas.width = 0;
        trailCanvas.height = 0;
        if (trailCanvas.style) {
          trailCanvas.style.width = '0px';
          trailCanvas.style.height = '0px';
          trailCanvas.style.display = 'none';
        }
      };

      const stepTrail = (now) => {
        rafId = 0;
        if (S.off || S.pk || !sparks.length) {
          sparks.length = 0;
          clearTrailCanvas();
          return;
        }
        const dt = lastFrameMs ? Math.min(0.05, Math.max(0.004, (now - lastFrameMs) / 1000)) : 0.016;
        lastFrameMs = now;

        const wCss = Math.max(240, S.rSW());
        const hCss = Math.max(200, S.host.clientHeight || 320);
        const dpr = S.dpr || 1;
        const tw = Math.round(wCss * dpr);
        const th = Math.round(hCss * dpr);
        if (trailCanvas.style?.display === 'none') trailCanvas.style.display = '';
        if (trailCanvas.width !== tw || trailCanvas.height !== th) {
          trailCanvas.width = tw;
          trailCanvas.height = th;
          if (trailCanvas.style) {
            trailCanvas.style.width = `${wCss}px`;
            trailCanvas.style.height = `${hCss}px`;
          }
        }
        const ctx = trailCanvas._ctx || (trailCanvas._ctx = trailCanvas.getContext('2d'));
        if (!ctx) {
          sparks.length = 0;
          clearTrailCanvas();
          return;
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, wCss, hCss);
        ctx.imageSmoothingEnabled = false;

        for (let i = sparks.length - 1; i >= 0; i--) {
          const sp = sparks[i];
          sp.age += dt;
          if (sp.age >= sp.maxAge) {
            sparks.splice(i, 1);
            continue;
          }
          sp.x += sp.vx * dt;
          sp.y += sp.vy * dt;
          sp.vy += sp.g * dt;
          const progress = sp.age / sp.maxAge;
          const twinkleWhite = sp.twinkle && progress > 0.14 && progress < 0.28;
          ctx.globalAlpha = progress > 0.72 ? Math.max(0.25, 1 - (progress - 0.72) / 0.28) : 1;
          ctx.fillStyle = twinkleWhite ? '#FFFFFF' : sp.color;
          const sz = progress > 0.78 ? Math.max(2, sp.size - 1) : sp.size;
          const drawX = Math.round(sp.x / PX) * PX;
          const drawY = Math.round((hCss - 8 + sp.y) / PX) * PX;
          ctx.fillRect(drawX, drawY, sz, sz);
        }
        ctx.globalAlpha = 1;

        if (sparks.length) {
          rafId = S.rAF(stepTrail);
        } else {
          lastFrameMs = 0;
          clearTrailCanvas();
        }
      };

      const ensureLoop = () => {
        if (!rafId && !S.off && !S.pk && sparks.length) {
          lastFrameMs = B.nowMs();
          rafId = S.rAF(stepTrail);
        }
      };

      const pushSpark = (sp) => {
        if (sparks.length >= 96) sparks.shift();
        sparks.push(sp);
      };

      const nextRainbowColor = () => {
        const c = CHROMA_HEX[colorIdx % CHROMA_HEX.length];
        colorIdx = (colorIdx + 1) % CHROMA_HEX.length;
        return c;
      };

      S.cln.push(() => {
        sparks.length = 0;
        if (rafId && typeof S.cAF === 'function') {
          try { S.cAF(rafId); } catch {}
        }
        rafId = 0;
        clearTrailCanvas();
        S.rmN(trailCanvas);
      });

      S.sCB = function adaptedSpawnChromaBurst(cx, cy, count = 12, gentle = false) {
        if (S.off || S.pk || S.rm) return;
        const now = B.nowMs();

        if (count === 1 && gentle === true) {
          const cat = S.ac?.cat;
          if (!cat) return;

          // 1) Dragging: spawn evenly spaced multi-color rainbow trail behind cursor path
          if (cat.dragging) {
            if (!wasDragging) {
              wasDragging = true;
              lastDragX = cx;
              lastDragY = cy;
              return;
            }
            const dx = cx - lastDragX;
            const dy = cy - lastDragY;
            const dist = Math.hypot(dx, dy);
            if (dist < 10) return;

            const ux = dx / dist;
            const uy = dy / dist;
            const steps = Math.min(5, Math.floor(dist / 10));
            for (let k = 1; k <= steps; k++) {
              const frac = k / steps;
              const px = lastDragX + dx * frac - ux * 12 + (Math.random() - 0.5) * 10;
              const py = lastDragY + dy * frac - uy * 6 - 4 + (Math.random() - 0.5) * 10;
              pushSpark({
                x: px,
                y: py,
                vx: -ux * (14 + Math.random() * 14) + (Math.random() - 0.5) * 10,
                vy: -uy * (8 + Math.random() * 10) - 8 + (Math.random() - 0.5) * 8,
                g: 36,
                age: 0,
                maxAge: 0.42 + Math.random() * 0.16,
                color: nextRainbowColor(),
                size: k % 2 === 0 ? 4 : 3,
                twinkle: Math.random() < 0.35,
              });
            }
            lastDragX = cx;
            lastDragY = cy;
            ensureLoop();
            return;
          }

          wasDragging = false;

          // 2) Stacked resting on another pet: suppress spurious sparks unless tower base moves
          if (cat.stackedOn && !cat.leap) {
            const root = typeof S.gTR === 'function' ? S.gTR(cat.id) : null;
            const rootMoving = Boolean(
              root &&
                (root.dragging ||
                  root.ballisticActive ||
                  root.leap ||
                  (root.y || 0) < -3 ||
                  (root.overridePose === 'walk' && now < (root.overrideUntil || 0)))
            );
            if (!rootMoving) return;
          }

          // 3) Normal walk / leap / ballistic toss trail (throttled & rainbow-cycled)
          if (now - lastNonDragSpawnMs < 85) return;
          lastNonDragSpawnMs = now;
          const dirX = cat.ballisticActive
            ? Math.sign(cat.vx || 0)
            : cat.overridePose === 'walk'
              ? Math.sign(cat.patrolDir || 1)
              : 0;
          pushSpark({
            x: cx - dirX * 10 + (Math.random() - 0.5) * 12,
            y: cy - 4 - Math.random() * 8,
            vx: -dirX * (16 + Math.random() * 12) + (Math.random() - 0.5) * 14,
            vy: -16 - Math.random() * 14,
            g: 42,
            age: 0,
            maxAge: 0.42 + Math.random() * 0.14,
            color: nextRainbowColor(),
            size: 3,
            twinkle: Math.random() < 0.3,
          });
          ensureLoop();
          return;
        }

        // Burst mode (awaken / rest / boost)
        for (let i = 0; i < count; i++) {
          const ang = gentle
            ? -Math.PI * (0.2 + Math.random() * 0.6)
            : (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
          const spd = gentle ? 26 + Math.random() * 28 : 55 + (i % 2) * 28 + Math.random() * 18;
          pushSpark({
            x: cx + (gentle ? (Math.random() - 0.5) * 14 : 0),
            y: cy + (gentle ? -4 - Math.random() * 8 : 0),
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd - (gentle ? 18 : 24),
            g: 75,
            age: 0,
            maxAge: gentle ? 0.55 : 0.8,
            color: CHROMA_HEX[i % CHROMA_HEX.length],
            size: gentle ? 3 : i % 3 === 0 ? 4 : 3,
            twinkle: i % 3 === 1,
          });
        }
        ensureLoop();
      };
    }
  };

  parts.stageInteract = function adaptedStageInteract(S, B, A, R, P) {
    origStageInteract(S, B, A, R, P);

    // Wrap toggleChromaResonance so desktop menu stays in sync if user unlocks via 4-tap easter egg
    if (typeof S.tCR === 'function') {
      const origToggleChroma = S.tCR;
      S.tCR = function wrappedToggleChroma(now, targetCat) {
        const res = origToggleChroma(now, targetCat);
        try {
          if (typeof root.__desktopPetOnChromaChange === 'function') {
            root.__desktopPetOnChromaChange(Boolean(S.pc));
          }
        } catch {}
        return res;
      };
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
