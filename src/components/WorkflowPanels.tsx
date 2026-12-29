import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  COMPACT_DESKTOP_FLOW_METRICS,
  DEFAULT_DESKTOP_FLOW_METRICS,
  agentOf,
  fallbackModels,
  flowArrowHeadD,
  flowPathD,
  formatElapsedZh,
  latestRoundForStep,
  layoutWorkflowFlow,
  stepStateInRun,
  validateWorkflowDefinition,
  workflowProgressStats,
  workflowStepChain,
  workflowStepPrefix,
  type AgentId,
  type AgentInfo,
  type Command,
  type Message,
  type WorkflowDefinition,
  type WorkflowNeed,
  type WorkflowPlanResult,
  type WorkflowRun,
  type WorkflowStep,
  type WorkflowStepMode,
  type WorkflowStepPick,
} from "@codexhud/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  ExternalWindowIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SidebarToggleIcon,
  TrashIcon,
} from "../icons";
import MessageCard from "./MessageCard";
import { ToolActivityGroup } from "./ToolActivityGroup";
import type { AppPreferences, ToolCallVisibility } from "../preferences";

export type WorkflowLaunchSelection =
  | { kind: "library"; workflowId: string }
  | { kind: "ai" }
  | null;

export type WorkflowInspectorTab = "step" | "needs" | "deliverables" | "pin";

const MODE_META: Record<
  WorkflowStepMode,
  { label: string; tone: string; hint: string }
> = {
  auto: { label: "自动", tone: "auto", hint: "Agent 自动完成并流转" },
  review: { label: "审阅", tone: "review", hint: "产出后暂停等待人工拍板" },
  input: { label: "输入", tone: "input", hint: "暂停等待人工输入/选择" },
  collab: { label: "协作", tone: "collab", hint: "人机多轮对话确认后推进" },
};

const RUN_STATUS_LABEL: Record<WorkflowRun["status"], string> = {
  running: "运行中",
  needs_you: "等你处理",
  done: "已完成",
  dropped: "已放弃",
  failed: "卡住了",
  cancelled: "已停止",
};

export function WorkflowIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="3.5" width="6.5" height="5.5" rx="1.5" />
      <rect x="14" y="15" width="6.5" height="5.5" rx="1.5" />
      <rect x="14" y="3.5" width="6.5" height="5.5" rx="1.5" />
      <path d="M10 6.2h4M6.8 9v6a2.8 2.8 0 0 0 2.8 2.8H14" />
    </svg>
  );
}

/** 对照 Kettu TaskRing：迷你圆形进度环，直观反映工作流步骤完成度与状态色。 */
export function WorkflowProgressRing({
  run,
  size = 15,
}: {
  run: Pick<WorkflowRun, "status" | "workflow" | "rounds" | "needs" | "activeStepIds">;
  size?: number;
}) {
  const stats = workflowProgressStats(run);
  const ratio = stats.total > 0 ? stats.done / stats.total : 0;
  const r = (size - 2.6) / 2;
  const c = 2 * Math.PI * r;
  const stroke =
    run.status === "done"
      ? "#34d399"
      : run.status === "needs_you"
        ? "#f59e0b"
        : run.status === "failed"
          ? "#f87171"
          : run.status === "running"
            ? "#38bdf8"
            : "#94a3b8";

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="wf-progress-ring"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.2}
        strokeWidth={1.6}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeDasharray={`${Math.max(0.08, ratio) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
    </svg>
  );
}

export function HumanStepIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
    </svg>
  );
}

function SparkleIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z" />
      <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
    </svg>
  );
}

function agentModelsOf(agentInfos: AgentInfo[], agentId: AgentId) {
  const info = agentInfos.find((a) => a.id === agentId);
  return info?.models?.length ? info.models : fallbackModels(agentId);
}

function formatStepDuration(startedAt?: number, finishedAt?: number): string {
  if (!startedAt) return "";
  const ms = Math.max(0, (finishedAt ?? Date.now()) - startedAt);
  return formatElapsedZh(ms);
}

/** A1 一体化顶部流程帽（挂在 Hero 输入框顶部，对照 Kettu WorkflowComposerCap）。 */
export function WorkflowComposerCap({
  templates,
  selection,
  aiDraft,
  onSelect,
  onEditTemplate,
  onNewTemplate,
  onClear,
}: {
  templates: WorkflowDefinition[];
  selection: WorkflowLaunchSelection;
  aiDraft: WorkflowDefinition | null;
  onSelect: (next: WorkflowLaunchSelection) => void;
  onEditTemplate: (tpl: WorkflowDefinition) => void;
  onNewTemplate: () => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  if (!selection) return null;

  const activeTemplate =
    selection.kind === "library"
      ? templates.find((t) => t.id === selection.workflowId) ?? null
      : null;

  const title =
    selection.kind === "ai"
      ? aiDraft?.name ?? "AI 按需自动规划"
      : activeTemplate?.name ?? "工作流";
  const stepCount =
    selection.kind === "ai"
      ? aiDraft?.steps.length ?? 0
      : activeTemplate?.steps.length ?? 0;

  const q = query.trim().toLowerCase();
  const filtered = templates.filter(
    (t) =>
      !q ||
      t.name.toLowerCase().includes(q) ||
      t.description.toLowerCase().includes(q) ||
      workflowStepChain(t).toLowerCase().includes(q),
  );

  return (
    <div className="wf-composer-cap">
      <div className="wf-cap-left">
        <button
          type="button"
          className="wf-cap-trigger"
          onClick={() => setOpen((v) => !v)}
        >
          <span className={`wf-cap-icon ${selection.kind === "ai" ? "is-ai" : ""}`}>
            {selection.kind === "ai" ? <SparkleIcon size={12} /> : <WorkflowIcon size={12} />}
          </span>
          <span className="wf-cap-title">{title}</span>
          {stepCount > 0 && <span className="wf-cap-meta">· {stepCount} 步</span>}
          <ChevronDownIcon size={12} />
        </button>

        {open && (
          <div className="wf-switcher-popover">
            <div className="wf-switcher-search">
              <SearchIcon size={13} />
              <input
                type="text"
                placeholder="搜索工作流模板…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoFocus
              />
            </div>
            <div className="wf-switcher-list">
              <div className="wf-switcher-group-title">
                <span>工作流模板</span>
                <span>{filtered.length}</span>
              </div>
              {filtered.map((tpl) => {
                const chosen =
                  selection.kind === "library" && selection.workflowId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className={`wf-switcher-row ${chosen ? "is-active" : ""}`}
                  >
                    <button
                      type="button"
                      className="wf-switcher-row-main"
                      onClick={() => {
                        onSelect({ kind: "library", workflowId: tpl.id });
                        setOpen(false);
                        setQuery("");
                      }}
                    >
                      <span className="wf-switcher-row-icon">
                        <WorkflowIcon size={13} />
                      </span>
                      <span className="wf-switcher-row-copy">
                        <strong>{tpl.name}</strong>
                        <small>{workflowStepChain(tpl)}</small>
                      </span>
                      <span className="wf-switcher-row-right">
                        {tpl.steps.length} 步
                        {chosen && <CheckIcon size={12} />}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="wf-switcher-edit-btn"
                      title="编排此模板"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpen(false);
                        onEditTemplate(tpl);
                      }}
                    >
                      编排
                    </button>
                  </div>
                );
              })}

              <div className="wf-switcher-sep" />
              <button
                type="button"
                className={`wf-switcher-ai-row ${selection.kind === "ai" ? "is-active" : ""}`}
                onClick={() => {
                  onSelect({ kind: "ai" });
                  setOpen(false);
                  setQuery("");
                }}
              >
                <span className="wf-switcher-row-icon is-ai">
                  <SparkleIcon size={13} />
                </span>
                <span className="wf-switcher-row-copy">
                  <strong>AI 按需自动规划</strong>
                  <small>根据你的需求实时生成并预览 DAG 工作流</small>
                </span>
                <span className="wf-ai-pill">AI</span>
              </button>
            </div>
            <div className="wf-switcher-foot">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNewTemplate();
                }}
              >
                <PlusIcon size={12} />
                <span>新建工作流模板</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="wf-cap-right">
        {selection.kind === "library" && activeTemplate && (
          <button
            type="button"
            className="wf-cap-btn"
            onClick={() => onEditTemplate(activeTemplate)}
          >
            编排
          </button>
        )}
        <button
          type="button"
          className="wf-cap-icon-btn"
          title="返回场景画廊"
          aria-label="返回场景画廊"
          onClick={onClear}
        >
          <CloseIcon size={12} />
        </button>
      </div>
    </div>
  );
}

/** 竖版 DAG 流程图渲染器（自动等比适配宽度、防左侧裁切、可选缩放控件，供 Stage 1 蓝图与 Stage 2 过程画布共用）。 */
export function WorkflowDagDiagram({
  workflow,
  run,
  defaultPick,
  stepPicks,
  selectedStepId,
  onSelectStep,
  renderMark,
  showZoomControls = false,
  fullHeight = false,
}: {
  workflow: WorkflowDefinition;
  run?: WorkflowRun;
  defaultPick?: WorkflowStepPick;
  stepPicks: Record<string, WorkflowStepPick>;
  selectedStepId?: string | null;
  onSelectStep?: (stepId: string) => void;
  renderMark: (agent: AgentId) => ReactNode;
  showZoomControls?: boolean;
  fullHeight?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const [manualScale, setManualScale] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setContainerWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layout = useMemo(() => {
    const probe = layoutWorkflowFlow(workflow, DEFAULT_DESKTOP_FLOW_METRICS);
    const maxCols = Math.max(1, ...probe.rows.map((r) => r.length));
    return maxCols >= 3
      ? layoutWorkflowFlow(workflow, COMPACT_DESKTOP_FLOW_METRICS)
      : probe;
  }, [workflow]);

  // 自动适配容器宽度（最小 0.68，防止 3 列并行节点被裁切；用户也可点击 +/- 自由缩放）
  const autoScale =
    containerWidth > 40 && layout.width > containerWidth - 28
      ? Math.max(0.68, Math.min(1, (containerWidth - 28) / layout.width))
      : 1;
  const scale = manualScale ?? autoScale;

  const stepMap = useMemo(
    () => new Map(workflow.steps.map((s, i) => [s.id, { step: s, index: i }])),
    [workflow.steps],
  );

  return (
    <div className={`wf-dag-host ${fullHeight ? "is-full" : ""}`}>
      <div
        ref={scrollRef}
        className={`wf-dag-scroll ${fullHeight ? "is-full" : ""}`}
      >
        <div
          className="wf-dag-scaled-frame"
          style={{
            width: Math.ceil(layout.width * scale),
            height: Math.ceil(layout.height * scale),
          }}
        >
          <div
            className="wf-dag-canvas"
            style={{
              width: layout.width,
              height: layout.height,
              transform: scale === 1 ? undefined : `scale(${scale})`,
              transformOrigin: "top left",
            }}
          >
            <svg
              className="wf-dag-svg"
              width={layout.width}
              height={layout.height}
              aria-hidden="true"
            >
              {layout.edges.map((edge) => {
                const pathD = flowPathD(edge.points, 8);
                const arrowD = flowArrowHeadD(edge.points, 5.5);
                const dashed = edge.back || edge.to === "end:dropped";
                const fromDone = run
                  ? stepStateInRun(run, edge.from) === "done"
                  : false;
                return (
                  <g
                    key={edge.id}
                    className={
                      edge.back
                        ? "wf-edge-back"
                        : fromDone
                          ? "wf-edge-done"
                          : "wf-edge-forward"
                    }
                  >
                    <path
                      d={pathD}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={fromDone && !edge.back ? 1.8 : 1.45}
                      strokeDasharray={dashed ? "4 3.5" : undefined}
                    />
                    <path
                      d={arrowD}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={fromDone && !edge.back ? 1.8 : 1.45}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                );
              })}
            </svg>

            {layout.edges.map((edge) => {
              const fromStep = workflow.steps.find((s) => s.id === edge.from);
              const showLabel =
                edge.back ||
                (edge.outcomes.length > 0 && (fromStep?.outcomes.length ?? 0) > 1);
              if (!showLabel) return null;
              return (
                <span
                  key={`lbl:${edge.id}`}
                  className={`wf-edge-label ${edge.back ? "is-back" : ""}`}
                  style={{ left: edge.label[0], top: edge.label[1] }}
                >
                  {edge.outcomes.join(" / ")}
                </span>
              );
            })}

            {layout.nodes.map((box) => {
              const entry = stepMap.get(box.id);
              if (!entry) return null;
              const { step, index } = entry;
              const state = run ? stepStateInRun(run, step.id) : "pending";
              const round = run ? latestRoundForStep(run, step.id) : undefined;
              const pick = stepPicks[step.id] ?? defaultPick;
              const modeInfo = MODE_META[step.mode];
              const isSelected = selectedStepId === step.id;
              const isHumanOnly = step.mode === "input";
              const duration = round
                ? formatStepDuration(round.startedAt, round.finishedAt)
                : "";

              return (
                <button
                  key={step.id}
                  type="button"
                  className={`wf-node-card is-${state} ${isHumanOnly ? "is-human" : ""} ${isSelected ? "is-selected" : ""}`}
                  style={{
                    left: box.x,
                    top: box.y,
                    width: box.width,
                    height: box.height,
                  }}
                  onClick={() => onSelectStep?.(step.id)}
                >
                  <div className="wf-node-top">
                    <span className="wf-node-lead-icon">
                      {isHumanOnly ? (
                        <HumanStepIcon size={13} />
                      ) : pick ? (
                        renderMark(pick.agent)
                      ) : (
                        <WorkflowIcon size={12} />
                      )}
                    </span>
                    <span className="wf-node-prefix">{workflowStepPrefix(step, index)}</span>
                    <span className="wf-node-title">{step.name}</span>
                    <span className={`wf-mode-badge is-${modeInfo.tone}`}>
                      {modeInfo.label}
                    </span>
                  </div>
                  <div className="wf-node-bottom">
                    {run ? (
                      <span className={`wf-node-status-chip is-${state}`}>
                        {state === "done" && (
                          <>
                            <CheckIcon size={10} />
                            <span>{duration ? duration : "已完成"}</span>
                          </>
                        )}
                        {state === "running" && (
                          <>
                            <span className="wf-mini-dots" aria-hidden="true">
                              <i /><i /><i />
                            </span>
                            <span>进行中{duration ? ` · ${duration}` : ""}</span>
                          </>
                        )}
                        {state === "needs_you" && <span>等你处理</span>}
                        {state === "failed" && <span>卡住了</span>}
                        {state === "skipped" && <span>已跳过</span>}
                        {state === "pending" && <span>未开始</span>}
                      </span>
                    ) : isHumanOnly ? (
                      <span className="wf-node-human-hint">人工输入 / 选项确认节点</span>
                    ) : pick ? (
                      <span className="wf-node-agent-slot">
                        <span className="wf-node-agent-name">
                          {agentOf(pick.agent).name}
                        </span>
                        {pick.model && (
                          <span className="wf-node-model-name">· {pick.model}</span>
                        )}
                        {pick.effort && (
                          <span className="wf-node-effort-tag">{pick.effort}</span>
                        )}
                        {stepPicks[step.id] && <span className="wf-pin-tag">固定</span>}
                      </span>
                    ) : (
                      <span className="wf-node-human-hint">跟随默认 Agent</span>
                    )}
                    {run && !isHumanOnly && pick && (
                      <span
                        className="wf-node-agent-mini"
                        title={[
                          agentOf(pick.agent).name,
                          pick.model,
                          pick.effort ? `思考等级: ${pick.effort}` : undefined,
                          stepPicks[step.id] ? "（已固定）" : "（跟随默认）",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      >
                        <span className="wf-node-agent-mini-text">
                          {pick.model ? pick.model : agentOf(pick.agent).name}
                        </span>
                        {pick.effort && (
                          <span className="wf-node-effort-tag">{pick.effort}</span>
                        )}
                      </span>
                    )}
                    {round && round.n > 1 && (
                      <span className="wf-round-pill">第 {round.n} 轮</span>
                    )}
                  </div>
                </button>
              );
            })}

            {layout.ends.map((end) => (
              <div
                key={`end:${end.end}`}
                className={`wf-end-badge is-${end.end}`}
                style={{ left: end.x, top: end.y }}
              >
                <span className="wf-end-circle">
                  {end.end === "done" ? <CheckIcon size={11} /> : "■"}
                </span>
                <span className="wf-end-label">
                  {end.end === "done" ? "完成" : "放弃"}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {showZoomControls && (
        <div className="wf-zoom-controls" aria-label="画布缩放控制">
          <button
            type="button"
            title="缩小"
            onClick={() =>
              setManualScale((cur) => Math.max(0.55, Number(((cur ?? scale) - 0.12).toFixed(2))))
            }
          >
            −
          </button>
          <button
            type="button"
            title="恢复自适应缩放"
            onClick={() => setManualScale(null)}
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            title="放大"
            onClick={() =>
              setManualScale((cur) => Math.min(1.4, Number(((cur ?? scale) + 0.12).toFixed(2))))
            }
          >
            +
          </button>
        </div>
      )}
    </div>
  );
}

/** Stage 1：新建工作流对话承载区（态① 2×2 场景画廊 / 态② P1 精工竖版执行蓝图 + AI 规划）。 */
export function WorkflowLaunchPanel({
  templates,
  selection,
  aiDraft,
  aiSummary,
  aiProblems,
  aiPlanning,
  aiPrefs,
  onChangeAiPrefs,
  onRunAiPlan,
  onSaveAiDraft,
  onSelect,
  defaultPick,
  stepPicks,
  onChangeStepPick,
  agentInfos,
  renderMark,
  onEditTemplate,
  onNewTemplate,
}: {
  templates: WorkflowDefinition[];
  selection: WorkflowLaunchSelection;
  aiDraft: WorkflowDefinition | null;
  aiSummary: string;
  aiProblems: string[];
  aiPlanning: boolean;
  aiPrefs: { addReview: boolean; allowParallel: boolean };
  onChangeAiPrefs: (next: { addReview: boolean; allowParallel: boolean }) => void;
  onRunAiPlan: (prompt: string) => void;
  onSaveAiDraft: () => void;
  onSelect: (next: WorkflowLaunchSelection) => void;
  defaultPick: WorkflowStepPick;
  stepPicks: Record<string, WorkflowStepPick>;
  onChangeStepPick: (stepId: string, pick: WorkflowStepPick | null) => void;
  agentInfos: AgentInfo[];
  renderMark: (agent: AgentId) => ReactNode;
  onEditTemplate: (tpl: WorkflowDefinition) => void;
  onNewTemplate: () => void;
}) {
  const [viewMode, setViewMode] = useState<"dag" | "list">("dag");
  const [inspectStepId, setInspectStepId] = useState<string | null>(null);
  const [planText, setPlanText] = useState("");

  const enabledAgents = useMemo(
    () => agentInfos.filter((a) => a.enabled),
    [agentInfos],
  );

  // 态①：2×2 场景起手画廊
  if (!selection) {
    const featured = templates.slice(0, 3);
    return (
      <div className="wf-launch-gallery">
        <div className="wf-gallery-head">
          <span>选择工作流起手，或在下方直接用 AI 按需生成</span>
          <button type="button" className="wf-text-action" onClick={onNewTemplate}>
            <PlusIcon size={12} />
            <span>新建模板</span>
          </button>
        </div>
        <div className="wf-gallery-grid">
          <button
            type="button"
            className="wf-gallery-card is-ai"
            onClick={() => onSelect({ kind: "ai" })}
          >
            <div className="wf-gallery-card-head">
              <span className="wf-gallery-icon is-ai">
                <SparkleIcon size={15} />
              </span>
              <strong>AI 按需自动规划</strong>
              <span className="wf-ai-pill">AI</span>
            </div>
            <p>用一句话描述你的目标，实时编排多步 DAG、人工审阅节点与并行分支。</p>
            <span className="wf-gallery-chain">需求 → AI 蓝图 → 一键开跑</span>
          </button>

          {featured.map((tpl, idx) => (
            <button
              key={tpl.id}
              type="button"
              className="wf-gallery-card"
              onClick={() => onSelect({ kind: "library", workflowId: tpl.id })}
            >
              <div className="wf-gallery-card-head">
                <span className={`wf-gallery-icon tone-${idx % 3}`}>
                  <WorkflowIcon size={14} />
                </span>
                <strong>{tpl.name}</strong>
                <span className="wf-step-count-pill">{tpl.steps.length} 步</span>
              </div>
              <p>{tpl.description || tpl.when}</p>
              <span className="wf-gallery-chain">{workflowStepChain(tpl)}</span>
            </button>
          ))}
        </div>

        {templates.length > 3 && (
          <div className="wf-more-templates">
            {templates.slice(3).map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className="wf-mini-chip"
                onClick={() => onSelect({ kind: "library", workflowId: tpl.id })}
              >
                <WorkflowIcon size={12} />
                <span>{tpl.name}</span>
                <small>{tpl.steps.length} 步</small>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const activeWorkflow =
    selection.kind === "ai"
      ? aiDraft
      : templates.find((t) => t.id === selection.workflowId) ?? null;

  const inspectStep = activeWorkflow?.steps.find((s) => s.id === inspectStepId) ?? null;

  return (
    <div className="wf-blueprint-card">
      {selection.kind === "ai" && (
        <div className="wf-ai-planner-bar">
          <div className="wf-ai-planner-top">
            <span className="wf-ai-planner-label">
              <SparkleIcon size={13} />
              {aiDraft ? "继续对话微调工作流蓝图" : "描述目标，由 AI 自动规划工作流"}
            </span>
            <div className="wf-ai-prefs">
              <label>
                <input
                  type="checkbox"
                  checked={aiPrefs.addReview}
                  onChange={(e) =>
                    onChangeAiPrefs({ ...aiPrefs, addReview: e.target.checked })
                  }
                />
                含人工审阅
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={aiPrefs.allowParallel}
                  onChange={(e) =>
                    onChangeAiPrefs({ ...aiPrefs, allowParallel: e.target.checked })
                  }
                />
                允许并行分叉
              </label>
            </div>
          </div>
          <div className="wf-ai-planner-input-row">
            <input
              type="text"
              value={planText}
              disabled={aiPlanning}
              placeholder={
                aiDraft
                  ? "例如：在编码前增加一个数据库迁移审阅步，或者把调研拆成两条并行线…"
                  : "例如：帮我做一个带方案评审、前后端并行开发和最终交叉审查的研发流…"
              }
              onChange={(e) => setPlanText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && planText.trim() && !aiPlanning) {
                  e.preventDefault();
                  onRunAiPlan(planText.trim());
                  setPlanText("");
                }
              }}
            />
            <button
              type="button"
              className="primary"
              disabled={!planText.trim() || aiPlanning}
              onClick={() => {
                onRunAiPlan(planText.trim());
                setPlanText("");
              }}
            >
              {aiPlanning ? "规划中…" : aiDraft ? "迭代蓝图" : "生成蓝图"}
            </button>
            {aiDraft && (
              <button type="button" className="ghost" onClick={onSaveAiDraft}>
                保存为模板
              </button>
            )}
          </div>
          {aiSummary && <p className="wf-ai-summary">{aiSummary}</p>}
          {aiProblems.length > 0 && (
            <div className="wf-ai-problems">
              {aiProblems.map((p, i) => (
                <div key={i}>• {p}</div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeWorkflow && (
        <>
          <div className="wf-blueprint-head">
            <div className="wf-blueprint-meta">
              <strong>{activeWorkflow.name}</strong>
              <span>{activeWorkflow.description}</span>
            </div>
            <div className="wf-blueprint-tools">
              <div className="wf-seg">
                <button
                  type="button"
                  className={viewMode === "dag" ? "is-active" : ""}
                  onClick={() => setViewMode("dag")}
                >
                  流程图
                </button>
                <button
                  type="button"
                  className={viewMode === "list" ? "is-active" : ""}
                  onClick={() => setViewMode("list")}
                >
                  清单
                </button>
              </div>
              {selection.kind === "library" && (
                <button
                  type="button"
                  className="ghost wf-sm-btn"
                  onClick={() => onEditTemplate(activeWorkflow)}
                >
                  编辑模板
                </button>
              )}
            </div>
          </div>

          {viewMode === "dag" ? (
            <WorkflowDagDiagram
              workflow={activeWorkflow}
              defaultPick={defaultPick}
              stepPicks={stepPicks}
              selectedStepId={inspectStepId}
              onSelectStep={(id) => setInspectStepId((cur) => (cur === id ? null : id))}
              renderMark={renderMark}
            />
          ) : (
            <div className="wf-step-checklist">
              {activeWorkflow.steps.map((step, idx) => {
                const pick = stepPicks[step.id] ?? defaultPick;
                const modeInfo = MODE_META[step.mode];
                return (
                  <button
                    key={step.id}
                    type="button"
                    className={`wf-step-list-row ${inspectStepId === step.id ? "is-selected" : ""}`}
                    onClick={() =>
                      setInspectStepId((cur) => (cur === step.id ? null : step.id))
                    }
                  >
                    <span className="wf-node-prefix">{workflowStepPrefix(step, idx)}</span>
                    <span className="wf-step-list-copy">
                      <strong>{step.name}</strong>
                      <small>{step.prompt}</small>
                    </span>
                    <span className={`wf-mode-badge is-${modeInfo.tone}`}>
                      {modeInfo.label}
                    </span>
                    {step.mode !== "input" && (
                      <span className="wf-node-agent-slot">
                        {renderMark(pick.agent)}
                        <span>{agentOf(pick.agent).name}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {inspectStep && (
            <div className="wf-step-pin-drawer">
              <div className="wf-step-pin-head">
                <strong>步骤配置 · {inspectStep.name}</strong>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setInspectStepId(null)}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
              <p className="wf-step-pin-prompt">{inspectStep.prompt}</p>
              {inspectStep.mode !== "input" && (
                <div className="wf-step-pin-controls">
                  <label>
                    执行 Agent
                    <select
                      value={stepPicks[inspectStep.id]?.agent ?? "__default__"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "__default__") {
                          onChangeStepPick(inspectStep.id, null);
                        } else {
                          const agentId = val as AgentId;
                          const models = agentModelsOf(agentInfos, agentId);
                          onChangeStepPick(inspectStep.id, {
                            agent: agentId,
                            model: models.find((m) => m.isDefault)?.id ?? models[0]?.id,
                          });
                        }
                      }}
                    >
                      <option value="__default__">
                        跟随当前对话（{agentOf(defaultPick.agent).name}）
                      </option>
                      {enabledAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {agentOf(a.id).name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {stepPicks[inspectStep.id] && (
                    <label>
                      模型
                      <select
                        value={stepPicks[inspectStep.id]?.model ?? ""}
                        onChange={(e) => {
                          const cur = stepPicks[inspectStep.id]!;
                          onChangeStepPick(inspectStep.id, {
                            ...cur,
                            model: e.target.value || undefined,
                          });
                        }}
                      >
                        {agentModelsOf(agentInfos, stepPicks[inspectStep.id]!.agent).map(
                          (m) => (
                            <option key={m.id} value={m.id}>
                              {m.label}
                            </option>
                          ),
                        )}
                      </select>
                    </label>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="wf-blueprint-tip">
            在上方输入框填写本次任务需求并按发送，即可启动「{activeWorkflow.name}」（点击任意步骤节点可单独指定 Agent / 模型）。
          </div>
        </>
      )}
    </div>
  );
}

/**
 * 中央主区（对照 Kettu 图 2 中间红框）：
 * 纯净展示工作流过程（顶栏 + 置顶待处理引导条 + 流程图/时间线 + 底部重触发/补充输入框）。
 * 步骤 Agent 实时对话由独立右侧面板 WorkflowInspectorPanel 承载。
 */
export function WorkflowCanvasView({
  run,
  selectedStepId,
  onSelectStep,
  inspectorOpen,
  onToggleInspector,
  onFocusNeed,
  renderMark,
  renderStepModelPicker,
  notify,
  onCommand,
  onDeleteRun,
}: {
  run: WorkflowRun;
  selectedStepId: string;
  onSelectStep: (stepId: string, openInspector?: boolean) => void;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  onFocusNeed: (stepId: string) => void;
  renderMark: (agent: AgentId) => ReactNode;
  renderStepModelPicker?: (stepId: string) => ReactNode;
  notify: (message: string, tone?: "info" | "success" | "error") => void;
  onCommand: (command: Command) => Promise<unknown>;
  onDeleteRun: (runId: string) => Promise<void>;
}) {
  const [canvasView, setCanvasView] = useState<"flow" | "timeline">("flow");
  const [busy, setBusy] = useState(false);

  const stats = useMemo(() => workflowProgressStats(run), [run]);
  const selectedStep =
    run.workflow.steps.find((s) => s.id === selectedStepId) ?? run.workflow.steps[0]!;
  const selectedStepIndex = Math.max(
    0,
    run.workflow.steps.findIndex((s) => s.id === selectedStep.id),
  );
  const selectedStepTag = `${workflowStepPrefix(selectedStep, selectedStepIndex)} ${selectedStep.name}`;
  const isFinished =
    run.status === "done" || run.status === "dropped" || run.status === "cancelled";

  async function runAction(fn: () => Promise<unknown>, okMsg?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      if (okMsg) notify(okMsg, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "操作失败", "error");
    } finally {
      setBusy(false);
    }
  }

  const startedAtText = useMemo(() => {
    const d = new Date(run.createdAt);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }, [run.createdAt]);

  return (
    <div className="wf-center-stage">
      {/* 顶栏：进度环 + 标题 + 流程名/进度 + 状态 + [流程图 | 时间线] + 右侧 Agent 对话栏开关 */}
      <header className="wf-center-topbar">
        <div className="wf-center-topbar-left">
          <WorkflowProgressRing run={run} size={16} />
          <h2 className="wf-center-title" title={run.title}>
            {run.title}
          </h2>
          <span className="wf-center-meta">
            <WorkflowIcon size={12} />
            <span>{run.workflow.shortName || run.workflow.name}</span>
            <strong>
              {stats.done}/{stats.total}
            </strong>
          </span>
          <span className={`wf-status-pill is-${run.status}`}>
            {RUN_STATUS_LABEL[run.status]}
          </span>
        </div>

        <div className="wf-center-topbar-right">
          <div className="wf-seg">
            <button
              type="button"
              className={canvasView === "flow" ? "is-active" : ""}
              onClick={() => setCanvasView("flow")}
            >
              流程图
            </button>
            <button
              type="button"
              className={canvasView === "timeline" ? "is-active" : ""}
              onClick={() => setCanvasView("timeline")}
            >
              时间线
            </button>
          </div>

          {!isFinished ? (
            <button
              type="button"
              className="ghost wf-sm-btn"
              disabled={busy}
              onClick={() =>
                void runAction(
                  () => onCommand({ method: "workflow.stop", runId: run.id }),
                  "已停止工作流",
                )
              }
            >
              停止
            </button>
          ) : (
            <button
              type="button"
              className="icon-btn"
              title="删除此工作流"
              disabled={busy}
              onClick={() => void onDeleteRun(run.id)}
            >
              <TrashIcon size={13} />
            </button>
          )}

          <button
            type="button"
            className={`icon-btn ${inspectorOpen ? "is-selected" : ""}`}
            title={inspectorOpen ? "收起右侧步骤 Agent 对话栏" : "展开右侧步骤 Agent 对话栏"}
            aria-label={inspectorOpen ? "收起右侧步骤 Agent 对话栏" : "展开右侧步骤 Agent 对话栏"}
            onClick={onToggleInspector}
          >
            <SidebarToggleIcon size={15} className="right-panel-icon" />
          </button>
        </div>
      </header>

      {/* 置顶待处理提醒条（对照 Kettu PinnedNeedsBar） */}
      {run.needs.length > 0 && (
        <button
          type="button"
          className="wf-pinned-need-bar"
          onClick={() => onFocusNeed(run.needs[0]!.stepId)}
        >
          <span className="wf-pinned-need-icon">△</span>
          <span className="wf-pinned-need-text">
            「{run.needs[0]!.title}」等你处理
            {run.needs.length > 1 ? `（共 ${run.needs.length} 项）` : ""}
          </span>
          <span className="wf-pinned-need-cta">去处理 ›</span>
        </button>
      )}

      {/* 中央过程区：仅展示流程图或时间线 */}
      <div className="wf-center-body">
        <div className="wf-center-started-pill">
          <WorkflowIcon size={11} />
          <span>
            按 {run.workflow.name} 开始 · {startedAtText}
          </span>
        </div>

        {canvasView === "flow" ? (
          <WorkflowDagDiagram
            workflow={run.workflow}
            run={run}
            defaultPick={run.defaultPick}
            stepPicks={run.stepPicks}
            selectedStepId={selectedStep.id}
            onSelectStep={(stepId) => onSelectStep(stepId, true)}
            renderMark={renderMark}
            showZoomControls
            fullHeight
          />
        ) : (
          <div className="wf-timeline-scroll">
            <div className="wf-timeline-card is-origin">
              <div className="wf-timeline-card-head">
                <strong>任务需求</strong>
                <span>{startedAtText}</span>
              </div>
              <p>{run.prompt}</p>
            </div>

            {run.rounds.map((round) => {
              const idx = run.workflow.steps.findIndex((s) => s.id === round.stepId);
              const step = run.workflow.steps[idx];
              if (!step) return null;
              const isSelected = step.id === selectedStep.id;
              return (
                <button
                  key={`${round.stepId}-${round.n}`}
                  type="button"
                  className={`wf-timeline-card is-${round.state} ${isSelected ? "is-selected" : ""}`}
                  onClick={() => onSelectStep(step.id, true)}
                >
                  <div className="wf-timeline-card-head">
                    <span className="wf-timeline-card-title">
                      {step.mode === "input" ? (
                        <HumanStepIcon size={13} />
                      ) : round.agent ? (
                        renderMark(round.agent)
                      ) : (
                        <WorkflowIcon size={13} />
                      )}
                      <strong>
                        {workflowStepPrefix(step, idx)} {step.name}
                      </strong>
                      {round.n > 1 && <span className="wf-round-pill">第 {round.n} 轮</span>}
                    </span>
                    <span className="wf-timeline-card-meta">
                      {round.outcome && <em>{round.outcome}</em>}
                      <span>{formatStepDuration(round.startedAt, round.finishedAt)}</span>
                    </span>
                  </div>
                  {round.sentBack && (
                    <div className="wf-timeline-sentback">
                      打回意见：{round.sentBack.note}
                    </div>
                  )}
                  {round.note && <p>{round.note}</p>}
                  {round.document && (
                    <span className="wf-timeline-doc-chip">
                      文档：{round.document.title}
                    </span>
                  )}
                </button>
              );
            })}

            {run.notes.map((n) => (
              <div key={n.id} className="wf-timeline-card is-note">
                <div className="wf-timeline-card-head">
                  <strong>全局补充说明</strong>
                </div>
                <p>{n.text}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 左侧画布底部轻量步骤模型修改条（不占用输入框空间，点击任意节点即可直接修改该步默认模型与思考等级） */}
      {selectedStep.mode !== "input" && renderStepModelPicker && (
        <div className="wf-canvas-step-model-bar" aria-label="修改当前步骤模型与思考等级">
          <span className="wf-canvas-step-model-label" title={selectedStepTag}>
            {selectedStepTag}
          </span>
          <div className="wf-canvas-step-model-controls">
            {renderStepModelPicker(selectedStep.id)}
            {run.stepPicks[selectedStep.id] && (
              <button
                type="button"
                className="wf-reset-pick-btn"
                title="恢复跟随工作流默认模型与思考等级"
                disabled={busy}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.pinStep",
                        runId: run.id,
                        stepId: selectedStep.id,
                        pick: null,
                      }),
                    `已恢复「${selectedStep.name}」使用默认模型`,
                  )
                }
              >
                恢复默认
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * 右侧独立专门工作流侧边栏（对照 Kettu 图 2 右边红框 TaskInspector）：
 * 挂载在 aside#workbench-right-panel 内，支持拖动左侧分隔线调宽。
 * 包含 4 页签：步骤详情（默认实时 Agent 对话 + 内联待处理卡 + 专门步骤输入框）/ 待处理 / 交付物 / 固定。
 */
export function WorkflowInspectorPanel({
  run,
  selectedStepId,
  tab,
  onTabChange,
  onSelectStep,
  onClose,
  onOpenStandaloneSession,
  stepMessages,
  stepSessionStatus,
  agentInfos,
  timestampFormat,
  toolCallVisibility,
  renderMark,
  loadText,
  notify,
  onCommand,
  onSendToStepSession,
  onStopStepSession,
  composerSlot,
  approvalsSlot,
  turnProgressSlot,
  onPreviewAttachment,
  onResendMessage,
  onQuoteMessage,
  needChoice,
  onNeedChoiceChange,
  needOutcome,
  onNeedOutcomeChange,
  onConsumeComposerInput,
  onFocusComposer,
  renderStepModelPicker,
  composerMode = "chat",
  onComposerModeChange,
}: {
  run: WorkflowRun;
  selectedStepId: string;
  tab: WorkflowInspectorTab;
  onTabChange: (tab: WorkflowInspectorTab) => void;
  onSelectStep: (stepId: string) => void;
  onClose: () => void;
  onOpenStandaloneSession: (sessionId: string) => void;
  stepMessages: Message[];
  stepSessionStatus?: "idle" | "running" | "waiting" | "failed";
  agentInfos: AgentInfo[];
  timestampFormat: AppPreferences["timestampFormat"];
  toolCallVisibility: ToolCallVisibility;
  renderMark: (agent: AgentId) => ReactNode;
  loadText: (id: string) => Promise<{ text: string }>;
  notify: (message: string, tone?: "info" | "success" | "error") => void;
  onCommand: (command: Command) => Promise<unknown>;
  onSendToStepSession: (sessionId: string, text: string) => Promise<void>;
  onStopStepSession: (sessionId: string) => Promise<void>;
  composerSlot?: ReactNode;
  approvalsSlot?: ReactNode;
  turnProgressSlot?: ReactNode;
  onPreviewAttachment?: (att: { name: string; path: string; isImage: boolean }) => void;
  onResendMessage?: (text: string, replaceMessageId?: string) => Promise<boolean>;
  onQuoteMessage?: (text: string) => void;
  needChoice?: string;
  onNeedChoiceChange?: (stepId: string, choice: string) => void;
  needOutcome?: string;
  onNeedOutcomeChange?: (stepId: string, outcome: string) => void;
  onConsumeComposerInput?: () => string;
  onFocusComposer?: () => void;
  renderStepModelPicker?: (stepId: string) => ReactNode;
  composerMode?: "chat" | "retrigger" | "note";
  onComposerModeChange?: (mode: "chat" | "retrigger" | "note") => void;
}) {
  const [stepPane, setStepPane] = useState<"chat" | "info">("chat");
  const [stepChatDraft, setStepChatDraft] = useState("");
  const [localChoiceByStep, setLocalChoiceByStep] = useState<Record<string, string>>({});
  const [localOutcomeByStep, setLocalOutcomeByStep] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const selectedStepIndex = Math.max(
    0,
    run.workflow.steps.findIndex((s) => s.id === selectedStepId),
  );
  const selectedStep = run.workflow.steps[selectedStepIndex] ?? run.workflow.steps[0]!;
  const selectedRound = latestRoundForStep(run, selectedStep.id);
  const selectedState = stepStateInRun(run, selectedStep.id);
  const selectedNeed = run.needs.find((n) => n.stepId === selectedStep.id);
  const selectedPick = run.stepPicks[selectedStep.id] ?? run.defaultPick;
  const inputStepRounds = useMemo(
    () =>
      selectedStep.mode === "input"
        ? run.rounds.filter((r) => r.stepId === selectedStep.id && r.userInput)
        : [],
    [run.rounds, selectedStep.id, selectedStep.mode],
  );

  const deliverables = useMemo(
    () =>
      run.rounds
        .filter((r) => Boolean(r.document || (r.state === "done" && r.note)))
        .map((r) => ({
          round: r,
          step: run.workflow.steps.find((s) => s.id === r.stepId),
        })),
    [run.rounds, run.workflow.steps],
  );

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [stepMessages.length, selectedStep.id]);

  const groupedRows = useMemo(() => {
    const rows: Array<
      | { kind: "message"; message: Message }
      | { kind: "tools"; messages: Message[] }
    > = [];
    let buf: Message[] = [];
    const flush = () => {
      if (buf.length) {
        rows.push({ kind: "tools", messages: buf });
        buf = [];
      }
    };
    for (const m of stepMessages) {
      if (m.role === "tool") buf.push(m);
      else {
        flush();
        rows.push({ kind: "message", message: m });
      }
    }
    flush();
    return rows;
  }, [stepMessages]);

  async function runAction(fn: () => Promise<unknown>, okMsg?: string) {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await fn();
      if (okMsg) notify(okMsg, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "操作失败", "error");
    } finally {
      setBusyAction(false);
    }
  }

  function getChoiceForStep(stepId: string): string {
    if (stepId === selectedStep.id && needChoice !== undefined) return needChoice;
    return localChoiceByStep[stepId] ?? "";
  }

  function setChoiceForStep(stepId: string, nextChoice: string) {
    if (onNeedChoiceChange) onNeedChoiceChange(stepId, nextChoice);
    else setLocalChoiceByStep((prev) => ({ ...prev, [stepId]: nextChoice }));
  }

  function getOutcomeForStep(need: WorkflowNeed): string {
    if (need.stepId === selectedStep.id && needOutcome !== undefined && needOutcome !== "") {
      return needOutcome;
    }
    return (
      localOutcomeByStep[need.stepId] ?? need.outcome ?? need.outcomes?.[0] ?? ""
    );
  }

  function setOutcomeForStep(stepId: string, nextOutcome: string) {
    if (onNeedOutcomeChange) onNeedOutcomeChange(stepId, nextOutcome);
    else setLocalOutcomeByStep((prev) => ({ ...prev, [stepId]: nextOutcome }));
  }

  function readInputForNeed(): string {
    if (onConsumeComposerInput) return onConsumeComposerInput();
    const fallback = stepChatDraft.trim();
    if (fallback) setStepChatDraft("");
    return fallback;
  }

  function needBadgeText(kind: WorkflowNeed["kind"]): string {
    if (kind === "review") return "人工审阅";
    if (kind === "input") return "等待输入";
    if (kind === "collab") return "人机协作";
    if (kind === "failed") return "卡住了";
    return "需要接管";
  }

  /**
   * 紧贴右侧最下方原聊天输入框正上方的紧凑确认与选择条：
   * - 所有选项、出口分支与确认/打回/重试动作集中于底部，直接复用下方原聊天输入框的文本与附件。
   */
  function renderNeedDockBar(need: WorkflowNeed) {
    const choiceVal = getChoiceForStep(need.stepId);
    const outcomeVal = getOutcomeForStep(need);

    return (
      <div key={need.id} className={`wf-need-dock is-${need.kind}`}>
        <div className="wf-need-dock-top">
          <div className="wf-need-dock-title">
            <span className="wf-need-badge">{needBadgeText(need.kind)}</span>
            <strong>{need.title}</strong>
          </div>
          <div className="wf-need-dock-actions">
            {need.kind === "input" && (
              <button
                type="button"
                className="primary wf-sm-btn"
                disabled={busyAction}
                onClick={() => {
                  const text = readInputForNeed();
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "submit_input",
                        text,
                        choice: choiceVal || undefined,
                        outcome: outcomeVal || undefined,
                      }),
                    "已提交并进入下一步",
                  );
                }}
              >
                提交并继续
              </button>
            )}

            {need.kind === "review" && (
              <>
                <button
                  type="button"
                  className="ghost wf-sm-btn"
                  disabled={busyAction}
                  onClick={() => {
                    const text = readInputForNeed();
                    void runAction(
                      () =>
                        onCommand({
                          method: "workflow.respond",
                          runId: run.id,
                          stepId: need.stepId,
                          action: "send_back",
                          text: text || "请根据需求补充完善本步骤产出。",
                        }),
                      "已打回重做",
                    );
                  }}
                >
                  打回重做
                </button>
                <button
                  type="button"
                  className="primary wf-sm-btn"
                  disabled={busyAction}
                  onClick={() => {
                    const text = readInputForNeed();
                    void runAction(
                      () =>
                        onCommand({
                          method: "workflow.respond",
                          runId: run.id,
                          stepId: need.stepId,
                          action: "approve",
                          text: text || undefined,
                          outcome: outcomeVal || undefined,
                        }),
                      "已批准并进入下一步",
                    );
                  }}
                >
                  通过并继续
                </button>
              </>
            )}

            {need.kind === "collab" && (
              <button
                type="button"
                className="primary wf-sm-btn"
                disabled={busyAction}
                onClick={() => {
                  const text = readInputForNeed();
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "complete_collab",
                        text: text || undefined,
                        outcome: outcomeVal || undefined,
                      }),
                    "已完成协作并推进下一步",
                  );
                }}
              >
                完成此步并继续
              </button>
            )}

            {(need.kind === "stuck" || need.kind === "failed") && (
              <>
                <button
                  type="button"
                  className="ghost wf-sm-btn"
                  disabled={busyAction}
                  onClick={() => {
                    const text = readInputForNeed();
                    void runAction(
                      () =>
                        onCommand({
                          method: "workflow.respond",
                          runId: run.id,
                          stepId: need.stepId,
                          action: need.kind === "stuck" ? "approve" : "skip",
                          text: text || undefined,
                          outcome: outcomeVal || undefined,
                        }),
                      "已手动推进下一步",
                    );
                  }}
                >
                  {need.kind === "stuck" ? "采纳推进" : "跳过此步"}
                </button>
                <button
                  type="button"
                  className="primary wf-sm-btn"
                  disabled={busyAction}
                  onClick={() => {
                    const text = readInputForNeed();
                    void runAction(
                      () =>
                        onCommand({
                          method: "workflow.respond",
                          runId: run.id,
                          stepId: need.stepId,
                          action: "retry",
                          text: text || undefined,
                        }),
                      "已重开此轮次",
                    );
                  }}
                >
                  重试
                </button>
              </>
            )}
          </div>
        </div>

        {need.prompt && <p className="wf-need-dock-prompt">{need.prompt}</p>}

        {need.kind === "input" && need.choices && need.choices.length > 0 && (
          <div className="wf-need-choices">
            {need.choices.map((c) => (
              <button
                key={c}
                type="button"
                className={`wf-choice-pill ${choiceVal === c ? "is-active" : ""}`}
                onClick={() => {
                  setChoiceForStep(need.stepId, choiceVal === c ? "" : c);
                  onFocusComposer?.();
                }}
              >
                {c}
              </button>
            ))}
          </div>
        )}

        {(need.kind === "review" || need.kind === "stuck" || need.kind === "collab") &&
          need.outcomes &&
          need.outcomes.length > 1 && (
            <div className="wf-need-outcome-row">
              <span>推进出口：</span>
              {need.outcomes.map((o) => (
                <button
                  key={o}
                  type="button"
                  className={`wf-choice-pill ${outcomeVal === o ? "is-active" : ""}`}
                  onClick={() => setOutcomeForStep(need.stepId, o)}
                >
                  {o}
                </button>
              ))}
            </div>
          )}

        {need.document && (
          <details className="wf-need-doc">
            <summary>查看产出文档：{need.document.title}</summary>
            <pre>{need.document.content}</pre>
          </details>
        )}
      </div>
    );
  }

  /** 「待处理」总览页签的紧凑条目卡片：点击直接跳回对应步骤在底部原聊天框完成回复与确认。 */
  function renderNeedOverviewCard(need: WorkflowNeed) {
    return (
      <div
        key={need.id}
        className={`wf-need-card is-${need.kind}`}
        onClick={() => {
          onSelectStep(need.stepId);
          onTabChange("step");
          setStepPane("chat");
          setTimeout(() => onFocusComposer?.(), 30);
        }}
      >
        <div className="wf-need-head">
          <span className="wf-need-badge">{needBadgeText(need.kind)}</span>
          <strong>{need.title}</strong>
        </div>
        <p className="wf-need-prompt">{need.prompt}</p>
        {need.note && (
          <div className="wf-need-summary">
            <small>步骤回报摘要</small>
            <p>{need.note}</p>
          </div>
        )}
        <div className="wf-need-actions">
          <button
            type="button"
            className="primary wf-sm-btn"
            onClick={(e) => {
              e.stopPropagation();
              onSelectStep(need.stepId);
              onTabChange("step");
              setStepPane("chat");
              setTimeout(() => onFocusComposer?.(), 30);
            }}
          >
            在底部回复处理
          </button>
        </div>
      </div>
    );
  }

  function renderComposerModeBar() {
    if (!onComposerModeChange) return null;
    const canChatStep = Boolean(selectedRound?.sessionId || selectedStep.mode === "input");
    const chatLabel = selectedStep.mode === "input" ? "提交输入" : "步骤对话";
    return (
      <div className="wf-composer-mode-bar">
        <div className="wf-seg" role="tablist" aria-label="发送模式">
          {canChatStep && (
            <button
              type="button"
              role="tab"
              aria-selected={composerMode === "chat"}
              className={composerMode === "chat" ? "is-active" : ""}
              onClick={() => onComposerModeChange("chat")}
            >
              {chatLabel}
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={composerMode === "retrigger"}
            className={composerMode === "retrigger" ? "is-active" : ""}
            onClick={() => onComposerModeChange("retrigger")}
          >
            重跑此步
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={composerMode === "note"}
            className={composerMode === "note" ? "is-active" : ""}
            onClick={() => onComposerModeChange("note")}
          >
            追加说明
          </button>
        </div>
        <span className="wf-composer-mode-hint">
          {composerMode === "retrigger"
            ? "回车将以新指令重跑此步并刷新后续链路"
            : composerMode === "note"
              ? "注入全局说明，不中断当前运行"
              : selectedStep.mode === "input"
                ? "选择上方选项或输入后回车提交"
                : "与当前步骤 Agent 实时对话"}
        </span>
      </div>
    );
  }

  return (
    <section className="wf-inspector-panel" aria-label="工作流步骤侧边栏">
      {/* 顶栏 4 页签（完全对齐 Kettu TaskInspector） */}
      <header className="wf-inspector-head">
        <div className="wf-inspector-tabs">
          <button
            type="button"
            className={tab === "step" ? "is-active" : ""}
            onClick={() => onTabChange("step")}
          >
            步骤详情
          </button>
          <button
            type="button"
            className={tab === "needs" ? "is-active" : ""}
            onClick={() => onTabChange("needs")}
          >
            待处理
            {run.needs.length > 0 && (
              <span className="wf-tab-badge">{run.needs.length}</span>
            )}
          </button>
          <button
            type="button"
            className={tab === "deliverables" ? "is-active" : ""}
            onClick={() => onTabChange("deliverables")}
          >
            交付物
            {deliverables.length > 0 && (
              <span className="wf-tab-count">{deliverables.length}</span>
            )}
          </button>
          <button
            type="button"
            className={tab === "pin" ? "is-active" : ""}
            onClick={() => onTabChange("pin")}
          >
            固定
          </button>
        </div>
        <button
          type="button"
          className="icon-btn"
          title="收起工作流侧边栏"
          aria-label="收起工作流侧边栏"
          onClick={onClose}
        >
          <CloseIcon size={13} />
        </button>
      </header>

      {/* 步骤详情页签：内嵌专门的步骤 Agent 实时对话 + 节点信息 */}
      {tab === "step" && (
        <div className="wf-inspector-step-wrap">
          <div className="wf-inspector-subbar">
            <div className="wf-inspector-subbar-left">
              <strong>
                {workflowStepPrefix(selectedStep, selectedStepIndex)} {selectedStep.name}
              </strong>
              <span className={`wf-subbar-status is-${selectedState}`}>
                {selectedState === "running"
                  ? "进行中…"
                  : selectedState === "needs_you"
                    ? "等你处理"
                    : selectedState === "done"
                      ? "已完成"
                      : selectedState === "failed"
                        ? "卡住了"
                        : "未开始"}
              </span>
            </div>
            <div className="wf-inspector-subbar-right">
              <div className="wf-seg">
                <button
                  type="button"
                  className={stepPane === "chat" ? "is-active" : ""}
                  onClick={() => setStepPane("chat")}
                >
                  实时对话
                </button>
                <button
                  type="button"
                  className={stepPane === "info" ? "is-active" : ""}
                  onClick={() => setStepPane("info")}
                >
                  节点信息
                </button>
              </div>
              {selectedRound?.sessionId && (
                <button
                  type="button"
                  className="icon-btn"
                  title="在主窗口独立打开此步骤会话"
                  onClick={() => onOpenStandaloneSession(selectedRound.sessionId!)}
                >
                  <ExternalWindowIcon size={13} />
                </button>
              )}
            </div>
          </div>

          {stepPane === "chat" ? (
            <div className="wf-step-chat-pane">
              {!selectedRound?.sessionId ? (
                selectedStep.mode === "input" ? (
                  <>
                    <div className="wf-step-messages">
                      <div className="wf-input-prompt-bubble">
                        <div className="wf-input-prompt-head">
                          <HumanStepIcon size={13} />
                          <strong>{selectedStep.name}</strong>
                          <span className="wf-need-badge">人工输入</span>
                        </div>
                        <p>{selectedStep.prompt}</p>
                      </div>
                      {inputStepRounds.map((r) => (
                        <div key={r.n} className="wf-input-reply-bubble">
                          {r.userInput?.choice && (
                            <div className="wf-input-reply-choice">
                              已选：{r.userInput.choice}
                            </div>
                          )}
                          {r.userInput?.text && <p>{r.userInput.text}</p>}
                        </div>
                      ))}
                      <div ref={messagesEndRef} />
                    </div>
                    {(selectedNeed || composerSlot) && (
                      <div className="wf-inspector-composer-dock">
                        {selectedNeed && renderNeedDockBar(selectedNeed)}
                        {renderComposerModeBar()}
                        {composerSlot}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="wf-step-messages">
                      <div className="wf-empty-box">
                        该步骤尚未启动运行；前置步骤完成后会自动创建专属 Agent 对话，也可直接在下方切换「重跑此步」手动触发或提前在左侧修改本步模型。
                      </div>
                    </div>
                    {composerSlot && (
                      <div className="wf-inspector-composer-dock">
                        {renderComposerModeBar()}
                        {composerSlot}
                      </div>
                    )}
                  </>
                )
              ) : (
                <>
                  <div className="wf-step-messages">
                    {groupedRows.map((row) =>
                      row.kind === "tools" ? (
                        <ToolActivityGroup
                          key={row.messages[0]!.id}
                          messages={row.messages}
                          visibility={toolCallVisibility}
                          timestampFormat={timestampFormat}
                          loadText={loadText}
                          notify={notify}
                        />
                      ) : (
                        <MessageCard
                          key={row.message.id}
                          message={row.message}
                          agent={selectedRound.agent}
                          timestampFormat={timestampFormat}
                          onPreviewAttachment={onPreviewAttachment}
                          mark={
                            row.message.role === "assistant" && selectedRound.agent
                              ? renderMark(selectedRound.agent)
                              : undefined
                          }
                          loadText={loadText}
                          onResend={
                            row.message.role === "user" && onResendMessage
                              ? (editedText) => onResendMessage(editedText, row.message.id)
                              : undefined
                          }
                          onQuote={
                            (row.message.role === "user" || row.message.role === "assistant") &&
                            row.message.text.trim()
                              ? onQuoteMessage
                              : undefined
                          }
                          resendDisabled={stepSessionStatus === "running"}
                          notify={notify}
                        />
                      ),
                    )}
                    {approvalsSlot}
                    {turnProgressSlot ?? (stepSessionStatus === "running" && (
                      <div className="turn-progress is-kettu-live">
                        <span className="turn-matrix-dots" aria-hidden="true">
                          <i /><i /><i />
                          <i /><i /><i />
                          <i /><i /><i />
                        </span>
                        <span className="turn-text">步骤智能体正在执行…</span>
                      </div>
                    ))}
                    <div ref={messagesEndRef} />
                  </div>

                  {composerSlot ? (
                    <div className="wf-inspector-composer-dock">
                      {selectedNeed && renderNeedDockBar(selectedNeed)}
                      {renderComposerModeBar()}
                      {composerSlot}
                    </div>
                  ) : (
                    <div className="wf-inspector-composer-dock">
                      {selectedNeed && renderNeedDockBar(selectedNeed)}
                      <form
                        className="wf-inspector-composer"
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!stepChatDraft.trim() || !selectedRound.sessionId) return;
                          const txt = stepChatDraft.trim();
                          setStepChatDraft("");
                          void onSendToStepSession(selectedRound.sessionId, txt);
                        }}
                      >
                        <textarea
                          rows={2}
                          value={stepChatDraft}
                          disabled={stepSessionStatus === "running"}
                          placeholder={
                            selectedStep.mode === "collab"
                              ? "与当前步骤 Agent 多轮讨论；满意后点上方「完成此步并继续」…"
                              : "向本步骤专门 Agent 发消息、补充上下文或回答提问…"
                          }
                          onChange={(e) => setStepChatDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              if (stepChatDraft.trim() && stepSessionStatus !== "running") {
                                e.currentTarget.form?.requestSubmit();
                              }
                            }
                          }}
                        />
                        <div className="wf-inspector-composer-foot">
                          <span className="wf-inspector-agent-pill">
                            {selectedRound.agent && renderMark(selectedRound.agent)}
                            <span>
                              {selectedRound.agent
                                ? agentOf(selectedRound.agent).name
                                : selectedPick
                                  ? agentOf(selectedPick.agent).name
                                  : "Agent"}
                              {selectedRound.model ? ` · ${selectedRound.model}` : ""}
                            </span>
                          </span>
                          {stepSessionStatus === "running" ? (
                            <button
                              type="button"
                              className="ghost wf-sm-btn"
                              onClick={() => void onStopStepSession(selectedRound.sessionId!)}
                            >
                              停止
                            </button>
                          ) : (
                            <button
                              type="submit"
                              className="primary wf-sm-btn"
                              disabled={!stepChatDraft.trim()}
                            >
                              发送
                            </button>
                          )}
                        </div>
                      </form>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="wf-step-detail-pane">
              <div className="wf-detail-section">
                <label>步骤指令</label>
                <p>{selectedStep.prompt}</p>
              </div>
              <div className="wf-detail-section">
                <label>执行模式与产物</label>
                <p>
                  {MODE_META[selectedStep.mode].label}（{MODE_META[selectedStep.mode].hint}） · 产物：
                  {selectedStep.output === "document" ? "Markdown 文档" : "结构化摘要"}
                </p>
              </div>
              {selectedRound?.document && (
                <div className="wf-detail-section">
                  <label>最新产出文档：{selectedRound.document.title}</label>
                  <pre className="wf-detail-doc">{selectedRound.document.content}</pre>
                </div>
              )}
              <div className="wf-detail-actions">
                <button
                  type="button"
                  className="ghost wf-sm-btn"
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(
                      () =>
                        onCommand({
                          method: "workflow.respond",
                          runId: run.id,
                          stepId: selectedStep.id,
                          action: "retrigger",
                        }),
                      `已从「${selectedStep.name}」重新触发`,
                    )
                  }
                >
                  <RefreshIcon size={12} />
                  <span>从此步重新触发</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 待处理页签 */}
      {tab === "needs" && (
        <div className="wf-needs-list">
          {run.needs.length === 0 ? (
            <div className="wf-empty-box">当前没有需要人工处理的节点。</div>
          ) : (
            run.needs.map((need) => renderNeedOverviewCard(need))
          )}
        </div>
      )}

      {/* 交付物页签 */}
      {tab === "deliverables" && (
        <div className="wf-needs-list">
          {deliverables.length === 0 ? (
            <div className="wf-empty-box">尚无步骤产出交付物，完成后会自动归档在此。</div>
          ) : (
            deliverables.map(({ round, step }) => (
              <div key={`${round.stepId}-${round.n}`} className="wf-deliverable-card">
                <div className="wf-deliverable-head">
                  <strong>
                    {round.document?.title || `${step?.name ?? round.stepId} 回报`}
                  </strong>
                  <button
                    type="button"
                    className="ghost wf-sm-btn"
                    onClick={() => {
                      onSelectStep(round.stepId);
                      onTabChange("step");
                    }}
                  >
                    看对话
                  </button>
                </div>
                {round.document ? (
                  <pre className="wf-detail-doc">{round.document.content}</pre>
                ) : (
                  <p className="wf-need-prompt">{round.note}</p>
                )}
              </div>
            ))
          )}
        </div>
      )}

      {/* 固定/配置页签：集中配置每一步绑定的 Agent、模型与思考等级 */}
      {tab === "pin" && (
        <div className="wf-step-detail-pane">
          <div className="wf-detail-section">
            <label>每步固定执行模型与思考等级（立即同步未运行会话，下次运行/重跑该步时生效）</label>
            <div className="wf-pin-list">
              {run.workflow.steps.map((step, idx) => (
                <div key={step.id} className="wf-pin-row">
                  <div className="wf-pin-row-title">
                    <span className="wf-node-prefix">{workflowStepPrefix(step, idx)}</span>
                    <strong>{step.name}</strong>
                  </div>
                  {step.mode === "input" ? (
                    <span className="wf-pin-human-tag">人工输入</span>
                  ) : renderStepModelPicker ? (
                    <div className="wf-pin-picker-wrap">
                      {renderStepModelPicker(step.id)}
                      {run.stepPicks[step.id] && (
                        <button
                          type="button"
                          className="wf-reset-pick-btn"
                          title="恢复跟随工作流默认模型"
                          disabled={busyAction}
                          onClick={() =>
                            void runAction(
                              () =>
                                onCommand({
                                  method: "workflow.pinStep",
                                  runId: run.id,
                                  stepId: step.id,
                                  pick: null,
                                }),
                              `已恢复「${step.name}」使用默认模型`,
                            )
                          }
                        >
                          还原
                        </button>
                      )}
                    </div>
                  ) : (
                    <select
                      value={run.stepPicks[step.id]?.agent ?? "__default__"}
                      onChange={(e) => {
                        const val = e.target.value;
                        void runAction(
                          () =>
                            onCommand({
                              method: "workflow.pinStep",
                              runId: run.id,
                              stepId: step.id,
                              pick:
                                val === "__default__"
                                  ? null
                                  : { agent: val as AgentId },
                            }),
                          `已更新「${step.name}」执行 Agent`,
                        );
                      }}
                    >
                      <option value="__default__">
                        默认（{run.defaultPick ? agentOf(run.defaultPick.agent).name : "自动"}）
                      </option>
                      {agentInfos
                        .filter((a) => a.enabled)
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {agentOf(a.id).name}
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              ))}
            </div>
          </div>

          {run.notes.length > 0 && (
            <div className="wf-detail-section">
              <label>全局补充说明（{run.notes.length}）</label>
              <ul className="wf-detail-notes">
                {run.notes.map((n) => (
                  <li key={n.id}>{n.text}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** 轻量可视化工作流模板编辑器弹窗（新建/编辑/校验/保存）。 */
export function WorkflowEditorModal({
  initial,
  onClose,
  onSave,
  onDelete,
}: {
  initial: WorkflowDefinition | null;
  onClose: () => void;
  onSave: (workflow: WorkflowDefinition) => Promise<void>;
  onDelete?: (workflowId: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<WorkflowDefinition>(() =>
    initial
      ? structuredClone(initial)
      : {
          id: `custom-${Date.now().toString(36)}`,
          name: "自定义研发工作流",
          shortName: "自定义流",
          description: "先规划再实施与确认",
          sendBackLimit: 3,
          parallel: 3,
          steps: [
            {
              id: "plan",
              name: "方案规划",
              prefix: "01 规划",
              mode: "review",
              output: "document",
              prompt: "梳理需求并输出清晰实施方案，等待人工确认。",
              outcomes: [{ name: "开始实施", to: ["build"], end: null }],
            },
            {
              id: "build",
              name: "编码与验证",
              prefix: "02 实施",
              mode: "auto",
              output: "note",
              prompt: "按批准方案完成实现并验证结果。",
              outcomes: [{ name: "完成", to: [], end: "done" }],
            },
          ],
        },
  );
  const [saving, setSaving] = useState(false);

  const problems = useMemo(() => validateWorkflowDefinition(draft), [draft]);

  function updateStep(idx: number, patch: Partial<WorkflowStep>) {
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  }

  function addStep() {
    const num = draft.steps.length + 1;
    const newId = `step-${num}`;
    setDraft((prev) => {
      const steps = structuredClone(prev.steps);
      const last = steps[steps.length - 1];
      if (last && last.outcomes.length === 1 && last.outcomes[0]?.end === "done") {
        last.outcomes[0] = { name: "下一步", to: [newId], end: null };
      }
      steps.push({
        id: newId,
        name: `步骤 ${num}`,
        prefix: String(num).padStart(2, "0"),
        mode: "auto",
        output: "note",
        prompt: "请描述该步骤的具体任务与验收标准。",
        outcomes: [{ name: "完成", to: [], end: "done" }],
      });
      return { ...prev, steps };
    });
  }

  function removeStep(idx: number) {
    if (draft.steps.length <= 1) return;
    const removedId = draft.steps[idx]!.id;
    setDraft((prev) => {
      const rest = prev.steps.filter((_, i) => i !== idx);
      const lastId = rest[rest.length - 1]?.id;
      const cleaned = rest.map((s, i) => ({
        ...s,
        outcomes: s.outcomes.map((o) => {
          const to = o.to.filter((t) => t !== removedId);
          if (!o.end && to.length === 0) {
            const next = rest[i + 1]?.id;
            return next
              ? { ...o, to: [next], end: null }
              : { ...o, to: [], end: "done" as const };
          }
          return { ...o, to };
        }),
      }));
      if (lastId) {
        const lastStep = cleaned[cleaned.length - 1]!;
        if (lastStep.outcomes.every((o) => !o.end && o.to.length === 0)) {
          lastStep.outcomes[0] = { name: "完成", to: [], end: "done" };
        }
      }
      return { ...prev, steps: cleaned };
    });
  }

  return (
    <div className="wf-modal-backdrop" onClick={onClose}>
      <div className="wf-modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="wf-modal-head">
          <strong>{initial ? `编排工作流 · ${initial.name}` : "新建工作流模板"}</strong>
          <button type="button" className="icon-btn" onClick={onClose}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="wf-modal-body">
          <div className="wf-editor-meta-grid">
            <label>
              工作流名称
              <input
                value={draft.name}
                onChange={(e) => setDraft((p) => ({ ...p, name: e.target.value }))}
              />
            </label>
            <label>
              模板 ID（小写英文/数字/-）
              <input
                value={draft.id}
                disabled={Boolean(initial)}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "-"),
                  }))
                }
              />
            </label>
            <label className="wf-editor-full">
              简介
              <input
                value={draft.description}
                onChange={(e) => setDraft((p) => ({ ...p, description: e.target.value }))}
              />
            </label>
          </div>

          <div className="wf-editor-steps-head">
            <strong>步骤编排（{draft.steps.length} 步）</strong>
            <button type="button" className="ghost wf-sm-btn" onClick={addStep}>
              <PlusIcon size={12} />
              <span>添加步骤</span>
            </button>
          </div>

          <div className="wf-editor-steps">
            {draft.steps.map((step, idx) => (
              <div key={`${step.id}-${idx}`} className="wf-editor-step-card">
                <div className="wf-editor-step-row">
                  <span className="wf-node-prefix">{String(idx + 1).padStart(2, "0")}</span>
                  <input
                    className="wf-editor-step-name"
                    value={step.name}
                    placeholder="步骤名称"
                    onChange={(e) => updateStep(idx, { name: e.target.value })}
                  />
                  <select
                    value={step.mode}
                    onChange={(e) =>
                      updateStep(idx, { mode: e.target.value as WorkflowStepMode })
                    }
                  >
                    <option value="auto">自动执行</option>
                    <option value="review">人工审阅</option>
                    <option value="input">人工输入</option>
                    <option value="collab">人机协作</option>
                  </select>
                  <select
                    value={step.output}
                    onChange={(e) =>
                      updateStep(idx, { output: e.target.value as "note" | "document" })
                    }
                  >
                    <option value="note">摘要回报</option>
                    <option value="document">产出文档</option>
                  </select>
                  <button
                    type="button"
                    className="icon-btn"
                    disabled={draft.steps.length <= 1}
                    onClick={() => removeStep(idx)}
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>

                <textarea
                  rows={2}
                  value={step.prompt}
                  placeholder="步骤指令或人工引导提示…"
                  onChange={(e) => updateStep(idx, { prompt: e.target.value })}
                />

                <div className="wf-editor-outcomes">
                  <small>出口流转：</small>
                  {step.outcomes.map((o, oIdx) => (
                    <div key={oIdx} className="wf-editor-outcome-row">
                      <input
                        value={o.name}
                        placeholder="出口名"
                        onChange={(e) => {
                          const next = step.outcomes.map((x, j) =>
                            j === oIdx ? { ...x, name: e.target.value } : x,
                          );
                          updateStep(idx, { outcomes: next });
                        }}
                      />
                      <span>→</span>
                      <select
                        value={o.end ? `end:${o.end}` : o.to.join(",")}
                        onChange={(e) => {
                          const v = e.target.value;
                          const next = step.outcomes.map((x, j) => {
                            if (j !== oIdx) return x;
                            if (v === "end:done") return { ...x, to: [], end: "done" as const };
                            if (v === "end:dropped") return { ...x, to: [], end: "dropped" as const };
                            return { ...x, to: v.split(",").filter(Boolean), end: null };
                          });
                          updateStep(idx, { outcomes: next });
                        }}
                      >
                        {draft.steps
                          .filter((other) => other.id !== step.id)
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              步骤：{other.name}
                            </option>
                          ))}
                        <option value="end:done">结束（完成）</option>
                        <option value="end:dropped">结束（放弃）</option>
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {problems.length > 0 && (
            <div className="wf-ai-problems">
              {problems.map((p, i) => (
                <div key={i}>
                  • {p.at}: {p.message}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="wf-modal-foot">
          <div>
            {initial && !initial.builtin && onDelete && (
              <button
                type="button"
                className="ghost"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await onDelete(initial.id);
                    onClose();
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                删除模板
              </button>
            )}
          </div>
          <div className="wf-modal-foot-right">
            <button type="button" className="ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="primary"
              disabled={saving || problems.length > 0}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSave(draft);
                  onClose();
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "保存中…" : "保存模板"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export type { WorkflowPlanResult };
