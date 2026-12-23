import { useEffect, useState } from "react";
import { formatWorked, type AttendanceHome } from "@jewelos/core/attendance";
import { loadAttendanceHome } from "@jewelos/data/attendance/api";
import { Fingerprint, MapPin } from "@/components/icons";
import { Ring } from "@/components/kit";
import { shiftMinutes } from "@/features/attendance/shift";
import { cn } from "@/lib/utils";

const clock = (value: string) => new Date(value).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/**
 * Today's attendance on Home, from the same attendance_home the Attendance section opens with. The button opens that
 * section, where the phone's location is checked; Home never checks anyone in. Nothing shows while it loads or fails.
 */
export function HomeAttendance({ onNavigate, refreshSignal, variant }: Readonly<{ onNavigate: (path: string) => void; refreshSignal: number; variant: "strip" | "card" }>) {
  const [home, setHome] = useState<AttendanceHome | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let active = true;
    loadAttendanceHome().then((value) => { if (active) setHome(value); }).catch(() => { if (active) setHome(null); });
    return () => { active = false; };
  }, [refreshSignal]);
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), 60000); return () => window.clearInterval(timer); }, []);
  if (!home?.can.check_in) return null;
  const last = home.punches.at(-1);
  const inNow = last?.kind === "in";
  const first = home.today?.in ?? null;
  const minutes = first ? Math.max(0, Math.round(((home.today?.out && !inNow ? new Date(home.today.out) : now).getTime() - new Date(first).getTime()) / 60000)) : 0;
  const shift = shiftMinutes(home.settings.shift_start, home.settings.shift_end);
  const place = last?.location ?? home.me.branch ?? "Attendance";
  const status = !last ? "Not checked in yet" : inNow ? `In at ${clock(first ?? last.at)}` : `Out at ${clock(last.at)}`;
  const button = <button className={cn("inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 bg-gold px-4 text-sm font-bold text-on-gold hover:brightness-105", variant === "strip" ? "rounded-xl" : "mt-3 w-full rounded-2xl text-[15px]")} onClick={() => onNavigate("/attendance")} type="button">{variant === "card" ? <Fingerprint size={20} /> : null}{inNow ? "Check out" : "Check in"}</button>;
  if (variant === "strip") return <div className="mt-5 flex items-center gap-3 rounded-[1.125rem] bg-hero-text/[0.08] p-2.5 pl-3.5 md:hidden">
    <MapPin className={cn("shrink-0", inNow ? "text-hero-green" : "text-hero-muted")} size={22} weight="fill" />
    <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold">{place}</p><p className="truncate text-[13px] tabular-nums text-hero-muted">{status}</p></div>{button}
  </div>;
  return <section aria-label="Attendance today" className="ds-card hidden items-center gap-5 px-6 py-5 md:flex">
    <Ring className="stroke-hero-green" label={`${formatWorked(minutes)} worked today`} track="stroke-tint-green" value={shift ? minutes / shift : 0}>
      <span className="block text-[1.375rem] font-extrabold leading-7 tabular-nums text-task-text">{Math.floor(minutes / 60)}:{String(minutes % 60).padStart(2, "0")}</span>{shift ? <span className="block text-xs text-task-text-muted">of {Math.round((shift / 60) * 10) / 10} h</span> : null}
    </Ring>
    <div className="min-w-0 flex-1"><p className="flex items-center gap-1.5 text-sm font-semibold text-tint-green-ink"><MapPin className="shrink-0" size={18} weight="fill" /><span className="truncate">{place}</span></p><p className="mt-1 text-xl font-extrabold leading-7 tabular-nums tracking-[-0.02em] text-task-text">{status}</p>{button}</div>
  </section>;
}
