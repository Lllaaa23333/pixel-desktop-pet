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

  const origRender = parts.render;
  const origStageDom = parts.stageDom;
  const origStageLayout = parts.stageLayout;
  const origStageRender = parts.stageRender;
  const origStageInteract = parts.stageInteract;

  const ZERO_HAB_LIGHT = Object.freeze({ lv: 0, dir: 0, tone: 'amber', dark: true, strength: 0 });

  if (typeof origRender === 'function') {
    parts.render = function adaptedRender(B, A) {
      const R = origRender(B, A);
      const origRenderPixelLayers = R.renderPixelLayers;
      if (typeof origRenderPixelLayers === 'function') {
        R.renderPixelLayers = function wrappedRenderPixelLayers(canvas, ...rest) {
          if (canvas && canvas.__codexV2SkinActive) return;
          return origRenderPixelLayers.call(this, canvas, ...rest);
        };
      }
      return R;
    };
  }

  parts.stageDom = function adaptedStageDom(S, B, A, R, P) {
    origStageDom(S, B, A, R, P);

    // Expose internal stage context for desktop pet controller
    if (S.host) {
      S.host.__desktopPetStageInternal = S;
    }

    // Attach universal Codex V2 spritesheet skin manager
    if (typeof root.__desktopPetCreateCodexV2Skin === 'function') {
      S.__codexSkin = root.__desktopPetCreateCodexV2Skin(B, A);
      const origMountStepH = S.sH;
      S.sH = function adaptedMountStepH(hid, r = null) {
        const skin = S.__codexSkin?.getActiveSkin(hid);
        if (skin) return skin.headStepH;
        return origMountStepH(hid, r);
      };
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

  if (typeof origStageRender === 'function') {
    parts.stageRender = function adaptedStageRender(S, B, A, R, P) {
      origStageRender(S, B, A, R, P);
      const origRenderAll = S.rAFm;
      const IDLE_TO_WALK = new Set(['polish', 'eat', 'letter', 'plant', 'butterfly', 'stretch', 'spinHop']);
      let dragonPush = null; // { targetId, dir, until }
      if (typeof S.sCl === 'function') {
        const origStartClip = S.sCl;
        S.sCl = function adaptedStartClip(actor, pose, durationMs, opts = {}) {
          if (
            actor &&
            actor.id === 'dragon' &&
            S.__codexSkin?.getActiveSkin('dragon') &&
            (IDLE_TO_WALK.has(pose) || (pose === 'walk' && !opts._dragonDirected))
          ) {
            if (!actor.stackedOn && !actor.dragging && (actor.y || 0) === 0) {
              // Always run toward a side where other pets actually exist
              const buddies = S.mA().filter((m) => m && m !== actor && !m.dragging && !m.stackedOn);
              const reachable = buddies.filter((m) => Math.abs(m.x - actor.x) > 20);
              let dir = opts.patrolDir >= 0 ? 1 : -1;
              let runMs = 3600;
              if (reachable.length > 0) {
                const targetBuddy = reachable[Math.floor(Math.random() * reachable.length)];
                dir = targetBuddy.x > actor.x ? 1 : -1;
                const dist = Math.abs(targetBuddy.x - actor.x);
                runMs = Math.max(2400, Math.min(5500, Math.round((dist / 3.8) * 100) + 600));
              } else if (buddies.length > 0) {
                dir = buddies[0].x >= actor.x ? 1 : -1;
              } else {
                dir = Math.random() < 0.5 ? -1 : 1;
              }
              return origStartClip(actor, 'walk', runMs, { ...opts, patrolDir: dir, _dragonDirected: true });
            }
            if (IDLE_TO_WALK.has(pose)) {
              return origStartClip(actor, 'wave', 1500, opts);
            }
          }
          return origStartClip(actor, pose, durationMs, opts);
        };
      }
      let lastDragonExtraStepTick = -1;
      let dragonRoamTimer = 0;
      const scheduleDragonRoam = (delayMs) => {
        if (dragonRoamTimer) {
          clearTimeout(dragonRoamTimer);
          dragonRoamTimer = 0;
        }
        if (S.off) return;
        const wait = Number.isFinite(delayMs) ? delayMs : 8000 + Math.round(Math.random() * 6000);
        dragonRoamTimer = setTimeout(() => {
          dragonRoamTimer = 0;
          if (S.off) return;
          const now = B.nowMs();
          const d = S.ac?.dragon;
          const canRoam = Boolean(
            d &&
              S.__codexSkin?.getActiveSkin('dragon') &&
              !S.pk &&
              !S.rm &&
              !S.dz &&
              !S.st &&
              !d.dragging &&
              !d.stackedOn &&
              !d.leap &&
              !d.ballisticActive &&
              (d.y || 0) === 0 &&
              !dragonPush &&
              (!d.overridePose || now >= d.overrideUntil) &&
              now >= (S.du || 0)
          );
          if (canRoam) {
            S.sCl(d, 'walk', 3600);
            S.rAFm(now);
          }
          scheduleDragonRoam();
        }, wait);
      };
      scheduleDragonRoam(4500);
      S.cln.push(() => {
        if (dragonRoamTimer) {
          clearTimeout(dragonRoamTimer);
          dragonRoamTimer = 0;
        }
      });

      const triggerDragonEncounter = (dragon, obstacle, dir, now) => {
        const obsRoot = S.gTR(obstacle.id) || obstacle;
        if (!obsRoot || obsRoot === dragon || obsRoot.dragging) return false;
        const { lo, hi } = S.eB(false, 0, true);
        const roomAhead = dir > 0 ? hi - obsRoot.x : obsRoot.x - lo;
        const canPush = !obsRoot.stackedOn && roomAhead >= 64;
        const canPerch = S.gTM(dragon.id).length === 1 && S.gTM(obsRoot.id).length < S.mTD();

        let mode = null;
        if (canPerch && canPush) mode = Math.random() < 0.5 ? 'perch' : 'push';
        else if (canPerch) mode = 'perch';
        else if (canPush) mode = 'push';
        else return false;

        if (mode === 'perch') {
          dragonPush = null;
          dragon._perchExitDir = dir;
          dragon._perchExitAt = 0;
          S.tOE(dragon.id, obsRoot.id, 'autoPerch');
          return true;
        }

        // Mode: bulldoze / push the blocking pet forward along Dragon Girl's running direction
        dragon._perchExitDir = 0;
        dragon._perchExitAt = 0;
        const pushMs = 1500;
        S.sCl(dragon, 'walk', pushMs + 300, { patrolDir: dir, _dragonDirected: true });
        S.sCl(obsRoot, 'wow', pushMs, { face: dir > 0 ? 'left' : 'right', sym: 'bang' });
        dragonPush = { targetId: obsRoot.id, dir, until: now + pushMs };
        S.ri('dragonPush', `${dragon.id}->${obsRoot.id}`, now);
        return true;
      };

      const checkWalkingEncounters = (now) => {
        if (S.off || S.rm || S.dz || S.sBs() || now < S.du) return;
        const mains = S.mA();
        const freeG = (e) => e && !e.dragging && !e.ballisticActive && !e.stackedOn && !e.leap && (e.y || 0) === 0;
        const isWalk = (a) => S.rPs(a, now) === 'walk' && now < a.overrideUntil;
        const dragonHasSkin = Boolean(S.__codexSkin?.getActiveSkin('dragon'));
        for (let i = 0; i < mains.length; i++) {
          const a = mains[i];
          if (!freeG(a)) continue;
          const aW = isWalk(a);
          for (let j = i + 1; j < mains.length; j++) {
            const b = mains[j];
            if (!freeG(b)) continue;
            const bW = isWalk(b);
            if (!aW && !bW) continue;
            // Skip re-triggering while Dragon Girl is actively pushing this exact target
            if (dragonPush && ((a.id === 'dragon' && dragonPush.targetId === b.id) || (b.id === 'dragon' && dragonPush.targetId === a.id))) {
              continue;
            }
            // Upstream enforceGroundSeparation keeps ground pets >= 50px apart,
            // which prevented ecoTick's contactDist=46 from ever firing. Trigger cleanly at <= 55px.
            const dx = b.x - a.x;
            if (Math.abs(dx) > 55) continue;
            const sign = dx >= 0 ? 1 : -1;
            const dA = a.patrolDir >= 0 ? 1 : -1;
            const dB = b.patrolDir >= 0 ? 1 : -1;

            // Dedicated Dragon Girl encounter: 50% perch-then-hop-other-side, 50% push blocking pet
            if (dragonHasSkin) {
              if (a.id === 'dragon' && aW && dA * sign > 0) {
                if (S.cTP(`mainPass:${a.id}:${b.id}`, now, 2800)) {
                  if (triggerDragonEncounter(a, b, sign, now)) return;
                }
                continue;
              }
              if (b.id === 'dragon' && bW && dB * sign < 0) {
                if (S.cTP(`mainPass:${a.id}:${b.id}`, now, 2800)) {
                  if (triggerDragonEncounter(b, a, -sign, now)) return;
                }
                continue;
              }
            }

            if (aW && bW && dA * sign > 0 && dB * sign < 0) {
              if (S.cTP(`mainWalk:${a.id}:${b.id}`, now, 1800)) {
                a.x = S.cAX(a.x - sign * 8);
                b.x = S.cAX(b.x + sign * 8);
                a.faceDir = sign > 0 ? 'right' : 'left';
                b.faceDir = sign > 0 ? 'left' : 'right';
                a.sym = 'bang';
                b.sym = 'spark';
                a.symUntil = b.symUntil = now + 900;
                a.overridePose = b.overridePose = 'idle';
                a.overrideUntil = b.overrideUntil = now + 450;
                S.pSq(a, S.bSq('wow'));
                S.pSq(b, S.bSq('tilt'));
                S.lt(440, () => {
                  if (S.off || S.sBs() || S.rm || S.dz) return;
                  S.sCl(a, 'walk', 2400, { patrolDir: -sign });
                  S.sCl(b, 'walk', 2400, { patrolDir: sign });
                });
                S.ri('bump', `${a.id}-${b.id}`, now);
                return;
              }
            } else if (aW && !bW && dA * sign > 0) {
              if (S.cTP(`mainPass:${a.id}:${b.id}`, now, 2200)) {
                S.tOE(a.id, b.id);
                return;
              }
            } else if (bW && !aW && dB * sign < 0) {
              if (S.cTP(`mainPass:${a.id}:${b.id}`, now, 2200)) {
                S.tOE(b.id, a.id);
                return;
              }
            } else if (aW && bW && dA === dB) {
              const rear = dA > 0 ? (a.x < b.x ? a : b) : (a.x > b.x ? a : b);
              const front = rear === a ? b : a;
              if (S.cTP(`mainPass:${a.id}:${b.id}`, now, 2200)) {
                S.tOE(rear.id, front.id);
                return;
              }
            }
          }
        }
      };

      if (typeof origRenderAll === 'function') {
        S.rAFm = function adaptedRenderAll(now = B.nowMs()) {
          if (S.__codexSkin) {
            for (const a of S.mA()) {
              if (!a?.canvas) continue;
              const hasSkin = Boolean(S.__codexSkin.getActiveSkin(a.id));
              if (a.canvas.__codexV2SkinActive !== hasSkin) {
                a.canvas.__codexV2SkinActive = hasSkin;
                a.__codexLastDrawKey = null;
                if (!hasSkin) {
                  a.el?.removeAttribute?.('data-codex-skin');
                  a.canvas.width = Math.round(96 * S.dpr);
                  a.canvas.height = Math.round(84 * S.dpr);
                  if (a.lastRender) a.lastRender.poseKey = null;
                }
              }
            }

            const d = S.ac?.dragon;
            const hasDragonSkin = Boolean(d && S.__codexSkin.getActiveSkin('dragon'));

            // 1) Handle Dragon Girl perched on another pet's head -> hop down to the OTHER side after ~3.8s
            if (hasDragonSkin && d._perchExitDir) {
              if (d.dragging) {
                d._perchExitDir = 0;
                d._perchExitAt = 0;
              } else if (d.stackedOn) {
                if (!d._perchExitAt) {
                  d._perchExitAt = now + 3800;
                }
                // Suppress upstream 07 hardcoded left-only dismount so our directional dismount controls exit
                d.perchUntil = 0;
                if (now >= d._perchExitAt) {
                  const { lo, hi } = S.eB(false, 0, true);
                  let exitDir = d._perchExitDir >= 0 ? 1 : -1;
                  if ((exitDir > 0 && d.x > hi - 48) || (exitDir < 0 && d.x < lo + 48)) {
                    exitDir = -exitDir;
                  }
                  const prevY = S.fY(d);
                  d.stackedOn = null;
                  d._perchExitDir = 0;
                  d._perchExitAt = 0;
                  S.rEn(d, { keepFly: true });
                  d.y = prevY;
                  S.sEB(d, exitDir * 3.4, -4.0, { noSnap: true });
                }
              } else if (!d.leap) {
                d._perchExitDir = 0;
                d._perchExitAt = 0;
              }
            }

            // 2) Match Dragon Girl's brisk 8-frame running stride & execute active bulldoze-push
            if (
              hasDragonSkin &&
              !S.rm &&
              !d.dragging &&
              !d.stackedOn &&
              !d.leap &&
              (d.y || 0) === 0 &&
              S.rPs(d, now) === 'walk' &&
              now < d.overrideUntil &&
              lastDragonExtraStepTick !== S.t
            ) {
              lastDragonExtraStepTick = S.t;
              const { lo, hi } = S.eB(false, 0, true);
              const dir = d.patrolDir >= 0 ? 1 : -1;
              if (dragonPush) {
                const target = S.ac?.[dragonPush.targetId];
                const validPush =
                  now < dragonPush.until &&
                  target &&
                  !target.dragging &&
                  !target.stackedOn &&
                  !target.ballisticActive &&
                  dir === dragonPush.dir;
                if (!validPush) {
                  dragonPush = null;
                } else {
                  const pushStep = 3.2;
                  const targetNextX = target.x + dir * pushStep;
                  if (targetNextX <= lo + 4 || targetNextX >= hi - 4) {
                    target.x = Math.max(lo + 4, Math.min(hi - 4, targetNextX));
                    d.x = Math.max(lo, Math.min(hi, target.x - dir * 50));
                    d.patrolDir = -dir;
                    dragonPush = null;
                  } else {
                    target.x = targetNextX;
                    d.x = Math.max(lo, Math.min(hi, target.x - dir * 50));
                    if (S.fDR?.(target.id)) S.sSk();
                  }
                }
              } else {
                const nextX = d.x + dir * 2.4;
                if (nextX <= lo + 2) {
                  d.x = lo + 2;
                  d.patrolDir = 1;
                } else if (nextX >= hi - 2) {
                  d.x = hi - 2;
                  d.patrolDir = -1;
                } else {
                  d.x = nextX;
                }
              }
            } else if (dragonPush && (!hasDragonSkin || now >= dragonPush.until || d?.dragging || d?.stackedOn)) {
              dragonPush = null;
            }
          }
          origRenderAll(now);
          checkWalkingEncounters(now);
          if (S.__codexSkin && !S.vSl()) {
            for (const a of S.mA()) {
              if (a && S.__codexSkin.getActiveSkin(a.id)) {
                S.__codexSkin.renderActor(a, S, now);
              }
            }
          }
        };
      }
    };
  }

  parts.stageInteract = function adaptedStageInteract(S, B, A, R, P) {
    origStageInteract(S, B, A, R, P);

    if (typeof S.hNt === 'function') {
      const origHandleNotify = S.hNt;
      S.hNt = function wrappedHandleNotify(event, payload) {
        if (event === 'ripple' && payload && S.__codexSkin) {
          S.__codexSkin.setGazeTarget(Number(payload.x), Number(payload.y), B.nowMs());
        }
        return origHandleNotify(event, payload);
      };
    }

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
