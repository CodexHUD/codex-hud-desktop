import { t, useLocale } from "./i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  matchFileExtColor,
  type Command,
  type WorkspaceChanges,
  type WorkspaceGitCommitResult,
  type WorkspaceGitDraftResult,
  type WorkspaceGitFileEntry,
} from "@codexhud/contracts";
import {
  CloseIcon,
  CopyIcon,
  GitBranchIcon,
  RefreshIcon,
  SplitColumnsIcon,
} from "./icons";
import type { DiffLayoutMode } from "./preferences";

const sections = [
  { id: "status", label: "文件" },
  { id: "unstaged", label: "未暂存" },
  { id: "staged", label: "已暂存" },
] as const;

type CommitAction = "commit" | "commit_and_push" | "push";

interface SplitRow {
  type: "hunk" | "meta" | "pair";
  text?: string;
  leftNum?: number;
  leftText?: string;
  leftKind?: "del" | "ctx" | "empty";
  rightNum?: number;
  rightText?: string;
  rightKind?: "add" | "ctx" | "empty";
}

/** 将 unified diff 文本解析为双栏对比行（自动对齐相邻删增块） */
function buildSplitRows(lines: string[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let leftLine = 0;
  let rightLine = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("@@")) {
      const m = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
      if (m) {
        leftLine = parseInt(m[1], 10);
        rightLine = parseInt(m[2], 10);
      }
      rows.push({ type: "hunk", text: line });
      i += 1;
      continue;
    }

    if (
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ")
    ) {
      rows.push({ type: "meta", text: line });
      i += 1;
      continue;
    }

    if (line.startsWith("-") && !line.startsWith("---")) {
      const dels: { num: number; text: string }[] = [];
      const adds: { num: number; text: string }[] = [];
      while (
        i < lines.length &&
        lines[i].startsWith("-") &&
        !lines[i].startsWith("---")
      ) {
        dels.push({ num: leftLine++, text: lines[i].slice(1) });
        i += 1;
      }
      while (
        i < lines.length &&
        lines[i].startsWith("+") &&
        !lines[i].startsWith("+++")
      ) {
        adds.push({ num: rightLine++, text: lines[i].slice(1) });
        i += 1;
      }
      const maxLen = Math.max(dels.length, adds.length);
      for (let k = 0; k < maxLen; k++) {
        const d = dels[k];
        const a = adds[k];
        rows.push({
          type: "pair",
          leftNum: d?.num,
          leftText: d?.text,
          leftKind: d ? "del" : "empty",
          rightNum: a?.num,
          rightText: a?.text,
          rightKind: a ? "add" : "empty",
        });
      }
      continue;
    }

    if (line.startsWith("+") && !line.startsWith("+++")) {
      rows.push({
        type: "pair",
        leftKind: "empty",
        rightNum: rightLine++,
        rightText: line.slice(1),
        rightKind: "add",
      });
      i += 1;
      continue;
    }

    const ctxText = line.startsWith(" ") ? line.slice(1) : line;
    rows.push({
      type: "pair",
      leftNum: leftLine > 0 ? leftLine++ : undefined,
      leftText: ctxText,
      leftKind: "ctx",
      rightNum: rightLine > 0 ? rightLine++ : undefined,
      rightText: ctxText,
      rightKind: "ctx",
    });
    i += 1;
  }

  return rows;
}

function fallbackParseFiles(status: string): WorkspaceGitFileEntry[] {
  return status
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length >= 4)
    .map((line) => {
      const x = line[0];
      const y = line[1];
      const path = line.slice(3).trim();
      const untracked = x === "?" && y === "?";
      return {
        path,
        code: untracked ? "?" : `${x}${y}`.trim() || "M",
        staged: !untracked && x !== " ",
        unstaged: !untracked && y !== " ",
        untracked,
        added: 0,
        removed: 0,
      };
    });
}

function statusBadgeTone(code: string): string {
  if (code.includes("?") || code.includes("A")) return "is-add";
  if (code.includes("D")) return "is-del";
  if (code.includes("R")) return "is-rename";
  return "is-mod";
}

export function GitPanel({
  workspace,
  visible,
  workspaceName,
  selectedRepo: controlledRepo,
  focusCommitSignal,
  load,
  close,
  layout,
  wordWrap,
  onToggleLayout,
  onToggleWrap,
  onCopied,
  onNotify,
  onRepoChange,
  onGitMutated,
}: {
  workspace: string;
  visible: boolean;
  workspaceName: string;
  selectedRepo?: string;
  focusCommitSignal?: number;
  load: <T>(command: Command) => Promise<T>;
  close: () => void;
  layout: DiffLayoutMode;
  wordWrap: boolean;
  onToggleLayout: () => void;
  onToggleWrap: () => void;
  onCopied?: (msg: string) => void;
  onNotify?: (msg: string, tone?: "info" | "success" | "error") => void;
  onRepoChange?: (repo: string) => void;
  onGitMutated?: () => void;
}) {
  useLocale();
  const [section, setSection] =
    useState<(typeof sections)[number]["id"]>("status");
  const [activeRepo, setActiveRepo] = useState<string>(controlledRepo || ".");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkspaceChanges>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");

  // 提交框与文件勾选状态
  const [excludedPaths, setExcludedPaths] = useState<Set<string>>(new Set());
  const [commitSubject, setCommitSubject] = useState("");
  const [commitBody, setCommitBody] = useState("");
  const [commitAction, setCommitAction] = useState<CommitAction>("commit");
  const [actionMenuOpen, setActionMenuOpen] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [commitError, setCommitError] = useState("");

  const subjectInputRef = useRef<HTMLInputElement>(null);
  const actionMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (controlledRepo && controlledRepo !== activeRepo) {
      setActiveRepo(controlledRepo);
      setExcludedPaths(new Set());
      setCommitError("");
    }
  }, [controlledRepo]);

  useEffect(() => {
    if (visible && focusCommitSignal && focusCommitSignal > 0) {
      requestAnimationFrame(() => subjectInputRef.current?.focus());
    }
  }, [visible, focusCommitSignal]);

  useEffect(() => {
    if (!actionMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        actionMenuRef.current &&
        !actionMenuRef.current.contains(e.target as Node)
      ) {
        setActionMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [actionMenuOpen]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setPending(true);
    setError("");
    void load<WorkspaceChanges>({
      method: "workspace.changes",
      workspace,
      repo: activeRepo || ".",
    })
      .then((result) => {
        if (!active) return;
        setData(result);
        if (result.activeRepo && result.activeRepo !== activeRepo) {
          setActiveRepo(result.activeRepo);
        }
      })
      .catch((failure: unknown) => {
        if (active) {
          setError(
            failure instanceof Error ? failure.message : String(failure),
          );
        }
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, visible, load, refresh, activeRepo]);

  const files = useMemo<WorkspaceGitFileEntry[]>(() => {
    if (!data) return [];
    if (Array.isArray(data.files)) return data.files;
    return fallbackParseFiles(data.status);
  }, [data]);

  // 当文件列表变化时清理已不存在的 excludedPaths
  useEffect(() => {
    setExcludedPaths((prev) => {
      if (prev.size === 0) return prev;
      const existing = new Set(files.map((f) => f.path));
      const next = new Set<string>();
      for (const p of prev) {
        if (existing.has(p)) next.add(p);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [files]);

  const selectedFiles = useMemo(
    () => files.filter((f) => !excludedPaths.has(f.path)),
    [files, excludedPaths],
  );
  const allSelected = files.length > 0 && selectedFiles.length === files.length;
  const someSelected =
    selectedFiles.length > 0 && selectedFiles.length < files.length;

  const content = data?.[section].trimEnd() ?? "";
  const lines = useMemo(() => (content ? content.split("\n") : []), [content]);
  const isDiffSection = section !== "status";

  const splitRows = useMemo(
    () => (isDiffSection && layout === "split" ? buildSplitRows(lines) : []),
    [isDiffSection, layout, lines],
  );

  const diffStats = useMemo(() => {
    if (!isDiffSection) {
      let added = 0;
      let removed = 0;
      for (const f of files) {
        added += f.added;
        removed += f.removed;
      }
      return added || removed ? { added, removed } : null;
    }
    if (!lines.length) return null;
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith("+") && !line.startsWith("+++")) added++;
      else if (line.startsWith("-") && !line.startsWith("---")) removed++;
    }
    return added || removed ? { added, removed } : null;
  }, [isDiffSection, lines, files]);

  const copyContent = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      onCopied?.(t("已复制当前变更内容"));
    } catch {
      // 忽略剪贴板权限错误
    }
  };

  const toggleFile = (filePath: string) => {
    setExcludedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const toggleAllFiles = () => {
    if (allSelected) {
      setExcludedPaths(new Set(files.map((f) => f.path)));
    } else {
      setExcludedPaths(new Set());
    }
  };

  const fullCommitMessage = useMemo(() => {
    const sub = commitSubject.trim();
    const body = commitBody.trim();
    if (!sub) return "";
    return body ? `${sub}\n\n${body}` : sub;
  }, [commitSubject, commitBody]);

  const canPushOnly = Boolean(data?.hasRemote && ((data?.ahead ?? 0) > 0 || !data?.hasUpstream));
  const canExecute = useMemo(() => {
    if (committing || discarding || drafting || pending) return false;
    if (commitAction === "push") return canPushOnly;
    return selectedFiles.length > 0 && fullCommitMessage.length > 0;
  }, [
    committing,
    discarding,
    drafting,
    pending,
    commitAction,
    canPushOnly,
    selectedFiles.length,
    fullCommitMessage.length,
  ]);

  const runDraftMessage = useCallback(async () => {
    if (drafting || committing || discarding || selectedFiles.length === 0) return;
    setDrafting(true);
    setCommitError("");
    try {
      const paths =
        selectedFiles.length === files.length
          ? undefined
          : selectedFiles.map((f) => f.path);
      const res = await load<WorkspaceGitDraftResult>({
        method: "workspace.git.draftMessage",
        workspace,
        repo: activeRepo || ".",
        paths,
      });
      const normalized = res.message.replace(/\r\n/g, "\n").trim();
      const nl = normalized.indexOf("\n");
      if (nl < 0) {
        setCommitSubject(normalized);
        setCommitBody("");
      } else {
        setCommitSubject(normalized.slice(0, nl).trim());
        setCommitBody(normalized.slice(nl + 1).replace(/^\n+/, ""));
      }
      onNotify?.(t("已由 {p0} 起草提交信息", { p0: res.agent }), "success");
      requestAnimationFrame(() => subjectInputRef.current?.focus());
    } catch (failure) {
      const msg = failure instanceof Error ? failure.message : String(failure);
      setCommitError(msg);
      onNotify?.(msg, "error");
    } finally {
      setDrafting(false);
    }
  }, [
    drafting,
    committing,
    discarding,
    selectedFiles,
    files.length,
    load,
    workspace,
    activeRepo,
    onNotify,
  ]);

  const runCommit = useCallback(
    async (action: CommitAction) => {
      if (committing || discarding) return;
      if (action !== "push") {
        if (selectedFiles.length === 0) {
          setCommitError(t("请至少勾选一个要提交的文件"));
          return;
        }
        if (!fullCommitMessage) {
          setCommitError(t("请输入提交说明"));
          subjectInputRef.current?.focus();
          return;
        }
      }
      setCommitting(true);
      setCommitError("");
      setActionMenuOpen(false);
      try {
        const paths =
          action === "push" || selectedFiles.length === files.length
            ? undefined
            : selectedFiles.map((f) => f.path);
        const res = await load<WorkspaceGitCommitResult>({
          method: "workspace.git.commit",
          workspace,
          repo: activeRepo || ".",
          message: action === "push" ? undefined : fullCommitMessage,
          paths,
          action,
        });
        setData(res.changes);
        if (action !== "push") {
          setCommitSubject("");
          setCommitBody("");
          setExcludedPaths(new Set());
        }
        onNotify?.(res.summary, "success");
        onGitMutated?.();
      } catch (failure) {
        const msg = failure instanceof Error ? failure.message : String(failure);
        setCommitError(msg);
        onNotify?.(msg, "error");
        // 若提交成功但推送失败，刷新状态反映本地新提交
        setRefresh((n) => n + 1);
      } finally {
        setCommitting(false);
      }
    },
    [
      committing,
      discarding,
      selectedFiles,
      files.length,
      fullCommitMessage,
      load,
      workspace,
      activeRepo,
      onNotify,
      onGitMutated,
    ],
  );

  const runDiscard = useCallback(
    async (targetPaths?: string[]) => {
      if (committing || discarding) return;
      const scopeLabel =
        targetPaths && targetPaths.length === 1
          ? `「${targetPaths[0]}」`
          : targetPaths && targetPaths.length > 1
            ? `已选的 ${targetPaths.length} 个文件`
            : "当前仓库的全部未提交改动";
      if (
        !window.confirm(
          t("确定撤销{p0}吗？此操作不可恢复，未跟踪的新文件也会被删除。", {
            p0: scopeLabel,
          }),
        )
      ) {
        return;
      }
      setDiscarding(true);
      setCommitError("");
      try {
        const updated = await load<WorkspaceChanges>({
          method: "workspace.git.discard",
          workspace,
          repo: activeRepo || ".",
          paths: targetPaths && targetPaths.length > 0 ? targetPaths : undefined,
        });
        setData(updated);
        setExcludedPaths(new Set());
        onNotify?.(t("已撤销更改"), "info");
        onGitMutated?.();
      } catch (failure) {
        const msg = failure instanceof Error ? failure.message : String(failure);
        setCommitError(msg);
        onNotify?.(msg, "error");
      } finally {
        setDiscarding(false);
      }
    },
    [committing, discarding, load, workspace, activeRepo, onNotify, onGitMutated],
  );

  const handleCommitKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      void runCommit(e.shiftKey ? "commit_and_push" : commitAction);
    }
  };

  const repos = data?.repos ?? [];
  const hasMultiRepos = repos.length > 1;
  const actionLabel =
    commitAction === "commit_and_push"
      ? t("提交并推送")
      : commitAction === "push"
        ? t("推送")
        : t("提交");

  return (
    <aside
      className={`git-panel ${layout === "split" && isDiffSection ? "is-split" : ""} ${
        wordWrap ? "is-wrap" : ""
      }`}
      aria-label={t("Git 变更")}
    >
      <header>
        <div className="git-heading">
          <GitBranchIcon size={14} />
          <strong>{t("Git")}</strong>
          {!hasMultiRepos && (
            <small title={workspaceName}>{workspaceName}</small>
          )}
        </div>
        <div className="actions">
          {isDiffSection && (
            <>
              <button
                type="button"
                className={`icon-btn ${layout === "split" ? "is-active" : ""}`}
                title={
                  layout === "split"
                    ? t("切换为统一单栏 Diff")
                    : t("切换为双栏对比 Diff")
                }
                aria-label={t("切换 Diff 布局")}
                onClick={onToggleLayout}
              >
                <SplitColumnsIcon size={14} />
              </button>
              <button
                type="button"
                className={`git-mini-toggle ${wordWrap ? "is-active" : ""}`}
                title={t("切换长行自动折行")}
                onClick={onToggleWrap}
              >
                {t("折行")}
              </button>
            </>
          )}
          {content && (
            <button
              type="button"
              className="icon-btn"
              title={t("复制当前变更文本")}
              aria-label={t("复制变更内容")}
              onClick={() => void copyContent()}
            >
              <CopyIcon size={13} />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            title={t("刷新")}
            aria-label={t("刷新 Git 变更")}
            disabled={pending}
            onClick={() => setRefresh((n) => n + 1)}
          >
            <RefreshIcon size={14} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title={t("关闭")}
            aria-label={t("关闭 Git 变更面板")}
            onClick={close}
          >
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      {/* 仓库与分支栏（对照 Kettu 右侧 Git 面板头部） */}
      <div className="git-repo-bar">
        {hasMultiRepos ? (
          <select
            className="git-repo-select"
            aria-label={t("选择 Git 仓库")}
            value={activeRepo}
            onChange={(e) => {
              const nextRepo = e.target.value;
              setActiveRepo(nextRepo);
              setExcludedPaths(new Set());
              setCommitError("");
              onRepoChange?.(nextRepo);
            }}
          >
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
                {r.changedCount > 0 ? ` (${r.changedCount})` : ""}
              </option>
            ))}
          </select>
        ) : (
          <span className="git-repo-chip" title={workspaceName}>
            {repos[0]?.name || workspaceName}
          </span>
        )}
        <span className="git-branch-pill" title={data?.branch || "HEAD"}>
          <GitBranchIcon size={12} />
          <span>{data?.branch || "—"}</span>
          {(data?.ahead ?? 0) > 0 && (
            <em className="git-sync-badge" title={t("领先远程提交数")}>
              ↑{data?.ahead}
            </em>
          )}
          {(data?.behind ?? 0) > 0 && (
            <em className="git-sync-badge is-behind" title={t("落后远程提交数")}>
              ↓{data?.behind}
            </em>
          )}
        </span>
      </div>

      <div className="git-subbar">
        <nav className="segmented-group" aria-label={t("变更类型")}>
          {sections.map((tab) => (
            <button
              type="button"
              key={tab.id}
              aria-pressed={section === tab.id}
              className={`segmented-btn ${section === tab.id ? "chosen" : ""}`}
              onClick={() => setSection(tab.id)}
            >
              {t(tab.label)}
              {tab.id === "status" && files.length > 0 ? ` (${files.length})` : ""}
            </button>
          ))}
        </nav>
        {diffStats && (
          <div className="git-stats" aria-label={t("增删行数统计")}>
            <span className="git-stat-add">+{diffStats.added}</span>
            <span className="git-stat-del">-{diffStats.removed}</span>
          </div>
        )}
      </div>

      <div className="git-panel-body">
        {pending ? (
          <p className="muted git-empty-state" role="status">
            {t("正在读取 Git 变更…")}
          </p>
        ) : error ? (
          <p className="error git-empty-state" role="alert">
            {error}
          </p>
        ) : section === "status" ? (
          files.length > 0 ? (
            <div className="git-file-list" role="list" aria-label={t("改动文件列表")}>
              {files.map((file) => {
                const checked = !excludedPaths.has(file.path);
                return (
                  <div
                    key={file.path}
                    role="listitem"
                    className={`git-file-row ${checked ? "is-checked" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={file.path}
                      onChange={() => toggleFile(file.path)}
                    />
                    <span className={`git-file-code ${statusBadgeTone(file.code)}`}>
                      {file.code}
                    </span>
                    <button
                      type="button"
                      className="git-file-name"
                      style={
                        matchFileExtColor(file.path)
                          ? { color: matchFileExtColor(file.path)!.color }
                          : undefined
                      }
                      title={file.path}
                      onClick={() =>
                        setSection(file.staged && !file.unstaged ? "staged" : "unstaged")
                      }
                    >
                      {file.path}
                    </button>
                    {(file.added > 0 || file.removed > 0) && (
                      <span className="git-file-counts">
                        {file.added > 0 && (
                          <span className="git-stat-add">+{file.added}</span>
                        )}
                        {file.removed > 0 && (
                          <span className="git-stat-del">-{file.removed}</span>
                        )}
                      </span>
                    )}
                    <button
                      type="button"
                      className="git-file-discard"
                      title={t("撤销此文件更改")}
                      disabled={committing || discarding}
                      onClick={() => void runDiscard([file.path])}
                    >
                      ↺
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="muted git-empty-state">{t("没有更改")}</p>
          )
        ) : lines.length ? (
          <div
            className="git-diff-scroll"
            aria-label={sections.find((tab) => tab.id === section)?.label}
          >
            {isDiffSection && layout === "split" ? (
              <div className="git-split-table">
                {splitRows.map((row, idx) => {
                  if (row.type === "hunk" || row.type === "meta") {
                    return (
                      <div
                        key={idx}
                        className={`git-split-banner ${
                          row.type === "hunk" ? "is-hunk" : "is-meta"
                        }`}
                      >
                        <code>{row.text}</code>
                      </div>
                    );
                  }
                  return (
                    <div key={idx} className="git-split-row">
                      <div
                        className={`git-split-cell is-${row.leftKind ?? "empty"}`}
                      >
                        <span className="git-diff-num">{row.leftNum ?? ""}</span>
                        <code className="git-diff-code">
                          {row.leftText ?? " "}
                        </code>
                      </div>
                      <div
                        className={`git-split-cell is-${row.rightKind ?? "empty"}`}
                      >
                        <span className="git-diff-num">{row.rightNum ?? ""}</span>
                        <code className="git-diff-code">
                          {row.rightText ?? " "}
                        </code>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="git-diff-table">
                {lines.map((line, index) => {
                  const isHunk = isDiffSection && line.startsWith("@@");
                  const isAdd =
                    isDiffSection &&
                    line.startsWith("+") &&
                    !line.startsWith("+++");
                  const isDel =
                    isDiffSection &&
                    line.startsWith("-") &&
                    !line.startsWith("---");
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
            )}
          </div>
        ) : (
          <p className="muted git-empty-state">
            {t("没有")}
            {section === "staged" ? t("已暂存") : t("未暂存")}
            {t("变更")}
          </p>
        )}
      </div>

      {/* 底部提交栏（对照 Kettu CommitBox） */}
      {!error && (
        <div className="git-commit-box">
          <div className="git-commit-well">
            <div className="git-commit-subject-row">
              <input
                ref={subjectInputRef}
                type="text"
                className="git-commit-subject"
                placeholder={
                  drafting
                    ? t("正在起草提交信息...")
                    : t("提交说明（必填，⌘↵ 提交）")
                }
                value={drafting ? "" : commitSubject}
                readOnly={drafting}
                disabled={committing || discarding}
                onChange={(e) => {
                  setCommitSubject(e.target.value);
                  if (commitError) setCommitError("");
                }}
                onKeyDown={handleCommitKeyDown}
              />
              <button
                type="button"
                className={`git-commit-draft-btn ${drafting ? "is-drafting" : ""}`}
                title={t("使用 AI 自动起草提交信息（可在 设置 → 代码变更 Diff 指定 Agent）")}
                aria-label={t("AI 自动起草提交信息")}
                disabled={
                  drafting ||
                  committing ||
                  discarding ||
                  selectedFiles.length === 0
                }
                onClick={() => void runDraftMessage()}
              >
                {drafting ? "…" : "✨"}
              </button>
            </div>
            <textarea
              className="git-commit-body"
              rows={2}
              placeholder={drafting ? undefined : t("详细描述（可选）")}
              value={drafting ? "" : commitBody}
              readOnly={drafting}
              disabled={committing || discarding}
              onChange={(e) => setCommitBody(e.target.value)}
              onKeyDown={handleCommitKeyDown}
            />
          </div>

          {commitError && (
            <p className="git-commit-error" role="alert" title={commitError}>
              {commitError}
            </p>
          )}

          <div className="git-commit-foot">
            <label className="git-commit-select-all">
              <input
                type="checkbox"
                checked={allSelected}
                ref={(el) => {
                  if (el) el.indeterminate = someSelected;
                }}
                disabled={files.length === 0 || committing || discarding}
                onChange={toggleAllFiles}
              />
              <span>
                {files.length === 0
                  ? t("无改动")
                  : someSelected
                    ? t("已选 {p0}/{p1}", {
                        p0: selectedFiles.length,
                        p1: files.length,
                      })
                    : t("全选 ({p0})", { p0: files.length })}
              </span>
            </label>

            <div className="git-commit-actions">
              {files.length > 0 && (
                <button
                  type="button"
                  className="git-discard-btn"
                  disabled={committing || discarding}
                  title={t("撤销更改")}
                  onClick={() =>
                    void runDiscard(
                      selectedFiles.length === files.length
                        ? undefined
                        : selectedFiles.map((f) => f.path),
                    )
                  }
                >
                  {discarding ? t("撤销中…") : t("撤销")}
                </button>
              )}

              <div className="git-split-commit" ref={actionMenuRef}>
                <button
                  type="button"
                  className="git-commit-primary"
                  disabled={!canExecute}
                  onClick={() => void runCommit(commitAction)}
                >
                  {committing ? t("执行中…") : actionLabel}
                </button>
                <button
                  type="button"
                  className="git-commit-caret"
                  aria-label={t("切换提交方式")}
                  aria-expanded={actionMenuOpen}
                  disabled={committing || discarding}
                  onClick={() => setActionMenuOpen((v) => !v)}
                >
                  ▾
                </button>
                {actionMenuOpen && (
                  <div className="git-commit-menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      className={commitAction === "commit" ? "is-chosen" : ""}
                      onClick={() => {
                        setCommitAction("commit");
                        setActionMenuOpen(false);
                      }}
                    >
                      {t("提交（仅本地）")}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className={
                        commitAction === "commit_and_push" ? "is-chosen" : ""
                      }
                      onClick={() => {
                        setCommitAction("commit_and_push");
                        setActionMenuOpen(false);
                      }}
                    >
                      {t("提交并推送")}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={!canPushOnly}
                      className={commitAction === "push" ? "is-chosen" : ""}
                      onClick={() => {
                        setCommitAction("push");
                        setActionMenuOpen(false);
                        if (canPushOnly) void runCommit("push");
                      }}
                    >
                      {t("仅推送")}
                      {(data?.ahead ?? 0) > 0 ? ` (↑${data?.ahead})` : ""}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
