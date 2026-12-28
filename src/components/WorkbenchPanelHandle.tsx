import { t, useLocale } from "../i18n";
import { useEffect, useRef, useState } from "react";

export function useWorkbenchPanelWidth(
  key: string,
  initial: number,
  min: number,
  max: number,
) {
  const [width, setWidth] = useState(() => {
    const saved = Number(localStorage.getItem(key));
    return saved >= min && saved <= max ? saved : initial;
  });
  useEffect(() => {
    localStorage.setItem(key, String(width));
  }, [key, width]);
  return [width, setWidth] as const;
}

export function WorkbenchPanelHandle({
  side,
  controls,
  width,
  min,
  max,
  onWidth,
}: {
  side: "left" | "right";
  controls: string;
  width: number;
  min: number;
  max: number;
  onWidth: (width: number) => void;
}) {
  useLocale();
  const drag = useRef<
    { start: number; width: number; limit: number } | undefined
  >(undefined);
  const [dragging, setDragging] = useState(false);
  const direction = side === "left" ? 1 : -1;
  const resize = (next: number, limit: number) =>
    onWidth(Math.round(Math.max(min, Math.min(next, limit))));
  const finishDrag = (el: HTMLDivElement | null, pointerId?: number) => {
    if (!drag.current) return;
    drag.current = undefined;
    setDragging(false);
    document.documentElement.removeAttribute("data-panel-resizing");
    if (el && pointerId !== undefined) {
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore release error
      }
    }
    if (el && document.activeElement === el) {
      el.blur();
    }
    window.dispatchEvent(new CustomEvent("codexhud:panel-resize-end", { detail: { side, controls } }));
  };
  useEffect(() => {
    return () => {
      if (drag.current) {
        drag.current = undefined;
        document.documentElement.removeAttribute("data-panel-resizing");
      }
    };
  }, []);
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={side === "left" ? t("调整左侧栏宽度") : t("调整右侧栏宽度")}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      className={`workbench-panel-handle edge-${side}${dragging ? " is-dragging" : ""}`}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const panel = event.currentTarget.parentElement;
        if (!panel) return;
        const available =
          side === "right"
            ? (panel.parentElement?.clientWidth ?? innerWidth) - 315
            : innerWidth - 540;
        drag.current = {
          start: event.clientX,
          width: panel.getBoundingClientRect().width,
          limit: Math.max(min, Math.min(max, available)),
        };
        document.documentElement.setAttribute("data-panel-resizing", "true");
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (drag.current)
          resize(
            drag.current.width +
              direction * (event.clientX - drag.current.start),
            drag.current.limit,
          );
      }}
      onPointerUp={(event) => {
        finishDrag(event.currentTarget, event.pointerId);
      }}
      onPointerCancel={(event) => {
        finishDrag(event.currentTarget, event.pointerId);
      }}
      onLostPointerCapture={(event) => {
        finishDrag(event.currentTarget);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        const panel = event.currentTarget.parentElement;
        const actual = panel?.getBoundingClientRect().width ?? width;
        const available =
          side === "right"
            ? (panel?.parentElement?.clientWidth ?? innerWidth) - 315
            : innerWidth - 540;
        resize(
          actual + direction * (event.key === "ArrowRight" ? 16 : -16),
          Math.min(max, available),
        );
      }}
    />
  );
}
