import { useCallback, useEffect, useState } from "react";
import { canViewTaskControl } from "@jewelos/core";
import { fetchEmployeeTaskProgress } from "@/features/analytics/api";
import type { EmployeeProgress, ProgressCounts } from "@/features/analytics/types";
import { totals } from "@/features/taskControl/filters";

export type TeamToday = Readonly<{ progress: EmployeeProgress; summary: ProgressCounts }>;

/**
 * Leaders (the Task Control oversight roles) mostly delegate, so their own task
 * list is often empty. Home shows them today's team work from the same server
 * contract Task Control uses (get_employee_task_progress, default range = today),
 * which authorizes the caller and scopes managers to their branch. A failure only
 * hides the section; it never affects the personal work queue.
 */
export function useTeamToday(role: string | undefined): { team: TeamToday | null; refresh: () => void } {
  const enabled = !!role && canViewTaskControl(role);
  const [team, setTeam] = useState<TeamToday | null>(null);
  const [generation, setGeneration] = useState(0);
  const refresh = useCallback(() => setGeneration((value) => value + 1), []);
  useEffect(() => {
    if (!enabled) { setTeam(null); return; }
    let cancelled = false;
    fetchEmployeeTaskProgress({})
      .then((progress) => {
        const employees = progress.employees.map((row) => ({ ...row, overdue: Number.isFinite(row.overdue) ? row.overdue : 0 }));
        const departments = progress.departments.map((row) => ({ ...row, overdue: Number.isFinite(row.overdue) ? row.overdue : 0 }));
        if (!cancelled) setTeam({ progress: { ...progress, employees, departments }, summary: totals(employees) });
      })
      .catch(() => { if (!cancelled) setTeam(null); });
    return () => { cancelled = true; };
  }, [enabled, generation]);
  return { team, refresh };
}
