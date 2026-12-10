import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  sshWorkspaceTarget,
  type SshWorkspaceTarget,
} from "@codexhud/contracts";
import { TerminalIcon } from "../icons";

export function SshWorkspaceDialog({
  initial,
  listHosts,
  connect,
  onClose,
}: {
  initial?: SshWorkspaceTarget;
  listHosts: () => Promise<string[]>;
  connect: (target: SshWorkspaceTarget) => Promise<void>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const hostInput = useRef<HTMLInputElement>(null);
  const [hosts, setHosts] = useState<string[]>([]);
  const [target, setTarget] = useState(initial?.target ?? "");
  const [port, setPort] = useState(initial?.port?.toString() ?? "");
  const [directory, setDirectory] = useState(initial?.directory ?? "");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    hostInput.current?.focus();
    return () => element.close();
  }, []);

  useEffect(() => {
    let live = true;
    void listHosts()
      .then((items) => {
        if (live) setHosts(items);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [listHosts]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (connecting) return;
    const parsed = sshWorkspaceTarget.safeParse({
      target,
      port: port ? Number(port) : undefined,
      directory,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.path[0] === "port"
          ? "端口应为 1–65535，留空则使用 SSH 配置。"
          : parsed.error.issues[0].message,
      );
      return;
    }
    setConnecting(true);
    setError("");
    try {
      await connect(parsed.data);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setConnecting(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="sidebar-rename-dialog ssh-workspace-dialog"
      aria-labelledby="ssh-workspace-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!connecting) onClose();
      }}
    >
      <form onSubmit={submit}>
        <h2 id="ssh-workspace-title">
          <TerminalIcon size={16} /> 连接 SSH 项目
        </h2>
        <p className="ssh-workspace-hint">
          使用系统 SSH 配置和密钥。远程主机需安装并登录 Codex。
        </p>
        <div className="ssh-workspace-address">
          <label>
            主机或 SSH 别名
            <input
              ref={hostInput}
              value={target}
              required
              maxLength={255}
              disabled={connecting}
              onChange={(event) => setTarget(event.target.value)}
              placeholder="user@host"
              list="ssh-workspace-hosts"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label>
            端口
            <input
              value={port}
              disabled={connecting}
              onChange={(event) => setPort(event.target.value)}
              placeholder="SSH 默认"
              inputMode="numeric"
              maxLength={5}
            />
          </label>
          <datalist id="ssh-workspace-hosts">
            {hosts.map((host) => (
              <option key={host} value={host} />
            ))}
          </datalist>
        </div>
        <label>
          远程项目目录
          <input
            value={directory}
            required
            maxLength={4096}
            disabled={connecting}
            onChange={(event) => setDirectory(event.target.value)}
            placeholder="/home/user/project"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        {error && (
          <p role="alert" className="ssh-workspace-error">
            {error}
          </p>
        )}
        <div className="sidebar-rename-actions">
          <button type="button" onClick={onClose} disabled={connecting}>
            取消
          </button>
          <button
            type="submit"
            className="primary"
            disabled={connecting || !target.trim() || !directory.trim()}
          >
            {connecting ? "正在连接…" : "连接"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
