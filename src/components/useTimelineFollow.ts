import { useCallback, useLayoutEffect, useRef, useState, type UIEvent } from "react";

const bottomTolerance = 48;

export function useTimelineFollow(timelineKey: string | undefined) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastScrollTop = useRef(0);
  const lastScrollHeight = useRef(0);
  const lastClientHeight = useRef(0);
  const programmaticScroll = useRef(false);
  const clearProgrammaticRaf = useRef<number | null>(null);
  const pendingFollowRaf = useRef<number | null>(null);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const syncMetrics = useCallback((element: HTMLDivElement) => {
    lastScrollTop.current = element.scrollTop;
    lastScrollHeight.current = element.scrollHeight;
    lastClientHeight.current = element.clientHeight;
  }, []);

  const markProgrammaticScroll = useCallback(() => {
    programmaticScroll.current = true;
    if (clearProgrammaticRaf.current !== null) {
      cancelAnimationFrame(clearProgrammaticRaf.current);
    }
    clearProgrammaticRaf.current = requestAnimationFrame(() => {
      clearProgrammaticRaf.current = null;
      programmaticScroll.current = false;
    });
  }, []);

  const followBottom = useCallback(() => {
    const element = viewport.current;
    if (!following.current || !element) return;
    markProgrammaticScroll();
    element.scrollTop = element.scrollHeight;
    syncMetrics(element);
  }, [markProgrammaticScroll, syncMetrics]);

  const scheduleFollowBottom = useCallback(() => {
    if (pendingFollowRaf.current !== null) {
      cancelAnimationFrame(pendingFollowRaf.current);
    }
    pendingFollowRaf.current = requestAnimationFrame(() => {
      pendingFollowRaf.current = null;
      followBottom();
    });
  }, [followBottom]);

  useLayoutEffect(() => {
    const element = viewport.current;
    const body = content.current;
    if (!timelineKey || !element || !body) return;

    following.current = true;
    setShowScrollBottom(false);

    followBottom();
    scheduleFollowBottom();

    // 用户主动向上滚轮或触控/拖动滚动条时，立即取消程序滚动标记，不与用户抢控制权
    const cancelProgrammaticOnUserIntent = () => {
      programmaticScroll.current = false;
      if (clearProgrammaticRaf.current !== null) {
        cancelAnimationFrame(clearProgrammaticRaf.current);
        clearProgrammaticRaf.current = null;
      }
    };
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        cancelProgrammaticOnUserIntent();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowUp" || event.key === "PageUp" || event.key === "Home") {
        cancelProgrammaticOnUserIntent();
      }
    };

    element.addEventListener("wheel", onWheel, { passive: true });
    element.addEventListener("touchstart", cancelProgrammaticOnUserIntent, { passive: true });
    element.addEventListener("pointerdown", cancelProgrammaticOnUserIntent, { passive: true });
    element.addEventListener("keydown", onKeyDown, { passive: true });

    // Both message growth and composer resizing change the bottom offset.
    const observer = new ResizeObserver(followBottom);
    observer.observe(body);
    observer.observe(element);
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", cancelProgrammaticOnUserIntent);
      element.removeEventListener("pointerdown", cancelProgrammaticOnUserIntent);
      element.removeEventListener("keydown", onKeyDown);
      if (clearProgrammaticRaf.current !== null) {
        cancelAnimationFrame(clearProgrammaticRaf.current);
        clearProgrammaticRaf.current = null;
      }
      if (pendingFollowRaf.current !== null) {
        cancelAnimationFrame(pendingFollowRaf.current);
        pendingFollowRaf.current = null;
      }
      programmaticScroll.current = false;
    };
  }, [followBottom, scheduleFollowBottom, timelineKey]);

  const onScroll = useCallback(({ currentTarget: element }: UIEvent<HTMLDivElement>) => {
    const top = element.scrollTop;
    const scrollHeight = element.scrollHeight;
    const clientHeight = element.clientHeight;
    const prevTop = lastScrollTop.current;
    const prevScrollHeight = lastScrollHeight.current;
    const prevClientHeight = lastClientHeight.current;
    const distance = scrollHeight - clientHeight - top;

    if (following.current) {
      // 程序自动贴底过程中产生的异步 scroll 事件，不解除跟随；若期间内容又增长则顺手补贴底
      if (programmaticScroll.current) {
        if (distance > 1) {
          followBottom();
        } else {
          syncMetrics(element);
        }
        return;
      }

      // 内容增高或容器尺寸变化导致的被动位移（用户并未向上滚动），继续贴底而不误杀跟随
      const contentGrew = scrollHeight > prevScrollHeight + 1;
      const layoutShifted = clientHeight !== prevClientHeight || scrollHeight < prevScrollHeight - 1;
      const scrolledUp = top < prevTop - 1;

      if (distance <= bottomTolerance) {
        syncMetrics(element);
        return;
      }
      if (!scrolledUp && (contentGrew || layoutShifted)) {
        followBottom();
        return;
      }

      syncMetrics(element);
      following.current = false;
      setShowScrollBottom(true);
      return;
    }

    syncMetrics(element);
    if (distance <= bottomTolerance) {
      following.current = true;
      setShowScrollBottom(false);
    }
  }, [followBottom, syncMetrics]);

  const jumpToBottom = useCallback(() => {
    following.current = true;
    setShowScrollBottom(false);
    followBottom();
    scheduleFollowBottom();
  }, [followBottom, scheduleFollowBottom]);

  return { viewport, content, onScroll, showScrollBottom, jumpToBottom };
}
