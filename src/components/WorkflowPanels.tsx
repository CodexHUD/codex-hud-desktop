import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  COMPACT_DESKTOP_FLOW_METRICS,
  DEFAULT_DESKTOP_FLOW_METRICS,
  agentOf,
  fallbackModels,
  flowArrowHeadD,
  flowPathD,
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
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from "../icons";
import MessageCard from "./MessageCard";
import { ToolActivityGroup } from "./ToolActivityGroup";
import type { AppPreferences, ToolCallVisibility } from "../preferences";

export type WorkflowLaunchSelection =
  | { kind: "library"; workflowId: string }
  | { kind: "ai" }
  | null;

const MODE_META: Record<
  WorkflowStepMode,
  { label: string; tone: string; hint: string }
> = {
  auto: { label: "自动", tone: "auto", hint: "Agent 自动完成并流转" },
  review: { label: "审阅", tone: "review", hint: "产出后暂停等待人工拍板" },
  input: { label: "人工", tone: "input", hint: "暂停等待人工输入/选择" },
  collab: { label: "协作", tone: "collab", hint: "人机多轮对话确认后推进" },
};

const RUN_STATUS_LABEL: Record<WorkflowRun["status"], string> = {
  running: "运行中",
  needs_you: "待你处理",
  done: "已完成",
  dropped: "已放弃",
  failed: "执行失败",
  cancelled: "已停止",
};

function WorkflowIcon({ size = 14 }: { size?: number }) {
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

/** 竖版 DAG 流程图渲染器（供 Stage 1 蓝图预览和 Stage 2 运行工作台共用）。 */
export function WorkflowDagDiagram({
  workflow,
  run,
  defaultPick,
  stepPicks,
  selectedStepId,
  onSelectStep,
  renderMark,
}: {
  workflow: WorkflowDefinition;
  run?: WorkflowRun;
  defaultPick?: WorkflowStepPick;
  stepPicks: Record<string, WorkflowStepPick>;
  selectedStepId?: string | null;
  onSelectStep?: (stepId: string) => void;
  renderMark: (agent: AgentId) => ReactNode;
}) {
  const layout = useMemo(() => {
    const probe = layoutWorkflowFlow(workflow, DEFAULT_DESKTOP_FLOW_METRICS);
    const maxCols = Math.max(1, ...probe.rows.map((r) => r.length));
    return maxCols >= 3
      ? layoutWorkflowFlow(workflow, COMPACT_DESKTOP_FLOW_METRICS)
      : probe;
  }, [workflow]);

  const stepMap = useMemo(
    () => new Map(workflow.steps.map((s, i) => [s.id, { step: s, index: i }])),
    [workflow.steps],
  );

  return (
    <div className="wf-dag-scroll">
      <div
        className="wf-dag-canvas"
        style={{ width: layout.width, height: layout.height }}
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
            return (
              <g
                key={edge.id}
                className={edge.back ? "wf-edge-back" : "wf-edge-forward"}
              >
                <path
                  d={pathD}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.45}
                  strokeDasharray={dashed ? "4 3.5" : undefined}
                />
                <path
                  d={arrowD}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.45}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}
        </svg>

        {layout.edges.map((edge) => {
          const showLabel = edge.back || edge.outcomes.length > 0 && workflow.steps.find((s) => s.id === edge.from)!.outcomes.length > 1;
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
                <span className="wf-node-prefix">{workflowStepPrefix(step, index)}</span>
                <span className="wf-node-title">{step.name}</span>
                <span className={`wf-mode-badge is-${modeInfo.tone}`}>
                  {modeInfo.label}
                </span>
                {run && (
                  <span className={`wf-state-dot is-${state}`}>
                    {state === "running" && (
                      <span className="wf-mini-dots" aria-hidden="true">
                        <i /><i /><i />
                      </span>
                    )}
                    {state === "done" && <CheckIcon size={11} />}
                    {state === "needs_you" && "!"}
                    {state === "failed" && "×"}
                  </span>
                )}
              </div>
              <div className="wf-node-bottom">
                {isHumanOnly ? (
                  <span className="wf-node-human-hint">
                    人工输入 / 选项确认节点
                  </span>
                ) : pick ? (
                  <span className="wf-node-agent-slot">
                    {renderMark(pick.agent)}
                    <span className="wf-node-agent-name">{agentOf(pick.agent).name}</span>
                    {pick.model && (
                      <span className="wf-node-model-name">· {pick.model}</span>
                    )}
                    {stepPicks[step.id] && <span className="wf-pin-tag">已指定</span>}
                  </span>
                ) : (
                  <span className="wf-node-human-hint">跟随默认 Agent</span>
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
                <strong>
                  步骤配置 · {inspectStep.name}
                </strong>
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

/** Stage 2：运行中的工作流双栏工作台（对照 Kettu TaskPage + TaskInspector）。 */
export function WorkflowWorkbench({
  run,
  selectedStepId,
  onSelectStep,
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
  onDeleteRun,
}: {
  run: WorkflowRun;
  selectedStepId: string;
  onSelectStep: (stepId: string) => void;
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
  onDeleteRun: (runId: string) => Promise<void>;
}) {
  const [rightTab, setRightTab] = useState<"chat" | "needs" | "detail">(
    run.needs.length > 0 ? "needs" : "chat",
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [stepChatDraft, setStepChatDraft] = useState("");
  const [needTextByStep, setNeedTextByStep] = useState<Record<string, string>>({});
  const [needChoiceByStep, setNeedChoiceByStep] = useState<Record<string, string>>({});
  const [needOutcomeByStep, setNeedOutcomeByStep] = useState<Record<string, string>>({});
  const [busyAction, setBusyAction] = useState(false);

  const stats = useMemo(() => workflowProgressStats(run), [run]);
  const selectedStep =
    run.workflow.steps.find((s) => s.id === selectedStepId) ?? run.workflow.steps[0]!;
  const selectedRound = latestRoundForStep(run, selectedStep.id);
  const selectedNeed = run.needs.find((n) => n.stepId === selectedStep.id);
  const isFinished =
    run.status === "done" || run.status === "dropped" || run.status === "cancelled";

  // 当新产生待处理项时自动提示用户
  useEffect(() => {
    if (run.needs.some((n) => n.stepId === selectedStep.id) && !selectedRound?.sessionId) {
      setRightTab("needs");
    }
  }, [run.needs, selectedStep.id, selectedRound?.sessionId]);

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

  function renderNeedCard(need: WorkflowNeed) {
    const step = run.workflow.steps.find((s) => s.id === need.stepId);
    const noteVal = needTextByStep[need.stepId] ?? "";
    const choiceVal = needChoiceByStep[need.stepId] ?? "";
    const outcomeVal =
      needOutcomeByStep[need.stepId] ?? need.outcome ?? need.outcomes?.[0] ?? "";

    return (
      <div key={need.id} className={`wf-need-card is-${need.kind}`}>
        <div className="wf-need-head">
          <span className="wf-need-badge">
            {need.kind === "review"
              ? "人工审阅"
              : need.kind === "input"
                ? "等待输入"
                : need.kind === "collab"
                  ? "人机协作"
                  : need.kind === "failed"
                    ? "步骤失败"
                    : "需要接管"}
          </span>
          <strong>{need.title}</strong>
        </div>
        <p className="wf-need-prompt">{need.prompt}</p>

        {need.note && (
          <div className="wf-need-summary">
            <small>步骤回报摘要</small>
            <p>{need.note}</p>
          </div>
        )}

        {need.document && (
          <details className="wf-need-doc" open={need.kind === "review"}>
            <summary>产出文档：{need.document.title}</summary>
            <pre>{need.document.content}</pre>
          </details>
        )}

        {need.kind === "input" && need.choices && need.choices.length > 0 && (
          <div className="wf-need-choices">
            {need.choices.map((c) => (
              <button
                key={c}
                type="button"
                className={`wf-choice-pill ${choiceVal === c ? "is-active" : ""}`}
                onClick={() =>
                  setNeedChoiceByStep((prev) => ({
                    ...prev,
                    [need.stepId]: prev[need.stepId] === c ? "" : c,
                  }))
                }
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
                  onClick={() =>
                    setNeedOutcomeByStep((prev) => ({ ...prev, [need.stepId]: o }))
                  }
                >
                  {o}
                </button>
              ))}
            </div>
          )}

        <textarea
          rows={2}
          className="wf-need-textarea"
          placeholder={
            need.kind === "input"
              ? need.placeholder || "填写补充说明或要求…"
              : need.kind === "review"
                ? "可选：填写审核意见（点击「打回重做」时将发给该步骤修改）…"
                : "可选：填写补充指令或说明…"
          }
          value={noteVal}
          onChange={(e) =>
            setNeedTextByStep((prev) => ({ ...prev, [need.stepId]: e.target.value }))
          }
        />

        <div className="wf-need-actions">
          {need.kind === "input" && (
            <button
              type="button"
              className="primary"
              disabled={busyAction}
              onClick={() =>
                void runAction(
                  () =>
                    onCommand({
                      method: "workflow.respond",
                      runId: run.id,
                      stepId: need.stepId,
                      action: "submit_input",
                      text: noteVal,
                      choice: choiceVal || undefined,
                      outcome: outcomeVal || undefined,
                    }),
                  "已提交并推进下一步",
                )
              }
            >
              提交并继续
            </button>
          )}

          {need.kind === "review" && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "approve",
                        text: noteVal || undefined,
                        outcome: outcomeVal || undefined,
                      }),
                    "已批准并进入下一步",
                  )
                }
              >
                通过并继续
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "send_back",
                        text: noteVal || "请根据需求补充完善本步骤产出。",
                      }),
                    "已打回该步骤重做",
                  )
                }
              >
                打回重做
              </button>
            </>
          )}

          {need.kind === "collab" && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "complete_collab",
                        text: noteVal || undefined,
                        outcome: outcomeVal || undefined,
                      }),
                    "已完成本步协作，进入下一步",
                  )
                }
              >
                完成此步并继续
              </button>
              {step && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => {
                    onSelectStep(need.stepId);
                    setRightTab("chat");
                  }}
                >
                  去对话微调
                </button>
              )}
            </>
          )}

          {(need.kind === "stuck" || need.kind === "failed") && (
            <>
              <button
                type="button"
                className="primary"
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: "retry",
                        text: noteVal || undefined,
                      }),
                    "已重新启动该步骤",
                  )
                }
              >
                重试此步
              </button>
              <button
                type="button"
                className="ghost"
                disabled={busyAction}
                onClick={() =>
                  void runAction(
                    () =>
                      onCommand({
                        method: "workflow.respond",
                        runId: run.id,
                        stepId: need.stepId,
                        action: need.kind === "stuck" ? "approve" : "skip",
                        text: noteVal || undefined,
                        outcome: outcomeVal || undefined,
                      }),
                    "已手动推进到下一步",
                  )
                }
              >
                {need.kind === "stuck" ? "采纳并推进" : "跳过此步"}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="wf-workbench">
      {/* 左半面板：工作流状态栏 + 置顶 Needs 引导 + 实时 DAG + 全局笔记输入 */}
      <div className="wf-workbench-left">
        <div className="wf-wb-header">
          <div className="wf-wb-title-row">
            <span className={`wf-status-pill is-${run.status}`}>
              {RUN_STATUS_LABEL[run.status]}
            </span>
            <h2>{run.title}</h2>
          </div>
          <div className="wf-wb-meta-row">
            <span className="wf-wb-chip">
              <WorkflowIcon size={12} />
              {run.workflow.name}
            </span>
            <span className="wf-wb-progress">
              进度 {stats.done}/{stats.total}
            </span>
            <div className="wf-wb-actions">
              {!isFinished && (
                <button
                  type="button"
                  className="ghost wf-sm-btn"
                  disabled={busyAction}
                  onClick={() =>
                    void runAction(
                      () => onCommand({ method: "workflow.stop", runId: run.id }),
                      "已停止工作流",
                    )
                  }
                >
                  停止
                </button>
              )}
              <button
                type="button"
                className="ghost wf-sm-btn"
                title="删除此工作流记录"
                disabled={busyAction || !isFinished}
                onClick={() => void onDeleteRun(run.id)}
              >
                <TrashIcon size={12} />
              </button>
            </div>
          </div>
          <p className="wf-wb-prompt">{run.prompt}</p>
        </div>

        {run.needs.length > 0 && (
          <button
            type="button"
            className="wf-needs-banner"
            onClick={() => {
              onSelectStep(run.needs[0]!.stepId);
              setRightTab("needs");
            }}
          >
            <span className="wf-needs-banner-dot" />
            <span>
              有 <strong>{run.needs.length}</strong> 个节点等待你处理：{run.needs[0]!.title}
            </span>
            <span className="wf-needs-banner-cta">去处理 →</span>
          </button>
        )}

        <div className="wf-wb-dag-area">
          <WorkflowDagDiagram
            workflow={run.workflow}
            run={run}
            defaultPick={run.defaultPick}
            stepPicks={run.stepPicks}
            selectedStepId={selectedStep.id}
            onSelectStep={(stepId) => {
              onSelectStep(stepId);
              if (run.needs.some((n) => n.stepId === stepId)) {
                setRightTab("needs");
              } else {
                setRightTab("chat");
              }
            }}
            renderMark={renderMark}
          />
        </div>

        <form
          className="wf-note-bar"
          onSubmit={(e) => {
            e.preventDefault();
            if (!noteDraft.trim()) return;
            const text = noteDraft.trim();
            setNoteDraft("");
            void runAction(
              () => onCommand({ method: "workflow.note", runId: run.id, text }),
              "已追加工作流全局说明",
            );
          }}
        >
          <input
            type="text"
            value={noteDraft}
            placeholder="追加全局补充说明（自动带入后续步骤上下文）…"
            onChange={(e) => setNoteDraft(e.target.value)}
          />
          <button type="submit" className="ghost wf-sm-btn" disabled={!noteDraft.trim() || busyAction}>
            追加说明
          </button>
        </form>
      </div>

      {/* 右半面板：步骤对话 / 待处理 / 步骤详情检查器 */}
      <div className="wf-workbench-right">
        <div className="wf-inspector-head">
          <div className="wf-inspector-tabs">
            <button
              type="button"
              className={rightTab === "chat" ? "is-active" : ""}
              onClick={() => setRightTab("chat")}
            >
              步骤对话
            </button>
            <button
              type="button"
              className={rightTab === "needs" ? "is-active" : ""}
              onClick={() => setRightTab("needs")}
            >
              待处理
              {run.needs.length > 0 && (
                <span className="wf-tab-badge">{run.needs.length}</span>
              )}
            </button>
            <button
              type="button"
              className={rightTab === "detail" ? "is-active" : ""}
              onClick={() => setRightTab("detail")}
            >
              步骤详情
            </button>
          </div>
          <span className="wf-inspector-step-label">{selectedStep.name}</span>
        </div>

        <div className="wf-inspector-body">
          {rightTab === "needs" && (
            <div className="wf-needs-list">
              {run.needs.length === 0 ? (
                <div className="wf-empty-box">当前没有需要人工处理的节点。</div>
              ) : (
                run.needs.map(renderNeedCard)
              )}
            </div>
          )}

          {rightTab === "chat" && (
            <div className="wf-step-chat-pane">
              {selectedNeed && (
                <div className="wf-inline-need-wrap">{renderNeedCard(selectedNeed)}</div>
              )}

              {!selectedRound?.sessionId ? (
                <div className="wf-empty-box">
                  {selectedStep.mode === "input"
                    ? "该步骤为人工输入节点，请在「待处理」中提交输入。"
                    : "该步骤尚未启动运行。"}
                </div>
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
                          mark={
                            row.message.role === "assistant" && selectedRound.agent
                              ? renderMark(selectedRound.agent)
                              : undefined
                          }
                          loadText={loadText}
                          resendDisabled={stepSessionStatus === "running"}
                          notify={notify}
                        />
                      ),
                    )}
                    {stepSessionStatus === "running" && (
                      <div className="turn-progress is-kettu-live">
                        <span className="turn-matrix-dots" aria-hidden="true">
                          <i /><i /><i />
                          <i /><i /><i />
                          <i /><i /><i />
                        </span>
                        <span className="turn-text">步骤 Agent 正在执行…</span>
                      </div>
                    )}
                  </div>

                  <form
                    className="wf-step-reply-bar"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!stepChatDraft.trim() || !selectedRound.sessionId) return;
                      const txt = stepChatDraft.trim();
                      setStepChatDraft("");
                      void onSendToStepSession(selectedRound.sessionId, txt);
                    }}
                  >
                    <input
                      type="text"
                      value={stepChatDraft}
                      disabled={stepSessionStatus === "running"}
                      placeholder={
                        selectedStep.mode === "collab"
                          ? "继续与本步 Agent 讨论微调；满意后点击上方「完成此步并继续」…"
                          : "向本步 Agent 发送补充消息或回答提问…"
                      }
                      onChange={(e) => setStepChatDraft(e.target.value)}
                    />
                    <button
                      type="submit"
                      className="primary wf-sm-btn"
                      disabled={!stepChatDraft.trim() || stepSessionStatus === "running"}
                    >
                      发送
                    </button>
                  </form>
                </>
              )}
            </div>
          )}

          {rightTab === "detail" && (
            <div className="wf-step-detail-pane">
              <div className="wf-detail-section">
                <label>步骤指令</label>
                <p>{selectedStep.prompt}</p>
              </div>

              {selectedStep.mode !== "input" && (
                <div className="wf-detail-section">
                  <label>绑定执行 Agent（下轮生效）</label>
                  <select
                    value={run.stepPicks[selectedStep.id]?.agent ?? "__default__"}
                    onChange={(e) => {
                      const val = e.target.value;
                      void runAction(
                        () =>
                          onCommand({
                            method: "workflow.pinStep",
                            runId: run.id,
                            stepId: selectedStep.id,
                            pick:
                              val === "__default__"
                                ? null
                                : { agent: val as AgentId },
                          }),
                        "已更新该步绑定 Agent",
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
                </div>
              )}

              {selectedRound?.document && (
                <div className="wf-detail-section">
                  <label>产出文档：{selectedRound.document.title}</label>
                  <pre className="wf-detail-doc">{selectedRound.document.content}</pre>
                </div>
              )}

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

              <div className="wf-detail-actions">
                <button
                  type="button"
                  className="ghost"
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
                      `已从「${selectedStep.name}」重新触发工作流`,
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
      </div>
    </div>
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
            return next ? { ...o, to: [next], end: null } : { ...o, to: [], end: "done" as const };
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
                <div key={i}>• {p.at}: {p.message}</div>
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
