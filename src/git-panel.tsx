import { useEffect, useMemo, useState } from "react";
import type { Command, WorkspaceChanges } from "@codexhud/contracts";
import { CloseIcon, GitBranchIcon, RefreshIcon } from "./icons";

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

  const content = data?.[section].trimEnd() ?? "";
  const lines = useMemo(() => (content ? content.split("\n") : []), [content]);

  const diffStats = useMemo(() => {
    if (section === "status" || !lines.length) return null;
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith("+") && !line.startsWith("+++")) added++;
      else if (line.startsWith("-") && !line.startsWith("---")) removed++;
    }
    return added || removed ? { added, removed } : null;
  }, [section, lines]);

  return (
    <aside className="git-panel" aria-label="Git 变更">
      <header>
        <div className="git-heading">
          <GitBranchIcon size={14} />
          <strong>Git 变更</strong>
          <small title={workspaceName}>{workspaceName}</small>
        </div>
        <div className="actions">
          <button
            type="button"
            className="icon-btn"
            title="刷新"
            aria-label="刷新 Git 变更"
            disabled={pending}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="关闭"
            aria-label="关闭 Git 变更面板"
            onClick={close}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      <div className="git-subbar">
        <nav className="segmented-group" aria-label="变更类型">
          {sections.map((tab) => (
            <button
              type="button"
              key={tab.id}
              aria-pressed={section === tab.id}
              className={`segmented-btn ${section === tab.id ? "chosen" : ""}`}
              onClick={() => setSection(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
        {diffStats && (
          <div className="git-stats" aria-label="增删行数统计">
            <span className="git-stat-add">+{diffStats.added}</span>
            <span className="git-stat-del">-{diffStats.removed}</span>
          </div>
        )}
      </div>

      {pending ? (
        <p className="muted git-empty-state" role="status">
          正在读取 Git 变更…
        </p>
      ) : error ? (
        <p className="error git-empty-state" role="alert">
          {error}
        </p>
      ) : lines.length ? (
        <div
          className="git-diff-scroll"
          aria-label={sections.find((tab) => tab.id === section)?.label}
        >
          <div className="git-diff-table">
            {lines.map((line, index) => {
              const isDiff = section !== "status";
              const isHunk = isDiff && line.startsWith("@@");
              const isAdd =
                isDiff && line.startsWith("+") && !line.startsWith("+++");
              const isDel =
                isDiff && line.startsWith("-") && !line.startsWith("---");
              const sign = isAdd ? "+" : isDel ? "-" : "";
              const displayLine = isAdd || isDel ? line.slice(1) : line;
              const cls = isHunk
                ? "is-hunk"
                : isAdd
                  ? "is-add"
                  : isDel
                    ? "is-del"
                    : "";
              return (
                <div key={index} className={`git-diff-line ${cls}`.trim()}>
                  <span className="git-diff-num">{index + 1}</span>
                  <span className="git-diff-sign">{sign}</span>
                  <code className="git-diff-code">{displayLine || " "}</code>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="muted git-empty-state">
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
