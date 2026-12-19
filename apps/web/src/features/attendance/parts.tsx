import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ATTENDANCE_STATUS, type AttendanceStatus } from "@jewelos/core/attendance";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONES = {
  good: "border-success/40 bg-success/10 text-success",
  warn: "border-task-warning/40 bg-task-warning/10 text-task-warning",
  bad: "border-task-overdue/40 bg-task-overdue/10 text-task-overdue",
  info: "border-gold/40 bg-gold/10 text-gold-secondary",
  muted: "border-task-border bg-task-muted text-task-text-muted",
} as const;

export function statusTone(status: AttendanceStatus): string {
  return TONES[ATTENDANCE_STATUS[status].tone];
}

export function StatusPill({ status, late, className }: Readonly<{ status: AttendanceStatus; late?: boolean; className?: string }>) {
  const meta = ATTENDANCE_STATUS[status];
  if (!meta.label) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold", TONES[meta.tone], className)}>
      {meta.label}{late ? <span className="font-normal opacity-80">· late</span> : null}
    </span>
  );
}

/** Times are shown in India time, the company's clock. */
export function clock(iso: string | null | undefined): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).format(new Date(iso));
}
export function dayLabel(iso: string, style: "short" | "long" = "short"): string {
  return new Intl.DateTimeFormat("en-IN", style === "long" ? { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" } : { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}
export function monthLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 7)}-01T00:00:00Z`));
}
export function indiaToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
export function rupees(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : `₹${Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

/** Loads on mount and when `key` changes; only the newest answer is kept. */
export function useAttendanceLoad<T>(load: () => Promise<T>, key: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try { const next = await load(); if (mine === request.current) { setData(next); setError(null); } }
    catch (cause) { if (mine === request.current) setError(errorMessage(cause)); }
    finally { if (mine === request.current) setLoading(false); }
    // `load` is rebuilt every render; `key` says when the request really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload };
}

export function Segmented<T extends string>({ value, options, onChange, label }: Readonly<{
  value: T; options: readonly Readonly<{ id: T; label: string; badge?: number }>[]; onChange: (value: T) => void; label: string;
}>) {
  return (
    <div aria-label={label} className="no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-task-muted p-1" role="group">
      {options.map((option) => (
        <button aria-pressed={value === option.id} className={cn("inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold", value === option.id ? "bg-task-bg text-task-text shadow-card" : "text-task-text-muted hover:text-task-text")} key={option.id} onClick={() => onChange(option.id)} type="button">
          {option.label}
          {option.badge ? <span className="rounded-full bg-gold px-1.5 text-[11px] font-bold text-on-gold">{option.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Stat({ label, value, tone }: Readonly<{ label: string; value: ReactNode; tone?: keyof typeof TONES }>) {
  return (
    <div className={cn("rounded-xl border px-3 py-2", tone ? TONES[tone] : "border-task-border bg-task-bg")}>
      <p className="text-[11px] font-semibold uppercase tracking-wide opacity-80">{label}</p>
      <p className="text-lg font-semibold tabular-nums text-task-text">{value}</p>
    </div>
  );
}
