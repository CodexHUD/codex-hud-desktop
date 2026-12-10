import { useState } from "react";
import {
  agentOf,
  isCustomAgent,
  type AgentInfo,
  type CustomAgent,
} from "@codexhud/contracts";
import { PlusIcon, RefreshIcon } from "../icons";

export function AgentModels({
  info,
  busy,
  refresh,
}: {
  info: AgentInfo;
  busy: boolean;
  refresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(50);
  const models = info.models ?? [];
  const source =
    info.modelSource &&
    {
      native: "本机读取",
      configured: "本机配置",
      cached: "上次读取",
      builtin: "内置备用",
    }[info.modelSource];
  const query = search.trim().toLowerCase();
  const matches = open
    ? models.filter(
        (m) => !query || (m.id + " " + m.label).toLowerCase().includes(query),
      )
    : [];
  return (
    <div className="agent-models">
      <button
        type="button"
        className="agent-models-toggle"
        aria-expanded={open}
        aria-label={agentOf(info.id).name + " 模型列表"}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true">{open ? "▾" : "▸"}</span> 模型列表{" "}
        <span>{models.length}</span>
        <small>{info.detecting ? "正在读取…" : source}</small>
      </button>
      {open && (
        <div className="agent-models-body">
          <div className="agent-models-tools">
            {models.length > 8 && (
              <input
                type="search"
                aria-label="搜索模型"
                placeholder="搜索模型名称或 ID"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setLimit(50);
                }}
              />
            )}
            <button
              type="button"
              disabled={busy || info.detecting}
              onClick={refresh}
            >
              <RefreshIcon size={12} /> 刷新模型
            </button>
          </div>
          {info.modelSource === "cached" && (
            <p role="status">本次读取失败，显示上次成功读取的列表。</p>
          )}
          {info.modelSource === "builtin" && (
            <p>
              {info.installed
                ? isCustomAgent(info.id)
                  ? "此 ACP 服务尚未返回模型，可使用 Agent 默认模型。"
                  : "未读取到本机列表，当前显示备用选项。"
                : "安装 CLI 后可读取本机模型。"}
            </p>
          )}
          {matches.length ? (
            <ul>
              {matches.slice(0, limit).map((m) => (
                <li key={m.id}>
                  <div>
                    <span>{m.label}</span>
                    {m.label !== m.id && <code>{m.id}</code>}
                  </div>
                  {m.isDefault && <small>默认</small>}
                </li>
              ))}
              {matches.length > limit && (
                <li>
                  <button type="button" onClick={() => setLimit(limit + 50)}>
                    显示更多（剩余 {matches.length - limit}）
                  </button>
                </li>
              )}
            </ul>
          ) : (
            <p>{models.length ? "没有匹配的模型" : "当前没有可用模型"}</p>
          )}
        </div>
      )}
    </div>
  );
}

export function AddAgent({
  add,
  busy,
}: {
  add: (values: CustomAgent) => Promise<boolean>;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [executable, setExecutable] = useState("");
  const [args, setArgs] = useState("acp");
  return (
    <div className="agent-add">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <PlusIcon size={13} /> 添加 Agent
      </button>
      {open && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (
              await add({
                name: name.trim(),
                executable: executable.trim(),
                args: args
                  .split(/\r?\n/)
                  .map((v) => v.trim())
                  .filter(Boolean),
              })
            ) {
              setName("");
              setExecutable("");
              setArgs("acp");
              setOpen(false);
            }
          }}
        >
          <p>
            接入支持 ACP 标准输入输出协议的本机
            CLI。添加时会建立空会话读取模型。
          </p>
          <label>
            Agent 名称
            <input
              required
              maxLength={48}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如 My Agent"
            />
          </label>
          <label>
            可执行文件
            <input
              required
              value={executable}
              onChange={(e) => setExecutable(e.target.value)}
              placeholder="命令名或绝对路径"
            />
          </label>
          <label>
            启动参数（每行一个）
            <textarea
              rows={2}
              value={args}
              onChange={(e) => setArgs(e.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={busy || !name.trim() || !executable.trim()}
          >
            {busy ? "正在检测…" : "添加并检测"}
          </button>
        </form>
      )}
    </div>
  );
}
