import { useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/auth/AuthContext";
import { LogOut } from "@/components/icons";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";

export function SessionCard() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);

  const signOutOthers = () => {
    if (!window.confirm("Sign out and stop alerts on your other devices?")) return;
    setBusy(true);
    toast.promise(import("@/features/notifications/phoneAlerts").then(({ signOutOtherDevices }) => signOutOtherDevices()), {
      loading: "Signing out other devices?",
      success: "Other devices signed out.",
      error: (error: unknown) => error instanceof Error ? error.message : "Try again.",
      finally: () => setBusy(false),
    });
  };

  return (
    <Panel id="settings-session" title="Session">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button disabled={busy} onClick={() => void logout()} variant="secondary"><LogOut />Sign out</Button>
        <Button disabled={busy} onClick={signOutOthers} variant="secondary">Sign out of other devices</Button>
      </div>
    </Panel>
  );
}
