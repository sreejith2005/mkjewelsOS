import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CalendarCheck2, Copy, ExternalLink, Link2, Loader2, RefreshCw, Search, Unlink } from "lucide-react";
import { toast } from "sonner";
import { matchesPersonSearch } from "@jewelos/core";
import {
  createGoogleCalendarLink,
  disconnectGoogleCalendar,
  googleCalendarSetup,
  loadGoogleCalendarPeople,
  loadGoogleCalendarStatus,
  syncGoogleCalendars,
  type GoogleCalendarPerson,
  type GoogleCalendarSetup,
  type GoogleCalendarStatus,
} from "@jewelos/data/calendar/google";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";

const RETURN_MESSAGES: Readonly<Record<string, readonly ["success" | "error", string]>> = {
  connected: ["success", "Google Calendar connected. Your tasks are being added to it."],
  expired: ["error", "That Google Calendar link has expired or was already used. Start a new one."],
  cancelled: ["error", "Google sign-in was cancelled. Nothing was connected."],
  failed: ["error", "Google Calendar could not be connected. Try again."],
};

function when(value: string | null) {
  return value ? new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—";
}

/**
 * Settings › Google Calendar (migration 0519, Edge Function google-calendar).
 * Everyone connects their own Google Calendar; a permission manager can also
 * start the sign-in for someone else (open it now or send them the link).
 * Tasks you delegate and tasks given to you are written to the calendar, and
 * its events show in Home's week.
 */
export function GoogleCalendarCard({ canManageOthers }: Readonly<{ canManageOthers: boolean }>) {
  const [status, setStatus] = useState<GoogleCalendarStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [people, setPeople] = useState<GoogleCalendarPerson[] | null>(null);
  const [query, setQuery] = useState("");
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);
  // Asked once per page load; until the server is set up the buttons stay off and the card says why.
  const [setup, setSetup] = useState<GoogleCalendarSetup | null>(null);
  useEffect(() => { let active = true; void googleCalendarSetup().then((value) => { if (active) setSetup(value); }); return () => { active = false; }; }, []);
  const off = setup !== null && setup !== "ready";

  const load = useCallback(async () => {
    setError(null);
    try {
      setStatus(await loadGoogleCalendarStatus());
      if (canManageOthers) setPeople(await loadGoogleCalendarPeople());
    } catch {
      setError("Google Calendar status could not be loaded.");
    }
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
    catch (caught) { toast.error(caught instanceof Error ? caught.message : "That did not work. Try again."); }
    finally { setBusy(null); }
  };

  const connectSelf = () => run("self", async () => { window.location.assign(await createGoogleCalendarLink()); });
  const disconnectSelf = () => run("self-off", async () => { await disconnectGoogleCalendar(); toast.success("Google Calendar disconnected."); await load(); });
  const syncNow = () => run("sync", async () => { await syncGoogleCalendars(); toast.success("Google Calendar brought up to date."); await load(); });
  const linkFor = (person: GoogleCalendarPerson) => run(`link-${person.id}`, async () => { setLink({ name: person.name, url: await createGoogleCalendarLink(person.id) }); });
  const disconnectFor = (person: GoogleCalendarPerson) => run(`off-${person.id}`, async () => { await disconnectGoogleCalendar(person.id); toast.success(`Disconnected ${person.name}'s calendar.`); await load(); });

  const visible = useMemo(() => (people ?? []).filter((person) => matchesPersonSearch(query, [person.name, person.departmentName, person.branchName, person.googleEmail])), [people, query]);

  return (
    <Panel description="Tasks you delegate, and tasks given to you, are added to your Google Calendar, and your Google events show in Home's week." id="settings-google-calendar" title="Google Calendar">
      {error ? <p className="text-sm text-task-overdue" role="alert">{error}</p> : status === null ? (
        <p className="flex items-center gap-2 text-sm text-task-text-muted" role="status"><Loader2 aria-hidden className="size-4 animate-spin" />Loading…</p>
      ) : (
        <div className="space-y-3">
          {off ? (
            <div className="flex gap-2.5 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm" role="status">
              <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-task-warning" />
              <div className="min-w-0">
                <p className="font-semibold">{setup === "unavailable" ? "Google Calendar is not switched on yet" : "Google Calendar is not set up on the server yet"}</p>
                {canManageOthers
                  ? <p className="mt-0.5 text-xs text-task-text-muted">{setup === "unavailable" ? "The google-calendar function is not deployed. " : "The google-calendar function is deployed but its Google sign-in settings are missing. "}Set GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET, GOOGLE_CALENDAR_TOKEN_KEY and GOOGLE_CALENDAR_APP_URL and deploy the function, as in docs/GOOGLE_CALENDAR.md. Connections can start once that is done.</p>
                  : <p className="mt-0.5 text-xs text-task-text-muted">Ask your Super Admin to finish the Google Calendar setup. You can connect once it is done.</p>}
              </div>
            </div>
          ) : null}
          {status.connected ? (
            <div className="rounded-xl border border-success/30 bg-success/5 p-3 text-sm">
              <p className="flex items-center gap-2 font-semibold"><CalendarCheck2 aria-hidden className="size-4 text-success" />Connected to {status.googleEmail}</p>
              <p className="mt-1 text-xs text-task-text-muted">Since {when(status.connectedAt)}{status.connectedByName ? ` · set up by ${status.connectedByName}` : ""} · last updated {when(status.lastSyncedAt)}</p>
              {status.lastError ? <p className="mt-1 text-xs text-task-overdue">{status.lastError}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={busy !== null || off} onClick={() => void syncNow()} variant="secondary"><RefreshCw />{busy === "sync" ? "Updating…" : "Update now"}</Button>
                <Button disabled={busy !== null || off} onClick={() => void connectSelf()} variant="secondary"><Link2 />Use another Google account</Button>
                <Button disabled={busy !== null || off} onClick={() => void disconnectSelf()} variant="secondary"><Unlink />Disconnect</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-task-text-muted">Not connected. You sign in with Google once; JewelOS then adds your tasks to your calendar.</p>
              <Button disabled={busy !== null || off} onClick={() => void connectSelf()}><Link2 />{busy === "self" ? "Opening Google…" : "Connect Google Calendar"}</Button>
            </div>
          )}

          {canManageOthers && people ? (
            <div className="border-t border-task-border pt-3">
              <p className="text-sm font-semibold">Connect for someone else</p>
              <p className="mt-0.5 text-xs text-task-text-muted">Creates a Google sign-in link for that person, valid once for 24 hours. Open it now if you are signing in with their Google account, or copy it and send it to them.</p>
              {link ? (
                <div className="mt-2 rounded-xl border border-gold/30 bg-gold/5 p-3 text-sm">
                  <p className="font-semibold">Link for {link.name}</p>
                  <p className="mt-1 break-all text-xs text-task-text-muted">{link.url}</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button onClick={() => void navigator.clipboard?.writeText(link.url).then(() => toast.success("Link copied.")).catch(() => toast.error("Copy failed; select the link instead."))} variant="secondary"><Copy />Copy link</Button>
                    <Button onClick={() => window.open(link.url, "_blank", "noopener")} variant="secondary"><ExternalLink />Open now</Button>
                    <Button onClick={() => setLink(null)} variant="ghost">Done</Button>
                  </div>
                </div>
              ) : null}
              <label className="relative mt-2 block sm:max-w-sm">
                <span className="sr-only">Search people</span>
                <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-task-text-muted" />
                <input className="task-field min-h-10 w-full pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Search name, department or Google account" type="search" value={query} />
              </label>
              <ul aria-label="People and their Google Calendar" className="mt-2 max-h-80 divide-y divide-task-border overflow-y-auto rounded-xl border border-task-border">
                {visible.map((person) => (
                  <li className="flex flex-wrap items-center gap-3 px-3 py-2.5" key={person.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{person.name}</span>
                      <span className="block truncate text-xs text-task-text-muted">{person.connected ? `Connected: ${person.googleEmail}` : [person.departmentName, person.branchName].filter(Boolean).join(" · ") || "Not connected"}{person.lastError ? ` · ${person.lastError}` : ""}</span>
                    </span>
                    {person.connected
                      ? <Button disabled={busy !== null || off} onClick={() => void disconnectFor(person)} variant="secondary"><Unlink />Disconnect</Button>
                      : <Button disabled={busy !== null || off} onClick={() => void linkFor(person)} variant="secondary"><Link2 />{busy === `link-${person.id}` ? "Creating…" : "Connect for them"}</Button>}
                  </li>
                ))}
                {!visible.length ? <li className="px-3 py-6 text-center text-sm text-task-text-muted">Nobody matches.</li> : null}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
