import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PersonAvatar } from "@/features/profile/PersonAvatar";
import { Search, Users } from "@/components/icons";
import type { Enums } from "@jewelos/core";
import { hasPermission } from "@jewelos/core";
import { workingStatusOf, type AttendancePresence, type WorkingStatus as Shown } from "@jewelos/core/attendance";
import { loadAttendancePresence } from "@jewelos/data/attendance/api";
import { supabase } from "@jewelos/api-client";
import { useAuth } from "@/auth/AuthContext";
import { Button, Notice } from "@/components/ui";
import { useMediaQuery } from "@/lib/useMediaQuery";
import { normalizeAvailabilityRange } from "@/features/availability/dateRange";
import { roleTitle } from "@/lib/format";
import { loadAvailabilityForDate, loadAvailabilityUsers, recordAvailabilityRange, type AvailabilityEntry, type TaskUser } from "@/features/tasks/api";
import { useTenantRealtimeRefresh } from "@/features/realtime/useTenantRealtimeRefresh";
import { clock } from "./parts";

function today(): string { return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); }

/** "Tuesday, 22 December 2026". */
const availabilityDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });

/**
 * Working status: Availability's board, inside Attendance > Team since 0609 (owner 2026-12-23). The recorded status
 * (user_availability, which task coverage reads) with the day's check-ins beside it: a check-in records Present by
 * itself, and people who have to check in never show as Present before they do (workingStatusOf).
 */
export function WorkingStatus() {
  const employeeId=new URLSearchParams(window.location.search).get("employee_id");
  const { access, profile } = useAuth();
  const [references, setReferences] = useState<{ key: string; users: TaskUser[]; departments: Map<string, string> }>();
  const [datedEntries, setDatedEntries] = useState<{ key: string; rows: AvailabilityEntry[] }>();
  const referenceRequest = useRef(0);
  const entryRequest = useRef(0);
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [onlyAbsent, setOnlyAbsent] = useState(false);
  const [onlyPresent, setOnlyPresent] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [referenceError, setReferenceError] = useState<{ key: string; message: string } | null>(null);
  const [entryError, setEntryError] = useState<{ key: string; message: string } | null>(null);
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [reason, setReason] = useState("");
  const [coverageSummary, setCoverageSummary] = useState<{ primary_buddy: number; secondary_buddy: number; reporting_manager: number; coverage_required: number; manager_review: number } | null>(null);
  const canLogOthers = hasPermission(access, "availability.manage_others");
  // The day's check-ins (0609). Optional: without them the board still shows the recorded statuses.
  const [presence, setPresence] = useState<{ key: string; rows: readonly AttendancePresence[] }>();
  const presenceRequest = useRef(0);
  const desktop = useMediaQuery("(min-width: 1024px)");
  const date = startDate;

  const actorKey = `${profile?.tenant_id ?? ""}:${profile?.id ?? ""}:${canLogOthers}`;
  const dateKey = `${actorKey}:${date}`;
  const users = references?.key === actorKey ? references.users : [];
  const departmentNames = references?.key === actorKey ? references.departments : new Map<string, string>();
  const entriesReady = datedEntries?.key === dateKey;
  const referencesReady = references?.key === actorKey;
  const loadError = (referenceError?.key === actorKey ? referenceError.message : null) ?? (entryError?.key === dateKey ? entryError.message : null);
  const countsReady = referencesReady && entriesReady && !loadError;
  const entries = entriesReady ? datedEntries.rows : [];

  const loadReferences = useCallback(async () => {
    const request = ++referenceRequest.current;
    if (!profile?.id) return;
    setReferenceError(null);
    try {
      const [nextUsers, departments] = await Promise.all([
        loadAvailabilityUsers(),
        supabase.from("departments").select("id,name").eq("is_active", true).order("name"),
      ]);
      if (departments.error) throw new Error(departments.error.message);
      if (request !== referenceRequest.current) return;
      setReferences({ key: actorKey, users: canLogOthers ? nextUsers : nextUsers.filter((user) => user.id === profile.id),
        departments: new Map((departments.data ?? []).map((department) => [department.id, department.name])) });
    } catch (caught) {
      if (request === referenceRequest.current) setReferenceError({ key: actorKey, message: caught instanceof Error ? caught.message : "Unable to load the availability board" });
    }
  }, [actorKey, canLogOthers, profile?.id]);

  const loadEntries = useCallback(async () => {
    const request = ++entryRequest.current;
    if (!profile?.id) return;
    setEntryError(null);
    try {
      const rows = await loadAvailabilityForDate(date);
      if (request === entryRequest.current) setDatedEntries({ key: dateKey, rows });
    } catch (caught) {
      if (request === entryRequest.current) setEntryError({ key: dateKey, message: caught instanceof Error ? caught.message : "Unable to load the availability board" });
    }
  }, [date, dateKey, profile?.id]);

  const loadPresence = useCallback(async () => {
    const request = ++presenceRequest.current;
    if (!profile?.id || date > today()) { setPresence({ key: dateKey, rows: [] }); return; }
    try {
      const rows = await loadAttendancePresence(date);
      if (request === presenceRequest.current) setPresence({ key: dateKey, rows });
    } catch {
      if (request === presenceRequest.current) setPresence({ key: dateKey, rows: [] });
    }
  }, [date, dateKey, profile?.id]);

  useEffect(() => { void loadReferences(); return () => { ++referenceRequest.current; }; }, [loadReferences]);
  useEffect(() => { void loadPresence(); return () => { ++presenceRequest.current; }; }, [loadPresence]);
  useEffect(() => { void loadEntries(); return () => { ++entryRequest.current; }; }, [loadEntries]);
  const load = useCallback(async () => { await Promise.all([loadReferences(), loadEntries(), loadPresence()]); }, [loadEntries, loadPresence, loadReferences]);
  useTenantRealtimeRefresh({ tenantId: profile?.tenant_id, topics: ["organization", "tasks"], refresh: load });
  const entryByUser = useMemo(() => new Map(entries.map((entry) => [entry.user_profile_id, entry])), [entries]);
  const presenceByUser = useMemo(() => new Map((presence?.key === dateKey ? presence.rows : []).map((row) => [row.id, row])), [dateKey, presence]);
  const shownOf = useCallback((id: string): Shown => workingStatusOf(entryByUser.get(id), presenceByUser.get(id)), [entryByUser, presenceByUser]);
  const visibleUsers = useMemo(() => users.filter((user) => {
    const shown = shownOf(user.id);
    const matchesSearch = !search.trim() || `${user.employee_name} ${user.employee_code}`.toLowerCase().includes(search.trim().toLowerCase());
    return (!employeeId || user.id===employeeId) && matchesSearch && (!departmentId || user.department_id === departmentId) && (!onlyExceptions || !["present", "in_now", "checked_out"].includes(shown.key)) && (!onlyAbsent || shown.away) && (!onlyPresent || !shown.away);
  }), [departmentId, employeeId, onlyAbsent, onlyExceptions, onlyPresent, search, shownOf, users]);
  const absentCount = users.filter((user) => shownOf(user.id).away).length;
  const presentCount = users.length - absentCount;
  const departmentOverview = useMemo(() => {
    const rows = new Map<string, { id: string; name: string; total: number; present: number; absent: number; halfDay: number; remote: number }>();
    for (const user of users) {
      const id = user.department_id || "unassigned";
      const current = rows.get(id) ?? { id, name: departmentNames.get(id) ?? "Unassigned department", total: 0, present: 0, absent: 0, halfDay: 0, remote: 0 };
      const shown = shownOf(user.id);
      current.total += 1;
      if (shown.away) current.absent += 1;
      else if (shown.key === "half_day") current.halfDay += 1;
      else if (shown.key === "remote") current.remote += 1;
      else current.present += 1;
      rows.set(id, current);
    }
    return [...rows.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [departmentNames, shownOf, users]);

  const setAvailability = async (user: TaskUser, status: Enums<"availability_status">) => {
    setSavingId(user.id); setError(null);
    try {
      const range = normalizeAvailabilityRange(startDate, endDate);
      const resolvedReason = reason.trim() || entryByUser.get(user.id)?.reason || "";
      const summary = await recordAvailabilityRange(user.id, range.startDate, range.endDate, status, resolvedReason);
      setCoverageSummary(summary);
      setDatedEntries((current) => {
        if (current?.key !== dateKey) return current;
        const remaining = current.rows.filter((entry) => entry.user_profile_id !== user.id);
        return { key: dateKey, rows: [...remaining, { user_profile_id: user.id, date, status, reason: resolvedReason || null }] };
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save availability");
    } finally { setSavingId(null); }
  };

  const statusTone = (shown: Shown) => shown.tone === "bad" ? "bg-tint-rose text-tint-rose-ink" : shown.tone === "good" ? "bg-tint-green text-tint-green-ink" : shown.tone === "warn" ? "bg-tint-gold text-tint-gold-ink" : "bg-tint-slate text-task-text-muted";
  /** "In 10:02 · out 18:10", and a check-in on a day recorded as away. */
  const timesOf = (id: string) => {
    const row = presenceByUser.get(id);
    if (!row?.in) return null;
    const text = `In ${clock(row.in)}${row.out && !row.open ? ` · out ${clock(row.out)}` : ""}`;
    return shownOf(id).checkedInAnyway ? `Checked in anyway · ${text}` : text;
  };
  const coverageOf = (user: TaskUser) => [user.buddy_id, user.secondary_buddy_id, user.reports_to_user_id].map((id) => users.find((candidate) => candidate.id === id)?.employee_name).filter(Boolean);
  const statusControls = (user: TaskUser, status: Enums<"availability_status">, saving: boolean) => <div className="flex items-center justify-end gap-2"><select aria-label={`Availability for ${user.employee_name}`} className="field min-h-10 w-auto min-w-28 md:text-xs" disabled={saving} onChange={(event) => void setAvailability(user, event.target.value as Enums<"availability_status">)} value={status}><option value="present">Present</option><option value="half_day">Half day</option><option value="remote">Remote</option><option value="absent">Absent</option></select><Button className="min-h-10 px-3" disabled={saving || status === "absent"} onClick={() => void setAvailability(user, "absent")} variant={status === "absent" ? "secondary" : "danger"}>{saving ? "Saving..." : "Mark absent"}</Button></div>;

  return <section className="w-full">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs"><p className="mr-auto text-base font-bold text-task-text">{availabilityDay(date)}</p><button aria-pressed={onlyPresent} className="inline-flex min-h-9 items-center rounded-full bg-tint-green px-3.5 font-semibold text-tint-green-ink tabular-nums" onClick={() => { setOnlyPresent((value) => !value); setOnlyAbsent(false); setOnlyExceptions(false); }} type="button">{onlyPresent ? "Showing present" : `${countsReady ? presentCount : "—"} present`}</button><button aria-pressed={onlyAbsent} className="inline-flex min-h-9 items-center rounded-full bg-tint-rose px-3.5 font-semibold text-tint-rose-ink tabular-nums" onClick={() => { setOnlyAbsent((value) => !value); setOnlyExceptions(false); setOnlyPresent(false); }} type="button">{onlyAbsent ? "Showing away" : `${countsReady ? absentCount : "—"} away`}</button></div>
    {error ? <div className="mb-3"><Notice tone="danger">{error}</Notice></div> : null}
    {loadError ? <div className="mb-3"><Notice tone="danger"><span>{loadError}</span> <button className="underline" onClick={() => void load()} type="button">Retry</button></Notice></div> : null}
    {coverageSummary ? <div className="mb-3"><Notice tone={coverageSummary.coverage_required ? "danger" : coverageSummary.manager_review ? "neutral" : "success"}>Coverage result: {coverageSummary.primary_buddy} primary, {coverageSummary.secondary_buddy} secondary, {coverageSummary.reporting_manager} manager, {coverageSummary.manager_review} review, {coverageSummary.coverage_required} unassigned.</Notice></div> : null}
    <div className="ds-card mb-3 grid grid-cols-2 gap-2 p-4 xl:grid-cols-[minmax(14rem,1fr)_minmax(12rem,18rem)_10rem_10rem_minmax(12rem,1fr)_auto] xl:items-end"><label className="relative col-span-2 xl:col-span-1"><span className="sr-only">Search team</span><Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-soft-grey" /><input aria-label="Search team" className="field pl-9" enterKeyHint="search" onChange={(event) => setSearch(event.target.value)} placeholder="Find a team member" type="search" value={search} /></label><label className="col-span-2 text-xs text-soft-grey sm:col-span-1 xl:self-end"><span className="sr-only xl:not-sr-only">Department</span><select aria-label="Department" className="field xl:mt-1" onChange={(event) => setDepartmentId(event.target.value)} value={departmentId}><option value="">All departments ({users.length})</option>{departmentOverview.map((department) => <option key={department.id} value={department.id}>{department.name} ({department.total}{department.absent ? `, ${department.absent} absent` : ""})</option>)}</select></label><label className="text-xs text-soft-grey">Start date<input aria-label="Availability start date" className="field mt-1" type="date" value={startDate} onChange={(event) => { setStartDate(event.target.value); if (endDate && endDate < event.target.value) setEndDate(""); }} /></label><label className="text-xs text-soft-grey">End date<input aria-label="Availability end date" className="field mt-1" min={startDate} type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></label><label className="col-span-2 text-xs text-soft-grey sm:col-span-1">Reason<input aria-label="Availability reason" className="field mt-1" maxLength={500} placeholder="Optional note" value={reason} onChange={(event) => setReason(event.target.value)} /></label><Button aria-pressed={onlyExceptions} className="col-span-2 sm:col-span-1" onClick={() => { setOnlyExceptions((value) => !value); setOnlyAbsent(false); setOnlyPresent(false); }} variant={onlyExceptions ? "primary" : "secondary"}>{onlyExceptions ? "Showing exceptions" : "Show exceptions"}</Button></div>
    <p className="mb-3 flex items-center gap-2 text-xs text-soft-grey"><Users aria-hidden className="size-4 shrink-0 text-gold-secondary" />{canLogOthers ? "Mark only the people who are away. Each change is saved immediately." : "Your current working status for today."}</p>
    {loadError ? null : !entriesReady || !referencesReady ? <p className="p-10 text-center text-soft-grey" role="status">Loading working status...</p> : visibleUsers.length === 0 ? <p className="ds-card p-10 text-center text-soft-grey">No team members match the selected view.</p> : desktop ? <div className="ds-card overflow-x-auto">
      <table className="w-full min-w-[56rem] border-separate border-spacing-0 text-left text-sm">
        <thead className="text-xs text-task-text-muted"><tr>{["Employee", "Department", "Coverage", "Status"].map((heading) => <th className="border-b border-task-border px-3 py-3 first:pl-5 font-semibold" key={heading} scope="col">{heading}</th>)}{canLogOthers ? <th className="border-b border-task-border px-3 py-3 first:pl-5 text-right font-semibold" scope="col">Set availability</th> : null}</tr></thead>
        <tbody>{visibleUsers.map((user) => {
          const entry = entryByUser.get(user.id); const status = entry?.status ?? "present"; const shown = shownOf(user.id); const times = timesOf(user.id); const saving = savingId === user.id; const coverageNames = coverageOf(user);
          return <tr className={shown.away ? "bg-tint-rose/40" : "hover:bg-task-muted"} key={user.id}>
            <td className="border-b border-task-border py-2.5 pl-5 pr-3"><div className="flex min-w-0 items-center gap-3"><PersonAvatar id={user.id} name={user.employee_name} size={38} viewable /><div className="min-w-0"><p className="truncate font-semibold text-task-text">{user.employee_name}</p><p className="truncate text-xs text-task-text-muted">{user.employee_code} · {roleTitle(user.user_role)}</p></div></div></td>
            <td className="border-b border-task-border px-3 py-2 text-task-text">{departmentNames.get(user.department_id) ?? "Unassigned department"}</td>
            <td className="max-w-[18rem] border-b border-task-border px-3 py-2 text-xs">{coverageNames.length ? <span className="line-clamp-2 text-task-text-muted" title={coverageNames.join(" → ")}>{coverageNames.join(" → ")}</span> : <span className="text-warning">No coverage chain configured</span>}</td>
            <td className="border-b border-task-border px-3 py-2"><span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${statusTone(shown)}`}>{shown.label}</span>{times ? <p className="mt-0.5 text-xs tabular-nums text-task-text-muted">{times}</p> : null}{entry?.reason ? <p className="mt-0.5 max-w-[16rem] truncate text-xs text-task-text-muted" title={entry.reason}>{entry.reason}</p> : null}</td>
            {canLogOthers ? <td className="border-b border-task-border px-3 py-2">{statusControls(user, status, saving)}</td> : null}
          </tr>;
        })}</tbody>
      </table>
    </div> : <ul className="-mx-4 divide-y divide-task-border border-y border-task-border sm:-mx-6">{visibleUsers.map((user) => {
      const entry = entryByUser.get(user.id); const status = entry?.status ?? "present"; const shown = shownOf(user.id); const times = timesOf(user.id); const saving = savingId === user.id; const coverageNames = coverageOf(user);
      return <li className={`space-y-2 px-3 py-3 ${shown.away ? "bg-tint-rose/40" : ""}`} key={user.id}><div className="flex min-w-0 items-center gap-3"><PersonAvatar id={user.id} name={user.employee_name} size={44} viewable /><div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-task-text">{user.employee_name}</p><p className="truncate text-xs text-task-text-muted">{times ?? `${user.employee_code} · ${departmentNames.get(user.department_id) ?? "Unassigned department"}`}</p></div><span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${statusTone(shown)}`}>{shown.label}</span></div>{coverageNames.length ? <p className="truncate text-xs text-task-text-muted">Coverage: {coverageNames.join(" → ")}</p> : <p className="text-xs text-warning">No coverage chain configured</p>}{canLogOthers ? statusControls(user, status, saving) : null}</li>;
    })}</ul>}
  </section>;
}
