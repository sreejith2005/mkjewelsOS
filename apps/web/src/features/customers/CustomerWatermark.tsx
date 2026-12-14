import { useMemo } from "react";
import { useOptionalAuth } from "@/auth/AuthContext";

const TILES = 48;

/**
 * A faint watermark over CRM and customer pages (CRM data protection, step E): the signed-in
 * person's name, employee code and today's date, repeated across the screen and in print, so a
 * screenshot or photo of customer data says who took it. It is a deterrent, not a lock: it cannot
 * stop a photo or a determined person. It never blocks clicks and is hidden from screen readers.
 */
export function CustomerWatermark() {
  const profile = useOptionalAuth()?.profile ?? null;
  const text = useMemo(() => {
    if (!profile) return null;
    const day = new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
    return [profile.employee_name, profile.employee_code, day].filter(Boolean).join(" · ");
  }, [profile]);
  if (!text) return null;
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[5] select-none overflow-hidden print:fixed" data-testid="customer-watermark">
      <div className="absolute -inset-1/4 flex -rotate-[24deg] flex-wrap content-start gap-x-24 gap-y-20 text-sm font-semibold text-task-text opacity-[0.05] print:opacity-[0.12]">
        {Array.from({ length: TILES }, (_, index) => <span className="whitespace-nowrap" key={index}>{text}</span>)}
      </div>
    </div>
  );
}
