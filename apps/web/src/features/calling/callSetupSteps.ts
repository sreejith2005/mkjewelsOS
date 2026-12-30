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
