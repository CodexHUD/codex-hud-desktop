import { t, useLocale } from "./i18n";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import type {
  AgentId,
  TokenCounts,
  TokenHistory,
  UsageRange,
} from "@codexhud/contracts";

const number = new Intl.NumberFormat();
const hour = new Intl.DateTimeFormat(undefined, {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
export const tokenFields = [
  { id: "input", label: "输入", optional: false },
  { id: "output", label: "输出", optional: false },
  { id: "cached", label: "缓存读取", optional: false },
  { id: "cacheWrite", label: "缓存写入", optional: true },
  { id: "reasoning", label: "推理", optional: true },
] as const;

export function useTokenHistory(active = true, range: UsageRange = "24h") {
  const [history, setHistory] = useState<TokenHistory | null>();
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await invoke<TokenHistory>("local", {
          command: {
            method: "usage.history",
            ...(range === "24h" ? {} : { range }),
          },
        });
        if (alive) setHistory(data);
      } catch {
        if (alive) setHistory((previous) => previous ?? null);
      } finally {
        if (alive) timer = setTimeout(refresh, 5000);
      }
    }
    void refresh();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [active, range]);
  return history && (history.range ?? "24h") !== range ? undefined : history;
}

export const usageRangeLabel = {
  "24h": "近 24 小时",
  "7d": "近 7 天",
  "30d": "近 30 天",
};

const total = (usage?: TokenCounts) => usage && usage.input + usage.output;
const format = (value?: number) =>
  value === undefined ? "—" : number.format(value);

export function sumTokens(
  values: readonly TokenCounts[],
): TokenCounts | undefined {
  if (!values.length) return undefined;
  return values.reduce<TokenCounts>(
    (sum, value) => ({
      input: sum.input + value.input,
      output: sum.output + value.output,
      cached: sum.cached + value.cached,
      cacheWrite:
        value.cacheWrite === undefined
          ? sum.cacheWrite
          : (sum.cacheWrite ?? 0) + value.cacheWrite,
      reasoning:
        value.reasoning === undefined
          ? sum.reasoning
          : (sum.reasoning ?? 0) + value.reasoning,
    }),
    { input: 0, output: 0, cached: 0 },
  );
}

export function recentAgentTokens(
  history: TokenHistory | null | undefined,
  agent: AgentId,
) {
  return sumTokens(
    history?.buckets.filter((bucket) => bucket.agent === agent) ?? [],
  );
}

function TokenWave({
  values,
  activeIndex,
  color,
  select,
  rangeLabel,
}: {
  values: number[];
  activeIndex?: number;
  color: string;
  select: (index?: number) => void;
  rangeLabel: string;
}) {
  useLocale();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const surface = canvas.current;
    const ctx = surface?.getContext("2d");
    if (!surface || !ctx || values.length < 2) return;
    const { width, height } = surface;
    const maximum = Math.max(1, ...values);
    const floor = height - 6;
    const points = values.map((value, index) => ({
      x: 6 + (index * (width - 12)) / (values.length - 1),
      y: floor - (value / maximum) * (height - 13),
    }));
    ctx.clearRect(0, 0, width, height);
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      const from = points[i - 1];
      const to = points[i];
      const middle = (from.x + to.x) / 2;
      ctx.bezierCurveTo(middle, from.y, middle, to.y, to.x, to.y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.lineTo(points.at(-1)!.x, floor);
    ctx.lineTo(points[0].x, floor);
    ctx.closePath();
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;
    const highlighted =
      activeIndex === undefined ? undefined : points[activeIndex];
    if (highlighted) {
      ctx.beginPath();
      ctx.arc(highlighted.x, highlighted.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [values, activeIndex, color]);
  return (
    <canvas
      ref={canvas}
      width={360}
      height={58}
      className="token-wave"
      role="img"
      aria-label={rangeLabel + t("输入与输出 Token 趋势")}
      onPointerMove={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const portion = Math.min(
          1,
          Math.max(0, (event.clientX - bounds.left) / bounds.width),
        );
        select(Math.round(portion * (values.length - 1)));
      }}
      onPointerLeave={() => select(undefined)}
    />
  );
}

export function TokenActivityCard({
  agent,
  name,
  color,
  totals,
  history,
  className,
  showRangeLabel = true,
  children,
}: {
  agent: AgentId;
  name: string;
  color: string;
  totals?: TokenCounts;
  history?: TokenHistory | null;
  className: string;
  showRangeLabel?: boolean;
  children: ReactNode;
}) {
  useLocale();
  const card = useRef<HTMLElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const tipId = useId();
  const [hovered, setHovered] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const [index, setIndex] = useState<number>();
  const open = hovered || keyboardFocus;
  const { agentBuckets, buckets, values } = useMemo(() => {
    const agentBuckets =
      history?.buckets.filter((bucket) => bucket.agent === agent) ?? [];
    const byStart = new Map(
      agentBuckets.map((bucket) => [bucket.start, bucket]),
    );
    const buckets =
      history && agentBuckets.length
        ? Array.from({ length: history.count }, (_, i) =>
            byStart.get(history.start + i * history.interval),
          )
        : [];
    return {
      agentBuckets,
      buckets,
      values: buckets.map((bucket) => total(bucket) ?? 0),
    };
  }, [agent, history]);
  const recorded = agentBuckets.length > 0;
  const rangeLabel = t(usageRangeLabel[history?.range ?? "24h"]);
  const period =
    index !== undefined && history
      ? history.start + index * history.interval
      : undefined;
  const recent = index !== undefined ? buckets[index] : sumTokens(agentBuckets);

  useLayoutEffect(() => {
    if (!open || !card.current || !tip.current) return;
    const anchor = card.current;
    const tooltip = tip.current;
    const place = () => {
      const bounds = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = tooltip;
      const space = 8;
      const right = window.innerWidth - bounds.right;
      const left =
        right >= width + space
          ? bounds.right + space
          : bounds.left >= width + space
            ? bounds.left - width - space
            : bounds.right - width;
      const top =
        right >= width + space || bounds.left >= width + space
          ? bounds.top
          : bounds.bottom + space + height <= window.innerHeight
            ? bounds.bottom + space
            : bounds.top - height - space;
      tooltip.style.left = `${Math.max(space, Math.min(left, window.innerWidth - width - space))}px`;
      tooltip.style.top = `${Math.max(space, Math.min(top, window.innerHeight - height - space))}px`;
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(anchor);
    sizes.observe(tooltip);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return (
    <section
      ref={card}
      className={className}
      aria-label={name}
      aria-describedby={open ? tipId : undefined}
      tabIndex={0}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={() => {
        setHovered(false);
        setIndex(undefined);
      }}
      onFocus={(event) => {
        if (
          event.target === event.currentTarget &&
          event.currentTarget.matches(":focus-visible")
        )
          setKeyboardFocus(true);
      }}
      onBlur={() => setKeyboardFocus(false)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setKeyboardFocus(false);
          setHovered(false);
          setIndex(undefined);
        }
      }}
    >
      {children}
      <div className="token-trend">
        {recorded ? (
          <>
            {showRangeLabel && <span>{rangeLabel}</span>}
            <TokenWave
              values={values}
              activeIndex={index}
              color={color}
              select={setIndex}
              rangeLabel={rangeLabel}
            />
          </>
        ) : (
          <span>
            {history === undefined
              ? t("读取用量趋势…")
              : history === null
                ? t("暂无法读取近期用量")
                : t("暂无近期用量")}
          </span>
        )}
      </div>
      {open &&
        createPortal(
          <div
            className={`token-tooltip${className === "island-card" ? " island-token-tooltip" : ""}`}
            id={tipId}
            ref={tip}
            role="tooltip"
          >
            <strong>{name} {t("· Token 用量")}</strong>
            <table>
              <thead>
                <tr>
                  <th scope="col" aria-label={t("用量类型")} />
                  <th scope="col">{t("本机累计")}</th>
                  <th scope="col">
                    {period === undefined ? rangeLabel : hour.format(period)}
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{t("总量")}</th>
                  <td>{format(total(totals))}</td>
                  <td>{format(total(recent))}</td>
                </tr>
                {tokenFields
                  .filter(
                    ({ id, optional }) =>
                      !optional ||
                      totals?.[id] !== undefined ||
                      recent?.[id] !== undefined,
                  )
                  .map(({ id, label }) => (
                    <tr key={id}>
                      <th scope="row">{t(label)}</th>
                      <td>{format(totals?.[id])}</td>
                      <td>{format(recent?.[id])}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!recent && (
              <small>
                {period === undefined ? t("暂无近期记录") : t("该时段暂无记录")}
              </small>
            )}
          </div>,
          document.body,
        )}
    </section>
  );
}
