import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  agents,
  type AgentId,
  type AgentInfo,
  type Message,
  type QuotaWindow,
} from "@codexhud/contracts";
import { BarChartIcon, RefreshIcon } from "../icons";
import { QuotaBar, quotaLevel } from "./UsageRing";
import { estimateCostUsd, estimateSessionContext } from "../preferences";

type PopoverKind = "quota" | "usage" | "context" | null;

const numFmt = new Intl.NumberFormat();

function formatCompact(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(2)}K`;
  return numFmt.format(Math.round(n));
}

function formatUsd(usd?: number): string {
  if (usd === undefined || !Number.isFinite(usd)) return "--";
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return "<$0.01";
  if (usd < 10) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(1)}`;
}

function formatResetShort(resetAt?: number): string {
  if (!resetAt) return "";
  const diffMs = resetAt - Date.now();
  if (diffMs <= 0) return "即将重置";
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `${mins}m 后重置`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

function remainingOf(window?: QuotaWindow): number | undefined {
  if (!window || !Number.isFinite(window.usedPercent)) return undefined;
  return Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent)));
}

/** 发送栏迷你 SVG 圆环（用于订阅余额 / 上下文占比） */
function MiniRing({
  percent,
  size = 16,
  strokeWidth = 2.2,
  color,
}: {
  percent?: number;
  size?: number;
  strokeWidth?: number;
  color: string;
}) {
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const clamped =
    percent === undefined ? 0 : Math.max(0, Math.min(100, percent));
  const offset = c * (1 - clamped / 100);
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="composer-mini-ring"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--meter-track)"
        strokeWidth={strokeWidth}
      />
      {percent !== undefined && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

/** 发送栏迷你四柱指标图表（可视化输入 / 缓存 / 输出 / 速率活跃度） */
function MiniSparkBars({
  bars,
  active,
}: {
  bars: [number, number, number, number];
  active: boolean;
}) {
  return (
    <svg
      width={15}
      height={14}
      viewBox="0 0 15 14"
      className={`composer-mini-bars ${active ? "is-live" : ""}`}
      aria-hidden="true"
    >
      {bars.map((ratio, idx) => {
        const h = Math.max(2.5, Math.min(11.5, Math.round(ratio * 11.5 * 10) / 10));
        const x = 1 + idx * 3.6;
        const y = 13 - h;
        return (
          <rect
            key={idx}
            x={x}
            y={y}
            width={2.4}
            height={h}
            rx={1.1}
            fill="currentColor"
            opacity={idx === 1 ? 0.95 : idx === 3 && active ? 1 : 0.72}
          />
        );
      })}
    </svg>
  );
}

export interface ComposerUsageDockProps {
  agentId: AgentId;
  agentInfo?: AgentInfo;
  modelId?: string;
  messages: Message[];
  liveTps?: number;
  lastTps?: number;
  onOpenUsage: () => void;
  onRefreshQuota: () => Promise<void> | void;
}

/**
 * 聊天发送按钮左侧的紧凑小图表组：
 * 1) 剩余额度迷你圆环
 * 2) Token / 缓存命中率 / 速率 / 估算费用迷你柱状图
 * 3) 上下文窗口占用迷你圆环
 * 鼠标经过任一小图表自动上方弹窗显示详尽指标，移入浮层保持显示，移走自动隐藏。
 */
export function ComposerUsageDock({
  agentId,
  agentInfo,
  modelId,
  messages,
  liveTps,
  lastTps,
  onOpenUsage,
  onRefreshQuota,
}: ComposerUsageDockProps) {
  const [openKind, setOpenKind] = useState<PopoverKind>(null);
  const [pinned, setPinned] = useState<PopoverKind>(null);
  const [refreshing, setRefreshing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const activePopover = pinned ?? openKind;

  const cancelClose = useCallback(() => {
    clearTimeout(closeTimerRef.current);
  }, []);

  const scheduleClose = useCallback(() => {
    clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setOpenKind(null);
    }, 150);
  }, []);

  const handleEnter = useCallback(
    (kind: Exclude<PopoverKind, null>) => {
      cancelClose();
      setOpenKind(kind);
    },
    [cancelClose],
  );

  useEffect(() => () => clearTimeout(closeTimerRef.current), []);

  useEffect(() => {
    if (!activePopover) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPinned(null);
        setOpenKind(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinned(null);
        setOpenKind(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [activePopover]);

  const agentMeta = useMemo(
    () => agents.find((a) => a.id === agentId),
    [agentId],
  );

  const windows = useMemo(
    () =>
      agentInfo?.quotaWindows?.length
        ? agentInfo.quotaWindows
        : agentInfo?.quota
          ? [agentInfo.quota]
          : [],
    [agentInfo],
  );
  const primaryWindow = windows[0];
  const remaining = remainingOf(primaryWindow);
  const qLevel = quotaLevel(remaining);
  const quotaColor =
    qLevel === "ok"
      ? "var(--level-ok)"
      : qLevel === "warning"
        ? "var(--level-warning)"
        : qLevel === "critical"
          ? "var(--level-critical)"
          : "var(--level-idle)";

  const tokens = agentInfo?.observedTokens;
  const totalTokens = tokens ? tokens.input + tokens.output : 0;
  const cacheHitRate =
    tokens && tokens.input > 0
      ? Math.min(100, (tokens.cached / tokens.input) * 100)
      : undefined;
  const costUsd = useMemo(
    () => estimateCostUsd(tokens, agentId, modelId),
    [tokens, agentId, modelId],
  );
  const displayTps = liveTps && liveTps > 0 ? liveTps : lastTps;

  const contextInfo = useMemo(
    () => estimateSessionContext(messages, agentId, modelId, tokens?.input),
    [messages, agentId, modelId, tokens?.input],
  );

  const contextColor =
    contextInfo.percent >= 85
      ? "var(--level-critical)"
      : contextInfo.percent >= 65
        ? "var(--level-warning)"
        : "var(--fg-muted)";

  // 迷你四柱高度比例（可视化输入/缓存命中/输出/速率）
  const sparkBars = useMemo<[number, number, number, number]>(() => {
    const b1 = tokens?.input
      ? Math.min(1, Math.log10(tokens.input + 10) / 6.5)
      : 0.25;
    const b2 =
      cacheHitRate !== undefined ? Math.max(0.22, cacheHitRate / 100) : 0.35;
    const b3 = tokens?.output
      ? Math.min(1, Math.log10(tokens.output + 10) / 5.5)
      : 0.28;
    const b4 = displayTps ? Math.min(1, displayTps / 75) : 0.22;
    return [b1, b2, b3, b4];
  }, [tokens, cacheHitRate, displayTps]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshQuota();
    } finally {
      setTimeout(() => setRefreshing(false), 450);
    }
  };

  const togglePin = (kind: Exclude<PopoverKind, null>) => {
    setPinned((prev) => (prev === kind ? null : kind));
    setOpenKind(kind);
  };

  // 上下文三段占比
  const ctxDenom = Math.max(1, contextInfo.contextWindow);
  const sysPct = Math.min(100, (contextInfo.systemTokens / ctxDenom) * 100);
  const toolPct = Math.min(
    100 - sysPct,
    (contextInfo.toolsTokens / ctxDenom) * 100,
  );
  const msgPct = Math.min(
    100 - sysPct - toolPct,
    (contextInfo.messageTokens / ctxDenom) * 100,
  );

  return (
    <div
      ref={rootRef}
      className="composer-metrics-tray"
      onMouseLeave={scheduleClose}
      onMouseEnter={cancelClose}
    >
      {/* 1. 订阅额度与余额小圆环 */}
      <button
        type="button"
        className={`composer-metric-chip ${
          activePopover === "quota" ? "is-open" : ""
        }`}
        aria-label="订阅额度与余额详情"
        aria-expanded={activePopover === "quota"}
        onMouseEnter={() => handleEnter("quota")}
        onClick={() => togglePin("quota")}
      >
        <MiniRing percent={remaining} size={15} strokeWidth={2.2} color={quotaColor} />
        <span className={`composer-metric-val level-${qLevel}`}>
          {remaining === undefined ? "--" : `${remaining}%`}
        </span>
      </button>

      {/* 2. Token / 缓存 / 速率 / 费用迷你柱状小图表 */}
      <button
        type="button"
        className={`composer-metric-chip ${
          activePopover === "usage" ? "is-open" : ""
        }`}
        aria-label="Token 消耗与费用详情"
        aria-expanded={activePopover === "usage"}
        onMouseEnter={() => handleEnter("usage")}
        onClick={() => togglePin("usage")}
      >
        <MiniSparkBars bars={sparkBars} active={Boolean(liveTps && liveTps > 0)} />
        <span className="composer-metric-val">
          {costUsd !== undefined
            ? formatUsd(costUsd)
            : totalTokens > 0
              ? formatCompact(totalTokens)
              : "--"}
        </span>
      </button>

      {/* 3. 上下文窗口占用小圆环 */}
      <button
        type="button"
        className={`composer-metric-chip ${
          activePopover === "context" ? "is-open" : ""
        }`}
        aria-label="上下文窗口占用详情"
        aria-expanded={activePopover === "context"}
        onMouseEnter={() => handleEnter("context")}
        onClick={() => togglePin("context")}
      >
        <MiniRing
          percent={contextInfo.percent}
          size={15}
          strokeWidth={2.2}
          color={contextColor}
        />
        <span className="composer-metric-val">{contextInfo.percent}%</span>
      </button>

      {/* 悬停自动弹出详情卡片 */}
      {activePopover && (
        <div
          className={`composer-metric-popover is-${activePopover}`}
          role="dialog"
          aria-label={
            activePopover === "quota"
              ? "订阅额度与余额详情"
              : activePopover === "usage"
                ? "Token 与性能详情"
                : "上下文窗口详情"
          }
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          {activePopover === "quota" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>{agentMeta?.name ?? agentId} · 订阅余额</strong>
                  <small>
                    {agentInfo?.auth === "signed-in"
                      ? agentInfo.authMethod === "api-key"
                        ? "API Key 计费模式"
                        : "订阅账号已连接"
                      : "未检测到登录授权"}
                  </small>
                </div>
                <button
                  type="button"
                  className={`cmp-icon-btn ${refreshing ? "is-spinning" : ""}`}
                  title="刷新额度快照"
                  aria-label="刷新额度快照"
                  onClick={() => void handleRefresh()}
                >
                  <RefreshIcon size={12} />
                </button>
              </div>

              {windows.length > 0 ? (
                <div className="cmp-quota-list">
                  {windows.map((w, idx) => {
                    const rem = remainingOf(w);
                    const lvl = quotaLevel(rem);
                    const reset = formatResetShort(w.resetAt);
                    return (
                      <div className="cmp-quota-item" key={`${w.label}-${idx}`}>
                        <div className="cmp-quota-row">
                          <span>{w.label}</span>
                          <span className="cmp-quota-right">
                            {reset && <small>{reset}</small>}
                            <strong className={`level-${lvl}`}>
                              {rem === undefined ? "--" : `${rem}%`}
                            </strong>
                          </span>
                        </div>
                        {rem !== undefined && (
                          <QuotaBar
                            remaining={rem}
                            ariaLabel={`${w.label} 剩余额度`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="cmp-empty">
                  当前 Agent 暂无可读取的订阅额度窗口，可点击右上角刷新或前往设置检查授权。
                </p>
              )}

              <div className="cmp-foot">
                <span>
                  {primaryWindow?.checkedAt
                    ? `快照 ${new Date(primaryWindow.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                    : "按本机 CLI 快照读取"}
                </span>
                <button
                  type="button"
                  className="cmp-link-btn"
                  onClick={() => {
                    setPinned(null);
                    setOpenKind(null);
                    onOpenUsage();
                  }}
                >
                  <BarChartIcon size={11} />
                  用量总览
                </button>
              </div>
            </>
          )}

          {activePopover === "usage" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>Token 消耗与性能</strong>
                  <small>
                    {agentMeta?.name ?? agentId}
                    {modelId ? ` · ${modelId}` : ""}
                  </small>
                </div>
                <span className="cmp-cost-badge">{formatUsd(costUsd)}</span>
              </div>

              {/* 顶部摘要条（对标 codex-host: CH · tok/s · $） */}
              <div className="cmp-summary-pill">
                <span>
                  CH{" "}
                  <b>
                    {cacheHitRate !== undefined
                      ? `${cacheHitRate.toFixed(1)}%`
                      : "--"}
                  </b>
                </span>
                <i>·</i>
                <span>
                  <b>
                    {displayTps ? `${displayTps.toFixed(1)}` : "--"}
                  </b>{" "}
                  tok/s
                </span>
                <i>·</i>
                <span>
                  <b>{formatUsd(costUsd)}</b>
                </span>
              </div>

              <div className="cmp-kv-grid">
                <div className="cmp-kv-row">
                  <span>累计输入 Token</span>
                  <strong title={tokens ? numFmt.format(tokens.input) : undefined}>
                    {tokens ? formatCompact(tokens.input) : "--"}
                  </strong>
                </div>
                <div className="cmp-kv-row">
                  <span>缓存读取 (Cached)</span>
                  <strong title={tokens ? numFmt.format(tokens.cached) : undefined}>
                    {tokens ? formatCompact(tokens.cached) : "--"}
                  </strong>
                </div>
                <div className="cmp-kv-row">
                  <span>累计输出 Token</span>
                  <strong title={tokens ? numFmt.format(tokens.output) : undefined}>
                    {tokens ? formatCompact(tokens.output) : "--"}
                  </strong>
                </div>
                <div className="cmp-kv-row">
                  <span>{liveTps ? "实时生成速率" : "最近输出速率"}</span>
                  <strong>
                    {displayTps ? `${displayTps.toFixed(1)} tok/s` : "待本轮输出"}
                  </strong>
                </div>
              </div>

              {cacheHitRate !== undefined && (
                <div className="cmp-cache-bar-wrap">
                  <div className="cmp-quota-row">
                    <span>提示词缓存命中率</span>
                    <strong>{cacheHitRate.toFixed(1)}%</strong>
                  </div>
                  <div className="cmp-progress-track">
                    <div
                      className="cmp-progress-fill is-accent"
                      style={{ width: `${Math.min(100, cacheHitRate)}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="cmp-foot">
                <span>费用按模型公开单价估算</span>
                <button
                  type="button"
                  className="cmp-link-btn"
                  onClick={() => {
                    setPinned(null);
                    setOpenKind(null);
                    onOpenUsage();
                  }}
                >
                  <BarChartIcon size={11} />
                  完整统计
                </button>
              </div>
            </>
          )}

          {activePopover === "context" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>上下文窗口占用</strong>
                  <small>
                    {formatCompact(contextInfo.usedTokens)} /{" "}
                    {formatCompact(contextInfo.contextWindow)} tokens
                  </small>
                </div>
                <strong className="cmp-ctx-pct">{contextInfo.percent}%</strong>
              </div>

              {/* 三色分段占比条：系统 / 工具输出 / 对话消息 */}
              <div className="cmp-ctx-bar" aria-hidden="true">
                {sysPct > 0 && (
                  <span
                    className="cmp-ctx-seg is-sys"
                    style={{ width: `${Math.max(1.5, sysPct)}%` }}
                  />
                )}
                {toolPct > 0 && (
                  <span
                    className="cmp-ctx-seg is-tool"
                    style={{ width: `${Math.max(1.5, toolPct)}%` }}
                  />
                )}
                {msgPct > 0 && (
                  <span
                    className="cmp-ctx-seg is-msg"
                    style={{ width: `${Math.max(1.5, msgPct)}%` }}
                  />
                )}
              </div>

              <div className="cmp-kv-grid">
                <div className="cmp-kv-row">
                  <span className="cmp-legend">
                    <i className="cmp-dot is-sys" />
                    系统提示与指令
                  </span>
                  <strong>{formatCompact(contextInfo.systemTokens)}</strong>
                </div>
                <div className="cmp-kv-row">
                  <span className="cmp-legend">
                    <i className="cmp-dot is-tool" />
                    工具与命令输出
                  </span>
                  <strong>{formatCompact(contextInfo.toolsTokens)}</strong>
                </div>
                <div className="cmp-kv-row">
                  <span className="cmp-legend">
                    <i className="cmp-dot is-msg" />
                    对话消息正文 ({messages.length} 条)
                  </span>
                  <strong>{formatCompact(contextInfo.messageTokens)}</strong>
                </div>
              </div>

              <div className="cmp-foot">
                <span>基于当前对话消息内容实时估算</span>
                <span>剩余 {Math.max(0, 100 - contextInfo.percent)}%</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
