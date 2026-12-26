import { getSupabase as db } from "@jewelos/api-client/client";
import { isStaleSaveError } from "@jewelos/core";
import { newRequestKey } from "../runtime";

/**
 * Deleting FMS work from Task Control (0619): one visit of one stage, or one whole run. The server
 * previews what a deletion would do, gives a token of the state it looked at, and deletes only
 * while that token still holds. Nothing here deletes a workflow, a submitted form or a file.
 */
export type FmsDeletionScope = "stage" | "run";
export type FmsDeletionBlock = "system_step" | "join_waiting" | "parallel_running" | "answer_needed" | "recorded_conversation" | "history_super_admin";
export type FmsDeletionVisit = Readonly<{ id: string; stage_name: string; visit_number: number; status: string; due: string | null; done_at: string | null; assignees: readonly string[] }>;
export type FmsDeletionImpact = Readonly<{
  scope: FmsDeletionScope; target_id: string; instance_id: string; reference_number: string; flow_name: string; run_status: string;
  stage_name: string | null; visit_number: number | null; visits: readonly FmsDeletionVisit[];
  counts: Readonly<{ stages: number; open: number; completed: number; assignments: number; task_mirrors: number; notifications: number; forms_kept: number; files_kept: number; customer_history_kept: number }>;
  linked_runs: readonly Readonly<{ reference_number: string; flow_name: string; status: string }>[];
  holds_run: boolean; removes_history: boolean; blocked: FmsDeletionBlock | null; typed_confirmation: boolean; token: string;
}>;
export type FmsDeletionResult = Readonly<{ outcome: "deleted" | "already_deleted"; reference_number: string; run_on_hold: boolean }>;

/** Why the server will not do it, and what to do instead. */
export const FMS_DELETION_BLOCK_TEXT: Readonly<Record<FmsDeletionBlock, string>> = {
  system_step: "This is an automatic step, not someone's work.",
  join_waiting: "A later step is waiting for this finished step. Finish the run first, or delete the entire run.",
  parallel_running: "Another branch of this run is still working alongside it. Finish that branch first, or delete the entire run.",
  answer_needed: "A later step still reads this step's answer. Finish the run first, or delete the entire run.",
  recorded_conversation: "A recorded conversation points to this run as its follow-up. Cancel the run instead.",
  history_super_admin: "It includes finished work. Only a Super Admin can delete that.",
};

const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const COUNTS = ["stages", "open", "completed", "assignments", "task_mirrors", "notifications", "forms_kept", "files_kept", "customer_history_kept"];

/** A deletion is never confirmed on a preview that could not be read in full. */
export function parseFmsDeletionImpact(value: unknown): FmsDeletionImpact {
  const counts = record(value) ? value.counts : null;
  if (!record(value) || (value.scope !== "stage" && value.scope !== "run") || !["target_id", "instance_id", "reference_number", "flow_name", "token"].every((key) => typeof value[key] === "string" && value[key])
    || !Array.isArray(value.visits) || !Array.isArray(value.linked_runs) || !record(counts) || !COUNTS.every((key) => Number.isSafeInteger(counts[key]))
    || !["holds_run", "removes_history", "typed_confirmation"].every((key) => typeof value[key] === "boolean")
    || !(value.blocked === null || typeof value.blocked === "string")) throw new Error("The deletion preview could not be read. Refresh and try again.");
  // Every field the dialogs read has been checked above.
  return value as unknown as FmsDeletionImpact;
}

export async function previewFmsDeletion(visitId: string): Promise<Readonly<Record<FmsDeletionScope, FmsDeletionImpact>>> {
  const { data, error } = await db().rpc("preview_fms_runtime_deletion", { p_visit_id: visitId });
  if (error) throw new Error(error.message);
  if (!record(data)) throw new Error("The deletion preview could not be read. Refresh and try again.");
  return { stage: parseFmsDeletionImpact(data.stage), run: parseFmsDeletionImpact(data.run) };
}

/** One impact for each chosen step, or one for each of their runs, however many pages the selection spans. */
export async function previewFmsDeletions(scope: FmsDeletionScope, visitIds: readonly string[]): Promise<FmsDeletionImpact[]> {
  const byTarget = new Map<string, FmsDeletionImpact>();
  const ids = [...new Set(visitIds)];
  const batchSize = 25;
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const { data, error } = await db().rpc("preview_fms_runtime_deletions", { p_scope: scope, p_visit_ids: ids.slice(offset, offset + batchSize) });
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error("The deletion preview could not be read. Refresh and try again.");
    for (const row of data) { const impact = parseFmsDeletionImpact(row); byTarget.set(impact.target_id, impact); }
  }
  return [...byTarget.values()];
}

/** The work changed after the preview; the person must look again before anything is deleted. */
export class FmsDeletionStaleError extends Error {}

export async function deleteFmsRuntimeWork(impact: FmsDeletionImpact, reason: string, confirmation: string, requestKey: string = newRequestKey()): Promise<FmsDeletionResult> {
  if (!reason.trim()) throw new Error("Enter a reason so the deletion can be audited.");
  const { data, error } = await db().rpc("delete_fms_runtime_work_with_audit", {
    p_scope: impact.scope, p_target_id: impact.target_id, p_token: impact.token, p_reason: reason.trim(), p_confirmation: confirmation, p_request_key: requestKey,
  });
  if (error) {
    if (isStaleSaveError(error)) throw new FmsDeletionStaleError(error.message);
    throw new Error(error.message);
  }
  if (!record(data) || (data.outcome !== "deleted" && data.outcome !== "already_deleted")) throw new Error("The server did not confirm the deletion. Refresh to see its state.");
  return { outcome: data.outcome, reference_number: String(data.reference_number ?? impact.reference_number), run_on_hold: data.run_on_hold === true };
}
