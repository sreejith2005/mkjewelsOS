import { useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The MK Jewels design system's page-level pieces (enterprise UI, 2026-12-08).
 * Layout and component presentation follow the CodeXr "Dashboard v63"
 * reference; every colour is an MK Jewels token (docs/DESIGN_SYSTEM.md).
 * Presentation only: callers pass real values, and these components never
 * invent a number, a trend or a comparison they were not given.
 */

type Icon = ComponentType<{ className?: string }>;

function prefersReducedMotion() {
  return typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * A number that rolls up to its value once, like the reference's odometer. It
 * shows the final value straight away when motion is reduced or the browser
 * cannot tell (tests, old WebViews), so text is never wrong for long.
 */
export function CountUp({ value, format = (n) => n.toLocaleString("en-IN") }: Readonly<{ value: number; format?: (value: number) => string }>) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    if (prefersReducedMotion() || typeof requestAnimationFrame !== "function") { setShown(value); return; }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / 650);
      const eased = 1 - (1 - progress) ** 3;
      const next = origin + (value - origin) * eased;
      setShown(progress === 1 ? value : Number.isInteger(value) ? Math.round(next) : next);
      if (progress < 1) frame = requestAnimationFrame(step);
      else from.current = value;
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return <>{format(shown)}</>;
}

/** Page title block: large title, one line of context, actions on the right. */
export function PageHeader({ actions, children, description, eyebrow, icon: HeaderIcon, title }: Readonly<{
  actions?: ReactNode;
  /** Extra content under the description (tabs, filters). */
  children?: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  icon?: Icon | undefined;
  title: ReactNode;
}>) {
  return (
    <header className="mb-5 duration-300 animate-in fade-in slide-in-from-bottom-1 sm:mb-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-3">
          {HeaderIcon ? <span className="mt-1 hidden size-11 shrink-0 items-center justify-center rounded-2xl bg-gold-sheen text-on-gold shadow-gold sm:flex"><HeaderIcon className="size-5" /></span> : null}
          <div className="min-w-0">
            {eyebrow ? <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-secondary">{eyebrow}</p> : null}
            <h1 className="page-title">{title}</h1>
            {description ? <p className="mt-1 text-sm leading-relaxed text-task-text-muted">{description}</p> : null}
          </div>
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </header>
  );
}

/** A tiny trend line for a KPI card. Draws nothing for fewer than two points. */
export function Sparkline({ className, values }: Readonly<{ className?: string; values: readonly number[] }>) {
  if (values.length < 2) return null;
  const width = 96;
  const height = 32;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const span = max - min || 1;
  const points = values.map((value, index) => [index * (width / (values.length - 1)), height - 3 - ((value - min) / span) * (height - 6)] as const);
  const path = points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const last = points[points.length - 1] as readonly [number, number];
  return (
    <svg aria-hidden className={cn("h-8 w-24 overflow-visible", className)} viewBox={`0 0 ${width} ${height}`}>
      <path className="stroke-current" d={path} fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      <circle className="fill-current" cx={last[0]} cy={last[1]} r="2.75" />
    </svg>
  );
}

/** A circular progress ring for a percentage between 0 and 100. */
/** Sized by the caller's classes (for example `size-28 sm:size-36`); the drawing scales with it. */
export function ProgressRing({ className, label, value }: Readonly<{ className?: string; label?: ReactNode; value: number }>) {
  const size = 132;
  const stroke = 10;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div className={cn("relative size-32 shrink-0", className)}>
      <svg aria-hidden className="size-full -rotate-90" viewBox={`0 0 ${size} ${size}`}>
        <circle className="stroke-current opacity-20" cx={size / 2} cy={size / 2} fill="none" r={radius} strokeWidth={stroke} />
        <circle className="stroke-current transition-[stroke-dashoffset] duration-700 ease-out motion-reduce:transition-none" cx={size / 2} cy={size / 2} fill="none" r={radius} strokeDasharray={circumference} strokeDashoffset={circumference * (1 - clamped / 100)} strokeLinecap="round" strokeWidth={stroke} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[1.75rem] font-semibold leading-none tabular-nums"><CountUp format={(n) => `${Math.round(n)}%`} value={clamped} /></span>
        {label ? <span className="mt-1 text-xs opacity-75">{label}</span> : null}
      </div>
    </div>
  );
}

export type KpiDelta = Readonly<{ value: number; label?: string; better?: "up" | "down" }>;

/**
 * KPI card: icon, optional change chip, large value, title, one line of context
 * and an optional trend. Pass `delta` and `trend` only when real comparison
 * data exists; a card without them is complete as it is.
 */
export function KpiCard({ delta, featured = false, icon: CardIcon, label, onClick, sub, trend, value }: Readonly<{
  delta?: KpiDelta | undefined;
  /** The one highlighted card in a row (gold), as in the reference. */
  featured?: boolean;
  icon: Icon;
  label: ReactNode;
  onClick?: (() => void) | undefined;
  sub?: ReactNode;
  trend?: readonly number[] | undefined;
  value: number | string;
}>) {
  const up = (delta?.value ?? 0) >= 0;
  const good = delta ? (delta.better ?? "up") === (up ? "up" : "down") : true;
  const Body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <span className={cn("flex size-10 items-center justify-center rounded-full", featured ? "bg-on-gold/10 text-on-gold" : "bg-task-muted text-gold-secondary ring-1 ring-task-border")}><CardIcon className="size-[18px]" /></span>
        {delta ? (
          <span className={cn("inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums", featured ? "bg-task-bg/90 text-task-text" : good ? "bg-success/10 text-success" : "bg-task-overdue/10 text-task-overdue")} title={delta.label}>
            {up ? <ArrowUpRight aria-hidden className="size-3" /> : <ArrowDownRight aria-hidden className="size-3" />}{Math.abs(delta.value).toLocaleString("en-IN", { maximumFractionDigits: 1 })}%
            <span className="sr-only">{up ? " up" : " down"}{delta.label ? ` ${delta.label}` : ""}</span>
          </span>
        ) : null}
      </div>
      <p className="mt-4 text-[2rem] font-semibold leading-none tracking-tight tabular-nums">{typeof value === "number" ? <CountUp value={value} /> : value}</p>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{label}</p>
          {sub ? <p className={cn("truncate text-xs", featured ? "text-on-gold/75" : "text-task-text-muted")}>{sub}</p> : null}
        </div>
        {trend ? <Sparkline className={featured ? "text-on-gold" : "text-gold-secondary"} values={trend} /> : null}
      </div>
    </>
  );
  const className = cn(
    "group relative flex min-h-[10.5rem] flex-col rounded-[1.375rem] border p-4 text-left transition-[transform,box-shadow,border-color] duration-200 motion-reduce:transition-none",
    featured ? "border-gold/40 bg-gold-sheen text-on-gold shadow-gold" : "border-task-border bg-task-bg/90 text-task-text shadow-card supports-[backdrop-filter]:backdrop-blur-sm",
    onClick && "hover:-translate-y-0.5 hover:shadow-lift focus-visible:-translate-y-0.5",
  );
  return onClick ? <button className={className} onClick={onClick} type="button">{Body}</button> : <div className={className}>{Body}</div>;
}

/** A quick-action tile: icon, title, one line of context. */
export function ActionTile({ icon: TileIcon, onClick, sub, title }: Readonly<{ icon: Icon; onClick: () => void; sub?: ReactNode; title: ReactNode }>) {
  return (
    <button className="group flex min-h-14 w-full items-center gap-3 rounded-2xl border border-task-border bg-task-bg/90 px-3 py-2.5 text-left shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-gold/40 hover:shadow-lift motion-reduce:transition-none" onClick={onClick} type="button">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-task-muted text-gold-secondary ring-1 ring-task-border"><TileIcon className="size-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-task-text">{title}</span>
        {sub ? <span className="block truncate text-xs text-task-text-muted">{sub}</span> : null}
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-task-text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-gold-secondary" />
    </button>
  );
}

/** Glass card section with a heading row, the reference's panel. */
export function SectionCard({ action, children, className, description, title }: Readonly<{ action?: ReactNode; children: ReactNode; className?: string; description?: ReactNode; title: ReactNode }>) {
  return (
    <section className={cn("overflow-hidden rounded-[1.375rem] border border-task-border bg-task-bg/90 shadow-card supports-[backdrop-filter]:backdrop-blur-sm", className)}>
      <header className="flex items-start justify-between gap-3 px-4 pb-2 pt-4 sm:px-5">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-task-text">{title}</h2>
          {description ? <p className="mt-0.5 text-xs text-task-text-muted">{description}</p> : null}
        </div>
        {action}
      </header>
      <div className="px-4 pb-4 sm:px-5 sm:pb-5">{children}</div>
    </section>
  );
}
