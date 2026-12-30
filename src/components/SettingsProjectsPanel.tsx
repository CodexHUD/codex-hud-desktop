import { useEffect, useState, type ReactNode } from "react";
import type {
  Command,
  ProjectSettings,
  ProjectsOverview,
  RemoteBrowseResult,
  RemoteHostRecord,
  State,
  Workspace,
  WorkspaceMeta,
} from "@codexhud/contracts";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  ExternalWindowIcon,
  FolderIcon,
  GitBranchIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  StarIcon,
  TrashIcon,
} from "../icons";
import { t, useLocale } from "../i18n";

interface SettingsProjectsPanelProps {
  state: State;
  chosenWorkspace: string;
  callLocal: <T>(command: Command) => Promise<T>;
  onRefreshState: () => void;
  onOpenWorkspaceChat: (workspaceId: string) => void;
  onAddDirectory: () => Promise<string | undefined>;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  renderSwitch: (props: {
    name: string;
    enabled: boolean;
    pending?: boolean;
    change: (enabled: boolean) => void;
  }) => ReactNode;
}

export function SettingsProjectsPanel({
  state,
  chosenWorkspace,
  callLocal,
  onRefreshState,
  onOpenWorkspaceChat,
  onAddDirectory,
  onNotify,
  renderSwitch,
}: SettingsProjectsPanelProps) {
  useLocale();
  const [overview, setOverview] = useState<ProjectsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // 行内重命名
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editingWsName, setEditingWsName] = useState("");

  // 单项目 Base branch 草稿
  const [branchDrafts, setBranchDrafts] = useState<Record<string, string>>({});

  // 远程主机添加与测试
  const [hostInput, setHostInput] = useState("");
  const [addingHost, setAddingHost] = useState(false);
  const [testingHostId, setTestingHostId] = useState<string | null>(null);
  const [sshCandidates, setSshCandidates] = useState<
    Array<{ alias: string; sshTarget: string; port?: number; identityFile?: string }>
  >([]);

  // 远程目录选择弹窗
  const [remotePickerOpen, setRemotePickerOpen] = useState(false);
  const [pickerHost, setPickerHost] = useState<RemoteHostRecord | null>(null);
  const [pickerPath, setPickerPath] = useState("~");
  const [pickerBrowse, setPickerBrowse] = useState<RemoteBrowseResult | null>(null);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerConnecting, setPickerConnecting] = useState(false);

  // 置顶引用与附加目录弹窗
  const [pinsModalWs, setPinsModalWs] = useState<Workspace | null>(null);
  const [pinLabel, setPinLabel] = useState("");
  const [pinUri, setPinUri] = useState("");
  const [extraPathInput, setExtraPathInput] = useState("");

  // 高级设置草稿
  const [gitDraft, setGitDraft] = useState<ProjectSettings["git"] | null>(null);
  const [sessionRootDraft, setSessionRootDraft] = useState("");
  const [worktreesDirDraft, setWorktreesDirDraft] = useState("");

  async function loadOverview() {
    setLoading(true);
    try {
      const data = await callLocal<ProjectsOverview>({
        method: "projects.overview",
      });
      setOverview(data);
      setGitDraft(data.settings.git);
      setSessionRootDraft(data.settings.sessionWorkspaceRoot);
      setWorktreesDirDraft(data.settings.worktreesDir);
      const branches: Record<string, string> = {};
      for (const [wsId, meta] of Object.entries(data.metaByWorkspace)) {
        if (meta.autoWorktreeBaseBranch) {
          branches[wsId] = meta.autoWorktreeBaseBranch;
        }
      }
      setBranchDrafts(branches);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : t("加载项目设置失败"),
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, [state.workspaces.length]);

  async function patchSettings(
    patch: Parameters<
      (p: {
        defaultWorkspaceId?: string | null;
        autoWorktreeAll?: boolean;
        autoCleanupWorktrees?: boolean;
        sessionWorkspaceRoot?: string;
        worktreesDir?: string;
        git?: Partial<ProjectSettings["git"]>;
      }) => void
    >[0],
  ) {
    try {
      const res = await callLocal<{ settings: ProjectSettings }>({
        method: "projects.settings.set",
        patch,
      });
      setOverview((prev) =>
        prev ? { ...prev, settings: res.settings } : prev,
      );
      setGitDraft(res.settings.git);
      setSessionRootDraft(res.settings.sessionWorkspaceRoot);
      setWorktreesDirDraft(res.settings.worktreesDir);
      setErrorBanner("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("保存项目设置失败");
      setErrorBanner(msg);
      onNotify(msg, "error");
    }
  }

  async function patchWorkspaceMeta(
    workspace: string,
    patch: Partial<WorkspaceMeta>,
  ) {
    try {
      const res = await callLocal<{ meta: WorkspaceMeta }>({
        method: "projects.workspace.meta",
        workspace,
        ...patch,
      });
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              metaByWorkspace: {
                ...prev.metaByWorkspace,
                [workspace]: res.meta,
              },
            }
          : prev,
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("保存项目元数据失败"),
        "error",
      );
    }
  }

  async function handleRenameWorkspace(wsId: string) {
    const trimmed = editingWsName.trim();
    if (!trimmed) {
      setEditingWsId(null);
      return;
    }
    try {
      await callLocal({
        method: "entry.rename",
        kind: "workspace",
        id: wsId,
        title: trimmed,
      });
      setEditingWsId(null);
      onRefreshState();
      onNotify(t("已重命名项目"), "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("重命名失败"),
        "error",
      );
    }
  }

  async function handleDeleteWorkspace(ws: Workspace) {
    if (overview?.settings.defaultWorkspaceId === ws.id) {
      setErrorBanner(t("默认项目不能直接删除，请先取消默认标记。"));
      return;
    }
    if (!window.confirm(t("确定要从工作台移除项目「{p0}」吗？不会删除磁盘文件。", { p0: ws.name }))) {
      return;
    }
    try {
      await callLocal({
        method: "entry.delete",
        kind: "workspace",
        id: ws.id,
      });
      onRefreshState();
      onNotify(t("已移除项目「{p0}」", { p0: ws.name }), "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("删除项目失败");
      setErrorBanner(msg);
      onNotify(msg, "error");
    }
  }

  async function handleAddHost(targetRaw?: string, source: "manual" | "ssh_config" = "manual", alias?: string, port?: number, identityFile?: string) {
    const sshTarget = (targetRaw ?? hostInput).trim();
    if (!sshTarget) return;
    setAddingHost(true);
    setErrorBanner("");
    try {
      const res = await callLocal<{ created: boolean; host: RemoteHostRecord }>({
        method: "projects.remoteHosts.add",
        sshTarget,
        name: alias,
        port,
        identityFile,
        source,
      });
      if (!targetRaw) setHostInput("");
      await loadOverview();
      // 添加后自动测试一次连通性
      void handleTestHost(res.host.id);
      onNotify(
        res.created ? t("已添加远程主机 {p0}", { p0: res.host.name }) : t("已复用已有远程主机 {p0}", { p0: res.host.name }),
        "success",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("添加远程主机失败");
      setErrorBanner(msg);
      onNotify(msg, "error");
    } finally {
      setAddingHost(false);
    }
  }

  async function handleTestHost(id: string) {
    setTestingHostId(id);
    try {
      const res = await callLocal<{ host: RemoteHostRecord }>({
        method: "projects.remoteHosts.test",
        id,
      });
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              remoteHosts: prev.remoteHosts.map((h) =>
                h.id === id ? res.host : h,
              ),
            }
          : prev,
      );
      if (res.host.status.state === "connected") {
        onNotify(
          t("连接成功 · 延迟 {p0}ms", { p0: res.host.status.latencyMs ?? 0 }),
          "success",
        );
      } else {
        onNotify(res.host.status.error || t("SSH 连接失败"), "error");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("SSH 测试失败"), "error");
    } finally {
      setTestingHostId((cur) => (cur === id ? null : cur));
    }
  }

  async function handleDeleteHost(host: RemoteHostRecord) {
    if (!window.confirm(t("确定删除远程主机「{p0}」吗？", { p0: host.name }))) {
      return;
    }
    try {
      await callLocal({ method: "projects.remoteHosts.delete", id: host.id });
      await loadOverview();
      onNotify(t("已删除远程主机"), "info");
    } catch (err) {
      const msg = err instanceof Error ? err.message : t("删除远程主机失败");
      setErrorBanner(msg);
      onNotify(msg, "error");
    }
  }

  async function openRemotePicker() {
    setRemotePickerOpen(true);
    setPickerHost(null);
    setPickerBrowse(null);
    try {
      const res = await callLocal<{
        candidates: Array<{
          alias: string;
          sshTarget: string;
          port?: number;
          identityFile?: string;
        }>;
      }>({ method: "projects.remoteHosts.sshConfig" });
      setSshCandidates(res.candidates);
    } catch {
      setSshCandidates([]);
    }
  }

  async function browseRemoteDir(host: RemoteHostRecord, path = "~") {
    setPickerHost(host);
    setPickerPath(path);
    setPickerLoading(true);
    try {
      const res = await callLocal<RemoteBrowseResult>({
        method: "projects.remoteHosts.browse",
        id: host.id,
        path,
      });
      setPickerBrowse(res);
      setPickerPath(res.path);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("浏览远程目录失败"),
        "error",
      );
    } finally {
      setPickerLoading(false);
    }
  }

  async function connectPickedRemoteFolder() {
    if (!pickerHost || !pickerPath.trim()) return;
    setPickerConnecting(true);
    try {
      await callLocal({
        method: "workspace.connectSsh",
        target: pickerHost.sshTarget,
        directory: pickerPath.trim(),
        port: pickerHost.port,
      });
      setRemotePickerOpen(false);
      onRefreshState();
      await loadOverview();
      onNotify(t("已添加远程项目目录"), "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("添加远程项目失败"),
        "error",
      );
    } finally {
      setPickerConnecting(false);
    }
  }

  const settings = overview?.settings;
  const metaMap = overview?.metaByWorkspace ?? {};
  const gitRepoMap = overview?.gitRepoByWorkspace ?? {};
  const remoteHosts = overview?.remoteHosts ?? [];

  const activePinsMeta = pinsModalWs ? (metaMap[pinsModalWs.id] ?? {}) : {};

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        {errorBanner && (
          <div className="alma-error-banner">
            <span>{errorBanner}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setErrorBanner("")}
              aria-label={t("关闭错误提示")}
            >
              <CloseIcon size={13} />
            </button>
          </div>
        )}

        {/* 1. 项目列表 */}
        <div className="settings-head">
          <div>
            <h3>
              {t("项目")} ({state.workspaces.length})
            </h3>
            <p>
              {t(
                "管理本地与远程 SSH 项目目录、默认工作区、自动 Worktree 与置顶上下文引用。",
              )}
            </p>
          </div>
          <div className="actions">
            <button type="button" onClick={() => void openRemotePicker()}>
              <ServerIcon size={13} />
              {t("远程目录…")}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void onAddDirectory().then(() => loadOverview())}
            >
              <PlusIcon size={13} />
              {t("添加项目")}
            </button>
          </div>
        </div>

        {!state.workspaces.length ? (
          <div className="settings-card">
            <p className="muted">
              {loading ? t("正在加载项目…") : t("尚未添加任何项目目录。")}
            </p>
          </div>
        ) : (
          <div className="settings-list">
            {state.workspaces.map((ws) => {
              const sessionCount = state.sessions.filter(
                (s) => s.workspace === ws.id && !s.group,
              ).length;
              const groupCount = state.groups.filter(
                (g) => g.workspace === ws.id,
              ).length;
              const isCurrent = ws.id === chosenWorkspace;
              const isDefault = settings?.defaultWorkspaceId === ws.id;
              const isGit = Boolean(gitRepoMap[ws.id]);
              const meta = metaMap[ws.id] ?? {};
              const worktreeEnabled = Boolean(
                settings?.autoWorktreeAll || meta.autoWorktree,
              );
              const pinCount =
                (meta.pinnedReferences?.length ?? 0) +
                (meta.additionalPaths?.length ?? 0);

              return (
                <div className="setting-row alma-project-row" key={ws.id}>
                  <div className="setting-name" style={{ flex: 1, minWidth: 0 }}>
                    {editingWsId === ws.id ? (
                      <div className="alma-inline-edit">
                        <input
                          type="text"
                          value={editingWsName}
                          autoFocus
                          onChange={(e) => setEditingWsName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void handleRenameWorkspace(ws.id);
                            if (e.key === "Escape") setEditingWsId(null);
                          }}
                        />
                        <button
                          type="button"
                          className="primary"
                          onClick={() => void handleRenameWorkspace(ws.id)}
                        >
                          {t("保存")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingWsId(null)}
                        >
                          {t("取消")}
                        </button>
                      </div>
                    ) : (
                      <b className="alma-row-title">
                        {ws.ssh ? (
                          <ServerIcon size={14} className="muted" />
                        ) : (
                          <FolderIcon size={14} className="muted" />
                        )}
                        <span>{ws.name}</span>
                        {isDefault && (
                          <span className="agent-auth ready">{t("默认")}</span>
                        )}
                        {isCurrent && (
                          <span className="alma-chip-badge">{t("当前")}</span>
                        )}
                        {ws.ssh && (
                          <span className="alma-chip-badge">SSH</span>
                        )}
                        {isGit && (
                          <span className="alma-chip-badge">
                            <GitBranchIcon size={11} /> Git
                          </span>
                        )}
                      </b>
                    )}
                    <small className="mono-path" title={ws.path}>
                      {ws.ssh ? `${ws.ssh.target}:${ws.ssh.directory}` : ws.path}
                    </small>
                    <small>
                      {sessionCount} {t("个会话 ·")} {groupCount} {t("个群聊")}
                      {pinCount > 0
                        ? ` · ${pinCount} ${t("项附加/引用")}`
                        : ""}
                    </small>
                  </div>

                  <div className="actions alma-project-actions">
                    {isGit && !ws.ssh && worktreeEnabled && (
                      <input
                        type="text"
                        className="alma-branch-input"
                        placeholder={
                          settings?.git.defaultBaseBranch || t("基准分支")
                        }
                        title={t("Auto Worktree 基准分支（留空用默认）")}
                        value={branchDrafts[ws.id] ?? ""}
                        onChange={(e) =>
                          setBranchDrafts((prev) => ({
                            ...prev,
                            [ws.id]: e.target.value,
                          }))
                        }
                        onBlur={() =>
                          void patchWorkspaceMeta(ws.id, {
                            autoWorktreeBaseBranch:
                              branchDrafts[ws.id]?.trim() || null,
                          })
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.currentTarget.blur();
                          }
                        }}
                      />
                    )}

                    {isGit && !ws.ssh && !settings?.autoWorktreeAll && (
                      <button
                        type="button"
                        className={`icon-btn ${meta.autoWorktree ? "is-active" : ""}`}
                        title={
                          meta.autoWorktree
                            ? t("关闭此项目自动 Worktree")
                            : t("开启此项目自动 Worktree")
                        }
                        onClick={() =>
                          void patchWorkspaceMeta(ws.id, {
                            autoWorktree: !meta.autoWorktree,
                          })
                        }
                      >
                        <GitBranchIcon size={13} />
                      </button>
                    )}

                    <button
                      type="button"
                      className={`icon-btn ${isDefault ? "is-active" : ""}`}
                      title={isDefault ? t("取消默认项目") : t("设为默认项目")}
                      onClick={() =>
                        void patchSettings({
                          defaultWorkspaceId: isDefault ? null : ws.id,
                        })
                      }
                    >
                      <StarIcon size={13} />
                    </button>

                    {!ws.ssh && (
                      <button
                        type="button"
                        className="icon-btn"
                        title={t("在访达 / 文件管理器中打开")}
                        onClick={() =>
                          void invoke("open_workspace_folder", {
                            path: ws.path,
                          }).catch(() =>
                            onNotify(t("无法打开本地目录"), "error"),
                          )
                        }
                      >
                        <ExternalWindowIcon size={13} />
                      </button>
                    )}

                    <button
                      type="button"
                      className={`icon-btn ${pinCount > 0 ? "is-active" : ""}`}
                      title={t("置顶引用与附加文件夹")}
                      onClick={() => {
                        setPinsModalWs(ws);
                        setPinLabel("");
                        setPinUri("");
                        setExtraPathInput("");
                      }}
                    >
                      <PinIcon size={13} />
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      title={t("重命名项目")}
                      onClick={() => {
                        setEditingWsId(ws.id);
                        setEditingWsName(ws.name);
                      }}
                    >
                      <EditIcon size={13} />
                    </button>

                    <button
                      type="button"
                      className="icon-btn"
                      title={t("复制路径")}
                      onClick={() =>
                        void navigator.clipboard
                          .writeText(ws.path)
                          .then(() => onNotify(t("已复制路径"), "info"))
                      }
                    >
                      <CopyIcon size={13} />
                    </button>

                    <button
                      type="button"
                      className="icon-btn danger"
                      title={t("移除项目")}
                      onClick={() => void handleDeleteWorkspace(ws)}
                    >
                      <TrashIcon size={13} />
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenWorkspaceChat(ws.id)}
                    >
                      {t("新聊")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* 2. Worktrees 全局开关 */}
        <div className="settings-section-block">
          <div className="settings-subhead">
            <h4>Worktrees</h4>
          </div>
          <div className="settings-list">
            <div className="setting-row">
              <div className="setting-name">
                <b>{t("为所有 Git 项目自动创建 Worktree")}</b>
                <small>
                  {t("开启后，在任意 Git 项目发起新会话时自动创建独立隔离工作树。")}
                </small>
              </div>
              {renderSwitch({
                name: t("所有项目自动 Worktree"),
                enabled: Boolean(settings?.autoWorktreeAll),
                change: (v) => void patchSettings({ autoWorktreeAll: v }),
              })}
            </div>
            <div className="setting-row">
              <div className="setting-name">
                <b>{t("自动清理已归档会话的 Worktree")}</b>
                <small>
                  {t("当本地 Worktree 关联的会话均已归档且无未提交改动时自动清理。")}
                </small>
              </div>
              {renderSwitch({
                name: t("自动清理已完成 Worktree"),
                enabled: Boolean(settings?.autoCleanupWorktrees),
                change: (v) => void patchSettings({ autoCleanupWorktrees: v }),
              })}
            </div>
          </div>
        </div>

        {/* 3. 远程 SSH 主机 */}
        <div className="settings-section-block">
          <div className="settings-subhead">
            <h4>
              {t("远程主机")} ({remoteHosts.length})
            </h4>
          </div>
          <div className="settings-list">
            {remoteHosts.map((host) => (
              <div className="setting-row" key={host.id}>
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${host.status.state}`}
                      title={host.status.error || host.status.state}
                    />
                    <span>{host.name}</span>
                    {host.source === "ssh_config" && (
                      <span className="alma-chip-badge">ssh config</span>
                    )}
                    {host.workspaceCount > 0 && (
                      <span className="alma-chip-badge">
                        {host.workspaceCount} {t("个项目")}
                      </span>
                    )}
                  </b>
                  <small className="mono-path">
                    {host.sshTarget}
                    {host.port ? `:${host.port}` : ""}
                    {host.status.state === "connected" &&
                    host.status.latencyMs !== undefined
                      ? ` · ${host.status.latencyMs}ms`
                      : ""}
                  </small>
                  {host.status.state === "error" && host.status.error && (
                    <small className="alma-error-text">{host.status.error}</small>
                  )}
                </div>
                <div className="actions">
                  <button
                    type="button"
                    disabled={testingHostId === host.id}
                    onClick={() => void handleTestHost(host.id)}
                  >
                    {testingHostId === host.id ? t("测试中…") : t("测试")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRemotePickerOpen(true);
                      void browseRemoteDir(host, "~");
                    }}
                  >
                    {t("浏览目录")}
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger"
                    title={t("删除远程主机")}
                    onClick={() => void handleDeleteHost(host)}
                  >
                    <TrashIcon size={13} />
                  </button>
                </div>
              </div>
            ))}

            <div className="setting-row">
              <div className="setting-name">
                <b>{t("添加远程主机")}</b>
                <small>{t("输入 user@host 或 ~/.ssh/config 别名（支持 :port）")}</small>
              </div>
              <div className="actions">
                <input
                  type="text"
                  className="alma-text-input mono"
                  placeholder="user@host"
                  value={hostInput}
                  onChange={(e) => setHostInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleAddHost();
                  }}
                />
                <button
                  type="button"
                  className="primary"
                  disabled={addingHost || !hostInput.trim()}
                  onClick={() => void handleAddHost()}
                >
                  {addingHost ? t("连接中…") : t("连接")}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 4. 高级折叠区（目录位置 + 全局 Git 偏好） */}
        <div className="settings-section-block">
          <button
            type="button"
            className="alma-fold-header"
            onClick={() => setAdvancedOpen((v) => !v)}
          >
            {advancedOpen ? (
              <ChevronDownIcon size={14} />
            ) : (
              <ChevronRightIcon size={14} />
            )}
            <span>{t("高级（目录位置与全局 Git 偏好）")}</span>
          </button>

          {advancedOpen && gitDraft && (
            <div className="settings-list" style={{ marginTop: 8 }}>
              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("临时会话根目录")}</b>
                  <small>{t("清空即可恢复默认路径。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  style={{ width: 280 }}
                  value={sessionRootDraft}
                  onChange={(e) => setSessionRootDraft(e.target.value)}
                  onBlur={() =>
                    void patchSettings({ sessionWorkspaceRoot: sessionRootDraft })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("Worktree 存放根目录")}</b>
                  <small>{t("自动创建的 Git Worktree 默认存放于此目录下。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  style={{ width: 280 }}
                  value={worktreesDirDraft}
                  onChange={(e) => setWorktreesDirDraft(e.target.value)}
                  onBlur={() =>
                    void patchSettings({ worktreesDir: worktreesDirDraft })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("默认 Git Remote")}</b>
                  <small>{t("拉取基准分支与推送时使用的远端名称，默认 origin。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  placeholder="origin"
                  value={gitDraft.defaultRemote}
                  onChange={(e) =>
                    setGitDraft({ ...gitDraft, defaultRemote: e.target.value })
                  }
                  onBlur={() =>
                    void patchSettings({
                      git: { defaultRemote: gitDraft.defaultRemote },
                    })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("默认基准分支")}</b>
                  <small>{t("单项目自定义基准分支优先；支持填 HEAD 或 main。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  placeholder="main"
                  value={gitDraft.defaultBaseBranch}
                  onChange={(e) =>
                    setGitDraft({
                      ...gitDraft,
                      defaultBaseBranch: e.target.value,
                    })
                  }
                  onBlur={() =>
                    void patchSettings({
                      git: { defaultBaseBranch: gitDraft.defaultBaseBranch },
                    })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("自动生成分支前缀")}</b>
                  <small>{t("仅作用于自动创建的 Worktree/特性分支，如 feat/ 或 team/。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  placeholder="team/"
                  value={gitDraft.branchPrefix}
                  onChange={(e) =>
                    setGitDraft({ ...gitDraft, branchPrefix: e.target.value })
                  }
                  onBlur={() =>
                    void patchSettings({
                      git: { branchPrefix: gitDraft.branchPrefix },
                    })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("提交后自动 Push")}</b>
                  <small>{t("执行提交后自动推送到当前上游分支（绝不使用 force push）。")}</small>
                </div>
                {renderSwitch({
                  name: t("提交后自动 Push"),
                  enabled: gitDraft.pushAfterCommit,
                  change: (v) =>
                    void patchSettings({ git: { pushAfterCommit: v } }),
                })}
              </div>

              <div className="setting-row alma-row-column">
                <div className="setting-name">
                  <b>{t("Commit Message 附加规范")}</b>
                  <small>{t("AI 起草提交信息时自动遵循的附加指令（最多 4000 字符）。")}</small>
                </div>
                <textarea
                  className="alma-textarea"
                  rows={3}
                  placeholder={t("例如：使用中文 Conventional Commits 格式，第一行不超过 50 字…")}
                  value={gitDraft.commitInstructions}
                  onChange={(e) =>
                    setGitDraft({
                      ...gitDraft,
                      commitInstructions: e.target.value,
                    })
                  }
                  onBlur={() =>
                    void patchSettings({
                      git: { commitInstructions: gitDraft.commitInstructions },
                    })
                  }
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 弹窗 1：远程目录选择器 */}
      {remotePickerOpen && (
        <div
          className="alma-modal-backdrop"
          onClick={() => setRemotePickerOpen(false)}
        >
          <div className="alma-modal" onClick={(e) => e.stopPropagation()}>
            <div className="alma-modal-head">
              <h3>
                {pickerHost
                  ? `${t("浏览远程目录")} · ${pickerHost.name}`
                  : t("选择远程主机")}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setRemotePickerOpen(false)}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            {!pickerHost ? (
              <div className="alma-modal-body">
                {remoteHosts.length > 0 && (
                  <>
                    <div className="alma-modal-label">{t("已注册主机")}</div>
                    <div className="alma-pick-list">
                      {remoteHosts.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          className="alma-pick-item"
                          onClick={() => void browseRemoteDir(h, "~")}
                        >
                          <ServerIcon size={14} />
                          <div>
                            <b>{h.name}</b>
                            <small className="mono-path">{h.sshTarget}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {sshCandidates.length > 0 && (
                  <>
                    <div className="alma-modal-label">
                      {t("从 ~/.ssh/config 导入")}
                    </div>
                    <div className="alma-pick-list">
                      {sshCandidates.map((c) => (
                        <button
                          key={c.alias}
                          type="button"
                          className="alma-pick-item"
                          onClick={async () => {
                            await handleAddHost(
                              c.alias,
                              "ssh_config",
                              c.alias,
                              c.port,
                              c.identityFile,
                            );
                            const fresh = await callLocal<ProjectsOverview>({
                              method: "projects.overview",
                            });
                            setOverview(fresh);
                            const found = fresh.remoteHosts.find(
                              (x) => x.sshTarget === c.alias,
                            );
                            if (found) void browseRemoteDir(found, "~");
                          }}
                        >
                          <PlusIcon size={14} />
                          <div>
                            <b>{c.alias}</b>
                            <small className="mono-path">{c.sshTarget}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {remoteHosts.length === 0 && sshCandidates.length === 0 && (
                  <p className="muted">
                    {t("请先在「远程主机」区域添加至少一台 SSH 主机。")}
                  </p>
                )}
              </div>
            ) : (
              <div className="alma-modal-body">
                <div className="alma-browse-bar">
                  <button
                    type="button"
                    onClick={() => {
                      setPickerHost(null);
                      setPickerBrowse(null);
                    }}
                  >
                    {t("切换主机")}
                  </button>
                  <button
                    type="button"
                    onClick={() => void browseRemoteDir(pickerHost, "~")}
                  >
                    ~
                  </button>
                  <input
                    type="text"
                    className="alma-text-input mono"
                    style={{ flex: 1 }}
                    value={pickerPath}
                    onChange={(e) => setPickerPath(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter")
                        void browseRemoteDir(pickerHost, pickerPath);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void browseRemoteDir(pickerHost, pickerPath)}
                  >
                    <RefreshIcon size={13} />
                  </button>
                </div>

                <div className="alma-pick-list" style={{ maxHeight: 280 }}>
                  {pickerLoading ? (
                    <p className="muted" style={{ padding: 12 }}>
                      {t("正在读取远程目录…")}
                    </p>
                  ) : (
                    <>
                      {pickerBrowse && pickerBrowse.path !== "/" && (
                        <button
                          type="button"
                          className="alma-pick-item"
                          onClick={() =>
                            void browseRemoteDir(pickerHost, pickerBrowse.parent)
                          }
                        >
                          <FolderIcon size={14} />
                          <span>..</span>
                        </button>
                      )}
                      {(pickerBrowse?.entries ?? []).map((entry) => (
                        <button
                          key={entry.path}
                          type="button"
                          className="alma-pick-item"
                          onClick={() =>
                            void browseRemoteDir(pickerHost, entry.path)
                          }
                        >
                          <FolderIcon size={14} />
                          <span>{entry.name}</span>
                        </button>
                      ))}
                    </>
                  )}
                </div>

                <div className="alma-modal-foot">
                  <button
                    type="button"
                    onClick={() => setRemotePickerOpen(false)}
                  >
                    {t("取消")}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={pickerConnecting}
                    onClick={() => void connectPickedRemoteFolder()}
                  >
                    {pickerConnecting ? t("正在添加…") : t("使用此目录")}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 弹窗 2：置顶引用与附加文件夹 */}
      {pinsModalWs && (
        <div
          className="alma-modal-backdrop"
          onClick={() => setPinsModalWs(null)}
        >
          <div className="alma-modal" onClick={(e) => e.stopPropagation()}>
            <div className="alma-modal-head">
              <h3>
                {t("置顶引用与附加目录")} · {pinsModalWs.name}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setPinsModalWs(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="alma-modal-body">
              <div className="alma-modal-label">
                {t("置顶引用")} ({activePinsMeta.pinnedReferences?.length ?? 0}/32)
              </div>
              <div className="alma-chip-list">
                {(activePinsMeta.pinnedReferences ?? []).map((pin) => (
                  <span key={pin.uri} className="alma-tag-chip">
                    <span>
                      {pin.label} <small className="mono-path">({pin.uri})</small>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void patchWorkspaceMeta(pinsModalWs.id, {
                          pinnedReferences: (
                            activePinsMeta.pinnedReferences ?? []
                          ).filter((x) => x.uri !== pin.uri),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="alma-inline-row">
                <input
                  type="text"
                  className="alma-text-input"
                  placeholder={t("显示名称")}
                  value={pinLabel}
                  onChange={(e) => setPinLabel(e.target.value)}
                />
                <input
                  type="text"
                  className="alma-text-input mono"
                  style={{ flex: 1 }}
                  placeholder="file:///path/to/doc.md 或 URI"
                  value={pinUri}
                  onChange={(e) => setPinUri(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (!pinLabel.trim() || !pinUri.trim()) return;
                    const next = [
                      ...(activePinsMeta.pinnedReferences ?? []),
                      { label: pinLabel.trim(), uri: pinUri.trim() },
                    ];
                    setPinLabel("");
                    setPinUri("");
                    void patchWorkspaceMeta(pinsModalWs.id, {
                      pinnedReferences: next,
                    });
                  }}
                >
                  {t("添加")}
                </button>
              </div>

              <div className="alma-modal-label" style={{ marginTop: 14 }}>
                {t("附加文件夹")} ({activePinsMeta.additionalPaths?.length ?? 0}/32)
              </div>
              <div className="alma-chip-list">
                {(activePinsMeta.additionalPaths ?? []).map((p) => (
                  <span key={p} className="alma-tag-chip mono-path">
                    <span>{p}</span>
                    <button
                      type="button"
                      onClick={() =>
                        void patchWorkspaceMeta(pinsModalWs.id, {
                          additionalPaths: (
                            activePinsMeta.additionalPaths ?? []
                          ).filter((x) => x !== p),
                        })
                      }
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <div className="alma-inline-row">
                <input
                  type="text"
                  className="alma-text-input mono"
                  style={{ flex: 1 }}
                  placeholder="/abs/path/to/extra-folder"
                  value={extraPathInput}
                  onChange={(e) => setExtraPathInput(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    const v = extraPathInput.trim();
                    if (!v) return;
                    const next = [...(activePinsMeta.additionalPaths ?? []), v];
                    setExtraPathInput("");
                    void patchWorkspaceMeta(pinsModalWs.id, {
                      additionalPaths: next,
                    });
                  }}
                >
                  {t("添加")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
