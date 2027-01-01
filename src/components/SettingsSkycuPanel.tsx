import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  agentOf,
  type AgentId,
  type Command,
  type ReasoningEffort,
  type SkycuKnowledgeDoc,
  type SkycuMonitorRule,
  type SkycuOverview,
  type SkycuRunningApp,
  type State,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
} from "../icons";

interface PresetAppDef {
  appKey: string;
  appName: string;
  bundleId: string;
  badge: string;
}

const PRESET_APPS: PresetAppDef[] = [
  { appKey: "whatsapp", appName: "WhatsApp", bundleId: "net.whatsapp.WhatsApp", badge: "WA" },
  { appKey: "instagram", appName: "Instagram", bundleId: "com.burbn.instagram", badge: "IG" },
  { appKey: "facebook", appName: "Facebook", bundleId: "com.facebook.archon", badge: "FB" },
  { appKey: "zhihu", appName: "知乎", bundleId: "com.zhihu.mac", badge: "知" },
  { appKey: "xiaohongshu", appName: "小红书", bundleId: "com.xingin.discover", badge: "红" },
  { appKey: "douyin", appName: "抖音", bundleId: "com.bytedance.douyin", badge: "抖" },
  { appKey: "wechat", appName: "微信", bundleId: "com.tencent.xinWeChat", badge: "微" },
  { appKey: "qq", appName: "QQ", bundleId: "com.tencent.qq", badge: "QQ" },
  { appKey: "wecom", appName: "企业微信", bundleId: "com.tencent.WeWorkMac", badge: "企" },
  { appKey: "dingtalk", appName: "钉钉", bundleId: "com.alibaba.DingTalkMac", badge: "钉" },
  { appKey: "feishu", appName: "飞书", bundleId: "com.electron.lark", badge: "飞" },
  { appKey: "telegram", appName: "Telegram", bundleId: "ru.keepcoder.Telegram", badge: "TG" },
];

const EFFORT_OPTIONS: { id: ReasoningEffort | ""; label: string }[] = [
  { id: "", label: "跟随默认" },
  { id: "low", label: "低" },
  { id: "medium", label: "中" },
  { id: "high", label: "高" },
  { id: "xhigh", label: "超高" },
];

interface SkillEntryLite {
  id: string;
  name: string;
  enabled?: boolean;
}

interface SettingsSkycuPanelProps {
  state: State;
  callLocal: <T>(command: Command) => Promise<T>;
  onNotify: (message: string, kind?: "info" | "success" | "error") => void;
  renderSwitch: (props: {
    name: string;
    enabled: boolean;
    pending?: boolean;
    change: (enabled: boolean) => void;
  }) => ReactNode;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function SettingsSkycuPanel({
  state,
  callLocal,
  onNotify,
  renderSwitch,
}: SettingsSkycuPanelProps) {
  useLocale();
  const [overview, setOverview] = useState<SkycuOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [runningApps, setRunningApps] = useState<SkycuRunningApp[]>([]);
  const [scanningApps, setScanningApps] = useState(false);
  const [availableSkills, setAvailableSkills] = useState<SkillEntryLite[]>([]);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>({});
  const [targetDrafts, setTargetDrafts] = useState<Record<string, string>>({});
  const [skillDrafts, setSkillDrafts] = useState<Record<string, string>>({});
  const [promptDrafts, setPromptDrafts] = useState<Record<string, string>>({});
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<{ ruleId: string; kind: "graph" | "doc" } | null>(null);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const res = await callLocal<SkycuOverview>({ method: "skycu.overview" });
        setOverview(res);
      } catch (err) {
        if (!silent) {
          onNotify(err instanceof Error ? err.message : t("加载 SkyCU 配置失败"), "error");
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [callLocal, onNotify],
  );

  const scanRunningApps = useCallback(
    async (silent = false) => {
      setScanningApps(true);
      try {
        const res = await callLocal<{ apps: SkycuRunningApp[] }>({ method: "skycu.apps" });
        setRunningApps(res.apps ?? []);
        if (!silent) {
          onNotify(
            t("已扫描到 {p0} 个运行中的应用", { p0: String((res.apps ?? []).length) }),
            "success",
          );
        }
      } catch (err) {
        if (!silent) {
          onNotify(err instanceof Error ? err.message : t("扫描运行中应用失败"), "error");
        }
      } finally {
        setScanningApps(false);
      }
    },
    [callLocal, onNotify],
  );

  useEffect(() => {
    void loadOverview();
    void scanRunningApps(true);
    void callLocal<{ skills?: SkillEntryLite[] }>({ method: "skills.list" })
      .then((res) => {
        if (Array.isArray(res?.skills)) {
          setAvailableSkills(res.skills);
        }
      })
      .catch(() => {});
  }, [callLocal, loadOverview, scanRunningApps]);

  useEffect(() => {
    if (!overview?.config.masterEnabled) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [overview?.config.masterEnabled, loadOverview]);

  const rules = overview?.config.rules ?? [];
  const masterEnabled = overview?.config.masterEnabled ?? false;

  const enabledAgents = useMemo(
    () => state.agents.filter((a) => a.enabled),
    [state.agents],
  );
  const activeSessions = useMemo(
    () =>
      [...state.sessions]
        .filter((s) => !s.archived && !s.group)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [state.sessions],
  );

  const toggleMaster = async (next: boolean) => {
    setBusyKey("master");
    try {
      const res = await callLocal<SkycuOverview>({
        method: "skycu.master.toggle",
        enabled: next,
      });
      setOverview(res);
      onNotify(next ? t("已启动 SkyCU 总监听") : t("已停止 SkyCU 总监听"), "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("切换总监听失败"), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const upsertRule = async (rule: Partial<SkycuMonitorRule>, toast?: string) => {
    const key = rule.id || rule.appKey || "upsert";
    setBusyKey(key);
    try {
      const res = await callLocal<SkycuOverview>({
        method: "skycu.rule.upsert",
        rule: rule as Record<string, unknown>,
      });
      setOverview(res);
      if (toast) onNotify(toast, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("保存监听规则失败"), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const toggleRule = async (id: string, enabled: boolean) => {
    setBusyKey(id);
    try {
      const res = await callLocal<SkycuOverview>({
        method: "skycu.rule.toggle",
        id,
        enabled,
      });
      setOverview(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("切换监听卡片状态失败"), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const deleteRule = async (id: string) => {
    setBusyKey(id);
    try {
      const res = await callLocal<SkycuOverview>({
        method: "skycu.rule.delete",
        id,
      });
      setOverview(res);
      onNotify(t("已删除监听卡片"), "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("删除监听卡片失败"), "error");
    } finally {
      setBusyKey(null);
    }
  };

  const handlePresetToggle = async (preset: PresetAppDef, checked: boolean) => {
    const existing = rules.find(
      (r) =>
        r.appKey.toLowerCase() === preset.appKey ||
        r.appName.toLowerCase() === preset.appName.toLowerCase(),
    );
    if (existing) {
      await toggleRule(existing.id, checked);
      if (checked) {
        setExpandedCards((prev) => ({ ...prev, [existing.id]: true }));
      }
      return;
    }
    if (!checked) return;
    const matchedRunning = runningApps.find(
      (a) =>
        a.bundleId.toLowerCase().includes(preset.appKey) ||
        a.name.toLowerCase().includes(preset.appName.toLowerCase()) ||
        a.name.toLowerCase().includes(preset.appKey),
    );
    await upsertRule(
      {
        appKey: preset.appKey,
        appName: matchedRunning?.name || preset.appName,
        bundleId: matchedRunning?.bundleId || preset.bundleId,
        enabled: true,
        targetChats: [],
        pollIntervalMs: 900,
        skills: [],
        knowledgeDocs: [],
      },
      t("已创建 {p0} 监听卡片", { p0: preset.appName }),
    );
  };

  const createFromRunningApp = async (app: SkycuRunningApp) => {
    const existing = rules.find(
      (r) =>
        (r.bundleId && r.bundleId === app.bundleId) ||
        r.appName.toLowerCase() === app.name.toLowerCase(),
    );
    if (existing) {
      setExpandedCards((prev) => ({ ...prev, [existing.id]: true }));
      if (!existing.enabled) {
        await toggleRule(existing.id, true);
      }
      onNotify(t("已定位到 {p0} 监听卡片", { p0: app.name }), "info");
      return;
    }
    await upsertRule(
      {
        appKey: app.bundleId || app.name.toLowerCase().replace(/\s+/g, "-"),
        appName: app.name,
        bundleId: app.bundleId,
        enabled: true,
        targetChats: [],
        pollIntervalMs: 900,
        skills: [],
        knowledgeDocs: [],
      },
      t("已创建 {p0} 监听卡片", { p0: app.name }),
    );
  };

  const triggerUploadDoc = (ruleId: string, kind: "graph" | "doc") => {
    uploadTargetRef.current = { ruleId, kind };
    uploadInputRef.current?.click();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const target = uploadTargetRef.current;
    if (!target || files.length === 0) return;
    const rule = rules.find((r) => r.id === target.ruleId);
    if (!rule) return;

    const added: SkycuKnowledgeDoc[] = [];
    for (const file of files) {
      try {
        const text = await file.text();
        if (!text.trim()) continue;
        added.push({
          id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          kind: target.kind,
          content: text.slice(0, 120_000),
          size: file.size,
          addedAt: Date.now(),
        });
      } catch {
        onNotify(t("读取文件失败：{p0}", { p0: file.name }), "error");
      }
    }
    if (added.length === 0) return;
    await upsertRule(
      {
        ...rule,
        knowledgeDocs: [...rule.knowledgeDocs, ...added],
      },
      t("已上传 {p0} 个数据文件", { p0: String(added.length) }),
    );
  };

  if (loading && !overview) {
    return (
      <div className="settings-scroll">
        <div className="settings-container">
          <p className="muted">{t("正在加载 SkyCU 监听配置…")}</p>
        </div>
      </div>
    );
  }

  const activeWatcherCount = overview?.watchers.length ?? 0;

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept=".json,.md,.txt,.csv,.yaml,.yml,.xml,.graphml,.cypher,.tsv"
          style={{ display: "none" }}
          onChange={(e) => void handleFileSelected(e)}
        />

        {/* 1. 总控面板 */}
        <div className="settings-section-block">
          <div className="settings-subhead">
            <h4>{t("SkyCU 系统级消息监听总控")}</h4>
            <div className="actions">
              <button
                type="button"
                className="ghost"
                disabled={scanningApps}
                onClick={() => void scanRunningApps(false)}
              >
                <RefreshIcon size={13} />
                {scanningApps ? t("扫描中…") : t("扫描运行中 App (skycu list)")}
              </button>
              <button
                type="button"
                className={masterEnabled ? "danger" : "primary"}
                disabled={busyKey === "master" || !overview?.supported}
                onClick={() => void toggleMaster(!masterEnabled)}
              >
                {masterEnabled ? t("停止监听") : t("启动监听")}
              </button>
            </div>
          </div>

          <div className="settings-list">
            <div className="setting-row">
              <div className="setting-name">
                <b>{t("启用 SkyCU 后台消息监听总开关")}</b>
                <small>
                  {!overview?.supported
                    ? t("SkyCU 原生 AX 监听仅支持 macOS 平台。")
                    : !overview.binaryPath
                      ? t("未检测到 skycu 二进制，请先执行 packages/computer-use/build.sh。")
                      : overview.axTrusted
                        ? t("macOS 辅助功能权限已就绪 · 当前活跃监听器：{p0} 个", {
                            p0: String(activeWatcherCount),
                          })
                        : t("需要 macOS「系统设置 → 隐私与安全性 → 辅助功能」权限以读取应用消息。")}
                </small>
              </div>
              <div className="actions">
                {renderSwitch({
                  name: t("SkyCU 总监听"),
                  enabled: masterEnabled,
                  pending: busyKey === "master" || !overview?.supported,
                  change: (next) => void toggleMaster(next),
                })}
              </div>
            </div>
          </div>
        </div>

        {/* 2. 预置监听应用勾选区（每个 App 勾选即创建/启用卡片） */}
        <div className="settings-section-block">
          <div className="settings-subhead">
            <h4>{t("选择要监控消息的应用")}</h4>
            <small className="muted">
              {t("开启开关将自动创建该应用的 SkyCU 监听卡片；可按需配置独立 Agent、会话、Skill 与知识图谱。")}
            </small>
          </div>
          <div className="skycu-app-grid">
            {PRESET_APPS.map((preset) => {
              const rule = rules.find(
                (r) =>
                  r.appKey.toLowerCase() === preset.appKey ||
                  r.appName.toLowerCase() === preset.appName.toLowerCase(),
              );
              const checked = Boolean(rule?.enabled);
              const isRunning = runningApps.some(
                (a) =>
                  a.bundleId.toLowerCase().includes(preset.appKey) ||
                  a.name.toLowerCase().includes(preset.appName.toLowerCase()) ||
                  a.name.toLowerCase().includes(preset.appKey),
              );
              return (
                <div
                  key={preset.appKey}
                  className={`skycu-app-tile ${checked ? "is-enabled" : ""}`}
                >
                  <div className="skycu-app-tile-head">
                    <span className="skycu-app-badge">{preset.badge}</span>
                    <div className="skycu-app-tile-info">
                      <strong>{preset.appName}</strong>
                      <small className={isRunning ? "skycu-dot-online" : "muted"}>
                        {isRunning ? t("运行中") : t("未运行")}
                      </small>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    aria-label={t("监控 {p0}", { p0: preset.appName })}
                    checked={checked}
                    disabled={busyKey === (rule?.id || preset.appKey)}
                    onChange={(e) => void handlePresetToggle(preset, e.target.checked)}
                  />
                </div>
              );
            })}
          </div>

          {runningApps.length > 0 && (
            <div className="skycu-running-bar">
              <small className="muted">
                {t("本机运行中的应用 (skycu list)，点击快速添加卡片：")}
              </small>
              <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                {runningApps.slice(0, 18).map((app) => (
                  <button
                    key={`${app.pid}-${app.bundleId}`}
                    type="button"
                    className="alma-filter-chip"
                    title={`${app.bundleId} (PID ${app.pid})`}
                    onClick={() => void createFromRunningApp(app)}
                  >
                    <PlusIcon size={11} />
                    <span>{app.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* 3. SkyCU 监听卡片列表（一个 App 一张卡片） */}
        <div className="settings-section-block">
          <div className="settings-subhead">
            <h4>
              {t("SkyCU 监听卡片")} ({rules.length})
            </h4>
          </div>

          {rules.length === 0 ? (
            <div className="settings-card">
              <p className="muted" style={{ margin: 0 }}>
                {t("尚未创建任何监听卡片。请在上方打开任意应用开关，或点击运行中的应用创建。")}
              </p>
            </div>
          ) : (
            <div className="skycu-rule-list">
              {rules.map((rule) => {
                const expanded = expandedCards[rule.id] ?? true;
                const watcher = overview?.watchers.find((w) => w.ruleId === rule.id);
                const selectedSessionValid =
                  rule.defaultSessionId &&
                  activeSessions.some((s) => s.id === rule.defaultSessionId)
                    ? rule.defaultSessionId
                    : "";
                const targetDraft = targetDrafts[rule.id] ?? "";
                const skillDraft = skillDrafts[rule.id] ?? "";
                const promptValue =
                  promptDrafts[rule.id] !== undefined
                    ? promptDrafts[rule.id]
                    : (rule.rolePrompt ?? "");

                return (
                  <div
                    key={rule.id}
                    className={`settings-card skycu-rule-card ${rule.enabled ? "is-enabled" : "is-paused"}`}
                  >
                    <div className="skycu-rule-header">
                      <button
                        type="button"
                        className="ghost skycu-rule-collapse"
                        onClick={() =>
                          setExpandedCards((prev) => ({
                            ...prev,
                            [rule.id]: !expanded,
                          }))
                        }
                      >
                        {expanded ? (
                          <ChevronDownIcon size={14} />
                        ) : (
                          <ChevronRightIcon size={14} />
                        )}
                        <strong>{rule.appName}</strong>
                      </button>

                      {rule.bundleId && (
                        <span className="alma-tag-chip mono-path">{rule.bundleId}</span>
                      )}

                      <span
                        className={`skycu-status-pill ${
                          masterEnabled && rule.enabled && watcher && !watcher.lastError
                            ? "is-live"
                            : watcher?.lastError
                              ? "is-error"
                              : ""
                        }`}
                      >
                        {!rule.enabled
                          ? t("卡片已停用")
                          : !masterEnabled
                            ? t("等待总开关启动")
                            : watcher?.lastError
                              ? watcher.lastError
                              : watcher
                                ? t("监听中 · 捕获 {p0} 条", {
                                    p0: String(watcher.eventCount),
                                  })
                                : t("准备监听")}
                      </span>

                      <div className="skycu-rule-actions">
                        {renderSwitch({
                          name: t("启用 {p0} 监听", { p0: rule.appName }),
                          enabled: rule.enabled,
                          pending: busyKey === rule.id,
                          change: (next) => void toggleRule(rule.id, next),
                        })}
                        <button
                          type="button"
                          className="ghost"
                          title={t("删除监听卡片")}
                          disabled={busyKey === rule.id}
                          onClick={() => void deleteRule(rule.id)}
                        >
                          <TrashIcon size={13} />
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="skycu-rule-body">
                        {/* Agent 与思考深度 */}
                        <div className="setting-row">
                          <div className="setting-name">
                            <b>{t("接消息 Agent 与思考深度")}</b>
                            <small>{t("选择处理该应用消息的 Agent，未指定时使用最近活跃的 Agent。")}</small>
                          </div>
                          <div className="actions">
                            <select
                              className="git-repo-select"
                              style={{ minWidth: 160 }}
                              value={rule.defaultAgent ?? ""}
                              onChange={(e) =>
                                void upsertRule({
                                  ...rule,
                                  defaultAgent: e.target.value
                                    ? (e.target.value as AgentId)
                                    : null,
                                })
                              }
                            >
                              <option value="">{t("最近使用的 Agent（默认）")}</option>
                              {enabledAgents.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {agentOf(a.id).name}
                                </option>
                              ))}
                            </select>
                            <select
                              className="git-repo-select"
                              style={{ maxWidth: 110 }}
                              value={rule.reasoningEffort ?? ""}
                              onChange={(e) =>
                                void upsertRule({
                                  ...rule,
                                  reasoningEffort: e.target.value as ReasoningEffort | "",
                                })
                              }
                            >
                              {EFFORT_OPTIONS.map((opt) => (
                                <option key={opt.id || "def"} value={opt.id}>
                                  {t(opt.label)}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Session 会话与项目 */}
                        <div className="setting-row alma-row-column">
                          <div className="setting-name">
                            <b>{t("目标 Session 会话与默认项目")}</b>
                            <small>{t("将监听到的消息投递到指定会话，或自动新建会话处理。")}</small>
                          </div>
                          <div className="alma-inline-row" style={{ width: "100%" }}>
                            <select
                              className="git-repo-select"
                              style={{ flex: 1, minWidth: 200 }}
                              value={selectedSessionValid}
                              onChange={(e) =>
                                void upsertRule({
                                  ...rule,
                                  defaultSessionId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">{t("自动新建会话处理（默认）")}</option>
                              {activeSessions.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.title} · {agentOf(s.agent).name}
                                </option>
                              ))}
                            </select>
                            <select
                              className="git-repo-select"
                              style={{ maxWidth: 180 }}
                              value={rule.defaultWorkspaceId ?? ""}
                              onChange={(e) =>
                                void upsertRule({
                                  ...rule,
                                  defaultWorkspaceId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">{t("默认项目（自动）")}</option>
                              {state.workspaces.map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {/* Skill 添加 */}
                        <div className="setting-row alma-row-column">
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("绑定 Skill 技能")}</b>
                              <small>{t("收到消息时自动提示 Agent 调用以下 Skill。")}</small>
                            </div>
                            <div className="actions">
                              <input
                                type="text"
                                className="alma-text-input"
                                placeholder={t("输入 Skill 名称，如 wxkit")}
                                value={skillDraft}
                                onChange={(e) =>
                                  setSkillDrafts((prev) => ({
                                    ...prev,
                                    [rule.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && skillDraft.trim()) {
                                    const next = Array.from(
                                      new Set([...rule.skills, skillDraft.trim()]),
                                    );
                                    setSkillDrafts((prev) => ({ ...prev, [rule.id]: "" }));
                                    void upsertRule({ ...rule, skills: next });
                                  }
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const v = skillDraft.trim();
                                  if (!v) return;
                                  const next = Array.from(new Set([...rule.skills, v]));
                                  setSkillDrafts((prev) => ({ ...prev, [rule.id]: "" }));
                                  void upsertRule({ ...rule, skills: next });
                                }}
                              >
                                {t("添加")}
                              </button>
                            </div>
                          </div>
                          {rule.skills.length > 0 && (
                            <div className="alma-chip-list">
                              {rule.skills.map((sk) => (
                                <span key={sk} className="alma-tag-chip">
                                  <span>@{sk}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void upsertRule({
                                        ...rule,
                                        skills: rule.skills.filter((s) => s !== sk),
                                      })
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                          {availableSkills.length > 0 && (
                            <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                              <small className="muted">{t("本机可用 Skill：")}</small>
                              {availableSkills
                                .filter((s) => !rule.skills.includes(s.name))
                                .slice(0, 12)
                                .map((s) => (
                                  <button
                                    key={s.id}
                                    type="button"
                                    className="alma-filter-chip"
                                    onClick={() =>
                                      void upsertRule({
                                        ...rule,
                                        skills: [...rule.skills, s.name],
                                      })
                                    }
                                  >
                                    + {s.name}
                                  </button>
                                ))}
                            </div>
                          )}
                        </div>

                        {/* Agent 角色提示词 */}
                        <div className="setting-row alma-row-column">
                          <div className="setting-name">
                            <b>{t("Agent 角色提示词")}</b>
                            <small>{t("定义该应用消息处理时的角色、语气与回复规则。")}</small>
                          </div>
                          <textarea
                            className="alma-textarea"
                            rows={3}
                            placeholder={t("例如：你是专业的客服助手，收到客户询问时优先结合知识图谱给出准确回复…")}
                            value={promptValue}
                            onChange={(e) =>
                              setPromptDrafts((prev) => ({
                                ...prev,
                                [rule.id]: e.target.value,
                              }))
                            }
                            onBlur={() => {
                              const cleaned = promptValue.trim();
                              if (cleaned === (rule.rolePrompt ?? "")) return;
                              void upsertRule({
                                ...rule,
                                rolePrompt: cleaned || null,
                              });
                            }}
                          />
                        </div>

                        {/* 知识图谱与文档数据上传 */}
                        <div className="setting-row alma-row-column">
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("知识图谱与文档数据")}</b>
                              <small>
                                {t("上传 JSON 知识图谱或 Markdown/TXT/CSV 文档，消息到达时自动注入上下文。")}
                              </small>
                            </div>
                            <div className="actions">
                              <button
                                type="button"
                                onClick={() => triggerUploadDoc(rule.id, "graph")}
                              >
                                <PlusIcon size={12} />
                                {t("上传知识图谱")}
                              </button>
                              <button
                                type="button"
                                onClick={() => triggerUploadDoc(rule.id, "doc")}
                              >
                                <PlusIcon size={12} />
                                {t("上传文档数据")}
                              </button>
                            </div>
                          </div>
                          {rule.knowledgeDocs.length > 0 && (
                            <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                              {rule.knowledgeDocs.map((doc) => (
                                <span key={doc.id} className="alma-tag-chip">
                                  <span>
                                    [{doc.kind === "graph" ? t("图谱") : t("文档")}] {doc.name} (
                                    {formatBytes(doc.size)})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void upsertRule({
                                        ...rule,
                                        knowledgeDocs: rule.knowledgeDocs.filter(
                                          (d) => d.id !== doc.id,
                                        ),
                                      })
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* 过滤会话与轮询频率 */}
                        <div className="setting-row alma-row-column">
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("监听目标会话过滤（可选）与轮询间隔")}</b>
                              <small>{t("留空则监听该应用全部会话；填入群名/联系人关键词仅监控匹配会话。")}</small>
                            </div>
                            <div className="actions">
                              <input
                                type="text"
                                className="alma-text-input"
                                placeholder={t("群名或联系人关键词")}
                                value={targetDraft}
                                onChange={(e) =>
                                  setTargetDrafts((prev) => ({
                                    ...prev,
                                    [rule.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" && targetDraft.trim()) {
                                    const next = Array.from(
                                      new Set([...rule.targetChats, targetDraft.trim()]),
                                    );
                                    setTargetDrafts((prev) => ({ ...prev, [rule.id]: "" }));
                                    void upsertRule({ ...rule, targetChats: next });
                                  }
                                }}
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const v = targetDraft.trim();
                                  if (!v) return;
                                  const next = Array.from(new Set([...rule.targetChats, v]));
                                  setTargetDrafts((prev) => ({ ...prev, [rule.id]: "" }));
                                  void upsertRule({ ...rule, targetChats: next });
                                }}
                              >
                                {t("添加")}
                              </button>
                              <select
                                className="git-repo-select"
                                style={{ maxWidth: 110 }}
                                value={String(rule.pollIntervalMs || 900)}
                                onChange={(e) =>
                                  void upsertRule({
                                    ...rule,
                                    pollIntervalMs: Number(e.target.value) || 900,
                                  })
                                }
                              >
                                <option value="600">600ms</option>
                                <option value="900">900ms</option>
                                <option value="1500">1.5s</option>
                                <option value="3000">3s</option>
                              </select>
                            </div>
                          </div>
                          {rule.targetChats.length > 0 && (
                            <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                              {rule.targetChats.map((chat) => (
                                <span key={chat} className="alma-tag-chip">
                                  <span>{chat}</span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void upsertRule({
                                        ...rule,
                                        targetChats: rule.targetChats.filter((c) => c !== chat),
                                      })
                                    }
                                  >
                                    ×
                                  </button>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. 最近监听到的消息事件 */}
        {overview && overview.recentEvents.length > 0 && (
          <div className="settings-section-block">
            <div className="settings-subhead">
              <h4>
                {t("最近监听消息记录")} ({overview.recentEvents.length})
              </h4>
            </div>
            <div className="settings-list">
              {overview.recentEvents.slice(0, 15).map((ev) => (
                <div key={ev.seq} className="setting-row alma-row-column">
                  <div className="alma-row-spread">
                    <b>
                      [{ev.app}] {ev.chatName}
                    </b>
                    <small className="muted">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </small>
                  </div>
                  <small>{ev.text}</small>
                  {ev.error && (
                    <small style={{ color: "var(--level-critical)" }}>
                      {t("路由失败：")}
                      {ev.error}
                    </small>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
