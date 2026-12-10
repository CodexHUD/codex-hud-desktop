#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod terminal;

use fs2::FileExt;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, RunEvent, State, WebviewUrl,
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
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(data.join("host.lock"))?;
    FileExt::try_lock_exclusive(&lock).map_err(|_| "CodexHUD is already running")?;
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
    if window.label() != "main"
        && (window.label() != "island"
            || !matches!(
                method,
                Some("state" | "decide" | "agent.refresh" | "usage.history")
            ))
    {
        return Err("This window cannot perform the action".into());
    }
    let response = host
        .http
        .post(&host.endpoint)
        .header("x-codexhud-key", &host.capability)
        .json(&command)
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

#[derive(Clone, Copy)]
struct IslandBounds {
    left: f64,
    top: f64,
    width: f64,
    height: f64,
    scale: f64,
    expanded: bool,
    visible: bool,
}

impl Default for IslandBounds {
    fn default() -> Self {
        Self {
            left: 0.0,
            top: 0.0,
            width: ISLAND_INITIAL_WIDTH,
            height: ISLAND_COMPACT_HEIGHT,
            scale: 1.0,
            expanded: false,
            visible: true,
        }
    }
}

struct IslandTracker {
    bounds: Arc<Mutex<IslandBounds>>,
    stop: Arc<AtomicBool>,
}

fn position_island(
    window: &WebviewWindow,
    bounds: &Mutex<IslandBounds>,
    width: f64,
    height: f64,
    expanded: bool,
) -> Result<(), tauri::Error> {
    let monitor = window.current_monitor()?.or(window.primary_monitor()?);
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let position = monitor.position();
        let max_w = (f64::from(size.width) / scale - 24.0).max(160.0);
        let max_h = (f64::from(size.height) / scale * 0.72).max(140.0);
        let width = width.min(max_w);
        let height = height.min(max_h);
        let physical_width = (width * scale).round() as i32;
        let physical_height = (height * scale).round();
        let left = position.x + (size.width as i32 - physical_width) / 2;
        window.set_size(tauri::LogicalSize::new(width, height))?;
        window.set_position(PhysicalPosition::new(left, position.y))?;
        if let Ok(mut b) = bounds.lock() {
            b.left = f64::from(left);
            b.top = f64::from(position.y);
            b.width = f64::from(physical_width);
            b.height = physical_height;
            b.scale = scale;
            b.expanded = expanded;
        }
    }
    Ok(())
}

/// 跨平台原生指针追踪线程（参考 agent-hud-open 原生 hover 架构）：
/// 在非激活悬浮窗口下，DOM mouseleave 不可靠，由 Rust 端轮询真实全局指针坐标精确判定进出。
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
            if let Ok(cursor) = app.cursor_position() {
                // 展开态四周留少量缓冲，避免鼠标贴近刘海圆角或边界微颤导致抖动闪烁
                let pad_x = (if snapshot.expanded { 10.0 } else { 4.0 }) * snapshot.scale;
                let pad_bottom = (if snapshot.expanded { 12.0 } else { 5.0 }) * snapshot.scale;
                let inside = cursor.x >= snapshot.left - pad_x
                    && cursor.x <= snapshot.left + snapshot.width + pad_x
                    && cursor.y >= snapshot.top - 4.0 * snapshot.scale
                    && cursor.y <= snapshot.top + snapshot.height + pad_bottom;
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
    tracker: State<'_, IslandTracker>,
    expanded: bool,
    agent_count: u32,
    has_approvals: bool,
    panel_width: Option<f64>,
    panel_height: Option<f64>,
) -> Result<f64, String> {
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
    position_island(&window, &tracker.bounds, width, height + inset.0, expanded)
        .map_err(|e| e.to_string())?;
    Ok(inset.0)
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

fn main() {
    let app = tauri::Builder::default()
        .manage(terminal::Terminals::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            local,
            island_size,
            open_workbench,
            open_workspace_folder,
            open_chat_link,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            island_visibility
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
                            #[cfg(target_os = "macos")]
                            let _ = window.hide();
                            #[cfg(not(target_os = "macos"))]
                            let _ = window.minimize();
                        } else {
                            window.app_handle().exit(0);
                        }
                    }
                }
                _ => {}
            }
        })
        .setup(|app| {
            app.manage(start_host(app.handle())?);
            let geometry =
                WorkbenchGeometry::load(data_dir(app.handle())?.join("window-size.json"));
            if let Some(window) = app.get_webview_window("main") {
                geometry.restore(&window);
            }
            app.manage(geometry);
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
            position_island(
                &island,
                &bounds,
                ISLAND_INITIAL_WIDTH,
                ISLAND_COMPACT_HEIGHT + inset,
                false,
            )?;
            island.show()?;
            spawn_island_hover_tracker(
                app.handle().clone(),
                Arc::clone(&bounds),
                Arc::clone(&stop),
            );
            app.manage(IslandTracker { bounds, stop });
            if let Some(window) = app.get_webview_window("main") {
                window.show()?;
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
}
