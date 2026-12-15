import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The CRM dashboard's small charts, hand-built on the JewelOS theme variables
 * like the other analytics charts (no chart library, no new colours). Outcome
 * colours never carry meaning alone: "Not bought" is hatched, every chart has
 * a legend with counts, every mark has a text label for screen readers, and
 * the exact numbers are a press away.
 */
const v = (name: string, alpha = 1) => `rgb(var(--color-${name}) / ${alpha})`;
const HATCH = `repeating-linear-gradient(45deg, transparent 0 3px, ${v("task-bg", 0.6)} 3px 5px)`;

export type OutcomeKey = "bought" | "not_bought" | "other";
export const OUTCOME_LABEL: Readonly<Record<OutcomeKey, string>> = { bought: "Bought", not_bought: "Not bought", other: "Other visits" };

export function outcomeStyle(key: OutcomeKey): CSSProperties {
  if (key === "bought") return { backgroundColor: v("success") };
  if (key === "not_bought") return { backgroundColor: v("danger"), backgroundImage: HATCH };
  return { backgroundColor: v("task-text-muted", 0.35) };
}

/** Older open Not Bought visits are darker: one hue, light to dark. */
export function ageStyle(step: number): CSSProperties {
  return { backgroundColor: v("danger", [0.3, 0.5, 0.72, 1][step] ?? 1) };
}

const nf = (value: number) => value.toLocaleString("en-IN");
export const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export function Swatch({ style }: { style: CSSProperties }) {
  return <span aria-hidden className="inline-block size-3 shrink-0 rounded-[3px]" style={style} />;
}

/** A legend row whose entries also open what they count. */
export function LegendRow({ items }: { items: readonly Readonly<{ label: string; value: number; style: CSSProperties; onOpen?: (() => void) | undefined }>[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {items.map((item) => (
        <li key={item.label}>
          {item.onOpen ? (
            <button className="flex items-center gap-1.5 rounded text-task-text-muted hover:text-task-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={item.onOpen} type="button">
              <Swatch style={item.style} />{item.label} <span className="font-semibold tabular-nums text-task-text">{nf(item.value)}</span>
            </button>
          ) : (
            <span className="flex items-center gap-1.5 text-task-text-muted"><Swatch style={item.style} />{item.label} <span className="font-semibold tabular-nums text-task-text">{nf(item.value)}</span></span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * A ring showing one share (for example bought out of decided visits), with
 * the percentage in the middle. The ring is decoration; the caption states it.
 */
export function ShareRing({ percent, label, size = 132 }: { percent: number; label: string; size?: number }) {
  const r = 52, c = 2 * Math.PI * r, dash = (Math.max(0, Math.min(100, percent)) / 100) * c;
  return (
    <div className="relative shrink-0" style={{ height: size, width: size }}>
      <svg aria-hidden className="-rotate-90" height={size} viewBox="0 0 120 120" width={size}>
        <circle cx="60" cy="60" fill="none" r={r} stroke={v("task-border")} strokeWidth="12" />
        <circle cx="60" cy="60" fill="none" r={r} stroke={v("success")} strokeDasharray={`${dash} ${c}`} strokeLinecap="round" strokeWidth="12" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-center">
        <span>
          <span className="block text-3xl font-semibold tabular-nums leading-none text-task-text">{percent}%</span>
          <span className="mt-1 block text-[11px] text-task-text-muted">{label}</span>
        </span>
      </span>
    </div>
  );
}

/** One full-width bar split into parts; each part opens what it counts. */
export function SplitBar({ parts, label, height = "h-4" }: {
  parts: readonly Readonly<{ key: string; label: string; value: number; style: CSSProperties; onOpen?: (() => void) | undefined }>[]; label: string; height?: string;
}) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (total === 0) return <div aria-label={`${label}: none`} className={cn("w-full rounded-full bg-task-muted", height)} role="img" />;
  return (
    <div aria-label={`${label}: ${parts.map((part) => `${part.label} ${part.value}`).join(", ")}`} className={cn("flex w-full gap-[2px] overflow-hidden rounded-full", height)} role="group">
      {parts.filter((part) => part.value > 0).map((part) => {
        const body = { flexGrow: part.value, flexBasis: 0, ...part.style } as CSSProperties;
        return part.onOpen ? (
          <button aria-label={`${part.label}: ${part.value}. Show the list`} className="min-w-1 transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-gold" key={part.key} onClick={part.onOpen} style={body} title={`${part.label}: ${nf(part.value)} (${share(part.value, total)}%)`} type="button" />
        ) : <span className="min-w-1" key={part.key} style={body} title={`${part.label}: ${nf(part.value)} (${share(part.value, total)}%)`} />;
      })}
    </div>
  );
}

export type TrendPoint = Readonly<{ key: string; label: string; short: string; bought: number; not_bought: number; walkins: number }>;

/**
 * Walk-ins per day (or month) as stacked columns: bought, not bought and the
 * rest. Hovering a column shows its numbers; pressing it narrows the whole
 * dashboard to that day or month.
 */
export function TrendColumns({ points, onPick, height = 168 }: { points: readonly TrendPoint[]; onPick: (point: TrendPoint) => void; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const max = Math.max(1, ...points.map((point) => point.walkins));
  const step = niceStep(max);
  const top = Math.ceil(max / step) * step;
  const ticks = Array.from({ length: top / step + 1 }, (_, at) => at * step);
  const shown = hover === null ? null : points[hover];
  const labelEvery = Math.max(1, Math.ceil(points.length / 6));
  return (
    <div className="relative">
      <div className="flex gap-2">
        <div aria-hidden className="relative w-7 shrink-0 text-right text-[10px] tabular-nums text-task-text-muted" style={{ height }}>
          {ticks.map((tick) => <span className="absolute right-0 -translate-y-1/2" key={tick} style={{ bottom: `${(tick / top) * 100}%`, transform: "translateY(50%)" }}>{tick}</span>)}
        </div>
        <div className="relative min-w-0 flex-1">
          <div aria-hidden className="pointer-events-none absolute inset-0">
            {ticks.map((tick) => <span className="absolute inset-x-0 border-t border-task-border/70" key={tick} style={{ bottom: `${(tick / top) * 100}%` }} />)}
          </div>
          <ul aria-describedby={`${id}-hint`} aria-label="Walk-ins over time" className="relative flex items-end gap-0.5" onMouseLeave={() => setHover(null)} style={{ height }}>
            {points.map((point, index) => {
              const other = Math.max(0, point.walkins - point.bought - point.not_bought);
              const h = (point.walkins / top) * 100;
              return (
                <li className="flex h-full min-w-0 flex-1 items-end" key={point.key}>
                  <button aria-label={`${point.label}: ${point.walkins} walk-ins, ${point.bought} bought, ${point.not_bought} not bought. Show only ${point.label}`}
                    className={cn("group flex h-full w-full items-end justify-center rounded-t focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", hover === index && "bg-task-muted/60")}
                    onBlur={() => setHover(null)} onClick={() => onPick(point)} onFocus={() => setHover(index)} onMouseEnter={() => setHover(index)} type="button">
                    <span className="flex w-full max-w-7 flex-col-reverse gap-[2px] overflow-hidden rounded-t-[4px]" style={{ height: `${h}%` }}>
                      {(["bought", "not_bought", "other"] as const).map((key) => {
                        const value = key === "other" ? other : point[key];
                        return value > 0 ? <span className="w-full" key={key} style={{ flexGrow: value, flexBasis: 0, ...outcomeStyle(key) }} /> : null;
                      })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div aria-hidden className="mt-1 flex gap-0.5 text-[10px] text-task-text-muted">
            {points.map((point, index) => <span className="flex min-w-0 flex-1 justify-center whitespace-nowrap" key={point.key}>{index % labelEvery === 0 ? point.short : ""}</span>)}
          </div>
          {shown ? (
            <div aria-hidden className="pointer-events-none absolute -top-2 z-10 min-w-[10rem] -translate-x-1/2 -translate-y-full rounded-lg border border-task-border bg-task-bg px-3 py-2 text-xs shadow-lg"
              style={{ left: `${((hover! + 0.5) / points.length) * 100}%` }}>
              <p className="mb-1 font-semibold text-task-text">{shown.label}</p>
              <p className="flex justify-between gap-3 text-task-text-muted">Walk-ins <span className="font-semibold tabular-nums text-task-text">{shown.walkins}</span></p>
              <p className="flex items-center justify-between gap-3 text-task-text-muted"><span className="flex items-center gap-1.5"><Swatch style={outcomeStyle("bought")} />Bought</span><span className="font-semibold tabular-nums text-task-text">{shown.bought}</span></p>
              <p className="flex items-center justify-between gap-3 text-task-text-muted"><span className="flex items-center gap-1.5"><Swatch style={outcomeStyle("not_bought")} />Not bought</span><span className="font-semibold tabular-nums text-task-text">{shown.not_bought}</span></p>
              <p className="mt-1 text-[11px] text-task-text-muted">Press to show only this {shown.key.length > 7 ? "day" : "month"}</p>
            </div>
          ) : null}
        </div>
      </div>
      <p className="sr-only" id={`${id}-hint`}>Each column is one period; press it to narrow the dashboard to it.</p>
    </div>
  );
}

function niceStep(max: number): number {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  return Math.max(1, (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * power);
}

/** A ranked row: name, its walk-ins split by outcome (scaled to the largest row), and the share bought. */
export function RankRow({ label, walkins, bought, notBought, max, onPick, active, extra }: {
  label: string; walkins: number; bought: number; notBought: number; max: number; onPick?: (() => void) | undefined; active?: boolean; extra?: ReactNode;
}) {
  const other = Math.max(0, walkins - bought - notBought);
  const body = (
    <>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-semibold text-task-text">{label}</span>
        <span className="shrink-0 text-xs tabular-nums text-task-text-muted"><span className="font-semibold text-task-text">{nf(walkins)}</span> walk-ins · {share(bought, bought + notBought)}% bought</span>
      </span>
      <span aria-hidden className="mt-1.5 flex h-2.5 gap-[2px] overflow-hidden rounded-full bg-task-muted" style={{ width: `${Math.max(4, (walkins / Math.max(1, max)) * 100)}%` }}>
        {bought ? <span style={{ flexGrow: bought, flexBasis: 0, ...outcomeStyle("bought") }} /> : null}
        {notBought ? <span style={{ flexGrow: notBought, flexBasis: 0, ...outcomeStyle("not_bought") }} /> : null}
        {other ? <span style={{ flexGrow: other, flexBasis: 0, ...outcomeStyle("other") }} /> : null}
      </span>
      {extra}
    </>
  );
  return onPick ? (
    <button aria-pressed={active} className={cn("block w-full rounded-lg px-3 py-2.5 text-left text-sm transition-colors hover:bg-task-muted/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold motion-reduce:transition-none", active && "bg-gold/10 ring-1 ring-gold/40")}
      onClick={onPick} title={active ? "Showing only this one: press to show everyone" : "Show only this one"} type="button">{body}</button>
  ) : <div className="px-3 py-2.5 text-sm">{body}</div>;
}
