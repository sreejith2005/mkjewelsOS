import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, CalendarDays, CheckCircle2, Link2, Loader2, RefreshCw, ShieldCheck, Unlink } from "lucide-react";
import { toast } from "sonner";
import {
  createGoogleCalendarLink,
  disconnectGoogleCalendar,
  googleCalendarSetup,
  loadGoogleCalendarOverview,
  loadGoogleCalendarStatus,
  setGoogleCalendarAutoSync,
  syncMyGoogleCalendar,
  type GoogleCalendarOverview,
  type GoogleCalendarSetup,
  type GoogleCalendarStatus,
} from "@jewelos/data/calendar/google";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";
import { cn } from "@/lib/utils";

const RETURN_MESSAGES: Readonly<Record<string, readonly ["success" | "error", string]>> = {
  connected: ["success", "Google Calendar connected. Your tasks are being added to it."],
  expired: ["error", "That Google sign-in took too long or was already used. Press Connect Google Calendar again."],
  cancelled: ["error", "Google sign-in was cancelled. Nothing was connected."],
  failed: ["error", "Google Calendar could not be connected. Please try again."],
};

const UNAVAILABLE = "Google Calendar is temporarily unavailable. Please contact your administrator.";
const EXPIRED = "Your Google Calendar connection has expired. Please reconnect your account.";

function when(value: string | null) {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "Not yet";
}

/**
 * Settings › Google Calendar, one click per person (owner, 2026-12-09):
 * press Connect, pick your Google account, allow calendar access, and you are
 * back here connected. Tasks given to you and tasks you delegate go to your
 * calendar automatically; your Google events show in Home's week. Nobody
 * connects anyone else. Permission managers also see how many people are
 * connected; the one-time Google setup is in docs/GOOGLE_CALENDAR.md.
 */
export function GoogleCalendarCard({ canManageOthers }: Readonly<{ canManageOthers: boolean }>) {
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [overview, setOverview] = useState<GoogleCalendarOverview | null>(null);
  // Asked once per page load; until the server is set up the buttons stay off.
  const [setup, setSetup] = useState<GoogleCalendarSetup | null>(null);
  useEffect(() => { let active = true; void googleCalendarSetup().then((value) => { if (active) setSetup(value); }); return () => { active = false; }; }, []);
  const unavailable = setup !== null && setup !== "ready";

  const load = useCallback(async () => {
    setError(null);
    try { setStatus(await loadGoogleCalendarStatus()); }
    catch { setError("Your Google Calendar status could not be loaded. Refresh the page to try again."); }
    if (canManageOthers) loadGoogleCalendarOverview().then(setOverview).catch(() => setOverview(null));
  }, [canManageOthers]);
  useEffect(() => { void load(); }, [load]);

  // Coming back from Google: say what happened, then tidy the address.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("calendar");
    const message = result ? RETURN_MESSAGES[result] : undefined;
    if (!message) return;
    if (message[0] === "success") toast.success(message[1]); else toast.error(message[1]);
    params.delete("calendar");
    const search = params.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search ? `?${search}` : ""}${window.location.hash}`);
  }, []);

  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    try { await action(); }
    catch { toast.error(unavailable ? UNAVAILABLE : "That did not work. Please try again."); }
    finally { setBusy(null); }
  };

  const connect = () => run("connect", async () => { window.location.assign(await createGoogleCalendarLink()); });
  const disconnect = () => run("disconnect", async () => { await disconnectGoogleCalendar(); setConfirmDisconnect(false); toast.success("Google Calendar disconnected."); await load(); });
  const syncNow = () => run("sync", async () => {
    const result = await syncMyGoogleCalendar();
    await load();
    if (result.failed) toast.error("Some tasks could not be added to Google Calendar. It will try again.");
    else toast.success("Google Calendar is up to date.");
  });
  const toggleAutoSync = (enabled: boolean) => run("auto", async () => {
    await setGoogleCalendarAutoSync(enabled);
    setStatus((current) => current ? { ...current, autoSync: enabled } : current);
  });

  const disabled = busy !== null || unavailable;
  return (
    <Panel description="Connect your Google account to synchronize your tasks and calendar events." id="settings-google-calendar" title="Google Calendar">
      <div className="space-y-4">
        {unavailable ? (
          <p className="flex gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
            <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-task-warning" />
            <span>{canManageOthers ? "Google Calendar is not set up for MK Jewels yet. The owner does a one-time setup with Google (docs/GOOGLE_CALENDAR.md); after that everyone can connect." : UNAVAILABLE}</span>
          </p>
        ) : null}

        {error ? <p className="text-sm text-task-overdue" role="alert">{error}</p> : status === null ? (
          <p className="flex items-center gap-2 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading…</p>
        ) : !status.connected ? (
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
            <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-gold/10 text-gold-secondary"><CalendarDays className="size-5" /></span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Not connected</p>
              <p className="text-xs text-task-text-muted">Securely connect your Google account. You can disconnect it anytime.</p>
            </div>
            <Button className="w-full sm:w-auto" disabled={disabled} onClick={() => void connect()}><Link2 />{busy === "connect" ? "Opening Google…" : "Connect Google Calendar"}</Button>
          </div>
        ) : status.needsReconnect ? (
          <div className="space-y-3 rounded-xl border border-task-overdue/30 bg-task-overdue/5 p-3" role="alert">
            <p className="flex items-start gap-2 text-sm font-medium"><AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-task-overdue" />{EXPIRED}</p>
            <p className="text-xs text-task-text-muted">Google Account: {status.googleEmail}</p>
            <div className="flex flex-wrap gap-2">
              <Button disabled={disabled} onClick={() => void connect()}><Link2 />{busy === "connect" ? "Opening Google…" : "Reconnect"}</Button>
              <Button disabled={busy !== null} onClick={() => void disconnect()} variant="secondary"><Unlink />Disconnect</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success"><CheckCircle2 aria-hidden className="size-3.5" />Connected</span>
            </div>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
              <div className="min-w-0"><dt className="text-xs text-task-text-muted">Google Account</dt><dd className="truncate font-medium">{status.googleEmail}</dd></div>
              <div><dt className="text-xs text-task-text-muted">Calendar Synchronization</dt><dd className={cn("font-medium", status.autoSync ? "text-success" : "text-task-text-muted")}>{status.autoSync ? "Active" : "Paused"}</dd></div>
              <div><dt className="text-xs text-task-text-muted">Last Synced</dt><dd className="font-medium">{when(status.lastSyncedAt)}</dd></div>
            </dl>
            {status.lastError ? <p className="text-xs text-task-text-muted">The last sync had a problem; it will try again.</p> : null}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-task-border p-3 text-sm">
              <input checked={status.autoSync} className="mt-0.5 accent-gold" disabled={busy !== null} onChange={(event) => void toggleAutoSync(event.target.checked)} type="checkbox" />
              <span><span className="block font-medium">Automatically synchronize my tasks with Google Calendar</span><span className="block text-xs text-task-text-muted">Tasks given to you and tasks you delegate are added, updated and removed for you. People you delegate to are invited by their work email.</span></span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button disabled={disabled} onClick={() => void syncNow()} variant="secondary"><RefreshCw className={busy === "sync" ? "animate-spin" : undefined} />{busy === "sync" ? "Syncing…" : "Sync Now"}</Button>
              {confirmDisconnect ? (
                <span className="inline-flex flex-wrap items-center gap-2 text-sm">
                  Disconnect this Google account?
                  <Button disabled={busy !== null} onClick={() => void disconnect()} variant="danger">Yes, disconnect</Button>
                  <Button onClick={() => setConfirmDisconnect(false)} variant="ghost">Keep connected</Button>
                </span>
              ) : <Button disabled={busy !== null} onClick={() => setConfirmDisconnect(true)} variant="secondary"><Unlink />Disconnect</Button>}
            </div>
          </div>
        )}

        {canManageOthers && overview ? (
          <section aria-label="Google Calendar Integration" className="border-t border-task-border pt-4">
            <p className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck aria-hidden className="size-4 text-gold-secondary" />Google Calendar Integration</p>
            <p className="mt-0.5 text-xs text-task-text-muted">{unavailable ? "Not set up yet" : "Set up"} · each person connects their own account.</p>
            <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Figure label="Connected" value={`${overview.connected} of ${overview.activePeople}`} />
              <Figure label="Not connected" value={String(overview.notConnected)} />
              <Figure danger={overview.needsReconnect + overview.failing > 0} label="Need attention" value={String(overview.needsReconnect + overview.failing)} />
              <Figure label="Last successful sync" value={when(overview.lastSyncedAt)} />
            </dl>
          </section>
        ) : null}
      </div>
    </Panel>
  );
}

function Figure({ danger = false, label, value }: Readonly<{ danger?: boolean; label: string; value: string }>) {
  return (
    <div className="rounded-xl border border-task-border px-3 py-2">
      <dt className="text-xs text-task-text-muted">{label}</dt>
      <dd className={cn("text-sm font-semibold tabular-nums", danger && "text-task-overdue")}>{value}</dd>
    </div>
  );
}
