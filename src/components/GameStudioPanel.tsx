import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AgentId,
  CloudGameItem,
  CloudGameVersion,
  Command,
  GamePackResult,
  GamePublishResult,
  GameScanResult,
  LocalGameProject,
  State,
} from "@codexhud/contracts";

type CallLocal = <T>(command: Command) => Promise<T>;

function bumpPatchVersion(ver: string): string {
  const m = ver.trim().match(/^(\d+)\.(\d+)\.(\d+)(.*)$/);
  if (!m) return "1.0.1";
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}${m[4] || ""}`;
}

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function GameStudioPanel({
  state,
  callLocal,
  onOpenAgentChat,
  onNotify,
  onClose,
}: {
  state: State;
  callLocal: CallLocal;
  onOpenAgentChat: (dir: string, agent: AgentId, prompt: string) => Promise<void>;
  onNotify: (msg: string) => void;
  onClose: () => void;
}) {
  const [games, setGames] = useState<LocalGameProject[]>([]);
  const [cloudGames, setCloudGames] = useState<CloudGameItem[]>([]);
  const [selectedDir, setSelectedDir] = useState<string>("");
  const [sourceFilter, setSourceFilter] = useState<"all" | "studio" | "downloader" | "workspace">("all");
  const [loading, setLoading] = useState(false);

  // 新建游戏表单
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");

  // 预览与键盘测试
  const [previewInfo, setPreviewInfo] = useState<{
    dir: string;
    previewUrl: string;
    lanPreviewUrl?: string;
  } | null>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // 安全审计 / 打包 / 发布与版本迭代
  const [auditAgent, setAuditAgent] = useState<AgentId>("codex");
  const [useAgentAudit, setUseAgentAudit] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<GameScanResult | null>(null);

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

  const filteredGames = useMemo(
    () =>
      sourceFilter === "all"
        ? games
        : games.filter((g) => g.source === sourceFilter),
    [games, sourceFilter],
  );

  const refreshGames = useCallback(async () => {
    setLoading(true);
    try {
      const res = await callLocal<{ games: LocalGameProject[] }>({ method: "games.list" });
      const list = res.games || [];
      setGames(list);
      if (!selectedDir && list.length > 0) {
        setSelectedDir(list[0]!.dir);
      }
    } catch (err) {
      onNotify(`加载本地游戏失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [callLocal, onNotify, selectedDir]);

  const refreshCloudGames = useCallback(async () => {
    try {
      const res = await callLocal<{ games: CloudGameItem[] }>({
        method: "games.cloudList",
        mine: Boolean(state.cloud?.signedIn),
      });
      setCloudGames(res.games || []);
    } catch {
      // 未登录或云端离线时忽略
    }
  }, [callLocal, state.cloud?.signedIn]);

  useEffect(() => {
    void refreshGames();
    void refreshCloudGames();
  }, [refreshGames, refreshCloudGames]);

  // 切换选中游戏时同步表单并查询该游戏的云端版本迭代记录
  useEffect(() => {
    if (!selectedGame) return;
    setPubName(selectedGame.name);
    setPubSlug(selectedGame.slug);
    setScanResult(null);
    setPackResult(null);
    setPublishResult(null);

    const matchedCloud = cloudGames.find((c) => c.slug === selectedGame.slug);
    if (matchedCloud?.latestVersion) {
      setPubVersion(bumpPatchVersion(matchedCloud.latestVersion));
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
          setPubVersion(bumpPatchVersion(vers[0].version));
        }
      })
      .catch(() => {
        if (!cancelled) setCloudVersions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedGame, cloudGames, callLocal]);

  async function handleCreateGame() {
    if (!newName.trim()) {
      onNotify("请输入新游戏名称");
      return;
    }
    setCreating(true);
    try {
      const res = await callLocal<{ game: LocalGameProject }>({
        method: "games.create",
        name: newName.trim(),
        slug: newSlug.trim() || undefined,
        template: "threejs-arena",
      });
      setNewName("");
      setNewSlug("");
      await refreshGames();
      setSelectedDir(res.game.dir);
      onNotify(`已创建 Three.js 游戏「${res.game.name}」，并自动加入工作区`);
    } catch (err) {
      onNotify(`创建失败：${err instanceof Error ? err.message : String(err)}`);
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
      setTimeout(() => iframeRef.current?.focus(), 180);
    } catch (err) {
      onNotify(`启动预览失败：${err instanceof Error ? err.message : String(err)}`);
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
      });
      setScanResult(res);
      if (!res.safe) {
        onNotify(`安全扫描拦截：发现 ${res.findings.length} 项风险，请先清理后再发布`);
      } else {
        onNotify("安全扫描通过：未发现病毒或恶意代码");
      }
    } catch (err) {
      onNotify(`安全扫描失败：${err instanceof Error ? err.message : String(err)}`);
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
      onNotify(`已打包标准游戏包：${res.fileName}`);
    } catch (err) {
      onNotify(`打包失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPacking(false);
    }
  }

  async function handlePublish() {
    if (!selectedGame) return;
    if (!pubSlug.trim() || !pubVersion.trim()) {
      onNotify("请填写游戏 slug 和版本号（如 1.0.0）");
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
      });
      setPublishResult(res);
      if (res.scan) setScanResult(res.scan);
      if (res.pack) setPackResult(res.pack);
      if (res.ok) {
        onNotify(`发布成功！v${res.version} 已上传 AWS S3 并通过 AI Hash 自动审核`);
        setPubNotes("");
        await refreshCloudGames();
        const detail = await callLocal<{ versions?: CloudGameVersion[] }>({
          method: "games.cloudDetail",
          slug: res.slug,
        }).catch(() => ({ versions: [] }));
        setCloudVersions(detail.versions || []);
        setPubVersion(bumpPatchVersion(res.version));
      } else {
        onNotify(res.error || "发布被拦截或审核未通过");
      }
    } catch (err) {
      onNotify(`发布失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPublishing(false);
    }
  }

  return (
    <div className="game-studio-root">
      <header className="game-studio-header">
        <div>
          <h2>Three.js 游戏工坊</h2>
          <p>
            使用 Codex / Claude 编写 Three.js 游戏 · PC 键盘实机试玩 · 本地 Agent 查毒 · 打包哈希上传 AWS S3 · 版本迭代发布
          </p>
        </div>
        <div className="game-studio-header-actions">
          <button type="button" className="btn-secondary" onClick={() => void refreshGames()} disabled={loading}>
            {loading ? "刷新中..." : "刷新列表"}
          </button>
          <button type="button" className="btn-secondary" onClick={onClose}>
            返回聊天
          </button>
        </div>
      </header>

      <div className="game-studio-body">
        {/* 左侧：新建与本地游戏列表 */}
        <aside className="game-studio-sidebar">
          <div className="game-studio-card">
            <h3>新建 Three.js 游戏</h3>
            <input
              type="text"
              placeholder="游戏名称（如：霓虹空战）"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              placeholder="可选 slug（如：neon-sky）"
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleCreateGame()}
              disabled={creating}
            >
              {creating ? "创建中..." : "+ 创建 Three.js 模板项目"}
            </button>
          </div>

          <div className="game-studio-filter">
            {(
              [
                ["all", "全部"],
                ["studio", "工坊"],
                ["downloader", "已下载"],
                ["workspace", "工作区"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={sourceFilter === k ? "active" : ""}
                onClick={() => setSourceFilter(k)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="game-studio-list">
            {filteredGames.length === 0 ? (
              <div className="game-studio-empty">暂无游戏项目，点击上方新建或使用 web-game-downloader 下载。</div>
            ) : (
              filteredGames.map((g) => (
                <button
                  key={g.dir}
                  type="button"
                  className={`game-studio-item ${selectedDir === g.dir ? "active" : ""}`}
                  onClick={() => setSelectedDir(g.dir)}
                >
                  <div className="game-studio-item-title">
                    <span>{g.name}</span>
                    <span className="game-studio-badge">{g.source === "downloader" ? "下载" : g.source === "studio" ? "工坊" : "项目"}</span>
                  </div>
                  <div className="game-studio-item-meta">
                    {g.slug} · {g.fileCount} 文件 · {formatSize(g.totalBytes)}
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>

        {/* 右侧：试玩预览 + Agent 开发 + 查毒打包与版本发布 */}
        <main className="game-studio-main">
          {!selectedGame ? (
            <div className="game-studio-empty-main">请从左侧选择一个游戏或新建一个 Three.js 游戏项目。</div>
          ) : (
            <>
              <section className="game-studio-card">
                <div className="game-studio-toolbar">
                  <div>
                    <h3>{selectedGame.name}</h3>
                    <div className="game-studio-path">{selectedGame.dir}</div>
                  </div>
                  <div className="game-studio-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        void onOpenAgentChat(
                          selectedGame.dir,
                          "codex",
                          `我正在开发 Three.js 网页游戏「${selectedGame.name}」（目录：${selectedGame.dir}）。请先查看 index.html 与核心脚本，帮助我完善 3D 画面、PC 键盘操控（WASD/方向键/QERT/Space）与玩法体验。`,
                        )
                      }
                    >
                      用 Codex 开发
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() =>
                        void onOpenAgentChat(
                          selectedGame.dir,
                          "claude",
                          `我正在开发 Three.js 网页游戏「${selectedGame.name}」（目录：${selectedGame.dir}）。请先查看项目结构，帮我继续迭代 3D 玩法与键位交互。`,
                        )
                      }
                    >
                      用 Claude 开发
                    </button>
                    {previewInfo?.dir === selectedGame.dir ? (
                      <button type="button" className="btn-danger" onClick={() => void handleStopPreview()}>
                        停止预览
                      </button>
                    ) : (
                      <button type="button" className="btn-primary" onClick={() => void handleStartPreview(selectedGame)}>
                        启动 PC 键盘试玩
                      </button>
                    )}
                  </div>
                </div>

                {previewInfo?.dir === selectedGame.dir && (
                  <div className="game-studio-preview">
                    <div className="game-studio-preview-bar">
                      <span>点击游戏画面即可使用 PC 键盘（W/A/S/D、Q/E/R/T、Space、方向键）实机测试</span>
                      {previewInfo.lanPreviewUrl && (
                        <code>手机局域网直玩: {previewInfo.lanPreviewUrl}</code>
                      )}
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={() => {
                          if (iframeRef.current) {
                            iframeRef.current.src = previewInfo.previewUrl + "?t=" + Date.now();
                            iframeRef.current.focus();
                          }
                        }}
                      >
                        重载画面
                      </button>
                    </div>
                    <iframe
                      ref={iframeRef}
                      src={previewInfo.previewUrl}
                      title={selectedGame.name}
                      className="game-studio-iframe"
                      allow="fullscreen; autoplay; gamepad"
                    />
                  </div>
                )}
              </section>

              {/* 发布前查毒审计 + 打包 + AWS S3 版本迭代发布 */}
              <section className="game-studio-card">
                <h3>安全查毒 · 打包哈希 · 云端版本发布（AWS S3 + AI 自动审核）</h3>
                <div className="game-studio-grid">
                  <label>
                    <span>游戏 Slug</span>
                    <input value={pubSlug} onChange={(e) => setPubSlug(e.target.value)} placeholder="neon-sky" />
                  </label>
                  <label>
                    <span>游戏显示名称</span>
                    <input value={pubName} onChange={(e) => setPubName(e.target.value)} placeholder="霓虹空战" />
                  </label>
                  <label>
                    <span>发布版本号（支持迭代）</span>
                    <div className="game-studio-inline">
                      <input value={pubVersion} onChange={(e) => setPubVersion(e.target.value)} placeholder="1.0.0" />
                      <button type="button" className="btn-secondary" onClick={() => setPubVersion((v) => bumpPatchVersion(v))}>
                        +0.0.1
                      </button>
                    </div>
                  </label>
                  <label>
                    <span>本地查毒 Agent</span>
                    <div className="game-studio-inline">
                      <select value={auditAgent} onChange={(e) => setAuditAgent(e.target.value as AgentId)}>
                        <option value="codex">Codex</option>
                        <option value="claude">Claude Code</option>
                      </select>
                      <label className="game-studio-check">
                        <input
                          type="checkbox"
                          checked={useAgentAudit}
                          onChange={(e) => setUseAgentAudit(e.target.checked)}
                        />
                        <span>启用 Agent 深度复核</span>
                      </label>
                    </div>
                  </label>
                </div>

                <div className="game-studio-grid">
                  <label>
                    <span>游戏简介</span>
                    <input value={pubDesc} onChange={(e) => setPubDesc(e.target.value)} placeholder="Three.js 3D 动作游戏..." />
                  </label>
                  <label>
                    <span>本次版本更新日志（Release Notes）</span>
                    <input value={pubNotes} onChange={(e) => setPubNotes(e.target.value)} placeholder="例如：优化镜头与技能特效" />
                  </label>
                </div>

                <div className="game-studio-actions" style={{ marginTop: 12 }}>
                  <button type="button" className="btn-secondary" onClick={() => void handleScan()} disabled={scanning}>
                    {scanning ? "Agent 正在查毒..." : "1. 本地 Agent 安全查毒"}
                  </button>
                  <button type="button" className="btn-secondary" onClick={() => void handlePack()} disabled={packing}>
                    {packing ? "打包中..." : "2. 仅打包标准 ZIP"}
                  </button>
                  <button type="button" className="btn-primary" onClick={() => void handlePublish()} disabled={publishing}>
                    {publishing ? "查毒打包并上传 S3 中..." : "3. 查毒 + 打包 + 发布到云端 S3"}
                  </button>
                </div>

                {scanResult && (
                  <div className={`game-studio-alert ${scanResult.safe ? "ok" : "danger"}`}>
                    <div>
                      <strong>{scanResult.safe ? "安全扫描通过" : "检测到可疑/病毒代码，已阻止发布"}</strong>
                      <span>（已检查 {scanResult.checkedFiles} 个文件 · {scanResult.agentSummary || "静态扫描完成"}）</span>
                    </div>
                    {scanResult.findings.length > 0 && (
                      <ul>
                        {scanResult.findings.map((f, idx) => (
                          <li key={idx}>
                            <code>[{f.severity}] {f.file}</code> — {f.detail} ({f.rule})
                          </li>
                        ))}
                      </ul>
                    )}
                    {!scanResult.safe && scanResult.fixPrompt && (
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ marginTop: 8 }}
                        onClick={() => void onOpenAgentChat(selectedGame.dir, auditAgent, scanResult.fixPrompt!)}
                      >
                        一键交给 {auditAgent} 清理病毒代码
                      </button>
                    )}
                  </div>
                )}

                {packResult && (
                  <div className="game-studio-alert info">
                    <div><strong>标准压缩包已生成：</strong> {packResult.fileName}（{formatSize(packResult.zipSize)}）</div>
                    <div><code>Archive SHA-256: {packResult.archiveSha256}</code></div>
                    <div><code>Content Hash:    {packResult.contentHash}</code></div>
                  </div>
                )}

                {publishResult && (
                  <div className={`game-studio-alert ${publishResult.ok ? "ok" : "danger"}`}>
                    <div>
                      <strong>
                        {publishResult.ok
                          ? `云端 AI 自动审核通过（v${publishResult.version}）`
                          : `发布未通过：${publishResult.error || publishResult.reviewStatus}`}
                      </strong>
                    </div>
                    {publishResult.playUrl && (
                      <div>手机/浏览器直玩地址：<code>{publishResult.playUrl}</code></div>
                    )}
                    {publishResult.archiveUrl && (
                      <div>S3 归档地址：<code>{publishResult.archiveUrl}</code></div>
                    )}
                  </div>
                )}
              </section>

              {/* 云端版本迭代历史 */}
              <section className="game-studio-card">
                <h3>云端版本迭代记录（{pubSlug}）</h3>
                {cloudVersions.length === 0 ? (
                  <div className="game-studio-empty">尚无云端发布记录。发布首个版本后，可在此追踪每次版本迭代与 Hash 审核状态。</div>
                ) : (
                  <div className="game-studio-versions">
                    {cloudVersions.map((v) => (
                      <div key={v.id} className="game-studio-version-row">
                        <div>
                          <strong>v{v.version}</strong>
                          <span className={`game-studio-status ${v.reviewStatus}`}>
                            {v.reviewStatus === "approved"
                              ? v.autoApproved
                                ? "AI 自动过审"
                                : "已通过"
                              : v.reviewStatus}
                          </span>
                          {v.releaseNotes && <span className="game-studio-notes"> · {v.releaseNotes}</span>}
                        </div>
                        <div className="game-studio-version-hash">
                          <span>SHA: {v.archiveSha256.slice(0, 14)}…</span>
                          <span>{formatSize(v.zipBytes)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
