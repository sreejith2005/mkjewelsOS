import type { PhoneFacts } from "@jewelos/data/attendance/api";
import { nativeCallsVersion, sendNativeCalls } from "@/features/calling/nativeCalls";

const DEVICE = "jewelos.device.v1";
/** A random number for this browser or app, so two people checking in on one phone can be noticed. */
function deviceId(): string | undefined {
  try {
    const kept = window.localStorage.getItem(DEVICE);
    if (kept && /^[0-9a-f-]{36}$/.test(kept)) return kept;
    const next = crypto.randomUUID();
    window.localStorage.setItem(DEVICE, next);
    return next;
  } catch { return undefined; }
}

/** App 5 (migration 0620): Android says whether the position comes from a fake location app. A browser cannot know. */
async function fakeLocation(): Promise<boolean | undefined> {
  if (nativeCallsVersion() < 5) return undefined;
  try {
    const answer = await Promise.race([sendNativeCalls<{ mock?: unknown }>("location.check"), new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 4000))]);
    return typeof answer?.mock === "boolean" ? answer.mock : undefined;
  } catch { return undefined; }
}

/** What goes with every check-in and check-out; the database compares the clock and decides. */
export async function phoneFacts(): Promise<PhoneFacts> {
  const mock = await fakeLocation();
  const id = deviceId();
  // iPads call themselves Macs, but only they are touched.
  const phone = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return { clock: new Date().toISOString(), phone, ...(id ? { id } : {}), ...(mock === undefined ? {} : { mock }) };
}
