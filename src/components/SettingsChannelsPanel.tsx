import { useEffect, useState, type ReactNode } from "react";
import type {
  AgentId,
  ChannelBindingBase,
  ChannelPlatform,
  ChannelsConfig,
  ChannelsOverview,
  Command,
  EmailAccountRecord,
  EmailInboxItem,
  ReasoningEffort,
  State,
} from "@codexhud/contracts";
import { agentOf } from "@codexhud/contracts";
import { QRCodeSVG } from "qrcode.react";
import {
  BellIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EditIcon,
  EyeIcon,
  MailIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
} from "../icons";
import { t, useLocale } from "../i18n";

const CHANNEL_TABS: Array<{ id: ChannelPlatform; label: string }> = [
  { id: "telegram", label: "Telegram" },
  { id: "discord", label: "Discord" },
  { id: "feishu", label: "飞书" },
  { id: "lark", label: "Lark" },
  { id: "dingtalk", label: "钉钉" },
  { id: "weixin", label: "微信" },
  { id: "raft", label: "Raft" },
  { id: "email", label: "邮箱" },
];

const EFFORT_OPTIONS: Array<{ id: ReasoningEffort | ""; label: string }> = [
  { id: "", label: "默认" },
  { id: "off", label: "关闭" },
  { id: "low", label: "低" },
  { id: "medium", label: "中" },
  { id: "high", label: "高" },
  { id: "xhigh", label: "极高" },
  { id: "max", label: "Max" },
];

interface SettingsChannelsPanelProps {
  state: State;
  callLocal: <T>(command: Command) => Promise<T>;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
  renderSwitch: (props: {
    name: string;
    enabled: boolean;
    pending?: boolean;
    change: (enabled: boolean) => void;
  }) => ReactNode;
}

export function SettingsChannelsPanel({
  state,
  callLocal,
  onNotify,
  renderSwitch,
}: SettingsChannelsPanelProps) {
  useLocale();
  const [activeTab, setActiveTab] = useState<ChannelPlatform>("telegram");
  const [overview, setOverview] = useState<ChannelsOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Telegram 检测用户 & 清理
  const [tgDetectedUsers, setTgDetectedUsers] = useState<
    Array<{ id: string; label: string }>
  >([]);
  const [tgCleanupPreview, setTgCleanupPreview] = useState<number | null>(null);
  const [tgAdvancedOpen, setTgAdvancedOpen] = useState(false);

  // Discord 配置指南折叠
  const [discordGuideOpen, setDiscordGuideOpen] = useState(false);

  // 微信二维码
  const [wxQr, setWxQr] = useState<{ qrcode: string; qrcodeUrl: string } | null>(
    null,
  );
  const [wxQrStatus, setWxQrStatus] = useState("");

  // 通用 ID 白名单输入草稿
  const [idInputs, setIdInputs] = useState<Record<string, string>>({});

  // 邮箱账号与收件箱状态
  const [emailFormOpen, setEmailFormOpen] = useState(false);
  const [emailAdvancedOpen, setEmailAdvancedOpen] = useState(false);
  const [emailEditingId, setEmailEditingId] = useState<string | undefined>(
    undefined,
  );
  const [emailForm, setEmailForm] = useState({
    name: "",
    email: "",
    username: "",
    password: "",
    imapHost: "",
    imapPort: 993,
    imapSecure: true,
    smtpHost: "",
    smtpPort: 465,
    smtpSecure: true,
  });
  const [emailManualHost, setEmailManualHost] = useState(false);
  const [inboxFilter, setInboxFilter] = useState<"pending" | "done" | "dismissed">(
    "pending",
  );
  const [inboxItems, setInboxItems] = useState<EmailInboxItem[]>([]);
  const [expandedEmailId, setExpandedEmailId] = useState<string | null>(null);
  const [replyDraftBody, setReplyDraftBody] = useState("");

  async function loadOverview() {
    try {
      const data = await callLocal<ChannelsOverview>({
        method: "channels.overview",
      });
      setOverview(data);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("加载渠道配置失败"),
        "error",
      );
    } finally {
      setLoading(false);
    }
  }

  async function loadInbox(status = inboxFilter) {
    try {
      const res = await callLocal<{ items: EmailInboxItem[] }>({
        method: "channels.email.inbox.list",
        status,
        limit: 50,
      });
      setInboxItems(res.items);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    void loadOverview();
    const timer = setInterval(() => {
      void callLocal<ChannelsOverview>({ method: "channels.overview" })
        .then((next) => {
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  statuses: next.statuses,
                  emailAccounts: next.emailAccounts,
                }
              : next,
          );
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (activeTab === "email") {
      void loadInbox(inboxFilter);
    }
  }, [activeTab, inboxFilter]);

  // 微信二维码轮询
  useEffect(() => {
    if (!wxQr) return;
    let alive = true;
    const timer = setInterval(() => {
      void callLocal<{ status: string; loggedIn: boolean }>({
        method: "channels.weixin.poll",
        qrcode: wxQr.qrcode,
      })
        .then((res) => {
          if (!alive) return;
          setWxQrStatus(res.status);
          if (res.loggedIn) {
            setWxQr(null);
            onNotify(t("微信机器人扫码登录成功"), "success");
            void loadOverview();
          } else if (res.status === "expired") {
            setWxQr(null);
            onNotify(t("微信二维码已过期，请重新生成"), "info");
          }
        })
        .catch(() => {});
    }, 3000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [wxQr]);

  async function savePatch(patch: Record<string, unknown>) {
    try {
      const next = await callLocal<ChannelsOverview>({
        method: "channels.config.set",
        config: patch,
      });
      setOverview(next);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : t("保存渠道配置失败"),
        "error",
      );
    }
  }

  function updateLocalConfig(updater: (cfg: ChannelsConfig) => ChannelsConfig) {
    setOverview((prev) =>
      prev ? { ...prev, config: updater(prev.config) } : prev,
    );
  }

  if (loading || !overview) {
    return (
      <div className="settings-scroll">
        <div className="settings-container">
          <div className="settings-card">
            <p className="muted">{t("正在加载渠道配置…")}</p>
          </div>
        </div>
      </div>
    );
  }

  const cfg = overview.config;

  function renderShowInSidebarRow() {
    return (
      <div className="setting-row">
        <div className="setting-name">
          <b>{t("在会话列表中显示渠道对话")}</b>
          <small>{t("开启后，来自外部 IM 渠道的对话会同步展示在主侧边栏。")}</small>
        </div>
        {renderSwitch({
          name: t("在会话列表中显示渠道对话"),
          enabled: cfg.showChannelThreadsInSidebar,
          change: (v) => void savePatch({ showChannelThreadsInSidebar: v }),
        })}
      </div>
    );
  }

  function renderModelAndEffortRow(
    platform: Exclude<ChannelPlatform, "email">,
    base: ChannelBindingBase,
  ) {
    const enabledAgents = state.agents.filter((a) => a.enabled);
    const recentSession = [...state.sessions]
      .filter((s) => !s.archived && enabledAgents.some((a) => a.id === s.agent))
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const fallbackAgentLabel = recentSession
      ? `${t("最近使用的 Agent（默认：")}${agentOf(recentSession.agent).name}）`
      : t("最近使用的 Agent（默认）");

    return (
      <div className="setting-row">
        <div className="setting-name">
          <b>{t("默认 Agent 与思考深度")}</b>
          <small>{t("选择处理该渠道消息的 Agent，未选择时自动使用最近活跃的 Agent。")}</small>
        </div>
        <div className="actions">
          <select
            className="git-repo-select"
            style={{ minWidth: 180, maxWidth: 240 }}
            value={base.defaultAgent ?? ""}
            onChange={(e) =>
              void savePatch({
                [platform]: {
                  defaultAgent: e.target.value
                    ? (e.target.value as AgentId)
                    : null,
                },
              })
            }
          >
            <option value="">{fallbackAgentLabel}</option>
            {enabledAgents.map((a) => (
              <option key={a.id} value={a.id}>
                {agentOf(a.id).name}
              </option>
            ))}
          </select>
          <select
            className="git-repo-select"
            style={{ maxWidth: 120 }}
            value={base.reasoningEffort ?? ""}
            onChange={(e) =>
              void savePatch({
                [platform]: {
                  reasoningEffort: e.target.value as ReasoningEffort | "",
                },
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
    );
  }

  function renderIdListRow(
    keyId: string,
    title: string,
    subtitle: string,
    placeholder: string,
    values: string[],
    onChangeList: (next: string[]) => void,
    extraRight?: ReactNode,
    suggestions?: Array<{ id: string; label: string }>,
  ) {
    const draftVal = idInputs[keyId] ?? "";
    const addValue = (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned || values.includes(cleaned)) return;
      onChangeList([...values, cleaned]);
      setIdInputs((prev) => ({ ...prev, [keyId]: "" }));
    };
    return (
      <div className="setting-row alma-row-column" key={keyId}>
        <div className="alma-row-spread">
          <div className="setting-name">
            <b>{t(title)}</b>
            <small>{t(subtitle)}</small>
          </div>
          <div className="actions">
            <input
              type="text"
              className="alma-text-input mono"
              placeholder={placeholder}
              value={draftVal}
              onChange={(e) =>
                setIdInputs((prev) => ({ ...prev, [keyId]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") addValue(draftVal);
              }}
            />
            <button type="button" onClick={() => addValue(draftVal)}>
              {t("添加")}
            </button>
            {extraRight}
          </div>
        </div>
        {values.length > 0 && (
          <div className="alma-chip-list">
            {values.map((id) => (
              <span key={id} className="alma-tag-chip mono-path">
                <span>{id}</span>
                <button
                  type="button"
                  onClick={() => onChangeList(values.filter((v) => v !== id))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        {suggestions && suggestions.length > 0 && (
          <div className="alma-chip-list">
            <small className="muted">{t("候选（点击加入）：")}</small>
            {suggestions
              .filter((s) => !values.includes(s.id))
              .map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="alma-filter-chip"
                  onClick={() => addValue(s.id)}
                >
                  + {s.label} · {s.id}
                </button>
              ))}
          </div>
        )}
      </div>
    );
  }

  function renderProjectBindingsCard(
    platform: Exclude<ChannelPlatform, "email">,
    _chatIdLabel: string,
    _chatIdPlaceholder: string,
  ) {
    const base = cfg[platform];
    const activeSessions = [...state.sessions]
      .filter((s) => !s.archived && !s.group)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    const knownChats = overview?.statuses[platform]?.knownChats ?? [];
    const selectedSessionValid =
      base.defaultSessionId &&
      activeSessions.some((s) => s.id === base.defaultSessionId)
        ? base.defaultSessionId
        : "";

    return (
      <div className="settings-section-block">
        <div className="settings-subhead">
          <h4>{t("目标会话与专属提示词")}</h4>
        </div>
        <div className="settings-list">
          <div className="setting-row alma-row-column">
            <div className="alma-inline-row" style={{ width: "100%" }}>
              <select
                className="git-repo-select"
                style={{ flex: 1, minWidth: 220 }}
                aria-label={t("选择处理该渠道消息的会话")}
                value={selectedSessionValid}
                onChange={(e) =>
                  void savePatch({
                    [platform]: {
                      defaultSessionId: e.target.value ? e.target.value : null,
                    },
                  })
                }
              >
                <option value="">
                  {t("自动新建会话处理渠道消息（默认）")}
                </option>
                {activeSessions.map((s) => {
                  const wsName =
                    state.workspaces.find((w) => w.id === s.workspace)?.name ??
                    "";
                  return (
                    <option key={s.id} value={s.id}>
                      {s.title}
                      {wsName ? ` · ${wsName}` : ""} · {agentOf(s.agent).name}
                    </option>
                  );
                })}
              </select>

              <select
                className="git-repo-select"
                style={{ maxWidth: 190 }}
                aria-label={t("新建会话默认归属项目")}
                title={t("未选择已有会话时，自动新建会话默认归属的项目")}
                value={base.defaultWorkspaceId ?? ""}
                onChange={(e) =>
                  void savePatch({
                    [platform]: {
                      defaultWorkspaceId: e.target.value
                        ? e.target.value
                        : null,
                    },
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

            <textarea
              className="alma-textarea"
              rows={2}
              placeholder={t("可选：为该渠道消息附加专属系统提示词…")}
              value={base.defaultPrompt ?? ""}
              onChange={(e) =>
                updateLocalConfig((c) => ({
                  ...c,
                  [platform]: { ...c[platform], defaultPrompt: e.target.value },
                }))
              }
              onBlur={() =>
                void savePatch({
                  [platform]: {
                    defaultPrompt: (cfg[platform].defaultPrompt ?? "").trim()
                      ? cfg[platform].defaultPrompt!.trim()
                      : null,
                  },
                })
              }
            />
          </div>

          {knownChats.length > 0 && (
            <div className="setting-row alma-row-column">
              <small className="muted">
                {t("已自动接入的外部会话")} ({knownChats.length})
              </small>
              <div className="alma-chip-list" style={{ marginBottom: 0 }}>
                {knownChats.map((c) => (
                  <span key={c.externalChatId} className="alma-tag-chip mono-path">
                    <span>
                      {c.label || c.externalChatId}
                    </span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  function renderFeishuOrLark(brand: "feishu" | "lark") {
    const isLark = brand === "lark";
    const label = isLark ? "Lark" : "飞书";
    const bCfg = cfg[brand];
    const st = overview!.statuses[brand];
    return (
      <>
        <div className="settings-list">
          <div className="setting-row">
            <div className="setting-name">
              <b className="alma-row-title">
                <span className={`alma-status-dot is-${st.state}`} />
                <span>{t("{p0} 机器人", { p0: label })}</span>
              </b>
              <small>
                {st.state === "connected"
                  ? t("已连接 · {p0}{p1}", {
                      p0: label,
                      p1: st.appId ? ` (${st.appId})` : "",
                    })
                  : st.lastError ||
                    t("在 {p0} 里与 CodexHUD 对话与协作", { p0: label })}
              </small>
            </div>
            <div className="actions">
              {st.state === "connected" && (
                <button
                  type="button"
                  onClick={() =>
                    void callLocal<ChannelsOverview>({
                      method: "channels.feishu.disconnect",
                      brand,
                    }).then(setOverview)
                  }
                >
                  {t("断开连接")}
                </button>
              )}
              {renderSwitch({
                name: `${label} 机器人`,
                enabled: bCfg.enabled,
                change: (v) => void savePatch({ [brand]: { enabled: v } }),
              })}
            </div>
          </div>

          {bCfg.enabled && (
            <>
              <div className="setting-row">
                <div className="setting-name">
                  <b>App ID</b>
                  <small>{t("在开放平台应用凭证中获取。")}</small>
                </div>
                <input
                  type="text"
                  className="alma-text-input mono"
                  style={{ width: 240 }}
                  placeholder="cli_xxxxx"
                  value={bCfg.appId}
                  onChange={(e) =>
                    updateLocalConfig((c) => ({
                      ...c,
                      [brand]: { ...c[brand], appId: e.target.value },
                    }))
                  }
                  onBlur={() =>
                    void savePatch({ [brand]: { appId: bCfg.appId.trim() } })
                  }
                />
              </div>

              <div className="setting-row">
                <div className="setting-name">
                  <b>App Secret</b>
                  <small>{t("用于获取 tenant_access_token 与事件鉴权。")}</small>
                </div>
                <div className="actions">
                  <input
                    type={revealed[`${brand}-sec`] ? "text" : "password"}
                    className="alma-text-input mono"
                    style={{ width: 210 }}
                    value={bCfg.appSecret}
                    onChange={(e) =>
                      updateLocalConfig((c) => ({
                        ...c,
                        [brand]: { ...c[brand], appSecret: e.target.value },
                      }))
                    }
                    onBlur={() =>
                      void savePatch({
                        [brand]: { appSecret: bCfg.appSecret.trim() },
                      })
                    }
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() =>
                      setRevealed((p) => ({
                        ...p,
                        [`${brand}-sec`]: !p[`${brand}-sec`],
                      }))
                    }
                  >
                    <EyeIcon size={13} />
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === `${brand}-test`}
                    onClick={async () => {
                      setBusyAction(`${brand}-test`);
                      try {
                        await callLocal({
                          method: "channels.feishu.test",
                          brand,
                          appId: bCfg.appId,
                          appSecret: bCfg.appSecret,
                        });
                        await loadOverview();
                        onNotify(t("{p0} 凭证验证成功", { p0: label }), "success");
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : t("测试失败"),
                          "error",
                        );
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                  >
                    {busyAction === `${brand}-test` ? t("测试中…") : t("测试")}
                  </button>
                </div>
              </div>

              {renderModelAndEffortRow(brand, bCfg)}

              <div className="setting-row">
                <div className="setting-name">
                  <b>{t("在群聊中按话题回复")}</b>
                  <small>{t("开启后每次群内 @ 会在独立话题内回复并对应独立会话。")}</small>
                </div>
                {renderSwitch({
                  name: t("群聊按话题回复"),
                  enabled: bCfg.replyInThread,
                  change: (v) =>
                    void savePatch({ [brand]: { replyInThread: v } }),
                })}
              </div>
            </>
          )}

          {renderShowInSidebarRow()}
        </div>

        {bCfg.enabled && (
          <>
            <div className="settings-section-block">
              <div className="settings-subhead">
                <h4>{t("可回复的对象")}</h4>
              </div>
              <div className="settings-list">
                <div className="setting-row">
                  <div className="setting-name">
                    <b>{t("仅回复白名单")}</b>
                    <small>{t("开启后仅响应下方白名单中的用户与群聊。")}</small>
                  </div>
                  {renderSwitch({
                    name: t("仅回复白名单"),
                    enabled: bCfg.allowlistOnly,
                    change: (v) =>
                      void savePatch({ [brand]: { allowlistOnly: v } }),
                  })}
                </div>
                {bCfg.allowlistOnly && (
                  <>
                    {renderIdListRow(
                      `${brand}-users`,
                      "私聊白名单",
                      "允许私聊的用户 Open ID",
                      "ou_xxxxx",
                      bCfg.allowedUserIds,
                      (next) =>
                        void savePatch({ [brand]: { allowedUserIds: next } }),
                      undefined,
                      st.blocked
                        .filter((b) => b.kind === "user")
                        .map((b) => ({
                          id: b.id,
                          label: b.preview || b.label || b.id,
                        })),
                    )}
                    {renderIdListRow(
                      `${brand}-chats`,
                      "群聊白名单",
                      "允许互动的群 Chat ID",
                      "oc_xxxxx",
                      bCfg.allowedChatIds,
                      (next) =>
                        void savePatch({ [brand]: { allowedChatIds: next } }),
                      undefined,
                      st.blocked
                        .filter((b) => b.kind === "chat")
                        .map((b) => ({
                          id: b.id,
                          label: b.preview || b.label || b.id,
                        })),
                    )}
                  </>
                )}
                {renderIdListRow(
                  `${brand}-nomention`,
                  "免 @ 自动回复的群",
                  "这些群内无需 @ 机器人即可直接回复",
                  "oc_xxxxx",
                  bCfg.noMentionChatIds,
                  (next) =>
                    void savePatch({ [brand]: { noMentionChatIds: next } }),
                )}
              </div>
            </div>
            {renderProjectBindingsCard(brand, "Chat ID", "oc_xxxxx")}
          </>
        )}
      </>
    );
  }

  function handleEmailAddressInput(val: string) {
    setEmailForm((prev) => {
      const next = { ...prev, email: val };
      if (!emailManualHost) {
        next.username = val;
        const domain = val.split("@")[1]?.trim();
        if (domain && domain.includes(".")) {
          next.imapHost = `imap.${domain}`;
          next.smtpHost = `smtp.${domain}`;
        }
      }
      return next;
    });
  }

  function openNewEmailForm() {
    setEmailEditingId(undefined);
    setEmailManualHost(false);
    setEmailForm({
      name: "",
      email: "",
      username: "",
      password: "",
      imapHost: "",
      imapPort: 993,
      imapSecure: true,
      smtpHost: "",
      smtpPort: 465,
      smtpSecure: true,
    });
    setEmailFormOpen(true);
  }

  function openEditEmailForm(acc: EmailAccountRecord) {
    setEmailEditingId(acc.id);
    setEmailManualHost(true);
    setEmailForm({
      name: acc.name,
      email: acc.email,
      username: acc.username,
      password: "",
      imapHost: acc.imapHost,
      imapPort: acc.imapPort,
      imapSecure: acc.imapSecure,
      smtpHost: acc.smtpHost,
      smtpPort: acc.smtpPort,
      smtpSecure: acc.smtpSecure,
    });
    setEmailFormOpen(true);
  }

  return (
    <div className="settings-scroll">
      <div className="settings-container">
        {/* 顶部 8 个等宽渠道标签页（对齐 Alma 截图） */}
        <div className="alma-channel-tabs" role="tablist">
          {CHANNEL_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`alma-channel-tab ${activeTab === tab.id ? "is-active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {t(tab.label)}
            </button>
          ))}
        </div>

        {/* 1. Telegram */}
        {activeTab === "telegram" && (
          <>
            <div className="settings-list">
              <div className="setting-row">
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${overview.statuses.telegram.state}`}
                    />
                    <span>{t("Telegram 机器人")}</span>
                  </b>
                  <small>
                    {overview.statuses.telegram.lastError ||
                      (overview.statuses.telegram.botName
                        ? `${t("已连接")} ${overview.statuses.telegram.botName}`
                        : t("在 Telegram 里和 CodexHUD 聊天"))}
                  </small>
                </div>
                {renderSwitch({
                  name: t("Telegram 机器人"),
                  enabled: cfg.telegram.enabled,
                  change: (v) => void savePatch({ telegram: { enabled: v } }),
                })}
              </div>

              {cfg.telegram.enabled && (
                <>
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>Bot Token</b>
                      <small>{t("向 @BotFather 申请机器人 Token。")}</small>
                    </div>
                    <div className="actions">
                      <input
                        type={revealed["tg-token"] ? "text" : "password"}
                        className="alma-text-input mono"
                        style={{ width: 220 }}
                        placeholder="123456:ABC-DEF..."
                        value={cfg.telegram.botToken}
                        onChange={(e) =>
                          updateLocalConfig((c) => ({
                            ...c,
                            telegram: { ...c.telegram, botToken: e.target.value },
                          }))
                        }
                        onBlur={() =>
                          void savePatch({
                            telegram: { botToken: cfg.telegram.botToken.trim() },
                          })
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setRevealed((p) => ({
                            ...p,
                            "tg-token": !p["tg-token"],
                          }))
                        }
                      >
                        <EyeIcon size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === "tg-test"}
                        onClick={async () => {
                          setBusyAction("tg-test");
                          try {
                            const res = await callLocal<{ botName: string }>({
                              method: "channels.telegram.test",
                              botToken: cfg.telegram.botToken,
                            });
                            await loadOverview();
                            onNotify(
                              t("Telegram 连接成功：{p0}", { p0: res.botName }),
                              "success",
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("测试失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "tg-test" ? t("测试中…") : t("测试")}
                      </button>
                    </div>
                  </div>

                  {renderModelAndEffortRow("telegram", cfg.telegram)}
                </>
              )}

              {renderShowInSidebarRow()}
            </div>

            {cfg.telegram.enabled && (
              <>
                <div className="settings-section-block">
                  <div className="settings-subhead">
                    <h4>{t("可回复的对象")}</h4>
                  </div>
                  <div className="settings-list">
                    {renderIdListRow(
                      "tg-users",
                      "允许的用户",
                      "留空允许所有人，或添加 Telegram 数字 User ID",
                      "123456789",
                      cfg.telegram.allowedUserIds,
                      (next) =>
                        void savePatch({ telegram: { allowedUserIds: next } }),
                      <button
                        type="button"
                        disabled={busyAction === "tg-detect"}
                        onClick={async () => {
                          setBusyAction("tg-detect");
                          try {
                            const res = await callLocal<{
                              users: Array<{ id: string; label: string }>;
                            }>({
                              method: "channels.telegram.detectUsers",
                              botToken: cfg.telegram.botToken,
                            });
                            setTgDetectedUsers(res.users);
                            onNotify(
                              t("检测到 {p0} 位近期互动用户", {
                                p0: res.users.length,
                              }),
                              "info",
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("检测失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "tg-detect" ? t("检测中…") : t("检测")}
                      </button>,
                      tgDetectedUsers,
                    )}
                  </div>
                </div>

                {renderProjectBindingsCard("telegram", "Chat ID", "123456789")}

                <div className="settings-section-block">
                  <button
                    type="button"
                    className="alma-fold-header"
                    onClick={() => setTgAdvancedOpen((v) => !v)}
                  >
                    {tgAdvancedOpen ? (
                      <ChevronDownIcon size={13} />
                    ) : (
                      <ChevronRightIcon size={13} />
                    )}
                    <span>{t("高级（清理非活跃对话）")}</span>
                  </button>
                  {tgAdvancedOpen && (
                    <div className="settings-list" style={{ marginTop: 8 }}>
                      <div className="setting-row">
                        <div className="setting-name">
                          <b>{t("清理 7 天未活跃的渠道映射")}</b>
                          <small>
                            {tgCleanupPreview !== null
                              ? t("找到 {p0} 条非活跃映射，确认删除？", {
                                  p0: tgCleanupPreview,
                                })
                              : t("先查找数量，再确认清理。")}
                          </small>
                        </div>
                        <div className="actions">
                          {tgCleanupPreview === null ? (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await callLocal<{ count: number }>({
                                  method: "channels.telegram.clearInactive",
                                  dryRun: true,
                                });
                                setTgCleanupPreview(res.count);
                              }}
                            >
                              {t("查找")}
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => setTgCleanupPreview(null)}
                              >
                                {t("取消")}
                              </button>
                              <button
                                type="button"
                                className="danger"
                                onClick={async () => {
                                  const res = await callLocal<{ count: number }>({
                                    method: "channels.telegram.clearInactive",
                                    dryRun: false,
                                  });
                                  setTgCleanupPreview(null);
                                  await loadOverview();
                                  onNotify(
                                    t("已清理 {p0} 条非活跃映射", {
                                      p0: res.count,
                                    }),
                                    "info",
                                  );
                                }}
                              >
                                {t("删除")} ({tgCleanupPreview})
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* 2. Discord */}
        {activeTab === "discord" && (
          <>
            <div className="settings-list">
              <div className="setting-row">
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${overview.statuses.discord.state}`}
                    />
                    <span>{t("Discord 机器人")}</span>
                  </b>
                  <small>
                    {overview.statuses.discord.lastError ||
                      (overview.statuses.discord.botName
                        ? `${t("已连接")} ${overview.statuses.discord.botName}`
                        : t("在 Discord 服务器与私信中使用 CodexHUD"))}
                  </small>
                </div>
                {renderSwitch({
                  name: t("Discord 机器人"),
                  enabled: cfg.discord.enabled,
                  change: (v) => void savePatch({ discord: { enabled: v } }),
                })}
              </div>

              {cfg.discord.enabled && (
                <>
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>Bot Token</b>
                      <small>{t("在 Discord Developer Portal 开启 Message Content Intent。")}</small>
                    </div>
                    <div className="actions">
                      <input
                        type={revealed["dc-token"] ? "text" : "password"}
                        className="alma-text-input mono"
                        style={{ width: 220 }}
                        value={cfg.discord.botToken}
                        onChange={(e) =>
                          updateLocalConfig((c) => ({
                            ...c,
                            discord: { ...c.discord, botToken: e.target.value },
                          }))
                        }
                        onBlur={() =>
                          void savePatch({
                            discord: { botToken: cfg.discord.botToken.trim() },
                          })
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setRevealed((p) => ({
                            ...p,
                            "dc-token": !p["dc-token"],
                          }))
                        }
                      >
                        <EyeIcon size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === "dc-test"}
                        onClick={async () => {
                          setBusyAction("dc-test");
                          try {
                            const res = await callLocal<{ botName: string }>({
                              method: "channels.discord.test",
                              botToken: cfg.discord.botToken,
                            });
                            await loadOverview();
                            onNotify(
                              t("Discord 连接成功：{p0}", { p0: res.botName }),
                              "success",
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("测试失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "dc-test" ? t("测试中…") : t("测试")}
                      </button>
                    </div>
                  </div>

                  {renderModelAndEffortRow("discord", cfg.discord)}
                </>
              )}

              {renderShowInSidebarRow()}
            </div>

            {cfg.discord.enabled && (
              <>
                <div className="settings-section-block">
                  <div className="settings-subhead">
                    <h4>{t("可回复的对象")}</h4>
                  </div>
                  <div className="settings-list">
                    <div className="setting-row">
                      <div className="setting-name">
                        <b>{t("仅在被 @ 时回复")}</b>
                        <small>{t("在服务器频道中需 @ 机器人触发，私信始终直接回复。")}</small>
                      </div>
                      {renderSwitch({
                        name: t("仅在被 @ 时回复"),
                        enabled: cfg.discord.ignoreNonMentionMessages,
                        change: (v) =>
                          void savePatch({
                            discord: { ignoreNonMentionMessages: v },
                          }),
                      })}
                    </div>
                    {renderIdListRow(
                      "dc-guilds",
                      "允许的服务器 (Guild ID)",
                      "留空允许全部已加入服务器",
                      "Server ID",
                      cfg.discord.allowedGuildIds,
                      (next) =>
                        void savePatch({ discord: { allowedGuildIds: next } }),
                    )}
                    {renderIdListRow(
                      "dc-channels",
                      "允许的频道 (Channel ID)",
                      "留空允许全部频道",
                      "Channel ID",
                      cfg.discord.allowedChannelIds,
                      (next) =>
                        void savePatch({ discord: { allowedChannelIds: next } }),
                    )}
                  </div>
                </div>

                {renderProjectBindingsCard("discord", "Channel ID", "1234567890")}

                <div className="settings-section-block">
                  <button
                    type="button"
                    className="alma-fold-header"
                    onClick={() => setDiscordGuideOpen((v) => !v)}
                  >
                    {discordGuideOpen ? (
                      <ChevronDownIcon size={13} />
                    ) : (
                      <ChevronRightIcon size={13} />
                    )}
                    <span>{t("配置指南")}</span>
                  </button>
                  {discordGuideOpen && (
                    <div className="settings-card" style={{ marginTop: 8 }}>
                      <ol className="alma-guide-list">
                        <li>{t("打开 Discord Developer Portal 新建 Application 并创建 Bot。")}</li>
                        <li>{t("在 Bot → Privileged Gateway Intents 中启用 MESSAGE CONTENT INTENT。")}</li>
                        <li>{t("复制 Bot Token 粘贴到上方并开启开关。")}</li>
                        <li>{t("在 OAuth2 → URL Generator 勾选 bot 权限（Send Messages / Read Message History）邀请进服务器。")}</li>
                      </ol>
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {/* 3. 飞书 */}
        {activeTab === "feishu" && renderFeishuOrLark("feishu")}

        {/* 4. Lark */}
        {activeTab === "lark" && renderFeishuOrLark("lark")}

        {/* 5. 钉钉 */}
        {activeTab === "dingtalk" && (
          <>
            <div className="settings-list">
              <div className="setting-row">
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${overview.statuses.dingtalk.state}`}
                    />
                    <span>{t("钉钉机器人 (Stream 模式)")}</span>
                  </b>
                  <small>
                    {overview.statuses.dingtalk.lastError ||
                      (overview.statuses.dingtalk.state === "connected"
                        ? t("Stream 网关已连接")
                        : t("免公网 Webhook，直连钉钉企业内部机器人 Stream 网关"))}
                  </small>
                </div>
                <div className="actions">
                  {cfg.dingtalk.enabled &&
                    overview.statuses.dingtalk.state !== "connected" && (
                      <button
                        type="button"
                        onClick={() =>
                          void callLocal<ChannelsOverview>({
                            method: "channels.dingtalk.restart",
                          }).then(setOverview)
                        }
                      >
                        {t("重新连接")}
                      </button>
                    )}
                  {renderSwitch({
                    name: t("钉钉机器人"),
                    enabled: cfg.dingtalk.enabled,
                    change: (v) => void savePatch({ dingtalk: { enabled: v } }),
                  })}
                </div>
              </div>

              {cfg.dingtalk.enabled && (
                <>
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>Client ID (AppKey)</b>
                      <small>{t("钉钉开放平台企业内部应用凭证。")}</small>
                    </div>
                    <input
                      type="text"
                      className="alma-text-input mono"
                      style={{ width: 240 }}
                      value={cfg.dingtalk.clientId}
                      onChange={(e) =>
                        updateLocalConfig((c) => ({
                          ...c,
                          dingtalk: { ...c.dingtalk, clientId: e.target.value },
                        }))
                      }
                      onBlur={() =>
                        void savePatch({
                          dingtalk: { clientId: cfg.dingtalk.clientId.trim() },
                        })
                      }
                    />
                  </div>
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>Client Secret (AppSecret)</b>
                      <small>{t("开启机器人 Stream 接收模式后可直接测试连接。")}</small>
                    </div>
                    <div className="actions">
                      <input
                        type={revealed["dt-sec"] ? "text" : "password"}
                        className="alma-text-input mono"
                        style={{ width: 200 }}
                        value={cfg.dingtalk.clientSecret}
                        onChange={(e) =>
                          updateLocalConfig((c) => ({
                            ...c,
                            dingtalk: {
                              ...c.dingtalk,
                              clientSecret: e.target.value,
                            },
                          }))
                        }
                        onBlur={() =>
                          void savePatch({
                            dingtalk: {
                              clientSecret: cfg.dingtalk.clientSecret.trim(),
                            },
                          })
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setRevealed((p) => ({
                            ...p,
                            "dt-sec": !p["dt-sec"],
                          }))
                        }
                      >
                        <EyeIcon size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === "dt-test"}
                        onClick={async () => {
                          setBusyAction("dt-test");
                          try {
                            await callLocal({
                              method: "channels.dingtalk.test",
                              clientId: cfg.dingtalk.clientId,
                              clientSecret: cfg.dingtalk.clientSecret,
                            });
                            await loadOverview();
                            onNotify(t("钉钉 Stream 网关鉴权成功"), "success");
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("测试失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "dt-test" ? t("测试中…") : t("测试")}
                      </button>
                    </div>
                  </div>
                  {renderModelAndEffortRow("dingtalk", cfg.dingtalk)}
                </>
              )}

              {renderShowInSidebarRow()}
            </div>

            {cfg.dingtalk.enabled && (
              <>
                <div className="settings-section-block">
                  <div className="settings-subhead">
                    <h4>{t("可回复的对象")}</h4>
                  </div>
                  <div className="settings-list">
                    <div className="setting-row">
                      <div className="setting-name">
                        <b>{t("仅回复白名单")}</b>
                        <small>{t("开启后仅响应白名单中的员工 staffId 或群会话 cid。")}</small>
                      </div>
                      {renderSwitch({
                        name: t("钉钉白名单"),
                        enabled: cfg.dingtalk.allowlistOnly,
                        change: (v) =>
                          void savePatch({ dingtalk: { allowlistOnly: v } }),
                      })}
                    </div>
                    {cfg.dingtalk.allowlistOnly && (
                      <>
                        {renderIdListRow(
                          "dt-users",
                          "用户白名单 (staffId)",
                          "允许私聊的钉钉员工 ID",
                          "staffId",
                          cfg.dingtalk.allowedUserIds,
                          (next) =>
                            void savePatch({
                              dingtalk: { allowedUserIds: next },
                            }),
                          undefined,
                          overview.statuses.dingtalk.blocked
                            .filter((b) => b.kind === "user")
                            .map((b) => ({
                              id: b.id,
                              label: b.preview || b.label || b.id,
                            })),
                        )}
                        {renderIdListRow(
                          "dt-chats",
                          "群聊白名单 (cid)",
                          "允许互动的群聊 ID",
                          "cidxxxxx",
                          cfg.dingtalk.allowedChatIds,
                          (next) =>
                            void savePatch({
                              dingtalk: { allowedChatIds: next },
                            }),
                        )}
                      </>
                    )}
                  </div>
                </div>
                {renderProjectBindingsCard("dingtalk", "Chat ID", "cidxxxxx")}
              </>
            )}
          </>
        )}

        {/* 6. 微信 */}
        {activeTab === "weixin" && (
          <>
            <div className="settings-list">
              <div className="setting-row">
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${
                        overview.statuses.weixin.state === "error"
                          ? "error"
                          : overview.statuses.weixin.state === "connected"
                            ? "connected"
                            : overview.statuses.weixin.loggedIn
                              ? "connecting"
                              : "stopped"
                      }`}
                    />
                    <span>{t("微信机器人")}</span>
                  </b>
                  <small>
                    {overview.statuses.weixin.lastError
                      ? overview.statuses.weixin.lastError
                      : overview.statuses.weixin.state === "connected"
                        ? t("已连接微信 iLink Bot，正在监听消息")
                        : overview.statuses.weixin.loggedIn
                          ? cfg.weixin.enabled
                            ? t("已登录，正在建立长轮询连接…")
                            : t("已扫码登录（开关关闭，未监听消息）")
                          : t("通过微信扫码快速绑定机器人")}
                  </small>
                </div>
                <div className="actions">
                  {overview.statuses.weixin.loggedIn ? (
                    <button
                      type="button"
                      onClick={() =>
                        void callLocal<ChannelsOverview>({
                          method: "channels.weixin.logout",
                        }).then(setOverview)
                      }
                    >
                      {t("退出登录")}
                    </button>
                  ) : (
                    cfg.weixin.enabled && (
                      <button
                        type="button"
                        disabled={busyAction === "wx-qr"}
                        onClick={async () => {
                          setBusyAction("wx-qr");
                          try {
                            const res = await callLocal<{
                              qrcode: string;
                              qrcodeUrl: string;
                            }>({ method: "channels.weixin.qrcode" });
                            setWxQr(res);
                            setWxQrStatus("wait");
                          } catch (err) {
                            onNotify(
                              err instanceof Error
                                ? err.message
                                : t("获取二维码失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "wx-qr"
                          ? t("获取中…")
                          : t("显示二维码")}
                      </button>
                    )
                  )}
                  {renderSwitch({
                    name: t("微信机器人"),
                    enabled: cfg.weixin.enabled,
                    change: (v) => void savePatch({ weixin: { enabled: v } }),
                  })}
                </div>
              </div>

              {wxQr && (
                <div className="setting-row alma-qr-row">
                  <div className="alma-qr-box">
                    <QRCodeSVG value={wxQr.qrcodeUrl} size={160} />
                  </div>
                  <div className="setting-name">
                    <b>{t("请使用微信扫描二维码确认登录")}</b>
                    <small>
                      {t("当前状态：")}
                      {wxQrStatus || "wait"}
                    </small>
                  </div>
                </div>
              )}

              {cfg.weixin.enabled && renderModelAndEffortRow("weixin", cfg.weixin)}
              {renderShowInSidebarRow()}
            </div>

            {cfg.weixin.enabled &&
              renderProjectBindingsCard("weixin", "会话 ID", "wxid_xxxxx")}
          </>
        )}

        {/* 7. Raft */}
        {activeTab === "raft" && (
          <>
            <div className="settings-list">
              <div className="setting-row">
                <div className="setting-name">
                  <b className="alma-row-title">
                    <span
                      className={`alma-status-dot is-${overview.statuses.raft.state}`}
                    />
                    <span>{t("Raft 机器人")}</span>
                  </b>
                  <small>
                    {overview.statuses.raft.lastError ||
                      (overview.statuses.raft.botName
                        ? t("已连接为 @{p0} · {p1}", {
                            p0: overview.statuses.raft.botName,
                            p1: overview.statuses.raft.serverName ?? "raft.build",
                          })
                        : t("通过 External Agent 凭证接入 Raft 工作区"))}
                  </small>
                </div>
                {renderSwitch({
                  name: t("Raft 机器人"),
                  enabled: cfg.raft.enabled,
                  change: (v) => void savePatch({ raft: { enabled: v } }),
                })}
              </div>

              {cfg.raft.enabled && (
                <>
                  <div className="setting-row">
                    <div className="setting-name">
                      <b>Agent Credential</b>
                      <small>{t("在 raft.build 获取 sk_agent_… 凭证。")}</small>
                    </div>
                    <div className="actions">
                      <input
                        type={revealed["raft-cred"] ? "text" : "password"}
                        className="alma-text-input mono"
                        style={{ width: 220 }}
                        placeholder="sk_agent_..."
                        value={cfg.raft.credential}
                        onChange={(e) =>
                          updateLocalConfig((c) => ({
                            ...c,
                            raft: { ...c.raft, credential: e.target.value },
                          }))
                        }
                        onBlur={() =>
                          void savePatch({
                            raft: { credential: cfg.raft.credential.trim() },
                          })
                        }
                      />
                      <button
                        type="button"
                        className="icon-btn"
                        onClick={() =>
                          setRevealed((p) => ({
                            ...p,
                            "raft-cred": !p["raft-cred"],
                          }))
                        }
                      >
                        <EyeIcon size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={busyAction === "raft-test"}
                        onClick={async () => {
                          setBusyAction("raft-test");
                          try {
                            const res = await callLocal<{ botName: string }>({
                              method: "channels.raft.test",
                              credential: cfg.raft.credential,
                              serverUrl: cfg.raft.serverUrl,
                            });
                            await loadOverview();
                            onNotify(
                              t("Raft 凭证校验通过：@{p0}", { p0: res.botName }),
                              "success",
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("测试失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        {busyAction === "raft-test" ? t("测试中…") : t("测试")}
                      </button>
                    </div>
                  </div>
                  {renderModelAndEffortRow("raft", cfg.raft)}
                </>
              )}

              {renderShowInSidebarRow()}
            </div>

            {cfg.raft.enabled &&
              renderProjectBindingsCard("raft", "会话 (Conversation)", "#general")}
          </>
        )}

        {/* 8. 邮箱（Email Accounts + Inbox 原料仓） */}
        {activeTab === "email" && (
          <>
            <div className="settings-head">
              <div>
                <h3>
                  {t("邮箱账号")} ({overview.emailAccounts.length})
                </h3>
                <p>{t("独立管理 IMAP 收信与 SMTP 草稿确认外发，绝不未经确认自动发信。")}</p>
              </div>
              <button
                type="button"
                className="primary"
                onClick={openNewEmailForm}
              >
                <PlusIcon size={13} />
                {t("添加账号")}
              </button>
            </div>

            {emailFormOpen && (
              <div className="settings-card alma-form-grid" style={{ marginBottom: 14 }}>
                <div className="alma-inline-row">
                  <label className="alma-field" style={{ flex: 1 }}>
                    <span>{t("邮箱地址")} *</span>
                    <input
                      type="email"
                      className="alma-text-input mono"
                      placeholder="you@example.com"
                      value={emailForm.email}
                      onChange={(e) => handleEmailAddressInput(e.target.value)}
                    />
                  </label>
                  <label className="alma-field" style={{ flex: 1 }}>
                    <span>{t("密码 / 应用专用密码")}</span>
                    <input
                      type="password"
                      className="alma-text-input mono"
                      placeholder={
                        emailEditingId ? t("留空保留原密码") : t("必填")
                      }
                      value={emailForm.password}
                      onChange={(e) =>
                        setEmailForm({ ...emailForm, password: e.target.value })
                      }
                    />
                  </label>
                  <label className="alma-field" style={{ width: 160 }}>
                    <span>{t("显示名称")}</span>
                    <input
                      type="text"
                      className="alma-text-input"
                      placeholder={t("工作邮箱")}
                      value={emailForm.name}
                      onChange={(e) =>
                        setEmailForm({ ...emailForm, name: e.target.value })
                      }
                    />
                  </label>
                </div>

                <button
                  type="button"
                  className="alma-fold-header"
                  onClick={() => setEmailAdvancedOpen((v) => !v)}
                >
                  {emailAdvancedOpen ? (
                    <ChevronDownIcon size={13} />
                  ) : (
                    <ChevronRightIcon size={13} />
                  )}
                  <span>{t("高级（用户名、IMAP / SMTP 服务器）")}</span>
                </button>

                {emailAdvancedOpen && (
                  <div className="alma-form-grid">
                    <label className="alma-field">
                      <span>{t("用户名")}</span>
                      <input
                        type="text"
                        className="alma-text-input mono"
                        value={emailForm.username}
                        onChange={(e) => {
                          setEmailManualHost(true);
                          setEmailForm({
                            ...emailForm,
                            username: e.target.value,
                          });
                        }}
                      />
                    </label>
                    <div className="alma-inline-row">
                      <label className="alma-field" style={{ flex: 1 }}>
                        <span>IMAP Host</span>
                        <input
                          type="text"
                          className="alma-text-input mono"
                          value={emailForm.imapHost}
                          onChange={(e) => {
                            setEmailManualHost(true);
                            setEmailForm({
                              ...emailForm,
                              imapHost: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label className="alma-field" style={{ width: 90 }}>
                        <span>Port</span>
                        <input
                          type="number"
                          className="alma-text-input mono"
                          value={emailForm.imapPort}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              imapPort: Number(e.target.value) || 993,
                            })
                          }
                        />
                      </label>
                      <label className="alma-checkbox-inline" style={{ marginTop: 18 }}>
                        <input
                          type="checkbox"
                          checked={emailForm.imapSecure}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              imapSecure: e.target.checked,
                            })
                          }
                        />
                        <span>TLS</span>
                      </label>
                    </div>
                    <div className="alma-inline-row">
                      <label className="alma-field" style={{ flex: 1 }}>
                        <span>SMTP Host</span>
                        <input
                          type="text"
                          className="alma-text-input mono"
                          value={emailForm.smtpHost}
                          onChange={(e) => {
                            setEmailManualHost(true);
                            setEmailForm({
                              ...emailForm,
                              smtpHost: e.target.value,
                            });
                          }}
                        />
                      </label>
                      <label className="alma-field" style={{ width: 90 }}>
                        <span>Port</span>
                        <input
                          type="number"
                          className="alma-text-input mono"
                          value={emailForm.smtpPort}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              smtpPort: Number(e.target.value) || 465,
                            })
                          }
                        />
                      </label>
                      <label className="alma-checkbox-inline" style={{ marginTop: 18 }}>
                        <input
                          type="checkbox"
                          checked={emailForm.smtpSecure}
                          onChange={(e) =>
                            setEmailForm({
                              ...emailForm,
                              smtpSecure: e.target.checked,
                            })
                          }
                        />
                        <span>TLS</span>
                      </label>
                    </div>
                  </div>
                )}

                <div className="alma-modal-foot">
                  <button
                    type="button"
                    onClick={() => setEmailFormOpen(false)}
                  >
                    {t("取消")}
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === "email-test"}
                    onClick={async () => {
                      setBusyAction("email-test");
                      try {
                        await callLocal({
                          method: "channels.email.account.test",
                          id: emailEditingId,
                          email: emailForm.email,
                          username: emailForm.username || emailForm.email,
                          password: emailForm.password || undefined,
                          imapHost: emailForm.imapHost,
                          imapPort: emailForm.imapPort,
                          imapSecure: emailForm.imapSecure,
                          smtpHost: emailForm.smtpHost,
                          smtpPort: emailForm.smtpPort,
                          smtpSecure: emailForm.smtpSecure,
                        });
                        onNotify(t("IMAP 与 SMTP 连接测试全部通过"), "success");
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : t("测试失败"),
                          "error",
                        );
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                  >
                    {busyAction === "email-test" ? t("测试中…") : t("测试")}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={busyAction === "email-save"}
                    onClick={async () => {
                      setBusyAction("email-save");
                      try {
                        await callLocal({
                          method: "channels.email.account.save",
                          id: emailEditingId,
                          name:
                            emailForm.name.trim() ||
                            emailForm.email.split("@")[0] ||
                            "Email",
                          email: emailForm.email.trim(),
                          username:
                            emailForm.username.trim() || emailForm.email.trim(),
                          password: emailForm.password || undefined,
                          imapHost: emailForm.imapHost.trim(),
                          imapPort: emailForm.imapPort,
                          imapSecure: emailForm.imapSecure,
                          smtpHost: emailForm.smtpHost.trim(),
                          smtpPort: emailForm.smtpPort,
                          smtpSecure: emailForm.smtpSecure,
                        });
                        setEmailFormOpen(false);
                        await loadOverview();
                        onNotify(t("邮箱账号连接并保存成功"), "success");
                      } catch (err) {
                        onNotify(
                          err instanceof Error ? err.message : t("保存失败"),
                          "error",
                        );
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                  >
                    {busyAction === "email-save"
                      ? t("连接验证中…")
                      : t("连接并保存")}
                  </button>
                </div>
              </div>
            )}

            <div className="settings-list">
              {overview.emailAccounts.length === 0 ? (
                <div className="setting-row">
                  <div className="setting-name">
                    <b className="alma-row-title">
                      <MailIcon size={14} className="muted" />
                      <span>{t("尚未添加邮箱账号")}</span>
                    </b>
                    <small>{t("点击右上角「添加账号」配置 IMAP 与 SMTP。")}</small>
                  </div>
                </div>
              ) : (
                overview.emailAccounts.map((acc) => (
                  <div className="setting-row" key={acc.id}>
                    <div className="setting-name">
                      <b className="alma-row-title">
                        <span className={`alma-status-dot is-${acc.status}`} />
                        <span>{acc.name}</span>
                        {acc.pendingCount > 0 && (
                          <span className="alma-chip-badge">
                            {acc.pendingCount} {t("待处理")}
                          </span>
                        )}
                      </b>
                      <small className="mono-path">
                        {acc.email} · {acc.imapHost}:{acc.imapPort}
                      </small>
                      {acc.statusError && (
                        <small className="alma-error-text">
                          {acc.statusError}
                        </small>
                      )}
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        className={`icon-btn ${acc.notify ? "is-active" : ""}`}
                        title={acc.notify ? t("关闭新邮件提醒") : t("开启新邮件提醒")}
                        onClick={() =>
                          void callLocal({
                            method: "channels.email.account.toggle",
                            id: acc.id,
                            notify: !acc.notify,
                          }).then(() => loadOverview())
                        }
                      >
                        <BellIcon size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={t("立即收信")}
                        disabled={busyAction === `check-${acc.id}`}
                        onClick={async () => {
                          setBusyAction(`check-${acc.id}`);
                          try {
                            const res = await callLocal<{ fetched: number }>({
                              method: "channels.email.account.check",
                              id: acc.id,
                            });
                            await loadOverview();
                            await loadInbox(inboxFilter);
                            onNotify(
                              t("收信完成，同步 {p0} 封邮件", {
                                p0: res.fetched,
                              }),
                              "success",
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : t("收信失败"),
                              "error",
                            );
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                      >
                        <RefreshIcon
                          size={13}
                          className={
                            busyAction === `check-${acc.id}`
                              ? "alma-spin"
                              : undefined
                          }
                        />
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        title={t("编辑账号")}
                        onClick={() => openEditEmailForm(acc)}
                      >
                        <EditIcon size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn danger"
                        title={t("删除账号")}
                        onClick={() => {
                          if (
                            !window.confirm(
                              t("确定删除邮箱账号「{p0}」吗？", { p0: acc.email }),
                            )
                          )
                            return;
                          void callLocal({
                            method: "channels.email.account.delete",
                            id: acc.id,
                          }).then(() => {
                            void loadOverview();
                            void loadInbox(inboxFilter);
                          });
                        }}
                      >
                        <TrashIcon size={13} />
                      </button>
                      {renderSwitch({
                        name: acc.name,
                        enabled: acc.enabled,
                        change: (v) =>
                          void callLocal({
                            method: "channels.email.account.toggle",
                            id: acc.id,
                            enabled: v,
                          }).then(() => loadOverview()),
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* 收件箱 */}
            {(overview.emailAccounts.length > 0 || inboxItems.length > 0) && (
              <div className="settings-section-block">
                <div className="settings-head">
                  <h3>{t("收件箱")}</h3>
                  <div className="segmented-group">
                    {(
                      [
                        { id: "pending", label: "待处理" },
                        { id: "done", label: "已完成" },
                        { id: "dismissed", label: "已忽略" },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`segmented-btn ${inboxFilter === s.id ? "chosen" : ""}`}
                        onClick={() => setInboxFilter(s.id)}
                      >
                        {t(s.label)}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="settings-list">
                  {inboxItems.length === 0 ? (
                    <div className="setting-row">
                      <small className="muted">{t("当前分组暂无邮件。")}</small>
                    </div>
                  ) : (
                    inboxItems.map((item) => {
                      const isOpen = expandedEmailId === item.id;
                      return (
                        <div className="setting-row alma-row-column" key={item.id}>
                          <button
                            type="button"
                            className="alma-skill-summary"
                            style={{ width: "100%" }}
                            onClick={() => {
                              setExpandedEmailId(isOpen ? null : item.id);
                              setReplyDraftBody(item.draft?.body ?? "");
                            }}
                          >
                            {isOpen ? (
                              <ChevronDownIcon size={13} />
                            ) : (
                              <ChevronRightIcon size={13} />
                            )}
                            <div className="setting-name" style={{ textAlign: "left", flex: 1 }}>
                              <b>
                                {item.subject}
                                {item.draft && (
                                  <span className="alma-chip-badge">{t("草稿")}</span>
                                )}
                              </b>
                              <small>
                                {item.fromAddr} · {item.snippet}
                              </small>
                            </div>
                          </button>

                          {isOpen && (
                            <div className="alma-skill-body">
                              <small className="muted">
                                {item.fromAddr} → {item.toAddrs.join(", ")} · {item.date}
                              </small>
                              <div className="alma-skill-md-box">
                                <pre>{item.bodyText || item.snippet}</pre>
                              </div>

                              <div className="alma-form-grid">
                                <textarea
                                  className="alma-textarea"
                                  rows={3}
                                  placeholder={t("起草回复内容…")}
                                  value={replyDraftBody}
                                  onChange={(e) =>
                                    setReplyDraftBody(e.target.value)
                                  }
                                />
                                <div className="actions">
                                  <button
                                    type="button"
                                    disabled={!replyDraftBody.trim()}
                                    onClick={async () => {
                                      await callLocal({
                                        method: "channels.email.inbox.draft",
                                        id: item.id,
                                        draft: {
                                          to: [item.fromAddr],
                                          subject: item.subject.startsWith("Re:")
                                            ? item.subject
                                            : `Re: ${item.subject}`,
                                          body: replyDraftBody,
                                          inReplyTo: item.messageId,
                                        },
                                      });
                                      await loadInbox(inboxFilter);
                                      onNotify(t("已保存回复草稿"), "success");
                                    }}
                                  >
                                    {t("保存草稿")}
                                  </button>
                                  {item.draft && (
                                    <>
                                      <button
                                        type="button"
                                        className="primary"
                                        onClick={async () => {
                                          try {
                                            await callLocal({
                                              method: "channels.email.inbox.send",
                                              id: item.id,
                                            });
                                            await loadInbox(inboxFilter);
                                            await loadOverview();
                                            onNotify(t("邮件已发送"), "success");
                                          } catch (err) {
                                            onNotify(
                                              err instanceof Error
                                                ? err.message
                                                : t("发送失败"),
                                              "error",
                                            );
                                          }
                                        }}
                                      >
                                        {t("确认并发送")}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          await callLocal({
                                            method: "channels.email.inbox.draft",
                                            id: item.id,
                                            draft: null,
                                          });
                                          setReplyDraftBody("");
                                          await loadInbox(inboxFilter);
                                        }}
                                      >
                                        {t("丢弃草稿")}
                                      </button>
                                    </>
                                  )}
                                  {item.status !== "done" && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void callLocal({
                                          method: "channels.email.inbox.status",
                                          id: item.id,
                                          status: "done",
                                        }).then(() => {
                                          void loadInbox(inboxFilter);
                                          void loadOverview();
                                        })
                                      }
                                    >
                                      {t("标记完成")}
                                    </button>
                                  )}
                                  {item.status !== "dismissed" && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void callLocal({
                                          method: "channels.email.inbox.status",
                                          id: item.id,
                                          status: "dismissed",
                                        }).then(() => {
                                          void loadInbox(inboxFilter);
                                          void loadOverview();
                                        })
                                      }
                                    >
                                      {t("忽略")}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
