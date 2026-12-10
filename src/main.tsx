import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { createRoot } from "react-dom/client";
import { QRCodeSVG } from "qrcode.react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  agents,
  defaultAgentModels,
  type AgentId,
  type AgentInfo,
  type Approval,
  type Command,
  type Group,
  type GroupMessage,
  type Message,
  type ModelOption,
  type NativeSession,
  type OtpChannel,
  type ReasoningEffort,
  type Session,
  type State,
} from "@codexhud/contracts";
import "./style.css";

const zero: State = {
  workspaces: [],
  sessions: [],
  groups: [],
  agents: [],
  approvals: [],
};
const agentOf = (id: AgentId) => agents.find((a) => a.id === id)!;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
function local<T>(command: Command) {
  return invoke<T>("local", { command });
}
function useLocal(session?: string) {
  const [state, setState] = useState<State>(zero);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const snapshot = await local<State>({ method: "state", session });
        if (alive) {
          setState(snapshot);
          setError("");
        }
      } catch (e) {
        if (alive) setError(errorText(e));
      }
      if (alive) timer = setTimeout(poll, 400);
    }
    void poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [session]);
  return { state, error };
}
function Mark({
  id,
  info,
  ring = false,
}: {
  id: AgentId;
  info?: AgentInfo;
  ring?: boolean;
}) {
  const agent = agentOf(id);
  const percent = info?.quota ? 100 - info.quota.usedPercent : undefined;
  const title =
    agent.name +
    (ring
      ? percent === undefined
        ? " · 额度未知"
        : ` · 剩余 ${Math.round(percent)}%`
      : "");
  return (
    <span
      aria-label={title}
      title={title}
      className={`mark ${ring ? "ring" : ""}`}
      style={{
        background: ring
          ? `conic-gradient(${agent.color} ${percent ?? 0}%, #37414f 0)`
          : "#28313c",
        color: agent.color,
      }}
    >
      <span>{agent.badge}</span>
    </span>
  );
}
function ApprovalCard({
  request,
  decide,
  compact = false,
}: {
  request: Approval;
  decide: (
    decision: Extract<Command, { method: "decide" }>["decision"],
  ) => Promise<void>;
  compact?: boolean;
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(
    decision: Extract<Command, { method: "decide" }>["decision"],
  ) {
    setBusy(true);
    try {
      await decide(decision);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const canAnswer = !!request.questions?.every((q) => answers[q.id]?.trim());
  return (
    <div className="approval">
      <div className="approval-head">
        <Mark id={request.agent} />
        <div>
          <strong>{agentOf(request.agent).name}</strong>
          <small>{request.questions ? "等待回答" : "等待授权"}</small>
        </div>
      </div>
      <p className="approval-summary">{request.summary}</p>
      {!compact &&
        request.questions?.map((q) => (
          <label className="question" key={q.id}>
            {q.prompt}
            {q.options?.length ? (
              <div className="choices">
                {q.options.map((o) => (
                  <button
                    key={o}
                    className={answers[q.id] === o ? "chosen" : ""}
                    onClick={() => setAnswers({ ...answers, [q.id]: o })}
                  >
                    {o}
                  </button>
                ))}
              </div>
            ) : null}
            <input
              placeholder="输入答案"
              value={answers[q.id] ?? ""}
              onChange={(e) =>
                setAnswers({ ...answers, [q.id]: e.target.value })
              }
            />
          </label>
        ))}
      {error && <p className="error">{error}</p>}
      <div className="actions">
        <button disabled={busy} onClick={() => void submit("decline")}>
          拒绝
        </button>
        {request.questions ? (
          compact ? (
            <button
              className="primary"
              onClick={() =>
                void invoke("open_workbench", { session: request.session })
              }
            >
              在工作台回答
            </button>
          ) : (
            <button
              className="primary"
              disabled={busy || !canAnswer}
              onClick={() =>
                void submit({
                  answers: Object.fromEntries(
                    Object.entries(answers).map(([id, text]) => [
                      id,
                      [text.trim()],
                    ]),
                  ),
                })
              }
            >
              提交答案
            </button>
          )
        ) : (
          <button
            className="primary"
            disabled={busy}
            onClick={() => void submit("accept")}
          >
            允许一次
          </button>
        )}
      </div>
    </div>
  );
}
function Island() {
  const { state } = useLocal();
  const [hover, setHover] = useState(false);
  const [selected, setSelected] = useState(0);
  const pending = state.approvals[selected] ?? state.approvals[0];
  const expanded = !!pending || hover;
  useEffect(() => {
    void invoke("island_size", { expanded }).catch(() => {});
  }, [expanded]);
  return (
    <main
      className="island-shell"
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div className="island-row">
        <button
          className="island-home"
          title="打开工作台"
          onClick={() => void invoke("open_workbench")}
        >
          ◈
        </button>
        {(state.agents.length
          ? state.agents.filter((a) => a.enabled)
          : agents.map((a) => ({ id: a.id }))
        ).map((a) => (
          <Mark
            key={a.id}
            id={a.id}
            info={state.agents.find((x) => x.id === a.id)}
            ring
          />
        ))}
        {!!state.approvals.length && (
          <span className="pill amber">{state.approvals.length}</span>
        )}
      </div>
      {pending ? (
        <div className="island-body">
          <ApprovalCard
            compact
            key={pending.id}
            request={pending}
            decide={async (decision) => {
              await local({ method: "decide", approval: pending.id, decision });
            }}
          />
          {state.approvals.length > 1 && (
            <button
              className="subtle"
              onClick={() =>
                setSelected((selected + 1) % state.approvals.length)
              }
            >
              下一条授权
            </button>
          )}
        </div>
      ) : (
        hover && (
          <div className="island-idle">
            <p>
              {state.sessions.filter((s) => s.status === "running").length}{" "}
              个会话正在运行
            </p>
            <button onClick={() => void invoke("open_workbench")}>
              打开工作台
            </button>
          </div>
        )
      )}
    </main>
  );
}
type View = "chat" | "agents" | "cloud";
function WorkspaceApp() {
  const [view, setView] = useState<View>("chat");
  const [selected, setSelected] = useState<string>();
  const [group, setGroup] = useState<Group>();
  const [streamScope, setStreamScope] = useState<"room" | "member">("room");
  const [workspace, setWorkspace] = useState("");
  const [agent, setAgent] = useState<AgentId>("codex");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const [history, setHistory] = useState<{
    agent: "codex" | "claude";
    workspace: string;
    sessions: NativeSession[];
  }>();
  const [roomTitle, setRoomTitle] = useState("");
  const [members, setMembers] = useState<AgentId[]>(["codex", "claude"]);
  const [modelSheet, setModelSheet] = useState(false);
  const [island, setIsland] = useState(
    () => localStorage.getItem("island") !== "hidden",
  );
  const { state, error: connectionError } = useLocal(selected);
  const stateRef = useRef(state);
  stateRef.current = state;
  const active = state.sessions.find((s) => s.id === selected);
  const activeGroup = state.groups.find((g) => g.id === group?.id);
  const chosenWorkspace = state.workspaces.some((w) => w.id === workspace)
    ? workspace
    : (state.workspaces[0]?.id ?? "");
  const requests = state.approvals.filter((a) =>
    activeGroup && streamScope === "room"
      ? activeGroup.members.includes(a.session)
      : a.session === selected,
  );
  useEffect(() => {
    void invoke("island_visibility", { visible: island }).catch(() => {});
  }, [island]);
  const messages: GroupMessage[] =
    state.selected?.id === selected
      ? ((activeGroup && streamScope === "room"
          ? state.selected?.groupMessages
          : state.selected?.messages) ?? [])
      : [];
  const end = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const lastSelected = useRef<string | undefined>(undefined);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    if (
      lastSelected.current !== selected ||
      el.scrollHeight - el.scrollTop - el.clientHeight < 260
    )
      end.current?.scrollIntoView({ block: "end" });
    lastSelected.current = selected;
  }, [selected, messages.length, messages.at(-1)?.text]);
  const display = (id: string, g?: Group) => {
    setSelected(id);
    setGroup(g);
    setStreamScope("room");
    setView("chat");
    setDraft("");
    setError("");
  };
  async function task<T>(run: () => Promise<T>) {
    setError("");
    try {
      return await run();
    } catch (e) {
      setError(errorText(e));
      return undefined;
    }
  }
  async function addDirectory() {
    await task(async () => {
      const path = await open({
        directory: true,
        multiple: false,
        title: "添加工作目录",
      });
      if (typeof path === "string") {
        const result = await local<{ id: string }>({
          method: "workspace.add",
          path,
        });
        setWorkspace(result.id);
      }
    });
  }
  async function createSession() {
    if (!chosenWorkspace) return addDirectory();
    await task(async () => {
      const { id } = await local<{ id: string }>({
        method: "session.create",
        workspace: chosenWorkspace,
        agent,
      });
      display(id);
    });
  }
  async function openHistory() {
    if (!chosenWorkspace || (agent !== "codex" && agent !== "claude")) return;
    const historyAgent = agent;
    setBusy(true);
    await task(async () => {
      const sessions = await local<NativeSession[]>({
        method: "history.list",
        workspace: chosenWorkspace,
        agent: historyAgent,
      });
      setHistory({ agent: historyAgent, workspace: chosenWorkspace, sessions });
    });
    setBusy(false);
  }
  async function importSession(record: NativeSession) {
    if (!history) return;
    setBusy(true);
    await task(async () => {
      const { id } = await local<{ id: string }>({
        method: "history.import",
        workspace: history.workspace,
        agent: history.agent,
        nativeId: record.id,
      });
      setHistory(undefined);
      display(id);
    });
    setBusy(false);
  }
  async function createRoom(e: FormEvent) {
    e.preventDefault();
    await task(async () => {
      const result = await local<{ id: string; members: string[] }>({
        method: "group.create",
        workspace: chosenWorkspace,
        title: roomTitle,
        members,
      });
      display(result.members[0], {
        ...result,
        title: roomTitle,
        workspace: chosenWorkspace,
      });
      setNewGroup(false);
      setRoomTitle("");
    });
  }
  async function send(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !selected || busy) return;
    setBusy(true);
    await task(async () => {
      if (activeGroup) {
        const result = await local<{
          accepted: number;
          failed: { agent: AgentId; error: string }[];
        }>({ method: "group.send", group: activeGroup.id, text });
        if (result.accepted) setDraft("");
        if (result.failed.length)
          throw new Error(
            result.failed
              .map((x) => `${agentOf(x.agent).name}: ${x.error}`)
              .join("\n"),
          );
      } else {
        await local({ method: "send", session: selected, text });
        setDraft("");
      }
    });
    setBusy(false);
  }
  useEffect(() => {
    const unlisten = listen<string>("open-session", (event) => {
      if (event.payload) {
        const snapshot = stateRef.current;
        const target = snapshot.sessions.find((s) => s.id === event.payload);
        const ownerGroup = target?.group
          ? snapshot.groups.find((g) => g.id === target.group)
          : undefined;
        setSelected(event.payload);
        setGroup(ownerGroup);
        setStreamScope(ownerGroup ? "member" : "room");
        setView("chat");
      }
    });
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);
  const tabs: { id: View; title: string }[] = [
    { id: "chat", title: "工作台" },
    { id: "agents", title: "Agent 管理" },
    { id: "cloud", title: "设备连接" },
  ];
  return (
    <div className="frame">
      <aside className="sidebar">
        <header className="brand">
          <div className="brand-mark">◈</div>
          <div>
            <b>CodexHUD</b>
            <small>本机 Agent 工作台</small>
          </div>
        </header>
        <nav>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={view === tab.id ? "nav active" : "nav"}
              onClick={() => setView(tab.id)}
            >
              {tab.title}
            </button>
          ))}
        </nav>
        <div className="side-title">
          <span>工作目录</span>
          <button title="添加工作目录" onClick={() => void addDirectory()}>
            ＋
          </button>
        </div>
        <div className="directory-list">
          {state.workspaces.map((w) => (
            <button
              className={
                w.id === chosenWorkspace ? "side-item selected" : "side-item"
              }
              title={w.path}
              key={w.id}
              onClick={() => setWorkspace(w.id)}
            >
              ▱ <span>{w.name}</span>
            </button>
          ))}
        </div>
        <div className="side-title">
          <span>会话</span>
          <button title="新建会话" onClick={() => void createSession()}>
            ＋
          </button>
        </div>
        <div className="session-list">
          {state.groups
            .filter((g) => !chosenWorkspace || g.workspace === chosenWorkspace)
            .map((g) => (
              <button
                className={
                  activeGroup?.id === g.id ? "side-item selected" : "side-item"
                }
                key={g.id}
                onClick={() => display(g.members[0], g)}
              >
                ◉ <span>{g.title}</span>
              </button>
            ))}
          {state.sessions
            .filter(
              (s) =>
                !s.group &&
                (!chosenWorkspace || s.workspace === chosenWorkspace),
            )
            .map((s) => (
              <button
                key={s.id}
                title={s.title}
                className={
                  s.id === selected ? "side-item selected" : "side-item"
                }
                onClick={() => display(s.id)}
              >
                <Mark id={s.agent} />
                <span>{s.title}</span>
                <i className={`status ${s.status}`} />
              </button>
            ))}
        </div>
        <div className="sidebar-foot">
          <span>
            <i className={`status ${connectionError ? "failed" : "idle"}`} />{" "}
            本机运行时
          </span>
          <button
            aria-pressed={island}
            onClick={() => {
              localStorage.setItem("island", island ? "hidden" : "on");
              setIsland(!island);
            }}
          >
            灵动岛 {island ? "开" : "关"}
          </button>
        </div>
      </aside>
      <section className="main">
        <header className="topbar">
          <div>
            <span className="eyebrow">
              {view === "chat" ? (activeGroup ? "群聊" : "会话") : "设置"}
            </span>
            <h1>
              {view === "chat"
                ? (activeGroup?.title ?? active?.title ?? "工作台")
                : tabs.find((t) => t.id === view)?.title}
            </h1>
          </div>
          {view === "chat" && (
            <div className="actions">
              <select
                aria-label="新会话 Agent"
                value={agent}
                onChange={(e) => setAgent(e.target.value as AgentId)}
              >
                {agents.map((a) => (
                  <option
                    key={a.id}
                    value={a.id}
                    disabled={
                      state.agents.find((x) => x.id === a.id)?.enabled === false
                    }
                  >
                    {a.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => void openHistory()}
                disabled={
                  !chosenWorkspace ||
                  busy ||
                  (agent !== "codex" && agent !== "claude")
                }
              >
                导入历史
              </button>
              <button
                onClick={() => setNewGroup(!newGroup)}
                disabled={!chosenWorkspace}
              >
                新建群聊
              </button>
              <button className="primary" onClick={() => void createSession()}>
                新建会话
              </button>
            </div>
          )}
        </header>
        {(error || connectionError) && (
          <div className="error banner" role="alert">
            {error || connectionError}
          </div>
        )}
        {view === "agents" && <AgentPanel state={state} task={task} />}
        {view === "cloud" && <CloudPanel state={state} task={task} />}
        {view === "chat" && (
          <>
            {history && (
              <div className="room-form native-history">
                <div className="actions">
                  <strong>{agentOf(history.agent).name} 本地会话</strong>
                  <button onClick={() => setHistory(undefined)}>关闭</button>
                </div>
                {!history.sessions.length && (
                  <p className="muted">此目录下没有可导入的会话。</p>
                )}
                {history.sessions.map((record) => (
                  <button
                    className="side-item"
                    disabled={busy}
                    key={record.id}
                    onClick={() => void importSession(record)}
                  >
                    <span>{record.title}</span>
                    <small>
                      {new Date(record.updatedAt).toLocaleDateString()}
                    </small>
                  </button>
                ))}
              </div>
            )}
            {newGroup && (
              <form className="room-form" onSubmit={createRoom}>
                <label>
                  群聊名称
                  <input
                    value={roomTitle}
                    onChange={(e) => setRoomTitle(e.target.value)}
                    required
                    maxLength={100}
                  />
                </label>
                <div className="choices">
                  {agents.map((a) => (
                    <label className="checkbox" key={a.id}>
                      <input
                        type="checkbox"
                        checked={members.includes(a.id)}
                        onChange={(e) =>
                          setMembers(
                            e.target.checked
                              ? [...members, a.id]
                              : members.filter((x) => x !== a.id),
                          )
                        }
                      />
                      {a.name}
                    </label>
                  ))}
                </div>
                <button className="primary" disabled={members.length < 2}>
                  创建
                </button>
              </form>
            )}
            {activeGroup && (
              <div className="room-tabs">
                <button
                  className={streamScope === "room" ? "chosen" : ""}
                  onClick={() => setStreamScope("room")}
                >
                  群聊记录
                </button>
                {activeGroup.members.map((id) => {
                  const s = state.sessions.find((s) => s.id === id);
                  return s ? (
                    <button
                      key={id}
                      className={
                        id === selected && streamScope === "member"
                          ? "chosen"
                          : ""
                      }
                      onClick={() => {
                        display(id, activeGroup);
                        setStreamScope("member");
                      }}
                    >
                      <Mark id={s.agent} />
                      {agentOf(s.agent).name}
                      <i className={`status ${s.status}`} />
                    </button>
                  ) : null;
                })}
              </div>
            )}
            <div ref={scroll} className="timeline">
              {!active && (
                <div className="empty">
                  <div className="empty-mark">◈</div>
                  <h2>
                    {chosenWorkspace
                      ? "选择 Agent，开始工作"
                      : "先添加一个工作目录"}
                  </h2>
                  <p>
                    {chosenWorkspace
                      ? "选择左侧会话继续，或新建一个会话。"
                      : "Agent 会在你选定的目录中运行。"}
                  </p>
                  <button
                    className="primary"
                    onClick={() =>
                      void (chosenWorkspace ? createSession() : addDirectory())
                    }
                  >
                    {chosenWorkspace ? "新建会话" : "添加目录"}
                  </button>
                </div>
              )}
              {active && !messages.length && (
                <div className="empty">
                  <Mark id={active.agent} />
                  <h2>{agentOf(active.agent).name}</h2>
                  <p>发送第一条消息开始会话。</p>
                </div>
              )}
              {messages.map((m) => (
                <MessageCard
                  key={m.id}
                  message={m}
                  agent={m.agent ?? active?.agent}
                />
              ))}
              {requests.map((request) => (
                <ApprovalCard
                  key={request.id}
                  request={request}
                  decide={async (decision) => {
                    await local({
                      method: "decide",
                      approval: request.id,
                      decision,
                    });
                  }}
                />
              ))}
              <div ref={end} />
            </div>
            {active && (
              <form className="compose" onSubmit={send}>
                <textarea
                  rows={2}
                  aria-label="消息"
                  placeholder={
                    activeGroup
                      ? "发给所有成员，或用 @codex、@claude 指定成员"
                      : "输入消息…"
                  }
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter")
                      e.currentTarget.form?.requestSubmit();
                  }}
                />
                <div className="compose-actions">
                  <div className="compose-meta">
                    <button
                      type="button"
                      className="model-trigger"
                      disabled={
                        active.status === "running" ||
                        active.status === "waiting"
                      }
                      title="切换大语言模型与上下文交接"
                      onClick={() => setModelSheet(true)}
                    >
                      <Mark id={active.agent} />
                      <span>
                        {modelLabel(state, active.agent, active.model)}
                      </span>
                      {active.effort && (
                        <em className="effort-tag">
                          {effortLabel(active.effort)}
                        </em>
                      )}
                      <span className="caret">▾</span>
                    </button>
                    {active.pendingHandoff && (
                      <span className="handoff-pill">已备上下文交接</span>
                    )}
                    <small>
                      {activeGroup
                        ? "群聊成员各自运行"
                        : statusLabel(active.status)}
                    </small>
                  </div>
                  <div className="actions">
                    {(active.status === "running" ||
                      active.status === "waiting") && (
                      <button
                        type="button"
                        onClick={() =>
                          void task(() =>
                            local({ method: "stop", session: active.id }),
                          )
                        }
                      >
                        停止
                      </button>
                    )}
                    <button
                      className="primary"
                      disabled={
                        !draft.trim() ||
                        busy ||
                        (!activeGroup &&
                          (active.status === "running" ||
                            active.status === "waiting"))
                      }
                    >
                      发送
                    </button>
                  </div>
                </div>
              </form>
            )}
            {active && modelSheet && (
              <ModelSheet
                state={state}
                session={active}
                onClose={() => setModelSheet(false)}
                onApply={async (targetAgent, targetModel, effort, handoff) => {
                  await task(() =>
                    local({
                      method: "session.switchModel",
                      session: active.id,
                      agent: targetAgent,
                      model: targetModel,
                      effort,
                      handoff,
                    }),
                  );
                  setModelSheet(false);
                }}
                onToggleStar={async (targetAgent, targetModel, starred) => {
                  await task(() =>
                    local({
                      method: "models.star",
                      agent: targetAgent,
                      model: targetModel,
                      starred,
                    }),
                  );
                }}
              />
            )}
          </>
        )}
      </section>
    </div>
  );
}
function effortLabel(effort: ReasoningEffort) {
  return { low: "低", medium: "中", high: "高" }[effort];
}
function modelsFor(state: State, id: AgentId): ModelOption[] {
  const found = state.agents.find((a) => a.id === id)?.models;
  return found?.length ? found : defaultAgentModels[id];
}
function modelLabel(state: State, id: AgentId, modelId?: string) {
  const list = modelsFor(state, id);
  const picked = modelId
    ? list.find((m) => m.id === modelId)
    : list.find((m) => m.isDefault) ?? list[0];
  return picked?.label ?? modelId ?? agentOf(id).name;
}
function ModelSheet({
  state,
  session,
  onClose,
  onApply,
  onToggleStar,
}: {
  state: State;
  session: Session;
  onClose: () => void;
  onApply: (
    agent: AgentId,
    model: string,
    effort: ReasoningEffort | undefined,
    handoff: boolean,
  ) => Promise<void>;
  onToggleStar: (
    agent: AgentId,
    model: string,
    starred: boolean,
  ) => Promise<void>;
}) {
  const initialModel =
    session.model ??
    modelsFor(state, session.agent).find((m) => m.isDefault)?.id ??
    modelsFor(state, session.agent)[0]?.id ??
    "default";
  const [query, setQuery] = useState("");
  const [onlyStarred, setOnlyStarred] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [pickedAgent, setPickedAgent] = useState<AgentId>(session.agent);
  const [pickedModel, setPickedModel] = useState(initialModel);
  const [pickedEffort, setPickedEffort] = useState<ReasoningEffort | undefined>(
    session.effort,
  );
  const [handoff, setHandoff] = useState(true);
  const [saving, setSaving] = useState(false);
  const starredSet = new Set(state.starredModels ?? []);
  const q = query.trim().toLowerCase();
  const activeOption = modelsFor(state, pickedAgent).find(
    (m) => m.id === pickedModel,
  );
  const visibleAgents = agents.filter((a) => {
    const info = state.agents.find((x) => x.id === a.id);
    return info ? info.enabled : true;
  });
  async function confirm() {
    setSaving(true);
    try {
      await onApply(
        pickedAgent,
        pickedModel,
        activeOption?.efforts?.length ? pickedEffort : undefined,
        handoff,
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="model-sheet"
        role="dialog"
        aria-label="会话设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-grabber" />
        <header className="sheet-header">
          <button
            type="button"
            className="sheet-icon"
            aria-label="关闭"
            onClick={onClose}
          >
            ✕
          </button>
          <h2>会话设置</h2>
          <div className="sheet-header-right">
            <button
              type="button"
              className="sheet-icon"
              aria-label="应用模型"
              disabled={saving}
              onClick={() => void confirm()}
            >
              ✓
            </button>
            <button
              type="button"
              className={`sheet-icon ${onlyStarred ? "active" : ""}`}
              title={onlyStarred ? "显示全部模型" : "仅看已收藏模型"}
              aria-label="筛选收藏模型"
              onClick={() => setOnlyStarred((v) => !v)}
            >
              ≡
            </button>
          </div>
        </header>
        <div className="sheet-search">
          <span>⌕</span>
          <input
            placeholder="查找模型"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="sheet-clear"
              onClick={() => setQuery("")}
            >
              ✕
            </button>
          )}
        </div>
        <div className="sheet-scroll">
          {visibleAgents.map((a) => {
            const list = modelsFor(state, a.id).filter((m) => {
              const starKey = `${a.id}:${m.id}`;
              if (onlyStarred && !starredSet.has(starKey)) return false;
              if (!q) return true;
              return (
                m.label.toLowerCase().includes(q) ||
                m.id.toLowerCase().includes(q) ||
                a.name.toLowerCase().includes(q)
              );
            });
            if (!list.length) return null;
            const isCollapsed = Boolean(collapsed[a.id]) && !q;
            return (
              <section className="sheet-group" key={a.id}>
                <button
                  type="button"
                  className="sheet-group-head"
                  onClick={() =>
                    setCollapsed((prev) => ({ ...prev, [a.id]: !prev[a.id] }))
                  }
                >
                  <div className="sheet-group-title">
                    <Mark id={a.id} />
                    <span>{a.name}</span>
                  </div>
                  <span className="sheet-chevron">
                    {isCollapsed ? "⌄" : "⌃"}
                  </span>
                </button>
                {!isCollapsed && (
                  <div className="sheet-card">
                    {list.map((m) => {
                      const starKey = `${a.id}:${m.id}`;
                      const isSelected =
                        pickedAgent === a.id && pickedModel === m.id;
                      const isStarred = starredSet.has(starKey);
                      return (
                        <div className="sheet-row" key={m.id}>
                          <button
                            type="button"
                            className="sheet-row-main"
                            onClick={() => {
                              setPickedAgent(a.id);
                              setPickedModel(m.id);
                              if (!m.efforts?.length) setPickedEffort(undefined);
                              else if (
                                !pickedEffort ||
                                !m.efforts.includes(pickedEffort)
                              )
                                setPickedEffort("medium");
                            }}
                          >
                            <span className="sheet-model-name">{m.label}</span>
                            {m.isDefault && (
                              <span className="sheet-default-tag">默认</span>
                            )}
                            {isSelected && (
                              <span className="sheet-check">✓</span>
                            )}
                          </button>
                          <button
                            type="button"
                            className={`sheet-star ${isStarred ? "starred" : ""}`}
                            aria-label={isStarred ? "取消收藏" : "收藏模型"}
                            onClick={() =>
                              void onToggleStar(a.id, m.id, !isStarred)
                            }
                          >
                            {isStarred ? "★" : "☆"}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
          <section className="sheet-options">
            <h3>选项</h3>
            <div className="sheet-card sheet-options-card">
              <label className="sheet-toggle">
                <div>
                  <strong>自动交接上下文</strong>
                  <small>
                    {pickedAgent !== session.agent
                      ? `跨 Agent 切换（${agentOf(session.agent).name} → ${agentOf(pickedAgent).name}）将继承最近历史对话`
                      : "切换模型时按需整理上下文供新模型无缝续聊"}
                  </small>
                </div>
                <input
                  type="checkbox"
                  checked={handoff}
                  onChange={(e) => setHandoff(e.target.checked)}
                />
              </label>
              {activeOption?.efforts?.length ? (
                <div className="sheet-effort-row">
                  <span>推理强度</span>
                  <div className="sheet-effort-pills">
                    {activeOption.efforts.map((level) => (
                      <button
                        key={level}
                        type="button"
                        className={pickedEffort === level ? "chosen" : ""}
                        onClick={() => setPickedEffort(level)}
                      >
                        {effortLabel(level)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
function statusLabel(status: Session["status"]) {
  return {
    idle: "空闲",
    running: "运行中",
    waiting: "等待授权",
    failed: "出错",
  }[status];
}
function MessageCard({
  message,
  agent,
}: {
  message: Message;
  agent?: AgentId;
}) {
  if (message.role === "system") {
    return (
      <div className="message system">
        <span>⇄</span>
        <p>{message.text}</p>
        <time>
          {new Date(message.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
    );
  }
  return (
    <article className={`message ${message.role}`}>
      <header>
        {message.role === "assistant" && agent && <Mark id={agent} />}
        <strong>
          {message.role === "user"
            ? "你"
            : message.role === "assistant"
              ? agent
                ? agentOf(agent).name
                : "Agent"
              : message.role === "tool"
                ? "工具"
                : "运行错误"}
        </strong>
        <time>
          {new Date(message.createdAt).toLocaleTimeString([], {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </header>
      <p>{message.text}</p>
    </article>
  );
}

type Task = <T>(run: () => Promise<T>) => Promise<T | undefined>;
function AgentPanel({ state, task }: { state: State; task: Task }) {
  const [pending, setPending] = useState<string>();
  async function run(label: string, command: Command) {
    setPending(label);
    await task(() => local(command));
    setPending(undefined);
  }
  return (
    <div className="settings-scroll">
      <div className="settings-head">
        <div>
          <h2>已接入的 Agent</h2>
          <p>连接到本机已安装的 CLI。</p>
        </div>
        <button
          disabled={!!pending}
          onClick={() => void run("refresh", { method: "agent.refresh" })}
        >
          {pending === "refresh" ? "正在检查…" : "重新检测"}
        </button>
      </div>
      <div className="settings-list">
        {state.agents.map((info) => {
          const a = agentOf(info.id);
          return (
            <div className="setting-row" key={info.id}>
              <Mark id={info.id} info={info} ring />
              <div className="setting-name">
                <b>{a.name}</b>
                <small>
                  {info.installed ? (info.version ?? "已安装") : "未检测到 CLI"}{" "}
                  ·{" "}
                  {info.auth === "signed-in"
                    ? "已登录"
                    : info.auth === "sign-in-required"
                      ? "需登录"
                      : "认证状态未知"}
                  {info.quota &&
                    ` · 剩余 ${Math.round(100 - info.quota.usedPercent)}%`}
                </small>
                {info.observedTokens && (
                  <small>
                    工作台记录 · 输入{" "}
                    {info.observedTokens.input.toLocaleString()} · 输出{" "}
                    {info.observedTokens.output.toLocaleString()}
                  </small>
                )}
              </div>
              <div className="actions">
                {info.login && (
                  <button
                    disabled={!!pending}
                    onClick={() =>
                      void run(info.id, {
                        method: "agent.action",
                        agent: info.id,
                        action: "login",
                      })
                    }
                  >
                    登录
                  </button>
                )}
                {info.update && (
                  <button
                    disabled={!!pending}
                    onClick={() =>
                      void run(info.id, {
                        method: "agent.action",
                        agent: info.id,
                        action: "update",
                      })
                    }
                  >
                    更新
                  </button>
                )}
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={info.enabled}
                    onChange={(e) =>
                      void task(() =>
                        local({
                          method: "agent.enable",
                          agent: info.id,
                          enabled: e.target.checked,
                        }),
                      )
                    }
                  />
                  启用
                </label>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
function CloudPanel({ state, task }: { state: State; task: Task }) {
  const [url, setURL] = useState(
    state.cloud?.url ||
      (import.meta as { env?: Record<string, string | undefined> }).env
        ?.VITE_CODEXHUD_URL ||
      "",
  );
  const [channel, setChannel] = useState<OtpChannel>("email");
  const [target, setTarget] = useState("");
  const [code, setCode] = useState("");
  const [invite, setInvite] = useState("");
  const [status, setStatus] = useState("");
  const [pending, setPending] = useState(false);
  const cloud = state.cloud;
  useEffect(() => {
    if (!invite) return;
    const timer = setTimeout(() => setInvite(""), 5 * 60_000);
    return () => clearTimeout(timer);
  }, [invite]);
  async function operation(work: () => Promise<unknown>) {
    setPending(true);
    setStatus("");
    await task(work);
    setPending(false);
  }
  function oauth(provider: "google" | "apple") {
    return operation(async () => {
      const result = await local<{ url: string }>({
        method: "cloud.oauth",
        provider,
      });
      await openUrl(result.url);
      setStatus("请在浏览器完成登录，工作台将同步账号状态。");
    });
  }
  return (
    <div className="settings-scroll">
      <div className="cloud-grid">
        <Section
          title="中继服务器"
          description="手机和 PC 使用同一个服务器与登录方式。"
        >
          <label>
            服务地址
            <input
              type="url"
              placeholder="https://hud.example.com"
              value={url}
              onChange={(e) => setURL(e.target.value)}
            />
          </label>
          <button
            disabled={!url.trim() || pending}
            onClick={() =>
              void operation(() =>
                local({ method: "cloud.configure", url: url.trim() }),
              )
            }
          >
            保存地址
          </button>
          <p className="muted">
            {cloud?.url ?? "尚未配置"} ·{" "}
            {cloud?.connected ? "中继已连接" : "中继未连接"}
          </p>
        </Section>
        <Section title={cloud?.signedIn ? "账号已登录" : "登录账号"}>
          {cloud?.signedIn ? (
            <button
              disabled={pending}
              onClick={() =>
                void operation(async () => {
                  await local({ method: "cloud.logout" });
                  setInvite("");
                })
              }
            >
              退出并解除此 PC 绑定
            </button>
          ) : (
            <>
              <label>
                登录方式
                <select
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as OtpChannel)}
                >
                  <option value="email">邮箱</option>
                  <option value="sms">短信</option>
                </select>
              </label>
              <label>
                {channel === "email" ? "邮箱地址" : "国际手机号"}
                <input
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder={channel === "email" ? "you@example.com" : "+86…"}
                />
              </label>
              <div className="actions">
                <input
                  value={code}
                  placeholder="6 位验证码"
                  maxLength={6}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  disabled={!cloud || !target || pending}
                  onClick={() =>
                    void operation(async () => {
                      await local({ method: "cloud.otp", channel, target });
                      setStatus("验证码已发送。");
                    })
                  }
                >
                  发送验证码
                </button>
              </div>
              <div className="actions">
                <button
                  className="primary"
                  disabled={!cloud || !target || code.length !== 6 || pending}
                  onClick={() =>
                    void operation(() =>
                      local({ method: "cloud.otp", channel, target, code }),
                    )
                  }
                >
                  登录
                </button>
                <button
                  disabled={!cloud || pending}
                  onClick={() => void oauth("google")}
                >
                  Google
                </button>
                <button
                  disabled={!cloud || pending}
                  onClick={() => void oauth("apple")}
                >
                  Apple
                </button>
              </div>
            </>
          )}
        </Section>
        <Section
          title="绑定手机"
          description="在手机 CodexHUD 的设备页扫码或粘贴一次性邀请。"
        >
          <button
            className="primary"
            disabled={!cloud?.signedIn || pending}
            onClick={() =>
              void operation(async () => {
                const result = await local<{ invite: string }>({
                  method: "cloud.pair",
                });
                setInvite(result.invite);
              })
            }
          >
            生成邀请
          </button>
          {invite && (
            <>
              <div className="pair-qr">
                <QRCodeSVG
                  title="CodexHUD 配对二维码"
                  value={invite}
                  size={170}
                  marginSize={3}
                />
              </div>
              <textarea
                aria-label="配对邀请"
                rows={4}
                readOnly
                value={invite}
                onFocus={(e) => e.currentTarget.select()}
              />
              <small>邀请含有会话加密密钥，请只交给要绑定的设备。</small>
            </>
          )}
        </Section>
        {(status || cloud?.issue) && (
          <p className="muted" role="status">
            {cloud?.issue ?? status}
          </p>
        )}
      </div>
    </div>
  );
}
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-card">
      <h2>{title}</h2>
      {description && <p>{description}</p>}
      {children}
    </section>
  );
}

createRoot(document.getElementById("root")!).render(
  new URLSearchParams(location.search).has("island") ? (
    <Island />
  ) : (
    <WorkspaceApp />
  ),
);
