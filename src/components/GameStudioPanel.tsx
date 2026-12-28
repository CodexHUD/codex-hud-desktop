import { useCallback, useEffect, useMemo, useState } from "react";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import {
  agentOf,
  type AgentId,
  type AgentInfo,
  type CloudGameItem,
  type CloudGameVersion,
  type Command,
  type GamePackResult,
  type GamePublishProgress,
  type GamePublishResult,
  type GameScanResult,
  type LocalGameProject,
  type ManagedGamesState,
  type State,
} from "@codexhud/contracts";
import {
  CopyIcon,
  ExternalWindowIcon,
  FolderIcon,
  GamepadIcon,
  HistoryIcon,
  MessageSquareIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldAlertIcon,
  TrashIcon,
  UsersIcon,
} from "../icons";

type CallLocal = <T>(command: Command) => Promise<T>;
type StudioTab = "publish" | "releases";

function bumpSemver(ver: string, part: "patch" | "minor" | "major"): string {
  const m = ver.trim().match(/^(\d+)\.(\d+)\.(\d+)(.*)$/);
  if (!m) return part === "major" ? "2.0.0" : part === "minor" ? "1.1.0" : "1.0.1";
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  if (part === "major") return `${major + 1}.0.0`;
  if (part === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function shortenPath(p: string): string {
  return p.replace(/^\/Users\/[^/]+/, "~");
}

function formatTime(ms: number): string {
  if (!ms) return "";
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return "";
  }
}

export function GameStudioPanel({
  state,
  initialSelectedDir,
  callLocal,
  onManagedGamesChanged,
  onRefreshState,
  onOpenChatForGame,
  onOpenAgentFixChat,
  onOpenExistingSession,
  onOpenExistingGroup,
  onOpenLocalFolder,
  onNotify,
  onClose,
}: {
  state: State;
  initialSelectedDir?: string;
  callLocal: CallLocal;
  onManagedGamesChanged: (games: LocalGameProject[]) => void;
  onRefreshState: () => void;
  onOpenChatForGame: (dir: string, openSimulator: boolean) => Promise<void>;
  onOpenAgentFixChat: (
    dir: string,
    agent: AgentId,
    model: string | undefined,
    prompt: string,
  ) => Promise<void>;
  onOpenExistingSession: (sessionId: string, openSimulator?: boolean) => void;
  onOpenExistingGroup: (groupId: string, openSimulator?: boolean) => void;
  onOpenLocalFolder: (dir: string) => void;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  onClose: () => void;
}) {
  const [rootDir, setRootDir] = useState<string>("");
  const [games, setGames] = useState<LocalGameProject[]>([]);
  const [cloudGames, setCloudGames] = useState<CloudGameItem[]>([]);
  const [selectedDir, setSelectedDir] = useState<string>(initialSelectedDir || "");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<StudioTab>("publish");
  const [loading, setLoading] = useState(false);

  // 新建游戏
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newTemplate, setNewTemplate] = useState<"threejs-arena" | "threejs-blank">(
    "threejs-arena",
  );

  // 全部可用 Agent（用于发布前安全查毒，支持所有内置/自定义 Agent）
  const resolveAgentMeta = useCallback((id: AgentId) => {
    const meta = agentOf(id);
    return { name: meta.name, color: meta.color };
  }, []);

  const availableAgents = useMemo<AgentInfo[]>(() => {
    const enabled = state.agents.filter((a) => a.enabled);
    const list = enabled.length > 0 ? enabled : state.agents;
    return [...list].sort((a, b) => {
      const scoreA = (a.installed ? 2 : 0) + (a.auth === "signed-in" ? 1 : 0);
      const scoreB = (b.installed ? 2 : 0) + (b.auth === "signed-in" ? 1 : 0);
      return scoreB - scoreA;
    });
  }, [state.agents]);

  const defaultAgentId = useMemo<AgentId>(
    () =>
      availableAgents.find((a) => a.installed)?.id ||
      availableAgents[0]?.id ||
      "codex",
    [availableAgents],
  );

const AUDIT_AGENT_STORAGE_KEY = "codexhud.gameStudio.auditAgent";
const AUDIT_MODEL_STORAGE_KEY = "codexhud.gameStudio.auditModel";
const COVER_TARGET_WIDTH = 640;
const COVER_TARGET_HEIGHT = 360;
const COVER_MAX_BYTES = 160 * 1024;

function readSavedStorage(key: string): string {
  try {
    return window.localStorage.getItem(key) || "";
  } catch {
    return "";
  }
}

function writeSavedStorage(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

async function compressCoverImageFile(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
  origBytes: number;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(el);
    };
    el.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("无法解码所选图片，请使用 PNG / JPG / WebP 格式"));
    };
    el.src = objectUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = COVER_TARGET_WIDTH;
  canvas.height = COVER_TARGET_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("浏览器 Canvas 上下文不可用");
  ctx.fillStyle = "#0b1120";
  ctx.fillRect(0, 0, COVER_TARGET_WIDTH, COVER_TARGET_HEIGHT);

  const srcRatio = img.width / Math.max(1, img.height);
  const dstRatio = COVER_TARGET_WIDTH / COVER_TARGET_HEIGHT;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (srcRatio > dstRatio) {
    sw = img.height * dstRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / dstRatio;
    sy = (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, COVER_TARGET_WIDTH, COVER_TARGET_HEIGHT);

  let dataUrl = "";
  let approxBytes = 0;
  for (const quality of [0.84, 0.76, 0.68, 0.6, 0.52]) {
    dataUrl = canvas.toDataURL("image/jpeg", quality);
    const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes <= COVER_MAX_BYTES) break;
  }

  return {
    dataUrl,
    width: COVER_TARGET_WIDTH,
    height: COVER_TARGET_HEIGHT,
    bytes: approxBytes,
    origBytes: file.size,
  };
}

  const [auditAgent, setAuditAgent] = useState<AgentId>(() => {
    const saved = readSavedStorage(AUDIT_AGENT_STORAGE_KEY).trim();
    return (saved || defaultAgentId) as AgentId;
  });
  const [auditModel, setAuditModel] = useState<string>(() =>
    readSavedStorage(AUDIT_MODEL_STORAGE_KEY).trim(),
  );
  const [useAgentAudit, setUseAgentAudit] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [dispatchingFix, setDispatchingFix] = useState(false);
  const [scanResult, setScanResult] = useState<GameScanResult | null>(null);

  const auditAgentInfo = useMemo(
    () => availableAgents.find((a) => a.id === auditAgent),
    [availableAgents, auditAgent],
  );

  useEffect(() => {
    if (!availableAgents.length) return;
    if (!availableAgents.some((a) => a.id === auditAgent) && defaultAgentId) {
      setAuditAgent(defaultAgentId);
    }
  }, [availableAgents, auditAgent, defaultAgentId]);

  useEffect(() => {
    if (auditAgent) {
      writeSavedStorage(AUDIT_AGENT_STORAGE_KEY, auditAgent);
    }
  }, [auditAgent]);

  useEffect(() => {
    const models = auditAgentInfo?.models || [];
    if (!models.length) {
      setAuditModel("");
      return;
    }
    if (!models.some((m) => m.id === auditModel)) {
      const saved = readSavedStorage(AUDIT_MODEL_STORAGE_KEY).trim();
      const nextModel = models.some((m) => m.id === saved) ? saved : models[0]?.id || "";
      setAuditModel(nextModel);
    }
  }, [auditAgentInfo, auditModel]);

  useEffect(() => {
    writeSavedStorage(AUDIT_MODEL_STORAGE_KEY, auditModel);
  }, [auditModel]);

  useEffect(() => {
    if (initialSelectedDir) setSelectedDir(initialSelectedDir);
  }, [initialSelectedDir]);

  const [packResult, setPackResult] = useState<GamePackResult | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishProgress, setPublishProgress] = useState<GamePublishProgress | null>(null);
  const [publishResult, setPublishResult] = useState<GamePublishResult | null>(null);

  const [pubVersion, setPubVersion] = useState("1.0.0");
  const [pubName, setPubName] = useState("");
  const [pubSlug, setPubSlug] = useState("");
  const [pubDesc, setPubDesc] = useState("");
  const [pubNotes, setPubNotes] = useState("");
  const [pubCoverDataUrl, setPubCoverDataUrl] = useState("");
  const [pubCoverMeta, setPubCoverMeta] = useState<{
    width: number;
    height: number;
    bytes: number;
    origBytes: number;
  } | null>(null);
  const [existingCloudCoverUrl, setExistingCloudCoverUrl] = useState("");
  const [existingCloudCoverSrc, setExistingCloudCoverSrc] = useState("");
  useEffect(() => {
    setExistingCloudCoverSrc("");
    if (!existingCloudCoverUrl) return;
    let cancelled = false;
    callLocal<{ dataUrl: string }>({ method: "games.fetchImage", url: existingCloudCoverUrl })
      .then((r) => {
        if (!cancelled && r?.dataUrl) setExistingCloudCoverSrc(r.dataUrl);
      })
      .catch(() => {
        if (!cancelled) setExistingCloudCoverSrc(existingCloudCoverUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [existingCloudCoverUrl, callLocal]);
  const [cloudVersions, setCloudVersions] = useState<CloudGameVersion[]>([]);
  const [localContentHash, setLocalContentHash] = useState("");
  const [hashingDir, setHashingDir] = useState(false);
  const [lastPublishedHashByDir, setLastPublishedHashByDir] = useState<Record<string, string>>(
    () => {
      try {
        const raw = window.localStorage?.getItem("codexhud.gameStudio.publishedHashByDir");
        const parsed = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return {};
      }
    },
  );

  const selectedGame = useMemo(
    () => games.find((g) => g.dir === selectedDir) || null,
    [games, selectedDir],
  );

  const filteredGames = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return games;
    return games.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        g.slug.toLowerCase().includes(q) ||
        g.dir.toLowerCase().includes(q),
    );
  }, [games, searchQuery]);

  const linkedWorkspace = useMemo(
    () =>
      selectedGame
        ? state.workspaces.find((w) => !w.ssh && w.path === selectedGame.dir)
        : undefined,
    [selectedGame, state.workspaces],
  );

  const linkedSessions = useMemo(() => {
    if (!linkedWorkspace) return [];
    return state.sessions
      .filter((s) => s.workspace === linkedWorkspace.id && !s.archived)
      .slice(0, 6);
  }, [linkedWorkspace, state.sessions]);

  const linkedGroups = useMemo(() => {
    if (!linkedWorkspace) return [];
    return state.groups
      .filter((g) => g.workspace === linkedWorkspace.id && !g.archived)
      .slice(0, 4);
  }, [linkedWorkspace, state.groups]);

  const syncManagedState = useCallback(
    (next: ManagedGamesState, selectPath?: string) => {
      setRootDir(next.rootDir || "");
      const list = next.games || [];
      setGames(list);
      onManagedGamesChanged(list);
      setSelectedDir((prev) => {
        if (selectPath && list.some((g) => g.dir === selectPath)) return selectPath;
        if (prev && list.some((g) => g.dir === prev)) return prev;
        return list[0]?.dir || "";
      });
    },
    [onManagedGamesChanged],
  );

  const refreshGames = useCallback(async () => {
    setLoading(true);
    try {
      const res = await callLocal<ManagedGamesState>({ method: "games.list" });
      syncManagedState(res);
    } catch (err) {
      onNotify(
        `加载游戏目录失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [callLocal, onNotify, syncManagedState]);

  const refreshCloudGames = useCallback(async () => {
    try {
      const res = await callLocal<{ games: CloudGameItem[] }>({
        method: "games.cloudList",
        mine: Boolean(state.cloud?.signedIn),
      });
      setCloudGames(res.games || []);
    } catch {
      // ignore
    }
  }, [callLocal, state.cloud?.signedIn]);

  useEffect(() => {
    void refreshGames();
    void refreshCloudGames();
  }, [refreshGames, refreshCloudGames]);

  useEffect(() => {
    if (!selectedGame) return;
    setPubName(selectedGame.name);
    setPubSlug(selectedGame.slug);
    setScanResult(null);
    setPackResult(null);
    setPublishResult(null);
    setPubCoverDataUrl("");
    setPubCoverMeta(null);
    setLocalContentHash("");

    const matchedCloud = cloudGames.find((c) => c.slug === selectedGame.slug);
    setExistingCloudCoverUrl(matchedCloud?.coverUrl || "");
    if (matchedCloud?.latestVersion) {
      setPubVersion(bumpSemver(matchedCloud.latestVersion, "patch"));
    } else {
      setPubVersion(selectedGame.version || "1.0.0");
    }

    let cancelled = false;
    const refreshDirHash = () => {
      if (!selectedGame.hasIndex) return;
      setHashingDir(true);
      callLocal<{ contentHash: string; fileCount: number; totalBytes: number }>({
        method: "games.hash",
        dir: selectedGame.dir,
      })
        .then((res) => {
          if (!cancelled && res?.contentHash) {
            setLocalContentHash(res.contentHash);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setHashingDir(false);
        });
    };
    refreshDirHash();

    const onWindowFocus = () => refreshDirHash();
    window.addEventListener("focus", onWindowFocus);

    callLocal<{ versions?: CloudGameVersion[]; coverUrl?: string }>({
      method: "games.cloudDetail",
      slug: selectedGame.slug,
    })
      .then((detail) => {
        if (cancelled) return;
        const vers = detail.versions || [];
        setCloudVersions(vers);
        if (detail.coverUrl) {
          setExistingCloudCoverUrl(detail.coverUrl);
        }
        if (vers.length > 0 && vers[0]?.version) {
          setPubVersion(bumpSemver(vers[0].version, "patch"));
        }
      })
      .catch(() => {
        if (!cancelled) setCloudVersions([]);
      });
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onWindowFocus);
    };
  }, [selectedGame, cloudGames, callLocal]);

  async function handleChangeRootDir() {
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "选择游戏工坊默认独立工作根目录",
      });
      if (typeof picked !== "string") return;
      const next = await callLocal<ManagedGamesState>({
        method: "games.root.set",
        dir: picked,
      });
      syncManagedState(next);
      onNotify(`默认游戏工作根目录已更新为：${shortenPath(next.rootDir)}`, "success");
    } catch (err) {
      onNotify(
        `更新工作根目录失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleAddExistingDirectory() {
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "添加项目到游戏管理与发布中心",
      });
      if (typeof picked !== "string") return;
      const res = await callLocal<{
        game: LocalGameProject;
        state: ManagedGamesState;
      }>({
        method: "games.add",
        dir: picked,
      });
      syncManagedState(res.state, res.game.dir);
      onRefreshState();
      const modeTip =
        res.game.projectType === "node"
          ? res.game.hasIndex
            ? "已识别为 Node 项目，发布时将打包 dist/ 静态文件"
            : "已识别为 Node 项目（未检测到 dist/index.html，请先构建生成 dist）"
          : "已识别为纯 HTML 项目，发布时走标准静态打包流程";
      onNotify(`已添加「${res.game.name}」：${modeTip}`, "success");
    } catch (err) {
      onNotify(
        `添加项目失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleRemoveGameDirectory(game: LocalGameProject) {
    const ok = await confirm(
      `确定将「${game.name}」从游戏管理列表移除吗？\n\n仅取消纳管并隐藏该项目的游戏模拟与发布管理功能，不会删除磁盘上的任何文件。`,
      { title: "移出游戏管理", kind: "warning" },
    );
    if (!ok) return;
    try {
      const next = await callLocal<ManagedGamesState>({
        method: "games.remove",
        dir: game.dir,
      });
      syncManagedState(next);
      onNotify(`已将「${game.name}」移出游戏管理`, "info");
    } catch (err) {
      onNotify(
        `移除失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleCreateGame() {
    if (!newName.trim()) {
      onNotify("请输入新游戏名称", "error");
      return;
    }
    setCreating(true);
    try {
      const res = await callLocal<{
        game: LocalGameProject;
        state: ManagedGamesState;
      }>({
        method: "games.create",
        name: newName.trim(),
        slug: newSlug.trim() || undefined,
        template: newTemplate,
      });
      setNewName("");
      setNewSlug("");
      setCreateOpen(false);
      syncManagedState(res.state, res.game.dir);
      onRefreshState();
      onNotify(`已创建 Three.js 游戏「${res.game.name}」，可前往聊天开发并点右上角运行模拟`, "success");
    } catch (err) {
      onNotify(
        `创建失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleScan() {
    if (!selectedGame) return;
    setScanning(true);
    setScanResult(null);
    try {
      const res = await callLocal<GameScanResult>({
        method: "games.scan",
        dir: selectedGame.dir,
        useAgent: useAgentAudit,
        agent: auditAgent,
        model: auditModel || undefined,
      });
      setScanResult(res);
      if (!res.safe) {
        onNotify(
          `安全查毒拦截：发现 ${res.findings.length} 项风险，请先清理后再发布`,
          "error",
        );
      } else {
        onNotify("安全查毒通过：未发现病毒或恶意代码", "success");
      }
    } catch (err) {
      onNotify(
        `安全查毒失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setScanning(false);
    }
  }

  async function handleSelectCoverFile(file: File | null | undefined) {
    if (!file) return;
    try {
      const compressed = await compressCoverImageFile(file);
      setPubCoverDataUrl(compressed.dataUrl);
      setPubCoverMeta({
        width: compressed.width,
        height: compressed.height,
        bytes: compressed.bytes,
        origBytes: compressed.origBytes,
      });
      onNotify(
        `封面已自动裁剪为 ${compressed.width}×${compressed.height} 并压缩至 ${formatSize(compressed.bytes)}`,
        "success",
      );
    } catch (err) {
      onNotify(
        `处理封面失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handlePublish() {
    if (!selectedGame) return;
    if (!pubSlug.trim() || !pubVersion.trim()) {
      onNotify("请填写游戏 Slug 和版本号（例如 1.0.0）", "error");
      return;
    }
    if (!pubCoverDataUrl && !existingCloudCoverUrl) {
      onNotify("首次发布请先上传游戏封面图片（将自动统一为 640×360 并压缩）", "error");
      return;
    }
    const lastPubHash =
      cloudVersions[0]?.contentHash || lastPublishedHashByDir[selectedGame.dir] || "";
    if (lastPubHash && localContentHash && lastPubHash === localContentHash) {
      onNotify("当前游戏目录内容与上次已发布版本完全一致，修改代码后再发布新版本", "info");
      return;
    }
    setPublishing(true);
    setPublishResult(null);
    setPublishProgress({
      active: true,
      stage: "scanning",
      message: "[1/4] 正在启动本地查毒、极速打包与 6 线程并发上传...",
      percent: 4,
      updatedAt: Date.now(),
    });
    const pollTimer = window.setInterval(() => {
      callLocal<GamePublishProgress>({
        method: "games.publish.progress",
        dir: selectedGame.dir,
      })
        .then((prog) => {
          if (prog && prog.stage !== "idle") {
            setPublishProgress(prog);
          }
        })
        .catch(() => {});
    }, 350);
    try {
      const res = await callLocal<GamePublishResult>({
        method: "games.publish",
        dir: selectedGame.dir,
        slug: pubSlug.trim(),
        name: pubName.trim() || selectedGame.name,
        version: pubVersion.trim(),
        description: pubDesc.trim() || undefined,
        releaseNotes: pubNotes.trim() || undefined,
        useAgentAudit,
        agent: auditAgent,
        model: auditModel || undefined,
        coverDataUrl: pubCoverDataUrl || undefined,
      });
      setPublishResult(res);
      if (res.scan) setScanResult(res.scan);
      if (res.pack) setPackResult(res.pack);
      if (res.coverUrl) setExistingCloudCoverUrl(res.coverUrl);
      if (res.ok) {
        const publishedHash = res.pack?.contentHash || localContentHash;
        if (publishedHash) {
          setLocalContentHash(publishedHash);
          setLastPublishedHashByDir((prev) => {
            const next = { ...prev, [selectedGame.dir]: publishedHash };
            try {
              window.localStorage?.setItem(
                "codexhud.gameStudio.publishedHashByDir",
                JSON.stringify(next),
              );
            } catch {
              // ignore
            }
            return next;
          });
        }
        const isBgSync = Boolean(res.asyncPublish) || res.reviewStatus === "pending";
        setPublishProgress({
          active: false,
          stage: "done",
          message: isBgSync
            ? `v${res.version} 发布成功！云端后台正在同步至 S3 并执行 AI Hash 自动审核`
            : `v${res.version} 已完成并发上传并通过云端 AI Hash 自动审核`,
          percent: 100,
          updatedAt: Date.now(),
        });
        onNotify(
          isBgSync
            ? `发布成功！v${res.version} 已交由云端后台同步至 S3 并自动审核上架`
            : `发布成功！v${res.version} 已上传 AWS S3 并通过 AI Hash 自动审核`,
          "success",
        );
        setPubNotes("");
        await refreshCloudGames();
        const detail = await callLocal<{ versions?: CloudGameVersion[]; coverUrl?: string }>({
          method: "games.cloudDetail",
          slug: res.slug,
        }).catch(() => ({ versions: [], coverUrl: undefined }));
        setCloudVersions(detail.versions || []);
        if (detail.coverUrl) setExistingCloudCoverUrl(detail.coverUrl);
        setPubVersion(bumpSemver(res.version, "patch"));
      } else {
        setPublishProgress(null);
        onNotify(res.error || "发布被拦截或审核未通过", "error");
      }
    } catch (err) {
      setPublishProgress(null);
      onNotify(
        `发布失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      window.clearInterval(pollTimer);
      setPublishing(false);
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard
      ?.writeText(text)
      .then(() => onNotify(`已复制${label}`, "success"))
      .catch(() => onNotify("复制失败", "error"));
  }

  return (
    <div className="gs-root">
      <header className="gs-topbar">
        <div className="gs-topbar-title">
          <span className="gs-brand-icon">
            <GamepadIcon size={18} />
          </span>
          <div>
            <h2>游戏管理与发布中心</h2>
            <p>
              添加到此处的项目会在聊天页右上角自动解锁「游戏模拟」运行按钮，并拥有安全查毒、标准 ZIP 打包与 AWS S3 版本迭代发布能力
            </p>
          </div>
        </div>
        <div className="gs-topbar-actions">
          <button
            type="button"
            className="gs-btn gs-btn-primary"
            onClick={() => void handleAddExistingDirectory()}
          >
            <PlusIcon size={14} />
            <span>添加项目</span>
          </button>
          <button
            type="button"
            className="gs-btn gs-btn-ghost"
            onClick={() => void refreshGames()}
            disabled={loading}
          >
            <RefreshIcon size={14} />
            <span>{loading ? "刷新中" : "刷新"}</span>
          </button>
          <button type="button" className="gs-btn gs-btn-ghost" onClick={onClose}>
            返回聊天
          </button>
        </div>
      </header>

      <div className="gs-shell">
        {/* 左侧：独立游戏工作目录列表 */}
        <aside className="gs-sidebar">
          <div className="gs-root-box">
            <div className="gs-root-box-head">
              <span className="gs-label-muted">默认游戏工作根目录</span>
              <button
                type="button"
                className="gs-link-btn"
                onClick={() => void handleChangeRootDir()}
              >
                更改
              </button>
            </div>
            <div className="gs-root-path" title={rootDir}>
              <FolderIcon size={13} />
              <span>{shortenPath(rootDir || "~/CodexHUD-Games")}</span>
            </div>
          </div>

          <div className="gs-sidebar-cta">
            <button
              type="button"
              className="gs-btn gs-btn-primary"
              onClick={() => void handleAddExistingDirectory()}
            >
              <FolderIcon size={14} />
              <span>添加项目</span>
            </button>
            <button
              type="button"
              className={`gs-btn ${createOpen ? "gs-btn-active" : "gs-btn-secondary"}`}
              onClick={() => setCreateOpen((v) => !v)}
            >
              <PlusIcon size={14} />
              <span>新建 Three.js</span>
            </button>
          </div>

          {createOpen && (
            <div className="gs-create-drawer">
              <div className="gs-create-title">在独立根目录新建 Three.js 项目</div>
              <input
                type="text"
                placeholder="游戏名称（如：星际飞行器）"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <input
                type="text"
                placeholder="可选 Slug（如：star-glider）"
                value={newSlug}
                onChange={(e) => setNewSlug(e.target.value)}
              />
              <div className="gs-template-row">
                <button
                  type="button"
                  className={newTemplate === "threejs-arena" ? "active" : ""}
                  onClick={() => setNewTemplate("threejs-arena")}
                >
                  3D 竞技场模板
                </button>
                <button
                  type="button"
                  className={newTemplate === "threejs-blank" ? "active" : ""}
                  onClick={() => setNewTemplate("threejs-blank")}
                >
                  极简空白模板
                </button>
              </div>
              <div className="gs-create-actions">
                <button
                  type="button"
                  className="gs-btn gs-btn-ghost"
                  onClick={() => setCreateOpen(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="gs-btn gs-btn-primary"
                  onClick={() => void handleCreateGame()}
                  disabled={creating}
                >
                  {creating ? "创建中..." : "立即创建"}
                </button>
              </div>
            </div>
          )}

          <div className="gs-search-box">
            <SearchIcon size={13} />
            <input
              type="text"
              placeholder={`搜索已纳管游戏（${games.length}）`}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          <div className="gs-project-list">
            {filteredGames.length === 0 ? (
              <div className="gs-empty-sidebar">
                <p>暂无已纳管的游戏项目</p>
                <span>
                  添加后的项目会在聊天页右上角出现「游戏模拟」运行按钮，并开放此处的安全查毒与云端发布功能。
                </span>
              </div>
            ) : (
              filteredGames.map((g) => {
                const cloudMatch = cloudGames.find((c) => c.slug === g.slug);
                return (
                  <div
                    key={g.dir}
                    className={`gs-project-card ${selectedDir === g.dir ? "active" : ""}`}
                    onClick={() => setSelectedDir(g.dir)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") setSelectedDir(g.dir);
                    }}
                  >
                    <div className="gs-project-card-top">
                      <span className="gs-project-name">{g.name}</span>
                      <button
                        type="button"
                        className="gs-icon-danger"
                        title="移出游戏管理（不删磁盘文件）"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleRemoveGameDirectory(g);
                        }}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </div>
                    <div className="gs-project-path" title={g.dir}>
                      {shortenPath(g.dir)}
                    </div>
                    <div className="gs-project-tags">
                      <span className="gs-tag">
                        {g.projectType === "node" ? "Node · dist" : "HTML"}
                      </span>
                      {!g.hasIndex && (
                        <span className="gs-tag warn">
                          {g.projectType === "node" ? "待构建 dist" : "待生成入口"}
                        </span>
                      )}
                      {cloudMatch?.latestVersion && (
                        <span className="gs-tag ok">v{cloudMatch.latestVersion}</span>
                      )}
                      <span className="gs-tag-muted">
                        {g.fileCount} 文件 · {formatSize(g.totalBytes)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* 右侧：快捷回聊天模拟 + 查毒与发布 + 版本迭代 */}
        <main className="gs-main">
          {!selectedGame ? (
            <div className="gs-welcome">
              <div className="gs-welcome-icon">
                <GamepadIcon size={36} />
              </div>
              <h3>独立 Three.js 游戏管理与发布中心</h3>
              <p>
                在此添加游戏工作目录或新建 Three.js 项目后，回到聊天窗口即可在任意 Agent 会话中开发，并通过聊天页右上角的「游戏模拟」按钮边聊边测；完成测试后回到此处查毒并发布至 AWS S3。
              </p>
              <div className="gs-welcome-actions">
                <button
                  type="button"
                  className="gs-btn gs-btn-primary"
                  onClick={() => void handleAddExistingDirectory()}
                >
                  <FolderIcon size={15} />
                  <span>添加项目</span>
                </button>
                <button
                  type="button"
                  className="gs-btn gs-btn-secondary"
                  onClick={() => setCreateOpen(true)}
                >
                  <PlusIcon size={15} />
                  <span>新建 Three.js 游戏</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* 项目操作 Header */}
              <div className="gs-project-header">
                <div className="gs-project-header-info">
                  <div className="gs-project-header-title">
                    <h3>{selectedGame.name}</h3>
                    <span className="gs-pill-slug">{selectedGame.slug}</span>
                    <span className="gs-tag">
                      {selectedGame.projectType === "node"
                        ? "Node 项目（打包 dist）"
                        : "纯 HTML 项目"}
                    </span>
                    {!selectedGame.hasIndex && (
                      <span className="gs-tag warn">
                        {selectedGame.projectType === "node"
                          ? "缺少 dist/index.html"
                          : "缺少 index.html"}
                      </span>
                    )}
                  </div>
                  <div className="gs-project-header-path">
                    <span>{selectedGame.dir}</span>
                    <button
                      type="button"
                      className="gs-mini-icon-btn"
                      title="打开本地文件夹"
                      onClick={() => onOpenLocalFolder(selectedGame.dir)}
                    >
                      <ExternalWindowIcon size={12} />
                    </button>
                    <button
                      type="button"
                      className="gs-mini-icon-btn"
                      title="复制路径"
                      onClick={() => copyText(selectedGame.dir, "项目路径")}
                    >
                      <CopyIcon size={12} />
                    </button>
                  </div>
                </div>

                <div className="gs-inline-actions">
                  <button
                    type="button"
                    className="gs-btn gs-btn-primary"
                    onClick={() => void onOpenChatForGame(selectedGame.dir, true)}
                  >
                    <GamepadIcon size={14} />
                    <span>去聊天运行游戏模拟</span>
                  </button>
                  <button
                    type="button"
                    className="gs-btn gs-btn-secondary"
                    onClick={() => void onOpenChatForGame(selectedGame.dir, false)}
                  >
                    <MessageSquareIcon size={14} />
                    <span>打开聊天开发</span>
                  </button>
                  <div className="gs-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "publish"}
                      className={activeTab === "publish" ? "active" : ""}
                      onClick={() => setActiveTab("publish")}
                    >
                      <ShieldAlertIcon size={14} />
                      <span>查毒与发布</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeTab === "releases"}
                      className={activeTab === "releases" ? "active" : ""}
                      onClick={() => setActiveTab("releases")}
                    >
                      <HistoryIcon size={14} />
                      <span>版本迭代 ({cloudVersions.length})</span>
                    </button>
                  </div>
                </div>

                {/* 已有开发会话紧凑合并进项目头部 */}
                {(linkedSessions.length > 0 || linkedGroups.length > 0) && (
                  <div className="gs-header-sessions">
                    <span className="gs-label-muted">会话</span>
                    {linkedGroups.map((grp) => (
                      <button
                        key={grp.id}
                        type="button"
                        className="gs-session-pill"
                        title="打开群聊并可使用右上角游戏模拟"
                        onClick={() => onOpenExistingGroup(grp.id, true)}
                      >
                        <UsersIcon size={12} />
                        <span>{grp.title}</span>
                      </button>
                    ))}
                    {linkedSessions.map((sess) => {
                      const meta = resolveAgentMeta(sess.agent);
                      return (
                        <button
                          key={sess.id}
                          type="button"
                          className="gs-session-pill"
                          title="打开会话并可使用右上角游戏模拟"
                          onClick={() => onOpenExistingSession(sess.id, true)}
                        >
                          <span className="gs-agent-dot" style={{ background: meta.color }} />
                          <span>
                            {meta.name} · {sess.title}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Tab 1: 合并后的精简「安全查毒与云端发布」单卡片 */}
              {activeTab === "publish" && (
                <div className="gs-tab-content">
                  <section className="gs-card">
                    <div className="gs-card-head">
                      <div>
                        <h4>发布配置与安全查毒</h4>
                        <p>
                          {state.cloud?.signedIn
                            ? `云端账号：${state.cloud.accountLabel || state.cloud.url} · 自动查毒打包并发布至云端`
                            : "尚未登录云端账号：请先在设置中登录云端账号后再发布"}
                        </p>
                      </div>
                      <label className="gs-toggle-label">
                        <input
                          type="checkbox"
                          checked={useAgentAudit}
                          onChange={(e) => setUseAgentAudit(e.target.checked)}
                        />
                        <span>启用 Agent 深度查毒</span>
                      </label>
                    </div>

                    <div className={`gs-alert ${selectedGame.hasIndex ? "info" : "danger"}`}>
                      <div className="gs-alert-title">
                        <strong>
                          {selectedGame.projectType === "node"
                            ? "发布模式：Node 项目 → 打包 dist/ 静态文件"
                            : "发布模式：纯 HTML 项目 → 打包项目根目录静态文件"}
                        </strong>
                        <span>
                          {selectedGame.hasIndex
                            ? `就绪（${selectedGame.fileCount} 文件 · ${formatSize(selectedGame.totalBytes)}）`
                            : selectedGame.projectType === "node"
                              ? "未找到 dist/index.html"
                              : "未找到 index.html"}
                        </span>
                      </div>
                      <div className="gs-alert-sub">
                        {selectedGame.projectType === "node"
                          ? selectedGame.hasIndex
                            ? "检测到 package.json，发布与安全查毒将自动仅针对 dist/ 内的构建静态产物执行，不包含源码与 node_modules。"
                            : "检测到 package.json（Node 项目），但尚未生成 dist/index.html。请先构建项目生成 dist 静态产物后再点击发布。"
                          : "未检测到 package.json，按纯 HTML 静态游戏走现有打包发布流程。"}
                      </div>
                      {selectedGame.projectType === "node" && !selectedGame.hasIndex && (
                        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                          <button
                            type="button"
                            className="gs-btn gs-btn-primary"
                            onClick={() =>
                              void onOpenAgentFixChat(
                                selectedGame.dir,
                                auditAgent,
                                auditModel || undefined,
                                `请在当前 Node 游戏项目目录 (${selectedGame.dir}) 执行生产构建（如 pnpm build / npm run build），确保静态产物完整输出到 dist/index.html（并且静态资源路径使用相对路径以便任意子路径托管运行）。`,
                              )
                            }
                          >
                            一键交给 {resolveAgentMeta(auditAgent).name} 构建 dist
                          </button>
                          <button
                            type="button"
                            className="gs-btn gs-btn-ghost"
                            onClick={() => void refreshGames()}
                          >
                            刷新检测
                          </button>
                        </div>
                      )}
                    </div>

                    {useAgentAudit && (
                      <div className="gs-form-grid gs-audit-inline-row">
                        <label className="gs-field">
                          <span>查毒 Agent</span>
                          <select
                            value={auditAgent}
                            onChange={(e) => setAuditAgent(e.target.value as AgentId)}
                          >
                            {availableAgents.map((a) => (
                              <option key={a.id} value={a.id}>
                                {resolveAgentMeta(a.id).name}
                                {a.installed ? "" : "（未检测到 CLI）"}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="gs-field">
                          <span>查毒模型</span>
                          <select
                            value={auditModel}
                            onChange={(e) => setAuditModel(e.target.value)}
                            disabled={!auditAgentInfo?.models?.length}
                          >
                            {!auditAgentInfo?.models?.length ? (
                              <option value="">使用 Agent 默认模型</option>
                            ) : (
                              auditAgentInfo.models.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label || m.id}
                                </option>
                              ))
                            )}
                          </select>
                        </label>
                      </div>
                    )}

                    {scanResult && (
                      <div className={`gs-alert ${scanResult.safe ? "ok" : "danger"}`}>
                        <div className="gs-alert-title">
                          <strong>
                            {scanResult.safe
                              ? "安全查毒通过，可以安全发布"
                              : "检测到高危病毒/恶意代码，已拦截发布"}
                          </strong>
                          <span>
                            已扫描 {scanResult.checkedFiles} 个文件
                            {scanResult.agentUsed
                              ? ` · 复核 Agent: ${resolveAgentMeta(scanResult.agentUsed as AgentId).name}`
                              : ""}
                          </span>
                        </div>
                        {scanResult.agentSummary && (
                          <div className="gs-alert-sub">{scanResult.agentSummary}</div>
                        )}
                        {scanResult.findings.length > 0 && (
                          <ul className="gs-finding-list">
                            {scanResult.findings.map((f, idx) => (
                              <li key={idx}>
                                <code>
                                  [{f.severity}] {f.file}
                                </code>{" "}
                                — {f.detail} ({f.rule})
                              </li>
                            ))}
                          </ul>
                        )}
                        {!scanResult.safe && scanResult.fixPrompt && (
                          <button
                            type="button"
                            className="gs-btn gs-btn-danger"
                            style={{ marginTop: 8 }}
                            disabled={dispatchingFix}
                            onClick={async () => {
                              if (dispatchingFix) return;
                              setDispatchingFix(true);
                              try {
                                const summaryLine =
                                  scanResult.agentSummary &&
                                  !scanResult.fixPrompt!.includes(scanResult.agentSummary)
                                    ? `\n复核说明（${scanResult.agentUsed ? resolveAgentMeta(scanResult.agentUsed as AgentId).name : resolveAgentMeta(auditAgent).name}）：${scanResult.agentSummary}`
                                    : "";
                                await onOpenAgentFixChat(
                                  selectedGame.dir,
                                  auditAgent,
                                  auditModel || undefined,
                                  `${scanResult.fixPrompt!}${summaryLine}`,
                                );
                              } finally {
                                setDispatchingFix(false);
                              }
                            }}
                          >
                            {dispatchingFix
                              ? `正在跳转并发送给 ${resolveAgentMeta(auditAgent).name}...`
                              : `一键交给 ${resolveAgentMeta(auditAgent).name} 清除病毒代码`}
                          </button>
                        )}
                      </div>
                    )}

                    <div className="gs-form-grid">
                      <label className="gs-field">
                        <span>游戏唯一标识 Slug</span>
                        <input
                          value={pubSlug}
                          onChange={(e) => setPubSlug(e.target.value)}
                          placeholder="neon-sky"
                        />
                      </label>
                      <label className="gs-field">
                        <span>游戏显示名称</span>
                        <input
                          value={pubName}
                          onChange={(e) => setPubName(e.target.value)}
                          placeholder="霓虹空战"
                        />
                      </label>
                      <label className="gs-field">
                        <span>发布版本号（支持语义化迭代）</span>
                        <div className="gs-version-input-row">
                          <input
                            value={pubVersion}
                            onChange={(e) => setPubVersion(e.target.value)}
                            placeholder="1.0.0"
                          />
                          <button
                            type="button"
                            className="gs-btn gs-btn-ghost"
                            onClick={() => setPubVersion((v) => bumpSemver(v, "patch"))}
                          >
                            +Patch
                          </button>
                          <button
                            type="button"
                            className="gs-btn gs-btn-ghost"
                            onClick={() => setPubVersion((v) => bumpSemver(v, "minor"))}
                          >
                            +Minor
                          </button>
                        </div>
                      </label>
                      <label className="gs-field">
                        <span>游戏简介</span>
                        <input
                          value={pubDesc}
                          onChange={(e) => setPubDesc(e.target.value)}
                          placeholder="一句话介绍 Three.js 游戏玩法"
                        />
                      </label>
                    </div>

                    <label className="gs-field">
                      <span>本次版本更新日志（Release Notes）</span>
                      <input
                        value={pubNotes}
                        onChange={(e) => setPubNotes(e.target.value)}
                        placeholder="例如：新增 Boss 关卡、优化光影与手机轮盘响应"
                      />
                    </label>

                    <div className="gs-cover-upload-row">
                      <div className="gs-cover-preview">
                        {pubCoverDataUrl ? (
                          <img src={pubCoverDataUrl} alt="待上传封面预览" />
                        ) : existingCloudCoverUrl ? (
                          <img src={existingCloudCoverSrc || existingCloudCoverUrl} alt="当前云端封面" />
                        ) : (
                          <span>未选择封面（必传）</span>
                        )}
                      </div>
                      <div className="gs-cover-controls">
                        <div className="gs-cover-title">
                          <strong>游戏封面图片（发布必传）</strong>
                          <span className="gs-cover-hint">
                            选择后自动统一裁剪缩放至 640×360 并压缩图片体积
                          </span>
                        </div>
                        <div className="gs-cover-actions">
                          <label className="gs-btn gs-btn-secondary gs-file-btn">
                            <span>{pubCoverDataUrl ? "重新选择封面" : "上传封面图片"}</span>
                            <input
                              type="file"
                              accept="image/*"
                              style={{ display: "none" }}
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                void handleSelectCoverFile(f);
                              }}
                            />
                          </label>
                          {pubCoverMeta && (
                            <span className="gs-cover-meta">
                              已优化：{pubCoverMeta.width}×{pubCoverMeta.height} ·{" "}
                              {formatSize(pubCoverMeta.origBytes)} → {formatSize(pubCoverMeta.bytes)}
                            </span>
                          )}
                          {!pubCoverDataUrl && existingCloudCoverUrl && (
                            <span className="gs-cover-meta">
                              当前将沿用云端已有封面，如需更换可点击上方按钮重新选择
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {(() => {
                      const hasCover = Boolean(pubCoverDataUrl || existingCloudCoverUrl);
                      const lastPubHash =
                        cloudVersions[0]?.contentHash ||
                        lastPublishedHashByDir[selectedGame.dir] ||
                        "";
                      const isUnchanged = Boolean(
                        lastPubHash && localContentHash && lastPubHash === localContentHash,
                      );
                      const publishDisabled =
                        publishing ||
                        hashingDir ||
                        !selectedGame.hasIndex ||
                        !hasCover ||
                        isUnchanged;
                      const publishTitle = !selectedGame.hasIndex
                        ? selectedGame.projectType === "node"
                          ? "Node 项目需先构建生成 dist/index.html 后再发布"
                          : "缺少入口文件 index.html"
                        : !hasCover
                          ? "首次发布请先上传游戏封面图片"
                          : isUnchanged
                            ? "当前待发布静态文件 Hash 与上次已发布版本一致，更新代码（Node 项目需重新构建 dist）后自动解锁发布"
                            : undefined;
                      return (
                        <div className="gs-publish-bar">
                          <button
                            type="button"
                            className="gs-btn gs-btn-secondary"
                            onClick={() => void handleScan()}
                            disabled={scanning || !selectedGame.hasIndex}
                          >
                            <ShieldAlertIcon size={14} />
                            <span>{scanning ? "正在查毒..." : "仅执行安全查毒"}</span>
                          </button>
                          <button
                            type="button"
                            className="gs-btn gs-btn-primary"
                            onClick={() => void handlePublish()}
                            disabled={publishDisabled}
                            title={publishTitle}
                          >
                            <span>
                              {publishing
                                ? `发布中 ${publishProgress?.percent ?? 0}%...`
                                : hashingDir
                                  ? "检测变更中..."
                                  : isUnchanged
                                    ? "已是最新（无改动）"
                                    : "发布"}
                            </span>
                          </button>
                        </div>
                      );
                    })()}

                    {publishing && publishProgress && (
                      <div className="gs-progress-card" role="status" aria-live="polite">
                        <div className="gs-progress-head">
                          <strong>{publishProgress.message || "正在处理..."}</strong>
                          <span>{publishProgress.percent}%</span>
                        </div>
                        <div className="gs-progress-track">
                          <div
                            className="gs-progress-fill"
                            style={{ width: `${Math.max(3, Math.min(100, publishProgress.percent))}%` }}
                          />
                        </div>
                        <div className="gs-progress-meta">
                          {publishProgress.totalBytes ? (
                            <span>
                              已传 {formatSize(publishProgress.uploadedBytes || 0)} /{" "}
                              {formatSize(publishProgress.totalBytes)}
                            </span>
                          ) : null}
                          {publishProgress.speedBps ? (
                            <span>速率 {formatSize(publishProgress.speedBps)}/s</span>
                          ) : null}
                          {publishProgress.totalParts ? (
                            <span>
                              分片 {publishProgress.completedParts || 0} /{" "}
                              {publishProgress.totalParts}
                              {publishProgress.concurrency ? ` · ${publishProgress.concurrency} 并发` : ""}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    )}

                    {packResult && (
                      <div className="gs-alert info">
                        <div className="gs-alert-title">
                          <strong>标准 ZIP 打包完成：{packResult.fileName}</strong>
                          <span>
                            {packResult.fileCount} 文件 · {formatSize(packResult.zipSize)}
                          </span>
                        </div>
                        <div className="gs-hash-lines">
                          <code>
                            打包来源:{" "}
                            {packResult.projectType === "node"
                              ? `Node 项目 (dist/ · ${packResult.sourceDir || ""})`
                              : `纯 HTML 项目 (${packResult.sourceDir || ""})`}
                          </code>
                          <code>Archive SHA-256: {packResult.archiveSha256}</code>
                          <code>Content Hash:    {packResult.contentHash}</code>
                          <code>输出路径:         {packResult.zipPath}</code>
                        </div>
                      </div>
                    )}

                    {publishResult && (
                      <div className={`gs-alert ${publishResult.ok ? "ok" : "danger"}`}>
                        <div className="gs-alert-title">
                          <strong>
                            {publishResult.ok
                              ? publishResult.asyncPublish || publishResult.reviewStatus === "pending"
                                ? `v${publishResult.version} 发布成功（云端后台正在同步 S3 并自动审核上架）`
                                : `v${publishResult.version} 发布成功（AI Hash 自动审核通过）`
                              : `发布未通过：${publishResult.error || publishResult.reviewStatus}`}
                          </strong>
                          {publishResult.storageMode && (
                            <span>存储引擎：{publishResult.storageMode}</span>
                          )}
                        </div>
                        {publishResult.playUrl && (
                          <div className="gs-hash-lines">
                            <code>手机/浏览器直玩：{publishResult.playUrl}</code>
                            {publishResult.archiveUrl && (
                              <code>AWS S3 归档：{publishResult.archiveUrl}</code>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* Tab 2: 云端版本迭代记录 */}
              {activeTab === "releases" && (
                <div className="gs-tab-content">
                  <section className="gs-card">
                    <div className="gs-card-head">
                      <div>
                        <h4>云端发布与版本迭代记录（{pubSlug}）</h4>
                        <p>每次发布均独立保留版本号、更新日志、SHA-256 哈希与 AI 审核结论</p>
                      </div>
                      <button
                        type="button"
                        className="gs-btn gs-btn-primary"
                        onClick={() => setActiveTab("publish")}
                      >
                        <PlusIcon size={14} />
                        <span>发布新版本（v{pubVersion}）</span>
                      </button>
                    </div>

                    {cloudVersions.length === 0 ? (
                      <div className="gs-preview-placeholder">
                        <HistoryIcon size={26} />
                        <div>
                          暂无云端版本记录。完成开发测试后，切换到「查毒与发布」发布首个版本。
                        </div>
                      </div>
                    ) : (
                      <div className="gs-release-list">
                        {cloudVersions.map((v, index) => (
                          <div key={v.id} className="gs-release-row">
                            <div className="gs-release-main">
                              <div className="gs-release-head">
                                <strong>v{v.version}</strong>
                                {index === 0 && <span className="gs-tag ok">最新</span>}
                                <span
                                  className={`gs-tag ${v.reviewStatus === "approved" ? "ok" : "warn"}`}
                                >
                                  {v.reviewStatus === "approved"
                                    ? v.autoApproved
                                      ? "AI Hash 自动过审"
                                      : "人工审核通过"
                                    : v.reviewStatus === "pending"
                                      ? "后台同步/审核中"
                                      : v.reviewStatus}
                                </span>
                                <span className="gs-label-muted">{formatTime(v.createdAt)}</span>
                              </div>
                              {v.releaseNotes && (
                                <div className="gs-release-notes">{v.releaseNotes}</div>
                              )}
                              <div className="gs-release-meta">
                                <code>ZIP SHA: {v.archiveSha256.slice(0, 18)}…</code>
                                <code>Content: {v.contentHash.slice(0, 18)}…</code>
                                <span>
                                  {v.fileCount} 文件 · {formatSize(v.zipBytes)}
                                </span>
                              </div>
                            </div>
                            <div className="gs-release-actions">
                              {v.playUrl && (
                                <button
                                  type="button"
                                  className="gs-btn gs-btn-ghost"
                                  onClick={() => copyText(v.playUrl, "直玩链接")}
                                >
                                  <CopyIcon size={13} />
                                  <span>直玩链接</span>
                                </button>
                              )}
                              {v.archiveUrl && (
                                <button
                                  type="button"
                                  className="gs-btn gs-btn-ghost"
                                  onClick={() => copyText(v.archiveUrl, "S3 归档链接")}
                                >
                                  <CopyIcon size={13} />
                                  <span>S3 ZIP</span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
