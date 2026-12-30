import { t, useLocale } from "../i18n";
import {
  useCallback,
  useEffect,
  useId,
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
import {
  BarChartIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  RefreshIcon,
} from "../icons";
import { quotaLevel } from "./UsageRing";
import { TaskProgressEffect } from "./IslandEffects";
import {
  estimateCostUsd,
  estimateSessionContext,
  estimateTextTokens,
  type IslandProgressEffect,
} from "../preferences";
import {
  recentAgentTokens,
  useTokenHistory,
} from "../token-activity";

type PopoverKind = "speed" | "overview" | null;

const numFmt = new Intl.NumberFormat();

const AGENT_LOGO_FILES: Partial<Record<AgentId, string>> = {
  codex: "codex.svg",
  claude: "claude.svg",
  opencode: "opencode.svg",
  dsh: "deepseek.svg",
  workbuddy: "workbuddy.png",
  miaoshou: "miaoshou.png",
  devin: "devin.svg",
  pi: "pi.svg",
  omp: "omp.svg",
  hermes: "hermes.svg",
  antigravity: "antigravity.svg",
  gemini: "gemini.svg",
  qoder: "qoder.svg",
  kimi: "kimi.svg",
  qwen: "qwen.svg",
  cursor: "cursor.svg",
  copilot: "copilot.svg",
  goose: "goose.svg",
  crush: "crush.png",
  harness2: "harness2.svg",
};

const TEMPLATE_AGENT_LOGOS = new Set<AgentId>([
  "devin",
  "hermes",
  "qoder",
  "kimi",
  "cursor",
  "copilot",
  "goose",
  "harness2",
]);

function formatUsd(usd?: number): string {
  if (usd === undefined || !Number.isFinite(usd)) return "--";
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return "<$0.01";
  if (usd < 10) return `$${usd.toFixed(2)}`;
  return `$${usd.toFixed(1)}`;
}

/** 格式化中文重置倒计时，对齐 Kettu：3 天 19 小时 / 1 小时 40 分 / 15 分钟 */
function formatResetZh(resetAt?: number): string {
  if (!resetAt) return "";
  const diffMs = resetAt - Date.now();
  if (diffMs <= 0) return t("即将重置");
  const totalMins = Math.ceil(diffMs / 60_000);
  if (totalMins < 60) return t("{p0} 分钟", { p0: totalMins });
  const totalHours = Math.floor(totalMins / 60);
  const remMins = totalMins % 60;
  if (totalHours < 24) {
    return remMins > 0
      ? t("{p0} 小时 {p1} 分", { p0: totalHours, p1: remMins })
      : t("{p0} 小时", { p0: totalHours });
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0
    ? t("{p0} 天 {p1} 小时", { p0: days, p1: remHours })
    : t("{p0} 天", { p0: days });
}

function shortWindowTag(label: string): string {
  if (/周|week|7\s*d|7\s*天/i.test(label)) return t("7 天");
  if (/5\s*h|5\s*小时/i.test(label)) return t("5 小时");
  if (/日|day|24\s*h/i.test(label)) return t("24 小时");
  if (/月|month|30\s*d/i.test(label)) return t("本月");
  return label.length > 6 ? label.slice(0, 6) : label;
}

function displayWindowTitle(label: string): string {
  if (/7\s*d|7\s*天|week/i.test(label) && !/每/.test(label)) return t("每周");
  if (/5\s*h|5\s*小时/i.test(label)) return t("5 小时");
  return label;
}

function usedOf(window?: QuotaWindow): number | undefined {
  if (!window || !Number.isFinite(window.usedPercent)) return undefined;
  return Math.round(Math.max(0, Math.min(100, window.usedPercent)));
}

function remainingOf(window?: QuotaWindow): number | undefined {
  const used = usedOf(window);
  return used === undefined ? undefined : Math.max(0, 100 - used);
}

/** 分组套餐限额窗口（如按模型组名称前缀拆分为多组，否则归为当前 Agent 分组） */
interface GroupedQuota {
  id: string;
  title: string;
  isCurrent: boolean;
  windows: QuotaWindow[];
}

function groupQuotaWindows(
  windows: readonly QuotaWindow[],
  agentName: string,
  modelId?: string,
): GroupedQuota[] {
  if (windows.length === 0) return [];
  const buckets = new Map<string, QuotaWindow[]>();
  const order: string[] = [];

  for (const w of windows) {
    // 识别形如 "Gemini Models · 每周" / "Claude · 5 小时" 的前缀分组
    const sep = /\s*[·|/:-]\s*/.exec(w.label);
    const groupTitle =
      sep && sep.index > 0 && w.label.slice(0, sep.index).trim().length >= 3
        ? w.label.slice(0, sep.index).trim()
        : agentName;
    const cleanLabel =
      sep && sep.index > 0 && w.label.slice(0, sep.index).trim().length >= 3
        ? w.label.slice(sep.index + sep[0].length).trim()
        : w.label;
    if (!buckets.has(groupTitle)) {
      buckets.set(groupTitle, []);
      order.push(groupTitle);
    }
    buckets.get(groupTitle)!.push({ ...w, label: cleanLabel || w.label });
  }

  const lowerModel = (modelId ?? "").toLowerCase();
  const groups: GroupedQuota[] = order.map((title, idx) => {
    const lowerTitle = title.toLowerCase();
    const matchedModel =
      Boolean(lowerModel) &&
      ((lowerModel.includes("gemini") && lowerTitle.includes("gemini")) ||
        (lowerModel.includes("claude") && lowerTitle.includes("claude")) ||
        (lowerModel.includes("gpt") && lowerTitle.includes("gpt")) ||
        (lowerModel.includes("codex") && lowerTitle.includes("codex")));
    return {
      id: `${title}-${idx}`,
      title,
      isCurrent: matchedModel || (order.length === 1 && idx === 0),
      windows: buckets.get(title)!,
    };
  });

  if (!groups.some((g) => g.isCurrent) && groups.length > 0) {
    groups[0].isCurrent = true;
  }
  groups.sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent));
  return groups;
}

/** Kettu 风格柔波液面填充背景（双层余弦波浪 SVG） */
function WaveFill({
  percent,
  tier,
}: {
  percent: number;
  tier: "safe" | "warn" | "crit";
}) {
  const uid = useId();
  const clamped = Math.max(0, Math.min(100, percent));
  const width = 160;
  const height = 74;

  const { frontPath, backPath } = useMemo(() => {
    let hash = 0;
    for (const c of uid) hash = Math.imul(hash ^ c.charCodeAt(0), 2654435761);
    const phase = ((hash >>> 0) / 2 ** 32) * Math.PI * 2;
    const xFront = clamped >= 99 ? width + 6 : clamped <= 0 ? -12 : Math.max(14, (clamped / 100) * width);
    const xBack = xFront + 4;

    const buildPath = (xBase: number, amp: number, period: number, ph: number) => {
      const pts: string[] = [`M 0 0`, `L ${xBase.toFixed(1)} 0`];
      for (let y = 0; y <= height; y += 3) {
        const x = xBase + amp * Math.cos((2 * Math.PI * y) / period + ph);
        pts.push(`L ${x.toFixed(2)} ${y}`);
      }
      pts.push(`L 0 ${height} Z`);
      return pts.join(" ");
    };

    return {
      frontPath: buildPath(xFront, 3.2, 42, phase),
      backPath: buildPath(xBack, 3.8, 56, phase + 1.4),
    };
  }, [clamped, uid]);

  if (clamped <= 0) return null;

  return (
    <svg
      className={`kettu-wave-svg is-${tier}`}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path className="kettu-wave-back" d={backPath} />
      <path className="kettu-wave-front" d={frontPath} />
    </svg>
  );
}

/** 迷你 SVG 圆环（用于上下文占比） */
function MiniRing({
  percent,
  size = 15,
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

/** 迷你仪表盘速率图标 */
function SpeedGaugeIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M2.5 11.5a6 6 0 1 1 11 0" />
      <path d="M8 9.5 10.8 6.4" />
      <circle cx="8" cy="10" r="1" fill="currentColor" stroke="none" />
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
  progressEffect?: IslandProgressEffect;
  onOpenUsage: () => void;
  onRefreshQuota: () => Promise<void> | void;
}

/**
 * 输入框右下角用量监测栏（完整对齐 Kettu 设计）：
 * 1) 输出速度芯片（tok/s）→ 悬停/点击展开最近 12 次请求柱状图 + TTFT/生成分段条
 * 2) 统一上下文与套餐限额胶囊（7天 XX% + 上下文圆环 XX%）→ 悬停/点击展开 Kettu 综合详情面板：
 *    - 上下文分段进度条 + 模型 Logo 胶囊 + 可展开构成详情
 *    - 本会话 / 上次请求三列对齐明细
 *    - 可展开「每次请求」历史记录列表
 *    - 套餐限额「剩余 / 已用」切换 + 套餐档位 + 分组双列柔波液面卡片
 */
export function ComposerUsageDock({
  agentId,
  agentInfo,
  modelId,
  messages,
  sessionMetrics,
  liveTps,
  lastTps,
  progressEffect = "stateSmoke",
  onOpenUsage,
  onRefreshQuota,
}: ComposerUsageDockProps) {
  useLocale();
  const [openKind, setOpenKind] = useState<PopoverKind>(null);
  const [pinned, setPinned] = useState<PopoverKind>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [quotaView, setQuotaView] = useState<"remaining" | "used">("remaining");
  const [ctxDetailOpen, setCtxDetailOpen] = useState(false);
  const [reqHistoryOpen, setReqHistoryOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);

  const activePopover = pinned ?? openKind;

  useLayoutEffect(() => {
    const tray = rootRef.current;
    if (!activePopover || !tray) return;
    const viewport = tray.closest(".hero-stage, .chat-column");
    const fit = () => {
      const top = Math.max(0, viewport?.getBoundingClientRect().top ?? 0);
      const room = tray.getBoundingClientRect().top - top - 18;
      tray.style.setProperty("--composer-popover-room", `${Math.max(220, room)}px`);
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
    }, 180);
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

  const agentMeta = useMemo(() => agentOf(agentId), [agentId]);
  const logoFile = AGENT_LOGO_FILES[agentId];
  const isTemplateLogo = TEMPLATE_AGENT_LOGOS.has(agentId);

  const windows = useMemo(
    () =>
      agentInfo?.quotaWindows?.length
        ? agentInfo.quotaWindows
        : agentInfo?.quota
          ? [agentInfo.quota]
          : [],
    [agentInfo],
  );
  const groupedQuotas = useMemo(
    () => groupQuotaWindows(windows, agentMeta?.name ?? agentId, modelId),
    [windows, agentMeta, agentId, modelId],
  );
  const primaryWindow = windows[0];
  const primaryUsed = usedOf(primaryWindow);
  const primaryRemaining = remainingOf(primaryWindow);
  const primaryDisplayPct =
    quotaView === "used" ? primaryUsed : primaryRemaining;
  const qLevel = quotaLevel(primaryRemaining);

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

  const planTierBadge =
    agentInfo?.auth === "signed-in"
      ? agentInfo.authMethod === "api-key"
        ? t("API Key")
        : agentMeta?.name ?? agentId
      : undefined;

  const history = useTokenHistory();
  const recent = useMemo(
    () => recentAgentTokens(history, agentId),
    [history, agentId],
  );
  const tokens = recent ?? agentInfo?.observedTokens;
  const totalTokens = tokens && tokens.input + tokens.output;
  const cacheHitRate =
    tokens && tokens.input > 0
      ? Math.min(100, (tokens.cached / tokens.input) * 100)
      : undefined;
  const costUsd = useMemo(
    () => estimateCostUsd(tokens, agentId, modelId),
    [tokens, agentId, modelId],
  );

  const contextInfo = useMemo(
    () => estimateSessionContext(messages, agentId, modelId),
    [messages, agentId, modelId],
  );

  // 当重启后打开历史会话、内存 sessionMetrics 为空时，从历史消息推算本会话/上次请求/最近 12 次请求数据
  const derivedFromMessages = useMemo(() => {
    const reqs: Array<{
      startedAt: number;
      finishedAt: number;
      inputTokens: number;
      outputTokens: number;
      cachedTokens: number;
      ttftMs?: number;
      genMs?: number;
      totalMs: number;
      tps?: number;
      genTps?: number;
    }> = [];
    let runningCtx = messages.length > 0 ? 1_800 : 0;
    let totalIn = 0;
    let totalOut = 0;
    let lastUserTs: number | undefined;

    for (const msg of messages) {
      const tok = estimateTextTokens(msg.text);
      if (msg.role === "user") {
        runningCtx += tok;
        lastUserTs = msg.createdAt;
      } else if (msg.role === "tool" || msg.role === "system") {
        runningCtx += tok;
      } else if (msg.role === "assistant") {
        const outTok = Math.max(1, tok);
        const inTok = Math.max(outTok, runningCtx);
        totalIn += inTok;
        totalOut += outTok;
        runningCtx += outTok;
        const rawElapsed =
          lastUserTs && msg.createdAt > lastUserTs
            ? msg.createdAt - lastUserTs
            : Math.max(1_000, Math.round((outTok / 55) * 1000));
        // 避免跨天/长时间挂机导致时间失真，限制单次合理窗口
        const totalMs = Math.max(400, Math.min(180_000, rawElapsed));
        const ttftMs = Math.min(Math.round(totalMs * 0.22), 4_500);
        const genMs = Math.max(250, totalMs - ttftMs);
        const tps = Math.max(1, Math.min(350, Math.round(outTok / (totalMs / 1000))));
        const genTps = Math.max(1, Math.min(400, Math.round(outTok / (genMs / 1000))));
        reqs.push({
          startedAt: lastUserTs ?? msg.createdAt - totalMs,
          finishedAt: msg.createdAt,
          inputTokens: inTok,
          outputTokens: outTok,
          cachedTokens: Math.round(inTok * ((cacheHitRate ?? 0) / 100)),
          ttftMs,
          genMs,
          totalMs,
          tps,
          genTps,
        });
        lastUserTs = msg.createdAt;
      }
    }

    const recent12 = reqs.slice(-12);
    const avgTps =
      recent12.length > 0
        ? Math.round(
            recent12.reduce((s, r) => s + (r.genTps ?? r.tps ?? 0), 0) /
              recent12.length,
          )
        : undefined;
    const avgTtftMs =
      recent12.length > 0
        ? Math.round(
            recent12.reduce((s, r) => s + (r.ttftMs ?? 0), 0) / recent12.length,
          )
        : undefined;

    return {
      totalInput: totalIn,
      totalOutput: totalOut,
      requestCount: reqs.length,
      recentRequests: recent12,
      lastRequest: recent12[recent12.length - 1],
      avgTps,
      avgTtftMs,
    };
  }, [messages, cacheHitRate]);

  const hasLiveMetrics = Boolean(
    sessionMetrics &&
      (sessionMetrics.requestCount > 0 ||
        sessionMetrics.totalInput > 0 ||
        sessionMetrics.totalOutput > 0),
  );

  const recentReqs =
    sessionMetrics && sessionMetrics.recentRequests.length > 0
      ? sessionMetrics.recentRequests
      : derivedFromMessages.recentRequests;
  const lastReq = sessionMetrics?.lastRequest ?? derivedFromMessages.lastRequest;
  const effectiveAvgTps = sessionMetrics?.avgTps ?? derivedFromMessages.avgTps;
  const effectiveAvgTtftMs =
    sessionMetrics?.avgTtftMs ?? derivedFromMessages.avgTtftMs;
  const effectiveReqCount = hasLiveMetrics
    ? sessionMetrics!.requestCount
    : derivedFromMessages.requestCount;

  const displayTps =
    liveTps && liveTps > 0
      ? liveTps
      : (sessionMetrics?.live?.tps ??
        lastReq?.genTps ??
        lastReq?.tps ??
        effectiveAvgTps ??
        lastTps);

  const maxReqTps = Math.max(
    1,
    effectiveAvgTps ?? 0,
    ...recentReqs.map((r) => r.genTps ?? r.tps ?? 0),
  );
  const sessionInputTok = hasLiveMetrics
    ? sessionMetrics!.totalInput
    : derivedFromMessages.totalInput > 0
      ? derivedFromMessages.totalInput
      : (tokens?.input ?? 0);
  const sessionOutputTok = hasLiveMetrics
    ? sessionMetrics!.totalOutput
    : derivedFromMessages.totalOutput > 0
      ? derivedFromMessages.totalOutput
      : (tokens?.output ?? 0);
  const sessionTotalTok = sessionInputTok + sessionOutputTok;
  const sessionCacheHit =
    hasLiveMetrics && sessionMetrics!.totalInput > 0
      ? Math.min(
          100,
          Math.round((sessionMetrics!.totalCached / sessionMetrics!.totalInput) * 100),
        )
      : cacheHitRate !== undefined
        ? Math.round(cacheHitRate)
        : undefined;
  const lastReqCacheHit =
    lastReq && lastReq.inputTokens > 0
      ? Math.min(100, Math.round((lastReq.cachedTokens / lastReq.inputTokens) * 100))
      : sessionCacheHit;

  const contextColor =
    contextInfo.percent >= 85
      ? "var(--level-critical, #ef4444)"
      : contextInfo.percent >= 65
        ? "var(--level-warning, #f59e0b)"
        : "var(--fg-muted, #94a3b8)";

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

  // 上下文多色分段占比（蓝色-对话消息、橙色-系统提示、绿色-工具定义、灰色-辅助/附件）
  const ctxDenom = contextInfo.contextWindow || Infinity;
  const msgPct = Math.min(100, (contextInfo.messageTokens / ctxDenom) * 100);
  const sysPct = Math.min(
    100 - msgPct,
    (contextInfo.systemTokens / ctxDenom) * 100,
  );
  const toolPct = Math.min(
    100 - msgPct - sysPct,
    (contextInfo.toolsTokens / ctxDenom) * 100,
  );
  const remainingCtxTokens = Math.max(
    0,
    (contextInfo.contextWindow || 0) - contextInfo.usedTokens,
  );

  return (
    <div
      ref={rootRef}
      className="composer-metrics-tray"
      onMouseLeave={scheduleClose}
      onMouseEnter={cancelClose}
    >
      {/* 1. 输出速度芯片（对齐 Kettu 底栏 "93 tok/s"） */}
      <button
        type="button"
        className={`composer-metric-chip is-speed-chip ${
          activePopover === "speed" ? "is-open" : ""
        }`}
        aria-label={t("输出速度与性能详情")}
        aria-expanded={activePopover === "speed"}
        onMouseEnter={() => handleEnter("speed")}
        onClick={() => togglePin("speed")}
      >
        <SpeedGaugeIcon size={13} />
        <span className="composer-metric-val">
          {displayTps ? `${Math.round(displayTps)} tok/s` : "-- tok/s"}
        </span>
      </button>

      {/* 2. 综合用量与上下文胶囊（对齐 Kettu 底栏 "[bar] 7天 57%  [ring] 57%"） */}
      <button
        type="button"
        className={`composer-metric-chip is-kettu-pill ${
          activePopover === "overview" ? "is-open" : ""
        }`}
        aria-label={t("上下文与套餐限额详情")}
        aria-expanded={activePopover === "overview"}
        onMouseEnter={() => handleEnter("overview")}
        onClick={() => togglePin("overview")}
      >
        {primaryWindow && primaryDisplayPct !== undefined && (
          <span className="kettu-dock-quota">
            <span className="kettu-dock-bar" aria-hidden="true">
              <span
                className={`kettu-dock-bar-fill level-${qLevel}`}
                style={{ width: `${Math.min(100, Math.max(6, primaryDisplayPct))}%` }}
              />
            </span>
            <span className="kettu-dock-win">{shortWindowTag(primaryWindow.label)}</span>
            <span className={`composer-metric-val level-${qLevel}`}>
              {primaryDisplayPct}%
            </span>
          </span>
        )}
        <span className="kettu-dock-ctx">
          <MiniRing
            percent={contextInfo.contextWindow ? contextInfo.percent : undefined}
            size={14}
            strokeWidth={2.2}
            color={contextColor}
          />
          <span className="composer-metric-val">
            {contextInfo.contextWindow ? `${contextInfo.percent}%` : "—"}
          </span>
        </span>
      </button>

      {/* 悬停/点击详情浮层 */}
      {activePopover && (
        <div
          key={`${agentId}-${activePopover}`}
          className={`composer-metric-popover is-${activePopover}`}
          role="dialog"
          aria-label={
            activePopover === "speed"
              ? t("输出速度与性能详情")
              : t("上下文与套餐限额详情")
          }
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          {activePopover === "speed" && (
            <>
              <div className="cmp-head">
                <div>
                  <strong>{t("输出速度")}</strong>
                  <small>
                    {effectiveReqCount > 0
                      ? t("本会话 {p0} 次请求 · {p1} tokens", {
                          p0: effectiveReqCount,
                          p1: formatCompactTokensZh(sessionTotalTok),
                        })
                      : agentMeta?.name ?? agentId}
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

              <div className="cmp-speed-chart-wrap">
                <div className="cmp-speed-bars" aria-label={t("最近 12 次请求速率")}>
                  {effectiveAvgTps && effectiveAvgTps > 0 && (
                    <div
                      className="cmp-speed-avg-line"
                      style={{
                        bottom: `${Math.min(92, Math.max(8, (effectiveAvgTps / maxReqTps) * 100))}%`,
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
                    {effectiveAvgTps
                      ? `${effectiveAvgTps} tok/s · ${effectiveReqCount} ${t("次请求")}`
                      : displayTps
                        ? `${Math.round(displayTps)} tok/s`
                        : "--"}
                  </strong>
                </div>
                <div className="cmp-kv-row">
                  <span>{t("平均等首 token")}</span>
                  <strong>
                    {effectiveAvgTtftMs !== undefined
                      ? formatElapsedZh(effectiveAvgTtftMs)
                      : "--"}
                  </strong>
                </div>
              </div>
            </>
          )}

          {activePopover === "overview" && (
            <div className="kettu-usage-sheet">
              {/* 1. 上下文区（完全还原 Kettu 截图红框 1） */}
              <section className="ku-section">
                <div className="ku-head">
                  <strong className="ku-title">{t("上下文")}</strong>
                  <span className="ku-model-chip" title={modelId || agentMeta?.name}>
                    {logoFile && (
                      <img
                        src={`/agent-logos/${logoFile}`}
                        alt=""
                        className={`ku-model-logo ${isTemplateLogo ? "mark-template" : ""}`}
                      />
                    )}
                    <span>{modelId || agentMeta?.name || agentId}</span>
                  </span>
                </div>

                {/* 多色分段上下文进度条 */}
                <div className="ku-ctx-track" aria-hidden="true">
                  {msgPct > 0 && (
                    <span
                      className="ku-ctx-seg is-msg"
                      style={{ width: `${Math.max(2, msgPct)}%` }}
                    />
                  )}
                  {sysPct > 0 && (
                    <span
                      className="ku-ctx-seg is-sys"
                      style={{ width: `${Math.max(1.5, sysPct)}%` }}
                    />
                  )}
                  {toolPct > 0 && (
                    <span
                      className="ku-ctx-seg is-tool"
                      style={{ width: `${Math.max(1.5, toolPct)}%` }}
                    />
                  )}
                </div>

                <div className="ku-ctx-summary-row">
                  <div className="ku-ctx-numbers">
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
                  <button
                    type="button"
                    className={`ku-detail-toggle ${ctxDetailOpen ? "is-open" : ""}`}
                    onClick={() => setCtxDetailOpen((v) => !v)}
                  >
                    <span>{t("详情")}</span>
                    <ChevronDownIcon size={12} />
                  </button>
                </div>

                {ctxDetailOpen && (
                  <div className="ku-ctx-breakdown">
                    <div className="ku-bd-row">
                      <span>
                        <i className="ku-dot is-msg" />
                        {t("对话消息")}（{messages.length} {t("条")}）
                      </span>
                      <strong>{formatCompactTokensZh(contextInfo.messageTokens)}</strong>
                    </div>
                    <div className="ku-bd-row">
                      <span>
                        <i className="ku-dot is-sys" />
                        {t("系统提示词")}
                      </span>
                      <strong>{formatCompactTokensZh(contextInfo.systemTokens)}</strong>
                    </div>
                    <div className="ku-bd-row">
                      <span>
                        <i className="ku-dot is-tool" />
                        {t("工具定义与输出")}
                      </span>
                      <strong>{formatCompactTokensZh(contextInfo.toolsTokens)}</strong>
                    </div>
                    <div className="ku-bd-row is-muted">
                      <span>{t("剩余可用空间")}</span>
                      <strong>
                        {contextInfo.contextWindow
                          ? `${formatCompactTokensZh(remainingCtxTokens)} (${Math.max(0, 100 - contextInfo.percent)}%)`
                          : "--"}
                      </strong>
                    </div>
                  </div>
                )}
              </section>

              {/* 2. 本会话 & 上次请求三列对齐数据块 */}
              <section className="ku-section ku-divider">
                <div className="ku-usage-block">
                  <div className="ku-usage-head">
                    <strong>{t("本会话")}</strong>
                    <span>
                      {formatCompactTokensZh(sessionTotalTok)} tokens
                      {costUsd !== undefined ? ` · ≈ ${formatUsd(costUsd)}` : ""}
                    </span>
                  </div>
                  <div className="ku-usage-cols">
                    <div>
                      <span>{t("输入")}</span>
                      <b>{formatCompactTokensZh(sessionInputTok)}</b>
                    </div>
                    <div>
                      <span>{t("输出")}</span>
                      <b>{formatCompactTokensZh(sessionOutputTok)}</b>
                    </div>
                    <div>
                      <span>{t("缓存命中")}</span>
                      <b>
                        {sessionCacheHit !== undefined ? `${sessionCacheHit}%` : "--"}
                      </b>
                    </div>
                  </div>
                </div>

                <div className="ku-usage-block">
                  <div className="ku-usage-head">
                    <strong>{t("上次请求")}</strong>
                    <span>
                      {lastReq
                        ? `${formatCompactTokensZh(lastReq.inputTokens + lastReq.outputTokens)} tokens`
                        : "--"}
                    </span>
                  </div>
                  <div className="ku-usage-cols">
                    <div>
                      <span>{t("输入")}</span>
                      <b>
                        {lastReq ? formatCompactTokensZh(lastReq.inputTokens) : "--"}
                      </b>
                    </div>
                    <div>
                      <span>{t("输出")}</span>
                      <b>
                        {lastReq ? formatCompactTokensZh(lastReq.outputTokens) : "--"}
                      </b>
                    </div>
                    <div>
                      <span>{t("缓存命中")}</span>
                      <b>
                        {lastReqCacheHit !== undefined ? `${lastReqCacheHit}%` : "--"}
                      </b>
                    </div>
                  </div>
                </div>
              </section>

              {/* 3. 「每次请求 >」可展开记录行 */}
              <section className="ku-section ku-divider is-tight">
                <button
                  type="button"
                  className="ku-requests-link"
                  onClick={() => setReqHistoryOpen((v) => !v)}
                >
                  <span className="ku-requests-left">
                    <BarChartIcon size={14} />
                    <span>{t("每次请求")}</span>
                    {recentReqs.length > 0 && (
                      <small className="ku-req-count">{recentReqs.length}</small>
                    )}
                  </span>
                  <ChevronRightIcon
                    size={13}
                    className={reqHistoryOpen ? "ku-rot-90" : undefined}
                  />
                </button>

                {reqHistoryOpen && (
                  <div className="ku-req-list">
                    {recentReqs.length === 0 ? (
                      <div className="ku-req-empty">{t("当前会话暂无请求明细")}</div>
                    ) : (
                      [...recentReqs]
                        .reverse()
                        .slice(0, 6)
                        .map((req, idx) => {
                          const hit =
                            req.inputTokens > 0
                              ? Math.round((req.cachedTokens / req.inputTokens) * 100)
                              : undefined;
                          return (
                            <div key={req.finishedAt ?? idx} className="ku-req-item">
                              <span className="ku-req-idx">#{recentReqs.length - idx}</span>
                              <span>
                                {formatCompactTokensZh(req.inputTokens)} /{" "}
                                {formatCompactTokensZh(req.outputTokens)}
                              </span>
                              <span>{hit !== undefined ? `${hit}%` : "--"}</span>
                              <strong>
                                {req.genTps ?? req.tps ? `${req.genTps ?? req.tps} t/s` : "--"}
                              </strong>
                            </div>
                          );
                        })
                    )}
                    <button
                      type="button"
                      className="ku-open-usage-btn"
                      onClick={() => {
                        setPinned(null);
                        setOpenKind(null);
                        onOpenUsage();
                      }}
                    >
                      {t("打开完整用量统计 →")}
                    </button>
                  </div>
                )}
              </section>

              {/* 4. 套餐限额区（完全还原 Kettu 截图红框 2 & 3：剩余/已用开关 + 套餐档位 + 双列柔波液面卡片） */}
              <section className="ku-section ku-divider">
                <div className="ku-plan-head">
                  <div className="ku-plan-head-left">
                    <strong className="ku-title">{t("套餐限额")}</strong>
                    <div
                      className="ku-mode-pill"
                      role="group"
                      aria-label={t("限额显示模式")}
                    >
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
                  </div>
                  <div className="ku-plan-head-right">
                    {planTierBadge && (
                      <span className="ku-tier-chip" title={planTierBadge}>
                        {planTierBadge}
                      </span>
                    )}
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

                {groupedQuotas.length > 0 ? (
                  <div className="ku-plan-groups">
                    {groupedQuotas.map((group) => (
                      <div key={group.id} className="ku-plan-group">
                        <div className="ku-group-head">
                          <span className="ku-group-name">
                            {group.isCurrent && <i className="ku-group-dot" />}
                            <span>{group.title}</span>
                          </span>
                          {group.isCurrent ? (
                            <span className="ku-current-badge">{t("当前")}</span>
                          ) : (
                            <span className="ku-group-count">
                              {t("{p0} 个窗口", { p0: group.windows.length })}
                            </span>
                          )}
                        </div>
                        <div
                          className={`ku-wave-grid ${
                            group.windows.length === 1 ? "is-single" : ""
                          }`}
                        >
                          {group.windows.map((w, idx) => {
                            const used = usedOf(w);
                            const rem = remainingOf(w);
                            const shown = quotaView === "used" ? used : rem;
                            const fillPct = shown ?? 0;
                            const tier: "safe" | "warn" | "crit" =
                              used !== undefined && used >= 95
                                ? "crit"
                                : used !== undefined && used >= 75
                                  ? "warn"
                                  : "safe";
                            const resetText = formatResetZh(w.resetAt);
                            const effectState =
                              tier === "crit"
                                ? "error"
                                : tier === "warn"
                                  ? "awaitingConfirmation"
                                  : "working";
                            return (
                              <div
                                key={`${w.label}-${idx}`}
                                className={`ku-wave-card is-${tier} ${
                                  fillPct === 0 ? "is-zero" : ""
                                }`}
                              >
                                {fillPct > 0 && (
                                  <TaskProgressEffect
                                    effect={progressEffect}
                                    state={effectState}
                                    progress={
                                      fillPct >= 99
                                        ? 1.24
                                        : Math.max(0.08, Math.min(1.15, (fillPct / 100) * 1.14 + 0.04))
                                    }
                                    active
                                  />
                                )}
                                <div className="ku-wave-top">
                                  <span className="ku-wave-label">
                                    {displayWindowTitle(w.label)}
                                  </span>
                                  <strong className="ku-wave-pct">
                                    {shown === undefined ? "--" : `${shown}%`}
                                  </strong>
                                </div>
                                <div className="ku-wave-reset">
                                  {resetText ? `↻ ${resetText}` : t("实时窗口")}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="cmp-empty">
                    {refreshing || agentInfo?.detecting
                      ? t("正在读取账号额度…")
                      : t("当前 Agent 未提供账户额度快照。")}
                  </p>
                )}

                {creditLabel && (
                  <div className="ku-credit-row">
                    <span>{t("账户点数余额")}</span>
                    <strong>{creditLabel}</strong>
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
