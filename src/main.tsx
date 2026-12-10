import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { QRCodeSVG } from "qrcode.react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  agents,
  type AgentId,
  type AgentInfo,
  type Approval,
  type Command,
  type Group,
  type GroupMessage,
  type Message,
  type NativeSession,
  type OtpChannel,
  type QuotaWindow,
  type ReasoningEffort,
  type Session,
  type State,
} from "@codexhud/contracts";
import "./style.css";
import { GitPanel } from "./git-panel";
import { TokenActivityCard, useTokenHistory } from "./token-activity";
import {
  HarnessSelect,
  ModelSelect,
  WorkspaceChip,
  resolveModelOption,
} from "./components/ComposerControls";
import {
  QuotaBar,
  UsageRing,
  islandPath,
  quotaLevel,
} from "./components/UsageRing";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  BarChartIcon,
  BrandGlyph,
  CheckIcon,
  ChevronRightIcon,
  CloseIcon,
  CpuIcon,
  ExternalWindowIcon,
  FolderIcon,
  GitBranchIcon,
  HistoryIcon,
  MoonIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SidebarToggleIcon,
  SlidersIcon,
  SmartphoneIcon,
  StopIcon,
  SunIcon,
  SwapIcon,
  TerminalIcon,
  UsersIcon,
} from "./icons";

const zero: State = {
  workspaces: [],
  sessions: [],
  groups: [],
  agents: [],
  approvals: [],
};

const agentOf = (id: AgentId) => agents.find((a) => a.id === id)!;

const agentLogos: Record<AgentId, string> = {
  codex: "chatgpt.png",
  claude: "claude.png",
  opencode: "opencode-dark.png",
  dsh: "deepseek.png",
  workbuddy: "workbuddy.png",
  devin: "devin.png",
  pi: "pi.png",
  omp: "omp.svg",
  hermes: "hermes.png",
};

const count = new Intl.NumberFormat();

const formatCompact = (n: number) => {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return count.format(n);
};

const remainingQuota = (quota?: QuotaWindow) =>
  quota && Number.isFinite(quota.usedPercent)
    ? Math.round(Math.max(0, Math.min(100, 100 - quota.usedPercent)))
    : undefined;

const formatResetShort = (resetAt?: number) => {
  if (!resetAt) return "";
  const diffMs = resetAt - Date.now();
  if (diffMs <= 0) return "即将重置";
  const mins = Math.ceil(diffMs / 60_000);
  if (mins < 60) return `${mins}m 后重置`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins ? `${hours}h${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d${hours % 24}h`;
};

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function local<T>(command: Command) {
  return invoke<T>("local", { command });
}

function useLocal(session?: string) {
  const [state, setState] = useState<State>(zero);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const snapshot = await local<State>({ method: "state", session });
        if (alive) {
          setState(snapshot);
          setError("");
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      }
      if (alive) timer = setTimeout(poll, 400);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session]);
  return { state, error };
}

function Mark({
  id,
  info,
  ring = false,
}: {
  id: AgentId;
  info?: AgentInfo;
  ring?: boolean;
}) {
  const agent = agentOf(id);
  const percent = remainingQuota(info?.quota);
  const level = quotaLevel(percent);
  const meterColor =
    level === "ok"
      ? "var(--level-ok)"
      : level === "warning"
        ? "var(--level-warning)"
        : level === "critical"
          ? "var(--level-critical)"
          : "var(--level-idle)";
  const title =
    agent.name +
    (ring
      ? percent === undefined
        ? " · 额度未知"
        : ` · 剩余 ${percent}%`
      : "");
  return (
    <span
      aria-label={title}
      title={title}
      className={`mark ${ring ? "ring" : ""}`}
      style={{
        background: ring
          ? `conic-gradient(${meterColor} ${percent ?? 0}%, var(--meter-track) 0)`
          : undefined,
        color: agent.color,
      }}
    >
      <span>
        <img
          src={`/agent-logos/${agentLogos[id]}`}
          alt=""
          className={
            id === "codex" || id === "pi" || id === "hermes"
              ? "mark-template"
              : undefined
          }
        />
      </span>
    </span>
  );
}

function ApprovalCard({
  request,
  decide,
  compact = false,
  onOpenWorkbench,
}: {
  request: Approval;
  decide: (
    decision: Extract<Command, { method: "decide" }>["decision"],
  ) => Promise<void>;
  compact?: boolean;
  onOpenWorkbench?: (session: string) => void;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(
    decision: Extract<Command, { method: "decide" }>["decision"],
  ) {
    setBusy(true);
    try {
      await decide(decision);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const canAnswer = !!request.questions?.every((q) => answers[q.id]?.trim());
  return (
    <div className="approval">
      <div className="approval-head">
        <Mark id={request.agent} />
        <div className="approval-head-meta">
          <span className="approval-eyebrow">
            <ShieldAlertIcon size={12} />
            {request.questions ? "等待回答" : "等待授权"}
          </span>
          <strong>{agentOf(request.agent).name}</strong>
        </div>
      </div>
      <div className="approval-body">
        <div className="approval-surface">
          <p className="approval-summary">{request.summary}</p>
        </div>
        {!compact &&
          request.questions?.map((q) => (
            <label className="question" key={q.id}>
              <span>{q.prompt}</span>
              {q.options?.length ? (
                <div className="choices">
                  {q.options.map((o) => (
                    <button
                      type="button"
                      key={o}
                      className={answers[q.id] === o ? "chosen" : ""}
                      onClick={() => setAnswers({ ...answers, [q.id]: o })}
                    >
                      {o}
                    </button>
                  ))}
                </div>
              ) : null}
              <input
                placeholder="输入答案"
                value={answers[q.id] ?? ""}
                onChange={(e) =>
                  setAnswers({ ...answers, [q.id]: e.target.value })
                }
              />
            </label>
          ))}
        {error && <p className="error">{error}</p>}
      </div>
      <div className="approval-footer">
        <button
          type="button"
          className="btn-deny"
          disabled={busy}
          onClick={() => void submit("decline")}
        >
          <CloseIcon size={13} />
          拒绝
        </button>
        {request.questions ? (
          compact ? (
            <button
              type="button"
              className="btn-allow"
              onClick={() => {
                if (onOpenWorkbench) {
                  onOpenWorkbench(request.session);
                } else {
                  void invoke("open_workbench", {
                    session: request.session,
                    tab: "chat",
                  });
                }
              }}
            >
              <ExternalWindowIcon size={13} />
              在工作台回答
            </button>
          ) : (
            <button
              type="button"
              className="btn-allow"
              disabled={busy || !canAnswer}
              onClick={() =>
                void submit({
                  answers: Object.fromEntries(
                    Object.entries(answers).map(([id, text]) => [
                      id,
                      [text.trim()],
                    ]),
                  ),
                })
              }
            >
              <CheckIcon size={13} />
              提交答案
            </button>
          )
        ) : (
          <button
            type="button"
            className="btn-allow"
            disabled={busy}
            onClick={() => void submit("accept")}
          >
            <CheckIcon size={13} />
            允许一次
          </button>
        )}
      </div>
    </div>
  );
}

function AgentUsage({
  info,
  compact = false,
}: {
  info: AgentInfo;
  compact?: boolean;
}) {
  const tokens = info.observedTokens;
  const windows = info.quotaWindows ?? (info.quota ? [info.quota] : []);
  return (
    <div className="agent-usage">
      {tokens ? (
        <dl className="usage-metrics">
          <div>
            <dt>输入</dt>
            <dd title={count.format(tokens.input)}>
              {compact ? formatCompact(tokens.input) : count.format(tokens.input)}
            </dd>
          </div>
          <div>
            <dt>输出</dt>
            <dd title={count.format(tokens.output)}>
              {compact
                ? formatCompact(tokens.output)
                : count.format(tokens.output)}
            </dd>
          </div>
          <div>
            <dt>缓存</dt>
            <dd title={count.format(tokens.cached)}>
              {compact
                ? formatCompact(tokens.cached)
                : count.format(tokens.cached)}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="muted">暂无本机工作台 Token 记录</p>
      )}
      {windows.length ? (
        windows.map((quota, index) => {
          const remaining = remainingQuota(quota);
          const level = quotaLevel(remaining);
          return (
            <div className="usage-quota" key={`${quota.label}-${index}`}>
              <div className="usage-quota-row">
                <span>{quota.label} 额度</span>
                <strong className={`level-${level}`}>
                  {remaining === undefined ? "暂无数据" : `剩余 ${remaining}%`}
                </strong>
              </div>
              {remaining !== undefined && (
                <QuotaBar
                  remaining={remaining}
                  ariaLabel={`${quota.label} 额度剩余`}
                />
              )}
              {quota.resetAt && (
                <small>
                  重置于 {new Date(quota.resetAt).toLocaleString()}
                </small>
              )}
            </div>
          );
        })
      ) : (
        <small>暂无订阅额度数据</small>
      )}
    </div>
  );
}

/* ==========================================================================
   屏幕顶部灵动岛（参考 agent-hud-open：原生鼠标自动收放 + 高度精准自适应）
   ========================================================================== */

function Island() {
  const { state } = useLocal();
  const [expanded, setExpanded] = useState(false);
  const history = useTokenHistory(expanded);
  const [onlyEnabled, setOnlyEnabled] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [topInset, setTopInset] = useState(0);
  const [selected, setSelected] = useState(0);
  const [panelHeight, setPanelHeight] = useState(210);
  const [boxSize, setBoxSize] = useState({ width: 264, height: 34 });

  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const suppressUntil = useRef(0);
  const nativeHoverSeen = useRef(false);
  const approvalSection = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollInnerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);

  const cards = useMemo(
    () =>
      agents.map((agent) => {
        const info = state.agents.find((item) => item.id === agent.id);
        const sessions = state.sessions.filter(
          (session) => session.agent === agent.id,
        );
        const waiting = sessions.filter(
          (session) => session.status === "waiting",
        ).length;
        const running = sessions.filter(
          (session) => session.status === "running",
        ).length;
        return { agent, info, running, waiting };
      }),
    [state.agents, state.sessions],
  );

  const compactCards = useMemo(
    () => cards.filter(({ info }) => info?.enabled ?? !state.agents.length),
    [cards, state.agents.length],
  );

  const visibleDashboardCards = useMemo(() => {
    const enabledOnes = cards.filter(
      ({ info }) => info?.enabled || info?.observedTokens,
    );
    if (!onlyEnabled) return cards;
    return enabledOnes.length ? enabledOnes : cards.slice(0, 2);
  }, [cards, onlyEnabled]);

  const pending = state.approvals[selected] ?? state.approvals[0];
  const hasApprovals = !!pending;
  const agentCount = compactCards.length;
  const totalRunning = cards.reduce((sum, c) => sum + c.running, 0);

  // 根据卡片数量自动确定最紧凑美观的面板宽度
  const panelWidth =
    visibleDashboardCards.length <= 1
      ? 400
      : visibleDashboardCards.length === 2
        ? 520
        : 600;

  const scheduleOpen = useCallback(() => {
    if (Date.now() < suppressUntil.current) return;
    clearTimeout(closeTimer.current);
    setExpanded(true);
  }, []);

  const scheduleClose = useCallback((delay = 140) => {
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => setExpanded(false), delay);
  }, []);

  const handoffToWorkbench = useCallback(
    (session: string | null, tab: string) => {
      suppressUntil.current = Date.now() + 480;
      clearTimeout(closeTimer.current);
      setExpanded(false);
      void invoke("open_workbench", { session, tab }).catch(() => {});
    },
    [],
  );

  useEffect(() => () => clearTimeout(closeTimer.current), []);

  // 订阅 Rust 原生全局指针追踪事件，彻底解决非激活窗口 mouseleave 不触发导致面板无法关闭的问题
  useEffect(() => {
    const unlisten = listen<boolean>("island-hover", (event) => {
      nativeHoverSeen.current = true;
      if (event.payload) {
        scheduleOpen();
      } else {
        scheduleClose(140);
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, [scheduleOpen, scheduleClose]);

  // 实时测量展开态卡片列表 + 审批卡 + 底栏的真实自然高度，通知 Rust 调整窗口大小贴合内容
  useLayoutEffect(() => {
    if (!expanded) return;
    const inner = scrollInnerRef.current;
    if (!inner) return;
    const updateHeight = () => {
      const footerH = footerRef.current?.offsetHeight ?? 32;
      // 34(刘海顶栏) + inner自然高度 + 8(gap) + footerH + 12(上下内边距)
      const measured = Math.ceil(34 + inner.offsetHeight + 8 + footerH + 12);
      setPanelHeight((prev) =>
        Math.abs(prev - measured) >= 2 ? measured : prev,
      );
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(inner);
    return () => ro.disconnect();
  }, [expanded, visibleDashboardCards.length, hasApprovals, panelWidth, onlyEnabled]);

  useEffect(() => {
    let active = true;
    void invoke<number>("island_size", {
      expanded,
      agentCount,
      hasApprovals,
      panelWidth: expanded ? panelWidth : null,
      panelHeight: expanded ? panelHeight : null,
    })
      .then((inset) => {
        if (active) setTopInset(inset);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [expanded, agentCount, hasApprovals, panelWidth, panelHeight]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const sync = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize({
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        });
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded, panelHeight, panelWidth]);

  const notchPath = islandPath(
    boxSize.width,
    boxSize.height,
    12,
    expanded ? 20 : 12,
  );

  async function refreshAgents() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await local({ method: "agent.refresh" });
    } catch {
      // 忽略单次刷新异常
    } finally {
      setTimeout(() => setRefreshing(false), 500);
    }
  }

  return (
    <main
      className="island-shell"
      style={{ paddingTop: topInset }}
      onMouseEnter={() => {
        if (!nativeHoverSeen.current) scheduleOpen();
      }}
      onMouseLeave={() => {
        if (!nativeHoverSeen.current) scheduleClose(140);
      }}
    >
      <div
        ref={wrapRef}
        className={`island-notch-wrap ${
          hasApprovals ? "is-waiting" : totalRunning > 0 ? "is-running" : ""
        }`}
      >
        <svg
          className="island-silhouette"
          viewBox={`0 0 ${boxSize.width} ${boxSize.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path
            d={notchPath}
            fill="#000000"
            stroke="rgba(255,255,255,0.14)"
            strokeWidth={0.75}
          />
        </svg>

        <div className="island-content">
          <div className="island-row">
            {compactCards.map(({ agent, info, running, waiting }) => (
              <span className="island-agent" key={agent.id}>
                <Mark id={agent.id} info={info} ring />
                {!!(running || waiting) && (
                  <i
                    className={`status ${waiting ? "waiting" : "running"}`}
                    aria-hidden="true"
                  />
                )}
              </span>
            ))}
            {pending && (
              <button
                type="button"
                className="island-badge"
                aria-label={`查看 ${state.approvals.length} 项待审批`}
                onClick={() => {
                  setExpanded(true);
                  approvalSection.current?.scrollIntoView({ block: "nearest" });
                }}
              >
                {state.approvals.length}
              </button>
            )}
            {!agentCount && !pending && (
              <span className="muted">无已启用 Agent</span>
            )}
          </div>

          {expanded && (
            <section className="island-dashboard" aria-label="Agent 用量概览">
              <div className="island-measure">
                <div className="island-scroll hud-bare-scroll">
                  <div ref={scrollInnerRef} className="island-scroll-inner">
                    {pending && (
                    <div ref={approvalSection} className="island-approval">
                      <ApprovalCard
                        compact
                        key={pending.id}
                        request={pending}
                        onOpenWorkbench={(sid) =>
                          handoffToWorkbench(sid, "chat")
                        }
                        decide={async (decision) => {
                          await local({
                            method: "decide",
                            approval: pending.id,
                            decision,
                          });
                        }}
                      />
                      {state.approvals.length > 1 && (
                        <div className="island-approval-nav">
                          <button
                            type="button"
                            className="subtle"
                            onClick={() =>
                              setSelected(
                                (selected + 1) % state.approvals.length,
                              )
                            }
                          >
                            下一条授权 ({selected + 1}/{state.approvals.length})
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  <div
                    className={`island-grid ${
                      visibleDashboardCards.length <= 1 ? "is-single" : ""
                    }`}
                  >
                    {visibleDashboardCards.map(
                      ({ agent, info, running, waiting }) => {
                        const windows =
                          info?.quotaWindows ??
                          (info?.quota ? [info.quota] : []);
                        const ringItems = windows.length
                          ? windows.map((w) => ({
                              percent: remainingQuota(w),
                            }))
                          : [{ percent: remainingQuota(info?.quota) }];
                        const mainRemaining = remainingQuota(
                          windows[0] ?? info?.quota,
                        );
                        const tokens = info?.observedTokens;
                        const statusText =
                          [
                            running ? `${running} 运行中` : "",
                            waiting ? `${waiting} 待审批` : "",
                          ]
                            .filter(Boolean)
                            .join(" · ") ||
                          (info?.detecting || !info
                            ? "读取中"
                            : !info.enabled
                              ? "已停用"
                              : !info.installed
                                ? "未安装 CLI"
                                : "就绪");

                        return (
                          <TokenActivityCard
                            key={agent.id}
                            agent={agent.id}
                            name={agent.name}
                            color={agent.color}
                            totals={tokens}
                            history={history}
                            className="island-card"
                          >
                            <header className="island-card-head">
                              <Mark id={agent.id} info={info} />
                              <strong className="island-card-name">
                                {agent.name}
                              </strong>
                              <span
                                className={`island-status-tag ${
                                  waiting
                                    ? "is-warn"
                                    : running
                                      ? "is-run"
                                      : ""
                                }`}
                              >
                                {statusText}
                              </span>
                            </header>

                            <div className="island-card-body">
                              <UsageRing
                                items={ringItems}
                                size={44}
                                strokeWidth={4}
                                label={`${agent.name} 剩余额度`}
                              >
                                <span
                                  className={`island-ring-val level-${quotaLevel(mainRemaining)}`}
                                >
                                  {mainRemaining === undefined
                                    ? "--"
                                    : `${mainRemaining}%`}
                                </span>
                              </UsageRing>

                              <div className="island-card-details">
                                {windows.length > 0 ? (
                                  windows.slice(0, 2).map((q, idx) => {
                                    const rem = remainingQuota(q);
                                    const lvl = quotaLevel(rem);
                                    const reset = formatResetShort(q.resetAt);
                                    return (
                                      <div
                                        className="island-quota-line"
                                        key={`${q.label}-${idx}`}
                                      >
                                        <div className="island-quota-meta">
                                          <span className="island-quota-label">
                                            {q.label}
                                          </span>
                                          <strong className={`level-${lvl}`}>
                                            {rem === undefined
                                              ? "--"
                                              : `${rem}%`}
                                          </strong>
                                          {reset && (
                                            <span className="island-quota-reset">
                                              {reset}
                                            </span>
                                          )}
                                        </div>
                                        {rem !== undefined && (
                                          <QuotaBar
                                            remaining={rem}
                                            ariaLabel={`${q.label} 额度`}
                                          />
                                        )}
                                      </div>
                                    );
                                  })
                                ) : (
                                  <span className="island-empty-note">
                                    暂无订阅额度数据
                                  </span>
                                )}
                                {tokens && (
                                  <div className="island-token-strip">
                                    <span>
                                      入 {formatCompact(tokens.input)}
                                    </span>
                                    <span>
                                      出 {formatCompact(tokens.output)}
                                    </span>
                                    <span>
                                      缓 {formatCompact(tokens.cached)}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          </TokenActivityCard>
                        );
                      },
                    )}
                  </div>
                  </div>
                </div>

                {/* 参考 agent-hud-open PanelFooter 的极简底部工具栏 */}
                <footer ref={footerRef} className="island-footer">
                  <div className="island-footer-group">
                    <button
                      type="button"
                      className="island-foot-icon"
                      title="打开设置"
                      aria-label="打开设置"
                      onClick={() => handoffToWorkbench(null, "general")}
                    >
                      <SettingsIcon size={13} />
                    </button>
                    <button
                      type="button"
                      className="island-foot-icon"
                      title="打开主工作台"
                      aria-label="打开主工作台"
                      onClick={() =>
                        handoffToWorkbench(pending?.session ?? null, "chat")
                      }
                    >
                      <ExternalWindowIcon size={13} />
                    </button>
                  </div>

                  <div className="island-footer-center">
                    <button
                      type="button"
                      className="island-foot-pill"
                      onClick={() => setOnlyEnabled((v) => !v)}
                    >
                      {onlyEnabled
                        ? `已启用 (${visibleDashboardCards.length})`
                        : `全部 (${cards.length})`}
                    </button>
                    <button
                      type="button"
                      className={`island-foot-icon ${
                        refreshing ? "is-spinning" : ""
                      }`}
                      title="刷新 Agent 状态"
                      aria-label="刷新 Agent 状态"
                      onClick={() => void refreshAgents()}
                    >
                      <RefreshIcon size={12} />
                    </button>
                  </div>

                  <div className="island-footer-group">
                    <button
                      type="button"
                      className="island-foot-icon"
                      title="查看 Token 用量统计"
                      aria-label="查看 Token 用量统计"
                      onClick={() => handoffToWorkbench(null, "usage")}
                    >
                      <BarChartIcon size={13} />
                    </button>
                  </div>
                </footer>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

/* ==========================================================================
   桌面主工作台（参考 codex-host：Hero 直接聊天 + 树形工作目录 + Harness/Model 二级切换）
   ========================================================================== */

type View = "chat" | "settings";
type ThemeMode = "dark" | "light";
type RememberedModel = { model: string; effort?: ReasoningEffort };

const settingsTabs = [
  { id: "general", title: "通用", icon: SlidersIcon },
  { id: "agents", title: "Agent 管理", icon: CpuIcon },
  { id: "devices", title: "设备连接", icon: SmartphoneIcon },
  { id: "usage", title: "Token 用量", icon: BarChartIcon },
] as const;

function loadRememberedModels(): Partial<Record<AgentId, RememberedModel>> {
  try {
    const raw = localStorage.getItem("codexhud.rememberedModels");
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function WorkspaceApp() {
  const [theme, setTheme] = useState<ThemeMode>(() =>
    localStorage.getItem("theme") === "light" ? "light" : "dark",
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("sidebar") === "collapsed",
  );
  const [view, setView] = useState<View>("chat");
  const [settingsTab, setSettingsTab] =
    useState<(typeof settingsTabs)[number]["id"]>("general");
  const [sessionSearch, setSessionSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>(
    {},
  );
  const [showChanges, setShowChanges] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [group, setGroup] = useState<Group>();
  const [streamScope, setStreamScope] = useState<"room" | "member">("room");
  const [workspace, setWorkspace] = useState("");

  // Hero / 草稿态的 Agent、模型与推理强度选择（记忆每个 Agent 上次使用的配置）
  const [draftAgent, setDraftAgent] = useState<AgentId>("codex");
  const [remembered, setRemembered] = useState<
    Partial<Record<AgentId, RememberedModel>>
  >(loadRememberedModels);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [history, setHistory] = useState<{
    agent: "codex" | "claude";
    workspace: string;
    sessions: NativeSession[];
  }>();
  const [roomTitle, setRoomTitle] = useState("");
  const [members, setMembers] = useState<AgentId[]>(["codex", "claude"]);
  const [island, setIsland] = useState(
    () => localStorage.getItem("island") !== "hidden",
  );

  const { state, error: connectionError } = useLocal(selected);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  useEffect(() => {
    localStorage.setItem("sidebar", sidebarCollapsed ? "collapsed" : "expanded");
  }, [sidebarCollapsed]);

  const rememberSelection = useCallback(
    (id: AgentId, model: string, effort?: ReasoningEffort) => {
      setRemembered((prev) => {
        const next = { ...prev, [id]: { model, effort } };
        try {
          localStorage.setItem(
            "codexhud.rememberedModels",
            JSON.stringify(next),
          );
        } catch {
          // 忽略存储配额错误
        }
        return next;
      });
    },
    [],
  );

  const active = state.sessions.find((s) => s.id === selected);
  const activeGroup = state.groups.find((g) => g.id === group?.id);
  const chosenWorkspace = state.workspaces.some((w) => w.id === workspace)
    ? workspace
    : (active?.workspace ?? state.workspaces[0]?.id ?? "");
  const chosenWorkspaceObj = state.workspaces.find(
    (w) => w.id === chosenWorkspace,
  );

  // 当前对话有效的 Agent / Model / Effort（有活跃会话跟会话，Hero 态跟草稿）
  const currentAgent: AgentId = active ? active.agent : draftAgent;
  const draftMem = remembered[draftAgent];
  const resolvedDraftOption = resolveModelOption(
    state.agents,
    draftAgent,
    draftMem?.model,
  );
  const currentModelId = active ? active.model : resolvedDraftOption.id;
  const currentEffort: ReasoningEffort | undefined = active
    ? active.effort
    : resolvedDraftOption.efforts?.length
      ? draftMem?.effort &&
        resolvedDraftOption.efforts.includes(draftMem.effort)
        ? draftMem.effort
        : "medium"
      : undefined;

  const requests = state.approvals.filter((a) =>
    activeGroup && streamScope === "room"
      ? activeGroup.members.includes(a.session)
      : a.session === selected,
  );

  const search = sessionSearch.trim().toLocaleLowerCase();

  // 快捷键：⌘K 搜索会话，⌘N 直接回到 Hero 新开聊天
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (sidebarCollapsed) setSidebarCollapsed(false);
        requestAnimationFrame(() => searchInput.current?.focus());
      } else if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "n"
      ) {
        event.preventDefault();
        startFreshChat();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sidebarCollapsed]);

  useEffect(() => {
    void invoke("island_visibility", { visible: island }).catch(() => {});
  }, [island]);

  const messages: GroupMessage[] =
    state.selected?.id === selected
      ? ((activeGroup && streamScope === "room"
          ? state.selected?.groupMessages
          : state.selected?.messages) ?? [])
      : [];

  const isHero = !active || (!activeGroup && messages.length === 0 && !requests.length);

  const end = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const lastSelected = useRef<string | undefined>(undefined);

  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (
      lastSelected.current !== selected ||
      el.scrollHeight - el.scrollTop - el.clientHeight < 260
    ) {
      end.current?.scrollIntoView({ block: "end" });
      setShowScrollBottom(false);
    }
    lastSelected.current = selected;
  }, [view, selected, messages.length, messages.at(-1)?.text]);

  const display = (id: string, g?: Group) => {
    setSelected(id);
    setGroup(g);
    setStreamScope("room");
    setView("chat");
    setNewGroup(false);
    setHistory(undefined);
    setDraft("");
    setError("");
  };

  /** 进入全新聊天窗口（Hero 态），无需先落盘空会话即可直接开聊 */
  const startFreshChat = (targetWorkspace?: string) => {
    if (targetWorkspace) setWorkspace(targetWorkspace);
    setSelected(undefined);
    setGroup(undefined);
    setStreamScope("room");
    setView("chat");
    setNewGroup(false);
    setHistory(undefined);
    setError("");
    requestAnimationFrame(() => composerInput.current?.focus());
  };

  async function task<T>(run: () => Promise<T>) {
    setError("");
    try {
      return await run();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    }
  }

  async function addDirectory(): Promise<string | undefined> {
    return task(async () => {
      const path = await open({
        directory: true,
        multiple: false,
        title: "添加项目工作目录",
      });
      if (typeof path === "string") {
        const result = await local<{ id: string }>({
          method: "workspace.add",
          path,
        });
        // 添加项目目录后，自动选中该目录并直接留在聊天窗口，随时开聊
        setWorkspace(result.id);
        setCollapsedDirs((prev) => ({ ...prev, [result.id]: false }));
        setSelected(undefined);
        setGroup(undefined);
        setView("chat");
        requestAnimationFrame(() => composerInput.current?.focus());
        return result.id;
      }
      return undefined;
    });
  }

  async function openHistory(targetAgent: "codex" | "claude" = "codex") {
    if (!chosenWorkspace) {
      const added = await addDirectory();
      if (!added) return;
    }
    const ws = chosenWorkspace || stateRef.current.workspaces[0]?.id;
    if (!ws) return;
    setBusy(true);
    await task(async () => {
      const sessions = await local<NativeSession[]>({
        method: "history.list",
        workspace: ws,
        agent: targetAgent,
      });
      setHistory({ agent: targetAgent, workspace: ws, sessions });
      setView("chat");
      setNewGroup(false);
    });
    setBusy(false);
  }

  async function importSession(record: NativeSession) {
    if (!history) return;
    setBusy(true);
    await task(async () => {
      const { id } = await local<{ id: string }>({
        method: "history.import",
        workspace: history.workspace,
        agent: history.agent,
        nativeId: record.id,
      });
      setHistory(undefined);
      display(id);
    });
    setBusy(false);
  }

  async function createRoom(e: FormEvent) {
    e.preventDefault();
    let ws = chosenWorkspace;
    if (!ws) {
      ws = (await addDirectory()) ?? "";
      if (!ws) return;
    }
    await task(async () => {
      const result = await local<{ id: string; members: string[] }>({
        method: "group.create",
        workspace: ws,
        title: roomTitle,
        members,
      });
      display(result.members[0], {
        ...result,
        title: roomTitle,
        workspace: ws,
      });
      setNewGroup(false);
      setRoomTitle("");
    });
  }

  /**
   * 统一发送逻辑（参考 codex-host）：
   * - 如果尚未创建会话（Hero 态），自动确保有工作目录 -> 按当前所选 Agent/Model/Effort 创建会话 -> 立即发送；
   * - 如果已有群聊或单聊，直接向当前会话发送。
   */
  async function send(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    await task(async () => {
      if (activeGroup) {
        const result = await local<{
          accepted: number;
          failed: { agent: AgentId; error: string }[];
        }>({ method: "group.send", group: activeGroup.id, text });
        if (result.accepted) setDraft("");
        if (result.failed.length)
          throw new Error(
            result.failed
              .map((x) => `${agentOf(x.agent).name}: ${x.error}`)
              .join("\n"),
          );
        return;
      }

      let sessionId = selected;
      if (!sessionId) {
        let ws = chosenWorkspace;
        if (!ws) {
          ws = (await addDirectory()) ?? "";
          if (!ws) return;
        }
        const created = await local<{ id: string }>({
          method: "session.create",
          workspace: ws,
          agent: draftAgent,
          model: resolvedDraftOption.id,
          effort: currentEffort,
        });
        sessionId = created.id;
        setSelected(sessionId);
        setGroup(undefined);
      }

      await local({ method: "send", session: sessionId, text });
      setDraft("");
    });
    setBusy(false);
  }

  async function handleSelectModel(
    model: string,
    nextEffort?: ReasoningEffort,
  ) {
    rememberSelection(currentAgent, model, nextEffort);
    if (!active) return;
    await task(() =>
      local({
        method: "session.switchModel",
        session: active.id,
        agent: active.agent,
        model,
        effort: nextEffort,
        handoff: true,
      }),
    );
  }

  async function handleSelectEffort(nextEffort: ReasoningEffort) {
    const resolved = resolveModelOption(
      state.agents,
      currentAgent,
      currentModelId,
    );
    rememberSelection(currentAgent, resolved.id, nextEffort);
    if (!active) return;
    await task(() =>
      local({
        method: "session.switchModel",
        session: active.id,
        agent: active.agent,
        model: resolved.id,
        effort: nextEffort,
        handoff: false,
      }),
    );
  }

  async function handleHandoffAgent(
    targetAgent: AgentId,
    handoffContext: boolean,
  ) {
    const mem = remembered[targetAgent];
    const opt = resolveModelOption(state.agents, targetAgent, mem?.model);
    const effort = opt.efforts?.length
      ? mem?.effort && opt.efforts.includes(mem.effort)
        ? mem.effort
        : "medium"
      : undefined;
    rememberSelection(targetAgent, opt.id, effort);
    if (!active) {
      setDraftAgent(targetAgent);
      return;
    }
    await task(() =>
      local({
        method: "session.switchModel",
        session: active.id,
        agent: targetAgent,
        model: opt.id,
        effort,
        handoff: handoffContext,
      }),
    );
  }

  async function handleToggleStar(model: string, starred: boolean) {
    await task(() =>
      local({
        method: "models.star",
        agent: currentAgent,
        model,
        starred,
      }),
    );
  }

  // 监听灵动岛或系统事件跳转到指定会话 / 设置子页
  useEffect(() => {
    const unlistenSession = listen<string>("open-session", (event) => {
      if (event.payload) {
        const snapshot = stateRef.current;
        const target = snapshot.sessions.find((s) => s.id === event.payload);
        const ownerGroup = target?.group
          ? snapshot.groups.find((g) => g.id === target.group)
          : undefined;
        setSelected(event.payload);
        setGroup(ownerGroup);
        setStreamScope(ownerGroup ? "member" : "room");
        setView("chat");
      }
    });
    const unlistenView = listen<string>("open-view", (event) => {
      const tab = event.payload;
      if (tab === "chat") {
        setView("chat");
      } else if (
        tab === "general" ||
        tab === "agents" ||
        tab === "devices" ||
        tab === "usage"
      ) {
        setSettingsTab(tab);
        setView("settings");
      }
    });
    return () => {
      void unlistenSession.then((off) => off());
      void unlistenView.then((off) => off());
    };
  }, []);

  const composerLocked =
    !!active && (active.status === "running" || active.status === "waiting");

  const composerNode = (
    <form className="compose" onSubmit={send}>
      <textarea
        ref={composerInput}
        rows={isHero ? 3 : 2}
        aria-label="消息"
        placeholder={
          activeGroup
            ? "发给所有成员，或用 @codex、@claude 指定成员（⌘↵ 发送）"
            : chosenWorkspaceObj
              ? `在 ${chosenWorkspaceObj.name} 中向 ${agentOf(currentAgent).name} 提问或布置任务…（⌘↵ 发送）`
              : `输入任务内容，发送时将提示选择项目目录…（⌘↵ 发送）`
        }
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <div className="compose-actions">
        <div className="compose-meta">
          <HarnessSelect
            agentId={currentAgent}
            infos={state.agents}
            bound={!!active && messages.length > 0}
            disabled={composerLocked || !!activeGroup}
            renderMark={(id, info) => <Mark id={id} info={info} />}
            onPickDraft={(id) => {
              setDraftAgent(id);
              if (active && messages.length === 0) {
                void handleHandoffAgent(id, false);
              }
            }}
            onHandoff={handleHandoffAgent}
            onManageAgents={() => {
              setSettingsTab("agents");
              setView("settings");
            }}
          />

          <ModelSelect
            agentId={currentAgent}
            infos={state.agents}
            modelId={currentModelId}
            effort={currentEffort}
            starredModels={state.starredModels ?? []}
            disabled={composerLocked || !!activeGroup}
            onSelectModel={handleSelectModel}
            onSelectEffort={handleSelectEffort}
            onToggleStar={handleToggleStar}
          />

          {active?.pendingHandoff && (
            <span className="handoff-pill">
              <SwapIcon size={11} />
              已备上下文交接
            </span>
          )}

          {active && (
            <span className="compose-status">
              <i className={`status ${active.status}`} aria-hidden="true" />
              {activeGroup ? "群聊成员各自运行" : statusLabel(active.status)}
            </span>
          )}
        </div>

        <div className="actions">
          {composerLocked && active && (
            <button
              type="button"
              className="compose-stop-btn"
              title="停止当前运行"
              aria-label="停止"
              onClick={() =>
                void task(() => local({ method: "stop", session: active.id }))
              }
            >
              <StopIcon size={13} />
            </button>
          )}
          <button
            className="compose-send-btn"
            title="发送消息 (⌘↵)"
            aria-label="发送"
            disabled={
              !draft.trim() || busy || (!activeGroup && composerLocked)
            }
          >
            <ArrowUpIcon size={15} />
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className={`frame ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      {/* 侧边栏（参考 codex-host SidebarRoot + WorkspaceBrowser 树形结构） */}
      <aside className={`sidebar ${sidebarCollapsed ? "is-collapsed" : ""}`}>
        <div className="sidebar-top">
          <div className="brand">
            <div className="brand-mark">
              <BrandGlyph size={16} />
            </div>
            {!sidebarCollapsed && (
              <div className="brand-copy">
                <b>CodexHUD</b>
                <small>本机 Agent 工作台</small>
              </div>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            title={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
            aria-label={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
            onClick={() => setSidebarCollapsed((v) => !v)}
          >
            <SidebarToggleIcon size={15} />
          </button>
        </div>

        {/* 顶部安静导航行 */}
        <div className="sidebar-quick">
          <button
            type="button"
            className={`nav ${view === "chat" && !active ? "active" : ""}`}
            title="新建会话 (⌘N)"
            onClick={() => startFreshChat()}
          >
            <PlusIcon size={15} />
            {!sidebarCollapsed && (
              <>
                <span className="nav-label">新建会话</span>
                <kbd className="nav-kbd">⌘N</kbd>
              </>
            )}
          </button>

          {!sidebarCollapsed && (
            <>
              <button
                type="button"
                className={`nav ${newGroup ? "active" : ""}`}
                onClick={() => {
                  setView("chat");
                  setHistory(undefined);
                  setNewGroup((v) => !v);
                }}
              >
                <UsersIcon size={15} />
                <span className="nav-label">新建群聊</span>
              </button>
              <button
                type="button"
                className={`nav ${history ? "active" : ""}`}
                disabled={busy}
                onClick={() =>
                  void openHistory(
                    currentAgent === "claude" ? "claude" : "codex",
                  )
                }
              >
                <HistoryIcon size={15} />
                <span className="nav-label">导入本地历史</span>
              </button>
            </>
          )}
        </div>

        {!sidebarCollapsed && (
          <>
            <div className="session-search-wrap">
              <SearchIcon size={13} className="session-search-icon" />
              <input
                className="session-search"
                ref={searchInput}
                type="search"
                aria-label="搜索会话"
                placeholder="搜索全部会话…"
                value={sessionSearch}
                onChange={(event) => setSessionSearch(event.target.value)}
              />
              {!sessionSearch && <kbd className="session-search-kbd">⌘K</kbd>}
            </div>

            <div className="side-title">
              <span>项目与会话</span>
              <button
                type="button"
                className="icon-btn"
                title="添加项目目录"
                aria-label="添加项目目录"
                onClick={() => void addDirectory()}
              >
                <PlusIcon size={14} />
              </button>
            </div>

            {/* 工作目录嵌套会话树 */}
            <div className="workspace-tree">
              {!state.workspaces.length && (
                <button
                  type="button"
                  className="workspace-tree-empty"
                  onClick={() => void addDirectory()}
                >
                  <PlusIcon size={14} />
                  <span>添加第一个项目目录</span>
                </button>
              )}

              {state.workspaces.map((w) => {
                const wsGroups = state.groups.filter(
                  (g) =>
                    g.workspace === w.id &&
                    (!search || g.title.toLocaleLowerCase().includes(search)),
                );
                const wsSessions = state.sessions.filter(
                  (s) =>
                    !s.group &&
                    s.workspace === w.id &&
                    (!search ||
                      `${s.title} ${agentOf(s.agent).name}`
                        .toLocaleLowerCase()
                        .includes(search)),
                );
                if (search && !wsGroups.length && !wsSessions.length) {
                  return null;
                }
                const isCollapsed = Boolean(collapsedDirs[w.id]) && !search;
                const isSelectedWs = w.id === chosenWorkspace;
                const totalCount = wsGroups.length + wsSessions.length;

                return (
                  <div className="ws-branch" key={w.id}>
                    <div
                      className={`ws-branch-head ${
                        isSelectedWs ? "is-current" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="ws-branch-toggle"
                        title={w.path}
                        onClick={() => {
                          setWorkspace(w.id);
                          setCollapsedDirs((prev) => ({
                            ...prev,
                            [w.id]: !prev[w.id],
                          }));
                        }}
                      >
                        <ChevronRightIcon
                          size={12}
                          className={`ws-chevron ${
                            isCollapsed ? "" : "is-open"
                          }`}
                        />
                        <FolderIcon size={13} className="ws-folder-icon" />
                        <span className="ws-name">{w.name}</span>
                        {totalCount > 0 && (
                          <span className="ws-count">{totalCount}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        className="ws-new-btn"
                        title={`在 ${w.name} 新建会话`}
                        aria-label={`在 ${w.name} 新建会话`}
                        onClick={() => startFreshChat(w.id)}
                      >
                        <PlusIcon size={13} />
                      </button>
                    </div>

                    {!isCollapsed && (
                      <div className="ws-branch-children">
                        {wsGroups.map((g) => (
                          <button
                            type="button"
                            className={`side-item tree-item ${
                              activeGroup?.id === g.id ? "selected" : ""
                            }`}
                            key={g.id}
                            onClick={() => {
                              setWorkspace(w.id);
                              display(g.members[0], g);
                            }}
                          >
                            <UsersIcon size={13} className="side-item-icon" />
                            <span className="side-item-label">{g.title}</span>
                          </button>
                        ))}
                        {wsSessions.map((s) => (
                          <button
                            type="button"
                            key={s.id}
                            title={s.title}
                            className={`side-item tree-item ${
                              s.id === selected ? "selected" : ""
                            }`}
                            onClick={() => {
                              setWorkspace(w.id);
                              display(s.id);
                            }}
                          >
                            <Mark id={s.agent} />
                            <span className="side-item-label">{s.title}</span>
                            {s.status !== "idle" && (
                              <i
                                className={`status ${s.status}`}
                                aria-hidden="true"
                              />
                            )}
                          </button>
                        ))}
                        {!totalCount && (
                          <span className="ws-branch-none">暂无会话</span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        <div className="sidebar-foot">
          <div className="sidebar-foot-left">
            <button
              type="button"
              className={`nav ${view === "settings" ? "active" : ""}`}
              aria-pressed={view === "settings"}
              title="设置"
              onClick={() => setView("settings")}
            >
              <SettingsIcon size={15} />
              {!sidebarCollapsed && <span>设置</span>}
            </button>
            <button
              type="button"
              className="icon-btn"
              title={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
              onClick={() =>
                setTheme((t) => (t === "dark" ? "light" : "dark"))
              }
            >
              {theme === "dark" ? <SunIcon size={15} /> : <MoonIcon size={15} />}
            </button>
          </div>
          {!sidebarCollapsed && (
            <span
              className="runtime-pill"
              title={connectionError ? "本机运行时断开" : "本机运行时正常"}
            >
              <i
                className={`status ${connectionError ? "failed" : "ok"}`}
                aria-hidden="true"
              />
              运行时
            </span>
          )}
        </div>
      </aside>

      {/* 主工作区 */}
      <section className="main">
        <header className="topbar">
          <div className="topbar-title">
            {view === "chat" && active && !activeGroup && (
              <Mark id={active.agent} />
            )}
            <h1>
              {view === "chat"
                ? activeGroup?.title ??
                  (active && !isHero ? active.title : "新对话")
                : settingsTabs.find((t) => t.id === settingsTab)?.title}
            </h1>
            {view === "chat" && chosenWorkspaceObj && !isHero && (
              <span className="topbar-pill" title={chosenWorkspaceObj.path}>
                <FolderIcon size={11} />
                {chosenWorkspaceObj.name}
              </span>
            )}
            {view === "chat" && activeGroup && (
              <span className="topbar-pill">
                <UsersIcon size={11} />
                群聊 · {activeGroup.members.length}
              </span>
            )}
          </div>

          {view === "chat" && (
            <div className="actions">
              <button
                type="button"
                className={`ghost ${showChanges ? "is-active" : ""}`}
                disabled={!chosenWorkspace}
                aria-pressed={showChanges}
                onClick={() => setShowChanges(!showChanges)}
              >
                <GitBranchIcon size={14} />
                Git 变更
              </button>
            </div>
          )}
        </header>

        {(error || connectionError) && (
          <div className="error banner" role="alert">
            {error || connectionError}
          </div>
        )}

        {view === "settings" && (
          <>
            <nav className="settings-tabs" aria-label="设置分类">
              <div className="segmented-group">
                {settingsTabs.map((tab) => {
                  const Icon = tab.icon;
                  return (
                    <button
                      type="button"
                      key={tab.id}
                      aria-pressed={settingsTab === tab.id}
                      className={`segmented-btn ${
                        settingsTab === tab.id ? "chosen" : ""
                      }`}
                      onClick={() => setSettingsTab(tab.id)}
                    >
                      <Icon size={13} />
                      {tab.title}
                    </button>
                  );
                })}
              </div>
            </nav>

            {settingsTab === "general" && (
              <div className="settings-scroll">
                <div className="settings-container">
                  <div className="settings-head">
                    <div>
                      <h2>界面与浮层</h2>
                      <p>配置桌面工作台主题与屏幕顶部灵动岛行为。</p>
                    </div>
                  </div>
                  <div className="settings-list">
                    <div className="setting-row">
                      <div className="setting-name">
                        <b>外观主题</b>
                        <small>在深色与浅色模式之间切换主工作台界面。</small>
                      </div>
                      <div className="segmented-group">
                        <button
                          type="button"
                          className={`segmented-btn ${
                            theme === "dark" ? "chosen" : ""
                          }`}
                          onClick={() => setTheme("dark")}
                        >
                          <MoonIcon size={12} />
                          深色
                        </button>
                        <button
                          type="button"
                          className={`segmented-btn ${
                            theme === "light" ? "chosen" : ""
                          }`}
                          onClick={() => setTheme("light")}
                        >
                          <SunIcon size={12} />
                          浅色
                        </button>
                      </div>
                    </div>
                    <div className="setting-row">
                      <div className="setting-name">
                        <b>屏幕顶部灵动岛</b>
                        <small>
                          常驻屏幕顶部显示 Agent 状态、剩余额度与快捷审批，鼠标经过自动展开、移走自动隐藏。
                        </small>
                      </div>
                      <AgentSwitch
                        name="灵动岛"
                        enabled={island}
                        pending={false}
                        change={(visible) => {
                          localStorage.setItem(
                            "island",
                            visible ? "on" : "hidden",
                          );
                          setIsland(visible);
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {settingsTab === "agents" && (
              <AgentPanel state={state} task={task} />
            )}
            {settingsTab === "devices" && (
              <CloudPanel state={state} task={task} />
            )}
            {settingsTab === "usage" && <UsagePanel infos={state.agents} />}
          </>
        )}

        {view === "chat" && (
          <div className="workbench-body">
            <div className="chat-column">
              {history && (
                <div className="room-form native-history">
                  <div className="room-form-head">
                    <div className="actions">
                      <strong>导入本地会话</strong>
                      <div className="segmented-group">
                        <button
                          type="button"
                          className={`segmented-btn ${
                            history.agent === "codex" ? "chosen" : ""
                          }`}
                          onClick={() => void openHistory("codex")}
                        >
                          Codex
                        </button>
                        <button
                          type="button"
                          className={`segmented-btn ${
                            history.agent === "claude" ? "chosen" : ""
                          }`}
                          onClick={() => void openHistory("claude")}
                        >
                          Claude Code
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="关闭本地会话列表"
                      onClick={() => setHistory(undefined)}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                  {!history.sessions.length && (
                    <p className="muted">此目录下没有可导入的会话。</p>
                  )}
                  {history.sessions.map((record) => (
                    <button
                      type="button"
                      className="side-item"
                      disabled={busy}
                      key={record.id}
                      onClick={() => void importSession(record)}
                    >
                      <span className="side-item-label">{record.title}</span>
                      <small>
                        {new Date(record.updatedAt).toLocaleDateString()}
                      </small>
                    </button>
                  ))}
                </div>
              )}

              {newGroup && (
                <form className="room-form" onSubmit={createRoom}>
                  <div className="room-form-head">
                    <strong>新建多 Agent 群聊</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="关闭新建群聊"
                      onClick={() => setNewGroup(false)}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                  <label>
                    群聊名称
                    <input
                      placeholder="例如：前后端联调评审"
                      value={roomTitle}
                      onChange={(e) => setRoomTitle(e.target.value)}
                      required
                      maxLength={100}
                    />
                  </label>
                  <div className="choices">
                    {agents.map((a) => (
                      <label className="checkbox" key={a.id}>
                        <input
                          type="checkbox"
                          checked={members.includes(a.id)}
                          onChange={(e) =>
                            setMembers(
                              e.target.checked
                                ? [...members, a.id]
                                : members.filter((x) => x !== a.id),
                            )
                          }
                        />
                        {a.name}
                      </label>
                    ))}
                  </div>
                  <div className="room-form-footer">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setNewGroup(false)}
                    >
                      取消
                    </button>
                    <button className="primary" disabled={members.length < 2}>
                      创建群聊
                    </button>
                  </div>
                </form>
              )}

              {activeGroup && (
                <div className="room-tabs">
                  <button
                    type="button"
                    className={`room-tab ${
                      streamScope === "room" ? "chosen" : ""
                    }`}
                    onClick={() => setStreamScope("room")}
                  >
                    <UsersIcon size={12} />
                    群聊记录
                  </button>
                  {activeGroup.members.map((id) => {
                    const s = state.sessions.find((item) => item.id === id);
                    return s ? (
                      <button
                        type="button"
                        key={id}
                        className={`room-tab ${
                          id === selected && streamScope === "member"
                            ? "chosen"
                            : ""
                        }`}
                        onClick={() => {
                          display(id, activeGroup);
                          setStreamScope("member");
                        }}
                      >
                        <Mark id={s.agent} />
                        {agentOf(s.agent).name}
                        <i className={`status ${s.status}`} />
                      </button>
                    ) : null;
                  })}
                </div>
              )}

              {/* Hero 直接聊天态（刚进 App / 添加目录 / 新建会话立即出现输入框） */}
              {isHero ? (
                <div className="hero-stage">
                  <div className="hero-stack">
                    <div className="hero-headline">
                      <span className="hero-logo">
                        <BrandGlyph size={22} />
                      </span>
                      <h2>今天想构建什么？</h2>
                    </div>

                    <div className="hero-workspace-row">
                      <WorkspaceChip
                        workspaces={state.workspaces}
                        selectedId={chosenWorkspace}
                        onSelect={(id) => setWorkspace(id)}
                        onAdd={() => void addDirectory()}
                      />
                      {!chosenWorkspaceObj && (
                        <span className="hero-workspace-tip">
                          尚未选择目录，点击左侧添加或直接发送时选择
                        </span>
                      )}
                    </div>

                    {composerNode}
                  </div>
                </div>
              ) : (
                <>
                  <div className="timeline-wrap">
                    <div
                      ref={scroll}
                      className="timeline"
                      onScroll={() => {
                        const el = scroll.current;
                        if (!el) return;
                        const dist =
                          el.scrollHeight - el.scrollTop - el.clientHeight;
                        setShowScrollBottom(dist > 180);
                      }}
                    >
                      {messages.map((m) => (
                        <MessageCard
                          key={m.id}
                          message={m}
                          agent={m.agent ?? active?.agent}
                        />
                      ))}

                      {requests.map((request) => (
                        <ApprovalCard
                          key={request.id}
                          request={request}
                          decide={async (decision) => {
                            await local({
                              method: "decide",
                              approval: request.id,
                              decision,
                            });
                          }}
                        />
                      ))}
                      <div ref={end} />
                    </div>

                    {showScrollBottom && (
                      <button
                        type="button"
                        className="to-bottom-btn"
                        title="回到底部"
                        aria-label="回到底部"
                        onClick={() =>
                          end.current?.scrollIntoView({
                            behavior: "smooth",
                            block: "end",
                          })
                        }
                      >
                        <ArrowDownIcon size={15} />
                      </button>
                    )}
                  </div>

                  <div className="compose-dock">{composerNode}</div>
                </>
              )}
            </div>

            {showChanges && chosenWorkspace && (
              <GitPanel
                key={chosenWorkspace}
                workspace={chosenWorkspace}
                workspaceName={chosenWorkspaceObj?.name ?? ""}
                load={local}
                close={() => setShowChanges(false)}
              />
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function statusLabel(status: Session["status"]) {
  return {
    idle: "空闲",
    running: "运行中",
    waiting: "等待授权",
    failed: "出错",
  }[status];
}

function MessageCard({
  message,
  agent,
}: {
  message: Message;
  agent?: AgentId;
}) {
  const timeText = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  if (message.role === "system") {
    return (
      <div className="message system">
        <span className="handoff-line" aria-hidden="true" />
        <div className="handoff-pill-inline">
          <SwapIcon size={12} />
          <p>{message.text}</p>
          <time>{timeText}</time>
        </div>
        <span className="handoff-line" aria-hidden="true" />
      </div>
    );
  }

  return (
    <article className={`message ${message.role}`}>
      <header>
        {message.role === "assistant" && agent && <Mark id={agent} />}
        {message.role === "tool" && <TerminalIcon size={13} />}
        <strong>
          {message.role === "user"
            ? "你"
            : message.role === "assistant"
              ? agent
                ? agentOf(agent).name
                : "Agent"
              : message.role === "tool"
                ? "工具输出"
                : "运行错误"}
        </strong>
        <time>{timeText}</time>
      </header>
      <p>{message.text}</p>
    </article>
  );
}

type Task = <T>(run: () => Promise<T>) => Promise<T | undefined>;

function UsagePanel({ infos }: { infos: AgentInfo[] }) {
  const history = useTokenHistory();
  const recorded = infos.filter((info) => info.observedTokens);
  const totalInput = recorded.reduce(
    (sum, item) => sum + (item.observedTokens?.input ?? 0),
    0,
  );
  const totalOutput = recorded.reduce(
    (sum, item) => sum + (item.observedTokens?.output ?? 0),
    0,
  );
  const totalCached = recorded.reduce(
    (sum, item) => sum + (item.observedTokens?.cached ?? 0),
    0,
  );
  const totalTokens = totalInput + totalOutput;
  const cacheRate =
    totalInput > 0 ? Math.round((totalCached / totalInput) * 100) : 0;

  return (
    <div className="settings-scroll">
      <div className="settings-container wide">
        <div className="settings-head">
          <div>
            <h2>本机 Token 用量</h2>
            <p>
              按 Agent 查看本机工作台记录的累计用量和最近一次订阅额度快照。
            </p>
          </div>
        </div>

        <div className="usage-summary-row">
          <div className="kpi-tile">
            <span>累计总 Token</span>
            <strong title={count.format(totalTokens)}>
              {formatCompact(totalTokens)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>输入 Token</span>
            <strong title={count.format(totalInput)}>
              {formatCompact(totalInput)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>输出 Token</span>
            <strong title={count.format(totalOutput)}>
              {formatCompact(totalOutput)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>缓存读取占比</span>
            <strong>{totalInput > 0 ? `${cacheRate}%` : "--"}</strong>
          </div>
        </div>

        {!recorded.length && (
          <p className="usage-empty">尚未记录本机 Token 用量。</p>
        )}

        <div className="usage-grid">
          {infos
            .filter((info) => info.enabled || info.observedTokens)
            .map((info) => {
              const agent = agentOf(info.id);
              const windows =
                info.quotaWindows ?? (info.quota ? [info.quota] : []);
              const ringItems = windows.length
                ? windows.map((w) => ({ percent: remainingQuota(w) }))
                : [{ percent: remainingQuota(info.quota) }];
              const primaryRemaining = remainingQuota(windows[0] ?? info.quota);
              return (
                <TokenActivityCard
                  className="settings-card usage-card"
                  key={info.id}
                  agent={info.id}
                  name={agent.name}
                  color={agent.color}
                  totals={info.observedTokens}
                  history={history}
                >
                  <header>
                    <Mark id={info.id} info={info} ring />
                    <div className="usage-card-title">
                      <strong>{agent.name}</strong>
                      <small>
                        {info.installed
                          ? (info.version ?? "已安装")
                          : "未检测到 CLI"}
                      </small>
                    </div>
                    <UsageRing
                      items={ringItems}
                      size={42}
                      strokeWidth={3.8}
                      label={`${agentOf(info.id).name} 剩余额度`}
                    >
                      <span>
                        {primaryRemaining === undefined
                          ? "--"
                          : `${primaryRemaining}%`}
                      </span>
                    </UsageRing>
                  </header>
                  <AgentUsage info={info} />
                </TokenActivityCard>
              );
            })}
        </div>
      </div>
    </div>
  );
}

function AgentSwitch({
  name,
  enabled,
  pending,
  change,
}: {
  name: string;
  enabled: boolean;
  pending: boolean;
  change: (enabled: boolean) => void;
}) {
  const start = useRef<number | undefined>(undefined);
  const dragged = useRef(false);
  return (
    <button
      type="button"
      role="switch"
      aria-label={`启用 ${name}`}
      aria-checked={enabled}
      className="agent-switch"
      disabled={pending}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        start.current = event.clientX;
        dragged.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        if (start.current === undefined) return;
        const distance = event.clientX - start.current;
        start.current = undefined;
        if (Math.abs(distance) < 8) return;
        dragged.current = true;
        if (enabled !== distance > 0) change(distance > 0);
      }}
      onPointerCancel={() => {
        start.current = undefined;
      }}
      onClick={(event) => {
        if (!dragged.current || event.detail === 0) change(!enabled);
      }}
    >
      <span aria-hidden="true" />
    </button>
  );
}

function AgentPanel({ state, task }: { state: State; task: Task }) {
  const [pending, setPending] = useState<string>();
  const [enableChanges, setEnableChanges] = useState<
    Partial<Record<AgentId, boolean>>
  >({});

  async function run(label: string, command: Command) {
    setPending(label);
    await task(() => local(command));
    setPending(undefined);
  }

  useEffect(() => {
    if (!state.agents.some(({ id, enabled }) => enableChanges[id] === enabled))
      return;
    setEnableChanges((changes) => {
      const next = { ...changes };
      for (const { id, enabled } of state.agents) {
        if (next[id] === enabled) delete next[id];
      }
      return next;
    });
  }, [state.agents, enableChanges]);

  async function changeEnabled(agent: AgentId, enabled: boolean) {
    setEnableChanges((changes) => ({ ...changes, [agent]: enabled }));
    const result = await task(() =>
      local<{ accepted: boolean }>({ method: "agent.enable", agent, enabled }),
    );
    if (!result?.accepted)
      setEnableChanges((changes) => ({ ...changes, [agent]: undefined }));
  }

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        <div className="settings-head">
          <div>
            <h2>已接入的 Agent</h2>
            <p>检测本机 CLI 版本、授权状态并控制是否在工作台与灵动岛启用。</p>
          </div>
          <button
            type="button"
            disabled={!!pending}
            onClick={() => void run("refresh", { method: "agent.refresh" })}
          >
            <RefreshIcon size={13} />
            {pending === "refresh" ? "正在检查…" : "重新检测"}
          </button>
        </div>

        <div className="settings-list">
          {state.agents.map((info) => {
            const a = agentOf(info.id);
            const remaining = remainingQuota(info.quota);
            const ready = info.auth === "signed-in";
            const authLabel = info.loginPending
              ? "等待完成授权"
              : ready
                ? info.authMethod === "api-key"
                  ? "API Key 已配置"
                  : info.authMethod === "provider"
                    ? "已检测到本机授权"
                    : "已登录"
                : info.auth === "sign-in-required"
                  ? "未检测到授权"
                  : info.installed || info.login
                    ? "暂无法读取授权状态"
                    : "";
            const busy = !!pending;
            const shownEnabled = enableChanges[info.id] ?? info.enabled;
            return (
              <div className="setting-row" key={info.id}>
                <Mark id={info.id} info={info} ring />
                <div className="setting-name">
                  <b>{a.name}</b>
                  <small>
                    {info.detecting
                      ? "正在检测…"
                      : info.installed
                        ? (info.version ?? "已安装")
                        : "未检测到 CLI"}{" "}
                    {authLabel && (
                      <span
                        className={`agent-auth ${
                          ready && !info.loginPending ? "ready" : ""
                        }`}
                      >
                        {authLabel}
                      </span>
                    )}
                    {remaining !== undefined && ` · 剩余 ${remaining}%`}
                  </small>
                  {info.loginPending && (
                    <small role="status">
                      {info.id === "pi" || info.id === "omp"
                        ? "在终端输入 /login，完成后自动检测。"
                        : "在打开的窗口完成授权，状态会自动刷新。"}
                    </small>
                  )}
                  {info.observedTokens && (
                    <small>
                      工作台记录 · 输入{" "}
                      {info.observedTokens.input.toLocaleString()} · 输出{" "}
                      {info.observedTokens.output.toLocaleString()}
                    </small>
                  )}
                </div>
                <div className="actions">
                  {info.login && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(info.id, {
                          method: "agent.action",
                          agent: info.id,
                          action: "login",
                        })
                      }
                    >
                      {info.loginPending
                        ? "重新打开"
                        : ready
                          ? "管理授权"
                          : "登录 / 授权"}
                    </button>
                  )}
                  {info.update && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(info.id, {
                          method: "agent.action",
                          agent: info.id,
                          action: "update",
                        })
                      }
                    >
                      更新
                    </button>
                  )}
                  {info.loginPending && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void run(info.id, {
                          method: "agent.refresh",
                          agent: info.id,
                        })
                      }
                    >
                      检查状态
                    </button>
                  )}
                  <AgentSwitch
                    name={a.name}
                    enabled={shownEnabled}
                    pending={enableChanges[info.id] !== undefined}
                    change={(value) => void changeEnabled(info.id, value)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CloudPanel({ state, task }: { state: State; task: Task }) {
  const [url, setURL] = useState(
    state.cloud?.url ||
      (import.meta as { env?: Record<string, string | undefined> }).env
        ?.VITE_CODEXHUD_URL ||
      "",
  );
  const [channel, setChannel] = useState<OtpChannel>("email");
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [invite, setInvite] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const cloud = state.cloud;

  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(() => setInvite(""), 5 * 60_000);
    return () => clearTimeout(timer);
  }, [invite]);

  async function operation(work: () => Promise<unknown>) {
    setPending(true);
    setStatus("");
    await task(work);
    setPending(false);
  }

  function oauth(provider: "google" | "apple") {
    return operation(async () => {
      const result = await local<{ url: string }>({
        method: "cloud.oauth",
        provider,
      });
      await openUrl(result.url);
      setStatus("请在浏览器完成登录，工作台将同步账号状态。");
    });
  }

  return (
    <div className="settings-scroll">
      <div className="settings-container wide">
        <div className="cloud-grid">
          <Section
            title="中继服务器"
            description="手机和 PC 使用同一个服务器与登录方式。"
          >
            <label>
              服务地址
              <input
                type="url"
                placeholder="https://hud.example.com"
                value={url}
                onChange={(e) => setURL(e.target.value)}
              />
            </label>
            <div className="actions">
              <button
                type="button"
                disabled={!url.trim() || pending}
                onClick={() =>
                  void operation(() =>
                    local({ method: "cloud.configure", url: url.trim() }),
                  )
                }
              >
                保存地址
              </button>
              <span
                className={`agent-auth ${cloud?.connected ? "ready" : ""}`}
                style={{ marginInlineStart: "auto" }}
              >
                {cloud?.connected ? "中继已连接" : "中继未连接"}
              </span>
            </div>
            <small>{cloud?.url ?? "尚未配置服务地址"}</small>
          </Section>

          <Section title={cloud?.signedIn ? "账号已登录" : "登录账号"}>
            {cloud?.signedIn ? (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  void operation(async () => {
                    await local({ method: "cloud.logout" });
                    setInvite("");
                  })
                }
              >
                退出并解除此 PC 绑定
              </button>
            ) : (
              <>
                <div className="actions">
                  <span className="muted" style={{ fontSize: 12 }}>
                    登录方式
                  </span>
                  <div className="segmented-group">
                    <button
                      type="button"
                      className={`segmented-btn ${
                        channel === "email" ? "chosen" : ""
                      }`}
                      onClick={() => setChannel("email")}
                    >
                      邮箱
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${
                        channel === "sms" ? "chosen" : ""
                      }`}
                      onClick={() => setChannel("sms")}
                    >
                      短信
                    </button>
                  </div>
                </div>
                <label>
                  {channel === "email" ? "邮箱地址" : "国际手机号"}
                  <input
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder={
                      channel === "email" ? "you@example.com" : "+86…"
                    }
                  />
                </label>
                <div className="actions">
                  <input
                    value={code}
                    placeholder="6 位验证码"
                    maxLength={6}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={!cloud || !target || pending}
                    onClick={() =>
                      void operation(async () => {
                        await local({ method: "cloud.otp", channel, target });
                        setStatus("验证码已发送。");
                      })
                    }
                  >
                    发送验证码
                  </button>
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="primary"
                    disabled={!cloud || !target || code.length !== 6 || pending}
                    onClick={() =>
                      void operation(() =>
                        local({ method: "cloud.otp", channel, target, code }),
                      )
                    }
                  >
                    登录
                  </button>
                  <button
                    type="button"
                    disabled={!cloud || pending}
                    onClick={() => void oauth("google")}
                  >
                    Google
                  </button>
                  <button
                    type="button"
                    disabled={!cloud || pending}
                    onClick={() => void oauth("apple")}
                  >
                    Apple
                  </button>
                </div>
              </>
            )}
          </Section>

          <Section
            title="绑定手机"
            description="在手机 CodexHUD 的设备页扫码或粘贴一次性邀请。"
          >
            <button
              type="button"
              className="primary"
              disabled={!cloud?.signedIn || pending}
              onClick={() =>
                void operation(async () => {
                  const result = await local<{ invite: string }>({
                    method: "cloud.pair",
                  });
                  setInvite(result.invite);
                })
              }
            >
              生成邀请
            </button>
            {invite && (
              <>
                <div className="pair-qr">
                  <QRCodeSVG
                    title="CodexHUD 配对二维码"
                    value={invite}
                    size={170}
                    marginSize={3}
                  />
                </div>
                <textarea
                  aria-label="配对邀请"
                  rows={4}
                  readOnly
                  value={invite}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <small>邀请含有会话加密密钥，请只交给要绑定的设备。</small>
              </>
            )}
          </Section>

          {(status || cloud?.issue) && (
            <p className="muted" role="status">
              {cloud?.issue ?? status}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-card">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).has("island") ? (
    <Island />
  ) : (
    <WorkspaceApp />
  ),
);
