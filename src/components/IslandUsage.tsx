import { useMemo, useState, type ReactNode } from "react";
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
  opencode: "OpenCode 会话数据库",
  pi: "Pi 会话记录",
  omp: "Oh My Pi 会话记录",
  devin: "Devin 会话数据库",
  hermes: "Hermes 会话数据库",
};
function isWeekly(window: QuotaWindow) {
  return /(?:^|[^a-z0-9])(?:weekly|7d)(?:$|[^a-z0-9])|每周/i.test(
    `${window.id ?? ""} ${window.label}`,
  );
}

export function islandStripQuota(info?: AgentInfo) {
  if (info?.id !== "antigravity") return info?.quota;
  return (info.quotaWindows ?? (info.quota ? [info.quota] : []))
    .filter((window) => isWeekly(window) && Number.isFinite(window.usedPercent))
    .sort((a, b) => b.usedPercent - a.usedPercent)[0];
}

function compactQuotaLabel(window: QuotaWindow, agent: AgentInfo["id"]) {
  if (agent !== "antigravity") return window.label;
  return window.label
    .replace(/^Gemini Models\b/i, "Gemini")
    .replace(/^Claude and GPT models\b/i, "第三方")
    .replace(/\bWeekly\b/i, "每周");
}

export function shortTokens(n: number) {
  return Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);
}
function resetTime(reset: number, now: number) {
  const minutes = Math.ceil((reset - now) / 60_000);
  if (minutes <= 0) return "等待确认";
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
  const allWindows = info.quotaWindows ?? (info.quota ? [info.quota] : []);
  const windows =
    info.id === "antigravity"
      ? [...allWindows].sort(
          (a, b) => Number(isWeekly(b)) - Number(isWeekly(a)),
        )
      : allWindows;
  const [showWindows, setShowWindows] = useState(false);
  const showAccountDetails = info.id !== "codex";
  const credits = showAccountDetails ? info.credits : undefined;
  const sessionCredits = showAccountDetails ? info.sessionCredits : undefined;
  const hasQuota = windows.length > 0 || !!credits || !!sessionCredits;
  const [view, setView] = useState<"quota" | "tokens">();
  const mode = view ?? (hasQuota ? "quota" : "tokens");
  const recent = recentAgentTokens(history, info.id);
  const tokens = recent ?? info.observedTokens;
  const checked = Math.max(
    0,
    ...windows.map((w) => w.checkedAt),
    credits?.checkedAt ?? 0,
  );
  return (
    <>
      <header className="island-card-head">
        {header}
        {showAccountDetails && hasQuota && (
          <div
            role="group"
            aria-label={agentOf(info.id).name + " 用量视图"}
            className="island-segments"
          >
            <button
              type="button"
              aria-pressed={mode === "quota"}
              onClick={() => setView("quota")}
            >
              {sessionCredits && !windows.length && !credits ? "积分" : "额度"}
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
          {windows
            .slice(0, showWindows ? undefined : 2)
            .map((window, index) => {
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
                    ariaLabel={window.label + " 剩余"}
                  />
                  <strong
                    className={`level-${quotaLevel(remaining)}`}
                    aria-label={`剩余 ${remaining}%`}
                  >
                    {remaining}%
                  </strong>
                  <time
                    title={
                      window.resetAt
                        ? "重置于 " + dates.format(window.resetAt)
                        : undefined
                    }
                  >
                    {window.resetAt ? resetTime(window.resetAt, now) : "—"}
                  </time>
                </div>
              );
            })}
          {windows.length > 2 && (
            <button
              className="island-quota-more"
              type="button"
              aria-expanded={showWindows}
              onClick={() => setShowWindows((open) => !open)}
            >
              {showWindows ? "收起额度" : `更多额度 · ${windows.length - 2}`}
            </button>
          )}
          {credits && (
            <div className="island-balance">
              <span>点数余额</span>
              <strong>
                {credits.unlimited
                  ? "不限额"
                  : (credits.balance ??
                    (credits.hasCredits ? "可用" : "未提供"))}
              </strong>
            </div>
          )}
          {sessionCredits && (
            <div className="island-balance">
              <span>会话已用积分</span>
              <strong>{numbers.format(sessionCredits.used)}</strong>
              <small className="island-metric-source" title="包含的本机会话数">
                · {sessionCredits.sessions} 会话
              </small>
            </div>
          )}
          {showAccountDetails &&
            (info.accountPlan ||
              (checked > 0 && now - checked > 5 * 60_000)) && (
              <small className="island-metric-source">
                {info.accountPlan && (
                  <span className="island-account-plan">
                    {info.accountPlan}
                  </span>
                )}
                {checked > 0 &&
                  `${now - checked > 5 * 60_000 ? "上次读取 · " : "更新于 "}${dates.format(checked)}`}
              </small>
            )}
        </>
      ) : (
        <>
          {tokens ? (
            <dl className="island-token-metrics">
              {tokenFields
                .filter(
                  ({ id, optional }) => !optional || tokens[id] !== undefined,
                )
                .map(({ id, label }) => (
                  <div key={id}>
                    <dt>{label}</dt>
                    <dd title={numbers.format(tokens[id] ?? 0)}>
                      {shortTokens(tokens[id] ?? 0)}
                    </dd>
                  </div>
                ))}
            </dl>
          ) : (
            <small className="island-metric-source">
              {history === undefined ? "正在读取 Token…" : "暂无 Token 记录"}
            </small>
          )}
          {tokens && (
            <small className="island-metric-source" title={origins[info.id]}>
              {recent ? usageRangeLabel[history?.range ?? "24h"] : "工作台累计"}
            </small>
          )}
        </>
      )}
    </>
  );
}

export function IslandTokenOverview({
  history,
  range,
  changeRange,
}: {
  history?: TokenHistory | null;
  range: UsageRange;
  changeRange: (range: UsageRange) => void;
}) {
  const [selected, setSelected] = useState<number>();
  const { bars, maximum, total, byAgent } = useMemo(() => {
    const bars = Array.from(
      { length: history?.count ?? 0 },
      () => new Map<AgentInfo["id"], number>(),
    );
    const byAgent = new Map<AgentInfo["id"], number>();
    for (const bucket of history?.buckets ?? []) {
      const n = bucket.input + bucket.output;
      const index = Math.floor(
        (bucket.start - history!.start) / history!.interval,
      );
      if (!bars[index] || !n) continue;
      bars[index].set(bucket.agent, (bars[index].get(bucket.agent) ?? 0) + n);
      byAgent.set(bucket.agent, (byAgent.get(bucket.agent) ?? 0) + n);
    }
    return {
      bars,
      maximum: Math.max(
        1,
        ...bars.map((bar) => [...bar.values()].reduce((a, b) => a + b, 0)),
      ),
      total: [...byAgent.values()].reduce((a, b) => a + b, 0),
      byAgent: [...byAgent].sort((a, b) => b[1] - a[1]),
    };
  }, [history]);
  const current = selected === undefined ? undefined : bars[selected];
  return (
    <section
      className="island-card island-overview"
      aria-label="Token 趋势总览"
    >
      <header className="island-card-head">
        <strong className="island-card-name">Token 用量</strong>
        {!!total && (
          <span className="island-metric-source">
            {shortTokens(total)} Token
          </span>
        )}
        <div
          className="island-segments"
          role="group"
          aria-label="Token 统计时段"
        >
          {intervals.map((value) => (
            <button
              type="button"
              key={value}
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
      {total > 0 && history ? (
        <>
          <div
            className="island-bars"
            role="img"
            aria-label={usageRangeLabel[range] + " 各 Agent Token 趋势"}
            onPointerLeave={() => setSelected(undefined)}
          >
            {bars.map((bar, i) => (
              <div
                key={i}
                className={i === selected ? "is-active" : ""}
                onPointerEnter={() => setSelected(i)}
              >
                {[...bar].map(([id, n]) => (
                  <i
                    key={id}
                    style={{
                      height: `${(n / maximum) * 100}%`,
                      background: agentOf(id).color,
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
          <div className="island-chart-legend">
            {current && selected !== undefined && (
              <time>
                {dates.format(history.start + selected * history.interval)}
              </time>
            )}
            {(current ? [...current] : byAgent).map(([id, n]) => (
              <span key={id} title={numbers.format(n)}>
                <i style={{ background: agentOf(id).color }} />
                {agentOf(id).name} <b>{shortTokens(n)}</b>
              </span>
            ))}
            {current?.size === 0 && <span>该时段暂无记录</span>}
          </div>
        </>
      ) : (
        <small className="island-metric-source">
          {history === undefined
            ? "正在读取用量…"
            : history === null
              ? "暂时无法读取用量"
              : "该时段暂无记录"}
        </small>
      )}
    </section>
  );
}
