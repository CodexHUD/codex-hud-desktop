import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  agentOf,
  formatCompactTokensZh,
  type AgentId,
  type SessionAgentToken,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";

/**
 * 聊天窗口右上角「会话 Token 总消耗」下沉胶囊与按 Agent 明细浮层。
 * 位于「任务进度」胶囊正前方，样式与其保持一致。
 */
export function ChatTokenPopover({
  totalTokens,
  agentTokens,
  renderAgentIcon,
}: {
  totalTokens: number;
  agentTokens: readonly SessionAgentToken[];
  renderAgentIcon: (agent: AgentId) => ReactNode;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const sorted = [...agentTokens]
    .filter((item) => item.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);

  const displayTotal =
    totalTokens > 0 ? formatCompactTokensZh(totalTokens) : "0";

  return (
    <div className="chat-task-popover-wrap" ref={rootRef}>
      <button
        type="button"
        className={`chat-task-pill chat-token-pill ${open ? "is-open" : ""}`}
        aria-expanded={open}
        title={t("会话总消耗：{p0} tokens", {
          p0: totalTokens.toLocaleString(),
        })}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="chat-token-pill-value">{displayTotal}</span>
        <span className="chat-token-pill-unit">tokens</span>
      </button>

      {open && (
        <div
          className="chat-task-dropdown chat-token-dropdown"
          role="dialog"
          aria-label={t("会话 Token 消耗")}
        >
          <div className="chat-task-dropdown-head">
            <strong>{t("会话 Token 消耗")}</strong>
            <div className="chat-task-dropdown-meta">
              <b>{displayTotal}</b>
            </div>
          </div>

          {sorted.length === 0 ? (
            <div className="chat-token-empty">{t("当前会话暂无 Token 消耗记录")}</div>
          ) : (
            <ul className="chat-token-agent-list">
              {sorted.map((row) => (
                <li key={row.agent} className="chat-token-agent-row">
                  <div className="chat-token-agent-left">
                    <span className="chat-token-agent-logo">
                      {renderAgentIcon(row.agent)}
                    </span>
                    <span className="chat-token-agent-name">
                      {agentOf(row.agent).name}
                    </span>
                  </div>
                  <span
                    className="chat-token-agent-val"
                    title={`${row.tokens.toLocaleString()} tokens`}
                  >
                    {formatCompactTokensZh(row.tokens)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
