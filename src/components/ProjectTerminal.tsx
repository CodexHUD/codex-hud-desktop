import { t, useLocale } from "../i18n";
import { useEffect, useRef, useState } from "react";
import { Channel, invoke } from "@tauri-apps/api/core";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import {
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  SplitColumnsIcon,
  TerminalIcon,
  TrashIcon,
} from "../icons";
import { isMac } from "../preferences";

type TerminalEvent =
  | { kind: "output"; bytes: number[] }
  | { kind: "exit"; code: number | null };

type Project = { path: string; name: string };
type TerminalPane = { id: number; project: Project };
type TerminalSplit = "columns" | "rows";
type TerminalLayout =
  | TerminalPane
  | {
      axis: TerminalSplit;
      first: TerminalLayout;
      second: TerminalLayout;
    };
type TerminalTab = { id: number; layout: TerminalLayout; focused: number };
type PaneFrame = TerminalPane & {
  left: number;
  top: number;
  width: number;
  height: number;
};

const maxTerminals = 8;
const maxPanesPerTab = 4;

function paneFrames(
  layout: TerminalLayout,
  left = 0,
  top = 0,
  width = 100,
  height = 100,
): PaneFrame[] {
  if (!("axis" in layout)) return [{ ...layout, left, top, width, height }];
  const halfWidth = layout.axis === "columns" ? width / 2 : width;
  const halfHeight = layout.axis === "rows" ? height / 2 : height;
  return [
    ...paneFrames(layout.first, left, top, halfWidth, halfHeight),
    ...paneFrames(
      layout.second,
      left + width - halfWidth,
      top + height - halfHeight,
      halfWidth,
      halfHeight,
    ),
  ];
}

function splitPane(
  layout: TerminalLayout,
  id: number,
  axis: TerminalSplit,
  pane: TerminalPane,
): TerminalLayout {
  if (!("axis" in layout))
    return layout.id === id ? { axis, first: layout, second: pane } : layout;
  return {
    ...layout,
    first: splitPane(layout.first, id, axis, pane),
    second: splitPane(layout.second, id, axis, pane),
  };
}

function removePane(
  layout: TerminalLayout,
  id: number,
): TerminalLayout | undefined {
  if (!("axis" in layout)) return layout.id === id ? undefined : layout;
  const first = removePane(layout.first, id);
  const second = removePane(layout.second, id);
  return first && second ? { ...layout, first, second } : (first ?? second);
}

export default function ProjectTerminal({
  path,
  name,
  currentProject,
  visible,
  onHide,
  onClose,
}: {
  path: string;
  name: string;
  currentProject?: Project;
  visible: boolean;
  onHide: () => void;
  onClose: () => void;
}) {
  useLocale();
  const [tabs, setTabs] = useState<TerminalTab[]>(() => [
    { id: 1, layout: { id: 1, project: { path, name } }, focused: 1 },
  ]);
  const [selectedTab, setSelectedTab] = useState(1);
  const nextId = useRef(2);
  const frames = tabs.map((tab) => ({ tab, panes: paneFrames(tab.layout) }));
  const selected =
    frames.find(({ tab }) => tab.id === selectedTab) ?? frames[0];
  const focused =
    selected.panes.find((pane) => pane.id === selected.tab.focused) ??
    selected.panes[0];
  const total = frames.reduce((count, { panes }) => count + panes.length, 0);
  const canAdd = total < maxTerminals;
  const canSplit = canAdd && selected.panes.length < maxPanesPerTab;

  function addTab() {
    if (!canAdd) return;
    const id = nextId.current++;
    setTabs((previous) => [
      ...previous,
      {
        id,
        layout: { id, project: currentProject ?? focused.project },
        focused: id,
      },
    ]);
    setSelectedTab(id);
  }

  function split(axis: TerminalSplit) {
    if (!canSplit) return;
    const id = nextId.current++;
    setTabs((previous) =>
      previous.map((tab) =>
        tab.id === selected.tab.id
          ? {
              ...tab,
              layout: splitPane(tab.layout, focused.id, axis, {
                id,
                project: focused.project,
              }),
              focused: id,
            }
          : tab,
      ),
    );
  }

  function closeFocused() {
    const layout = removePane(selected.tab.layout, focused.id);
    if (layout) {
      const remaining = paneFrames(layout);
      const index = selected.panes.findIndex((pane) => pane.id === focused.id);
      const next = remaining[Math.min(index, remaining.length - 1)].id;
      setTabs((previous) =>
        previous.map((tab) =>
          tab.id === selected.tab.id ? { ...tab, layout, focused: next } : tab,
        ),
      );
    } else if (tabs.length > 1) {
      const index = tabs.findIndex((tab) => tab.id === selected.tab.id);
      setSelectedTab((tabs[index + 1] ?? tabs[index - 1]).id);
      setTabs((previous) =>
        previous.filter((tab) => tab.id !== selected.tab.id),
      );
    } else {
      onClose();
    }
  }

  const stacked = selected.panes.some((pane) => pane.height < 100);
  return (
    <section
      id="project-terminal"
      className={`project-terminal${stacked ? " is-stacked" : ""}`}
      aria-label={t("项目终端")}
      hidden={!visible}
      onKeyDownCapture={(event) => {
        if (
          !event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.repeat ||
          event.nativeEvent.isComposing
        )
          return;
        const key = event.key.toLowerCase();
        if (key !== "d" && !(key === "t" && !event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === "t") addTab();
        else split(event.shiftKey ? "rows" : "columns");
      }}
    >
      <header className="project-terminal-bar">
        <div className="project-terminal-label" title={focused.project.path}>
          <TerminalIcon size={14} />
          <span>{focused.project.name}</span>
        </div>
        <div
          className="project-terminal-tabs"
          role="tablist"
          aria-label={t("终端标签")}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const index = tabs.findIndex((tab) => tab.id === selected.tab.id);
            setSelectedTab(
              tabs[
                (index + tabs.length + (event.key === "ArrowRight" ? 1 : -1)) %
                  tabs.length
              ].id,
            );
          }}
        >
          {frames.map(({ tab, panes }, index) => (
            <button
              type="button"
              key={tab.id}
              role="tab"
              id={`terminal-tab-${tab.id}`}
              aria-controls="terminal-panes"
              aria-selected={selected.tab.id === tab.id}
              tabIndex={selected.tab.id === tab.id ? 0 : -1}
              onClick={() => setSelectedTab(tab.id)}
            >
              {t("终端")} {index + 1}
              {panes.length > 1 && <small>{panes.length}</small>}
            </button>
          ))}
        </div>
        <div className="project-terminal-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={t("左右拆分终端")}
            title={isMac ? t("左右拆分终端 (⌘D)") : t("左右拆分终端")}
            disabled={!canSplit}
            onClick={() => split("columns")}
          >
            <SplitColumnsIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t("上下拆分终端")}
            title={isMac ? t("上下拆分终端 (⇧⌘D)") : t("上下拆分终端")}
            disabled={!canSplit}
            onClick={() => split("rows")}
          >
            <SplitColumnsIcon size={14} className="split-rows-icon" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t("新建终端")}
            title={isMac ? t("新建终端 (⌘T)") : t("新建终端")}
            disabled={!canAdd}
            onClick={addTab}
          >
            <PlusIcon size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("关闭当前终端会话")}
            aria-label={t("关闭终端会话")}
            onClick={closeFocused}
          >
            <TrashIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("隐藏终端")}
            aria-label={t("隐藏终端")}
            onClick={onHide}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>
      <div
        id="terminal-panes"
        className="project-terminal-panes"
        role="tabpanel"
        aria-labelledby={`terminal-tab-${selected.tab.id}`}
      >
        {frames.flatMap(({ tab, panes }) =>
          panes.map((pane) => (
            <div
              key={pane.id}
              className={`project-terminal-pane${tab.focused === pane.id && panes.length > 1 ? " is-active" : ""}`}
              hidden={tab.id !== selected.tab.id}
              style={{
                left: `${pane.left}%`,
                top: `${pane.top}%`,
                width: `${pane.width}%`,
                height: `${pane.height}%`,
              }}
              onFocus={() => {
                if (pane.id !== tab.focused)
                  setTabs((previous) =>
                    previous.map((item) =>
                      item.id === tab.id ? { ...item, focused: pane.id } : item,
                    ),
                  );
              }}
            >
              <TerminalSurface
                path={pane.project.path}
                active={
                  visible &&
                  tab.id === selected.tab.id &&
                  pane.id === tab.focused
                }
              />
            </div>
          )),
        )}
      </div>
    </section>
  );
}

function TerminalSurface({ path, active }: { path: string; active: boolean }) {
  useLocale();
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
    const resolveTerminalTheme = () => {
      const isGlass = document.documentElement.dataset.theme === "glass";
      return {
        background: isGlass ? "rgba(10, 12, 20, 0.34)" : "#101216",
        foreground: "#eef2f8",
        cursor: "#a1caff",
        selectionBackground: isGlass
          ? "rgba(104, 164, 255, 0.36)"
          : "#3d5475",
      };
    };
    const term = new Terminal({
      allowTransparency: true,
      theme: resolveTerminalTheme(),
      fontFamily: '"SF Mono", Menlo, Consolas, monospace',
      fontSize: 12,
      scrollback: 4000,
      cursorBlink: true,
      disableStdin: true,
    });
    const themeObserver = new MutationObserver(() => {
      term.options.theme = resolveTerminalTheme();
    });
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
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
          t("\r\n终端已退出{p0}", { p0: event.code === null ? "" : `（${event.code}）` }),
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
        term.writeln(t("无法打开终端 · {p0}", { p0: String(error) }));
        setStatus("closed");
      });

    return () => {
      disposed = true;
      themeObserver.disconnect();
      observer.disconnect();
      input.dispose();
      resize.dispose();
      term.dispose();
      terminal.current = null;
      if (id) void invoke("terminal_close", { id }).catch(() => {});
    };
  }, [generation, path]);

  useEffect(() => {
    if (active) terminal.current?.focus();
  }, [generation, active]);

  return (
    <>
      <div className="project-terminal-surface" ref={surface} />
      {status === "closed" && (
        <button
          type="button"
          className="icon-btn terminal-restart"
          title={t("重新启动终端")}
          aria-label={t("重新启动终端")}
          onClick={() => {
            setStatus("starting");
            setGeneration((value) => value + 1);
          }}
        >
          <RefreshIcon size={14} />
        </button>
      )}
    </>
  );
}
