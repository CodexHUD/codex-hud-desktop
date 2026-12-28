import { Fragment, useEffect, useRef, type ReactNode } from "react";
import {
  matchFileExtColor,
  type AgentId,
  type ComposerSlashCommand,
  type ComposerSlashCommandGroup,
  type Session,
} from "@codexhud/contracts";
import { t } from "../i18n";
import {
  ChevronRightIcon,
  FileIcon,
  FolderIcon,
  GitBranchIcon,
  ImageIcon,
  MessageSquareIcon,
  ZapIcon,
} from "../icons";

export interface CursorTokenMatch {
  start: number;
  end: number;
  query: string;
}

/** 对照 Kettu `startsSlashWord`：仅在行首、空白或非 ASCII（如中文）之后触发 `/` */
function startsSlashWord(text: string, at: number): boolean {
  if (at === 0) return true;
  const prev = text[at - 1];
  return /\s/.test(prev) || prev.charCodeAt(0) > 0x7f;
}

/** 检测光标处是否正在输入 `/word`（避免误匹配 URL 与路径 `a/b`） */
export function detectSlashAtCursor(
  text: string,
  cursor: number,
): CursorTokenMatch | null {
  if (cursor < 0 || cursor > text.length) return null;
  for (let at = cursor - 1; at >= 0 && !/\s/.test(text[at]); at--) {
    if (text[at] !== "/" || !startsSlashWord(text, at)) continue;
    let end = cursor;
    while (end < text.length && !/\s/.test(text[end])) end++;
    return {
      start: at,
      end,
      query: text.slice(at + 1, cursor).toLowerCase(),
    };
  }
  return null;
}

/** 检测光标处是否正在输入 `@word`（支持全角 `＠`） */
export function detectMentionAtCursor(
  text: string,
  cursor: number,
): CursorTokenMatch | null {
  if (cursor < 0 || cursor > text.length) return null;
  const before = text.slice(0, cursor);
  const hit = /(^|[^A-Za-z0-9_+./@＠-])[@＠]([^\s@＠]*)$/u.exec(before);
  if (!hit) return null;
  const query = hit[2] ?? "";
  return {
    start: cursor - query.length - 1,
    end: cursor,
    query,
  };
}

export type DesktopSlashEntry = ComposerSlashCommand & {
  /** 应用内置快捷命令执行标识（存在则立即执行而非仅插入） */
  localAction?: string;
};

const SLASH_GROUP_LABELS: Record<ComposerSlashCommandGroup, string> = {
  "multi-agent": "多代理协作",
  command: "命令",
  skill: "技能 Skills",
  app: "应用快捷",
};

function MultiAgentNodeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="slash-multi-icon"
    >
      <circle cx="3.5" cy="8" r="2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12.5" cy="3.8" r="2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="12.5" cy="12.2" r="2" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M5.4 7.1L10.6 4.7M5.4 8.9L10.6 11.3"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DesktopSlashMenu({
  items,
  activeIndex,
  onHover,
  onSelect,
  renderAgentMark,
}: {
  items: DesktopSlashEntry[];
  activeIndex: number;
  onHover: (idx: number) => void;
  onSelect: (item: DesktopSlashEntry) => void;
  renderAgentMark: (agent: AgentId) => ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-slash-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (items.length === 0) return null;

  return (
    <div
      ref={listRef}
      className="slash-menu is-kettu"
      role="listbox"
      aria-label={t("斜杠命令与模型能力")}
    >
      {items.map((item, idx) => {
        const prevGroup = idx > 0 ? items[idx - 1].group : null;
        const showHeading = prevGroup !== item.group;
        const isMulti = item.group === "multi-agent";
        return (
          <Fragment key={`${item.source}:${item.name}`}>
            {showHeading && (
              <>
                {idx > 0 && <div className="slash-group-divider" />}
                <div className="slash-group-heading">
                  {t(SLASH_GROUP_LABELS[item.group])}
                </div>
              </>
            )}
            <button
              type="button"
              role="option"
              data-slash-idx={idx}
              aria-selected={idx === activeIndex}
              className={`slash-item is-kettu ${idx === activeIndex ? "is-active" : ""}`}
              onMouseEnter={() => onHover(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                onSelect(item);
              }}
            >
              <span className="slash-item-left">
                {isMulti && <MultiAgentNodeIcon />}
                <code className="slash-cmd">/{item.name}</code>
              </span>
              <span className="slash-desc" title={item.description}>
                {t(item.description)}
              </span>
              <span className="slash-item-trail">
                {item.badge && (
                  <span className="slash-badge">{t(item.badge)}</span>
                )}
                {item.source === "agent" && item.agentId ? (
                  <span className="slash-source-mark">
                    {renderAgentMark(item.agentId)}
                  </span>
                ) : item.source === "skill" ? (
                  <span className="slash-source-label">Skill</span>
                ) : (
                  <span className="slash-source-label">CodexHUD</span>
                )}
              </span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kettu 风格 `@` 多资源提及弹窗
// ---------------------------------------------------------------------------

export type DesktopMentionSection =
  | "attachment"
  | "member"
  | "file"
  | "git"
  | "skill"
  | "session";

export type DesktopMentionCandidate =
  | {
      section: "attachment";
      kind: "attachment";
      key: string;
      insertText: string;
      label: string;
      ordinal: number;
      isImage: boolean;
      previewDataUrl?: string;
      path: string;
    }
  | {
      section: "member";
      kind: "member";
      key: string;
      insertText: string;
      label: string;
      agent: AgentId;
      status: Session["status"];
    }
  | {
      section: "member";
      kind: "all";
      key: string;
      insertText: string;
      label: string;
      count: number;
    }
  | {
      section: "file";
      kind: "file";
      key: string;
      insertText: string;
      name: string;
      path: string;
    }
  | {
      section: "file";
      kind: "directory";
      key: string;
      insertText: string;
      name: string;
      path: string;
    }
  | {
      section: "git";
      kind: "git-changes";
      key: string;
      insertText: string;
      label: string;
      detail: string;
    }
  | {
      section: "git";
      kind: "git-commit";
      key: string;
      insertText: string;
      label: string;
      detail: string;
    }
  | {
      section: "skill";
      kind: "skill";
      key: string;
      insertText: string;
      name: string;
      description: string;
      scope: "global" | "project";
    }
  | {
      section: "session";
      kind: "session";
      key: string;
      insertText: string;
      id: string;
      title: string;
      agent: AgentId;
      status: Session["status"];
    };

const MENTION_SECTION_LABELS: Record<DesktopMentionSection, string> = {
  attachment: "待发送附件",
  member: "群聊成员",
  file: "工作区文件与目录",
  git: "Git 上下文",
  skill: "技能 Skills",
  session: "引用历史会话",
};

export function DesktopMentionMenu({
  items,
  activeIndex,
  browseDir,
  loadingFiles,
  onHover,
  onSelect,
  onEnterDir,
  onNavigateDir,
  renderAgentMark,
}: {
  items: DesktopMentionCandidate[];
  activeIndex: number;
  browseDir: string;
  loadingFiles: boolean;
  onHover: (idx: number) => void;
  onSelect: (item: DesktopMentionCandidate) => void;
  onEnterDir: (dirPath: string) => void;
  onNavigateDir: (dirPath: string) => void;
  renderAgentMark: (agent: AgentId) => ReactNode;
}) {
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-mention-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  if (items.length === 0 && !browseDir && !loadingFiles) return null;

  const crumbs = browseDir ? browseDir.split("/").filter(Boolean) : [];
  const activeItem = items[activeIndex];

  return (
    <div
      className="mention-menu is-kettu"
      role="listbox"
      aria-label={t("选择要 @ 引入的文件、技能或上下文")}
    >
      {browseDir && (
        <div className="mention-breadcrumb">
          <button
            type="button"
            className="mention-crumb-btn"
            onMouseDown={(e) => {
              e.preventDefault();
              onNavigateDir("");
            }}
          >
            {t("根目录")}
          </button>
          {crumbs.map((seg, i) => {
            const target = crumbs.slice(0, i + 1).join("/");
            const isLast = i === crumbs.length - 1;
            return (
              <Fragment key={target}>
                <span className="mention-crumb-sep">/</span>
                {isLast ? (
                  <span className="mention-crumb-cur">{seg}</span>
                ) : (
                  <button
                    type="button"
                    className="mention-crumb-btn"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onNavigateDir(target);
                    }}
                  >
                    {seg}
                  </button>
                )}
              </Fragment>
            );
          })}
        </div>
      )}

      <div ref={listRef} className="mention-menu-scroll">
        {items.length === 0 ? (
          <div className="mention-empty">
            {loadingFiles ? t("正在搜索工作区文件…") : t("未找到匹配项")}
          </div>
        ) : (
          items.map((item, idx) => {
            const prevSection = idx > 0 ? items[idx - 1].section : null;
            const showHeading = !browseDir && prevSection !== item.section;
            const isActive = idx === activeIndex;
            const parentDir =
              item.section === "file" && item.path.includes("/")
                ? item.path.slice(0, item.path.lastIndexOf("/"))
                : "";
            const extVisual =
              item.kind === "file" ? matchFileExtColor(item.path) : undefined;

            return (
              <Fragment key={item.key}>
                {showHeading && (
                  <>
                    {idx > 0 && <div className="slash-group-divider" />}
                    <div className="slash-group-heading">
                      {t(MENTION_SECTION_LABELS[item.section])}
                    </div>
                  </>
                )}
                <div
                  role="option"
                  data-mention-idx={idx}
                  aria-selected={isActive}
                  className={`mention-item is-kettu ${isActive ? "is-active" : ""}`}
                  onMouseEnter={() => onHover(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSelect(item);
                  }}
                >
                  {item.kind === "attachment" ? (
                    <>
                      {item.isImage && item.previewDataUrl ? (
                        <img
                          src={item.previewDataUrl}
                          alt={item.label}
                          className="mention-attach-thumb"
                        />
                      ) : item.isImage ? (
                        <ImageIcon size={14} />
                      ) : (
                        <FileIcon size={14} />
                      )}
                      <strong className="mention-name">@{item.label}</strong>
                      <small className="mention-sub">
                        {item.isImage
                          ? t("图片 {p0}", { p0: item.ordinal })
                          : t("文件 {p0}", { p0: item.ordinal })}
                      </small>
                    </>
                  ) : item.kind === "member" ? (
                    <>
                      {renderAgentMark(item.agent)}
                      <strong className="mention-name">{item.label}</strong>
                      <code className="mention-handle">@{item.agent}</code>
                      <i className={`status ${item.status}`} />
                    </>
                  ) : item.kind === "all" ? (
                    <>
                      <span className="mention-all-badge" aria-hidden="true">
                        @
                      </span>
                      <strong className="mention-name">{item.label}</strong>
                      <small className="mention-sub">
                        {item.count} {t("位入群成员")}
                      </small>
                    </>
                  ) : item.kind === "directory" ? (
                    <>
                      <FolderIcon size={14} className="mention-folder-ico" />
                      <strong className="mention-name">{item.name}/</strong>
                      {parentDir && (
                        <span className="mention-path-dim">{parentDir}</span>
                      )}
                      <button
                        type="button"
                        className="mention-enter-dir"
                        title={t("进入此目录浏览（→）")}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onEnterDir(item.path);
                        }}
                      >
                        <span>{t("进入")}</span>
                        <ChevronRightIcon size={11} />
                      </button>
                    </>
                  ) : item.kind === "file" ? (
                    <>
                      <span
                        className="git-ext-dot"
                        style={{
                          color: extVisual?.color ?? "var(--text-tertiary)",
                          borderColor: extVisual
                            ? `${extVisual.color}44`
                            : "var(--border-l1)",
                        }}
                      >
                        {(extVisual?.label || "F").slice(0, 2).toUpperCase()}
                      </span>
                      <strong className="mention-name">{item.name}</strong>
                      {parentDir && (
                        <span className="mention-path-dim">{parentDir}</span>
                      )}
                    </>
                  ) : item.kind === "git-changes" || item.kind === "git-commit" ? (
                    <>
                      <GitBranchIcon size={14} className="mention-git-ico" />
                      <strong className="mention-name">{item.label}</strong>
                      <span className="mention-path-dim">{item.detail}</span>
                    </>
                  ) : item.kind === "skill" ? (
                    <>
                      <ZapIcon size={14} className="mention-skill-ico" />
                      <strong className="mention-name">@{item.name}</strong>
                      <span className="mention-path-dim">{item.description}</span>
                      <span className="mention-pill">
                        {item.scope === "project" ? t("项目") : t("全局")}
                      </span>
                    </>
                  ) : (
                    <>
                      <MessageSquareIcon size={14} className="mention-sess-ico" />
                      <strong className="mention-name">{item.title}</strong>
                      <span className="slash-source-mark">
                        {renderAgentMark(item.agent)}
                      </span>
                    </>
                  )}
                </div>
              </Fragment>
            );
          })
        )}
      </div>

      <div className="mention-footer">
        <span className="mention-footer-path">
          {activeItem?.section === "file"
            ? activeItem.path
            : activeItem?.kind === "git-changes"
              ? t("发送时自动附带当前工作区 git status 与 diff 摘要")
              : activeItem?.kind === "git-commit"
                ? t("发送时自动附带该提交的元数据与文件改动摘要")
                : activeItem?.kind === "session"
                  ? t("发送时自动附带该历史会话的近期对话摘要")
                  : t("支持引入文件、目录、Skills、Git 与历史会话")}
        </span>
        <span className="mention-footer-keys">
          <kbd>↑↓</kbd>
          <kbd>↵</kbd>
          {activeItem?.kind === "directory" && <kbd>→</kbd>}
        </span>
      </div>
    </div>
  );
}
