import { useCallback, useLayoutEffect, useRef, useState, type UIEvent } from "react";

const bottomTolerance = 32;

export function useTimelineFollow(timelineKey: string | undefined) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastScrollTop = useRef(0);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

  const followBottom = useCallback(() => {
    const element = viewport.current;
    if (!following.current || !element) return;
    element.scrollTop = element.scrollHeight;
    lastScrollTop.current = element.scrollTop;
  }, []);

  useLayoutEffect(() => {
    const element = viewport.current;
    const body = content.current;
    if (!timelineKey || !element || !body) return;

    following.current = true;
    setShowScrollBottom(false);

    followBottom();
    // Both message growth and composer resizing change the bottom offset.
    const observer = new ResizeObserver(followBottom);
    observer.observe(body);
    observer.observe(element);
    return () => observer.disconnect();
  }, [followBottom, timelineKey]);

  function onScroll({ currentTarget: element }: UIEvent<HTMLDivElement>) {
    const top = element.scrollTop;
    // A queued event from our own scroll can arrive after another layout change.
    if (top === lastScrollTop.current) return;
    lastScrollTop.current = top;
    const distance = element.scrollHeight - element.clientHeight - top;
    following.current = distance <= bottomTolerance;
    setShowScrollBottom(!following.current);
  }

  function jumpToBottom() {
    following.current = true;
    followBottom();
    setShowScrollBottom(false);
  }

  return { viewport, content, onScroll, showScrollBottom, jumpToBottom };
}
