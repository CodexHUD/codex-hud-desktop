#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod terminal;

use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    window::{Color, Effect, EffectState, EffectsBuilder},
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, RunEvent, State, Theme, WebviewUrl,
    WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_opener::OpenerExt;

struct Host {
    child: Mutex<Child>,
    _lock: File,
    endpoint: String,
    capability: String,
    http: reqwest::Client,
}

impl Drop for Host {
    fn drop(&mut self) {
        if let Ok(child) = self.child.get_mut() {
            drop(child.stdin.take());
        }
    }
}

fn resources(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let bundled = app.path().resource_dir()?.join("resources");
    if cfg!(debug_assertions) {
        if !bundled.join("host.mjs").is_file() {
            return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources"));
        }
    }
    Ok(bundled)
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if cfg!(debug_assertions) {
        if let Some(path) = std::env::var_os("CODEXHUD_DESKTOP_DATA_DIR") {
            let path = PathBuf::from(path);
            if !path.is_absolute() {
                return Err("Desktop data directory must be absolute".into());
            }
            return Ok(path);
        }
    }
    Ok(app.path().app_local_data_dir()?)
}

fn start_host(app: &AppHandle) -> Result<Host, Box<dyn std::error::Error>> {
    let data = data_dir(app)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(&data)?;
    }
    #[cfg(not(unix))]
    fs::create_dir_all(&data)?;
    let mut lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(data.join("host.lock"))?;
    if FileExt::try_lock_exclusive(&lock).is_err() {
        let replace = cfg!(debug_assertions)
            && matches!(
                std::env::var("CODEXHUD_REPLACE_RUNNING").ok().as_deref(),
                Some("1" | "true")
            );
        let mut acquired = false;
        if replace {
            let mut pid_buf = String::new();
            let _ = lock.seek(SeekFrom::Start(0));
            let _ = lock.read_to_string(&mut pid_buf);
            if let Ok(old_pid) = pid_buf.trim().parse::<u32>() {
                if old_pid > 0 && old_pid != std::process::id() {
                    #[cfg(unix)]
                    {
                        let _ = Command::new("kill")
                            .args(["-TERM", &old_pid.to_string()])
                            .status();
                    }
                }
            }
            for _ in 0..30 {
                std::thread::sleep(Duration::from_millis(100));
                if FileExt::try_lock_exclusive(&lock).is_ok() {
                    acquired = true;
                    break;
                }
            }
        }
        if !acquired {
            return Err("CodexHUD is already running".into());
        }
    }
    let _ = lock.set_len(0);
    let _ = lock.seek(SeekFrom::Start(0));
    let _ = write!(lock, "{}", std::process::id());
    let _ = lock.flush();
    let node = if cfg!(windows) { "node.exe" } else { "node" };
    let dir = resources(app)?;
    let capability = format!("{}{}", uuid::Uuid::new_v4(), uuid::Uuid::new_v4());
    let mut command = Command::new(dir.join(node));
    command
        .arg(dir.join("host.mjs"))
        .env("CODEXHUD_LOCAL_KEY", &capability)
        .env("CODEXHUD_DATA_DIR", data)
        .env("CODEXHUD_PARENT_PIPE", "1")
        .env(
            "CODEXHUD_ALLOW_HTTP",
            if cfg!(debug_assertions) { "1" } else { "0" },
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.spawn()?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Unable to read the local runtime")?;
    let (send, receive) = mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let mut lines = BufReader::new(stdout).lines();
        let _ = send.send(lines.next());
        for _ in lines {}
    });
    let port = receive
        .recv_timeout(Duration::from_secs(12))
        .ok()
        .flatten()
        .and_then(Result::ok)
        .and_then(|line| serde_json::from_str::<Value>(&line).ok())
        .and_then(|value| value["port"].as_u64())
        .filter(|p| (1..=65535).contains(p));
    let Some(port) = port else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("The local runtime did not start. Check staged sidecar resources.".into());
    };
    Ok(Host {
        child: Mutex::new(child),
        _lock: lock,
        endpoint: format!("http://127.0.0.1:{port}/command"),
        capability,
        http: reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(130))
            .build()?,
    })
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct WorkbenchSize {
    width: f64,
    height: f64,
}

struct WorkbenchGeometry {
    file: PathBuf,
    size: Mutex<Option<WorkbenchSize>>,
}

impl WorkbenchGeometry {
    fn load(file: PathBuf) -> Self {
        let saved = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<WorkbenchSize>(&bytes).ok())
            .filter(|s| {
                s.width.is_finite() && s.height.is_finite() && s.width > 0.0 && s.height > 0.0
            });
        Self {
            file,
            size: Mutex::new(saved),
        }
    }

    fn restore(&self, window: &WebviewWindow) {
        let saved = self.size.lock().ok().and_then(|size| *size);
        if let Some(saved) = saved {
            let mut size = LogicalSize::new(saved.width, saved.height);
            if let Ok(Some(monitor)) = window.current_monitor().and_then(|m| {
                if m.is_some() {
                    Ok(m)
                } else {
                    window.primary_monitor()
                }
            }) {
                let area = monitor
                    .work_area()
                    .size
                    .to_logical::<f64>(monitor.scale_factor());
                size.width = size.width.min(area.width);
                size.height = size.height.min(area.height);
            }
            let _ = window.set_size(size).and_then(|_| window.center());
        }
    }

    fn save(&self) -> std::io::Result<()> {
        if let Ok(saved) = self.size.lock() {
            if let Some(size) = *saved {
                let temporary = self.file.with_extension("tmp");
                fs::write(&temporary, serde_json::to_vec(&size)?)?;
                fs::rename(temporary, &self.file)?;
            }
        }
        Ok(())
    }
}

#[tauri::command]
fn open_workspace_folder(window: WebviewWindow, path: PathBuf) -> Result<(), String> {
    if window.label() != "main" || !path.is_absolute() || !path.is_dir() {
        return Err("项目目录不可用".into());
    }
    window
        .opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn reveal_workspace_file(window: WebviewWindow, path: PathBuf) -> Result<(), String> {
    if window.label() != "main" || !path.is_absolute() || !path.is_file() {
        return Err("项目文件不可用".into());
    }
    window
        .opener()
        .reveal_item_in_dir(path)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_game_preview(
    window: WebviewWindow,
    url: tauri::Url,
    app: Option<String>,
) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
    {
        return Err("此链接无法打开".into());
    }
    let app = app.filter(|name| matches!(name.as_str(), "Google Chrome" | "chrome" | "google-chrome"));
    window
        .opener()
        .open_url(url.as_str(), app.as_deref())
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn open_chat_link(window: WebviewWindow, url: tauri::Url) -> Result<(), String> {
    if window.label() != "main"
        || !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
    {
        return Err("此链接无法打开".into());
    }
    window
        .opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|error| error.to_string())
}

#[tauri::command]
async fn local(
    window: WebviewWindow,
    host: State<'_, Host>,
    command: Value,
) -> Result<Value, String> {
    let method = command.get("method").and_then(Value::as_str);
    let allowed = match window.label() {
        "main" => true,
        "island" => matches!(
            method,
            Some("state" | "decide" | "agent.refresh" | "usage.history" | "send" | "replyNative")
        ),
        "island-composer" => matches!(method, Some("send" | "replyNative")),
        _ => false,
    };
    if !allowed {
        return Err("This window cannot perform the action".into());
    }
    let mut req = host
        .http
        .post(&host.endpoint)
        .header("x-codexhud-key", &host.capability)
        .json(&command);
    if matches!(method, Some("games.publish" | "games.scan" | "games.pack")) {
        req = req.timeout(Duration::from_secs(3600));
    }
    let response = req
        .send()
        .await
        .map_err(|_| "Local agent runtime disconnected".to_string())?;
    let status = response.status();
    let result: Value = response
        .json()
        .await
        .map_err(|_| "Invalid response from local runtime".to_string())?;
    if status.is_success() {
        Ok(result)
    } else {
        Err(result["error"]
            .as_str()
            .unwrap_or("Command failed")
            .to_string())
    }
}

const ISLAND_COMPACT_HEIGHT: f64 = 34.0;
const ISLAND_INITIAL_WIDTH: f64 = 264.0;
const ISLAND_GLASS_EXPANDED_RADIUS: f64 = 26.0;
const ISLAND_GLASS_MAX_LIP: f64 = 16.0;

/// 对齐 QuotaView `IslandNotchShape.lipWidth(for:in:)`：
/// 展开态 bottomRadius = 26 时最大内缩 16pt，为左右 G2 连续凹弧纯黑双耳留出精确空间。
fn island_glass_lip(width: f64, height: f64) -> f64 {
    (ISLAND_GLASS_EXPANDED_RADIUS * 2.0 / 3.0)
        .min(ISLAND_GLASS_MAX_LIP)
        .min(width / 6.0)
        .min(height / 3.0)
        .max(0.0)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum AppTheme {
    Dark,
    Light,
    Glass,
}

impl Default for AppTheme {
    fn default() -> Self {
        Self::Dark
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
struct StoredAppearance {
    theme: AppTheme,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppearanceSyncEvent {
    theme: AppTheme,
    accent: Option<String>,
    contrast: Option<u8>,
    reduce_motion: Option<bool>,
}

struct AppAppearance {
    file: PathBuf,
    theme: Mutex<AppTheme>,
    main_applied: Mutex<Option<AppTheme>>,
    island_applied: Mutex<Option<(bool, u32)>>,
}

#[cfg(target_os = "macos")]
mod macos_glass_mask {
    use std::ffi::{c_char, c_void};

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct CGPoint {
        pub x: f64,
        pub y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct CGSize {
        pub width: f64,
        pub height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct CGRect {
        pub origin: CGPoint,
        pub size: CGSize,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPathCreateMutable() -> *mut c_void;
        fn CGPathMoveToPoint(path: *mut c_void, m: *const c_void, x: f64, y: f64);
        fn CGPathAddLineToPoint(path: *mut c_void, m: *const c_void, x: f64, y: f64);
        fn CGPathAddCurveToPoint(
            path: *mut c_void,
            m: *const c_void,
            cp1x: f64,
            cp1y: f64,
            cp2x: f64,
            cp2y: f64,
            x: f64,
            y: f64,
        );
        fn CGPathCloseSubpath(path: *mut c_void);
        fn CGPathRelease(path: *const c_void);
    }

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    #[inline]
    unsafe fn msg0_ptr(obj: *mut c_void, sel: *mut c_void) -> *mut c_void {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel)
    }

    #[inline]
    unsafe fn msg1_ptr(obj: *mut c_void, sel: *mut c_void, arg: *mut c_void) {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg);
    }

    #[inline]
    unsafe fn msg1_bool(obj: *mut c_void, sel: *mut c_void, arg: bool) {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, bool) =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg);
    }

    #[inline]
    unsafe fn msg1_rect(obj: *mut c_void, sel: *mut c_void, arg: CGRect) {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, CGRect) =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg);
    }

    /// 构造与前端 SVG `fullNotchPath` 1:1 像素对齐的含双耳 G2 连续曲率 CGPath
    unsafe fn build_notch_cg_path(w: f64, h: f64, lip: f64, bottom_radius: f64, flipped: bool) -> *mut c_void {
        const K: f64 = 1.5286649465560913;
        const C1_LONG: f64 = 1.0884900093078613;
        const C2_LONG: f64 = 0.8684070110321045;
        const P1_SHORT: f64 = 0.07491140067577362;
        const P1_LONG: f64 = 0.6314939856529236;
        const MID_SHORT: f64 = 0.16906000673770905;
        const MID_LONG: f64 = 0.3728240132331848;

        let map_y = |y: f64| if flipped { y } else { h - y };
        let path = CGPathCreateMutable();
        if path.is_null() {
            return path;
        }

        let add_corner = |vx: f64, vy: f64, ex: f64, ey: f64, ox: f64, oy: f64, r: f64| {
            let pt = |u: f64, v: f64| {
                (
                    vx + (ex * v + ox * u) * r,
                    map_y(vy + (ey * v + oy * u) * r),
                )
            };
            let (c1x, c1y) = pt(0.0, C1_LONG);
            let (c2x, c2y) = pt(0.0, C2_LONG);
            let (p1x, p1y) = pt(P1_SHORT, P1_LONG);
            CGPathAddCurveToPoint(path, std::ptr::null(), c1x, c1y, c2x, c2y, p1x, p1y);

            let (m1x, m1y) = pt(MID_SHORT, MID_LONG);
            let (m2x, m2y) = pt(MID_LONG, MID_SHORT);
            let (p2x, p2y) = pt(P1_LONG, P1_SHORT);
            CGPathAddCurveToPoint(path, std::ptr::null(), m1x, m1y, m2x, m2y, p2x, p2y);

            let (c3x, c3y) = pt(C2_LONG, 0.0);
            let (c4x, c4y) = pt(C1_LONG, 0.0);
            let (endx, endy) = pt(K, 0.0);
            CGPathAddCurveToPoint(path, std::ptr::null(), c3x, c3y, c4x, c4y, endx, endy);
        };

        let lip_radius = lip / K;
        let max_r = ((w - lip * 2.0) / (2.0 * K)).max(0.0).min((h / K).max(0.0));
        let r = bottom_radius.min(max_r);
        let ext = r * K;

        // 顺时针一圈：左上耳尖 -> 右上耳尖 -> 右凹弧耳 -> 右边 -> 右下圆角 -> 底边 -> 左下圆角 -> 左边 -> 左凹弧耳
        CGPathMoveToPoint(path, std::ptr::null(), 0.0, map_y(0.0));
        CGPathAddLineToPoint(path, std::ptr::null(), w, map_y(0.0));
        add_corner(w - lip, 0.0, 1.0, 0.0, 0.0, 1.0, lip_radius);
        CGPathAddLineToPoint(path, std::ptr::null(), w - lip, map_y(h - ext));
        add_corner(w - lip, h, 0.0, -1.0, -1.0, 0.0, r);
        CGPathAddLineToPoint(path, std::ptr::null(), lip + ext, map_y(h));
        add_corner(lip, h, 1.0, 0.0, 0.0, -1.0, r);
        CGPathAddLineToPoint(path, std::ptr::null(), lip, map_y(lip));
        add_corner(lip, 0.0, 0.0, 1.0, -1.0, 0.0, lip_radius);
        CGPathCloseSubpath(path);
        path
    }

    pub unsafe fn set_notch_mask(
        content_view: *mut c_void,
        w: f64,
        h: f64,
        lip: f64,
        bottom_radius: f64,
        flipped: bool,
    ) {
        let sel_wants = sel_registerName(b"setWantsLayer:\0".as_ptr() as *const c_char);
        msg1_bool(content_view, sel_wants, true);
        let sel_layer = sel_registerName(b"layer\0".as_ptr() as *const c_char);
        let layer = msg0_ptr(content_view, sel_layer);
        if layer.is_null() {
            return;
        }
        let sel_set_mask = sel_registerName(b"setMask:\0".as_ptr() as *const c_char);
        if w <= lip * 2.0 || h <= 0.0 {
            msg1_ptr(layer, sel_set_mask, std::ptr::null_mut());
            return;
        }
        let shape_cls = objc_getClass(b"CAShapeLayer\0".as_ptr() as *const c_char);
        if shape_cls.is_null() {
            return;
        }
        let shape = msg0_ptr(shape_cls, sel_layer);
        if shape.is_null() {
            return;
        }
        let sel_set_frame = sel_registerName(b"setFrame:\0".as_ptr() as *const c_char);
        msg1_rect(
            shape,
            sel_set_frame,
            CGRect {
                origin: CGPoint { x: 0.0, y: 0.0 },
                size: CGSize { width: w, height: h },
            },
        );
        let cg_path = build_notch_cg_path(w, h, lip, bottom_radius, flipped);
        if !cg_path.is_null() {
            let sel_set_path = sel_registerName(b"setPath:\0".as_ptr() as *const c_char);
            msg1_ptr(shape, sel_set_path, cg_path);
            CGPathRelease(cg_path);
            msg1_ptr(layer, sel_set_mask, shape);
        }
    }

    pub unsafe fn clear_mask(content_view: *mut c_void) {
        let sel_layer = sel_registerName(b"layer\0".as_ptr() as *const c_char);
        let layer = msg0_ptr(content_view, sel_layer);
        if !layer.is_null() {
            let sel_set_mask = sel_registerName(b"setMask:\0".as_ptr() as *const c_char);
            msg1_ptr(layer, sel_set_mask, std::ptr::null_mut());
        }
    }
}

#[cfg(target_os = "macos")]
fn inset_island_glass_view(window: &WebviewWindow, is_top: bool, enable_mask: bool) {
    use objc2_app_kit::{NSAutoresizingMaskOptions, NSWindow};
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let Ok(ns_win_ptr) = win.ns_window() else {
            return;
        };
        let native = unsafe { &*ns_win_ptr.cast::<NSWindow>() };
        let Some(content_view) = native.contentView() else {
            return;
        };
        let content_ptr = (&*content_view as *const objc2_app_kit::NSView) as *mut std::ffi::c_void;
        let bounds = content_view.bounds();

        if !enable_mask {
            content_view.setClipsToBounds(false);
            unsafe { macos_glass_mask::clear_mask(content_ptr) };
            return;
        }

        let subviews = content_view.subviews();
        let count = subviews.count();
        if count < 2 {
            return;
        }
        // 精准定位底层 NSGlassEffectView / NSVisualEffectView（兜底 index 0）
        let mut target = subviews.objectAtIndex(0);
        for i in 0..count {
            let view = subviews.objectAtIndex(i);
            let desc = format!("{:?}", view);
            if desc.contains("GlassEffect") || desc.contains("VisualEffect") {
                target = view;
                break;
            }
        }
        target.setAutoresizingMask(NSAutoresizingMaskOptions::empty());

        if is_top {
            // 双耳一体化液态玻璃：
            // 1. NSGlassEffectView 铺满全宽并向上超出 26pt，让主体与左右双耳全部拥有原生液态玻璃折射；
            // 2. 用与前端 SVG 1:1 像素对齐的含双耳 G2 连续曲率 CAShapeLayer 精确裁切 content_view.layer，
            //    镂空双耳外侧直角区域，实现主体+双耳无缝一体且完全透视下层的液态玻璃外框。
            content_view.setClipsToBounds(true);
            let lip = island_glass_lip(bounds.size.width, bounds.size.height);
            let top_overshoot = ISLAND_GLASS_EXPANDED_RADIUS.max(lip);
            let mut frame = bounds;
            frame.origin.x = 0.0;
            frame.size.width = bounds.size.width;
            frame.size.height = bounds.size.height + top_overshoot;
            frame.origin.y = if content_view.isFlipped() {
                -top_overshoot
            } else {
                0.0
            };
            target.setFrame(frame);
            unsafe {
                macos_glass_mask::set_notch_mask(
                    content_ptr,
                    bounds.size.width,
                    bounds.size.height,
                    lip,
                    ISLAND_GLASS_EXPANDED_RADIUS,
                    content_view.isFlipped(),
                );
            }
        } else {
            // 非贴顶边缘展开：全四角悬浮通透玻璃，清除双耳 mask
            content_view.setClipsToBounds(false);
            target.setFrame(bounds);
            unsafe { macos_glass_mask::clear_mask(content_ptr) };
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn inset_island_glass_view(_window: &WebviewWindow, _is_top: bool, _enable_mask: bool) {}

impl AppAppearance {
    fn load(file: PathBuf) -> Self {
        let saved = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<StoredAppearance>(&bytes).ok())
            .map(|s| s.theme)
            .unwrap_or_default();
        Self {
            file,
            theme: Mutex::new(saved),
            main_applied: Mutex::new(None),
            island_applied: Mutex::new(None),
        }
    }

    fn get(&self) -> AppTheme {
        self.theme.lock().map(|g| *g).unwrap_or_default()
    }

    fn set_and_save(&self, theme: AppTheme) -> std::io::Result<AppTheme> {
        let prev = {
            let mut guard = self.theme.lock().unwrap_or_else(|e| e.into_inner());
            let old = *guard;
            *guard = theme;
            old
        };
        if prev != theme || !self.file.is_file() {
            if let Some(parent) = self.file.parent() {
                fs::create_dir_all(parent)?;
            }
            let temporary = self.file.with_extension("tmp");
            fs::write(&temporary, serde_json::to_vec(&StoredAppearance { theme })?)?;
            fs::rename(temporary, &self.file)?;
        }
        Ok(prev)
    }

    fn apply_main(&self, window: &WebviewWindow, theme: AppTheme) {
        if let Ok(mut applied) = self.main_applied.lock() {
            if *applied == Some(theme) {
                return;
            }
            *applied = Some(theme);
        }
        match theme {
            AppTheme::Glass => {
                let _ = window.set_theme(Some(Theme::Dark));
                let _ = window.set_effects(
                    EffectsBuilder::new()
                        .effects([
                            Effect::LiquidGlassRegular,
                            Effect::HudWindow,
                            Effect::Acrylic,
                        ])
                        .state(EffectState::Active)
                        .color(Color(0, 0, 0, 28))
                        .build(),
                );
            }
            AppTheme::Light => {
                let _ = window.set_effects(None);
                let _ = window.set_theme(Some(Theme::Light));
            }
            AppTheme::Dark => {
                let _ = window.set_effects(None);
                let _ = window.set_theme(Some(Theme::Dark));
            }
        }
    }

    fn apply_island(&self, window: &WebviewWindow, theme: AppTheme, expanded: bool, edge: IslandEdge) {
        // 收起态始终关闭原生玻璃效果，避免 notchPath 双耳外侧露出半透明玻璃块
        let enable_glass = theme == AppTheme::Glass && expanded;
        let radius = if enable_glass {
            ISLAND_GLASS_EXPANDED_RADIUS
        } else {
            0.0
        };
        let key = (enable_glass, radius.round() as u32);
        let unchanged = if let Ok(mut applied) = self.island_applied.lock() {
            if *applied == Some(key) {
                true
            } else {
                *applied = Some(key);
                false
            }
        } else {
            false
        };
        if unchanged {
            inset_island_glass_view(window, edge == IslandEdge::Top, enable_glass);
            return;
        }
        let _ = window.set_theme(Some(Theme::Dark));
        if enable_glass {
            let _ = window.set_effects(
                EffectsBuilder::new()
                    .effects([
                        Effect::LiquidGlassClear,
                        Effect::HudWindow,
                        Effect::Acrylic,
                    ])
                    .state(EffectState::Active)
                    .radius(radius)
                    .build(),
            );
            inset_island_glass_view(window, edge == IslandEdge::Top, true);
        } else {
            let _ = window.set_effects(None);
            inset_island_glass_view(window, edge == IslandEdge::Top, false);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum IslandEdge {
    Top,
    Bottom,
    Left,
    Right,
}

impl Default for IslandEdge {
    fn default() -> Self {
        Self::Top
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
struct IslandAnchor {
    edge: IslandEdge,
    offset_ratio: f64,
    monitor_x: i32,
    monitor_y: i32,
}

impl Default for IslandAnchor {
    fn default() -> Self {
        Self {
            edge: IslandEdge::Top,
            offset_ratio: 0.5,
            monitor_x: 0,
            monitor_y: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, Serialize)]
struct IslandLayout {
    top_inset: f64,
    edge: IslandEdge,
}

struct IslandGeometry {
    file: PathBuf,
    anchor: Mutex<Option<IslandAnchor>>,
}

impl IslandGeometry {
    fn load(file: PathBuf) -> Self {
        let saved = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<IslandAnchor>(&bytes).ok())
            .filter(|a| a.offset_ratio.is_finite())
            .map(|mut a| {
                a.offset_ratio = a.offset_ratio.clamp(0.0, 1.0);
                a
            });
        Self {
            file,
            anchor: Mutex::new(saved),
        }
    }

    fn get(&self) -> Option<IslandAnchor> {
        self.anchor.lock().ok().and_then(|g| *g)
    }

    fn set_and_save(&self, anchor: Option<IslandAnchor>) -> std::io::Result<()> {
        if let Ok(mut guard) = self.anchor.lock() {
            *guard = anchor;
        }
        match anchor {
            Some(a) => {
                if let Some(parent) = self.file.parent() {
                    fs::create_dir_all(parent)?;
                }
                let temporary = self.file.with_extension("tmp");
                fs::write(&temporary, serde_json::to_vec(&a)?)?;
                fs::rename(temporary, &self.file)?;
            }
            None => {
                let _ = fs::remove_file(&self.file);
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy)]
struct IslandBounds {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
    logical_width: f64,
    logical_height: f64,
    scale: f64,
    expanded: bool,
    visible: bool,
    dragging: bool,
    drag_offset_x: f64,
    drag_offset_y: f64,
    edge: IslandEdge,
}

impl Default for IslandBounds {
    fn default() -> Self {
        Self {
            left: 0.0,
            top: 0.0,
            width: ISLAND_INITIAL_WIDTH,
            height: ISLAND_COMPACT_HEIGHT,
            logical_width: ISLAND_INITIAL_WIDTH,
            logical_height: ISLAND_COMPACT_HEIGHT,
            scale: 1.0,
            expanded: false,
            visible: true,
            dragging: false,
            drag_offset_x: 0.0,
            drag_offset_y: 0.0,
            edge: IslandEdge::Top,
        }
    }
}

struct IslandTracker {
    bounds: Arc<Mutex<IslandBounds>>,
    stop: Arc<AtomicBool>,
}

fn find_monitor_for_anchor(
    window: &WebviewWindow,
    anchor: Option<IslandAnchor>,
) -> Result<Option<tauri::Monitor>, tauri::Error> {
    if let Some(a) = anchor {
        if let Ok(monitors) = window.available_monitors() {
            if let Some(found) = monitors
                .into_iter()
                .find(|m| m.position().x == a.monitor_x && m.position().y == a.monitor_y)
            {
                return Ok(Some(found));
            }
        }
    }
    window
        .current_monitor()?
        .map_or_else(|| window.primary_monitor(), |m| Ok(Some(m)))
}

fn find_monitor_for_point(
    window: &WebviewWindow,
    px: f64,
    py: f64,
) -> Result<Option<tauri::Monitor>, tauri::Error> {
    if let Ok(monitors) = window.available_monitors() {
        for m in monitors {
            let pos = m.position();
            let size = m.size();
            let left = f64::from(pos.x);
            let top = f64::from(pos.y);
            let right = left + f64::from(size.width);
            let bottom = top + f64::from(size.height);
            if px >= left && px <= right && py >= top && py <= bottom {
                return Ok(Some(m));
            }
        }
    }
    window
        .current_monitor()?
        .map_or_else(|| window.primary_monitor(), |m| Ok(Some(m)))
}

fn effective_top_inset(edge: IslandEdge, raw_inset: f64, glass: bool) -> f64 {
    if edge == IslandEdge::Top && !glass {
        raw_inset
    } else {
        0.0
    }
}

fn snap_to_nearest_edge(
    cx: f64,
    cy: f64,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
    scale: f64,
    monitor_x: i32,
    monitor_y: i32,
) -> IslandAnchor {
    let w = (right - left).max(1.0);
    let h = (bottom - top).max(1.0);
    let dist_top = (cy - top).max(0.0);
    let dist_bottom = (bottom - cy).max(0.0);
    let dist_left = (cx - left).max(0.0);
    let dist_right = (right - cx).max(0.0);

    let mut edge = IslandEdge::Top;
    let mut min_dist = dist_top;
    if dist_bottom < min_dist {
        min_dist = dist_bottom;
        edge = IslandEdge::Bottom;
    }
    if dist_left < min_dist {
        min_dist = dist_left;
        edge = IslandEdge::Left;
    }
    if dist_right < min_dist {
        edge = IslandEdge::Right;
    }

    let mut offset_ratio = match edge {
        IslandEdge::Top | IslandEdge::Bottom => ((cx - left) / w).clamp(0.0, 1.0),
        IslandEdge::Left | IslandEdge::Right => ((cy - top) / h).clamp(0.0, 1.0),
    };

    // 顶部拖动靠近屏幕正中时，自动吸附到居中位置（贴合刘海屏）
    if edge == IslandEdge::Top && ((cx - (left + w * 0.5)).abs() <= 48.0 * scale) {
        offset_ratio = 0.5;
    }

    IslandAnchor {
        edge,
        offset_ratio,
        monitor_x,
        monitor_y,
    }
}

fn position_island(
    window: &WebviewWindow,
    bounds: &Mutex<IslandBounds>,
    anchor: Option<IslandAnchor>,
    raw_inset: f64,
    width: f64,
    height: f64,
    expanded: bool,
    glass: bool,
) -> Result<IslandLayout, tauri::Error> {
    let resolved_anchor = anchor.unwrap_or_default();
    let edge = resolved_anchor.edge;
    let top_inset = effective_top_inset(edge, raw_inset, glass);
    let total_height = height + top_inset;

    if let Ok(b) = bounds.lock() {
        if b.dragging {
            return Ok(IslandLayout {
                top_inset: effective_top_inset(b.edge, raw_inset, glass),
                edge: b.edge,
            });
        }
    }

    let monitor = find_monitor_for_anchor(window, anchor)?;
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let position = monitor.position();
        let work = monitor.work_area();
        let max_w = (f64::from(size.width) / scale - 24.0).max(160.0);
        let max_h = (f64::from(size.height) / scale * 0.72).max(140.0);
        let width = width.min(max_w);
        let total_height = total_height.min(max_h);
        let physical_width = (width * scale).round() as i32;
        let physical_height = (total_height * scale).round() as i32;
        let glass_edge_gap = if glass { (6.0 * scale).round() as i32 } else { 0 };

        let screen_left = position.x;
        let screen_right = position.x + size.width as i32;
        let work_left = work.position.x;
        let work_top = work.position.y;
        let work_right = work.position.x + work.size.width as i32;
        let work_bottom = work.position.y + work.size.height as i32;
        let ratio = resolved_anchor.offset_ratio.clamp(0.0, 1.0);

        let (left, top) = match edge {
            IslandEdge::Top => {
                let desired_x = screen_left as f64 + f64::from(size.width) * ratio
                    - f64::from(physical_width) * 0.5;
                let clamped_x = desired_x.round().clamp(
                    f64::from(screen_left),
                    f64::from((screen_right - physical_width).max(screen_left)),
                ) as i32;
                (clamped_x, position.y)
            }
            IslandEdge::Bottom => {
                let desired_x = work_left as f64 + f64::from(work.size.width) * ratio
                    - f64::from(physical_width) * 0.5;
                let clamped_x = desired_x.round().clamp(
                    f64::from(work_left + glass_edge_gap),
                    f64::from((work_right - physical_width - glass_edge_gap).max(work_left)),
                ) as i32;
                let y = (work_bottom - physical_height - glass_edge_gap).max(work_top);
                (clamped_x, y)
            }
            IslandEdge::Left => {
                let desired_y = work_top as f64 + f64::from(work.size.height) * ratio
                    - f64::from(physical_height) * 0.5;
                let clamped_y = desired_y.round().clamp(
                    f64::from(work_top + glass_edge_gap),
                    f64::from((work_bottom - physical_height - glass_edge_gap).max(work_top)),
                ) as i32;
                (work_left + glass_edge_gap, clamped_y)
            }
            IslandEdge::Right => {
                let desired_y = work_top as f64 + f64::from(work.size.height) * ratio
                    - f64::from(physical_height) * 0.5;
                let clamped_y = desired_y.round().clamp(
                    f64::from(work_top + glass_edge_gap),
                    f64::from((work_bottom - physical_height - glass_edge_gap).max(work_top)),
                ) as i32;
                let x = (work_right - physical_width - glass_edge_gap).max(work_left);
                (x, clamped_y)
            }
        };

        window.set_size(tauri::LogicalSize::new(width, total_height))?;
        window.set_position(PhysicalPosition::new(left, top))?;
        if glass && expanded {
            inset_island_glass_view(window, edge == IslandEdge::Top, true);
        } else {
            inset_island_glass_view(window, edge == IslandEdge::Top, false);
        }
        if let Ok(mut b) = bounds.lock() {
            b.left = f64::from(left);
            b.top = f64::from(top);
            b.width = f64::from(physical_width);
            b.height = f64::from(physical_height);
            b.logical_width = width;
            b.logical_height = height;
            b.scale = scale;
            b.expanded = expanded;
            b.edge = edge;
        }
    }
    Ok(IslandLayout { top_inset, edge })
}

/// 跨平台原生指针追踪线程（参考 agent-hud-open 原生 hover 架构）：
/// 1) 常规态：在非激活悬浮窗口下轮询全局指针坐标精确判定进出；
/// 2) 拖动中：每 16ms 跟随全局指针实时更新窗口位置，避免无焦点窗口丢 mousemove 帧。
fn spawn_island_hover_tracker(
    app: AppHandle,
    bounds: Arc<Mutex<IslandBounds>>,
    stop: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let mut last_inside: Option<bool> = None;
        while !stop.load(Ordering::Relaxed) {
            let snapshot = match bounds.lock() {
                Ok(guard) => *guard,
                Err(_) => break,
            };
            if !snapshot.visible {
                if last_inside == Some(true) {
                    if let Some(island) = app.get_webview_window("island") {
                        let _ = island.emit("island-hover", false);
                    }
                    last_inside = Some(false);
                }
                std::thread::sleep(Duration::from_millis(300));
                continue;
            }
            if snapshot.dragging {
                if let Ok(cursor) = app.cursor_position() {
                    let next_left = (cursor.x - snapshot.drag_offset_x).round();
                    let next_top = (cursor.y - snapshot.drag_offset_y).round();
                    if (next_left - snapshot.left).abs() >= 1.0
                        || (next_top - snapshot.top).abs() >= 1.0
                    {
                        if let Some(island) = app.get_webview_window("island") {
                            if island
                                .set_position(PhysicalPosition::new(
                                    next_left as i32,
                                    next_top as i32,
                                ))
                                .is_ok()
                            {
                                if let Ok(mut b) = bounds.lock() {
                                    if b.dragging {
                                        b.left = next_left;
                                        b.top = next_top;
                                    }
                                }
                            }
                        }
                    }
                }
                last_inside = Some(false);
                std::thread::sleep(Duration::from_millis(16));
                continue;
            }
            if let Ok(cursor) = app.cursor_position() {
                // 展开态四周留少量缓冲；收起态排除右侧外部独立运行 Logo 区域（42pt），避免鼠标移到运行球时误触展开灵动岛
                let pad_x = (if snapshot.expanded { 10.0 } else { 4.0 }) * snapshot.scale;
                let pad_y = (if snapshot.expanded { 12.0 } else { 5.0 }) * snapshot.scale;
                let right_exclude = if snapshot.expanded {
                    0.0
                } else {
                    42.0 * snapshot.scale
                };
                let inside = cursor.x >= snapshot.left - pad_x
                    && cursor.x <= snapshot.left + snapshot.width - right_exclude + pad_x
                    && cursor.y >= snapshot.top - pad_y
                    && cursor.y <= snapshot.top + snapshot.height + pad_y;
                if last_inside != Some(inside) {
                    if let Some(island) = app.get_webview_window("island") {
                        let _ = island.emit("island-hover", inside);
                    }
                    last_inside = Some(inside);
                }
            }
            std::thread::sleep(Duration::from_millis(35));
        }
    });
}

#[tauri::command]
fn island_size(
    window: WebviewWindow,
    inset: State<'_, IslandInset>,
    geometry: State<'_, IslandGeometry>,
    tracker: State<'_, IslandTracker>,
    appearance: State<'_, AppAppearance>,
    expanded: bool,
    agent_count: u32,
    has_approvals: bool,
    panel_width: Option<f64>,
    panel_height: Option<f64>,
) -> Result<IslandLayout, String> {
    if window.label() != "island" {
        return Err("Island window required".into());
    }
    let compact_width =
        44.0 + 26.0 * f64::from(agent_count.min(9)) + if has_approvals { 32.0 } else { 0.0 };
    let (width, height) = if expanded {
        let target_w = panel_width.unwrap_or(520.0).clamp(360.0, 720.0);
        let target_h = panel_height.unwrap_or(280.0).clamp(112.0, 620.0);
        (target_w, target_h)
    } else {
        let width = panel_width.unwrap_or(compact_width).clamp(144.0, 520.0);
        let approval_width = if has_approvals && panel_width.is_some() {
            32.0
        } else {
            0.0
        };
        (width + approval_width, ISLAND_COMPACT_HEIGHT)
    };
    let theme = appearance.get();
    let layout = position_island(
        &window,
        &tracker.bounds,
        geometry.get(),
        inset.0,
        width,
        height,
        expanded,
        theme == AppTheme::Glass,
    )
    .map_err(|e| e.to_string())?;
    appearance.apply_island(&window, theme, expanded, layout.edge);
    Ok(layout)
}

#[derive(Default)]
struct IslandTextFocus {
    lease_id: Mutex<Option<String>>,
    #[cfg(target_os = "macos")]
    previous_pid: Mutex<Option<i32>>,
}

#[cfg(target_os = "macos")]
mod macos_focus {
    use std::ffi::{c_char, c_void};

    #[link(name = "objc")]
    extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }

    unsafe fn msg0_ptr(obj: *mut c_void, sel: *mut c_void) -> *mut c_void {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel)
    }

    unsafe fn msg0_i32(obj: *mut c_void, sel: *mut c_void) -> i32 {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void) -> i32 =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel)
    }

    unsafe fn msg1_bool(obj: *mut c_void, sel: *mut c_void, arg: bool) {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, bool) =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg);
    }

    unsafe fn msg1_i32_ptr(obj: *mut c_void, sel: *mut c_void, arg: i32) -> *mut c_void {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, i32) -> *mut c_void =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg)
    }

    unsafe fn msg1_usize_bool(obj: *mut c_void, sel: *mut c_void, arg: usize) -> bool {
        let f: unsafe extern "C" fn(*mut c_void, *mut c_void, usize) -> bool =
            std::mem::transmute(objc_msgSend as *const ());
        f(obj, sel, arg)
    }

    /// 获取当前前台应用 PID（若为其他应用则返回 Some(pid)）
    pub unsafe fn frontmost_other_pid() -> Option<i32> {
        let ws_cls = objc_getClass(b"NSWorkspace\0".as_ptr() as *const c_char);
        if ws_cls.is_null() {
            return None;
        }
        let ws = msg0_ptr(ws_cls, sel_registerName(b"sharedWorkspace\0".as_ptr() as *const c_char));
        if ws.is_null() {
            return None;
        }
        let app = msg0_ptr(ws, sel_registerName(b"frontmostApplication\0".as_ptr() as *const c_char));
        if app.is_null() {
            return None;
        }
        let pid = msg0_i32(app, sel_registerName(b"processIdentifier\0".as_ptr() as *const c_char));
        let self_pid = std::process::id() as i32;
        if pid > 0 && pid != self_pid {
            Some(pid)
        } else {
            None
        }
    }

    /// 激活当前应用以便普通 NSWindow 灵动岛接收键盘与中文输入法事件（参考 agent-hud-open）
    pub unsafe fn activate_app() {
        let app_cls = objc_getClass(b"NSApplication\0".as_ptr() as *const c_char);
        if app_cls.is_null() {
            return;
        }
        let app = msg0_ptr(app_cls, sel_registerName(b"sharedApplication\0".as_ptr() as *const c_char));
        if !app.is_null() {
            msg1_bool(
                app,
                sel_registerName(b"activateIgnoringOtherApps:\0".as_ptr() as *const c_char),
                true,
            );
        }
    }

    /// 释放键盘焦点后，将前台激活态归还给之前的应用
    pub unsafe fn restore_frontmost_pid(pid: i32) {
        let cls = objc_getClass(b"NSRunningApplication\0".as_ptr() as *const c_char);
        if cls.is_null() {
            return;
        }
        let app = msg1_i32_ptr(
            cls,
            sel_registerName(b"runningApplicationWithProcessIdentifier:\0".as_ptr() as *const c_char),
            pid,
        );
        if !app.is_null() {
            let _ = msg1_usize_bool(
                app,
                sel_registerName(b"activateWithOptions:\0".as_ptr() as *const c_char),
                0,
            );
        }
    }
}

#[derive(Default)]
struct IslandComposerState {
    payload: Mutex<Option<serde_json::Value>>,
}

#[tauri::command]
fn get_island_composer_task(
    state: State<'_, IslandComposerState>,
) -> Option<serde_json::Value> {
    state.payload.lock().ok().and_then(|guard| guard.clone())
}

#[tauri::command]
fn close_island_composer(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("island-composer") {
        let _ = win.hide();
    }
    if let Some(island) = app.get_webview_window("island") {
        let _ = island.emit("island-composer-closed", ());
    }
    Ok(())
}

#[tauri::command]
fn open_island_composer(
    app: AppHandle,
    tracker: State<'_, IslandTracker>,
    composer_state: State<'_, IslandComposerState>,
    task: serde_json::Value,
) -> Result<(), String> {
    if let Ok(mut guard) = composer_state.payload.lock() {
        *guard = Some(task.clone());
    }

    const COMPOSER_W: f64 = 420.0;
    const COMPOSER_H: f64 = 204.0;

    let win = if let Some(existing) = app.get_webview_window("island-composer") {
        existing
    } else {
        let created = WebviewWindowBuilder::new(
            &app,
            "island-composer",
            WebviewUrl::App("index.html?composer=1".into()),
        )
        .title("CodexHUD Quick Reply")
        .inner_size(COMPOSER_W, COMPOSER_H)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(true)
        .focusable(true)
        .visible_on_all_workspaces(true)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

        let _ = created.set_theme(Some(Theme::Dark));
        let _ = created.set_effects(
            EffectsBuilder::new()
                .effects([
                    Effect::LiquidGlassClear,
                    Effect::HudWindow,
                    Effect::Acrylic,
                ])
                .state(EffectState::Active)
                .radius(20.0)
                .build(),
        );
        created
    };

    // 定位在灵动岛正下方（完全独立于灵动岛之外，留 12pt 呼吸间距）
    if let Ok(bounds) = tracker.bounds.lock() {
        let scale = if bounds.scale > 0.0 { bounds.scale } else { 1.0 };
        let w_phys = COMPOSER_W * scale;
        let h_phys = COMPOSER_H * scale;
        let gap_phys = 12.0 * scale;
        let center_x = bounds.left + bounds.width / 2.0;
        let mut x = (center_x - w_phys / 2.0).round();
        let mut y = (bounds.top + bounds.height + gap_phys).round();

        if let Some(monitor) = win
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| app.primary_monitor().ok().flatten())
        {
            let mpos = monitor.position();
            let msize = monitor.size();
            let min_x = mpos.x as f64 + 12.0 * scale;
            let max_x = (mpos.x as f64 + msize.width as f64 - w_phys - 12.0 * scale).max(min_x);
            let max_y = mpos.y as f64 + msize.height as f64 - h_phys - 16.0 * scale;
            x = x.clamp(min_x, max_x);
            if y > max_y {
                y = (bounds.top - h_phys - gap_phys).max(mpos.y as f64 + 16.0 * scale);
            }
        }
        let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
    }

    let _ = win.emit("island-composer-task", &task);
    let _ = win.show();
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
fn island_text_focus(
    window: WebviewWindow,
    focus_state: State<'_, IslandTextFocus>,
    active: bool,
    lease_id: Option<String>,
) -> Result<(), String> {
    if window.label() != "island" {
        return Err("Island window required".into());
    }
    let lease = lease_id.unwrap_or_else(|| "default".into());
    if active {
        if !window.is_visible().unwrap_or(false) {
            return Err("A hidden island cannot obtain keyboard focus".into());
        }
        if let Ok(mut current) = focus_state.lease_id.lock() {
            *current = Some(lease);
        }
        window.set_focusable(true).map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        {
            let prev_pid = unsafe { macos_focus::frontmost_other_pid() };
            if let Some(pid) = prev_pid {
                if let Ok(mut slot) = focus_state.previous_pid.lock() {
                    if slot.is_none() {
                        *slot = Some(pid);
                    }
                }
            }
            let win = window.clone();
            let _ = window.run_on_main_thread(move || {
                use objc2_app_kit::NSWindow;
                if let Ok(ptr) = win.ns_window() {
                    if !ptr.is_null() {
                        let native = unsafe { &*ptr.cast::<NSWindow>() };
                        native.makeKeyAndOrderFront(None);
                        unsafe { macos_focus::activate_app() };
                    }
                }
            });
        }
        let _ = window.set_focus();
        return Ok(());
    }

    if let Ok(mut current) = focus_state.lease_id.lock() {
        if current.as_deref() != Some(lease.as_str()) && lease != "force" {
            return Ok(());
        }
        *current = None;
    }

    #[cfg(target_os = "macos")]
    {
        let restore_pid = focus_state
            .previous_pid
            .lock()
            .ok()
            .and_then(|mut slot| slot.take());
        let win = window.clone();
        let _ = window.run_on_main_thread(move || {
            use objc2_app_kit::NSWindow;
            let mut was_key = false;
            if let Ok(ptr) = win.ns_window() {
                if !ptr.is_null() {
                    let native = unsafe { &*ptr.cast::<NSWindow>() };
                    was_key = native.isKeyWindow();
                    if was_key {
                        native.resignKeyWindow();
                    }
                }
            }
            if was_key {
                if let Some(pid) = restore_pid {
                    // 仅当本应用仍在最前台时才归还，避免覆盖用户主动切换的目标应用
                    let other_front = unsafe { macos_focus::frontmost_other_pid() };
                    if other_front.is_none() {
                        unsafe { macos_focus::restore_frontmost_pid(pid) };
                    }
                }
            }
        });
    }
    window.set_focusable(false).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn island_drag_start(
    app: AppHandle,
    window: WebviewWindow,
    tracker: State<'_, IslandTracker>,
) -> Result<(), String> {
    if window.label() != "island" {
        return Err("Island window required".into());
    }
    let cursor = app.cursor_position().map_err(|e| e.to_string())?;
    let pos = window.outer_position().map_err(|e| e.to_string())?;
    if let Ok(mut b) = tracker.bounds.lock() {
        b.left = f64::from(pos.x);
        b.top = f64::from(pos.y);
        b.drag_offset_x = (cursor.x - b.left).clamp(0.0, b.width.max(40.0));
        b.drag_offset_y = (cursor.y - b.top).clamp(0.0, b.height.max(24.0));
        b.dragging = true;
        b.expanded = false;
    }
    Ok(())
}

#[tauri::command]
fn island_drag_end(
    window: WebviewWindow,
    inset: State<'_, IslandInset>,
    geometry: State<'_, IslandGeometry>,
    tracker: State<'_, IslandTracker>,
    appearance: State<'_, AppAppearance>,
) -> Result<IslandLayout, String> {
    if window.label() != "island" {
        return Err("Island window required".into());
    }
    let snapshot = {
        let mut b = tracker
            .bounds
            .lock()
            .map_err(|_| "Island tracker unavailable".to_string())?;
        if let Ok(pos) = window.outer_position() {
            b.left = f64::from(pos.x);
            b.top = f64::from(pos.y);
        }
        b.dragging = false;
        *b
    };

    let cx = snapshot.left + snapshot.width * 0.5;
    let cy = snapshot.top + snapshot.height * 0.5;
    let monitor = find_monitor_for_point(&window, cx, cy).map_err(|e| e.to_string())?;
    let anchor = if let Some(m) = monitor {
        let pos = m.position();
        let size = m.size();
        let scale = m.scale_factor();
        snap_to_nearest_edge(
            cx,
            cy,
            f64::from(pos.x),
            f64::from(pos.y),
            f64::from(pos.x) + f64::from(size.width),
            f64::from(pos.y) + f64::from(size.height),
            scale,
            pos.x,
            pos.y,
        )
    } else {
        IslandAnchor::default()
    };

    geometry
        .set_and_save(Some(anchor))
        .map_err(|e| e.to_string())?;

    let theme = appearance.get();
    let layout = position_island(
        &window,
        &tracker.bounds,
        Some(anchor),
        inset.0,
        snapshot.logical_width,
        snapshot.logical_height,
        false,
        theme == AppTheme::Glass,
    )
    .map_err(|e| e.to_string())?;
    appearance.apply_island(&window, theme, false, layout.edge);
    Ok(layout)
}

#[tauri::command]
fn island_reset_position(
    app: AppHandle,
    window: WebviewWindow,
    inset: State<'_, IslandInset>,
    geometry: State<'_, IslandGeometry>,
    tracker: State<'_, IslandTracker>,
    appearance: State<'_, AppAppearance>,
) -> Result<IslandLayout, String> {
    if !matches!(window.label(), "main" | "island") {
        return Err("Unauthorized window".into());
    }
    geometry.set_and_save(None).map_err(|e| e.to_string())?;
    let island = app
        .get_webview_window("island")
        .ok_or("Island is unavailable")?;
    let snapshot = tracker.bounds.lock().map(|b| *b).unwrap_or_default();
    let theme = appearance.get();
    let layout = position_island(
        &island,
        &tracker.bounds,
        None,
        inset.0,
        snapshot.logical_width,
        snapshot.logical_height,
        snapshot.expanded,
        theme == AppTheme::Glass,
    )
    .map_err(|e| e.to_string())?;
    appearance.apply_island(&island, theme, snapshot.expanded, layout.edge);
    let _ = island.emit("island-layout", layout);
    Ok(layout)
}

#[tauri::command]
fn set_app_appearance(
    app: AppHandle,
    window: WebviewWindow,
    inset: State<'_, IslandInset>,
    geometry: State<'_, IslandGeometry>,
    tracker: State<'_, IslandTracker>,
    appearance: State<'_, AppAppearance>,
    theme: AppTheme,
    accent: Option<String>,
    contrast: Option<u8>,
    reduce_motion: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Workspace window required".into());
    }
    let prev = appearance
        .set_and_save(theme)
        .map_err(|e| e.to_string())?;
    appearance.apply_main(&window, theme);

    if let Some(island) = app.get_webview_window("island") {
        let snapshot = tracker.bounds.lock().map(|b| *b).unwrap_or_default();
        let mut current_edge = snapshot.edge;
        if (prev == AppTheme::Glass) != (theme == AppTheme::Glass) {
            if let Ok(layout) = position_island(
                &island,
                &tracker.bounds,
                geometry.get(),
                inset.0,
                snapshot.logical_width,
                snapshot.logical_height,
                snapshot.expanded,
                theme == AppTheme::Glass,
            ) {
                current_edge = layout.edge;
                let _ = island.emit("island-layout", layout);
            }
        }
        appearance.apply_island(&island, theme, snapshot.expanded, current_edge);
        let _ = island.emit(
            "appearance-changed",
            AppearanceSyncEvent {
                theme,
                accent,
                contrast,
                reduce_motion,
            },
        );
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn island_autostart_plist_path() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME").ok_or("无法读取 HOME 目录")?;
    Ok(PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents")
        .join("com.codexhud.desktop.island.plist"))
}

#[cfg(target_os = "macos")]
fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

#[cfg(target_os = "macos")]
fn read_island_autostart() -> Result<bool, String> {
    Ok(island_autostart_plist_path()?.is_file())
}

#[cfg(target_os = "macos")]
fn write_island_autostart(enabled: bool) -> Result<bool, String> {
    let path = island_autostart_plist_path()?;
    if !enabled {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| format!("移除开机启动项失败: {e}"))?;
        }
        return Ok(false);
    }
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径: {e}"))?;
    let exe_str = exe.to_string_lossy();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建 LaunchAgents 目录失败: {e}"))?;
    }
    let plist = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.codexhud.desktop.island</string>
  <key>ProgramArguments</key>
  <array>
    <string>{}</string>
    <string>--island-only</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>ProcessType</key>
  <string>Interactive</string>
</dict>
</plist>
"#,
        xml_escape(&exe_str)
    );
    fs::write(&path, plist).map_err(|e| format!("写入开机启动项失败: {e}"))?;
    Ok(true)
}

#[cfg(target_os = "windows")]
fn read_island_autostart() -> Result<bool, String> {
    use std::os::windows::process::CommandExt;
    let status = Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            "/v",
            "CodexHUDIsland",
        ])
        .creation_flags(0x08000000)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("查询开机启动项失败: {e}"))?;
    Ok(status.success())
}

#[cfg(target_os = "windows")]
fn write_island_autostart(enabled: bool) -> Result<bool, String> {
    use std::os::windows::process::CommandExt;
    if !enabled {
        let _ = Command::new("reg")
            .args([
                "delete",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                "/v",
                "CodexHUDIsland",
                "/f",
            ])
            .creation_flags(0x08000000)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
        return Ok(false);
    }
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径: {e}"))?;
    let cmd = format!("\"{}\" --island-only", exe.to_string_lossy());
    let status = Command::new("reg")
        .args([
            "add",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            "/v",
            "CodexHUDIsland",
            "/t",
            "REG_SZ",
            "/d",
            &cmd,
            "/f",
        ])
        .creation_flags(0x08000000)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("写入开机启动项失败: {e}"))?;
    if !status.success() {
        return Err("写入 Windows 开机启动项失败".into());
    }
    Ok(true)
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn island_autostart_desktop_path() -> Result<PathBuf, String> {
    let base = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")))
        .ok_or("无法定位用户配置目录")?;
    Ok(base.join("autostart").join("codexhud-island.desktop"))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn read_island_autostart() -> Result<bool, String> {
    Ok(island_autostart_desktop_path()?.is_file())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn write_island_autostart(enabled: bool) -> Result<bool, String> {
    let path = island_autostart_desktop_path()?;
    if !enabled {
        if path.exists() {
            fs::remove_file(&path).map_err(|e| format!("移除开机启动项失败: {e}"))?;
        }
        return Ok(false);
    }
    let exe = std::env::current_exe().map_err(|e| format!("无法获取程序路径: {e}"))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建 autostart 目录失败: {e}"))?;
    }
    let desktop = format!(
        "[Desktop Entry]\nType=Application\nName=CodexHUD Island\nExec=\"{}\" --island-only\nX-GNOME-Autostart-enabled=true\n",
        exe.to_string_lossy()
    );
    fs::write(&path, desktop).map_err(|e| format!("写入开机启动项失败: {e}"))?;
    Ok(true)
}

#[tauri::command]
fn island_autostart_get(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Workspace window required".into());
    }
    read_island_autostart()
}

#[tauri::command]
fn island_autostart_set(window: WebviewWindow, enabled: bool) -> Result<bool, String> {
    if window.label() != "main" {
        return Err("Workspace window required".into());
    }
    write_island_autostart(enabled)
}

struct IslandInset(f64);

#[tauri::command]
fn open_workbench(
    app: AppHandle,
    session: Option<String>,
    tab: Option<String>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("Workspace window is closed")?;
    window
        .show()
        .and_then(|_| window.unminimize())
        .and_then(|_| window.set_focus())
        .map_err(|e| e.to_string())?;
    if let Some(session) = session {
        if uuid::Uuid::parse_str(&session).is_ok() {
            window
                .emit("open-session", session)
                .map_err(|e| e.to_string())?;
        }
    }
    if let Some(tab) = tab {
        if matches!(
            tab.as_str(),
            "chat" | "general" | "agents" | "devices" | "usage"
        ) {
            window.emit("open-view", tab).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
fn island_visibility(
    app: AppHandle,
    window: WebviewWindow,
    tracker: State<'_, IslandTracker>,
    visible: bool,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Workspace window required".into());
    }
    let island = app
        .get_webview_window("island")
        .ok_or("Island is unavailable")?;
    if let Ok(mut b) = tracker.bounds.lock() {
        b.visible = visible;
    }
    if visible {
        island.show()
    } else {
        island.hide()
    }
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
fn native_island(window: &WebviewWindow) -> Result<f64, tauri::Error> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };
    let hwnd = window.hwnd()?.0;
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        SetWindowLongPtrW(
            hwnd,
            GWL_EXSTYLE,
            style | WS_EX_NOACTIVATE as isize | WS_EX_TOOLWINDOW as isize,
        );
    }
    Ok(0.0)
}
#[cfg(target_os = "macos")]
fn native_island(window: &WebviewWindow) -> Result<f64, tauri::Error> {
    use objc2_app_kit::{NSStatusWindowLevel, NSWindow};

    // Setup runs on the main thread and the Tauri window owns the NSWindow.
    let native = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    native.setLevel(NSStatusWindowLevel);
    Ok(native
        .screen()
        .map_or(0.0, |screen| screen.safeAreaInsets().top))
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn native_island(_: &WebviewWindow) -> Result<f64, tauri::Error> {
    Ok(0.0)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachmentPayload {
    name: String,
    path: String,
    size: u64,
    is_image: bool,
    mime_type: Option<String>,
    preview_data_url: Option<String>,
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() || byte == b'=' {
            continue;
        }
        let val = match byte {
            b'A'..=b'Z' => (byte - b'A') as u32,
            b'a'..=b'z' => (byte - b'a' + 26) as u32,
            b'0'..=b'9' => (byte - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err("无效的附件编码内容".into()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

fn detect_image_mime(path: &std::path::Path, header: &[u8]) -> Option<&'static str> {
    if header.len() >= 8 && header[..8] == [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] {
        return Some("image/png");
    }
    if header.len() >= 3 && header[..3] == [0xff, 0xd8, 0xff] {
        return Some("image/jpeg");
    }
    if header.len() >= 6 && (&header[..6] == b"GIF87a" || &header[..6] == b"GIF89a") {
        return Some("image/gif");
    }
    if header.len() >= 12 && &header[..4] == b"RIFF" && &header[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        Some("bmp") => Some("image/bmp"),
        Some("svg") => Some("image/svg+xml"),
        Some("heic" | "heif") => Some("image/heic"),
        Some("tif" | "tiff") => Some("image/tiff"),
        Some("avif") => Some("image/avif"),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
fn transcode_image_jpeg_via_sips(
    path: &std::path::Path,
    max_dim: u32,
    quality: u32,
) -> Option<Vec<u8>> {
    let tmp_path = std::env::temp_dir().join(format!(
        "codexhud-thumb-{}.jpg",
        uuid::Uuid::new_v4()
    ));
    let status = Command::new("/usr/bin/sips")
        .args([
            "-Z",
            &max_dim.to_string(),
            "-s",
            "format",
            "jpeg",
            "-s",
            "formatOptions",
            &quality.to_string(),
        ])
        .arg(path)
        .arg("--out")
        .arg(&tmp_path)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()?;
    let bytes = if status.success() {
        fs::read(&tmp_path).ok()
    } else {
        None
    };
    let _ = fs::remove_file(&tmp_path);
    bytes.filter(|b| !b.is_empty())
}

#[cfg(not(target_os = "macos"))]
fn transcode_image_jpeg_via_sips(
    _path: &std::path::Path,
    _max_dim: u32,
    _quality: u32,
) -> Option<Vec<u8>> {
    None
}

fn build_attachment_payload(path: &std::path::Path) -> Option<AttachmentPayload> {
    let canonical = fs::canonicalize(path).ok()?;
    let meta = fs::metadata(&canonical).ok()?;
    if !meta.is_file() {
        return None;
    }
    let size = meta.len();
    let name = canonical
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| "file".to_string());
    let mut header = [0u8; 32];
    let head_len = fs::File::open(&canonical)
        .ok()
        .and_then(|mut f| std::io::Read::read(&mut f, &mut header).ok())
        .unwrap_or(0);
    let image_mime = detect_image_mime(&canonical, &header[..head_len]);
    let is_image = image_mime.is_some();
    // 始终生成轻量缩略图 data URL，避免 >4 MiB 截图或 HEIC/TIFF 返回空缩略图导致聊天方格只显示占位符
    let preview_data_url = if let Some(mime) = image_mime {
        let web_native = matches!(
            mime,
            "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml"
        );
        if size > 0 && size <= 256 * 1024 && web_native {
            fs::read(&canonical)
                .ok()
                .map(|bytes| format!("data:{};base64,{}", mime, encode_base64(&bytes)))
        } else if mime != "image/svg+xml" {
            transcode_image_jpeg_via_sips(&canonical, 360, 78)
                .map(|bytes| format!("data:image/jpeg;base64,{}", encode_base64(&bytes)))
                .or_else(|| {
                    if size > 0 && size <= 16 * 1024 * 1024 && web_native {
                        fs::read(&canonical)
                            .ok()
                            .map(|bytes| format!("data:{};base64,{}", mime, encode_base64(&bytes)))
                    } else {
                        None
                    }
                })
        } else if size > 0 && size <= 2 * 1024 * 1024 {
            fs::read(&canonical)
                .ok()
                .map(|bytes| format!("data:{};base64,{}", mime, encode_base64(&bytes)))
        } else {
            None
        }
    } else {
        None
    };
    Some(AttachmentPayload {
        name,
        path: canonical.to_string_lossy().to_string(),
        size,
        is_image,
        mime_type: image_mime.map(|s| s.to_string()),
        preview_data_url,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachmentPreviewPayload {
    kind: String, // "image" | "video" | "audio" | "pdf" | "text" | "binary"
    name: String,
    path: String,
    size: u64,
    mime_type: Option<String>,
    data_url: Option<String>,
    content: Option<String>,
    truncated: bool,
    too_large: bool,
}

fn detect_attachment_mime(ext: &str) -> (&'static str, Option<&'static str>) {
    match ext {
        "png" => ("image", Some("image/png")),
        "jpg" | "jpeg" => ("image", Some("image/jpeg")),
        "gif" => ("image", Some("image/gif")),
        "webp" => ("image", Some("image/webp")),
        "bmp" => ("image", Some("image/bmp")),
        "svg" => ("image", Some("image/svg+xml")),
        "ico" => ("image", Some("image/x-icon")),
        "avif" => ("image", Some("image/avif")),
        "heic" | "heif" => ("image", Some("image/heic")),
        "tif" | "tiff" => ("image", Some("image/tiff")),
        "mp4" | "m4v" => ("video", Some("video/mp4")),
        "webm" => ("video", Some("video/webm")),
        "mov" => ("video", Some("video/quicktime")),
        "ogv" => ("video", Some("video/ogg")),
        "mkv" => ("video", Some("video/x-matroska")),
        "mp3" => ("audio", Some("audio/mpeg")),
        "wav" => ("audio", Some("audio/wav")),
        "m4a" => ("audio", Some("audio/mp4")),
        "ogg" => ("audio", Some("audio/ogg")),
        "flac" => ("audio", Some("audio/flac")),
        "aac" => ("audio", Some("audio/aac")),
        "pdf" => ("pdf", Some("application/pdf")),
        _ => ("other", None),
    }
}

#[tauri::command]
fn read_attachment_preview(path: String) -> Result<AttachmentPreviewPayload, String> {
    let raw = PathBuf::from(path.trim());
    let canonical = fs::canonicalize(&raw).unwrap_or(raw);
    let meta = fs::metadata(&canonical).map_err(|e| format!("无法访问文件: {e}"))?;
    if !meta.is_file() {
        return Err("目标不是有效文件".into());
    }
    let size = meta.len();
    let name = canonical
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "file".to_string());
    let ext = canonical
        .extension()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let (detected_kind, detected_mime) = detect_attachment_mime(&ext);
    let canonical_str = canonical.to_string_lossy().to_string();

    if matches!(detected_kind, "image" | "video" | "audio" | "pdf") {
        // HEIC/TIFF 等非 WebView 原生图片格式，或超大图片，优先经 sips 转码为高清 JPEG 预览
        if detected_kind == "image"
            && (matches!(detected_mime, Some("image/heic" | "image/tiff"))
                || size > 20 * 1024 * 1024)
        {
            if let Some(jpeg) = transcode_image_jpeg_via_sips(&canonical, 2048, 86) {
                let data_url = format!("data:image/jpeg;base64,{}", encode_base64(&jpeg));
                return Ok(AttachmentPreviewPayload {
                    kind: "image".to_string(),
                    name,
                    path: canonical_str,
                    size,
                    mime_type: Some("image/jpeg".to_string()),
                    data_url: Some(data_url),
                    content: None,
                    truncated: false,
                    too_large: false,
                });
            }
        }
        let max_bytes: u64 = match detected_kind {
            "video" => 32 * 1024 * 1024,
            "image" | "audio" | "pdf" => 20 * 1024 * 1024,
            _ => 0,
        };
        if size > max_bytes {
            return Ok(AttachmentPreviewPayload {
                kind: detected_kind.to_string(),
                name,
                path: canonical_str,
                size,
                mime_type: detected_mime.map(|s| s.to_string()),
                data_url: None,
                content: None,
                truncated: false,
                too_large: true,
            });
        }
        let bytes = fs::read(&canonical).map_err(|e| format!("读取文件失败: {e}"))?;
        let mime = detected_mime.unwrap_or("application/octet-stream");
        let data_url = format!("data:{mime};base64,{}", encode_base64(&bytes));
        return Ok(AttachmentPreviewPayload {
            kind: detected_kind.to_string(),
            name,
            path: canonical_str,
            size,
            mime_type: Some(mime.to_string()),
            data_url: Some(data_url),
            content: None,
            truncated: false,
            too_large: false,
        });
    }

    // 尝试按 UTF-8 文本读取前 256 KB
    use std::io::Read;
    let file = fs::File::open(&canonical).map_err(|e| format!("打开文件失败: {e}"))?;
    let max_text: usize = 256 * 1024;
    let mut buf = Vec::with_capacity((size as usize).min(max_text + 1));
    file.take((max_text + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|e| format!("读取文件失败: {e}"))?;
    let truncated = buf.len() > max_text;
    if truncated {
        buf.truncate(max_text);
    }
    let has_nul = buf.iter().take(8192).any(|&b| b == 0);
    if !has_nul {
        if let Ok(text) = String::from_utf8(buf.clone()) {
            return Ok(AttachmentPreviewPayload {
                kind: "text".to_string(),
                name,
                path: canonical_str,
                size,
                mime_type: Some("text/plain".to_string()),
                data_url: None,
                content: Some(text),
                truncated,
                too_large: false,
            });
        }
        let lossy = String::from_utf8_lossy(&buf);
        let replacement_count = lossy.chars().filter(|&c| c == '\u{FFFD}').count();
        if replacement_count < 8 {
            return Ok(AttachmentPreviewPayload {
                kind: "text".to_string(),
                name,
                path: canonical_str,
                size,
                mime_type: Some("text/plain".to_string()),
                data_url: None,
                content: Some(lossy.into_owned()),
                truncated,
                too_large: false,
            });
        }
    }

    Ok(AttachmentPreviewPayload {
        kind: "binary".to_string(),
        name,
        path: canonical_str,
        size,
        mime_type: None,
        data_url: None,
        content: None,
        truncated: false,
        too_large: false,
    })
}

#[tauri::command]
fn inspect_attachment_paths(paths: Vec<String>) -> Vec<AttachmentPayload> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for raw in paths.into_iter().take(24) {
        let p = PathBuf::from(raw.trim());
        if let Some(payload) = build_attachment_payload(&p) {
            if seen.insert(payload.path.clone()) {
                out.push(payload);
            }
        }
    }
    out
}

#[tauri::command]
fn save_pasted_attachment(
    app: AppHandle,
    name: String,
    data_base64: String,
    mime_type: Option<String>,
) -> Result<AttachmentPayload, String> {
    let bytes = decode_base64(&data_base64)?;
    if bytes.is_empty() {
        return Err("附件内容为空".into());
    }
    if bytes.len() > 25 * 1024 * 1024 {
        return Err("单个附件不能超过 25 MB".into());
    }
    let dir = data_dir(&app)
        .map_err(|e| format!("无法获取数据目录: {e}"))?
        .join("attachments");
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建附件目录: {e}"))?;
    let sanitized: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') || !c.is_ascii() {
                c
            } else {
                '_'
            }
        })
        .collect();
    let mut file_name = sanitized.trim_matches('.').to_string();
    if file_name.is_empty() {
        let ext = match mime_type.as_deref() {
            Some("image/png") => "png",
            Some("image/jpeg") => "jpg",
            Some("image/gif") => "gif",
            Some("image/webp") => "webp",
            _ => "bin",
        };
        file_name = format!("attachment.{ext}");
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let short_id = &uuid::Uuid::new_v4().to_string()[..8];
    let target = dir.join(format!("{stamp}-{short_id}-{file_name}"));
    fs::write(&target, &bytes).map_err(|e| format!("保存附件失败: {e}"))?;
    build_attachment_payload(&target).ok_or_else(|| "无法读取已保存的附件".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WebviewSnapshotPayload {
    data_url: String,
    width: u32,
    height: u32,
}

#[cfg(target_os = "macos")]
extern "C" {
    fn codexhud_capture_wkwebview_rect(
        wkwebview_ptr: *mut std::ffi::c_void,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        cb: extern "C" fn(*const u8, usize, u32, u32, *mut std::ffi::c_void),
        ctx: *mut std::ffi::c_void,
    );
}

#[cfg(target_os = "macos")]
extern "C" fn on_wkwebview_snapshot(
    bytes: *const u8,
    len: usize,
    width: u32,
    height: u32,
    ctx: *mut std::ffi::c_void,
) {
    if ctx.is_null() {
        return;
    }
    let sender = unsafe { Box::from_raw(ctx as *mut mpsc::SyncSender<Option<(Vec<u8>, u32, u32)>>) };
    if bytes.is_null() || len == 0 || width == 0 || height == 0 {
        let _ = sender.send(None);
        return;
    }
    let slice = unsafe { std::slice::from_raw_parts(bytes, len) };
    let _ = sender.send(Some((slice.to_vec(), width, height)));
}

#[tauri::command]
async fn capture_webview_rect(
    window: WebviewWindow,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<WebviewSnapshotPayload, String> {
    if !x.is_finite() || !y.is_finite() || !width.is_finite() || !height.is_finite() || width <= 1.0 || height <= 1.0 {
        return Err("无效的截图区域尺寸".into());
    }
    #[cfg(target_os = "macos")]
    {
        let (tx, rx) = mpsc::sync_channel::<Option<(Vec<u8>, u32, u32)>>(1);
        let raw_ctx = Box::into_raw(Box::new(tx)) as usize;
        if let Err(err) = window.with_webview(move |webview| unsafe {
            codexhud_capture_wkwebview_rect(
                webview.inner(),
                x,
                y,
                width,
                height,
                on_wkwebview_snapshot,
                raw_ctx as *mut std::ffi::c_void,
            );
        }) {
            unsafe {
                drop(Box::from_raw(
                    raw_ctx as *mut mpsc::SyncSender<Option<(Vec<u8>, u32, u32)>>,
                ));
            }
            return Err(format!("无法访问原生 WebView: {err}"));
        }

        let captured = tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(Duration::from_secs(6)).ok().flatten()
        })
        .await
        .map_err(|e| format!("等待截图回调失败: {e}"))?;

        let (png_bytes, px_w, px_h) = captured.ok_or_else(|| "原生 WebView 截图返回空图像".to_string())?;
        return Ok(WebviewSnapshotPayload {
            data_url: format!("data:image/png;base64,{}", encode_base64(&png_bytes)),
            width: px_w,
            height: px_h,
        });
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, x, y, width, height);
        Err("NATIVE_SNAPSHOT_UNSUPPORTED".into())
    }
}

fn main() {
    let app = tauri::Builder::default()
        .manage(terminal::Terminals::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            local,
            island_size,
            island_drag_start,
            island_drag_end,
            island_reset_position,
            island_autostart_get,
            island_autostart_set,
            open_workbench,
            open_workspace_folder,
            reveal_workspace_file,
            open_chat_link,
            open_game_preview,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            island_visibility,
            island_text_focus,
            open_island_composer,
            close_island_composer,
            get_island_composer_task,
            set_app_appearance,
            inspect_attachment_paths,
            read_attachment_preview,
            save_pasted_attachment,
            capture_webview_rect
        ])
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            match event {
                WindowEvent::Resized(size) => {
                    if window.is_minimized().unwrap_or(false)
                        || window.is_maximized().unwrap_or(false)
                        || window.is_fullscreen().unwrap_or(false)
                    {
                        return;
                    }
                    if let (Some(geometry), Ok(scale)) = (
                        window.app_handle().try_state::<WorkbenchGeometry>(),
                        window.scale_factor(),
                    ) {
                        let size = size.to_logical::<f64>(scale);
                        if size.width > 0.0 && size.height > 0.0 {
                            if let Ok(mut saved) = geometry.size.lock() {
                                *saved = Some(WorkbenchSize {
                                    width: size.width,
                                    height: size.height,
                                });
                            }
                        }
                    }
                }
                WindowEvent::CloseRequested { api, .. } => {
                    if let Some(geometry) = window.app_handle().try_state::<WorkbenchGeometry>() {
                        let _ = geometry.save();
                    }
                    if let Some(island) = window.app_handle().get_webview_window("island") {
                        if island.is_visible().unwrap_or(false) {
                            api.prevent_close();
                            let _ = window.hide();
                        } else {
                            window.app_handle().exit(0);
                        }
                    }
                }
                _ => {}
            }
        })
        .setup(|app| {
            let island_only = std::env::args().any(|arg| arg == "--island-only");
            let app_data_dir = data_dir(app.handle())?;
            let host = match start_host(app.handle()) {
                Ok(host) => host,
                Err(err) if err.to_string().contains("CodexHUD is already running") => {
                    eprintln!(
                        "[CodexHUD] 检测到已有 CodexHUD 实例正在运行（已持有 {}）；避免重复启动。若需替换运行，请先退出旧实例或使用 ./scripts/pro.sh codex-hud-desktop。",
                        app_data_dir.join("host.lock").display()
                    );
                    #[cfg(target_os = "macos")]
                    if !island_only {
                        let _ = Command::new("open").args(["-a", "CodexHUD"]).spawn();
                    }
                    std::process::exit(0);
                }
                Err(err) => return Err(err),
            };
            app.manage(host);
            let appearance = AppAppearance::load(app_data_dir.join("appearance.json"));
            let initial_theme = appearance.get();
            let geometry = WorkbenchGeometry::load(app_data_dir.join("window-size.json"));
            if let Some(window) = app.get_webview_window("main") {
                geometry.restore(&window);
                appearance.apply_main(&window, initial_theme);
            }
            app.manage(geometry);
            let island_geometry = IslandGeometry::load(app_data_dir.join("island-position.json"));
            let initial_anchor = island_geometry.get();
            app.manage(island_geometry);
            let bounds = Arc::new(Mutex::new(IslandBounds::default()));
            let stop = Arc::new(AtomicBool::new(false));
            let island = WebviewWindowBuilder::new(
                app,
                "island",
                WebviewUrl::App("index.html?island=1".into()),
            )
            .title("CodexHUD Island")
            .inner_size(ISLAND_INITIAL_WIDTH, ISLAND_COMPACT_HEIGHT)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .resizable(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .focused(false)
            .focusable(false)
            .visible_on_all_workspaces(true)
            .visible(false)
            .build()?;
            let inset = native_island(&island)?;
            app.manage(IslandInset(inset));
            let initial_layout = position_island(
                &island,
                &bounds,
                initial_anchor,
                inset,
                ISLAND_INITIAL_WIDTH,
                ISLAND_COMPACT_HEIGHT,
                false,
                initial_theme == AppTheme::Glass,
            )?;
            appearance.apply_island(&island, initial_theme, false, initial_layout.edge);
            app.manage(appearance);
            island.show()?;
            spawn_island_hover_tracker(
                app.handle().clone(),
                Arc::clone(&bounds),
                Arc::clone(&stop),
            );
            app.manage(IslandTracker { bounds, stop });
            app.manage(IslandTextFocus::default());
            app.manage(IslandComposerState::default());
            if !island_only {
                if let Some(window) = app.get_webview_window("main") {
                    window.show()?;
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not launch CodexHUD");
    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            let _ = open_workbench(handle.clone(), None, None);
        }
        if let RunEvent::Exit = event {
            handle.state::<terminal::Terminals>().close_all();
            if let Some(geometry) = handle.try_state::<WorkbenchGeometry>() {
                let _ = geometry.save();
            }
            if let Some(tracker) = handle.try_state::<IslandTracker>() {
                tracker.stop.store(true, Ordering::Relaxed);
            }
            if let Some(host) = handle.try_state::<Host>() {
                if let Ok(mut child) = host.child.lock() {
                    drop(child.stdin.take());
                    for _ in 0..30 {
                        if child.try_wait().ok().flatten().is_some() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workbench_size_survives_restart_and_invalid_settings_use_default() {
        let dir = std::env::temp_dir().join(format!("codexhud-window-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("window-size.json");
        fs::write(&path, br#"{"width":-20,"height":760}"#).unwrap();
        let geometry = WorkbenchGeometry::load(path.clone());
        assert!(geometry.size.lock().unwrap().is_none());
        for (width, height) in [(1080.0, 630.0), (972.0, 684.0)] {
            *geometry.size.lock().unwrap() = Some(WorkbenchSize { width, height });
            geometry.save().unwrap();
            let restarted = WorkbenchGeometry::load(path.clone());
            let saved = restarted.size.lock().unwrap().unwrap();
            assert_eq!((saved.width, saved.height), (width, height));
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn island_anchor_persists_and_snaps_to_nearest_edge() {
        let dir = std::env::temp_dir().join(format!("codexhud-island-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("island-position.json");
        let geo = IslandGeometry::load(path.clone());
        assert!(geo.get().is_none());

        // 顶部靠近中心自动居中吸附
        let top_center = snap_to_nearest_edge(950.0, 20.0, 0.0, 0.0, 1920.0, 1080.0, 1.0, 0, 0);
        assert_eq!(top_center.edge, IslandEdge::Top);
        assert!((top_center.offset_ratio - 0.5).abs() < 1e-6);

        // 贴右侧边缘
        let right_edge = snap_to_nearest_edge(1890.0, 540.0, 0.0, 0.0, 1920.0, 1080.0, 1.0, 0, 0);
        assert_eq!(right_edge.edge, IslandEdge::Right);
        assert!((right_edge.offset_ratio - 0.5).abs() < 1e-6);

        // 持久化与重新加载
        geo.set_and_save(Some(right_edge)).unwrap();
        let reloaded = IslandGeometry::load(path.clone());
        let saved = reloaded.get().unwrap();
        assert_eq!(saved.edge, IslandEdge::Right);
        assert!((saved.offset_ratio - 0.5).abs() < 1e-6);

        // 重置位置
        reloaded.set_and_save(None).unwrap();
        assert!(IslandGeometry::load(path).get().is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn app_appearance_persists_glass_and_updates_top_inset() {
        let dir =
            std::env::temp_dir().join(format!("codexhud-appearance-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("appearance.json");
        let loaded = AppAppearance::load(path.clone());
        assert_eq!(loaded.get(), AppTheme::Dark);

        loaded.set_and_save(AppTheme::Glass).unwrap();
        let reloaded = AppAppearance::load(path.clone());
        assert_eq!(reloaded.get(), AppTheme::Glass);

        assert_eq!(effective_top_inset(IslandEdge::Top, 38.0, false), 38.0);
        assert_eq!(effective_top_inset(IslandEdge::Top, 38.0, true), 0.0);
        assert_eq!(effective_top_inset(IslandEdge::Bottom, 38.0, false), 0.0);

        fs::remove_dir_all(dir).unwrap();
    }
}
