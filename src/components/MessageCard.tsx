import {
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { agentOf, type AgentId, type Message } from "@codexhud/contracts";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ChevronRightIcon,
  CopyIcon,
  EditIcon,
  SwapIcon,
  TerminalIcon,
} from "../icons";
import {
  formatTimeByPreference,
  type TimeFormatPreset,
  type ToolCallVisibility,
} from "../preferences";

const markdownPlugins = [remarkGfm];
const isWebLink = (href?: string) =>
  Boolean(href && /^https?:\/\//i.test(href));

export default function MessageCard({
  message,
  agent,
  timestampFormat,
  toolVisibility,
  mark,
  loadText,
  onResend,
  resendDisabled,
  notify,
}: {
  message: Message;
  agent?: AgentId;
  timestampFormat: TimeFormatPreset;
  toolVisibility: ToolCallVisibility;
  mark?: ReactNode;
  loadText: (id: string) => Promise<{ text: string }>;
  onResend?: (text: string) => Promise<boolean>;
  resendDisabled: boolean;
  notify: (message: string, tone: "success" | "error") => void;
}) {
  const [toolExpanded, setToolExpanded] = useState(
    toolVisibility === "expanded",
  );
  const [fullText, setFullText] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const isEditing = editing !== undefined;
  const timeText = formatTimeByPreference(message.createdAt, timestampFormat);
  const dateTime = new Date(message.createdAt).toISOString();
  const text = fullText ?? message.text;

  useEffect(
    () => setToolExpanded(toolVisibility === "expanded"),
    [toolVisibility],
  );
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

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      notify("已复制到剪贴板", "success");
    } catch {
      notify("复制失败", "error");
    }
  }

  async function copyMessage() {
    if (
      !message.truncated ||
      typeof ClipboardItem === "undefined" ||
      !navigator.clipboard?.write
    ) {
      await withMessage(copy);
      return;
    }
    setLoading(true);
    try {
      const content = loadText(message.id).then(
        ({ text }) => new Blob([text], { type: "text/plain" }),
      );
      await navigator.clipboard.write([
        new ClipboardItem({ "text/plain": content }),
      ]);
      notify("已复制到剪贴板", "success");
    } catch {
      notify("复制失败", "error");
    } finally {
      setLoading(false);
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

  async function openLink(href: string) {
    try {
      await invoke("open_chat_link", { url: href });
    } catch {
      notify("无法打开链接", "error");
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
    return (
      <div className="message system">
        <span className="handoff-line" aria-hidden="true" />
        <div className="handoff-pill-inline">
          <SwapIcon size={12} />
          <p>{text}</p>
          <time dateTime={dateTime}>{timeText}</time>
        </div>
        <span className="handoff-line" aria-hidden="true" />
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
      {fullText === undefined ? "展开完整消息" : "收起长消息"}
    </button>
  );

  if (message.role === "tool") {
    const firstLine = text.split("\n", 1)[0];
    return (
      <article className="message tool" aria-label="工具输出">
        <div className="message-tool-bar">
          <button
            type="button"
            className="tool-toggle-head"
            aria-expanded={toolExpanded}
            onClick={() => setToolExpanded((value) => !value)}
          >
            <ChevronRightIcon
              size={12}
              className={`ws-chevron ${toolExpanded ? "is-open" : ""}`}
            />
            <TerminalIcon size={13} />
            <strong>工具输出</strong>
            {!toolExpanded && (
              <span className="tool-preview">{firstLine || "空输出"}</span>
            )}
          </button>
          <time dateTime={dateTime}>{timeText}</time>
          {copyButton("复制工具输出")}
        </div>
        {toolExpanded && (
          <>
            <pre className="message-tool-output">{text}</pre>
            {more}
          </>
        )}
      </article>
    );
  }

  const role = message.role;
  const name =
    role === "user"
      ? "你"
      : role === "assistant"
        ? agent
          ? agentOf(agent).name
          : "Agent"
        : "运行错误";
  return (
    <article className={`message ${role}`} aria-label={name}>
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
            aria-label="编辑消息"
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
              取消
            </button>
            <button
              type="submit"
              className="primary"
              disabled={sending || resendDisabled || !editing?.trim()}
            >
              重新发送
            </button>
          </div>
        </form>
      ) : role === "assistant" ? (
        <div className="message-body message-markdown">
          <Markdown
            skipHtml
            remarkPlugins={markdownPlugins}
            components={{
              a: ({ href, children }) =>
                isWebLink(href) && href ? (
                  <button
                    type="button"
                    role="link"
                    className="message-link"
                    title={href}
                    onClick={() => void openLink(href)}
                  >
                    {children}
                  </button>
                ) : (
                  <span title={href}>{children}</span>
                ),
              img: ({ alt, src }) =>
                typeof src === "string" && isWebLink(src) ? (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void openLink(src)}
                  >
                    {alt || "打开图片"}
                  </button>
                ) : (
                  <span>{alt}</span>
                ),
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
                return (
                  <div className="msg-code-block">
                    <div className="msg-code-head">
                      <span>
                        {props?.className?.match(
                          /(?:^|\s)language-([^\s]+)/,
                        )?.[1] ?? "代码"}
                      </span>
                      {source !== undefined && (
                        <button
                          type="button"
                          className="msg-code-copy"
                          onClick={() => void copy(source)}
                        >
                          <CopyIcon size={12} />
                          复制代码
                        </button>
                      )}
                    </div>
                    <pre>{children}</pre>
                  </div>
                );
              },
            }}
          >
            {text}
          </Markdown>
          {more}
        </div>
      ) : (
        <div className="message-body">
          <p>{text}</p>
          {more}
        </div>
      )}
      <footer className="msg-actions">
        <time dateTime={dateTime}>{timeText}</time>
        {onResend && !isEditing && (
          <button
            type="button"
            className="msg-act-btn"
            title="编辑后重新发送"
            aria-label="编辑消息"
            disabled={loading}
            onClick={() => void withMessage(setEditing)}
          >
            <EditIcon size={13} />
          </button>
        )}
        {copyButton("复制消息内容")}
      </footer>
    </article>
  );
}
