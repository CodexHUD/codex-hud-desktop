import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  agentOf,
  agentsFor,
  preferredEffort,
  fallbackModels,
  type AgentId,
  type AgentInfo,
  type ModelOption,
  type ReasoningEffort,
  type Workspace,
} from "@codexhud/contracts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  FilterIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  SwapIcon,
} from "../icons";

export function effortLabel(effort: ReasoningEffort) {
  return { low: "低", medium: "中", high: "高" }[effort];
}

export function modelsForAgent(infos: AgentInfo[], id: AgentId): ModelOption[] {
  const found = infos.find((a) => a.id === id)?.models;
  return found ?? fallbackModels(id);
}

export function resolveModelOption(
  infos: AgentInfo[],
  id: AgentId,
  modelId?: string,
  preserveUnknown = false,
): ModelOption {
  const list = modelsForAgent(infos, id);
  return (
    (modelId ? list.find((m) => m.id === modelId) : undefined) ??
    (modelId === "default"
      ? { id: "default", label: "Agent 默认模型" }
      : undefined) ??
    (modelId && preserveUnknown
      ? { id: modelId, label: modelId }
      : undefined) ??
    (infos.find((a) => a.id === id)?.modelSource !== "builtin"
      ? list.find((m) => m.isDefault)
      : undefined) ?? { id: "default", label: "Agent 默认模型" }
  );
}

function useDismiss(
  open: boolean,
  ref: React.RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, ref, onClose]);
}

/**
 * 参考 codex-host HeroShell 的工作目录切换芯片，用于在聊天窗口直接选择或添加项目目录。
 */
export function WorkspaceChip({
  workspaces,
  selectedId,
  onSelect,
  onAdd,
}: {
  workspaces: Workspace[];
  selectedId: string;
  onSelect: (id: string) => void;
  onAdd: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useDismiss(open, rootRef, () => setOpen(false));
  const current = workspaces.find((w) => w.id === selectedId);

  return (
    <div className="workspace-chip-wrap" ref={rootRef}>
      <button
        type="button"
        className={`workspace-chip ${open ? "is-open" : ""}`}
        aria-expanded={open}
        onClick={() => {
          if (!workspaces.length) {
            onAdd();
            return;
          }
          setOpen((v) => !v);
        }}
      >
        <FolderIcon size={14} className="workspace-chip-icon" />
        <span className="workspace-chip-label">
          {current ? current.name : "添加项目目录…"}
        </span>
        <ChevronDownIcon size={12} className="workspace-chip-caret" />
      </button>

      {open && (
        <div className="composer-menu workspace-menu" role="menu">
          <div className="composer-menu-title">项目工作目录</div>
          <div className="composer-menu-scroll">
            {workspaces.map((w) => {
              const chosen = w.id === selectedId;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={chosen}
                  className={`composer-menu-row ${chosen ? "is-selected" : ""}`}
                  title={w.path}
                  onClick={() => {
                    onSelect(w.id);
                    setOpen(false);
                  }}
                >
                  <FolderIcon size={14} className="composer-menu-icon" />
                  <div className="composer-menu-copy">
                    <span className="composer-menu-name">{w.name}</span>
                    <small className="composer-menu-sub">{w.path}</small>
                  </div>
                  <span className="composer-menu-check">
                    {chosen ? <CheckIcon size={13} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="composer-menu-sep" />
          <button
            type="button"
            className="composer-menu-row composer-menu-action"
            onClick={() => {
              setOpen(false);
              onAdd();
            }}
          >
            <PlusIcon size={14} className="composer-menu-icon" />
            <span className="composer-menu-name">添加项目目录…</span>
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * 参考 codex-host HarnessSelect：
 * - 草稿/新会话态：直接切换 Agent，保留各 Agent 记忆的模型；
 * - 已有会话态：其他 Agent 显示交接图标，点击弹出上下文交接确认面板。
 */
export function HarnessSelect({
  agentId,
  infos,
  bound,
  disabled,
  defaultHandoffContext = true,
  renderMark,
  onPickDraft,
  onHandoff,
  onManageAgents,
}: {
  agentId: AgentId;
  infos: AgentInfo[];
  bound: boolean;
  disabled: boolean;
  defaultHandoffContext?: boolean;
  renderMark: (id: AgentId, info?: AgentInfo) => ReactNode;
  onPickDraft: (id: AgentId) => void;
  onHandoff: (target: AgentId, handoffContext: boolean) => Promise<void>;
  onManageAgents: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [handoffTarget, setHandoffTarget] = useState<AgentId | null>(null);
  const [handoffContext, setHandoffContext] = useState(defaultHandoffContext);
  const [submitting, setSubmitting] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useDismiss(open, rootRef, () => {
    setOpen(false);
    setShowUnavailable(false);
  });

  const currentAgent = agentOf(agentId);
  const currentInfo = infos.find((x) => x.id === agentId);

  const { primaryList, secondaryList } = useMemo(() => {
    const primary: ReturnType<typeof agentOf>[] = [];
    const secondary: ReturnType<typeof agentOf>[] = [];
    for (const a of agentsFor(infos)) {
      const info = infos.find((x) => x.id === a.id);
      if (!info || (info.enabled && info.installed)) {
        primary.push(a);
      } else {
        secondary.push(a);
      }
    }
    return { primaryList: primary, secondaryList: secondary };
  }, [infos]);

  async function confirmHandoff() {
    if (!handoffTarget) return;
    setSubmitting(true);
    try {
      await onHandoff(handoffTarget, handoffContext);
      setHandoffTarget(null);
    } finally {
      setSubmitting(false);
    }
  }

  const renderRow = (item: ReturnType<typeof agentOf>) => {
    const info = infos.find((x) => x.id === item.id);
    const isCurrent = item.id === agentId;
    const isDisabled = info?.enabled === false;
    const statusLabel = info?.detecting
      ? "检测中"
      : info?.enabled === false
        ? "已停用"
        : info && !info.installed
          ? "未安装"
          : info?.auth === "signed-in"
            ? "就绪"
            : undefined;
    return (
      <button
        key={item.id}
        type="button"
        role="menuitemradio"
        aria-checked={isCurrent}
        disabled={isDisabled && !isCurrent}
        className={`composer-menu-row ${isCurrent ? "is-selected" : ""}`}
        onClick={() => {
          setOpen(false);
          if (isCurrent) return;
          if (bound) {
            setHandoffContext(defaultHandoffContext);
            setHandoffTarget(item.id);
          } else {
            onPickDraft(item.id);
          }
        }}
      >
        {renderMark(item.id, info)}
        <span className="composer-menu-name">{item.name}</span>
        {statusLabel && (
          <span
            className={`composer-menu-badge ${
              info?.auth === "signed-in" && info.installed ? "is-ready" : ""
            }`}
          >
            {statusLabel}
          </span>
        )}
        <span className="composer-menu-check">
          {isCurrent ? (
            <CheckIcon size={13} />
          ) : bound && !isDisabled ? (
            <SwapIcon size={13} className="handoff-hint-icon" />
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <>
      <div className="composer-select-root" ref={rootRef}>
        <button
          type="button"
          className={`harness-trigger ${open ? "is-open" : ""}`}
          disabled={disabled}
          aria-label="切换 Agent"
          aria-haspopup="menu"
          aria-expanded={open}
          title={
            bound
              ? `当前 Agent：${currentAgent.name}（点击可跨 Agent 交接）`
              : `选择 Agent：${currentAgent.name}`
          }
          onClick={() => setOpen((v) => !v)}
        >
          {renderMark(currentAgent.id, currentInfo)}
          <span className="harness-trigger-name">{currentAgent.name}</span>
          <ChevronDownIcon size={12} className="composer-caret" />
        </button>

        {open && (
          <div
            className="composer-menu harness-menu"
            role="menu"
            aria-label="Agent 驱动列表"
          >
            <div className="composer-menu-title">
              {bound ? "切换或交接 Agent" : "选择 Agent"}
            </div>
            <div className="composer-menu-scroll">
              {primaryList.map(renderRow)}
              {secondaryList.length > 0 && (
                <>
                  <div className="composer-menu-sep" />
                  <button
                    type="button"
                    className="composer-menu-toggle"
                    onClick={() => setShowUnavailable((v) => !v)}
                  >
                    <ChevronRightIcon
                      size={12}
                      className={`composer-more-arrow ${
                        showUnavailable ? "is-open" : ""
                      }`}
                    />
                    <span>更多 Agent ({secondaryList.length})</span>
                  </button>
                  {showUnavailable && (
                    <div className="composer-more-list">
                      {secondaryList.map(renderRow)}
                    </div>
                  )}
                </>
              )}
            </div>
            {bound && (
              <div className="composer-menu-hint">
                选择其他 Agent 将交接当前对话并无缝续聊
              </div>
            )}
            <div className="composer-menu-sep" />
            <button
              type="button"
              className="composer-menu-link"
              onClick={() => {
                setOpen(false);
                onManageAgents();
              }}
            >
              管理本机 Agent 与授权…
            </button>
          </div>
        )}
      </div>

      {handoffTarget && (
        <div
          className="sheet-backdrop"
          onClick={() => !submitting && setHandoffTarget(null)}
        >
          <div
            className="handoff-modal"
            role="dialog"
            aria-label="跨 Agent 上下文交接"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="handoff-modal-head">
              <div className="handoff-endpoints">
                <span className="handoff-agent-chip">
                  {renderMark(agentId, currentInfo)}
                  <span>{currentAgent.name}</span>
                </span>
                <SwapIcon size={14} className="muted" />
                <span className="handoff-agent-chip is-target">
                  {renderMark(
                    handoffTarget,
                    infos.find((x) => x.id === handoffTarget),
                  )}
                  <span>
                    {agentOf(handoffTarget).name}
                  </span>
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭"
                disabled={submitting}
                onClick={() => setHandoffTarget(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <p className="handoff-modal-desc">
              将当前会话切换为{" "}
              <strong>{agentOf(handoffTarget).name}</strong>{" "}
              继续执行。
            </p>
            <label className="handoff-check-row">
              <input
                type="checkbox"
                checked={handoffContext}
                onChange={(e) => setHandoffContext(e.target.checked)}
              />
              <div>
                <strong>自动交接上下文</strong>
                <small>整理近期多轮对话与工具结果，供新 Agent 无缝续聊</small>
              </div>
            </label>
            <div className="handoff-modal-actions">
              <button
                type="button"
                className="ghost"
                disabled={submitting}
                onClick={() => setHandoffTarget(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="primary"
                disabled={submitting}
                onClick={() => void confirmHandoff()}
              >
                {submitting ? "正在交接…" : "确认切换"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * 参考 codex-host ModelSelect 的双卡片嵌套选择菜单：
 * - 主卡片展示推理强度（Thinking / Effort）单选列表 + 底部「模型 ›」入口；
 * - 侧展（或单层）卡片展示可搜索、收藏置顶、带星标切换的模型列表。
 */
export function ModelSelect({
  agentId,
  infos,
  modelId,
  effort,
  effortDisplay = "label",
  starredModels,
  disabled,
  onSelectModel,
  onSelectEffort,
  onToggleStar,
}: {
  agentId: AgentId;
  infos: AgentInfo[];
  modelId?: string;
  effort?: ReasoningEffort;
  effortDisplay?: "label" | "bars";
  starredModels: string[];
  disabled: boolean;
  onSelectModel: (model: string, nextEffort?: ReasoningEffort) => Promise<void>;
  onSelectEffort: (nextEffort: ReasoningEffort) => Promise<void>;
  onToggleStar: (model: string, starred: boolean) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [modelPaneOpen, setModelPaneOpen] = useState(false);
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const models = useMemo(() => modelsForAgent(infos, agentId), [infos, agentId]);
  const activeOption = useMemo(
    () => resolveModelOption(infos, agentId, modelId, true),
    [infos, agentId, modelId],
  );
  const efforts = activeOption.efforts ?? [];
  const hasEfforts = efforts.length > 0;
  const effectiveEffort = preferredEffort(efforts, effort);

  const starredSet = useMemo(() => new Set(starredModels), [starredModels]);

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...models]
      .filter((m) => {
        if (onlyStarred && !starredSet.has(`${agentId}:${m.id}`)) return false;
        if (!q) return true;
        return (
          m.label.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const sa = starredSet.has(`${agentId}:${a.id}`) ? 1 : 0;
        const sb = starredSet.has(`${agentId}:${b.id}`) ? 1 : 0;
        return sb - sa;
      });
  }, [models, query, onlyStarred, starredSet, agentId]);

  const closeAll = () => {
    setOpen(false);
    setModelPaneOpen(false);
    setQuery("");
  };

  useDismiss(open, rootRef, closeAll);

  useEffect(() => {
    if (open && (modelPaneOpen || !hasEfforts) && models.length > 3) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open, modelPaneOpen, hasEfforts, models.length]);

  const showModelPane = !hasEfforts || modelPaneOpen;

  return (
    <div className="composer-select-root" ref={rootRef}>
      <button
        type="button"
        className={`model-chip-trigger ${open ? "is-open" : ""}`}
        disabled={disabled}
        aria-label="切换模型与推理强度"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeAll();
          } else {
            setOpen(true);
            setModelPaneOpen(!hasEfforts);
          }
        }}
      >
        <span className="model-chip-label">{activeOption.label}</span>
        {effectiveEffort &&
          (effortDisplay === "bars" ? (
            <span
              className="model-chip-dots"
              title={`推理强度：${effortLabel(effectiveEffort)}`}
              aria-label={`推理强度 ${effortLabel(effectiveEffort)}`}
            >
              {(["low", "medium", "high"] as ReasoningEffort[]).map(
                (lvl, i) => {
                  const rank =
                    effectiveEffort === "high"
                      ? 3
                      : effectiveEffort === "medium"
                        ? 2
                        : 1;
                  return (
                    <i
                      key={lvl}
                      className={i < rank ? "is-on" : ""}
                      aria-hidden="true"
                    />
                  );
                },
              )}
            </span>
          ) : (
            <span className="model-chip-effort">
              {effortLabel(effectiveEffort)}
            </span>
          ))}
        <ChevronDownIcon size={12} className="composer-caret" />
      </button>

      {open && (
        <div
          className={`model-menu-stage ${
            hasEfforts && showModelPane ? "has-sibling" : ""
          }`}
          role="dialog"
          aria-label="模型与推理强度"
        >
          {hasEfforts && (
            <div className="composer-menu thinking-panel">
              <div className="composer-menu-header">
                <span>推理强度</span>
              </div>
              <div className="composer-menu-scroll">
                {efforts.map((level) => {
                  const chosen = effectiveEffort === level;
                  return (
                    <button
                      key={level}
                      type="button"
                      role="menuitemradio"
                      aria-checked={chosen}
                      className={`composer-menu-row ${
                        chosen ? "is-selected" : ""
                      }`}
                      onClick={() => {
                        closeAll();
                        void onSelectEffort(level);
                      }}
                    >
                      <span className="composer-menu-name">
                        {effortLabel(level)}
                      </span>
                      <span className="composer-menu-check">
                        {chosen ? <CheckIcon size={13} /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="composer-menu-sep" />
              <button
                type="button"
                className={`composer-menu-row model-cell-trigger ${
                  modelPaneOpen ? "is-selected" : ""
                }`}
                onMouseEnter={() => setModelPaneOpen(true)}
                onClick={() => setModelPaneOpen((v) => !v)}
              >
                <span className="model-cell-prefix">模型</span>
                <span className="model-cell-value">{activeOption.label}</span>
                <ChevronRightIcon size={12} className="muted" />
              </button>
            </div>
          )}

          {showModelPane && (
            <div className="composer-menu model-list-panel">
              <div className="composer-menu-header">
                <span>模型 ({filteredModels.length})</span>
                <button
                  type="button"
                  className={`icon-btn ${onlyStarred ? "is-accent" : ""}`}
                  title={onlyStarred ? "显示全部模型" : "仅看收藏模型"}
                  aria-label="筛选收藏模型"
                  onClick={() => setOnlyStarred((v) => !v)}
                >
                  <FilterIcon size={13} />
                </button>
              </div>
              {models.length > 3 && (
                <div className="composer-search-box">
                  <SearchIcon size={12} />
                  <input
                    ref={searchRef}
                    placeholder="搜索模型…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  {query && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="清空"
                      onClick={() => setQuery("")}
                    >
                      <CloseIcon size={11} />
                    </button>
                  )}
                </div>
              )}
              <div className="composer-menu-scroll">
                {!filteredModels.length && (
                  <div className="composer-menu-empty">
                    {onlyStarred ? "暂无收藏模型" : models.length ? "没有匹配的模型" : "当前没有可用模型"}
                  </div>
                )}
                {filteredModels.map((m) => {
                  const isSelected = m.id === activeOption.id;
                  const isStarred = starredSet.has(`${agentId}:${m.id}`);
                  return (
                    <div
                      key={m.id}
                      className={`model-option-line ${
                        isSelected ? "is-selected" : ""
                      }`}
                    >
                      <button
                        type="button"
                        className="composer-menu-row model-option-btn"
                        title={m.id}
                        onClick={() => {
                          const nextEffort = preferredEffort(
                            m.efforts,
                            effectiveEffort,
                          );
                          closeAll();
                          void onSelectModel(m.id, nextEffort);
                        }}
                      >
                        <span className="composer-menu-name">{m.label}</span>
                        {m.isDefault && (
                          <span className="composer-menu-badge">默认</span>
                        )}
                        <span className="composer-menu-check">
                          {isSelected ? <CheckIcon size={13} /> : null}
                        </span>
                      </button>
                      <button
                        type="button"
                        className={`model-star-btn ${
                          isStarred ? "is-starred" : ""
                        }`}
                        title={isStarred ? "取消收藏" : "收藏模型"}
                        aria-label={isStarred ? "取消收藏" : "收藏模型"}
                        onClick={() => void onToggleStar(m.id, !isStarred)}
                      >
                        <StarIcon size={13} filled={isStarred} />
                      </button>
                    </div>
                  );
                })}
              </div>
              {!models.some((m) => m.id === "default") && (
                <button type="button" className="composer-menu-link" onClick={() => {
                  closeAll();
                  void onSelectModel("default");
                }}>使用 Agent 默认模型</button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
