import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirm, open } from "@tauri-apps/plugin-dialog";
import { QRCodeSVG } from "qrcode.react";
import {
  agentOf,
  type AgentId,
  type AgentInfo,
  type CloudGameItem,
  type CloudGameVersion,
  type Command,
  type GamePackResult,
  type GamePublishResult,
  type GameScanResult,
  type LocalGameProject,
  type ManagedGamesState,
  type State,
} from "@codexhud/contracts";
import {
  CheckIcon,
  CopyIcon,
  ExternalWindowIcon,
  FolderIcon,
  GamepadIcon,
  HistoryIcon,
  KeyboardIcon,
  MessageSquareIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  ShieldAlertIcon,
  SmartphoneIcon,
  TrashIcon,
  UsersIcon,
  ZapIcon,
} from "../icons";

type CallLocal = <T>(command: Command) => Promise<T>;
type StudioTab = "dev" | "publish" | "releases";
type DevMode = "single" | "group";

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

const DEV_PROMPT_PRESETS = [
  {
    id: "bootstrap",
    label: "构建 3D 玩法",
    build: (g: LocalGameProject) =>
      `我正在开发 Three.js 网页游戏「${g.name}」（目录：${g.dir}）。请先检查目录文件；如果还没有完整入口则创建 index.html 与核心逻辑，实现流畅的 3D 场景、光照、角色控制（支持 PC 键盘 W/A/S/D、方向键、Q/E/R/T 技能与 Space 跳跃）及完整得分循环。`,
  },
  {
    id: "visuals",
    label: "强化光影特效",
    build: (g: LocalGameProject) =>
      `请优化 Three.js 游戏「${g.name}」（${g.dir}）的 3D 画面表现：改进材质与阴影、添加粒子特效、相机跟随平滑度、HUD 视觉与音效反馈，保证 60fps 流畅运行。`,
  },
  {
    id: "controls",
    label: "适配手机手柄",
    build: (g: LocalGameProject) =>
      `请检查 Three.js 游戏「${g.name}」（${g.dir}）的按键与视口适配：确保同时监听 KeyboardEvent 的 e.key 与 e.code（W/A/S/D、ArrowUp/Down/Left/Right、KeyQ/E/R/T、Space），并适配竖屏/横屏响应式画布，兼容手机端虚拟轮盘操控。`,
  },
  {
    id: "perf",
    label: "性能与离线化",
    build: (g: LocalGameProject) =>
      `请排查 Three.js 游戏「${g.name}」（${g.dir}）的内存泄漏、DrawCall 瓶颈与外部资源依赖，确保资源可离线打包并在桌面与移动端流畅运行。`,
  },
];

export function GameStudioPanel({
  state,
  callLocal,
  onRefreshState,
  onOpenAgentChat,
  onOpenAgentGroupChat,
  onOpenExistingSession,
  onOpenExistingGroup,
  onOpenLocalFolder,
  onNotify,
  onClose,
}: {
  state: State;
  callLocal: CallLocal;
  onRefreshState: () => void;
  onOpenAgentChat: (
    dir: string,
    agent: AgentId,
    model: string | undefined,
    prompt: string,
  ) => Promise<void>;
  onOpenAgentGroupChat: (
    dir: string,
    members: AgentId[],
    title: string,
    prompt: string,
  ) => Promise<void>;
  onOpenExistingSession: (sessionId: string) => void;
  onOpenExistingGroup: (groupId: string) => void;
  onOpenLocalFolder: (dir: string) => void;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  onClose: () => void;
}) {
  const [rootDir, setRootDir] = useState<string>("");
  const [games, setGames] = useState<LocalGameProject[]>([]);
  const [cloudGames, setCloudGames] = useState<CloudGameItem[]>([]);
  const [selectedDir, setSelectedDir] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<StudioTab>("dev");
  const [loading, setLoading] = useState(false);

  // 新建游戏弹窗折叠态
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newTemplate, setNewTemplate] = useState<"threejs-arena" | "threejs-blank">(
    "threejs-arena",
  );

  // 解析任意内置或自定义 Agent 的展示信息
  const resolveAgentMeta = useCallback((id: AgentId) => {
    const meta = agentOf(id);
    return { name: meta.name, color: meta.color };
  }, []);

  // 多 Agent 协作开发选择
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

  const [devMode, setDevMode] = useState<DevMode>("single");
  const [devAgent, setDevAgent] = useState<AgentId>(defaultAgentId);
  const [devModel, setDevModel] = useState<string>("");
  const [groupAgents, setGroupAgents] = useState<AgentId[]>([]);

  useEffect(() => {
    if (!availableAgents.some((a) => a.id === devAgent) && defaultAgentId) {
      setDevAgent(defaultAgentId);
    }
  }, [availableAgents, devAgent, defaultAgentId]);

  const devAgentInfo = useMemo(
    () => availableAgents.find((a) => a.id === devAgent),
    [availableAgents, devAgent],
  );

  useEffect(() => {
    const models = devAgentInfo?.models || [];
    if (!models.length) {
      setDevModel("");
      return;
    }
    if (!models.some((m) => m.id === devModel)) {
      setDevModel(models[0]?.id || "");
    }
  }, [devAgentInfo, devModel]);

  // 预览与键盘测试
  const [previewInfo, setPreviewInfo] = useState<{
    dir: string;
    previewUrl: string;
    lanPreviewUrl?: string;
  } | null>(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // 安全审计 / 打包 / 发布与版本迭代（支持任意 Agent）
  const [auditAgent, setAuditAgent] = useState<AgentId>(defaultAgentId);
  const [auditModel, setAuditModel] = useState<string>("");
  const [useAgentAudit, setUseAgentAudit] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<GameScanResult | null>(null);

  const auditAgentInfo = useMemo(
    () => availableAgents.find((a) => a.id === auditAgent),
    [availableAgents, auditAgent],
  );

  useEffect(() => {
    if (!availableAgents.some((a) => a.id === auditAgent) && defaultAgentId) {
      setAuditAgent(defaultAgentId);
    }
  }, [availableAgents, auditAgent, defaultAgentId]);

  useEffect(() => {
    const models = auditAgentInfo?.models || [];
    if (!models.length) {
      setAuditModel("");
      return;
    }
    if (!models.some((m) => m.id === auditModel)) {
      setAuditModel(models[0]?.id || "");
    }
  }, [auditAgentInfo, auditModel]);

  const [packing, setPacking] = useState(false);
  const [packResult, setPackResult] = useState<GamePackResult | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishResult, setPublishResult] = useState<GamePublishResult | null>(null);

  const [pubVersion, setPubVersion] = useState("1.0.0");
  const [pubName, setPubName] = useState("");
  const [pubSlug, setPubSlug] = useState("");
  const [pubDesc, setPubDesc] = useState("");
  const [pubNotes, setPubNotes] = useState("");
  const [cloudVersions, setCloudVersions] = useState<CloudGameVersion[]>([]);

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

  // 关联到当前游戏目录的所有已有会话和群聊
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
      .slice(0, 8);
  }, [linkedWorkspace, state.sessions]);

  const linkedGroups = useMemo(() => {
    if (!linkedWorkspace) return [];
    return state.groups
      .filter((g) => g.workspace === linkedWorkspace.id && !g.archived)
      .slice(0, 6);
  }, [linkedWorkspace, state.groups]);

  const refreshGames = useCallback(async () => {
    setLoading(true);
    try {
      const res = await callLocal<ManagedGamesState>({ method: "games.list" });
      setRootDir(res.rootDir || "");
      const list = res.games || [];
      setGames(list);
      setSelectedDir((prev) => {
        if (prev && list.some((g) => g.dir === prev)) return prev;
        return list[0]?.dir || "";
      });
    } catch (err) {
      onNotify(
        `加载游戏工作目录失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setLoading(false);
    }
  }, [callLocal, onNotify]);

  const refreshCloudGames = useCallback(async () => {
    try {
      const res = await callLocal<{ games: CloudGameItem[] }>({
        method: "games.cloudList",
        mine: Boolean(state.cloud?.signedIn),
      });
      setCloudGames(res.games || []);
    } catch {
      // 未登录或云端离线时静默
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

    const matchedCloud = cloudGames.find((c) => c.slug === selectedGame.slug);
    if (matchedCloud?.latestVersion) {
      setPubVersion(bumpSemver(matchedCloud.latestVersion, "patch"));
    } else {
      setPubVersion(selectedGame.version || "1.0.0");
    }

    let cancelled = false;
    callLocal<{ versions?: CloudGameVersion[] }>({
      method: "games.cloudDetail",
      slug: selectedGame.slug,
    })
      .then((detail) => {
        if (cancelled) return;
        const vers = detail.versions || [];
        setCloudVersions(vers);
        if (vers.length > 0 && vers[0]?.version) {
          setPubVersion(bumpSemver(vers[0].version, "patch"));
        }
      })
      .catch(() => {
        if (!cancelled) setCloudVersions([]);
      });
    return () => {
      cancelled = true;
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
      setRootDir(next.rootDir);
      setGames(next.games);
      onNotify(`默认游戏工作根目录已更新为：${shortenPath(next.rootDir)}`, "success");
    } catch (err) {
      onNotify(
        `更新游戏工作根目录失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleAddExistingDirectory() {
    try {
      const picked = await open({
        directory: true,
        multiple: false,
        title: "添加游戏开发目录到游戏管理",
      });
      if (typeof picked !== "string") return;
      const res = await callLocal<{
        game: LocalGameProject;
        state: ManagedGamesState;
      }>({
        method: "games.add",
        dir: picked,
      });
      setRootDir(res.state.rootDir);
      setGames(res.state.games);
      setSelectedDir(res.game.dir);
      onRefreshState();
      onNotify(`已添加「${res.game.name}」到游戏管理，现已解锁开发预览与发布管理功能`, "success");
    } catch (err) {
      onNotify(
        `添加游戏目录失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleRemoveGameDirectory(game: LocalGameProject) {
    const ok = await confirm(
      `确定将「${game.name}」从游戏管理列表移除吗？\n\n仅取消纳管并关闭该目录的发布管理功能，不会删除磁盘上的任何文件。`,
      { title: "移出游戏管理", kind: "warning" },
    );
    if (!ok) return;
    try {
      const next = await callLocal<ManagedGamesState>({
        method: "games.remove",
        dir: game.dir,
      });
      if (previewInfo?.dir === game.dir) setPreviewInfo(null);
      setGames(next.games);
      setSelectedDir((prev) =>
        prev === game.dir ? next.games[0]?.dir || "" : prev,
      );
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
      setRootDir(res.state.rootDir);
      setGames(res.state.games);
      setSelectedDir(res.game.dir);
      onRefreshState();
      onNotify(`已在独立工作目录创建 Three.js 游戏「${res.game.name}」`, "success");
    } catch (err) {
      onNotify(
        `创建失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleStartPreview(game: LocalGameProject) {
    try {
      const info = await callLocal<{
        dir: string;
        port: number;
        previewUrl: string;
        lanPreviewUrl?: string;
      }>({ method: "games.preview.start", dir: game.dir });
      setPreviewInfo(info);
      setTimeout(() => iframeRef.current?.focus(), 160);
    } catch (err) {
      onNotify(
        `启动预览失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    }
  }

  async function handleStopPreview() {
    if (!previewInfo) return;
    try {
      await callLocal({ method: "games.preview.stop", dir: previewInfo.dir });
    } catch {
      // ignore
    }
    setPreviewInfo(null);
    setPreviewExpanded(false);
  }

  async function handleStartDevWithPrompt(prompt: string) {
    if (!selectedGame) return;
    if (devMode === "group") {
      const members =
        groupAgents.length >= 2
          ? groupAgents
          : availableAgents
              .filter((a) => a.installed)
              .slice(0, 2)
              .map((a) => a.id);
      if (members.length < 2) {
        onNotify("请至少勾选 2 个 Agent 来创建多 Agent 协作群聊", "error");
        return;
      }
      await onOpenAgentGroupChat(
        selectedGame.dir,
        members,
        `${selectedGame.name} · 协作开发`,
        prompt,
      );
      return;
    }
    await onOpenAgentChat(
      selectedGame.dir,
      devAgent,
      devModel || undefined,
      prompt,
    );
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

  async function handlePack() {
    if (!selectedGame) return;
    setPacking(true);
    setPackResult(null);
    try {
      const res = await callLocal<GamePackResult>({
        method: "games.pack",
        dir: selectedGame.dir,
        slug: pubSlug.trim() || selectedGame.slug,
        name: pubName.trim() || selectedGame.name,
        version: pubVersion.trim() || "1.0.0",
      });
      setPackResult(res);
      onNotify(`已打包标准游戏包：${res.fileName}`, "success");
    } catch (err) {
      onNotify(
        `打包失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setPacking(false);
    }
  }

  async function handlePublish() {
    if (!selectedGame) return;
    if (!pubSlug.trim() || !pubVersion.trim()) {
      onNotify("请填写游戏 Slug 和版本号（例如 1.0.0）", "error");
      return;
    }
    setPublishing(true);
    setPublishResult(null);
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
      });
      setPublishResult(res);
      if (res.scan) setScanResult(res.scan);
      if (res.pack) setPackResult(res.pack);
      if (res.ok) {
        onNotify(
          `发布成功！v${res.version} 已上传 AWS S3 并通过 AI Hash 自动审核`,
          "success",
        );
        setPubNotes("");
        await refreshCloudGames();
        const detail = await callLocal<{ versions?: CloudGameVersion[] }>({
          method: "games.cloudDetail",
          slug: res.slug,
        }).catch(() => ({ versions: [] }));
        setCloudVersions(detail.versions || []);
        setPubVersion(bumpSemver(res.version, "patch"));
      } else {
        onNotify(res.error || "发布被拦截或审核未通过", "error");
      }
    } catch (err) {
      onNotify(
        `发布失败：${err instanceof Error ? err.message : String(err)}`,
        "error",
      );
    } finally {
      setPublishing(false);
    }
  }

  function copyText(text: string, label: string) {
    navigator.clipboard
      ?.writeText(text)
      .then(() => onNotify(`已复制${label}`, "success"))
      .catch(() => onNotify("复制失败", "error"));
  }

  const toggleGroupAgent = (id: AgentId) => {
    setGroupAgents((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  return (
    <div className="gs-root">
      {/* 顶部栏 */}
      <header className="gs-topbar">
        <div className="gs-topbar-title">
          <span className="gs-brand-icon">
            <GamepadIcon size={18} />
          </span>
          <div>
            <h2>Three.js 游戏开发与发布管理</h2>
            <p>
              独立托管游戏工作目录 · 任意 Agent 单聊或群聊协作开发 · 本地查毒 · 标准 ZIP &amp; AWS S3 自动过审发布
            </p>
          </div>
        </div>
        <div className="gs-topbar-actions">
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
        {/* 左侧：独立游戏工作目录管理栏 */}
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
              <span>添加游戏目录</span>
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
                  点击上方「添加游戏目录」引入本机任意游戏目录，或点击「新建 Three.js」创建新项目。只有加入此列表的目录才拥有发布管理能力。
                </span>
              </div>
            ) : (
              filteredGames.map((g) => {
                const cloudMatch = cloudGames.find((c) => c.slug === g.slug);
                const isRunning = previewInfo?.dir === g.dir;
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
                      <span className="gs-project-name">
                        {isRunning && <span className="gs-live-dot" title="预览运行中" />}
                        {g.name}
                      </span>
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
                        {g.source === "created" ? "工坊新建" : "已添加目录"}
                      </span>
                      {!g.hasIndex && <span className="gs-tag warn">待生成入口</span>}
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

        {/* 右侧：游戏工作区详情 */}
        <main className="gs-main">
          {!selectedGame ? (
            <div className="gs-welcome">
              <div className="gs-welcome-icon">
                <GamepadIcon size={36} />
              </div>
              <h3>独立 Three.js 游戏管理工作台</h3>
              <p>
                此处与普通聊天项目、外部下载器目录完全解耦。只有显式添加到「游戏管理」的目录，才会启用 PC 键盘预览试玩、任意 Agent 安全查毒、标准 ZIP 打包及 AWS S3 版本迭代发布功能。
              </p>
              <div className="gs-welcome-actions">
                <button
                  type="button"
                  className="gs-btn gs-btn-primary"
                  onClick={() => void handleAddExistingDirectory()}
                >
                  <FolderIcon size={15} />
                  <span>添加已有游戏目录</span>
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
              {/* 项目 Header 与三级导航 Tab */}
              <div className="gs-project-header">
                <div className="gs-project-header-info">
                  <div className="gs-project-header-title">
                    <h3>{selectedGame.name}</h3>
                    <span className="gs-pill-slug">{selectedGame.slug}</span>
                    {!selectedGame.hasIndex && (
                      <span className="gs-tag warn">缺少 index.html</span>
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

                <div className="gs-tabs" role="tablist">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "dev"}
                    className={activeTab === "dev" ? "active" : ""}
                    onClick={() => setActiveTab("dev")}
                  >
                    <KeyboardIcon size={14} />
                    <span>开发与试玩</span>
                  </button>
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

              {/* Tab 1: 多 Agent 开发协作 + PC 键盘试玩预览 */}
              {activeTab === "dev" && (
                <div className="gs-tab-content">
                  <section className="gs-card">
                    <div className="gs-card-head">
                      <div>
                        <h4>多 Agent 协作开发</h4>
                        <p>支持任意已启用的内置/自定义 Agent 单聊开发，或组建多 Agent 群聊同步推进</p>
                      </div>
                      <div className="gs-segmented">
                        <button
                          type="button"
                          className={devMode === "single" ? "active" : ""}
                          onClick={() => setDevMode("single")}
                        >
                          <MessageSquareIcon size={13} />
                          <span>单 Agent</span>
                        </button>
                        <button
                          type="button"
                          className={devMode === "group" ? "active" : ""}
                          onClick={() => setDevMode("group")}
                        >
                          <UsersIcon size={13} />
                          <span>多 Agent 群聊</span>
                        </button>
                      </div>
                    </div>

                    {devMode === "single" ? (
                      <div className="gs-agent-picker-row">
                        <div className="gs-agent-chips">
                          {availableAgents.map((a) => {
                            const meta = resolveAgentMeta(a.id);
                            const selected = devAgent === a.id;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                className={`gs-agent-chip ${selected ? "active" : ""} ${!a.installed ? "dim" : ""}`}
                                onClick={() => setDevAgent(a.id)}
                                title={a.installed ? `${meta.name}（已安装）` : `${meta.name}（未检测到 CLI）`}
                              >
                                <span
                                  className="gs-agent-dot"
                                  style={{ background: meta.color }}
                                />
                                <span>{meta.name}</span>
                              </button>
                            );
                          })}
                        </div>
                        <div className="gs-agent-launch-bar">
                          {devAgentInfo?.models && devAgentInfo.models.length > 0 && (
                            <select
                              value={devModel}
                              onChange={(e) => setDevModel(e.target.value)}
                              className="gs-model-select"
                            >
                              {devAgentInfo.models.map((m) => (
                                <option key={m.id} value={m.id}>
                                  {m.label || m.id}
                                </option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            className="gs-btn gs-btn-primary"
                            onClick={() =>
                              void handleStartDevWithPrompt(
                                DEV_PROMPT_PRESETS[0]!.build(selectedGame),
                              )
                            }
                          >
                            <ZapIcon size={14} />
                            <span>使用 {resolveAgentMeta(devAgent).name} 开始开发</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="gs-agent-picker-row">
                        <div className="gs-agent-chips">
                          {availableAgents.map((a) => {
                            const meta = resolveAgentMeta(a.id);
                            const checked = groupAgents.includes(a.id);
                            return (
                              <button
                                key={a.id}
                                type="button"
                                className={`gs-agent-chip ${checked ? "active" : ""} ${!a.installed ? "dim" : ""}`}
                                onClick={() => toggleGroupAgent(a.id)}
                              >
                                <span
                                  className="gs-agent-dot"
                                  style={{ background: meta.color }}
                                />
                                <span>{meta.name}</span>
                                {checked && <CheckIcon size={12} />}
                              </button>
                            );
                          })}
                        </div>
                        <div className="gs-agent-launch-bar">
                          <span className="gs-label-muted">
                            已选 {groupAgents.length} 个 Agent（至少选 2 个）
                          </span>
                          <button
                            type="button"
                            className="gs-btn gs-btn-primary"
                            disabled={groupAgents.length < 2}
                            onClick={() =>
                              void handleStartDevWithPrompt(
                                DEV_PROMPT_PRESETS[0]!.build(selectedGame),
                              )
                            }
                          >
                            <UsersIcon size={14} />
                            <span>创建多 Agent 协作开发群聊</span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* 快捷任务模板 */}
                    <div className="gs-presets-row">
                      <span className="gs-label-muted">快捷任务：</span>
                      {DEV_PROMPT_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="gs-preset-pill"
                          onClick={() =>
                            void handleStartDevWithPrompt(preset.build(selectedGame))
                          }
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    {/* 当前游戏目录已关联的历史会话 */}
                    {(linkedSessions.length > 0 || linkedGroups.length > 0) && (
                      <div className="gs-linked-sessions">
                        <span className="gs-label-muted">继续已有开发会话：</span>
                        {linkedGroups.map((grp) => (
                          <button
                            key={grp.id}
                            type="button"
                            className="gs-session-pill"
                            onClick={() => onOpenExistingGroup(grp.id)}
                          >
                            <UsersIcon size={12} />
                            <span>{grp.title}</span>
                          </button>
                        ))}
                        {linkedSessions.map((sess) => {
                          const meta = agentOf(sess.agent);
                          return (
                            <button
                              key={sess.id}
                              type="button"
                              className="gs-session-pill"
                              onClick={() => onOpenExistingSession(sess.id)}
                            >
                              <span
                                className="gs-agent-dot"
                                style={{ background: meta.color }}
                              />
                              <span>
                                {meta.name} · {sess.title}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* PC 键盘试玩预览 + 局域网手机扫码 */}
                  <section className={`gs-card ${previewExpanded ? "gs-preview-expanded" : ""}`}>
                    <div className="gs-card-head">
                      <div>
                        <h4>PC 键盘实机试玩预览</h4>
                        <p>
                          点击游戏画布即可响应 PC 键盘（W/A/S/D、方向键、Q/E/R/T、Space），同时提供局域网地址供手机虚拟轮盘联调
                        </p>
                      </div>
                      <div className="gs-inline-actions">
                        {previewInfo?.dir === selectedGame.dir ? (
                          <>
                            {previewInfo.lanPreviewUrl && (
                              <button
                                type="button"
                                className={`gs-btn ${showQr ? "gs-btn-active" : "gs-btn-secondary"}`}
                                onClick={() => setShowQr((v) => !v)}
                              >
                                <SmartphoneIcon size={14} />
                                <span>手机扫码试玩</span>
                              </button>
                            )}
                            <button
                              type="button"
                              className="gs-btn gs-btn-secondary"
                              onClick={() => {
                                if (iframeRef.current) {
                                  iframeRef.current.src = `${previewInfo.previewUrl}?t=${Date.now()}`;
                                  iframeRef.current.focus();
                                }
                              }}
                            >
                              <RefreshIcon size={14} />
                              <span>重载</span>
                            </button>
                            <button
                              type="button"
                              className="gs-btn gs-btn-secondary"
                              onClick={() => setPreviewExpanded((v) => !v)}
                            >
                              {previewExpanded ? "退出放大" : "大屏试玩"}
                            </button>
                            <button
                              type="button"
                              className="gs-btn gs-btn-danger"
                              onClick={() => void handleStopPreview()}
                            >
                              停止预览
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="gs-btn gs-btn-primary"
                            disabled={!selectedGame.hasIndex}
                            onClick={() => void handleStartPreview(selectedGame)}
                          >
                            <GamepadIcon size={14} />
                            <span>
                              {selectedGame.hasIndex ? "启动本地试玩预览" : "缺少 index.html，请先用 Agent 生成"}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>

                    {previewInfo?.dir === selectedGame.dir ? (
                      <>
                        {showQr && previewInfo.lanPreviewUrl && (
                          <div className="gs-lan-qr-card">
                            <div className="gs-qr-wrap">
                              <QRCodeSVG value={previewInfo.lanPreviewUrl} size={96} />
                            </div>
                            <div className="gs-lan-qr-info">
                              <strong>同局域网手机端直玩地址</strong>
                              <code>{previewInfo.lanPreviewUrl}</code>
                              <div className="gs-inline-actions">
                                <button
                                  type="button"
                                  className="gs-btn gs-btn-secondary"
                                  onClick={() =>
                                    copyText(previewInfo.lanPreviewUrl!, "局域网试玩链接")
                                  }
                                >
                                  <CopyIcon size={13} />
                                  <span>复制链接</span>
                                </button>
                                <span className="gs-label-muted">
                                  也可在 CodexHUD 手机 App「游戏」Tab 直接点击试玩
                                </span>
                              </div>
                            </div>
                          </div>
                        )}
                        <iframe
                          ref={iframeRef}
                          src={previewInfo.previewUrl}
                          title={selectedGame.name}
                          className="gs-iframe"
                          allow="fullscreen; autoplay; gamepad"
                        />
                      </>
                    ) : (
                      <div className="gs-preview-placeholder">
                        <KeyboardIcon size={28} />
                        <div>
                          {selectedGame.hasIndex
                            ? "点击右上角「启动本地试玩预览」，即可直接用 PC 键盘实机测试 Three.js 游戏。"
                            : "当前目录尚未发现 index.html。请在上方任选一个 Agent 点击「构建 3D 玩法」开始开发。"}
                        </div>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {/* Tab 2: 查毒审计 + 标准打包 + AWS S3 发布 */}
              {activeTab === "publish" && (
                <div className="gs-tab-content">
                  <div className="gs-pipeline-steps">
                    <div className={`gs-step ${scanResult ? (scanResult.safe ? "done" : "fail") : ""}`}>
                      <span>1</span>
                      <div>
                        <strong>本地 Agent 查毒</strong>
                        <small>静态规则 + 任选 Agent 复核</small>
                      </div>
                    </div>
                    <div className={`gs-step ${packResult ? "done" : ""}`}>
                      <span>2</span>
                      <div>
                        <strong>打包标准 ZIP &amp; Hash</strong>
                        <small>codexhud-game-v1 + SHA-256</small>
                      </div>
                    </div>
                    <div className={`gs-step ${publishResult ? (publishResult.ok ? "done" : "fail") : ""}`}>
                      <span>3</span>
                      <div>
                        <strong>上传 AWS S3 &amp; 自动过审</strong>
                        <small>云端 AI 核验 Hash 防篡改</small>
                      </div>
                    </div>
                  </div>

                  {/* 安全查毒配置 */}
                  <section className="gs-card">
                    <div className="gs-card-head">
                      <div>
                        <h4>第一步：发布前本地 Agent 自动安全查毒</h4>
                        <p>
                          自动扫描挖矿、Cookie/凭证窃取、隐藏 iframe、Shell 注入等恶意代码，并可任选任意已安装 Agent 深度复核
                        </p>
                      </div>
                      <label className="gs-toggle-label">
                        <input
                          type="checkbox"
                          checked={useAgentAudit}
                          onChange={(e) => setUseAgentAudit(e.target.checked)}
                        />
                        <span>启用 Agent 深度复核</span>
                      </label>
                    </div>

                    {useAgentAudit && (
                      <div className="gs-form-grid">
                        <label className="gs-field">
                          <span>选择查毒 Agent（支持全部已配置 Agent）</span>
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
                          <span>查毒模型（可选）</span>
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
                              ? "安全查毒通过，可以安全打包发布"
                              : "检测到高危病毒/恶意代码，已拦截发布"}
                          </strong>
                          <span>
                            已扫描 {scanResult.checkedFiles} 个文件
                            {scanResult.agentUsed ? ` · 复核 Agent: ${resolveAgentMeta(scanResult.agentUsed as AgentId).name}` : ""}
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
                            onClick={() =>
                              void onOpenAgentChat(
                                selectedGame.dir,
                                auditAgent,
                                auditModel || undefined,
                                scanResult.fixPrompt!,
                              )
                            }
                          >
                            一键交给 {resolveAgentMeta(auditAgent).name} 清除病毒代码
                          </button>
                        )}
                      </div>
                    )}
                  </section>

                  {/* 打包与发布表单 */}
                  <section className="gs-card">
                    <div className="gs-card-head">
                      <div>
                        <h4>第二步：打包与云端发布配置（AWS S3 + 版本迭代）</h4>
                        <p>
                          {state.cloud?.signedIn
                            ? `已登录云端账号（${state.cloud.accountLabel || state.cloud.url}），发布后自动生成手机端直玩地址`
                            : "尚未登录云端账号：当前仅可使用本地打包 ZIP，登录云端后即可上传 AWS S3"}
                        </p>
                      </div>
                    </div>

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
                        className="gs-btn gs-btn-secondary"
                        onClick={() => void handlePack()}
                        disabled={packing || !selectedGame.hasIndex}
                      >
                        <span>{packing ? "打包中..." : "仅打包标准 ZIP"}</span>
                      </button>
                      <button
                        type="button"
                        className="gs-btn gs-btn-primary"
                        onClick={() => void handlePublish()}
                        disabled={publishing || !selectedGame.hasIndex}
                      >
                        <span>
                          {publishing
                            ? "查毒打包并上传 AWS S3 中..."
                            : "查毒 → 打包 Hash → 发布到云端 S3"}
                        </span>
                      </button>
                    </div>

                    {packResult && (
                      <div className="gs-alert info">
                        <div className="gs-alert-title">
                          <strong>标准 ZIP 打包完成：{packResult.fileName}</strong>
                          <span>
                            {packResult.fileCount} 文件 · {formatSize(packResult.zipSize)}
                          </span>
                        </div>
                        <div className="gs-hash-lines">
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
                              ? `v${publishResult.version} 发布成功（AI Hash 自动审核通过）`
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

              {/* Tab 3: 云端版本迭代记录 */}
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
                                <span className={`gs-tag ${v.reviewStatus === "approved" ? "ok" : "warn"}`}>
                                  {v.reviewStatus === "approved"
                                    ? v.autoApproved
                                      ? "AI Hash 自动过审"
                                      : "人工审核通过"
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
