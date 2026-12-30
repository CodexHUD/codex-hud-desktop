import type { AgentId, Message, TokenCounts } from "@codexhud/contracts";
import {
  getIntlLocale,
  isLocalePreference,
  setLocalePreference,
  t,
  type LocalePreference,
} from "./i18n";

export type { LocalePreference };
export type ThemePreference = "system" | "dark" | "light" | "glass";
export type ResolvedTheme = "dark" | "light" | "glass";
export type AccentPreset =
  | "blue"
  | "emerald"
  | "amber"
  | "violet"
  | "rose"
  | "mono";
export type ChatWidthPreset = "comfortable" | "wide" | "full";
export type TimeFormatPreset = "system" | "24h" | "12h";
export type SendShortcutMode = "mod-enter-only" | "enter";
export type ToolCallVisibility = "expanded" | "collapsed" | "hidden";
export type DiffLayoutMode = "unified" | "split";
export type DiffColorScheme = "classic" | "colorblind";
export type SidebarGroupingMode = "workspace" | "flat";
export type ProjectSortOrder = "recent" | "name";
export type EffortDisplayMode = "label" | "bars";
export type IslandProgressEffect = "stateSmoke" | "dropField" | "sloshFlow";

export type ShortcutCommandId =
  | "commandPalette"
  | "searchSessions"
  | "newChat"
  | "toggleSidebar"
  | "toggleGitPanel"
  | "openSettings"
  | "toggleTheme";

export interface AppPreferences {
  // 常规
  locale: LocalePreference;
  inAppNotifications: boolean;
  desktopNotifications: boolean;
  islandProgressEffect: IslandProgressEffect;
  islandAutoPopup: boolean;
  islandGlassDegree: number; // 0.20 - 0.80, QuotaView IslandGlassDegree
  islandGlassTint: number; // 0.00 - 0.55, QuotaView IslandGlassTint
  timestampFormat: TimeFormatPreset;
  sidebarGrouping: SidebarGroupingMode;
  sidebarWorkingShelf: boolean;
  projectSortOrder: ProjectSortOrder;

  // 外观与排版
  theme: ThemePreference;
  accent: AccentPreset;
  contrast: number; // 0 = 柔和, 1 = 标准, 2 = 高对比
  chatWidth: ChatWidthPreset;
  fontSizeUi: number; // 12 - 16
  fontSizeCode: number; // 11 - 15
  reduceMotion: boolean;

  // 聊天与编辑器
  sendShortcut: SendShortcutMode;
  toolCallVisibility: ToolCallVisibility;
  showUsageDock: boolean;
  effortDisplay: EffortDisplayMode;
  autoHandoffContext: boolean;
  saveDrafts: boolean;
  slashCommands: boolean;

  // Diff 与代码
  diffLayout: DiffLayoutMode;
  diffWordWrap: boolean;
  diffColorScheme: DiffColorScheme;

  // 快捷键
  keybindings: Record<ShortcutCommandId, string>;
}

export const DEFAULT_KEYBINDINGS: Record<ShortcutCommandId, string> = {
  commandPalette: "mod+k",
  searchSessions: "mod+p",
  newChat: "mod+n",
  toggleSidebar: "mod+b",
  toggleGitPanel: "mod+g",
  openSettings: "mod+,",
  toggleTheme: "mod+shift+l",
};

export const KEYBINDING_META: {
  id: ShortcutCommandId;
  label: string;
  description: string;
  group: "导航" | "工作台" | "外观";
}[] = [
  {
    id: "commandPalette",
    label: "打开命令面板",
    description: "快速搜索并执行全部应用操作与页面跳转",
    group: "导航",
  },
  {
    id: "searchSessions",
    label: "搜索侧边栏会话",
    description: "聚焦侧边栏搜索框以筛选历史对话",
    group: "导航",
  },
  {
    id: "openSettings",
    label: "打开 / 关闭设置中心",
    description: "在工作台与设置中心之间切换",
    group: "导航",
  },
  {
    id: "newChat",
    label: "新建对话",
    description: "回到聊天窗口准备开启新对话",
    group: "工作台",
  },
  {
    id: "toggleSidebar",
    label: "折叠 / 展开侧边栏",
    description: "切换左侧项目树导航栏宽度",
    group: "工作台",
  },
  {
    id: "toggleGitPanel",
    label: "开关 Git 变更面板",
    description: "显示或隐藏右侧 Git Diff 面板",
    group: "工作台",
  },
  {
    id: "toggleTheme",
    label: "切换外观主题",
    description: "在深色、浅色与液态玻璃外观之间快速切换",
    group: "外观",
  },
];

export const DEFAULT_PREFERENCES: AppPreferences = {
  locale: "system",
  inAppNotifications: true,
  desktopNotifications: false,
  islandProgressEffect: "dropField",
  islandAutoPopup: true,
  islandGlassDegree: 0.45,
  islandGlassTint: 0,
  timestampFormat: "24h",
  sidebarGrouping: "workspace",
  sidebarWorkingShelf: true,
  projectSortOrder: "recent",

  theme: "dark",
  accent: "blue",
  contrast: 1,
  chatWidth: "comfortable",
  fontSizeUi: 13.5,
  fontSizeCode: 12,
  reduceMotion: false,

  sendShortcut: "enter",
  toolCallVisibility: "collapsed",
  showUsageDock: true,
  effortDisplay: "label",
  autoHandoffContext: true,
  saveDrafts: true,
  slashCommands: true,

  diffLayout: "unified",
  diffWordWrap: false,
  diffColorScheme: "classic",

  keybindings: { ...DEFAULT_KEYBINDINGS },
};

const STORAGE_KEY = "codexhud.preferences.v1";

export function loadPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      // 兼容旧版单一 theme key
      const legacyTheme = localStorage.getItem("theme");
      if (
        legacyTheme === "light" ||
        legacyTheme === "dark" ||
        legacyTheme === "glass"
      ) {
        return { ...DEFAULT_PREFERENCES, theme: legacyTheme };
      }
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    const validLocale: LocalePreference = isLocalePreference(parsed.locale)
      ? parsed.locale
      : DEFAULT_PREFERENCES.locale;
    const validTheme: ThemePreference =
      parsed.theme === "system" ||
      parsed.theme === "dark" ||
      parsed.theme === "light" ||
      parsed.theme === "glass"
        ? parsed.theme
        : DEFAULT_PREFERENCES.theme;
    const validEffect: IslandProgressEffect =
      parsed.islandProgressEffect === "stateSmoke" ||
      parsed.islandProgressEffect === "dropField" ||
      parsed.islandProgressEffect === "sloshFlow"
        ? parsed.islandProgressEffect
        : DEFAULT_PREFERENCES.islandProgressEffect;
    const glassDegree =
      typeof parsed.islandGlassDegree === "number" &&
      Number.isFinite(parsed.islandGlassDegree)
        ? Math.min(0.8, Math.max(0.2, parsed.islandGlassDegree))
        : DEFAULT_PREFERENCES.islandGlassDegree;
    const glassTint =
      typeof parsed.islandGlassTint === "number" &&
      Number.isFinite(parsed.islandGlassTint)
        ? Math.min(0.55, Math.max(0, parsed.islandGlassTint))
        : DEFAULT_PREFERENCES.islandGlassTint;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      locale: validLocale,
      theme: validTheme,
      islandProgressEffect: validEffect,
      islandGlassDegree: glassDegree,
      islandGlassTint: glassTint,
      // Older builds automatically saved "mod-enter" even when the user never chose it.
      sendShortcut:
        parsed.sendShortcut === "mod-enter-only" ? "mod-enter-only" : "enter",
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        ...(parsed.keybindings ?? {}),
      },
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: AppPreferences) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 忽略存储空间限制
  }
}

export function countModifiedPreferences(prefs: AppPreferences): number {
  let changed = 0;
  for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof AppPreferences)[]) {
    if (key === "keybindings") {
      for (const kb of Object.keys(DEFAULT_KEYBINDINGS) as ShortcutCommandId[]) {
        if (prefs.keybindings[kb] !== DEFAULT_KEYBINDINGS[kb]) changed++;
      }
    } else if (prefs[key] !== DEFAULT_PREFERENCES[key]) {
      changed++;
    }
  }
  return changed;
}

export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === "dark" || pref === "light" || pref === "glass") return pref;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark";
  }
  return "dark";
}

export function nextQuickTheme(current: ResolvedTheme): ThemePreference {
  if (current === "dark") return "light";
  if (current === "light") return "glass";
  return "dark";
}

export const ACCENT_SWATCHES: {
  id: AccentPreset;
  label: string;
  dark: string;
  light: string;
}[] = [
  { id: "blue", label: "系统蓝", dark: "#5686fe", light: "#3b6ef5" },
  { id: "emerald", label: "翡翠绿", dark: "#34d399", light: "#059669" },
  { id: "amber", label: "琥珀金", dark: "#f59e0b", light: "#d97706" },
  { id: "violet", label: "紫罗兰", dark: "#a78bfa", light: "#7c3aed" },
  { id: "rose", label: "珊瑚红", dark: "#fb7185", light: "#e11d48" },
  { id: "mono", label: "纯粹单色", dark: "#d4d7de", light: "#1f232b" },
];

export function applyPreferencesToDocument(prefs: AppPreferences) {
  setLocalePreference(prefs.locale);
  const root = document.documentElement;
  const resolved = resolveTheme(prefs.theme);
  root.dataset.theme = resolved;
  root.dataset.accent = prefs.accent;
  root.dataset.contrast = String(prefs.contrast);
  root.dataset.diffColors = prefs.diffColorScheme;
  root.dataset.reduceMotion = prefs.reduceMotion ? "true" : "false";

  const widthMap: Record<ChatWidthPreset, string> = {
    comfortable: "760px",
    wide: "960px",
    full: "100%",
  };
  root.style.setProperty("--chat-max-width", widthMap[prefs.chatWidth]);
  root.style.setProperty("--font-size-ui", `${prefs.fontSizeUi}px`);
  root.style.setProperty("--font-size-code", `${prefs.fontSizeCode}px`);
  root.style.setProperty(
    "--island-glass-gradient",
    buildIslandGlassGradient(prefs.islandGlassDegree, prefs.islandGlassTint),
  );
  root.style.setProperty(
    "--island-glass-tint",
    String(Math.min(0.55, Math.max(0, prefs.islandGlassTint))),
  );
}

/**
 * 1:1 复刻 QuotaView AppPreferences.IslandGlassDegree.shadeStops 算法：
 * 顶部刘海区纯黑锚定，向下通过 smoothstep + 幂函数平滑羽化至 floorOpacity，
 * 让底层原生 NSGlassEffectView 真实折射透出。
 */
export function buildIslandGlassGradient(
  _degreeRaw = 0.45,
  floorRaw = 0,
): string {
  const tint = Number.isFinite(floorRaw)
    ? Math.min(0.55, Math.max(0, floorRaw))
    : 0;
  const topOpacity = 0.06 + tint * 0.25;
  const midOpacity = 0.03 + tint * 0.18;
  const bottomOpacity = 0.01 + tint * 0.12;
  return `linear-gradient(180deg, rgba(6, 8, 15, ${topOpacity.toFixed(3)}) 0%, rgba(6, 8, 15, ${midOpacity.toFixed(3)}) 45%, rgba(6, 8, 15, ${bottomOpacity.toFixed(3)}) 100%)`;
}

export const isMac =
  typeof navigator !== "undefined" &&
  /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

/** 将快捷键字符串（如 "mod+shift+l"）格式化为人类可读按键标签 */
export function formatShortcut(combo: string): string {
  if (!combo) return t("未设置");
  const parts = combo.toLowerCase().split("+").filter(Boolean);
  return parts
    .map((p) => {
      if (p === "mod") return isMac ? "⌘" : "Ctrl";
      if (p === "shift") return isMac ? "⇧" : "Shift";
      if (p === "alt") return isMac ? "⌥" : "Alt";
      if (p === "ctrl") return isMac ? "⌃" : "Ctrl";
      if (p === "comma" || p === ",") return ",";
      return p.length === 1 ? p.toUpperCase() : p;
    })
    .join(isMac ? "" : "+");
}

/** 从键盘事件提取标准化快捷键串（用于录制与匹配） */
export function comboFromEvent(event: KeyboardEvent): string | null {
  const key = event.key.toLowerCase();
  if (["meta", "control", "shift", "alt"].includes(key)) return null;
  const mods: string[] = [];
  const mod = isMac ? event.metaKey : event.ctrlKey;
  if (mod) mods.push("mod");
  if (isMac && event.ctrlKey) mods.push("ctrl");
  if (!isMac && event.metaKey) mods.push("meta");
  if (event.altKey) mods.push("alt");
  if (event.shiftKey) mods.push("shift");
  if (!mods.length) return null;
  const normalizedKey = key === " " ? "space" : key;
  return [...mods, normalizedKey].join("+");
}

export function matchesShortcut(
  event: KeyboardEvent,
  combo: string,
): boolean {
  if (!combo) return false;
  const actual = comboFromEvent(event);
  return actual === combo.toLowerCase();
}

export function formatTimeByPreference(
  timestamp: number,
  format: TimeFormatPreset,
): string {
  const date = new Date(timestamp);
  const loc = getIntlLocale();
  if (format === "12h") {
    return date.toLocaleTimeString(loc, {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  }
  if (format === "24h") {
    return date.toLocaleTimeString(loc, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  return date.toLocaleTimeString(loc, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ==========================================================================
   公开单价估算与上下文窗口估算（驱动聊天下方 codex-host 风格用量条）
   ========================================================================== */

interface ModelPricing {
  /** 每百万输入 Token 美元 */
  inputPerM: number;
  /** 每百万缓存读取 Token 美元 */
  cachedPerM: number;
  /** 每百万输出 Token 美元 */
  outputPerM: number;
  /** 模型上下文窗口 Token 数 */
  contextWindow: number;
}

const DEFAULT_PRICING_BY_AGENT: Partial<Record<AgentId, ModelPricing>> = {
  codex: { inputPerM: 2.5, cachedPerM: 0.25, outputPerM: 10, contextWindow: 272_000 },
  claude: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  opencode: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  dsh: { inputPerM: 0.55, cachedPerM: 0.14, outputPerM: 2.19, contextWindow: 128_000 },
  workbuddy: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  miaoshou: { inputPerM: 2.0, cachedPerM: 0.2, outputPerM: 8, contextWindow: 200_000 },
  devin: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  pi: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  omp: { inputPerM: 2.5, cachedPerM: 0.25, outputPerM: 10, contextWindow: 200_000 },
  hermes: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  antigravity: { inputPerM: 1.25, cachedPerM: 0.31, outputPerM: 10, contextWindow: 512_000 },
  gemini: { inputPerM: 1.25, cachedPerM: 0.31, outputPerM: 10, contextWindow: 1_000_000 },
  qoder: { inputPerM: 2.0, cachedPerM: 0.2, outputPerM: 8, contextWindow: 200_000 },
  kimi: { inputPerM: 0.6, cachedPerM: 0.15, outputPerM: 2.5, contextWindow: 256_000 },
  qwen: { inputPerM: 0.8, cachedPerM: 0.2, outputPerM: 2.4, contextWindow: 256_000 },
  cursor: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  copilot: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  goose: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  crush: { inputPerM: 3.0, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 },
  harness2: { inputPerM: 0.55, cachedPerM: 0.14, outputPerM: 2.19, contextWindow: 128_000 },
};

export function resolveModelPricing(
  agent: AgentId,
  modelId?: string,
): ModelPricing | undefined {
  const m = (modelId ?? "").toLowerCase();
  if (m.includes("opus")) {
    return { inputPerM: 15, cachedPerM: 1.5, outputPerM: 75, contextWindow: 200_000 };
  }
  if (m.includes("haiku")) {
    return { inputPerM: 0.8, cachedPerM: 0.08, outputPerM: 4, contextWindow: 200_000 };
  }
  if (m.includes("sonnet")) {
    return { inputPerM: 3, cachedPerM: 0.3, outputPerM: 15, contextWindow: 200_000 };
  }
  if (m.includes("deepseek") || m.includes("r1")) {
    return { inputPerM: 0.55, cachedPerM: 0.14, outputPerM: 2.19, contextWindow: 128_000 };
  }
  if (m.includes("o3")) {
    return { inputPerM: 2.0, cachedPerM: 0.5, outputPerM: 8.0, contextWindow: 200_000 };
  }
  if (m.includes("gpt-5")) {
    return { inputPerM: 2.5, cachedPerM: 0.25, outputPerM: 10, contextWindow: 272_000 };
  }
  if (
    m.includes("neon") ||
    m.includes("helium") ||
    m.includes("carbon") ||
    m.includes("hydrogen") ||
    m.includes("argon") ||
    m.includes("orchestrator")
  ) {
    return { inputPerM: 1.25, cachedPerM: 0.31, outputPerM: 10, contextWindow: 512_000 };
  }
  if (m.includes("gemini")) {
    return { inputPerM: 1.25, cachedPerM: 0.31, outputPerM: 10, contextWindow: 1_000_000 };
  }
  return (
    DEFAULT_PRICING_BY_AGENT[agent] ?? {
      inputPerM: 2.5,
      cachedPerM: 0.25,
      outputPerM: 10,
      contextWindow: 200_000,
    }
  );
}

export function estimateCostUsd(
  tokens: TokenCounts | undefined,
  agent: AgentId,
  modelId?: string,
): number | undefined {
  if (!tokens) return undefined;
  const pricing = resolveModelPricing(agent, modelId);
  if (!pricing) return undefined;
  const nonCachedInput = Math.max(0, tokens.input - tokens.cached);
  const usd =
    (nonCachedInput / 1_000_000) * pricing.inputPerM +
    (tokens.cached / 1_000_000) * pricing.cachedPerM +
    (tokens.output / 1_000_000) * pricing.outputPerM;
  return usd;
}

/** 轻量估算文本 Token 数（中文约 1.5 字/token，ASCII 约 3.8 字符/token） */
export function estimateTextTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 0x2e80) cjk++;
  }
  const ascii = text.length - cjk;
  return Math.ceil(cjk / 1.45 + ascii / 3.8);
}

export interface ContextEstimate {
  systemTokens: number;
  toolsTokens: number;
  messageTokens: number;
  usedTokens: number;
  contextWindow: number;
  percent: number;
}

export function estimateSessionContext(
  messages: Message[],
  agent: AgentId,
  modelId?: string,
): ContextEstimate {
  const pricing = resolveModelPricing(agent, modelId);
  let systemTokens = messages.length > 0 ? 1_800 : 0;
  let toolsTokens = 0;
  let messageTokens = 0;
  for (const msg of messages) {
    const t = estimateTextTokens(msg.text);
    if (msg.role === "system") systemTokens += t;
    else if (msg.role === "tool") toolsTokens += t;
    else messageTokens += t;
  }
  const usedTokens = systemTokens + toolsTokens + messageTokens;
  const contextWindow = pricing?.contextWindow ?? 0;
  const percent =
    contextWindow > 0
      ? Math.min(100, Math.round((usedTokens / contextWindow) * 100))
      : 0;
  return {
    systemTokens,
    toolsTokens,
    messageTokens,
    usedTokens,
    contextWindow,
    percent,
  };
}
