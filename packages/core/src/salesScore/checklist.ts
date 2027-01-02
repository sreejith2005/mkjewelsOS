import type { SalesCheck } from "./analysis";

/** The SOP checklist (migration 0692). Every step that came from a document keeps its sentence; the database compares it. */
export type StepSource = Readonly<{ document_id: string; version_id: string; title: string; heading?: string; text: string }>;
/** `how`: heard on the recording, looked at by the manager, or not checked at all. */
export type ChecklistStep = Readonly<{ key: string; label: string; must: boolean; how: "recording" | "manager" | "none"; when: string | null; source: StepSource | null }>;
export type ChecklistArea = Readonly<{ label: string; steps: readonly ChecklistStep[] }>;
export type ChecklistTrial = Readonly<{ session_id: string; state: "pending" | "leased" | "done" | "dead"; /** Of the draft as it is now. */ current: boolean; title: string | null; employee_name: string; recorded_at: string; result: Readonly<{ status: string; checks: readonly SalesCheck[] }> | null }>;
export type ChecklistDraft = Readonly<{ id: string; revision: number; state: "making" | "ready" | "failed"; error: string | null; sources: readonly Readonly<{ document_id: string; title: string }>[]; areas: readonly ChecklistArea[]; trials: readonly ChecklistTrial[] }>;
export type ChecklistPage = Readonly<{ can_manage: boolean; /** False: a second person has to approve. */ can_use: boolean; active: Readonly<{ version: number; since: string | null; areas: readonly ChecklistArea[]; sources: readonly Readonly<{ title: string; newer: boolean; gone: boolean }>[] }>; draft: ChecklistDraft | null }>;
export type SopDocumentChoice = Readonly<{ id: string; title: string; departments: readonly string[]; words: number | null; updated_at: string; in_use: boolean }>;

const plain = (value: string) => value.trim().toLowerCase();
/** What stops a draft from being saved, in words; null when nothing does. The server checks the same and the sentences. */
export function checklistFault(areas: readonly ChecklistArea[]): string | null {
  const steps = areas.flatMap((area) => area.steps); const names = new Set(areas.map((area) => plain(area.label)).filter(Boolean));
  if (!areas.length || names.size < areas.length || areas.some((area) => !area.steps.length || area.steps.length > 8)) return "Every area needs its own name and 1 to 8 steps.";
  if (areas.length > 12 || steps.length > 60) return "At most 12 areas and 60 steps.";
  return steps.every((step) => plain(step.label)) ? steps.some((step) => step.how === "recording") ? null : "At least one step must be heard on the recording." : "Every step needs words.";
}
/** What a draft changes against the checklist in use: by key, else by its words. */
export function checklistChanges(now: readonly ChecklistArea[], draft: readonly ChecklistArea[]): Readonly<{ of: ReadonlyMap<string, "new" | "changed">; gone: readonly string[] }> {
  const old = now.flatMap((area) => area.steps); const of = new Map<string, "new" | "changed">(); const kept = new Set<string>();
  for (const step of draft.flatMap((area) => area.steps)) {
    const same = old.find((item) => item.key === step.key) ?? old.find((item) => plain(item.label) === plain(step.label));
    if (!same) { of.set(step.key, "new"); continue; }
    kept.add(same.key); if (plain(same.label) !== plain(step.label) || same.must !== step.must || same.how !== step.how || (same.when ?? "") !== (step.when ?? "")) of.set(step.key, "changed");
  }
  return { of, gone: old.filter((item) => !kept.has(item.key)).map((item) => item.label) };
}
