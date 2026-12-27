import { t, useLocale } from "../i18n";
import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { matchFileExtColor, type ChatAttachment } from "@codexhud/contracts";
import {
  CloseIcon,
  CopyIcon,
  ExternalWindowIcon,
  FileIcon,
  ImageIcon,
  MaximizeIcon,
  MinimizeIcon,
} from "../icons";
import { copyChatText } from "./chat-clipboard";

interface AttachmentPreviewPayload {
  kind: "image" | "video" | "audio" | "pdf" | "text" | "binary";
  name: string;
  path: string;
  size: number;
  mimeType?: string;
  dataUrl?: string;
  content?: string;
  truncated: boolean;
  tooLarge: boolean;
}

export interface PreviewAttachmentInput {
  name: string;
  path: string;
  isImage?: boolean;
  previewDataUrl?: string;
  size?: number;
}

function formatBytes(bytes?: number): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AttachmentPreviewPanel({
  attachment,
  visible,
  onClose,
  notify,
}: {
  attachment: PreviewAttachmentInput;
  visible: boolean;
  onClose: () => void;
  notify: (message: string, tone: "success" | "error") => void;
}) {
  useLocale();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [payload, setPayload] = useState<AttachmentPreviewPayload | null>(null);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    setZoomed(false);
    if (!visible || !attachment.path) return;
    let alive = true;
    setLoading(true);
    setError("");
    void invoke<AttachmentPreviewPayload>("read_attachment_preview", {
      path: attachment.path,
    })
      .then((res) => {
        if (alive) setPayload(res);
      })
      .catch((err) => {
        if (alive) {
          setPayload(null);
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [attachment.path, visible]);

  const extStyle = useMemo(
    () => matchFileExtColor(attachment.name || attachment.path),
    [attachment.name, attachment.path],
  );

  const lines = useMemo(
    () => (payload?.kind === "text" && payload.content ? payload.content.split(/\r?\n/) : []),
    [payload],
  );

  const revealInFinder = () => {
    void invoke("reveal_workspace_file", { path: attachment.path }).catch((err) => {
      notify(err instanceof Error ? err.message : String(err), "error");
    });
  };

  const copyContent = async () => {
    const textToCopy =
      payload?.kind === "text" && payload.content ? payload.content : attachment.path;
    try {
      await copyChatText(textToCopy);
      notify(
        payload?.kind === "text" ? t("已复制文件内容") : t("已复制文件路径"),
        "success",
      );
    } catch {
      notify(t("复制失败"), "error");
    }
  };

  const displayImageSrc =
    payload?.kind === "image" && payload.dataUrl
      ? payload.dataUrl
      : attachment.isImage
        ? attachment.previewDataUrl
        : undefined;

  return (
    <section
      className="attachment-preview-panel"
      hidden={!visible}
      aria-label={t("附件预览")}
    >
      <header className="ap-header">
        <div className="ap-title-wrap">
          {payload?.kind === "image" || attachment.isImage ? (
            <ImageIcon size={14} />
          ) : (
            <FileIcon size={14} />
          )}
          <div className="ap-title-meta">
            <strong
              title={attachment.name}
              style={extStyle ? { color: extStyle.color } : undefined}
            >
              {payload?.name || attachment.name}
            </strong>
            <small title={attachment.path}>
              {formatBytes(payload?.size ?? attachment.size)}
              {payload?.mimeType ? ` · ${payload.mimeType}` : ""}
            </small>
          </div>
        </div>
        <div className="ap-actions">
          {(payload?.kind === "image" || displayImageSrc) && (
            <button
              type="button"
              className="icon-btn"
              title={zoomed ? t("适应窗口") : t("原始比例")}
              onClick={() => setZoomed((z) => !z)}
            >
              {zoomed ? <MinimizeIcon size={13} /> : <MaximizeIcon size={13} />}
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title={payload?.kind === "text" ? t("复制文件内容") : t("复制路径")}
            onClick={() => void copyContent()}
          >
            <CopyIcon size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("在访达中显示")}
            onClick={revealInFinder}
          >
            <ExternalWindowIcon size={13} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("关闭预览")}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      <div className="ap-path-bar" title={attachment.path}>
        {attachment.path}
      </div>

      <div className="ap-body">
        {loading && !displayImageSrc && (
          <div className="ap-state">{t("正在读取文件…")}</div>
        )}

        {!!error && !displayImageSrc && (
          <div className="ap-state is-error">
            <p>{error}</p>
            <button type="button" className="ghost" onClick={revealInFinder}>
              {t("在访达中显示")}
            </button>
          </div>
        )}

        {displayImageSrc && (
          <div className={`ap-image-stage ${zoomed ? "is-zoomed" : ""}`}>
            <img
              src={displayImageSrc}
              alt={attachment.name}
              onClick={() => setZoomed((z) => !z)}
            />
          </div>
        )}

        {payload?.kind === "video" && (
          <div className="ap-media-stage">
            {payload.dataUrl ? (
              <video
                src={payload.dataUrl}
                controls
                playsInline
                className="ap-video"
              />
            ) : (
              <div className="ap-state">
                <p>{t("视频文件较大（超过 32 MB），请在系统播放器中查看。")}</p>
                <button type="button" className="ghost" onClick={revealInFinder}>
                  {t("在访达中显示")}
                </button>
              </div>
            )}
          </div>
        )}

        {payload?.kind === "audio" && (
          <div className="ap-media-stage">
            {payload.dataUrl ? (
              <audio src={payload.dataUrl} controls className="ap-audio" />
            ) : (
              <div className="ap-state">
                <p>{t("音频文件较大，请在系统播放器中查看。")}</p>
                <button type="button" className="ghost" onClick={revealInFinder}>
                  {t("在访达中显示")}
                </button>
              </div>
            )}
          </div>
        )}

        {payload?.kind === "pdf" && (
          <div className="ap-pdf-stage">
            {payload.dataUrl ? (
              <iframe
                src={payload.dataUrl}
                title={payload.name}
                className="ap-pdf-frame"
              />
            ) : (
              <div className="ap-state">
                <p>{t("PDF 文件较大（超过 20 MB），请在系统预览中打开。")}</p>
                <button type="button" className="ghost" onClick={revealInFinder}>
                  {t("在访达中显示")}
                </button>
              </div>
            )}
          </div>
        )}

        {payload?.kind === "text" && (
          <div className="ap-code-wrap">
            {payload.truncated && (
              <div className="ap-truncated-banner">
                {t("文件较大，仅预览前 256 KB 内容")}
              </div>
            )}
            <pre className="ap-code-pre">
              {lines.map((line, idx) => (
                <div key={idx} className="ap-code-line">
                  <span className="ap-line-no">{idx + 1}</span>
                  <span className="ap-line-text">{line || " "}</span>
                </div>
              ))}
            </pre>
          </div>
        )}

        {payload?.kind === "binary" && (
          <div className="ap-state">
            <FileIcon size={32} />
            <strong>{payload.name}</strong>
            <p>
              {t("暂不支持直接内嵌预览该类型文件（{p0}）", {
                p0: formatBytes(payload.size),
              })}
            </p>
            <button type="button" className="primary" onClick={revealInFinder}>
              {t("在访达中显示")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

export function toPreviewAttachment(att: ChatAttachment): PreviewAttachmentInput {
  return {
    name: att.name,
    path: att.path,
    isImage: att.isImage,
  };
}
