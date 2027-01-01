import { useEffect, useMemo, useState, type ReactNode } from "react";
import type {
  Command,
  SkillDetail,
  SkillRecord,
  SkillSettings,
  SkillsListResult,
  SkillSource,
} from "@codexhud/contracts";
import { invoke } from "@tauri-apps/api/core";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  FolderIcon,
  RefreshIcon,
  SearchIcon,
  SparklesIcon,
  TrashIcon,
} from "../icons";
import { t, useLocale } from "../i18n";

const SOURCE_ORDER: Array<{ id: SkillSource; label: string }> = [
  { id: "bundled", label: "内置技能" },
  { id: "personal", label: "个人技能" },
  { id: "claude-code", label: "Claude Code 技能" },
  { id: "codex", label: "Codex CLI" },
  { id: "agents", label: "Agent Skills" },
  { id: "marketplace", label: "应用商店技能" },
  { id: "project", label: "项目技能" },
];

interface SettingsSkillsPanelProps {
  workspacePath?: string;
  callLocal: <T>(command: Command) => Promise<T>;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  renderSwitch: (props: {
    name: string;
    enabled: boolean;
    pending?: boolean;
    change: (enabled: boolean) => void;
  }) => ReactNode;
}

export function SettingsSkillsPanel({
  workspacePath,
  callLocal,
  onNotify,
  renderSwitch,
}: SettingsSkillsPanelProps) {
  useLocale();
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [personalPath, setPersonalPath] = useState("");
  const [settings, setSettings] = useState<SkillSettings>({
    extraction: { enabled: true, minToolCalls: 5, autoSave: false },
    folders: {
      claudeCode: true,
      codex: true,
      agents: true,
      claudePlugins: true,
    },
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [foldersOpen, setFoldersOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeSource, setActiveSource] = useState<SkillSource | "all">("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [details, setDetails] = useState<Record<string, SkillDetail>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [pendingSkillId, setPendingSkillId] = useState<string | null>(null);

  async function loadSkills(forceRefresh = false) {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    const started = Date.now();
    try {
      const res = await callLocal<SkillsListResult>({
        method: "skills.list",
        workspacePath,
        forceRefresh,
      });
      setSkills(res.skills);
      setPersonalPath(res.personalPath);
      setSettings(res.settings);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("加载技能列表失败"),
        "error",
      );
    } finally {
      const elapsed = Date.now() - started;
      if (forceRefresh && elapsed < 450) {
        await new Promise((r) => setTimeout(r, 450 - elapsed));
      }
      setLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    void loadSkills(false);
  }, [workspacePath]);

  async function updateSettings(patch: {
    extraction?: Partial<SkillSettings["extraction"]>;
    folders?: Partial<SkillSettings["folders"]>;
  }) {
    try {
      const res = await callLocal<{ settings: SkillSettings }>({
        method: "skills.settings.set",
        ...patch,
      });
      setSettings(res.settings);
      if (patch.folders) {
        await loadSkills(true);
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("保存技能设置失败"),
        "error",
      );
    }
  }

  async function toggleExpand(skill: SkillRecord) {
    const nextOpen = !expandedIds[skill.id];
    setExpandedIds((prev) => ({ ...prev, [skill.id]: nextOpen }));
    if (nextOpen && !details[skill.id]) {
      setLoadingDetailId(skill.id);
      try {
        const res = await callLocal<{ skill: SkillDetail }>({
          method: "skills.get",
          id: skill.id,
          workspacePath,
        });
        setDetails((prev) => ({ ...prev, [skill.id]: res.skill }));
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : t("读取 SKILL.md 失败"),
          "error",
        );
      } finally {
        setLoadingDetailId((cur) => (cur === skill.id ? null : cur));
      }
    }
  }

  async function toggleSkillEnabled(skill: SkillRecord, enabled: boolean) {
    setPendingSkillId(skill.id);
    setSkills((prev) =>
      prev.map((s) => (s.id === skill.id ? { ...s, enabled } : s)),
    );
    try {
      const res = await callLocal<{ skill: SkillRecord }>({
        method: "skills.update",
        id: skill.id,
        enabled,
        workspacePath,
      });
      setSkills((prev) =>
        prev.map((s) => (s.id === skill.id ? res.skill : s)),
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("更新技能状态失败"),
        "error",
      );
      await loadSkills(true);
    } finally {
      setPendingSkillId(null);
    }
  }

  async function toggleInstallToAgents(skill: SkillRecord) {
    setPendingSkillId(skill.id);
    try {
      const next = !skill.agents;
      const res = await callLocal<{ skill: SkillRecord }>({
        method: "skills.update",
        id: skill.id,
        agents: next,
        workspacePath,
      });
      setSkills((prev) =>
        prev.map((s) => (s.id === skill.id ? res.skill : s)),
      );
      onNotify(
        next ? t("已同步到编码 Agent 技能目录") : t("已从编码 Agent 目录移除"),
        "success",
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("同步到编码 Agent 失败"),
        "error",
      );
    } finally {
      setPendingSkillId(null);
    }
  }

  async function handleDeleteSkill(skill: SkillRecord) {
    if (
      !window.confirm(
        t("确定永久删除个人技能「{p0}」吗？该目录将被从磁盘移除。", {
          p0: skill.name,
        }),
      )
    ) {
      return;
    }
    try {
      await callLocal({ method: "skills.delete", id: skill.id });
      setSkills((prev) => prev.filter((s) => s.id !== skill.id));
      onNotify(t("已删除技能「{p0}」", { p0: skill.name }), "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : t("删除技能失败"), "error");
    }
  }

  const availableSources = useMemo(() => {
    const counts = new Map<SkillSource, number>();
    for (const s of skills) {
      counts.set(s.source, (counts.get(s.source) ?? 0) + 1);
    }
    return SOURCE_ORDER.filter((src) => (counts.get(src.id) ?? 0) > 0).map(
      (src) => ({ ...src, count: counts.get(src.id) ?? 0 }),
    );
  }, [skills]);

  useEffect(() => {
    if (
      activeSource !== "all" &&
      !availableSources.some((s) => s.id === activeSource)
    ) {
      setActiveSource("all");
    }
  }, [activeSource, availableSources]);

  const filteredSkills = useMemo(() => {
    const q = search.trim().toLowerCase();
    return skills.filter((s) => {
      if (activeSource !== "all" && s.source !== activeSource) return false;
      if (!q) return true;
      const zhDesc = s.descriptions?.zh ?? "";
      return `${s.name} ${s.description} ${zhDesc} ${s.path}`
        .toLowerCase()
        .includes(q);
    });
  }, [skills, activeSource, search]);

  const grouped = useMemo(() => {
    const bySource = new Map<SkillSource, SkillRecord[]>();
    for (const s of filteredSkills) {
      const list = bySource.get(s.source) ?? [];
      list.push(s);
      bySource.set(s.source, list);
    }
    return SOURCE_ORDER.filter((src) => (bySource.get(src.id)?.length ?? 0) > 0).map(
      (src) => ({
        ...src,
        items: bySource.get(src.id) ?? [],
      }),
    );
  }, [filteredSkills]);

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        {/* 1. 自动技能提炼设置组 */}
        <div className="settings-list">
          <div className="setting-row">
            <div className="setting-name">
              <b>{t("把长对话提炼成技能")}</b>
              <small>
                {t("自动识别高价值复杂工作流并提炼为可复用的 SKILL.md 技能。")}
              </small>
            </div>
            {renderSwitch({
              name: t("把长对话提炼成技能"),
              enabled: settings.extraction.enabled,
              change: (v) => void updateSettings({ extraction: { enabled: v } }),
            })}
          </div>

          {settings.extraction.enabled && (
            <>
              <div className="setting-row">
                <div className="setting-name">
                  <b>
                    {t("最少工具调用次数")} ({settings.extraction.minToolCalls})
                  </b>
                  <small>{t("少于这个次数的对话会跳过技能提炼。")}</small>
                </div>
                <div className="alma-slider-wrap">
                  <input
                    type="range"
                    min={3}
                    max={15}
                    step={1}
                    value={settings.extraction.minToolCalls}
                    onChange={(e) =>
                      void updateSettings({
                        extraction: { minToolCalls: Number(e.target.value) },
                      })
                    }
                  />
                  <span className="alma-slider-val">
                    {settings.extraction.minToolCalls}
                  </span>
                </div>
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("直接保存，不再询问")}</b>
                  <small>
                    {t("关闭时仅在对话底部生成技能建议卡片，由你确认后再落盘。")}
                  </small>
                </div>
                {renderSwitch({
                  name: t("直接保存技能"),
                  enabled: settings.extraction.autoSave,
                  change: (v) =>
                    void updateSettings({ extraction: { autoSave: v } }),
                })}
              </div>
            </>
          )}
        </div>

        {/* 2. 其他工具的技能目录折叠面板 */}
        <div className="settings-section-block">
          <button
            type="button"
            className="alma-fold-header"
            onClick={() => setFoldersOpen((v) => !v)}
          >
            {foldersOpen ? (
              <ChevronDownIcon size={14} />
            ) : (
              <ChevronRightIcon size={14} />
            )}
            <span>{t("其他工具的技能目录")}</span>
          </button>

          {foldersOpen && (
            <div className="settings-list" style={{ marginTop: 8 }}>
              {(
                [
                  {
                    key: "claudeCode",
                    title: "Claude Code 技能",
                    desc: "~/.claude/skills",
                  },
                  {
                    key: "codex",
                    title: "Codex CLI",
                    desc: "~/.codex/skills",
                  },
                  {
                    key: "agents",
                    title: "Agent Skills",
                    desc: "~/.agents/skills 与 ~/.agents/plugins",
                  },
                  {
                    key: "claudePlugins",
                    title: "应用商店技能",
                    desc: "~/.claude/plugins/installed_plugins.json",
                  },
                ] as const
              ).map((item) => (
                <div className="setting-row" key={item.key}>
                  <div className="setting-name">
                    <b>{t(item.title)}</b>
                    <small className="mono-path">{item.desc}</small>
                  </div>
                  {renderSwitch({
                    name: t(item.title),
                    enabled: settings.folders[item.key],
                    change: (v) =>
                      void updateSettings({ folders: { [item.key]: v } }),
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 3. 搜索与工具栏 */}
        <div className="alma-toolbar-row">
          <div className="settings-nav-search" style={{ flex: 1 }}>
            <SearchIcon size={13} className="settings-nav-search-icon" />
            <input
              type="search"
              placeholder={t("搜索技能名称、描述或路径…")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {search.trim() && (
              <span className="alma-search-count">
                {filteredSkills.length}/{skills.length}
              </span>
            )}
          </div>
          <button
            type="button"
            className="icon-btn"
            title={t("刷新技能列表")}
            disabled={refreshing}
            onClick={() => void loadSkills(true)}
          >
            <RefreshIcon
              size={14}
              className={refreshing ? "alma-spin" : undefined}
            />
          </button>
          {personalPath && (
            <button
              type="button"
              onClick={() =>
                void invoke("open_workspace_folder", {
                  path: personalPath,
                }).catch(() => onNotify(t("无法打开技能目录"), "error"))
              }
            >
              <FolderIcon size={13} />
              {t("打开文件夹")}
            </button>
          )}
        </div>

        {/* 4. 来源筛选 Chips */}
        {availableSources.length > 1 && (
          <div className="alma-filter-chips">
            <button
              type="button"
              className={`alma-filter-chip ${activeSource === "all" ? "is-active" : ""}`}
              onClick={() => setActiveSource("all")}
            >
              {t("全部")} ({skills.length})
            </button>
            {availableSources.map((src) => (
              <button
                key={src.id}
                type="button"
                className={`alma-filter-chip ${activeSource === src.id ? "is-active" : ""}`}
                onClick={() => setActiveSource(src.id)}
              >
                {t(src.label)} ({src.count})
              </button>
            ))}
          </div>
        )}

        {/* 5. 技能分组列表 */}
        {loading ? (
          <div className="settings-card">
            <p className="muted">{t("正在扫描技能目录…")}</p>
          </div>
        ) : skills.length === 0 ? (
          <div className="settings-card alma-empty-box">
            <SparklesIcon size={24} className="muted" />
            <b>{t("尚未安装技能")}</b>
            <small className="muted">
              {t("将包含 SKILL.md 的文件夹放入 {p0} 来添加技能。", {
                p0: personalPath || "~/.codexhud/skills",
              })}
            </small>
          </div>
        ) : grouped.length === 0 ? (
          <div className="settings-card">
            <p className="muted">{t("没有匹配的技能。")}</p>
          </div>
        ) : (
          grouped.map((group) => (
            <div className="settings-section-block" key={group.id}>
              <div className="settings-subhead">
                <h4>
                  {t(group.label)} ({group.items.length})
                </h4>
              </div>
              <div className="settings-list">
                {group.items.map((skill) => {
                  const isSwitchOnlySkill = skill.name === "codexhud-computer-use";
                  const isOpen = !isSwitchOnlySkill && Boolean(expandedIds[skill.id]);
                  const detail = details[skill.id];
                  const localizedDesc =
                    skill.descriptions?.zh || skill.description;
                  return (
                    <div
                      className={`setting-row alma-skill-row ${isOpen ? "is-open" : ""}`}
                      key={skill.id}
                    >
                      <div className="alma-skill-top">
                        {isSwitchOnlySkill ? (
                          <div className="alma-skill-summary" style={{ cursor: "default" }}>
                            <div className="setting-name" style={{ textAlign: "left" }}>
                              <b>
                                {skill.name}
                                {skill.manualOnly && (
                                  <span className="alma-chip-badge">
                                    {t("仅手动触发")}
                                  </span>
                                )}
                              </b>
                              {localizedDesc && (
                                <small className="alma-one-line">
                                  {localizedDesc}
                                </small>
                              )}
                            </div>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="alma-skill-summary"
                            onClick={() => void toggleExpand(skill)}
                          >
                            {isOpen ? (
                              <ChevronDownIcon size={13} />
                            ) : (
                              <ChevronRightIcon size={13} />
                            )}
                            <div className="setting-name" style={{ textAlign: "left" }}>
                              <b>
                                {skill.name}
                                {skill.manualOnly && (
                                  <span className="alma-chip-badge">
                                    {t("仅手动触发")}
                                  </span>
                                )}
                              </b>
                              {localizedDesc && (
                                <small className="alma-one-line">
                                  {localizedDesc}
                                </small>
                              )}
                            </div>
                          </button>
                        )}
                        {renderSwitch({
                          name: skill.name,
                          enabled: skill.enabled,
                          pending: pendingSkillId === skill.id,
                          change: (v) => void toggleSkillEnabled(skill, v),
                        })}
                      </div>

                      {isOpen && (
                        <div className="alma-skill-body">
                          <div className="alma-skill-meta-bar">
                            <button
                              type="button"
                              className="alma-path-chip mono-path"
                              title={skill.path}
                              onClick={() =>
                                void invoke("open_workspace_folder", {
                                  path: skill.path,
                                }).catch(() =>
                                  navigator.clipboard.writeText(skill.path),
                                )
                              }
                            >
                              {skill.path}
                            </button>
                            {skill.license && (
                              <span className="alma-chip-badge">
                                {skill.license}
                              </span>
                            )}
                            <div className="actions" style={{ marginLeft: "auto" }}>
                              {skill.source === "bundled" && (
                                <label className="alma-checkbox-inline">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(skill.agents)}
                                    disabled={pendingSkillId === skill.id}
                                    onChange={() =>
                                      void toggleInstallToAgents(skill)
                                    }
                                  />
                                  <span>{t("装到编码 Agent")}</span>
                                </label>
                              )}
                              {skill.source === "personal" && (
                                <button
                                  type="button"
                                  className="icon-btn danger"
                                  title={t("删除个人技能")}
                                  onClick={() => void handleDeleteSkill(skill)}
                                >
                                  <TrashIcon size={13} />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="alma-skill-md-box">
                            {loadingDetailId === skill.id ? (
                              <small className="muted">
                                {t("正在加载 SKILL.md…")}
                              </small>
                            ) : (
                              <pre>{detail?.content || t("(无正文内容)")}</pre>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
