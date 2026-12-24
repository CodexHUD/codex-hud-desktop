# CodexHUD Desktop

English | [简体中文](./README.zh-CN.md)

**CodexHUD Desktop** is a cross-platform (macOS / Windows / Linux) AI coding agent cockpit and floating Dynamic Island HUD built with **Tauri 2**, **React 19**, **Vite**, and a self-contained **Node.js `host-runtime` sidecar**.

---

## Screenshots

### Desktop Workbench & Expanded Dynamic Island HUD

![CodexHUD Desktop Workbench and Expanded Dynamic Island HUD](./docs/images/desktop-workbench-hud.jpg)

### Dynamic Island & Liquid Glass Quick Reply Composer

![CodexHUD Dynamic Island and Liquid Glass Quick Reply Composer](./docs/images/island-quick-reply.jpg)

---

## Key Features

- **Native Dynamic Island HUD**: Floating top-bar island integrated with macOS AppKit / Windows Win32, featuring real-time WebGL status shaders (*State Smoke*, *Quantum Noise*, *Liquid Slosh*) that reflect live agent state, running tasks, and quota rings.
- **Multi-Agent Orchestration**: Unified cockpit for Codex, Claude, WorkBuddy, and custom ACP agents — supporting multi-agent group chat, session handoff, tool approval workflows, permission modes, and automatic discovery of local terminal/IDE tasks.
- **Built-in Engineering Workbench**: Embedded native PTY terminal (`portable-pty` + `@xterm/xterm`), project file browser, Git diff & commit panel, command palette, Markdown/tool-call timeline, and remote SSH workspace support.
- **Usage & Quota Metering**: Real-time token tracking, model usage history, and quota reset monitoring across connected agents.
- **E2E-Encrypted Mobile Sync**: QR-code pairing with CodexHUD Mobile using LAN-first encrypted tunnels and automatic cloud relay fallback (`XChaCha20-Poly1305`), driving real-time iOS Live Activities and Android notifications.
- **Self-Contained Packaging**: Bundles the `host-runtime` sidecar and runtime binary into `.app` / `.dmg` / `.exe` / `.deb` installers so end users do not need Node.js pre-installed.

---

## Tech Stack

- **Desktop Shell**: [Tauri 2](https://v2.tauri.app/) (Rust, `portable-pty`, `objc2-app-kit`, `windows-sys`)
- **Frontend**: React 19, TypeScript, Vite 7, `@xterm/xterm`, `react-markdown`, `qrcode.react`
- **Local Runtime**: Self-contained Node.js sidecar (`@codexhud/host-runtime` + `@codexhud/contracts`)

---

## Prerequisites

- **Node.js**: >= 20
- **pnpm**: >= 9
- **Rust toolchain**: `rustc` & `cargo` (via [rustup](https://rustup.rs/))
- **Platform build tools**:
  - **macOS**: Xcode Command Line Tools (`xcode-select --install`), macOS >= 14.0
  - **Windows**: Visual Studio C++ Build Tools + WebView2
  - **Linux (Debian/Ubuntu)**: `libwebkit2gtk-4.1-dev`, `build-essential`, `curl`, `wget`, `file`, `libxdo-dev`, `libssl-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`

---

## Development & Build Commands

> Commands below can be run from the **CodexHUD monorepo root** (recommended) or inside `apps/codex-hud-desktop`.

### 1. Install Dependencies (Monorepo Root)

```bash
pnpm install
```

### 2. Development Mode

Run with the monorepo helper script:

```bash
# Development / FAT environment
./scripts/fat.sh codex-hud-desktop dev

# Production backend environment
./scripts/pro.sh codex-hud-desktop dev
```

Or run directly inside `apps/codex-hud-desktop`:

```bash
cd apps/codex-hud-desktop
pnpm tauri dev
```

### 3. Type Check & Frontend Build

```bash
cd apps/codex-hud-desktop

# TypeScript type check
pnpm typecheck

# Stage portable sidecar + build frontend assets
pnpm build
```

### 4. Package Native Installers (`.dmg` / `.exe` / `.msi` / `.deb`)

Using the monorepo release script (recommended — includes Cargo mirror fallback and environment injection):

```bash
# Production build & package
./scripts/pro.sh codex-hud-desktop package

# FAT build & package
./scripts/fat.sh codex-hud-desktop package
```

Or invoke Tauri directly inside `apps/codex-hud-desktop`:

```bash
cd apps/codex-hud-desktop
pnpm tauri build
```

Generated installers are located under `apps/codex-hud-desktop/src-tauri/target/release/bundle/`:

| Platform | Output Path |
| :--- | :--- |
| **macOS** | `bundle/dmg/CodexHUD_<version>_<arch>.dmg` & `bundle/macos/CodexHUD.app` |
| **Windows** | `bundle/nsis/CodexHUD_<version>_x64-setup.exe` & `bundle/msi/*.msi` |
| **Linux** | `bundle/deb/codexhud_<version>_amd64.deb` |

### 5. Publish to GitHub Release (Monorepo Root)

```bash
# Preview release steps without pushing
./scripts/release-desktop-github.sh --dry-run

# Commit, push to remotes, build current platform installer, and publish GitHub Release
./scripts/release-desktop-github.sh -m "release: v0.1.22"
```

---

## Project Structure

```text
apps/codex-hud-desktop/
├── docs/images/            # README UI screenshots
├── src/                    # React 19 UI, Dynamic Island HUD, WebGL shaders, Git & Terminal panels
│   ├── components/         # Modular HUD, terminal, file tree, settings, and task board components
│   ├── main.tsx            # Main application & workbench entry
│   ├── git-panel.tsx       # Built-in Git diff & commit panel
│   └── style.css           # Application styles
├── src-tauri/              # Tauri 2 Rust backend
│   ├── src/main.rs         # Window management, native macOS/Win32 HUD integration, sidecar lifecycle
│   ├── src/terminal.rs     # Native PTY terminal backend (portable-pty)
│   ├── resources/          # Staged sidecar runtime (host.mjs + portable node)
│   └── tauri.conf.json     # Tauri app & bundle configuration
├── package.json
└── vite.config.ts
```
