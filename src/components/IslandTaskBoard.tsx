import { useMemo, useState, type ReactNode } from "react";
import {
  agentOf,
  type AgentId,
  type AgentInfo,
  type Approval,
  type NativeSubagent,
  type NativeTask,
  type Session,
  type Workspace,
} from "@codexhud/contracts";
import type { IslandProgressEffect } from "../preferences";
import {
  ActivityOrb,
  CompletedOrbBadge,
  TaskProgressEffect,
  type ActivityVisualState,
} from "./IslandEffects";
import { shortTokens } from "./IslandUsage";

export interface IslandTaskItem {
  id: string;
  session: Session;
  isNativeExternal?: boolean;
  agentInfo?: AgentInfo;
  workspaceName: string;
  visualState: ActivityVisualState;
  statusLabel: string;
  detailText: string;
  modelLabel: string;
  durationLabel: string;
  tokenLabel: string;
  approval?: Approval;
  progress: number;
  subagents?: NativeSubagent[];
}

function formatDuration(updatedAt: number, now: number): string {
  const diffMs = Math.max(0, now - updatedAt);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "<1m";
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function estimateProgress(session: Session, visualState: ActivityVisualState, now: number): number {
  if (visualState === "completed") return 1;
  if (visualState === "awaitingConfirmation") return 0.72;
  if (visualState === "error") return 0.64;
  if (visualState === "standby") return 0.2;
  const elapsedSec = Math.max(1, (now - session.updatedAt) / 1000);
  // 平滑渐进估算前沿位置（0.28 -> 0.86）
  const wave = 0.28 + 0.56 * (1 - Math.exp(-elapsedSec / 38));
  return Math.min(0.88, Math.max(0.24, wave));
}

export function buildIslandTasks(params: {
  sessions: Session[];
  nativeTasks?: NativeTask[];
  approvals: Approval[];
  workspaces: Workspace[];
  agents: AgentInfo[];
  now: number;
  dismissedAt: Record<string, number>;
}): IslandTaskItem[] {
  const { sessions, nativeTasks = [], approvals, workspaces, agents, now, dismissedAt } = params;
  const wsMap = new Map(workspaces.map((w) => [w.id, w.name]));
  const agentMap = new Map(agents.map((a) => [a.id, a]));
  const approvalBySession = new Map<string, Approval>();
  for (const ap of approvals) {
    if (!approvalBySession.has(ap.session)) {
      approvalBySession.set(ap.session, ap);
    }
  }

  const items: IslandTaskItem[] = [];
  for (const session of sessions) {
    if (session.archived) continue;
    const approval = approvalBySession.get(session.id);
    const dismissed = dismissedAt[session.id];
    if (dismissed && !approval && session.status !== "running" && session.updatedAt <= dismissed) {
      continue;
    }

    let visualState: ActivityVisualState;
    let statusLabel: string;
    if (approval || session.status === "waiting") {
      visualState = "awaitingConfirmation";
      statusLabel = "待批准";
    } else if (session.status === "running") {
      // 区分刚启动（思考中）与持续执行（工作中）
      const runningSec = Math.max(0, (now - session.updatedAt) / 1000);
      visualState = runningSec < 8 ? "thinking" : "working";
      statusLabel = visualState === "thinking" ? "思考中" : "工作中";
    } else if (session.status === "failed") {
      visualState = "error";
      statusLabel = "失败";
    } else {
      visualState = "completed";
      statusLabel = "已完成";
    }

    const agentInfo = agentMap.get(session.agent);
    const workspaceName = wsMap.get(session.workspace) ?? "";
    const detailText = approval?.summary?.trim() || workspaceName || agentOf(session.agent).name;
    const modelLabel = [session.model, session.effort].filter(Boolean).join("-");
    const obs = agentInfo?.observedTokens;
    const totalTok = obs ? obs.input + obs.output : 0;

    items.push({
      id: session.id,
      session,
      agentInfo,
      workspaceName,
      visualState,
      statusLabel,
      detailText,
      modelLabel: modelLabel || agentOf(session.agent).name,
      durationLabel: formatDuration(session.updatedAt, now),
      tokenLabel: totalTok > 0 ? `${shortTokens(totalTok)} tok` : "— tok",
      approval,
      progress: estimateProgress(session, visualState, now),
    });
  }

  // 若存在孤立审批（对应会话尚未同步到列表），也补一条任务卡片确保不错过批准
  for (const ap of approvals) {
    if (items.some((item) => item.id === ap.session)) continue;
    const agentInfo = agentMap.get(ap.agent);
    const pseudoSession: Session = {
      id: ap.session,
      workspace: "",
      agent: ap.agent,
      title: `${agentOf(ap.agent).name} 授权请求`,
      status: "waiting",
      updatedAt: now,
    };
    items.push({
      id: ap.session,
      session: pseudoSession,
      agentInfo,
      workspaceName: "",
      visualState: "awaitingConfirmation",
      statusLabel: "待批准",
      detailText: ap.summary,
      modelLabel: agentOf(ap.agent).name,
      durationLabel: "<1m",
      tokenLabel: "— tok",
      approval: ap,
      progress: 0.72,
    });
  }

  // 合并本机外部原生任务（Antigravity / Pi / Oh My Pi / Codex / Claude Code 等），避免漏显
  const existingKeys = new Set(
    items.map((item) => `${item.session.agent}:${item.session.title.trim()}`),
  );
  for (const nt of nativeTasks) {
    const dismissed = dismissedAt[nt.id];
    const isActive = nt.status === "thinking" || nt.status === "working";
    if (dismissed && !isActive && nt.updatedAt <= dismissed) continue;
    if (items.some((item) => item.id === nt.id)) continue;
    // 若工作台已有同 Agent 同标题且更新时间非常接近的会话，避免重复展示
    const titleKey = `${nt.agent}:${nt.title.trim()}`;
    if (existingKeys.has(titleKey)) continue;

    const visualState: ActivityVisualState =
      nt.status === "thinking"
        ? "thinking"
        : nt.status === "working"
          ? "working"
          : nt.status === "failed"
            ? "error"
            : "completed";
    const statusLabel =
      visualState === "thinking"
        ? "思考中"
        : visualState === "working"
          ? "工作中"
          : visualState === "error"
            ? "失败"
            : "已完成";
    const agentInfo = agentMap.get(nt.agent);
    const pseudoSession: Session = {
      id: nt.id,
      workspace: "",
      agent: nt.agent,
      model: nt.model,
      title: nt.title,
      status: isActive ? "running" : nt.status === "failed" ? "failed" : "idle",
      updatedAt: nt.updatedAt,
    };
    items.push({
      id: nt.id,
      session: pseudoSession,
      isNativeExternal: true,
      agentInfo,
      workspaceName: nt.detail ?? "",
      visualState,
      statusLabel,
      detailText: nt.detail || agentOf(nt.agent).name,
      modelLabel: nt.model || agentOf(nt.agent).name,
      durationLabel: formatDuration(nt.updatedAt, now),
      tokenLabel: nt.tokens && nt.tokens > 0 ? `${shortTokens(nt.tokens)} tok` : "— tok",
      progress: estimateProgress(pseudoSession, visualState, now),
      subagents: nt.subagents,
    });
  }

  const rank = (s: ActivityVisualState) => {
    switch (s) {
      case "awaitingConfirmation":
        return 0;
      case "working":
      case "thinking":
        return 1;
      default:
        // 已完成与已中断统一按最新更新时间倒序，确保最新任务永远在最上面
        return 2;
    }
  };

  const sorted = items.sort(
    (a, b) => rank(a.visualState) - rank(b.visualState) || b.session.updatedAt - a.session.updatedAt,
  );

  // 任务消息保留策略：
  // - 第 1 条（最新）：始终保留
  // - 第 2 条：保留 20 分钟后自动清理
  // - 第 3 条：保留 15 分钟后自动清理
  // - 第 4 条及以后：1 分钟后自动清理
  // （进行中 / 思考中 / 等待授权的活跃任务始终保留）
  const retentionMsForIndex = (index: number) => {
    if (index === 1) return 20 * 60 * 1000;
    if (index === 2) return 15 * 60 * 1000;
    return 60 * 1000;
  };
  return sorted.filter((item, index) => {
    if (index === 0) return true;
    const isActive =
      item.visualState === "working" ||
      item.visualState === "thinking" ||
      item.visualState === "awaitingConfirmation";
    if (isActive) return true;
    return now - item.session.updatedAt < retentionMsForIndex(index);
  });
}

export function IslandTaskList({
  tasks,
  effect,
  visible,
  reduceMotion,
  renderMark,
  onOpenSession,
  onDecideApproval,
  onDismissTask,
}: {
  tasks: IslandTaskItem[];
  effect: IslandProgressEffect;
  visible: boolean;
  reduceMotion: boolean;
  renderMark: (agentId: AgentId, info?: AgentInfo) => ReactNode;
  onOpenSession: (sessionId: string) => void;
  onDecideApproval: (approvalId: string, decision: "accept" | "decline") => Promise<void>;
  onDismissTask: (sessionId: string) => void;
}) {
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const visibleTasks = useMemo(() => tasks.slice(0, 12), [tasks]);
  // 默认高亮最新置顶任务（无论进行中还是刚刚完成，均展示 QuotaView 同款边框特效）
  const activeSelectedId = useMemo(() => {
    if (selectedId && visibleTasks.some((t) => t.id === selectedId)) {
      return selectedId;
    }
    return visibleTasks[0]?.id ?? null;
  }, [selectedId, visibleTasks]);

  if (!visibleTasks.length) {
    return (
      <div className="island-task-empty" role="status">
        <span>等待任务开始</span>
      </div>
    );
  }

  return (
    <div className="island-task-list" role="list" aria-label="任务消息列表">
      {visibleTasks.map((task) => {
        const isActive =
          task.visualState === "thinking" ||
          task.visualState === "working" ||
          task.visualState === "awaitingConfirmation";
        const isRunningOrErr = isActive || task.visualState === "error";
        const isSelected = task.id === activeSelectedId;
        const showProgressEffect = isSelected && isActive;
        const hasApproval = Boolean(task.approval);
        const isSimpleApproval =
          hasApproval && (!task.approval?.questions || task.approval.questions.length === 0);
        const isBusy = Boolean(task.approval && busyApprovalId === task.approval.id);
        const isHovered = hoveredId === task.id;

        const handleDecision = async (
          e: React.MouseEvent,
          decision: "accept" | "decline",
        ) => {
          e.stopPropagation();
          if (!task.approval || isBusy) return;
          setBusyApprovalId(task.approval.id);
          try {
            await onDecideApproval(task.approval.id, decision);
          } finally {
            setBusyApprovalId(null);
          }
        };

        return (
          <div
            key={task.id}
            role="listitem"
            className={`island-task-card is-${task.visualState} ${
              isSelected ? "is-selected" : ""
            } ${hasApproval ? "has-approval" : ""} ${
              isHovered ? "is-hovered" : ""
            }`}
            onMouseEnter={() => setHoveredId(task.id)}
            onMouseLeave={() => setHoveredId((prev) => (prev === task.id ? null : prev))}
            onClick={() => {
              // 点击卡片仅切换选中高亮，不激活打开主桌面应用
              setSelectedId(task.id);
            }}
          >
            {/* 对齐 QuotaView：仅选中焦点活跃卡片显示进度特效，避免满屏噪点杂乱 */}
            {showProgressEffect && (
              <TaskProgressEffect
                effect={effect}
                state={task.visualState}
                progress={task.progress}
                active={visible}
                reduceMotion={reduceMotion}
              />
            )}

            <div className="island-task-card-body">
              {/* 对齐 QuotaView：非选中活跃/异常卡片左侧显示动态圆圈 Logo；选中活跃卡用进度背景代替圆球 */}
              {!showProgressEffect && isRunningOrErr && (
                <div className="island-task-orb-slot">
                  <ActivityOrb
                    state={task.visualState}
                    size={26}
                    playback={visible}
                    reduceMotion={reduceMotion}
                  />
                </div>
              )}

              <div className="island-task-main">
                <div className="island-task-top">
                  <div className="island-task-title-wrap">
                    {task.visualState === "completed" && <CompletedOrbBadge size={18} />}
                    <span className="island-task-title" title={task.session.title}>
                      {task.session.title}
                    </span>
                  </div>

                  <div className="island-task-meta">
                    <span className="island-task-model" title={task.modelLabel}>
                      {task.modelLabel}
                    </span>
                    <span className="island-task-sep" aria-hidden="true" />
                    <span className="island-task-duration">{task.durationLabel}</span>
                    {isHovered && !isActive ? (
                      <button
                        type="button"
                        className="island-task-clear-btn"
                        title="隐藏此任务"
                        aria-label="隐藏此任务"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDismissTask(task.id);
                        }}
                      >
                        ×
                      </button>
                    ) : (
                      <span className="island-task-agent-icon">
                        {renderMark(task.session.agent, task.agentInfo)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="island-task-bottom">
                  <div className="island-task-status-line">
                    <span className={`island-task-status is-${task.visualState}`}>
                      {task.statusLabel}
                    </span>
                    {task.detailText && (
                      <>
                        <span className="island-task-dot" aria-hidden="true">
                          ·
                        </span>
                        <span className="island-task-detail" title={task.detailText}>
                          {task.detailText}
                        </span>
                      </>
                    )}
                  </div>

                  {!hasApproval && (
                    <span className="island-task-tokens">{task.tokenLabel}</span>
                  )}
                </div>
              </div>

              {/* 授权批准时，任务卡片右侧直接显示批准按钮 */}
              {hasApproval && task.approval && (
                <div
                  className="island-task-approval-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  {isSimpleApproval ? (
                    <>
                      <button
                        type="button"
                        className="island-approve-btn"
                        disabled={isBusy}
                        onClick={(e) => void handleDecision(e, "accept")}
                      >
                        {isBusy ? "处理中" : "批准"}
                      </button>
                      <button
                        type="button"
                        className="island-decline-btn"
                        disabled={isBusy}
                        title="拒绝此请求"
                        aria-label="拒绝此请求"
                        onClick={(e) => void handleDecision(e, "decline")}
                      >
                        拒绝
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="island-approve-btn"
                      onClick={() => {
              if (!task.isNativeExternal) {
                onOpenSession(task.session.id);
              }
            }}
                    >
                      去回答
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* 对齐 QuotaView 图 1：子 Agent 归并汇总条，不再拆分成多张独立卡片 */}
            {task.subagents && task.subagents.length > 0 && (
              <div className="island-task-subagents">
                <span className="island-task-subagents-head">
                  <span className="island-task-subagents-icon">
                    {renderMark(task.session.agent, task.agentInfo)}
                  </span>
                  <span>
                    {agentOf(task.session.agent).name} 子 Agent (
                    <b>{task.subagents.length}</b>)
                  </span>
                </span>
                <span className="island-task-subagents-list">
                  {task.subagents.slice(0, 3).map((sub) => {
                    const st =
                      sub.status === "working"
                        ? "工作中"
                        : sub.status === "thinking"
                          ? "思考中"
                          : sub.status === "failed"
                            ? "失败"
                            : "已完成";
                    return (
                      <span key={sub.id} className="island-task-subagent-item">
                        <b>{sub.name}</b>
                        {sub.model ? ` (${sub.model})` : ""} {st}
                      </span>
                    );
                  })}
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
