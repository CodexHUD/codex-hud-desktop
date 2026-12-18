import { t, useLocale } from "./i18n";
import { useEffect, useMemo, useState } from "react";
import type { Command, WorkspaceChanges } from "@codexhud/contracts";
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

export function GitPanel({
  workspace,
  visible,
  workspaceName,
  load,
  close,
  layout,
  wordWrap,
  onToggleLayout,
  onToggleWrap,
  onCopied,
}: {
  workspace: string;
  visible: boolean;
  workspaceName: string;
  load: <T>(command: Command) => Promise<T>;
  close: () => void;
  layout: DiffLayoutMode;
  wordWrap: boolean;
  onToggleLayout: () => void;
  onToggleWrap: () => void;
  onCopied?: (msg: string) => void;
}) {
  useLocale();
  const [section, setSection] =
    useState<(typeof sections)[number]["id"]>("status");
  const [refresh, setRefresh] = useState(0);
  const [data, setData] = useState<WorkspaceChanges>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!visible) return;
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
  }, [workspace, visible, load, refresh]);

  const content = data?.[section].trimEnd() ?? "";
  const lines = useMemo(() => (content ? content.split("\n") : []), [content]);
  const isDiffSection = section !== "status";

  const splitRows = useMemo(
    () =>
      isDiffSection && layout === "split" ? buildSplitRows(lines) : [],
    [isDiffSection, layout, lines],
  );

  const diffStats = useMemo(() => {
    if (!isDiffSection || !lines.length) return null;
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith("+") && !line.startsWith("+++")) added++;
      else if (line.startsWith("-") && !line.startsWith("---")) removed++;
    }
    return added || removed ? { added, removed } : null;
  }, [isDiffSection, lines]);

  const copyContent = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      onCopied?.(t("已复制当前变更内容"));
    } catch {
      // 忽略剪贴板权限错误
    }
  };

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
          <strong>{t("Git 变更")}</strong>
          <small title={workspaceName}>{workspaceName}</small>
        </div>
        <div className="actions">
          {isDiffSection && (
            <>
              <button
                type="button"
                className={`icon-btn ${layout === "split" ? "is-active" : ""}`}
                title={
                  layout === "split" ? t("切换为统一单栏 Diff") : t("切换为双栏对比 Diff")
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

      {pending ? (
        <p className="muted git-empty-state" role="status">
          {t("正在读取 Git 变更…")}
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
          {section === "status"
            ? t("文件")
            : section === "staged"
              ? t("已暂存")
              : t("未暂存")}
          {t("变更")}
        </p>
      )}
    </aside>
  );
}
