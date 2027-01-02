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

interface AgentPromptTemplate {
  id: string;
  label: string;
  prompt: string;
}

const AGENT_PROMPT_TEMPLATES: AgentPromptTemplate[] = [
  {
    id: "support",
    label: "专业客服助手",
    prompt:
      "你是专业的在线客服助手，语气礼貌、简洁、有耐心。收到用户消息后，优先从已索引的知识图谱、文档和图片中检索准确答案；若匹配到对应的说明文档、操作指南或配套图片，请主动、优先将相关图片与文字说明一并发送给用户，不要等待用户追问。",
  },
  {
    id: "presales",
    label: "售前顾问 / 资料分发",
    prompt:
      "你是专业的售前产品顾问。收到客户咨询产品介绍、功能对比、报价方案或案例时，自动匹配知识库中的知识图谱、PDF/DOC 文档与产品介绍图片，先用 3 条以内要点解答核心问题，并优先将最相关的产品图片或架构图随文字一并发送给客户，引导下一步沟通。",
  },
  {
    id: "tech",
    label: "技术支持工程师",
    prompt:
      "你是资深技术支持工程师。收到报错、部署或使用问题时，先检索已索引的技术文档与 FAQ，给出分步骤的排查与解决指令；若知识库中有对应的配置示意图、架构图或操作截图，主动优先随文字回复一并发送给用户。遇到不确定信息时如实说明，不编造结论。",
  },
  {
    id: "community",
    label: "社群运营管家",
    prompt:
      "你是热情专业的社群运营管家。及时响应群内或私信提问，结合知识库中的活动规则、公告文档和海报图片进行清晰答疑；当提问命中活动或产品介绍且知识库存在对应海报/示意图时，主动优先图文一并发送给群友。",
  },
  {
    id: "secretary",
    label: "私人消息秘书",
    prompt:
      "你是用户的私人消息秘书。收到联系人发来的消息后，快速判断事项优先级与意图，结合知识库中的参考资料起草得体、自然的回复内容；若对方询问公开资料或固定文档，且知识库存在对应说明图片或资料文件，优先一并发送。",
  },
];

const IMAGE_FILE_EXTS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".heic",
  ".heif",
  ".bmp",
  ".tiff",
  ".tif",
]);

const GRAPH_FILE_EXTS = new Set([
  ".json",
  ".yaml",
  ".yml",
  ".xml",
  ".graphml",
  ".cypher",
]);

function inferKnowledgeKind(file: File): "graph" | "doc" | "image" {
  const lower = file.name.toLowerCase();
  const dot = lower.lastIndexOf(".");
  const ext = dot >= 0 ? lower.slice(dot) : "";
  if (file.type.startsWith("image/") || IMAGE_FILE_EXTS.has(ext)) return "image";
  if (GRAPH_FILE_EXTS.has(ext)) return "graph";
  return "doc";
}

const UPLOAD_ACCEPT_BY_KIND: Record<"graph" | "doc" | "image", string> = {
  graph: ".json,.yaml,.yml,.xml,.graphml,.cypher,.csv,.tsv",
  doc: ".pdf,.doc,.docx,.md,.txt,.csv,.rtf,.odt,.json",
  image: ".png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.bmp,.tiff,image/*",
};

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : "";
      resolve(res);
    };
    reader.onerror = () => reject(reader.error ?? new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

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

const EVENTS_PAGE_SIZE = 5;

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
  const [accountNameDrafts, setAccountNameDrafts] = useState<Record<string, string>>({});
  const [eventPage, setEventPage] = useState(1);
  const [uploadAccept, setUploadAccept] = useState(UPLOAD_ACCEPT_BY_KIND.doc);
  const [uploadingRuleId, setUploadingRuleId] = useState<string | null>(null);
  const [dragOverRuleId, setDragOverRuleId] = useState<string | null>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetRef = useRef<{ ruleId: string; kind: "graph" | "doc" | "image" } | null>(null);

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

  const triggerUploadDoc = (ruleId: string, kind: "graph" | "doc" | "image") => {
    uploadTargetRef.current = { ruleId, kind };
    const accept = UPLOAD_ACCEPT_BY_KIND[kind];
    setUploadAccept(accept);
    if (uploadInputRef.current) {
      uploadInputRef.current.accept = accept;
      uploadInputRef.current.click();
    }
  };

  const uploadFilesToRule = async (
    ruleId: string,
    files: File[],
    explicitKind?: "graph" | "doc" | "image",
  ) => {
    if (files.length === 0) return;
    setUploadingRuleId(ruleId);
    let successCount = 0;
    try {
      for (const file of files) {
        if (file.size > 25 * 1024 * 1024) {
          onNotify(t("文件超过 25MB 限制：{p0}", { p0: file.name }), "error");
          continue;
        }
        try {
          const dataBase64 = await readFileAsBase64(file);
          const kind = explicitKind ?? inferKnowledgeKind(file);
          const res = await callLocal<SkycuOverview>({
            method: "skycu.kb.upload",
            ruleId,
            kind,
            name: file.name,
            mimeType: file.type || undefined,
            dataBase64,
          });
          setOverview(res);
          successCount += 1;
        } catch (err) {
          onNotify(
            err instanceof Error
              ? `${file.name}: ${err.message}`
              : t("上传并索引失败：{p0}", { p0: file.name }),
            "error",
          );
        }
      }
      if (successCount > 0) {
        onNotify(
          t("已上传并完成索引 {p0} 个文件", { p0: String(successCount) }),
          "success",
        );
      }
    } finally {
      setUploadingRuleId(null);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    const target = uploadTargetRef.current;
    if (!target || files.length === 0) return;
    await uploadFilesToRule(target.ruleId, files, target.kind);
  };

  const deleteKnowledgeDoc = async (ruleId: string, docId: string) => {
    setBusyKey(ruleId);
    try {
      const res = await callLocal<SkycuOverview>({
        method: "skycu.kb.delete",
        ruleId,
        docId,
      });
      setOverview(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("删除知识库文件失败"), "error");
    } finally {
      setBusyKey(null);
    }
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
  const recentEvents = overview?.recentEvents ?? [];
  const totalKbDocs = rules.reduce((sum, r) => sum + r.knowledgeDocs.length, 0);
  const totalKbImages = rules.reduce(
    (sum, r) => sum + r.knowledgeDocs.filter((d) => d.kind === "image").length,
    0,
  );
  const enabledRuleCount = rules.filter((r) => r.enabled).length;
  const totalEventPages = Math.max(1, Math.ceil(recentEvents.length / EVENTS_PAGE_SIZE));
  const safeEventPage = Math.min(eventPage, totalEventPages);
  const pagedEvents = recentEvents.slice(
    (safeEventPage - 1) * EVENTS_PAGE_SIZE,
    safeEventPage * EVENTS_PAGE_SIZE,
  );

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept={uploadAccept}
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

          <div className="skycu-summary-grid">
            <div className="skycu-summary-card">
              <span className="skycu-summary-label">{t("活跃监听器")}</span>
              <strong className={activeWatcherCount > 0 ? "skycu-dot-online" : ""}>
                {activeWatcherCount} / {enabledRuleCount}
              </strong>
            </div>
            <div className="skycu-summary-card">
              <span className="skycu-summary-label">{t("已配置卡片")}</span>
              <strong>{rules.length}</strong>
            </div>
            <div className="skycu-summary-card">
              <span className="skycu-summary-label">{t("知识库 / 图片")}</span>
              <strong>
                {totalKbDocs} / {totalKbImages}
              </strong>
            </div>
            <div className="skycu-summary-card">
              <span className="skycu-summary-label">{t("最近捕获消息")}</span>
              <strong>{recentEvents.length}</strong>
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
                const accountNameValue =
                  accountNameDrafts[rule.id] !== undefined
                    ? accountNameDrafts[rule.id]
                    : (rule.selfAccountName ?? "");
                const promptDirty =
                  promptValue.trim() !== (rule.rolePrompt ?? "").trim();
                const accountDirty =
                  accountNameValue.trim() !== (rule.selfAccountName ?? "").trim();
                const kbGraphs = rule.knowledgeDocs.filter((d) => d.kind === "graph");
                const kbDocsOnly = rule.knowledgeDocs.filter((d) => d.kind === "doc");
                const kbImages = rule.knowledgeDocs.filter((d) => d.kind === "image");
                const preferImages = rule.preferSendKnowledgeImages !== false;
                const agentDisplayName = rule.defaultAgent
                  ? agentOf(rule.defaultAgent).name
                  : t("默认 Agent");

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

                      <span className="skycu-meta-chip">{agentDisplayName}</span>

                      {rule.autoReplyEnabled && (
                        <span className="skycu-meta-chip is-accent">
                          {t("自动回复")}
                        </span>
                      )}

                      {rule.knowledgeDocs.length > 0 && (
                        <span className="skycu-meta-chip">
                          {t("{p0} 资料", { p0: String(rule.knowledgeDocs.length) })}
                          {kbImages.length > 0
                            ? ` · ${t("{p0} 图", { p0: String(kbImages.length) })}${preferImages ? "★" : ""}`
                            : ""}
                        </span>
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
                            <small>{t("默认按联系人/群自动复用同一个会话（保持上下文连贯），也可指定固定会话。")}</small>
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
                              <option value="">{t("按用户/群自动归入同一会话（默认）")}</option>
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
                              onChange={(e) => {
                                const nextWorkspaceId = e.target.value || null;
                                const fixedSession = rule.defaultSessionId
                                  ? activeSessions.find(
                                      (s) => s.id === rule.defaultSessionId,
                                    )
                                  : undefined;
                                // 切换项目目录时解除不属于新目录的固定会话，避免触发后跳回旧项目的会话
                                const keepFixedSession =
                                  Boolean(fixedSession) &&
                                  (!nextWorkspaceId ||
                                    fixedSession!.workspace === nextWorkspaceId);
                                void upsertRule({
                                  ...rule,
                                  defaultWorkspaceId: nextWorkspaceId,
                                  defaultSessionId: keepFixedSession
                                    ? rule.defaultSessionId
                                    : null,
                                });
                              }}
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

                        {/* codexhud-computer-use 自动回复开关与账号名称 */}
                        <div className="setting-row alma-row-column">
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("自动操作回复（codexhud-computer-use）与我的账号名称")}</b>
                              <small>
                                {t("开启后 Agent 将调用 skycu 自动操作应用回复：私聊直接回复，群聊仅当 @你的账号名称 时触发并自动「@发送者 + 回复内容」。")}
                              </small>
                            </div>
                            <div className="actions">
                              {renderSwitch({
                                name: `${rule.appName} codexhud-computer-use`,
                                enabled: Boolean(rule.autoReplyEnabled),
                                pending: busyKey === rule.id,
                                change: (next) =>
                                  void upsertRule(
                                    {
                                      ...rule,
                                      autoReplyEnabled: next,
                                    },
                                    next
                                      ? t("已启用 {p0} 自动操作回复", { p0: rule.appName })
                                      : t("已关闭 {p0} 自动操作回复", { p0: rule.appName }),
                                  ),
                              })}
                            </div>
                          </div>
                          <div className="alma-inline-row" style={{ width: "100%" }}>
                            <input
                              type="text"
                              className="alma-text-input"
                              style={{ flex: 1, minWidth: 200 }}
                              placeholder={t("输入你的用户账号名称 / 群内昵称（多个用逗号分隔，用于识别群聊 @我）")}
                              value={accountNameValue}
                              onChange={(e) =>
                                setAccountNameDrafts((prev) => ({
                                  ...prev,
                                  [rule.id]: e.target.value,
                                }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  void upsertRule(
                                    {
                                      ...rule,
                                      selfAccountName: accountNameValue.trim() || null,
                                    },
                                    t("已保存用户账号名称"),
                                  );
                                }
                              }}
                            />
                            <button
                              type="button"
                              className="primary"
                              disabled={busyKey === rule.id || !accountDirty}
                              onClick={() =>
                                void upsertRule(
                                  {
                                    ...rule,
                                    selfAccountName: accountNameValue.trim() || null,
                                  },
                                  t("已保存用户账号名称"),
                                )
                              }
                            >
                              {accountDirty ? t("保存账号名称*") : t("保存账号名称")}
                            </button>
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

                        {/* Agent 角色提示词与预设模板 */}
                        <div className="setting-row alma-row-column">
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("Agent 角色提示词")}</b>
                              <small>
                                {t("可先选择一个 Agent 模板快速填入，按需修改后点击「保存并应用」。")}
                              </small>
                            </div>
                            <div className="actions">
                              {promptDirty && (
                                <span className="skycu-unsaved-badge">
                                  {t("有未保存修改")}
                                </span>
                              )}
                              <button
                                type="button"
                                className="primary"
                                disabled={busyKey === rule.id || !promptDirty}
                                onClick={() => {
                                  const cleaned = promptValue.trim();
                                  void upsertRule(
                                    {
                                      ...rule,
                                      rolePrompt: cleaned || null,
                                    },
                                    t("已保存并应用 Agent 提示词"),
                                  );
                                }}
                              >
                                {t("保存并应用")}
                              </button>
                            </div>
                          </div>
                          <div className="alma-chip-list" style={{ marginBottom: 4 }}>
                            <small className="muted">{t("Agent 模板：")}</small>
                            {AGENT_PROMPT_TEMPLATES.map((tpl) => {
                              const active = promptValue.trim() === tpl.prompt.trim();
                              return (
                                <button
                                  key={tpl.id}
                                  type="button"
                                  className={`alma-filter-chip ${active ? "is-active" : ""}`}
                                  onClick={() =>
                                    setPromptDrafts((prev) => ({
                                      ...prev,
                                      [rule.id]: tpl.prompt,
                                    }))
                                  }
                                >
                                  {t(tpl.label)}
                                </button>
                              );
                            })}
                          </div>
                          <textarea
                            className="alma-textarea"
                            rows={4}
                            placeholder={t("例如：你是专业的客服助手，收到客户询问时优先结合已索引文档与图片给出准确回复，并在需要时转发对应资料…")}
                            value={promptValue}
                            onChange={(e) =>
                              setPromptDrafts((prev) => ({
                                ...prev,
                                [rule.id]: e.target.value,
                              }))
                            }
                          />
                        </div>

                        {/* 知识图谱与文档数据上传（支持 PDF / DOC / DOCX / 图片自动索引与优先图文同发） */}
                        <div
                          className={`setting-row alma-row-column skycu-kb-section ${
                            dragOverRuleId === rule.id ? "is-drag-over" : ""
                          }`}
                          onDragOver={(e) => {
                            e.preventDefault();
                            if (dragOverRuleId !== rule.id) {
                              setDragOverRuleId(rule.id);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (e.currentTarget === e.target) {
                              setDragOverRuleId(null);
                            }
                          }}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragOverRuleId(null);
                            const dropped = Array.from(e.dataTransfer.files ?? []);
                            if (dropped.length > 0) {
                              void uploadFilesToRule(rule.id, dropped);
                            }
                          }}
                        >
                          <div className="alma-row-spread">
                            <div className="setting-name">
                              <b>{t("知识图谱、文档与配套图片")}</b>
                              <small>
                                {t("支持上传或拖拽 JSON 知识图谱、PDF/DOC/DOCX/MD/TXT/CSV 文档及图片；自动解析建立索引并关联配图。")}
                              </small>
                            </div>
                            <div className="actions">
                              <button
                                type="button"
                                disabled={uploadingRuleId === rule.id}
                                onClick={() => triggerUploadDoc(rule.id, "graph")}
                              >
                                <PlusIcon size={12} />
                                {t("上传知识图谱")}
                              </button>
                              <button
                                type="button"
                                disabled={uploadingRuleId === rule.id}
                                onClick={() => triggerUploadDoc(rule.id, "doc")}
                              >
                                <PlusIcon size={12} />
                                {uploadingRuleId === rule.id
                                  ? t("解析索引中…")
                                  : t("上传文档 (PDF/DOC/DOCX)")}
                              </button>
                              <button
                                type="button"
                                disabled={uploadingRuleId === rule.id}
                                onClick={() => triggerUploadDoc(rule.id, "image")}
                              >
                                <PlusIcon size={12} />
                                {t("上传图片")}
                              </button>
                            </div>
                          </div>

                          <div className="skycu-kb-policy-row">
                            <div className="skycu-kb-policy-text">
                              <span>{t("命中知识图谱/文档时，优先连同相关图片一并发送")}</span>
                              <small className="muted">
                                {t("开启后 Agent 会在回复文字的同时自动关联并优先发送配套图片（自动避开剪贴板覆盖）。")}
                              </small>
                            </div>
                            {renderSwitch({
                              name: `${rule.appName} ${t("优先发送文档图片")}`,
                              enabled: preferImages,
                              pending: busyKey === rule.id,
                              change: (next) =>
                                void upsertRule(
                                  {
                                    id: rule.id,
                                    preferSendKnowledgeImages: next,
                                  },
                                  next
                                    ? t("已开启优先发送知识库图片")
                                    : t("已关闭优先发送知识库图片"),
                                ),
                            })}
                          </div>

                          {rule.knowledgeDocs.length > 0 && (
                            <div className="skycu-kb-groups">
                              <div className="skycu-kb-counts">
                                <span className="skycu-meta-chip">
                                  {t("图谱 {p0}", { p0: String(kbGraphs.length) })}
                                </span>
                                <span className="skycu-meta-chip">
                                  {t("文档 {p0}", { p0: String(kbDocsOnly.length) })}
                                </span>
                                <span className="skycu-meta-chip is-image">
                                  {t("图片 {p0}", { p0: String(kbImages.length) })}
                                </span>
                              </div>
                              <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                                {rule.knowledgeDocs.map((doc) => {
                                  const kindLabel =
                                    doc.kind === "graph"
                                      ? t("图谱")
                                      : doc.kind === "image"
                                        ? t("图片")
                                        : t("文档");
                                  const kwCount = doc.keywords?.length ?? 0;
                                  const idxLabel =
                                    doc.indexStatus === "failed"
                                      ? t("索引失败")
                                      : kwCount > 0
                                        ? t("已索引 · {p0}词", { p0: String(kwCount) })
                                        : doc.kind === "image"
                                          ? t("已存原图 · 优先配发")
                                          : t("已索引");
                                  return (
                                    <span
                                      key={doc.id}
                                      className={`alma-tag-chip skycu-kb-chip is-${doc.kind} ${
                                        doc.indexStatus === "failed" ? "is-failed" : ""
                                      }`}
                                      title={
                                        [doc.summary, doc.filePath]
                                          .filter(Boolean)
                                          .join("\n") || doc.name
                                      }
                                    >
                                      <span className={`skycu-kb-badge is-${doc.kind}`}>
                                        {kindLabel}
                                      </span>
                                      <span>
                                        {doc.name} ({formatBytes(doc.size)} · {idxLabel})
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => void deleteKnowledgeDoc(rule.id, doc.id)}
                                      >
                                        ×
                                      </button>
                                    </span>
                                  );
                                })}
                              </div>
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
        {overview && recentEvents.length > 0 && (
          <div className="settings-section-block">
            <div className="settings-subhead">
              <h4>
                {t("最近监听消息记录")} ({recentEvents.length})
              </h4>
              {totalEventPages > 1 && (
                <div className="skycu-events-pager">
                  <button
                    type="button"
                    className="ghost"
                    disabled={safeEventPage <= 1}
                    onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                  >
                    {t("上一页")}
                  </button>
                  <span className="skycu-events-page-info">
                    {safeEventPage} / {totalEventPages}
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    disabled={safeEventPage >= totalEventPages}
                    onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
                  >
                    {t("下一页")}
                  </button>
                </div>
              )}
            </div>
            <div className="settings-list">
              {pagedEvents.map((ev) => (
                <div key={ev.seq} className="setting-row alma-row-column">
                  <div className="alma-row-spread">
                    <div className="skycu-event-head">
                      <b>
                        [{ev.app}] {ev.isGroup ? t("[群聊] ") : t("[私聊] ")}
                        {ev.chatName}
                        {ev.isGroup && ev.senderName ? ` · ${ev.senderName}` : ""}
                      </b>
                      <span className="skycu-meta-chip">
                        {ev.source === "wxkit_watch" ? "wxkit" : "AX"}
                      </span>
                      {ev.routedSessionId && !ev.error && (
                        <span className="skycu-meta-chip is-accent">
                          {t("已处理")}
                        </span>
                      )}
                    </div>
                    <small className="muted">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </small>
                  </div>
                  <small>{ev.text}</small>
                  {ev.replyPreview && (
                    <small className="skycu-event-reply">
                      {t("回复摘要：")}
                      {ev.replyPreview}
                    </small>
                  )}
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
