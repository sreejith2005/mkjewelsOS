import { useCallback, useEffect, useState, type FormEvent } from "react";
import { ShieldCheck } from "@/components/icons";
import {
  formatIndiaDateTime,
} from "@jewelos/core";
import {
  SUPERVISION_ACTION_LABELS,
  SUPERVISION_ACTIONS_NEEDING_REMARK,
  SUPERVISION_GAP_LABELS,
  SUPERVISION_ORIGIN_LABELS,
  type SupervisionAction,
} from "@jewelos/core/analytics/supervision";
import {
  type WorkSupervision,
} from "@jewelos/core/processCoordinators";
import { fetchWorkSupervision, recordSupervisionActivity, type WorkRef } from "@jewelos/data/users/processCoordinators";
import { Button, Notice } from "@/components/ui";

const ACTIONS: ReadonlyArray<[SupervisionAction, string]> = [
  ["follow_up", "Mark followed up"],
  ["reminder", "Send reminder"],
  ["progress_request", "Ask for an update"],
  ["remark", "Add remark"],
  ["flag", "Flag"],
  ["escalate", "Escalate"],
  ["schedule_follow_up", "Plan next follow-up"],
];

/**
 * Process Coordinators for one task or FMS step (migration 0497). Closed by default and loaded
 * only when opened, so a task feed issues no supervision requests. A coordinator follows up
 * here; nothing in this panel can complete, approve, reassign or edit the work, and the server
 * refuses those actions for a coordinator anyway.
 */
export function TaskSupervision({ work }: Readonly<{ work: WorkRef }>) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<WorkSupervision | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [action, setAction] = useState<SupervisionAction>("reminder");
  const [doer, setDoer] = useState("");
  const [remark, setRemark] = useState("");
  const [nextAt, setNextAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { taskId, stageId } = work;

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      setData(await fetchWorkSupervision(taskId ? { taskId } : { stageId: stageId ?? "" }, signal));
      setError(null);
    } catch (caught) {
      if (!signal?.aborted) setError(caught instanceof Error ? caught.message : "Unable to load Process Coordinators");
    }
  }, [taskId, stageId]);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [open, load]);

  const active = data?.supervisions.filter((s) => s.active) ?? [];
  const history = data?.supervisions.filter((s) => !s.active) ?? [];
  const doers = [...new Map(active.map((s) => [s.doer_id, s.doer_name])).entries()];
  const needsRemark = SUPERVISION_ACTIONS_NEEDING_REMARK.has(action);
  const actions = data?.escalationOpen ? [...ACTIONS.filter(([a]) => a !== "escalate"), ["resolve_escalation", "Resolve escalation"] as [SupervisionAction, string]] : ACTIONS;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const count = await recordSupervisionActivity(work, {
        action,
        doerId: doer || undefined,
        remark: remark.trim() || undefined,
        nextFollowUpAt: nextAt ? new Date(nextAt).toISOString() : undefined,
      });
      setRemark("");
      setNextAt("");
      setDone(`${SUPERVISION_ACTION_LABELS[action] ?? "Saved"}${count > 1 ? ` for ${count} people` : ""}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to record the follow-up");
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded-xl border border-task-border bg-task-bg" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 text-sm font-medium text-task-text"><ShieldCheck className="size-4 text-task-text-muted" /> Process Coordinators</summary>
      {open ? (
        <div className="space-y-3 border-t border-task-border p-3 text-sm">
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {!data && !error ? <div aria-label="Loading Process Coordinators" className="skeleton h-16 rounded-lg" role="status" /> : null}
          {data ? (
            <>
              {active.length === 0 ? <p className="text-task-text-muted">No Process Coordinator supervises this work.</p> : (
                <ul className="space-y-1.5">
                  {active.map((s) => (
                    <li key={s.id}>
                      <span className="font-medium text-task-text">{s.coordinator_name ?? "Coverage required"}</span>
                      <span className="text-task-text-muted"> · supervises {s.doer_name} · {SUPERVISION_ORIGIN_LABELS[s.origin] ?? s.origin}{s.on_behalf_of_name ? ` for ${s.on_behalf_of_name}` : ""}</span>
                      {s.gap_reason ? <span className="block text-xs text-warning">{SUPERVISION_GAP_LABELS[s.gap_reason] ?? s.gap_reason}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
              {data.escalationOpen ? <Notice tone="task">This work is escalated.</Notice> : null}
              {data.canFollowUp ? (
                <form className="grid gap-2 rounded-lg border border-task-border p-2.5" onSubmit={submit}>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="text-xs text-task-text-muted">Follow-up
                      <select className="task-field mt-1 min-h-10 w-full text-sm" onChange={(event) => setAction(event.target.value as SupervisionAction)} value={action}>
                        {actions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    {doers.length > 1 ? (
                      <label className="text-xs text-task-text-muted">Doer
                        <select className="task-field mt-1 min-h-10 w-full text-sm" onChange={(event) => setDoer(event.target.value)} value={doer}>
                          <option value="">Everyone on this work</option>
                          {doers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                        </select>
                      </label>
                    ) : null}
                  </div>
                  <label className="text-xs text-task-text-muted">{needsRemark ? "Remark (required)" : "Remark (optional)"}
                    <textarea className="task-field mt-1 min-h-16 w-full text-sm" maxLength={2000} onChange={(event) => setRemark(event.target.value)} required={needsRemark} value={remark} />
                  </label>
                  {action === "schedule_follow_up" ? (
                    <label className="text-xs text-task-text-muted">Next follow-up
                      <input className="task-field mt-1 min-h-10 w-full text-sm" onChange={(event) => setNextAt(event.target.value)} required type="datetime-local" value={nextAt} />
                    </label>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button className="bg-task-accent text-task-text hover:bg-task-accent/90" disabled={busy || (needsRemark && !remark.trim())} type="submit">{busy ? "Saving…" : "Save follow-up"}</Button>
                    {done ? <span aria-live="polite" className="text-xs text-success">{done}</span> : null}
                  </div>
                  <p className="text-[0.6875rem] text-task-text-muted">The Doer is notified. Follow-ups never change the task itself.</p>
                </form>
              ) : null}
              {data.activities.length ? (
                <div>
                  <h4 className="text-xs font-semibold text-task-text-muted">Follow-ups</h4>
                  <ul className="mt-1 space-y-1.5">
                    {data.activities.map((a) => (
                      <li className="text-xs" key={a.id}>
                        <span className="font-medium text-task-text">{SUPERVISION_ACTION_LABELS[a.action] ?? a.action}</span>
                        <span className="text-task-text-muted"> · {a.actor_name} → {a.doer_name} · {formatIndiaDateTime(a.created_at)}</span>
                        {a.remark ? <span className="block whitespace-pre-wrap text-task-text">{a.remark}</span> : null}
                        {a.next_follow_up_at ? <span className="block text-task-text-muted">Next follow-up {formatIndiaDateTime(a.next_follow_up_at)}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {history.length ? (
                <details className="text-xs">
                  <summary className="min-h-10 cursor-pointer py-2 text-task-text-muted">Earlier coordinators ({history.length})</summary>
                  <ul className="space-y-1">
                    {history.map((s) => <li className="text-task-text-muted" key={s.id}>{s.coordinator_name ?? "Coverage required"} for {s.doer_name} · {SUPERVISION_ORIGIN_LABELS[s.origin] ?? s.origin} · {formatIndiaDateTime(s.assigned_at)} → {formatIndiaDateTime(s.ended_at)}{s.end_reason ? ` (${s.end_reason.replaceAll("_", " ")})` : ""}</li>)}
                  </ul>
                </details>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
