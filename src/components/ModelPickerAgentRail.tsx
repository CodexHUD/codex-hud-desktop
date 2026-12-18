import { t, useLocale } from "../i18n";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { agentId, type AgentId } from "@codexhud/contracts";
import { PlusIcon, StarIcon } from "../icons";

const orderKey = "codexhud.modelPickerAgentOrder";
type RailAgent = { id: AgentId; name: string };
type Scope = AgentId | "favorites";
type DropTarget = { id: AgentId; before: boolean };
type Drag = {
  id: AgentId;
  pointer: number;
  startY: number;
  y: number;
  x: number;
  moved: boolean;
  target?: DropTarget;
};

function loadOrder(): AgentId[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(orderKey) ?? "[]");
    if (Array.isArray(saved)) {
      return [
        ...new Set(
          saved.flatMap((value) => {
            const parsed = agentId.safeParse(value);
            return parsed.success ? [parsed.data] : [];
          }),
        ),
      ];
    }
  } catch {
    // A missing or unreadable preference uses the default order.
  }
  return [];
}

export function ModelPickerAgentRail({
  agents,
  scope,
  onBrowse,
  onManage,
  mark,
}: {
  agents: RailAgent[];
  scope: Scope;
  onBrowse: (scope: Scope) => void;
  onManage: () => void;
  mark: (id: AgentId) => ReactNode;
}) {
  useLocale();
  const [savedOrder, setSavedOrder] = useState(loadOrder);
  const [dragging, setDragging] = useState<AgentId>();
  const [drop, setDrop] = useState<DropTarget>();
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const order = [...new Set([...savedOrder, ...agents.map(({ id }) => id)])];
  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const items = order.flatMap((id) => {
    const agent = byId.get(id);
    return agent ? [agent] : [];
  });

  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  function move(id: AgentId, target: DropTarget) {
    const from = order.indexOf(id);
    const to = order.indexOf(target.id);
    if (from < 0 || to < 0 || from === to) return;
    const remainder = order.filter((entry) => entry !== id);
    const insertion = remainder.indexOf(target.id) + Number(!target.before);
    remainder.splice(insertion, 0, id);
    if (remainder.every((entry, i) => entry === order[i])) return;
    setSavedOrder(remainder);
    try {
      localStorage.setItem(orderKey, JSON.stringify(remainder));
    } catch {
      // Keep the new order for this picker when storage is unavailable.
    }
  }

  function updateDrop() {
    const current = drag.current;
    const rail = list.current;
    if (!current?.moved || !rail) return;
    const bounds = rail.getBoundingClientRect();
    let target: DropTarget | undefined;
    if (
      current.x >= bounds.left - 24 &&
      current.x <= bounds.right + 24 &&
      current.y >= bounds.top - 25 &&
      current.y <= bounds.bottom + 25
    ) {
      const delta =
        current.y < bounds.top + 18
          ? -5
          : current.y > bounds.bottom - 18
            ? 5
            : 0;
      if (delta) rail.scrollTop += delta;
      const y = Math.max(
        bounds.top + 1,
        Math.min(bounds.bottom - 1, current.y),
      );
      let closest = Infinity;
      for (const button of rail.querySelectorAll<HTMLButtonElement>(
        "[data-agent-id]",
      )) {
        const id = button.dataset.agentId as AgentId;
        if (id === current.id) continue;
        const rect = button.getBoundingClientRect();
        if (rect.bottom < bounds.top || rect.top > bounds.bottom) continue;
        const center = (rect.top + rect.bottom) / 2;
        const distance = Math.abs(y - center);
        if (distance < closest) {
          target = { id, before: y < center };
          closest = distance;
        }
      }
    }
    if (
      target?.id !== current.target?.id ||
      target?.before !== current.target?.before
    ) {
      current.target = target;
      setDrop(target);
    }
    frame.current = requestAnimationFrame(updateDrop);
  }

  function finish(commit: boolean) {
    const current = drag.current;
    if (!current) return;
    cancelAnimationFrame(frame.current);
    drag.current = undefined;
    if (current.moved) {
      suppressClick.current = true;
      if (commit && current.target) move(current.id, current.target);
    }
    setDragging(undefined);
    setDrop(undefined);
  }

  return (
    <div className="model-picker-rail" role="group" aria-label={t("按 Agent 浏览")}>
      <button
        type="button"
        title={t("收藏模型")}
        aria-label={t("收藏模型")}
        aria-pressed={scope === "favorites"}
        onClick={() => onBrowse("favorites")}
      >
        <StarIcon size={17} />
      </button>
      <div
        className="model-picker-agents"
        ref={list}
        onDragStart={(event) => event.preventDefault()}
        onPointerMove={(event) => {
          const current = drag.current;
          if (!current || current.pointer !== event.pointerId || !event.buttons)
            return;
          current.x = event.clientX;
          current.y = event.clientY;
          if (!current.moved && Math.abs(current.y - current.startY) >= 5) {
            current.moved = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(current.id);
            updateDrop();
          }
        }}
        onPointerUp={(event) => {
          const current = drag.current;
          if (current?.pointer !== event.pointerId) return;
          if (current.moved) {
            current.x = event.clientX;
            current.y = event.clientY;
            cancelAnimationFrame(frame.current);
            updateDrop();
          }
          finish(true);
        }}
        onPointerCancel={() => finish(false)}
        onLostPointerCapture={() => finish(false)}
        onPointerLeave={() => {
          if (!drag.current?.moved) finish(false);
        }}
      >
        {items.map((agent, index) => (
          <button
            type="button"
            key={agent.id}
            data-agent-id={agent.id}
            title={agent.name + t(" · 拖动排序")}
            aria-label={agent.name}
            aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
            aria-pressed={scope === agent.id}
            className={
              dragging === agent.id
                ? "is-dragging"
                : drop?.id === agent.id
                  ? drop.before
                    ? "drop-before"
                    : "drop-after"
                  : undefined
            }
            onPointerDown={(event) => {
              suppressClick.current = false;
              if (event.button !== 0 || items.length < 2) return;
              drag.current = {
                id: agent.id,
                pointer: event.pointerId,
                startY: event.clientY,
                y: event.clientY,
                x: event.clientX,
                moved: false,
              };
            }}
            onClick={(event) => {
              if (!suppressClick.current || event.detail === 0)
                onBrowse(agent.id);
              suppressClick.current = false;
            }}
            onKeyDown={(event) => {
              if (
                !event.altKey ||
                (event.key !== "ArrowUp" && event.key !== "ArrowDown")
              )
                return;
              const before = event.key === "ArrowUp";
              const neighbor = items[index + (before ? -1 : 1)];
              if (!neighbor) return;
              event.preventDefault();
              move(agent.id, { id: neighbor.id, before });
              const button = event.currentTarget;
              requestAnimationFrame(() =>
                button.focus({ preventScroll: true }),
              );
            }}
          >
            {mark(agent.id)}
          </button>
        ))}
      </div>
      <button
        type="button"
        title={t("管理 Agent")}
        aria-label={t("管理 Agent")}
        onClick={onManage}
      >
        <PlusIcon size={16} />
      </button>
    </div>
  );
}
