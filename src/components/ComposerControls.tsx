import {
  useEffect,
  useMemo,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  agentOf,
  antigravityVariant,
  agentsFor,
  preferredEffort,
  effortLabels,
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
  CloseIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
} from "../icons";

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
  const old =
    id === "antigravity" && modelId ? antigravityVariant(modelId) : undefined;
  return (
    (modelId ? list.find((m) => m.id === modelId) : undefined) ??
    (old
      ? list.find((m) => m.id === old.base && m.efforts?.includes(old.effort))
      : undefined) ??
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

type ModelSelection = {
  agent: AgentId;
  model: string;
  effort?: ReasoningEffort;
};

function EffortSegments({
  levels,
  value,
  defaultValue,
  label,
  disabled,
  select,
}: {
  levels: ReasoningEffort[];
  value?: ReasoningEffort;
  defaultValue?: ReasoningEffort;
  label: string;
  disabled: boolean;
  select: (level: ReasoningEffort) => void;
}) {
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ x: number; index?: number } | undefined>(undefined);
  const ignoreClick = useRef(false);
  const current = Math.max(0, levels.indexOf(value ?? levels[0]));
  return (
    <div className="model-effort-scroll">
      <div
        className="model-efforts"
        role="radiogroup"
        aria-label={label + " 推理强度"}
        style={
          {
            "--level-count": levels.length,
            "--level-index": preview ?? current,
          } as CSSProperties
        }
        onPointerDown={(event) => {
          if (disabled || event.pointerType !== "mouse" || event.button !== 0)
            return;
          drag.current = { x: event.clientX };
          ignoreClick.current = false;
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start || !event.buttons) return;
          if (
            start.index === undefined &&
            Math.abs(event.clientX - start.x) < 6
          )
            return;
          if (!event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.setPointerCapture(event.pointerId);
          const bounds = event.currentTarget.getBoundingClientRect();
          start.index = Math.max(
            0,
            Math.min(
              levels.length - 1,
              Math.floor(
                ((event.clientX - bounds.left) / bounds.width) * levels.length,
              ),
            ),
          );
          setPreview(start.index);
        }}
        onPointerUp={() => {
          if (drag.current?.index !== undefined) {
            ignoreClick.current = true;
            select(levels[drag.current.index]);
          }
          drag.current = undefined;
          setPreview(undefined);
        }}
        onPointerCancel={() => {
          drag.current = undefined;
          setPreview(undefined);
        }}
      >
        <span className="model-effort-slider" aria-hidden="true" />
        {levels.map((level, index) => (
          <button
            type="button"
            role="radio"
            key={level}
            aria-checked={value === level}
            tabIndex={value === level ? 0 : -1}
            title={
              level === defaultValue
                ? effortLabels[level] + " · 默认"
                : effortLabels[level]
            }
            aria-disabled={disabled}
            onClick={(event) => {
              if (disabled) return;
              if (!ignoreClick.current || event.detail === 0) select(level);
              ignoreClick.current = false;
            }}
            onKeyDown={(event) => {
              if (disabled) return;
              const direction =
                event.key === "ArrowRight"
                  ? 1
                  : event.key === "ArrowLeft"
                    ? -1
                    : 0;
              if (!direction) return;
              event.preventDefault();
              const next = (index + direction + levels.length) % levels.length;
              event.currentTarget.parentElement
                ?.querySelectorAll("button")
                [next]?.focus();
              select(levels[next]);
            }}
          >
            {effortLabels[level]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ModelSelect({
  agentId,
  infos,
  modelId,
  effort,
  effortDisplay = "label",
  starredModels,
  bound,
  defaultHandoffContext,
  disabled,
  renderMark,
  onApply,
  onToggleStar,
  onManageAgents,
}: {
  agentId: AgentId;
  infos: AgentInfo[];
  modelId?: string;
  effort?: ReasoningEffort;
  effortDisplay?: "label" | "bars";
  starredModels: string[];
  bound: boolean;
  defaultHandoffContext: boolean;
  disabled: boolean;
  renderMark: (id: AgentId, info?: AgentInfo) => ReactNode;
  onApply: (selection: ModelSelection, handoff?: boolean) => Promise<boolean>;
  onToggleStar: (
    agent: AgentId,
    model: string,
    starred: boolean,
  ) => Promise<void>;
  onManageAgents: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<AgentId | "favorites">(agentId);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<ModelSelection>();
  const [handoff, setHandoff] = useState(defaultHandoffContext);
  const [applying, setApplying] = useState(false);
  const [space, setSpace] = useState({ height: 400, offset: 0 });
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const committedOption = resolveModelOption(infos, agentId, modelId, true);
  const legacyEffort =
    agentId === "antigravity" && modelId && modelId !== committedOption.id
      ? antigravityVariant(modelId)?.effort
      : undefined;
  const committed = {
    agent: agentId,
    model: committedOption.id,
    effort: effort ?? legacyEffort,
  };
  const selection = chosen ?? committed;
  const selected = resolveModelOption(
    infos,
    selection.agent,
    selection.model,
    true,
  );
  const selectedInfo = infos.find((info) => info.id === selection.agent);
  const activeInfo = infos.find((info) => info.id === agentId);
  const levels =
    selectedInfo?.modelSource === "builtin" ? [] : (selected.efforts ?? []);
  const selectedEffort = preferredEffort(
    levels,
    selection.effort,
    selected.defaultEffort,
  );
  const activeEffort = preferredEffort(
    activeInfo?.modelSource === "builtin" ? [] : committedOption.efforts,
    committed.effort,
    committedOption.defaultEffort,
  );
  const awaitingHandoff = !!chosen && bound && chosen.agent !== agentId;
  const showEffort = scope === selection.agent || scope === "favorites";

  const availableAgents = useMemo(
    () =>
      agentsFor(infos).filter(
        (agent) =>
          agent.id === agentId ||
          infos.some(
            (info) =>
              info.id === agent.id &&
              info.enabled &&
              info.installed &&
              info.supported,
          ),
      ),
    [infos, agentId],
  );
  const stars = useMemo(
    () =>
      new Set(
        starredModels.map((key) => {
          const prefix = "antigravity:";
          if (!key.startsWith(prefix)) return key;
          const old = antigravityVariant(key.slice(prefix.length));
          return old &&
            modelsForAgent(infos, "antigravity").some(
              (model) =>
                model.id === old.base && model.efforts?.includes(old.effort),
            )
            ? prefix + old.base
            : key;
        }),
      ),
    [infos, starredModels],
  );
  const visibleModels = useMemo(() => {
    const searchText = query.toLowerCase().trim();
    return availableAgents
      .filter((a) => scope === "favorites" || a.id === scope)
      .flatMap((a) =>
        modelsForAgent(infos, a.id)
          .filter((m) => {
            if (scope === "favorites" && !stars.has(`${a.id}:${m.id}`))
              return false;
            return (
              !searchText ||
              [m.label, m.id, a.name].some((term) =>
                term.toLowerCase().includes(searchText),
              )
            );
          })
          .map((model) => ({ agent: a.id, model })),
      )
      .sort(
        (a, b) =>
          Number(stars.has(`${b.agent}:${b.model.id}`)) -
          Number(stars.has(`${a.agent}:${a.model.id}`)),
      );
  }, [availableAgents, infos, query, scope, stars]);

  const close = () => {
    setOpen(false);
    setChosen(undefined);
  };
  useDismiss(open, root, close);

  useLayoutEffect(() => {
    if (!open) return;
    function place() {
      if (!root.current) return;
      const rect = root.current.getBoundingClientRect();
      const width = Math.min(484, window.innerWidth - 24);
      setSpace({
        height: Math.max(145, Math.min(415, rect.top - 22)),
        offset: Math.min(0, window.innerWidth - rect.left - width - 12),
      });
    }
    place();
    search.current?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [open]);

  async function apply(next: ModelSelection, handoffContext?: boolean) {
    setApplying(true);
    try {
      if (await onApply(next, handoffContext)) {
        if (bound && next.agent !== agentId) close();
        else setChosen(next);
      } else setChosen(undefined);
    } finally {
      setApplying(false);
    }
  }

  function pick(agent: AgentId, model: ModelOption) {
    const same = agent === selection.agent && model.id === selection.model;
    if (same) return;
    if (
      awaitingHandoff &&
      agent === committed.agent &&
      model.id === committed.model
    ) {
      setChosen(undefined);
      return;
    }
    const info = infos.find((item) => item.id === agent);
    const next = {
      agent,
      model: model.id,
      effort: preferredEffort(
        info?.modelSource === "builtin" ? [] : model.efforts,
        undefined,
        model.defaultEffort,
      ),
    };
    if (bound && agent !== agentId) setChosen(next);
    else void apply(next);
  }

  function pickEffort(next: ReasoningEffort) {
    if (next === selectedEffort && next === selection.effort) return;
    const updated = { ...selection, effort: next };
    if (awaitingHandoff) setChosen(updated);
    else void apply(updated, false);
  }

  return (
    <div className="composer-select-root" ref={root}>
      <button
        type="button"
        className={`model-chip-trigger ${open ? "is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="切换模型与推理强度"
        disabled={disabled}
        onClick={() => {
          if (open) close();
          else {
            setChosen(undefined);
            setScope(agentId);
            setQuery("");
            setHandoff(defaultHandoffContext);
            setOpen(true);
          }
        }}
      >
        {renderMark(agentId, activeInfo)}
        <span className="model-chip-label">{committedOption.label}</span>
        {activeEffort &&
          (effortDisplay === "bars" ? (
            <span
              className="model-chip-dots"
              title={effortLabels[activeEffort]}
              aria-label={effortLabels[activeEffort]}
            >
              {(committedOption.efforts ?? []).map((level, index, all) => (
                <i
                  key={level}
                  className={index <= all.indexOf(activeEffort) ? "is-on" : ""}
                />
              ))}
            </span>
          ) : (
            <span className="model-chip-effort">
              {effortLabels[activeEffort]}
            </span>
          ))}
        <ChevronDownIcon size={12} className="composer-caret" />
      </button>
      {open && (
        <section
          className="composer-menu model-picker"
          style={{ maxHeight: space.height, left: space.offset }}
          role="dialog"
          aria-label="模型与推理强度"
          aria-busy={applying}
        >
          <div className="model-picker-body">
            <div className="model-picker-content">
              <div className="composer-search-box">
                <SearchIcon size={14} />
                <input
                  ref={search}
                  placeholder="搜索模型或 Agent…"
                  aria-label="搜索模型"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                  >
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
              <div
                className="model-picker-list"
                aria-label={
                  scope === "favorites"
                    ? "收藏模型"
                    : agentOf(scope).name + " 模型"
                }
              >
                {!visibleModels.length && (
                  <div className="composer-menu-empty">
                    {query
                      ? "没有匹配的模型"
                      : scope === "favorites"
                        ? "暂无收藏模型"
                        : "暂无可用模型"}
                  </div>
                )}
                {visibleModels.map(({ agent, model }) => {
                  const current =
                    selection.agent === agent && selection.model === model.id;
                  const starred = stars.has(`${agent}:${model.id}`);
                  const info = infos.find((item) => item.id === agent);
                  return (
                    <div
                      className={`model-option-line ${current ? "is-selected" : ""}`}
                      key={JSON.stringify([agent, model.id])}
                    >
                      <button
                        type="button"
                        className="composer-menu-row model-option-btn"
                        aria-pressed={current}
                        title={model.id}
                        disabled={
                          disabled || applying || info?.enabled === false
                        }
                        onClick={() => pick(agent, model)}
                      >
                        {renderMark(agent, info)}
                        <span className="composer-menu-name">
                          {model.label}
                        </span>
                        {current && <CheckIcon size={13} />}
                        {model.isDefault && (
                          <span className="composer-menu-badge">默认</span>
                        )}
                      </button>
                      <button
                        type="button"
                        className={`model-star-btn ${starred ? "is-starred" : ""}`}
                        aria-label={`${starred ? "取消收藏" : "收藏"} ${model.label}`}
                        aria-pressed={starred}
                        onClick={() =>
                          void onToggleStar(agent, model.id, !starred)
                        }
                      >
                        <StarIcon size={13} filled={starred} />
                      </button>
                    </div>
                  );
                })}
                {scope !== "favorites" &&
                  !query &&
                  !visibleModels.some(
                    ({ model }) => model.id === "default",
                  ) && (
                    <button
                      type="button"
                      className="composer-menu-link"
                      disabled={disabled || applying}
                      onClick={() =>
                        pick(scope, { id: "default", label: "Agent 默认模型" })
                      }
                    >
                      使用 Agent 默认模型
                    </button>
                  )}
              </div>
            </div>
            <div
              className="model-picker-rail"
              role="group"
              aria-label="按 Agent 浏览"
            >
              <button
                type="button"
                title="收藏模型"
                aria-label="收藏模型"
                aria-pressed={scope === "favorites"}
                onClick={() => setScope("favorites")}
              >
                <StarIcon size={17} />
              </button>
              <div className="model-picker-agents">
                {availableAgents.map((a) => (
                  <button
                    type="button"
                    key={a.id}
                    title={a.name}
                    aria-label={a.name}
                    aria-pressed={scope === a.id}
                    onClick={() => setScope(a.id)}
                  >
                    {renderMark(
                      a.id,
                      infos.find((info) => info.id === a.id),
                    )}
                  </button>
                ))}
              </div>
              <button
                type="button"
                title="管理 Agent"
                aria-label="管理 Agent"
                onClick={() => {
                  close();
                  onManageAgents();
                }}
              >
                <PlusIcon size={16} />
              </button>
            </div>
          </div>
          {showEffort && levels.length > 0 && (
            <div className="model-picker-footer">
              <span className="model-effort-label">推理强度</span>
              <EffortSegments
                key={JSON.stringify([selection.agent, selection.model])}
                levels={levels}
                value={selectedEffort}
                defaultValue={selected.defaultEffort}
                label={selected.label}
                disabled={disabled || applying}
                select={pickEffort}
              />
            </div>
          )}
          {awaitingHandoff && (
            <div className="model-handoff">
              <label>
                <input
                  type="checkbox"
                  checked={handoff}
                  onChange={(event) => setHandoff(event.target.checked)}
                />
                交接当前对话上下文
              </label>
              <button
                type="button"
                className="primary"
                disabled={applying || disabled}
                onClick={() => void apply(selection, handoff)}
              >
                切换到 {agentOf(selection.agent).name}
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
