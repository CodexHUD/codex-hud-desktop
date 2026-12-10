import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { CloseIcon, RefreshIcon, TerminalIcon, TrashIcon } from "../icons";

type TerminalEvent =
  | { kind: "output"; bytes: number[] }
  | { kind: "exit"; code: number | null };

export default function ProjectTerminal({
  path,
  name,
  visible,
  onHide,
  onClose,
}: {
  path: string;
  name: string;
  visible: boolean;
  onHide: () => void;
  onClose: () => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>(null);
  const [generation, setGeneration] = useState(0);
  const [status, setStatus] = useState<"starting" | "running" | "closed">(
    "starting",
  );

  useEffect(() => {
    const element = surface.current;
    if (!element) return;
    const fit = new FitAddon();
    const term = new Terminal({
      theme: {
        background: "#101216",
        foreground: "#e1e5ea",
        cursor: "#a1caff",
        selectionBackground: "#3d5475",
      },
      fontFamily: '"SF Mono", Menlo, Consolas, monospace',
      fontSize: 12,
      scrollback: 4000,
      cursorBlink: true,
      disableStdin: true,
    });
    terminal.current = term;
    term.loadAddon(fit);
    term.open(element);
    if (element.clientWidth && element.clientHeight) fit.fit();

    let id: string | undefined;
    let disposed = false;
    let exited = false;
    let pending = Promise.resolve();
    const events = new Channel<TerminalEvent>();
    events.onmessage = (event) => {
      if (disposed) return;
      if (event.kind === "output") {
        term.write(Uint8Array.from(event.bytes));
      } else {
        exited = true;
        id = undefined;
        term.options.disableStdin = true;
        term.writeln(
          `\r\n终端已退出${event.code === null ? "" : `（${event.code}）`}`,
        );
        setStatus("closed");
      }
    };
    const input = term.onData((data) => {
      pending = pending.then(async () => {
        if (disposed || !id) return;
        try {
          await invoke("terminal_write", { id, data });
        } catch (error) {
          if (!disposed && id) term.writeln(`\r\n${String(error)}`);
        }
      });
    });
    const resize = term.onResize(({ cols, rows }) => {
      if (id)
        void invoke("terminal_resize", { id, cols, rows }).catch(() => {});
    });
    const observer = new ResizeObserver(() => {
      if (element.clientWidth && element.clientHeight) fit.fit();
    });
    observer.observe(element);

    void invoke<string>("terminal_open", {
      path,
      cols: term.cols,
      rows: term.rows,
      output: events,
    })
      .then((session) => {
        if (disposed) {
          return invoke("terminal_close", { id: session });
        }
        if (exited) return;
        id = session;
        term.options.disableStdin = false;
        setStatus("running");
        return invoke("terminal_resize", {
          id,
          cols: term.cols,
          rows: term.rows,
        }).catch(() => {});
      })
      .catch((error) => {
        if (disposed) return;
        term.writeln(`无法打开终端 · ${String(error)}`);
        setStatus("closed");
      });

    return () => {
      disposed = true;
      observer.disconnect();
      input.dispose();
      resize.dispose();
      term.dispose();
      terminal.current = null;
      if (id) void invoke("terminal_close", { id }).catch(() => {});
    };
  }, [generation, path]);

  useEffect(() => {
    if (visible) terminal.current?.focus();
  }, [generation, visible]);

  return (
    <section
      id="project-terminal"
      className="project-terminal"
      aria-label="项目终端"
      hidden={!visible}
    >
      <header className="project-terminal-bar">
        <TerminalIcon size={14} />
        <strong>终端</strong>
        <span title={path}>{name}</span>
        <div className="project-terminal-actions">
          {status === "closed" && (
            <button
              type="button"
              className="icon-btn"
              title="重新启动终端"
              aria-label="重新启动终端"
              onClick={() => {
                setStatus("starting");
                setGeneration((value) => value + 1);
              }}
            >
              <RefreshIcon size={14} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title="关闭终端会话"
            aria-label="关闭终端会话"
            onClick={onClose}
          >
            <TrashIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="隐藏终端"
            aria-label="隐藏终端"
            onClick={onHide}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>
      <div className="project-terminal-surface" ref={surface} />
    </section>
  );
}
