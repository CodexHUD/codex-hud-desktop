import { t, useLocale } from "../i18n";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  agentOf,
  formatCompactTokensZh,
  formatElapsedZh,
  type AgentId,
  type AgentInfo,
  type Message,
  type QuotaWindow,
  type SessionUsageMetrics,
} from "@codexhud/contracts";
import { BarChartIcon, RefreshIcon } from "../icons";
import { QuotaBar, quotaLevel } from "./UsageRing";
import { estimateCostUsd, estimateSessionContext } from "../preferences";
import {
  recentAgentTokens,
  tokenFields,
  useTokenHistory,
} from "../token-activity";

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
  if (diffMs <= 0) return t("即将重置");
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return t("{p0}m 后重置", { p0: mins });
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
  useLocale();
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
  useLocale();
  return (
    <svg
      width={15}
      height={14}
      viewBox="0 0 15 14"
      className={`composer-mini-bars ${active ? "is-live" : ""}`}
      aria-hidden="true"
    >
      {bars.map((ratio, idx) => {
        const h = ratio > 0 ? Math.max(2.5, Math.min(11.5, ratio * 11.5)) : 1;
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
            opacity={
              ratio === 0
                ? 0.3
                : idx === 1
                  ? 0.95
                  : idx === 3 && active
                    ? 1
                    : 0.72
            }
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
  sessionMetrics?: SessionUsageMetrics;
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
  sessionMetrics,
  liveTps,
  lastTps,
  onOpenUsage,
  onRefreshQuota,
}: ComposerUsageDockProps) {
  useLocale();
  const [openKind, setOpenKind] = useState<PopoverKind>(null);
  const [pinned, setPinned] = useState<PopoverKind>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [quotaView, setQuotaView] = useState<"remaining" | "used">("remaining");
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const activePopover = pinned ?? openKind;

  useLayoutEffect(() => {
    const tray = rootRef.current;
    if (!activePopover || !tray) return;
    const viewport = tray.closest(".hero-stage, .chat-column");
    const fit = () => {
      const top = Math.max(0, viewport?.getBoundingClientRect().top ?? 0);
      // Leave room for the 10px gap above the tray and an 8px top margin.
      const room = tray.getBoundingClientRect().top - top - 18;
      tray.style.setProperty("--composer-popover-room", `${Math.max(0, room)}px`);
    };
    fit();
    const observer = new ResizeObserver(fit);
    if (viewport) observer.observe(viewport);
    observer.observe(tray.closest("form") ?? tray);
    viewport?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [activePopover]);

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
    () => agentOf(agentId),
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

  const credits = agentInfo?.credits;
  const creditLabel = credits?.unlimited
    ? t("不限额")
    : credits?.balance !== undefined
      ? t("{p0} 点", { p0: credits.balance })
      : credits
        ? credits.hasCredits
          ? t("有可用点数")
          : t("无可用点数")
        : undefined;
  const checkedAt = primaryWindow?.checkedAt ?? credits?.checkedAt;
  const history = useTokenHistory();
  const recent = useMemo(
    () => recentAgentTokens(history, agentId),
    [history, agentId],
  );
  const tokens = recent ?? agentInfo?.observedTokens;
  const period = recent ? t("近 24 小时") : t("工作台累计");
  const totalTokens = tokens && tokens.input + tokens.output;
  const cacheHitRate =
    tokens && tokens.input > 0
      ? Math.min(100, (tokens.cached / tokens.input) * 100)
      : undefined;
  const costUsd = useMemo(
    () => estimateCostUsd(tokens, agentId, modelId),
    [tokens, agentId, modelId],
  );
  const displayTps =
    liveTps && liveTps > 0
      ? liveTps
      : (sessionMetrics?.live?.tps ??
        sessionMetrics?.lastRequest?.genTps ??
        sessionMetrics?.lastRequest?.tps ??
        sessionMetrics?.avgTps ??
        lastTps);

  const recentReqs = sessionMetrics?.recentRequests ?? [];
  const lastReq = sessionMetrics?.lastRequest;
  const maxReqTps = Math.max(
    1,
    sessionMetrics?.avgTps ?? 0,
    ...recentReqs.map((r) => r.genTps ?? r.tps ?? 0),
  );
  const sessionTotalTok = sessionMetrics
    ? sessionMetrics.totalInput + sessionMetrics.totalOutput
    : (totalTokens ?? 0);
  const sessionCacheHit =
    sessionMetrics && sessionMetrics.totalInput > 0
      ? Math.min(100, Math.round((sessionMetrics.totalCached / sessionMetrics.totalInput) * 100))
      : cacheHitRate !== undefined
        ? Math.round(cacheHitRate)
        : undefined;
  const lastReqCacheHit =
    lastReq && lastReq.inputTokens > 0
      ? Math.min(100, Math.round((lastReq.cachedTokens / lastReq.inputTokens) * 100))
      : undefined;

  const contextInfo = useMemo(
    () => estimateSessionContext(messages, agentId, modelId),
    [messages, agentId, modelId],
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
      : 0;
    const b2 = (cacheHitRate ?? 0) / 100;
    const b3 = tokens?.output
      ? Math.min(1, Math.log10(tokens.output + 10) / 5.5)
      : 0;
    const b4 = displayTps ? Math.min(1, displayTps / 75) : 0;
    return [b1, b2, b3, b4];
  }, [tokens, cacheHitRate, displayTps]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshQuota();
    } finally {
      setRefreshing(false);
    }
  };

  const togglePin = (kind: Exclude<PopoverKind, null>) => {
    setPinned((prev) => (prev === kind ? null : kind));
    setOpenKind(kind);
  };

  // 上下文三段占比
  const ctxDenom = contextInfo.contextWindow || Infinity;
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
        aria-label={t("订阅额度与余额详情")}
        aria-expanded={activePopover === "quota"}
        onMouseEnter={() => handleEnter("quota")}
        onClick={() => togglePin("quota")}
      >
        <MiniRing
          percent={remaining}
          size={15}
          strokeWidth={2.2}
          color={quotaColor}
        />
        <span className={`composer-metric-val level-${qLevel}`}>
          {remaining !== undefined
            ? `${remaining}%`
            : (creditLabel ?? (agentInfo?.detecting ? t("读取中") : t("未提供")))}
        </span>
      </button>

      {/* 2. Token / 缓存 / 速率 / 费用迷你柱状小图表 */}
      <button
        type="button"
        className={`composer-metric-chip ${
          activePopover === "usage" ? "is-open" : ""
        }`}
        aria-label={t("Token 消耗与费用详情")}
        aria-expanded={activePopover === "usage"}
        onMouseEnter={() => handleEnter("usage")}
        onClick={() => togglePin("usage")}
      >
        <MiniSparkBars
          bars={sparkBars}
          active={Boolean(liveTps && liveTps > 0)}
        />
        <span
          className="composer-metric-val"
          title={
            totalTokens !== undefined
              ? `${period} · ${numFmt.format(totalTokens)} Token`
              : undefined
          }
        >
          {totalTokens !== undefined
            ? formatCompact(totalTokens)
            : history === undefined
              ? t("读取中")
              : "--"}
        </span>
      </button>

      {/* 3. 上下文窗口占用小圆环 */}
      <button
        type="button"
        className={`composer-metric-chip ${
          activePopover === "context" ? "is-open" : ""
        }`}
        aria-label={t("上下文窗口占用详情")}
        aria-expanded={activePopover === "context"}
        onMouseEnter={() => handleEnter("context")}
        onClick={() => togglePin("context")}
      >
        <MiniRing
          percent={contextInfo.contextWindow ? contextInfo.percent : undefined}
          size={15}
          strokeWidth={2.2}
          color={contextColor}
        />
        <span className="composer-metric-val">
          {contextInfo.contextWindow ? `${contextInfo.percent}%` : "—"}
        </span>
      </button>

      {/* 悬停自动弹出详情卡片 */}
      {activePopover && (
        <div
          key={`${agentId}-${activePopover}`}
          className={`composer-metric-popover is-${activePopover}`}
          role="dialog"
          aria-label={
            activePopover === "quota"
              ? t("订阅额度与余额详情")
              : activePopover === "usage"
                ? t("Token 与性能详情")
                : t("上下文窗口详情")
          }
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          {activePopover === "quota" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>{t("套餐限额")}</strong>
                  <small>
                    {agentMeta?.name ?? agentId}
                    {agentInfo?.auth === "signed-in"
                      ? agentInfo.authMethod === "api-key"
                        ? ` · ${t("API Key")}`
                        : ` · ${t("已连接")}`
                      : ""}
                  </small>
                </div>
                <div className="cmp-quota-head-tools">
                  <div className="cmp-mode-switch" role="group" aria-label={t("限额显示模式")}>
                    <button
                      type="button"
                      className={quotaView === "remaining" ? "is-active" : ""}
                      onClick={() => setQuotaView("remaining")}
                    >
                      {t("剩余")}
                    </button>
                    <button
                      type="button"
                      className={quotaView === "used" ? "is-active" : ""}
                      onClick={() => setQuotaView("used")}
                    >
                      {t("已用")}
                    </button>
                  </div>
                  <button
                    type="button"
                    className={`cmp-icon-btn ${refreshing ? "is-spinning" : ""}`}
                    title={t("刷新额度快照")}
                    aria-label={t("刷新额度快照")}
                    onClick={() => void handleRefresh()}
                  >
                    <RefreshIcon size={12} />
                  </button>
                </div>
              </div>

              {windows.length > 0 ? (
                <div className="cmp-quota-grid">
                  {windows.map((w, idx) => {
                    const rem = remainingOf(w);
                    const used = rem === undefined ? undefined : Math.max(0, 100 - rem);
                    const shown = quotaView === "used" ? used : rem;
                    const lvl = quotaLevel(rem);
                    const reset = formatResetShort(w.resetAt);
                    return (
                      <div
                        className={`cmp-quota-card level-${lvl}`}
                        key={`${w.label}-${idx}`}
                      >
                        <div className="cmp-quota-card-top">
                          <span className="cmp-quota-card-label">{w.label}</span>
                          <strong className={`cmp-quota-card-pct level-${lvl}`}>
                            {shown === undefined ? "--" : `${shown}%`}
                          </strong>
                        </div>
                        {rem !== undefined && (
                          <QuotaBar
                            remaining={quotaView === "used" ? used ?? 0 : rem}
                            ariaLabel={t("{p0} 额度", { p0: w.label })}
                          />
                        )}
                        <div className="cmp-quota-card-reset">
                          {reset ? `↻ ${reset}` : t("实时窗口")}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                !credits && (
                  <p className="cmp-empty">
                    {refreshing || agentInfo?.detecting
                      ? t("正在读取账号额度…")
                      : t("当前 Agent 未提供账户额度或余额快照。")}
                  </p>
                )
              )}
              {creditLabel && (
                <div className="cmp-kv-row">
                  <span>{t("账户点数余额")}</span>
                  <strong>{creditLabel}</strong>
                </div>
              )}

              <div className="cmp-foot">
                <span>
                  {checkedAt
                    ? t("快照 {p0}", { p0: new Date(checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) })
                    : t("按本机 CLI 快照读取")}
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
                  {t("用量总览")}
                </button>
              </div>
            </>
          )}

          {activePopover === "usage" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>{t("输出速度")}</strong>
                  <small>
                    {sessionMetrics && sessionMetrics.requestCount > 0
                      ? t("本会话 {p0} 次请求 · {p1} tokens", {
                          p0: sessionMetrics.requestCount,
                          p1: numFmt.format(sessionTotalTok),
                        })
                      : `${agentMeta?.name ?? agentId}${tokens ? ` · ${period}` : ""}`}
                  </small>
                </div>
                {costUsd !== undefined && (
                  <span className="cmp-cost-badge">
                    {t("估算")} {formatUsd(costUsd)}
                  </span>
                )}
              </div>

              <div className="cmp-speed-hero">
                <strong>{displayTps ? Math.round(displayTps) : "--"}</strong>
                <span>tok/s</span>
              </div>

              {/* 最近 12 次请求柱状图 + 本轮均速虚线 */}
              <div className="cmp-speed-chart-wrap">
                <div className="cmp-speed-bars" aria-label={t("最近 12 次请求速率")}>
                  {sessionMetrics?.avgTps && sessionMetrics.avgTps > 0 && (
                    <div
                      className="cmp-speed-avg-line"
                      style={{
                        bottom: `${Math.min(92, Math.max(8, (sessionMetrics.avgTps / maxReqTps) * 100))}%`,
                      }}
                    />
                  )}
                  {Array.from({ length: 12 }).map((_, idx) => {
                    const offset = Math.max(0, 12 - recentReqs.length);
                    const req = idx >= offset ? recentReqs[idx - offset] : undefined;
                    const val = req ? (req.genTps ?? req.tps ?? 0) : 0;
                    const pct = req ? Math.max(10, Math.min(100, (val / maxReqTps) * 100)) : 8;
                    const isLatest = req && idx === 11;
                    return (
                      <span
                        key={idx}
                        className={`cmp-speed-bar ${req ? "has-data" : ""} ${
                          isLatest ? "is-latest" : ""
                        }`}
                        style={{ height: `${pct}%` }}
                        title={
                          req
                            ? `${val} tok/s · ${numFmt.format(req.outputTokens)} tokens`
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
                <div className="cmp-speed-chart-foot">
                  <span>{t("最近 12 次请求")}</span>
                  <span>--- {t("本轮均速")}</span>
                </div>
              </div>

              {/* 最近一次请求：等首 token vs 生成耗时分段条 */}
              {lastReq && (
                <div className="cmp-last-req-box">
                  <div className="cmp-quota-row">
                    <strong>{t("最近一次请求")}</strong>
                    <small>
                      {numFmt.format(lastReq.outputTokens)} tokens ·{" "}
                      {formatElapsedZh(lastReq.totalMs ?? 0)}
                    </small>
                  </div>
                  {(() => {
                    const total = Math.max(1, lastReq.totalMs ?? 1);
                    const ttftPct = Math.min(
                      88,
                      Math.max(6, ((lastReq.ttftMs ?? 0) / total) * 100),
                    );
                    return (
                      <div className="cmp-ttft-bar" aria-hidden="true">
                        <span
                          className="cmp-ttft-seg is-wait"
                          style={{ width: `${ttftPct}%` }}
                        />
                        <span
                          className="cmp-ttft-seg is-gen"
                          style={{ width: `${Math.max(12, 100 - ttftPct)}%` }}
                        />
                      </div>
                    );
                  })()}
                  <div className="cmp-ttft-legend">
                    <span>
                      <i className="cmp-dot is-wait" />
                      {t("等首 token")} {formatElapsedZh(lastReq.ttftMs ?? 0)}
                    </span>
                    <span>
                      <i className="cmp-dot is-gen" />
                      {t("生成")} {formatElapsedZh(lastReq.genMs ?? 0)}
                    </span>
                  </div>
                  <div className="cmp-kv-row">
                    <span>{t("只算生成")}</span>
                    <strong>
                      {lastReq.genTps ? `${lastReq.genTps} tok/s` : "--"}
                    </strong>
                  </div>
                </div>
              )}

              <div className="cmp-kv-grid">
                <div className="cmp-kv-row">
                  <span>{t("本会话均速")}</span>
                  <strong>
                    {sessionMetrics?.avgTps
                      ? `${sessionMetrics.avgTps} tok/s · ${sessionMetrics.requestCount} ${t("次请求")}`
                      : displayTps
                        ? `${Math.round(displayTps)} tok/s`
                        : "--"}
                  </strong>
                </div>
                <div className="cmp-kv-row">
                  <span>{t("平均等首 token")}</span>
                  <strong>
                    {sessionMetrics?.avgTtftMs !== undefined
                      ? formatElapsedZh(sessionMetrics.avgTtftMs)
                      : "--"}
                  </strong>
                </div>
              </div>

              <div className="cmp-foot">
                <span>
                  {tokens
                    ? t("按 {p0} 单价估算", { p0: modelId || t("默认模型") })
                    : t("实时采集本会话输出指标")}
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
                  {t("完整统计")}
                </button>
              </div>
            </>
          )}

          {activePopover === "context" && (
            <>
              <div className="cmp-head">
                <strong>{t("上下文")}</strong>
                <span className="cmp-model-pill" title={modelId}>
                  {modelId || agentMeta?.name || agentId}
                </span>
              </div>

              {/* 多色分段占比条：系统 / 工具输出 / 对话消息 */}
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

              <div className="cmp-ctx-headline">
                <strong>
                  {contextInfo.contextWindow ? `${contextInfo.percent}%` : "—"}
                </strong>
                <span>
                  · {formatCompactTokensZh(contextInfo.usedTokens)} /{" "}
                  {contextInfo.contextWindow
                    ? formatCompactTokensZh(contextInfo.contextWindow)
                    : t("未知")}
                </span>
              </div>

              {/* 本会话与上次请求明细（对照 Kettu 图 3） */}
              <div className="cmp-session-block">
                <div className="cmp-session-row-head">
                  <strong>{t("本会话")}</strong>
                  <span>{formatCompactTokensZh(sessionTotalTok)} tokens</span>
                </div>
                <div className="cmp-session-row-sub">
                  <span>
                    {t("输入")}{" "}
                    {formatCompactTokensZh(
                      sessionMetrics?.totalInput ?? tokens?.input ?? 0,
                    )}
                  </span>
                  <span>
                    {t("输出")}{" "}
                    {formatCompactTokensZh(
                      sessionMetrics?.totalOutput ?? tokens?.output ?? 0,
                    )}
                  </span>
                  <span>
                    {t("缓存命中")}{" "}
                    {sessionCacheHit !== undefined ? `${sessionCacheHit}%` : "--"}
                  </span>
                </div>
              </div>

              {lastReq && (
                <div className="cmp-session-block">
                  <div className="cmp-session-row-head">
                    <strong>{t("上次请求")}</strong>
                    <span>
                      {formatCompactTokensZh(
                        lastReq.inputTokens + lastReq.outputTokens,
                      )}{" "}
                      tokens
                    </span>
                  </div>
                  <div className="cmp-session-row-sub">
                    <span>
                      {t("输入")} {formatCompactTokensZh(lastReq.inputTokens)}
                    </span>
                    <span>
                      {t("输出")} {formatCompactTokensZh(lastReq.outputTokens)}
                    </span>
                    <span>
                      {t("缓存命中")}{" "}
                      {lastReqCacheHit !== undefined
                        ? `${lastReqCacheHit}%`
                        : "--"}
                    </span>
                  </div>
                </div>
              )}

              <div className="cmp-foot">
                <span>
                  {t("对话消息")} {messages.length} {t("条")}
                </span>
                <span>
                  {t("剩余")} {Math.max(0, 100 - contextInfo.percent)}%
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
