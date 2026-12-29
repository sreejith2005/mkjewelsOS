import { useState } from "react";
import { revokeOtherAlertRegistrations } from "@jewelos/data/notifications/phoneAlerts";
import { useAuth } from "@/auth/AuthContext";
import { LogOut } from "@/components/icons";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { supabase } from "@jewelos/api-client";

export function SessionCard() {
  const { logout } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const signOutOthers = async () => {
    if (!window.confirm("Sign out of your other devices and stop JewelOS alerts on them?")) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const { currentAlertRegistration } = await import("@/features/notifications/phoneAlerts");
      const current = await currentAlertRegistration();
      const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
      if (signOutError) throw new Error("Other devices could not be signed out. Try again.");
      await revokeOtherAlertRegistrations(current).catch(() => {
        throw new Error("Other sessions ended, but their alerts could not be stopped. Try again.");
      });
      setMessage("Your other devices were signed out and their alerts were switched off.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not sign out of other devices. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel id="settings-session" title="Session">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button className="min-h-11" disabled={busy} onClick={() => void logout()} variant="secondary"><LogOut />Sign out</Button>
        <Button className="min-h-11" disabled={busy} onClick={() => void signOutOthers()} variant="secondary">Sign out of other devices</Button>
      </div>
      {error ? <p className="mt-2 text-sm text-danger" role="alert">{error}</p> : null}
      {message ? <p className="mt-2 text-sm text-task-text-muted" role="status">{message}</p> : null}
    </Panel>
  );
}
