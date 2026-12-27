import { useEffect, useMemo, useRef, useState } from "react";
import {
  formatElapsedZh,
  type GroupMessage,
  type ToolActivity,
} from "@codexhud/contracts";
import { t, useLocale } from "../i18n";

export interface ChatTaskStep {
  id: string;
  title: string;
  status: "completed" | "running" | "failed" | "pending";
  startedAt: number;
  durationMs?: number;
}

function deriveTaskSteps(
  messages: readonly GroupMessage[],
  turnProgress?: { message: string; since: number },
): ChatTaskStep[] {
  // 找到最近一条用户消息之后的所有工具活动作为本轮任务进度
  let lastUserIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") {
      lastUserIdx = i;
      break;
    }
  }
  const slice = lastUserIdx >= 0 ? messages.slice(lastUserIdx + 1) : messages.slice(-12);
  const steps: ChatTaskStep[] = [];
  for (const msg of slice) {
    if (msg.role !== "tool" || !msg.tool) continue;
    const act: ToolActivity = msg.tool;
    steps.push({
      id: msg.id,
      title: act.title || msg.text.split("\n", 1)[0]?.trim() || t("工具执行"),
      status:
        act.status === "completed"
          ? "completed"
          : act.status === "running"
            ? "running"
            : act.status === "failed"
              ? "failed"
              : "pending",
      startedAt: msg.createdAt,
      durationMs: act.durationMs,
    });
  }
  if (turnProgress && !steps.some((s) => s.status === "running")) {
    steps.push({
      id: "__live_progress__",
      title: turnProgress.message,
      status: "running",
      startedAt: turnProgress.since,
    });
  }
  return steps.slice(-12);
}

/**
 * 聊天窗口右上角「任务进度」胶囊与展开浮层（对照 Kettu 右上角红框）。
 */
export function ChatTaskPopover({
  messages,
  turnProgress,
}: {
  messages: readonly GroupMessage[];
  turnProgress?: { message: string; since: number };
}) {
  useLocale();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);

  const steps = useMemo(
    () => deriveTaskSteps(messages, turnProgress),
    [messages, turnProgress],
  );
  const hasRunning = steps.some((s) => s.status === "running");

  useEffect(() => {
    if (!hasRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [hasRunning]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (steps.length === 0) return null;

  const doneCount = steps.filter((s) => s.status === "completed").length;
  const activeStep =
    steps.find((s) => s.status === "running") ?? steps[steps.length - 1];

  return (
    <div className="chat-task-popover-wrap" ref={rootRef}>
      <button
        type="button"
        className={`chat-task-pill ${hasRunning ? "is-running" : ""} ${open ? "is-open" : ""}`}
        aria-expanded={open}
        title={activeStep.title}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          className={`chat-task-dot is-${activeStep.status}`}
          aria-hidden="true"
        />
        <span className="chat-task-pill-title">{activeStep.title}</span>
        <span className="chat-task-pill-count">
          {doneCount}/{steps.length}
        </span>
      </button>

      {open && (
        <div
          className="chat-task-dropdown"
          role="dialog"
          aria-label={t("任务进度")}
        >
          <div className="chat-task-dropdown-head">
            <strong>{t("任务进度")}</strong>
            <div className="chat-task-dropdown-meta">
              <span>{hasRunning ? t("刚刚更新") : t("已同步")}</span>
              <b>
                {doneCount}/{steps.length}
              </b>
            </div>
          </div>

          <ol className="chat-task-timeline">
            {steps.map((step, idx) => {
              const elapsed =
                step.status === "running"
                  ? formatElapsedZh(Math.max(0, now - step.startedAt))
                  : step.durationMs !== undefined
                    ? formatElapsedZh(step.durationMs)
                    : undefined;
              return (
                <li
                  key={step.id}
                  className={`chat-task-step is-${step.status}`}
                >
                  <div className="chat-task-step-rail">
                    <span className={`chat-task-dot is-${step.status}`}>
                      {step.status === "completed"
                        ? "✓"
                        : step.status === "failed"
                          ? "!"
                          : ""}
                    </span>
                    {idx < steps.length - 1 && (
                      <span className="chat-task-step-line" />
                    )}
                  </div>
                  <div className="chat-task-step-body">
                    <span className="chat-task-step-title" title={step.title}>
                      {step.title}
                    </span>
                    <div className="chat-task-step-right">
                      {step.status === "running" && (
                        <span className="chat-task-step-badge is-running">
                          {t("进行中")}
                        </span>
                      )}
                      {step.status === "failed" && (
                        <span className="chat-task-step-badge is-failed">
                          {t("失败")}
                        </span>
                      )}
                      {elapsed && (
                        <span className="chat-task-step-time">{elapsed}</span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </div>
  );
}
