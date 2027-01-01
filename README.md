# Pixel Desktop Pet（Windows 透明像素桌面宠物）

一款基于 Electron 搭建的 Windows 桌面像素宠物应用，无边框、全透明、始终置顶并紧贴 Windows 任务栏上方运行，让 4 只可爱像素主宠在任务栏上自由走动、叠叠乐（最高 4 层）并与你的键鼠操作实时互动。

> **免责与非官方声明（GPL-3.0 Section 7）**
>
> 本项目是基于开源项目 **[Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)**（作者：[RMvdesi](https://github.com/RMvdesi)）的独立 Windows Electron 桌面端衍生移植版本，**并非 Obsidian Prism 官方发布版本**，未获得原项目作者 RMvdesi 或 Google LLC / Anthropic / OpenAI / DeepSeek 的背书或关联。本项目整体遵循 **GNU General Public License v3.0 (`GPL-3.0-only`)** 开源协议。

---

## 灵感来源与核心代码署名（Attribution）

### 1. 主要核心代码来源
本项目 `vendor/` 目录下的像素宠物骨架、动画状态机、物理叠叠乐、冬日装扮与羁绊核心源码**原样复制**自：

- **项目**：[RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism)（Obsidian Prism / 黑曜棱镜）
- **作者**：RMvdesi
- **协议**：GNU General Public License v3.0 (`GPL-3.0-only`)
- **复制的原始文件列表**（保持上游源码未改动，位于 `vendor/`）：
  - `vendor/dual-mascot-rig.js` — 桌宠舞台总入口与对外 API
  - `vendor/clawd-mascot/rig/01-palettes-and-habitat.js` — 像素调色板与基础常量
  - `vendor/clawd-mascot/rig/02-sprite-atlas.js` — 4 只主宠像素图集与道具精灵
  - `vendor/clawd-mascot/rig/03-pixel-renderer.js` — Canvas 2D 零黑描边像素渲染与弹性挤压引擎
  - `vendor/clawd-mascot/rig/04-pose-and-physics.js` — 姿势 DSL、碰撞与避障物理算法
  - `vendor/clawd-mascot/rig/05-stage-dom-and-habitat.js` — 舞台 DOM 挂载与生命周期管理
  - `vendor/clawd-mascot/rig/06-stage-layout-and-stack.js` — 舞台布局边界与叠叠乐堆叠算法
  - `vendor/clawd-mascot/rig/07-stage-crabs-and-render.js` — 帧渲染循环与彩虹猫粒子特效
  - `vendor/clawd-mascot/rig/08-stage-theater-and-physics.js` — 自主日常小剧场与弹道重力物理
  - `vendor/clawd-mascot/rig/09-stage-interaction-and-api.js` — 指针交互、拖拽抛掷与事件通知
  - `vendor/runtime/mascot-winter-decor.js` — Claude 小螃蟹冬日圣诞帽与围巾像素图层

### 2. 上游灵感与美术致谢
依照上游 [`NOTICE`](./NOTICE) 与 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)，同步保留以下上游开源项目的灵感与版权署名：

- **[0DNANCY/agy-claude-style](https://github.com/0DNANCY/agy-claude-style)**（MIT License）— 像素桌宠骨架基础灵感与早期架构来源
- **[claudenoshujin/claude-web](https://github.com/claudenoshujin/claude-web)**（by `lulu`）— 桌宠叠叠乐与微生态互动设计灵感
- **[wp3171216237/dsh-TUI](https://github.com/wp3171216237/dsh-TUI)**（MIT License）— DeepSeek 蓝鲸（Deepy）像素轮廓、配色与喷水动作灵感

### 3. 本项目的衍生改动记录（2026-12-31）
本项目在完整保留上述 `vendor/` 核心源码的基础上，新增了独立的 Windows 桌面端封装与适配层（`src/`、`assets/`、启动脚本）：
- **`src/main.js` & `src/preload.js`**：Electron 38 无边框全透明置顶窗口，自动贴合 Windows `workArea`（紧贴任务栏上方，分辨率/任务栏变化自动重算），单实例锁，完整系统托盘菜单与宠物右键原生菜单，本地设置持久化。
- **`src/rig-adapter.js`**：无侵入式运行期适配器——解除原版 `05/09` 模块在 `window blur` 时的失焦冻结；禁用并隐藏 `.ag-v2-habitat-prop` 昼夜光影摆件与 3 只迷你蟹，只保留纯净 4 主宠；解锁桌面端 Gemini 彩虹猫彩蛋触发条件。
- **`src/renderer.js`**：基于像素透明度的动态鼠标穿透（`setIgnoreMouseEvents(true, { forward: true })`），空白区域穿透不挡桌面操作，悬停宠物本体/拖拽/右键菜单自动恢复交互。
- **`src/input-monitor.js`**：基于 `uiohook-napi`（预编译 N-API）与 Electron `clipboard` / `powerMonitor` 的全局键鼠互动感应（仅统计击键节奏与功能键类型，**绝不记录、打印或上传任何文本**）。
- **`assets/` & 启动脚本**：自绘多分辨率 `app-icon.ico` 与 `tray-icon.png`；提供无黑框启动脚本 `启动桌宠.vbs` 和调试日志脚本 `启动桌宠.bat`。

---

## 功能特性

- **纯净 4 主宠 & 主控桌宠切换**：Claude 小螃蟹、Gemini 紫猫（含彩虹猫彩蛋）、GPT 银白小龙、DeepSeek 蓝鲸（可逐一开关）；支持在菜单或右键中自由指定「👑 主控桌宠」，切换时触发原版交接班跳跃动画，并由主控桌宠接管打字写笔记、回车敬礼、复制点头与叠塔底座。
- **任务栏生态与叠叠乐**：拖拽、抛高高碰撞反弹、戳一戳 5 连反应、抚摸冒爱心、最高 4 层一键叠高塔 / 一键拆塔、自主日常小剧场。
- **全局键鼠互动感应**（托盘/右键菜单可随时一键关闭）：
  - 普通打字 → 工作主宠拿羽毛笔记笔记，伙伴轻点头与扫视；
  - 持续高速打字 → 自动进入专注写代码模式（主宠疾书，同伴揣手/打盹陪伴，停手自动恢复）；
  - 敲 `?` / `!` → 歪头问号 / 惊讶感叹号；
  - 打字后按 `Enter` / `Ctrl+Enter` → 主宠敬礼、同伴扭头点头；
  - `Ctrl+C` 或剪贴板内容变化（仅内存中比对 SHA-1 哈希）→ 点头冒音符；
  - 桌面点击或大幅移动鼠标 → 齐刷刷看向鼠标方向并抖耳朵；
  - 键鼠闲置 2 分钟 → 打哈欠集体打盹，动键鼠立刻伸懒腰唤醒。
- **外观与控制**：Claude 冬日圣诞帽与围巾开关、`1x / 1.25x / 1.5x` 缩放、一键暂停隐身（释放画布显存并卸载全局钩子）。
- **纯本地零联网、轻量纯净**：不发起任何外部网络请求，已移除未使用的羁绊 XP/图鉴后台统计模块（`mascot-bond-core.js`），仅保存必要的界面偏好配置。

---

## 快速开始（Windows）

### 1. 安装依赖

```powershell
# 国际网络环境
npm install

# 中国大陆推荐使用 npmmirror 镜像加速 Electron 下载
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
npm install --registry=https://registry.npmmirror.com
```

> **提示（npm 11+）**：如果 `npm install` 提示跳过 `electron` 的 `postinstall` 脚本，运行一次以下命令下载 Electron 二进制即可：
> ```powershell
> $env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
> node node_modules/electron/install.js
> ```

### 2. 启动方式

- **日常使用（无黑框）**：双击 `启动桌宠.vbs`
- **调试查看日志**：双击 `启动桌宠.bat` 或运行 `npm start`
- **自动化自检**：`.\node_modules\electron\dist\electron.exe . --self-test`

---

## 开源协议

- **开源协议**：本项目遵循 **[GNU General Public License v3.0 (GPL-3.0-only)](./LICENSE)**，完整声明与上游版权信息请查阅 [`LICENSE`](./LICENSE)、[`NOTICE`](./NOTICE) 和 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。
- **协作开发**：Co-built with **Antigravity (Gemini)**。
