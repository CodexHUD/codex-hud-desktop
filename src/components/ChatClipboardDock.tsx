import { useEffect, useRef, useState } from "react";
import type { ClipboardItem } from "@codexhud/contracts";
import { t, useLocale } from "../i18n";

function formatRelative(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const sec = Math.floor(diff / 1000);
  if (sec < 60) return t("刚刚");
  const min = Math.floor(sec / 60);
  if (min < 60) return t("{p0} 分钟前", { p0: String(min) });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("{p0} 小时前", { p0: String(hr) });
  const day = Math.floor(hr / 24);
  return t("{p0} 天前", { p0: String(day) });
}

/**
 * 聊天区域右侧边缘小贴边按钮 + 弹出式应用内共享贴粘板（与左侧 TurnNavigator 刻度风格统一）。
 */
export function ChatClipboardDock({
  items,
  onPick,
  onDelete,
  onClear,
}: {
  items: readonly ClipboardItem[];
  onPick: (text: string) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="chat-clipboard-dock" ref={rootRef}>
      <button
        type="button"
        className={`chat-clipboard-edge-btn ${open ? "is-open" : ""}`}
        aria-label={t("贴粘板")}
        aria-expanded={open}
        title={t("贴粘板 ({p0})", { p0: String(items.length) })}
        onClick={() => {
          setOpen((v) => !v);
        }}
      >
        <span className="chat-clipboard-edge-bar" aria-hidden="true" />
        {items.length > 0 && (
          <span className="chat-clipboard-edge-label">
            <span className="chat-clipboard-edge-count">
              {items.length > 99 ? "99+" : items.length}
            </span>
          </span>
        )}
      </button>

      {open && (
        <div
          className="chat-clipboard-popover"
          role="dialog"
          aria-label={t("贴粘板")}
        >
          <div className="chat-clipboard-head">
            <div className="chat-clipboard-title-wrap">
              <strong>{t("贴粘板")}</strong>
              <span className="chat-clipboard-total">{items.length}</span>
            </div>
            <div className="chat-clipboard-head-actions">
              {items.length > 0 && (
                <button
                  type="button"
                  className="chat-clipboard-clear-btn"
                  onClick={() => {
                    onClear();
                  }}
                >
                  {t("清空")}
                </button>
              )}
              <button
                type="button"
                className="chat-clipboard-close-btn"
                aria-label={t("关闭")}
                onClick={() => setOpen(false)}
              >
                ×
              </button>
            </div>
          </div>

          {items.length === 0 ? (
            <div className="chat-clipboard-empty">
              {t("在 PC 或 App 中复制文字后会自动出现在这里")}
            </div>
          ) : (
            <ul className="chat-clipboard-list">
              {items.map((item) => (
                <li key={item.id} className="chat-clipboard-item">
                  <button
                    type="button"
                    className="chat-clipboard-item-main"
                    title={t("点击填入输入框")}
                    onClick={() => {
                      onPick(item.text);
                      setOpen(false);
                    }}
                  >
                    <div className="chat-clipboard-item-text">{item.text}</div>
                    <div className="chat-clipboard-item-meta">
                      <span className={`chat-clipboard-source is-${item.source}`}>
                        {item.source === "mobile" ? "App" : "PC"}
                      </span>
                      <span>{formatRelative(item.createdAt)}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="chat-clipboard-del-btn"
                    title={t("删除")}
                    aria-label={t("删除")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete(item.id);
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
