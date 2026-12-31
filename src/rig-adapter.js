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
