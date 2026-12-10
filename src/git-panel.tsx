import { useEffect, useState } from "react";
import type { Command, WorkspaceChanges } from "@codexhud/contracts";

const sections = [
  { id: "status", label: "文件" },
  { id: "unstaged", label: "未暂存" },
  { id: "staged", label: "已暂存" },
] as const;

export function GitPanel({
  workspace,
  workspaceName,
  load,
  close,
}: {
  workspace: string;
  workspaceName: string;
  load: <T>(command: Command) => Promise<T>;
  close: () => void;
}) {
  const [section, setSection] =
    useState<(typeof sections)[number]["id"]>("status");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkspaceChanges>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setPending(true);
    setError("");
    void load<WorkspaceChanges>({ method: "workspace.changes", workspace })
      .then((result) => {
        if (active) setData(result);
      })
      .catch((failure: unknown) => {
        if (active)
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, load, refresh]);

  const content = data?.[section].trimEnd();
  return (
    <aside className="git-panel" aria-label="Git 变更">
      <header>
        <div className="git-heading">
          <strong>Git 变更</strong>
          <small title={workspaceName}>{workspaceName}</small>
        </div>
        <div className="actions">
          <button disabled={pending} onClick={() => setRefresh(refresh + 1)}>
            刷新
          </button>
          <button onClick={close}>关闭</button>
        </div>
      </header>
      <nav className="git-tabs" aria-label="变更类型">
        {sections.map((tab) => (
          <button
            key={tab.id}
            aria-pressed={section === tab.id}
            className={section === tab.id ? "chosen" : ""}
            onClick={() => setSection(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      {pending ? (
        <p className="muted" role="status">
          正在读取 Git 变更…
        </p>
      ) : error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : content ? (
        <pre aria-label={sections.find((tab) => tab.id === section)?.label}>
          {content.split("\n").map((line, index) => (
            <span
              key={index}
              className={
                section === "status"
                  ? undefined
                  : line.startsWith("+")
                    ? "git-add"
                    : line.startsWith("-")
                      ? "git-remove"
                      : undefined
              }
            >
              {line}
              {"\n"}
            </span>
          ))}
        </pre>
      ) : (
        <p className="muted">
          没有
          {section === "status"
            ? "文件"
            : section === "staged"
              ? "已暂存"
              : "未暂存"}
          变更
        </p>
      )}
    </aside>
  );
}
