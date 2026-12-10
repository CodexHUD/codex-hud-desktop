import { useEffect, useRef, useState, type ReactNode } from "react";
import { agents, type AgentId, type AgentInfo } from "@codexhud/contracts";
import { CheckIcon, ChevronDownIcon } from "../icons";

/**
 * 替代原生 OS <select> 的自定义 Agent 弹出选择器（遵循 codex-host/DESIGN.md 规范）。
 */
export function AgentPicker({
  value,
  infos,
  onChange,
  renderMark,
}: {
  value: AgentId;
  infos: AgentInfo[];
  onChange: (id: AgentId) => void;
  renderMark: (id: AgentId, info?: AgentInfo) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = agents.find((a) => a.id === value) ?? agents[0];
  const currentInfo = infos.find((x) => x.id === current.id);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="agent-picker" ref={rootRef}>
      <button
        type="button"
        className={`agent-picker-trigger ${open ? "is-open" : ""}`}
        aria-label="新会话 Agent"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {renderMark(current.id, currentInfo)}
        <span className="agent-picker-label">{current.name}</span>
        <ChevronDownIcon size={13} className="agent-picker-caret" />
      </button>
      {open && (
        <div
          className="agent-picker-menu"
          role="listbox"
          aria-label="选择 Agent"
        >
          {agents.map((item) => {
            const info = infos.find((x) => x.id === item.id);
            const disabled = info?.enabled === false;
            const selected = item.id === value;
            const statusText = info?.detecting
              ? "检测中"
              : info?.enabled === false
                ? "已停用"
                : info && !info.installed
                  ? "未安装"
                  : info?.auth === "signed-in"
                    ? "就绪"
                    : undefined;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={disabled}
                className={`agent-picker-option ${selected ? "is-selected" : ""}`}
                onClick={() => {
                  onChange(item.id);
                  setOpen(false);
                }}
              >
                {renderMark(item.id, info)}
                <span className="agent-picker-option-name">{item.name}</span>
                {statusText && (
                  <span
                    className={`agent-picker-meta ${
                      info?.auth === "signed-in" && info.installed
                        ? "is-ready"
                        : ""
                    }`}
                  >
                    {statusText}
                  </span>
                )}
                <span className="agent-picker-check">
                  {selected ? <CheckIcon size={13} /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
