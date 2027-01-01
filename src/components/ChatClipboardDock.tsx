import { useEffect, useMemo, useRef, useState } from "react";
import type { ClipboardItem } from "@codexhud/contracts";
import { t, useLocale } from "../i18n";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  SearchIcon,
  TrashIcon,
} from "../icons";
import { copyChatText } from "./chat-clipboard";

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

function isLikelyPathOrCode(text: string): boolean {
  const s = text.trim();
  return (
    s.startsWith("/") ||
    s.startsWith("~/") ||
    s.startsWith("http://") ||
    s.startsWith("https://") ||
    /^[\w.-]+\/[\w./-]+/.test(s)
  );
}

function ClipboardGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="8" y="2.5" width="8" height="3.5" rx="1.2" />
      <path d="M16 4h2a2 2 0 0 1 2 2v13.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <path d="M8.5 11.5h7" />
      <path d="M8.5 15.5h5" />
    </svg>
  );
}

const CLIPBOARD_PAGE_SIZE = 6;

/**
 * 聊天区域右侧边缘精致悬浮贴粘板按钮与毛玻璃弹层。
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
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setPage(1);
      return;
    }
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

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.text.toLowerCase().includes(q));
  }, [items, query]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredItems.length / CLIPBOARD_PAGE_SIZE),
  );
  const safePage = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [query]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const pagedItems = useMemo(() => {
    const start = (safePage - 1) * CLIPBOARD_PAGE_SIZE;
    return filteredItems.slice(start, start + CLIPBOARD_PAGE_SIZE);
  }, [filteredItems, safePage]);

  return (
    <div className="chat-clipboard-dock" ref={rootRef}>
      <button
        type="button"
        className={`chat-clipboard-edge-btn ${open ? "is-open" : ""} ${items.length > 0 ? "has-items" : ""}`}
        aria-label={t("贴粘板")}
        aria-expanded={open}
        title={t("贴粘板 ({p0})", { p0: String(items.length) })}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="chat-clipboard-edge-icon">
          <ClipboardGlyph size={14} />
        </span>
        {items.length > 0 && (
          <span className="chat-clipboard-edge-count">
            {items.length > 99 ? "99+" : items.length}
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
              <span className="chat-clipboard-title-icon">
                <ClipboardGlyph size={14} />
              </span>
              <strong>{t("贴粘板")}</strong>
              <span className="chat-clipboard-total">{items.length}</span>
            </div>
            <div className="chat-clipboard-head-actions">
              {items.length > 0 && (
                <button
                  type="button"
                  className="chat-clipboard-clear-btn"
                  title={t("清空全部记录")}
                  onClick={() => onClear()}
                >
                  <TrashIcon size={12} />
                  <span>{t("清空")}</span>
                </button>
              )}
              <button
                type="button"
                className="chat-clipboard-close-btn"
                aria-label={t("关闭")}
                onClick={() => setOpen(false)}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          </div>

          {items.length > 4 && (
            <div className="chat-clipboard-search">
              <SearchIcon size={13} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("搜索贴粘板内容…")}
                aria-label={t("搜索贴粘板内容")}
              />
              {query && (
                <button
                  type="button"
                  className="chat-clipboard-search-clear"
                  aria-label={t("清除搜索")}
                  onClick={() => setQuery("")}
                >
                  <CloseIcon size={11} />
                </button>
              )}
            </div>
          )}

          {items.length === 0 ? (
            <div className="chat-clipboard-empty">
              <span className="chat-clipboard-empty-icon">
                <ClipboardGlyph size={20} />
              </span>
              <p>{t("暂无共享复制记录")}</p>
              <small>{t("在 PC 或 App 中复制文字后会自动同步到这里")}</small>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="chat-clipboard-empty">
              <p>{t("没有匹配的复制记录")}</p>
            </div>
          ) : (
            <>
              <ul className="chat-clipboard-list">
                {pagedItems.map((item) => {
                  const mono = isLikelyPathOrCode(item.text);
                  const isCopied = copiedId === item.id;
                  return (
                    <li
                      key={item.id}
                      className={`chat-clipboard-item is-${item.source}`}
                    >
                      <button
                        type="button"
                        className="chat-clipboard-item-main"
                        title={t("点击填入输入框")}
                        onClick={() => {
                          onPick(item.text);
                          setOpen(false);
                        }}
                      >
                        <div
                          className={`chat-clipboard-item-text ${mono ? "is-mono" : ""}`}
                        >
                          {item.text}
                        </div>
                        <div className="chat-clipboard-item-meta">
                          <span
                            className={`chat-clipboard-source is-${item.source}`}
                          >
                            {item.source === "mobile" ? "App" : "PC"}
                          </span>
                          <span className="chat-clipboard-time">
                            {formatRelative(item.createdAt)}
                          </span>
                        </div>
                      </button>

                      <div className="chat-clipboard-item-actions">
                        <button
                          type="button"
                          className={`chat-clipboard-act-btn ${isCopied ? "is-copied" : ""}`}
                          title={isCopied ? t("已复制") : t("复制")}
                          aria-label={t("复制")}
                          onClick={(e) => {
                            e.stopPropagation();
                            void copyChatText(item.text).then(() => {
                              setCopiedId(item.id);
                              window.setTimeout(() => {
                                setCopiedId((cur) =>
                                  cur === item.id ? null : cur,
                                );
                              }, 1500);
                            });
                          }}
                        >
                          {isCopied ? (
                            <CheckIcon size={12} />
                          ) : (
                            <CopyIcon size={12} />
                          )}
                        </button>
                        <button
                          type="button"
                          className="chat-clipboard-act-btn is-danger"
                          title={t("删除")}
                          aria-label={t("删除")}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(item.id);
                          }}
                        >
                          <TrashIcon size={12} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>

              {totalPages > 1 && (
                <div className="chat-clipboard-pager">
                  <button
                    type="button"
                    className="chat-clipboard-page-btn"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    {t("上一页")}
                  </button>
                  <span className="chat-clipboard-page-info">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    className="chat-clipboard-page-btn"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    {t("下一页")}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
