import { t, useLocale } from "../i18n";
import {
  Children,
  isValidElement,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  agentOf,
  matchFileExtColor,
  parsePromptAttachments,
  type AgentId,
  type ChatAttachment,
  type Message,
} from "@codexhud/contracts";
import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  CopyIcon,
  EditIcon,
  FileIcon,
  ImageIcon,
  QuoteIcon,
  RotateCcwIcon,
  SwapIcon,
} from "../icons";
import { formatTimeByPreference, type TimeFormatPreset } from "../preferences";
import { copyChatText } from "./chat-clipboard";
import {
  HighlightedCode,
  displayLanguageLabel,
  getGitHubAlertMeta,
  hasCjkText,
  matchGitHubAlertMarker,
} from "./markdown-highlight";

const markdownPlugins = [remarkGfm];
const isWebLink = (href?: string) =>
  Boolean(href && /^https?:\/\//i.test(href));

// 模块级图片附件缩略图缓存（path -> previewDataUrl）
const attachmentThumbCache = new Map<string, string>();
const attachmentThumbPending = new Set<string>();

function MessageAttachmentStrip({
  attachments,
  onPreviewAttachment,
}: {
  attachments: readonly ChatAttachment[];
  onPreviewAttachment?: (att: ChatAttachment) => void;
}) {
  const [thumbTick, setThumbTick] = useState(0);

  useEffect(() => {
    const missing = attachments
      .filter(
        (a) =>
          a.isImage &&
          a.path &&
          !attachmentThumbCache.has(a.path) &&
          !attachmentThumbPending.has(a.path),
      )
      .map((a) => a.path);
    if (missing.length === 0) return;
    let alive = true;
    for (const p of missing) attachmentThumbPending.add(p);
    void invoke<Array<{ path: string; previewDataUrl?: string }>>(
      "inspect_attachment_paths",
      { paths: missing },
    )
      .then((items) => {
        let updated = false;
        for (const item of items) {
          if (item.previewDataUrl) {
            attachmentThumbCache.set(item.path, item.previewDataUrl);
            updated = true;
          }
        }
        // 也按原始路径建立映射（防止 canonicalize 路径差异）
        for (let i = 0; i < missing.length && i < items.length; i++) {
          if (items[i]?.previewDataUrl) {
            attachmentThumbCache.set(missing[i], items[i].previewDataUrl!);
            updated = true;
          }
        }
        if (alive && updated) setThumbTick((n) => n + 1);
      })
      .catch(() => {})
      .finally(() => {
        for (const p of missing) attachmentThumbPending.delete(p);
      });
    return () => {
      alive = false;
    };
  }, [attachments]);

  void thumbTick;

  return (
    <div className="msg-attachments">
      {attachments.map((att) => {
        const thumbUrl = att.isImage ? attachmentThumbCache.get(att.path) : undefined;
        if (att.isImage) {
          return (
            <button
              key={`${att.path}:${att.name}`}
              type="button"
              className="msg-attachment-thumb-tile"
              title={t("点击在右侧预览图片")}
              aria-label={t("预览图片")}
              onClick={() => onPreviewAttachment?.(att)}
            >
              {thumbUrl ? (
                <img src={thumbUrl} alt="" />
              ) : (
                <span className="msg-attachment-thumb-fallback">
                  <ImageIcon size={18} />
                </span>
              )}
            </button>
          );
        }
        const extColor = matchFileExtColor(att.name || att.path)?.color;
        return (
          <button
            key={`${att.path}:${att.name}`}
            type="button"
            className="msg-attachment-chip is-clickable"
            title={att.path}
            onClick={() => onPreviewAttachment?.(att)}
          >
            <FileIcon size={12} />
            <span style={extColor ? { color: extColor } : undefined}>{att.name}</span>
          </button>
        );
      })}
    </div>
  );
}

type Notify = (message: string, tone: "success" | "error") => void;

async function copyText(value: string | (() => Promise<string>), notify: Notify) {
  try {
    await copyChatText(value);
    notify(t("已复制到剪贴板"), "success");
  } catch {
    notify(t("复制失败"), "error");
  }
}

function renderTextWithAttachmentRefs(
  body: string,
  attachments: readonly ChatAttachment[],
  onPreviewAttachment?: (att: ChatAttachment) => void,
): ReactNode {
  if (attachments.length === 0) return body;
  const byName = new Map<string, ChatAttachment>();
  const names: string[] = [];
  for (const att of attachments) {
    const key = att.name.toLowerCase();
    if (!byName.has(key)) {
      byName.set(key, att);
      names.push(att.name);
    }
  }
  names.sort((a, b) => b.length - a.length);
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"));
  const pattern = new RegExp(`([@＠](?:${escaped.join("|")}))`, "giu");
  const parts = body.split(pattern);
  if (parts.length <= 1) return body;
  return parts.map((part, idx) => {
    if (idx % 2 === 1) {
      const name = part.slice(1);
      const att = byName.get(name.toLowerCase());
      if (att) {
        return (
          <span
            key={`${idx}:${part}`}
            className={`msg-inline-ref ${att.isImage ? "is-image" : ""} ${
              onPreviewAttachment ? "is-clickable" : ""
            }`}
            title={att.path}
            onClick={
              onPreviewAttachment ? () => onPreviewAttachment(att) : undefined
            }
          >
            {att.isImage ? <ImageIcon size={11} /> : <FileIcon size={11} />}
            <span>@{att.name}</span>
          </span>
        );
      }
    }
    return part;
  });
}

export default function MessageCard({
  message,
  agent,
  workspacePath,
  timestampFormat,
  mark,
  loadText,
  onResend,
  onQuote,
  onReplay,
  onPreviewAttachment,
  resendDisabled,
  notify,
}: {
  message: Message;
  agent?: AgentId;
  workspacePath?: string;
  timestampFormat: TimeFormatPreset;
  mark?: ReactNode;
  loadText: (id: string) => Promise<{ text: string }>;
  onResend?: (text: string) => Promise<boolean>;
  onQuote?: (text: string) => void;
  onReplay?: () => Promise<boolean>;
  onPreviewAttachment?: (att: ChatAttachment) => void;
  resendDisabled: boolean;
  notify: Notify;
}) {
  useLocale();
  const [fullText, setFullText] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [summaryCopied, setSummaryCopied] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const isEditing = editing !== undefined;
  const timeText = formatTimeByPreference(message.createdAt, timestampFormat);
  const dateTime = new Date(message.createdAt).toISOString();
  const text = fullText ?? message.text;

  useEffect(() => {
    if (isEditing) editor.current?.focus();
  }, [isEditing]);

  async function withMessage(action: (text: string) => void | Promise<void>) {
    setLoading(true);
    try {
      await action(
        message.truncated ? (await loadText(message.id)).text : message.text,
      );
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setLoading(false);
    }
  }

  async function copyMessage() {
    setLoading(true);
    try {
      await copyText(
        message.truncated
          ? async () => (await loadText(message.id)).text
          : message.text,
        notify,
      );
    } finally {
      setLoading(false);
    }
  }

  async function replay() {
    if (sending || resendDisabled || !onReplay) return;
    setSending(true);
    try {
      await onReplay();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setSending(false);
    }
  }

  async function resend(event: FormEvent) {
    event.preventDefault();
    if (!editing?.trim() || !onResend || sending || resendDisabled) return;
    setSending(true);
    try {
      if (await onResend(editing.trim())) setEditing(undefined);
    } finally {
      setSending(false);
    }
  }

  function copyButton(label: string) {
    return (
      <button
        type="button"
        className="msg-act-btn"
        title={label}
        aria-label={label}
        disabled={loading}
        onClick={() => void copyMessage()}
      >
        <CopyIcon size={13} />
      </button>
    );
  }

  if (message.role === "system") {
    const summary = message.compactSummary;
    return (
      <div className={`message system${summary ? " has-compact-summary" : ""}`}>
        <div className="system-divider-line-row">
          <span className="handoff-line" aria-hidden="true" />
          <div
            className={`handoff-pill-inline${summary ? " is-clickable" : ""}`}
            onClick={summary ? () => setSummaryOpen((v) => !v) : undefined}
            role={summary ? "button" : undefined}
            tabIndex={summary ? 0 : undefined}
            onKeyDown={
              summary
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSummaryOpen((v) => !v);
                    }
                  }
                : undefined
            }
          >
            <div className="handoff-pill-body">
              <SwapIcon size={12} />
              <p>{text}</p>
            </div>
            <div className="handoff-pill-footer">
              {summary && (
                <span className="compact-summary-toggle">
                  {summaryOpen ? t("收起摘要") : t("查看摘要")} ›
                </span>
              )}
              <time dateTime={dateTime}>{timeText}</time>
            </div>
          </div>
          <span className="handoff-line" aria-hidden="true" />
        </div>
        {summary && summaryOpen && (
          <div className="compact-summary-card">
            <div className="compact-summary-head">
              <span>{t("上下文压缩摘要")}</span>
              <button
                type="button"
                className="compact-summary-copy"
                onClick={async () => {
                  try {
                    await copyChatText(summary);
                    setSummaryCopied(true);
                    notify(t("已复制压缩摘要"), "success");
                    window.setTimeout(() => setSummaryCopied(false), 1800);
                  } catch {
                    notify(t("复制失败"), "error");
                  }
                }}
              >
                <CopyIcon size={12} />
                <span>{summaryCopied ? t("已复制") : t("复制摘要")}</span>
              </button>
            </div>
            <pre className="compact-summary-body">{summary}</pre>
          </div>
        )}
      </div>
    );
  }

  const more = message.truncated && (
    <button
      type="button"
      className="ghost message-read-more"
      disabled={loading}
      onClick={() => {
        if (fullText === undefined) void withMessage(setFullText);
        else setFullText(undefined);
      }}
    >
      {fullText === undefined ? t("展开完整消息") : t("收起长消息")}
    </button>
  );

  const role = message.role;
  const name =
    role === "user"
      ? t("你")
      : role === "assistant"
        ? agent
          ? agentOf(agent).name
          : "Agent"
        : t("运行错误");
  return (
    <article
      className={`message ${role}`}
      aria-label={name}
      data-turn-anchor={role === "user" ? message.id : undefined}
    >
      {role !== "user" && (
        <header>
          {mark}
          <strong>{name}</strong>
        </header>
      )}
      {isEditing ? (
        <form className="message-editor" onSubmit={resend}>
          <textarea
            ref={editor}
            value={editing}
            aria-label={t("编辑消息")}
            rows={4}
            disabled={sending}
            onChange={(event) => setEditing(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              if (event.key === "Escape" && !sending) {
                event.preventDefault();
                setEditing(undefined);
              } else if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey)
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
          />
          <div className="message-editor-actions">
            <button
              type="button"
              className="ghost"
              disabled={sending}
              onClick={() => setEditing(undefined)}
            >
              {t("取消")}
            </button>
            <button
              type="submit"
              className="primary"
              disabled={sending || resendDisabled || !editing?.trim()}
            >
              {t("重新发送")}
            </button>
          </div>
        </form>
      ) : role === "assistant" ? (
        <div className="message-body message-markdown">
          <AssistantMarkdown
            text={text}
            workspacePath={workspacePath}
            onPreviewAttachment={onPreviewAttachment}
            notify={notify}
          />
          {more}
        </div>
      ) : (
        <div className="message-body">
          {(() => {
            const parsed = parsePromptAttachments(text);
            if (parsed.attachments.length === 0) {
              return <p>{text}</p>;
            }
            return (
              <>
                <MessageAttachmentStrip
                  attachments={parsed.attachments}
                  onPreviewAttachment={onPreviewAttachment}
                />
                {parsed.body.trim() && (
                  <p>
                    {renderTextWithAttachmentRefs(
                      parsed.body,
                      parsed.attachments,
                      onPreviewAttachment,
                    )}
                  </p>
                )}
              </>
            );
          })()}
          {more}
        </div>
      )}
      <footer className="msg-actions">
        <time dateTime={dateTime}>{timeText}</time>
        {onResend && !isEditing && (
          <button
            type="button"
            className="msg-act-btn"
            title={t("编辑后重新发送")}
            aria-label={t("编辑消息")}
            disabled={loading}
            onClick={() => void withMessage(setEditing)}
          >
            <EditIcon size={13} />
          </button>
        )}
        {copyButton(t("复制消息内容"))}
        {onQuote && !isEditing && (
          <button
            type="button"
            className="msg-act-btn"
            title={t("引用到输入框")}
            aria-label={t("引用消息")}
            disabled={loading}
            onClick={() => onQuote(message.text)}
          >
            <QuoteIcon size={13} />
          </button>
        )}
        {onReplay && !isEditing && (
          <button
            type="button"
            className="msg-act-btn"
            title={role === "user" ? t("重新发送消息") : t("重发本轮提问")}
            aria-label={role === "user" ? t("重新发送消息") : t("重发本轮提问")}
            disabled={sending || resendDisabled}
            onClick={() => void replay()}
          >
            <RotateCcwIcon size={13} />
          </button>
        )}
      </footer>
    </article>
  );
}


const CodeBlockCard = memo(function CodeBlockCard({
  source,
  rawLanguage,
  className,
  fallbackChildren,
  notify,
}: {
  source?: string;
  rawLanguage?: string;
  className?: string;
  fallbackChildren: ReactNode;
  notify: Notify;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);
  const langLabel = displayLanguageLabel(rawLanguage) ?? t("代码");
  const lineCount = useMemo(
    () => (source ? source.split("\n").length : 0),
    [source],
  );

  useEffect(
    () => () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    if (source === undefined) return;
    void copyText(source, notify);
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="msg-code-block" data-lang={rawLanguage?.toLowerCase() ?? ""}>
      <div className="msg-code-head">
        <span className="msg-code-lang">
          {langLabel}
          {lineCount > 1 && <em className="msg-code-lines">{lineCount} 行</em>}
        </span>
        {source !== undefined && (
          <button
            type="button"
            className={`msg-code-copy${copied ? " is-copied" : ""}`}
            onClick={handleCopy}
          >
            <CopyIcon size={12} />
            {copied ? t("已复制") : t("复制代码")}
          </button>
        )}
      </div>
      <pre>
        {source !== undefined ? (
          <HighlightedCode
            code={source}
            language={rawLanguage}
            className={className}
          />
        ) : (
          fallbackChildren
        )}
      </pre>
    </div>
  );
});

function extractPlainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) {
    return extractPlainText(node.props.children);
  }
  return "";
}

const LOCAL_IMAGE_EXT_RE =
  /\.(png|jpe?g|gif|webp|bmp|heic|heif|svg|ico|avif)$/i;
const LOCAL_FILE_EXT_RE =
  /\.(md|markdown|txt|json|yaml|yml|toml|xml|csv|ts|tsx|js|jsx|mjs|cjs|py|rs|go|java|kt|swift|c|cpp|h|hpp|css|scss|less|html|htm|sh|bash|zsh|sql|env|ini|conf|log|gradle|rb|php|pdf|png|jpe?g|gif|webp|bmp|heic|heif|svg|ico|avif|mp4|mov|webm|mp3|wav|m4a)$/i;

function markdownUrlTransform(url: string): string {
  const trimmed = url.trim();
  if (/^file:\/\//i.test(trimmed)) return trimmed;
  return defaultUrlTransform(url);
}

function decodePercentPathSafely(input: string): string {
  if (!input.includes("%")) return input;
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function resolveLocalFileRef(
  raw: string | undefined,
  workspacePath?: string,
): ChatAttachment | null {
  if (!raw) return null;
  let s = raw.trim().replace(/^<|>$/g, "").trim();
  if (!s || /\r|\n/.test(s)) return null;
  if (/^(https?|mailto|tel|conversation|sidecar):/i.test(s)) return null;

  s = s.replace(/#L\d+(?:-L?\d+)?$/i, "").replace(/:\d+(?::\d+)?$/, "");

  const isFileUri = /^file:\/\//i.test(s);
  if (isFileUri) {
    s = s.replace(/^file:\/\/(?:localhost)?/i, "");
    if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
    s = decodePercentPathSafely(s);
  } else {
    s = decodePercentPathSafely(s);
  }

  const isAbs =
    s.startsWith("/") ||
    s.startsWith("~/") ||
    /^[A-Za-z]:[\\/]/.test(s);

  let resolvedPath = "";
  if (isAbs) {
    if (!isFileUri && !LOCAL_FILE_EXT_RE.test(s) && !matchFileExtColor(s)) {
      return null;
    }
    resolvedPath = s;
  } else if (workspacePath) {
    if (!LOCAL_FILE_EXT_RE.test(s) && !matchFileExtColor(s)) return null;
    if (/^\s|\s{2,}/.test(s)) return null;
    const base = workspacePath.replace(/\/+$/, "");
    const rel = s.replace(/^\.\//, "").replace(/^\/+/, "");
    resolvedPath = `${base}/${rel}`;
  } else {
    return null;
  }

  const parts = resolvedPath.split(/[\\/]/).filter(Boolean);
  const name = parts[parts.length - 1] || resolvedPath;
  return {
    name,
    path: resolvedPath,
    isImage: LOCAL_IMAGE_EXT_RE.test(resolvedPath),
  };
}

const AssistantMarkdown = memo(function AssistantMarkdown({
  text,
  workspacePath,
  onPreviewAttachment,
  notify,
}: {
  text: string;
  workspacePath?: string;
  onPreviewAttachment?: (att: ChatAttachment) => void;
  notify: Notify;
}) {
  const onPreviewAttachmentRef = useRef(onPreviewAttachment);
  onPreviewAttachmentRef.current = onPreviewAttachment;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const hasPreviewAttachment = Boolean(onPreviewAttachment);

  const components = useMemo<Components>(() => {
    async function openLink(href: string) {
      try {
        await invoke("open_chat_link", { url: href });
      } catch {
        notifyRef.current(t("无法打开链接"), "error");
      }
    }

    return {
      a: ({ href, children }) => {
        const label = Children.toArray(children)
          .map((c) => (typeof c === "string" ? c : ""))
          .join("");
        const extMeta = matchFileExtColor(label || href || "");
        const style = extMeta ? { color: extMeta.color } : undefined;
        if (isWebLink(href) && href) {
          return (
            <button
              type="button"
              role="link"
              className="message-link"
              style={style}
              title={href}
              onClick={() => void openLink(href)}
            >
              {children}
            </button>
          );
        }
        const localFile = resolveLocalFileRef(href || label, workspacePath);
        if (localFile && hasPreviewAttachment) {
          return (
            <button
              type="button"
              className="message-file-link"
              style={style}
              data-filepath={localFile.path}
              title={localFile.path}
              onClick={() => onPreviewAttachmentRef.current?.(localFile)}
            >
              <span className="message-file-link-icon" aria-hidden="true">
                {localFile.isImage ? "🖼" : "📄"}
              </span>
              <span>{children}</span>
            </button>
          );
        }
        let displayHref = href;
        if (href && /^file:\/\//i.test(href) && href.includes("%")) {
          try {
            displayHref = decodeURIComponent(href);
          } catch {
            displayHref = href;
          }
        }
        return (
          <span
            className={extMeta ? "file-ext-inline" : undefined}
            style={style}
            title={displayHref}
          >
            {children}
          </span>
        );
      },
      em: ({ children, ...rest }) => {
        const raw = extractPlainText(children);
        return (
          <em
            {...rest}
            data-cjk-emphasis={hasCjkText(raw) ? "" : undefined}
          >
            {children}
          </em>
        );
      },
      blockquote: ({ children, ...rest }) => {
        const list = Children.toArray(children).filter(
          (c) => !(typeof c === "string" && !c.trim()),
        );
        const first = list[0];
        if (isValidElement<{ children?: ReactNode }>(first)) {
          const firstChildren = Children.toArray(first.props.children);
          if (typeof firstChildren[0] === "string") {
            const matched = matchGitHubAlertMarker(firstChildren[0]);
            if (matched) {
              const meta = getGitHubAlertMeta(matched.type);
              const nextFirstContent = [
                matched.rest,
                ...firstChildren.slice(1),
              ].filter((x) => x !== "");
              return (
                <div className="msg-alert" data-alert={matched.type}>
                  <div className="msg-alert-title">
                    <span className="msg-alert-icon" aria-hidden="true">
                      {meta.icon}
                    </span>
                    <span>{meta.label}</span>
                  </div>
                  {nextFirstContent.length > 0 && <p>{nextFirstContent}</p>}
                  {list.slice(1)}
                </div>
              );
            }
          }
        }
        return <blockquote {...rest}>{children}</blockquote>;
      },
      code: ({ className, children, ...rest }) => {
        // 仅对内联 code 做文件后缀着色（代码块带有 language-* className）
        const isBlock = Boolean(className && /language-/.test(className));
        if (!isBlock) {
          const raw = Children.toArray(children)
            .map((c) => (typeof c === "string" ? c : ""))
            .join("");
          const extMeta = matchFileExtColor(raw);
          const localFile =
            extMeta && hasPreviewAttachment
              ? resolveLocalFileRef(raw, workspacePath)
              : null;
          if (localFile && hasPreviewAttachment) {
            return (
              <button
                type="button"
                className="inline-file-code is-clickable"
                style={{
                  color: extMeta!.color,
                  backgroundColor: extMeta!.bg,
                }}
                data-filepath={localFile.path}
                title={localFile.path}
                onClick={() => onPreviewAttachmentRef.current?.(localFile)}
              >
                {children}
              </button>
            );
          }
          if (extMeta) {
            return (
              <code
                {...rest}
                className="inline-file-code"
                style={{
                  color: extMeta.color,
                  backgroundColor: extMeta.bg,
                }}
              >
                {children}
              </code>
            );
          }
        }
        return (
          <code {...rest} className={className}>
            {children}
          </code>
        );
      },
      img: ({ alt, src }) => {
        if (typeof src === "string" && isWebLink(src)) {
          return (
            <button
              type="button"
              className="ghost"
              onClick={() => void openLink(src)}
            >
              {alt || t("打开图片")}
            </button>
          );
        }
        const localImg =
          typeof src === "string"
            ? resolveLocalFileRef(src, workspacePath)
            : null;
        if (localImg && hasPreviewAttachment) {
          return (
            <button
              type="button"
              className="message-file-link"
              data-filepath={localImg.path}
              title={localImg.path}
              onClick={() =>
                onPreviewAttachmentRef.current?.({ ...localImg, isImage: true })
              }
            >
              <span className="message-file-link-icon" aria-hidden="true">
                🖼
              </span>
              <span>{alt || localImg.name}</span>
            </button>
          );
        }
        return <span>{alt}</span>;
      },
      table: ({ children }) => (
        <div className="message-table">
          <table>{children}</table>
        </div>
      ),
      pre: ({ children }) => {
        const code = Children.toArray(children)[0];
        const props = isValidElement<{
          className?: string;
          children?: ReactNode;
        }>(code)
          ? code.props
          : undefined;
        const source =
          typeof props?.children === "string"
            ? props.children.replace(/\n$/, "")
            : undefined;
        const rawLanguage = props?.className?.match(
          /(?:^|\s)language-([^\s]+)/,
        )?.[1];
        return (
          <CodeBlockCard
            source={source}
            rawLanguage={rawLanguage}
            className={props?.className}
            fallbackChildren={children}
            notify={notifyRef.current}
          />
        );
      },
    };
  }, [workspacePath, hasPreviewAttachment]);

  return (
    <Markdown
      skipHtml
      urlTransform={markdownUrlTransform}
      remarkPlugins={markdownPlugins}
      components={components}
    >
      {text}
    </Markdown>
  );
});
