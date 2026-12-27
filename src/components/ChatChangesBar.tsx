import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  Command,
  WorkspaceChanges,
  WorkspaceGitRepoSummary,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";
import { GitBranchIcon, RefreshIcon } from "../icons";

/**
 * 聊天输入栏上方的多仓库改动摘要条（对照 Kettu 对话底部改动卡片）。
 * 仅在当前本地工作区存在未提交改动时显示，支持一键查看对比、打开右侧 Git 面板提交或撤销更改。
 */
export function ChatChangesBar({
  workspace,
  refreshKey,
  load,
  onInspectRepo,
  onCommitRepo,
  onNotify,
}: {
  workspace: string;
  refreshKey: number;
  load: <T>(command: Command) => Promise<T>;
  onInspectRepo: (repoId: string) => void;
  onCommitRepo: (repoId: string) => void;
  onNotify: (msg: string, tone?: "info" | "success" | "error") => void;
}) {
  useLocale();
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(false);
  const [repos, setRepos] = useState<WorkspaceGitRepoSummary[]>([]);
  const [discarding, setDiscarding] = useState(false);

  const fetchSummary = useCallback(async () => {
    if (!workspace) return;
    setLoading(true);
    try {
      const res = await load<WorkspaceChanges>({
        method: "workspace.changes",
        workspace,
      });
      const list = (res.repos ?? []).filter((r) => r.changedCount > 0);
      setRepos(list);
    } catch {
      setRepos([]);
    } finally {
      setLoading(false);
    }
  }, [workspace, load]);

  useEffect(() => {
    void fetchSummary();
  }, [fetchSummary, refreshKey]);

  const totals = useMemo(() => {
    let files = 0;
    let added = 0;
    let removed = 0;
    for (const r of repos) {
      files += r.changedCount;
      added += r.added;
      removed += r.removed;
    }
    return { files, added, removed, repoCount: repos.length };
  }, [repos]);

  if (totals.files === 0) return null;

  const discardAll = async () => {
    if (discarding) return;
    if (
      !window.confirm(
        t("确定撤销这 {p0} 个仓库中的全部未提交更改吗？此操作不可恢复。", {
          p0: totals.repoCount,
        }),
      )
    ) {
      return;
    }
    setDiscarding(true);
    try {
      for (const repo of repos) {
        await load<WorkspaceChanges>({
          method: "workspace.git.discard",
          workspace,
          repo: repo.id,
        });
      }
      onNotify(t("已撤销全部未提交更改"), "info");
      await fetchSummary();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), "error");
    } finally {
      setDiscarding(false);
    }
  };

  return (
    <section
      className="chat-changes-card"
      aria-label={t("工作区文件改动摘要")}
    >
      <div className="chat-changes-head">
        <button
          type="button"
          className="chat-changes-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <span className={`chat-changes-chevron ${expanded ? "is-open" : ""}`}>
            ▸
          </span>
          <strong>
            {t("{p0} 个文件有改动", { p0: totals.files })}
          </strong>
          {totals.repoCount > 1 && (
            <span className="chat-changes-sep">
              · {t("{p0} 个仓库", { p0: totals.repoCount })}
            </span>
          )}
          {(totals.added > 0 || totals.removed > 0) && (
            <span className="chat-changes-diff">
              {totals.added > 0 && (
                <span className="git-stat-add">+{totals.added}</span>
              )}
              {totals.removed > 0 && (
                <span className="git-stat-del">-{totals.removed}</span>
              )}
            </span>
          )}
        </button>

        <div className="chat-changes-head-actions">
          <button
            type="button"
            className="chat-changes-link"
            disabled={loading}
            title={t("刷新改动状态")}
            onClick={() => void fetchSummary()}
          >
            <RefreshIcon size={12} />
          </button>
          <button
            type="button"
            className="chat-changes-link is-danger"
            disabled={discarding}
            onClick={() => void discardAll()}
          >
            {discarding ? t("撤销中…") : t("撤销更改")}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="chat-changes-list">
          {repos.map((repo) => (
            <div key={repo.id} className="chat-changes-repo-row">
              <div className="chat-changes-repo-info">
                <GitBranchIcon size={13} />
                <span className="chat-changes-repo-name" title={repo.id}>
                  {repo.name}
                </span>
                <span className="chat-changes-repo-branch">{repo.branch}</span>
                <span className="chat-changes-repo-count">
                  {t("{p0} 个文件", { p0: repo.changedCount })}
                </span>
                {(repo.added > 0 || repo.removed > 0) && (
                  <span className="chat-changes-diff">
                    {repo.added > 0 && (
                      <span className="git-stat-add">+{repo.added}</span>
                    )}
                    {repo.removed > 0 && (
                      <span className="git-stat-del">-{repo.removed}</span>
                    )}
                  </span>
                )}
              </div>
              <div className="chat-changes-repo-actions">
                <button
                  type="button"
                  className="chat-changes-btn"
                  onClick={() => onInspectRepo(repo.id)}
                >
                  {t("查看对比")}
                </button>
                <button
                  type="button"
                  className="chat-changes-btn is-primary"
                  onClick={() => onCommitRepo(repo.id)}
                >
                  {t("提交…")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
