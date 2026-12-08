import { useEffect, useState } from "react";
import { Gavel } from "lucide-react";
import { toast } from "sonner";
import { TASK_PENALTY_MAX_POINTS, validateTaskPenaltySettings } from "@jewelos/core";
import { loadTaskPenaltySettings, saveTaskPenaltySettings } from "@jewelos/data/tasks/delegation";
import { Button } from "@/components/ui";
import { Panel } from "@/features/analytics/components";

/**
 * Settings › Task penalty points (migration 0517). Organization admins choose
 * how many points one delayed task and one overdue task count for on the
 * Dashboard. Display only: no salary or payroll is calculated from it.
 */
export function TaskPenaltyCard() {
  const [late, setLate] = useState("");
  const [overdue, setOverdue] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    loadTaskPenaltySettings(controller.signal)
      .then((settings) => { setLate(String(settings.pointsPerLateTask)); setOverdue(String(settings.pointsPerOverdueTask)); setLoaded(true); })
      .catch(() => { if (!controller.signal.aborted) setError("The penalty points could not be loaded."); });
    return () => controller.abort();
  }, []);

  const save = async () => {
    const result = validateTaskPenaltySettings({ pointsPerLateTask: Number(late), pointsPerOverdueTask: Number(overdue) });
    if (typeof result === "string") { setError(result); return; }
    setError(null);
    setSaving(true);
    try {
      await saveTaskPenaltySettings(result);
      toast.success("Penalty points saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The penalty points could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel description="How many points each delayed or overdue task adds to a person's total on the Dashboard. Points are a score only; no salary is changed." id="settings-task-penalty" title="Task penalty points">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className="mb-1 block text-xs font-medium text-task-text-muted">Points per delayed task</span>
            <input className="task-field" disabled={!loaded || saving} inputMode="numeric" max={TASK_PENALTY_MAX_POINTS} min={0} onChange={(event) => setLate(event.target.value)} step={1} type="number" value={late} />
            <span className="mt-1 block text-[0.6875rem] text-task-text-muted">Completed after its deadline</span>
          </label>
          <label>
            <span className="mb-1 block text-xs font-medium text-task-text-muted">Points per overdue task</span>
            <input className="task-field" disabled={!loaded || saving} inputMode="numeric" max={TASK_PENALTY_MAX_POINTS} min={0} onChange={(event) => setOverdue(event.target.value)} step={1} type="number" value={overdue} />
            <span className="mt-1 block text-[0.6875rem] text-task-text-muted">Not done and past its deadline</span>
          </label>
        </div>
        {error ? <p className="text-sm text-task-overdue" role="alert">{error}</p> : null}
        <Button disabled={!loaded || saving} onClick={() => void save()}><Gavel />{saving ? "Saving…" : "Save penalty points"}</Button>
      </div>
    </Panel>
  );
}
