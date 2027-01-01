'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, Menu, Tray, ipcMain, screen, nativeImage, shell } = require('electron');
const { createInputMonitor } = require('./input-monitor');

// Prevent Chromium from throttling timers / rAF when overlay window is unfocused
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

const WINDOW_HEIGHT = 320;
const VALID_SCALES = [1, 1.25, 1.5];

const PET_META = [
  { id: 'clawd', specKey: 'c', label: 'Claude 小螃蟹', emoji: '🦀' },
  { id: 'cat', specKey: 'k', label: 'Gemini 紫猫', emoji: '🐱' },
  { id: 'dragon', specKey: 'd', label: 'GPT 银白小龙', emoji: '🐉' },
  { id: 'whale', specKey: 'w', label: 'DeepSeek 蓝鲸', emoji: '🐳' },
];
const PET_META_BY_ID = Object.fromEntries(PET_META.map((p) => [p.id, p]));

const DEFAULT_STATE = {
  pets: { clawd: true, cat: true, dragon: true, whale: true },
  winter: false,
  scale: 1,
  paused: false,
  chromaCat: false,
  inputSense: true,
  dragonSkin: 'codex-v2',
};

let mainWin = null;
let tray = null;
let inputMonitor = null;
let isQuitting = false;
let isContextMenuOpen = false;
let lastRendererIgnore = true;
let customSkinReloadSeq = 0;
let state = loadSettings();

function getCustomPetDir(actorId = 'dragon') {
  return path.join(__dirname, '..', 'assets', 'custom-pets', actorId);
}

function getCustomSkinInfo(actorId = 'dragon') {
  const dir = getCustomPetDir(actorId);
  for (const fname of ['spritesheet.webp', 'spritesheet.png']) {
    const fp = path.join(dir, fname);
    try {
      const st = fs.statSync(fp);
      if (st.isFile() && st.size > 0) {
        let displayName = '二次元白龙娘';
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, 'pet.json'), 'utf8'));
          if (meta && typeof meta.displayName === 'string' && meta.displayName.trim()) {
            displayName = meta.displayName.trim();
          }
        } catch {}
        return {
          exists: true,
          dir,
          filePath: fp,
          displayName,
          url: `${pathToFileURL(fp).href}?v=${Math.round(st.mtimeMs)}_${customSkinReloadSeq}`,
        };
      }
    } catch {}
  }
  return { exists: false, dir, filePath: null, displayName: '二次元白龙娘', url: null };
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'pet-settings.json');
}

function loadSettings() {
  const base = {
    pets: { ...DEFAULT_STATE.pets },
    winter: DEFAULT_STATE.winter,
    scale: DEFAULT_STATE.scale,
    paused: false,
    chromaCat: false,
    inputSense: DEFAULT_STATE.inputSense,
    dragonSkin: DEFAULT_STATE.dragonSkin,
  };
  try {
    const raw = fs.readFileSync(getSettingsPath(), 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') {
      if (parsed.pets && typeof parsed.pets === 'object') {
        for (const p of PET_META) {
          if (typeof parsed.pets[p.id] === 'boolean') base.pets[p.id] = parsed.pets[p.id];
        }
      }
      if (typeof parsed.winter === 'boolean') base.winter = parsed.winter;
      if (VALID_SCALES.includes(Number(parsed.scale))) base.scale = Number(parsed.scale);
      if (typeof parsed.chromaCat === 'boolean') base.chromaCat = parsed.chromaCat;
      if (typeof parsed.inputSense === 'boolean') base.inputSense = parsed.inputSense;
      if (parsed.dragonSkin === 'pixel' || parsed.dragonSkin === 'codex-v2') {
        base.dragonSkin = parsed.dragonSkin;
      }
    }
  } catch {
    // Use defaults on first launch or unreadable config
  }
  return base;
}

function saveSettings() {
  try {
    const toSave = {
      pets: state.pets,
      winter: state.winter,
      scale: state.scale,
      chromaCat: state.chromaCat,
      inputSense: state.inputSense,
      dragonSkin: state.dragonSkin,
    };
    fs.mkdirSync(path.dirname(getSettingsPath()), { recursive: true });
    fs.writeFileSync(getSettingsPath(), JSON.stringify(toSave, null, 2), 'utf8');
  } catch {
    // Ignore settings write failure
  }
}

function computeOverlayBounds() {
  const display = screen.getPrimaryDisplay();
  const wa = display?.workArea || { x: 0, y: 0, width: 1920, height: 1040 };
  const height = Math.max(200, Math.min(WINDOW_HEIGHT, wa.height));
  return {
    x: Math.round(wa.x),
    y: Math.round(wa.y + wa.height - height),
    width: Math.max(320, Math.round(wa.width)),
    height: Math.round(height),
  };
}

function repositionWindow() {
  if (!mainWin || mainWin.isDestroyed()) return;
  const bounds = computeOverlayBounds();
  try {
    const cur = mainWin.getBounds();
    if (
      cur.x !== bounds.x ||
      cur.y !== bounds.y ||
      cur.width !== bounds.width ||
      cur.height !== bounds.height
    ) {
      mainWin.setBounds(bounds, false);
    }
    mainWin.setAlwaysOnTop(true, 'floating');
  } catch {}
}

function applyIgnoreMouse() {
  if (!mainWin || mainWin.isDestroyed()) return;
  const shouldIgnore = !isContextMenuOpen && lastRendererIgnore;
  try {
    if (shouldIgnore) {
      mainWin.setIgnoreMouseEvents(true, { forward: true });
    } else {
      mainWin.setIgnoreMouseEvents(false);
    }
  } catch {}
}

function sendToRenderer(type, payload = {}) {
  if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents) return;
  mainWin.webContents.send('pet:command', { type, payload });
}

function applyScale() {
  if (!mainWin || mainWin.isDestroyed() || !mainWin.webContents) return;
  try {
    mainWin.webContents.setZoomFactor(state.scale);
  } catch {}
  sendToRenderer('apply-scale', { scale: state.scale });
}

function syncSettingsToRenderer() {
  const customDragon = getCustomSkinInfo('dragon');
  const useCustomDragon = state.dragonSkin === 'codex-v2' && customDragon.exists;
  sendToRenderer('apply-settings', {
    pets: { ...state.pets },
    winter: state.winter,
    paused: state.paused,
    scale: state.scale,
    inputSense: state.inputSense,
    dragonSkinUrl: useCustomDragon ? customDragon.url : null,
  });
}

function setDragonSkin(mode) {
  if (mode !== 'pixel' && mode !== 'codex-v2') return;
  const info = getCustomSkinInfo('dragon');
  if (mode === 'codex-v2' && !info.exists) return;
  state.dragonSkin = mode;
  // Auto-enable dragon actor when user explicitly selects its skin so they see it immediately
  if (!state.pets.dragon) state.pets.dragon = true;
  saveSettings();
  if (state.paused) {
    setPaused(false);
  } else {
    syncSettingsToRenderer();
    refreshTrayMenu();
  }
}

function openCustomSkinFolder() {
  const dir = getCustomPetDir('dragon');
  try {
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  } catch {}
}

function reloadCustomSkins() {
  customSkinReloadSeq += 1;
  syncSettingsToRenderer();
  refreshTrayMenu();
}

function syncInputMonitor() {
  if (!inputMonitor) return;
  if (!IS_SELF_TEST && !isQuitting && !state.paused && state.inputSense) {
    inputMonitor.start();
  } else {
    inputMonitor.stop();
  }
}

function toggleInputSense() {
  state.inputSense = !state.inputSense;
  saveSettings();
  syncInputMonitor();
  syncSettingsToRenderer();
  refreshTrayMenu();
}

function setPaused(nextPaused) {
  state.paused = Boolean(nextPaused);
  if (mainWin && !mainWin.isDestroyed()) {
    if (state.paused) {
      syncSettingsToRenderer();
      mainWin.hide();
    } else {
      repositionWindow();
      mainWin.showInactive();
      mainWin.setAlwaysOnTop(true, 'floating');
      applyScale();
      syncSettingsToRenderer();
      lastRendererIgnore = true;
      applyIgnoreMouse();
    }
  }
  syncInputMonitor();
  refreshTrayMenu();
}

function togglePet(petId) {
  if (!PET_META_BY_ID[petId]) return;
  state.pets[petId] = !state.pets[petId];
  saveSettings();
  if (state.paused && state.pets[petId]) {
    setPaused(false);
  } else {
    syncSettingsToRenderer();
    refreshTrayMenu();
  }
}

function enableAllPets() {
  for (const p of PET_META) state.pets[p.id] = true;
  saveSettings();
  if (state.paused) {
    setPaused(false);
  } else {
    syncSettingsToRenderer();
    refreshTrayMenu();
  }
}

function setScale(scale) {
  if (!VALID_SCALES.includes(scale)) return;
  state.scale = scale;
  saveSettings();
  applyScale();
  refreshTrayMenu();
}

function toggleWinter() {
  state.winter = !state.winter;
  saveSettings();
  syncSettingsToRenderer();
  refreshTrayMenu();
}

function activePetList() {
  return PET_META.filter((p) => state.pets[p.id]);
}

function buildFeedSubmenu(item, itemLabel) {
  const actives = activePetList();
  const rows = [
    {
      label: `全部出场主宠 (${actives.length})`,
      enabled: actives.length > 0 && !state.paused,
      click: () => sendToRenderer('feed', { actorId: 'all', item }),
    },
    { type: 'separator' },
    ...PET_META.map((p) => ({
      label: `${p.emoji} ${p.label}`,
      enabled: Boolean(state.pets[p.id]) && !state.paused,
      click: () => sendToRenderer('feed', { actorId: p.id, item }),
    })),
  ];
  return {
    label: itemLabel,
    submenu: rows,
  };
}

function buildMenuTemplate(targetActorId = null) {
  const actives = activePetList();
  const hasAnyActive = actives.length > 0 && !state.paused;
  const targetMeta = targetActorId ? PET_META_BY_ID[targetActorId] : null;
  const template = [];

  if (targetMeta) {
    template.push(
      { label: `${targetMeta.emoji} ${targetMeta.label}`, enabled: false },
      {
        label: '🍩 喂它吃甜甜圈',
        enabled: !state.paused,
        click: () => sendToRenderer('feed', { actorId: targetMeta.id, item: 'donut' }),
      },
      {
        label: '☕ 给它倒杯咖啡',
        enabled: !state.paused,
        click: () => sendToRenderer('feed', { actorId: targetMeta.id, item: 'coffee' }),
      },
      {
        label: '👋 戳一戳互动',
        enabled: !state.paused,
        click: () => sendToRenderer('poke', { actorId: targetMeta.id }),
      }
    );
    if (targetMeta.id === 'cat') {
      template.push({
        label: state.chromaCat ? '🌈 关闭彩虹猫彩蛋' : '🌈 唤醒彩虹猫彩蛋',
        enabled: !state.paused,
        click: () => sendToRenderer('toggle-chroma', {}),
      });
    }
    template.push({ type: 'separator' });
  }

  // Feed menu
  template.push(
    buildFeedSubmenu('donut', '🍩 喂甜甜圈'),
    buildFeedSubmenu('coffee', '☕ 喂咖啡'),
    { type: 'separator' }
  );

  // Tower stack / unstack
  template.push(
    {
      label: '🗼 一键叠高塔（最高 4 层）',
      enabled: actives.length >= 2 && !state.paused,
      click: () => sendToRenderer('stack-tower', {}),
    },
    {
      label: '💥 一键拆塔',
      enabled: hasAnyActive,
      click: () => sendToRenderer('unstack-tower', {}),
    },
    { type: 'separator' }
  );

  // Fun actions
  template.push({
    label: '✨ 趣味动作',
    enabled: hasAnyActive,
    submenu: [
      {
        label: '🌈 Gemini 彩虹猫彩蛋',
        type: 'checkbox',
        checked: state.chromaCat,
        enabled: Boolean(state.pets.cat) && !state.paused,
        click: () => sendToRenderer('toggle-chroma', {}),
      },
      { type: 'separator' },
      {
        label: '🎭 随机双人/群体小剧场',
        click: () => sendToRenderer('fun-action', { action: 'theater' }),
      },
      {
        label: '🔥 燃起来了 (onFire)',
        click: () => sendToRenderer('fun-action', { action: 'fire' }),
      },
      {
        label: '📣 荧光棒打 Call (cheerSticks)',
        click: () => sendToRenderer('fun-action', { action: 'cheer' }),
      },
      {
        label: '🎵 像素摇摆舞 (rickroll)',
        click: () => sendToRenderer('fun-action', { action: 'rickroll' }),
      },
      {
        label: '🚨 警报模式 (siren)',
        click: () => sendToRenderer('fun-action', { action: 'siren' }),
      },
      { type: 'separator' },
      {
        label: '🐉 小龙喷火 (GPT Dragon)',
        enabled: Boolean(state.pets.dragon) && !state.paused,
        click: () => sendToRenderer('fun-action', { action: 'dragonFlame' }),
      },
      {
        label: '🐳 蓝鲸喷水 (DeepSeek Whale)',
        enabled: Boolean(state.pets.whale) && !state.paused,
        click: () => sendToRenderer('fun-action', { action: 'whaleSpout' }),
      },
      {
        label: '🤸 跳马互动 (leapfrog)',
        enabled: actives.length >= 2 && !state.paused,
        click: () => sendToRenderer('fun-action', { action: 'leapfrog' }),
      },
      {
        label: '🚀 抛高高 (toss)',
        click: () => sendToRenderer('fun-action', { action: 'toss' }),
      },
      { type: 'separator' },
      {
        label: '😴 集体打盹',
        click: () => sendToRenderer('fun-action', { action: 'doze' }),
      },
      {
        label: '☀️ 全部唤醒',
        click: () => sendToRenderer('fun-action', { action: 'wake' }),
      },
      {
        label: '🏠 归位队列',
        click: () => sendToRenderer('fun-action', { action: 'resetHome' }),
      },
    ],
  });

  // 4 main pets individual switches
  template.push({
    label: '🐾 主宠开关（4 只主宠）',
    submenu: [
      ...PET_META.map((p) => ({
        label: `${p.emoji} ${p.label}`,
        type: 'checkbox',
        checked: Boolean(state.pets[p.id]),
        click: () => togglePet(p.id),
      })),
      { type: 'separator' },
      {
        label: '✨ 4 只全部出场',
        click: () => enableAllPets(),
      },
    ],
  });

  // Winter decor, custom dragon skin, input sensing & scale
  const customDragonInfo = getCustomSkinInfo('dragon');
  const isCustomDragonActive = state.dragonSkin === 'codex-v2' && customDragonInfo.exists;
  template.push(
    {
      label: `🐉 GPT 形象皮肤 (${isCustomDragonActive ? '白龙娘' : '像素小龙'})`,
      submenu: [
        {
          label: `✨ 二次元白龙娘 / Codex V2 (${customDragonInfo.exists ? customDragonInfo.displayName : '未放入素材'})`,
          type: 'radio',
          checked: isCustomDragonActive,
          enabled: customDragonInfo.exists,
          click: () => setDragonSkin('codex-v2'),
        },
        {
          label: '👾 像素银白小龙（原版）',
          type: 'radio',
          checked: !isCustomDragonActive,
          click: () => setDragonSkin('pixel'),
        },
        { type: 'separator' },
        {
          label: '📂 打开自定义皮肤目录 (Codex V2)',
          click: () => openCustomSkinFolder(),
        },
        {
          label: '🔄 重新加载自定义皮肤',
          click: () => reloadCustomSkins(),
        },
      ],
    },
    {
      label: '⌨️ 键鼠互动感应（打字/复制/注视/挂机打盹）',
      type: 'checkbox',
      checked: state.inputSense,
      click: () => toggleInputSense(),
    },
    {
      label: '🧣 冬日帽与围巾（Claude 小螃蟹）',
      type: 'checkbox',
      checked: state.winter,
      click: () => toggleWinter(),
    },
    {
      label: `🔍 缩放比例 (${state.scale}x)`,
      submenu: VALID_SCALES.map((sc) => ({
        label: sc === 1 ? '1x（原尺寸）' : sc === 1.25 ? '1.25x（推荐）' : '1.5x（大号）',
        type: 'radio',
        checked: state.scale === sc,
        click: () => setScale(sc),
      })),
    },
    { type: 'separator' }
  );

  // Pause / Hide & Reposition & Quit
  template.push(
    {
      label: state.paused ? '👀 恢复显示桌宠' : '🙈 暂停并隐身',
      type: 'checkbox',
      checked: state.paused,
      click: () => setPaused(!state.paused),
    },
    {
      label: '📐 重新贴合任务栏',
      enabled: !state.paused,
      click: () => repositionWindow(),
    },
    { type: 'separator' },
    {
      label: '🚪 退出桌宠',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    }
  );

  return template;
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  const menu = Menu.buildFromTemplate(buildMenuTemplate(null));
  tray.setContextMenu(menu);
  const count = activePetList().length;
  tray.setToolTip(state.paused ? '像素桌面宠物（已暂停隐身）' : `像素桌面宠物（当前 ${count} 只主宠）`);
}

function createTray() {
  const iconPath = path.join(__dirname, '..', 'assets', 'tray-icon.png');
  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    icon = nativeImage.createEmpty();
  }
  tray = new Tray(icon);
  refreshTrayMenu();

  tray.on('click', () => {
    tray.popUpContextMenu();
  });
  tray.on('double-click', () => {
    setPaused(!state.paused);
  });
}

function createWindow() {
  const bounds = computeOverlayBounds();
  mainWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  mainWin.setAlwaysOnTop(true, 'floating');
  try {
    mainWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: false });
  } catch {}

  lastRendererIgnore = true;
  applyIgnoreMouse();

  mainWin.loadFile(path.join(__dirname, 'index.html'));

  mainWin.webContents.on('did-finish-load', () => {
    applyScale();
    if (!state.paused) {
      repositionWindow();
      mainWin.showInactive();
      mainWin.setAlwaysOnTop(true, 'floating');
    }
  });

  mainWin.on('close', (evt) => {
    if (!isQuitting) {
      evt.preventDefault();
      setPaused(true);
    }
  });

  mainWin.on('closed', () => {
    mainWin = null;
  });
}

// IPC listeners
ipcMain.on('pet:set-ignore-mouse', (_evt, ignore) => {
  const next = Boolean(ignore);
  if (next === lastRendererIgnore) return;
  lastRendererIgnore = next;
  applyIgnoreMouse();
});

ipcMain.on('pet:renderer-ready', () => {
  applyScale();
  syncSettingsToRenderer();
  if (state.chromaCat) {
    sendToRenderer('sync-chroma', { on: true });
  }
});

ipcMain.on('pet:state-sync', (_evt, partial) => {
  if (!partial || typeof partial !== 'object') return;
  let changed = false;
  if (typeof partial.chromaCat === 'boolean' && partial.chromaCat !== state.chromaCat) {
    state.chromaCat = partial.chromaCat;
    changed = true;
  }
  if (changed) {
    saveSettings();
    refreshTrayMenu();
  }
});

ipcMain.on('pet:show-context-menu', (_evt, payload) => {
  if (!mainWin || mainWin.isDestroyed()) return;
  const actorId = payload && typeof payload.actorId === 'string' ? payload.actorId : null;
  isContextMenuOpen = true;
  applyIgnoreMouse();
  const menu = Menu.buildFromTemplate(buildMenuTemplate(actorId));
  menu.popup({
    window: mainWin,
    callback: () => {
      isContextMenuOpen = false;
      lastRendererIgnore = true;
      applyIgnoreMouse();
      sendToRenderer('context-menu-closed', {});
    },
  });
});

const IS_SELF_TEST = process.argv.includes('--self-test');

// Single instance lock
const gotLock = IS_SELF_TEST ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (state.paused) {
      setPaused(false);
    } else {
      repositionWindow();
    }
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    createTray();
    createWindow();

    inputMonitor = createInputMonitor({
      onReaction(evt) {
        if (!state.paused && state.inputSense) {
          sendToRenderer('input-reaction', evt);
        }
      },
      getWindowContext() {
        const bounds = mainWin && !mainWin.isDestroyed() ? mainWin.getBounds() : computeOverlayBounds();
        return {
          bounds,
          scale: state.scale,
          ignoringMouse: lastRendererIgnore,
        };
      },
    });
    syncInputMonitor();

    if (IS_SELF_TEST && mainWin) {
      const consoleErrors = [];
      mainWin.webContents.on('console-message', (_e, level, message) => {
        if (level >= 2) consoleErrors.push({ level, message });
      });
      ipcMain.once('pet:renderer-ready', async () => {
        try {
          await new Promise((r) => setTimeout(r, 400));
          const workArea = screen.getPrimaryDisplay().workArea;
          const bounds = mainWin.getBounds();
          const contentBounds = mainWin.getContentBounds();
          // Verify programmatic setBounds resize works without spawning non-client titlebar
          const shrunk = { ...bounds, width: bounds.width - 100 };
          mainWin.setBounds(shrunk, false);
          const shrunkBounds = mainWin.getBounds();
          mainWin.setBounds(bounds, false);
          const restoredBounds = mainWin.getBounds();
          const restoredContent = mainWin.getContentBounds();
          const result = await mainWin.webContents.executeJavaScript(`(async () => {
            const st = window.__desktopPetStage;
            const S = document.getElementById('stage').__desktopPetStageInternal;
            // Give custom WebP spritesheet a moment to decode if enabled
            await new Promise(r => setTimeout(r, 350));
            const dragonSkin = S?.__codexSkin?.getActiveSkin('dragon') || null;
            const snap1 = st.getLayoutSnapshot();
            const habNodes = document.querySelectorAll('.ag-v2-habitat-prop').length;
            const habStyles = document.querySelectorAll('#ag-prism-habitat-light-css').length;
            const miniCanvases = document.querySelectorAll('.ag-v2-mini-crab-canvas').length;
            const actorIds = snap1.actors.map(a => a.id);
            const t1 = snap1.actors[0]?.tick ?? -1;

            // Simulate window blur and confirm engine keeps ticking
            window.dispatchEvent(new Event('blur'));
            await new Promise(r => setTimeout(r, 550));
            const snapBlur = st.getLayoutSnapshot();
            const t2 = snapBlur.actors[0]?.tick ?? -1;

            // Stack 4-layer tower
            window.__desktopPetActions.stackAllIntoTower();
            const snapTower = st.getLayoutSnapshot();
            const towerLen = snapTower.towers[0]?.length || 0;

            // Unstack
            window.__desktopPetActions.unstackAllTowers();
            await new Promise(r => setTimeout(r, 120));
            const snapUnstack = st.getLayoutSnapshot();

            // Verify walking encounter actually fires (previously deadlocked by 50px separation vs 46px contactDist)
            let walkEncounter = null;
            if (S && S.ac.dragon && S.ac.cat) {
              for (const a of S.mA()) {
                a.stackedOn = null;
                a.y = 0;
                S.rEn(a);
              }
              S.ac.dragon.x = 600;
              S.ac.cat.x = 652;
              S.cd.clear();
              S.du = 0;
              S.sCl(S.ac.dragon, 'walk', 2000, { patrolDir: 1 });
              st.stepTick(1);
              walkEncounter = S.lIn?.type || null;
              for (const a of S.mA()) {
                a.stackedOn = null;
                a.y = 0;
                S.rEn(a);
              }
            }

            // Exercise global input-reaction pipeline (streaming, type, punct, send, copied, ripple)
            window.__desktopPetActions.handleInputReaction({ kind: 'streaming', on: true, tier: 2 });
            const snapStreamOn = st.getLayoutSnapshot();
            window.__desktopPetActions.handleInputReaction({ kind: 'streaming', on: false });
            window.__desktopPetActions.handleInputReaction({ kind: 'type' });
            window.__desktopPetActions.handleInputReaction({ kind: 'punct', char: '?' });
            window.__desktopPetActions.handleInputReaction({ kind: 'send' });
            window.__desktopPetActions.handleInputReaction({ kind: 'copied' });
            window.__desktopPetActions.handleInputReaction({ kind: 'ripple', x: 500 });

            // Toggle winter & chroma cat
            const prevChroma = snap1.chromaResonance.active;
            st.setState({ winter: true });
            window.__desktopPetActions.toggleChroma();
            const snapChromaOn = st.getLayoutSnapshot();
            window.__desktopPetActions.toggleChroma();
            st.setState({ winter: false });

            return {
              actorIds,
              habNodes,
              habStyles,
              miniCanvases,
              miniPileEnabled: snap1.miniPileEnabled,
              habitatLightStrength: snap1.habitat.clawdLightStrength,
              blurTimerPaused: snapBlur.perf.timerPaused,
              tickBeforeBlur: t1,
              tickAfterBlur: t2,
              towerLen,
              towersAfterUnstack: snapUnstack.towers.length,
              streamingTriggered: snapStreamOn.actors.some(a => a.pose === 'write'),
              walkEncounter,
              dragonCodexSkinLoaded: Boolean(dragonSkin),
              dragonHeadStepH: dragonSkin ? dragonSkin.headStepH : null,
              dragonAttrSet: document.querySelector('[data-mascot-id="dragon"]')?.getAttribute('data-codex-skin') === '1',
              chromaToggled: snapChromaOn.chromaResonance.active !== prevChroma,
              canvasDraws: snapBlur.perf.canvasDraws
            };
          })()`);
          const report = {
            workArea,
            windowBounds: bounds,
            contentBounds,
            inputMonitorAvailable: Boolean(inputMonitor?.isAvailable()),
            noTitleBar:
              contentBounds.y === bounds.y &&
              contentBounds.height === bounds.height &&
              restoredContent.y === restoredBounds.y &&
              restoredContent.height === restoredBounds.height,
            canRepositionResize:
              shrunkBounds.width === shrunk.width && restoredBounds.width === bounds.width,
            bottomAligned: bounds.y + bounds.height === workArea.y + workArea.height,
            fullWidth: bounds.width === workArea.width,
            consoleErrors,
            ...result,
          };
          console.log('SELF_TEST_REPORT=' + JSON.stringify(report, null, 2));
          const ok =
            report.inputMonitorAvailable &&
            report.streamingTriggered &&
            report.noTitleBar &&
            report.canRepositionResize &&
            report.bottomAligned &&
            report.fullWidth &&
            report.actorIds.length >= 1 &&
            report.habNodes === 0 &&
            report.habStyles === 0 &&
            report.miniCanvases === 0 &&
            report.miniPileEnabled === false &&
            report.habitatLightStrength === 0 &&
            report.blurTimerPaused === false &&
            report.tickAfterBlur > report.tickBeforeBlur &&
            (report.actorIds.length < 2 || report.towerLen === report.actorIds.length) &&
            report.consoleErrors.length === 0;
          isQuitting = true;
          app.exit(ok ? 0 : 1);
        } catch (err) {
          console.error('SELF_TEST_ERROR:', err);
          isQuitting = true;
          app.exit(1);
        }
      });
    }

    screen.on('display-metrics-changed', () => {
      if (!state.paused) repositionWindow();
    });
    screen.on('display-added', () => {
      if (!state.paused) repositionWindow();
    });
    screen.on('display-removed', () => {
      if (!state.paused) repositionWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    try { inputMonitor?.stop(); } catch {}
  });

  app.on('will-quit', () => {
    try { inputMonitor?.stop(); } catch {}
  });

  app.on('window-all-closed', () => {
    if (isQuitting) app.quit();
  });
}
