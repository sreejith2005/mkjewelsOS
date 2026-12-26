import { useEffect, useRef } from "react";

type Battery = EventTarget & Readonly<{ level: number; charging: boolean }>;
const EVERY_MS = 5 * 60_000;

/**
 * Sends this phone's battery every five minutes, and when a charger is connected or removed, while `active`. Chrome and the
 * Android app can read it; where a browser cannot, nothing is sent. A failed report never disturbs a recording.
 */
export function useBatteryReport(active: boolean, report: (percent: number, charging: boolean) => Promise<void>): void {
  const send = useRef(report); send.current = report;
  useEffect(() => {
    // Not part of the standard DOM types: only Chromium has it.
    const read = (navigator as Navigator & { getBattery?: () => Promise<Battery> }).getBattery;
    if (!active || !read) return;
    let stopped = false; let battery: Battery | null = null; let timer: ReturnType<typeof setInterval> | undefined;
    const now = () => { if (battery) void send.current(battery.level * 100, battery.charging).catch(() => undefined); };
    void read.call(navigator).then((found) => {
      if (stopped) return;
      battery = found; now(); timer = setInterval(now, EVERY_MS); found.addEventListener("chargingchange", now);
    }).catch(() => undefined);
    return () => { stopped = true; clearInterval(timer); battery?.removeEventListener("chargingchange", now); };
  }, [active]);
}
