#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use fs2::FileExt;
use serde_json::Value;
use std::{
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{mpsc, Mutex},
    time::Duration,
};
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, RunEvent, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};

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

fn start_host(app: &AppHandle) -> Result<Host, Box<dyn std::error::Error>> {
    let data = if cfg!(debug_assertions) {
        match std::env::var_os("CODEXHUD_DESKTOP_DATA_DIR") {
            Some(path) => {
                let path = PathBuf::from(path);
                if !path.is_absolute() {
                    return Err("Desktop data directory must be absolute".into());
                }
                path
            }
            None => app.path().app_local_data_dir()?,
        }
    } else {
        app.path().app_local_data_dir()?
    };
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

#[tauri::command]
async fn local(
    window: WebviewWindow,
    host: State<'_, Host>,
    command: Value,
) -> Result<Value, String> {
    let method = command.get("method").and_then(Value::as_str);
    if window.label() != "main"
        && (window.label() != "island" || !matches!(method, Some("state" | "decide")))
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

const ISLAND_COMPACT_HEIGHT: f64 = 32.0;
const ISLAND_INITIAL_WIDTH: f64 = 232.0;

fn position_island(window: &WebviewWindow, width: f64, height: f64) -> Result<(), tauri::Error> {
    let monitor = window.current_monitor()?.or(window.primary_monitor()?);
    if let Some(monitor) = monitor {
        let scale = monitor.scale_factor();
        let size = monitor.size();
        let position = monitor.position();
        let width = width.min(f64::from(size.width) / scale);
        let height = height.min(f64::from(size.height) / scale * 0.72);
        let physical_width = (width * scale).round() as i32;
        let left = position.x + (size.width as i32 - physical_width) / 2;
        window.set_size(tauri::LogicalSize::new(width, height))?;
        window.set_position(PhysicalPosition::new(left, position.y))?;
    }
    Ok(())
}

#[tauri::command]
fn island_size(
    window: WebviewWindow,
    inset: State<'_, IslandInset>,
    expanded: bool,
    agent_count: u32,
    has_approvals: bool,
) -> Result<f64, String> {
    if window.label() != "island" {
        return Err("Island window required".into());
    }
    let compact_width =
        16.0 + 24.0 * f64::from(agent_count.min(9)) + if has_approvals { 28.0 } else { 0.0 };
    let (width, height) = if expanded {
        (720.0, 448.0)
    } else {
        (compact_width.max(112.0), ISLAND_COMPACT_HEIGHT)
    };
    position_island(&window, width, height + inset.0).map_err(|e| e.to_string())?;
    Ok(inset.0)
}

struct IslandInset(f64);

#[tauri::command]
fn open_workbench(app: AppHandle, session: Option<String>) -> Result<(), String> {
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
    Ok(())
}

#[tauri::command]
fn island_visibility(app: AppHandle, window: WebviewWindow, visible: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Workspace window required".into());
    }
    let island = app
        .get_webview_window("island")
        .ok_or("Island is unavailable")?;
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
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            local,
            island_size,
            open_workbench,
            island_visibility
        ])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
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
            }
        })
        .setup(|app| {
            app.manage(start_host(app.handle())?);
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
            position_island(&island, ISLAND_INITIAL_WIDTH, ISLAND_COMPACT_HEIGHT + inset)?;
            island.show()?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("could not launch CodexHUD");
    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let RunEvent::Reopen { .. } = event {
            let _ = open_workbench(handle.clone(), None);
        }
        if let RunEvent::Exit = event {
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
