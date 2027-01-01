import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { AgentId, Command, State } from "@codexhud/contracts";
import { agentOf } from "@codexhud/contracts";
import { invoke } from "@tauri-apps/api/core";
import {
  BarChartIcon,
  CloseIcon,
  CopyIcon,
  CpuIcon,
  EyeIcon,
  FileDiffIcon,
  FolderIcon,
  GlassIcon,
  InfoIcon,
  KeyboardIcon,
  MoonIcon,
  PaletteIcon,
  PlugIcon,
  RadioIcon,
  RotateCcwIcon,
  SearchIcon,
  SlidersIcon,
  SmartphoneIcon,
  SparklesIcon,
  SunIcon,
  ZapIcon,
} from "../icons";
import { SettingsProjectsPanel } from "./SettingsProjectsPanel";
import { SettingsSkillsPanel } from "./SettingsSkillsPanel";
import { SettingsMcpPanel } from "./SettingsMcpPanel";
import { SettingsChannelsPanel } from "./SettingsChannelsPanel";
import { SettingsSkycuPanel } from "./SettingsSkycuPanel";
import {
  ACCENT_SWATCHES,
  DEFAULT_KEYBINDINGS,
  KEYBINDING_META,
  comboFromEvent,
  countModifiedPreferences,
  formatShortcut,
  isMac,
  type AppPreferences,
  type ChatWidthPreset,
  type DiffColorScheme,
  type DiffLayoutMode,
  type EffortDisplayMode,
  type IslandProgressEffect,
  type LocalePreference,
  type ProjectSortOrder,
  type SendShortcutMode,
  type ShortcutCommandId,
  type SidebarGroupingMode,
  type ThemePreference,
  type TimeFormatPreset,
  type ToolCallVisibility,
} from "../preferences";
import { LOCALE_OPTIONS, t, useLocale } from "../i18n";

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "chat"
  | "diffs"
  | "keybindings"
  | "agents"
  | "projects"
  | "skills"
  | "mcp"
  | "channels"
  | "skycu"
  | "devices"
  | "usage"
  | "about";

interface SectionMeta {
  id: SettingsSectionId;
  title: string;
  description: string;
  group: "偏好配置" | "连接与资源" | "系统";
  icon: ComponentType<{ size?: number; className?: string }>;
  keywords: string;
}

export const SETTINGS_SECTIONS: SectionMeta[] = [
  {
    id: "general",
    title: "常规",
    description: "灵动岛行为、提醒通知、时间格式与侧边栏组织方式。",
    group: "偏好配置",
    icon: SlidersIcon,
    keywords: "常规 语言 国际化 language locale i18n 灵动岛 开机 启动 自启 贴边 拖动 位置 通知 提醒 时间 侧边栏 分组 排序 working shelf",
  },
  {
    id: "appearance",
    title: "外观与排版",
    description: "主题风格（含液态玻璃）、强调色板、界面对比度、字体尺寸与聊天列宽。",
    group: "偏好配置",
    icon: PaletteIcon,
    keywords: "外观 主题 深色 浅色 液态玻璃 玻璃 glass liquid macos 26 透明 毛玻璃 跟随系统 强调色 颜色 对比度 字号 代码字体 宽屏 动效",
  },
  {
    id: "chat",
    title: "聊天与编辑器",
    description: "发送快捷键、工具调用折叠、悬浮小图表、上下文交接与草稿保存。",
    group: "偏好配置",
    icon: ZapIcon,
    keywords: "聊天 输入 发送 回车 enter 工具输出 折叠 用量 小图表 推理 交接 草稿 斜杠指令",
  },
  {
    id: "diffs",
    title: "代码变更 Diff",
    description: "代码对比视图默认布局、自动折行与无障碍色彩方案。",
    group: "偏好配置",
    icon: FileDiffIcon,
    keywords: "diff git 变更 双栏 split 统一 unified 折行 色盲",
  },
  {
    id: "keybindings",
    title: "快捷键",
    description: "查看或自定义全局快捷键绑定，支持一键恢复默认。",
    group: "偏好配置",
    icon: KeyboardIcon,
    keywords: "快捷键 keybindings 键盘 命令面板 搜索 侧边栏",
  },
  {
    id: "agents",
    title: "Agent 管理",
    description: "检测本机 CLI 版本、账号授权状态并控制启用范围。",
    group: "连接与资源",
    icon: CpuIcon,
    keywords: "agent codex claude opencode deepseek workbuddy miaoshou 妙手 catpaw paw gemini qoder kimi qwen cursor copilot goose crush harness2 cli 登录 授权 刷新",
  },
  {
    id: "projects",
    title: "项目",
    description: "管理本地与远程 SSH 项目目录、Worktree 策略、置顶引用与全局 Git 偏好。",
    group: "连接与资源",
    icon: FolderIcon,
    keywords: "项目 目录 工作区 workspace 路径 ssh remote worktree git 置顶 引用",
  },
  {
    id: "skills",
    title: "技能",
    description: "管理本机与各工具目录中的 SKILL.md 技能、自动提炼规则与编码 Agent 同步。",
    group: "连接与资源",
    icon: SparklesIcon,
    keywords: "技能 skill skills skill.md claude codex agents 提炼 同步 启用",
  },
  {
    id: "mcp",
    title: "MCP 服务器",
    description: "配置本地 stdio 与远程 HTTP/SSE MCP 服务器、探测工具与资源、浏览市场一键安装。",
    group: "连接与资源",
    icon: PlugIcon,
    keywords: "mcp server 服务器 stdio sse http 工具 tools resources 市场 marketplace",
  },
  {
    id: "channels",
    title: "渠道",
    description: "接入 Telegram、Discord、飞书、Lark、钉钉、微信、Raft 与邮箱收发。",
    group: "连接与资源",
    icon: RadioIcon,
    keywords: "渠道 channel telegram discord 飞书 feishu lark 钉钉 dingtalk 微信 weixin wechat raft 邮箱 email imap smtp bot",
  },
  ...(isMac
    ? [
        {
          id: "skycu" as const,
          title: "SkyCU 监听",
          description:
            "基于 macOS 原生辅助功能 API 监听桌面应用消息，按卡片配置 Agent、会话、Skill 与知识图谱。",
          group: "连接与资源" as const,
          icon: EyeIcon,
          keywords:
            "skycu 监听 watch monitor whatsapp instagram facebook 知乎 小红书 抖音 qq 微信 企业微信 钉钉 飞书 telegram 知识图谱 skill",
        },
      ]
    : []),
  {
    id: "devices",
    title: "账号与连接",
    description: "账号登录、局域网与加密隧道直连配置。",
    group: "连接与资源",
    icon: SmartphoneIcon,
    keywords: "账号 登录 设备 连接 隧道 二维码",
  },
  {
    id: "usage",
    title: "Token 用量",
    description: "查看各 Agent 累计 Token 消耗、估算费用与订阅额度快照。",
    group: "连接与资源",
    icon: BarChartIcon,
    keywords: "token 用量 统计 费用 余额 额度 缓存",
  },
  {
    id: "about",
    title: "关于与诊断",
    description: "运行时连接状态、配置导入导出与本地缓存维护。",
    group: "系统",
    icon: InfoIcon,
    keywords: "关于 版本 诊断 导出 配置 缓存 清理",
  },
];

interface SettingsCenterProps {
  state: State;
  connectionError: string;
  prefs: AppPreferences;
  onUpdatePrefs: (patch: Partial<AppPreferences>) => void;
  onUpdateKeybinding: (id: ShortcutCommandId, combo: string) => void;
  onResetPrefs: () => void;
  activeSection: SettingsSectionId;
  onSelectSection: (section: SettingsSectionId) => void;
  onClose: () => void;
  island: boolean;
  onToggleIsland: (visible: boolean) => void;
  chosenWorkspace: string;
  callLocal: <T>(command: Command) => Promise<T>;
  onRefreshState: () => void;
  onOpenWorkspaceChat: (workspaceId: string) => void;
  onAddDirectory: () => Promise<string | undefined>;
  onClearDrafts: () => void;
  onSetCommitAgent: (agent: AgentId | null) => Promise<void> | void;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  renderSwitch: (props: {
    name: string;
    enabled: boolean;
    pending?: boolean;
    change: (enabled: boolean) => void;
  }) => ReactNode;
  renderAgentsPanel: () => ReactNode;
  renderDevicesPanel: () => ReactNode;
  renderUsagePanel: () => ReactNode;
}

export function SettingsCenter({
  state,
  connectionError,
  prefs,
  onUpdatePrefs,
  onUpdateKeybinding,
  onResetPrefs,
  activeSection,
  onSelectSection,
  onClose,
  island,
  onToggleIsland,
  chosenWorkspace,
  callLocal,
  onRefreshState,
  onOpenWorkspaceChat,
  onAddDirectory,
  onClearDrafts,
  onSetCommitAgent,
  onNotify,
  renderSwitch,
  renderAgentsPanel,
  renderDevicesPanel,
  renderUsagePanel,
}: SettingsCenterProps) {
  useLocale();
  const [navSearch, setNavSearch] = useState("");
  const [kbSearch, setKbSearch] = useState("");
  const [islandAutostart, setIslandAutostart] = useState(false);
  const [islandAutostartPending, setIslandAutostartPending] = useState(false);
  const [recordingKb, setRecordingKb] = useState<ShortcutCommandId | null>(
    null,
  );
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void invoke<boolean>("island_autostart_get")
      .then((enabled) => {
        if (active) setIslandAutostart(Boolean(enabled));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleToggleIslandAutostart(enabled: boolean) {
    if (islandAutostartPending) return;
    setIslandAutostartPending(true);
    try {
      const next = await invoke<boolean>("island_autostart_set", { enabled });
      setIslandAutostart(Boolean(next));
      onNotify(
        next ? t("已开启灵动岛独立开机自动启动") : t("已关闭灵动岛开机自动启动"),
        "success",
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("更新灵动岛开机启动失败"),
        "error",
      );
    } finally {
      setIslandAutostartPending(false);
    }
  }

  async function handleResetIslandPosition() {
    try {
      await invoke("island_reset_position");
      onNotify(t("已重置灵动岛到屏幕顶部居中位置"), "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("重置灵动岛位置失败"),
        "error",
      );
    }
  }

  const modifiedCount = useMemo(
    () => countModifiedPreferences(prefs),
    [prefs],
  );

  // 按 "/" 键快捷聚焦左侧设置搜索（对齐 t3code）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (recordingKb) return;
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (!isInput && e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recordingKb]);

  // 快捷键录制监听
  useEffect(() => {
    if (!recordingKb) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecordingKb(null);
        return;
      }
      const combo = comboFromEvent(e);
      if (combo) {
        onUpdateKeybinding(recordingKb, combo);
        setRecordingKb(null);
        onNotify(t("已更新快捷键为 {p0}", { p0: formatShortcut(combo) }), "success");
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [recordingKb, onUpdateKeybinding, onNotify]);

  const filteredSections = useMemo(() => {
    const q = navSearch.trim().toLocaleLowerCase();
    if (!q) return SETTINGS_SECTIONS;
    return SETTINGS_SECTIONS.filter((sec) =>
      `${t(sec.title)} ${t(sec.description)} ${sec.title} ${sec.description} ${sec.keywords}`
        .toLocaleLowerCase()
        .includes(q),
    );
  }, [navSearch]);

  const groupedSections = useMemo(() => {
    const order: SectionMeta["group"][] = ["偏好配置", "连接与资源", "系统"];
    return order
      .map((group) => ({
        group,
        items: filteredSections.filter((s) => s.group === group),
      }))
      .filter((g) => g.items.length > 0);
  }, [filteredSections]);

  const currentMeta =
    SETTINGS_SECTIONS.find((s) => s.id === activeSection) ??
    SETTINGS_SECTIONS[0];

  const handleCopyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(t("已复制{p0}", { p0: label }), "success");
    } catch {
      onNotify(t("复制失败，请检查剪贴板权限"), "error");
    }
  };

  const handleExportConfig = async () => {
    const payload = JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        preferences: prefs,
        islandVisible: island,
      },
      null,
      2,
    );
    await handleCopyText(payload, t("配置 JSON 到剪贴板"));
  };

  const handleDesktopNotifToggle = async (enabled: boolean) => {
    if (enabled && typeof Notification !== "undefined") {
      if (Notification.permission === "default") {
        try {
          const perm = await Notification.requestPermission();
          if (perm !== "granted") {
            onNotify(t("系统未授予桌面通知权限"), "error");
            onUpdatePrefs({ desktopNotifications: false });
            return;
          }
        } catch {
          // 忽略权限请求异常
        }
      } else if (Notification.permission === "denied") {
        onNotify(t("桌面通知权限已被系统禁用，请在系统设置中开启"), "error");
        onUpdatePrefs({ desktopNotifications: false });
        return;
      }
    }
    onUpdatePrefs({ desktopNotifications: enabled });
  };

  return (
    <div className="settings-shell">
      {/* 左侧可搜索分组导航（复刻 t3code SettingsSidebarNav） */}
      <aside className="settings-nav-rail" aria-label={t("设置分组导航")}>
        <div className="settings-nav-search">
          <SearchIcon size={13} className="settings-nav-search-icon" />
          <input
            ref={searchRef}
            type="search"
            placeholder={t("搜索设置…")}
            aria-label={t("搜索设置项")}
            value={navSearch}
            onChange={(e) => setNavSearch(e.target.value)}
          />
          {!navSearch && <kbd>/</kbd>}
        </div>

        <nav className="settings-nav-groups">
          {!groupedSections.length ? (
            <div className="settings-nav-empty">{t("无匹配设置项")}</div>
          ) : (
            groupedSections.map(({ group, items }) => (
              <div className="settings-nav-group" key={group}>
                <div className="settings-nav-group-label">{t(group)}</div>
                {items.map((sec) => {
                  const Icon = sec.icon;
                  const active = sec.id === activeSection;
                  return (
                    <button
                      type="button"
                      key={sec.id}
                      className={`settings-nav-item ${active ? "is-active" : ""}`}
                      aria-current={active ? "page" : undefined}
                      onClick={() => onSelectSection(sec.id)}
                    >
                      <Icon size={14} />
                      <span>{t(sec.title)}</span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </nav>

        <div className="settings-nav-footer">
          <button
            type="button"
            className="settings-reset-btn"
            disabled={modifiedCount === 0}
            onClick={() => {
              onResetPrefs();
              onNotify(t("已恢复全部默认偏好设置"), "info");
            }}
          >
            <RotateCcwIcon size={13} />
            <span>
              {t("恢复默认设置")}{modifiedCount > 0 ? ` (${modifiedCount})` : ""}
            </span>
          </button>
        </div>
      </aside>

      {/* 右侧内容区 */}
      <div className="settings-content-pane">
        <div className="settings-pane-header">
          <div>
            <h2>{t(currentMeta.title)}</h2>
            <p>{t(currentMeta.description)}</p>
          </div>
          <button
            type="button"
            className="ghost"
            onClick={onClose}
            title={t("返回工作台")}
          >
            <CloseIcon size={13} />
            {t("返回聊天")}
          </button>
        </div>

        {/* 1. 常规 */}
        {activeSection === "general" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("语言与地区")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("界面语言")}</b>
                      <small>
                        {t("切换主窗口与桌面灵动岛的显示语言，支持跟随系统或手动指定。")}
                      </small>
                    </div>
                    <div className="segmented-group" style={{ flexWrap: "wrap" }}>
                      {LOCALE_OPTIONS.map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          aria-pressed={prefs.locale === opt.id}
                          className={`segmented-btn ${
                            prefs.locale === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ locale: opt.id as LocalePreference })
                          }
                        >
                          {opt.id === "system" ? t("跟随系统") : opt.nativeLabel}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("灵动岛与工作台")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("桌面灵动岛")}</b>
                      <small>
                        {t("常驻屏幕边缘显示 Agent 状态、剩余额度与快捷审批；鼠标长按可拖动并自动贴边记忆位置，关闭主窗口不影响灵动岛使用。")}
                      </small>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        onClick={() => void handleResetIslandPosition()}
                        title={t("恢复灵动岛到屏幕顶部居中")}
                      >
                        <RotateCcwIcon size={13} />
                        {t("重置位置")}
                      </button>
                      {renderSwitch({
                        name: t("桌面灵动岛"),
                        enabled: island,
                        change: onToggleIsland,
                      })}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("灵动岛开机自动启动")}</b>
                      <small>
                        {t("系统登录时独立在后台启动并显示灵动岛（不自动弹出主窗口），关闭主窗口后灵动岛仍继续独立工作。")}
                      </small>
                    </div>
                    {renderSwitch({
                      name: t("灵动岛开机自动启动"),
                      enabled: islandAutostart,
                      pending: islandAutostartPending,
                      change: (v) => void handleToggleIslandAutostart(v),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("任务进度动效风格")}</b>
                      <small>
                        {t("选择灵动岛任务卡片的背景动态进度效果：状态烟雾、量子噪点或液态涌浪。")}
                      </small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "stateSmoke", label: t("状态烟雾") },
                          { id: "dropField", label: t("量子噪点") },
                          { id: "sloshFlow", label: t("液态涌浪") },
                        ] as { id: IslandProgressEffect; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          aria-pressed={prefs.islandProgressEffect === opt.id}
                          className={`segmented-btn ${
                            prefs.islandProgressEffect === opt.id
                              ? "chosen"
                              : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ islandProgressEffect: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("授权与任务消息自动弹出")}</b>
                      <small>
                        {t("收到新的授权批准请求或关键任务提醒时，自动展开灵动岛消息栏并显示快捷批准按钮。")}
                      </small>
                    </div>
                    {renderSwitch({
                      name: t("授权与任务消息自动弹出"),
                      enabled: prefs.islandAutoPopup,
                      change: (v) => onUpdatePrefs({ islandAutoPopup: v }),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("应用内状态提示 (Toast)")}</b>
                      <small>
                        {t("显示会话、授权和订阅额度重置等应用内提示。")}
                      </small>
                    </div>
                    {renderSwitch({
                      name: t("应用内状态提示"),
                      enabled: prefs.inAppNotifications,
                      change: (v) => onUpdatePrefs({ inAppNotifications: v }),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("系统桌面通知")}</b>
                      <small>
                        {t("后台收到授权请求、任务错误或确认订阅额度重置时发送系统通知。")}
                      </small>
                    </div>
                    {renderSwitch({
                      name: t("系统桌面通知"),
                      enabled: prefs.desktopNotifications,
                      change: (v) => void handleDesktopNotifToggle(v),
                    })}
                  </div>
                </div>
              </div>

              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("侧边栏与时间显示")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("进行中置顶区 (Working Shelf)")}</b>
                      <small>
                        {t("在侧边栏顶部置顶显示所有正在运行或等待授权的会话，方便跨项目盯盘。")}
                      </small>
                    </div>
                    {renderSwitch({
                      name: t("进行中置顶区"),
                      enabled: prefs.sidebarWorkingShelf,
                      change: (v) => onUpdatePrefs({ sidebarWorkingShelf: v }),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("侧边栏会话组织方式")}</b>
                      <small>{t("按项目目录树分组展示，或按最近活跃顺序平铺所有会话。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "workspace", label: t("项目树") },
                          { id: "flat", label: t("平铺列表") },
                        ] as { id: SidebarGroupingMode; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.sidebarGrouping === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ sidebarGrouping: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("项目排序方式")}</b>
                      <small>{t("控制侧边栏项目目录的默认排列顺序。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "recent", label: t("最近活跃") },
                          { id: "name", label: t("名称 A-Z") },
                        ] as { id: ProjectSortOrder; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.projectSortOrder === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ projectSortOrder: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("消息时间格式")}</b>
                      <small>{t("设置对话时间轴中消息时间戳的显示制式。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "24h", label: t("24 小时") },
                          { id: "12h", label: t("12 小时") },
                          { id: "system", label: t("跟随系统") },
                        ] as { id: TimeFormatPreset; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.timestampFormat === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ timestampFormat: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 2. 外观与排版 */}
        {activeSection === "appearance" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("色彩主题")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("外观模式")}</b>
                      <small>
                        {t("选择深色、浅色、跟随系统，或开启苹果 26 液态玻璃（主界面与灵动岛同步生效）。")}
                      </small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "system", label: t("跟随系统") },
                          { id: "dark", label: t("深色"), icon: MoonIcon },
                          { id: "light", label: t("浅色"), icon: SunIcon },
                          { id: "glass", label: t("液态玻璃"), icon: GlassIcon },
                        ] as {
                          id: ThemePreference;
                          label: string;
                          icon?: ComponentType<{ size?: number }>;
                        }[]
                      ).map((opt) => {
                        const Icon = opt.icon;
                        return (
                          <button
                            type="button"
                            key={opt.id}
                            aria-pressed={prefs.theme === opt.id}
                            className={`segmented-btn ${
                              prefs.theme === opt.id ? "chosen" : ""
                            }`}
                            onClick={() => onUpdatePrefs({ theme: opt.id })}
                          >
                            {Icon && <Icon size={12} />}
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {prefs.theme === "glass" && (
                    <>
                      <div className="setting-row">
                        <div className="setting-name">
                          <b>{t("灵动岛液态玻璃通透度")}</b>
                          <small>
                            {t("调节顶部纯黑刘海向下方通透液态玻璃过渡的羽化比例（越高越通透）。")}
                          </small>
                        </div>
                        <div className="range-control">
                          <input
                            type="range"
                            min={20}
                            max={80}
                            step={1}
                            value={Math.round(prefs.islandGlassDegree * 100)}
                            aria-label={t("灵动岛液态玻璃通透度")}
                            onChange={(e) =>
                              onUpdatePrefs({
                                islandGlassDegree: Number(e.target.value) / 100,
                              })
                            }
                          />
                          <span className="range-value">
                            {Math.round(prefs.islandGlassDegree * 100)}%
                          </span>
                        </div>
                      </div>

                      <div className="setting-row">
                        <div className="setting-name">
                          <b>{t("液态玻璃暗度底色")}</b>
                          <small>
                            {t("控制玻璃底层黑色压暗强度，兼顾背景折射与文字可读性。")}
                          </small>
                        </div>
                        <div className="range-control">
                          <input
                            type="range"
                            min={0}
                            max={55}
                            step={1}
                            value={Math.round(prefs.islandGlassTint * 100)}
                            aria-label={t("液态玻璃暗度底色")}
                            onChange={(e) =>
                              onUpdatePrefs({
                                islandGlassTint: Number(e.target.value) / 100,
                              })
                            }
                          />
                          <span className="range-value">
                            {Math.round(prefs.islandGlassTint * 100)}%
                          </span>
                        </div>
                      </div>
                    </>
                  )}

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("全局强调色")}</b>
                      <small>{t("用于选中态、聚焦环、发送按钮与主操作高亮。")}</small>
                    </div>
                    <div className="accent-swatches" role="radiogroup" aria-label={t("全局强调色")}>
                      {ACCENT_SWATCHES.map((sw) => {
                        const active = prefs.accent === sw.id;
                        return (
                          <button
                            type="button"
                            key={sw.id}
                            role="radio"
                            aria-checked={active}
                            className={`accent-swatch ${active ? "is-active" : ""}`}
                            title={t(sw.label)}
                            onClick={() => onUpdatePrefs({ accent: sw.id })}
                          >
                            <span
                              className="accent-swatch-dot"
                              style={{ background: sw.dark }}
                            />
                            <span>{t(sw.label)}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("界面对比度")}</b>
                      <small>{t("调整边框线条与文字层级的视觉对比强度。")}</small>
                    </div>
                    <div className="segmented-group">
                      {[
                        { val: 0, label: t("柔和") },
                        { val: 1, label: t("标准") },
                        { val: 2, label: t("高对比") },
                      ].map((opt) => (
                        <button
                          type="button"
                          key={opt.val}
                          className={`segmented-btn ${
                            prefs.contrast === opt.val ? "chosen" : ""
                          }`}
                          onClick={() => onUpdatePrefs({ contrast: opt.val })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("排版与布局")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("对话区阅读宽度")}</b>
                      <small>{t("控制消息流与输入卡片的最大水平宽度。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "comfortable", label: t("舒适 760px") },
                          { id: "wide", label: t("宽幅 960px") },
                          { id: "full", label: t("铺满全宽") },
                        ] as { id: ChatWidthPreset; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.chatWidth === opt.id ? "chosen" : ""
                          }`}
                          onClick={() => onUpdatePrefs({ chatWidth: opt.id })}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("界面正文字号")}</b>
                      <small>{t("调整消息文本与界面控件字体大小（当前")} {prefs.fontSizeUi}px）。</small>
                    </div>
                    <div className="slider-control">
                      <input
                        type="range"
                        min={12}
                        max={16}
                        step={0.5}
                        value={prefs.fontSizeUi}
                        onChange={(e) =>
                          onUpdatePrefs({
                            fontSizeUi: parseFloat(e.target.value),
                          })
                        }
                      />
                      <span className="slider-val">{prefs.fontSizeUi}px</span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("代码与 Diff 字号")}</b>
                      <small>{t("控制代码块、工具输出与代码对比字号（当前")} {prefs.fontSizeCode}px）。</small>
                    </div>
                    <div className="slider-control">
                      <input
                        type="range"
                        min={11}
                        max={15}
                        step={0.5}
                        value={prefs.fontSizeCode}
                        onChange={(e) =>
                          onUpdatePrefs({
                            fontSizeCode: parseFloat(e.target.value),
                          })
                        }
                      />
                      <span className="slider-val">{prefs.fontSizeCode}px</span>
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("减少动态效果")}</b>
                      <small>{t("关闭过渡动画与微动效以获得更即时的响应反馈。")}</small>
                    </div>
                    {renderSwitch({
                      name: t("减少动态效果"),
                      enabled: prefs.reduceMotion,
                      change: (v) => onUpdatePrefs({ reduceMotion: v }),
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3. 聊天与编辑器 */}
        {activeSection === "chat" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("输入与发送")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("发送消息快捷键")}</b>
                      <small>{t("选择 Enter 直接发送（Shift+Enter 换行）或 ⌘/Ctrl+Enter 发送。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "enter", label: t("↵ 直接发送") },
                          { id: "mod-enter-only", label: t("⌘/Ctrl+↵ 发送") },
                        ] as { id: SendShortcutMode; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          aria-pressed={prefs.sendShortcut === opt.id}
                          className={`segmented-btn ${
                            prefs.sendShortcut === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ sendShortcut: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("启用斜杠指令 (/)")}</b>
                      <small>{t("在输入框开头键入 / 快速触发新建对话、清空草稿、打开 Git 变更与用量统计等命令。")}</small>
                    </div>
                    {renderSwitch({
                      name: t("启用斜杠指令"),
                      enabled: prefs.slashCommands,
                      change: (v) => onUpdatePrefs({ slashCommands: v }),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("按会话自动保存草稿")}</b>
                      <small>{t("切换会话或重启应用时自动保留尚未发送的输入内容。")}</small>
                    </div>
                    {renderSwitch({
                      name: t("按会话自动保存草稿"),
                      enabled: prefs.saveDrafts,
                      change: (v) => onUpdatePrefs({ saveDrafts: v }),
                    })}
                  </div>
                </div>
              </div>

              <div className="settings-group-block">
                <h3 className="settings-subhead">{t("消息展示与悬浮指标")}</h3>
                <div className="settings-list">
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("发送按钮左侧用量与余额小图表")}</b>
                      <small>{t("显示额度圆环、Token/费用迷你柱状图与上下文占用环，鼠标经过自动弹出详情。")}</small>
                    </div>
                    {renderSwitch({
                      name: t("发送按钮左侧用量小图表"),
                      enabled: prefs.showUsageDock,
                      change: (v) => onUpdatePrefs({ showUsageDock: v }),
                    })}
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("工具输出默认展开策略")}</b>
                      <small>{t("控制聊天流中命令行/工具返回块默认展开、折叠或隐藏。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "expanded", label: t("默认展开") },
                          { id: "collapsed", label: t("默认折叠") },
                          { id: "hidden", label: t("隐藏工具块") },
                        ] as { id: ToolCallVisibility; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.toolCallVisibility === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ toolCallVisibility: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("推理强度标签样式")}</b>
                      <small>{t("在模型选择器中展示文字档位（低/中/高）或信号格强度。")}</small>
                    </div>
                    <div className="segmented-group">
                      {(
                        [
                          { id: "label", label: t("文字档位") },
                          { id: "bars", label: t("简洁圆点") },
                        ] as { id: EffortDisplayMode; label: string }[]
                      ).map((opt) => (
                        <button
                          type="button"
                          key={opt.id}
                          className={`segmented-btn ${
                            prefs.effortDisplay === opt.id ? "chosen" : ""
                          }`}
                          onClick={() =>
                            onUpdatePrefs({ effortDisplay: opt.id })
                          }
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-name">
                      <b>{t("切换模型默认携带上下文交接")}</b>
                      <small>{t("在活跃会话切换模型或 Agent 时默认勾选携带对话摘要。")}</small>
                    </div>
                    {renderSwitch({
                      name: t("默认携带上下文交接"),
                      enabled: prefs.autoHandoffContext,
                      change: (v) => onUpdatePrefs({ autoHandoffContext: v }),
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 4. 代码 Diff */}
        {activeSection === "diffs" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="settings-list">
                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("AI 起草提交信息 Agent")}</b>
                    <small>
                      {t("指定用于自动起草 Git Commit Message 的 Agent（桌面端与手机端共用此配置）。")}
                    </small>
                  </div>
                  <select
                    className="git-repo-select"
                    style={{ maxWidth: 220 }}
                    aria-label={t("AI 起草提交信息 Agent")}
                    value={state.commitAgent ?? ""}
                    onChange={(e) => {
                      const val = e.target.value;
                      void onSetCommitAgent(val ? (val as AgentId) : null);
                    }}
                  >
                    <option value="">{t("自动选择（首个可用 Agent）")}</option>
                    {state.agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {agentOf(a.id).name}
                        {!a.installed ? ` (${t("未安装")})` : !a.enabled ? ` (${t("未启用")})` : ""}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("默认 Diff 对比布局")}</b>
                    <small>{t("在右侧 Git 变更面板中默认采用统一单栏（Unified）或左右双栏对比（Split）。")}</small>
                  </div>
                  <div className="segmented-group">
                    {(
                      [
                        { id: "unified", label: t("统一单栏") },
                        { id: "split", label: t("双栏对比") },
                      ] as { id: DiffLayoutMode; label: string }[]
                    ).map((opt) => (
                      <button
                        type="button"
                        key={opt.id}
                        className={`segmented-btn ${
                          prefs.diffLayout === opt.id ? "chosen" : ""
                        }`}
                        onClick={() => onUpdatePrefs({ diffLayout: opt.id })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("长代码行自动折行")}</b>
                    <small>{t("开启后 Diff 面板不再产生水平滚动条，长行自动换行显示。")}</small>
                  </div>
                  {renderSwitch({
                    name: t("长代码行自动折行"),
                    enabled: prefs.diffWordWrap,
                    change: (v) => onUpdatePrefs({ diffWordWrap: v }),
                  })}
                </div>

                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("增删行配色方案")}</b>
                    <small>{t("提供传统红绿或蓝橙高区分度色盲友好配色。")}</small>
                  </div>
                  <div className="segmented-group">
                    {(
                      [
                        { id: "classic", label: t("经典绿 / 红") },
                        { id: "colorblind", label: t("蓝 / 橙友好") },
                      ] as { id: DiffColorScheme; label: string }[]
                    ).map((opt) => (
                      <button
                        type="button"
                        key={opt.id}
                        className={`segmented-btn ${
                          prefs.diffColorScheme === opt.id ? "chosen" : ""
                        }`}
                        onClick={() =>
                          onUpdatePrefs({ diffColorScheme: opt.id })
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. 快捷键 */}
        {activeSection === "keybindings" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="kb-toolbar">
                <div className="settings-nav-search kb-search">
                  <SearchIcon size={13} className="settings-nav-search-icon" />
                  <input
                    type="search"
                    placeholder={t("筛选快捷键命令…")}
                    value={kbSearch}
                    onChange={(e) => setKbSearch(e.target.value)}
                  />
                </div>
                <small className="muted">
                  {t("点击任意按键胶囊后按下新组合键即可录制，按 Esc 取消。")}
                </small>
              </div>

              <div className="settings-list">
                {KEYBINDING_META.filter((item) => {
                  const q = kbSearch.trim().toLocaleLowerCase();
                  if (!q) return true;
                  return `${t(item.label)} ${t(item.description)} ${t(item.group)} ${item.label} ${item.description} ${item.group}`
                    .toLocaleLowerCase()
                    .includes(q);
                }).map((item) => {
                  const currentCombo = prefs.keybindings[item.id];
                  const isDefault =
                    currentCombo === DEFAULT_KEYBINDINGS[item.id];
                  const isRecording = recordingKb === item.id;
                  return (
                    <div className="setting-row" key={item.id}>
                      <div className="setting-name">
                        <b>
                          {t(item.label)}
                          <span className="kb-group-tag">{t(item.group)}</span>
                        </b>
                        <small>{t(item.description)}</small>
                      </div>
                      <div className="actions">
                        <button
                          type="button"
                          className={`kb-cap-btn ${isRecording ? "is-recording" : ""}`}
                          onClick={() =>
                            setRecordingKb(isRecording ? null : item.id)
                          }
                        >
                          {isRecording
                            ? t("请按下组合键…")
                            : formatShortcut(currentCombo)}
                        </button>
                        {!isDefault && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={t("恢复此项默认快捷键")}
                            aria-label={t("恢复 {p0} 默认快捷键", { p0: t(item.label) })}
                            onClick={() =>
                              onUpdateKeybinding(
                                item.id,
                                DEFAULT_KEYBINDINGS[item.id],
                              )
                            }
                          >
                            <RotateCcwIcon size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* 6. 项目 */}
        {activeSection === "projects" && (
          <SettingsProjectsPanel
            state={state}
            chosenWorkspace={chosenWorkspace}
            callLocal={callLocal}
            onRefreshState={onRefreshState}
            onOpenWorkspaceChat={onOpenWorkspaceChat}
            onAddDirectory={onAddDirectory}
            onNotify={onNotify}
            renderSwitch={renderSwitch}
          />
        )}

        {/* 6.1 技能 */}
        {activeSection === "skills" && (
          <SettingsSkillsPanel
            workspacePath={
              state.workspaces.find((w) => w.id === chosenWorkspace)?.path
            }
            callLocal={callLocal}
            onNotify={onNotify}
            renderSwitch={renderSwitch}
          />
        )}

        {/* 6.2 MCP 服务器 */}
        {activeSection === "mcp" && (
          <SettingsMcpPanel callLocal={callLocal} onNotify={onNotify} />
        )}

        {/* 6.3 渠道 */}
        {activeSection === "channels" && (
          <SettingsChannelsPanel
            state={state}
            callLocal={callLocal}
            onNotify={onNotify}
            renderSwitch={renderSwitch}
          />
        )}

        {/* 6.4 SkyCU 系统级消息监听（仅 macOS） */}
        {isMac && activeSection === "skycu" && (
          <SettingsSkycuPanel
            state={state}
            callLocal={callLocal}
            onNotify={onNotify}
            renderSwitch={renderSwitch}
          />
        )}

        {/* 7. Agent 管理 */}
        {activeSection === "agents" && renderAgentsPanel()}

        {/* 8. 设备连接 */}
        {activeSection === "devices" && renderDevicesPanel()}

        {/* 9. Token 用量 */}
        {activeSection === "usage" && renderUsagePanel()}

        {/* 10. 关于与诊断 */}
        {activeSection === "about" && (
          <div className="settings-scroll">
            <div className="settings-container">
              <div className="settings-card about-card">
                <div className="about-kv-grid">
                  <div className="about-kv">
                    <span>{t("应用名称")}</span>
                    <strong>CodexHUD Desktop</strong>
                  </div>
                  <div className="about-kv">
                    <span>{t("本机运行时")}</span>
                    <strong>
                      {connectionError ? t("断开 / 异常") : t("运行正常 (Tauri IPC)")}
                    </strong>
                  </div>
                  <div className="about-kv">
                    <span>{t("已注册项目目录")}</span>
                    <strong>{state.workspaces.length}</strong>
                  </div>
                  <div className="about-kv">
                    <span>{t("历史会话 / 群聊")}</span>
                    <strong>
                      {state.sessions.length} / {state.groups.length}
                    </strong>
                  </div>
                  <div className="about-kv">
                    <span>{t("已启用 Agent")}</span>
                    <strong>
                      {state.agents.filter((a) => a.enabled).length} /{" "}
                      {state.agents.length}
                    </strong>
                  </div>
                  <div className="about-kv">
                    <span>{t("待处理审批")}</span>
                    <strong>{state.approvals.length}</strong>
                  </div>
                </div>
              </div>

              <div className="settings-list">
                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("导出当前偏好配置")}</b>
                    <small>{t("将外观、编辑器、Diff 与快捷键配置以 JSON 格式复制到剪贴板。")}</small>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleExportConfig()}
                  >
                    <CopyIcon size={13} />
                    {t("复制配置 JSON")}
                  </button>
                </div>

                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("清除已保存的会话草稿")}</b>
                    <small>{t("清空本地缓存的未发送草稿，不会影响已有的历史对话记录。")}</small>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onClearDrafts();
                      onNotify(t("已清空本地会话草稿缓存"), "info");
                    }}
                  >
                    {t("清空草稿")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
