import { getSupabase } from "@jewelos/api-client/client";
import type { Json } from "@jewelos/core";
import { FMS_UPLOAD_FIELD_TYPES, type FmsImportedField } from "@jewelos/core";

type Rpc = PromiseLike<{ data: unknown; error: { message: string } | null }>;
async function result(request: Rpc) {
  const { data, error } = await request;
  if (error) throw new Error(error.message);
  return data;
}
export const beginFmsUpload = (flowId: string, batchId: string, name: string, total: number) =>
  result(getSupabase().rpc("begin_fms_upload", { p_flow_id: flowId, p_batch_id: batchId, p_file_name: name, p_total_rows: total }));
export const appendFmsUpload = (batchId: string, first: number, rows: Json) =>
  result(getSupabase().rpc("append_fms_upload_rows", { p_batch_id: batchId, p_first_row: first, p_rows: rows }));
export const prepareFmsUpload = (batchId: string) => result(getSupabase().rpc("prepare_fms_upload", { p_batch_id: batchId }));
export const confirmFmsUpload = (batchId: string) => result(getSupabase().rpc("confirm_fms_upload", { p_batch_id: batchId }));
export const retryFmsUpload = (batchId: string) => result(getSupabase().rpc("retry_fms_upload", { p_batch_id: batchId }));

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const items = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === "string" ? value : "";
const count = (value: unknown) => typeof value === "number" ? value : 0;
const counts = (value: unknown) => Object.fromEntries(Object.entries(record(value)).map(([key, number]) => [key,count(number)]));
export const parseFmsImportedFields = (raw: unknown): FmsImportedField[] => items(raw).flatMap(value => {
  const row = record(value);
  if (typeof row.id !== "string" || typeof row.label !== "string" ||
    (typeof row.value !== "string" && typeof row.value !== "number" && typeof row.value !== "boolean")) return [];
  return [{ id: row.id, label: row.label, value: row.value, prefillKey: text(row.prefillKey) || undefined, type: FMS_UPLOAD_FIELD_TYPES.find(type => type === row.type) }];
});
const batchSummary = (raw: unknown) => {
  const v = record(raw);
  return { id: text(v.id), status: text(v.status), counts: counts(v.counts), total: count(v.totalRows) };
};
export async function getFmsUploadBatch(batchId: string, status: string, offset: number) {
  const v = record(await result(getSupabase().rpc("get_fms_upload_batch", { p_batch_id: batchId, ...(status ? { p_status: status } : {}), p_offset: offset })));
  return { ...batchSummary(v), mayWrite: v.mayWrite === true, rows: items(v.rows).map(raw => {
    const row = record(raw);
    return { row: count(row.row), status: text(row.status), detail: text(row.detail), reference: text(row.reference), values: parseFmsImportedFields(row.values) };
  }) };
}
/** How many of the upload's phone numbers are clients (migration 0636); null without CRM access. */
export async function getFmsUploadClientMatches(batchId: string): Promise<Readonly<{ withPhone: number; withoutPhone: number; clients: number }> | null> {
  const value = await result(getSupabase().rpc("fms_upload_client_matches", { p_batch_id: batchId }));
  if (!value) return null;
  const v = record(value);
  return { withPhone: count(v.with_phone), withoutPhone: count(v.without_phone), clients: count(v.clients) };
}
export async function listFmsUploadBatches(flowId: string, offset: number) {
  const value = await result(getSupabase().rpc("list_fms_upload_batches", { p_flow_id: flowId, p_offset: offset }));
  return items(value).map(raw => {
    const row = record(raw);
    return { ...batchSummary(row), name: text(row.name), uploader: text(row.uploader), createdAt: text(row.createdAt), version: count(row.version) };
  });
}
export async function listFmsUploadRecords(flowId: string, search: string, status: string, offset: number) {
  const value = record(await result(getSupabase().rpc("list_fms_upload_records", {
    p_flow_id: flowId, p_search: search, ...(status ? { p_status: status } : {}), p_offset: offset,
  })));
  return { counts: counts(value.counts), records: items(value.records).map(raw => {
    const row = record(raw);
    return { id: text(row.id), reference: text(row.reference), title: text(row.title), status: text(row.status), stage: text(row.stage),
      assignee: text(row.assignee), due: text(row.dueAt), importedAt: text(row.importedAt), batchId: text(row.batchId), values: parseFmsImportedFields(row.values) };
  }) };
}
