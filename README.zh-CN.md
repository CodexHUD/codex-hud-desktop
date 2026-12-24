# CodexHUD Desktop

[English](./README.md) | 简体中文

**CodexHUD Desktop** 是一款基于 **Tauri 2**、**React 19**、**Vite** 与自包含 **Node.js `host-runtime` Sidecar** 构建的跨平台（macOS / Windows / Linux）AI Coding Agent 桌面指挥台与悬浮灵动岛应用。

---

## 界面预览

### 液态玻璃主工作台与展开态灵动岛 HUD

![CodexHUD 桌面工作台与展开态灵动岛 HUD](./docs/images/desktop-workbench-hud.jpg)

### 灵动岛与独立液态玻璃快速回复弹窗

![CodexHUD 灵动岛与独立液态玻璃快速回复弹窗](./docs/images/island-quick-reply.jpg)

---

## 核心特性

- **原生桌面灵动岛 HUD**：通过 macOS AppKit / Windows Win32 原生集成实现顶部悬浮灵动岛，内置实时 WebGL 状态流光特效（*状态烟雾* / *量子噪点* / *液态涌浪*），直观呈现任务状态与配额环形图。
- **多 Agent 统一编排**：统一管理 Codex、Claude、WorkBuddy 及自定义 ACP Agent，支持多 Agent 群聊、会话上下文交接、工具调用审批流、权限模式切换，以及本机终端/IDE 运行任务的自动发现与监控。
- **一体化工程工作台**：内置原生 PTY 终端（`portable-pty` + `@xterm/xterm`）、项目文件浏览器、Git Diff 与提交面板、命令面板、Markdown 与工具调用时间线，以及远程 SSH 工作区接入。
- **实时用量与额度计量**：追踪各模型 Token 消耗历史与配额重置倒计时。
- **端到端加密跨端协同（PC ↔ 手机）**：支持扫码与 CodexHUD 移动端配对，优先走局域网直连加密隧道并自动无缝降级至云端中继（`XChaCha20-Poly1305`），实时驱动 iOS 灵动岛（Live Activities）与 Android 通知更新。
- **自包含开箱即用**：打包时自动将 `host-runtime` 与精简版 Node 运行时内置进 `.app` / `.dmg` / `.exe` / `.deb` 安装包，终端用户无需预装 Node.js。

---

## 技术栈

- **桌面端外壳**：[Tauri 2](https://v2.tauri.app/)（Rust、`portable-pty`、`objc2-app-kit`、`windows-sys`）
- **前端界面**：React 19、TypeScript、Vite 7、`@xterm/xterm`、`react-markdown`、`qrcode.react`
- **本地运行时**：自包含 Node.js Sidecar（`@codexhud/host-runtime` + `@codexhud/contracts`）

---

## 环境要求

- **Node.js**：>= 20
- **pnpm**：>= 9
- **Rust 工具链**：`rustc` 与 `cargo`（推荐通过 [rustup](https://rustup.rs/) 安装）
- **平台构建依赖**：
  - **macOS**：Xcode Command Line Tools（`xcode-select --install`），系统要求 macOS >= 14.0
  - **Windows**：Visual Studio C++ Build Tools 与 WebView2
  - **Linux（Debian/Ubuntu）**：`libwebkit2gtk-4.1-dev`、`build-essential`、`curl`、`wget`、`file`、`libxdo-dev`、`libssl-dev`、`libayatana-appindicator3-dev`、`librsvg2-dev`

---

## 开发与编译命令

> 推荐在 **CodexHUD Monorepo 根目录** 执行构建脚本，也可进入 `apps/codex-hud-desktop` 直接调用 Tauri 命令。

### 1. 安装依赖（Monorepo 根目录）

```bash
pnpm install
```

### 2. 开发模式运行

通过 Monorepo 脚本启动：

```bash
# FAT / 开发环境
./scripts/fat.sh codex-hud-desktop dev

# 生产后端环境
./scripts/pro.sh codex-hud-desktop dev
```

或在 `apps/codex-hud-desktop` 目录直接启动：

```bash
cd apps/codex-hud-desktop
pnpm tauri dev
```

### 3. 类型检查与前端构建

```bash
cd apps/codex-hud-desktop

# TypeScript 类型检查
pnpm typecheck

# 准备自包含 sidecar 并构建前端产物
pnpm build
```

### 4. 编译打包系统安装包（`.dmg` / `.exe` / `.msi` / `.deb`）

推荐使用 Monorepo 打包脚本（已内置生产环境变量注入与 Cargo 源容错兜底）：

```bash
# 生产环境打包
./scripts/pro.sh codex-hud-desktop package

# FAT 环境打包
./scripts/fat.sh codex-hud-desktop package
```

或进入 `apps/codex-hud-desktop` 直接执行 Tauri 构建：

```bash
cd apps/codex-hud-desktop
pnpm tauri build
```

打包产物输出目录为 `apps/codex-hud-desktop/src-tauri/target/release/bundle/`：

| 平台 | 安装包输出路径 |
| :--- | :--- |
| **macOS** | `bundle/dmg/CodexHUD_<版本号>_<架构>.dmg` 与 `bundle/macos/CodexHUD.app` |
| **Windows** | `bundle/nsis/CodexHUD_<版本号>_x64-setup.exe` 与 `bundle/msi/*.msi` |
| **Linux** | `bundle/deb/codexhud_<版本号>_amd64.deb` |

### 5. 同步双仓并发布到 GitHub Release（Monorepo 根目录）

```bash
# 预览发布流程（不实际提交或推送）
./scripts/release-desktop-github.sh --dry-run

# 自动提交、推送双仓、打包当前系统安装包并发布 GitHub Release
./scripts/release-desktop-github.sh -m "release: v0.1.22"
```

---

## 目录结构

```text
apps/codex-hud-desktop/
├── docs/images/            # README 界面预览截图
├── src/                    # React 19 界面、灵动岛 HUD、WebGL 特效、Git 与终端面板
│   ├── components/         # 灵动岛、终端、文件树、设置中心与任务板组件
│   ├── main.tsx            # 主应用与工作台入口
│   ├── git-panel.tsx       # 内置 Git Diff 与提交面板
│   └── style.css           # 样式文件
├── src-tauri/              # Tauri 2 Rust 原生层
│   ├── src/main.rs         # 窗口管理、macOS/Win32 灵动岛原生集成、Sidecar 生命周期
│   ├── src/terminal.rs     # 原生 PTY 终端后端（portable-pty）
│   ├── resources/          # 打包阶段注入的 sidecar 运行时（host.mjs + 便携 node）
│   └── tauri.conf.json     # Tauri 应用与安装包构建配置
├── package.json
└── vite.config.ts
```
