import { t, useLocale } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { createPortal } from "react-dom";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import {
  agentOf,
  formatPromptWithAttachments,
  type AgentId,
  type AgentInfo,
  type Approval,
  type ChatAttachment,
  type NativeSubagent,
  type NativeTask,
  type Session,
  type Workspace,
} from "@codexhud/contracts";

type ComposerAttachment = ChatAttachment & { previewDataUrl?: string };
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
  nativeCwd?: string;
  nativeSessionId?: string;
  agentInfo?: AgentInfo;
  workspaceName: string;
  visualState: ActivityVisualState;
  statusLabel: string;
  detailText: string;
  lastReply?: string;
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

function estimateProgress(_session: Session, visualState: ActivityVisualState, _now: number): number {
  if (visualState === "completed") return 1;
  if (visualState === "standby") return 0.2;
  return 0.99;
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
      statusLabel = t("待批准");
    } else if (session.status === "running") {
      // 区分刚启动（思考中）与持续执行（工作中）
      const runningSec = Math.max(0, (now - session.updatedAt) / 1000);
      visualState = runningSec < 8 ? "thinking" : "working";
      statusLabel = visualState === "thinking" ? t("思考中") : t("工作中");
    } else if (session.status === "failed") {
      visualState = "error";
      statusLabel = t("失败");
    } else {
      visualState = "completed";
      statusLabel = t("已完成");
    }

    const agentInfo = agentMap.get(session.agent);
    const workspaceName = wsMap.get(session.workspace) ?? "";
    const lastReply = session.lastReply?.trim() || undefined;
    const detailText =
      approval?.summary?.trim() ||
      (visualState === "completed" ? lastReply ?? "" : workspaceName || agentOf(session.agent).name);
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
      lastReply,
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
      title: t("{p0} 授权请求", { p0: agentOf(ap.agent).name }),
      status: "waiting",
      updatedAt: now,
    };
    items.push({
      id: ap.session,
      session: pseudoSession,
      agentInfo,
      workspaceName: "",
      visualState: "awaitingConfirmation",
      statusLabel: t("待批准"),
      detailText: ap.summary,
      modelLabel: agentOf(ap.agent).name,
      durationLabel: "<1m",
      tokenLabel: "— tok",
      approval: ap,
      progress: 0.99,
    });
  }

  // 合并本机外部原生任务（Antigravity / Pi / Oh My Pi / Codex / Claude Code 等），避免漏显与重复计数
  const normPath = (p?: string) =>
    (p ?? "").trim().replace(/[\\/]+$/, "").toLowerCase();
  const titlesOverlap = (a: string, b: string) => {
    const clean = (s: string) => s.trim().replace(/[.…]+$/, "").trim();
    const ca = clean(a);
    const cb = clean(b);
    if (!ca || !cb) return false;
    if (ca === cb) return true;
    const shorter = Math.min(ca.length, cb.length);
    return shorter >= 6 && (ca.startsWith(cb) || cb.startsWith(ca));
  };
  const wsPathMap = new Map(workspaces.map((w) => [w.id, normPath(w.path)]));
  for (const nt of nativeTasks) {
    const dismissed = dismissedAt[nt.id];
    const isActive = nt.status === "thinking" || nt.status === "working";
    if (dismissed && !isActive && nt.updatedAt <= dismissed) continue;
    if (items.some((item) => item.id === nt.id)) continue;
    const ntCwd = normPath(nt.cwd);
    const ntNativeId = (
      nt.nativeSessionId?.trim() || nt.id.split(":").slice(2).join(":").trim()
    ).toLowerCase();
    // 若工作台已有同 Agent 的托管会话（nativeId 精确匹配 / ID / 标题 / 同工作目录活跃匹配），
    // 将原生任务的实时工具步骤与子 Agent 信息并入该托管会话卡片，不再额外创建重复任务避免重复计数
    const matchedManaged = items.find((item) => {
      if (item.isNativeExternal) return false;
      if (ntNativeId && item.id.toLowerCase() === ntNativeId) return true;
      if (
        ntNativeId &&
        item.session.nativeId &&
        item.session.nativeId.toLowerCase() === ntNativeId
      ) {
        return true;
      }
      if (item.session.agent !== nt.agent) return false;
      if (titlesOverlap(item.session.title, nt.title)) return true;
      const wsPath = wsPathMap.get(item.session.workspace);
      if (ntCwd && wsPath && ntCwd === wsPath) {
        const managedActive =
          item.visualState === "working" ||
          item.visualState === "thinking" ||
          item.visualState === "awaitingConfirmation";
        if (managedActive) return true;
        if (nt.updatedAt <= item.session.updatedAt + 30_000) return true;
      }
      if (
        !item.session.nativeId &&
        (item.visualState === "working" ||
          item.visualState === "thinking" ||
          item.visualState === "awaitingConfirmation") &&
        Math.abs(nt.updatedAt - item.session.updatedAt) <= 120_000
      ) {
        return true;
      }
      return false;
    });
    if (matchedManaged) {
      if (nt.subagents?.length && !matchedManaged.subagents?.length) {
        matchedManaged.subagents = nt.subagents;
      }
      if (isActive && nt.detail && nt.detail !== agentOf(nt.agent).name) {
        matchedManaged.detailText = nt.detail;
      }
      continue;
    }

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
        ? t("思考中")
        : visualState === "working"
          ? t("工作中")
          : visualState === "error"
            ? t("失败")
            : t("已完成");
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
    const nativeProjectName = nt.cwd
      ? nt.cwd.trim().replace(/[\\/]+$/, "").split(/[\\/]/).filter(Boolean).pop() ?? ""
      : "";
    items.push({
      id: nt.id,
      session: pseudoSession,
      isNativeExternal: true,
      nativeCwd: nt.cwd,
      nativeSessionId: nt.nativeSessionId ?? nt.id.split(":").slice(2).join(":"),
      agentInfo,
      workspaceName: nativeProjectName,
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
  // - 第 1 条（最新）以及进行中 / 思考中 / 等待授权的活跃任务：始终保留
  // - 其它任务消息：统一保留 3 天后自动清理
  const OTHER_TASK_RETENTION_MS = 3 * 24 * 60 * 60 * 1000;
  return sorted.filter((item, index) => {
    if (index === 0) return true;
    const isActive =
      item.visualState === "working" ||
      item.visualState === "thinking" ||
      item.visualState === "awaitingConfirmation";
    if (isActive) return true;
    return now - item.session.updatedAt < OTHER_TASK_RETENTION_MS;
  });
}

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object" && "message" in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
  return fallback;
}

function ReplyMarquee({
  text,
  reduceMotion,
}: {
  text: string;
  reduceMotion: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLSpanElement | null>(null);
  const [overflow, setOverflow] = useState(false);
  const [durationSec, setDurationSec] = useState(12);

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const content = measureRef.current;
    if (!wrap || !content) return;
    const check = () => {
      const contentWidth = content.scrollWidth;
      const wrapWidth = wrap.clientWidth;
      const shouldScroll = !reduceMotion && wrapWidth > 0 && contentWidth > wrapWidth + 4;
      setOverflow(shouldScroll);
      if (shouldScroll) {
        // 按约 34px/s 匀速平滑轮播
        const distance = contentWidth + 36;
        setDurationSec(Math.max(7, Math.min(28, Number((distance / 34).toFixed(1)))));
      }
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [text, reduceMotion]);

  return (
    <div
      ref={wrapRef}
      className={`island-task-marquee ${overflow ? "is-scrolling" : ""}`}
      title={text}
    >
      <div
        className="island-task-marquee-track"
        style={
          overflow
            ? ({ "--marquee-duration": `${durationSec}s` } as CSSProperties)
            : undefined
        }
      >
        <span ref={measureRef} className="island-task-marquee-text">
          {text}
        </span>
        {overflow && (
          <span className="island-task-marquee-text" aria-hidden="true">
            {text}
          </span>
        )}
      </div>
    </div>
  );
}

function MessageBubbleIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M2.5 4.25C2.5 3.2835 3.2835 2.5 4.25 2.5H11.75C12.7165 2.5 13.5 3.2835 13.5 4.25V9.25C13.5 10.2165 12.7165 11 11.75 11H6.6L3.6 13.3C3.18 13.62 2.5 13.32 2.5 12.78V4.25Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <circle cx="5.75" cy="6.75" r="0.75" fill="currentColor" />
      <circle cx="8" cy="6.75" r="0.75" fill="currentColor" />
      <circle cx="10.25" cy="6.75" r="0.75" fill="currentColor" />
    </svg>
  );
}

function PaperclipIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M11.6 4.7L6.3 10C5.65 10.65 5.65 11.7 6.3 12.35C6.95 13 8 13 8.65 12.35L13.3 7.7C14.5 6.5 14.5 4.55 13.3 3.35C12.1 2.15 10.15 2.15 8.95 3.35L4.1 8.2C2.35 9.95 2.35 12.8 4.1 14.55"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function IslandTaskList({
  tasks,
  effect,
  visible,
  reduceMotion,
  renderMark,
  onOpenSession,
  onDecideApproval,
  onAnswerApproval,
  onDismissTask,
  onReplySession,
  onReplyNative,
  onOpenComposer,
  onReplyFocusChange,
  collectingIds,
  collectingActive = false,
  recycleTargetRef,
  maxVisible = 12,
  emptyText = t("等待任务开始"),
}: {
  tasks: IslandTaskItem[];
  effect: IslandProgressEffect;
  visible: boolean;
  reduceMotion: boolean;
  renderMark: (agentId: AgentId, info?: AgentInfo) => ReactNode;
  onOpenSession: (sessionId: string) => void;
  onDecideApproval: (approvalId: string, decision: "accept" | "decline") => Promise<void>;
  onAnswerApproval?: (
    approvalId: string,
    answers: Record<string, string[]>,
  ) => Promise<void>;
  onDismissTask: (sessionId: string) => void;
  onReplySession?: (sessionId: string, text: string) => Promise<void>;
  onReplyNative?: (task: IslandTaskItem, text: string) => Promise<void>;
  onOpenComposer?: (task: IslandTaskItem) => Promise<boolean>;
  onReplyFocusChange?: (active: boolean) => void;
  collectingIds?: ReadonlySet<string>;
  collectingActive?: boolean;
  recycleTargetRef?: RefObject<HTMLButtonElement | null>;
  maxVisible?: number;
  emptyText?: string;
}) {
  useLocale();
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [composerTask, setComposerTask] = useState<IslandTaskItem | null>(null);
  const [composerText, setComposerText] = useState("");
  const [composerAttachments, setComposerAttachments] = useState<ComposerAttachment[]>([]);
  const [composerSending, setComposerSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [questionDrafts, setQuestionDrafts] = useState<
    Record<string, Record<string, { selected: string[]; custom: string }>>
  >({});
  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [collectVectors, setCollectVectors] = useState<
    Record<string, { dx: number; dy: number }>
  >({});

  const closeComposer = () => {
    setComposerTask(null);
    setComposerText("");
    setComposerAttachments([]);
    setComposerError(null);
    setComposerSending(false);
    onReplyFocusChange?.(false);
  };

  useEffect(() => {
    if (!visible && composerTask) {
      closeComposer();
    }
  }, [visible, composerTask]);

  useEffect(() => {
    if (!composerTask) return;
    onReplyFocusChange?.(true);
    const timer = window.setTimeout(() => {
      composerInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [composerTask]);

  const appendAttachmentItems = (items: ComposerAttachment[]) => {
    if (!items.length) return;
    setComposerAttachments((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      const merged = [...prev];
      for (const item of items) {
        if (!seen.has(item.path) && merged.length < 8) {
          seen.add(item.path);
          merged.push(item);
        }
      }
      return merged;
    });
  };

  const handlePickFiles = async () => {
    setComposerError(null);
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: t("选择要上传的图片或文件"),
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      const items = await invoke<ComposerAttachment[]>("inspect_attachment_paths", {
        paths,
      });
      if (!items.length) {
        setComposerError(t("未检测到可上传的本地文件（不支持直接上传文件夹）"));
        return;
      }
      appendAttachmentItems(items);
    } catch (err) {
      const msg = formatErrorMessage(err, "");
      if (/not allowed by ACL|plugin:dialog/i.test(msg)) {
        fileInputRef.current?.click();
      } else {
        setComposerError(msg || t("打开文件选择器失败"));
      }
    } finally {
      window.setTimeout(() => composerInputRef.current?.focus(), 40);
    }
  };

  const handlePasteFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, 8);
    if (!list.length) return;
    const saved: ComposerAttachment[] = [];
    for (const file of list) {
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const payload = await invoke<ComposerAttachment>("save_pasted_attachment", {
          name:
            file.name ||
            (file.type.startsWith("image/") ? "pasted-image.png" : "file"),
          dataBase64: btoa(binary),
          mimeType: file.type || null,
        });
        saved.push(payload);
      } catch (err) {
        setComposerError(formatErrorMessage(err, t("保存粘贴附件失败")));
      }
    }
    appendAttachmentItems(saved);
  };

  const handleComposerSubmit = async () => {
    if (!composerTask || composerSending) return;
    const raw = composerText.trim();
    if (!raw && composerAttachments.length === 0) return;
    const finalPrompt =
      composerAttachments.length > 0
        ? formatPromptWithAttachments(raw, composerAttachments)
        : raw;

    setComposerSending(true);
    setComposerError(null);
    try {
      if (composerTask.isNativeExternal) {
        if (!onReplyNative) throw new Error(t("当前任务暂不支持直接回复"));
        await onReplyNative(composerTask, finalPrompt);
      } else {
        if (!onReplySession) throw new Error(t("当前任务暂不支持直接回复"));
        await onReplySession(composerTask.session.id, finalPrompt);
      }
      closeComposer();
    } catch (error) {
      setComposerError(formatErrorMessage(error, t("发送回复失败")));
      setComposerSending(false);
    }
  };

  const handleQuestionSubmit = async (task: IslandTaskItem) => {
    const approval = task.approval;
    if (!approval?.questions?.length || !onAnswerApproval || busyApprovalId) return;
    const perApproval = questionDrafts[approval.id] ?? {};
    const answers: Record<string, string[]> = {};
    for (const q of approval.questions) {
      const entry = perApproval[q.id];
      const custom = entry?.custom?.trim();
      if (custom) {
        answers[q.id] = [custom];
      } else if (entry?.selected?.length) {
        answers[q.id] = entry.selected;
      }
    }
    if (Object.keys(answers).length === 0) return;
    setBusyApprovalId(approval.id);
    setComposerError(null);
    try {
      await onAnswerApproval(approval.id, answers);
      setQuestionDrafts((prev) => {
        const next = { ...prev };
        delete next[approval.id];
        return next;
      });
      onReplyFocusChange?.(false);
    } catch (error) {
      setComposerError(formatErrorMessage(error, t("发送回复失败")));
    } finally {
      setBusyApprovalId(null);
    }
  };

  const visibleTasks = useMemo(
    () => tasks.slice(0, maxVisible),
    [tasks, maxVisible],
  );
  // 默认高亮最新置顶任务（无论进行中还是刚刚完成，均展示 QuotaView 同款边框特效）
  const activeSelectedId = useMemo(() => {
    if (selectedId && visibleTasks.some((t) => t.id === selectedId)) {
      return selectedId;
    }
    return visibleTasks[0]?.id ?? null;
  }, [selectedId, visibleTasks]);

  useLayoutEffect(() => {
    if (!collectingIds || collectingIds.size === 0) {
      setCollectVectors((prev) => (Object.keys(prev).length ? {} : prev));
      return;
    }
    const target = recycleTargetRef?.current;
    if (!target) return;
    const targetRect = target.getBoundingClientRect();
    if (targetRect.width === 0 && targetRect.height === 0) return;
    const targetCx = targetRect.left + targetRect.width / 2;
    const targetCy = targetRect.top + targetRect.height / 2;
    const next: Record<string, { dx: number; dy: number }> = {};
    for (const id of collectingIds) {
      const el = cardRefs.current.get(id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      next[id] = {
        dx: Math.round(targetCx - (rect.left + rect.width / 2)),
        dy: Math.round(targetCy - (rect.top + rect.height / 2)),
      };
    }
    setCollectVectors(next);
  }, [collectingIds, collectingActive, visibleTasks, recycleTargetRef]);

  if (!visibleTasks.length) {
    return (
      <div className="island-task-empty" role="status">
        <span>{emptyText}</span>
      </div>
    );
  }

  let collectingIndex = 0;

  return (
    <div
      className={`island-task-list ${composerTask ? "has-composer" : ""}`}
      role="list"
      aria-label={t("任务消息列表")}
    >
      {visibleTasks.map((task) => {
        const isCollecting = Boolean(collectingIds?.has(task.id));
        const collectDelayMs = isCollecting ? collectingIndex++ * 55 : 0;
        const vector = isCollecting ? collectVectors[task.id] : undefined;
        const isActive =
          task.visualState === "thinking" ||
          task.visualState === "working" ||
          task.visualState === "awaitingConfirmation";
        const isRunningOrErr = isActive || task.visualState === "error";
        const isSelected = !isCollecting && task.id === activeSelectedId;
        const showProgressEffect = isSelected && isActive;
        const hasApproval = Boolean(task.approval);
        const isSimpleApproval =
          hasApproval && (!task.approval?.questions || task.approval.questions.length === 0);
        const hasQuestionApproval = Boolean(
          hasApproval && task.approval?.questions && task.approval.questions.length > 0,
        );
        const isBusy = Boolean(task.approval && busyApprovalId === task.approval.id);
        const isHovered = hoveredId === task.id;
        const canQuickReply = Boolean(
          !hasApproval &&
            (task.visualState === "completed" || task.visualState === "error") &&
            (task.isNativeExternal ? Boolean(onReplyNative) : Boolean(onReplySession)),
        );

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

        const cardStyle = isCollecting
          ? ({
              "--collect-dx": `${vector?.dx ?? 220}px`,
              "--collect-dy": `${vector?.dy ?? 56}px`,
              "--collect-delay": `${collectDelayMs}ms`,
            } as CSSProperties)
          : undefined;

        return (
          <div
            key={task.id}
            ref={(el) => {
              if (el) cardRefs.current.set(task.id, el);
              else cardRefs.current.delete(task.id);
            }}
            role="listitem"
            style={cardStyle}
            className={`island-task-card is-${task.visualState} ${
              isSelected ? "is-selected" : ""
            } ${hasApproval ? "has-approval" : ""} ${
              isHovered ? "is-hovered" : ""
            } ${isCollecting ? "is-collecting" : ""} ${
              isCollecting && collectingActive ? "is-collecting-run" : ""
            }`}
            onMouseEnter={() => setHoveredId(task.id)}
            onMouseLeave={() => setHoveredId((prev) => (prev === task.id ? null : prev))}
            onClick={() => {
              setSelectedId(task.id);
              if (hasQuestionApproval && onAnswerApproval) return;
              onOpenSession(task.isNativeExternal ? "" : task.session.id);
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
                    size={18}
                    playback={visible}
                    reduceMotion={reduceMotion}
                  />
                </div>
              )}

              <div className="island-task-main">
                <div className="island-task-top">
                  <div
                    className="island-task-title-wrap"
                    title={
                      task.workspaceName &&
                      task.workspaceName !== task.session.title
                        ? `${task.workspaceName} / ${task.session.title}`
                        : task.session.title
                    }
                  >
                    {task.visualState === "completed" && <CompletedOrbBadge size={14} />}
                    {task.workspaceName &&
                      task.workspaceName !== task.session.title && (
                        <>
                          <span className="island-task-workspace">
                            {task.workspaceName}
                          </span>
                          <span className="island-task-slash" aria-hidden="true">
                            /
                          </span>
                        </>
                      )}
                    <span className="island-task-title">
                      {task.session.title}
                    </span>
                  </div>

                  <div className="island-task-meta">
                    <span className="island-task-agent-icon">
                      {renderMark(task.session.agent, task.agentInfo)}
                    </span>
                    <span className="island-task-model" title={task.modelLabel}>
                      {task.modelLabel}
                    </span>
                    <span className="island-task-sep" aria-hidden="true" />
                    <span className="island-task-duration">{task.durationLabel}</span>
                  </div>
                </div>

                <div className="island-task-bottom">
                  <div className="island-task-status-line">
                    <span className={`island-task-status is-${task.visualState}`}>
                      {task.statusLabel}
                    </span>
                    {task.visualState === "completed" && task.lastReply ? (
                      <>
                        <span className="island-task-dot" aria-hidden="true">
                          ·
                        </span>
                        <ReplyMarquee
                          text={task.lastReply}
                          reduceMotion={reduceMotion}
                        />
                      </>
                    ) : task.detailText ? (
                      <>
                        <span className="island-task-dot" aria-hidden="true">
                          ·
                        </span>
                        <span className="island-task-detail" title={task.detailText}>
                          {task.detailText}
                        </span>
                      </>
                    ) : null}
                  </div>

                  {!hasApproval && (
                    <span className="island-task-tokens">{task.tokenLabel}</span>
                  )}
                </div>
              </div>

              {/* 右侧独立操作列：发消息按钮 + 隐藏按钮，与左侧两行信息完全分离 */}
              {!hasApproval && (
                <div
                  className="island-task-side"
                  onClick={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                >
                  {canQuickReply && (
                    <button
                      type="button"
                      className="island-task-msg-btn"
                      title={t("发消息")}
                      aria-label={t("发消息")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(task.id);
                        setComposerError(null);
                        if (onOpenComposer) {
                          void onOpenComposer(task).then((openedExternally) => {
                            if (!openedExternally) {
                              setComposerTask(task);
                            }
                          });
                        } else {
                          setComposerTask(task);
                        }
                      }}
                    >
                      <MessageBubbleIcon size={12} />
                    </button>
                  )}
                  {!isActive && (
                    <button
                      type="button"
                      className="island-task-clear-btn"
                      title={t("隐藏此任务")}
                      aria-label={t("隐藏此任务")}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDismissTask(task.id);
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              )}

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
                        {isBusy ? t("处理中") : t("批准")}
                      </button>
                      <button
                        type="button"
                        className="island-decline-btn"
                        disabled={isBusy}
                        title={t("拒绝此请求")}
                        aria-label={t("拒绝此请求")}
                        onClick={(e) => void handleDecision(e, "decline")}
                      >
                        {t("拒绝")}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="island-approve-btn"
                      onClick={() => {
                        setSelectedId(task.id);
                        if (!onAnswerApproval && !task.isNativeExternal) {
                          onOpenSession(task.session.id);
                        }
                      }}
                    >
                      {onAnswerApproval ? t("回答") : t("去回答")}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Agent 提问审批：对照 agent-hud-open 直接在灵动岛内选择或输入回答 */}
            {hasQuestionApproval && task.approval && onAnswerApproval && isSelected && (
              <div
                className="island-question-wrap"
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                {task.approval.questions!.map((q) => {
                  const cur = questionDrafts[task.approval!.id]?.[q.id] ?? {
                    selected: [],
                    custom: "",
                  };
                  return (
                    <div key={q.id} className="island-question-block">
                      <div className="island-question-prompt">{q.prompt}</div>
                      {q.options && q.options.length > 0 && (
                        <div className="island-question-options">
                          {q.options.map((opt) => {
                            const active = cur.selected.includes(opt) && !cur.custom.trim();
                            return (
                              <button
                                key={opt}
                                type="button"
                                disabled={isBusy}
                                className={`island-question-opt ${active ? "is-active" : ""}`}
                                onClick={() => {
                                  setQuestionDrafts((prev) => ({
                                    ...prev,
                                    [task.approval!.id]: {
                                      ...(prev[task.approval!.id] ?? {}),
                                      [q.id]: { selected: [opt], custom: "" },
                                    },
                                  }));
                                }}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <input
                        type="text"
                        className="island-reply-input"
                        disabled={isBusy}
                        value={cur.custom}
                        placeholder={
                          q.options && q.options.length > 0
                            ? t("或输入自定义回答，Enter 发送…")
                            : t("直接输入回答，Enter 发送…")
                        }
                        aria-label={q.prompt}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuestionDrafts((prev) => ({
                            ...prev,
                            [task.approval!.id]: {
                              ...(prev[task.approval!.id] ?? {}),
                              [q.id]: { selected: [], custom: val },
                            },
                          }));
                        }}
                        onKeyDown={(e) => {
                          if (
                            e.key === "Enter" &&
                            !e.shiftKey &&
                            !e.nativeEvent.isComposing
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            void handleQuestionSubmit(task);
                          }
                        }}
                      />
                    </div>
                  );
                })}
                <div className="island-question-actions">
                  <button
                    type="button"
                    className="island-decline-btn"
                    disabled={isBusy}
                    onClick={(e) => void handleDecision(e, "decline")}
                  >
                    {t("取消")}
                  </button>
                  <button
                    type="button"
                    className="island-reply-send"
                    disabled={isBusy}
                    onClick={() => void handleQuestionSubmit(task)}
                  >
                    {isBusy ? t("发送中…") : t("发送回答")}
                  </button>
                </div>
                {composerError && (
                  <div className="island-reply-error" role="alert">
                    {composerError}
                  </div>
                )}
              </div>
            )}

            {/* 对齐 QuotaView 图 1：子 Agent 归并汇总条，不再拆分成多张独立卡片 */}
            {task.subagents && task.subagents.length > 0 && (
              <div className="island-task-subagents">
                <span className="island-task-subagents-head">
                  <span className="island-task-subagents-icon">
                    {renderMark(task.session.agent, task.agentInfo)}
                  </span>
                  <span>
                    {agentOf(task.session.agent).name} {t("子 Agent (")}
                    <b>{task.subagents.length}</b>)
                  </span>
                </span>
                <span className="island-task-subagents-list">
                  {task.subagents.slice(0, 3).map((sub) => {
                    const st =
                      sub.status === "working"
                        ? t("工作中")
                        : sub.status === "thinking"
                          ? t("思考中")
                          : sub.status === "failed"
                            ? t("失败")
                            : t("已完成");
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

      {/* 独立悬浮的精致消息回复小弹窗（Portal 渲染于顶层，告别嵌套黑框，发送后自动消失） */}
      {composerTask &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="island-composer-overlay"
            onClick={(e) => {
              e.stopPropagation();
              if (!composerSending) closeComposer();
            }}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div
              className="island-composer-popover island-reply-wrap"
              role="dialog"
              aria-label={t("在灵动岛回复消息")}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="island-composer-head">
                <span className="island-composer-agent">
                  {renderMark(composerTask.session.agent, composerTask.agentInfo)}
                </span>
                <span className="island-composer-title" title={composerTask.session.title}>
                  {composerTask.session.title}
                </span>
                <button
                  type="button"
                  className="island-composer-close"
                  disabled={composerSending}
                  title={t("关闭")}
                  aria-label={t("关闭")}
                  onClick={() => closeComposer()}
                >
                  ×
                </button>
              </div>

              <div className="island-composer-body">
                <textarea
                  ref={composerInputRef}
                  className="island-composer-textarea"
                  rows={2}
                  value={composerText}
                  disabled={composerSending}
                  placeholder={t("输入回复内容，支持粘贴图片，Enter 发送…")}
                  aria-label={t("在灵动岛回复消息")}
                  onChange={(e) => {
                    setComposerText(e.target.value);
                    if (composerError) setComposerError(null);
                  }}
                  onPaste={(e) => {
                    const files = e.clipboardData?.files;
                    if (files && files.length > 0) {
                      e.preventDefault();
                      void handlePasteFiles(files);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      if (!composerSending) closeComposer();
                      return;
                    }
                    if (
                      e.key === "Enter" &&
                      !e.shiftKey &&
                      !e.nativeEvent.isComposing
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      void handleComposerSubmit();
                    }
                  }}
                />

                {composerAttachments.length > 0 && (
                  <div className="island-composer-attachments">
                    {composerAttachments.map((item) => (
                      <span key={item.path} className="island-composer-chip">
                        {item.isImage && item.previewDataUrl && (
                          <img
                            src={item.previewDataUrl}
                            alt={item.name}
                            className="island-composer-thumb"
                          />
                        )}
                        <span className="island-composer-chip-name" title={item.name}>
                          {item.name}
                        </span>
                        <button
                          type="button"
                          className="island-composer-chip-del"
                          disabled={composerSending}
                          aria-label={t("移除附件")}
                          onClick={() =>
                            setComposerAttachments((prev) =>
                              prev.filter((x) => x.path !== item.path),
                            )
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {composerError && (
                  <div className="island-reply-error" role="alert">
                    {composerError}
                  </div>
                )}
              </div>

              <div className="island-composer-foot">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: "none" }}
                  onChange={(e) => {
                    if (e.target.files?.length) {
                      void handlePasteFiles(e.target.files);
                      e.target.value = "";
                    }
                  }}
                />
                <button
                  type="button"
                  className="island-composer-attach-btn"
                  disabled={composerSending}
                  title={t("上传图片或文件")}
                  onClick={() => void handlePickFiles()}
                >
                  <PaperclipIcon size={12} />
                  <span>{t("图片/文件")}</span>
                </button>

                <button
                  type="button"
                  className="island-composer-send-btn"
                  disabled={
                    composerSending ||
                    (!composerText.trim() && composerAttachments.length === 0)
                  }
                  onClick={() => void handleComposerSubmit()}
                >
                  {composerSending ? t("发送中…") : t("发送")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
