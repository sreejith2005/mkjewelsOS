import { useState } from "react";
import { hasPermission, REDACTION_RULES, relativeTime, type WorkspaceSettings } from "@jewelos/core";
import { siMoney } from "@jewelos/core/salesScore/analytics";
import { fetchAiCosts, fetchWorkspaceSettings, saveAverageSale, saveRecordingAccess, WorkspaceError } from "@jewelos/data";
import { useAuth } from "@/auth/AuthContext";
import { LinkButton } from "@/components/kit";
import { PageTitle } from "@/components/shell/sectionChrome";
import { Button, Notice } from "@/components/ui";
import { ScoreSettings } from "@/features/recording/ScoreSettings";
import { Drawer, ErrorState, Panel, SkeletonRows, StatStrip, useFlash } from "./ui";
import { useLoad } from "./useLoad";

export function SettingsView({ navigate }: { navigate: (path: string) => void }) {
  const { access } = useAuth();
  const settings = useLoad(fetchWorkspaceSettings, []);
  const [editing, setEditing] = useState(false);
  const [flash, setFlash] = useFlash();
  const s = settings.data; const seesCosts = hasPermission(access, "recording.analytics_all_branches");
  const costs = useLoad(async () => (seesCosts ? fetchAiCosts() : null), [seesCosts]).data;
  if (settings.error && !s) return <ErrorState message={settings.error} onRetry={settings.reload} />;
  if (!s) return <SkeletonRows label="Loading settings" rows={4} />;
  const h = s.health; const ago = (at: string | null) => (at ? relativeTime(at) : "Never");
  const row = (label: string, value: string) => <div><dt className="text-[13px] text-task-text-muted">{label}</dt><dd className="font-semibold text-task-text">{value}</dd></div>;
  return <div className="space-y-4">
    <PageTitle>Settings</PageTitle>
    {flash ? <Notice tone="success">{flash}</Notice> : null}
    <Panel action={s.can_configure ? <Button onClick={() => setEditing(true)} type="button" variant="secondary">Change</Button> : null}
      info={`Each person listed also needs the “Record sales conversations” permission. Before every recording the salesperson confirms that the customer agreed (consent ${s.config.consent_version}). Audio is never shared as a link and every listen is recorded.`} title="Recording">
      <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {row("Recording", s.config.enabled ? "On" : "Off")}{row("Audio kept for", `${s.config.retention_days} days`)}{row("SOP alerts to managers", s.config.coaching_enabled ? "On" : "Off")}{row("Stores", s.config.branches.map((b) => b.name).join(", ") || "None")}
        <div className="sm:col-span-2 lg:col-span-4"><dt className="text-[13px] text-task-text-muted">People ({s.config.employees.length})</dt><dd className="text-task-text">{s.config.employees.map((e) => e.name).join(", ") || "None"}</dd></div>
      </dl>
      {hasPermission(access, "permissions.manage") ? <LinkButton className="mt-2" onClick={() => navigate("/settings/permissions")}>Manage permissions</LinkButton> : null}
    </Panel>
    <AverageSale onSaved={() => { setFlash("Average sale saved."); settings.reload(); }} settings={s} />
    <ScoreSettings />
    <Panel info={`Hidden before the AI reads a transcript: ${REDACTION_RULES.join(", ").toLowerCase()}.`} title="Processing">
      <StatStrip items={[
        { label: "Waiting for text", value: h.transcription_waiting }, { label: "Waiting for review", value: h.analysis_waiting }, { label: "Failed, 7 days", value: h.transcription_failed_7d + h.analysis_failed_7d, ...(h.transcription_failed_7d + h.analysis_failed_7d ? { dot: "bg-danger" } : {}) },
        { label: "Last text", value: <span className="text-base">{ago(h.last_transcript_at)}</span> }, { label: "Last review", value: <span className="text-base">{ago(h.last_analysis_at)}</span> }, { label: "Devices", value: s.devices.registered },
        ...(costs ? [{ label: `AI cost this month, ${costs.chats} chats`, value: `₹${costs.total_inr?.toFixed(2)}` }] : []),
      ]} label="Processing" plain />
      {s.models.length ? <ul className="mt-3 divide-y divide-task-border text-sm">{s.models.map((m) => <li className="flex justify-between gap-3 py-2" key={`${m.provider}/${m.model}`}><span className="min-w-0 truncate text-task-text">{m.model} <span className="text-task-text-muted">{m.provider}</span></span><span className="shrink-0 tabular-nums text-task-text-muted">{m.analyses} reviews{m.backup_used ? `, ${m.backup_used} as backup` : ""}</span></li>)}</ul> : null}
    </Panel>
    {editing && s.choices ? <AccessDrawer onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setFlash("Recording settings saved."); settings.reload(); }} settings={s} /> : null}
  </div>;
}

/** Used only for the estimated figures in Analytics. */
function AverageSale({ settings, onSaved }: { settings: WorkspaceSettings; onSaved: () => void }) {
  const { inr, can_change: canChange } = settings.ticket;
  const [value, setValue] = useState(inr === null ? "" : String(inr));
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  if (!canChange && inr === null) return null;
  const save = async () => { setBusy(true); setError(null); try { await saveAverageSale(value.trim() ? Number(value) : null); onSaved(); } catch (cause) { setError(cause instanceof WorkspaceError ? cause.message : "Not saved."); } finally { setBusy(false); } };
  return <Panel info="Estimated sales in Analytics are converted chats × this amount. Leave it blank to hide them." title="Average sale">
    {canChange ? <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); void save(); }}><label className="block"><span className="label">Amount in ₹</span><input className="field w-44" inputMode="numeric" min={1} onChange={(event) => setValue(event.target.value)} type="number" value={value} /></label><Button disabled={busy || value.trim() === (inr === null ? "" : String(inr))} type="submit">Save</Button></form> : <p className="font-semibold text-task-text">{siMoney(inr ?? 0)}</p>}
    {error ? <p className="mt-2 text-sm text-danger" role="alert">{error}</p> : null}
  </Panel>;
}

function AccessDrawer({ settings, onClose, onSaved }: { settings: WorkspaceSettings; onClose: () => void; onSaved: () => void }) {
  const choices = settings.choices!; // Only opened when the server sent choices.
  const [enabled, setEnabled] = useState(settings.config.enabled);
  const [people, setPeople] = useState(() => new Set(settings.config.employees.map((e) => e.id)));
  const [branches, setBranches] = useState(() => new Set(settings.config.branches.map((b) => b.id)));
  const [days, setDays] = useState(String(settings.config.retention_days));
  const [alerts, setAlerts] = useState(settings.config.coaching_enabled);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = (set: Set<string>, id: string) => { const next = new Set(set); if (next.has(id)) next.delete(id); else next.add(id); return next; };
  const save = async () => {
    const retention = Number(days);
    if (!Number.isInteger(retention) || retention < 1 || retention > 90) { setError("Keep audio for 1 to 90 days."); return; }
    setBusy(true); setError(null);
    try { await saveRecordingAccess({ enabled, employeeIds: [...people], branchIds: [...branches], retentionDays: retention, coachingEnabled: alerts }); onSaved(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Not saved."); } finally { setBusy(false); }
  };
  const shown = choices.employees.filter((e) => e.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <Drawer footer={<><Button className="flex-1" onClick={onClose} type="button" variant="ghost">Cancel</Button><Button className="flex-1" disabled={busy} onClick={() => void save()} type="button">{busy ? "Saving…" : "Save"}</Button></>} onClose={onClose} title="Recording">
    <div className="space-y-5">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-task-text"><input checked={enabled} className="size-5 accent-gold" data-autofocus onChange={(e) => setEnabled(e.target.checked)} type="checkbox" />Recording on</label>
      <label className="block"><span className="label">Keep audio for (days)</span><input className="field" inputMode="numeric" max={90} min={1} onChange={(e) => setDays(e.target.value)} type="number" value={days} /></label>
      <label className="flex min-h-11 items-center gap-3 text-sm text-task-text"><input checked={alerts} className="size-5 accent-gold" onChange={(e) => setAlerts(e.target.checked)} type="checkbox" />Tell managers about serious SOP issues</label>
      <fieldset><legend className="label">Stores ({branches.size})</legend>
        <div className="space-y-1">{choices.branches.map((b) => <label className="flex min-h-11 items-center gap-3 text-sm text-task-text" key={b.id}><input checked={branches.has(b.id)} className="size-5 accent-gold" onChange={() => setBranches(toggle(branches, b.id))} type="checkbox" />{b.name}</label>)}</div></fieldset>
      <fieldset><legend className="label">People ({people.size})</legend>
        <input aria-label="Find a person" className="field mb-2" onChange={(e) => setFilter(e.target.value)} placeholder="Find a person" type="search" value={filter} />
        <div className="space-y-1">{shown.map((e) => <label className="flex min-h-11 items-center gap-3 text-sm text-task-text" key={e.id}><input checked={people.has(e.id)} className="size-5 accent-gold" onChange={() => setPeople(toggle(people, e.id))} type="checkbox" />{e.name}</label>)}</div></fieldset>
    </div>
  </Drawer>;
}
