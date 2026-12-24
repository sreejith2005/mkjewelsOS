import { useEffect, useState } from "react";
import type { PhoneHistoryStatus } from "@jewelos/core";
import { loadPhoneHistoryStatus } from "@jewelos/data/customers/calling";
import { Button } from "@/components/ui";
import { Drawer } from "@/features/customers/crmUi";
import { nativeCallsAvailable } from "./nativeCalls";

const OFF: PhoneHistoryStatus = { status: "off", officeNumber: null };

/**
 * Whether this phone's calls are taken (migrations 0615, 0616): only with "Take calls from the phone's history" and an
 * office phone number in Users. Null while not known yet: calls then wait on the phone, because syncing as "off"
 * would drop the phone's history for someone whose office phone is read. A failed read is tried again.
 */
export function usePhoneHistory(permission: boolean): PhoneHistoryStatus | null {
  const ask = permission && nativeCallsAvailable();
  const [status, setStatus] = useState<PhoneHistoryStatus | null>(ask ? null : OFF);
  useEffect(() => {
    if (!ask) { setStatus(OFF); return; }
    setStatus(null);
    let active = true;
    let timer: number | null = null;
    const read = () => {
      loadPhoneHistoryStatus().then((next) => { if (active) setStatus(next); }, () => { if (active) timer = window.setTimeout(read, 30_000); });
    };
    read();
    return () => { active = false; if (timer !== null) window.clearTimeout(timer); };
  }, [ask]);
  return status;
}

let noticeClosed = false;

/** Chosen for call logging but no office phone in Users: nothing is connected, and the person is told why (once per app start). */
export function NoOfficePhoneNotice({ status }: Readonly<{ status: "no_office_number" | "same_as_personal" }>) {
  const [open, setOpen] = useState(!noticeClosed);
  if (!open) return null;
  const close = () => { noticeClosed = true; setOpen(false); };
  return (
    <Drawer onClose={close} title="No office phone number">
      <div className="space-y-4 text-sm" data-testid="calls-no-office-phone" role="status">
        <p>{status === "same_as_personal"
          ? "Your office phone number in Users is the same as your personal number, so the calls on this phone are not logged."
          : "You don't have an office phone number in Users, so the calls on this phone are not logged."}</p>
        <p>Calls you place with the Call button are still saved.</p>
        <Button className="min-h-11 w-full" onClick={close} type="button">OK</Button>
      </div>
    </Drawer>
  );
}

/** For tests. */
export function resetNoOfficePhoneNoticeForTests() { noticeClosed = false; }
