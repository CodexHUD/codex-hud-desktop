import { t, useLocale } from "../i18n";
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
  ChevronRightIcon,
  CloseIcon,
  FolderIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  TerminalIcon,
} from "../icons";

import { ModelPickerAgentRail } from "./ModelPickerAgentRail";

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
      ? { id: "default", label: t("Agent 默认模型") }
      : undefined) ??
    (modelId && preserveUnknown
      ? { id: modelId, label: modelId }
      : undefined) ??
    (infos.find((a) => a.id === id)?.modelSource !== "builtin"
      ? list.find((m) => m.isDefault)
      : undefined) ?? { id: "default", label: t("Agent 默认模型") }
  );
}

export type RememberedModel = { model: string; effort?: ReasoningEffort };

export function resolveModelSelection(
  infos: AgentInfo[],
  agent: AgentId,
  remembered?: RememberedModel,
  preserveUnknown = false,
) {
  const option = resolveModelOption(
    infos,
    agent,
    remembered?.model,
    preserveUnknown,
  );
  const legacy =
    agent === "antigravity" && remembered && remembered.model !== option.id
      ? antigravityVariant(remembered.model)
      : undefined;
  const previous =
    remembered?.model === option.id
      ? remembered.effort
      : legacy?.base === option.id
        ? (remembered?.effort ?? legacy.effort)
        : undefined;
  const levels =
    infos.find((info) => info.id === agent)?.modelSource === "builtin"
      ? []
      : (option.efforts ?? []);
  return {
    option,
    levels,
    choice: {
      agent,
      model: option.id,
      effort: preferredEffort(levels, previous, option.defaultEffort),
    },
  };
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
  useLocale();
  const [open, setOpen] = useState(false);
  const [menuSpace, setMenuSpace] = useState({ above: false, width: 340, height: 280 });
  const rootRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useDismiss(open, rootRef, () => setOpen(false));
  const current = workspaces.find((w) => w.id === selectedId);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const stage = root?.closest(".hero-stage");
    if (!open || !root || !stage) return;
    const place = () => {
      const chip = root.getBoundingClientRect();
      const bounds = stage.getBoundingClientRect();
      const above = chip.top - bounds.top;
      const below = bounds.bottom - chip.bottom;
      const preferAbove = below < 240 && above > below;
      setMenuSpace({ above: preferAbove, width: Math.min(350, bounds.right - chip.left - 16),
        height: Math.min(320, Math.max(110, (preferAbove ? above : below) - 12)) });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(stage);
    observer.observe(root);
    stage.addEventListener("scroll", place, { passive: true });
    menu.current?.querySelector<HTMLElement>('[aria-checked="true"], [role="menuitem"]')?.focus({ preventScroll: true });
    return () => {
      observer.disconnect();
      stage.removeEventListener("scroll", place);
    };
  }, [open]);

  return (
    <div className="workspace-chip-wrap" ref={rootRef}>
      <button
        ref={trigger}
        type="button"
        className={`workspace-chip ${open ? "is-open" : ""}`}
        aria-haspopup={workspaces.length ? "menu" : undefined}
        aria-expanded={open}
        onClick={() => {
          if (!workspaces.length) {
            onAdd();
            return;
          }
          setOpen((v) => !v);
        }}
      >
        {current?.ssh ? <TerminalIcon size={14} className="workspace-chip-icon" />
          : <FolderIcon size={14} className="workspace-chip-icon" />}
        <span className="workspace-chip-label">
          {current ? current.name : t("添加项目目录…")}
        </span>
        <ChevronDownIcon size={12} className="workspace-chip-caret" />
      </button>

      {open && (
        <div ref={menu} className="composer-menu workspace-menu" role="menu" aria-label={t("项目工作目录")}
          data-placement={menuSpace.above ? "above" : "below"}
          style={{ width: menuSpace.width, maxHeight: menuSpace.height }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setOpen(false);
              trigger.current?.focus();
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            const last = items.length - 1;
            const next = event.key === "Home" ? 0 : event.key === "End" ? last :
              event.key === "ArrowDown" ? (index === last ? 0 : index + 1) : (index <= 0 ? last : index - 1);
            event.preventDefault();
            items[next]?.focus();
          }}>
          <div className="composer-menu-title">{t("项目工作目录")}</div>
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
                    trigger.current?.focus();
                  }}
                >
                  {w.ssh ? <TerminalIcon size={14} className="composer-menu-icon" />
                    : <FolderIcon size={14} className="composer-menu-icon" />}
                  <div className="composer-menu-copy">
                    <span className="composer-menu-name">{w.name}</span>
                    <small className="composer-menu-sub">{w.ssh ? `${w.ssh.target}${w.ssh.port ? `:${w.ssh.port}` : ""} · ${w.ssh.directory}` : w.path}</small>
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
            role="menuitem"
            className="composer-menu-row composer-menu-action"
            onClick={() => {
              setOpen(false);
              onAdd();
            }}
          >
            <PlusIcon size={14} className="composer-menu-icon" />
            <span className="composer-menu-name">{t("添加项目目录…")}</span>
          </button>
        </div>
      )}
    </div>
  );
}

type ModelSelection = RememberedModel & { agent: AgentId };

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
  useLocale();
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ x: number; index?: number } | undefined>(undefined);
  const ignoreClick = useRef(false);
  const current = Math.max(0, levels.indexOf(value ?? levels[0]));
  return (
    <div className="model-effort-scroll">
      <div
        className="model-efforts"
        role="radiogroup"
        aria-label={label + t(" 推理强度")}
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
                ? effortLabels[level] + t(" · 默认")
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
  remembered,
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
  remembered: Partial<Record<AgentId, RememberedModel>>;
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
  useLocale();
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<AgentId | "favorites">(agentId);
  const [query, setQuery] = useState("");
  const [staged, setStaged] = useState<
    Partial<Record<AgentId, RememberedModel>>
  >({});
  const [favoriteAgent, setFavoriteAgent] = useState<AgentId>();
  const [handoff, setHandoff] = useState(defaultHandoffContext);
  const [applying, setApplying] = useState(false);
  const [space, setSpace] = useState({ height: 400, offset: 0 });
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const activeInfo = infos.find((info) => info.id === agentId);
  const committed = resolveModelSelection(
    infos,
    agentId,
    modelId ? { model: modelId, effort } : undefined,
    true,
  );
  const availableAgents = useMemo(
    () =>
      agentsFor(infos).filter((agent) =>
        infos.some(
          (info) =>
            info.id === agent.id &&
            info.enabled &&
            info.installed &&
            info.supported,
        ),
      ),
    [infos],
  );
  const effectiveScope: AgentId | "favorites" =
    scope === "favorites" || availableAgents.some((a) => a.id === scope)
      ? scope
      : (availableAgents[0]?.id ?? "favorites");
  const effectiveFavoriteAgent =
    favoriteAgent && availableAgents.some((a) => a.id === favoriteAgent)
      ? favoriteAgent
      : undefined;
  const previewAgent =
    effectiveScope === "favorites"
      ? (effectiveFavoriteAgent ??
        (availableAgents.some((a) => a.id === agentId)
          ? agentId
          : (availableAgents[0]?.id ?? agentId)))
      : effectiveScope;
  const switchingAgent = previewAgent !== agentId;
  const {
    option: selected,
    levels,
    choice: selection,
  } = resolveModelSelection(
    infos,
    previewAgent,
    staged[previewAgent] ??
      (switchingAgent ? remembered[previewAgent] : committed.choice),
    !switchingAgent,
  );
  const activeEffort = committed.choice.effort;
  const committedOption = committed.option;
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
      .filter((a) => effectiveScope === "favorites" || a.id === effectiveScope)
      .flatMap((a) =>
        modelsForAgent(infos, a.id)
          .filter((m) => {
            if (effectiveScope === "favorites" && !stars.has(`${a.id}:${m.id}`))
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
  }, [availableAgents, effectiveScope, infos, query, stars]);

  const close = () => {
    setOpen(false);
    setStaged({});
    setFavoriteAgent(undefined);
  };
  useDismiss(open, root, close);

  useLayoutEffect(() => {
    if (!open) {
      setScope(agentId);
      return;
    }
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
  }, [open, agentId]);

  useLayoutEffect(() => {
    if (!open || query) return;
    const scroll = list.current;
    const current = scroll?.querySelector(".is-selected");
    if (!scroll || !current) return;
    const rect = current.getBoundingClientRect();
    const viewport = scroll.getBoundingClientRect();
    if (rect.top < viewport.top) scroll.scrollTop -= viewport.top - rect.top;
    else if (rect.bottom > viewport.bottom)
      scroll.scrollTop += rect.bottom - viewport.bottom;
  }, [open, query, effectiveScope, selection.model]);

  function browse(next: AgentId | "favorites") {
    if (effectiveScope === next) return;
    setQuery("");
    setScope(next);
    setFavoriteAgent(undefined);
    if (list.current) list.current.scrollTop = 0;
  }

  function stage(next: ModelSelection) {
    setStaged((values) => ({
      ...values,
      [next.agent]: { model: next.model, effort: next.effort },
    }));
  }

  async function apply(next: ModelSelection, handoffContext?: boolean) {
    setApplying(true);
    try {
      if (!(await onApply(next, handoffContext))) return;
      if (next.agent !== agentId) close();
      else stage(next);
    } finally {
      setApplying(false);
    }
  }

  function pick(agent: AgentId, model: ModelOption) {
    if (effectiveScope === "favorites") setFavoriteAgent(agent);
    if (agent === selection.agent && model.id === selection.model) return;
    const last = staged[agent] ?? remembered[agent];
    const next = resolveModelSelection(infos, agent, {
      model: model.id,
      effort: last?.model === model.id ? last.effort : undefined,
    }).choice;
    if (agent !== agentId) stage(next);
    else void apply(next);
  }

  function pickEffort(next: ReasoningEffort) {
    if (next === selection.effort) return;
    const updated = { ...selection, effort: next };
    if (switchingAgent) stage(updated);
    else void apply(updated, false);
  }

  return (
    <div className="composer-select-root" ref={root}>
      <button
        type="button"
        className={`model-chip-trigger ${open ? "is-open" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("切换模型与推理强度")}
        disabled={disabled}
        onClick={() => {
          if (open) close();
          else {
            setStaged({});
            setFavoriteAgent(undefined);
            setScope(
              availableAgents.some((a) => a.id === agentId)
                ? agentId
                : (availableAgents[0]?.id ?? "favorites"),
            );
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
          aria-label={t("模型与推理强度")}
          aria-busy={applying}
        >
          <div className="model-picker-body">
            <div className="model-picker-content">
              <div className="model-picker-heading">
                <strong>
                  {effectiveScope === "favorites"
                    ? t("收藏模型")
                    : agentOf(effectiveScope).name}
                </strong>
                {effectiveScope === agentId && <small>{t("当前 Agent")}</small>}
              </div>
              <div className="composer-search-box">
                <SearchIcon size={14} />
                <input
                  ref={search}
                  placeholder={t("搜索模型或 Agent…")}
                  aria-label={t("搜索模型")}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {query && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={t("清空搜索")}
                    onClick={() => setQuery("")}
                  >
                    <CloseIcon size={12} />
                  </button>
                )}
              </div>
              <div
                className="model-picker-list"
                ref={list}
                aria-label={
                  effectiveScope === "favorites"
                    ? t("收藏模型")
                    : agentOf(effectiveScope).name + t(" 模型")
                }
              >
                {!visibleModels.length && (
                  <div className="composer-menu-empty">
                    {query
                      ? t("没有匹配的模型")
                      : effectiveScope === "favorites"
                        ? t("暂无收藏模型")
                        : t("暂无可用模型")}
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
                          <span className="composer-menu-badge">{t("默认")}</span>
                        )}
                      </button>
                      <button
                        type="button"
                        className={`model-star-btn ${starred ? "is-starred" : ""}`}
                        aria-label={`${starred ? t("取消收藏") : t("收藏")} ${model.label}`}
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
                {effectiveScope !== "favorites" &&
                  availableAgents.some((a) => a.id === effectiveScope) &&
                  !query &&
                  !visibleModels.some(
                    ({ model }) => model.id === "default",
                  ) && (
                    <button
                      type="button"
                      className={`composer-menu-link model-default-option ${selection.model === "default" ? "is-selected" : ""}`}
                      aria-pressed={selection.model === "default"}
                      disabled={disabled || applying}
                      onClick={() =>
                        pick(effectiveScope, {
                          id: "default",
                          label: t("Agent 默认模型"),
                        })
                      }
                    >
                      <span>{t("Agent 默认模型")}</span>
                      {selection.model === "default" && <CheckIcon size={13} />}
                    </button>
                  )}
              </div>
            </div>
            <ModelPickerAgentRail
              agents={availableAgents}
              scope={effectiveScope}
              onBrowse={browse}
              mark={(id) =>
                renderMark(
                  id,
                  infos.find((info) => info.id === id),
                )
              }
              onManage={() => {
                close();
                onManageAgents();
              }}
            />
          </div>
          {levels.length > 0 && (
            <div className="model-picker-footer">
              <span className="model-effort-label">{t("推理强度")}</span>
              <EffortSegments
                key={JSON.stringify([selection.agent, selection.model])}
                levels={levels}
                value={selection.effort}
                defaultValue={selected.defaultEffort}
                label={selected.label}
                disabled={disabled || applying}
                select={pickEffort}
              />
            </div>
          )}
          {switchingAgent && (
            <div className="model-handoff">
              <div className="model-handoff-target">
                <strong title={selected.label}>{selected.label}</strong>
                {bound && (
                  <label>
                    <input
                      type="checkbox"
                      checked={handoff}
                      onChange={(event) => setHandoff(event.target.checked)}
                    />
                    {t("交接对话上下文")}
                  </label>
                )}
              </div>
              <button
                type="button"
                className="model-switch-button"
                title={t("切换到 {p0}", { p0: agentOf(selection.agent).name })}
                disabled={
                  applying ||
                  disabled ||
                  !availableAgents.some((agent) => agent.id === selection.agent)
                }
                onClick={() => void apply(selection, bound && handoff)}
              >
                {renderMark(
                  selection.agent,
                  infos.find((info) => info.id === selection.agent),
                )}
                <span>{t("切换到")} {agentOf(selection.agent).name}</span>
                <ChevronRightIcon size={13} />
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
