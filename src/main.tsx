import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import {
  DesktopMentionMenu,
  DesktopSlashMenu,
  detectMentionAtCursor,
  detectSlashAtCursor,
  type CursorTokenMatch,
  type DesktopMentionCandidate,
  type DesktopSlashEntry,
} from "./components/ComposerPopovers";
import { t, useLocale } from "./i18n";
import { QRCodeSVG } from "qrcode.react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  agentOf,
  agentId as agentIdSchema,
  attachmentMentionNames,
  formatPromptWithAttachments,
  formatCompactTokensZh,
  formatElapsedZh,
  latestRoundForStep,
  parsePromptAttachments,
  reasoningEffort,
  estimateCompactSavedTokens,
  splitMessagesByLatestCompact,
  agentsFor,
  isCustomAgent,
  stepStateInRun,
  workflowProgressStats,
  workflowStepPrefix,
  type AgentId,
  type AgentInfo,
  type Approval,
  type ChatAttachment,
  type Command,
  type ComposerCatalogResult,
  type ComposerMentionFileEntry,
  type ComposerMentionSearchResult,
  type Group,
  type GroupMessage,
  type Message,
  type NativeSession,
  type OtpChannel,
  type PermissionMode,
  type QuotaWindow,
  type UsageRange,
  type ReasoningEffort,
  type Session,
  type SshConnectInput,
  type SshHostEntry,
  type SshWorkspaceTarget,
  type LocalGameProject,
  type ManagedGamesState,
  type State,
  type TokenCounts,
  type WorkflowDefinition,
  type WorkflowPlanResult,
  type WorkflowRun,
  type WorkflowStepPick,
  type Workspace,
} from "@codexhud/contracts";
import "./style.css";
import {
  HumanStepIcon,
  WorkflowCanvasView,
  WorkflowComposerCap,
  WorkflowEditorModal,
  WorkflowInspectorPanel,
  WorkflowLaunchPanel,
  WorkflowProgressRing,
  type WorkflowInspectorTab,
  type WorkflowLaunchSelection,
} from "./components/WorkflowPanels";
import { GitPanel } from "./git-panel";
import { ChatChangesBar } from "./components/ChatChangesBar";
import { ChatTaskPopover } from "./components/ChatTaskPopover";
import { ChatTokenPopover } from "./components/ChatTokenPopover";
import { ProjectFilesPanel } from "./components/ProjectFilesPanel";
import {
  AttachmentPreviewPanel,
  type PreviewAttachmentInput,
} from "./components/AttachmentPreviewPanel";
import {
  recentAgentTokens,
  sumTokens,
  TokenActivityCard,
  useTokenHistory,
} from "./token-activity";
import {
  ModelSelect,
  WorkspaceChip,
  resolveModelSelection,
  type RememberedModel,
} from "./components/ComposerControls";
import { IslandAgentMetrics, IslandTokenOverview, islandStripQuota, shortTokens } from "./components/IslandUsage";
import { ActivityOrb, type ActivityVisualState } from "./components/IslandEffects";
import { IslandTaskList, buildIslandTasks, type IslandTaskItem } from "./components/IslandTaskBoard";
import { IslandQuickComposer, type ComposerTaskPayload } from "./components/IslandQuickComposer";
import { useIslandTextFocus } from "./hooks/useIslandTextFocus";
import { AgentModels, AddAgent } from "./components/AgentCatalogSettings";
import { ComposerUsageDock } from "./components/ComposerUsageDock";
import { SshWorkspaceDialog } from "./components/SshWorkspaceDialog";
import { ToolActivityGroup } from "./components/ToolActivityGroup";
import { useTimelineFollow } from "./components/useTimelineFollow";
import { TurnNavigator } from "./components/TurnNavigator";
import { ChatClipboardDock } from "./components/ChatClipboardDock";
import { WorkbenchPanelHandle, useWorkbenchPanelWidth } from "./components/WorkbenchPanelHandle";
import {
  SidebarContextMenu,
  SidebarRenameDialog,
  sidebarDeleteLabels,
  type SidebarAction,
  type SidebarEntry,
  type SidebarMenuPosition,
} from "./components/SidebarActions";
import {
  CommandPalette,
  type PaletteAction,
} from "./components/CommandPalette";
import {
  SETTINGS_SECTIONS,
  SettingsCenter,
  type SettingsSectionId,
} from "./components/SettingsCenter";
import { GameStudioPanel } from "./components/GameStudioPanel";
import { GameSimulatorPanel } from "./components/GameSimulatorPanel";
import {
  QuotaBar,
  UsageRing,
  islandPath,
  quotaLevel,
} from "./components/UsageRing";
import {
  DEFAULT_PREFERENCES,
  applyPreferencesToDocument,
  estimateCostUsd,
  estimateSessionContext,
  estimateTextTokens,
  formatShortcut,
  isMac,
  loadPreferences,
  matchesShortcut,
  nextQuickTheme,
  resolveTheme,
  savePreferences,
  type AppPreferences,
  type ResolvedTheme,
  type ShortcutCommandId,
} from "./preferences";
import {
  ArchiveIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BarChartIcon,
  BrandLogo,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CommandIcon,
  EditIcon,
  ExternalWindowIcon,
  FileIcon,
  FolderIcon,
  GamepadIcon,
  GitBranchIcon,
  GlassIcon,
  HistoryIcon,
  ImageIcon,
  MoonIcon,
  MoreIcon,
  PaperclipIcon,
  PinIcon,
  TrashIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SidebarToggleIcon,
  StopIcon,
  SunIcon,
  SwapIcon,
  TerminalIcon,
  UsersIcon,
} from "./icons";

import MessageCard from "./components/MessageCard";
const ProjectTerminal = lazy(() => import("./components/ProjectTerminal"));

const zero: State = {
  workspaces: [],
  sessions: [],
  groups: [],
  agents: [],
  approvals: [],
};

const agentLogos: Partial<Record<AgentId, string>> = {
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

const templateAgentLogos = new Set<AgentId>([
  "devin",
  "hermes",
  "qoder",
  "kimi",
  "cursor",
  "copilot",
  "goose",
  "harness2",
]);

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

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function local<T>(command: Command) {
  return invoke<T>("local", { command });
}

const loadChatText = (id: string) => local<{ text: string }>({ method: "chat.message", id });
const listSshHosts = () => local<SshHostEntry[]>({ method: "ssh.hosts" });

const AGENT_SNAPSHOT_CACHE_KEY = "codexhud.island.agentSnapshots.v1";

function loadCachedAgents(): AgentInfo[] {
  try {
    const raw = localStorage.getItem(AGENT_SNAPSHOT_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is AgentInfo =>
        Boolean(item && typeof item === "object" && typeof item.id === "string"),
    );
  } catch {
    return [];
  }
}

function useLocal(session?: string) {
  const [state, setState] = useState<State>(() => {
    const cachedAgents = loadCachedAgents();
    return cachedAgents.length ? { ...zero, agents: cachedAgents } : zero;
  });
  const [error, setError] = useState("");
  const lastSavedAgentsRef = useRef("");
  const pollNowRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      clearTimeout(timer);
      let fastPoll = false;
      try {
        const snapshot = await local<State>({ method: "state", session });
        if (alive) {
          setState(snapshot);
          setError("");
          fastPoll = Boolean(
            session &&
              snapshot.sessions.some(
                (s) => s.id === session && s.status === "running",
              ),
          );
          if (
            snapshot.agents.some(
              (a) => a.installed || a.quota || a.credits || a.sessionCredits,
            )
          ) {
            const serialized = JSON.stringify(
              snapshot.agents.map(
                ({ detecting: _d, loginPending: _l, ...clean }) => clean,
              ),
            );
            if (serialized !== lastSavedAgentsRef.current) {
              lastSavedAgentsRef.current = serialized;
              try {
                localStorage.setItem(AGENT_SNAPSHOT_CACHE_KEY, serialized);
              } catch {
                /* 忽略存储空间限制 */
              }
            }
          }
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      }
      if (alive) timer = setTimeout(poll, fastPoll ? 120 : 400);
    }
    pollNowRef.current = () => {
      if (alive) void poll();
    };
    void poll();
    return () => {
      alive = false;
      pollNowRef.current = null;
      clearTimeout(timer);
    };
  }, [session]);
  const refresh = useCallback(() => {
    pollNowRef.current?.();
  }, []);
  return { state, error, refresh };
}

function Mark({
  id,
  info,
  ring = false,
  quota = info?.quota,
}: {
  id: AgentId;
  info?: AgentInfo;
  ring?: boolean;
  quota?: QuotaWindow | null;
}) {
  useLocale();
  const agent = agentOf(id);
  const percent = remainingQuota(quota ?? undefined);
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
        ? t(" · 额度未知")
        : t(" · {p0} · 剩余 {p1}%", { p0: quota?.label ?? t("额度"), p1: percent })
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
        {agentLogos[id] ? (
          <img
            src={`/agent-logos/${agentLogos[id]}`}
            alt=""
            className={
              templateAgentLogos.has(id) ? "mark-template" : undefined
            }
          />
        ) : (
          agent.badge
        )}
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
  useLocale();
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
            {request.questions ? t("等待回答") : t("等待授权")}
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
                placeholder={t("输入答案")}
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
          {t("拒绝")}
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
              {t("在工作台回答")}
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
              {t("提交答案")}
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
            {t("允许一次")}
          </button>
        )}
      </div>
    </div>
  );
}

function AgentUsage({
  info,
  compact = false,
  recent,
}: {
  info: AgentInfo;
  compact?: boolean;
  recent?: TokenCounts;
}) {
  useLocale();
  const tokens = recent ?? info.observedTokens;
  const windows = info.quotaWindows ?? (info.quota ? [info.quota] : []);
  return (
    <div className="agent-usage">
      {tokens ? (
        <dl
          className="usage-metrics"
          aria-label={recent ? t("近 24 小时用量") : t("工作台累计用量")}
        >
          <div>
            <dt>{t("输入")}</dt>
            <dd title={count.format(tokens.input)}>
              {compact ? formatCompact(tokens.input) : count.format(tokens.input)}
            </dd>
          </div>
          <div>
            <dt>{t("输出")}</dt>
            <dd title={count.format(tokens.output)}>
              {compact
                ? formatCompact(tokens.output)
                : count.format(tokens.output)}
            </dd>
          </div>
          <div>
            <dt>{t("缓存")}</dt>
            <dd title={count.format(tokens.cached)}>
              {compact
                ? formatCompact(tokens.cached)
                : count.format(tokens.cached)}
            </dd>
          </div>
        </dl>
      ) : (
        <p className="muted">{t("暂无本机工作台 Token 记录")}</p>
      )}
      {windows.length ? (
        windows.map((quota, index) => {
          const remaining = remainingQuota(quota);
          const level = quotaLevel(remaining);
          return (
            <div className="usage-quota" key={`${quota.label}-${index}`}>
              <div className="usage-quota-row">
                <span>{quota.label} {t("额度")}</span>
                <strong className={`level-${level}`}>
                  {remaining === undefined ? t("暂无数据") : t("剩余 {p0}%", { p0: remaining })}
                </strong>
              </div>
              {remaining !== undefined && (
                <QuotaBar
                  remaining={remaining}
                  ariaLabel={t("{p0} 额度剩余", { p0: quota.label })}
                />
              )}
              {quota.resetAt && (
                <small>
                  {t("重置于")} {new Date(quota.resetAt).toLocaleString()}
                </small>
              )}
            </div>
          );
        })
      ) : (
        <small>{t("暂无订阅额度数据")}</small>
      )}
    </div>
  );
}

/* ==========================================================================
   屏幕顶部灵动岛（参考 agent-hud-open：原生鼠标自动收放 + 高度精准自适应）
   ========================================================================== */

const islandAgentPriority: Partial<Record<AgentId, number>> = {
  claude: 0,
  codex: 1,
  antigravity: 2,
  workbuddy: 3,
};

function HandoffBadge({
  preview,
  disabled,
  onClear,
}: {
  preview?: string;
  disabled: boolean;
  onClear: () => Promise<void>;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const tokenCount = preview ? estimateTextTokens(preview) : 0;

  return (
    <div className="handoff-pill-wrap" ref={rootRef}>
      <button
        type="button"
        className={`handoff-pill ${open ? "is-open" : ""}`}
        onClick={() => setOpen((v) => !v)}
        title={
          tokenCount > 0
            ? t("点击查看或取消即将发送的上下文交接检查点（约 {p0} tokens）", {
                p0: tokenCount.toLocaleString(),
              })
            : t("点击查看或取消即将发送的上下文交接检查点")
        }
      >
        <SwapIcon size={11} />
        {t("已备上下文交接")}
        {tokenCount > 0 && (
          <span className="handoff-pill-size">
            {tokenCount >= 1000
              ? `${(tokenCount / 1000).toFixed(1)}k`
              : `${tokenCount}`}
          </span>
        )}
      </button>
      {open && (
        <div className="handoff-popover" role="dialog" aria-label={t("上下文交接预览")}>
          <div className="handoff-popover-head">
            <div>
              <strong>{t("上下文交接检查点")}</strong>
              <small>
                {tokenCount > 0
                  ? t("约 {p0} tokens · 发送下一条消息时自动附带，完成后自动清除", {
                      p0: tokenCount.toLocaleString(),
                    })
                  : t("发送下一条消息时自动附带，完成后自动清除")}
              </small>
            </div>
            <button
              type="button"
              className="ghost handoff-clear-btn"
              disabled={disabled || clearing}
              onClick={async () => {
                setClearing(true);
                try {
                  await onClear();
                  setOpen(false);
                } finally {
                  setClearing(false);
                }
              }}
            >
              {t("清空交接")}
            </button>
          </div>
          <pre className="handoff-popover-body">
            {preview || t("当前会话已准备结构化上下文检查点。")}
          </pre>
        </div>
      )}
    </div>
  );
}

function Island() {
  useLocale();
  const { state } = useLocal();
  const [islandPrefs, setIslandPrefs] = useState<AppPreferences>(() => {
    const initial = loadPreferences();
    applyPreferencesToDocument(initial);
    return initial;
  });
  const [islandTheme, setIslandTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(islandPrefs.theme),
  );
  const isGlass = islandTheme === "glass";
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [autoPopped, setAutoPopped] = useState(false);
  const [islandView, setIslandView] = useState<"tasks" | "usage">("tasks");
  const [showRecycled, setShowRecycled] = useState(false);
  const [collectingTasks, setCollectingTasks] = useState<IslandTaskItem[]>([]);
  const [collectingActive, setCollectingActive] = useState(false);
  const [recycleBouncing, setRecycleBouncing] = useState(false);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [dismissedAt, setDismissedAt] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem("codexhud.island.dismissedTasks.v1");
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, number>;
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const cleaned: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "number" && v > cutoff) cleaned[k] = v;
      }
      return cleaned;
    } catch {
      return {};
    }
  });
  const persistDismissed = useCallback(
    (updater: (prev: Record<string, number>) => Record<string, number>) => {
      setDismissedAt((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(
            "codexhud.island.dismissedTasks.v1",
            JSON.stringify(next),
          );
        } catch {
          // ignore storage quota errors
        }
        return next;
      });
    },
    [],
  );
  const recycledAtRef = useRef<Record<string, number>>(
    (() => {
      try {
        const raw = localStorage.getItem("codexhud.island.recycledTasks.v1");
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, number>;
        const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
        const cleaned: Record<string, number> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === "number" && v > cutoff) cleaned[k] = v;
        }
        return cleaned;
      } catch {
        return {};
      }
    })(),
  );
  const markTasksRecycled = useCallback((items: IslandTaskItem[]) => {
    if (items.length === 0) return;
    const cutoff = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const next: Record<string, number> = {};
    for (const [k, v] of Object.entries(recycledAtRef.current)) {
      if (v > cutoff) next[k] = v;
    }
    const ts = Date.now();
    for (const item of items) {
      next[item.id] = Math.max(ts, item.session.updatedAt);
    }
    recycledAtRef.current = next;
    try {
      localStorage.setItem(
        "codexhud.island.recycledTasks.v1",
        JSON.stringify(next),
      );
    } catch {
      // ignore storage quota errors
    }
  }, []);
  const [range, setRange] = useState<UsageRange>("24h");
  const history = useTokenHistory(true, range);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), expanded ? 1_000 : 5_000);
    return () => clearInterval(timer);
  }, [expanded]);

  // 同步主窗口偏好变更（包括深色 / 浅色 / 液态玻璃主题、动效风格与自动弹出设置）
  useEffect(() => {
    const syncFromStorage = () => {
      const next = loadPreferences();
      applyPreferencesToDocument(next);
      setIslandPrefs(next);
      setIslandTheme(resolveTheme(next.theme));
    };
    syncFromStorage();
    const onStorage = (event: StorageEvent) => {
      if (!event.key || event.key === "codexhud.preferences.v1") {
        syncFromStorage();
      }
    };
    window.addEventListener("storage", onStorage);
    const mq = window.matchMedia?.("(prefers-color-scheme: light)");
    const onMedia = () => syncFromStorage();
    mq?.addEventListener("change", onMedia);
    const unlistenAppearance = listen<{
      theme: ResolvedTheme;
      accent?: string;
      contrast?: number;
      reduceMotion?: boolean;
    }>("appearance-changed", (event) => {
      const latest = loadPreferences();
      applyPreferencesToDocument(latest);
      const root = document.documentElement;
      root.dataset.theme = event.payload.theme;
      if (event.payload.accent) root.dataset.accent = event.payload.accent;
      if (event.payload.contrast !== undefined) {
        root.dataset.contrast = String(event.payload.contrast);
      }
      if (event.payload.reduceMotion !== undefined) {
        root.dataset.reduceMotion = event.payload.reduceMotion ? "true" : "false";
      }
      setIslandPrefs(latest);
      setIslandTheme(event.payload.theme);
    });
    return () => {
      window.removeEventListener("storage", onStorage);
      mq?.removeEventListener("change", onMedia);
      void unlistenAppearance.then((off) => off());
    };
  }, []);

  const resets = state.quotaResets ?? [];
  const latestReset =
    islandPrefs.inAppNotifications &&
    resets.find((r) => now - r.at < 90_000);

  const [onlyEnabled, setOnlyEnabled] = useState(true);
  const [agentPage, setAgentPage] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [topInset, setTopInset] = useState(0);
  const [edge, setEdge] = useState<"top" | "bottom" | "left" | "right">("top");
  const [dragging, setDragging] = useState(false);
  const [panelHeight, setPanelHeight] = useState(224);
  const [boxSize, setBoxSize] = useState({ width: 264, height: 34 });

  const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const taskPopupTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const dragHoldTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const collectStartTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const collectEndTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const bounceStartTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const bounceEndTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const recycleBtnRef = useRef<HTMLButtonElement>(null);
  const prevPopupActiveRef = useRef(false);
  const draggingRef = useRef(false);
  const hoveringRef = useRef(false);
  const orbHoverRef = useRef(false);
  const [orbHovered, setOrbHovered] = useState(false);
  const replyFocusedRef = useRef(false);
  const pinnedRef = useRef(false);
  const { textFocused, releaseFocus } = useIslandTextFocus(expanded);
  const autoPoppedRef = useRef(false);
  const suppressUntil = useRef(0);
  const nativeHoverSeen = useRef(false);
  const seenApprovalsRef = useRef<Set<string>>(new Set());
  const seenTasksRef = useRef<Map<string, string> | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scrollInnerRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLElement>(null);

  pinnedRef.current = pinned;
  autoPoppedRef.current = autoPopped;

  const cards = useMemo(
    () =>
      agentsFor(state.agents).map((agent) => {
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

  const eligibleCards = cards
    .filter(
      ({ info, running, waiting }) =>
        running ||
        waiting ||
        (info?.enabled &&
          (info.installed || info.credits || info.quota || info.sessionCredits)),
    )
    .sort((a, b) => {
      const recentA = recentAgentTokens(history, a.agent.id);
      const recentB = recentAgentTokens(history, b.agent.id);
      const recentTotalA = recentA ? recentA.input + recentA.output : 0;
      const recentTotalB = recentB ? recentB.input + recentB.output : 0;
      if (recentTotalB !== recentTotalA) return recentTotalB - recentTotalA;

      const obsTotalA = a.info?.observedTokens
        ? a.info.observedTokens.input + a.info.observedTokens.output
        : 0;
      const obsTotalB = b.info?.observedTokens
        ? b.info.observedTokens.input + b.info.observedTokens.output
        : 0;
      if (obsTotalB !== obsTotalA) return obsTotalB - obsTotalA;

      const usedA = islandStripQuota(a.info)?.usedPercent ?? 0;
      const usedB = islandStripQuota(b.info)?.usedPercent ?? 0;
      if (usedB !== usedA) return usedB - usedA;

      return (
        Number(!!(b.waiting || b.running || b.info?.quota || b.info?.credits)) -
        Number(!!(a.waiting || a.running || a.info?.quota || a.info?.credits))
      );
    });
  const compactCards = eligibleCards
    .slice(0, 5)
    .map(({ agent, info, running, waiting }) => ({
      agent,
      info,
      running,
      waiting,
      quota: islandStripQuota(info),
      balance: agent.id === "codex" ? undefined : info?.credits?.balance,
    }));
  const moreAgents = eligibleCards.length - compactCards.length;

  const isAutoApprove = state.permissionMode === "full-access";
  const effectiveApprovals = useMemo(
    () =>
      isAutoApprove
        ? state.approvals.filter((a) => Boolean(a.questions && a.questions.length > 0))
        : state.approvals,
    [state.approvals, isAutoApprove],
  );

  const allTasks = useMemo(
    () =>
      buildIslandTasks({
        sessions: state.sessions,
        nativeTasks: state.nativeTasks,
        approvals: effectiveApprovals,
        workspaces: state.workspaces,
        agents: state.agents,
        now,
        dismissedAt,
      }),
    [state.sessions, state.nativeTasks, effectiveApprovals, state.workspaces, state.agents, now, dismissedAt],
  );

  const attentionCount = useMemo(
    () =>
      allTasks.filter(
        (t) =>
          t.visualState === "awaitingConfirmation" || t.visualState === "error",
      ).length,
    [allTasks],
  );

  const visibleTasks = useMemo(
    () =>
      attentionOnly && attentionCount > 0
        ? allTasks.filter(
            (t) =>
              t.visualState === "awaitingConfirmation" ||
              t.visualState === "error",
          )
        : allTasks,
    [allTasks, attentionOnly, attentionCount],
  );

  // 灵动岛当前任务列表保留策略：
  // 1. 所有进行中 / 思考中 / 待批准的活跃任务始终显示（支持同时启动多个任务并行展示）
  // 2. 新近任务（2 分钟内更新/完成）先常驻显示 2 分钟，超过 2 分钟后自动收入「回收消息」（3 天内保留）
  // 3. 最新置顶的第 1 条任务始终保留在当前列表，确保回收后最终仍显示 1 个最新任务
  const RECENT_TASK_DISPLAY_MS = 2 * 60 * 1000;
  const { currentTasks, recycledTasks } = useMemo(() => {
    const current: IslandTaskItem[] = [];
    const recycled: IslandTaskItem[] = [];
    for (let i = 0; i < visibleTasks.length; i++) {
      const item = visibleTasks[i];
      const isActive =
        item.visualState === "awaitingConfirmation" ||
        item.visualState === "working" ||
        item.visualState === "thinking";
      const isWithinRecentWindow =
        now - item.session.updatedAt < RECENT_TASK_DISPLAY_MS;
      if (i === 0 || isActive || isWithinRecentWindow) {
        current.push(item);
      } else {
        recycled.push(item);
      }
    }
    return { currentTasks: current, recycledTasks: recycled };
  }, [visibleTasks, now]);
  const recycledSignature = useMemo(
    () => recycledTasks.map((t) => `${t.id}:${t.session.updatedAt}`).join(","),
    [recycledTasks],
  );
  const collectingIds = useMemo(
    () => new Set(collectingTasks.map((t) => t.id)),
    [collectingTasks],
  );
  const displayedTasks = useMemo(() => {
    if (showRecycled) return recycledTasks;
    const list: IslandTaskItem[] = [...currentTasks];
    const existingIds = new Set(currentTasks.map((t) => t.id));
    for (const item of collectingTasks) {
      if (!existingIds.has(item.id)) {
        list.push(item);
      }
    }
    return list;
  }, [showRecycled, recycledTasks, currentTasks, collectingTasks]);

  const clearCollectAnimation = useCallback(() => {
    clearTimeout(collectStartTimer.current);
    clearTimeout(collectEndTimer.current);
    clearTimeout(bounceStartTimer.current);
    clearTimeout(bounceEndTimer.current);
    setCollectingActive(false);
    setCollectingTasks([]);
    setRecycleBouncing(false);
  }, []);

  const triggerRecycleAnimation = useCallback(
    (itemsToCollect: IslandTaskItem[]) => {
      clearTimeout(collectStartTimer.current);
      clearTimeout(collectEndTimer.current);
      clearTimeout(bounceStartTimer.current);
      clearTimeout(bounceEndTimer.current);
      if (itemsToCollect.length === 0) return;

      if (islandPrefs.reduceMotion) {
        setCollectingActive(false);
        setCollectingTasks([]);
        return;
      }

      const batch = itemsToCollect.slice(0, 3);
      setCollectingActive(false);
      setCollectingTasks(batch);
      setRecycleBouncing(false);

      // 短暂展示非第 1 条消息后，平滑缩放飞入右下角「回收消息」图标
      collectStartTimer.current = setTimeout(() => {
        setCollectingActive(true);
      }, 90);

      // 消息飞抵图标瞬间触发回收图标弹跳动画
      bounceStartTimer.current = setTimeout(() => {
        setRecycleBouncing(true);
      }, 360);

      const totalCollectMs = 660 + Math.max(0, batch.length - 1) * 55;
      collectEndTimer.current = setTimeout(() => {
        setCollectingActive(false);
        setCollectingTasks([]);
      }, totalCollectMs);

      bounceEndTimer.current = setTimeout(() => {
        setRecycleBouncing(false);
      }, 960);
    },
    [islandPrefs.reduceMotion],
  );

  // 仅对「尚未标记已回收」的非第 1 条消息执行一次自动收纳飞入与弹跳动画；
  // 已打上回收标记的消息再次展开时不再展示，也不再重复触发动画。
  useEffect(() => {
    const popupActive = expanded && islandView === "tasks" && !showRecycled;
    const wasActive = prevPopupActiveRef.current;
    prevPopupActiveRef.current = popupActive;

    if (!popupActive) {
      if (wasActive) {
        clearCollectAnimation();
      }
      if (!expanded) {
        setShowRecycled(false);
      }
      return;
    }

    const uncollected = recycledTasks.filter((item) => {
      const markedAt = recycledAtRef.current[item.id];
      return !markedAt || item.session.updatedAt > markedAt;
    });

    if (uncollected.length > 0) {
      markTasksRecycled(uncollected);
      triggerRecycleAnimation(uncollected);
    }
  }, [
    expanded,
    islandView,
    showRecycled,
    recycledSignature,
    recycledTasks,
    clearCollectAnimation,
    markTasksRecycled,
    triggerRecycleAnimation,
  ]);

  const taskStatusSummary = useMemo(() => {
    let awaiting = 0;
    let thinking = 0;
    let working = 0;
    let completed = 0;
    let failed = 0;
    for (const t of allTasks) {
      if (t.visualState === "awaitingConfirmation") awaiting++;
      else if (t.visualState === "thinking") thinking++;
      else if (t.visualState === "working") working++;
      else if (t.visualState === "error") failed++;
      else completed++;
    }
    const parts: string[] = [];
    if (awaiting > 0) parts.push(t("{p0} 待批准", { p0: awaiting }));
    if (thinking > 0) parts.push(t("{p0} 思考中", { p0: thinking }));
    if (working > 0) parts.push(t("{p0} 工作中", { p0: working }));
    if (failed > 0) parts.push(t("{p0} 已中断", { p0: failed }));
    if (completed > 0) parts.push(t("{p0} 已完成", { p0: completed }));
    return parts.join(" · ") || t("空闲");
  }, [allTasks]);

  const leadingOrbState: ActivityVisualState = useMemo(() => {
    if (effectiveApprovals.length > 0) return "awaitingConfirmation";
    const active = allTasks.find(
      (t) =>
        t.visualState === "awaitingConfirmation" ||
        t.visualState === "working" ||
        t.visualState === "thinking",
    );
    if (active) return active.visualState;
    const latest = allTasks[0];
    if (latest) return latest.visualState;
    return "standby";
  }, [effectiveApprovals.length, allTasks]);

  const showCompactOrb =
    leadingOrbState !== "standby" || allTasks.length > 0;

  // 收到新的授权请求时，自动弹出灵动岛消息状态栏让用户在任务卡片右侧直接批准（Full access 自动授权时不弹出）
  useEffect(() => {
    const currentIds = new Set(effectiveApprovals.map((a) => a.id));
    let hasNewApproval = false;
    for (const id of currentIds) {
      if (!seenApprovalsRef.current.has(id)) {
        hasNewApproval = true;
      }
    }
    seenApprovalsRef.current = currentIds;

    if (hasNewApproval && !isAutoApprove && islandPrefs.islandAutoPopup && !draggingRef.current) {
      clearTimeout(closeTimer.current);
      clearTimeout(taskPopupTimer.current);
      setIslandView("tasks");
      setShowRecycled(false);
      setAttentionOnly(false);
      setAutoPopped(true);
      setExpanded(true);
    } else if (currentIds.size === 0 && autoPoppedRef.current) {
      setAutoPopped(false);
    }
  }, [effectiveApprovals, isAutoApprove, islandPrefs.islandAutoPopup]);

  // 有新任务开始或任务状态变化（思考中/工作中/完成/中断）时，自动弹出展示任务消息（对齐 QuotaView）
  useEffect(() => {
    const nextMap = new Map<string, string>(
      allTasks.map((t) => [t.id, t.visualState]),
    );
    if (seenTasksRef.current === null) {
      seenTasksRef.current = nextMap;
      return;
    }
    let hasTaskChange = false;
    for (const [id, st] of nextMap) {
      const prev = seenTasksRef.current.get(id);
      if (prev !== st && (st === "thinking" || st === "working" || st === "completed" || st === "error")) {
        hasTaskChange = true;
        break;
      }
    }
    seenTasksRef.current = nextMap;

    if (hasTaskChange && islandPrefs.islandAutoPopup && !draggingRef.current) {
      clearTimeout(closeTimer.current);
      clearTimeout(taskPopupTimer.current);
      setIslandView("tasks");
      setShowRecycled(false);
      setExpanded(true);
      taskPopupTimer.current = setTimeout(() => {
        if (!hoveringRef.current && !pinnedRef.current && !autoPoppedRef.current) {
          setExpanded(false);
        }
      }, 3600);
    }
  }, [allTasks, islandPrefs.islandAutoPopup]);

  const visibleDashboardCards = useMemo(() => {
    const enabledOnes = cards.filter(
      ({ agent, info }) =>
        (info?.enabled &&
          (info.installed ||
            info.quota ||
            info.credits ||
            info.sessionCredits)) ||
        info?.observedTokens ||
        history?.buckets.some((bucket) => bucket.agent === agent.id),
    );
    const score = (card: (typeof cards)[number]) =>
      (card.waiting ? 8 : 0) +
      (card.running ? 4 : 0) +
      (card.info?.quota || card.info?.credits || card.info?.sessionCredits
        ? 2
        : 0);
    const priority = (card: (typeof cards)[number]) =>
      islandAgentPriority[card.agent.id] ?? 4;
    return [...(onlyEnabled ? enabledOnes : cards)].sort(
      (a, b) => priority(a) - priority(b) || score(b) - score(a),
    );
  }, [cards, onlyEnabled, history]);

  const pageSize = 4;
  const pageCount = Math.max(
    1,
    Math.ceil(visibleDashboardCards.length / pageSize),
  );
  const page = Math.min(agentPage, pageCount - 1);
  const pageCards = visibleDashboardCards.slice(
    page * pageSize,
    (page + 1) * pageSize,
  );
  const changePage = (next: number) => {
    setAgentPage(next);
    if (scrollInnerRef.current?.parentElement)
      scrollInnerRef.current.parentElement.scrollTop = 0;
  };

  const pending = effectiveApprovals[0];
  const hasApprovals = !!pending;
  const agentCount = compactCards.length;
  const totalRunning = cards.reduce((sum, c) => sum + c.running, 0);

  const hasRunningOrb =
    leadingOrbState === "thinking" ||
    leadingOrbState === "working" ||
    leadingOrbState === "awaitingConfirmation";

  const openQuickComposer = useCallback(async (task: IslandTaskItem): Promise<boolean> => {
    const payload: ComposerTaskPayload = {
      id: task.id,
      sessionId: task.session.id,
      agent: task.session.agent,
      title: task.session.title,
      model: task.session.model,
      statusLabel: task.statusLabel,
      isNativeExternal: task.isNativeExternal,
      nativeCwd: task.nativeCwd,
      nativeSessionId: task.nativeSessionId,
    };
    try {
      await invoke("open_island_composer", { task: payload });
      return true;
    } catch {
      return false;
    }
  }, []);

  const panelWidth = 540;
  const stripWidth =
    60 +
    compactCards.reduce(
      (width, { quota, balance }) =>
        width + (balance ? 96 : quota ? 64 : 28),
      0,
    ) +
    (moreAgents ? 34 : 0) +
    (latestReset ? 44 : 0) +
    (hasApprovals ? 28 : 0) +
    44;

  const scheduleOpen = useCallback(() => {
    if (draggingRef.current || Date.now() < suppressUntil.current) return;
    hoveringRef.current = true;
    clearTimeout(closeTimer.current);
    clearTimeout(taskPopupTimer.current);
    setExpanded(true);
  }, []);

  const setIslandTextFocus = useCallback(
    (active: boolean) => {
      replyFocusedRef.current = active;
      if (active) {
        clearTimeout(closeTimer.current);
        clearTimeout(taskPopupTimer.current);
        setExpanded(true);
      } else {
        releaseFocus();
      }
    },
    [releaseFocus],
  );

  const scheduleClose = useCallback((delay = 140) => {
    hoveringRef.current = false;
    if (pinnedRef.current || autoPoppedRef.current || replyFocusedRef.current) return;
    clearTimeout(closeTimer.current);
    closeTimer.current = setTimeout(() => {
      if (
        !hoveringRef.current &&
        !pinnedRef.current &&
        !autoPoppedRef.current &&
        !replyFocusedRef.current
      ) {
        setExpanded(false);
      }
    }, delay);
  }, []);

  useEffect(() => {
    replyFocusedRef.current = textFocused;
    if (textFocused) {
      clearTimeout(closeTimer.current);
      clearTimeout(taskPopupTimer.current);
      setExpanded(true);
    } else if (!hoveringRef.current && !pinnedRef.current && !autoPoppedRef.current) {
      scheduleClose(260);
    }
  }, [textFocused, scheduleClose]);

  const collapseNow = useCallback(() => {
    clearTimeout(closeTimer.current);
    clearTimeout(taskPopupTimer.current);
    suppressUntil.current = Date.now() + 320;
    if (replyFocusedRef.current) {
      replyFocusedRef.current = false;
      void invoke("island_text_focus", { active: false }).catch(() => {});
    }
    setPinned(false);
    setAutoPopped(false);
    setExpanded(false);
  }, []);

  const finishDrag = useCallback(() => {
    clearTimeout(dragHoldTimer.current);
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    suppressUntil.current = Date.now() + 360;
    void invoke<{ top_inset: number; edge: "top" | "bottom" | "left" | "right" }>(
      "island_drag_end",
    )
      .then((layout) => {
        setTopInset(layout.top_inset);
        setEdge(layout.edge);
      })
      .catch(() => {});
  }, []);

  const handleIslandMouseDown = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("button, a, input, select, textarea, [role='button']")) {
        return;
      }
      clearTimeout(dragHoldTimer.current);
      dragHoldTimer.current = setTimeout(() => {
        clearTimeout(closeTimer.current);
        draggingRef.current = true;
        setDragging(true);
        setPinned(false);
        setAutoPopped(false);
        setExpanded(false);
        void invoke("island_drag_start").catch(() => {
          draggingRef.current = false;
          setDragging(false);
        });
      }, 240);
    },
    [],
  );

  useEffect(() => {
    const onRelease = () => finishDrag();
    window.addEventListener("mouseup", onRelease, true);
    window.addEventListener("blur", onRelease);
    return () => {
      window.removeEventListener("mouseup", onRelease, true);
      window.removeEventListener("blur", onRelease);
      clearTimeout(dragHoldTimer.current);
    };
  }, [finishDrag]);

  const handoffToWorkbench = useCallback(
    (session: string | null, tab: string) => {
      suppressUntil.current = Date.now() + 480;
      clearTimeout(closeTimer.current);
      if (replyFocusedRef.current) {
        replyFocusedRef.current = false;
        void invoke("island_text_focus", { active: false }).catch(() => {});
      }
      setPinned(false);
      setAutoPopped(false);
      setExpanded(false);
      void invoke("open_workbench", { session, tab }).catch(() => {});
    },
    [],
  );

  useEffect(() => () => {
    clearTimeout(closeTimer.current);
    clearTimeout(taskPopupTimer.current);
    clearTimeout(collectStartTimer.current);
    clearTimeout(collectEndTimer.current);
    clearTimeout(bounceStartTimer.current);
    clearTimeout(bounceEndTimer.current);
    if (replyFocusedRef.current) {
      replyFocusedRef.current = false;
      void invoke("island_text_focus", { active: false }).catch(() => {});
    }
  }, []);

  // 订阅 Rust 原生全局指针追踪事件，彻底解决非激活窗口 mouseleave 不触发导致面板无法关闭的问题
  useEffect(() => {
    const unlistenHover = listen<boolean>("island-hover", (event) => {
      nativeHoverSeen.current = true;
      if (draggingRef.current) return;
      if (event.payload) {
        // Rust 悬停追踪器已精确排除右侧运行 Logo 区域，收到 true 即表示指针已进入真正灵动岛本体
        orbHoverRef.current = false;
        setOrbHovered(false);
        scheduleOpen();
      } else {
        orbHoverRef.current = false;
        setOrbHovered(false);
        scheduleClose(160);
      }
    });
    const unlistenComposerClosed = listen("island-composer-closed", () => {
      orbHoverRef.current = false;
      setOrbHovered(false);
      hoveringRef.current = false;
      suppressUntil.current = 0;
      replyFocusedRef.current = false;
      setPinned(false);
      setAutoPopped(false);
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    });
    const unlistenLayout = listen<{
      top_inset: number;
      edge: "top" | "bottom" | "left" | "right";
    }>("island-layout", (event) => {
      setTopInset(event.payload.top_inset);
      setEdge(event.payload.edge);
    });
    return () => {
      void unlistenHover.then((off) => off());
      void unlistenComposerClosed.then((off) => off());
      void unlistenLayout.then((off) => off());
    };
  }, [scheduleOpen, scheduleClose]);

  useLayoutEffect(() => {
    const inner = scrollInnerRef.current;
    const footer = footerRef.current;
    const strip = wrapRef.current?.querySelector(".island-header, .island-row") as HTMLElement | null;
    const dashboard = footer?.closest(".island-dashboard") as HTMLElement | null;
    if (!expanded || !inner || !footer || !strip || !dashboard) return;
    const updateHeight = () => {
      const padding = getComputedStyle(dashboard);
      const gap = footer.parentElement
        ? parseFloat(getComputedStyle(footer.parentElement).rowGap) || 0
        : 0;
      // 使用 offsetHeight / scrollHeight 避免 CSS 动画 transform 导致高度测小截断卡片
      const measured = Math.ceil(
        strip.offsetHeight +
          inner.scrollHeight +
          footer.offsetHeight +
          gap +
          parseFloat(padding.paddingTop) +
          parseFloat(padding.paddingBottom),
      );
      setPanelHeight(Math.max(120, Math.min(540, measured)));
    };
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    for (const element of [strip, inner, footer]) observer.observe(element);
    return () => observer.disconnect();
  }, [expanded, isGlass, islandView, showRecycled, displayedTasks.length, page]);

  useEffect(() => {
    if (dragging) return;
    let active = true;
    void invoke<{ top_inset: number; edge: "top" | "bottom" | "left" | "right" }>(
      "island_size",
      {
        expanded,
        agentCount,
        hasApprovals,
        panelWidth: expanded ? panelWidth : stripWidth,
        panelHeight: expanded ? panelHeight : null,
      },
    )
      .then((layout) => {
        if (active) {
          setTopInset(layout.top_inset);
          setEdge(layout.edge);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [
    dragging,
    expanded,
    agentCount,
    hasApprovals,
    panelWidth,
    panelHeight,
    stripWidth,
  ]);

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

  const clearableTaskIds = useMemo(
    () =>
      allTasks
        .filter(
          (t) =>
            t.visualState !== "thinking" &&
            t.visualState !== "working" &&
            t.visualState !== "awaitingConfirmation" &&
            !t.approval,
        )
        .map((t) => t.id),
    [allTasks],
  );

  const clearAllTasks = () => {
    if (!clearableTaskIds.length) return;
    const ts = Date.now();
    persistDismissed((prev) => {
      const next = { ...prev };
      for (const id of clearableTaskIds) {
        next[id] = ts;
      }
      return next;
    });
    if (!allTasks.some((t) => t.visualState === "awaitingConfirmation")) {
      setAttentionOnly(false);
    }
  };

  const notchPath = islandPath(
    boxSize.width,
    boxSize.height,
    12,
    expanded ? 26 : 12,
  );
  // 1:1 复制 QuotaView IslandNotchShape / IslandNotchEarsShape / IslandLiquidGlassShell：
  // 使用苹果精确 `.continuous` G2 连续曲率系数，确保前端渐变遮罩与底层原生 NSGlassEffectView
  // 的连续圆角折射外边框像素级重合，无接缝、无双层边。
  const glassGeometry = useMemo(() => {
    const w = boxSize.width;
    const h = boxSize.height;
    const bottomRadius = 26;
    const k = 1.5286649465560913;
    const c1Long = 1.0884900093078613;
    const c2Long = 0.8684070110321045;
    const p1Short = 0.07491140067577362;
    const p1Long = 0.6314939856529236;
    const midShort = 0.16906000673770905;
    const midLong = 0.3728240132331848;
    const lip = Math.min(
      (bottomRadius * 2) / 3,
      16,
      w / 6,
      h / 3,
    );
    const cornerCmd = (
      vx: number,
      vy: number,
      ex: number,
      ey: number,
      ox: number,
      oy: number,
      r: number,
    ) => {
      const pt = (u: number, v: number) =>
        `${(vx + (ex * v + ox * u) * r).toFixed(3)} ${(vy + (ey * v + oy * u) * r).toFixed(3)}`;
      return [
        `C ${pt(0, c1Long)} ${pt(0, c2Long)} ${pt(p1Short, p1Long)}`,
        `C ${pt(midShort, midLong)} ${pt(midLong, midShort)} ${pt(p1Long, p1Short)}`,
        `C ${pt(c2Long, 0)} ${pt(c1Long, 0)} ${pt(k, 0)}`,
      ].join(" ");
    };

    if (w <= lip * 2 || h <= 0) {
      return {
        lip: 0,
        earsPath: "",
        bodyPath: "",
        fullNotchPath: "",
        fullNotchRimPath: "",
        floatingPath: "",
      };
    }

    const lipRadius = lip / k;
    const overlap = Math.min(1, Math.max(0, (w - lip * 2) / 2));
    const earsPath = [
      // 左凹弧纯黑耳
      `M 0 0 L ${(lip + overlap).toFixed(3)} 0 L ${(lip + overlap).toFixed(3)} ${lip.toFixed(3)} L ${lip.toFixed(3)} ${lip.toFixed(3)}`,
      cornerCmd(lip, 0, 0, 1, -1, 0, lipRadius),
      "Z",
      // 右凹弧纯黑耳
      `M ${(w - lip - overlap).toFixed(3)} 0 L ${w.toFixed(3)} 0`,
      cornerCmd(w - lip, 0, 1, 0, 0, 1, lipRadius),
      `L ${(w - lip - overlap).toFixed(3)} ${lip.toFixed(3)} Z`,
    ].join(" ");

    // 贴顶展开主体
    const maxR = Math.min(Math.max(0, (w - lip * 2) / (2 * k)), Math.max(0, h / k));
    const r = Math.min(bottomRadius, maxR);
    const ext = r * k;
    const bodyPath = [
      `M ${lip.toFixed(3)} 0`,
      `L ${(w - lip).toFixed(3)} 0`,
      `L ${(w - lip).toFixed(3)} ${(h - ext).toFixed(3)}`,
      cornerCmd(w - lip, h, 0, -1, -1, 0, r),
      `L ${(lip + ext).toFixed(3)} ${h.toFixed(3)}`,
      cornerCmd(lip, h, 1, 0, 0, -1, r),
      "Z",
    ].join(" ");

    // 双耳一体化液态玻璃完整封闭轮廓（与 Rust CAShapeLayer mask 1:1 像素对齐）
    const fullNotchPath = [
      "M 0 0",
      `L ${w.toFixed(3)} 0`,
      cornerCmd(w - lip, 0, 1, 0, 0, 1, lipRadius),
      `L ${(w - lip).toFixed(3)} ${(h - ext).toFixed(3)}`,
      cornerCmd(w - lip, h, 0, -1, -1, 0, r),
      `L ${(lip + ext).toFixed(3)} ${h.toFixed(3)}`,
      cornerCmd(lip, h, 1, 0, 0, -1, r),
      `L ${lip.toFixed(3)} ${lip.toFixed(3)}`,
      cornerCmd(lip, 0, 0, 1, -1, 0, lipRadius),
      "Z",
    ].join(" ");

    // 开放光学高光外描边（顶边敞开衔接菜单栏，从右凹弧双耳顺延至底边和左凹弧双耳）
    const fullNotchRimPath = [
      `M ${w.toFixed(3)} 0.5`,
      cornerCmd(w - lip, 0.5, 1, 0, 0, 1, lipRadius),
      `L ${(w - lip - 0.35).toFixed(3)} ${(h - ext).toFixed(3)}`,
      cornerCmd(w - lip - 0.35, h - 0.35, 0, -1, -1, 0, Math.max(0, r - 0.35)),
      `L ${(lip + ext).toFixed(3)} ${(h - 0.35).toFixed(3)}`,
      cornerCmd(lip + 0.35, h - 0.35, 1, 0, 0, -1, Math.max(0, r - 0.35)),
      `L ${(lip + 0.35).toFixed(3)} ${lip.toFixed(3)}`,
      cornerCmd(lip, 0.5, 0, 1, -1, 0, lipRadius),
    ].join(" ");

    // 非贴顶悬浮态全四角 G2 连续曲率主体
    const fMaxR = Math.min(Math.max(0, w / (2 * k)), Math.max(0, h / (2 * k)));
    const fr = Math.min(bottomRadius, fMaxR);
    const fExt = fr * k;
    const floatingPath = [
      `M ${fExt.toFixed(3)} 0`,
      `L ${(w - fExt).toFixed(3)} 0`,
      cornerCmd(w, 0, -1, 0, 0, 1, fr),
      `L ${w.toFixed(3)} ${(h - fExt).toFixed(3)}`,
      cornerCmd(w, h, 0, -1, -1, 0, fr),
      `L ${fExt.toFixed(3)} ${h.toFixed(3)}`,
      cornerCmd(0, h, 1, 0, 0, -1, fr),
      `L 0 ${fExt.toFixed(3)}`,
      cornerCmd(0, 0, 0, 1, 1, 0, fr),
      "Z",
    ].join(" ");

    return {
      lip,
      earsPath,
      bodyPath,
      fullNotchPath,
      fullNotchRimPath,
      floatingPath,
    };
  }, [boxSize.width, boxSize.height]);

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

  const toggleIslandView = () => {
    setIslandView((prev) => (prev === "tasks" ? "usage" : "tasks"));
  };

  const renderAgentLogoStrip = (interactive: boolean) => {
    const inner = (
      <>
        {compactCards.map(
          ({ agent, info, running, waiting, quota, balance }) => {
            const percent = remainingQuota(quota);
            return (
              <span className="island-agent" key={agent.id}>
                <Mark
                  id={agent.id}
                  info={info}
                  ring
                  quota={quota ?? null}
                />
                {percent !== undefined ? (
                  <span
                    className={`island-strip-percent level-${quotaLevel(percent)}`}
                    title={t("{p0} · {p1} · 剩余 {p2}%", { p0: agent.name, p1: quota?.label, p2: percent })}
                  >
                    {percent}%
                  </span>
                ) : (
                  balance && (
                    <span>
                      {Number.isFinite(Number(balance))
                        ? shortTokens(Number(balance))
                        : balance}
                    </span>
                  )
                )}
                {!!(running || waiting) && (
                  <i
                    className={`status ${waiting ? "waiting" : "running"}`}
                    aria-hidden="true"
                  />
                )}
              </span>
            );
          },
        )}
        {!!moreAgents && (
          <span className="island-strip-more" title={t("更多 Agent")}>
            +{moreAgents}
          </span>
        )}
        {latestReset && (
          <span
            className="island-strip-reset"
            role="status"
            title={
              agentOf(latestReset.agent).name +
              " " +
              latestReset.label +
              t(" 额度已重置")
            }
          >
            {t("已重置")}
          </span>
        )}
        {!agentCount && !pending && (
          <span className="muted">{t("无已启用 Agent")}</span>
        )}
      </>
    );

    if (!interactive) {
      return inner;
    }

    return (
      <button
        type="button"
        className={`island-agent-strip-btn ${
          islandView === "usage" ? "is-active" : ""
        }`}
        aria-pressed={islandView === "usage"}
        title={
          islandView === "tasks"
            ? t("点击切换到 Agent Token 用量卡片")
            : t("点击返回任务消息列表")
        }
        onClick={toggleIslandView}
      >
        {inner}
      </button>
    );
  };

  const glassSvgStops = useMemo(() => {
    // 悬浮通透、透视下层：仅保留极轻薄的暗玻璃微染层，确保底层窗口与桌面内容真实折射透出
    const tint = Math.min(0.55, Math.max(0, islandPrefs.islandGlassTint));
    const topOpacity = 0.06 + tint * 0.25;
    const midOpacity = 0.03 + tint * 0.18;
    const floorOpacity = 0.01 + tint * 0.12;
    return [
      { offset: "0%", opacity: Number(topOpacity.toFixed(3)) },
      { offset: "45%", opacity: Number(midOpacity.toFixed(3)) },
      { offset: "100%", opacity: Number(floorOpacity.toFixed(3)) },
    ];
  }, [islandPrefs.islandGlassTint]);

  const topNotchAttached = edge === "top" && !dragging;

  return (
    <main
      className={`island-shell is-edge-${edge} ${isGlass ? "is-glass" : ""} ${
        topNotchAttached ? "is-top-attached" : ""
      } ${expanded ? "is-expanded" : "is-compact"} ${dragging ? "is-dragging" : ""}`}
      style={{ paddingTop: edge === "top" ? topInset : 0 }}
      onMouseDown={handleIslandMouseDown}
      onMouseLeave={() => {
        if (!nativeHoverSeen.current) scheduleClose(160);
      }}
    >
      <div
        ref={wrapRef}
        onMouseEnter={() => {
          orbHoverRef.current = false;
          setOrbHovered(false);
          scheduleOpen();
        }}
        className={`island-notch-wrap ${isGlass ? "is-glass" : ""} ${
          topNotchAttached ? "is-top-attached" : ""
        } ${expanded ? "is-expanded" : "is-compact"} ${
          dragging
            ? "is-dragging"
            : hasApprovals
              ? "is-waiting"
              : latestReset
                ? "is-reset"
                : totalRunning > 0
                  ? "is-running"
                  : ""
        }`}
      >
        {/* 统一几何轮廓：液态玻璃与深/浅色共享同一条含顶部左右凹弧翘边的 notchPath（底层 NSGlassEffectView 已内缩 12pt） */}
        <svg
          className="island-silhouette"
          viewBox={`0 0 ${boxSize.width} ${boxSize.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {isGlass && expanded && (
            <defs>
              <linearGradient id="islandGlassFill" x1="0" y1="0" x2="0" y2="1">
                {glassSvgStops.map((s, idx) => (
                  <stop
                    key={idx}
                    offset={s.offset}
                    stopColor="#06080f"
                    stopOpacity={s.opacity}
                  />
                ))}
              </linearGradient>
              <linearGradient id="islandGlassRim" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity={0.28} />
                <stop offset="40%" stopColor="#ffffff" stopOpacity={0.14} />
                <stop offset="100%" stopColor="#ffffff" stopOpacity={0.08} />
              </linearGradient>
            </defs>
          )}
          {isGlass && expanded ? (
            edge === "top" && !dragging ? (
              /* 双耳一体化液态玻璃：主体与左右凹弧双耳均为通透液态玻璃，完整透视下层并带连续折射高光外描边 */
              <>
                <path
                  d={glassGeometry.fullNotchPath}
                  fill="url(#islandGlassFill)"
                  stroke="none"
                />
                <path
                  d={glassGeometry.fullNotchRimPath}
                  fill="none"
                  stroke="url(#islandGlassRim)"
                  strokeWidth={0.9}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            ) : (
              /* 非贴顶悬浮通透态：四边完整 G2 连续曲率外框 */
              <path
                d={glassGeometry.floatingPath}
                fill="url(#islandGlassFill)"
                stroke="url(#islandGlassRim)"
                strokeWidth={0.85}
              />
            )
          ) : edge === "top" && !dragging ? (
            <path
              d={notchPath}
              fill="#000000"
              stroke="rgba(255,255,255,0.14)"
              strokeWidth={0.75}
            />
          ) : (
            <rect
              x={0.5}
              y={0.5}
              width={Math.max(1, boxSize.width - 1)}
              height={Math.max(1, boxSize.height - 1)}
              rx={expanded ? 26 : Math.min(17, boxSize.height / 2)}
              ry={expanded ? 26 : Math.min(17, boxSize.height / 2)}
              fill="#000000"
              stroke={
                dragging
                  ? "rgba(104, 164, 255, 0.72)"
                  : "rgba(255,255,255,0.16)"
              }
              strokeWidth={dragging ? 1.25 : 0.75}
            />
          )}
        </svg>

        <div className="island-content">
          {!expanded ? (
            /* 收起态灵动岛本体：纯 Agent 额度胶囊（运行 Logo 已独立移至灵动岛组件外右侧） */
            <div className="island-row">
              {renderAgentLogoStrip(false)}
              {pending && (
                <button
                  type="button"
                  className="island-badge"
                  aria-label={t("查看 {p0} 项待审批", { p0: state.approvals.length })}
                  onClick={() => {
                    setIslandView("tasks");
                    setExpanded(true);
                  }}
                >
                  {state.approvals.length}
                </button>
              )}
            </div>
          ) : (
            /* 展开态顶部栏：左侧不再放运行 Logo；中间 Agent Logo 切换行；右侧操作 + 运行球快速回复入口 */
            <header className="island-header">
              <div className="island-header-side is-leading">
                {islandView === "usage" && (
                  <button
                    type="button"
                    className="island-chrome-pill"
                    onClick={() => setIslandView("tasks")}
                    title={t("返回任务消息列表")}
                  >
                    <ChevronRightIcon size={11} className="island-page-back" />
                    <span>{t("返回任务")}</span>
                  </button>
                )}
              </div>

              <div className="island-header-center">
                {renderAgentLogoStrip(true)}
              </div>

              <div className="island-header-side is-trailing">
                {hasRunningOrb && allTasks[0] && (
                  <button
                    type="button"
                    className="island-floating-orb-btn is-header"
                    title={t("点击快速回复当前任务")}
                    aria-label={t("点击快速回复当前任务")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const target = allTasks[0];
                      if (target) {
                        void openQuickComposer(target);
                      }
                    }}
                  >
                    <ActivityOrb
                      state={leadingOrbState}
                      size={20}
                      playback={expanded}
                      reduceMotion={islandPrefs.reduceMotion}
                    />
                  </button>
                )}
                {attentionCount > 0 && islandView === "tasks" && (
                  <button
                    type="button"
                    className={`island-chrome-pill island-attention-btn ${
                      attentionOnly ? "is-active" : ""
                    }`}
                    aria-pressed={attentionOnly}
                    title={t("筛选待批准或异常任务")}
                    onClick={() => setAttentionOnly((v) => !v)}
                  >
                    <span className="island-attention-dot" aria-hidden="true" />
                    <span>{attentionCount}</span>
                  </button>
                )}
                <button
                  type="button"
                  className={`island-chrome-icon island-pin-btn ${pinned ? "is-active" : ""}`}
                  aria-pressed={pinned}
                  title={pinned ? t("取消固定") : t("固定展开")}
                  aria-label={pinned ? t("取消固定") : t("固定展开")}
                  onClick={() => setPinned((v) => !v)}
                >
                  <PinIcon
                    size={12}
                    className={`island-pin-icon ${pinned ? "is-pinned" : ""}`}
                  />
                </button>
                <button
                  type="button"
                  className="island-chrome-icon"
                  title={t("收起灵动岛")}
                  aria-label={t("收起灵动岛")}
                  onClick={collapseNow}
                >
                  <ChevronDownIcon size={12} className="island-chevron-up" />
                </button>
                {islandView === "tasks" && (
                  <button
                    type="button"
                    className="island-chrome-icon"
                    disabled={clearableTaskIds.length === 0}
                    title={
                      clearableTaskIds.length > 0
                        ? t("清理 {p0} 条已完成/异常消息", { p0: clearableTaskIds.length })
                        : t("暂无可清理消息")
                    }
                    aria-label={t("清理已完成与异常消息")}
                    onClick={clearAllTasks}
                  >
                    <TrashIcon size={12} />
                  </button>
                )}
              </div>
            </header>
          )}

          {expanded && (
            <section
              className="island-dashboard"
              aria-label={
                islandView === "tasks" ? t("任务消息列表") : t("Agent 用量概览")
              }
            >
              <div className="island-measure">
                <div className="island-scroll hud-bare-scroll">
                  <div ref={scrollInnerRef} className="island-scroll-inner">
                    {islandView === "tasks" ? (
                      <IslandTaskList
                        tasks={displayedTasks}
                        effect={islandPrefs.islandProgressEffect}
                        visible={expanded}
                        reduceMotion={islandPrefs.reduceMotion}
                        renderMark={(id, info) => <Mark id={id} info={info} />}
                        onOpenSession={(sid) => handoffToWorkbench(sid || null, "chat")}
                        onDecideApproval={async (approvalId, decision) => {
                          await local({
                            method: "decide",
                            approval: approvalId,
                            decision,
                          });
                        }}
                        onAnswerApproval={async (approvalId, answers) => {
                          await local({
                            method: "decide",
                            approval: approvalId,
                            decision: { answers },
                          });
                        }}
                        onDismissTask={(sid) =>
                          persistDismissed((prev) => ({
                            ...prev,
                            [sid]: Date.now(),
                          }))
                        }
                        onReplySession={async (sid, text) => {
                          await local({
                            method: "send",
                            session: sid,
                            text,
                          });
                        }}
                        onReplyNative={async (task, text) => {
                          await local({
                            method: "replyNative",
                            agent: task.session.agent,
                            nativeId: task.nativeSessionId || task.id,
                            ...(task.nativeCwd ? { cwd: task.nativeCwd } : {}),
                            ...(task.session.model ? { model: task.session.model } : {}),
                            title: task.session.title,
                            text,
                          });
                        }}
                        onOpenComposer={openQuickComposer}
                        onReplyFocusChange={(active) => {
                          setIslandTextFocus(active);
                          if (!active && !hoveringRef.current && !pinnedRef.current) {
                            scheduleClose(260);
                          }
                        }}
                        collectingIds={showRecycled ? undefined : collectingIds}
                        collectingActive={collectingActive}
                        recycleTargetRef={recycleBtnRef}
                        maxVisible={showRecycled ? 30 : 12}
                        emptyText={showRecycled ? t("暂无回收消息") : t("等待任务开始")}
                      />
                    ) : (
                      <>
                        {!!resets.length && (
                          <details
                            className="island-card island-reset-log"
                            open={latestReset ? true : undefined}
                          >
                            <summary>
                              {t("额度重置记录")} <span>{resets.length}</span>
                            </summary>
                            <ul>
                              {resets.slice(0, 8).map((r) => (
                                <li key={r.id}>
                                  <strong>{agentOf(r.agent).name}</strong>{" "}
                                  <span>
                                    {r.label} {t("· 剩余")} {r.remaining}%
                                  </span>
                                  <time dateTime={new Date(r.at).toISOString()}>
                                    {new Date(r.at).toLocaleTimeString([], {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </time>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                        <IslandTokenOverview
                          history={history}
                          range={range}
                          changeRange={setRange}
                        />
                        <div className="island-grid">
                          {pageCards.map(({ agent, info, running, waiting }) => {
                            if (!info) return null;
                            const activity = [
                              running ? t("{p0} 运行中", { p0: running }) : "",
                              waiting ? t("{p0} 待审批", { p0: waiting }) : "",
                            ]
                              .filter(Boolean)
                              .join(" · ");
                            return (
                              <TokenActivityCard
                                key={agent.id}
                                agent={agent.id}
                                name={agent.name}
                                color={agent.color}
                                totals={info.observedTokens}
                                history={history}
                                className="island-card"
                                showRangeLabel={false}
                              >
                                <IslandAgentMetrics
                                  info={info}
                                  history={history}
                                  now={now}
                                  header={
                                    <>
                                      <Mark id={agent.id} info={info} />
                                      <strong className="island-card-name">
                                        {agent.name}
                                      </strong>
                                      {activity && (
                                        <span
                                          className={`island-status-tag ${waiting ? "is-warn" : "is-run"}`}
                                        >
                                          {activity}
                                        </span>
                                      )}
                                    </>
                                  }
                                />
                              </TokenActivityCard>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* 底部栏（对齐 QuotaView 截图）：左会话计数 / 用量筛选，右状态汇总 + 圆形刷新与设置按钮 */}
                <footer ref={footerRef} className="island-footer">
                  <div className="island-footer-group">
                    {islandView === "tasks" ? (
                      showRecycled ? (
                        <button
                          type="button"
                          className="island-chrome-pill"
                          onClick={() => setShowRecycled(false)}
                          title={t("返回当前主任务")}
                        >
                          <ChevronRightIcon size={11} className="island-page-back" />
                          <span>{t("回收消息 (")}{recycledTasks.length}{t(") · 保留3天")}</span>
                        </button>
                      ) : (
                        <span className="island-footer-count">
                          {currentTasks.length > 0
                            ? t("{p0} 条当前任务", { p0: currentTasks.length })
                            : t("0 个会话")}
                          {recycledTasks.length > 0
                            ? t(" · {p0} 条已回收", { p0: recycledTasks.length })
                            : ""}
                        </span>
                      )
                    ) : (
                      <>
                        <button
                          type="button"
                          className="island-chrome-pill"
                          onClick={() => {
                            setOnlyEnabled((v) => !v);
                            changePage(0);
                          }}
                        >
                          {onlyEnabled
                            ? t("本机 ({p0})", { p0: visibleDashboardCards.length })
                            : t("全部 ({p0})", { p0: cards.length })}
                        </button>
                        {pageCount > 1 && (
                          <nav className="island-pages" aria-label={t("Agent 详情分页")}>
                            <button
                              type="button"
                              className="island-chrome-icon"
                              aria-label={t("上一页 Agent")}
                              disabled={page === 0}
                              onClick={() => changePage(page - 1)}
                            >
                              <ChevronRightIcon
                                size={11}
                                className="island-page-back"
                              />
                            </button>
                            <span aria-live="polite">
                              {page + 1} / {pageCount}
                            </span>
                            <button
                              type="button"
                              className="island-chrome-icon"
                              aria-label={t("下一页 Agent")}
                              disabled={page === pageCount - 1}
                              onClick={() => changePage(page + 1)}
                            >
                              <ChevronRightIcon size={11} />
                            </button>
                          </nav>
                        )}
                      </>
                    )}
                  </div>

                  <div className="island-footer-right">
                    {islandView === "tasks" && (
                      <span className="island-footer-summary">
                        {taskStatusSummary}
                      </span>
                    )}
                    <button
                      ref={recycleBtnRef}
                      type="button"
                      className={`island-chrome-icon island-recycle-btn ${
                        showRecycled ? "is-active" : ""
                      } ${recycleBouncing ? "is-bouncing" : ""}`}
                      aria-pressed={showRecycled}
                      title={
                        showRecycled
                          ? t("返回当前主任务")
                          : recycledTasks.length > 0
                            ? t("回收消息（{p0} 条，保留 3 天）", { p0: recycledTasks.length })
                            : t("回收消息（暂无）")
                      }
                      aria-label={t("回收消息")}
                      onClick={() => {
                        if (islandView !== "tasks") {
                          setIslandView("tasks");
                          setShowRecycled(true);
                        } else {
                          setShowRecycled((v) => !v);
                        }
                      }}
                    >
                      <ArchiveIcon size={12} />
                      {recycledTasks.length > 0 && (
                        <span className="island-recycle-badge">
                          {recycledTasks.length > 99 ? "99+" : recycledTasks.length}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      className={`island-chrome-icon ${
                        refreshing ? "is-spinning" : ""
                      }`}
                      title={t("刷新状态与用量")}
                      aria-label={t("刷新状态与用量")}
                      onClick={() => void refreshAgents()}
                    >
                      <RefreshIcon size={12} />
                    </button>
                    <button
                      type="button"
                      className="island-chrome-icon"
                      title={t("打开设置")}
                      aria-label={t("打开设置")}
                      onClick={() => handoffToWorkbench(null, "general")}
                    >
                      <SettingsIcon size={12} />
                    </button>
                  </div>
                </footer>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* 独立于灵动岛本体之外的右侧运行 Logo：纯球无外框、与灵动岛等高（34px），悬停不触发展开，点击直接弹出独立快速回复小窗 */}
      {!expanded && (
        <div
          className="island-external-orb-wrap"
          onMouseEnter={(e) => {
            e.stopPropagation();
            orbHoverRef.current = true;
            setOrbHovered(true);
          }}
          onMouseLeave={(e) => {
            e.stopPropagation();
            orbHoverRef.current = false;
            setOrbHovered(false);
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`island-floating-orb-btn is-state-${leadingOrbState} ${
              orbHovered ? "is-hovered" : ""
            }`}
            title={
              allTasks[0]
                ? `${t("点击快速回复当前任务")} · ${allTasks[0].session.title}`
                : t("点击快速回复当前任务")
            }
            aria-label={t("点击快速回复当前任务")}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              e.currentTarget.blur();
              orbHoverRef.current = false;
              setOrbHovered(false);
              const target = allTasks[0];
              if (target) {
                void openQuickComposer(target);
              }
            }}
          >
            <ActivityOrb
              state={leadingOrbState}
              size={34}
              playback={leadingOrbState !== "standby"}
              reduceMotion={islandPrefs.reduceMotion}
            />
          </button>
        </div>
      )}
    </main>
  );
}

/* ==========================================================================
   桌面主工作台（参考 codex-host：Hero 直接聊天 + 树形工作目录 + Harness/Model 二级切换）
   ========================================================================== */

type View = "chat" | "settings" | "games";

const pinnedFirst = (a: { pinned?: boolean }, b: { pinned?: boolean }) =>
  Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));

type ToastItem = {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
};

const DRAFTS_STORAGE_KEY = "codexhud.drafts.v1";

function loadSavedDrafts(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveDraftMap(map: Record<string, string>) {
  try {
    localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略本地存储上限
  }
}

function loadRememberedModels(): Partial<Record<AgentId, RememberedModel>> {
  const models: Partial<Record<AgentId, RememberedModel>> = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem("codexhud.rememberedModels") ?? "{}");
    if (!saved || typeof saved !== "object") return models;
    for (const [id, selection] of Object.entries(saved)) {
      const agent = agentIdSchema.safeParse(id);
      if (!agent.success || !selection || typeof selection.model !== "string" || !selection.model.trim()) continue;
      const effort = reasoningEffort.safeParse(selection.effort);
      models[agent.data] = { model: selection.model, effort: effort.success ? effort.data : undefined };
    }
  } catch {
    // A missing or malformed preference leaves the default model selection in place.
  }
  return models;
}

interface SlashCommandItem {
  cmd: string;
  label: string;
  description: string;
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  { cmd: "/new", label: "新建对话", description: "返回 Hero 界面开启新会话" },
  { cmd: "/clear", label: "清空草稿", description: "清除当前输入框中的文字" },
  { cmd: "/git", label: "切换 Git 变更", description: "打开或关闭右侧代码 Diff 面板" },
  { cmd: "/group", label: "新建多 Agent 群聊", description: "拉起多个 Agent 同屏协同讨论" },
  { cmd: "/history", label: "导入本地历史", description: "从本机 Codex / Claude CLI 导入会话" },
  { cmd: "/usage", label: "查看 Token 用量", description: "跳转到 Token 统计与估算费用页" },
  { cmd: "/settings", label: "打开设置中心", description: "调整外观、编辑器、Diff 与快捷键" },
];

function WorkspaceApp() {
  useLocale();
  const [prefs, setPrefs] = useState<AppPreferences>(loadPreferences);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(loadPreferences().theme),
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("sidebar") === "collapsed",
  );
  const [sidebarWidth, setSidebarWidth] = useWorkbenchPanelWidth("codexhud.sidebarWidth", 254, 205, 420);
  const [rightPanelWidth, setRightPanelWidth] = useWorkbenchPanelWidth("codexhud.rightPanelWidth", 328, 220, 1400);
  const [view, setView] = useState<View>("chat");
  const [settingsTab, setSettingsTab] = useState<SettingsSectionId>("general");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(0);
  const [sessionSearch, setSessionSearch] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const [sidebarMenu, setSidebarMenu] = useState<SidebarMenuPosition>();
  const [renameEntry, setRenameEntry] = useState<SidebarEntry>();
  const [showArchived, setShowArchived] = useState(false);
  const deletingEntry = useRef(false);
  const composerInput = useRef<HTMLTextAreaElement>(null);
  const composingMessage = useRef(false);
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>(
    {},
  );
  const [rightPanel, setRightPanel] = useState<
    "files" | "git" | "game" | "preview" | "workflow"
  >();
  const [previewAttachment, setPreviewAttachment] = useState<PreviewAttachmentInput>();
  const [gitSelectedRepo, setGitSelectedRepo] = useState<string>(".");
  const [gitFocusCommitSignal, setGitFocusCommitSignal] = useState(0);
  const [gitChangesRefreshKey, setGitChangesRefreshKey] = useState(0);
  const [managedGames, setManagedGames] = useState<LocalGameProject[]>([]);
  const [gameStudioInitialDir, setGameStudioInitialDir] = useState<string>("");
  const showChanges = rightPanel === "git";
  const showFiles = rightPanel === "files";
  const showGameSim = rightPanel === "game";
  const showPreview = rightPanel === "preview";
  const showWorkflowInspector = rightPanel === "workflow";
  const openAttachmentPreview = useCallback(
    (att: PreviewAttachmentInput) => {
      setPreviewAttachment(att);
      setRightPanel("preview");
      if (rightPanelWidth < 420) setRightPanelWidth(460);
    },
    [rightPanelWidth, setRightPanelWidth],
  );
  const [terminalProject, setTerminalProject] = useState<Workspace>();
  const [terminalVisible, setTerminalVisible] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [group, setGroup] = useState<Group>();
  const [streamScope, setStreamScope] = useState<"room" | "member">("room");
  const [workspace, setWorkspace] = useState("");
  const [sshDialogOpen, setSshDialogOpen] = useState(false);
  const [connectingWorkspace, setConnectingWorkspace] = useState<Workspace>();
  const [sshModelChoices, setSshModelChoices] = useState<Record<string, RememberedModel>>({});

  // Hero / 草稿态的 Agent、模型与推理强度选择（记忆上次选择的 Agent + 模型 + 推理等级）
  const [draftAgent, setDraftAgent] = useState<AgentId>(() => {
    try {
      const saved = localStorage.getItem("codexhud.lastAgent");
      const parsed = agentIdSchema.safeParse(saved);
      if (parsed.success) return parsed.data;
    } catch {
      // ignore storage errors
    }
    return "codex";
  });
  const persistLastAgent = useCallback((agent: AgentId) => {
    setDraftAgent(agent);
    try {
      localStorage.setItem("codexhud.lastAgent", agent);
    } catch {
      // ignore storage errors
    }
  }, []);
  const [remembered, setRemembered] = useState<
    Partial<Record<AgentId, RememberedModel>>
  >(loadRememberedModels);
  const [draftMap, setDraftMap] = useState<Record<string, string>>(
    loadSavedDrafts,
  );
  const [draft, setDraft] = useState("");
  const [slashMatch, setSlashMatch] = useState<CursorTokenMatch | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [mentionMatch, setMentionMatch] = useState<CursorTokenMatch | null>(
    null,
  );
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionBrowseDir, setMentionBrowseDir] = useState("");
  const [mentionFileEntries, setMentionFileEntries] = useState<
    ComposerMentionFileEntry[]
  >([]);
  const [mentionFilesLoading, setMentionFilesLoading] = useState(false);
  const [composerCatalog, setComposerCatalog] =
    useState<ComposerCatalogResult | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const sendingMessage = useRef(false);
  const [newGroup, setNewGroup] = useState(false);
  const [heroMode, setHeroMode] = useState<"chat" | "workflow">("chat");
  const [workflowSelection, setWorkflowSelection] =
    useState<WorkflowLaunchSelection>(null);
  const [workflowStepPicks, setWorkflowStepPicks] = useState<
    Record<string, WorkflowStepPick>
  >({});
  const [aiPlanDraft, setAiPlanDraft] = useState<WorkflowDefinition | null>(null);
  const [aiPlanSummary, setAiPlanSummary] = useState("");
  const [aiPlanProblems, setAiPlanProblems] = useState<string[]>([]);
  const [aiPlanning, setAiPlanning] = useState(false);
  const [aiPrefs, setAiPrefs] = useState({ addReview: true, allowParallel: false });
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | undefined>(
    undefined,
  );
  const [selectedWorkflowStepId, setSelectedWorkflowStepId] = useState<string>("");
  const [workflowComposerMode, setWorkflowComposerMode] = useState<
    "chat" | "retrigger" | "note"
  >("chat");
  const [workflowNeedChoices, setWorkflowNeedChoices] = useState<Record<string, string>>({});
  const [workflowNeedOutcomes, setWorkflowNeedOutcomes] = useState<Record<string, string>>({});
  const [optimisticWorkflow, setOptimisticWorkflow] = useState<WorkflowRun | null>(null);
  const [workflowInspectorTab, setWorkflowInspectorTab] =
    useState<WorkflowInspectorTab>("step");
  const [expandedWorkflows, setExpandedWorkflows] = useState<Record<string, boolean>>({});
  const [editingWorkflow, setEditingWorkflow] = useState<
    WorkflowDefinition | null | undefined
  >(undefined);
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

  // 实时与历史输出速率追踪（用于发送按钮左侧小图表悬浮弹窗展示 tok/s）
  const [liveTps, setLiveTps] = useState<number | undefined>(undefined);
  const [lastTpsMap, setLastTpsMap] = useState<Record<string, number>>({});
  const tpsTrackerRef = useRef<{
    sessionId?: string;
    msgId?: string;
    startTime: number;
    startTokens: number;
    lastTokens: number;
  }>({ startTime: 0, startTokens: 0, lastTokens: 0 });

  const { state, error: connectionError, refresh: refreshState } = useLocal(selected);
  const [pendingUserMessages, setPendingUserMessages] = useState<
    Array<{ targetKey: string; message: GroupMessage }>
  >([]);
  const [queuedBySession, setQueuedBySession] = useState<
    Record<
      string,
      Array<{
        id: string;
        text: string;
        preview: string;
        attachmentCount: number;
        createdAt: number;
      }>
    >
  >({});
  const [queuePausedReason, setQueuePausedReason] = useState<
    Record<string, "interrupted" | "failed" | null>
  >({});
  const [steeringQueueId, setSteeringQueueId] = useState<string | null>(null);
  const manualStopSessionsRef = useRef<Set<string>>(new Set());
  const prevSessionStatusesRef = useRef<Map<string, Session["status"]>>(new Map());
  const drainingQueueSessionsRef = useRef<Set<string>>(new Set());
  const stateRef = useRef(state);
  stateRef.current = state;

  const notify = useCallback(
    (message: string, tone: "info" | "success" | "error" = "info") => {
      if (!prefs.inAppNotifications && tone !== "error") return;
      const id = ++toastSeq.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 3200);
    },
    [prefs.inAppNotifications],
  );

  const lastRemoteThemeRef = useRef<string | undefined>(undefined);
  const lastRemoteEffectRef = useRef<string | undefined>(undefined);
  const updatePrefs = useCallback((patch: Partial<AppPreferences>) => {
    if (patch.theme) {
      lastRemoteThemeRef.current = patch.theme;
      void local({ method: "theme.set", theme: patch.theme }).catch(() => {});
    }
    if (patch.islandProgressEffect) {
      lastRemoteEffectRef.current = patch.islandProgressEffect;
      void local({
        method: "islandEffect.set",
        effect: patch.islandProgressEffect,
      }).catch(() => {});
    }
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  // 同步来自手机 App 的主题切换（通过 host-runtime state.theme 广播）
  useEffect(() => {
    if (!state.theme) return;
    if (lastRemoteThemeRef.current === state.theme) return;
    lastRemoteThemeRef.current = state.theme;
    setPrefs((prev) =>
      prev.theme === state.theme ? prev : { ...prev, theme: state.theme! },
    );
  }, [state.theme]);

  // 桌面端启动及特效同步：将 PC 的状态烟雾/量子噪点/液态涌浪配置同步到 host-runtime，同时响应手机端修改
  const syncedInitialEffectRef = useRef(false);
  useEffect(() => {
    if (!syncedInitialEffectRef.current) {
      syncedInitialEffectRef.current = true;
      lastRemoteEffectRef.current = prefs.islandProgressEffect;
      void local({
        method: "islandEffect.set",
        effect: prefs.islandProgressEffect,
      }).catch(() => {});
      return;
    }
    if (!state.islandEffect) return;
    if (lastRemoteEffectRef.current === state.islandEffect) return;
    lastRemoteEffectRef.current = state.islandEffect;
    setPrefs((prev) =>
      prev.islandProgressEffect === state.islandEffect
        ? prev
        : { ...prev, islandProgressEffect: state.islandEffect! },
    );
  }, [state.islandEffect]);

  // 桌面端启动及网络恢复时，已登录账号自动上传最新局域网隧道信息供移动端局域网优先直连
  const syncedStartupDeviceRef = useRef<string>("");
  useEffect(() => {
    const cloudDevice = state.cloud?.signedIn ? state.cloud.device : undefined;
    if (!cloudDevice) {
      syncedStartupDeviceRef.current = "";
      return;
    }
    if (syncedStartupDeviceRef.current !== cloudDevice) {
      syncedStartupDeviceRef.current = cloudDevice;
      void local({ method: "cloud.syncNetwork" }).catch(() => {});
    }
    const handleOnline = () => {
      void local({ method: "cloud.syncNetwork" }).catch(() => {});
    };
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
    };
  }, [state.cloud?.signedIn, state.cloud?.device]);

  const updateKeybinding = useCallback(
    (id: ShortcutCommandId, combo: string) => {
      setPrefs((prev) => ({
        ...prev,
        keybindings: { ...prev.keybindings, [id]: combo },
      }));
    },
    [],
  );

  const resetPrefs = useCallback(() => {
    setPrefs({
      ...DEFAULT_PREFERENCES,
      keybindings: { ...DEFAULT_PREFERENCES.keybindings },
    });
  }, []);

  // 应用全部外观/排版偏好、同步原生窗口玻璃材质并监听系统主题变化
  useEffect(() => {
    const syncNativeAppearance = () => {
      applyPreferencesToDocument(prefs);
      const next = resolveTheme(prefs.theme);
      setResolvedTheme(next);
      void invoke("set_app_appearance", {
        theme: next,
        accent: prefs.accent,
        contrast: prefs.contrast,
        reduceMotion: prefs.reduceMotion,
      }).catch(() => {});
    };
    syncNativeAppearance();
    savePreferences(prefs);

    if (prefs.theme !== "system" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => syncNativeAppearance();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [prefs]);

  type PendingAttachment = ChatAttachment & { previewDataUrl?: string };
  const [pendingAttachments, setPendingAttachments] = useState<
    PendingAttachment[]
  >([]);
  const [draggingFiles, setDraggingFiles] = useState(false);

  const attachLocalPaths = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      try {
        const items = await invoke<PendingAttachment[]>(
          "inspect_attachment_paths",
          { paths },
        );
        if (!items.length) {
          notify(t("未检测到可上传的本地文件（不支持直接上传文件夹）"), "info");
          return;
        }
        setPendingAttachments((prev) => {
          const seen = new Set(prev.map((x) => x.path));
          const merged = [...prev];
          for (const item of items) {
            if (!seen.has(item.path) && merged.length < 12) {
              seen.add(item.path);
              merged.push(item);
            }
          }
          return merged;
        });
      } catch (err) {
        notify(
          err instanceof Error ? err.message : t("读取文件失败"),
          "error",
        );
      }
    },
    [notify],
  );

  const makeClientImageThumb = useCallback(async (file: File): Promise<string | undefined> => {
    if (!file.type.startsWith("image/")) return undefined;
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const maxDim = 320;
        const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height, 1));
        const w = Math.max(1, Math.round(bitmap.width * scale));
        const h = Math.max(1, Math.round(bitmap.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return undefined;
        ctx.drawImage(bitmap, 0, 0, w, h);
        return canvas.toDataURL("image/jpeg", 0.78);
      } finally {
        bitmap.close();
      }
    } catch {
      return undefined;
    }
  }, []);

  const attachFileObjects = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).slice(0, 12);
      if (!list.length) return;
      const saved: PendingAttachment[] = [];
      for (const file of list) {
        try {
          const buf = await file.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let binary = "";
          const chunk = 0x8000;
          for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
          }
          const payload = await invoke<PendingAttachment>(
            "save_pasted_attachment",
            {
              name:
                file.name ||
                (file.type.startsWith("image/") ? "pasted-image.png" : "file"),
              dataBase64: btoa(binary),
              mimeType: file.type || null,
            },
          );
          if (payload.isImage && !payload.previewDataUrl) {
            const fallbackThumb = await makeClientImageThumb(file);
            if (fallbackThumb) payload.previewDataUrl = fallbackThumb;
          }
          saved.push(payload);
        } catch (err) {
          notify(
            err instanceof Error ? err.message : t("保存粘贴附件失败"),
            "error",
          );
        }
      }
      if (!saved.length) return;
      setPendingAttachments((prev) => {
        const seen = new Set(prev.map((x) => x.path));
        const merged = [...prev];
        for (const item of saved) {
          if (!seen.has(item.path) && merged.length < 12) {
            seen.add(item.path);
            merged.push(item);
          }
        }
        return merged;
      });
    },
    [makeClientImageThumb, notify],
  );

  const pickAttachments = useCallback(async () => {
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: t("选择要上传的图片或文件"),
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      await attachLocalPaths(paths);
    } catch (err) {
      notify(err instanceof Error ? err.message : t("打开文件选择器失败"), "error");
    }
  }, [attachLocalPaths, notify]);

  useEffect(() => {
    let active = true;
    const promise = getCurrentWebview().onDragDropEvent((event) => {
      if (!active) return;
      const type = event.payload.type;
      if (type === "enter" || type === "over") {
        setDraggingFiles(true);
      } else if (type === "leave") {
        setDraggingFiles(false);
      } else if (type === "drop") {
        setDraggingFiles(false);
        const paths = event.payload.paths ?? [];
        if (paths.length > 0) {
          setView("chat");
          void attachLocalPaths(paths);
        }
      }
    });
    return () => {
      active = false;
      void promise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [attachLocalPaths]);

  useEffect(() => {
    localStorage.setItem("sidebar", sidebarCollapsed ? "collapsed" : "expanded");
  }, [sidebarCollapsed]);

  // 监听后台会话状态变更，自动触发应用内/桌面提醒
  const prevStatusesRef = useRef<Record<string, Session["status"]>>({});
  useEffect(() => {
    const prev = prevStatusesRef.current;
    const next: Record<string, Session["status"]> = {};
    for (const s of state.sessions) {
      next[s.id] = s.status;
      const before = prev[s.id];
      if (before === "running" && s.status !== "running") {
        const msg =
          s.status === "waiting"
            ? t("{p0} 等待授权：{p1}", { p0: agentOf(s.agent).name, p1: s.title })
            : s.status === "failed"
              ? t("{p0} 运行出错：{p1}", { p0: agentOf(s.agent).name, p1: s.title })
              : t("{p0} 已完成：{p1}", { p0: agentOf(s.agent).name, p1: s.title });
        const tone =
          s.status === "failed"
            ? "error"
            : s.status === "waiting"
              ? "info"
              : "success";
        if (s.id !== selected || document.hidden) {
          notify(msg, tone);
        }
        if (
          prefs.desktopNotifications &&
          document.hidden &&
          typeof Notification !== "undefined" &&
          Notification.permission === "granted" &&
          (s.status === "waiting" || s.status === "failed")
        ) {
          try {
            new Notification("CodexHUD", { body: msg });
          } catch {
            // 忽略桌面通知异常
          }
        }
      }
    }
    prevStatusesRef.current = next;
  }, [state.sessions, selected, notify, prefs.desktopNotifications]);

  const seenQuotaResets = useRef(new Set<string>());
  useEffect(() => {
    for (const reset of state.quotaResets ?? []) {
      if (seenQuotaResets.current.has(reset.id)) continue;
      seenQuotaResets.current.add(reset.id);
      if (Date.now() - reset.at > 90_000) continue;
      const message = t("{p0} · {p1} 额度已重置，剩余 {p2}%", { p0: agentOf(reset.agent).name, p1: reset.label, p2: reset.remaining });
      notify(message, "success");
      if (prefs.desktopNotifications && document.hidden &&
        typeof Notification !== "undefined" && Notification.permission === "granted") {
        try { new Notification(t("订阅额度已重置"), { body: message, tag: reset.id }); } catch { /* The HUD also shows the reset. */ }
      }
    }
  }, [state.quotaResets, notify, prefs.desktopNotifications]);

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
  const workspaceChoices = useMemo(() =>
    connectingWorkspace && !state.workspaces.some((w) => w.id === connectingWorkspace.id)
      ? [...state.workspaces, connectingWorkspace]
      : state.workspaces,
  [state.workspaces, connectingWorkspace]);
  useEffect(() => {
    if (connectingWorkspace && state.workspaces.some((w) => w.id === connectingWorkspace.id))
      setConnectingWorkspace(undefined);
  }, [state.workspaces, connectingWorkspace]);

  const chosenWorkspace = workspace || (active?.workspace ?? workspaceChoices[0]?.id ?? "");
  const chosenWorkspaceObj = workspaceChoices.find(
    (w) => w.id === chosenWorkspace,
  );
  const workbenchWorkspace = workspaceChoices.find(
    (w) =>
      w.id === (activeGroup?.workspace ?? active?.workspace ?? chosenWorkspace),
  );
  const sshWorkspace = workbenchWorkspace?.ssh;
  const terminalWorkspace = sshWorkspace ? undefined : workbenchWorkspace;
  const gitWorkspace = !sshWorkspace && !chosenWorkspaceObj?.ssh ? chosenWorkspace : "";
  const activeManagedGame = useMemo(() => {
    if (!terminalWorkspace?.path) return undefined;
    return managedGames.find((g) => g.dir === terminalWorkspace.path);
  }, [managedGames, terminalWorkspace?.path]);

  // 同步已添加到「游戏管理」的项目列表，驱动聊天页右上角「游戏模拟」按钮显示
  useEffect(() => {
    let cancelled = false;
    local<ManagedGamesState>({ method: "games.list" })
      .then((res) => {
        if (!cancelled && Array.isArray(res?.games)) {
          setManagedGames(res.games);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [state.workspaces.length, view]);

  function toggleProjectTerminal() {
    if (terminalProject) {
      setTerminalVisible((value) => !value);
    } else if (terminalWorkspace) {
      setTerminalProject(terminalWorkspace);
      setTerminalVisible(true);
    }
  }

  // 当前对话草稿 key，按会话自动保存与恢复
  const draftKey = activeGroup
    ? `group:${activeGroup.id}`
    : selected
      ? `session:${selected}`
      : `hero:${chosenWorkspace || "default"}`;

  useEffect(() => {
    if (!prefs.saveDrafts) return;
    setDraft(draftMap[draftKey] ?? "");
  }, [draftKey, prefs.saveDrafts]);

  const updateDraft = useCallback(
    (nextText: string) => {
      setDraft(nextText);
      if (!prefs.saveDrafts) return;
      setDraftMap((prev) => {
        const next = { ...prev };
        if (nextText) next[draftKey] = nextText;
        else delete next[draftKey];
        saveDraftMap(next);
        return next;
      });
    },
    [draftKey, prefs.saveDrafts],
  );

  const clearAllDrafts = useCallback(() => {
    setDraftMap({});
    setDraft("");
    saveDraftMap({});
  }, []);

  // 自动采集 PC 应用内的复制操作（Cmd/Ctrl+C 划选复制 + 代码块/按钮 clipboard.writeText）同步到共享贴粘板
  useEffect(() => {
    let lastRecorded = "";
    let lastRecordedAt = 0;
    const recordCopied = (raw: string | undefined | null) => {
      const text = (raw ?? "").trim();
      if (!text) return;
      const now = Date.now();
      if (text === lastRecorded && now - lastRecordedAt < 1200) return;
      lastRecorded = text;
      lastRecordedAt = now;
      void local({
        method: "clipboard.add",
        text: text.slice(0, 16_384),
        source: "pc",
      }).catch(() => {});
    };

    const clip = navigator.clipboard;
    const origWriteText = clip?.writeText?.bind(clip);

    const writeTextFallback = (text: string) => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      const activeEl = document.activeElement as HTMLElement | null;
      const sel = window.getSelection();
      const savedRanges: Range[] = [];
      if (sel) {
        for (let i = 0; i < sel.rangeCount; i += 1) {
          savedRanges.push(sel.getRangeAt(i).cloneRange());
        }
      }
      ta.focus();
      ta.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(ta);
        if (sel) {
          sel.removeAllRanges();
          for (const range of savedRanges) {
            sel.addRange(range);
          }
        }
        activeEl?.focus?.({ preventScroll: true });
      }
    };

    const copySelectedText = async (text: string) => {
      recordCopied(text);
      if (origWriteText) {
        try {
          await origWriteText(text);
          return;
        } catch {
          // 权限受限或焦点异常时退回 execCommand 复制
        }
      }
      writeTextFallback(text);
    };

    const onCopy = () => {
      const sel = window.getSelection?.()?.toString();
      if (sel && sel.trim()) {
        recordCopied(sel);
      }
    };
    document.addEventListener("copy", onCopy);

    // macOS WKWebView 中非输入框区域划选文字后 Cmd+C 可能被 WebView 吞掉或命中焦点输入框，
    // 当页面存在非空文本选区且非输入框内部选区时，显式写入剪贴板保证划选必可复制。
    const onCopyKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.shiftKey ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "c"
      ) {
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest(".project-terminal-surface")
      ) {
        return;
      }
      const activeEl = document.activeElement;
      if (
        (activeEl instanceof HTMLInputElement ||
          activeEl instanceof HTMLTextAreaElement) &&
        activeEl.selectionStart !== null &&
        activeEl.selectionEnd !== null &&
        activeEl.selectionStart !== activeEl.selectionEnd
      ) {
        return;
      }
      const selText = window.getSelection?.()?.toString() ?? "";
      if (!selText) return;
      event.preventDefault();
      void copySelectedText(selText);
    };
    window.addEventListener("keydown", onCopyKeyDown);

    if (clip && origWriteText) {
      try {
        clip.writeText = (data: string) => {
          recordCopied(data);
          return origWriteText(data);
        };
      } catch {
        /* 部分只读环境不支持覆盖 writeText，保留 copy 事件监听 */
      }
    }
    return () => {
      document.removeEventListener("copy", onCopy);
      window.removeEventListener("keydown", onCopyKeyDown);
      if (clip && origWriteText) {
        try {
          clip.writeText = origWriteText;
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  // 当前对话有效的 Agent / Model / Effort（有活跃会话跟会话，Hero 态跟草稿）
  const draftChatAgent = sshWorkspace ? "codex" : draftAgent;
  const currentAgent: AgentId = active ? active.agent : draftChatAgent;
  const chatAgents: AgentInfo[] = sshWorkspace ? [{
    id: "codex", enabled: true, installed: true, supported: true, approval: true,
    auth: "unknown", login: false, update: false,
    models: sshWorkspace.models,
    modelSource: sshWorkspace.models?.length ? "native" : "builtin",
  }] : state.agents;
  const currentAgentInfo = chatAgents.find((a) => a.id === currentAgent);
  const chatRemembered = sshWorkspace && workbenchWorkspace
    ? { codex: sshModelChoices[workbenchWorkspace.id] }
    : remembered;
  const draftSelection = resolveModelSelection(chatAgents, draftChatAgent, chatRemembered[draftChatAgent]).choice;
  const currentModelId = active ? active.model : draftSelection.model;
  const currentEffort = active ? active.effort : draftSelection.effort;

  const requests = state.approvals.filter((a) =>
    activeGroup && streamScope === "room"
      ? activeGroup.members.includes(a.session)
      : a.session === selected,
  );

  const search = sessionSearch.trim().toLocaleLowerCase();
  const turnProgress = active?.status === "running" && state.selected?.id === selected
    ? state.selected?.progress : undefined;

  useEffect(() => {
    void invoke("island_visibility", { visible: island }).catch(() => {});
  }, [island]);

  const serverMessages: GroupMessage[] =
    state.selected?.id === selected
      ? ((activeGroup && streamScope === "room"
          ? state.selected?.groupMessages
          : state.selected?.messages) ?? [])
      : [];
  const currentMessageTargetKey =
    activeGroup && streamScope === "room"
      ? `group:${activeGroup.id}`
      : selected
        ? `session:${selected}`
        : undefined;
  const pendingForCurrent = useMemo(() => {
    if (!currentMessageTargetKey || pendingUserMessages.length === 0) return [];
    return pendingUserMessages
      .filter((entry) => {
        if (entry.targetKey !== currentMessageTargetKey) return false;
        return !serverMessages.some(
          (msg) =>
            msg.role === "user" &&
            msg.text === entry.message.text &&
            msg.createdAt >= entry.message.createdAt - 5_000,
        );
      })
      .map((entry) => entry.message);
  }, [currentMessageTargetKey, pendingUserMessages, serverMessages]);

  useEffect(() => {
    if (!currentMessageTargetKey || pendingUserMessages.length === 0) return;
    const now = Date.now();
    const shouldPrune = pendingUserMessages.some((entry) => {
      if (now - entry.message.createdAt > 30_000) return true;
      if (entry.targetKey !== currentMessageTargetKey) return false;
      return serverMessages.some(
        (msg) =>
          msg.role === "user" &&
          msg.text === entry.message.text &&
          msg.createdAt >= entry.message.createdAt - 5_000,
      );
    });
    if (!shouldPrune) return;
    setPendingUserMessages((prev) =>
      prev.filter((entry) => {
        if (now - entry.message.createdAt > 30_000) return false;
        if (entry.targetKey !== currentMessageTargetKey) return true;
        return !serverMessages.some(
          (msg) =>
            msg.role === "user" &&
            msg.text === entry.message.text &&
            msg.createdAt >= entry.message.createdAt - 5_000,
        );
      }),
    );
  }, [currentMessageTargetKey, pendingUserMessages, serverMessages]);

  const messages: GroupMessage[] = useMemo(
    () =>
      pendingForCurrent.length > 0
        ? [...serverMessages, ...pendingForCurrent]
        : serverMessages,
    [serverMessages, pendingForCurrent],
  );
  const compactSplit = useMemo(
    () => splitMessagesByLatestCompact(messages),
    [messages],
  );
  const [viewingCompactHistory, setViewingCompactHistory] = useState(false);
  const lastCompactCountRef = useRef<{ key: string | undefined; count: number }>({
    key: undefined,
    count: 0,
  });
  useEffect(() => {
    setViewingCompactHistory(false);
    lastCompactCountRef.current = {
      key: currentMessageTargetKey,
      count: compactSplit.compactCount,
    };
  }, [currentMessageTargetKey]);
  useEffect(() => {
    const prev = lastCompactCountRef.current;
    if (
      prev.key === currentMessageTargetKey &&
      compactSplit.compactCount > prev.count
    ) {
      // 自动或手动触发新一次上下文压缩时，立即切回当前对话显示「已压缩会话上下文」并重新计量
      setViewingCompactHistory(false);
    }
    lastCompactCountRef.current = {
      key: currentMessageTargetKey,
      count: compactSplit.compactCount,
    };
  }, [currentMessageTargetKey, compactSplit.compactCount]);
  useEffect(() => {
    if (!compactSplit.hasHistory && viewingCompactHistory) {
      setViewingCompactHistory(false);
    }
  }, [compactSplit.hasHistory, viewingCompactHistory]);
  const isShowingCompactHistory = viewingCompactHistory && compactSplit.hasHistory;
  const displayedMessages = isShowingCompactHistory
    ? compactSplit.historyMessages
    : compactSplit.currentMessages;

  const conversationRows = useMemo(() => {
    const rows: Array<
      { kind: "tools"; messages: GroupMessage[] } |
      { kind: "message"; message: GroupMessage; prompt?: GroupMessage }
    > = [];
    let precedingPrompt: GroupMessage | undefined;
    for (const message of displayedMessages) {
      if (message.role === "tool") {
        if (prefs.toolCallVisibility === "hidden") continue;
        const tail = rows.at(-1);
        if (tail?.kind === "tools" && tail.messages[0].agent === message.agent) {
          tail.messages.push(message);
        } else rows.push({ kind: "tools", messages: [message] });
        continue;
      }
      if (message.role === "user") precedingPrompt = message;
      const prompt = message.role === "user" ? message :
        !activeGroup && (message.role === "assistant" || message.role === "error") ? precedingPrompt : undefined;
      rows.push({ kind: "message", message, prompt });
    }
    return rows;
  }, [activeGroup, displayedMessages, prefs.toolCallVisibility]);

  function quoteMessage(text: string) {
    const clean = text.trim();
    const excerpt = clean.slice(0, 800);
    if (!excerpt) return;
    const quote = (excerpt + (excerpt.length < clean.length ? "…" : ""))
      .split("\n").map((line) => `> ${line}`).join("\n");
    const next = [draft.trimEnd(), quote].filter(Boolean).join("\n\n") + "\n\n";
    updateDraft(next);
    requestAnimationFrame(() => {
      const input = composerInput.current;
      input?.focus();
      input?.setSelectionRange(next.length, next.length);
    });
  }

  async function replayPrompt(message: GroupMessage) {
    const text = message.truncated ? (await loadChatText(message.id)).text : message.text;
    return submitMessage(text.trim(), false, undefined, message.id);
  }

  // 实时监测当前会话流式 assistant 输出速率 (tok/s)
  const lastAssistantMsg = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === "assistant") return messages[i];
    }
    return undefined;
  }, [messages]);

  useEffect(() => {
    const tracker = tpsTrackerRef.current;
    if (!active || active.status !== "running") {
      if (tracker.sessionId && tracker.lastTokens > tracker.startTokens) {
        const elapsedSec = Math.max(0.25, (Date.now() - tracker.startTime) / 1000);
        const finalTps = (tracker.lastTokens - tracker.startTokens) / elapsedSec;
        if (finalTps > 0.2) {
          const sid = tracker.sessionId;
          setLastTpsMap((prev) => ({ ...prev, [sid]: finalTps }));
        }
      }
      tpsTrackerRef.current = { startTime: 0, startTokens: 0, lastTokens: 0 };
      setLiveTps(undefined);
      return;
    }

    if (!lastAssistantMsg) return;
    const tok = estimateTextTokens(lastAssistantMsg.text);
    const now = Date.now();
    if (tracker.sessionId !== active.id || tracker.msgId !== lastAssistantMsg.id) {
      tpsTrackerRef.current = {
        sessionId: active.id,
        msgId: lastAssistantMsg.id,
        startTime: now,
        startTokens: tok,
        lastTokens: tok,
      };
      return;
    }
    if (tok > tracker.lastTokens) {
      tracker.lastTokens = tok;
      const elapsedSec = Math.max(0.35, (now - tracker.startTime) / 1000);
      const rate = (tok - tracker.startTokens) / elapsedSec;
      if (rate > 0.2) {
        setLiveTps(rate);
        setLastTpsMap((prev) => ({ ...prev, [active.id]: rate }));
      }
    }
  }, [active?.id, active?.status, lastAssistantMsg?.id, lastAssistantMsg?.text]);

  const activeWorkflow = useMemo(() => {
    if (!selectedWorkflowId) return undefined;
    const fromState = (state.workflows ?? []).find((w) => w.id === selectedWorkflowId);
    if (fromState) return fromState;
    if (optimisticWorkflow?.id === selectedWorkflowId) return optimisticWorkflow;
    return undefined;
  }, [state.workflows, selectedWorkflowId, optimisticWorkflow]);
  const workflowTemplates = state.workflowTemplates ?? [];

  useEffect(() => {
    if (
      optimisticWorkflow &&
      (state.workflows ?? []).some((w) => w.id === optimisticWorkflow.id)
    ) {
      setOptimisticWorkflow(null);
    }
  }, [state.workflows, optimisticWorkflow]);

  // 当查看工作流某个步骤时，自动把 selected 同步到该步的 sessionId 以便复用宿主 state 实时拉取该步对话流
  useEffect(() => {
    if (!activeWorkflow) return;
    const stepExists = activeWorkflow.workflow.steps.some(
      (s) => s.id === selectedWorkflowStepId,
    );
    const nextStepId = stepExists
      ? selectedWorkflowStepId
      : activeWorkflow.needs[0]?.stepId ??
        activeWorkflow.activeStepIds[0] ??
        activeWorkflow.workflow.steps[0]?.id ??
        "";
    if (nextStepId && nextStepId !== selectedWorkflowStepId) {
      setSelectedWorkflowStepId(nextStepId);
    }
    const round = nextStepId ? latestRoundForStep(activeWorkflow, nextStepId) : undefined;
    if (round?.sessionId && round.sessionId !== selected) {
      setSelected(round.sessionId);
    }
  }, [activeWorkflow, selectedWorkflowStepId, selected]);

  const activeWorkflowStep =
    showWorkflowInspector && activeWorkflow
      ? activeWorkflow.workflow.steps.find((s) => s.id === selectedWorkflowStepId) ??
        activeWorkflow.workflow.steps[0]
      : undefined;
  const activeWorkflowNeed =
    activeWorkflow && activeWorkflowStep
      ? activeWorkflow.needs.find((n) => n.stepId === activeWorkflowStep.id)
      : undefined;
  const activeWorkflowNeedKey =
    activeWorkflow && activeWorkflowStep
      ? `${activeWorkflow.id}:${activeWorkflowStep.id}`
      : "";
  const isWorkflowInputNeed = Boolean(
    activeWorkflow &&
      activeWorkflowStep?.mode === "input" &&
      activeWorkflowNeed?.kind === "input",
  );
  const activeWorkflowRound =
    activeWorkflow && activeWorkflowStep
      ? latestRoundForStep(activeWorkflow, activeWorkflowStep.id)
      : undefined;
  const activeWorkflowCanChatStep = Boolean(
    activeWorkflowRound?.sessionId || activeWorkflowStep?.mode === "input",
  );
  const effectiveWorkflowComposerMode: "chat" | "retrigger" | "note" =
    showWorkflowInspector && activeWorkflow
      ? workflowComposerMode === "chat" && !activeWorkflowCanChatStep
        ? "retrigger"
        : workflowComposerMode
      : "chat";

  useEffect(() => {
    if (!activeWorkflow || !activeWorkflowStep) return;
    setWorkflowComposerMode(activeWorkflowCanChatStep ? "chat" : "retrigger");
  }, [activeWorkflow?.id, activeWorkflowStep?.id, activeWorkflowCanChatStep]);

  const isHero =
    !activeWorkflow &&
    ((!active && pendingForCurrent.length === 0) ||
      (!activeGroup && messages.length === 0 && !requests.length));
  const timelineKey = view === "chat" && !isHero && !activeWorkflow
    ? JSON.stringify([activeGroup?.id, streamScope, selected])
    : undefined;
  const timeline = useTimelineFollow(timelineKey);

  const display = useCallback((id: string, g?: Group) => {
    setSelectedWorkflowId(undefined);
    setRightPanel((cur) => (cur === "workflow" ? undefined : cur));
    setSelected(id);
    setGroup(g);
    setStreamScope("room");
    setView("chat");
    setNewGroup(false);
    setHistory(undefined);
    setError("");
  }, []);

  const openWorkflowRun = useCallback(
    (run: WorkflowRun, focusStepId?: string, openTab: WorkflowInspectorTab = "step") => {
      setWorkspace(run.workspace);
      setCollapsedDirs((prev) => ({ ...prev, [run.workspace]: false }));
      setExpandedWorkflows((prev) => ({ ...prev, [run.id]: true }));
      setSelectedWorkflowId(run.id);
      const focusStep =
        focusStepId ??
        run.needs[0]?.stepId ??
        run.activeStepIds[0] ??
        run.workflow.steps[0]?.id ??
        "";
      setSelectedWorkflowStepId(focusStep);
      const round = focusStep ? latestRoundForStep(run, focusStep) : undefined;
      setSelected(round?.sessionId);
      setGroup(undefined);
      setView("chat");
      setNewGroup(false);
      setHistory(undefined);
      setWorkflowInspectorTab(openTab);
      setRightPanel("workflow");
      if (rightPanelWidth < 400) setRightPanelWidth(440);
      setError("");
    },
    [rightPanelWidth, setRightPanelWidth],
  );

  /** 进入全新聊天窗口（Hero 态），无需先落盘空会话即可直接开聊 */
  const startFreshChat = useCallback((targetWorkspace?: string, mode?: "chat" | "workflow") => {
    if (targetWorkspace) setWorkspace(targetWorkspace);
    setSelectedWorkflowId(undefined);
    setRightPanel((cur) => (cur === "workflow" ? undefined : cur));
    setSelected(undefined);
    setGroup(undefined);
    setStreamScope("room");
    setView("chat");
    setNewGroup(false);
    setHistory(undefined);
    if (mode) setHeroMode(mode);
    setError("");
    requestAnimationFrame(() => composerInput.current?.focus());
  }, []);

  async function runWorkflowAiPlan(promptText: string) {
    if (aiPlanning || !promptText.trim()) return;
    setAiPlanning(true);
    setAiPlanProblems([]);
    try {
      const res = await local<WorkflowPlanResult>({
        method: "workflow.plan",
        workspace: chosenWorkspace || undefined,
        prompt: promptText.trim(),
        currentWorkflow: aiPlanDraft ?? undefined,
        agent: draftChatAgent,
        model: draftSelection.model,
        addReview: aiPrefs.addReview,
        allowParallel: aiPrefs.allowParallel,
      });
      setAiPlanSummary(res.summary);
      if (res.workflow) {
        setAiPlanDraft(res.workflow);
        setAiPlanProblems([]);
        notify(t("AI 工作流蓝图已生成，可直接启动或继续微调"), "success");
      } else {
        setAiPlanProblems(res.problems.map((p) => `${p.at}: ${p.message}`));
      }
    } catch (err) {
      setAiPlanProblems([errorText(err)]);
    } finally {
      setAiPlanning(false);
    }
  }

  async function connectSshWorkspace(target: SshConnectInput) {
    const connected = await local<Workspace>({ method: "workspace.connectSsh", ...target });
    setConnectingWorkspace(connected);
    setCollapsedDirs((prev) => ({ ...prev, [connected.id]: false }));
    setShowArchived(false);
    setRightPanel(undefined);
    setSshDialogOpen(false);
    startFreshChat(connected.id);
    notify(t("已连接 {p0}", { p0: target.target }), "success");
  }

  const task = useCallback(async <T,>(run: () => Promise<T>) => {
    setError("");
    try {
      return await run();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    }
  }, []);

  const closeSidebarMenu = useCallback(() => setSidebarMenu(undefined), []);

  function openSidebarMenu(
    entry: SidebarEntry,
    trigger: HTMLButtonElement,
    x: number,
    y: number,
  ) {
    if (!deletingEntry.current) setSidebarMenu({ entry, trigger, x, y });
  }

  function sidebarEntryMenu(entry: SidebarEntry) {
    return {
      onContextMenu(event: ReactMouseEvent<HTMLButtonElement>) {
        event.preventDefault();
        openSidebarMenu(
          entry,
          event.currentTarget,
          event.clientX,
          event.clientY,
        );
      },
      onKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
        if (
          event.key !== "ContextMenu" &&
          !(event.shiftKey && event.key === "F10")
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        openSidebarMenu(entry, event.currentTarget, rect.left, rect.bottom);
      },
    };
  }

  function sidebarMore(entry: SidebarEntry) {
    return (
      <button
        type="button"
        className="ws-new-btn sidebar-more-btn"
        title={t("更多操作")}
        aria-label={t("{p0}的更多操作", { p0: entry.title })}
        aria-haspopup="menu"
        {...sidebarEntryMenu(entry)}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          openSidebarMenu(entry, event.currentTarget, rect.left, rect.bottom);
        }}
      >
        <MoreIcon size={15} />
      </button>
    );
  }

  async function runSidebarAction(entry: SidebarEntry, action: SidebarAction) {
    closeSidebarMenu();
    const { kind, id, path } = entry;
    switch (action) {
      case "new":
        startFreshChat(id);
        return;
      case "rename":
        setRenameEntry(entry);
        return;
      case "delete":
        await deleteSidebarEntry(entry);
        return;
    }
    try {
      switch (action) {
        case "open":
          await invoke("open_workspace_folder", { path });
          break;
        case "copy":
          await navigator.clipboard.writeText(path ?? id);
          notify(path ? t("已复制项目路径") : t("已复制 ID"), "success");
          break;
        case "pin":
          await local({ method: "entry.pin", kind, id, pinned: !entry.pinned });
          notify(entry.pinned ? t("已取消置顶") : t("已置顶"), "success");
          break;
        case "archive":
          if (kind === "workspace") return;
          await local({
            method: "entry.archive",
            kind,
            id,
            archived: !entry.archived,
          });
          notify(entry.archived ? t("已取消归档") : t("已移至归档会话"), "success");
          break;
      }
    } catch (e) {
      notify(errorText(e), "error");
    }
  }
  async function deleteSidebarEntry(entry: SidebarEntry) {
    if (deletingEntry.current) return;
    deletingEntry.current = true;
    const { kind, id, title } = entry;
    const action = t(sidebarDeleteLabels[kind]);
    try {
      const details =
        kind === "workspace"
          ? t("该项目在 CodexHUD 中的所有会话和群聊记录都会被删除。本地项目文件和 Agent 原生历史会保留。")
          : t("此操作会删除 CodexHUD 中的聊天记录，且无法撤销。");
      const accepted = await confirm(t("确定{p0}「{p1}」？\n\n{p2}", { p0: action, p1: title, p2: details }), {
        title: action,
        kind: "warning",
        okLabel: kind === "workspace" ? t("移除") : t("删除"),
        cancelLabel: t("取消"),
      });
      if (!accepted) return;

      const { sessionIds, groupIds } = await local<{
        sessionIds: string[];
        groupIds: string[];
      }>({
        method: "entry.delete",
        kind,
        id,
      });
      const removedSessions = new Set(sessionIds);
      const removedGroups = new Set(groupIds);
      setSelected((previous) =>
        previous && removedSessions.has(previous) ? undefined : previous,
      );
      setGroup((previous) =>
        previous && removedGroups.has(previous.id) ? undefined : previous,
      );
      if (kind === "workspace") {
        setWorkspace((previous) => (previous === id ? "" : previous));
        setHistory((previous) =>
          previous?.workspace === id ? undefined : previous,
        );
        setCollapsedDirs(({ [id]: removed, ...rest }) => rest);
      }
      setDraftMap((previous) => {
        const next = { ...previous };
        for (const session of sessionIds) delete next[`session:${session}`];
        for (const group of groupIds) delete next[`group:${group}`];
        if (kind === "workspace") delete next[`hero:${id}`];
        saveDraftMap(next);
        return next;
      });
      notify(t("{p0}成功", { p0: action }), "success");
    } catch (e) {
      notify(errorText(e), "error");
    } finally {
      deletingEntry.current = false;
    }
  }

  const addDirectory = useCallback(async (): Promise<string | undefined> => {
    return task(async () => {
      const path = await open({
        directory: true,
        multiple: false,
        title: t("添加项目工作目录"),
      });
      if (typeof path === "string") {
        const result = await local<{ id: string }>({
          method: "workspace.add",
          path,
        });
        // 添加项目目录后，自动选中该目录、立即刷新工作区列表并留在聊天窗口，随时开聊
        setWorkspace(result.id);
        setCollapsedDirs((prev) => ({ ...prev, [result.id]: false }));
        setSelected(undefined);
        setGroup(undefined);
        setView("chat");
        refreshState();
        notify(t("已添加项目目录"), "success");
        requestAnimationFrame(() => composerInput.current?.focus());
        return result.id;
      }
      return undefined;
    });
  }, [task, notify, refreshState]);

  const openHistory = useCallback(
    async (targetAgent: "codex" | "claude" = "codex") => {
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
    },
    [chosenWorkspace, addDirectory, task],
  );

  // 绑定用户可自定义的全部全局快捷键
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        renameEntry ||
        sshDialogOpen ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        (event.target instanceof Element && !!event.target.closest(".project-terminal-surface")) ||
        (event.target === composerInput.current && composingMessage.current)
      ) return;
      const kb = prefs.keybindings;
      if (matchesShortcut(event, kb.commandPalette)) {
        event.preventDefault();
        setPaletteOpen((v) => !v);
      } else if (matchesShortcut(event, kb.searchSessions)) {
        event.preventDefault();
        if (sidebarCollapsed) setSidebarCollapsed(false);
        requestAnimationFrame(() => searchInput.current?.focus());
      } else if (matchesShortcut(event, kb.newChat)) {
        event.preventDefault();
        startFreshChat();
      } else if (matchesShortcut(event, kb.toggleSidebar)) {
        event.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (matchesShortcut(event, kb.toggleGitPanel)) {
        event.preventDefault();
        if (gitWorkspace) {
          setView("chat");
          setRightPanel((panel) => panel === "git" ? undefined : "git");
        }
      } else if (matchesShortcut(event, kb.openSettings)) {
        event.preventDefault();
        setView((v) => (v === "settings" ? "chat" : "settings"));
      } else if (matchesShortcut(event, kb.toggleTheme)) {
        event.preventDefault();
        updatePrefs({ theme: nextQuickTheme(resolvedTheme) });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    prefs.keybindings,
    renameEntry,
    sshDialogOpen,
    sidebarCollapsed,
    gitWorkspace,
    resolvedTheme,
    startFreshChat,
    updatePrefs,
  ]);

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
      notify(t("已导入本地会话"), "success");
    });
    setBusy(false);
  }

  const groupAgentChoices = useMemo(() => {
    const byId = new Map(state.agents.map((info) => [info.id, info]));
    return agentsFor(state.agents).filter((agent) => {
      const info = byId.get(agent.id);
      return info ? info.enabled && info.supported : false;
    });
  }, [state.agents]);

  useEffect(() => {
    if (!newGroup) return;
    const allowed = new Set(groupAgentChoices.map((a) => a.id));
    setMembers((prev) => {
      const valid = prev.filter((id) => allowed.has(id));
      if (valid.length >= 2) return valid;
      const next = [...valid];
      for (const candidate of groupAgentChoices) {
        if (!next.includes(candidate.id)) next.push(candidate.id);
        if (next.length >= 2) break;
      }
      return next;
    });
  }, [newGroup, groupAgentChoices]);

  const activeGroupMembers = useMemo(() => {
    if (!activeGroup) return [];
    const list: Array<{
      sessionId: string;
      agent: AgentId;
      name: string;
      status: Session["status"];
    }> = [];
    for (const id of activeGroup.members) {
      const session = state.sessions.find((item) => item.id === id);
      if (!session) continue;
      list.push({
        sessionId: session.id,
        agent: session.agent,
        name: agentOf(session.agent).name,
        status: session.status,
      });
    }
    return list;
  }, [activeGroup, state.sessions]);

  useEffect(() => {
    setMentionMatch(null);
    setMentionIndex(0);
  }, [activeGroup?.id, selected]);

  const pendingAttachmentMentions = useMemo(
    () => attachmentMentionNames(pendingAttachments),
    [pendingAttachments],
  );

  // 拉取当前 Agent 与工作区的斜杠能力、Skills、Git 上下文和历史会话（对照 Kettu）
  useEffect(() => {
    let cancelled = false;
    void local<ComposerCatalogResult>({
      method: "composer.catalog",
      agent: currentAgent,
      workspace: chosenWorkspace || undefined,
      session: active?.id || undefined,
    })
      .then((res) => {
        if (!cancelled) setComposerCatalog(res);
      })
      .catch(() => {
        // 离线或尚未就绪时静默保留内置兜底
      });
    return () => {
      cancelled = true;
    };
  }, [currentAgent, chosenWorkspace, active?.id, local]);

  // 弹出 `@` 菜单时按需搜索工作区文件与目录（防抖 + 支持目录钻取）
  useEffect(() => {
    if (!mentionMatch || !chosenWorkspace || sshWorkspace) {
      setMentionFileEntries([]);
      setMentionFilesLoading(false);
      return;
    }
    let cancelled = false;
    setMentionFilesLoading(true);
    const timer = window.setTimeout(() => {
      void local<ComposerMentionSearchResult>({
        method: "composer.mentionSearch",
        workspace: chosenWorkspace,
        query: mentionMatch.query || undefined,
        dir: mentionBrowseDir || undefined,
        limit: 32,
      })
        .then((res) => {
          if (!cancelled) setMentionFileEntries(res.entries);
        })
        .catch(() => {
          if (!cancelled) setMentionFileEntries([]);
        })
        .finally(() => {
          if (!cancelled) setMentionFilesLoading(false);
        });
    }, mentionMatch.query ? 110 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [mentionMatch, mentionBrowseDir, chosenWorkspace, sshWorkspace, local]);

  const mentionCandidates = useMemo<DesktopMentionCandidate[]>(() => {
    if (!mentionMatch) return [];
    const q = mentionMatch.query.toLowerCase();
    const items: DesktopMentionCandidate[] = [];

    // 目录钻取模式下只展示当前目录文件与子目录
    if (mentionBrowseDir) {
      for (const entry of mentionFileEntries) {
        items.push({
          section: "file",
          kind: entry.kind,
          key: `file:${entry.path}`,
          insertText: entry.kind === "directory" ? `${entry.path}/` : entry.path,
          name: entry.name,
          path: entry.path,
        });
      }
      return items;
    }

    // 1. 待发送附件
    if (pendingAttachments.length > 0) {
      let imageOrdinal = 0;
      let fileOrdinal = 0;
      pendingAttachments.forEach((att, idx) => {
        const label = pendingAttachmentMentions[idx] ?? att.name;
        const ordinal = att.isImage ? ++imageOrdinal : ++fileOrdinal;
        const kindLabel = att.isImage
          ? t("图片{p0}", { p0: ordinal })
          : t("文件{p0}", { p0: ordinal });
        const indexTag = `${idx + 1}`;
        if (
          !q ||
          label.toLowerCase().includes(q) ||
          att.name.toLowerCase().includes(q) ||
          kindLabel.toLowerCase().includes(q) ||
          indexTag === q ||
          `#${indexTag}` === q ||
          (att.isImage && ("image".includes(q) || t("图片").includes(q))) ||
          (!att.isImage && ("file".includes(q) || t("文件").includes(q)))
        ) {
          items.push({
            section: "attachment",
            kind: "attachment",
            key: `att:${att.path}`,
            insertText: label,
            label,
            ordinal,
            isImage: att.isImage,
            previewDataUrl: att.previewDataUrl,
            path: att.path,
          });
        }
      });
    }

    // 2. 群聊成员
    if (activeGroup) {
      for (const member of activeGroupMembers) {
        if (
          !q ||
          member.name.toLowerCase().includes(q) ||
          member.agent.toLowerCase().includes(q)
        ) {
          items.push({
            section: "member",
            kind: "member",
            key: `member:${member.sessionId}`,
            insertText: member.name,
            label: member.name,
            agent: member.agent,
            status: member.status,
          });
        }
      }
      if (
        activeGroupMembers.length > 0 &&
        (!q ||
          "all".includes(q) ||
          t("所有人").includes(q) ||
          t("全体成员").includes(q))
      ) {
        items.push({
          section: "member",
          kind: "all",
          key: "__all__",
          insertText: t("所有人"),
          label: t("所有人"),
          count: activeGroupMembers.length,
        });
      }
    }

    // 3. 工作区文件与目录
    for (const entry of mentionFileEntries.slice(0, q ? 20 : 10)) {
      items.push({
        section: "file",
        kind: entry.kind,
        key: `file:${entry.path}`,
        insertText: entry.kind === "directory" ? `${entry.path}/` : entry.path,
        name: entry.name,
        path: entry.path,
      });
    }

    // 4. Git 上下文（未提交更改 + 最近提交）
    const gitCtx = composerCatalog?.gitContext;
    if (gitCtx) {
      if (
        !q ||
        "git:changes".includes(q) ||
        "changes".includes(q) ||
        "diff".includes(q) ||
        t("未提交更改").includes(q)
      ) {
        items.push({
          section: "git",
          kind: "git-changes",
          key: "git:changes",
          insertText: "git:changes",
          label: t("Git 未提交更改"),
          detail:
            gitCtx.changedCount > 0
              ? t("{p0} · {p1} 个改动文件", {
                  p0: gitCtx.branch,
                  p1: gitCtx.changedCount,
                })
              : t("{p0} · 工作区干净", { p0: gitCtx.branch }),
        });
      }
      for (const commit of gitCtx.recentCommits.slice(0, q ? 6 : 3)) {
        const token = `git:${commit.shortOid}`;
        if (
          !q ||
          token.toLowerCase().includes(q) ||
          commit.subject.toLowerCase().includes(q) ||
          "commit".includes(q)
        ) {
          items.push({
            section: "git",
            kind: "git-commit",
            key: token,
            insertText: token,
            label: `@${token}`,
            detail: commit.subject,
          });
        }
      }
    }

    // 5. 已安装 Skills（全局与项目）
    for (const skill of composerCatalog?.skills ?? []) {
      if (
        !q ||
        skill.name.toLowerCase().includes(q) ||
        skill.description.toLowerCase().includes(q) ||
        "skill".includes(q)
      ) {
        items.push({
          section: "skill",
          kind: "skill",
          key: `skill:${skill.name}`,
          insertText: skill.name,
          name: skill.name,
          description: skill.description,
          scope: skill.scope,
        });
      }
    }

    // 6. 历史会话上下文引用
    for (const sess of (composerCatalog?.sessions ?? []).slice(0, q ? 8 : 4)) {
      if (
        !q ||
        sess.title.toLowerCase().includes(q) ||
        sess.agent.toLowerCase().includes(q) ||
        "session".includes(q) ||
        t("会话").includes(q)
      ) {
        items.push({
          section: "session",
          kind: "session",
          key: `sess:${sess.id}`,
          insertText: `session:${sess.id}`,
          id: sess.id,
          title: sess.title,
          agent: sess.agent,
          status: sess.status,
        });
      }
    }

    return items;
  }, [
    activeGroup,
    activeGroupMembers,
    composerCatalog,
    mentionBrowseDir,
    mentionFileEntries,
    mentionMatch,
    pendingAttachments,
    pendingAttachmentMentions,
  ]);

  const syncComposerPopoversAtCursor = useCallback(
    (value: string, cursor: number) => {
      const mHit = detectMentionAtCursor(value, cursor);
      if (mHit) {
        setMentionMatch(mHit);
        setMentionIndex(0);
        setSlashMatch(null);
        return;
      }
      setMentionMatch(null);
      setMentionBrowseDir("");
      if (prefs.slashCommands) {
        const sHit = detectSlashAtCursor(value, cursor);
        setSlashMatch(sHit);
        setSlashIndex(0);
      } else {
        setSlashMatch(null);
      }
    },
    [prefs.slashCommands],
  );

  const syncMentionAtCursor = syncComposerPopoversAtCursor;

  const insertAttachmentMention = useCallback(
    (label: string) => {
      const el = composerInput.current;
      const start = el?.selectionStart ?? draft.length;
      const end = el?.selectionEnd ?? start;
      const before = draft.slice(0, start);
      const after = draft.slice(end);
      const needLeadingSpace =
        before.length > 0 && !/[\s(\[{（【]$/u.test(before);
      const inserted = `${needLeadingSpace ? " " : ""}@${label} `;
      const nextDraft = `${before}${inserted}${after}`;
      const nextCursor = start + inserted.length;
      updateDraft(nextDraft);
      setMentionMatch(null);
      setMentionIndex(0);
      requestAnimationFrame(() => {
        const input = composerInput.current;
        if (!input) return;
        input.focus();
        input.setSelectionRange(nextCursor, nextCursor);
      });
    },
    [draft, updateDraft],
  );

  const applyMentionChoice = useCallback(
    (insertText: string) => {
      if (!mentionMatch) return;
      const inserted = `@${insertText} `;
      const nextDraft = `${draft.slice(0, mentionMatch.start)}${inserted}${draft.slice(mentionMatch.end)}`;
      const nextCursor = mentionMatch.start + inserted.length;
      updateDraft(nextDraft);
      setMentionMatch(null);
      setMentionBrowseDir("");
      setMentionIndex(0);
      requestAnimationFrame(() => {
        const el = composerInput.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
    },
    [draft, mentionMatch, updateDraft],
  );

  async function createRoom(e: FormEvent) {
    e.preventDefault();
    if (members.length < 2) {
      setError(t("请至少选择 2 个已启用的 Agent 加入群聊。"));
      return;
    }
    let ws = chosenWorkspace;
    if (!ws) {
      ws = (await addDirectory()) ?? "";
      if (!ws) return;
    }
    const defaultTitle = members
      .slice(0, 3)
      .map((id) => agentOf(id).name)
      .join(" · ");
    const title = roomTitle.trim() || defaultTitle || t("多 Agent 群聊");
    await task(async () => {
      const result = await local<{ id: string; members: string[] }>({
        method: "group.create",
        workspace: ws,
        title,
        members,
      });
      display(result.members[0], {
        ...result,
        title,
        workspace: ws,
      });
      setStreamScope("room");
      setNewGroup(false);
      setRoomTitle("");
      requestAnimationFrame(() => composerInput.current?.focus());
    });
  }

  // 斜杠指令候选列表（合并模型/Agent 能力、Skills 与应用快捷，对照 Kettu）
  const slashMatches = useMemo<DesktopSlashEntry[]>(() => {
    if (!prefs.slashCommands || !slashMatch) return [];
    const q = slashMatch.query;
    const isLeading = slashMatch.start === 0;
    const all: DesktopSlashEntry[] = [];
    const seen = new Set<string>();

    // 1. Agent 原生能力 + Skills（来自 composer.catalog）
    for (const cmd of composerCatalog?.commands ?? []) {
      if (!isLeading && !cmd.stackable && cmd.group !== "skill") continue;
      const key = `${cmd.source}:${cmd.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(cmd);
    }

    // 2. 应用本地快捷命令（仅在输入开头展示）
    if (isLeading) {
      for (const localCmd of SLASH_COMMANDS) {
        const name = localCmd.cmd.replace(/^\/+/, "");
        all.push({
          name,
          description: `${t(localCmd.label)} — ${t(localCmd.description)}`,
          group: "app",
          source: "app",
          localAction: localCmd.cmd,
        });
      }
    }

    if (!q) return all;
    return all.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q),
    );
  }, [prefs.slashCommands, slashMatch, composerCatalog]);

  const runSlashCommand = useCallback(
    (cmd: string): boolean => {
      switch (cmd) {
        case "/new":
          updateDraft("");
          setSlashMatch(null);
          startFreshChat();
          return true;
        case "/clear":
          updateDraft("");
          setSlashMatch(null);
          notify(t("已清空草稿"), "info");
          return true;
        case "/git":
          updateDraft("");
          setSlashMatch(null);
          if (chosenWorkspace)
            setRightPanel((panel) => (panel === "git" ? undefined : "git"));
          else notify(t("请先选择一个项目目录"), "info");
          return true;
        case "/group":
          updateDraft("");
          setSlashMatch(null);
          setView("chat");
          setHistory(undefined);
          setNewGroup(true);
          return true;
        case "/history":
          updateDraft("");
          setSlashMatch(null);
          void openHistory(currentAgent === "claude" ? "claude" : "codex");
          return true;
        case "/usage":
          updateDraft("");
          setSlashMatch(null);
          setSettingsTab("usage");
          setView("settings");
          return true;
        case "/settings":
          updateDraft("");
          setSlashMatch(null);
          setView("settings");
          return true;
        default:
          return false;
      }
    },
    [
      updateDraft,
      startFreshChat,
      chosenWorkspace,
      notify,
      openHistory,
      currentAgent,
    ],
  );

  const applySlashChoice = useCallback(
    (item: DesktopSlashEntry) => {
      if (item.localAction && runSlashCommand(item.localAction)) {
        return;
      }
      if (!slashMatch) return;
      const inserted = `/${item.name} `;
      const nextDraft = `${draft.slice(0, slashMatch.start)}${inserted}${draft.slice(slashMatch.end)}`;
      const nextCursor = slashMatch.start + inserted.length;
      updateDraft(nextDraft);
      setSlashMatch(null);
      setSlashIndex(0);
      requestAnimationFrame(() => {
        const el = composerInput.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(nextCursor, nextCursor);
      });
    },
    [draft, slashMatch, runSlashCommand, updateDraft],
  );

  /**
   * 统一发送逻辑（参考 codex-host）：
   * - 支持斜杠指令直接触发；
   * - 如果尚未创建会话（Hero 态），自动确保有工作目录 -> 按当前所选 Agent/Model/Effort 创建会话 -> 立即发送；
   * - 如果已有群聊或单聊，直接向当前会话发送。
   */
  function send(e: FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    const rawText = draft.trim();
    const attachmentCount = pendingAttachments.length;
    const text =
      attachmentCount > 0
        ? formatPromptWithAttachments(rawText, pendingAttachments)
        : rawText;

    // 右侧唯一工作流输入框：「重跑此步」或「追加说明」模式直接触发工作流指令
    if (
      showWorkflowInspector &&
      activeWorkflow &&
      activeWorkflowStep &&
      (effectiveWorkflowComposerMode === "retrigger" ||
        effectiveWorkflowComposerMode === "note")
    ) {
      if (!text) return;
      updateDraft("");
      setPendingAttachments([]);
      const mode = effectiveWorkflowComposerMode;
      void task(async () => {
        if (mode === "note") {
          await local({
            method: "workflow.note",
            runId: activeWorkflow.id,
            text,
          });
          refreshState();
          notify(t("已追加工作流全局说明"), "success");
        } else {
          await local({
            method: "workflow.respond",
            runId: activeWorkflow.id,
            stepId: activeWorkflowStep.id,
            action: "retrigger",
            text,
          });
          setWorkflowComposerMode("chat");
          refreshState();
          notify(
            t("已携带新指令重新触发「{p0}」", { p0: activeWorkflowStep.name }),
            "success",
          );
        }
      });
      return;
    }

    // 人工输入型工作流节点：直接在右侧最下方原聊天输入框回车/点发送，即提交选项与内容并推进工作流
    if (isWorkflowInputNeed && activeWorkflow && activeWorkflowNeed) {
      const choice = workflowNeedChoices[activeWorkflowNeedKey] || undefined;
      const outcome =
        workflowNeedOutcomes[activeWorkflowNeedKey] ??
        activeWorkflowNeed.outcome ??
        activeWorkflowNeed.outcomes?.[0] ??
        undefined;
      if (!text && !choice && activeWorkflowStep?.input?.required) {
        notify(t("请先选择一个选项或输入回复内容"), "error");
        return;
      }
      updateDraft("");
      setPendingAttachments([]);
      void task(async () => {
        await local({
          method: "workflow.respond",
          runId: activeWorkflow.id,
          stepId: activeWorkflowNeed.stepId,
          action: "submit_input",
          text,
          choice,
          outcome,
        });
        refreshState();
        notify(t("已提交并进入下一步"), "success");
      });
      return;
    }

    if (
      pendingAttachments.length === 0 &&
      prefs.slashCommands &&
      rawText.startsWith("/") &&
      !rawText.includes(" ")
    ) {
      if (runSlashCommand(rawText.toLowerCase())) return;
    }
    if (canQueueWhileRunning && stopSession) {
      const sid = stopSession.id;
      const preview =
        rawText.replace(/\s+/g, " ").trim() ||
        pendingAttachments.map((a) => a.name).join("、");
      setQueuedBySession((prev) => ({
        ...prev,
        [sid]: [
          ...(prev[sid] ?? []),
          {
            id: `queued-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            text,
            preview,
            attachmentCount,
            createdAt: Date.now(),
          },
        ],
      }));
      manualStopSessionsRef.current.delete(sid);
      setQueuePausedReason((prev) => ({ ...prev, [sid]: null }));
      updateDraft("");
      setPendingAttachments([]);
      return;
    }
    void submitMessage(text, true);
  }

  async function submitMessage(
    text: string,
    clearDraft = false,
    targetSessionId?: string,
    replaceMessageId?: string,
  ): Promise<boolean> {
    if (!text || (!targetSessionId && messageSendingLocked) || sendingMessage.current) return false;
    const validReplaceId =
      replaceMessageId && !replaceMessageId.startsWith("optimistic-")
        ? replaceMessageId
        : undefined;
    sendingMessage.current = true;
    const effectiveSid = targetSessionId ?? selected;
    if (effectiveSid) {
      manualStopSessionsRef.current.delete(effectiveSid);
    }
    const isCurrentChatTarget =
      (!targetSessionId && Boolean(activeGroup)) ||
      !targetSessionId ||
      targetSessionId === selected;
    if (isCurrentChatTarget) {
      timeline.jumpToBottom();
    }
    setBusy(true);
    let optimisticId: string | undefined;
    const addOptimistic = (targetKey: string) => {
      const id = `optimistic-user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      optimisticId = id;
      setPendingUserMessages((prev) => [
        ...prev,
        {
          targetKey,
          message: {
            id,
            role: "user",
            text,
            createdAt: Date.now(),
          },
        },
      ]);
      if (isCurrentChatTarget) {
        timeline.jumpToBottom();
      }
    };
    const removeOptimistic = () => {
      if (!optimisticId) return;
      const targetId = optimisticId;
      optimisticId = undefined;
      setPendingUserMessages((prev) =>
        prev.filter((entry) => entry.message.id !== targetId),
      );
    };
    try {
      const accepted = await task(async () => {
        if (!targetSessionId && activeGroup) {
          if (!validReplaceId) {
            addOptimistic(`group:${activeGroup.id}`);
          }
          try {
            const result = await local<{
              accepted: number;
              failed: { agent: AgentId; error: string }[];
            }>({
              method: "group.send",
              group: activeGroup.id,
              text,
              ...(validReplaceId ? { replaceMessageId: validReplaceId } : {}),
            });
            if (result.accepted && clearDraft) {
              updateDraft("");
              setPendingAttachments([]);
            }
            if (!result.accepted) {
              removeOptimistic();
            }
            if (result.failed.length)
              setError(
                result.failed
                  .map((x) => `${agentOf(x.agent).name}: ${x.error}`)
                  .join("\n"),
              );
            refreshState();
            return result.accepted > 0;
          } catch (err) {
            removeOptimistic();
            throw err;
          }
        }

        let sessionId = targetSessionId ?? selected;
        if (!sessionId && heroMode === "workflow") {
          let ws = chosenWorkspace;
          if (!ws) {
            ws = (await addDirectory()) ?? "";
            if (!ws) return false;
          }
          if (workflowSelection?.kind === "ai" && !aiPlanDraft) {
            await runWorkflowAiPlan(text);
            if (clearDraft) updateDraft("");
            return true;
          }
          const chosenWorkflow =
            workflowSelection?.kind === "ai"
              ? aiPlanDraft
              : workflowSelection?.kind === "library"
                ? workflowTemplates.find((tpl) => tpl.id === workflowSelection.workflowId)
                : workflowTemplates[0];
          if (!chosenWorkflow) {
            throw new Error("请先选择一个工作流模板或由 AI 生成工作流蓝图");
          }
          const started = await local<{ run: WorkflowRun }>({
            method: "workflow.start",
            workspace: ws,
            workflow: chosenWorkflow,
            prompt: text,
            defaultPick: {
              agent: draftChatAgent,
              model: draftSelection.model,
              effort: currentEffort,
            },
            stepPicks: workflowStepPicks,
          });
          if (clearDraft) {
            updateDraft("");
            setPendingAttachments([]);
          }
          setOptimisticWorkflow(started.run);
          openWorkflowRun(started.run);
          refreshState();
          return true;
        }

        if (!sessionId) {
          let ws = chosenWorkspace;
          if (!ws) {
            ws = (await addDirectory()) ?? "";
            if (!ws) return false;
          }
          const created = await local<{ id: string }>({
            method: "session.create",
            workspace: ws,
            agent: draftChatAgent,
            model: draftSelection.model,
            effort: currentEffort,
          });
          sessionId = created.id;
          setSelected(sessionId);
          setGroup(undefined);
        }

        if (!validReplaceId) {
          addOptimistic(`session:${sessionId}`);
        }
        try {
          await local({
            method: "send",
            session: sessionId,
            text,
            ...(validReplaceId ? { replaceMessageId: validReplaceId } : {}),
          });
          if (clearDraft) {
            updateDraft("");
            setPendingAttachments([]);
          }
          refreshState();
          return true;
        } catch (err) {
          removeOptimistic();
          throw err;
        }
      });
      return accepted === true;
    } finally {
      sendingMessage.current = false;
      setBusy(false);
    }
  }

  async function sendQueuedNow(
    sessionId: string,
    item: { id: string; text: string; preview: string; attachmentCount: number; createdAt: number },
  ) {
    if (steeringQueueId || sendingMessage.current) return;
    setSteeringQueueId(item.id);
    try {
      const targetSession = stateRef.current.sessions.find((s) => s.id === sessionId);
      const isRunningNow =
        targetSession?.status === "running" || targetSession?.status === "waiting";
      if (isRunningNow) {
        manualStopSessionsRef.current.add(sessionId);
        await task(() => local({ method: "stop", session: sessionId }));
        // 等待当前轮次安全中止释放（最多 6 秒）
        const deadline = Date.now() + 6_000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 120));
          try {
            const snap = await local<State>({ method: "state", session: sessionId });
            const cur = snap.sessions.find((s) => s.id === sessionId);
            if (!cur || (cur.status !== "running" && cur.status !== "waiting")) {
              break;
            }
          } catch {
            break;
          }
        }
        manualStopSessionsRef.current.delete(sessionId);
      }
      setQueuedBySession((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).filter((entry) => entry.id !== item.id),
      }));
      setQueuePausedReason((prev) => ({ ...prev, [sessionId]: null }));
      const ok = await submitMessage(item.text, false, sessionId);
      if (!ok) {
        // 发送失败则放回队首避免丢消息
        setQueuedBySession((prev) => ({
          ...prev,
          [sessionId]: [item, ...(prev[sessionId] ?? [])],
        }));
        setQueuePausedReason((prev) => ({ ...prev, [sessionId]: "failed" }));
      }
    } finally {
      setSteeringQueueId(null);
    }
  }

  function removeQueuedItem(sessionId: string, itemId: string) {
    setQueuedBySession((prev) => {
      const nextList = (prev[sessionId] ?? []).filter((entry) => entry.id !== itemId);
      if (nextList.length === 0) {
        setQueuePausedReason((p) => ({ ...p, [sessionId]: null }));
      }
      return { ...prev, [sessionId]: nextList };
    });
  }

  function editQueuedItem(
    sessionId: string,
    item: { id: string; text: string },
  ) {
    const parsed = parsePromptAttachments(item.text);
    const body = parsed.body || item.text;
    removeQueuedItem(sessionId, item.id);
    updateDraft(draft.trim() ? `${draft.trimEnd()}\n${body}` : body);
    requestAnimationFrame(() => composerInput.current?.focus());
  }

  // 对照 codex-host：当运行中的会话自然完成（running/waiting -> idle）时自动按 FIFO 发送下一条排队消息；
  // 若被手动中止或运行失败，则暂停自动出队并保留队列供用户点击引导/立即发送。
  useEffect(() => {
    const prevMap = prevSessionStatusesRef.current;
    const nextMap = new Map<string, Session["status"]>();
    for (const s of state.sessions) {
      nextMap.set(s.id, s.status);
      const prevStatus = prevMap.get(s.id);
      const wasBusy = prevStatus === "running" || prevStatus === "waiting";
      const isBusy = s.status === "running" || s.status === "waiting";
      // 只要会话离开运行态，无论当前队列是否为空，都必须消费清理手动停止标记，避免残留到下一轮正常任务
      const wasManualStop =
        wasBusy && !isBusy ? manualStopSessionsRef.current.delete(s.id) : false;
      const queued = queuedBySession[s.id];
      if (!queued || queued.length === 0) continue;

      if (wasBusy && !isBusy) {
        if (wasManualStop) {
          setQueuePausedReason((prev) => ({ ...prev, [s.id]: "interrupted" }));
          continue;
        }
        if (s.status === "failed") {
          setQueuePausedReason((prev) => ({ ...prev, [s.id]: "failed" }));
          continue;
        }
      }

      if (
        s.status === "idle" &&
        !queuePausedReason[s.id] &&
        !drainingQueueSessionsRef.current.has(s.id) &&
        !steeringQueueId
      ) {
        const head = queued[0];
        if (head) {
          drainingQueueSessionsRef.current.add(s.id);
          setQueuedBySession((prev) => ({
            ...prev,
            [s.id]: (prev[s.id] ?? []).filter((entry) => entry.id !== head.id),
          }));
          void submitMessage(head.text, false, s.id)
            .then((ok) => {
              if (!ok) {
                setQueuedBySession((prev) => ({
                  ...prev,
                  [s.id]: [head, ...(prev[s.id] ?? [])],
                }));
                setQueuePausedReason((prev) => ({ ...prev, [s.id]: "failed" }));
              }
            })
            .finally(() => {
              drainingQueueSessionsRef.current.delete(s.id);
            });
        }
      }
    }
    prevSessionStatusesRef.current = nextMap;
  }, [state.sessions, queuedBySession, queuePausedReason, steeringQueueId]);

  async function handleSelectModel(
    next: { agent: AgentId; model: string; effort?: ReasoningEffort },
    handoff?: boolean,
  ) {
    if (active) {
      const changedModel = next.agent !== active.agent || next.model !== active.model;
      const result = await task(() =>
        local<{ accepted: boolean }>({
          method: "session.switchModel",
          session: active.id,
          ...next,
          handoff: handoff ?? (changedModel && prefs.autoHandoffContext),
        }),
      );
      if (!result?.accepted) return false;
    }
    if (sshWorkspace && workbenchWorkspace) {
      setSshModelChoices((prev) => ({ ...prev, [workbenchWorkspace.id]: { model: next.model, effort: next.effort } }));
    } else {
      persistLastAgent(next.agent);
      rememberSelection(next.agent, next.model, next.effort);
    }
    return true;
  }

  async function handleToggleStar(agent: AgentId, model: string, starred: boolean) {
    await task(() => local({ method: "models.star", agent, model, starred }));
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
      } else if (SETTINGS_SECTIONS.some((sec) => sec.id === tab)) {
        setSettingsTab(tab as SettingsSectionId);
        setView("settings");
      }
    });
    return () => {
      void unlistenSession.then((off) => off());
      void unlistenView.then((off) => off());
    };
  }, []);

  const archivedCount =
    state.sessions.filter((s) => s.archived && !s.group && !s.workflowRun).length +
    state.groups.filter((g) => g.archived).length;
  const { listedEntries, flatEntries } = useMemo(() => {
    const listedSessions = state.sessions.filter(
      (s) =>
        !s.group &&
        !s.workflowRun &&
        Boolean(s.archived) === showArchived &&
        `${s.title} ${agentOf(s.agent).name}`.toLocaleLowerCase().includes(search),
    );
    const listedGroups = state.groups.filter(
      (g) =>
        Boolean(g.archived) === showArchived && g.title.toLocaleLowerCase().includes(search),
    );
    const listedEntries = [...listedGroups, ...listedSessions].sort(pinnedFirst);
    const activity = new Map<string, number>();
    for (const session of state.sessions) {
      if (session.workflowRun) continue;
      const id = session.group ?? session.id;
      activity.set(id, Math.max(activity.get(id) ?? 0, session.updatedAt));
    }
    const flatEntries = [...listedEntries].sort(
      (a, b) =>
        pinnedFirst(a, b) ||
        (activity.get(b.id) ?? 0) - (activity.get(a.id) ?? 0),
    );
    return { listedEntries, flatEntries };
  }, [search, showArchived, state.groups, state.sessions]);

  const listedWorkflows = useMemo(
    () =>
      (state.workflows ?? []).filter(
        (w) =>
          Boolean(w.archived) === showArchived &&
          `${w.title} ${w.workflow.name}`.toLocaleLowerCase().includes(search),
      ),
    [state.workflows, showArchived, search],
  );

  const sortedWorkspaces = useMemo(() => {
    const list = [...workspaceChoices];
    if (prefs.projectSortOrder === "name") {
      return list.sort(
        (a, b) => pinnedFirst(a, b) || a.name.localeCompare(b.name),
      );
    }
    const latestMap = new Map<string, number>();
    for (const s of state.sessions) {
      const prev = latestMap.get(s.workspace) ?? 0;
      if (s.updatedAt > prev) latestMap.set(s.workspace, s.updatedAt);
    }
    return list.sort(
      (a, b) =>
        pinnedFirst(a, b) ||
        (latestMap.get(b.id) ?? 0) - (latestMap.get(a.id) ?? 0),
    );
  }, [workspaceChoices, state.sessions, prefs.projectSortOrder]);

  const workingSessions = state.sessions.filter(
    (s) =>
      !s.group &&
      !s.workflowRun &&
      !s.archived &&
      (s.status === "running" || s.status === "waiting"),
  );

  function renderSidebarWorkflowRow(wf: WorkflowRun, layout: "tree" | "flat") {
    const stats = workflowProgressStats(wf);
    const isSelectedWf = wf.id === selectedWorkflowId;
    const isExpanded = Boolean(expandedWorkflows[wf.id]);
    const workspaceName =
      layout === "flat"
        ? state.workspaces.find((w) => w.id === wf.workspace)?.name
        : undefined;
    // 展示已执行/已激活/待处理的步骤子会话（对照 Kettu 左侧项目树展开子步骤）
    const startedSteps = wf.workflow.steps
      .map((step, index) => ({
        step,
        index,
        round: latestRoundForStep(wf, step.id),
        state: stepStateInRun(wf, step.id),
      }))
      .filter((item) => item.round || item.state !== "pending");

    return (
      <div className="wf-sidebar-group" key={`wf:${wf.id}`}>
        <div className="sidebar-entry-row wf-sidebar-parent-row">
          <button
            type="button"
            className="wf-sidebar-chevron-btn"
            aria-label={isExpanded ? t("折叠工作流步骤") : t("展开工作流步骤")}
            aria-expanded={isExpanded}
            onClick={(e) => {
              e.stopPropagation();
              setExpandedWorkflows((prev) => ({ ...prev, [wf.id]: !prev[wf.id] }));
            }}
          >
            <ChevronRightIcon
              size={11}
              className={`ws-chevron ${isExpanded ? "is-open" : ""}`}
            />
          </button>
          <button
            type="button"
            title={`${wf.title} · ${wf.workflow.name}`}
            className={`side-item wf-sidebar-parent-btn ${layout === "tree" ? "tree-item" : ""} ${isSelectedWf ? "selected" : ""}`}
            onClick={() => openWorkflowRun(wf)}
          >
            <WorkflowProgressRing run={wf} size={14} />
            <span className="working-item-copy">
              <span className="side-item-label">{wf.title}</span>
              {workspaceName && <small>{workspaceName}</small>}
            </span>
            <span className="wf-sidebar-count">
              {stats.done}/{stats.total}
            </span>
            {(wf.status === "needs_you" || wf.status === "failed") && (
              <span className={`wf-sidebar-alert is-${wf.status}`} aria-hidden="true">
                △
              </span>
            )}
            {wf.status === "running" && (
              <i className="status running" aria-hidden="true" />
            )}
          </button>
        </div>

        {isExpanded && (
          <div className="wf-sidebar-steps">
            {startedSteps.length === 0 ? (
              <span className="wf-sidebar-steps-empty">{t("等待首个步骤启动…")}</span>
            ) : (
              startedSteps.map(({ step, index, round, state: st }) => {
                const isStepSelected =
                  isSelectedWf && selectedWorkflowStepId === step.id;
                const pick = round?.agent
                  ? { agent: round.agent }
                  : wf.stepPicks[step.id] ?? wf.defaultPick;
                const stepSession = round?.sessionId
                  ? state.sessions.find((s) => s.id === round.sessionId)
                  : undefined;
                const subtitle =
                  stepSession?.lastReply ||
                  round?.note ||
                  (st === "running" ? t("进行中…") : "");
                return (
                  <button
                    key={`${wf.id}:${step.id}`}
                    type="button"
                    title={`${workflowStepPrefix(step, index)} ${step.name}`}
                    className={`side-item wf-sidebar-step-item ${isStepSelected ? "selected" : ""}`}
                    onClick={() => openWorkflowRun(wf, step.id, "step")}
                  >
                    <span className="wf-sidebar-step-icon">
                      {step.mode === "input" ? (
                        <HumanStepIcon size={12} />
                      ) : pick ? (
                        <Mark id={pick.agent} />
                      ) : (
                        <GitBranchIcon size={12} />
                      )}
                    </span>
                    <span className="wf-sidebar-step-copy">
                      <span className="wf-sidebar-step-title">
                        {workflowStepPrefix(step, index)} {step.name}
                      </span>
                      {subtitle ? (
                        <small className="wf-sidebar-step-sub">{subtitle}</small>
                      ) : null}
                    </span>
                    {(st === "needs_you" || st === "failed") && (
                      <span className={`wf-sidebar-alert is-${st}`} aria-hidden="true">
                        △
                      </span>
                    )}
                    {st === "running" && (
                      <i className="status running" aria-hidden="true" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  }

  function renderSidebarRow(
    item: Session | Group,
    layout: "tree" | "flat" | "working",
  ) {
    const isGroup = "members" in item;
    const entry: SidebarEntry = {
      kind: isGroup ? "group" : "session",
      id: item.id,
      title: item.title,
      pinned: item.pinned,
      archived: item.archived,
    };
    const isSelected = isGroup
      ? item.id === activeGroup?.id
      : item.id === selected;
    const workspaceName =
      layout !== "tree"
        ? state.workspaces.find((w) => w.id === item.workspace)?.name
        : undefined;
    return (
      <div className="sidebar-entry-row" key={item.id}>
        <button
          type="button"
          title={item.title}
          className={`side-item ${layout === "tree" ? "tree-item" : layout === "working" ? "working-item" : ""} ${isSelected ? "selected" : ""}`}
          {...sidebarEntryMenu(entry)}
          onClick={() => {
            setWorkspace(item.workspace);
            if (isGroup) display(item.members[0], item);
            else display(item.id);
          }}
        >
          {isGroup ? (
            <UsersIcon size={13} className="side-item-icon" />
          ) : (
            <Mark id={item.agent} />
          )}
          <span className="working-item-copy">
            <span className="side-item-label">{item.title}</span>
            {workspaceName && <small>{workspaceName}</small>}
          </span>
          {item.pinned && <PinIcon className="sidebar-pin" size={12} />}
          {!isGroup && item.status !== "idle" && (
            <i className={`status ${item.status}`} aria-hidden="true" />
          )}
        </button>
        {sidebarMore(entry)}
      </div>
    );
  }
  // 命令面板动作集
  const paletteActions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: "cmd:new-chat",
        title: t("新建对话"),
        subtitle: t("返回 Hero 界面直接向 Agent 提问"),
        group: t("快捷操作"),
        shortcut: prefs.keybindings.newChat,
        icon: <PlusIcon size={14} />,
        run: () => startFreshChat(),
      },
      {
        id: "cmd:add-dir",
        title: t("添加项目工作目录"),
        subtitle: t("选择本地文件夹加入侧边栏项目树"),
        group: t("快捷操作"),
        icon: <FolderIcon size={14} />,
        run: () => void addDirectory(),
      },
      {
        id: "cmd:new-group",
        title: t("新建多 Agent 群聊"),
        subtitle: t("组合多个 Agent 在同一项目协作"),
        group: t("快捷操作"),
        icon: <UsersIcon size={14} />,
        run: () => {
          setView("chat");
          setHistory(undefined);
          setNewGroup(true);
        },
      },
      {
        id: "cmd:import-history",
        title: t("导入本地 CLI 历史会话"),
        subtitle: t("读取 Codex / Claude Code 本地历史记录"),
        group: t("快捷操作"),
        icon: <HistoryIcon size={14} />,
        run: () =>
          void openHistory(currentAgent === "claude" ? "claude" : "codex"),
      },
      {
        id: "cmd:toggle-git",
        title: showChanges ? t("关闭 Git 变更面板") : t("打开 Git 变更面板"),
        subtitle: t("查看当前工作目录文件状态与代码 Diff"),
        group: t("快捷操作"),
        shortcut: prefs.keybindings.toggleGitPanel,
        icon: <GitBranchIcon size={14} />,
        run: () => {
          if (gitWorkspace) {
            setView("chat");
            setRightPanel((panel) => panel === "git" ? undefined : "git");
          } else {
            notify(t("请先添加并选择一个项目目录"), "info");
          }
        },
      },
      {
        id: "cmd:toggle-theme",
        title:
          resolvedTheme === "dark"
            ? t("切换浅色外观")
            : resolvedTheme === "light"
              ? t("切换液态玻璃外观 (macOS 26)")
              : t("切换深色外观"),
        group: t("外观与视图"),
        shortcut: prefs.keybindings.toggleTheme,
        icon:
          resolvedTheme === "dark" ? (
            <SunIcon size={14} />
          ) : resolvedTheme === "light" ? (
            <GlassIcon size={14} />
          ) : (
            <MoonIcon size={14} />
          ),
        run: () => updatePrefs({ theme: nextQuickTheme(resolvedTheme) }),
      },
      {
        id: "cmd:theme-glass",
        title:
          resolvedTheme === "glass"
            ? t("退出液态玻璃外观")
            : t("开启苹果 26 液态玻璃外观（主界面 + 灵动岛）"),
        group: t("外观与视图"),
        icon: <GlassIcon size={14} />,
        run: () =>
          updatePrefs({
            theme: resolvedTheme === "glass" ? "dark" : "glass",
          }),
      },
      {
        id: "cmd:toggle-sidebar",
        title: sidebarCollapsed ? t("展开侧边栏") : t("折叠侧边栏"),
        group: t("外观与视图"),
        shortcut: prefs.keybindings.toggleSidebar,
        icon: <SidebarToggleIcon size={14} />,
        run: () => setSidebarCollapsed((v) => !v),
      },
    ];

    for (const sec of SETTINGS_SECTIONS) {
      const Icon = sec.icon;
      list.push({
        id: `settings:${sec.id}`,
        title: t("设置 · {p0}", { p0: t(sec.title) }),
        subtitle: t(sec.description),
        group: t("设置直达"),
        keywords: sec.keywords,
        icon: <Icon size={14} />,
        run: () => {
          setSettingsTab(sec.id);
          setView("settings");
        },
      });
    }

    for (const ws of sortedWorkspaces) {
      list.push({
        id: `ws:${ws.id}`,
        title: ws.name,
        subtitle: ws.path,
        group: t("项目目录"),
        icon: <FolderIcon size={14} />,
        run: () => startFreshChat(ws.id),
      });
    }

    for (const s of state.sessions.filter((x) => !x.group).slice(0, 12)) {
      list.push({
        id: `session:${s.id}`,
        title: s.title,
        subtitle: `${agentOf(s.agent).name} · ${statusLabel(s.status)}`,
        group: t("近期会话"),
        icon: <Mark id={s.agent} />,
        run: () => {
          setWorkspace(s.workspace);
          display(s.id);
        },
      });
    }

    return list;
  }, [
    prefs.keybindings,
    startFreshChat,
    addDirectory,
    openHistory,
    currentAgent,
    showChanges,
    chosenWorkspace,
    notify,
    resolvedTheme,
    updatePrefs,
    sidebarCollapsed,
    sortedWorkspaces,
    gitWorkspace,
    state.sessions,
    display,
  ]);

  const groupAllBusy =
    !!activeGroup &&
    activeGroupMembers.length > 0 &&
    activeGroupMembers.every(
      (m) => m.status === "running" || m.status === "waiting",
    );
  const composerLocked = activeGroup
    ? streamScope === "member"
      ? !!active && (active.status === "running" || active.status === "waiting")
      : groupAllBusy
    : !!active && (active.status === "running" || active.status === "waiting");
  const stopSession =
    !activeGroup && composerLocked
      ? active
      : activeGroup &&
          streamScope === "member" &&
          active &&
          (active.status === "running" || active.status === "waiting")
        ? active
        : undefined;
  const canQueueWhileRunning = !activeGroup && !!stopSession && !busy;
  const messageSendingLocked = busy || (activeGroup ? groupAllBusy : !!stopSession);
  const activeWorkflowSelectedChoice = activeWorkflowNeedKey
    ? workflowNeedChoices[activeWorkflowNeedKey] ?? ""
    : "";
  const canSend =
    showWorkflowInspector &&
    activeWorkflow &&
    (effectiveWorkflowComposerMode === "retrigger" ||
      effectiveWorkflowComposerMode === "note")
      ? !busy && (Boolean(draft.trim()) || pendingAttachments.length > 0)
      : isWorkflowInputNeed
        ? !busy &&
          (Boolean(draft.trim()) ||
            pendingAttachments.length > 0 ||
            Boolean(activeWorkflowSelectedChoice) ||
            !activeWorkflowStep?.input?.required)
        : (!!draft.trim() || pendingAttachments.length > 0) &&
          (!messageSendingLocked || canQueueWhileRunning);
  const currentQueuedMessages =
    !activeGroup && selected ? (queuedBySession[selected] ?? []) : [];
  const currentQueuePaused =
    !activeGroup && selected ? (queuePausedReason[selected] ?? null) : null;
  const sendHint = prefs.sendShortcut === "enter" ? t("↵ 发送") : t("⌘/Ctrl+↵ 发送");
  const groupPlaceholderHint = useMemo(() => {
    if (!activeGroup) return "";
    const sample = activeGroupMembers
      .slice(0, 2)
      .map((m) => `@${m.name}`)
      .join("、");
    return sample
      ? t("发给所有成员，或输入 @ 选择成员（如 {p0}）（{p1}）", { p0: sample, p1: sendHint })
      : t("发给所有成员，或输入 @ 指定成员（{p0}）", { p0: sendHint });
  }, [activeGroup, activeGroupMembers, sendHint]);

  const composerNode = (
    <form className="compose" onSubmit={send}>
      {isHero && heroMode === "workflow" && workflowSelection && (
        <WorkflowComposerCap
          templates={workflowTemplates}
          selection={workflowSelection}
          aiDraft={aiPlanDraft}
          onSelect={(next) => {
            setWorkflowSelection(next);
            setWorkflowStepPicks({});
          }}
          onEditTemplate={(tpl) => setEditingWorkflow(tpl)}
          onNewTemplate={() => setEditingWorkflow(null)}
          onClear={() => {
            setWorkflowSelection(null);
            setWorkflowStepPicks({});
          }}
        />
      )}
      {currentQueuedMessages.length > 0 && selected && (
        <div className="compose-queue" role="region" aria-label={t("待发送消息队列")}>
          <div className="compose-queue-head">
            <span className="compose-queue-title">
              {t("待发送队列 (")}{currentQueuedMessages.length})
              {currentQueuePaused && (
                <small className="compose-queue-paused">
                  {currentQueuePaused === "interrupted"
                    ? t(" · 已手动停止，自动发送已暂停")
                    : t(" · 上轮失败，自动发送已暂停")}
                </small>
              )}
            </span>
            {currentQueuePaused && !stopSession && (
              <button
                type="button"
                className="compose-queue-resume"
                onClick={() => {
                  const head = currentQueuedMessages[0];
                  if (head) void sendQueuedNow(selected, head);
                }}
              >
                {t("继续发送")}
              </button>
            )}
          </div>
          <div className="compose-queue-list">
            {currentQueuedMessages.map((item, idx) => {
              const isSteering = steeringQueueId === item.id;
              return (
                <div key={item.id} className="compose-queue-item">
                  <span className="compose-queue-index">#{idx + 1}</span>
                  <span className="compose-queue-text" title={item.preview}>
                    {item.preview}
                  </span>
                  {item.attachmentCount > 0 && (
                    <span className="compose-queue-att">
                      {item.attachmentCount} {t("附件")}
                    </span>
                  )}
                  <div className="compose-queue-ops">
                    <button
                      type="button"
                      className="compose-queue-steer"
                      disabled={Boolean(steeringQueueId) || busy}
                      title={
                        stopSession
                          ? t("中止当前回复并立即引导发送此消息")
                          : t("立即发送此消息")
                      }
                      onClick={() => void sendQueuedNow(selected, item)}
                    >
                      {isSteering
                        ? t("发送中…")
                        : stopSession
                          ? t("引导发送")
                          : t("立即发送")}
                    </button>
                    <button
                      type="button"
                      className="compose-queue-icon"
                      title={t("编辑此消息")}
                      aria-label={t("编辑此消息")}
                      disabled={isSteering}
                      onClick={() => editQueuedItem(selected, item)}
                    >
                      <EditIcon size={12} />
                    </button>
                    <button
                      type="button"
                      className="compose-queue-icon"
                      title={t("移除此排队消息")}
                      aria-label={t("移除此排队消息")}
                      disabled={isSteering}
                      onClick={() => removeQueuedItem(selected, item.id)}
                    >
                      <CloseIcon size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {mentionMatch && (mentionCandidates.length > 0 || mentionBrowseDir || mentionFilesLoading) && (
        <DesktopMentionMenu
          items={mentionCandidates}
          activeIndex={mentionIndex}
          browseDir={mentionBrowseDir}
          loadingFiles={mentionFilesLoading}
          onHover={setMentionIndex}
          onSelect={(item) => applyMentionChoice(item.insertText)}
          onEnterDir={(dir) => {
            setMentionBrowseDir(dir);
            setMentionIndex(0);
          }}
          onNavigateDir={(dir) => {
            setMentionBrowseDir(dir);
            setMentionIndex(0);
          }}
          renderAgentMark={(agent) => <Mark id={agent} />}
        />
      )}

      {!mentionMatch && slashMatches.length > 0 && (
        <DesktopSlashMenu
          items={slashMatches}
          activeIndex={slashIndex}
          onHover={setSlashIndex}
          onSelect={applySlashChoice}
          renderAgentMark={(agent) => <Mark id={agent} />}
        />
      )}

      {pendingAttachments.length > 0 && (
        <div className="compose-attachments" aria-label={t("待发送附件")}>
          {pendingAttachments.map((item) => {
            if (item.isImage) {
              return (
                <div
                  key={item.path}
                  className="compose-attachment-tile"
                  title={t("点击在右侧预览图片")}
                  onClick={() =>
                    openAttachmentPreview({
                      name: item.name,
                      path: item.path,
                      isImage: true,
                      previewDataUrl: item.previewDataUrl,
                      size: item.size,
                    })
                  }
                >
                  {item.previewDataUrl ? (
                    <img
                      src={item.previewDataUrl}
                      alt=""
                      className="compose-attachment-tile-img"
                    />
                  ) : (
                    <span className="compose-attachment-tile-fallback">
                      <ImageIcon size={20} />
                    </span>
                  )}
                  <button
                    type="button"
                    className="compose-attachment-tile-remove"
                    aria-label={t("移除图片")}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPendingAttachments((prev) =>
                        prev.filter((x) => x.path !== item.path),
                      );
                    }}
                  >
                    <CloseIcon size={10} />
                  </button>
                </div>
              );
            }
            return (
              <div
                key={item.path}
                className="compose-attachment-chip is-clickable"
                title={t("点击在右侧预览文件\n{p0}", { p0: item.path })}
                onClick={() =>
                  openAttachmentPreview({
                    name: item.name,
                    path: item.path,
                    isImage: false,
                    size: item.size,
                  })
                }
              >
                <FileIcon size={14} />
                <span className="compose-attachment-name">{item.name}</span>
                {typeof item.size === "number" && (
                  <small className="compose-attachment-size">
                    {item.size < 1024
                      ? `${item.size}B`
                      : item.size < 1024 * 1024
                        ? `${(item.size / 1024).toFixed(1)}KB`
                        : `${(item.size / (1024 * 1024)).toFixed(1)}MB`}
                  </small>
                )}
                <button
                  type="button"
                  className="compose-attachment-remove"
                  aria-label={t("移除 {p0}", { p0: item.name })}
                  onClick={(e) => {
                    e.stopPropagation();
                    setPendingAttachments((prev) =>
                      prev.filter((x) => x.path !== item.path),
                    );
                  }}
                >
                  <CloseIcon size={11} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="compose-input" data-value={draft}>
        <textarea
          ref={composerInput}
          rows={2}
          aria-label={t("消息")}
          placeholder={
            showWorkflowInspector &&
            activeWorkflow &&
            activeWorkflowStep &&
            effectiveWorkflowComposerMode === "retrigger"
              ? t("输入新指令或补充材料（支持附件），按 {p0} 重跑「{p1}」并刷新后续链路…", {
                  p0: sendHint,
                  p1: activeWorkflowStep.name,
                })
              : showWorkflowInspector &&
                  activeWorkflow &&
                  effectiveWorkflowComposerMode === "note"
                ? t("输入全局补充说明（自动注入后续所有步骤上下文，不中断当前运行）…（{p0}）", {
                    p0: sendHint,
                  })
                : activeWorkflowNeed
              ? activeWorkflowNeed.kind === "input"
                ? activeWorkflowSelectedChoice
                  ? t("已选「{p0}」；可继续输入补充说明，按 {p1} 或点上方「提交并继续」…", {
                      p0: activeWorkflowSelectedChoice,
                      p1: sendHint,
                    })
                  : t("{p0}（按 {p1} 或点上方「提交并继续」）", {
                      p0: activeWorkflowNeed.placeholder || t("选择上方选项或在此输入回复"),
                      p1: sendHint,
                    })
                : activeWorkflowNeed.kind === "review"
                  ? t("输入修改意见点上方「打回重做」，或按 {p0} 继续与本步 Agent 讨论；满意点「通过并继续」…", {
                      p0: sendHint,
                    })
                  : activeWorkflowNeed.kind === "collab"
                    ? t("与本步 Agent 多轮讨论（支持附件/切模型）；满意后点上方「完成此步并继续」…（{p0}）", {
                        p0: sendHint,
                      })
                    : t("直接发送消息继续让步骤 Agent 处理并自动恢复，或输入说明后点上方「重试」…（{p0}）", {
                        p0: sendHint,
                      })
              : canQueueWhileRunning
                ? t("模型正在回复，输入内容按 {p0} 加入上方队列，或点击「引导发送」立即插队…", { p0: sendHint })
                : pendingAttachments.length > 0
                  ? t("输入 @ 可在正文中引用已上传的图片/文件，让模型明确对应位置…（{p0}）", { p0: sendHint })
                  : activeGroup
                    ? groupPlaceholderHint
                    : chosenWorkspaceObj
                      ? t("在 {p0} 中向 {p1} 提问，支持拖拽或粘贴图片/文件…（{p2}）", { p0: chosenWorkspaceObj.name, p1: agentOf(currentAgent).name, p2: sendHint })
                      : t("输入任务内容，支持拖拽或粘贴图片/文件，发送时提示选择项目目录…（{p0}）", { p0: sendHint })
          }
          value={draft}
          onPaste={(e) => {
            const files = e.clipboardData?.files;
            if (files && files.length > 0) {
              e.preventDefault();
              void attachFileObjects(files);
            }
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            updateDraft(nextVal);
            setSlashIndex(0);
            if (!composingMessage.current) {
              syncMentionAtCursor(nextVal, e.target.selectionStart ?? nextVal.length);
            }
          }}
          onClick={(e) => {
            const target = e.currentTarget;
            syncMentionAtCursor(target.value, target.selectionStart ?? target.value.length);
          }}
          onKeyUp={(e) => {
            if (
              e.key === "ArrowLeft" ||
              e.key === "ArrowRight" ||
              e.key === "Home" ||
              e.key === "End"
            ) {
              const target = e.currentTarget;
              syncMentionAtCursor(target.value, target.selectionStart ?? target.value.length);
            }
          }}
          onCompositionStart={() => {
            composingMessage.current = true;
          }}
          onCompositionEnd={(e) => {
            composingMessage.current = false;
            const target = e.currentTarget;
            syncMentionAtCursor(target.value, target.selectionStart ?? target.value.length);
          }}
          onBlur={() => {
            composingMessage.current = false;
          }}
          onKeyDown={(e) => {
            if (
              composingMessage.current ||
              e.nativeEvent.isComposing ||
              e.keyCode === 229
            ) return;
            if (mentionMatch && mentionCandidates.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setMentionIndex((i) => (i + 1) % mentionCandidates.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setMentionIndex(
                  (i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length,
                );
                return;
              }
              if (e.key === "ArrowRight") {
                const chosen = mentionCandidates[mentionIndex] ?? mentionCandidates[0];
                if (chosen?.kind === "directory") {
                  e.preventDefault();
                  setMentionBrowseDir(chosen.path);
                  setMentionIndex(0);
                  return;
                }
              }
              if (e.key === "ArrowLeft" && mentionBrowseDir && !mentionMatch.query) {
                e.preventDefault();
                const parent = mentionBrowseDir.includes("/")
                  ? mentionBrowseDir.slice(0, mentionBrowseDir.lastIndexOf("/"))
                  : "";
                setMentionBrowseDir(parent);
                setMentionIndex(0);
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                e.preventDefault();
                if (e.repeat) return;
                const chosen = mentionCandidates[mentionIndex] ?? mentionCandidates[0];
                if (chosen) applyMentionChoice(chosen.insertText);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMentionMatch(null);
                setMentionBrowseDir("");
                return;
              }
            }
            if (!mentionMatch && slashMatches.length > 0) {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSlashIndex((i) => (i + 1) % slashMatches.length);
                return;
              }
              if (e.key === "ArrowUp") {
                e.preventDefault();
                setSlashIndex(
                  (i) => (i - 1 + slashMatches.length) % slashMatches.length,
                );
                return;
              }
              if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                e.preventDefault();
                if (e.repeat) return;
                const chosen = slashMatches[slashIndex] ?? slashMatches[0];
                if (chosen) applySlashChoice(chosen);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setSlashMatch(null);
                return;
              }
            }
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.altKey &&
              (prefs.sendShortcut === "enter" || e.metaKey || e.ctrlKey)
            ) {
              e.preventDefault();
              if (canSend && !e.repeat) e.currentTarget.form?.requestSubmit();
            }
          }}
        />
      </div>
      <div className="compose-actions">
        <div className="compose-meta">
          <button
            type="button"
            className="compose-attach-btn"
            title={t("添加图片或文件（支持拖拽或 ⌘V 粘贴）")}
            aria-label={t("添加图片或文件")}
            disabled={busy || (activeGroup ? groupAllBusy : false)}
            onClick={() => void pickAttachments()}
          >
            <PaperclipIcon size={14} />
          </button>
          <ModelSelect
            key={selected ?? `draft:${sshWorkspace ? workbenchWorkspace?.id : "local"}`}
            agentId={currentAgent}
            infos={chatAgents}
            modelId={currentModelId}
            effort={currentEffort}
            effortDisplay={prefs.effortDisplay}
            starredModels={state.starredModels ?? []}
            remembered={chatRemembered}
            disabled={composerLocked || !!activeGroup || (!!selected && state.selected?.id !== selected)}
            bound={!!active && messages.length > 0}
            defaultHandoffContext={prefs.autoHandoffContext}
            renderMark={(id, info) => <Mark id={id} info={info} />}
            onApply={handleSelectModel}
            onManageAgents={() => {
              setSettingsTab("agents");
              setView("settings");
            }}
            onToggleStar={handleToggleStar}
          />

          {active?.pendingHandoff && (
            <HandoffBadge
              preview={
                state.selected?.id === active.id
                  ? state.selected.handoffPreview
                  : undefined
              }
              disabled={composerLocked}
              onClear={async () => {
                const res = await task(() =>
                  local({ method: "session.clearHandoff", session: active.id }),
                );
                if (res) notify(t("已取消本次上下文交接"), "info");
              }}
            />
          )}

          <PermissionModePicker
            mode={state.permissionMode ?? "always-ask"}
            onChange={(nextMode) => {
              void task(() =>
                local({ method: "permission.set", mode: nextMode }),
              );
            }}
          />
        </div>

        <div className="actions compose-right-tools">
          {/* 发送按钮左侧的紧凑小图表组：鼠标经过自动弹窗显示额度、CH、tok/s、费用与上下文详情 */}
          {prefs.showUsageDock && !sshWorkspace && (
            <ComposerUsageDock
              agentId={currentAgent}
              agentInfo={currentAgentInfo}
              modelId={currentModelId}
              messages={compactSplit.currentMessages}
              sessionMetrics={state.selected?.metrics}
              liveTps={liveTps}
              lastTps={active ? lastTpsMap[active.id] : undefined}
              progressEffect={prefs.islandProgressEffect}
              onOpenUsage={() => {
                setSettingsTab("usage");
                setView("settings");
              }}
              onRefreshQuota={async () => {
                const refreshed = await task(() =>
                  local({ method: "agent.refresh", agent: currentAgent }),
                );
                if (refreshed) notify(t("已重新检查账号额度"), "info");
              }}
            />
          )}

          {stopSession ? (
            <>
              {canQueueWhileRunning && canSend && (
                <button
                  type="submit"
                  className="compose-send-btn is-queue"
                  title={t("加入待发送队列 ({p0})", { p0: sendHint })}
                  aria-label={t("加入待发送队列")}
                >
                  <ArrowUpIcon size={15} />
                </button>
              )}
              <button
                type="button"
                className="compose-stop-btn"
                title={t("停止当前运行")}
                aria-label={t("停止")}
                onClick={() => {
                  manualStopSessionsRef.current.add(stopSession.id);
                  void task(() => local({ method: "stop", session: stopSession.id }));
                }}
              >
                <StopIcon size={13} />
              </button>
            </>
          ) : (
            <button
              type="submit"
              className="compose-send-btn"
              title={t("发送消息 ({p0})", { p0: sendHint })}
              aria-label={t("发送")}
              disabled={!canSend}
            >
              <ArrowUpIcon size={15} />
            </button>
          )}
        </div>
      </div>
    </form>
  );

  const renderWorkflowStepModelPicker = (run: WorkflowRun, stepId: string) => {
    const step = run.workflow.steps.find((s) => s.id === stepId);
    const effectivePick = run.stepPicks[stepId] ?? run.defaultPick;
    const pickAgent = effectivePick?.agent ?? draftChatAgent;
    return (
      <ModelSelect
        key={`wf-step-pick:${run.id}:${stepId}:${pickAgent}:${effectivePick?.model ?? ""}:${effectivePick?.effort ?? ""}`}
        agentId={pickAgent}
        infos={chatAgents}
        modelId={effectivePick?.model}
        effort={effectivePick?.effort}
        effortDisplay={prefs.effortDisplay}
        starredModels={state.starredModels ?? []}
        remembered={chatRemembered}
        disabled={busy}
        bound={false}
        defaultHandoffContext={prefs.autoHandoffContext}
        renderMark={(id, info) => <Mark id={id} info={info} />}
        onApply={async (selection) => {
          const ok = await task(async () => {
            await local({
              method: "workflow.pinStep",
              runId: run.id,
              stepId,
              pick: {
                agent: selection.agent,
                model: selection.model,
                effort: selection.effort,
              },
            });
            refreshState();
            return true;
          });
          if (ok) {
            const label = [
              selection.model || agentOf(selection.agent).name,
              selection.effort,
            ]
              .filter(Boolean)
              .join(" · ");
            notify(
              t("已将「{p0}」模型设为 {p1}", {
                p0: step?.name ?? stepId,
                p1: label,
              }),
              "success",
            );
          }
          return Boolean(ok);
        }}
        onManageAgents={() => {
          setSettingsTab("agents");
          setView("settings");
        }}
        onToggleStar={handleToggleStar}
      />
    );
  };

  return (
    <div
      className={`frame ${sidebarCollapsed ? "sidebar-collapsed" : ""}${isMac ? " has-native-controls" : ""}`}
      style={{
        "--workbench-sidebar-width": `${sidebarWidth}px`,
        "--workbench-right-width": `${rightPanelWidth}px`,
      } as CSSProperties}
    >
    <header className="topbar" data-tauri-drag-region>
      <div className="workbench-leading" data-tauri-drag-region>
        <button
          type="button"
          className="icon-btn"
          title={sidebarCollapsed ? t("展开左侧栏") : t("收起左侧栏")}
          aria-label={sidebarCollapsed ? t("展开左侧栏") : t("收起左侧栏")}
          aria-controls="project-sidebar"
          aria-expanded={!sidebarCollapsed}
          onClick={() => setSidebarCollapsed((value) => !value)}
        >
          <SidebarToggleIcon size={16} />
        </button>
        {!sidebarCollapsed && (
          <span className="workbench-brand" data-tauri-drag-region="deep">
            <BrandLogo size={24} className="workbench-brand-mark" /> CodexHUD
          </span>
        )}
      </div>
      <div className="topbar-title" data-tauri-drag-region="deep">
        {view === "chat" && workbenchWorkspace && (
          <>
            <span className="topbar-project" title={workbenchWorkspace.path}>
              {sshWorkspace ? <TerminalIcon size={14} /> : <FolderIcon size={14} />}
              <span>{workbenchWorkspace.name}</span>
            </span>
            <span className="topbar-divider" aria-hidden="true">
              /
            </span>
          </>
        )}
        {view === "chat" &&
          (activeGroup ? (
            <UsersIcon size={14} />
          ) : (
            active && <Mark id={active.agent} />
          ))}
        <h1 title={activeGroup?.title ?? active?.title}>
          {view === "settings"
            ? t("设置")
            : view === "games"
              ? t("游戏管理")
              : (activeGroup?.title ??
                (active && !isHero ? active.title : t("新对话")))}
        </h1>
      </div>

      <div className="topbar-tools" role="group" aria-label={t("工作台工具")}>
        {view === "chat" && !isHero && (active || activeGroup) && (() => {
          const byAgent = new Map<
            AgentId,
            { tokens: number; input: number; output: number; cached: number; hasDetail: boolean }
          >();
          const addAgent = (
            agent: AgentId,
            tokens: number,
            input?: number,
            output?: number,
            cached?: number,
          ) => {
            const prev = byAgent.get(agent) ?? {
              tokens: 0,
              input: 0,
              output: 0,
              cached: 0,
              hasDetail: false,
            };
            const hasDetail =
              prev.hasDetail ||
              input !== undefined ||
              output !== undefined ||
              cached !== undefined;
            byAgent.set(agent, {
              tokens: prev.tokens + tokens,
              input: prev.input + (input ?? 0),
              output: prev.output + (output ?? 0),
              cached: prev.cached + (cached ?? 0),
              hasDetail,
            });
          };
          const targetSessions = activeGroup
            ? state.sessions.filter((s) => s.group === activeGroup.id)
            : active
              ? [active]
              : [];
          for (const s of targetSessions) {
            if (s.agentTokens && s.agentTokens.length > 0) {
              for (const row of s.agentTokens) {
                addAgent(row.agent, row.tokens, row.input, row.output, row.cached);
              }
            } else if ((s.totalTokens ?? 0) > 0) {
              addAgent(s.agent, s.totalTokens ?? 0);
            }
          }
          // 兼容当前正在进行中的实时会话指标（若尚未落库）
          const liveMetrics = state.selected?.metrics;
          if (byAgent.size === 0 && active && liveMetrics) {
            const liveIn = liveMetrics.totalInput ?? 0;
            const liveOut = liveMetrics.totalOutput ?? 0;
            const liveCached = liveMetrics.totalCached ?? 0;
            const liveTotal = liveIn + liveOut;
            if (liveTotal > 0) {
              addAgent(active.agent, liveTotal, liveIn, liveOut, liveCached);
            }
          }
          const agentTokens = Array.from(byAgent.entries())
            .map(([agent, d]) => ({
              agent,
              tokens: d.tokens,
              ...(d.hasDetail
                ? { input: d.input, output: d.output, cached: d.cached }
                : {}),
            }))
            .sort((a, b) => b.tokens - a.tokens);
          const totalTokens = agentTokens.reduce((acc, item) => acc + item.tokens, 0);
          const matchedSelected =
            active && state.selected?.id === active.id ? state.selected : undefined;
          const lastReq = matchedSelected?.metrics?.lastRequest;
          const serverCtx = matchedSelected?.contextSummary;
          const ctxEst = active
            ? estimateSessionContext(
                compactSplit.currentMessages,
                active.agent,
                active.model,
              )
            : undefined;
          const handoffPreview = matchedSelected?.handoffPreview;
          const currentContextTokens = serverCtx
            ? serverCtx.tokens
            : lastReq && lastReq.inputTokens > 0
              ? (lastReq.estimatedContextTokens ?? lastReq.inputTokens)
              : handoffPreview
                ? estimateTextTokens(handoffPreview)
                : ctxEst?.usedTokens;
          const currentContextWindow = serverCtx?.window ?? ctxEst?.contextWindow;
          const currentCompactCount = serverCtx?.compactCount ?? compactSplit.compactCount;
          const currentSavedTokens =
            serverCtx?.savedTokens ?? estimateCompactSavedTokens(messages);
          return (
            <ChatTokenPopover
              totalTokens={totalTokens}
              agentTokens={agentTokens}
              renderAgentIcon={(id) => <Mark id={id} />}
              autoCompact={state.autoCompact}
              agentId={active?.agent}
              modelId={active?.model}
              lastRequest={lastReq}
              contextTokens={currentContextTokens}
              contextWindow={currentContextWindow}
              isCompacted={currentCompactCount > 0}
              compactCount={currentCompactCount}
              savedTokens={currentSavedTokens}
              canCompact={Boolean(
                active &&
                  !activeGroup &&
                  active.status !== "running" &&
                  messages.length > 0,
              )}
              onCompact={
                active && !activeGroup
                  ? async () => {
                      const res = await task(() =>
                        local<{ compacted?: boolean; reason?: string }>({
                          method: "session.compact",
                          session: active.id,
                        }),
                      );
                      if (res?.compacted) {
                        notify(t("已压缩会话上下文，下条消息将在新线程无缝继续"), "success");
                      } else if (res?.reason) {
                        notify(res.reason, "info");
                      }
                    }
                  : undefined
              }
              onToggleAutoCompact={async (enabled) => {
                await task(() =>
                  local({
                    method: "settings.autoCompact",
                    enabled,
                  }),
                );
                notify(
                  enabled
                    ? t("已开启长会话自动压缩")
                    : t("已关闭长会话自动压缩"),
                  "info",
                );
              }}
            />
          );
        })()}
        {view === "chat" && !isHero && (
          <ChatTaskPopover messages={messages} turnProgress={turnProgress} />
        )}
        {view === "chat" && activeManagedGame && (
          <button
            type="button"
            className={`topbar-game-btn ${showGameSim ? "is-selected" : ""}`}
            aria-label={t("游戏运行模拟")}
            aria-expanded={showGameSim}
            aria-controls="workbench-right-panel"
            title={
              showGameSim
                ? t("收起游戏模拟器")
                : t("在右侧运行并模拟游玩「{p0}」", { p0: activeManagedGame.name })
            }
            onClick={() => {
              setRightPanel((panel) => {
                if (panel === "game") return undefined;
                const ideal = Math.max(540, Math.round((window.innerWidth - (sidebarCollapsed ? 0 : sidebarWidth)) * 0.56));
                if (rightPanelWidth < 480) setRightPanelWidth(ideal);
                return "game";
              });
            }}
          >
            <GamepadIcon size={15} />
            <span>{t("游戏模拟")}</span>
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={t("命令面板")}
          title={t("打开命令面板 ({p0})", { p0: formatShortcut(prefs.keybindings.commandPalette) })}
          onClick={() => setPaletteOpen(true)}
        >
          <CommandIcon size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={terminalVisible ? t("隐藏底部终端") : t("打开底部终端")}
          aria-label={t("项目终端")}
          aria-pressed={!sshWorkspace && terminalVisible && view === "chat"}
          aria-controls={terminalProject ? "project-terminal" : undefined}
          disabled={!!sshWorkspace || (!terminalProject && !terminalWorkspace)}
          onClick={() => {
            setView("chat");
            if (view === "settings" && terminalProject)
              setTerminalVisible(true);
            else toggleProjectTerminal();
          }}
        >
          <TerminalIcon size={16} />
        </button>
        <button
          type="button"
          className={`icon-btn ${showChanges && view === "chat" ? "is-active" : ""}`}
          title={showChanges && view === "chat" ? t("收起 Git 变更与提交") : t("打开 Git 变更与提交")}
          aria-label={t("Git 变更与提交")}
          disabled={!gitWorkspace || !!sshWorkspace}
          aria-pressed={showChanges && view === "chat" && !!gitWorkspace}
          aria-expanded={showChanges && view === "chat" && !!gitWorkspace}
          aria-controls={view === "chat" ? "workbench-right-panel" : undefined}
          onClick={() => {
            setView("chat");
            setRightPanel((panel) =>
              view === "chat" && panel === "git" ? undefined : "git",
            );
          }}
        >
          <GitBranchIcon size={15} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={showFiles && view === "chat" ? t("收起项目文件") : t("展开项目文件")}
          aria-label={t("项目文件")}
          disabled={!terminalWorkspace}
          aria-expanded={showFiles && view === "chat" && !!terminalWorkspace}
          aria-controls={view === "chat" ? "workbench-right-panel" : undefined}
          onClick={() => {
            setView("chat");
            setRightPanel((panel) =>
              view === "chat" && panel === "files" ? undefined : "files",
            );
          }}
        >
          <SidebarToggleIcon size={16} className="right-panel-icon" />
        </button>
      </div>
    </header>
      <aside id="project-sidebar" className="sidebar" aria-label={t("项目与会话")} hidden={sidebarCollapsed}>
        <WorkbenchPanelHandle side="left" controls="project-sidebar" width={sidebarWidth} min={205} max={420} onWidth={setSidebarWidth} />
        {/* 顶部安静导航行 */}
        <div className="sidebar-quick">
          <button
            type="button"
            className={`nav ${view === "chat" && !active ? "active" : ""}`}
            title={t("新建会话 ({p0})", { p0: formatShortcut(prefs.keybindings.newChat) })}
            onClick={() => startFreshChat()}
          >
            <PlusIcon size={15} />
            <span className="nav-label">{t("新建会话")}</span>
            <kbd className="nav-kbd">
              {formatShortcut(prefs.keybindings.newChat)}
            </kbd>
          </button>

          <button
            type="button"
            className={`nav ${view === "chat" && isHero && heroMode === "workflow" ? "active" : ""}`}
            disabled={!!chosenWorkspaceObj?.ssh}
            onClick={() => startFreshChat(undefined, "workflow")}
          >
            <GitBranchIcon size={15} />
            <span className="nav-label">{t("工作流对话")}</span>
          </button>

          <button
            type="button"
            className={`nav ${newGroup ? "active" : ""}`}
            disabled={!!chosenWorkspaceObj?.ssh}
            onClick={() => {
              setView("chat");
              setHistory(undefined);
              setNewGroup((v) => !v);
            }}
          >
            <UsersIcon size={15} />
            <span className="nav-label">{t("新建群聊")}</span>
          </button>
          <button
            type="button"
            className={`nav ${history ? "active" : ""}`}
            disabled={busy || !!chosenWorkspaceObj?.ssh}
            onClick={() =>
              void openHistory(
                currentAgent === "claude" ? "claude" : "codex",
              )
            }
          >
            <HistoryIcon size={15} />
            <span className="nav-label">{t("导入本地历史")}</span>
          </button>
        </div>

        <div className="session-search-wrap">
          <SearchIcon size={13} className="session-search-icon" />
          <input
            className="session-search"
            ref={searchInput}
            type="search"
            aria-label={t("搜索会话")}
            placeholder={t("搜索全部会话…")}
            value={sessionSearch}
            onChange={(event) => setSessionSearch(event.target.value)}
          />
          {!sessionSearch && (
            <kbd className="session-search-kbd">
              {formatShortcut(prefs.keybindings.searchSessions)}
            </kbd>
          )}
        </div>

        {!showArchived && prefs.sidebarWorkingShelf && workingSessions.length > 0 && (
          <div className="working-shelf">
            <div className="side-title">
              <span>{t("进行中 ·")} {workingSessions.length}</span>
            </div>
            <div className="working-shelf-list">
              {workingSessions.map((session) => renderSidebarRow(session, "working"))}
            </div>
          </div>
        )}

        <div className="side-title">
          <span>
            {showArchived ? t("归档会话") : prefs.sidebarGrouping === "flat" ? t("全部会话") : t("项目与会话")}
          </span>
          <div className="sidebar-list-actions">
            <button
              type="button"
              className="icon-btn"
              title={showArchived ? t("返回项目与会话") : t("查看归档会话（{p0}）", { p0: archivedCount })}
              aria-label={showArchived ? t("返回项目与会话") : t("查看归档会话")}
              aria-pressed={showArchived}
              onClick={() => setShowArchived((value) => !value)}
            >
              <ArchiveIcon size={14} />
            </button>
            <button
              type="button"
              className="icon-btn"
              title={t("添加项目目录")}
              aria-label={t("添加项目目录")}
              onClick={() => {
                setShowArchived(false);
                void addDirectory();
              }}
            >
              <PlusIcon size={14} />
            </button>
          </div>
        </div>

        <div className="workspace-tree">
          {!showArchived && !workspaceChoices.length && (
            <button
              type="button"
              className="workspace-tree-empty"
              onClick={() => void addDirectory()}
            >
              <PlusIcon size={14} />
              <span>{t("添加第一个项目目录")}</span>
            </button>
          )}
          {(showArchived || search) && listedEntries.length === 0 && listedWorkflows.length === 0 && (
            <span className="ws-branch-none">{search ? t("没有匹配的会话") : t("暂无归档会话")}</span>
          )}

          {showArchived || prefs.sidebarGrouping === "flat"
            ? (
                <>
                  {listedWorkflows.map((wf) => renderSidebarWorkflowRow(wf, "flat"))}
                  {flatEntries.map((entry) => renderSidebarRow(entry, "flat"))}
                </>
              )
            : sortedWorkspaces.map((w) => {
                const rows = listedEntries.filter((entry) => entry.workspace === w.id);
                const wsWorkflows = listedWorkflows.filter((wf) => wf.workspace === w.id);
                const totalItems = rows.length + wsWorkflows.length;
                if (search && totalItems === 0) return null;
                const isCollapsed = Boolean(collapsedDirs[w.id]) && !search;
                const isSelectedWs = w.id === chosenWorkspace;
                const entry: SidebarEntry = {
                  kind: "workspace",
                  id: w.id,
                  title: w.name,
                  path: w.path,
                  remote: !!w.ssh,
                  pinned: w.pinned,
                };
                return (
                  <div className="ws-branch" key={w.id}>
                    <div className={`ws-branch-head ${isSelectedWs ? "is-current" : ""}`}>
                      <button
                        type="button"
                        className="ws-branch-toggle"
                        title={w.path}
                        {...sidebarEntryMenu(entry)}
                        aria-expanded={!isCollapsed}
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
                          className={`ws-chevron ${isCollapsed ? "" : "is-open"}`}
                        />
                        {w.ssh ? <TerminalIcon size={13} className="ws-folder-icon" />
                          : <FolderIcon size={13} className="ws-folder-icon" />}
                        <span className="ws-name">{w.name}</span>
                        {w.pinned && <PinIcon className="sidebar-pin" size={12} />}
                        {totalItems > 0 && <span className="ws-count">{totalItems}</span>}
                      </button>
                      <button
                        type="button"
                        className="ws-new-btn"
                        title={t("在 {p0} 新建会话", { p0: w.name })}
                        aria-label={t("在 {p0} 新建会话", { p0: w.name })}
                        onClick={() => startFreshChat(w.id)}
                      >
                        <PlusIcon size={13} />
                      </button>
                      {sidebarMore(entry)}
                    </div>

                    {!isCollapsed && (
                      <div className="ws-branch-children">
                        {wsWorkflows.map((wf) => renderSidebarWorkflowRow(wf, "tree"))}
                        {rows.map((item) => renderSidebarRow(item, "tree"))}
                        {totalItems === 0 && <span className="ws-branch-none">{t("暂无会话")}</span>}
                      </div>
                    )}
                  </div>
                );
              })}
        </div>

        <div className="sidebar-foot">
          <div className="sidebar-foot-left">
            <button
              type="button"
              className={`nav ${view === "settings" ? "active" : ""}`}
              aria-pressed={view === "settings"}
              title={t("设置 ({p0})", { p0: formatShortcut(prefs.keybindings.openSettings) })}
              onClick={() => setView("settings")}
            >
              <SettingsIcon size={15} />
              <span>{t("设置")}</span>
            </button>
            <button
              type="button"
              className={`nav ${view === "games" ? "active" : ""}`}
              aria-pressed={view === "games"}
              title={t("Three.js 游戏开发与发布管理")}
              onClick={() => setView("games")}
            >
              <GamepadIcon size={15} />
              <span>{t("AI 游戏")}</span>
            </button>
          </div>
          <button
            type="button"
            className={`icon-btn sidebar-theme-btn ${resolvedTheme === "glass" ? "is-selected" : ""}`}
            title={
              resolvedTheme === "dark"
                ? t("切换浅色主题")
                : resolvedTheme === "light"
                  ? t("切换液态玻璃主题")
                  : t("切换深色主题")
            }
            aria-label={
              resolvedTheme === "dark"
                ? t("切换浅色主题")
                : resolvedTheme === "light"
                  ? t("切换液态玻璃主题")
                  : t("切换深色主题")
            }
            onClick={() =>
              updatePrefs({
                theme: nextQuickTheme(resolvedTheme),
              })
            }
          >
            {resolvedTheme === "dark" ? (
              <SunIcon size={15} />
            ) : resolvedTheme === "light" ? (
              <GlassIcon size={15} />
            ) : (
              <MoonIcon size={15} />
            )}
          </button>
        </div>
      </aside>

      {/* 主工作区 */}
      <section className="main">
        {(error || connectionError) && (
          <div className="error banner" role="alert">
            {error || connectionError}
          </div>
        )}

        {view === "settings" && (
          <SettingsCenter
            state={state}
            connectionError={connectionError}
            prefs={prefs}
            onUpdatePrefs={updatePrefs}
            onUpdateKeybinding={updateKeybinding}
            onResetPrefs={resetPrefs}
            activeSection={settingsTab}
            onSelectSection={setSettingsTab}
            onClose={() => setView("chat")}
            island={island}
            onToggleIsland={(visible) => {
              localStorage.setItem("island", visible ? "on" : "hidden");
              setIsland(visible);
            }}
            chosenWorkspace={chosenWorkspace}
            callLocal={local}
            onRefreshState={refreshState}
            onOpenWorkspaceChat={(wsId) => startFreshChat(wsId)}
            onAddDirectory={addDirectory}
            onClearDrafts={clearAllDrafts}
            onSetCommitAgent={async (agent) => {
              try {
                await local({ method: "commitAgent.set", agent });
                refreshState();
                notify(
                  agent
                    ? t("已将 AI 起草提交信息 Agent 设为 {p0}", {
                        p0: agentOf(agent).name,
                      })
                    : t("已将 AI 起草提交信息 Agent 设为自动选择"),
                  "success",
                );
              } catch (err) {
                notify(
                  err instanceof Error ? err.message : t("保存起草 Agent 失败"),
                  "error",
                );
              }
            }}
            onNotify={notify}
            renderSwitch={({ name, enabled, pending = false, change }) => (
              <AgentSwitch
                name={name}
                enabled={enabled}
                pending={pending}
                change={change}
              />
            )}
            renderAgentsPanel={() => <AgentPanel state={state} task={task} />}
            renderDevicesPanel={() => <CloudPanel state={state} task={task} />}
            renderUsagePanel={() => <UsagePanel infos={state.agents} />}
          />
        )}

        {view === "games" && (
          <GameStudioPanel
            state={state}
            initialSelectedDir={gameStudioInitialDir}
            callLocal={local}
            onManagedGamesChanged={setManagedGames}
            onRefreshState={refreshState}
            onClose={() => setView("chat")}
            onNotify={notify}
            onOpenLocalFolder={(dir) => {
              void invoke("open_workspace_folder", { path: dir }).catch(() =>
                notify(t("无法打开目录"), "error"),
              );
            }}
            onOpenExistingSession={(sessionId, openSim) => {
              display(sessionId);
              setView("chat");
              if (openSim) {
                if (rightPanelWidth < 480) setRightPanelWidth(560);
                setRightPanel("game");
              }
            }}
            onOpenExistingGroup={(groupId, openSim) => {
              const found = state.groups.find((g) => g.id === groupId);
              if (found && found.members[0]) {
                display(found.members[0], found);
                setStreamScope("room");
                setView("chat");
                if (openSim) {
                  if (rightPanelWidth < 480) setRightPanelWidth(560);
                  setRightPanel("game");
                }
              }
            }}
            onOpenChatForGame={async (dir, openSim) => {
              let ws = state.workspaces.find((w) => !w.ssh && w.path === dir);
              if (!ws) {
                ws = await local<State["workspaces"][number]>({
                  method: "workspace.add",
                  path: dir,
                });
                refreshState();
              }
              const latestSession = state.sessions.find(
                (s) => s.workspace === ws!.id && !s.archived,
              );
              if (latestSession) {
                display(latestSession.id);
              } else {
                startFreshChat(ws.id);
              }
              setView("chat");
              if (openSim) {
                if (rightPanelWidth < 480) setRightPanelWidth(560);
                setRightPanel("game");
              }
            }}
            onOpenAgentFixChat={async (dir, chosenAgent, chosenModel, prompt) => {
              let ws = state.workspaces.find((w) => !w.ssh && w.path === dir);
              if (!ws) {
                ws = await local<State["workspaces"][number]>({
                  method: "workspace.add",
                  path: dir,
                });
                refreshState();
              }
              persistLastAgent(chosenAgent);
              if (chosenModel) {
                setRemembered((prev) => ({
                  ...prev,
                  [chosenAgent]: { ...prev[chosenAgent], model: chosenModel },
                }));
              }
              try {
                const created = await local<{ id: string }>({
                  method: "session.create",
                  workspace: ws.id,
                  agent: chosenAgent,
                  model: chosenModel || undefined,
                });
                setWorkspace(ws.id);
                setSelected(created.id);
                setGroup(undefined);
                setStreamScope("room");
                setNewGroup(false);
                setHistory(undefined);
                setError("");
                setDraft("");
                setView("chat");
                await local({ method: "send", session: created.id, text: prompt });
                refreshState();
              } catch (err) {
                startFreshChat(ws.id);
                setDraft(prompt);
                setView("chat");
                notify(
                  t("自动发送给 {p0} 失败，已填入输入框：{p1}", {
                    p0: agentOf(chosenAgent).name,
                    p1: errorText(err),
                  }),
                  "error",
                );
              }
            }}
          />
        )}

        {view === "chat" && (
          <div className="workbench-body">
            <div className={`chat-column ${draggingFiles ? "is-drop-active" : ""}`}>
              {draggingFiles && (
                <div className="chat-drop-overlay" aria-live="polite">
                  <div className="chat-drop-card">
                    <PaperclipIcon size={22} />
                    <strong>{t("释放即可上传图片或文件")}</strong>
                    <span>{t("支持多选图片、代码与文档，发送后自动传递给当前 Agent")}</span>
                  </div>
                </div>
              )}
              {history && (
                <div className="room-form native-history">
                  <div className="room-form-head">
                    <div className="actions">
                      <strong>{t("导入本地会话")}</strong>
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
                      aria-label={t("关闭本地会话列表")}
                      onClick={() => setHistory(undefined)}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                  {!history.sessions.length && (
                    <p className="muted">{t("此目录下没有可导入的会话。")}</p>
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
                    <strong>{t("新建多 Agent 群聊")}</strong>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={t("关闭新建群聊")}
                      onClick={() => setNewGroup(false)}
                    >
                      <CloseIcon size={14} />
                    </button>
                  </div>
                  <label>
                    {t("群聊名称")}
                    <input
                      placeholder={t("留空则按所选成员自动命名，如：前后端联调评审")}
                      value={roomTitle}
                      onChange={(e) => setRoomTitle(e.target.value)}
                      maxLength={100}
                    />
                  </label>
                  <div className="choices">
                    {groupAgentChoices.map((a) => (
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
                        <Mark id={a.id} />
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
                      {t("取消")}
                    </button>
                    <button className="primary" disabled={members.length < 2}>
                      {t("创建群聊")}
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
                    {t("群聊记录")}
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

              {/* 中央主区：纯粹展示工作流过程（流程图 / 时间线 + 底部重触发框）；专门步骤 Agent 对话在右侧独立面板 */}
              {activeWorkflow ? (
                <WorkflowCanvasView
                  run={activeWorkflow}
                  selectedStepId={selectedWorkflowStepId}
                  onSelectStep={(stepId, openInspector) => {
                    setSelectedWorkflowStepId(stepId);
                    const r = latestRoundForStep(activeWorkflow, stepId);
                    setSelected(r?.sessionId);
                    if (openInspector) {
                      setWorkflowInspectorTab("step");
                      setRightPanel("workflow");
                      if (rightPanelWidth < 460) setRightPanelWidth(480);
                    }
                  }}
                  inspectorOpen={showWorkflowInspector}
                  onToggleInspector={() => {
                    setRightPanel((cur) => {
                      if (cur === "workflow") return undefined;
                      if (rightPanelWidth < 460) setRightPanelWidth(480);
                      return "workflow";
                    });
                  }}
                  onFocusNeed={(stepId) => {
                    setSelectedWorkflowStepId(stepId);
                    const r = latestRoundForStep(activeWorkflow, stepId);
                    setSelected(r?.sessionId);
                    setWorkflowInspectorTab("step");
                    setRightPanel("workflow");
                    if (rightPanelWidth < 460) setRightPanelWidth(480);
                    setTimeout(() => composerInput.current?.focus(), 40);
                  }}
                  renderMark={(id) => <Mark id={id} />}
                  renderStepModelPicker={(stepId) =>
                    renderWorkflowStepModelPicker(activeWorkflow, stepId)
                  }
                  notify={notify}
                  onCommand={async (cmd) => {
                    const res = await local(cmd);
                    refreshState();
                    return res;
                  }}
                  onDeleteRun={async (runId) => {
                    await local({ method: "workflow.delete", runId });
                    setSelectedWorkflowId(undefined);
                    setOptimisticWorkflow(null);
                    setRightPanel((cur) => (cur === "workflow" ? undefined : cur));
                    setSelected(undefined);
                    refreshState();
                    notify(t("已删除工作流记录"), "info");
                  }}
                />
              ) : isHero ? (
                <div className={`hero-stage ${heroMode === "workflow" ? "is-workflow-mode" : ""}`}>
                  <div className="hero-stack">
                    <div className="hero-headline">
                      <BrandLogo size={40} className="hero-logo" />
                      <h2>
                        {heroMode === "workflow"
                          ? t("用工作流编排复杂任务")
                          : t("今天想构建什么？")}
                      </h2>
                    </div>

                    <div className="hero-workspace-row">
                      <WorkspaceChip
                        workspaces={workspaceChoices}
                        selectedId={chosenWorkspace}
                        onSelect={(id) => {
                          startFreshChat(id);
                        }}
                        onAdd={() => void addDirectory()}
                      />
                      <div className="wf-mode-switch" role="tablist" aria-label={t("对话模式")}>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={heroMode === "chat"}
                          className={heroMode === "chat" ? "is-active" : ""}
                          onClick={() => setHeroMode("chat")}
                        >
                          {t("普通对话")}
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={heroMode === "workflow"}
                          className={heroMode === "workflow" ? "is-active" : ""}
                          disabled={!!sshWorkspace}
                          onClick={() => setHeroMode("workflow")}
                        >
                          <GitBranchIcon size={12} />
                          <span>{t("工作流")}</span>
                        </button>
                      </div>
                      <button type="button" className={`workspace-chip ssh-workspace-chip${sshWorkspace ? " is-remote" : ""}`}
                        aria-label={t("连接 SSH 项目")} aria-haspopup="dialog"
                        title={sshWorkspace ? `SSH · ${sshWorkspace.target}` : t("连接 SSH 项目")}
                        onClick={() => setSshDialogOpen(true)}>
                        <TerminalIcon size={14} />
                        <span className="workspace-chip-label">{sshWorkspace ? `SSH · ${sshWorkspace.target}` : t("SSH 远程")}</span>
                      </button>
                      {!chosenWorkspaceObj && (
                        <span className="hero-workspace-tip">
                          {t("尚未选择目录，点击左侧添加或直接发送时选择")}
                        </span>
                      )}
                    </div>

                    {composerNode}

                    {heroMode === "workflow" && (
                      <WorkflowLaunchPanel
                        templates={workflowTemplates}
                        selection={workflowSelection}
                        aiDraft={aiPlanDraft}
                        aiSummary={aiPlanSummary}
                        aiProblems={aiPlanProblems}
                        aiPlanning={aiPlanning}
                        aiPrefs={aiPrefs}
                        onChangeAiPrefs={setAiPrefs}
                        onRunAiPlan={(text) => void runWorkflowAiPlan(text)}
                        onSaveAiDraft={() => {
                          if (!aiPlanDraft) return;
                          void local({
                            method: "workflow.template.save",
                            workflow: aiPlanDraft,
                          }).then(() => {
                            refreshState();
                            setWorkflowSelection({
                              kind: "library",
                              workflowId: aiPlanDraft.id,
                            });
                            notify(t("已保存为自定义工作流模板"), "success");
                          });
                        }}
                        onSelect={(next) => {
                          setWorkflowSelection(next);
                          setWorkflowStepPicks({});
                        }}
                        defaultPick={{
                          agent: draftChatAgent,
                          model: draftSelection.model,
                          effort: currentEffort,
                        }}
                        stepPicks={workflowStepPicks}
                        onChangeStepPick={(stepId, pick) =>
                          setWorkflowStepPicks((prev) => {
                            const next = { ...prev };
                            if (pick) next[stepId] = pick;
                            else delete next[stepId];
                            return next;
                          })
                        }
                        agentInfos={state.agents}
                        renderMark={(id) => <Mark id={id} />}
                        onEditTemplate={(tpl) => setEditingWorkflow(tpl)}
                        onNewTemplate={() => setEditingWorkflow(null)}
                      />
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="timeline-wrap">
                    <TurnNavigator
                      messages={displayedMessages}
                      viewportRef={timeline.viewport}
                    />
                    {compactSplit.hasHistory && (
                      <button
                        type="button"
                        className={`chat-history-toggle-btn ${isShowingCompactHistory ? "is-active" : ""}`}
                        aria-label={
                          isShowingCompactHistory
                            ? t("返回当前对话")
                            : t("查看压缩前历史记录")
                        }
                        aria-pressed={isShowingCompactHistory}
                        title={
                          isShowingCompactHistory
                            ? t("返回当前对话")
                            : t("查看压缩前历史记录")
                        }
                        onClick={() => {
                          setViewingCompactHistory((v) => !v);
                          timeline.jumpToBottom();
                        }}
                      >
                        <svg
                          width="15"
                          height="15"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                          <path d="M3 3v5h5" />
                          <path d="M12 7v5l3 2" />
                        </svg>
                      </button>
                    )}
                    <ChatClipboardDock
                      items={state.clipboard ?? []}
                      onPick={(text) => {
                        const next = draft.trim() ? `${draft}\n${text}` : text;
                        updateDraft(next);
                        const box = document.querySelector<HTMLTextAreaElement>(
                          ".composer textarea",
                        );
                        box?.focus();
                      }}
                      onDelete={(id) => {
                        void local({ method: "clipboard.delete", id }).catch(
                          () => {},
                        );
                      }}
                      onClear={() => {
                        void local({ method: "clipboard.clear" }).catch(
                          () => {},
                        );
                      }}
                    />
                    <div
                      ref={timeline.viewport}
                      className="timeline"
                      role="region"
                      aria-label={t("聊天记录")}
                      data-following={!timeline.showScrollBottom}
                      onScroll={timeline.onScroll}
                    >
                      <div ref={timeline.content} className="timeline-content">
                        <Suspense fallback={null}>
                          {conversationRows.map((row) => {
                            if (row.kind === "tools") {
                              return (
                                <ToolActivityGroup
                                  key={row.messages[0].id}
                                  messages={row.messages}
                                  visibility={prefs.toolCallVisibility}
                                  timestampFormat={prefs.timestampFormat}
                                  loadText={loadChatText}
                                  notify={notify}
                                />
                              );
                            }
                            const { message: m, prompt } = row;
                            return (
                              <MessageCard
                                key={m.id}
                                message={m}
                                agent={m.agent ?? active?.agent}
                                workspacePath={
                                  state.workspaces.find(
                                    (w) =>
                                      w.id ===
                                      (active?.workspace ?? activeGroup?.workspace),
                                  )?.path
                                }
                                timestampFormat={prefs.timestampFormat}
                                onPreviewAttachment={(att) =>
                                  openAttachmentPreview({
                                    name: att.name,
                                    path: att.path,
                                    isImage: att.isImage,
                                  })
                                }
                                mark={
                                  m.role === "assistant" &&
                                  (m.agent ? <Mark id={m.agent} /> : active && <Mark id={active.agent} />)
                                }
                                loadText={loadChatText}
                                onResend={
                                  !isShowingCompactHistory && m.role === "user"
                                    ? (editedText) => submitMessage(editedText, false, undefined, m.id)
                                    : undefined
                                }
                                onQuote={
                                  !isShowingCompactHistory &&
                                  (m.role === "user" || m.role === "assistant") &&
                                  m.text.trim()
                                    ? quoteMessage
                                    : undefined
                                }
                                onReplay={
                                  !isShowingCompactHistory && prompt
                                    ? () => replayPrompt(prompt)
                                    : undefined
                                }
                                resendDisabled={messageSendingLocked}
                                notify={notify}
                              />
                            );
                          })}
                        </Suspense>

                        {!isShowingCompactHistory &&
                          requests.map((request) => (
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
                        {!isShowingCompactHistory &&
                          (turnProgress || active?.status === "running") && (() => {
                          const liveMetrics = state.selected?.metrics?.live;
                          const since = turnProgress?.since ?? liveMetrics?.startedAt ?? active?.updatedAt ?? Date.now();
                          const elapsedText = formatElapsedZh(Math.max(0, Date.now() - since));
                          const liveTokens =
                            liveMetrics?.tokens ??
                            ((state.selected?.metrics?.totalInput ?? 0) +
                              (state.selected?.metrics?.totalOutput ?? 0));
                          return (
                            <div className="turn-progress is-kettu-live">
                              <span className="turn-matrix-dots" aria-hidden="true">
                                <i /><i /><i />
                                <i /><i /><i />
                                <i /><i /><i />
                              </span>
                              <span className="turn-elapsed">{elapsedText}</span>
                              {liveTokens > 0 && (
                                <span className="turn-token-pill">
                                  {formatCompactTokensZh(liveTokens)} token
                                </span>
                              )}
                              <span role="status" className="turn-status-text">
                                {turnProgress?.message || t("处理中")}
                              </span>
                            </div>
                          );
                        })()}
                        {!isShowingCompactHistory &&
                          !!gitWorkspace &&
                          !sshWorkspace &&
                          !turnProgress &&
                          active?.status !== "running" &&
                          displayedMessages.some((m) => m.role === "assistant") && (
                            <ChatChangesBar
                              workspace={gitWorkspace}
                              refreshKey={
                                gitChangesRefreshKey + (active?.updatedAt ?? 0)
                              }
                              load={local}
                              onInspectRepo={(repoId) => {
                                setGitSelectedRepo(repoId);
                                setRightPanel("git");
                              }}
                              onCommitRepo={(repoId) => {
                                setGitSelectedRepo(repoId);
                                setRightPanel("git");
                                setGitFocusCommitSignal((n) => n + 1);
                              }}
                              onNotify={notify}
                            />
                          )}
                      </div>
                    </div>

                    {timeline.showScrollBottom && (
                      <button
                        type="button"
                        className="to-bottom-btn"
                        title={t("回到底部")}
                        aria-label={t("回到底部")}
                        onClick={timeline.jumpToBottom}
                      >
                        <ArrowDownIcon size={15} />
                      </button>
                    )}
                  </div>

                  {!isShowingCompactHistory && (
                    <div className="compose-dock">
                      {composerNode}
                    </div>
                  )}
                </>
              )}
            </div>

            <aside
              id="workbench-right-panel"
              className={`workbench-right ${showGameSim ? "is-game-sim" : ""} ${showWorkflowInspector && activeWorkflow ? "is-workflow-inspector" : ""}`}
              aria-label={t("右侧栏")}
              hidden={
                showWorkflowInspector
                  ? !activeWorkflow
                  : showPreview
                    ? !previewAttachment
                    : showGameSim
                      ? !activeManagedGame
                      : showFiles
                        ? !terminalWorkspace
                        : !showChanges || !gitWorkspace
              }
            >
              <WorkbenchPanelHandle
                side="right"
                controls="workbench-right-panel"
                width={rightPanelWidth}
                min={220}
                max={1400}
                onWidth={setRightPanelWidth}
              />
              {showWorkflowInspector && activeWorkflow && (() => {
                const activeStepSessionId = latestRoundForStep(
                  activeWorkflow,
                  selectedWorkflowStepId,
                )?.sessionId;
                const isStepSessionActive = Boolean(
                  activeStepSessionId && selected === activeStepSessionId,
                );
                const showComposerInInspector = Boolean(
                  isStepSessionActive ||
                    activeWorkflowStep?.mode === "input" ||
                    activeWorkflowStep,
                );
                const stepSession = activeStepSessionId
                  ? state.sessions.find((s) => s.id === activeStepSessionId)
                  : undefined;
                const currentNeedChoice = activeWorkflowNeedKey
                  ? workflowNeedChoices[activeWorkflowNeedKey] ?? ""
                  : "";
                const currentNeedOutcome = activeWorkflowNeedKey
                  ? workflowNeedOutcomes[activeWorkflowNeedKey] ?? ""
                  : "";
                return (
                  <WorkflowInspectorPanel
                    run={activeWorkflow}
                    selectedStepId={selectedWorkflowStepId}
                    tab={workflowInspectorTab}
                    onTabChange={setWorkflowInspectorTab}
                    onSelectStep={(stepId) => {
                      setSelectedWorkflowStepId(stepId);
                      const r = latestRoundForStep(activeWorkflow, stepId);
                      setSelected(r?.sessionId);
                    }}
                    onClose={() => setRightPanel(undefined)}
                    onOpenStandaloneSession={(sessionId) => {
                      display(sessionId);
                    }}
                    stepMessages={
                      isStepSessionActive
                        ? messages
                        : state.selected?.id === activeStepSessionId
                          ? state.selected?.messages ?? []
                          : []
                    }
                    stepSessionStatus={stepSession?.status}
                    agentInfos={state.agents}
                    timestampFormat={prefs.timestampFormat}
                    toolCallVisibility={prefs.toolCallVisibility}
                    renderMark={(id) => <Mark id={id} />}
                    renderStepModelPicker={(stepId) =>
                      renderWorkflowStepModelPicker(activeWorkflow, stepId)
                    }
                    loadText={loadChatText}
                    notify={notify}
                    onPreviewAttachment={(att) =>
                      openAttachmentPreview({
                        name: att.name,
                        path: att.path,
                        isImage: att.isImage,
                      })
                    }
                    onResendMessage={(editedText, replaceMessageId) =>
                      submitMessage(editedText, false, undefined, replaceMessageId)
                    }
                    onQuoteMessage={quoteMessage}
                    needChoice={currentNeedChoice}
                    onNeedChoiceChange={(stepId, nextChoice) => {
                      const key = `${activeWorkflow.id}:${stepId}`;
                      setWorkflowNeedChoices((prev) => ({ ...prev, [key]: nextChoice }));
                    }}
                    needOutcome={currentNeedOutcome}
                    onNeedOutcomeChange={(stepId, nextOutcome) => {
                      const key = `${activeWorkflow.id}:${stepId}`;
                      setWorkflowNeedOutcomes((prev) => ({ ...prev, [key]: nextOutcome }));
                    }}
                    onConsumeComposerInput={() => {
                      const raw = draft.trim();
                      const combined =
                        pendingAttachments.length > 0
                          ? formatPromptWithAttachments(raw, pendingAttachments)
                          : raw;
                      if (raw || pendingAttachments.length > 0) {
                        updateDraft("");
                        setPendingAttachments([]);
                      }
                      return combined;
                    }}
                    onFocusComposer={() => {
                      composerInput.current?.focus();
                    }}
                    composerMode={effectiveWorkflowComposerMode}
                    onComposerModeChange={(nextMode) => {
                      setWorkflowComposerMode(nextMode);
                      setTimeout(() => composerInput.current?.focus(), 20);
                    }}
                    approvalsSlot={
                      isStepSessionActive && requests.length > 0 ? (
                        <>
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
                        </>
                      ) : undefined
                    }
                    turnProgressSlot={
                      isStepSessionActive && (turnProgress || stepSession?.status === "running")
                        ? (() => {
                            const liveMetrics = state.selected?.metrics?.live;
                            const since =
                              turnProgress?.since ??
                              liveMetrics?.startedAt ??
                              stepSession?.updatedAt ??
                              Date.now();
                            const elapsedText = formatElapsedZh(
                              Math.max(0, Date.now() - since),
                            );
                            const liveTokens =
                              liveMetrics?.tokens ??
                              ((state.selected?.metrics?.totalInput ?? 0) +
                                (state.selected?.metrics?.totalOutput ?? 0));
                            return (
                              <div className="turn-progress is-kettu-live">
                                <span className="turn-matrix-dots" aria-hidden="true">
                                  <i /><i /><i />
                                  <i /><i /><i />
                                  <i /><i /><i />
                                </span>
                                <span className="turn-elapsed">{elapsedText}</span>
                                {liveTokens > 0 && (
                                  <span className="turn-token-pill">
                                    {formatCompactTokensZh(liveTokens)} token
                                  </span>
                                )}
                                <span role="status" className="turn-status-text">
                                  {turnProgress?.message || t("处理中")}
                                </span>
                              </div>
                            );
                          })()
                        : undefined
                    }
                    composerSlot={showComposerInInspector ? composerNode : undefined}
                    onCommand={async (cmd) => {
                      const res = await local(cmd);
                      refreshState();
                      return res;
                    }}
                    onSendToStepSession={async (sid, text) => {
                      await local({ method: "send", session: sid, text });
                      refreshState();
                    }}
                    onStopStepSession={async (sid) => {
                      await local({ method: "stop", session: sid });
                      refreshState();
                    }}
                  />
                );
              })()}
              {showPreview && previewAttachment && (
                <AttachmentPreviewPanel
                  key={previewAttachment.path}
                  attachment={previewAttachment}
                  visible={showPreview}
                  onClose={() => setRightPanel(undefined)}
                  notify={notify}
                />
              )}
              {activeManagedGame && (
                <GameSimulatorPanel
                  key={activeManagedGame.dir}
                  game={activeManagedGame}
                  visible={showGameSim}
                  load={local}
                  onClose={() => setRightPanel(undefined)}
                  onOpenPublish={() => {
                    setGameStudioInitialDir(activeManagedGame.dir);
                    setView("games");
                  }}
                  notify={notify}
                />
              )}
              {terminalWorkspace && (
                <ProjectFilesPanel
                  key={terminalWorkspace.id}
                  workspace={terminalWorkspace}
                  visible={showFiles}
                  load={local}
                  onClose={() => setRightPanel(undefined)}
                  notify={notify}
                />
              )}
              {!!gitWorkspace && (
                <div className="git-panel-slot" hidden={!showChanges}>
                  <GitPanel
                    key={gitWorkspace}
                    workspace={gitWorkspace}
                    visible={showChanges}
                    workspaceName={chosenWorkspaceObj?.name ?? ""}
                    selectedRepo={gitSelectedRepo}
                    focusCommitSignal={gitFocusCommitSignal}
                    load={local}
                    close={() => setRightPanel(undefined)}
                    layout={prefs.diffLayout}
                    wordWrap={prefs.diffWordWrap}
                    onToggleLayout={() =>
                      updatePrefs({
                        diffLayout: prefs.diffLayout === "split" ? "unified" : "split",
                      })
                    }
                    onToggleWrap={() => updatePrefs({ diffWordWrap: !prefs.diffWordWrap })}
                    onCopied={(msg) => notify(msg, "success")}
                    onNotify={notify}
                    onRepoChange={setGitSelectedRepo}
                    onGitMutated={() => setGitChangesRefreshKey((n) => n + 1)}
                  />
                </div>
              )}
            </aside>
          </div>
        )}
        {terminalProject && (
          <Suspense fallback={null}>
            <ProjectTerminal
              path={terminalProject.path}
              name={terminalProject.name}
              currentProject={terminalWorkspace}
              visible={view === "chat" && terminalVisible && !sshWorkspace}
              onHide={() => {
                setTerminalVisible(false);
                composerInput.current?.focus();
              }}
              onClose={() => {
                setTerminalProject(undefined);
                setTerminalVisible(false);
                composerInput.current?.focus();
              }}
            />
          </Suspense>
        )}
      </section>

      {sshDialogOpen && (
        <SshWorkspaceDialog initial={sshWorkspace} listHosts={listSshHosts} connect={connectSshWorkspace}
          onClose={() => setSshDialogOpen(false)} />
      )}
      {editingWorkflow !== undefined && (
        <WorkflowEditorModal
          initial={editingWorkflow}
          onClose={() => setEditingWorkflow(undefined)}
          onSave={async (workflow) => {
            await local({ method: "workflow.template.save", workflow });
            refreshState();
            setWorkflowSelection({ kind: "library", workflowId: workflow.id });
            notify(t("已保存工作流模板"), "success");
          }}
          onDelete={async (workflowId) => {
            await local({ method: "workflow.template.delete", workflowId });
            refreshState();
            setWorkflowSelection(null);
            notify(t("已删除自定义模板"), "info");
          }}
        />
      )}
      {sidebarMenu && (
        <SidebarContextMenu
          menu={sidebarMenu}
          onAction={(action) => void runSidebarAction(sidebarMenu.entry, action)}
          onClose={closeSidebarMenu}
        />
      )}
      {renameEntry && (
        <SidebarRenameDialog
          entry={renameEntry}
          onClose={() => setRenameEntry(undefined)}
          onSave={async (title) => {
            await local({
              method: "entry.rename",
              kind: renameEntry.kind,
              id: renameEntry.id,
              title,
            });
            notify(t("名称已更新"), "success");
          }}
        />
      )}

      <CommandPalette
        open={paletteOpen}
        actions={paletteActions}
        onClose={() => setPaletteOpen(false)}
      />

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast-item is-${t.tone}`}>
              <span>{t.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const PERMISSION_MODE_OPTIONS: {
  id: PermissionMode;
  label: string;
  desc: string;
  tone?: "warn";
}[] = [
  {
    id: "always-ask",
    label: "Always ask",
    desc: "每次命令与写入操作均询问批准",
  },
  {
    id: "write",
    label: "Write",
    desc: "自动允许文件编辑，命令执行仍需批准",
  },
  {
    id: "full-access",
    label: "Full access",
    desc: "自动批准全部操作，灵动岛不再弹出授权",
    tone: "warn",
  },
];

function PermissionModePicker({
  mode,
  onChange,
}: {
  mode: PermissionMode;
  onChange: (next: PermissionMode) => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current =
    PERMISSION_MODE_OPTIONS.find((opt) => opt.id === mode) ??
    PERMISSION_MODE_OPTIONS[0];

  return (
    <div ref={rootRef} className="permission-picker">
      <button
        type="button"
        className={`permission-trigger is-${current.id} ${open ? "is-open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("执行权限：{p0} — {p1}", { p0: current.label, p1: t(current.desc) })}
        onClick={() => setOpen((v) => !v)}
      >
        <ShieldAlertIcon size={12} />
        <span>{current.label}</span>
        <ChevronDownIcon size={11} className="permission-caret" />
      </button>

      {open && (
        <div className="permission-menu" role="menu" aria-label={t("权限模式")}>
          {PERMISSION_MODE_OPTIONS.map((opt) => {
            const active = opt.id === current.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`permission-option ${active ? "is-active" : ""} ${
                  opt.tone === "warn" ? "is-warn" : ""
                }`}
                onClick={() => {
                  onChange(opt.id);
                  setOpen(false);
                }}
              >
                <span className="permission-option-main">
                  <strong>{opt.label}</strong>
                  <small>{t(opt.desc)}</small>
                </span>
                {active && <CheckIcon size={13} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function statusLabel(status: Session["status"]) {
  return {
    idle: t("空闲"),
    running: t("运行中"),
    waiting: t("等待授权"),
    failed: t("出错"),
  }[status];
}

type Task = <T>(run: () => Promise<T>) => Promise<T | undefined>;

function UsagePanel({ infos }: { infos: AgentInfo[] }) {
  useLocale();
  const [usageRange, setUsageRange] = useState<UsageRange>("24h");
  const history = useTokenHistory(true, usageRange);
  const usageStatus =
    history === undefined ? t("正在读取本机会话记录…")
    : history === null ? t("暂时无法读取本机用量，正在重试。")
    : t("尚未找到本机 Token 用量。");
  const recent = sumTokens(history?.buckets ?? []);
  const recorded =
    recent ??
    sumTokens(
      infos.flatMap(({ observedTokens }) => observedTokens ? [observedTokens] : []),
    );
  const totalInput = recorded?.input ?? 0;
  const totalOutput = recorded?.output ?? 0;
  const totalCached = recorded?.cached ?? 0;
  const totalTokens = totalInput + totalOutput;
  const cacheRate =
    totalInput > 0 ? Math.round((totalCached / totalInput) * 100) : 0;
  const totalEstimatedUsd = infos.reduce(
    (sum, item) => sum + (estimateCostUsd(item.observedTokens, item.id) ?? 0),
    0,
  );
  const rangeName =
    usageRange === "24h"
      ? t("近 24 小时")
      : usageRange === "7d"
        ? t("近 7 天")
        : t("近 30 天");

  return (
    <div className="settings-scroll">
      <div className="settings-container wide">
        <div className="usage-summary-row is-five">
          <div className="kpi-tile">
            <span>{recent ? t("{p0}总 Token", { p0: rangeName }) : t("工作台累计总 Token")}</span>
            <strong title={count.format(totalTokens)}>
              {formatCompact(totalTokens)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>{t("输入 Token")}</span>
            <strong title={count.format(totalInput)}>
              {formatCompact(totalInput)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>{t("输出 Token")}</span>
            <strong title={count.format(totalOutput)}>
              {formatCompact(totalOutput)}
            </strong>
          </div>
          <div className="kpi-tile">
            <span>{t("缓存读取占比")}</span>
            <strong>{totalInput > 0 ? `${cacheRate}%` : "--"}</strong>
          </div>
          <div className="kpi-tile">
            <span>{t("估算累计费用")}</span>
            <strong>
              {totalEstimatedUsd > 0 ? `$${totalEstimatedUsd.toFixed(2)}` : "--"}
            </strong>
          </div>
        </div>

        <IslandTokenOverview
          history={history}
          range={usageRange}
          changeRange={setUsageRange}
          variant="panel"
        />

        {!recorded && <p className="usage-empty">{usageStatus}</p>}

        <div className="usage-grid">
          {infos
            .filter((info) =>
              info.enabled ||
              info.observedTokens ||
              history?.buckets.some((bucket) => bucket.agent === info.id),
            )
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
                          ? (info.version ?? t("已安装"))
                          : t("未检测到 CLI")}
                      </small>
                    </div>
                    <UsageRing
                      items={ringItems}
                      size={42}
                      strokeWidth={3.8}
                      label={t("{p0} 剩余额度", { p0: agentOf(info.id).name })}
                    >
                      <span>
                        {primaryRemaining === undefined
                          ? "--"
                          : `${primaryRemaining}%`}
                      </span>
                    </UsageRing>
                  </header>
                  <AgentUsage
                    info={info}
                    recent={recentAgentTokens(history, info.id)}
                  />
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
  useLocale();
  const start = useRef<number | undefined>(undefined);
  const dragged = useRef(false);
  return (
    <button
      type="button"
      role="switch"
      aria-label={t("启用 {p0}", { p0: name })}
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
  useLocale();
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
            <h2>{t("已接入的 Agent")}</h2>
            <p>
              {t("查看本机 CLI、授权状态和可用模型，管理工作台与灵动岛中的 Agent。")}
            </p>
          </div>
          <button
            type="button"
            disabled={!!pending}
            onClick={() => void run("refresh", { method: "agent.refresh" })}
          >
            <RefreshIcon size={13} />
            {pending === "refresh" ? t("正在检查…") : t("重新检测")}
          </button>
        </div>

        <AddAgent
          busy={!!pending}
          add={async (values) => {
            setPending("add");
            try {
              return !!(
                await task(() =>
                  local<{ accepted: boolean }>({
                    method: "agent.add",
                    ...values,
                  }),
                )
              )?.accepted;
            } finally {
              setPending(undefined);
            }
          }}
        />
        <div className="settings-list">
          {state.agents.map((info) => {
            const a = agentOf(info.id);
            const remaining = remainingQuota(info.quota);
            const ready = info.auth === "signed-in";
            const authLabel = info.loginPending
              ? t("等待完成授权")
              : ready
                ? info.authMethod === "api-key"
                  ? t("API Key 已配置")
                  : info.authMethod === "provider"
                    ? t("已检测到本机授权")
                    : t("已登录")
                : info.auth === "sign-in-required"
                  ? t("未检测到授权")
                  : info.installed || info.login
                    ? t("暂无法读取授权状态")
                    : "";
            const busy = !!pending;
            const shownEnabled = enableChanges[info.id] ?? info.enabled;
            return (
              <div className="agent-entry" key={info.id}>
                <div className="setting-row">
                  <Mark id={info.id} info={info} ring />
                  <div className="setting-name">
                    <b>{a.name}</b>
                    <small>
                      {info.detecting && !info.version
                        ? t("正在检测…")
                        : info.installed
                          ? (info.version ?? t("已安装"))
                          : t("未检测到 CLI")}{" "}
                      {authLabel && (
                        <span
                          className={`agent-auth ${
                            ready && !info.loginPending ? "ready" : ""
                          }`}
                        >
                          {authLabel}
                        </span>
                      )}
                      {remaining !== undefined && t(" · 剩余 {p0}%", { p0: remaining })}
                    </small>
                    {info.detail && <small>{t(info.detail)}</small>}
                    {info.loginPending && (
                      <small role="status">
                        {info.id === "pi" || info.id === "omp"
                          ? t("在终端输入 /login，完成后自动检测。")
                          : t("在打开的窗口完成授权，状态会自动刷新。")}
                      </small>
                    )}
                    {info.observedTokens && (
                      <small>
                        {t("工作台记录 · 输入")}{" "}
                        {info.observedTokens.input.toLocaleString()} {t("· 输出")}{" "}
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
                          ? t("重新打开")
                          : ready
                            ? t("管理授权")
                            : t("登录 / 授权")}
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
                        {t("更新")}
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
                        {t("检查状态")}
                      </button>
                    )}
                    {isCustomAgent(info.id) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(info.id, {
                            method: "agent.remove",
                            agent: info.id,
                          })
                        }
                      >
                        {t("移除")}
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
                <AgentModels
                  info={info}
                  busy={busy}
                  refresh={() =>
                    void run(info.id, {
                      method: "agent.refresh",
                      agent: info.id,
                    })
                  }
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CloudPanel({ state, task }: { state: State; task: Task }) {
  useLocale();
  const [url, setURL] = useState(
    state.cloud?.url ||
      (import.meta as { env?: Record<string, string | undefined> }).env
        ?.VITE_CODEXHUD_URL ||
      "",
  );
  const [loginMode, setLoginMode] = useState<
    "email" | "password" | "reset"
  >("email");
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [pwdTarget, setPwdTarget] = useState(state.cloud?.accountLabel || "");
  const [pwdCode, setPwdCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const cloud = state.cloud;
  const tunnel = state.tunnel;
  const [tunnelName, setTunnelName] = useState(tunnel?.name || "");
  const [selectedTunnelAddr, setSelectedTunnelAddr] = useState("");
  const [tunnelInvite, setTunnelInvite] = useState("");

  const isOAuthAccount = Boolean(
    cloud?.signedIn &&
      (cloud.accountProvider === "google" ||
        cloud.accountProvider === "apple" ||
        (cloud.accountLabel &&
          !cloud.accountLabel.includes("@") &&
          !/^\+?\d{10,15}$/.test(cloud.accountLabel.trim()))),
  );
  const oauthAccountId = cloud?.accountId || cloud?.accountLabel || "";

  useEffect(() => {
    if (isOAuthAccount) return;
    if (cloud?.accountLabel && !pwdTarget) setPwdTarget(cloud.accountLabel);
  }, [isOAuthAccount, cloud?.accountLabel]);

  useEffect(() => {
    if (tunnel?.name && !tunnelName) setTunnelName(tunnel.name);
  }, [tunnel?.name]);

  const activeTunnelInvite = tunnelInvite || tunnel?.invite || "";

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
      setStatus(t("请在浏览器完成登录，工作台将同步账号状态。"));
    });
  }

  return (
    <div className="settings-scroll">
      <div className="settings-container wide">
        <div className="cloud-grid">
          <Section
            title={t("直连加密隧道（推荐）")}
            description={t("手机 App 通过局域网端到端加密直连此电脑（默认端口 43188），同账号云端中继共用同一安全配对码。")}
          >
            <div className="actions">
              <button
                type="button"
                className={tunnel?.running ? "" : "primary"}
                disabled={pending}
                onClick={() =>
                  void operation(async () => {
                    if (tunnel?.running) {
                      await local({ method: "tunnel.stop" });
                      setTunnelInvite("");
                      setStatus(t("直连加密隧道已停止。"));
                    } else {
                      await local({
                        method: "tunnel.start",
                        port: 43188,
                        publicUrl: "",
                      });
                      setStatus(t("直连加密隧道已启动，可使用手机 App 扫码连接。"));
                    }
                  })
                }
              >
                {tunnel?.running ? t("停止隧道") : t("启动加密隧道")}
              </button>
              <span
                className={`agent-auth ${tunnel?.running ? "ready" : ""}`}
                style={{ marginInlineStart: "auto" }}
              >
                {tunnel?.running
                  ? t("监听中 :{p0} · {p1} 台手机已连", { p0: tunnel.port, p1: tunnel.connectedPeers })
                  : t("未启动")}
              </span>
            </div>

            <label>
              {t("环境名称（手机端显示）")}
              <input
                value={tunnelName}
                placeholder={t("例如：vector 的 Mac mini")}
                onChange={(e) => setTunnelName(e.target.value)}
              />
            </label>

            <div className="actions">
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  void operation(async () => {
                    await local({
                      method: "tunnel.configure",
                      name: tunnelName.trim() || undefined,
                      port: 43188,
                      publicUrl: "",
                    });
                    if (tunnel?.running) {
                      const res = await local<{ invite: string }>({
                        method: "tunnel.invite",
                        url: selectedTunnelAddr || undefined,
                      });
                      setTunnelInvite(res.invite);
                    }
                    setStatus(t("隧道配置已保存。"));
                  })
                }
              >
                {t("保存隧道配置")}
              </button>
              {tunnel?.running && tunnel.addresses.length > 0 && (
                <select
                  aria-label={t("选择局域网地址")}
                  value={selectedTunnelAddr || tunnel.addresses[0]}
                  onChange={(e) => {
                    const nextUrl = e.target.value;
                    setSelectedTunnelAddr(nextUrl);
                    void operation(async () => {
                      const res = await local<{ invite: string }>({
                        method: "tunnel.invite",
                        url: nextUrl,
                      });
                      setTunnelInvite(res.invite);
                    });
                  }}
                >
                  {tunnel.addresses.map((addr) => (
                    <option key={addr} value={addr}>
                      {addr}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div
              className="actions"
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                background: "rgba(255, 255, 255, 0.04)",
                border: "1px solid var(--border, rgba(255, 255, 255, 0.08))",
                alignItems: "center",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span className="muted" style={{ fontSize: 12 }}>
                  {t("PC 安全配对码（局域网直连与远程中继共用双向验证）")}
                </span>
                <strong
                  style={{
                    fontSize: 18,
                    letterSpacing: "0.14em",
                    fontFamily: "var(--mono, ui-monospace, monospace)",
                  }}
                >
                  {tunnel?.pairCode || cloud?.pairCode || t("生成中…")}
                </strong>
              </div>
              <div className="actions" style={{ marginInlineStart: "auto" }}>
                <button
                  type="button"
                  disabled={pending || !(tunnel?.pairCode || cloud?.pairCode)}
                  onClick={() => {
                    const codeVal = tunnel?.pairCode || cloud?.pairCode || "";
                    if (!codeVal) return;
                    void navigator.clipboard
                      ?.writeText(codeVal)
                      .then(() => setStatus(t("已复制配对码：{p0}", { p0: codeVal })))
                      .catch(() => setStatus(t("当前配对码：{p0}", { p0: codeVal })));
                  }}
                >
                  {t("复制配对码")}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    void operation(async () => {
                      const next = await local<{ invite?: string; pairCode?: string }>({
                        method: "tunnel.rotatePairCode",
                      });
                      setTunnelInvite(next?.invite || "");
                      setStatus(
                        t("配对码已重新生成（{p0}），原有手机连接已断开，请使用新二维码重新扫码配对。", { p0: next?.pairCode ?? "" }),
                      );
                    })
                  }
                >
                  {t("重新生成配对码")}
                </button>
              </div>
            </div>

            {tunnel?.running && activeTunnelInvite && (
              <>
                <div className="pair-qr">
                  <QRCodeSVG
                    title={t("CodexHUD 隧道直连二维码")}
                    value={activeTunnelInvite}
                    size={170}
                    marginSize={3}
                  />
                </div>
                <textarea
                  aria-label={t("隧道直连码")}
                  rows={3}
                  readOnly
                  value={activeTunnelInvite}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <small>
                  {t("在手机 CodexHUD「设置 → 环境与隧道」中扫码或粘贴此连接码，手机会自动记住当前配对码（")}{tunnel.pairCode}{t("），双方连接时将使用配对码进行双向加密验证。")}
                </small>
              </>
            )}
            {tunnel?.issue && <small>{tunnel.issue}</small>}
          </Section>

          <Section
            title={cloud?.signedIn ? t("账号已登录") : t("登录账号")}
            description={
              cloud?.signedIn
                ? t("当前 PC 已登录账号，同账号手机端将自动同步并优先走局域网加密直连；安全配对码与上方「直连加密隧道（推荐）」共用。")
                : t("使用邮箱验证码、密码或第三方账号登录。")
            }
          >
            {cloud?.signedIn ? (
              isOAuthAccount ? (
                <div className="actions" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span className={`agent-auth ${cloud?.connected ? "ready" : ""}`}>
                      {cloud?.connected ? t("账号同步已连接") : t("已登录")}
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {t("账号 ID：")}
                      <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", userSelect: "text" }}>
                        {oauthAccountId || t("已登录")}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      void operation(async () => {
                        await local({ method: "cloud.logout" });
                        setPwdTarget("");
                        setPwdCode("");
                        setNewPassword("");
                        setConfirmPassword("");
                        setStatus(t("已退出账号。"));
                      })
                    }
                  >
                    {t("退出账号")}
                  </button>
                </div>
              ) : (
                <>
                  <div className="actions">
                    <span className={`agent-auth ${cloud?.connected ? "ready" : ""}`}>
                      {cloud?.connected ? t("账号同步已连接") : t("已登录")}
                    </span>
                    {cloud?.accountLabel && (
                      <span className="muted" style={{ fontSize: 12 }}>
                        {cloud.accountLabel}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        void operation(async () => {
                          await local({ method: "cloud.logout" });
                          setPwdTarget("");
                          setPwdCode("");
                          setNewPassword("");
                          setConfirmPassword("");
                          setStatus(t("已退出登录。"));
                        })
                      }
                    >
                      {t("退出登录")}
                    </button>
                  </div>

                  <div
                    style={{
                      marginTop: 12,
                      paddingTop: 12,
                      borderTop: "1px solid var(--border, rgba(255,255,255,0.08))",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    <strong style={{ fontSize: 13 }}>
                      {cloud?.hasPassword ? t("修改登录密码（需验证码）") : t("设置登录密码（需验证码）")}
                    </strong>
                    <small className="muted">
                      {t("向当前账号绑定的邮箱发送验证码，验证通过后即可")}{cloud?.hasPassword ? t("修改") : t("设置")}{t("密码。")}
                    </small>
                    <label>
                      {t("验证邮箱")}
                      <input
                        value={pwdTarget}
                        placeholder="you@example.com"
                        onChange={(e) => setPwdTarget(e.target.value)}
                      />
                    </label>
                    <div className="actions">
                      <input
                        value={pwdCode}
                        placeholder={t("6 位验证码")}
                        maxLength={6}
                        onChange={(e) => setPwdCode(e.target.value)}
                      />
                      <button
                        type="button"
                        disabled={!pwdTarget.trim() || pending}
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.otp",
                              channel: "email",
                              target: pwdTarget.trim(),
                            });
                            setStatus(t("验证码已发送，请查收邮件。"));
                          })
                        }
                      >
                        {t("发送验证码")}
                      </button>
                    </div>
                    <label>
                      {t("新密码（至少 6 位）")}
                      <input
                        type="password"
                        value={newPassword}
                        placeholder={t("请输入新密码")}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                    </label>
                    <label>
                      {t("确认新密码")}
                      <input
                        type="password"
                        value={confirmPassword}
                        placeholder={t("请再次输入新密码")}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </label>
                    <div className="actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={
                          pending ||
                          !pwdTarget.trim() ||
                          pwdCode.trim().length !== 6 ||
                          newPassword.length < 6 ||
                          newPassword !== confirmPassword
                        }
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.setPassword",
                              target: pwdTarget.trim(),
                              code: pwdCode.trim(),
                              newPassword,
                            });
                            setPwdCode("");
                            setNewPassword("");
                            setConfirmPassword("");
                            setStatus(
                              cloud?.hasPassword ? t("密码已修改。") : t("密码已设置。"),
                            );
                          })
                        }
                      >
                        {cloud?.hasPassword ? t("验证并修改密码") : t("验证并设置密码")}
                      </button>
                    </div>
                  </div>
                </>
              )
            ) : (
              <>
                <div className="actions">
                  <span className="muted" style={{ fontSize: 12 }}>
                    {t("方式")}
                  </span>
                  <div className="segmented-group">
                    <button
                      type="button"
                      className={`segmented-btn ${
                        loginMode === "email" ? "chosen" : ""
                      }`}
                      onClick={() => {
                        setLoginMode("email");
                        setCode("");
                        setPassword("");
                        setStatus("");
                      }}
                    >
                      {t("邮箱验证码")}
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${
                        loginMode === "password" ? "chosen" : ""
                      }`}
                      onClick={() => {
                        setLoginMode("password");
                        setCode("");
                        setStatus("");
                      }}
                    >
                      {t("密码登录")}
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${
                        loginMode === "reset" ? "chosen" : ""
                      }`}
                      onClick={() => {
                        setLoginMode("reset");
                        setCode("");
                        setNewPassword("");
                        setConfirmPassword("");
                        setStatus("");
                      }}
                    >
                      {t("修改密码")}
                    </button>
                  </div>
                </div>
                <label>
                  {t("邮箱地址")}
                  <input
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    placeholder="you@example.com"
                  />
                </label>
                {loginMode === "password" ? (
                  <>
                    <label>
                      {t("登录密码")}
                      <input
                        type="password"
                        value={password}
                        placeholder={t("请输入密码")}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                    <div className="actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={!target.trim() || !password || pending}
                        onClick={() => {
                          if (password.length < 6) {
                            setStatus(t("密码至少 6 位。"));
                            return;
                          }
                          void operation(async () => {
                            await local({
                              method: "cloud.passwordLogin",
                              target: target.trim(),
                              password,
                            });
                            setPassword("");
                            setStatus(t("登录成功。"));
                          });
                        }}
                      >
                        {t("密码登录")}
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void oauth("google")}
                      >
                        Google
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void oauth("apple")}
                      >
                        Apple
                      </button>
                    </div>
                  </>
                ) : loginMode === "reset" ? (
                  <>
                    <div className="actions">
                      <input
                        value={code}
                        placeholder={t("6 位验证码")}
                        maxLength={6}
                        onChange={(e) => setCode(e.target.value)}
                      />
                      <button
                        type="button"
                        disabled={!target.trim() || pending}
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.otp",
                              channel: "email",
                              target: target.trim(),
                            });
                            setStatus(t("验证码已发送，请查收邮件。"));
                          })
                        }
                      >
                        {t("发送验证码")}
                      </button>
                    </div>
                    <label>
                      {t("新密码（至少 6 位）")}
                      <input
                        type="password"
                        value={newPassword}
                        placeholder={t("请输入新密码")}
                        onChange={(e) => setNewPassword(e.target.value)}
                      />
                    </label>
                    <label>
                      {t("确认新密码")}
                      <input
                        type="password"
                        value={confirmPassword}
                        placeholder={t("请再次输入新密码")}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                      />
                    </label>
                    <div className="actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={
                          pending ||
                          !target.trim() ||
                          code.trim().length !== 6 ||
                          newPassword.length < 6 ||
                          newPassword !== confirmPassword
                        }
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.resetPassword",
                              target: target.trim(),
                              code: code.trim(),
                              newPassword,
                            });
                            setCode("");
                            setNewPassword("");
                            setConfirmPassword("");
                            setLoginMode("password");
                            setStatus(t("密码已修改，请使用新密码登录。"));
                          })
                        }
                      >
                        {t("验证并修改密码")}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="actions">
                      <input
                        value={code}
                        placeholder={t("6 位验证码")}
                        maxLength={6}
                        onChange={(e) => setCode(e.target.value)}
                      />
                      <button
                        type="button"
                        disabled={!target.trim() || pending}
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.otp",
                              channel: loginMode,
                              target: target.trim(),
                            });
                            setStatus(t("验证码已发送，请查收。"));
                          })
                        }
                      >
                        {t("发送验证码")}
                      </button>
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className="primary"
                        disabled={!target.trim() || code.trim().length !== 6 || pending}
                        onClick={() =>
                          void operation(async () => {
                            await local({
                              method: "cloud.otp",
                              channel: loginMode,
                              target: target.trim(),
                              code: code.trim(),
                            });
                            setCode("");
                            setStatus(t("登录成功。"));
                          })
                        }
                      >
                        {t("登录")}
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void oauth("google")}
                      >
                        Google
                      </button>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => void oauth("apple")}
                      >
                        Apple
                      </button>
                    </div>
                  </>
                )}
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
  useLocale();
  return (
    <section className="settings-card">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

const searchParams = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(
  searchParams.has("composer") ? (
    <IslandQuickComposer />
  ) : searchParams.has("island") ? (
    <Island />
  ) : (
    <WorkspaceApp />
  ),
);
