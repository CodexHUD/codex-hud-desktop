import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { QRCodeSVG } from "qrcode.react";
import type { Command, LocalGameProject } from "@codexhud/contracts";
import {
  CloseIcon,
  CopyIcon,
  ExternalWindowIcon,
  GamepadIcon,
  MaximizeIcon,
  MinimizeIcon,
  RefreshIcon,
  ShieldAlertIcon,
  SmartphoneIcon,
} from "../icons";

type CallLocal = <T>(command: Command) => Promise<T>;

export function GameSimulatorPanel({
  game,
  visible,
  load,
  onClose,
  onOpenPublish,
  notify,
}: {
  game: LocalGameProject;
  visible: boolean;
  load: CallLocal;
  onClose: () => void;
  onOpenPublish: () => void;
  notify: (msg: string, tone?: "info" | "success" | "error") => void;
}) {
  const [preview, setPreview] = useState<{
    previewUrl: string;
    lanPreviewUrl?: string;
    port: number;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    if (!visible) setFullscreen(false);
  }, [visible]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen]);

  const start = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await load<{
        dir: string;
        port: number;
        previewUrl: string;
        lanPreviewUrl?: string;
      }>({ method: "games.preview.start", dir: game.dir });
      setPreview({
        previewUrl: res.previewUrl,
        lanPreviewUrl: res.lanPreviewUrl,
        port: res.port,
      });
      setTimeout(() => iframeRef.current?.focus(), 180);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [game.dir, load]);

  useEffect(() => {
    if (!visible) return;
    if (!game.hasIndex) {
      setPreview(null);
      setError("当前游戏目录尚未包含 index.html，请先在左侧聊天让 Agent 生成游戏入口文件。");
      return;
    }
    void start();
  }, [visible, game.dir, game.hasIndex, start]);

  if (!visible) return null;

  const iframeSrc = preview
    ? `${preview.previewUrl}${reloadNonce > 0 ? `?r=${reloadNonce}` : ""}`
    : "";

  return (
    <div
      className={`game-sim-panel ${fullscreen ? "is-fullscreen" : ""}`}
      aria-label="游戏运行模拟器"
    >
      <header className="game-sim-head">
        <div className="game-sim-title">
          <GamepadIcon size={15} />
          <strong title={game.dir}>{game.name}</strong>
          {preview && <span className="gs-live-dot" title={`运行中 :${preview.port}`} />}
        </div>
        <div className="game-sim-actions">
          <button
            type="button"
            className="icon-btn"
            title="重载游戏画面（Agent 改完代码后点击刷新）"
            disabled={!preview}
            onClick={() => {
              setReloadNonce((n) => n + 1);
              setTimeout(() => iframeRef.current?.focus(), 120);
            }}
          >
            <RefreshIcon size={14} />
          </button>
          <button
            type="button"
            className={`icon-btn ${fullscreen ? "is-selected" : ""}`}
            title={fullscreen ? "退出全屏 (Esc)" : "全屏运行游戏"}
            aria-label={fullscreen ? "退出全屏" : "全屏运行游戏"}
            disabled={!preview}
            onClick={() => {
              setFullscreen((v) => !v);
              setTimeout(() => iframeRef.current?.focus(), 100);
            }}
          >
            {fullscreen ? <MinimizeIcon size={14} /> : <MaximizeIcon size={14} />}
          </button>
          {preview?.lanPreviewUrl && (
            <button
              type="button"
              className={`icon-btn ${showQr ? "is-selected" : ""}`}
              title="手机同局域网扫码试玩"
              onClick={() => setShowQr((v) => !v)}
            >
              <SmartphoneIcon size={14} />
            </button>
          )}
          {preview && (
            <button
              type="button"
              className="icon-btn"
              title="在系统浏览器打开"
              onClick={() => {
                void openUrl(preview.previewUrl).catch(() =>
                  notify("无法调用浏览器打开预览地址", "error"),
                );
              }}
            >
              <ExternalWindowIcon size={14} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title="查毒与发布管理"
            onClick={() => {
              setFullscreen(false);
              onOpenPublish();
            }}
          >
            <ShieldAlertIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={fullscreen ? "退出全屏并关闭" : "收起游戏模拟器"}
            onClick={() => {
              setFullscreen(false);
              onClose();
            }}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      <div className="game-sim-hint">
        <span>点击画面获取焦点，支持 PC 键盘（W/A/S/D、方向键、Q/E/R/T、Space）实机测试</span>
        {preview && (
          <button
            type="button"
            className="gs-link-btn"
            onClick={() => {
              void openUrl(preview.previewUrl).catch(() =>
                notify("无法打开浏览器", "error"),
              );
            }}
          >
            浏览器打开
          </button>
        )}
      </div>

      {showQr && preview?.lanPreviewUrl && (
        <div className="game-sim-qr">
          <div className="gs-qr-wrap">
            <QRCodeSVG value={preview.lanPreviewUrl} size={84} />
          </div>
          <div className="game-sim-qr-text">
            <strong>手机局域网直玩</strong>
            <code>{preview.lanPreviewUrl}</code>
            <button
              type="button"
              className="gs-btn gs-btn-ghost"
              onClick={() => {
                navigator.clipboard
                  ?.writeText(preview.lanPreviewUrl!)
                  .then(() => notify("已复制手机试玩链接", "success"))
                  .catch(() => notify("复制失败", "error"));
              }}
            >
              <CopyIcon size={12} />
              <span>复制链接</span>
            </button>
          </div>
        </div>
      )}

      <div className="game-sim-stage">
        {loading && !preview ? (
          <div className="game-sim-empty">正在启动本地游戏模拟服务...</div>
        ) : error ? (
          <div className="game-sim-empty">
            <p>{error}</p>
            <button type="button" className="gs-btn gs-btn-secondary" onClick={() => void start()}>
              重试启动
            </button>
          </div>
        ) : preview ? (
          <iframe
            ref={iframeRef}
            key={`${game.dir}-${reloadNonce}`}
            src={iframeSrc}
            title={game.name}
            className="game-sim-iframe"
            allow="fullscreen; autoplay; gamepad; pointer-lock"
          />
        ) : null}
      </div>
    </div>
  );
}
