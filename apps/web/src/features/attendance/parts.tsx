import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ATTENDANCE_STATUS, type AttendanceStatus } from "@jewelos/core/attendance";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

const TONES = {
  good: "border-transparent bg-tint-green text-tint-green-ink",
  warn: "border-transparent bg-tint-amber text-tint-amber-ink",
  bad: "border-transparent bg-tint-rose text-tint-rose-ink",
  info: "border-transparent bg-tint-gold text-tint-gold-ink",
  muted: "border-transparent bg-tint-slate text-tint-slate-ink",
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


export function Stat({ label, value, tone, onClick }: Readonly<{ label: string; value: ReactNode; tone?: keyof typeof TONES; onClick?: () => void }>) {
  const classes = cn("rounded-2xl border px-3 py-2.5", tone ? TONES[tone] : "border-transparent bg-task-muted text-task-text");
  const body = <><span className="block text-xs font-semibold opacity-80">{label}</span><span className="block text-xl font-extrabold tabular-nums tracking-[-0.02em]">{value}</span></>;
  return onClick ? <button className={cn(classes, "text-left hover:brightness-95")} onClick={onClick} type="button">{body}</button> : <div className={classes}>{body}</div>;
}

export { Segmented } from "@/components/kit";
