import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type ChartLine = Readonly<{ name: string; values: readonly (number | null)[]; /** A stroke colour class. */ className: string; dashed?: boolean }>;

/** Bars for how many, lines for how well, over time. A line passes over a day without chats; only real days get a dot. */
export function ComboChart({ label, labels, bars, barName = "Chats", lines, domain, format = String, height = 230 }: {
  label: string; labels: readonly string[]; bars?: readonly number[]; barName?: string; lines: readonly ChartLine[]; domain?: readonly [number, number]; format?: (value: number) => string; height?: number;
}) {
  const figure = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(640);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const node = figure.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    // Drawn at its real width, so the words keep their size on a phone.
    const observer = new ResizeObserver(() => { if (node.clientWidth) setWidth(Math.max(260, node.clientWidth)); });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const [left, right, top, bottom] = [44, 10, 18, 24];
  const known = lines.flatMap((line) => line.values.filter((value): value is number => value !== null));
  const low = domain?.[0] ?? 0; const high = Math.max(domain?.[1] ?? 0, ...known, low + 1);
  const slot = (width - left - right) / Math.max(labels.length, 1);
  const x = (index: number) => left + slot * (index + 0.5);
  const y = (value: number) => height - bottom - ((value - low) / (high - low)) * (height - top - bottom);
  const topBar = Math.max(1, ...(bars ?? []));
  // Bars take the lower part, so a line above them stays readable.
  const tall = (value: number) => (value / topBar) * (height - top - bottom) * (lines.length ? 0.55 : 0.9);
  const path = (values: readonly (number | null)[]) => values.flatMap((value, index) => (value === null ? [] : [`${x(index).toFixed(1)} ${y(value).toFixed(1)}`])).join("L").replace(/^(?=.)/, "M");
  const step = Math.max(1, Math.ceil(labels.length / Math.max(3, Math.floor(width / 72))));
  const words = (index: number) => [...(bars ? [`${barName} ${bars[index] ?? 0}`] : []), ...lines.flatMap((line) => (line.values[index] == null ? [] : [`${line.name} ${format(line.values[index] as number)}`]))].join(", ") || "Nothing yet"; // Checked for null just before.
  return <figure className="m-0" ref={figure}>
    <svg aria-label={`${label}: ${labels.map((name, index) => `${name}: ${words(index)}`).join("; ")}`} className="block w-full touch-pan-y" height={height} onPointerLeave={() => setHover(null)} role="img" viewBox={`0 0 ${width} ${height}`}
      onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setHover(Math.max(0, Math.min(labels.length - 1, Math.floor((((event.clientX - box.left) / box.width) * width - left) / slot)))); }}>
      {lines.length ? [low, (low + high) / 2, high].map((value) => <g key={value}><line className="stroke-task-border" strokeDasharray="2 5" x1={left} x2={width - right} y1={y(value)} y2={y(value)} /><text className="fill-task-text-muted" fontSize="12" x="0" y={y(value) + 4}>{format(value)}</text></g>) : null}
      {bars?.map((value, index) => value ? <g key={index}><rect className={index === hover ? "fill-gold" : "fill-chart-gold-soft"} height={tall(value)} rx="4" width={Math.min(30, slot * 0.66)} x={x(index) - Math.min(30, slot * 0.66) / 2} y={height - bottom - tall(value)} />
        {slot >= 20 ? <text className="fill-task-text font-semibold" fontSize="11" textAnchor="middle" x={x(index)} y={height - bottom - tall(value) - 4}>{value}</text> : null}</g> : null)}
      {lines.map((line) => <g key={line.name}><path className={line.className} d={path(line.values)} fill="none" strokeDasharray={line.dashed ? "3 6" : undefined} strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" />
        {line.dashed ? null : line.values.map((value, index) => value !== null && (index === hover || labels.length <= 31) ? <circle className={cn("fill-task-bg", line.className)} cx={x(index)} cy={y(value)} key={index} r={index === hover ? 5 : labels.length > 14 ? 2.5 : 3.5} strokeWidth="2.5" /> : null)}</g>)}
      {labels.map((name, index) => index % step === 0 ? <text className="fill-task-text-muted" fontSize="12" key={index} textAnchor="middle" x={x(index)} y={height - 6}>{name}</text> : null)}
    </svg>
    <figcaption className="min-h-5 text-[13px] text-task-text-muted">{hover !== null && labels[hover] !== undefined ? <><b className="text-task-text">{labels[hover]}</b> {words(hover)}</> : null}</figcaption>
  </figure>;
}

/** Parts of a whole around their total. The legend beside it carries the numbers. */
export function Donut({ parts, label, children, size = 132 }: { parts: readonly Readonly<{ value: number; className: string }>[]; label: string; children: ReactNode; size?: number }) {
  const stroke = 16; const radius = (size - stroke) / 2; const length = 2 * Math.PI * radius;
  const total = parts.reduce((sum, part) => sum + part.value, 0); let start = 0;
  return <span aria-label={label} className="relative grid shrink-0 place-items-center" role="img" style={{ width: size, height: size }}>
    <svg aria-hidden className="absolute inset-0 -rotate-90" fill="none" strokeWidth={stroke} viewBox={`0 0 ${size} ${size}`}>
      <circle className="stroke-tint-slate" cx={size / 2} cy={size / 2} r={radius} />
      {parts.map((part, index) => { const share = total ? part.value / total : 0; const offset = start; start += share; return share ? <circle className={part.className} cx={size / 2} cy={size / 2} key={index} r={radius} strokeDasharray={`${Math.max(0, share * length - 2)} ${length}`} strokeDashoffset={-offset * length} /> : null; })}
    </svg><span className="relative text-center">{children}</span>
  </span>;
}

/** Score across, conversion up, one dot a person. */
export function Scatter({ points }: { points: readonly Readonly<{ key: string; label: string; x: number; y: number }>[] }) {
  const top = Math.max(20, Math.ceil(Math.max(...points.map((point) => point.y)) / 20) * 20);
  const low = Math.min(40, Math.floor(Math.min(...points.map((point) => point.x)) / 10) * 10);
  return <figure className="m-0">
    <div aria-label={points.map((point) => `${point.label}: score ${Math.round(point.x)}, converts ${Math.round(point.y)}%`).join("; ")} className="relative ml-10 h-52 border-b border-l border-task-border" role="img">
      <span aria-hidden className="absolute -left-10 -top-1.5 text-xs text-task-text-muted">{top}%</span><span aria-hidden className="absolute -left-10 bottom-0 text-xs text-task-text-muted">0%</span>
      {points.map((point) => <span aria-hidden className="absolute -translate-x-1/2 translate-y-1/2" key={point.key} style={{ left: `${((point.x - low) / (100 - low)) * 100}%`, bottom: `${(point.y / top) * 100}%` }} title={`${point.label}: score ${Math.round(point.x)}, converts ${Math.round(point.y)}%`}>
        <span className="block size-3 rounded-full bg-gold ring-2 ring-task-bg" /><span className="absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap text-xs text-task-text-muted">{point.label.split(" ")[0]}</span></span>)}
    </div>
    <figcaption className="ml-10 mt-1 flex justify-between text-xs text-task-text-muted"><span>Score {low}</span><span>100</span></figcaption>
  </figure>;
}
