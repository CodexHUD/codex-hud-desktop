import { t, useLocale } from "../i18n";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import type {
  Command,
  Workspace,
  WorkspaceFileEntry,
  WorkspaceFileListing,
  WorkspaceFilePreview,
} from "@codexhud/contracts";
import {
  ChevronRightIcon,
  CloseIcon,
  CopyIcon,
  ExternalWindowIcon,
  FileIcon,
  FolderIcon,
  RefreshIcon,
  SearchIcon,
} from "../icons";

type LoadState<T> = { data?: T; error?: string };
const failure = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const fileSize = new Intl.NumberFormat(undefined, {
  style: "unit",
  unit: "kilobyte",
  maximumFractionDigits: 1,
});

export function ProjectFilesPanel({
  workspace,
  visible,
  load,
  onClose,
  notify,
}: {
  workspace: Workspace;
  visible: boolean;
  load: <T>(command: Command) => Promise<T>;
  onClose: () => void;
  notify: (message: string, tone: "success" | "error") => void;
}) {
  useLocale();
  const [directories, setDirectories] = useState(
    () => new Map<string, LoadState<WorkspaceFileListing>>(),
  );
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<LoadState<WorkspaceFileListing>>({});
  const [selected, setSelected] = useState<WorkspaceFileEntry>();
  const [preview, setPreview] = useState<LoadState<WorkspaceFilePreview>>({});
  const [refresh, setRefresh] = useState(0);
  const pendingDirectories = useRef(new Map<string, symbol>());
  const filter = query.trim();

  const readDirectory = useCallback(
    (path: string) => {
      const token = Symbol();
      pendingDirectories.current.set(path, token);
      setDirectories((current) => new Map(current).set(path, {}));
      const finish = (result: LoadState<WorkspaceFileListing>) => {
        if (pendingDirectories.current.get(path) !== token) return;
        pendingDirectories.current.delete(path);
        setDirectories((current) => new Map(current).set(path, result));
      };
      void load<WorkspaceFileListing>({
        method: "workspace.files",
        workspace: workspace.id,
        path,
      }).then(
        (data) => finish({ data }),
        (error) => finish({ error: failure(error) }),
      );
    },
    [load, workspace.id],
  );

  useEffect(() => {
    if (visible && !directories.has("")) readDirectory("");
  }, [directories, readDirectory, visible]);

  useEffect(() => () => pendingDirectories.current.clear(), []);

  useEffect(() => {
    if (!filter || !visible) return;
    let current = true;
    setSearch({});
    const timer = setTimeout(() => {
      void load<WorkspaceFileListing>({
        method: "workspace.files",
        workspace: workspace.id,
        query: filter,
      }).then(
        (data) => {
          if (current) setSearch({ data });
        },
        (error) => {
          if (current) setSearch({ error: failure(error) });
        },
      );
    }, 200);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [filter, load, refresh, visible, workspace.id]);

  useEffect(() => {
    if (!visible || !selected) return;
    let current = true;
    setPreview({});
    void load<WorkspaceFilePreview>({
      method: "workspace.file",
      workspace: workspace.id,
      path: selected.path,
    }).then(
      (data) => {
        if (current) setPreview({ data });
      },
      (error) => {
        if (current) setPreview({ error: failure(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [load, refresh, selected, visible, workspace.id]);

  function refreshFiles() {
    readDirectory("");
    for (const path of expanded) readDirectory(path);
    setRefresh((value) => value + 1);
  }

  function openEntry(entry: WorkspaceFileEntry) {
    if (entry.kind !== "directory") {
      if (entry.path !== selected?.path) {
        setPreview({});
        setSelected(entry);
      }
      return;
    }
    const next = new Set(expanded);
    if (filter) {
      const parts = entry.path.split("/");
      for (let depth = 1; depth <= parts.length; depth++) {
        const path = parts.slice(0, depth).join("/");
        next.add(path);
        if (!directories.has(path)) readDirectory(path);
      }
      setQuery("");
    } else if (next.has(entry.path)) next.delete(entry.path);
    else {
      next.add(entry.path);
      if (!directories.get(entry.path)?.data) readDirectory(entry.path);
    }
    setExpanded(next);
  }

  function renderListing(
    listing: LoadState<WorkspaceFileListing> | undefined,
    depth: number,
    searching = false,
  ) {
    const style = { "--file-depth": depth } as CSSProperties;
    if (listing?.error)
      return (
        <span
          className="file-panel-notice is-error"
          style={style}
          role="status"
        >
          {listing.error}
        </span>
      );
    if (!listing?.data)
      return (
        <span className="file-panel-notice" style={style} role="status">
          {searching ? t("正在搜索…") : t("正在读取…")}
        </span>
      );
    const { entries, limited } = listing.data;
    if (!entries.length)
      return (
        <span className="file-panel-notice" style={style}>
          {searching ? t("没有匹配的文件") : t("空目录")}
        </span>
      );
    return (
      <>
        {entries.map((entry) => {
          const directory = entry.kind === "directory";
          const open = directory && !searching && expanded.has(entry.path);
          return (
            <div key={entry.path}>
              <button
                type="button"
                className={`file-panel-row${selected?.path === entry.path ? " is-selected" : ""}`}
                title={entry.path}
                aria-expanded={!searching && directory ? open : undefined}
                aria-current={
                  selected?.path === entry.path ? "true" : undefined
                }
                style={style}
                onClick={() => openEntry(entry)}
              >
                <span className="file-panel-chevron" aria-hidden="true">
                  {directory && !searching && (
                    <ChevronRightIcon
                      size={11}
                      className={open ? "is-open" : ""}
                    />
                  )}
                </span>
                {directory ? (
                  <FolderIcon size={14} className="file-panel-folder" />
                ) : entry.kind === "link" ? (
                  <ExternalWindowIcon size={13} />
                ) : (
                  <FileIcon size={14} />
                )}
                <span className="file-panel-name">{entry.name}</span>
                {searching && entry.path !== entry.name && (
                  <small>{entry.path.slice(0, -entry.name.length - 1)}</small>
                )}
              </button>
              {open && renderListing(directories.get(entry.path), depth + 1)}
            </div>
          );
        })}
        {limited && (
          <span className="file-panel-notice" style={style}>
            {searching
              ? t("只显示部分结果，请缩小搜索范围。")
              : t("只显示目录中的前 1,500 项。")}
          </span>
        )}
      </>
    );
  }

  const file = preview.data;
  const lineNumbers =
    file?.kind === "text" && file.text
      ? Array.from(
          { length: file.text.split("\n").length },
          (_, index) => index + 1,
        ).join("\n")
      : undefined;

  return (
    <section className="project-files" aria-label={t("项目文件")} hidden={!visible}>
      <header className="project-files-header">
        <FolderIcon size={14} />
        <strong>{t("项目文件")}</strong>
        <span title={workspace.path}>{workspace.name}</span>
        <button
          type="button"
          className="icon-btn"
          title={t("刷新文件")}
          aria-label={t("刷新文件")}
          onClick={refreshFiles}
        >
          <RefreshIcon size={14} />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t("收起文件侧栏")}
          aria-label={t("收起文件侧栏")}
          onClick={onClose}
        >
          <CloseIcon size={14} />
        </button>
      </header>
      <label className="file-panel-search">
        <SearchIcon size={14} />
        <input
          type="search"
          aria-label={t("搜索项目文件")}
          placeholder={t("搜索文件名或路径")}
          maxLength={256}
          value={query}
          onChange={(event) => {
            setSearch({});
            setQuery(event.target.value);
          }}
        />
      </label>
      <div className="file-panel-tree" aria-label={t("文件列表")}>
        {renderListing(filter ? search : directories.get(""), 0, !!filter)}
      </div>
      {selected && (
        <section className="file-panel-preview" aria-label={t("文件预览")}>
          <header className="file-panel-preview-bar">
            <strong title={selected.path}>{selected.name}</strong>
            {file && <small>{fileSize.format(file.size / 1024)}</small>}
            <button
              type="button"
              className="icon-btn"
              title={t("复制相对路径")}
              aria-label={t("复制相对路径")}
              onClick={() => {
                void navigator.clipboard.writeText(selected.path).then(
                  () => notify(t("已复制相对路径"), "success"),
                  (error) => notify(failure(error), "error"),
                );
              }}
            >
              <CopyIcon size={13} />
            </button>
            {file && (
              <button
                type="button"
                className="icon-btn"
                title={t("在文件管理器中显示")}
                aria-label={t("在文件管理器中显示")}
                onClick={() => {
                  void invoke("reveal_workspace_file", {
                    path: file.fullPath,
                  }).catch((error) => notify(failure(error), "error"));
                }}
              >
                <ExternalWindowIcon size={13} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn"
              title={t("关闭文件预览")}
              aria-label={t("关闭文件预览")}
              onClick={() => setSelected(undefined)}
            >
              <CloseIcon size={13} />
            </button>
          </header>
          <div className="file-panel-preview-body">
            {preview.error ? (
              <p className="file-panel-notice is-error" role="status">
                {preview.error}
              </p>
            ) : !file ? (
              <p className="file-panel-notice" role="status">
                {t("正在载入预览…")}
              </p>
            ) : file.kind === "image" ? (
              <img alt={selected.name} src={file.dataUrl} />
            ) : file.kind === "text" && file.text ? (
              <div className="file-panel-code">
                <pre aria-hidden="true">{lineNumbers}</pre>
                <pre>{file.text}</pre>
              </div>
            ) : (
              <p className="file-panel-notice">
                {file.kind === "text" ? t("空文件") : t("此文件无法在侧栏预览。")}
              </p>
            )}
            {file?.kind === "text" && file.truncated && (
              <p className="file-panel-notice">{t("只预览文件的前 128 KB。")}</p>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
