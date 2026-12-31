import { CALL_PHONE_STEP_LABELS, type CallPhoneStep } from "@jewelos/core";
import type { NativeCallsStatus } from "./nativeCalls";

export const CALLS_APP_VERSION = 3;

const NO_RECORDER_KEY = "jewelos.calls.no-recorder";
/** The person said this phone's Phone app cannot record calls: they are not asked for it again. Calls are logged all the same. */
export function phoneCannotRecord(): boolean { try { return window.localStorage.getItem(NO_RECORDER_KEY) === "1"; } catch { return false; } }
export function sayPhoneCannotRecord(): void { try { window.localStorage.setItem(NO_RECORDER_KEY, "1"); } catch { /* asked again next time */ } }

export function callSetupSteps(status: NativeCallsStatus): readonly Readonly<{ key: CallPhoneStep; label: string; done: boolean }>[] {
  const done: Readonly<Record<CallPhoneStep, boolean>> = {
    calls: status.incoming && status.permissions.phone_state && status.permissions.call_log,
    recordings: status.permissions.recordings,
    whatsapp: !!status.whatsapp && !!status.access?.notifications,
    popup: !!status.popup && !!status.access?.overlay,
    // The Phone app's own auto recording: Android cannot read that switch, so the person is taken there once, and again
    // when answered calls keep coming without a recording. Google's Phone app keeps its recordings: nothing to do.
    recorder: !!status.google_dialer || status.recorder === "ok" || (!!status.recorder_confirmed && status.recorder !== "missing"),
  };
  return (["calls", "recordings", "whatsapp", "popup", "recorder"] as const).map((key) => ({ key, label: CALL_PHONE_STEP_LABELS[key], done: done[key] }));
}

/** A step of the setup on the phone: Team's steps above, and what only the phone itself needs. */
export type SetupStepKey = CallPhoneStep | "contacts" | "popup_background" | "alerts" | "battery" | "autostart";
export type SetupStep = Readonly<{
  key: SetupStepKey; label: string; done: boolean;
  /** What to press, one line each. */ guide: readonly string[];
  /** Android's screen for it; null: Android asks over JewelOS itself. */ opens: string | null;
}>;
type PhoneAlerts = Readonly<{ notifications?: boolean; battery?: boolean; autostart?: string }>;

const BACK = "Come back to JewelOS.";
const ASKED = (what: string) => [`Android asks about ${what}. Press Allow.`];
/** After a refusal Android does not ask again: its settings are the way. */
export const REFUSED_GUIDE = (what: string): readonly string[] => ["Press Open Android settings, then Permissions.", `Press ${what} and choose Allow.`, BACK];

/**
 * Everything this phone has to allow before JewelOS goes on (owner 2026-12-31), in the order it is asked. What the phone cannot
 * tell (its own recorder, the makers' lists) counts as done once the person was taken there, so nobody waits for ever.
 */
export function phoneSetupSteps(status: NativeCallsStatus, alerts: PhoneAlerts | null, cannotRecord: boolean): readonly SetupStep[] {
  const done = new Map(callSetupSteps(status).map((step) => [step.key, step.done]));
  const team = (key: CallPhoneStep, opens: string | null, guide: readonly string[]): SetupStep => ({ key, label: CALL_PHONE_STEP_LABELS[key], done: !!done.get(key), guide, opens });
  const window = status.access?.popup_background;
  return [
    team("calls", null, ASKED("phone calls and the call log")),
    team("recordings", null, ASKED("music and audio, or files")),
    ...(status.permissions.contacts === undefined ? [] : [{ key: "contacts", label: "Contacts", done: status.permissions.contacts, guide: ASKED("contacts"), opens: null } as const]),
    team("popup", "overlay", ["Press Open settings and find JewelOS in the list.", "Switch on Allow display over other apps (Samsung: Appear on top).", BACK]),
    ...(window && window !== "not_needed" ? [{ key: "popup_background", label: "Pop-up in the background", done: window !== "ask", opens: "popup_background",
      guide: ["Press Open settings, then Other permissions.", "Switch on Display pop-up windows while running in the background.", BACK] } as const] : []),
    team("whatsapp", "notifications", ["Press Open settings and find JewelOS in the list.", "Switch it on, then press Allow.", BACK]),
    ...(alerts?.notifications === undefined ? [] : [{ key: "alerts", label: "Notifications", done: alerts.notifications, opens: "app", guide: ["Press Open settings, then Notifications.", "Switch on Allow notifications.", BACK] } as const]),
    ...(alerts?.battery === undefined ? [] : [{ key: "battery", label: "Run in the background", done: alerts.battery, opens: "battery", guide: ["Press Open settings.", "Android asks whether JewelOS may run in the background. Press Allow."] } as const]),
    ...(alerts?.autostart === "ask" || alerts?.autostart === "opened" ? [{ key: "autostart", label: "Start by itself", done: alerts.autostart === "opened", opens: "autostart", guide: ["Press Open settings and find JewelOS in the list.", "Switch it on.", BACK] } as const] : []),
    ...(cannotRecord && !done.get("recorder") ? [] : [team("recorder", "recorder", ["Press Open settings, then Call recording (Samsung: Record calls).", "Switch on automatic recording for all calls.", BACK])]),
  ];
}
