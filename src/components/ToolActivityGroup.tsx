import { t, useLocale } from "../i18n";
import { useEffect, useState } from "react";
import {
  agentOf,
  type GroupMessage,
  type ToolActivity,
} from "@codexhud/contracts";
import {
  ChevronRightIcon,
  CopyIcon,
  EditIcon,
  ExternalWindowIcon,
  FileIcon,
  SearchIcon,
  TerminalIcon,
} from "../icons";
import {
  formatTimeByPreference,
  type TimeFormatPreset,
  type ToolCallVisibility,
} from "../preferences";
import { copyChatText } from "./chat-clipboard";

const tools = {
  command: { label: "命令", Icon: TerminalIcon },
  read: { label: "读取", Icon: FileIcon },
  search: { label: "搜索", Icon: SearchIcon },
  edit: { label: "文件变更", Icon: EditIcon },
  web: { label: "网页", Icon: ExternalWindowIcon },
  tool: { label: "工具", Icon: TerminalIcon },
};

const statusLabel: Record<ToolActivity["status"], string> = {
  running: "进行中",
  completed: "已完成",
  failed: "失败",
  stopped: "已停止",
  unknown: "未返回状态",
};

type SharedProps = {
  visibility: ToolCallVisibility;
  timestampFormat: TimeFormatPreset;
  loadText: (id: string) => Promise<{ text: string }>;
  notify: (message: string, tone: "success" | "error") => void;
};

export function ToolActivityGroup({
  messages,
  ...props
}: SharedProps & { messages: GroupMessage[] }) {
  useLocale();
  const [expanded, setExpanded] = useState(props.visibility === "expanded");
  useEffect(
    () => setExpanded(props.visibility === "expanded"),
    [props.visibility],
  );
  const grouped = messages.length > 1;
  const running = messages.filter(
    ({ tool }) => tool?.status === "running",
  ).length;
  const failed = messages.filter(
    ({ tool }) => tool?.status === "failed",
  ).length;
  const agent = messages[0]?.agent;
  return (
    <div className={`tool-activity-group${grouped ? " is-grouped" : ""}`}>
      {grouped && (
        <button
          type="button"
          className="tool-group-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <ChevronRightIcon
            size={12}
            className={`ws-chevron ${expanded ? "is-open" : ""}`}
          />
          <strong>
            {agent && `${agentOf(agent).name} · `}
            {messages.length} {t("项工具活动")}
          </strong>
          {running > 0 && (
            <span className="tool-status is-running">{running} {t("项进行中")}</span>
          )}
          {failed > 0 && (
            <span className="tool-status is-failed">{failed} {t("项失败")}</span>
          )}
        </button>
      )}
      <div className="tool-activity-rows" hidden={grouped && !expanded}>
        {messages.map((message) => (
          <ToolActivityRow key={message.id} message={message} {...props} />
        ))}
      </div>
    </div>
  );
}

function ToolActivityRow({
  message,
  visibility,
  timestampFormat,
  loadText,
  notify,
}: SharedProps & { message: GroupMessage }) {
  useLocale();
  const [expanded, setExpanded] = useState(visibility === "expanded");
  const [fullText, setFullText] = useState<string>();
  const [loading, setLoading] = useState(false);
  useEffect(() => setExpanded(visibility === "expanded"), [visibility]);
  const activity = message.tool;
  const detail = activity?.detail;
  const presentation = tools[activity?.kind ?? "tool"];
  const title =
    activity?.title ?? message.text.split("\n", 1)[0]?.trim() ?? t("工具活动");
  const output = fullText ?? message.text;
  const time = formatTimeByPreference(message.createdAt, timestampFormat);
  const readOutput = async () => (await loadText(message.id)).text;

  async function copy(value: string | (() => Promise<string>)) {
    try {
      await copyChatText(value);
      notify(t("已复制到剪贴板"), "success");
    } catch {
      notify(t("复制失败"), "error");
    }
  }

  async function expandOutput() {
    setLoading(true);
    try {
      setFullText(await readOutput());
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <article className="message tool" aria-label={t("工具活动")}>
      <div className="message-tool-bar">
        <button
          type="button"
          className="tool-toggle-head"
          title={title}
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          <ChevronRightIcon
            size={12}
            className={`ws-chevron ${expanded ? "is-open" : ""}`}
          />
          <presentation.Icon size={14} />
          <span className="tool-category">{t(presentation.label)}</span>
          <span
            className={`tool-preview${activity?.kind === "command" ? " is-command" : ""}`}
          >
            {title || t("工具活动")}
          </span>
        </button>
        {activity && (
          <span className={`tool-status is-${activity.status}`}>
            {t(statusLabel[activity.status])}
          </span>
        )}
        {output && (
          <button
            type="button"
            className="msg-act-btn"
            title={t("复制工具输出")}
            aria-label={t("复制工具输出")}
            onClick={() => void copy(message.truncated ? readOutput : output)}
          >
            <CopyIcon size={13} />
          </button>
        )}
      </div>
      {expanded && (
        <div className="tool-details">
          {detail && (
            <div className="tool-detail-input">
              <code>{detail}</code>
              <button
                type="button"
                className="msg-act-btn"
                title={t("复制工具参数")}
                aria-label={t("复制工具参数")}
                onClick={() => void copy(detail)}
              >
                <CopyIcon size={13} />
              </button>
            </div>
          )}
          {output ? (
            <pre className="message-tool-output">{output}</pre>
          ) : (
            <p className="tool-empty">
              {activity?.status === "running"
                ? t("等待工具输出…")
                : t("暂无文本输出")}
            </p>
          )}
          {activity?.outputLimited && (
            <p className="tool-empty">{t("输出过长，已截断末尾。")}</p>
          )}
          <div className="tool-details-footer">
            <time dateTime={new Date(message.createdAt).toISOString()}>
              {time}
            </time>
            {activity?.durationMs !== undefined && (
              <span>
                {activity.durationMs < 1000
                  ? `${activity.durationMs} ms`
                  : `${(activity.durationMs / 1000).toFixed(1)} s`}
              </span>
            )}
            {activity?.exitCode !== undefined && (
              <span>{t("退出码")} {activity.exitCode}</span>
            )}
            {message.truncated && (
              <button
                type="button"
                className="ghost"
                disabled={loading}
                onClick={() => {
                  if (fullText === undefined) void expandOutput();
                  else setFullText(undefined);
                }}
              >
                {fullText === undefined ? t("展开工具输出") : t("收起长输出")}
              </button>
            )}
          </div>
        </div>
      )}
    </article>
  );
}
