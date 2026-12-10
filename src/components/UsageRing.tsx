import type { ReactNode } from "react";

export type QuotaLevel = "ok" | "warning" | "critical" | "unknown";

/** 根据剩余额度百分比返回语义健康等级（参考 agent-hud-open 阈值与配色语义） */
export function quotaLevel(remaining?: number): QuotaLevel {
  if (remaining === undefined || !Number.isFinite(remaining)) return "unknown";
  if (remaining > 30) return "ok";
  if (remaining > 10) return "warning";
  return "critical";
}

export function levelColorVar(level: QuotaLevel): string {
  switch (level) {
    case "ok":
      return "var(--level-ok)";
    case "warning":
      return "var(--level-warning)";
    case "critical":
      return "var(--level-critical)";
    default:
      return "var(--level-idle)";
  }
}

export interface RingItem {
  percent?: number;
  level?: QuotaLevel;
}

/**
 * 参考 agent-hud-open 的轻量 SVG 环形/同心环额度仪表组件。
 * 支持最多 3 层同心环，默认单环；中心可放置百分比数字或自定义图标。
 */
export function UsageRing({
  items,
  size = 46,
  strokeWidth = 4,
  gap = 2.5,
  label,
  children,
  className = "",
}: {
  items: RingItem[];
  size?: number;
  strokeWidth?: number;
  gap?: number;
  label?: string;
  children?: ReactNode;
  className?: string;
}) {
  const rings = items.length ? items.slice(0, 3) : [{ percent: undefined }];
  const center = size / 2;
  const effectiveStroke =
    rings.length >= 3 ? Math.max(2.4, strokeWidth - 1.2) : rings.length === 2 ? Math.max(2.8, strokeWidth - 0.6) : strokeWidth;

  return (
    <div
      className={`usage-ring ${className}`.trim()}
      style={{ width: size, height: size }}
      role={label ? "img" : undefined}
      aria-label={label}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        aria-hidden="true"
      >
        {rings.map((item, idx) => {
          const radius =
            center - effectiveStroke / 2 - idx * (effectiveStroke + gap);
          if (radius <= 2) return null;
          const circumference = 2 * Math.PI * radius;
          const pct =
            item.percent === undefined
              ? 0
              : Math.max(0, Math.min(100, item.percent));
          const offset = circumference * (1 - pct / 100);
          const level = item.level ?? quotaLevel(item.percent);
          const stroke = levelColorVar(level);
          return (
            <g key={idx} transform={`rotate(-90 ${center} ${center})`}>
              <circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke="var(--meter-track)"
                strokeWidth={effectiveStroke}
              />
              {item.percent !== undefined && (
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={effectiveStroke}
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={offset}
                  className="usage-ring-arc"
                />
              )}
            </g>
          );
        })}
      </svg>
      {children ? <div className="usage-ring-center">{children}</div> : null}
    </div>
  );
}

/** 参考 agent-hud-open 风格的细胶囊额度条，替代原生 <progress> */
export function QuotaBar({
  remaining,
  ariaLabel,
}: {
  remaining: number;
  ariaLabel: string;
}) {
  const clamped = Math.max(0, Math.min(100, remaining));
  const level = quotaLevel(clamped);
  return (
    <div
      className="quota-bar-track"
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <span
        className={`quota-bar-fill level-${level}`}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

/**
 * 参考 agent-hud-open/src/packages/hud/src/geometry.ts 的平滑刘海轮廓 SVG 路径。
 * 顶部左右各外扩 flare 形成自然贴合屏幕上边缘的凹弧，底部为 radius 圆角。
 */
export function islandPath(
  width: number,
  height: number,
  flare: number,
  radius: number,
): string {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const t = Math.max(0, Math.min(flare, w / 2, h / 2));
  const b = Math.max(0, Math.min(radius, (w - t * 2) / 2, h - t));
  return [
    `M0 0`,
    `Q${t} 0 ${t} ${t}`,
    `L${t} ${h - b}`,
    `A${b} ${b} 0 0 0 ${t + b} ${h}`,
    `L${w - t - b} ${h}`,
    `A${b} ${b} 0 0 0 ${w - t} ${h - b}`,
    `L${w - t} ${t}`,
    `Q${w - t} 0 ${w} 0`,
    `Z`,
  ].join(" ");
}
