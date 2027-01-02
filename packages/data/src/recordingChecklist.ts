import { supabase, type Json } from "@jewelos/api-client";
import type { ChecklistArea, ChecklistPage, SopDocumentChoice } from "@jewelos/core";
import { recordingFail } from "./recordingWorkspace";

/** The SOP checklist (migration 0692). The documents are those of Ask Kiara; the server checks the person and every sentence. */
type Answer = PromiseLike<{ data?: unknown; error: { message?: string; code?: string } | null }>;
async function read<T>(call: Answer): Promise<T> {
  const { data, error } = await call;
  if (error) recordingFail(error);
  return data as T; // Built field by field by the recording_checklist_* functions.
}
export const fetchChecklistPage = () => read<ChecklistPage>(supabase.rpc("recording_checklist_page"));
export const fetchSopDocuments = () => read<readonly SopDocumentChoice[]>(supabase.rpc("recording_checklist_documents"));
export const saveChecklist = (draftId: string, revision: number, areas: readonly ChecklistArea[]) => read<number>(supabase.rpc("recording_checklist_save", { p_draft_id: draftId, p_revision: revision, p_areas: areas as unknown as Json })); // Plain JSON data.
export const dropChecklist = (draftId: string) => read<void>(supabase.rpc("recording_checklist_drop", { p_draft_id: draftId }));
export const copyChecklist = () => read<string>(supabase.rpc("recording_checklist_copy"));
export const tryChecklist = (draftId: string, revision: number, sessions: readonly string[]) => read<void>(supabase.rpc("recording_checklist_try", { p_draft_id: draftId, p_revision: revision, p_session_ids: [...sessions] }));
export const applyChecklist = (draftId: string, revision: number) => read<number>(supabase.rpc("recording_checklist_use", { p_draft_id: draftId, p_revision: revision }));
/** Answers at once; the page then shows when the draft is there. */
export async function makeChecklist(documentIds: readonly string[]): Promise<void> {
  const { error } = await supabase.functions.invoke("sop-checklist", { body: { document_ids: documentIds } });
  if (!error) return;
  const response: unknown = (error as { context?: unknown }).context;
  const code = response instanceof Response ? ((await response.json().catch(() => null)) as { code?: string } | null)?.code : undefined;
  recordingFail(code ? { message: code } : null);
}
