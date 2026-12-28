import { useCallback, useEffect, useState } from "react";
import type {
  Command,
  WorkspaceGitPrStatusResult,
  WorkspaceGitPrSummary,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalWindowIcon,
  GitBranchIcon,
  RefreshIcon,
  ShieldAlertIcon,
} from "../icons";

function PrStateBadge({ state }: { state: WorkspaceGitPrSummary["state"] }) {
  const label =
    state === "merged"
      ? t("已合并")
      : state === "closed"
        ? t("已关闭")
        : state === "draft"
          ? t("草稿")
          : t("开启中");
  return <span className={`git-pr-state is-${state}`}>{label}</span>;
}

function openExternalUrl(url: string) {
  if (!url) return;
  window.open(url, "_blank", "noopener,noreferrer");
}

export function GitPrView({
  workspace,
  repo,
  refreshSignal,
  load,
  onNotify,
  onPrLoaded,
  onGitMutated,
}: {
  workspace: string;
  repo: string;
  refreshSignal: number;
  load: <T>(command: Command) => Promise<T>;
  onNotify?: (msg: string, tone?: "info" | "success" | "error") => void;
  onPrLoaded?: (data: WorkspaceGitPrStatusResult | null) => void;
  onGitMutated?: () => void;
}) {
  useLocale();
  const [data, setData] = useState<WorkspaceGitPrStatusResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [passedOpen, setPassedOpen] = useState(false);

  // 创建 PR 表单状态
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [baseBranch, setBaseBranch] = useState("");
  const [isDraft, setIsDraft] = useState(false);
  const [creating, setCreating] = useState(false);

  // 合并 PR 状态
  const [mergeMethod, setMergeMethod] = useState<"squash" | "merge" | "rebase">(
    "squash",
  );
  const [deleteBranch, setDeleteBranch] = useState(false);
  const [merging, setMerging] = useState(false);

  const [localRefresh, setLocalRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void load<WorkspaceGitPrStatusResult>({
      method: "workspace.git.pr",
      workspace,
      repo: repo || ".",
    })
      .then((res) => {
        if (!active) return;
        setData(res);
        onPrLoaded?.(res);
        setTitle((prev) => prev || res.suggestedTitle || "");
        setBody((prev) => prev || res.suggestedBody || "");
        setBaseBranch((prev) => prev || res.defaultBranch || "main");
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
          onPrLoaded?.(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, repo, refreshSignal, localRefresh, load, onPrLoaded]);

  const handleCreatePr = useCallback(async () => {
    if (!title.trim() || creating) return;
    setCreating(true);
    setError("");
    try {
      const updated = await load<WorkspaceGitPrStatusResult>({
        method: "workspace.git.prCreate",
        workspace,
        repo: repo || ".",
        title: title.trim(),
        body: body.trim() || undefined,
        base: baseBranch.trim() || undefined,
        draft: isDraft,
      });
      setData(updated);
      onPrLoaded?.(updated);
      setTitle("");
      setBody("");
      onNotify?.(t("Pull Request 创建成功"), "success");
      onGitMutated?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      onNotify?.(msg, "error");
    } finally {
      setCreating(false);
    }
  }, [
    title,
    body,
    baseBranch,
    isDraft,
    creating,
    load,
    workspace,
    repo,
    onPrLoaded,
    onNotify,
    onGitMutated,
  ]);

  const handleMergePr = useCallback(
    async (pr: WorkspaceGitPrSummary) => {
      if (merging) return;
      if (
        !window.confirm(
          t("确定以 {p0} 方式合并 PR #{p1}「{p2}」吗？", {
            p0: mergeMethod,
            p1: pr.number,
            p2: pr.title,
          }),
        )
      ) {
        return;
      }
      setMerging(true);
      setError("");
      try {
        const updated = await load<WorkspaceGitPrStatusResult>({
          method: "workspace.git.prMerge",
          workspace,
          repo: repo || ".",
          number: pr.number,
          methodType: mergeMethod,
          deleteBranch,
        });
        setData(updated);
        onPrLoaded?.(updated);
        onNotify?.(t("PR #{p0} 已合并", { p0: pr.number }), "success");
        onGitMutated?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        onNotify?.(msg, "error");
      } finally {
        setMerging(false);
      }
    },
    [
      merging,
      mergeMethod,
      deleteBranch,
      load,
      workspace,
      repo,
      onPrLoaded,
      onNotify,
      onGitMutated,
    ],
  );

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      onNotify?.(t("已复制命令：{p0}", { p0: cmd }), "info");
    } catch {
      // 忽略
    }
  };

  if (loading) {
    return (
      <p className="muted git-empty-state" role="status">
        {t("正在检测 Pull Request 状态…")}
      </p>
    );
  }

  if (error && !data) {
    return (
      <div className="git-pr-empty">
        <p className="error">{error}</p>
        <button
          type="button"
          className="git-pr-action-btn"
          onClick={() => setLocalRefresh((n) => n + 1)}
        >
          {t("重试")}
        </button>
      </div>
    );
  }

  if (!data) return null;

  // 环境引导态（无远程 / 非 GitHub / 未安装 gh / 未登录 gh）
  if (data.ghState !== "ready") {
    return (
      <div className="git-pr-empty">
        <ShieldAlertIcon size={20} className="git-pr-empty-icon" />
        <strong className="git-pr-empty-title">
          {data.ghState === "no-remote"
            ? t("当前仓库未配置远程地址")
            : data.ghState === "unsupported-remote"
              ? t("仅支持 GitHub 远程仓库的 PR 集成")
              : data.ghState === "not-installed"
                ? t("需要安装 GitHub CLI (gh)")
                : t("尚未登录 GitHub CLI")}
        </strong>
        <p className="git-pr-empty-desc">
          {data.ghState === "no-remote"
            ? t("请先添加 origin 远程仓库后再管理 Pull Request。")
            : data.ghState === "unsupported-remote"
              ? data.remoteUrl || t("当前 origin 地址不是 GitHub 仓库。")
              : data.ghState === "not-installed"
                ? t("安装 gh CLI 后即可在侧栏直接查看、创建与合并 PR。")
                : data.ghError ||
                  t("请在终端执行 gh auth login 完成 GitHub 授权登录。")}
        </p>
        <div className="git-pr-empty-actions">
          {data.ghState === "not-installed" && (
            <button
              type="button"
              className="git-pr-action-btn is-primary"
              onClick={() => openExternalUrl("https://cli.github.com")}
            >
              {t("下载 gh CLI")}
            </button>
          )}
          {data.ghState === "signed-out" && (
            <button
              type="button"
              className="git-pr-action-btn is-primary"
              onClick={() => void copyCommand("gh auth login")}
            >
              {t("复制 gh auth login")}
            </button>
          )}
          <button
            type="button"
            className="git-pr-action-btn"
            onClick={() => setLocalRefresh((n) => n + 1)}
          >
            <RefreshIcon size={12} />
            <span>{t("重新检测")}</span>
          </button>
        </div>
      </div>
    );
  }

  // 当前分支已有 PR：对照 Kettu PullRequestView
  if (data.currentPr) {
    const pr = data.currentPr;
    const isDone = pr.state === "merged" || pr.state === "closed";
    const failedChecks = pr.checks.filter((c) => c.outcome === "failed");
    const pendingChecks = pr.checks.filter((c) => c.outcome === "pending");
    const passedChecks = pr.checks.filter((c) => c.outcome === "passed");
    const hasConflict = pr.mergeable === "CONFLICTING";

    return (
      <div className="git-pr-root">
        <div className="git-pr-scroll">
          <header className="git-pr-head">
            <div className="git-pr-head-top">
              <PrStateBadge state={pr.state} />
              <span className="git-pr-number">#{pr.number}</span>
              <span className="git-pr-spacer" />
              <button
                type="button"
                className="git-pr-ext-link"
                onClick={() => openExternalUrl(pr.url)}
              >
                <span>GitHub</span>
                <ExternalWindowIcon size={12} />
              </button>
            </div>
            <h3 className="git-pr-title">{pr.title}</h3>
            <div className="git-pr-branch-flow">
              <span className="git-pr-branch-chip">
                <GitBranchIcon size={11} />
                {pr.head}
              </span>
              <span className="git-pr-arrow">→</span>
              <span className="git-pr-branch-chip">{pr.base}</span>
            </div>
            <div className="git-pr-metrics">
              <span>{t("{p0} 个文件", { p0: pr.changedFiles })}</span>
              <span className="git-stat-add">+{pr.additions}</span>
              <span className="git-stat-del">-{pr.deletions}</span>
              {pr.author && <span className="git-pr-author">@{pr.author}</span>}
            </div>
          </header>

          {error && (
            <p className="git-commit-error" role="alert">
              {error}
            </p>
          )}

          {/* 检查列表 */}
          {!isDone && pr.checks.length > 0 && (
            <div className="git-pr-section">
              <div className="git-pr-section-title">{t("状态检查")}</div>
              {failedChecks.map((c, idx) => (
                <div key={`fail-${idx}`} className="git-pr-check-row is-failed">
                  <CloseIcon size={12} />
                  <span className="git-pr-check-name" title={c.name}>
                    {c.name}
                  </span>
                  {c.url && (
                    <button
                      type="button"
                      className="git-pr-check-link"
                      onClick={() => openExternalUrl(c.url!)}
                    >
                      {t("日志")}
                    </button>
                  )}
                </div>
              ))}
              {pendingChecks.map((c, idx) => (
                <div key={`pend-${idx}`} className="git-pr-check-row is-pending">
                  <RefreshIcon size={12} className="git-pr-spin" />
                  <span className="git-pr-check-name" title={c.name}>
                    {c.name}
                  </span>
                </div>
              ))}
              {passedChecks.length > 0 && (
                <>
                  <button
                    type="button"
                    className="git-pr-check-row is-passed is-toggle"
                    onClick={() => setPassedOpen((v) => !v)}
                  >
                    <CheckIcon size={12} />
                    <span className="git-pr-check-name">
                      {t("{p0} 项检查已通过", { p0: passedChecks.length })}
                    </span>
                    {passedOpen ? (
                      <ChevronDownIcon size={12} />
                    ) : (
                      <ChevronRightIcon size={12} />
                    )}
                  </button>
                  {passedOpen &&
                    passedChecks.map((c, idx) => (
                      <div
                        key={`pass-${idx}`}
                        className="git-pr-check-row is-passed is-sub"
                      >
                        <CheckIcon size={11} />
                        <span className="git-pr-check-name" title={c.name}>
                          {c.name}
                        </span>
                      </div>
                    ))}
                </>
              )}
            </div>
          )}

          {/* 评审与冲突提示 */}
          {!isDone && (hasConflict || pr.reviewDecision || pr.state === "draft") && (
            <div className="git-pr-section">
              {pr.state === "draft" && (
                <div className="git-pr-notice">
                  {t("当前为草稿 PR，标记为 Ready 后可合并。")}
                </div>
              )}
              {hasConflict && (
                <div className="git-pr-notice is-danger">
                  {t("存在合并冲突，请先在本地解决冲突并推送。")}
                </div>
              )}
              {pr.reviewDecision === "APPROVED" && (
                <div className="git-pr-notice is-ok">
                  {t("代码评审已通过")}
                </div>
              )}
              {pr.reviewDecision === "CHANGES_REQUESTED" && (
                <div className="git-pr-notice is-danger">
                  {t("评审者要求修改后再次提交")}
                </div>
              )}
              {pr.reviewDecision === "REVIEW_REQUIRED" && (
                <div className="git-pr-notice">
                  {t("需要至少一位评审者批准")}
                </div>
              )}
            </div>
          )}

          {pr.body && (
            <div className="git-pr-section">
              <div className="git-pr-section-title">{t("说明")}</div>
              <pre className="git-pr-body-text">{pr.body}</pre>
            </div>
          )}
        </div>

        {/* 底部合并 Dock */}
        {!isDone && pr.state !== "draft" && (
          <div className="git-pr-merge-dock">
            <div className="git-pr-merge-opts">
              <select
                className="git-pr-method-select"
                value={mergeMethod}
                disabled={merging}
                onChange={(e) =>
                  setMergeMethod(
                    e.target.value as "squash" | "merge" | "rebase",
                  )
                }
              >
                <option value="squash">{t("Squash 合并")}</option>
                <option value="merge">{t("Merge 提交")}</option>
                <option value="rebase">{t("Rebase 合并")}</option>
              </select>
              <label className="git-pr-del-branch">
                <input
                  type="checkbox"
                  checked={deleteBranch}
                  disabled={merging}
                  onChange={(e) => setDeleteBranch(e.target.checked)}
                />
                <span>{t("删除分支")}</span>
              </label>
            </div>
            <button
              type="button"
              className="git-pr-action-btn is-primary is-full"
              disabled={merging || hasConflict}
              onClick={() => void handleMergePr(pr)}
            >
              {merging ? t("合并中…") : t("合并 Pull Request")}
            </button>
          </div>
        )}
      </div>
    );
  }

  // 当前分支无 PR：创建 PR 表单（若在特性分支）+ 本仓打开中的 PR 列表
  return (
    <div className="git-pr-root">
      <div className="git-pr-scroll">
        {data.canCreate ? (
          <div className="git-pr-create-box">
            <div className="git-pr-section-title">
              {t("为分支 {p0} 创建 PR", { p0: data.branch })}
            </div>
            <div className="git-pr-field">
              <label>{t("目标分支")}</label>
              <input
                type="text"
                value={baseBranch}
                disabled={creating}
                placeholder={data.defaultBranch || "main"}
                onChange={(e) => setBaseBranch(e.target.value)}
              />
            </div>
            <div className="git-pr-field">
              <label>{t("标题")}</label>
              <input
                type="text"
                value={title}
                disabled={creating}
                placeholder={t("输入 Pull Request 标题")}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="git-pr-field">
              <label>{t("描述")}</label>
              <textarea
                rows={4}
                value={body}
                disabled={creating}
                placeholder={t("可选：说明改动动机与验证结果")}
                onChange={(e) => setBody(e.target.value)}
              />
            </div>
            {error && (
              <p className="git-commit-error" role="alert">
                {error}
              </p>
            )}
            <div className="git-pr-create-foot">
              <label className="git-pr-del-branch">
                <input
                  type="checkbox"
                  checked={isDraft}
                  disabled={creating}
                  onChange={(e) => setIsDraft(e.target.checked)}
                />
                <span>{t("草稿 PR")}</span>
              </label>
              <button
                type="button"
                className="git-pr-action-btn is-primary"
                disabled={creating || !title.trim()}
                onClick={() => void handleCreatePr()}
              >
                {creating ? t("创建中…") : t("创建 PR")}
              </button>
            </div>
          </div>
        ) : (
          <div className="git-pr-hint-card">
            <span>
              {t("当前位于默认分支 {p0}，切换到特性分支后可直接创建 PR。", {
                p0: data.branch,
              })}
            </span>
          </div>
        )}

        {/* 本仓库打开中的 PR 列表 */}
        <div className="git-pr-section">
          <div className="git-pr-section-title">
            {t("开放中的 PR（{p0}）", { p0: data.openPrs.length })}
          </div>
          {data.openPrs.length === 0 ? (
            <p className="muted git-pr-list-empty">
              {t("当前仓库没有开放中的 Pull Request")}
            </p>
          ) : (
            <div className="git-pr-open-list">
              {data.openPrs.map((item) => (
                <button
                  key={item.number}
                  type="button"
                  className="git-pr-open-row"
                  onClick={() => openExternalUrl(item.url)}
                >
                  <div className="git-pr-open-row-top">
                    <PrStateBadge state={item.state} />
                    <span className="git-pr-open-num">#{item.number}</span>
                    <span className="git-pr-open-title" title={item.title}>
                      {item.title}
                    </span>
                  </div>
                  <div className="git-pr-open-row-meta">
                    <span>
                      {item.head} → {item.base}
                    </span>
                    {item.author && <span>@{item.author}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
