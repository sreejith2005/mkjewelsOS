import { useEffect } from "react";
import { reportThisPhone } from "./phoneStatus";

/** Team > Phones (migration 0649): for everyone signed in, after the page itself, and again when they come back from Android's settings. */
export function DeviceReport({ person }: Readonly<{ person: string }>) {
  useEffect(() => {
    const tell = () => { if (document.visibilityState === "visible") void reportThisPhone(person); };
    const timer = window.setTimeout(tell, 4_000);
    document.addEventListener("visibilitychange", tell);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", tell); };
  }, [person]);
  return null;
}
