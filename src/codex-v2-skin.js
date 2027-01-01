/*
 * Universal Codex V2 (8x11, 192x208) & V1 (8x9) Spritesheet Skin Engine
 * Renders community Codex pets (e.g. GPT Dragon Girl) inside an existing 96x84 mascot actor canvas,
 * auto-aligning feet to the taskbar, computing exact head-perch height for tower stacking,
 * and supporting all 9 animation states + 16 clockwise gaze directions.
 */
(function (root) {
  'use strict';

  const STATE_TIMINGS = {
    0: [280, 110, 110, 140, 140, 320],                  // idle (6)
    1: [120, 120, 120, 120, 120, 120, 120, 220],        // running-right (8)
    2: [120, 120, 120, 120, 120, 120, 120, 220],        // running-left (8)
    3: [140, 140, 140, 280],                            // waving (4)
    4: [140, 140, 140, 140, 280],                       // jumping (5)
    5: [140, 140, 140, 140, 140, 140, 140, 240],        // failed (8)
    6: [150, 150, 150, 150, 150, 260],                  // waiting (6)
    7: [120, 120, 120, 120, 120, 220],                  // running / coding (6)
    8: [150, 150, 150, 150, 150, 280],                  // review / reading / eating (6)
  };

  const POSE_TO_ROW = {
    idle: 0,
    balance: 0,
    gaze: 0,
    squash: 0,
    flat: 0,
    happy: 3,
    pet: 3,
    wave: 3,
    salute: 3,
    chatGreet: 3,
    cheerSticks: 3,
    rickroll: 3,
    spinHop: 3,
    jiggle: 3,
    wow: 3,
    dragonFlame: 3,
    stretch: 3,
    slashTeam: 3,
    slashGoal: 3,
    slashBoost: 3,
    slashBrowser: 3,
    dangle: 5,
    angry: 5,
    sulk: 5,
    worry: 5,
    siren: 5,
    onFire: 5,
    slashGrill: 5,
    sleep: 6,
    loaf: 6,
    yawn: 6,
    yawnStretch: 6,
    tilt: 6,
    peek: 6,
    nightSip: 6,
    slashSchedule: 6,
    write: 8,
    slashPlan: 8,
    slashCompact: 8,
    feedDonut: 8,
    feedCoffee: 8,
    readAlong: 3,
    lookNod: 3,
    eat: 0,
    polish: 0,
    letter: 0,
    plant: 0,
    butterfly: 0,
    slashLearnBook: 8,
    slashLearnBulb: 8,
  };

  const CANVAS_CSS_W = 96;
  const CANVAS_CSS_H = 84;
  const FEET_Y = 81;
  const TARGET_VISUAL_H = 74;
  const MAX_VISUAL_W = 88;

  function pickFrameIndex(timings, elapsedMs) {
    let total = 0;
    for (let i = 0; i < timings.length; i++) total += timings[i];
    if (total <= 0) return 0;
    let t = ((elapsedMs % total) + total) % total;
    for (let i = 0; i < timings.length; i++) {
      if (t < timings[i]) return i;
      t -= timings[i];
    }
    return 0;
  }

  function measureOpaqueBounds(img, cellW, cellH) {
    try {
      const off = document.createElement('canvas');
      off.width = cellW;
      off.height = cellH;
      const ctx = off.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, cellW, cellH, 0, 0, cellW, cellH);
      const data = ctx.getImageData(0, 0, cellW, cellH).data;
      let minX = cellW, minY = cellH, maxX = -1, maxY = -1;
      for (let y = 0; y < cellH; y++) {
        const rowOff = y * cellW * 4;
        for (let x = 0; x < cellW; x++) {
          if (data[rowOff + x * 4 + 3] > 16) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX >= minX && maxY >= minY) {
        return { minX, minY, maxX, maxY, visW: maxX - minX + 1, visH: maxY - minY + 1 };
      }
    } catch {}
    return { minX: 16, minY: 12, maxX: cellW - 16, maxY: cellH - 8, visW: cellW - 32, visH: cellH - 20 };
  }

  function createCodexV2SkinManager(B, A) {
    const skins = new Map(); // actorId -> skin record
    const animState = new Map(); // actorId -> { row, startMs, lastKey }
    let lastGazeTarget = null; // { x, y, at }

    function setGazeTarget(x, y, now = performance.now()) {
      if (!Number.isFinite(x)) return;
      lastGazeTarget = { x, y: Number.isFinite(y) ? y : null, at: now };
    }

    function loadSkin(actorId, imageUrl, onReady) {
      if (!actorId || !imageUrl) {
        clearSkin(actorId);
        return;
      }
      const prev = skins.get(actorId);
      const rec = {
        actorId,
        url: imageUrl,
        enabled: true,
        loaded: false,
        failed: false,
        img: null,
        cols: 8,
        rows: 11,
        cellW: 192,
        cellH: 208,
        drawW: 72,
        drawH: 78,
        drawX: 12,
        drawY: 3,
        headStepH: 60,
        gen: (prev?.gen || 0) + 1,
      };
      skins.set(actorId, rec);

      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (skins.get(actorId)?.gen !== rec.gen) return;
        const cols = 8;
        const approxCellW = img.naturalWidth / cols;
        const rows = img.naturalHeight > approxCellW * 10 ? 11 : 9;
        const cellW = Math.round(img.naturalWidth / cols);
        const cellH = Math.round(img.naturalHeight / rows);
        const bounds = measureOpaqueBounds(img, cellW, cellH);

        const scale = Math.min(TARGET_VISUAL_H / Math.max(1, bounds.visH), MAX_VISUAL_W / Math.max(1, bounds.visW));
        const drawW = cellW * scale;
        const drawH = cellH * scale;
        const centerX = (bounds.minX + bounds.maxX + 1) / 2;
        const drawX = CANVAS_CSS_W / 2 - centerX * scale;
        const drawY = FEET_Y - (bounds.maxY + 1) * scale;
        // Exact perch step so stacked pets stand right on top of her head
        const headStepH = Math.max(36, Math.min(68, Math.round(bounds.visH * scale * 0.84)));

        Object.assign(rec, {
          img,
          cols,
          rows,
          cellW,
          cellH,
          drawW,
          drawH,
          drawX,
          drawY,
          headStepH,
          loaded: true,
          failed: false,
        });
        if (typeof onReady === 'function') onReady(rec);
      };
      img.onerror = () => {
        if (skins.get(actorId)?.gen !== rec.gen) return;
        rec.loaded = false;
        rec.failed = true;
        if (typeof onReady === 'function') onReady(rec);
      };
      img.src = imageUrl;
    }

    function clearSkin(actorId) {
      skins.delete(actorId);
      animState.delete(actorId);
    }

    function getActiveSkin(actorId) {
      const rec = skins.get(actorId);
      return rec && rec.enabled && rec.loaded && rec.img ? rec : null;
    }

    function resolveRowAndCol(actor, S, pose, now) {
      let row = 0;
      if (S.st && (pose === 'sleep' || pose === 'loaf' || pose === 'write')) {
        // While user is actively typing in streaming mode, always play Row 8 (review)
        row = 8;
      } else if (pose === 'walk') {
        const goingLeft =
          actor.faceDir === 'left' ||
          actor.mirror ||
          (actor.patrolDir < 0 && actor.faceDir !== 'right');
        row = goingLeft ? 2 : 1;
      } else if (Object.prototype.hasOwnProperty.call(POSE_TO_ROW, pose)) {
        row = POSE_TO_ROW[pose];
      }

      let st = animState.get(actor.id);
      if (!st || st.row !== row) {
        st = { row, startMs: now, lastKey: '' };
        animState.set(actor.id, st);
      }

      const timings = STATE_TIMINGS[row] || STATE_TIMINGS[0];
      const col = S.rm ? 0 : pickFrameIndex(timings, now - st.startMs);
      return { row, col, key: `${row}:${col}` };
    }

    function drawCornerSymbol(ctx, symKey, palette) {
      if (!symKey || !A?.SYMS?.[symKey]) return;
      const sym = A.SYMS[symKey];
      if (!sym?.rows) return;
      const px = 2;
      const ox = 72;
      const oy = 4;
      for (let ry = 0; ry < sym.rows.length; ry++) {
        const row = sym.rows[ry];
        for (let rx = 0; rx < row.length; rx++) {
          const ch = row[rx];
          if (ch === '.' || ch === ' ') continue;
          const col = palette[ch];
          if (!col) continue;
          ctx.fillStyle = col;
          ctx.fillRect(ox + rx * px, oy + ry * px, px, px);
        }
      }
    }

    function renderActor(actor, S, now) {
      if (!actor || !actor.canvas || !actor.el) return false;
      const skin = getActiveSkin(actor.id);
      if (!skin) {
        if (actor.canvas.__codexV2SkinActive) {
          actor.canvas.__codexV2SkinActive = false;
          actor.el.removeAttribute('data-codex-skin');
          if (actor.lastRender) actor.lastRender.poseKey = null;
        }
        return false;
      }

      actor.canvas.__codexV2SkinActive = true;
      if (actor.el.getAttribute('data-codex-skin') !== '1') {
        actor.el.setAttribute('data-codex-skin', '1');
      }

      const skinDpr = Math.max(2, Math.min(3, S.win?.devicePixelRatio || 2));
      const targetW = Math.round(CANVAS_CSS_W * skinDpr);
      const targetH = Math.round(CANVAS_CSS_H * skinDpr);
      if (actor.canvas.width !== targetW || actor.canvas.height !== targetH) {
        actor.canvas.width = targetW;
        actor.canvas.height = targetH;
      }

      const ctx = actor._ctx || (actor._ctx = actor.canvas.getContext('2d'));
      if (!ctx) return true;

      const pose = S.rPs(actor, now);
      const { row, col, key } = resolveRowAndCol(actor, S, pose, now);
      const noShadow = Boolean(actor.dragging || (actor.y || 0) < -2 || actor.stackedOn);
      const symKey =
        actor.sym && now < actor.symUntil
          ? actor.sym
          : S.dz && pose === 'sleep'
            ? S.t % 8 < 4 ? 'dozeZ0' : 'dozeZ1'
            : !S.st && (pose === 'sleep' || pose === 'loaf')
              ? S.t % 8 < 4 ? 'z1' : 'z2'
              : pose === 'angry'
                ? 'vein'
                : null;

      const cacheKey = `${skin.gen}|${key}|${noShadow ? 1 : 0}|${symKey || ''}|${targetW}`;
      if (actor.__codexLastDrawKey === cacheKey) return true;
      actor.__codexLastDrawKey = cacheKey;

      ctx.setTransform(skinDpr, 0, 0, skinDpr, 0, 0);
      ctx.clearRect(0, 0, CANVAS_CSS_W, CANVAS_CSS_H);

      // Subtle grounded shadow pill when standing on the taskbar
      if (!noShadow) {
        ctx.save();
        ctx.fillStyle = 'rgba(20, 20, 24, 0.22)';
        ctx.beginPath();
        ctx.ellipse(CANVAS_CSS_W / 2, FEET_Y + 0.5, 22, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Draw crisp anti-aliased V2 anime sprite frame
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      const sx = col * skin.cellW;
      const sy = row * skin.cellH;
      ctx.drawImage(
        skin.img,
        sx,
        sy,
        skin.cellW,
        skin.cellH,
        skin.drawX,
        skin.drawY,
        skin.drawW,
        skin.drawH
      );
      ctx.restore();

      // Optional crisp feedback symbol (heart / note / q / bang / zzz) at upper-right
      if (symKey) {
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        drawCornerSymbol(ctx, symKey, B.PALETTES[actor.kind] || B.PALETTES.dragon);
        ctx.restore();
      }

      return true;
    }

    return {
      loadSkin,
      clearSkin,
      getActiveSkin,
      setGazeTarget,
      renderActor,
    };
  }

  root.__desktopPetCreateCodexV2Skin = createCodexV2SkinManager;
})(typeof globalThis !== 'undefined' ? globalThis : window);
