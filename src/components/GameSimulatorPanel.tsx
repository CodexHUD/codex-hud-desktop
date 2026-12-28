import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { QRCodeSVG } from "qrcode.react";
import type { Command, LocalGameProject } from "@codexhud/contracts";
import {
  CameraIcon,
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

async function probeWebGpu(): Promise<string | null> {
  const nav = navigator as Navigator & {
    gpu?: { requestAdapter: () => Promise<unknown | null> };
  };
  const missing: string[] = [];
  if (!nav.gpu) missing.push("WebGPU");
  if (typeof (globalThis as { Float16Array?: unknown }).Float16Array === "undefined") {
    missing.push("Float16Array");
  }
  if (missing.length) return `当前内置浏览器缺少：${missing.join("、")}`;
  try {
    const adapter = await nav.gpu!.requestAdapter();
    if (!adapter) return "WebGPU 无可用显卡适配器（可能被系统或驱动禁用）";
  } catch {
    return "WebGPU 初始化失败";
  }
  return null;
}

async function openInChrome(url: string): Promise<void> {
  for (const app of ["Google Chrome", "chrome", "google-chrome"]) {
    try {
      await invoke("open_game_preview", { url, app });
      return;
    } catch {
      // 尝试下一个名称
    }
  }
  await invoke("open_game_preview", { url, app: null });
}

type CallLocal = <T>(command: Command) => Promise<T>;
type SimOrientation = "landscape" | "portrait";

type CapturedShot = {
  dataUrl: string;
  width: number;
  height: number;
  orientation: SimOrientation;
  capturedAt: number;
};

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
  const [orientation, setOrientation] = useState<SimOrientation>("landscape");
  const [capturing, setCapturing] = useState(false);
  const [capturedShot, setCapturedShot] = useState<CapturedShot | null>(null);
  const [savingShot, setSavingShot] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [gpuIssue, setGpuIssue] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    void probeWebGpu().then((r) => {
      if (!cancelled) setGpuIssue(r);
    });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const focusGameIframe = useCallback(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== iframeRef.current) {
      active.blur();
    }
    const iframe = iframeRef.current;
    if (!iframe) return;
    iframe.focus();
    try {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.postMessage({ type: "codexhud-sim-focus" }, "*");
    } catch {
      // 跨域安全策略下忽略直接 contentWindow.focus 错误，依赖 postMessage 桥接
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    const onResizeEnd = () => {
      window.setTimeout(() => focusGameIframe(), 40);
    };
    window.addEventListener("codexhud:panel-resize-end", onResizeEnd);
    return () => window.removeEventListener("codexhud:panel-resize-end", onResizeEnd);
  }, [visible, focusGameIframe]);

  useEffect(() => {
    if (!visible) {
      setFullscreen(false);
      setCapturedShot(null);
    }
  }, [visible]);

  useEffect(() => {
    if (!fullscreen && !capturedShot) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (capturedShot) setCapturedShot(null);
        else setFullscreen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen, capturedShot]);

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

  const captureIframeScreen = useCallback(async () => {
    const iframe = iframeRef.current;
    const win = iframe?.contentWindow;
    if (!iframe || !win || !preview) {
      notify("游戏画面尚未就绪，请稍后再试", "error");
      return;
    }
    setCapturing(true);
    try {
      // 优先使用原生 WKWebView 区域快照：100% 像素级捕获 WebGL + 左右 DOM 组件 + 外部图片与完整样式
      const rect = iframe.getBoundingClientRect();
      if (rect.width > 1 && rect.height > 1) {
        try {
          const nativeShot = await invoke<{
            dataUrl: string;
            width: number;
            height: number;
          }>("capture_webview_rect", {
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
          });
          if (nativeShot?.dataUrl) {
            const shot: CapturedShot = {
              dataUrl: nativeShot.dataUrl,
              width: nativeShot.width,
              height: nativeShot.height,
              orientation: nativeShot.width >= nativeShot.height ? "landscape" : "portrait",
              capturedAt: Date.now(),
            };
            setCapturedShot(shot);
            notify(
              `截图成功（${shot.width}×${shot.height} · ${shot.orientation === "landscape" ? "横屏" : "竖屏"}）`,
              "success",
            );
            return;
          }
        } catch {
          // 非 macOS 或原生快照不可用时平滑回退到 iframe 截图桥
        }
      }

      const requestId = `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const shot = await new Promise<CapturedShot>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener("message", onMessage);
          reject(new Error("截图超时：请点击右上角重载按钮刷新游戏画面后再试"));
        }, 5000);

        const onMessage = (ev: MessageEvent) => {
          const data = ev.data as {
            type?: string;
            requestId?: string;
            ok?: boolean;
            dataUrl?: string;
            width?: number;
            height?: number;
            orientation?: SimOrientation;
            error?: string;
          };
          if (!data || data.type !== "codexhud-sim-capture-result" || data.requestId !== requestId) {
            return;
          }
          window.clearTimeout(timer);
          window.removeEventListener("message", onMessage);
          if (!data.ok || !data.dataUrl) {
            reject(new Error(data.error || "浏览器页面截图失败"));
            return;
          }
          resolve({
            dataUrl: data.dataUrl,
            width: data.width || 0,
            height: data.height || 0,
            orientation: data.orientation || orientation,
            capturedAt: Date.now(),
          });
        };

        window.addEventListener("message", onMessage);
        win.postMessage({ type: "codexhud-sim-capture", requestId, orientation }, "*");
      });
      setCapturedShot(shot);
      notify(
        `截图成功（${shot.width}×${shot.height} · ${shot.orientation === "landscape" ? "横屏" : "竖屏"}）`,
        "success",
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : "截图失败", "error");
    } finally {
      setCapturing(false);
    }
  }, [notify, orientation, preview]);

  const handleSaveShot = useCallback(async () => {
    if (!capturedShot) return;
    setSavingShot(true);
    try {
      const stamp = new Date(capturedShot.capturedAt)
        .toISOString()
        .replace(/[:.]/g, "-")
        .slice(0, 19);
      const defaultName = `${game.slug || "game"}-${capturedShot.orientation}-${stamp}.png`;
      const targetPath = await save({
        title: "保存游戏截图",
        defaultPath: defaultName,
        filters: [{ name: "PNG 图片", extensions: ["png"] }],
      });
      if (!targetPath) return;
      await load<{ path: string; bytes: number }>({
        method: "games.screenshot.save",
        path: targetPath,
        dataUrl: capturedShot.dataUrl,
      });
      notify(`截图已保存：${targetPath}`, "success");
    } catch (err) {
      notify(
        `保存截图失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setSavingShot(false);
    }
  }, [capturedShot, game.slug, load, notify]);

  const handleCopyShot = useCallback(async () => {
    if (!capturedShot) return;
    try {
      const res = await fetch(capturedShot.dataUrl);
      const blob = await res.blob();
      if (navigator.clipboard && typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        notify("截图已复制到剪贴板", "success");
      } else {
        notify("当前环境不支持图片剪贴板，请使用「保存 PNG」", "info");
      }
    } catch (err) {
      notify(
        `复制截图失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }, [capturedShot, notify]);

  const handleSwitchOrientationAndRecapture = useCallback(
    (nextMode: SimOrientation) => {
      setOrientation(nextMode);
      setCapturedShot(null);
      window.setTimeout(() => {
        void captureIframeScreen();
      }, 280);
    },
    [captureIframeScreen],
  );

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
          <div className="game-sim-orient-switch" role="group" aria-label="模拟器横竖屏切换">
            <button
              type="button"
              className={`game-sim-orient-btn ${orientation === "landscape" ? "is-active" : ""}`}
              title="横屏视图（16:9，支持横屏截图）"
              onClick={() => {
                setOrientation("landscape");
                setTimeout(() => iframeRef.current?.focus(), 120);
              }}
            >
              横屏
            </button>
            <button
              type="button"
              className={`game-sim-orient-btn ${orientation === "portrait" ? "is-active" : ""}`}
              title="竖屏视图（9:16，支持竖屏截图）"
              onClick={() => {
                setOrientation("portrait");
                setTimeout(() => iframeRef.current?.focus(), 120);
              }}
            >
              竖屏
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            title={`截取当前${orientation === "landscape" ? "横屏" : "竖屏"}游戏画面`}
            aria-label="截取游戏画面"
            disabled={!preview || capturing}
            onClick={() => void captureIframeScreen()}
          >
            <CameraIcon size={14} />
          </button>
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
                void invoke("open_game_preview", { url: preview.previewUrl, app: null }).catch(() =>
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
        <span>点击画面获取焦点，支持横/竖屏切换、一键截图及 PC 键盘实机测试</span>
        {preview && (
          <button
            type="button"
            className="gs-link-btn"
            onClick={() => {
              void invoke("open_game_preview", { url: preview.previewUrl, app: null }).catch(() =>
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

      {gpuIssue && preview && (
        <div className="game-sim-hint" style={{ color: "#fbbf24", flexWrap: "wrap", gap: 8 }}>
          <span>⚠ {gpuIssue}。部分游戏（如依赖 WebGPU 的）可能无法在此运行。</span>
          <button
            type="button"
            className="gs-link-btn"
            onClick={() => {
              void openInChrome(preview.previewUrl).catch(() =>
                notify("无法打开 Chrome", "error"),
              );
            }}
          >
            用 Chrome 打开
          </button>
          <button
            type="button"
            className="gs-link-btn"
            onClick={() => {
              void invoke("open_game_preview", { url: preview.previewUrl, app: null }).catch(() => notify("无法打开浏览器", "error"));
            }}
          >
            用系统浏览器打开
          </button>
        </div>
      )}

      <div className={`game-sim-stage is-${orientation}`}>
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
          <div
            className={`game-sim-viewport is-${orientation}`}
            onPointerDownCapture={() => focusGameIframe()}
          >
            <iframe
              ref={iframeRef}
              key={`${game.dir}-${reloadNonce}`}
              src={iframeSrc}
              title={game.name}
              className="game-sim-iframe"
              tabIndex={0}
              onLoad={() => {
                window.setTimeout(() => focusGameIframe(), 80);
              }}
              allow="fullscreen; autoplay; gamepad; pointer-lock"
            />
          </div>
        ) : null}

        {capturedShot && (
          <div className="game-sim-shot-modal" role="dialog" aria-label="游戏截图预览">
            <div className="game-sim-shot-card">
              <div className="game-sim-shot-head">
                <strong>
                  截图预览 · {capturedShot.width}×{capturedShot.height}（
                  {capturedShot.orientation === "landscape" ? "横屏" : "竖屏"}）
                </strong>
                <button
                  type="button"
                  className="icon-btn"
                  title="关闭预览"
                  onClick={() => setCapturedShot(null)}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
              <div className="game-sim-shot-img-wrap">
                <img src={capturedShot.dataUrl} alt="游戏截图预览" />
              </div>
              <div className="game-sim-shot-actions">
                <button
                  type="button"
                  className="gs-btn gs-btn-primary"
                  disabled={savingShot}
                  onClick={() => void handleSaveShot()}
                >
                  {savingShot ? "保存中..." : "保存 PNG"}
                </button>
                <button
                  type="button"
                  className="gs-btn gs-btn-secondary"
                  onClick={() => void handleCopyShot()}
                >
                  复制图片
                </button>
                <button
                  type="button"
                  className="gs-btn gs-btn-ghost"
                  onClick={() =>
                    handleSwitchOrientationAndRecapture(
                      orientation === "landscape" ? "portrait" : "landscape",
                    )
                  }
                >
                  {orientation === "landscape" ? "切竖屏重截" : "切横屏重截"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
