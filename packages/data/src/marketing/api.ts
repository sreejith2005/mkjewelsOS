/**
 * Marketing (migrations 0573-0576). Every read and write is one of the database's marketing_* functions, called as the
 * signed-in person; the database checks access, versions and approvals, and records the change.
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import type { MarketingFunctions } from "@jewelos/core/marketing/rpc";
import { newRequestKey, uploadBody, type UploadSource } from "../runtime";
import { writeError } from "../writeErrors";

type Name = keyof MarketingFunctions;
type Args<N extends Name> = MarketingFunctions[N]["Args"];
export type Row = Readonly<Record<string, unknown>> & Readonly<{ id: string; version: number }>;
export type Page<T = Row> = Readonly<{ rows: readonly T[]; total: number; hidden?: boolean }>;
export type Filters = Readonly<Record<string, string | boolean>>;

/** Reads that a dropped connection interrupted are tried again; they change nothing. The shape is the function's own. */
export async function marketingRead<T, N extends Name = Name>(name: N, args: Args<N>): Promise<T> {
  const { data, error } = await retryInterruptedRead(async () => await db().rpc(name, args));
  if (error) throw writeError(error.message);
  return data as unknown as T;
}
export async function marketingWrite<T, N extends Name = Name>(name: N, args: Args<N>): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw writeError(error.message);
  return data as unknown as T;
}

export const listMarketing = <T = Row>(entity: string, filters: Filters = {}, limit = 50, offset = 0) => marketingRead<Page<T>, "marketing_list">("marketing_list", { p_entity: entity, p_filters: filters, p_limit: limit, p_offset: offset });
export type Saved = Readonly<{ id: string; version: number; ref?: string | null; waiting?: string }>;
export const saveMarketing = (entity: string, id: string | null, version: number | null, data: Readonly<Record<string, unknown>>) => marketingWrite<Saved, "marketing_save">("marketing_save", { p_entity: entity, p_id: id, p_version: version, p_data: data as Json });

export const MARKETING_FILE_LIMIT = 50 * 1024 * 1024;
export const MARKETING_FILE_TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const BUCKET = "marketing-evidence";
export type EvidenceTarget = "activity" | "campaign" | "proposal" | "agency" | "invoice";

/** Uploads a file to its record's private folder, then registers it. A file that cannot be registered is removed again. */
export async function addMarketingFile(tenantId: string, target: EvidenceTarget, targetId: string, file: UploadSource, details: Readonly<{ category?: string; title?: string; report_id?: string; replaces_id?: string }> = {}): Promise<string> {
  const extension = /\.([a-z0-9]+)$/.exec(file.name.toLowerCase())?.[1] ?? "";
  const type = MARKETING_FILE_TYPES[extension];
  if (!type || file.size < 1 || file.size > MARKETING_FILE_LIMIT) throw new Error("Choose a photo, video, PDF, Excel, Word, PowerPoint or CSV file up to 50 MB");
  const path = `${tenantId}/${target}/${targetId}/${newRequestKey()}.${extension}`;
  const { error } = await db().storage.from(BUCKET).upload(path, uploadBody(file), { contentType: type, upsert: false });
  if (error) throw new Error(/row-level security/i.test(error.message) ? "You cannot add files to this record now" : error.message);
  try {
    return await marketingWrite<string, "marketing_evidence_add">("marketing_evidence_add", { p_data: { ...details, target, target_id: targetId, storage_path: path, file_name: file.name.slice(0, 200) } });
  } catch (cause) {
    try { await db().storage.from(BUCKET).remove([path]); } catch { /* the registration error is the one to show */ }
    throw cause;
  }
}

/** A link that opens the file for one minute; the database decides who gets its address. */
export async function marketingFileUrl(id: string): Promise<string> {
  const path = await marketingRead<string, "marketing_evidence_path">("marketing_evidence_path", { p_id: id });
  const { data, error } = await db().storage.from(BUCKET).createSignedUrl(path, 60);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
