import { t, useLocale } from "../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ArchiveIcon,
  CopyIcon,
  EditIcon,
  ExternalWindowIcon,
  PinIcon,
  PlusIcon,
  TrashIcon,
} from "../icons";

export type SidebarEntry = {
  kind: "workspace" | "group" | "session";
  id: string;
  title: string;
  path?: string;
  remote?: boolean;
  pinned?: boolean;
  archived?: boolean;
};

export type SidebarMenuPosition = {
  entry: SidebarEntry;
  x: number;
  y: number;
  trigger: HTMLButtonElement;
};

export const sidebarDeleteLabels = {
  workspace: "移除项目",
  group: "删除群聊",
  session: "删除会话",
};

type MenuItem = {
  id: "new" | "open" | "copy" | "rename" | "pin" | "archive" | "delete";
  label: string;
  Icon: typeof CopyIcon;
};
export type SidebarAction = MenuItem["id"];

export function SidebarContextMenu({
  menu,
  onAction,
  onClose,
}: {
  menu: SidebarMenuPosition;
  onAction: (id: SidebarAction) => void;
  onClose: () => void;
}) {
  useLocale();
  const root = useRef<HTMLDivElement>(null);
  const { entry, x, y, trigger } = menu;
  const items: MenuItem[] =
    entry.kind === "workspace"
      ? [
          { id: "new", label: t("新建会话"), Icon: PlusIcon },
          ...(!entry.remote ? [{ id: "open", label: t("打开项目目录"), Icon: ExternalWindowIcon } as const] : []),
          { id: "copy", label: t("复制项目路径"), Icon: CopyIcon },
        ]
      : [
          {
            id: "copy",
            label: entry.kind === "group" ? t("复制群聊 ID") : t("复制会话 ID"),
            Icon: CopyIcon,
          },
        ];
  items.push({ id: "rename", label: t("重命名"), Icon: EditIcon });
  if (!entry.archived)
    items.push({
      id: "pin",
      label: entry.pinned ? t("取消置顶") : t("置顶"),
      Icon: PinIcon,
    });
  if (entry.kind !== "workspace") {
    items.push({
      id: "archive",
      label: entry.archived ? t("取消归档") : t("归档"),
      Icon: ArchiveIcon,
    });
  }
  items.push({
    id: "delete",
    label: t(sidebarDeleteLabels[entry.kind]),
    Icon: TrashIcon,
  });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    el.style.left = `${Math.max(6, Math.min(x, window.innerWidth - el.offsetWidth - 6))}px`;
    el.style.top = `${Math.max(6, Math.min(y, window.innerHeight - el.offsetHeight - 6))}px`;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [menu, x, y]);

  useEffect(() => {
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        onClose();
    }
    window.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  return (
    <div
      className="sidebar-context-menu"
      role="menu"
      aria-label={entry.title}
      ref={root}
      onKeyDown={(event) => {
        if (event.key === "Escape" || event.key === "Tab") {
          if (event.key === "Escape") event.preventDefault();
          event.stopPropagation();
          trigger.focus({ preventScroll: true });
          onClose();
          return;
        }
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key))
          return;
        event.preventDefault();
        event.stopPropagation();
        const buttons = [...(root.current?.querySelectorAll("button") ?? [])];
        const index = buttons.findIndex(
          (button) => button === document.activeElement,
        );
        const next =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? buttons.length - 1
              : (index +
                  buttons.length +
                  (event.key === "ArrowDown" ? 1 : -1)) %
                buttons.length;
        buttons[next]?.focus({ preventScroll: true });
      }}
    >
      {items.map(({ id, label, Icon }) => (
        <div key={id} className="menu-item-slot">
          {id === "delete" && items.length > 1 && (
            <div className="menu-separator" role="separator" />
          )}
          <button
            className={id === "delete" ? "menu-item is-danger" : "menu-item"}
            type="button"
            role="menuitem"
            tabIndex={-1}
            onClick={() => {
              trigger.focus({ preventScroll: true });
              onAction(id);
            }}
          >
            <Icon size={14} />
            <span>{label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}

export function SidebarRenameDialog({
  entry,
  onSave,
  onClose,
}: {
  entry: SidebarEntry;
  onSave: (title: string) => Promise<unknown>;
  onClose: () => void;
}) {
  useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(entry.title);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const el = dialog.current;
    if (!el) return;
    el.showModal();
    input.current?.focus();
    input.current?.select();
    return () => el.close();
  }, []);

  return (
    <dialog
      className="sidebar-rename-dialog"
      aria-labelledby="sidebar-rename-title"
      ref={dialog}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          const name = title.trim();
          if (!name || saving) return;
          setSaving(true);
          setError("");
          try {
            if (name !== entry.title) await onSave(name);
            onClose();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : String(cause));
            setSaving(false);
          }
        }}
      >
        <h2 id="sidebar-rename-title">
          {entry.kind === "workspace"
            ? t("重命名项目")
            : entry.kind === "group"
              ? t("重命名群聊")
              : t("重命名会话")}
        </h2>
        <label htmlFor="sidebar-rename-input">{t("名称")}</label>
        <input
          id="sidebar-rename-input"
          ref={input}
          maxLength={100}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          disabled={saving}
        />
        {error && <p role="alert">{error}</p>}
        <div className="sidebar-rename-actions">
          <button type="button" onClick={onClose} disabled={saving}>
            {t("取消")}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={saving || !title.trim()}
          >
            {t("保存")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
