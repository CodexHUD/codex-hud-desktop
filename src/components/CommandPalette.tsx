import { t, useLocale } from "../i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SearchIcon } from "../icons";
import { formatShortcut } from "../preferences";

export interface PaletteAction {
  id: string;
  title: string;
  subtitle?: string;
  group: string;
  keywords?: string;
  shortcut?: string;
  icon?: ReactNode;
  run: () => void;
}

export function CommandPalette({
  open,
  actions,
  onClose,
}: {
  open: boolean;
  actions: PaletteAction[];
  onClose: () => void;
}) {
  useLocale();
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return actions;
    return actions.filter((item) =>
      `${item.title} ${item.subtitle ?? ""} ${item.group} ${item.keywords ?? ""}`
        .toLocaleLowerCase()
        .includes(q),
    );
  }, [actions, query]);

  const grouped = useMemo(() => {
    const map = new Map<string, PaletteAction[]>();
    for (const item of filtered) {
      const arr = map.get(item.group) ?? [];
      arr.push(item);
      map.set(item.group, arr);
    }
    return Array.from(map.entries());
  }, [filtered]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-idx="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, open]);

  if (!open) return null;

  const execute = (item?: PaletteAction) => {
    if (!item) return;
    onClose();
    item.run();
  };

  let flatCursor = -1;

  return (
    <div
      className="palette-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("命令面板")}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIndex((i) =>
              filtered.length ? (i + 1) % filtered.length : 0,
            );
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIndex((i) =>
              filtered.length ? (i - 1 + filtered.length) % filtered.length : 0,
            );
          } else if (e.key === "Enter") {
            e.preventDefault();
            execute(filtered[selectedIndex]);
          }
        }}
      >
        <div className="palette-input-row">
          <SearchIcon size={15} className="palette-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="palette-input"
            placeholder={t("输入命令、项目目录、历史会话或设置项…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd className="palette-esc">ESC</kbd>
        </div>

        <div ref={listRef} className="palette-list">
          {!grouped.length ? (
            <div className="palette-empty">{t("未找到匹配「")}{query}{t("」的命令")}</div>
          ) : (
            grouped.map(([groupName, items]) => (
              <div className="palette-group" key={groupName}>
                <div className="palette-group-title">{groupName}</div>
                {items.map((item) => {
                  flatCursor += 1;
                  const idx = flatCursor;
                  const isActive = idx === selectedIndex;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      data-palette-idx={idx}
                      className={`palette-item ${isActive ? "is-active" : ""}`}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={() => execute(item)}
                    >
                      <span className="palette-item-icon">{item.icon}</span>
                      <span className="palette-item-copy">
                        <strong>{item.title}</strong>
                        {item.subtitle && <small>{item.subtitle}</small>}
                      </span>
                      {item.shortcut && (
                        <kbd className="palette-item-kbd">
                          {formatShortcut(item.shortcut)}
                        </kbd>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="palette-foot">
          <span>{t("↑↓ 选择")}</span>
          <span>{t("↵ 执行")}</span>
          <span>{t("ESC 关闭")}</span>
        </div>
      </div>
    </div>
  );
}
