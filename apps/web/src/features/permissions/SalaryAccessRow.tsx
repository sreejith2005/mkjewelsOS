import { useCallback, useEffect, useState } from "react";
import type { SalaryAccess, SalaryAccessKind } from "@jewelos/core/attendance";
import { loadSalaryAccess, removeSalaryAccess, saveSalaryAccess } from "@jewelos/data/attendance/salary";
import { toast } from "sonner";
import { Segmented } from "@/components/kit";
import { errorMessage } from "@/lib/format";

type Level = "none" | "see" | "change" | "stores" | "master";

/** Salary amounts beside the other Attendance rights: the same list as Salary > Who sees salary, saved at once. */
export function SalaryAccessRow({ kind, id, name }: Readonly<{ kind: SalaryAccessKind; id: string; name: string }>) {
  const [data, setData] = useState<SalaryAccess | null>(null);
  const [busy, setBusy] = useState(false);
  // Only salary masters read the list; for anyone else, and before migration 0676, there is no row.
  const load = useCallback(() => loadSalaryAccess().then(setData, () => setData(null)), []);
  useEffect(() => { void load(); }, [load, id]);
  if (!data || data.rules.some((rule) => rule.target === undefined)) return null;
  const rules = data.rules.filter((rule) => rule.kind === kind && rule.target === id);
  const all = rules.find((rule) => !rule.branch_id);
  const level: Level = rules.some((rule) => rule.is_master) ? "master" : all ? all.can_change ? "change" : "see" : rules.length ? "stores" : "none";
  const set = async (next: Level) => {
    if (next === level) return;
    setBusy(true);
    try {
      for (const rule of rules) if (next === "none" || rule.branch_id) await removeSalaryAccess(rule.id);
      if (next === "see" || next === "change") await saveSalaryAccess({ kind, id, branch_id: null, can_change: next === "change" });
      toast.success("Salary access saved");
    } catch (cause) { toast.error(errorMessage(cause)); }
    await load(); setBusy(false);
  };
  return <div><p className="mb-1.5 text-sm font-semibold text-task-text">Salary of every store</p>
    {level === "master" ? <p className="text-sm text-task-text-muted">Salary master: sees and changes everything. Change it in Attendance, Salary, Who sees salary.</p>
      : <fieldset aria-label={`Salary for ${name}`} disabled={busy}><Segmented<Level> label="Salary of every store" onChange={(next) => void set(next)} options={[{ id: "none", label: "No access" }, { id: "see", label: "View only" }, { id: "change", label: "Change" }, ...(level === "stores" ? [{ id: "stores" as const, label: "Some stores" }] : [])]} value={level} /></fieldset>}
    <p className="mt-1.5 text-xs text-task-text-muted">Saved at once.</p></div>;
}
