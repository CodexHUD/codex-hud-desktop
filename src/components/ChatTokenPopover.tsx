import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  agentOf,
  formatCompactTokensZh,
  resolveAutoCompactLimit,
  type AgentId,
  type AutoCompactConfig,
  type SessionAgentToken,
  type SessionTurnMetric,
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
  autoCompact,
  agentId,
  modelId,
  lastRequest,
  contextTokens,
  contextWindow,
  isCompacted,
  compactCount,
  savedTokens,
  canCompact,
  onCompact,
  onToggleAutoCompact,
}: {
  totalTokens: number;
  agentTokens: readonly SessionAgentToken[];
  renderAgentIcon: (agent: AgentId) => ReactNode;
  autoCompact?: AutoCompactConfig;
  agentId?: AgentId;
  modelId?: string;
  lastRequest?: SessionTurnMetric;
  contextTokens?: number;
  contextWindow?: number;
  isCompacted?: boolean;
  compactCount?: number;
  savedTokens?: number;
  canCompact?: boolean;
  onCompact?: () => Promise<void> | void;
  onToggleAutoCompact?: (enabled: boolean) => Promise<void> | void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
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

  const hasBreakdown = sorted.some(
    (row) =>
      row.input !== undefined ||
      row.output !== undefined ||
      row.cached !== undefined,
  );
  const sumInput = sorted.reduce((acc, row) => acc + (row.input ?? 0), 0);
  const sumOutput = sorted.reduce((acc, row) => acc + (row.output ?? 0), 0);
  const sumCached = sorted.reduce((acc, row) => acc + (row.cached ?? 0), 0);
  const sumUncached = Math.max(0, sumInput - sumCached);
  const sumCachePct =
    sumInput > 0 ? Math.min(100, Math.round((sumCached / sumInput) * 100)) : 0;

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

          {hasBreakdown && (
            <div className="chat-token-summary">
              <div
                className="chat-token-stat"
                title={t("非缓存新输入：{p0}", {
                  p0: sumUncached.toLocaleString(),
                })}
              >
                <span className="chat-token-stat-label">{t("非缓存")}</span>
                <span className="chat-token-stat-val">
                  {formatCompactTokensZh(sumUncached)}
                </span>
              </div>
              <div
                className="chat-token-stat"
                title={t("缓存命中：{p0} ({p1}%)", {
                  p0: sumCached.toLocaleString(),
                  p1: String(sumCachePct),
                })}
              >
                <span className="chat-token-stat-label">
                  {t("缓存命中")} {sumInput > 0 ? `${sumCachePct}%` : ""}
                </span>
                <span className="chat-token-stat-val is-cached">
                  {formatCompactTokensZh(sumCached)}
                </span>
              </div>
              <div
                className="chat-token-stat"
                title={t("输出：{p0}", {
                  p0: sumOutput.toLocaleString(),
                })}
              >
                <span className="chat-token-stat-label">{t("输出")}</span>
                <span className="chat-token-stat-val">
                  {formatCompactTokensZh(sumOutput)}
                </span>
              </div>
            </div>
          )}

          {lastRequest && lastRequest.inputTokens > 0 && (() => {
            const estCtx =
              lastRequest.estimatedContextTokens ?? lastRequest.inputTokens;
            const lastUncached = Math.max(
              0,
              lastRequest.inputTokens - (lastRequest.cachedTokens ?? 0),
            );
            const lastReal = lastUncached + (lastRequest.outputTokens ?? 0);
            const lastPct =
              lastRequest.inputTokens > 0
                ? Math.min(
                    100,
                    Math.round(
                      ((lastRequest.cachedTokens ?? 0) /
                        lastRequest.inputTokens) *
                        100,
                    ),
                  )
                : 0;
            const steps = lastRequest.toolSteps ?? 1;
            return (
              <div
                className="chat-token-agent-sub"
                style={{
                  margin: "0 12px 8px",
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: "rgba(148, 163, 184, 0.08)",
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "4px 10px",
                }}
              >
                <span>
                  {t("当前上下文约")} {formatCompactTokensZh(estCtx)}
                </span>
                <span>
                  {t("上轮实耗")} {formatCompactTokensZh(lastReal)}
                </span>
                {lastPct > 0 && (
                  <span>
                    {t("缓存")} {lastPct}%
                  </span>
                )}
                {steps > 1 && (
                  <span>
                    {steps} {t("步调用")}
                  </span>
                )}
              </div>
            );
          })()}

          {sorted.length === 0 ? (
            <div className="chat-token-empty">{t("当前会话暂无 Token 消耗记录")}</div>
          ) : (
            <ul className="chat-token-agent-list">
              {sorted.map((row) => {
                const rowInput = row.input ?? 0;
                const rowOutput = row.output ?? 0;
                const rowCached = row.cached ?? 0;
                const rowUncached = Math.max(0, rowInput - rowCached);
                const rowCachePct =
                  rowInput > 0
                    ? Math.min(100, Math.round((rowCached / rowInput) * 100))
                    : 0;
                const rowHasDetail =
                  row.input !== undefined ||
                  row.output !== undefined ||
                  row.cached !== undefined;
                return (
                  <li key={row.agent} className="chat-token-agent-row">
                    <div className="chat-token-agent-top">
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
                    </div>
                    {rowHasDetail && (
                      <div className="chat-token-agent-sub">
                        <span>
                          {t("非缓存")} {formatCompactTokensZh(rowUncached)}
                        </span>
                        <span>
                          {t("缓存")} {formatCompactTokensZh(rowCached)}
                          {rowInput > 0 ? ` (${rowCachePct}%)` : ""}
                        </span>
                        <span>
                          {t("输出")} {formatCompactTokensZh(rowOutput)}
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {(onCompact || onToggleAutoCompact) && (
            <div className="chat-token-actions">
              {onToggleAutoCompact && (() => {
                const autoCompactEnabled = autoCompact?.enabled !== false;
                const autoLimit = resolveAutoCompactLimit(
                  agentId,
                  modelId,
                  autoCompact,
                );
                const toggleAuto = () => {
                  void onToggleAutoCompact(!autoCompactEnabled);
                };
                return (
                  <div
                    className="chat-token-auto-toggle"
                    onClick={toggleAuto}
                  >
                    <span className="chat-token-auto-label">
                      <span>{t("自动压缩长会话")}</span>
                      <small>
                        {t("超过 {p0}% 或 {p1} 自动交接", {
                          p0: String(autoLimit.percent),
                          p1: formatCompactTokensZh(autoLimit.maxTokens),
                        })}
                      </small>
                    </span>
                    {Boolean(savedTokens && savedTokens > 0) && (
                      <span className="chat-token-saved-pill">
                        {t("节省")} {formatCompactTokensZh(savedTokens!)} token
                      </span>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoCompactEnabled}
                      aria-label={t("自动压缩长会话")}
                      className="agent-switch chat-token-switch"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleAuto();
                      }}
                    >
                      <span />
                    </button>
                  </div>
                );
              })()}
              {(contextTokens !== undefined && contextTokens > 0) || isCompacted ? (() => {
                const ctxVal = contextTokens ?? 0;
                const pct =
                  contextWindow && contextWindow > 0 && ctxVal > 0
                    ? Math.min(100, Math.round((ctxVal / contextWindow) * 100))
                    : 0;
                return (
                  <div className="chat-token-context-bar">
                    <div className="chat-token-context-row">
                      <span className="chat-token-context-val">
                        <b>{formatCompactTokensZh(ctxVal)}</b>
                        {Boolean(contextWindow && contextWindow > 0 && ctxVal > 0) && (
                          <small>
                            {" / "}
                            {formatCompactTokensZh(contextWindow!)}
                            {pct > 0 ? ` (${pct}%)` : ""}
                          </small>
                        )}
                      </span>
                      {(compactCount ?? 0) > 1 && (
                        <span className="chat-token-context-sub">
                          {t("已压缩 {p0} 次", { p0: String(compactCount) })}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })() : null}
              {onCompact && (
                <button
                  type="button"
                  className="chat-token-compact-btn"
                  disabled={!canCompact || compacting}
                  onClick={async () => {
                    if (!canCompact || compacting) return;
                    setCompacting(true);
                    try {
                      await onCompact();
                      setOpen(false);
                    } finally {
                      setCompacting(false);
                    }
                  }}
                >
                  {compacting ? t("正在压缩上下文…") : t("立即压缩上下文")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
