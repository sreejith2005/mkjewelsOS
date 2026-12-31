import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { initials } from "@/lib/format";
import type { IconType } from "./icons/createIcon";
import { useBackTab } from "@/lib/backStack";

/**
 * The shared pieces of the premium design (docs/design/premium). Presentation only: they draw the values they are
 * given and never make up a number, a trend or a comparison. Text sits on a tint only in that tint's own ink.
 */

export type Tone = "gold" | "green" | "rose" | "amber" | "slate" | "dark";
export const TONE: Readonly<Record<Tone, string>> = {
  gold: "bg-tint-gold text-tint-gold-ink", green: "bg-tint-green text-tint-green-ink", rose: "bg-tint-rose text-tint-rose-ink",
  amber: "bg-tint-amber text-tint-amber-ink", slate: "bg-tint-slate text-tint-slate-ink", dark: "bg-hero text-hero-gold",
};

export function IconTile({ icon: Icon, tone = "slate", size = 44, className }: Readonly<{ icon: IconType; tone?: Tone; size?: number; className?: string | undefined }>) {
  return <span aria-hidden className={cn("grid shrink-0 place-items-center", TONE[tone], className)} style={{ width: size, height: size, borderRadius: Math.round(size * 0.32) }}><Icon size={Math.round(size * 0.54)} weight="duotone" /></span>;
}

const AVATAR_TONES: readonly Tone[] = ["gold", "green", "rose", "amber", "slate"];
/** Initials on a soft colour that stays the same for the same name. The name itself is always written beside it. */
export function Avatar({ name, size = 40, src, tone, className }: Readonly<{ name: string | null | undefined; size?: number; src?: string | null; tone?: Tone; className?: string | undefined }>) {
  const label = name?.trim() || "?";
  const picked = tone ?? AVATAR_TONES[[...label].reduce((sum, letter) => sum + (letter.codePointAt(0) ?? 0), 0) % AVATAR_TONES.length] ?? "slate";
  if (src) return <img alt="" className={cn("shrink-0 rounded-full object-cover", className)} src={src} style={{ width: size, height: size }} />;
  return <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full font-bold", TONE[picked], className)} style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}>{initials(label)}</span>;
}

export function Chip({ children, tone = "slate", icon: Icon, className }: Readonly<{ children: ReactNode; tone?: Tone; icon?: IconType; className?: string | undefined }>) {
  return <span className={cn("inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[3px] text-xs font-semibold leading-4", TONE[tone], className)}>{Icon ? <Icon size={13} weight="fill" /> : null}{children}</span>;
}

/** An on/off switch with a 44px target. */
export function Switch({ checked, label, onChange, disabled = false }: Readonly<{ checked: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }>) {
  return <button aria-checked={checked} aria-label={label} className="grid h-11 w-14 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled} onClick={() => onChange(!checked)} role="switch" type="button">
    <span aria-hidden className={cn("relative block h-7 w-12 rounded-full transition-colors", checked ? "bg-success" : "bg-task-text-muted/40")}><span className={cn("absolute top-1 size-5 rounded-full bg-task-bg transition-all", checked ? "left-6" : "left-1")} /></span></button>;
}

export function Dot({ className }: Readonly<{ className: string }>) {
  return <span aria-hidden className={cn("size-2 shrink-0 rounded-full", className)} />;
}

export type SegPart = Readonly<{ value: number; className: string }>;
/** A bar cut into parts. Its numbers are always written beside it, so it is hidden from screen readers. */
export function SegBar({ parts, height = 8, className }: Readonly<{ parts: readonly SegPart[]; height?: number; className?: string }>) {
  const shown = parts.filter((part) => part.value > 0);
  return <span aria-hidden className={cn("flex w-full gap-0.5 overflow-hidden rounded-full", !shown.length && "bg-tint-slate", className)} style={{ height }}>
    {shown.map((part, index) => <span className={cn("rounded-full transition-[flex-grow] duration-300 motion-reduce:transition-none", part.className)} key={index} style={{ flex: `${part.value} 1 0%`, minWidth: 3 }} />)}
  </span>;
}
/** Done out of all, in gold. */
export function Progress({ done, total, className, height = 8, tone = "bg-gold" }: Readonly<{ done: number; total: number; className?: string; height?: number; tone?: string }>) {
  return <SegBar height={height} parts={[{ value: Math.min(done, total), className: tone }, { value: Math.max(0, total - done), className: "bg-tint-slate" }]} {...(className ? { className } : {})} />;
}

const share = (value: number) => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

export function Ring({ value, size = 112, stroke = 12, className = "stroke-gold", track = "stroke-tint-slate", label, children }: Readonly<{ value: number; size?: number; stroke?: number; className?: string; track?: string; label: string; children?: ReactNode }>) {
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  return <span aria-label={label} className="relative grid shrink-0 place-items-center" role="img" style={{ width: size, height: size }}>
    <svg aria-hidden className="absolute inset-0 -rotate-90" fill="none" height={size} strokeWidth={stroke} viewBox={`0 0 ${size} ${size}`} width={size}>
      <circle className={track} cx={size / 2} cy={size / 2} r={radius} />
      {share(value) > 0 ? <circle className={cn("transition-[stroke-dasharray] duration-500 motion-reduce:transition-none", className)} cx={size / 2} cy={size / 2} r={radius} strokeDasharray={`${length * share(value)} ${length}`} strokeLinecap="round" /> : null}
    </svg>
    <span aria-hidden className="relative text-center">{children}</span>
  </span>;
}

/** Half a ring, for a share of a whole. Its number is written beside it. */
export function Gauge({ value, width = 100, className = "stroke-gold" }: Readonly<{ value: number; width?: number; className?: string }>) {
  const stroke = 13;
  const radius = width / 2 - stroke / 2;
  const length = Math.PI * radius;
  const path = `M${stroke / 2} ${width / 2} A${radius} ${radius} 0 0 1 ${width - stroke / 2} ${width / 2}`;
  return <svg aria-hidden className="shrink-0" fill="none" height={width / 2 + stroke / 2} strokeLinecap="round" strokeWidth={stroke} viewBox={`0 0 ${width} ${width / 2 + stroke / 2}`} width={width}>
    <path className="stroke-tint-slate" d={path} />
    {share(value) > 0 ? <path className={className} d={path} strokeDasharray={`${length * share(value)} ${length * 2}`} /> : null}
  </svg>;
}

export type StatProps = Readonly<{ icon: IconType; tone?: Tone; label: ReactNode; value: ReactNode; sub?: ReactNode; aside?: ReactNode; onClick?: (() => void) | undefined; selected?: boolean; className?: string }>;
/** A number with its icon, name and, on the right, a small drawing. */
export function StatCard({ icon, tone = "slate", label, value, sub, aside, onClick, selected, className }: StatProps) {
  const body = <><span className="min-w-0 flex-1">
    <span className="flex items-center gap-2 text-sm font-semibold text-task-text-muted"><IconTile icon={icon} size={34} tone={tone} /><span className="min-w-0 break-words">{label}</span></span>
    <span className="mt-3 block text-[1.75rem] font-extrabold leading-8 tracking-[-0.02em] tabular-nums text-task-text sm:text-[2rem] sm:leading-[2.375rem]">{value}</span>
    {sub ? <span className="block text-[13px] text-task-text-muted">{sub}</span> : null}
  </span>{aside}</>;
  const classes = cn("ds-card flex w-full items-center justify-between gap-3 px-4 py-4 text-left sm:px-5", selected && "ring-2 ring-inset ring-gold", onClick && "transition-shadow hover:shadow-lift", className);
  return onClick ? <button aria-pressed={selected} className={classes} onClick={onClick} type="button">{body}</button> : <div className={classes}>{body}</div>;
}

/** Icon tile, number, name in one line: the filters above a list. */
export function CountTile({ icon, tone = "slate", value, label, selected = false, onClick, className }: Readonly<{ icon: IconType; tone?: Tone; value: ReactNode; label: ReactNode; selected?: boolean; onClick?: (() => void) | undefined; className?: string }>) {
  const body = <><IconTile icon={icon} size={44} tone={tone} /><span className="min-w-0"><span className="block text-[1.375rem] font-extrabold leading-7 tabular-nums tracking-[-0.02em] text-task-text">{value}</span><span className="block break-words text-[13px] font-semibold leading-[1.125rem] text-task-text-muted">{label}</span></span></>;
  const classes = cn("ds-card flex min-w-0 items-center gap-3 px-3.5 py-3 text-left", selected && "ring-2 ring-inset ring-gold", onClick && "transition-shadow hover:shadow-lift", className);
  return onClick ? <button aria-pressed={selected} className={classes} onClick={onClick} type="button">{body}</button> : <div className={classes}>{body}</div>;
}

export function Card({ title, action, children, className, flush = false, id }: Readonly<{ title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string | undefined; /** The content brings its own side padding. */ flush?: boolean; id?: string }>) {
  return <section className={cn("ds-card min-w-0 py-4", !flush && "px-4 sm:px-5", className)} id={id}>
    {title || action ? <header className={cn("mb-3 flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-2", flush && "px-4 sm:px-5")}><h2 className="min-w-0 break-words text-[1.0625rem] font-extrabold leading-6 tracking-[-0.02em] text-task-text">{title}</h2>{action}</header> : null}
    {children}
  </section>;
}

export function LinkButton({ children, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button className={cn("inline-flex min-h-11 items-center gap-1 rounded-lg text-sm font-semibold text-task-text-muted hover:text-task-text md:min-h-8", className)} type="button" {...props}>{children}</button>;
}

/** Round button with an icon and its name below: Call, WhatsApp, Follow-up, Gift. */
export function RoundAction({ icon: Icon, label, tone = "green", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & Readonly<{ icon: IconType; label: string; tone?: Tone }>) {
  return <button className={cn("flex min-w-0 flex-1 flex-col items-center gap-1.5 rounded-2xl py-1 text-center text-[13px] font-semibold leading-[1.125rem] text-task-text disabled:opacity-50", className)} type="button" {...props}>
    <span aria-hidden className={cn("grid size-[3.25rem] place-items-center rounded-full", TONE[tone])}><Icon size={24} weight="fill" /></span>{label}
  </button>;
}

/** One answer of a few, as a tile: how a call went, how interested a client is. */
export function ChoiceTile({ icon: Icon, label, selected, tone = "green", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & Readonly<{ icon?: IconType | undefined; label: ReactNode; selected: boolean; tone?: Tone }>) {
  return <button aria-pressed={selected} className={cn("flex min-h-11 min-w-0 flex-col items-center justify-center gap-1.5 rounded-2xl px-1.5 py-2.5 text-center text-[13px] font-semibold leading-[1.125rem] transition-colors", selected ? cn(TONE[tone], "ring-2 ring-inset ring-current") : "bg-task-bg text-task-text ring-1 ring-inset ring-task-border hover:bg-task-muted", className)} type="button" {...props}>
    {Icon ? <Icon className={selected ? undefined : "text-task-text-muted"} size={24} weight={selected ? "fill" : "regular"} /> : null}<span className="min-w-0 max-w-full break-words">{label}</span>
  </button>;
}

export function Pills<T extends string>({ label, options, value, onChange, className }: Readonly<{ label: string; options: readonly Readonly<{ value: T; label: string; count?: number | undefined; dot?: string }>[]; value: T; onChange: (value: T) => void; className?: string }>) {
  return <div aria-label={label} className={cn("scroll-x no-scrollbar flex gap-2", className)} role="group">{options.map((option) => {
    const selected = option.value === value;
    return <button aria-pressed={selected} className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-semibold md:min-h-9", selected ? "bg-hero text-hero-text dark:bg-gold dark:text-on-gold" : "bg-task-bg text-task-text ring-1 ring-inset ring-task-border hover:bg-task-muted")} key={option.value} onClick={() => onChange(option.value)} type="button">
      {option.dot ? <Dot className={option.dot} /> : null}{option.label}{option.count === undefined ? null : <span className="tabular-nums">{option.count}</span>}
    </button>;
  })}</div>;
}

export function TimelineRow({ icon, tone = "slate", title, meta, children, last = false }: Readonly<{ icon: IconType; tone?: Tone; title: ReactNode; meta?: ReactNode; children?: ReactNode; last?: boolean }>) {
  return <div className="flex gap-3"><span className="flex shrink-0 flex-col items-center"><IconTile icon={icon} size={38} tone={tone} />{last ? null : <span aria-hidden className="my-1 w-0.5 flex-1 bg-tint-slate" />}</span>
    <div className={cn("min-w-0 flex-1", !last && "pb-3")}><div className="flex justify-between gap-2"><span className="min-w-0 break-words text-[15px] font-bold text-task-text">{title}</span>{meta ? <span className="shrink-0 text-[13px] text-task-text-muted">{meta}</span> : null}</div>{children ? <div className="break-words text-sm text-task-text-muted">{children}</div> : null}</div></div>;
}

export type BarPoint = Readonly<{ label: string; value: number; title?: string }>;
/** Bars with one highlighted: the day chosen or the latest. The values are written over the bars. */
export function BarChart({ points, highlight, height = 150, label, format = (value) => value.toLocaleString("en-IN"), tone = "gold", showAll = true }: Readonly<{ points: readonly BarPoint[]; highlight?: number; height?: number; label: string; format?: (value: number) => string; tone?: "gold" | "green"; showAll?: boolean }>) {
  const top = Math.max(...points.map((point) => point.value), 1);
  const chosen = highlight ?? points.length - 1;
  return <div aria-label={`${label}: ${points.map((point) => `${point.title ?? point.label} ${format(point.value)}`).join(", ")}`} className="flex w-full items-end gap-1 sm:gap-2" role="img" style={{ height }}>
    {points.map((point, index) => <span aria-hidden className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" key={`${point.label}-${index}`} title={`${point.title ?? point.label}: ${format(point.value)}`}>
      <span className={cn("text-xs font-bold tabular-nums", index === chosen ? "text-task-text" : "text-task-text-muted")}>{showAll || index === chosen ? format(point.value) : ""}</span>
      <span className={cn("w-full max-w-[34px] rounded-b rounded-t-lg", index === chosen ? (tone === "gold" ? "bg-gold" : "bg-hero-green") : tone === "gold" ? "bg-chart-gold-soft" : "bg-chart-green-soft")} style={{ height: `${Math.max(point.value ? 3 : 1, (point.value / top) * (height - 46))}px` }} />
      <span className={cn("max-w-full truncate text-xs", index === chosen ? "font-bold text-task-text" : "text-task-text-muted")}>{point.label}</span>
    </span>)}
  </div>;
}

/** Name, bar and number in a row, longest first when the caller sorts them. */
export function HBars({ rows, onSelect }: Readonly<{ rows: readonly Readonly<{ key: string; label: string; value: number; shown?: string }>[]; onSelect?: ((key: string) => void) | undefined }>) {
  const top = Math.max(...rows.map((row) => row.value), 1);
  return <ul className="space-y-0.5">{rows.map((row) => {
    const body = <><span className="min-w-0 break-words text-sm font-semibold text-task-text">{row.label}</span><span aria-hidden className="h-3 rounded-full bg-tint-slate"><span className="block h-3 rounded-full bg-gold" style={{ width: `${(row.value / top) * 100}%` }} /></span><span className="text-right text-sm font-bold tabular-nums text-task-text">{row.shown ?? row.value.toLocaleString("en-IN")}</span></>;
    const grid = "grid w-full grid-cols-[minmax(6.5rem,0.7fr)_minmax(0,1fr)_minmax(2.25rem,auto)] items-center gap-2.5 rounded-lg py-1.5 text-left";
    return <li key={row.key}>{onSelect ? <button className={cn(grid, "min-h-11 hover:bg-task-muted md:min-h-9")} onClick={() => onSelect(row.key)} type="button">{body}</button> : <div className={grid}>{body}</div>}</li>;
  })}</ul>;
}

export type LinePoint = Readonly<{ label: string; value: number; before?: number | null }>;
/** One measure over time, with an optional dotted line for the period before. Point at a day to read it. */
export function AreaChart({ points, label, unit = "%", height = 220, domain, className }: Readonly<{ points: readonly LinePoint[]; label: string; unit?: string; height?: number; /** Lowest and highest value of the axis; the data's own range when left out. */ domain?: readonly [number, number]; className?: string }>) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  // Drawn at its real width, so the words on the axes keep their size on a phone.
  const figure = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(640);
  const drawn = points.length >= 2;
  useEffect(() => {
    const node = figure.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => { if (node.clientWidth) setWidth(Math.max(260, node.clientWidth)); });
    observer.observe(node);
    return () => observer.disconnect();
  }, [drawn]);
  if (!drawn) return null;
  const [left, right, top, bottom] = [40, 16, 34, 26];
  const values = points.flatMap((point) => point.before == null ? [point.value] : [point.value, point.before]);
  const low = domain?.[0] ?? Math.min(0, ...values);
  const high = Math.max(domain?.[1] ?? 0, ...values, low + 1);
  const x = (index: number) => left + (index * (width - left - right)) / (points.length - 1);
  const y = (value: number) => height - bottom - ((value - low) / (high - low)) * (height - top - bottom);
  const line = (list: readonly (readonly [number, number])[]) => list.map(([px, py], index) => {
    if (!index) return `M${px.toFixed(1)} ${py.toFixed(1)}`;
    const [qx, qy] = list[index - 1] as readonly [number, number];
    const mid = (qx + px) / 2;
    return `C${mid.toFixed(1)} ${qy.toFixed(1)} ${mid.toFixed(1)} ${py.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)}`;
  }).join(" ");
  const main = line(points.map((point, index) => [x(index), y(point.value)] as const));
  const before = points.every((point) => point.before != null) ? line(points.map((point, index) => [x(index), y(point.before as number)] as const)) : null;
  const active = hover ?? points.length - 1;
  const chosen = points[active] as LinePoint;
  const text = (value: number) => `${Math.round(value * 10) / 10}${unit}`;
  const step = Math.max(1, Math.ceil(points.length / Math.max(3, Math.floor(width / 85))));
  const follow = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = ((event.clientX - box.left) / box.width) * width;
    setHover(Math.max(0, Math.min(points.length - 1, Math.round(((at - left) / (width - left - right)) * (points.length - 1)))));
  };
  const box = Math.min(Math.max(x(active) - 30, left), width - 60);
  return <figure className={cn("m-0", className)} ref={figure}>
    <svg aria-label={`${label}: ${points.map((point) => `${point.label} ${text(point.value)}`).join(", ")}`} className="block h-auto w-full touch-pan-y" onPointerLeave={() => setHover(null)} onPointerMove={follow} role="img" viewBox={`0 0 ${width} ${height}`}>
      <defs><linearGradient id={id} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="rgb(var(--color-gold))" stopOpacity="0.34" /><stop offset="1" stopColor="rgb(var(--color-gold))" stopOpacity="0" /></linearGradient></defs>
      {[low, (low + high) / 2, high].map((value) => <g key={value}><line className="stroke-task-border" x1={left} x2={width} y1={y(value)} y2={y(value)} /><text className="fill-task-text-muted" fontSize="13" x="0" y={y(value) + 4}>{text(value)}</text></g>)}
      <path d={`${main} L${x(points.length - 1)} ${height - bottom} L${left} ${height - bottom} Z`} fill={`url(#${id})`} />
      {before ? <path className="stroke-task-text-muted" d={before} fill="none" strokeDasharray="3 6" strokeLinecap="round" strokeWidth="2" /> : null}
      <path className="stroke-gold" d={main} fill="none" strokeLinecap="round" strokeWidth="3.5" />
      <circle className="fill-task-bg stroke-gold" cx={x(active)} cy={y(chosen.value)} r="6.5" strokeWidth="4" />
      <rect className="fill-hero" height="26" rx="8" width="60" x={box} y={Math.max(2, y(chosen.value) - 40)} />
      <text className="fill-hero-text font-bold" fontSize="14" textAnchor="middle" x={box + 30} y={Math.max(2, y(chosen.value) - 40) + 18}>{text(chosen.value)}</text>
      {points.map((point, index) => (index % step === 0 && points.length - 1 - index >= step * 0.7) || index === points.length - 1 ? <text className={index === active ? "fill-task-text font-bold" : "fill-task-text-muted"} fontSize="13" key={index} textAnchor={index === points.length - 1 ? "end" : index ? "middle" : "start"} x={x(index)} y={height - 5}>{point.label}</text> : null)}
    </svg>
    {hover !== null ? <figcaption aria-live="off" className="text-[13px] text-task-text-muted">{chosen.label}: <b className="text-task-text">{text(chosen.value)}</b>{chosen.before != null ? `, before ${text(chosen.before)}` : ""}</figcaption> : null}
  </figure>;
}

export function Legend({ items }: Readonly<{ items: readonly Readonly<{ label: string; className: string }>[] }>) {
  return <span className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-task-text-muted">{items.map((item) => <span className="inline-flex items-center gap-1.5" key={item.label}><Dot className={item.className} />{item.label}</span>)}</span>;
}

export function Segmented<T extends string>({ value, options, onChange, label, historyKey }: Readonly<{
  value: T; options: readonly Readonly<{ id: T; label: string; badge?: number }>[]; onChange: (value: T) => void; label: string;
  /** The choice switches the page's view: each switch is one step, so Back shows the previous view (lib/backStack). */
  historyKey?: string;
}>) {
  const step = useBackTab(historyKey, value, onChange, options.map((option) => option.id));
  const choose = historyKey ? step : onChange;
  return (
    <div aria-label={label} className="no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-tint-slate p-1" role="group">
      {options.map((option) => (
        <button aria-pressed={value === option.id} className={cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold", value === option.id ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={option.id} onClick={() => choose(option.id)} type="button">
          {option.label}
          {option.badge ? <span className="rounded-full bg-gold px-1.5 text-xs font-bold text-on-gold">{option.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}
