import { t, useLocale } from "../i18n";
import { useId, useMemo, useState, type ReactNode } from "react";
import {
  agentOf,
  type AgentInfo,
  type QuotaWindow,
  type TokenHistory,
  type UsageRange,
} from "@codexhud/contracts";
import { QuotaBar, quotaLevel } from "./UsageRing";
import {
  recentAgentTokens,
  tokenFields,
  usageRangeLabel,
} from "../token-activity";

const numbers = new Intl.NumberFormat();
const dates = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const intervals = ["24h", "7d", "30d"] as const;
const origins: Partial<Record<AgentInfo["id"], string>> = {
  codex: "Codex 会话记录",
  claude: "Claude Code 会话记录",
  antigravity: "Antigravity CLI 与桌面会话",
  dsh: "DeepSeek Harness 会话记录",
  workbuddy: "WorkBuddy 会话记录",
  miaoshou: "妙手 会话记录",
  opencode: "OpenCode 会话数据库",
  pi: "Pi 会话记录",
  omp: "Oh My Pi 会话记录",
  devin: "Devin 会话数据库",
  hermes: "Hermes 会话数据库",
  gemini: "Gemini CLI 会话记录",
  qoder: "Qoder CLI 会话记录",
  kimi: "Kimi Code 会话记录",
  qwen: "Qwen Code 会话记录",
  cursor: "Cursor CLI 会话记录",
  copilot: "GitHub Copilot 会话记录",
  goose: "Goose 会话记录",
  crush: "Crush 会话记录",
  harness2: "Harness2 会话记录",
};
function isWeekly(window: QuotaWindow) {
  return /(?:^|[^a-z0-9])(?:weekly|7d)(?:$|[^a-z0-9])|每周/i.test(
    `${window.id ?? ""} ${window.label}`,
  );
}

export function islandStripQuota(info?: AgentInfo) {
  if (info?.id !== "antigravity") return info?.quota;
  const all = (info.quotaWindows ?? (info.quota ? [info.quota] : [])).filter(
    (window) => Number.isFinite(window.usedPercent),
  );
  const weekly = all.filter((window) => isWeekly(window));
  const pool = weekly.length > 0 ? weekly : all;
  if (pool.length === 0) return info.quota;
  // 若有额度已归零（剩余 0%），但其它额度仍有余量（> 0%），自动跳过已归零项并切换显示仍有余量的额度
  const withRemaining = pool.filter(
    (window) => Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent))) > 0,
  );
  const candidates = withRemaining.length > 0 ? withRemaining : pool;
  return [...candidates].sort((a, b) => b.usedPercent - a.usedPercent)[0];
}

function compactQuotaLabel(window: QuotaWindow, agent: AgentInfo["id"]) {
  if (agent !== "antigravity") return window.label;
  return window.label
    .replace(/^Gemini Models\b/i, "Gemini")
    .replace(/^Claude and GPT models\b/i, t("第三方"))
    .replace(/\bWeekly\b/i, t("每周"));
}

export function shortTokens(n: number) {
  return Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
}
function resetTime(reset: number, now: number) {
  const minutes = Math.ceil((reset - now) / 60_000);
  if (minutes <= 0) return t("等待确认");
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) {
    const remainder = minutes % 60;
    return `${Math.floor(minutes / 60)}h${remainder ? ` ${remainder}m` : ""}`;
  }
  return new Date(reset).toLocaleDateString(undefined, {
    month: "numeric",
    day: "numeric",
  });
}

export function IslandAgentMetrics({
  info,
  history,
  now,
  header,
}: {
  info: AgentInfo;
  history?: TokenHistory | null;
  now: number;
  header: ReactNode;
}) {
  useLocale();
  const allWindows = info.quotaWindows ?? (info.quota ? [info.quota] : []);
  const windows =
    info.id === "antigravity"
      ? [...allWindows].sort(
          (a, b) => Number(isWeekly(b)) - Number(isWeekly(a)),
        )
      : allWindows;
  const showAccountDetails = info.id !== "codex";
  const credits = showAccountDetails ? info.credits : undefined;
  const sessionCredits = showAccountDetails ? info.sessionCredits : undefined;
  const hasQuota = windows.length > 0 || !!credits || !!sessionCredits;
  const [view, setView] = useState<"quota" | "tokens">();
  const mode = view ?? (hasQuota ? "quota" : "tokens");
  const recent = recentAgentTokens(history, info.id);
  const tokens = recent ?? info.observedTokens;
  return (
    <>
      <header className="island-card-head">
        {header}
        {showAccountDetails && hasQuota && (
          <div
            role="group"
            aria-label={agentOf(info.id).name + t(" 用量视图")}
            className="island-segments"
          >
            <button
              type="button"
              aria-pressed={mode === "quota"}
              onClick={() => setView("quota")}
            >
              {sessionCredits && !windows.length && !credits ? t("积分") : t("额度")}
            </button>
            <button
              type="button"
              aria-pressed={mode === "tokens"}
              onClick={() => setView("tokens")}
            >
              Token
            </button>
          </div>
        )}
      </header>
      {!showAccountDetails || (mode === "quota" && hasQuota) ? (
        <>
          {windows.slice(0, 2).map((window, index) => {
            const remaining = Math.round(
              Math.max(0, Math.min(100, 100 - window.usedPercent)),
            );
            return (
              <div
                className="island-window"
                key={window.id ?? window.label + index}
              >
                <span title={window.label}>
                  {compactQuotaLabel(window, info.id)}
                </span>
                <QuotaBar
                  remaining={remaining}
                  ariaLabel={window.label + t(" 剩余")}
                />
                <strong
                  className={`level-${quotaLevel(remaining)}`}
                  aria-label={t("剩余 {p0}%", { p0: remaining })}
                >
                  {remaining}%
                </strong>
                <time
                  title={
                    window.resetAt
                      ? t("重置于 ") + dates.format(window.resetAt)
                      : undefined
                  }
                >
                  {window.resetAt ? resetTime(window.resetAt, now) : "—"}
                </time>
              </div>
            );
          })}
          {credits && (
            <div className="island-balance">
              <span>{t("点数余额")}</span>
              <strong>
                {credits.unlimited
                  ? t("不限额")
                  : (credits.balance ??
                    (credits.hasCredits ? t("可用") : t("未提供")))}
              </strong>
            </div>
          )}
          {sessionCredits && (
            <div className="island-balance">
              <span>{t("会话已用积分")}</span>
              <strong>{numbers.format(sessionCredits.used)}</strong>
              <small className="island-metric-source" title={t("包含的本机会话数")}>
                · {sessionCredits.sessions} {t("会话")}
              </small>
            </div>
          )}
          {showAccountDetails && info.accountPlan && (
            <small className="island-metric-source island-account-plan">
              {info.accountPlan}
            </small>
          )}
        </>
      ) : (
        <>
          {tokens ? (
            <dl className="island-token-metrics" title={origins[info.id] ? t(origins[info.id]!) : undefined}>
              {tokenFields
                .filter(
                  ({ id, optional }) => !optional || tokens[id] !== undefined,
                )
                .map(({ id, label }) => (
                  <div key={id}>
                    <dt>{t(label)}</dt>
                    <dd title={numbers.format(tokens[id] ?? 0)}>
                      {shortTokens(tokens[id] ?? 0)}
                    </dd>
                  </div>
                ))}
            </dl>
          ) : (
            <small className="island-metric-source">
              {history === undefined ? t("正在读取 Token…") : t("暂无 Token 记录")}
            </small>
          )}
          {tokens && !recent && (
            <small className="island-metric-source">{t("工作台累计")}</small>
          )}
        </>
      )}
    </>
  );
}

interface CurvePoint {
  x: number;
  y: number;
}

/**
 * Fritsch-Carlson 单调三次样条路径生成：
 * 平滑连接各时间桶，同时严格保证不会在 0 值谷底或尖峰处产生过冲穿底。
 */
function buildMonotonePath(points: CurvePoint[]): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  if (n === 2) {
    return `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)} L ${points[1].x.toFixed(2)} ${points[1].y.toFixed(2)}`;
  }

  const dx: number[] = [];
  const dy: number[] = [];
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1].x - points[i].x;
    const dyi = points[i + 1].y - points[i].y;
    dx.push(dxi);
    dy.push(dyi);
    slopes.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const tangents = new Array<number>(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (slopes[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const h = Math.hypot(a, b);
      if (h > 3) {
        const s = 3 / h;
        tangents[i] = s * a * slopes[i];
        tangents[i + 1] = s * b * slopes[i];
      }
    }
  }

  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const seg = dx[i] / 3;
    const cp1x = p0.x + seg;
    const cp1y = p0.y + tangents[i] * seg;
    const cp2x = p1.x - seg;
    const cp2y = p1.y - tangents[i + 1] * seg;
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
  }
  return d;
}

export function IslandTokenOverview({
  history,
  range,
  changeRange,
  variant = "island",
}: {
  history?: TokenHistory | null;
  range: UsageRange;
  changeRange: (range: UsageRange) => void;
  variant?: "island" | "panel";
}) {
  useLocale();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [selected, setSelected] = useState<number>();
  const [hoveredAgent, setHoveredAgent] = useState<AgentInfo["id"]>();
  const [pinnedAgent, setPinnedAgent] = useState<AgentInfo["id"]>();

  const focusedAgent = pinnedAgent ?? hoveredAgent;

  const { buckets, series, maxPoint, total, byAgent } = useMemo(() => {
    const count = history?.count ?? 0;
    const buckets = Array.from(
      { length: count },
      () => new Map<AgentInfo["id"], number>(),
    );
    const byAgent = new Map<AgentInfo["id"], number>();
    for (const bucket of history?.buckets ?? []) {
      const n = bucket.input + bucket.output;
      const index = Math.floor(
        (bucket.start - history!.start) / history!.interval,
      );
      if (!buckets[index] || !n) continue;
      buckets[index].set(
        bucket.agent,
        (buckets[index].get(bucket.agent) ?? 0) + n,
      );
      byAgent.set(bucket.agent, (byAgent.get(bucket.agent) ?? 0) + n);
    }

    const sortedAgents = [...byAgent].sort((a, b) => b[1] - a[1]);
    let maxPoint = 1;
    const series = sortedAgents.map(([id, sum]) => {
      const values = buckets.map((map) => {
        const val = map.get(id) ?? 0;
        if (val > maxPoint) maxPoint = val;
        return val;
      });
      return {
        id,
        name: agentOf(id).name,
        color: agentOf(id).color,
        total: sum,
        values,
      };
    });

    return {
      buckets,
      series,
      maxPoint,
      total: [...byAgent.values()].reduce((a, b) => a + b, 0),
      byAgent: sortedAgents,
    };
  }, [history]);

  const count = buckets.length;
  const vbWidth = variant === "panel" ? 680 : 360;
  const vbHeight = variant === "panel" ? 136 : 74;
  const padLeft = 4;
  const padRight = 4;
  const padTop = 8;
  const padBottom = 6;
  const plotW = vbWidth - padLeft - padRight;
  const plotH = vbHeight - padTop - padBottom;
  const floorY = padTop + plotH;

  const xOf = (index: number) =>
    count <= 1
      ? padLeft + plotW / 2
      : padLeft + (index * plotW) / (count - 1);
  const yOf = (value: number) =>
    floorY - (Math.max(0, value) / maxPoint) * plotH;

  const plotted = useMemo(
    () =>
      series.map((item) => {
        const pts: CurvePoint[] = item.values.map((v, idx) => ({
          x: xOf(idx),
          y: yOf(v),
        }));
        const linePath = buildMonotonePath(pts);
        const areaPath =
          pts.length >= 2
            ? `${linePath} L ${pts[pts.length - 1].x.toFixed(2)} ${floorY.toFixed(2)} L ${pts[0].x.toFixed(2)} ${floorY.toFixed(2)} Z`
            : "";
        return { ...item, pts, linePath, areaPath };
      }),
    [series, count, maxPoint, plotW, plotH, floorY],
  );

  // 被聚焦的曲线渲染到最上层
  const orderedLines = useMemo(() => {
    if (!focusedAgent) return plotted;
    return [
      ...plotted.filter((item) => item.id !== focusedAgent),
      ...plotted.filter((item) => item.id === focusedAgent),
    ];
  }, [plotted, focusedAgent]);

  const current = selected === undefined ? undefined : buckets[selected];
  const legendEntries = useMemo(() => {
    if (!current) return byAgent;
    return byAgent
      .map(([id]) => [id, current.get(id) ?? 0] as [AgentInfo["id"], number])
      .sort((a, b) => b[1] - a[1]);
  }, [current, byAgent]);

  const handlePointer = (clientX: number, rect: DOMRect) => {
    if (count < 1 || rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const idx = Math.round(ratio * (count - 1));
    setSelected(idx);
  };

  return (
    <section
      className={
        variant === "panel"
          ? "settings-card usage-overview-card"
          : "island-card island-overview"
      }
      aria-label={t("多模型 Token 用量曲线对比")}
    >
      <header className="island-card-head">
        <strong className="island-card-name">
          {variant === "panel" ? t("多模型用量曲线对比") : t("Token 用量")}
        </strong>
        {!!total && (
          <span className="island-metric-source">
            {shortTokens(total)} Token
          </span>
        )}
        <div
          className={
            variant === "panel" ? "segmented-group" : "island-segments"
          }
          role="group"
          aria-label={t("Token 统计时段")}
        >
          {intervals.map((value) => (
            <button
              type="button"
              key={value}
              className={
                variant === "panel"
                  ? `segmented-btn ${range === value ? "chosen" : ""}`
                  : undefined
              }
              aria-pressed={range === value}
              onClick={() => {
                setSelected(undefined);
                changeRange(value);
              }}
            >
              {value}
            </button>
          ))}
        </div>
      </header>

      {total > 0 && history && count > 0 ? (
        <>
          <div
            className={`token-curve-wrap ${
              variant === "panel" ? "is-panel" : "is-island"
            }`}
            role="img"
            aria-label={t(usageRangeLabel[range]) + t(" 各 Agent Token 多线曲线对比")}
            onPointerMove={(e) =>
              handlePointer(e.clientX, e.currentTarget.getBoundingClientRect())
            }
            onPointerLeave={() => setSelected(undefined)}
          >
            <span className="token-curve-scale is-top" aria-hidden="true">
              {shortTokens(maxPoint)}
            </span>
            <span className="token-curve-scale is-mid" aria-hidden="true">
              {shortTokens(Math.round(maxPoint / 2))}
            </span>

            <svg
              className="token-curve-svg"
              viewBox={`0 0 ${vbWidth} ${vbHeight}`}
              preserveAspectRatio="none"
            >
              <defs>
                {plotted.map((item) => {
                  const gradId = `${uid}-grad-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
                  return (
                    <linearGradient
                      key={gradId}
                      id={gradId}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="0%"
                        stopColor={item.color}
                        stopOpacity={variant === "panel" ? 0.2 : 0.18}
                      />
                      <stop
                        offset="100%"
                        stopColor={item.color}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  );
                })}
              </defs>

              {/* 水平参考网格线 */}
              {[0, 0.5, 1].map((frac) => {
                const y = padTop + plotH * frac;
                return (
                  <line
                    key={frac}
                    x1={padLeft}
                    y1={y}
                    x2={vbWidth - padRight}
                    y2={y}
                    className="token-curve-grid"
                  />
                );
              })}

              {/* 悬停竖向准星线 */}
              {selected !== undefined && (
                <line
                  x1={xOf(selected)}
                  y1={padTop}
                  x2={xOf(selected)}
                  y2={floorY}
                  className="token-curve-cursor"
                />
              )}

              {/* 多模型平滑面积与曲线 */}
              {orderedLines.map((item) => {
                const isFocused = focusedAgent === item.id;
                const isDimmed = Boolean(focusedAgent && !isFocused);
                const gradId = `${uid}-grad-${item.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
                return (
                  <g
                    key={item.id}
                    className={`token-curve-series ${
                      isDimmed ? "is-dimmed" : isFocused ? "is-focused" : ""
                    }`}
                  >
                    {item.areaPath && (
                      <path
                        d={item.areaPath}
                        fill={`url(#${gradId})`}
                        opacity={isDimmed ? 0.12 : isFocused ? 1 : 0.72}
                      />
                    )}
                    <path
                      d={item.linePath}
                      fill="none"
                      stroke={item.color}
                      strokeWidth={isFocused ? 2.4 : 1.75}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
            </svg>

            {/* 使用 HTML 绝对定位渲染正圆高亮节点，避免 SVG 宽屏铺满时圆点被拉扁 */}
            {selected !== undefined &&
              orderedLines.map((item) => {
                const pt = item.pts[selected];
                if (!pt) return null;
                const isFocused = focusedAgent === item.id;
                const isDimmed = Boolean(focusedAgent && !isFocused);
                return (
                  <span
                    key={`dot-${item.id}`}
                    aria-hidden="true"
                    className={`token-curve-dot ${
                      isFocused ? "is-focused" : ""
                    } ${isDimmed ? "is-dimmed" : ""}`}
                    style={{
                      left: `${(pt.x / vbWidth) * 100}%`,
                      top: `${(pt.y / vbHeight) * 100}%`,
                      background: item.color,
                    }}
                  />
                );
              })}
          </div>

          <div
            className={
              variant === "panel"
                ? "island-chart-legend is-panel-legend"
                : "island-chart-legend"
            }
          >
            {current && selected !== undefined && (
              <time>
                {dates.format(history.start + selected * history.interval)}
              </time>
            )}
            {legendEntries.map(([id, n]) => {
              const isPinned = pinnedAgent === id;
              const isDimmed = Boolean(focusedAgent && focusedAgent !== id);
              return (
                <button
                  type="button"
                  key={id}
                  className={`legend-chip ${isPinned ? "is-pinned" : ""} ${
                    isDimmed ? "is-dimmed" : ""
                  }`}
                  title={t("{p0}：{p1} Token（点击聚焦/取消）", { p0: agentOf(id).name, p1: numbers.format(n) })}
                  onMouseEnter={() => setHoveredAgent(id)}
                  onMouseLeave={() => setHoveredAgent(undefined)}
                  onClick={() =>
                    setPinnedAgent((prev) => (prev === id ? undefined : id))
                  }
                >
                  <i style={{ background: agentOf(id).color }} />
                  <span>{agentOf(id).name}</span>
                  <b>{shortTokens(n)}</b>
                </button>
              );
            })}
            {current && current.size === 0 && <span>{t("该时段暂无记录")}</span>}
          </div>
        </>
      ) : (
        <small className="island-metric-source">
          {history === undefined
            ? t("正在读取用量…")
            : history === null
              ? t("暂时无法读取用量")
              : t("该时段暂无记录")}
        </small>
      )}
    </section>
  );
}
