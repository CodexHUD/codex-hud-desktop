import { t, useLocale } from "../i18n";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  sshConnectInput,
  type SshConnectInput,
  type SshHostEntry,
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
  listHosts: () => Promise<SshHostEntry[]>;
  connect: (target: SshConnectInput) => Promise<void>;
  onClose: () => void;
}) {
  useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const hostInput = useRef<HTMLInputElement>(null);
  const [hosts, setHosts] = useState<SshHostEntry[]>([]);
  const [target, setTarget] = useState(initial?.target ?? "");
  const [port, setPort] = useState(initial?.port?.toString() ?? "22");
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
        if (!live) return;
        setHosts(items);
        if (!initial?.target && items.length > 0) {
          setTarget((prev) => (prev.trim() ? prev : items[0].alias));
          setPort((prev) =>
            prev.trim() && prev !== "22" ? prev : String(items[0].port || 22),
          );
        } else if (initial?.target && !initial.port) {
          const matched = items.find((item) => item.alias === initial.target);
          if (matched) setPort(String(matched.port || 22));
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [listHosts, initial?.target, initial?.port]);

  function selectHost(entry: SshHostEntry) {
    setTarget(entry.alias);
    setPort(String(entry.port || 22));
    setError("");
  }

  function handleTargetChange(value: string) {
    setTarget(value);
    const matched = hosts.find((item) => item.alias === value.trim());
    if (matched) {
      setPort(String(matched.port || 22));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (connecting) return;
    const trimmedPort = port.trim();
    const numericPort = trimmedPort ? Number(trimmedPort) : 22;
    const parsed = sshConnectInput.safeParse({
      target,
      port: numericPort,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.path[0] === "port"
          ? t("端口应为 1–65535，默认 22。")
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
          <TerminalIcon size={16} /> {t("连接 SSH 项目")}
        </h2>
        <p className="ssh-workspace-hint">
          {t("自动读取本机 ~/.ssh/config（未指定端口默认 22），连接后自动获取远程用户目录。")}
        </p>

        {hosts.length > 0 && (
          <div className="ssh-host-presets" role="group" aria-label={t("本机 SSH 配置")}>
            {hosts.map((entry) => (
              <button
                key={entry.alias}
                type="button"
                className={`ssh-host-preset ${target.trim() === entry.alias ? "is-selected" : ""}`}
                disabled={connecting}
                title={
                  [
                    entry.user && entry.hostName
                      ? `${entry.user}@${entry.hostName}`
                      : entry.hostName,
                    t("端口 {p0}", { p0: entry.port }),
                  ]
                    .filter(Boolean)
                    .join(" · ")
                }
                onClick={() => selectHost(entry)}
              >
                <span>{entry.alias}</span>
                <small>:{entry.port}</small>
              </button>
            ))}
          </div>
        )}

        <div className="ssh-workspace-address">
          <label>
            {t("主机或 SSH 别名")}
            <input
              ref={hostInput}
              value={target}
              required
              maxLength={255}
              disabled={connecting}
              onChange={(event) => handleTargetChange(event.target.value)}
              placeholder={t("从配置选择或输入 user@host")}
              list="ssh-workspace-hosts"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label>
            {t("端口")}
            <input
              value={port}
              disabled={connecting}
              onChange={(event) => setPort(event.target.value)}
              placeholder="22"
              inputMode="numeric"
              maxLength={5}
            />
          </label>
          <datalist id="ssh-workspace-hosts">
            {hosts.map((host) => (
              <option key={host.alias} value={host.alias} />
            ))}
          </datalist>
        </div>

        {error && (
          <p role="alert" className="ssh-workspace-error">
            {error}
          </p>
        )}
        <div className="sidebar-rename-actions">
          <button type="button" onClick={onClose} disabled={connecting}>
            {t("取消")}
          </button>
          <button
            type="submit"
            className="primary"
            disabled={connecting || !target.trim()}
          >
            {connecting ? t("正在连接…") : t("连接")}
          </button>
        </div>
      </form>
    </dialog>
  );
}
