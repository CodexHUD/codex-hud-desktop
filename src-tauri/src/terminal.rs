use portable_pty::{native_pty_system, Child, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{Read, Write},
    path::PathBuf,
    sync::{mpsc, Arc, Mutex},
};
use tauri::{ipc::Channel, State, WebviewWindow};
use uuid::Uuid;

#[derive(Clone, Default)]
pub(crate) struct Terminals(Arc<Mutex<HashMap<Uuid, Arc<Session>>>>);

struct Session {
    master: Mutex<Box<dyn MasterPty + Send>>,
    input: Mutex<Box<dyn Write + Send>>,
    child: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

struct StartedTerminal {
    session: Session,
    process: Box<dyn Child + Send + Sync>,
    reader: Box<dyn Read + Send>,
}

fn start_terminal(command: CommandBuilder, size: PtySize) -> Result<StartedTerminal, String> {
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|e| e.to_string())?;
    let reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = pair.master.take_writer().map_err(|e| e.to_string())?;
    let process = pair
        .slave
        .spawn_command(command)
        .map_err(|e| e.to_string())?;
    Ok(StartedTerminal {
        session: Session {
            master: Mutex::new(pair.master),
            input: Mutex::new(input),
            child: Mutex::new(process.clone_killer()),
        },
        process,
        reader,
    })
}

impl Session {
    fn stop(&self) {
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

impl Terminals {
    fn session(&self, id: Uuid) -> Result<Arc<Session>, String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .get(&id)
            .cloned()
            .ok_or_else(|| "终端会话已结束".into())
    }

    fn close(&self, id: Uuid) {
        let session = self
            .0
            .lock()
            .ok()
            .and_then(|mut terminals| terminals.remove(&id));
        if let Some(session) = session {
            session.stop();
        }
    }

    pub(crate) fn close_all(&self) {
        let sessions = self.0.lock().map(|mut active| std::mem::take(&mut *active));
        if let Ok(sessions) = sessions {
            for session in sessions.into_values() {
                session.stop();
            }
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum TerminalEvent {
    Output { bytes: Vec<u8> },
    Exit { code: Option<u32> },
}

fn dimensions(cols: u16, rows: u16) -> PtySize {
    PtySize {
        cols: cols.clamp(2, 1000),
        rows: rows.clamp(1, 500),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn workbench_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("仅工作台可访问终端".into())
    }
}

#[tauri::command]
pub(crate) async fn terminal_open(
    window: WebviewWindow,
    terminals: State<'_, Terminals>,
    path: PathBuf,
    cols: u16,
    rows: u16,
    output: Channel<TerminalEvent>,
) -> Result<Uuid, String> {
    workbench_only(&window)?;
    let terminals = terminals.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_absolute() || !path.is_dir() {
            return Err("项目目录不可用".into());
        }
        let mut active = terminals.0.lock().map_err(|e| e.to_string())?;
        if active.len() >= 12 {
            return Err("已达到工作台终端数量上限".into());
        }

        let mut command = CommandBuilder::new_default_prog();
        command.cwd(path);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let StartedTerminal {
            session,
            mut process,
            mut reader,
        } = start_terminal(command, dimensions(cols, rows))?;

        let id = Uuid::new_v4();
        active.insert(id, Arc::new(session));
        drop(active);

        let (done, exit_code) = mpsc::channel();
        let child_terminals = terminals.clone();
        std::thread::spawn(move || {
            let code = process.wait().ok().map(|status| status.exit_code());
            let finished = child_terminals
                .0
                .lock()
                .ok()
                .and_then(|mut active| active.remove(&id));
            drop(finished);
            let _ = done.send(code);
        });

        std::thread::spawn(move || {
            let mut buffer = [0; 8192];
            let mut connected = true;
            loop {
                let count = match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => count,
                    Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                };
                if connected
                    && output
                        .send(TerminalEvent::Output {
                            bytes: buffer[..count].to_vec(),
                        })
                        .is_err()
                {
                    connected = false;
                    if let Ok(session) = terminals.session(id) {
                        session.stop();
                    }
                }
            }
            let code = exit_code.recv().ok().flatten();
            let _ = output.send(TerminalEvent::Exit { code });
        });
        Ok(id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn terminal_write(
    window: WebviewWindow,
    terminals: State<'_, Terminals>,
    id: Uuid,
    data: String,
) -> Result<(), String> {
    workbench_only(&window)?;
    if data.len() > 256 * 1024 {
        return Err("单次终端输入过长".into());
    }
    let session = terminals.session(id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut input = session.input.lock().map_err(|e| e.to_string())?;
        input
            .write_all(data.as_bytes())
            .and_then(|_| input.flush())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn terminal_resize(
    window: WebviewWindow,
    terminals: State<'_, Terminals>,
    id: Uuid,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    workbench_only(&window)?;
    let session = terminals.session(id)?;
    let master = session.master.lock().map_err(|e| e.to_string())?;
    master
        .resize(dimensions(cols, rows))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) async fn terminal_close(
    window: WebviewWindow,
    terminals: State<'_, Terminals>,
    id: Uuid,
) -> Result<(), String> {
    workbench_only(&window)?;
    let terminals = terminals.inner().clone();
    tauri::async_runtime::spawn_blocking(move || terminals.close(id))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn project_shell_accepts_input_and_resizes_its_pty() {
        let cwd = std::env::current_dir().unwrap().canonicalize().unwrap();
        let mut command = CommandBuilder::new("/bin/sh");
        command.cwd(&cwd);
        let StartedTerminal {
            session,
            mut process,
            mut reader,
        } = start_terminal(command, dimensions(80, 24)).unwrap();
        session
            .master
            .lock()
            .unwrap()
            .resize(dimensions(92, 30))
            .unwrap();
        let (received, result) = mpsc::channel();
        std::thread::spawn(move || {
            let mut bytes = Vec::new();
            // Some Unix PTYs report EIO instead of EOF after the slave exits.
            let _ = reader.read_to_end(&mut bytes);
            let _ = received.send(String::from_utf8_lossy(&bytes).into_owned());
        });
        session
            .input
            .lock()
            .unwrap()
            .write_all(b"pwd; stty size; exit\n")
            .unwrap();
        let output = result.recv_timeout(Duration::from_secs(8));
        if output.is_err() {
            session.stop();
        }
        assert!(process.wait().unwrap().success());
        let output = output.unwrap();
        assert!(
            output.contains(&cwd.to_string_lossy().to_string()),
            "{output:?}"
        );
        assert!(
            output.lines().any(|line| line.trim() == "30 92"),
            "{output:?}"
        );
    }

    #[test]
    fn split_shells_keep_independent_input_and_output() {
        let cwd = std::env::current_dir().unwrap();
        let shells = [dimensions(45, 20), dimensions(41, 18)].map(|size| {
            let mut command = CommandBuilder::new("/bin/sh");
            command.cwd(&cwd);
            start_terminal(command, size).unwrap()
        });

        let running = shells
            .into_iter()
            .zip(["left-pane", "right-pane"])
            .map(
                |(
                    StartedTerminal {
                        session,
                        process,
                        mut reader,
                    },
                    marker,
                )| {
                    let (send, output) = mpsc::channel();
                    std::thread::spawn(move || {
                        let mut bytes = Vec::new();
                        let _ = reader.read_to_end(&mut bytes);
                        let _ = send.send(String::from_utf8_lossy(&bytes).into_owned());
                    });
                    let command = format!("printf '%s\\n' '{marker}'; exit\n");
                    session
                        .input
                        .lock()
                        .unwrap()
                        .write_all(command.as_bytes())
                        .unwrap();
                    (session, process, output, marker)
                },
            )
            .collect::<Vec<_>>();

        for (session, mut process, output, marker) in running {
            let text = output.recv_timeout(Duration::from_secs(8));
            if text.is_err() {
                session.stop();
            }
            assert!(process.wait().unwrap().success());
            let text = text.unwrap();
            let other = if marker == "left-pane" {
                "right-pane"
            } else {
                "left-pane"
            };
            assert!(text.contains(marker) && !text.contains(other), "{text:?}");
        }
    }
}
