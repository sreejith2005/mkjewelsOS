import { useCallback, useEffect, useRef, useState } from "react";
import type { PageId } from "@jewelos/core";
import { ATTENDANCE_PUNCHED, loadAttendanceGate } from "@jewelos/data/attendance/api";
import { indiaToday } from "./parts";

/** What stays open before the check-in (owner 2026-12-25): Attendance, Leave inside it, and Training Videos. The database holds the same list (0620). */
const OPEN: ReadonlySet<PageId> = new Set<PageId>(["attendance", "availability", "training"]);
export const openBeforeCheckIn = (page: PageId): boolean => OPEN.has(page);

const KEY = "jewelos.checked-in.";
const openToday = (profile: string) => { try { return window.sessionStorage.getItem(KEY + profile) === indiaToday(); } catch { return false; } };

/**
 * Whether this person still has to check in before the rest of JewelOS opens (Setup > Rules > Check in first). Read at the
 * start, after a check-in, on return to the app and every few minutes, so a new day or an approved correction is noticed.
 * `ready` is false only until the first answer (4 seconds at most) in a tab that has not seen the person open today.
 */
export function useCheckInGate(profileId: string | undefined, path: string): Readonly<{ ready: boolean; waiting: boolean }> {
  const [state, setState] = useState<Readonly<{ ready: boolean; waiting: boolean; /** The page open when a new day began: it stays until the person leaves it, so half-written work is not lost. */ keep: string | null }>>(() => ({ ready: !profileId || openToday(profileId), waiting: false, keep: null }));
  const shown = useRef(path);
  useEffect(() => { shown.current = path; setState((current) => current.keep !== null && current.keep !== path ? { ...current, keep: null } : current); }, [path]);
  const read = useRef(0);
  const newest = useRef(0);
  const refresh = useCallback(async () => {
    if (!profileId) return;
    const mine = ++newest.current;
    read.current = Date.now();
    const gate = await loadAttendanceGate().catch(() => null);
    if (mine !== newest.current) return;
    // Without an answer the screen stays as it was; the database refuses what is closed.
    if (!gate) { setState((current) => ({ ...current, ready: true })); return; }
    setState((current) => ({ ready: true, waiting: gate.waiting, keep: !gate.waiting ? null : current.ready && !current.waiting ? shown.current : current.keep }));
    try { if (gate.waiting) window.sessionStorage.removeItem(KEY + profileId); else window.sessionStorage.setItem(KEY + profileId, indiaToday()); } catch { /* asked again next time */ }
  }, [profileId]);
  useEffect(() => {
    void refresh();
    const late = window.setTimeout(() => setState((current) => ({ ...current, ready: true })), 4_000);
    const again = () => { if (document.visibilityState === "visible" && Date.now() - read.current > 30_000) void refresh(); };
    const punched = () => void refresh();
    const timer = window.setInterval(again, 180_000);
    document.addEventListener("visibilitychange", again);
    window.addEventListener(ATTENDANCE_PUNCHED, punched);
    return () => { window.clearTimeout(late); window.clearInterval(timer); document.removeEventListener("visibilitychange", again); window.removeEventListener(ATTENDANCE_PUNCHED, punched); };
  }, [refresh]);
  return { ready: state.ready, waiting: state.waiting && state.keep !== path };
}
