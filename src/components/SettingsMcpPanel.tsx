import { useEffect, useMemo, useState } from "react";
import type {
  Command,
  McpListResult,
  McpMarketplaceEntry,
  McpMarketplaceInstallation,
  McpResourceContent,
  McpResourceInfo,
  McpServerConfig,
  McpServerRecord,
  McpTransportType,
} from "@codexhud/contracts";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  ExternalWindowIcon,
  PlugIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
} from "../icons";
import { t, useLocale } from "../i18n";

interface SettingsMcpPanelProps {
  callLocal: <T>(command: Command) => Promise<T>;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
}

type FormState = {
  editingId: string | null;
  name: string;
  kind: "stdio" | "remote";
  command: string;
  argsText: string;
  envText: string;
  url: string;
  headersText: string;
  transport: McpTransportType;
  description: string;
  startupTimeoutSec: string;
  advancedOpen: boolean;
};

const EMPTY_FORM: FormState = {
  editingId: null,
  name: "",
  kind: "stdio",
  command: "",
  argsText: "",
  envText: "",
  url: "",
  headersText: "",
  transport: "streamable-http",
  description: "",
  startupTimeoutSec: "",
  advancedOpen: false,
};

function parseKeyValLines(raw: string, sep: "=" | ":"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(sep);
    if (idx <= 0) continue;
    const k = trimmed.slice(0, idx).trim();
    const v = trimmed.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function formatKeyValLines(
  obj: Record<string, string> | undefined,
  sep: "=" | ": ",
): string {
  if (!obj) return "";
  return Object.entries(obj)
    .map(([k, v]) => `${k}${sep}${v}`)
    .join("\n");
}

function replaceTemplate(
  raw: string,
  vars: Record<string, string>,
): string {
  return raw.replace(/\$\{([A-Za-z0-9_]+)\}/g, (_, k: string) => vars[k] ?? "");
}

const MARKET_CACHE_KEY = "codexhud.mcp.marketplace.cache.v1";

type CachedMarketplace = {
  servers: McpMarketplaceEntry[];
  lastUpdated: number;
};

function readCachedMarketplace(): CachedMarketplace | null {
  try {
    const raw = localStorage.getItem(MARKET_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedMarketplace>;
    if (!Array.isArray(parsed.servers) || parsed.servers.length === 0) {
      return null;
    }
    return {
      servers: parsed.servers,
      lastUpdated:
        typeof parsed.lastUpdated === "number" ? parsed.lastUpdated : 0,
    };
  } catch {
    return null;
  }
}

function writeCachedMarketplace(payload: CachedMarketplace) {
  try {
    localStorage.setItem(MARKET_CACHE_KEY, JSON.stringify(payload));
  } catch {
    /* 忽略本地存储空间限制 */
  }
}

function formatCacheTime(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export function SettingsMcpPanel({
  callLocal,
  onNotify,
}: SettingsMcpPanelProps) {
  useLocale();
  const [data, setData] = useState<McpListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reconnecting, setReconnecting] = useState<Record<string, boolean>>({});
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  // 添加 / 编辑弹窗
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [savingForm, setSavingForm] = useState(false);

  // 资源查看器弹窗
  const [resModalOpen, setResModalOpen] = useState(false);
  const [selectedRes, setSelectedRes] = useState<McpResourceInfo | null>(null);
  const [resContent, setResContent] = useState<McpResourceContent | null>(null);
  const [resLoading, setResLoading] = useState(false);

  // 市场目录（优先从 localStorage 恢复缓存，避免切入页面空白闪烁）
  const [market, setMarket] = useState<McpMarketplaceEntry[]>(
    () => readCachedMarketplace()?.servers ?? [],
  );
  const [marketUpdatedAt, setMarketUpdatedAt] = useState<number>(
    () => readCachedMarketplace()?.lastUpdated ?? 0,
  );
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketSearch, setMarketSearch] = useState("");
  const [marketCategory, setMarketCategory] = useState("all");

  // 市场安装弹窗
  const [installEntry, setInstallEntry] = useState<McpMarketplaceEntry | null>(
    null,
  );
  const [installMethodId, setInstallMethodId] = useState("");
  const [installVars, setInstallVars] = useState<Record<string, string>>({});
  const [installing, setInstalling] = useState(false);

  async function loadMcp() {
    setLoading(true);
    try {
      const res = await callLocal<McpListResult>({ method: "mcp.list" });
      setData(res);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("加载 MCP 服务器失败"),
        "error",
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadMarketplace(forceRefresh = false) {
    setMarketLoading(true);
    try {
      const res = await callLocal<{
        servers: McpMarketplaceEntry[];
        lastUpdated?: number;
      }>({
        method: "mcp.marketplace",
        forceRefresh,
      });
      if (Array.isArray(res.servers) && res.servers.length > 0) {
        const ts = typeof res.lastUpdated === "number" ? res.lastUpdated : Date.now();
        setMarket(res.servers);
        setMarketUpdatedAt(ts);
        writeCachedMarketplace({ servers: res.servers, lastUpdated: ts });
      }
      if (forceRefresh) {
        onNotify(
          t("已刷新 MCP 市场，共 {p0} 个服务器", {
            p0: String(res.servers?.length ?? market.length),
          }),
          "success",
        );
      }
    } catch {
      if (forceRefresh) {
        onNotify(t("刷新 MCP 市场失败，已保留本地缓存列表"), "error");
      }
    } finally {
      setMarketLoading(false);
    }
  }

  useEffect(() => {
    void loadMcp();
    void loadMarketplace(false);
  }, []);

  async function handleRefreshAll() {
    setRefreshing(true);
    try {
      const res = await callLocal<McpListResult>({ method: "mcp.refresh" });
      setData(res);
      onNotify(t("已刷新全部 MCP 服务器连接状态"), "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("刷新 MCP 服务器失败"),
        "error",
      );
    } finally {
      setRefreshing(false);
    }
  }

  async function handleReconnect(name: string) {
    setReconnecting((prev) => ({ ...prev, [name]: true }));
    try {
      const res = await callLocal<{ server: McpServerRecord }>({
        method: "mcp.reconnect",
        name,
      });
      await loadMcp();
      if (res.server.status === "connected") {
        onNotify(
          t("已连接 {p0}（发现 {p1} 个工具）", {
            p0: name,
            p1: res.server.toolCount,
          }),
          "success",
        );
      } else {
        onNotify(res.server.lastError || t("连接失败"), "error");
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("重连失败"), "error");
    } finally {
      setReconnecting((prev) => ({ ...prev, [name]: false }));
    }
  }

  function openAddModal() {
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEditModal(server: McpServerRecord) {
    const cfg = server.config;
    if ("url" in cfg) {
      setForm({
        editingId: server.id,
        name: server.name,
        kind: "remote",
        command: "",
        argsText: "",
        envText: "",
        url: cfg.url,
        headersText: formatKeyValLines(cfg.headers, ": "),
        transport: cfg.transport ?? "streamable-http",
        description: server.description ?? "",
        startupTimeoutSec: cfg.startupTimeoutSec
          ? String(cfg.startupTimeoutSec)
          : "",
        advancedOpen: Boolean(server.description || cfg.startupTimeoutSec),
      });
    } else {
      setForm({
        editingId: server.id,
        name: server.name,
        kind: "stdio",
        command: cfg.command,
        argsText: (cfg.args ?? []).join(" "),
        envText: formatKeyValLines(cfg.env, "="),
        url: "",
        headersText: "",
        transport: "streamable-http",
        description: server.description ?? "",
        startupTimeoutSec: cfg.startupTimeoutSec
          ? String(cfg.startupTimeoutSec)
          : "",
        advancedOpen: Boolean(server.description || cfg.startupTimeoutSec),
      });
    }
    setFormOpen(true);
  }

  async function handlePasteClipboardConfig() {
    try {
      const raw = await navigator.clipboard.readText();
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      let name = form.name;
      let cfg = parsed;
      if (
        parsed.mcpServers &&
        typeof parsed.mcpServers === "object" &&
        !Array.isArray(parsed.mcpServers)
      ) {
        const firstKey = Object.keys(
          parsed.mcpServers as Record<string, unknown>,
        )[0];
        if (firstKey) {
          name = firstKey;
          cfg = (parsed.mcpServers as Record<string, Record<string, unknown>>)[
            firstKey
          ];
        }
      }
      if (typeof cfg.url === "string") {
        setForm((prev) => ({
          ...prev,
          name: name || "MCP Server",
          kind: "remote",
          url: cfg.url as string,
          headersText: formatKeyValLines(
            cfg.headers as Record<string, string> | undefined,
            ": ",
          ),
          transport:
            cfg.transport === "sse" ? "sse" : "streamable-http",
        }));
      } else if (typeof cfg.command === "string") {
        setForm((prev) => ({
          ...prev,
          name: name || "MCP Server",
          kind: "stdio",
          command: cfg.command as string,
          argsText: Array.isArray(cfg.args) ? cfg.args.join(" ") : "",
          envText: formatKeyValLines(
            cfg.env as Record<string, string> | undefined,
            "=",
          ),
        }));
      } else {
        throw new Error(t("剪贴板 JSON 未包含 command 或 url 字段"));
      }
      onNotify(t("已从剪贴板解析 MCP 配置"), "success");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("剪贴板不是有效的 MCP JSON 配置"),
        "error",
      );
    }
  }

  async function handleSubmitForm() {
    const name = form.name.trim();
    if (!name) {
      onNotify(t("请填写服务器名称"), "error");
      return;
    }
    const timeoutNum = form.startupTimeoutSec.trim()
      ? Number(form.startupTimeoutSec.trim())
      : undefined;
    let config: McpServerConfig;
    if (form.kind === "stdio") {
      const cmd = form.command.trim();
      if (!cmd) {
        onNotify(t("请填写本地启动命令"), "error");
        return;
      }
      const args = form.argsText
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      const env = parseKeyValLines(form.envText, "=");
      config = {
        command: cmd,
        ...(args.length ? { args } : {}),
        ...(Object.keys(env).length ? { env } : {}),
        ...(timeoutNum && timeoutNum > 0 ? { startupTimeoutSec: timeoutNum } : {}),
      };
    } else {
      const url = form.url.trim();
      if (!url) {
        onNotify(t("请填写远程 MCP URL"), "error");
        return;
      }
      const headers = parseKeyValLines(form.headersText, ":");
      config = {
        url,
        transport: form.transport,
        ...(Object.keys(headers).length ? { headers } : {}),
        ...(timeoutNum && timeoutNum > 0 ? { startupTimeoutSec: timeoutNum } : {}),
      };
    }

    setSavingForm(true);
    try {
      const res = form.editingId
        ? await callLocal<McpListResult>({
            method: "mcp.update",
            id: form.editingId,
            name,
            description: form.description.trim() || undefined,
            config,
          })
        : await callLocal<McpListResult>({
            method: "mcp.create",
            name,
            description: form.description.trim() || undefined,
            config,
          });
      setData(res);
      setFormOpen(false);
      onNotify(
        form.editingId ? t("已更新 MCP 服务器配置") : t("已添加 MCP 服务器，正在连接…"),
        "success",
      );
      setTimeout(() => void loadMcp(), 1800);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("保存 MCP 服务器失败"),
        "error",
      );
    } finally {
      setSavingForm(false);
    }
  }

  async function handleDeleteServer(server: McpServerRecord) {
    if (
      !window.confirm(
        t("确定删除 MCP 服务器「{p0}」吗？", { p0: server.name }),
      )
    ) {
      return;
    }
    try {
      const res = await callLocal<McpListResult>({
        method: "mcp.delete",
        id: server.id,
      });
      setData(res);
      onNotify(t("已删除 MCP 服务器「{p0}」", { p0: server.name }), "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("删除失败"), "error");
    }
  }

  async function openResource(resItem: McpResourceInfo) {
    setSelectedRes(resItem);
    setResContent(null);
    setResLoading(true);
    try {
      const out = await callLocal<{ content: McpResourceContent }>({
        method: "mcp.resources.read",
        serverName: resItem.serverName,
        uri: resItem.uri,
      });
      setResContent(out.content);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("读取资源失败"),
        "error",
      );
    } finally {
      setResLoading(false);
    }
  }

  function openInstallModal(entry: McpMarketplaceEntry) {
    setInstallEntry(entry);
    const first = entry.installations[0];
    setInstallMethodId(first?.id ?? "");
    const defaults: Record<string, string> = {};
    for (const v of first?.variables ?? []) {
      if (v.default) defaults[v.key] = v.default;
    }
    setInstallVars(defaults);
  }

  const activeInstallation: McpMarketplaceInstallation | undefined =
    installEntry?.installations.find((x) => x.id === installMethodId) ??
    installEntry?.installations[0];

  async function handleConfirmInstall() {
    if (!installEntry || !activeInstallation) return;
    for (const v of activeInstallation.variables ?? []) {
      if (v.required && !(installVars[v.key] ?? "").trim()) {
        onNotify(t("请填写必填项：{p0}", { p0: v.label || v.key }), "error");
        return;
      }
    }
    let config: McpServerConfig;
    if (activeInstallation.kind === "remote" && activeInstallation.url) {
      const headers: Record<string, string> = {};
      for (const [k, val] of Object.entries(activeInstallation.headers ?? {})) {
        headers[k] = replaceTemplate(val, installVars);
      }
      config = {
        url: replaceTemplate(activeInstallation.url, installVars),
        transport: activeInstallation.transport ?? "streamable-http",
        ...(Object.keys(headers).length ? { headers } : {}),
      };
    } else if (activeInstallation.command) {
      const env: Record<string, string> = {};
      for (const [k, val] of Object.entries(activeInstallation.env ?? {})) {
        env[k] = replaceTemplate(val, installVars);
      }
      config = {
        command: replaceTemplate(activeInstallation.command, installVars),
        args: (activeInstallation.args ?? []).map((a) =>
          replaceTemplate(a, installVars),
        ),
        ...(Object.keys(env).length ? { env } : {}),
      };
    } else {
      return;
    }

    setInstalling(true);
    try {
      const res = await callLocal<McpListResult>({
        method: "mcp.create",
        name: installEntry.name,
        description: installEntry.description,
        config,
      });
      setData(res);
      setInstallEntry(null);
      onNotify(
        t("已安装 MCP 服务器「{p0}」，正在连接…", { p0: installEntry.name }),
        "success",
      );
      setTimeout(() => void loadMcp(), 1800);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("安装失败"), "error");
    } finally {
      setInstalling(false);
    }
  }

  const servers = data?.servers ?? [];
  const resources = data?.resources ?? [];
  const installedNames = useMemo(
    () => new Set(servers.map((s) => s.name.toLowerCase())),
    [servers],
  );

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of market) {
      counts.set(m.category, (counts.get(m.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [market]);

  const filteredMarket = useMemo(() => {
    const q = marketSearch.trim().toLowerCase();
    return [...market]
      .filter((m) => {
        if (marketCategory !== "all" && m.category !== marketCategory)
          return false;
        if (!q) return true;
        return `${m.name} ${m.description} ${m.author ?? ""} ${(m.tags ?? []).join(" ")}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        if (Boolean(a.featured) !== Boolean(b.featured))
          return a.featured ? -1 : 1;
        if (Boolean(a.verified) !== Boolean(b.verified))
          return a.verified ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [market, marketCategory, marketSearch]);

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        {/* 1. 已安装 MCP 服务器 */}
        <div className="settings-head">
          <div>
            <h3>
              {t("已安装服务器")} ({servers.length})
            </h3>
            <p className="mono-path">{data?.configPath || "~/.codexhud/mcp.json"}</p>
          </div>
          <div className="actions">
            {resources.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setResModalOpen(true);
                  if (!selectedRes && resources[0]) {
                    void openResource(resources[0]);
                  }
                }}
              >
                {t("资源")} ({resources.length})
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefreshAll()}
            >
              <RefreshIcon
                size={13}
                className={refreshing ? "alma-spin" : undefined}
              />
              {t("全部重连")}
            </button>
            <button type="button" className="primary" onClick={openAddModal}>
              <PlusIcon size={13} />
              {t("添加服务器")}
            </button>
          </div>
        </div>

        {loading ? (
          <div className="settings-card">
            <p className="muted">{t("正在加载 MCP 服务器…")}</p>
          </div>
        ) : servers.length === 0 ? (
          <div className="settings-card alma-empty-box">
            <PlugIcon size={24} className="muted" />
            <b>{t("尚未配置 MCP 服务器")}</b>
            <small className="muted">
              {t("可点击右上角「添加服务器」手动配置或粘贴 JSON，也可从下方市场一键安装。")}
            </small>
          </div>
        ) : (
          <div className="settings-list">
            {servers.map((server) => {
              const cfg = server.config;
              const isRemote = "url" in cfg;
              const isBusy =
                server.status === "connecting" || reconnecting[server.name];
              const toolsOpen = Boolean(expandedTools[server.id]);
              const subtitle =
                server.description ||
                ("url" in cfg
                  ? cfg.url
                  : `${cfg.command} ${(cfg.args ?? []).join(" ")}`.trim());
              const transportLabel =
                "url" in cfg
                  ? cfg.transport === "sse"
                    ? "SSE"
                    : "HTTP"
                  : "stdio";

              return (
                <div className="setting-row alma-mcp-row" key={server.id}>
                  <div className="alma-mcp-main">
                    <div className="setting-name" style={{ flex: 1, minWidth: 0 }}>
                      <b className="alma-row-title">
                        <span
                          className={`alma-status-dot is-${isBusy ? "connecting" : server.status}`}
                          title={server.lastError || server.status}
                        />
                        <span>{server.name}</span>
                        <span className="alma-chip-badge">
                          {transportLabel}
                        </span>
                        {server.source === "plugin" && (
                          <span className="alma-chip-badge">{t("插件")}</span>
                        )}
                        {server.toolCount > 0 && (
                          <button
                            type="button"
                            className="alma-badge-btn"
                            onClick={() =>
                              setExpandedTools((prev) => ({
                                ...prev,
                                [server.id]: !prev[server.id],
                              }))
                            }
                          >
                            {server.toolCount} tools
                            {toolsOpen ? (
                              <ChevronDownIcon size={11} />
                            ) : (
                              <ChevronRightIcon size={11} />
                            )}
                          </button>
                        )}
                        {server.resourceCount > 0 && (
                          <span className="alma-chip-badge">
                            {server.resourceCount} resources
                          </span>
                        )}
                      </b>
                      <small className="mono-path" title={subtitle}>
                        {subtitle}
                      </small>
                      {server.lastError && (
                        <small className="alma-error-text">
                          {server.lastError}
                        </small>
                      )}
                    </div>

                    <div className="actions">
                      {server.status !== "connected" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleReconnect(server.name)}
                        >
                          {isBusy ? t("连接中…") : t("连接")}
                        </button>
                      )}
                      {server.source !== "plugin" && (
                        <>
                          <button
                            type="button"
                            className="icon-btn"
                            title={t("编辑")}
                            onClick={() => openEditModal(server)}
                          >
                            <EditIcon size={13} />
                          </button>
                          <button
                            type="button"
                            className="icon-btn danger"
                            title={t("删除")}
                            onClick={() => void handleDeleteServer(server)}
                          >
                            <TrashIcon size={13} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {toolsOpen && server.tools.length > 0 && (
                    <div className="alma-mcp-tools-box">
                      {server.tools.map((tool) => (
                        <div className="alma-mcp-tool-item" key={tool.id}>
                          <code className="alma-tool-name">{tool.name}</code>
                          {tool.description && (
                            <small className="muted">{tool.description}</small>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* 2. MCP 市场目录 */}
        <div className="settings-section-block">
          <div className="settings-head">
            <div>
              <h3>
                {t("MCP 市场")} ({market.length})
              </h3>
              <p>
                {t("一键安装常用官方与社区 MCP 服务器。")}
                {marketUpdatedAt > 0 && (
                  <span className="mcp-market-cache-note">
                    {" · "}
                    {t("已缓存")} {formatCacheTime(marketUpdatedAt)}
                  </span>
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={marketLoading}
              onClick={() => void loadMarketplace(true)}
            >
              <RefreshIcon
                size={13}
                className={marketLoading ? "alma-spin" : undefined}
              />
              {marketLoading ? t("刷新中…") : t("刷新市场")}
            </button>
          </div>

          <div className="alma-toolbar-row">
            <div className="settings-nav-search" style={{ flex: 1 }}>
              <SearchIcon size={13} className="settings-nav-search-icon" />
              <input
                type="search"
                placeholder={t("搜索市场中的 MCP 服务器…")}
                value={marketSearch}
                onChange={(e) => setMarketSearch(e.target.value)}
              />
              <span className="alma-search-count">
                {filteredMarket.length}/{market.length}
              </span>
            </div>
            <select
              className="git-repo-select"
              style={{ maxWidth: 180 }}
              value={marketCategory}
              onChange={(e) => setMarketCategory(e.target.value)}
            >
              <option value="all">
                {t("全部分类")} ({market.length})
              </option>
              {categories.map(([cat, count]) => (
                <option key={cat} value={cat}>
                  {cat} ({count})
                </option>
              ))}
            </select>
          </div>

          {categories.length > 0 && (
            <div className="alma-filter-chips">
              <button
                type="button"
                className={`alma-filter-chip ${marketCategory === "all" ? "is-active" : ""}`}
                onClick={() => setMarketCategory("all")}
              >
                {t("全部")} ({market.length})
              </button>
              {categories.map(([cat, count]) => (
                <button
                  type="button"
                  key={cat}
                  className={`alma-filter-chip ${marketCategory === cat ? "is-active" : ""}`}
                  onClick={() => setMarketCategory(cat)}
                >
                  {cat} ({count})
                </button>
              ))}
            </div>
          )}

          {filteredMarket.length === 0 ? (
            <div className="empty-card">
              <p>
                {marketLoading
                  ? t("正在加载 MCP 市场目录…")
                  : t("没有匹配的 MCP 服务器，请尝试清空搜索词或切换分类。")}
              </p>
            </div>
          ) : (
            <div className="mcp-market-grid">
              {filteredMarket.map((entry) => {
                const isInstalled = installedNames.has(entry.name.toLowerCase());
                const primaryKind = entry.installations[0]?.kind ?? "stdio";
                return (
                  <div className="mcp-market-card" key={entry.id}>
                    <div className="mcp-market-card-head">
                      <b className="alma-row-title">
                        <span>{entry.name}</span>
                        {entry.verified && (
                          <span className="agent-auth ready">
                            <CheckIcon size={10} /> Verified
                          </span>
                        )}
                      </b>
                      <div className="mcp-market-card-actions">
                        {entry.url && (
                          <button
                            type="button"
                            className="icon-btn"
                            title={t("打开文档")}
                            onClick={() => void openUrl(entry.url!)}
                          >
                            <ExternalWindowIcon size={13} />
                          </button>
                        )}
                        {isInstalled ? (
                          <span className="mcp-market-installed">
                            {t("已安装")}
                          </span>
                        ) : (
                          <button
                            type="button"
                            className="primary"
                            onClick={() => openInstallModal(entry)}
                          >
                            {t("安装")}
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="mcp-market-card-desc">{entry.description}</p>
                    <div className="mcp-market-card-meta">
                      <span className="alma-chip-badge">{entry.category}</span>
                      <span className="alma-chip-badge">
                        {primaryKind === "remote" ? "Remote" : "Stdio"}
                      </span>
                      {entry.author && (
                        <span className="mcp-market-card-author">
                          {entry.author}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 弹窗 1：添加 / 编辑 MCP 服务器 */}
      {formOpen && (
        <div
          className="alma-modal-backdrop"
          onClick={() => setFormOpen(false)}
        >
          <div className="alma-modal" onClick={(e) => e.stopPropagation()}>
            <div className="alma-modal-head">
              <h3>
                {form.editingId ? t("编辑 MCP 服务器") : t("添加 MCP 服务器")}
              </h3>
              <div className="actions">
                {!form.editingId && (
                  <button
                    type="button"
                    onClick={() => void handlePasteClipboardConfig()}
                  >
                    <CopyIcon size={12} />
                    {t("粘贴 JSON 配置")}
                  </button>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setFormOpen(false)}
                >
                  <CloseIcon size={14} />
                </button>
              </div>
            </div>

            <div className="alma-modal-body alma-form-grid">
              <label className="alma-field">
                <span>{t("名称")} *</span>
                <input
                  type="text"
                  className="alma-text-input"
                  placeholder="filesystem / github"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>

              {!form.editingId && (
                <div className="alma-field">
                  <span>{t("运行位置")}</span>
                  <div className="segmented-group">
                    <button
                      type="button"
                      className={`segmented-btn ${form.kind === "stdio" ? "chosen" : ""}`}
                      onClick={() => setForm({ ...form, kind: "stdio" })}
                    >
                      {t("本机进程 (stdio)")}
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${form.kind === "remote" ? "chosen" : ""}`}
                      onClick={() => setForm({ ...form, kind: "remote" })}
                    >
                      {t("远程服务 (HTTP/SSE)")}
                    </button>
                  </div>
                </div>
              )}

              {form.kind === "stdio" ? (
                <>
                  <label className="alma-field">
                    <span>{t("启动命令")} *</span>
                    <input
                      type="text"
                      className="alma-text-input mono"
                      placeholder="npx"
                      value={form.command}
                      onChange={(e) =>
                        setForm({ ...form, command: e.target.value })
                      }
                    />
                  </label>
                  <label className="alma-field">
                    <span>{t("参数 (空格分隔)")}</span>
                    <input
                      type="text"
                      className="alma-text-input mono"
                      placeholder="-y @modelcontextprotocol/server-filesystem /tmp"
                      value={form.argsText}
                      onChange={(e) =>
                        setForm({ ...form, argsText: e.target.value })
                      }
                    />
                  </label>
                  <label className="alma-field">
                    <span>{t("环境变量 (每行 KEY=VALUE)")}</span>
                    <textarea
                      className="alma-textarea mono"
                      rows={3}
                      placeholder="API_KEY=xxx"
                      value={form.envText}
                      onChange={(e) =>
                        setForm({ ...form, envText: e.target.value })
                      }
                    />
                  </label>
                </>
              ) : (
                <>
                  <label className="alma-field">
                    <span>URL *</span>
                    <input
                      type="text"
                      className="alma-text-input mono"
                      placeholder="https://api.example.com/mcp/"
                      value={form.url}
                      onChange={(e) =>
                        setForm({ ...form, url: e.target.value })
                      }
                    />
                  </label>
                  <label className="alma-field">
                    <span>{t("请求头 Headers (每行 Key: Value)")}</span>
                    <textarea
                      className="alma-textarea mono"
                      rows={3}
                      placeholder="Authorization: Bearer sk-..."
                      value={form.headersText}
                      onChange={(e) =>
                        setForm({ ...form, headersText: e.target.value })
                      }
                    />
                  </label>
                </>
              )}

              <button
                type="button"
                className="alma-fold-header"
                onClick={() =>
                  setForm({ ...form, advancedOpen: !form.advancedOpen })
                }
              >
                {form.advancedOpen ? (
                  <ChevronDownIcon size={13} />
                ) : (
                  <ChevronRightIcon size={13} />
                )}
                <span>{t("高级选项")}</span>
              </button>

              {form.advancedOpen && (
                <>
                  <label className="alma-field">
                    <span>{t("描述 (可选)")}</span>
                    <input
                      type="text"
                      className="alma-text-input"
                      value={form.description}
                      onChange={(e) =>
                        setForm({ ...form, description: e.target.value })
                      }
                    />
                  </label>
                  {form.kind === "remote" && (
                    <div className="alma-field">
                      <span>{t("传输协议")}</span>
                      <div className="segmented-group">
                        <button
                          type="button"
                          className={`segmented-btn ${form.transport === "streamable-http" ? "chosen" : ""}`}
                          onClick={() =>
                            setForm({ ...form, transport: "streamable-http" })
                          }
                        >
                          Streamable HTTP
                        </button>
                        <button
                          type="button"
                          className={`segmented-btn ${form.transport === "sse" ? "chosen" : ""}`}
                          onClick={() =>
                            setForm({ ...form, transport: "sse" })
                          }
                        >
                          SSE
                        </button>
                      </div>
                    </div>
                  )}
                  <label className="alma-field">
                    <span>{t("启动超时（秒）")}</span>
                    <input
                      type="number"
                      min={5}
                      max={86400}
                      className="alma-text-input mono"
                      placeholder="30"
                      value={form.startupTimeoutSec}
                      onChange={(e) =>
                        setForm({ ...form, startupTimeoutSec: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
            </div>

            <div className="alma-modal-foot">
              <button type="button" onClick={() => setFormOpen(false)}>
                {t("取消")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={savingForm}
                onClick={() => void handleSubmitForm()}
              >
                {savingForm ? t("保存中…") : t("保存")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 2：市场安装 */}
      {installEntry && activeInstallation && (
        <div
          className="alma-modal-backdrop"
          onClick={() => setInstallEntry(null)}
        >
          <div className="alma-modal" onClick={(e) => e.stopPropagation()}>
            <div className="alma-modal-head">
              <h3>
                {t("安装")} {installEntry.name}
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setInstallEntry(null)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="alma-modal-body alma-form-grid">
              <p className="muted">{installEntry.description}</p>
              {installEntry.installations.length > 1 && (
                <label className="alma-field">
                  <span>{t("安装方式")}</span>
                  <select
                    className="git-repo-select"
                    value={activeInstallation.id}
                    onChange={(e) => setInstallMethodId(e.target.value)}
                  >
                    {installEntry.installations.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {(activeInstallation.prerequisites ?? []).length > 0 && (
                <div className="alma-chip-list">
                  <small className="muted">{t("前置依赖：")}</small>
                  {activeInstallation.prerequisites!.map((p) => (
                    <span key={p} className="alma-chip-badge">
                      {p}
                    </span>
                  ))}
                </div>
              )}
              {(activeInstallation.variables ?? []).map((v) => (
                <label className="alma-field" key={v.key}>
                  <span>
                    {v.label || v.key}
                    {v.required ? " *" : ""}
                  </span>
                  <input
                    type={v.secret ? "password" : "text"}
                    className="alma-text-input mono"
                    placeholder={v.placeholder || v.default || ""}
                    value={installVars[v.key] ?? ""}
                    onChange={(e) =>
                      setInstallVars((prev) => ({
                        ...prev,
                        [v.key]: e.target.value,
                      }))
                    }
                  />
                  {v.description && (
                    <small className="muted">{v.description}</small>
                  )}
                </label>
              ))}
            </div>
            <div className="alma-modal-foot">
              <button type="button" onClick={() => setInstallEntry(null)}>
                {t("取消")}
              </button>
              <button
                type="button"
                className="primary"
                disabled={installing}
                onClick={() => void handleConfirmInstall()}
              >
                {installing ? t("安装中…") : t("安装并连接")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 弹窗 3：资源查看器 */}
      {resModalOpen && (
        <div
          className="alma-modal-backdrop"
          onClick={() => setResModalOpen(false)}
        >
          <div
            className="alma-modal alma-modal-wide"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="alma-modal-head">
              <h3>
                {t("MCP 资源查看器")} ({resources.length})
              </h3>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setResModalOpen(false)}
              >
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="alma-res-split">
              <div className="alma-res-sidebar">
                {resources.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={`alma-pick-item ${selectedRes?.id === r.id ? "is-active" : ""}`}
                    onClick={() => void openResource(r)}
                  >
                    <div>
                      <b>{r.title || r.name}</b>
                      <small className="mono-path">
                        {r.serverName}
                        {r.mimeType ? ` · ${r.mimeType}` : ""}
                      </small>
                    </div>
                  </button>
                ))}
              </div>
              <div className="alma-res-preview">
                {resLoading ? (
                  <p className="muted">{t("正在读取资源内容…")}</p>
                ) : resContent ? (
                  <>
                    <div className="alma-res-preview-head">
                      <code className="mono-path">{resContent.uri}</code>
                      {resContent.text && (
                        <button
                          type="button"
                          onClick={() =>
                            void navigator.clipboard
                              .writeText(resContent.text!)
                              .then(() => onNotify(t("已复制资源内容"), "info"))
                          }
                        >
                          <CopyIcon size={12} /> {t("复制")}
                        </button>
                      )}
                    </div>
                    {resContent.text ? (
                      <pre className="alma-skill-md-box">{resContent.text}</pre>
                    ) : (
                      <p className="muted">
                        {t("二进制资源不可预览")} ({resContent.mimeType || "binary"})
                      </p>
                    )}
                  </>
                ) : (
                  <p className="muted">{t("请在左侧选择一个资源进行查看。")}</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
