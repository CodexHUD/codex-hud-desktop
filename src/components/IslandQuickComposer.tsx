import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import {
  agentOf,
  formatPromptWithAttachments,
  type AgentId,
  type ChatAttachment,
  type Command,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";

export interface ComposerTaskPayload {
  id: string;
  sessionId: string;
  agent: AgentId;
  title: string;
  model?: string;
  statusLabel?: string;
  isNativeExternal?: boolean;
  nativeCwd?: string;
  nativeSessionId?: string;
}

type ComposerAttachment = ChatAttachment & { previewDataUrl?: string };

function formatErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object" && "message" in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  }
  return fallback;
}

function PaperclipIcon({ size = 13 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M11.6 4.7L6.3 10C5.65 10.65 5.65 11.7 6.3 12.35C6.95 13 8 13 8.65 12.35L13.3 7.7C14.5 6.5 14.5 4.55 13.3 3.35C12.1 2.15 10.15 2.15 8.95 3.35L4.1 8.2C2.35 9.95 2.35 12.8 4.1 14.55"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * 独立于灵动岛之外的液态玻璃（Liquid Glass）快速回复消息小弹窗窗口。
 * 支持输入多行文字、上传/粘贴图片与文件，发送成功后自动关闭。
 */
export function IslandQuickComposer() {
  useLocale();
  const [task, setTask] = useState<ComposerTaskPayload | null>(null);
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    document.documentElement.classList.add("is-island", "is-island-composer");
    document.body.classList.add("is-island", "is-island-composer");
    return () => {
      document.documentElement.classList.remove("is-island", "is-island-composer");
      document.body.classList.remove("is-island", "is-island-composer");
    };
  }, []);

  useEffect(() => {
    let active = true;
    void invoke<ComposerTaskPayload | null>("get_island_composer_task")
      .then((initial) => {
        if (active && initial) {
          setTask(initial);
          window.setTimeout(() => textareaRef.current?.focus(), 40);
        }
      })
      .catch(() => {});

    const unlisten = listen<ComposerTaskPayload>("island-composer-task", (event) => {
      if (!active) return;
      setTask(event.payload);
      setText("");
      setAttachments([]);
      setError(null);
      setSending(false);
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    });

    return () => {
      active = false;
      void unlisten.then((off) => off());
    };
  }, []);

  const closeWindow = () => {
    setError(null);
    setSending(false);
    void emit("island-composer-closed").catch(() => {});
    void invoke("close_island_composer").catch(() => {});
  };

  const appendAttachments = (items: ComposerAttachment[]) => {
    if (!items.length) return;
    setAttachments((prev) => {
      const seen = new Set(prev.map((x) => x.path));
      const merged = [...prev];
      for (const item of items) {
        if (!seen.has(item.path) && merged.length < 8) {
          seen.add(item.path);
          merged.push(item);
        }
      }
      return merged;
    });
  };

  const saveBrowserFiles = async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, 8);
    if (!list.length) return;
    const saved: ComposerAttachment[] = [];
    for (const file of list) {
      try {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        const payload = await invoke<ComposerAttachment>("save_pasted_attachment", {
          name:
            file.name ||
            (file.type.startsWith("image/") ? "pasted-image.png" : "file"),
          dataBase64: btoa(binary),
          mimeType: file.type || null,
        });
        saved.push(payload);
      } catch (err) {
        setError(formatErrorMessage(err, t("保存粘贴附件失败")));
      }
    }
    appendAttachments(saved);
  };

  const handlePickFiles = async () => {
    setError(null);
    try {
      const picked = await open({
        multiple: true,
        directory: false,
        title: t("选择要上传的图片或文件"),
      });
      if (!picked) return;
      const paths = Array.isArray(picked) ? picked : [picked];
      const items = await invoke<ComposerAttachment[]>("inspect_attachment_paths", {
        paths,
      });
      if (!items.length) {
        setError(t("未检测到可上传的本地文件（不支持直接上传文件夹）"));
        return;
      }
      appendAttachments(items);
    } catch (err) {
      const msg = formatErrorMessage(err, "");
      // 若运行旧版未重编 Tauri 二进制缺少 dialog ACL，自动平滑回退到浏览器原生文件选择器
      if (/not allowed by ACL|plugin:dialog/i.test(msg)) {
        fileInputRef.current?.click();
      } else {
        setError(msg || t("打开文件选择器失败"));
      }
    } finally {
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    }
  };

  const handleSend = async () => {
    if (!task || sending) return;
    const raw = text.trim();
    if (!raw && attachments.length === 0) return;
    const finalPrompt =
      attachments.length > 0 ? formatPromptWithAttachments(raw, attachments) : raw;

    setSending(true);
    setError(null);
    try {
      const command: Command = task.isNativeExternal
        ? {
            method: "replyNative",
            agent: task.agent,
            nativeId: task.nativeSessionId || task.id,
            ...(task.nativeCwd ? { cwd: task.nativeCwd } : {}),
            ...(task.model ? { model: task.model } : {}),
            title: task.title,
            text: finalPrompt,
          }
        : {
            method: "send",
            session: task.sessionId,
            text: finalPrompt,
          };
      await invoke("local", { command });
      setText("");
      setAttachments([]);
      closeWindow();
    } catch (err) {
      setError(formatErrorMessage(err, t("发送回复失败")));
      setSending(false);
    }
  };

  const agentName = task ? agentOf(task.agent).name : "CodexHUD";

  return (
    <div className="liquid-composer-root">
      <div className="liquid-composer-card" role="dialog" aria-label={t("在灵动岛回复消息")}>
        <header className="liquid-composer-head" data-tauri-drag-region>
          <span className="liquid-composer-badge" data-tauri-drag-region>
            {agentName}
          </span>
          <span
            className="liquid-composer-title"
            title={task?.title ?? ""}
            data-tauri-drag-region
          >
            {task?.title || t("快速回复消息")}
          </span>
          <button
            type="button"
            className="liquid-composer-close"
            disabled={sending}
            title={t("关闭")}
            aria-label={t("关闭")}
            onClick={closeWindow}
          >
            ×
          </button>
        </header>

        <div className="liquid-composer-body">
          <textarea
            ref={textareaRef}
            className="liquid-composer-textarea"
            rows={3}
            value={text}
            disabled={sending}
            placeholder={t("输入回复内容，支持粘贴图片，Enter 发送…")}
            aria-label={t("在灵动岛回复消息")}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            onPaste={(e) => {
              const files = e.clipboardData?.files;
              if (files && files.length > 0) {
                e.preventDefault();
                void saveBrowserFiles(files);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (!sending) closeWindow();
                return;
              }
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                void handleSend();
              }
            }}
          />

          {attachments.length > 0 && (
            <div className="liquid-composer-attachments">
              {attachments.map((item) => (
                <span key={item.path} className="island-composer-chip">
                  {item.isImage && item.previewDataUrl && (
                    <img
                      src={item.previewDataUrl}
                      alt={item.name}
                      className="island-composer-thumb"
                    />
                  )}
                  <span className="island-composer-chip-name" title={item.name}>
                    {item.name}
                  </span>
                  <button
                    type="button"
                    className="island-composer-chip-del"
                    disabled={sending}
                    aria-label={t("移除附件")}
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((x) => x.path !== item.path),
                      )
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          {error && (
            <div className="island-reply-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <footer className="liquid-composer-foot">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: "none" }}
            onChange={(e) => {
              if (e.target.files?.length) {
                void saveBrowserFiles(e.target.files);
                e.target.value = "";
              }
            }}
          />
          <button
            type="button"
            className="liquid-composer-attach-btn"
            disabled={sending}
            title={t("上传图片或文件")}
            onClick={() => void handlePickFiles()}
          >
            <PaperclipIcon size={12} />
            <span>{t("图片/文件")}</span>
          </button>

          <button
            type="button"
            className="liquid-composer-send-btn"
            disabled={sending || (!text.trim() && attachments.length === 0)}
            onClick={() => void handleSend()}
          >
            {sending ? t("发送中…") : t("发送")}
          </button>
        </footer>
      </div>
    </div>
  );
}
