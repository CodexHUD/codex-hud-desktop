import { t } from "../i18n";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { parsePromptAttachments, type GroupMessage } from "@codexhud/contracts";

export interface TurnNavItem {
  turn: number;
  anchorId: string;
  prompt: string;
  response: string;
}

const TURN_SPACING_PX = 10;
const RAIL_INSET_PX = 6;
const PREVIEW_HEIGHT_PX = 104;

function summarizePrompt(raw: string): string {
  const parsed = parsePromptAttachments(raw);
  const body = parsed.body.replace(/\s+/g, " ").trim();
  if (body) return body;
  if (parsed.attachments.length > 0) {
    return parsed.attachments.map((a) => a.name).join("、");
  }
  return raw.replace(/\s+/g, " ").trim();
}

function summarizeResponse(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

export function buildTurnNavItems(messages: readonly GroupMessage[]): TurnNavItem[] {
  const items: TurnNavItem[] = [];
  let current: TurnNavItem | undefined;
  for (const msg of messages) {
    if (msg.role === "user") {
      current = {
        turn: items.length,
        anchorId: msg.id,
        prompt: summarizePrompt(msg.text),
        response: "",
      };
      items.push(current);
    } else if ((msg.role === "assistant" || msg.role === "error") && current) {
      const text = summarizeResponse(msg.text);
      if (text) {
        current.response = current.response ? `${current.response} ${text}` : text;
      }
    }
  }
  return items;
}

export const TurnNavigator = memo(function TurnNavigator({
  messages,
  viewportRef,
}: {
  messages: readonly GroupMessage[];
  viewportRef: RefObject<HTMLDivElement | null>;
}) {
  const items = useMemo(() => buildTurnNavItems(messages), [messages]);
  const [activeTurn, setActiveTurn] = useState<number | null>(null);
  const [previewTurn, setPreviewTurn] = useState<number | null>(null);
  const [focusedTurn, setFocusedTurn] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrollState, setScrollState] = useState({ top: false, bottom: false });
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; moved: boolean } | null>(null);

  const enabled = items.length >= 2;
  const highlightedTurn = previewTurn ?? focusedTurn;

  const navigateTo = useCallback(
    (anchorId: string, instant = false) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      const target = viewport.querySelector<HTMLElement>(
        `[data-turn-anchor="${CSS.escape(anchorId)}"]`,
      );
      if (!target) return;
      const vpRect = viewport.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      const top = viewport.scrollTop + (targetRect.top - vpRect.top) - 18;
      const reduceMotion =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      viewport.scrollTo({
        top: Math.max(0, top),
        behavior: instant || reduceMotion ? "auto" : "smooth",
      });
    },
    [viewportRef],
  );

  // 跟随聊天视口滚动，实时高亮当前阅读所在轮次
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !enabled) {
      setActiveTurn(null);
      return;
    }
    let raf = 0;
    const syncActive = () => {
      raf = 0;
      const vpRect = viewport.getBoundingClientRect();
      const probeY = vpRect.top + Math.min(240, vpRect.height * 0.4);
      const atBottom =
        viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 8;
      let current = 0;
      for (let i = 0; i < items.length; i++) {
        const el = viewport.querySelector<HTMLElement>(
          `[data-turn-anchor="${CSS.escape(items[i].anchorId)}"]`,
        );
        if (!el) continue;
        if (el.getBoundingClientRect().top <= probeY) {
          current = i;
        } else {
          break;
        }
      }
      // 滚动到底部时，最后一轮必然是当前轮（否则末尾内容较短时永远高亮不到最后一个刻度）
      setActiveTurn(atBottom ? items.length - 1 : current);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(syncActive);
    };
    syncActive();
    viewport.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      viewport.removeEventListener("scroll", onScroll);
    };
  }, [viewportRef, items, enabled]);

  const updateRailFades = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = scroller.scrollTop > 4;
    const bottom =
      scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 4;
    setScrollState((prev) =>
      prev.top === top && prev.bottom === bottom ? prev : { top, bottom },
    );
  }, []);

  useEffect(() => {
    if (enabled) updateRailFades();
  }, [enabled, items.length, updateRailFades]);

  const turnAtPointer = useCallback(
    (clientY: number): number | null => {
      const scroller = scrollerRef.current;
      if (!scroller || items.length === 0) return null;
      const rect = scroller.getBoundingClientRect();
      const y = clientY - rect.top + scroller.scrollTop - RAIL_INSET_PX;
      const idx = Math.floor(y / TURN_SPACING_PX);
      return Math.max(0, Math.min(items.length - 1, idx));
    },
    [items.length],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const idx = turnAtPointer(e.clientY);
    if (idx === null) return;
    dragRef.current = { pointerId: e.pointerId, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    setPreviewTurn(idx);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const idx = turnAtPointer(e.clientY);
    if (idx === null) return;
    if (dragRef.current && dragRef.current.pointerId === e.pointerId) {
      dragRef.current.moved = true;
      setScrubbing(true);
      setPreviewTurn(idx);
      const item = items[idx];
      if (item) navigateTo(item.anchorId, true);
    } else if (e.buttons === 0) {
      setPreviewTurn(idx);
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setScrubbing(false);
    const idx = turnAtPointer(e.clientY);
    if (idx !== null && items[idx]) {
      navigateTo(items[idx].anchorId, drag.moved);
    }
  };

  if (!enabled) return null;

  const totalHeight = items.length * TURN_SPACING_PX + RAIL_INSET_PX * 2;
  const previewItem =
    highlightedTurn !== null ? items[highlightedTurn] : undefined;
  const scrollerScrollTop = scrollerRef.current?.scrollTop ?? 0;
  const previewCenter =
    highlightedTurn !== null
      ? RAIL_INSET_PX +
        highlightedTurn * TURN_SPACING_PX +
        TURN_SPACING_PX / 2 -
        scrollerScrollTop
      : 0;

  return (
    <nav
      className="turn-nav-frame"
      aria-label={t("对话上下文刻度导航")}
      data-previewing={highlightedTurn !== null ? "" : undefined}
      data-scrubbing={scrubbing ? "" : undefined}
      onPointerLeave={() => {
        if (!dragRef.current) setPreviewTurn(null);
      }}
    >
      <div
        ref={scrollerRef}
        className={`turn-nav-scroller ${scrollState.top ? "is-fade-top" : ""} ${
          scrollState.bottom ? "is-fade-bottom" : ""
        }`}
        onScroll={updateRailFades}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragRef.current = null;
          setScrubbing(false);
        }}
      >
        <div className="turn-nav-marks" style={{ height: totalHeight }}>
          {items.map((item, idx) => {
            const dist =
              highlightedTurn !== null ? Math.abs(idx - highlightedTurn) : undefined;
            const neighborDistance = dist !== undefined && dist <= 3 ? dist : undefined;
            const isActive = activeTurn === idx;
            const isPreview = dist === 0;
            return (
              <button
                key={item.anchorId}
                type="button"
                className={`turn-nav-mark ${isActive ? "is-active" : ""} ${
                  isPreview ? "is-preview" : ""
                }`}
                style={{ top: RAIL_INSET_PX + idx * TURN_SPACING_PX }}
                data-neighbor-distance={neighborDistance}
                aria-label={t("跳转到第 {p0} 轮对话", { p0: idx + 1 })}
                aria-current={isActive ? "true" : undefined}
                onFocus={() => setFocusedTurn(idx)}
                onBlur={() => setFocusedTurn((prev) => (prev === idx ? null : prev))}
                onClick={(e) => {
                  e.stopPropagation();
                  navigateTo(item.anchorId, false);
                }}
              />
            );
          })}
        </div>
      </div>

      {previewItem && (
        <div
          className="turn-nav-preview"
          role="tooltip"
          style={
            {
              "--turn-preview-center": `${previewCenter}px`,
              "--turn-preview-height": `${PREVIEW_HEIGHT_PX}px`,
            } as CSSProperties
          }
        >
          <div className="turn-nav-preview-prompt">
            {previewItem.prompt || t("第 {p0} 轮对话", { p0: previewItem.turn + 1 })}
          </div>
          {previewItem.response && (
            <div className="turn-nav-preview-response">
              {previewItem.response}
            </div>
          )}
        </div>
      )}
    </nav>
  );
});
