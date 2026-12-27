import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  matchFileExtColor,
  type Command,
  type WorkspaceGitCommitDetails,
  type WorkspaceGitHistoryCommit,
  type WorkspaceGitHistoryRef,
  type WorkspaceGitHistoryResult,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  GitBranchIcon,
  SearchIcon,
} from "../icons";

const ROW_HEIGHT = 28;
const LANE_SPACING = 14;
const PAD_LEFT = 14;
const MAX_LANES = 4;

const LANE_COLORS = [
  "var(--git-graph-lane-0, #58a6ff)",
  "var(--git-graph-lane-1, #a371f7)",
  "var(--git-graph-lane-2, #3fb950)",
  "var(--git-graph-lane-3, #d29922)",
  "var(--git-graph-lane-4, #39c5cf)",
  "var(--git-graph-lane-5, #f778ba)",
  "var(--git-graph-lane-6, #ff9640)",
] as const;

function laneColor(index: number): string {
  const n = LANE_COLORS.length;
  return LANE_COLORS[((index % n) + n) % n];
}

interface GraphEdge {
  fromCol: number;
  toCol: number;
  color: number;
}

interface GraphRowLayout {
  oid: string;
  col: number;
  color: number;
  isMerge: boolean;
  passThrough: { col: number; color: number }[];
  inEdges: GraphEdge[];
  outEdges: GraphEdge[];
}

/** 轻量多泳道 DAG 布局算法（对照 Kettu git-history-graph.ts） */
function computeGraphLayout(
  commits: readonly WorkspaceGitHistoryCommit[],
  linear: boolean,
): { rows: GraphRowLayout[]; laneCount: number } {
  if (commits.length === 0) return { rows: [], laneCount: 1 };

  if (linear) {
    const rows: GraphRowLayout[] = commits.map((c, idx) => ({
      oid: c.oid,
      col: 0,
      color: 0,
      isMerge: c.parents.length > 1,
      passThrough: [],
      inEdges: idx > 0 ? [{ fromCol: 0, toCol: 0, color: 0 }] : [],
      outEdges:
        idx < commits.length - 1 ? [{ fromCol: 0, toCol: 0, color: 0 }] : [],
    }));
    return { rows, laneCount: 1 };
  }

  interface Slot {
    oid: string;
    color: number;
  }
  const slots: (Slot | null)[] = [];
  let nextColor = 1;
  let maxLanes = 1;
  const rows: GraphRowLayout[] = [];

  const allocColor = (col: number): number => {
    if (col === 0) return 0;
    const c = nextColor;
    nextColor = (nextColor % (LANE_COLORS.length - 1)) + 1;
    return c;
  };

  const findFreeCol = (): number => {
    for (let i = 0; i < MAX_LANES - 1; i++) {
      if (!slots[i]) return i;
    }
    return MAX_LANES - 1;
  };

  for (const commit of commits) {
    // 找到期待当前 commit 的所有槽位
    const matchingCols: number[] = [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i]?.oid === commit.oid) matchingCols.push(i);
    }

    let col: number;
    let color: number;
    if (matchingCols.length > 0) {
      col = matchingCols[0];
      color = slots[col]!.color;
    } else {
      col = findFreeCol();
      color = allocColor(col);
    }

    const inEdges: GraphEdge[] = matchingCols.map((mc) => ({
      fromCol: mc,
      toCol: col,
      color: slots[mc]!.color,
    }));

    // 清空已汇入的槽位
    for (const mc of matchingCols) {
      slots[mc] = null;
    }

    // 记录贯穿线
    const passThrough: { col: number; color: number }[] = [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i] && i !== col) {
        passThrough.push({ col: i, color: slots[i]!.color });
      }
    }

    // 为每个 parent 分配下行槽位
    const outEdges: GraphEdge[] = [];
    const parents = commit.parents;
    parents.forEach((parentOid, pIdx) => {
      // 检查是否已有其他槽位在等该 parent
      const existingCol = slots.findIndex((s) => s?.oid === parentOid);
      if (existingCol >= 0) {
        outEdges.push({
          fromCol: col,
          toCol: existingCol,
          color: pIdx === 0 ? color : slots[existingCol]!.color,
        });
        return;
      }
      if (pIdx === 0 && !slots[col]) {
        slots[col] = { oid: parentOid, color };
        outEdges.push({ fromCol: col, toCol: col, color });
      } else {
        const targetCol = findFreeCol();
        const targetColor = allocColor(targetCol);
        slots[targetCol] = { oid: parentOid, color: targetColor };
        outEdges.push({ fromCol: col, toCol: targetCol, color: targetColor });
      }
    });

    while (slots.length > 0 && !slots[slots.length - 1]) {
      slots.pop();
    }

    const rowLanes = Math.max(
      col + 1,
      slots.length,
      ...inEdges.map((e) => Math.max(e.fromCol, e.toCol) + 1),
      ...outEdges.map((e) => Math.max(e.fromCol, e.toCol) + 1),
    );
    if (rowLanes > maxLanes) maxLanes = Math.min(MAX_LANES, rowLanes);

    rows.push({
      oid: commit.oid,
      col,
      color,
      isMerge: parents.length > 1,
      passThrough,
      inEdges,
      outEdges,
    });
  }

  return { rows, laneCount: maxLanes };
}

function formatRelativeTime(timestampMs: number): string {
  if (!timestampMs) return "";
  const now = Date.now();
  const diffSec = Math.max(0, Math.floor((now - timestampMs) / 1000));
  if (diffSec < 60) return t("刚刚");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("{p0} 分钟前", { p0: diffMin });
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return t("{p0} 小时前", { p0: diffHour });
  const d = new Date(timestampMs);
  const today = new Date();
  const yesterday = new Date(
    today.getFullYear(),
    today.getMonth(),
    today.getDate() - 1,
  );
  if (
    d.getFullYear() === yesterday.getFullYear() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getDate() === yesterday.getDate()
  ) {
    return t("昨天");
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  if (d.getFullYear() === today.getFullYear()) {
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatFullTime(timestampMs: number): string {
  if (!timestampMs) return "";
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function pickVisibleRefs(
  refs: readonly WorkspaceGitHistoryRef[],
  scope: "branch" | "all",
): WorkspaceGitHistoryRef[] {
  if (refs.length === 0) return [];
  const filtered = refs.filter((r) => {
    // 在「此分支」视图中隐藏当前分支自身的本地/远程指针以保持视觉简洁（对照 Kettu 截图）
    if (scope === "branch" && r.current) return false;
    if (scope === "branch" && r.kind === "remote" && r.label.endsWith("/HEAD")) {
      return false;
    }
    return true;
  });
  // 优先展示本地分支和标签，其次远程分支
  const rank = (k: WorkspaceGitHistoryRef["kind"]) =>
    k === "local" ? 0 : k === "tag" ? 1 : k === "remote" ? 2 : 3;
  return [...filtered].sort((a, b) => rank(a.kind) - rank(b.kind)).slice(0, 2);
}

function CommitGraphCell({
  layout,
  laneCount,
  isHead,
  onRemote,
  isFirstRow,
  hasWipAbove,
}: {
  layout: GraphRowLayout;
  laneCount: number;
  isHead: boolean;
  onRemote: boolean;
  isFirstRow: boolean;
  hasWipAbove: boolean;
}) {
  const width = PAD_LEFT * 2 + Math.max(0, laneCount - 1) * LANE_SPACING;
  const xOf = (c: number) => PAD_LEFT + c * LANE_SPACING;
  const cx = xOf(layout.col);
  const cy = ROW_HEIGHT / 2;
  const color = laneColor(layout.color);

  const curvePath = (x1: number, y1: number, x2: number, y2: number) => {
    if (x1 === x2) return `M ${x1} ${y1} L ${x2} ${y2}`;
    const midY = (y1 + y2) / 2;
    return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
  };

  return (
    <svg
      className="git-hist-svg"
      width={width}
      height={ROW_HEIGHT}
      viewBox={`0 0 ${width} ${ROW_HEIGHT}`}
      aria-hidden="true"
    >
      {/* 贯穿泳道 */}
      {layout.passThrough.map((pt) => (
        <line
          key={`pt-${pt.col}`}
          x1={xOf(pt.col)}
          y1={0}
          x2={xOf(pt.col)}
          y2={ROW_HEIGHT}
          stroke={laneColor(pt.color)}
          strokeWidth={1.6}
        />
      ))}

      {/* 来自上方未提交更改的虚线 */}
      {isFirstRow && hasWipAbove && (
        <line
          x1={cx}
          y1={0}
          x2={cx}
          y2={cy}
          stroke={color}
          strokeWidth={1.6}
          strokeDasharray="2.5 2.5"
        />
      )}

      {/* 上半入边 */}
      {layout.inEdges.map((e, i) => (
        <path
          key={`in-${i}`}
          d={curvePath(xOf(e.fromCol), 0, xOf(e.toCol), cy)}
          fill="none"
          stroke={laneColor(e.color)}
          strokeWidth={1.6}
        />
      ))}

      {/* 下半出边 */}
      {layout.outEdges.map((e, i) => (
        <path
          key={`out-${i}`}
          d={curvePath(xOf(e.fromCol), cy, xOf(e.toCol), ROW_HEIGHT)}
          fill="none"
          stroke={laneColor(e.color)}
          strokeWidth={1.6}
        />
      ))}

      {/* HEAD 外光环 */}
      {isHead && (
        <>
          <circle cx={cx} cy={cy} r={7.2} fill="var(--bg-surface, #16181d)" />
          <circle cx={cx} cy={cy} r={7.2} fill={color} fillOpacity={0.22} />
        </>
      )}

      {/* 节点圆点：Merge 双环 / 未推送空心环 / 已推送实心圆 */}
      {layout.isMerge ? (
        <>
          <circle
            cx={cx}
            cy={cy}
            r={4.2}
            fill="var(--bg-surface, #16181d)"
            stroke={color}
            strokeWidth={1.6}
          />
          <circle cx={cx} cy={cy} r={1.8} fill={color} />
        </>
      ) : !onRemote ? (
        <circle
          cx={cx}
          cy={cy}
          r={3.8}
          fill="var(--bg-surface, #16181d)"
          stroke={color}
          strokeWidth={1.75}
        />
      ) : (
        <circle cx={cx} cy={cy} r={4.1} fill={color} />
      )}
    </svg>
  );
}

export function GitHistoryView({
  workspace,
  repo,
  scope,
  searchOpen,
  refreshSignal,
  uncommittedCount,
  load,
  onOpenChanges,
  onCopied,
}: {
  workspace: string;
  repo: string;
  scope: "branch" | "all";
  searchOpen: boolean;
  refreshSignal: number;
  uncommittedCount: number;
  load: <T>(command: Command) => Promise<T>;
  onOpenChanges: () => void;
  onCopied?: (msg: string) => void;
}) {
  useLocale();
  const [queryInput, setQueryInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [commits, setCommits] = useState<WorkspaceGitHistoryCommit[]>([]);
  const [headOid, setHeadOid] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextSkip, setNextSkip] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  // 展开的提交详情与单文件 diff
  const [expandedOid, setExpandedOid] = useState<string | null>(null);
  const [detailsCache, setDetailsCache] = useState<
    Record<string, WorkspaceGitCommitDetails>
  >({});
  const [detailsLoading, setDetailsLoading] = useState<string | null>(null);
  const [activeDiffFile, setActiveDiffFile] = useState<{
    oid: string;
    path: string;
    diff: string;
    loading: boolean;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    } else {
      setQueryInput("");
      setDebouncedQuery("");
    }
  }, [searchOpen]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(queryInput.trim());
    }, 240);
    return () => window.clearTimeout(timer);
  }, [queryInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setExpandedOid(null);
    setActiveDiffFile(null);
    void load<WorkspaceGitHistoryResult>({
      method: "workspace.git.history",
      workspace,
      repo: repo || ".",
      scope,
      query: debouncedQuery || undefined,
      limit: 60,
      skip: 0,
    })
      .then((res) => {
        if (!active) return;
        setCommits(res.commits);
        setHeadOid(res.headOid);
        setHasMore(res.hasMore);
        setNextSkip(res.nextSkip);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, repo, scope, debouncedQuery, refreshSignal, load]);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    try {
      const res = await load<WorkspaceGitHistoryResult>({
        method: "workspace.git.history",
        workspace,
        repo: repo || ".",
        scope,
        query: debouncedQuery || undefined,
        limit: 60,
        skip: nextSkip,
      });
      setCommits((prev) => {
        const seen = new Set(prev.map((c) => c.oid));
        const extra = res.commits.filter((c) => !seen.has(c.oid));
        return [...prev, ...extra];
      });
      setHasMore(res.hasMore);
      setNextSkip(res.nextSkip);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, load, workspace, repo, scope, debouncedQuery, nextSkip]);

  const toggleExpand = useCallback(
    async (oid: string) => {
      if (expandedOid === oid) {
        setExpandedOid(null);
        setActiveDiffFile(null);
        return;
      }
      setExpandedOid(oid);
      setActiveDiffFile(null);
      if (detailsCache[oid]) return;
      setDetailsLoading(oid);
      try {
        const detail = await load<WorkspaceGitCommitDetails>({
          method: "workspace.git.commitDetails",
          workspace,
          repo: repo || ".",
          oid,
        });
        setDetailsCache((prev) => ({ ...prev, [oid]: detail }));
      } catch {
        // 详情失败静默回退到行内基础信息
      } finally {
        setDetailsLoading((cur) => (cur === oid ? null : cur));
      }
    },
    [expandedOid, detailsCache, load, workspace, repo],
  );

  const toggleFileDiff = useCallback(
    async (oid: string, filePath: string) => {
      if (activeDiffFile?.oid === oid && activeDiffFile.path === filePath) {
        setActiveDiffFile(null);
        return;
      }
      setActiveDiffFile({ oid, path: filePath, diff: "", loading: true });
      try {
        const detail = await load<WorkspaceGitCommitDetails>({
          method: "workspace.git.commitDetails",
          workspace,
          repo: repo || ".",
          oid,
          filePath,
        });
        setActiveDiffFile({
          oid,
          path: filePath,
          diff: detail.diff ?? "",
          loading: false,
        });
      } catch {
        setActiveDiffFile({
          oid,
          path: filePath,
          diff: "",
          loading: false,
        });
      }
    },
    [activeDiffFile, load, workspace, repo],
  );

  const copyHash = async (oid: string) => {
    try {
      await navigator.clipboard.writeText(oid);
      onCopied?.(t("已复制提交哈希 {p0}", { p0: oid.slice(0, 7) }));
    } catch {
      // 忽略
    }
  };

  const linear = scope === "branch" || Boolean(debouncedQuery);
  const { rows: graphRows, laneCount } = useMemo(
    () => computeGraphLayout(commits, linear),
    [commits, linear],
  );
  const showWip = uncommittedCount > 0 && !debouncedQuery && commits.length > 0;
  const graphWidth = PAD_LEFT * 2 + Math.max(0, laneCount - 1) * LANE_SPACING;

  return (
    <div className="git-hist-root">
      {searchOpen && (
        <div className="git-hist-search-bar">
          <SearchIcon size={13} />
          <input
            ref={searchInputRef}
            type="text"
            className="git-hist-search-input"
            placeholder={t("搜索提交信息、作者或哈希…")}
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
          />
          {queryInput && (
            <button
              type="button"
              className="git-hist-search-clear"
              aria-label={t("清空搜索")}
              onClick={() => {
                setQueryInput("");
                setDebouncedQuery("");
              }}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>
      )}

      {loading ? (
        <p className="muted git-empty-state" role="status">
          {t("正在加载提交历史…")}
        </p>
      ) : error ? (
        <p className="error git-empty-state" role="alert">
          {error}
        </p>
      ) : commits.length === 0 ? (
        <p className="muted git-empty-state">
          {debouncedQuery ? t("未找到匹配的提交记录") : t("暂无提交历史")}
        </p>
      ) : (
        <div className="git-hist-list" role="listbox" aria-label={t("提交历史")}>
          {showWip && (
            <button
              type="button"
              className="git-hist-row is-wip"
              onClick={onOpenChanges}
            >
              <svg
                className="git-hist-svg"
                width={graphWidth}
                height={ROW_HEIGHT}
                viewBox={`0 0 ${graphWidth} ${ROW_HEIGHT}`}
                aria-hidden="true"
              >
                <line
                  x1={PAD_LEFT}
                  y1={ROW_HEIGHT / 2}
                  x2={PAD_LEFT}
                  y2={ROW_HEIGHT}
                  stroke={laneColor(0)}
                  strokeWidth={1.6}
                  strokeDasharray="2.5 2.5"
                />
                <circle
                  cx={PAD_LEFT}
                  cy={ROW_HEIGHT / 2}
                  r={4.1}
                  fill="var(--bg-surface, #16181d)"
                  stroke={laneColor(0)}
                  strokeWidth={1.5}
                  strokeDasharray="2.2 2.2"
                />
              </svg>
              <span className="git-hist-subject is-wip-label">
                {t("未提交更改（{p0} 个文件）", { p0: uncommittedCount })}
              </span>
              <span className="git-hist-time">{t("工作区")}</span>
            </button>
          )}

          {commits.map((commit, idx) => {
            const layout = graphRows[idx];
            const isHead = headOid !== null && commit.oid === headOid;
            const isExpanded = expandedOid === commit.oid;
            const visibleRefs = pickVisibleRefs(commit.refs, scope);
            const detail = detailsCache[commit.oid];
            const isDetailLoading = detailsLoading === commit.oid;

            return (
              <div
                key={commit.oid}
                className={`git-hist-item ${isExpanded ? "is-expanded" : ""}`}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={isExpanded}
                  className={`git-hist-row ${isExpanded ? "is-selected" : ""}`}
                  onClick={() => void toggleExpand(commit.oid)}
                >
                  {layout && (
                    <CommitGraphCell
                      layout={layout}
                      laneCount={laneCount}
                      isHead={isHead}
                      onRemote={commit.onRemote}
                      isFirstRow={idx === 0}
                      hasWipAbove={showWip}
                    />
                  )}
                  <span className="git-hist-subject" title={commit.subject}>
                    {commit.subject || t("（无提交说明）")}
                  </span>
                  {visibleRefs.length > 0 && (
                    <span className="git-hist-refs">
                      {visibleRefs.map((ref) => (
                        <span
                          key={ref.name}
                          className={`git-hist-ref is-${ref.kind}`}
                          title={ref.name}
                        >
                          <GitBranchIcon size={10} />
                          <span>{ref.label}</span>
                        </span>
                      ))}
                    </span>
                  )}
                  <span
                    className="git-hist-time"
                    title={formatFullTime(commit.authoredAt)}
                  >
                    {formatRelativeTime(commit.authoredAt)}
                  </span>
                </button>

                {isExpanded && (
                  <div
                    className="git-hist-detail"
                    style={{ paddingLeft: `${graphWidth + 4}px` }}
                  >
                    <div className="git-hist-detail-subject">
                      {detail?.subject ?? commit.subject}
                    </div>
                    {detail?.body && (
                      <pre className="git-hist-detail-body">{detail.body}</pre>
                    )}
                    <div className="git-hist-detail-meta">
                      <span>{commit.authorName}</span>
                      <span>·</span>
                      <span>{formatFullTime(commit.authoredAt)}</span>
                      <button
                        type="button"
                        className="git-hist-hash-btn"
                        title={t("复制完整提交哈希")}
                        onClick={() => void copyHash(commit.oid)}
                      >
                        <code>{commit.shortOid}</code>
                        <CopyIcon size={11} />
                      </button>
                    </div>

                    {isDetailLoading ? (
                      <p className="git-hist-detail-loading">
                        {t("正在读取变更文件…")}
                      </p>
                    ) : detail && detail.files.length > 0 ? (
                      <div className="git-hist-detail-files">
                        {detail.files.map((f) => {
                          const extVisual = matchFileExtColor(f.path);
                          const isDiffOpen =
                            activeDiffFile?.oid === commit.oid &&
                            activeDiffFile.path === f.path;
                          return (
                            <div key={f.path} className="git-hist-file-wrap">
                              <button
                                type="button"
                                className={`git-hist-file-row ${isDiffOpen ? "is-open" : ""}`}
                                onClick={() =>
                                  void toggleFileDiff(commit.oid, f.path)
                                }
                              >
                                {isDiffOpen ? (
                                  <ChevronDownIcon size={11} />
                                ) : (
                                  <ChevronRightIcon size={11} />
                                )}
                                <span
                                  className="git-ext-dot"
                                  style={{
                                    color:
                                      extVisual?.color ??
                                      "var(--text-tertiary)",
                                    borderColor: extVisual
                                      ? `${extVisual.color}44`
                                      : "var(--border-l1)",
                                  }}
                                >
                                  {(extVisual?.label || f.status)
                                    .slice(0, 2)
                                    .toUpperCase()}
                                </span>
                                <span
                                  className="git-hist-file-path"
                                  title={f.path}
                                >
                                  {f.path}
                                </span>
                                <span className="git-file-counts">
                                  {f.added > 0 && (
                                    <span className="git-stat-add">
                                      +{f.added}
                                    </span>
                                  )}
                                  {f.removed > 0 && (
                                    <span className="git-stat-del">
                                      -{f.removed}
                                    </span>
                                  )}
                                </span>
                              </button>
                              {isDiffOpen && (
                                <div className="git-hist-inline-diff">
                                  {activeDiffFile.loading ? (
                                    <div className="git-hist-detail-loading">
                                      {t("正在加载 Diff…")}
                                    </div>
                                  ) : activeDiffFile.diff ? (
                                    <pre>
                                      {activeDiffFile.diff
                                        .split("\n")
                                        .slice(0, 200)
                                        .map((line, lineIdx) => {
                                          const cls =
                                            line.startsWith("+") &&
                                            !line.startsWith("+++")
                                              ? "is-add"
                                              : line.startsWith("-") &&
                                                  !line.startsWith("---")
                                                ? "is-del"
                                                : line.startsWith("@@")
                                                  ? "is-hunk"
                                                  : "";
                                          return (
                                            <div
                                              key={lineIdx}
                                              className={`git-hist-diff-line ${cls}`}
                                            >
                                              {line || " "}
                                            </div>
                                          );
                                        })}
                                    </pre>
                                  ) : (
                                    <div className="git-hist-detail-loading">
                                      {t("无文本 Diff")}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}

          {hasMore && (
            <div className="git-hist-more">
              <button
                type="button"
                className="git-hist-more-btn"
                disabled={loadingMore}
                onClick={() => void loadMore()}
              >
                {loadingMore ? t("加载中…") : t("加载更多提交")}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
