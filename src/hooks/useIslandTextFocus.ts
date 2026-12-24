import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type TextControl = HTMLInputElement | HTMLTextAreaElement;

const TEXT_INPUT_TYPES = new Set([
  "text",
  "search",
  "email",
  "url",
  "tel",
  "password",
  "number",
]);

function editableControl(target: EventTarget | null): TextControl | null {
  if (!(target instanceof Element)) return null;
  const el = target.closest("textarea, input");
  if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement)) {
    return null;
  }
  if (el instanceof HTMLInputElement && !TEXT_INPUT_TYPES.has(el.type)) {
    return null;
  }
  if (el.disabled || el.readOnly || el.closest("[inert], [aria-hidden=true]")) {
    return null;
  }
  return el;
}

/**
 * 灵动岛显式键盘焦点租约 Hook（参考 agent-hud-open 的 useHUDTextFocus）：
 * - 捕获阶段监听 pointerdown：点击灵动岛内任意输入框时，先向 Tauri 申请键盘焦点（含 macOS key window 激活），
 *   成功后再对目标输入框调用 focus()，彻底解决非激活悬浮窗点击输入框无法打字/无法唤起中文输入法的问题；
 * - 使用 leaseId 串行队列防竞态；失焦、窗口 blur 或输入框从 DOM 移除时自动释放并归还焦点给原前台应用。
 */
export function useIslandTextFocus(expanded: boolean): {
  textFocused: boolean;
  releaseFocus: () => void;
} {
  const [textFocused, setTextFocused] = useState(false);
  const releaseRef = useRef<() => void>(() => {});

  useEffect(() => {
    const isTauriEnv =
      typeof window !== "undefined" &&
      ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);
    if (!isTauriEnv) return;

    let activeEl: TextControl | null = null;
    let wanted = false;
    let disposed = false;
    let epoch = 0;
    let serial: Promise<void> = Promise.resolve();
    const leaseId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `lease-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const isAlive = (el: TextControl | null): boolean =>
      Boolean(el && el.isConnected && !el.disabled && !el.closest("[inert], [aria-hidden=true]"));

    const release = () => {
      if (!wanted) return;
      wanted = false;
      setTextFocused(false);
      observer.disconnect();
      epoch += 1;
      const prev = activeEl;
      activeEl = null;
      if (document.activeElement === prev) prev?.blur();
      serial = serial
        .catch(() => undefined)
        .then(async () => {
          await invoke("island_text_focus", { active: false, leaseId });
        })
        .catch(() => {});
    };

    releaseRef.current = release;

    const acquire = (target: TextControl, refocus: boolean) => {
      activeEl = target;
      wanted = true;
      setTextFocused(true);
      const root = document.getElementById("root");
      if (root) observer.observe(root, { childList: true, subtree: true });
      const captured = ++epoch;
      serial = serial
        .catch(() => undefined)
        .then(async () => {
          if (disposed || !wanted || captured !== epoch || !isAlive(target)) {
            return;
          }
          await invoke("island_text_focus", { active: true, leaseId });
          if (refocus && !disposed && wanted && captured === epoch && isAlive(target)) {
            target.focus({ preventScroll: true });
          }
        })
        .catch(() => {
          if (!disposed && captured === epoch) {
            release();
          }
        });
    };

    const observer = new MutationObserver(() => {
      if (wanted && !isAlive(activeEl)) {
        release();
      }
    });

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = editableControl(event.target);
      if (!target) {
        if (wanted) {
          // 点击同一回复容器内的发送按钮时不提前 blur，交给 click 执行后再自然释放
          const clickedEl = event.target instanceof Element ? event.target : null;
          if (!clickedEl?.closest(".island-reply-wrap, .island-question-wrap")) {
            release();
          }
        }
        return;
      }
      acquire(target, true);
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = editableControl(event.target);
      if (!target) return;
      if (!wanted || activeEl !== target) {
        acquire(target, false);
      }
    };

    const onFocusOut = () => {
      queueMicrotask(() => {
        if (disposed || !wanted) return;
        const next = editableControl(document.activeElement);
        if (next && isAlive(next)) {
          activeEl = next;
        } else {
          release();
        }
      });
    };

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    window.addEventListener("blur", release);
    window.addEventListener("pagehide", release);

    return () => {
      disposed = true;
      release();
      observer.disconnect();
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      window.removeEventListener("blur", release);
      window.removeEventListener("pagehide", release);
    };
  }, []);

  useEffect(() => {
    if (!expanded) {
      releaseRef.current();
    }
  }, [expanded]);

  return {
    textFocused,
    releaseFocus: () => releaseRef.current(),
  };
}
