/**
 * Marketing (migrations 0573-0578). Every read and write is one of the database's marketing functions, called as the
 * signed-in person; the database checks access and versions, and records the change.
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import type { MarketingFunctions } from "@jewelos/core/marketing/rpc";
import type { Agency, Campaign, CampaignRow, KindResult, MarketingHome, MarketingStart, Spend, Work } from "@jewelos/core/marketing";
import { newRequestKey, uploadBody, type UploadSource } from "../runtime";
import { writeError } from "../writeErrors";

type Name = keyof MarketingFunctions;
type Args<N extends Name> = MarketingFunctions[N]["Args"];

/** Reads that a dropped connection interrupted are tried again; they change nothing. The shape is the function's own. */
async function read<T, N extends Name = Name>(name: N, args: Args<N>): Promise<T> {
  const { data, error } = await retryInterruptedRead(async () => await db().rpc(name, args));
  if (error) throw writeError(error.message);
  return data as unknown as T;
}
async function write<T, N extends Name = Name>(name: N, args: Args<N>): Promise<T> {
  const { data, error } = await db().rpc(name, args);
  if (error) throw writeError(error.message);
  return data as unknown as T;
}
const NONE = {} as Record<PropertyKey, never>;

export const readMarketingStart = () => read<MarketingStart, "marketing_simple_start">("marketing_simple_start", NONE);
export const readMarketingHome = () => read<MarketingHome, "marketing_simple_home">("marketing_simple_home", NONE);
export const readCampaigns = () => read<readonly CampaignRow[], "marketing_simple_campaigns">("marketing_simple_campaigns", { p_show: "all" });
export const readCampaign = (id: string) => read<Campaign, "marketing_simple_campaign">("marketing_simple_campaign", { p_id: id });
export const readWork = (options: Readonly<{ from?: string; to?: string; mine?: boolean; done?: boolean }>) => read<Readonly<{ total: number; rows: readonly Work[] }>, "marketing_simple_work">("marketing_simple_work", { p_from: options.from ?? null, p_to: options.to ?? null, p_mine: options.mine ?? false, p_done: options.done ?? false });
export const readAgencies = () => read<readonly Agency[], "marketing_simple_agencies">("marketing_simple_agencies", NONE);
export const readResults = (from: string | null, to: string | null) => read<Readonly<{ campaigns: readonly CampaignRow[]; kinds: readonly KindResult[] }>, "marketing_simple_results">("marketing_simple_results", { p_from: from, p_to: to });
export const readSpend = (campaign: string | null) => read<readonly Spend[], "marketing_simple_spend">("marketing_simple_spend", { p_campaign: campaign });

export type MarketingRecord = "campaign" | "activity" | "item" | "step" | "result" | "spend" | "agency" | "kind" | "reminders";
/** Adds a record, or changes one from the version it was opened at. Returns its id. */
export const saveMarketing = (what: MarketingRecord, row: Readonly<{ id: string; version: number }> | null, data: Readonly<Record<string, unknown>>) => write<string, "marketing_simple_save">("marketing_simple_save", { p_what: what, p_id: row?.id ?? null, p_version: row?.version ?? null, p_data: data as Json });
export const moveItem = (item: Readonly<{ id: string; version: number }>, action: "save" | "done" | "problem" | "solved" | "cancel" | "reopen", data: Readonly<Record<string, unknown>> = {}) => write<number, "marketing_simple_progress">("marketing_simple_progress", { p_id: item.id, p_version: item.version, p_action: action, p_data: data as Json });
export const tickStep = (id: string, done: boolean) => write<undefined, "marketing_simple_tick">("marketing_simple_tick", { p_id: id, p_done: done });
export const removeMarketing = (what: "campaign" | "activity" | "item" | "step" | "result" | "spend", id: string) => write<undefined, "marketing_simple_remove">("marketing_simple_remove", { p_what: what, p_id: id });
export const setUpMarketing = () => write<undefined, "marketing_simple_setup">("marketing_simple_setup", NONE);
/** Checks that the person may take a file, and records it. */
export const recordMarketingExport = (what: "campaign" | "results" | "spend", id: string | null = null) => write<boolean, "marketing_simple_export">("marketing_simple_export", { p_what: what, p_id: id });

export const MARKETING_FILE_LIMIT = 50 * 1024 * 1024;
export const MARKETING_FILE_TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm", csv: "text/csv",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};
const BUCKET = "marketing-evidence";

export const addProofLink = (itemId: string, url: string) => write<string, "marketing_simple_proof">("marketing_simple_proof", { p_item: itemId, p_data: { url } });
/** Uploads a file to its item's private folder, then registers it. A file that cannot be registered is removed again. */
export async function addProofFile(tenantId: string, itemId: string, file: UploadSource): Promise<string> {
  const extension = /\.([a-z0-9]+)$/.exec(file.name.toLowerCase())?.[1] ?? "";
  const type = MARKETING_FILE_TYPES[extension];
  if (!type || file.size < 1 || file.size > MARKETING_FILE_LIMIT) throw new Error("Choose a photo, video, PDF, Excel, Word, PowerPoint or CSV file up to 50 MB");
  const path = `${tenantId}/activity/${itemId}/${newRequestKey()}.${extension}`;
  const { error } = await db().storage.from(BUCKET).upload(path, uploadBody(file), { contentType: type, upsert: false });
  if (error) throw new Error(/row-level security/i.test(error.message) ? "You cannot add files here" : error.message);
  try {
    return await write<string, "marketing_simple_proof">("marketing_simple_proof", { p_item: itemId, p_data: { path, file_name: file.name.slice(0, 200) } });
  } catch (cause) {
    try { await db().storage.from(BUCKET).remove([path]); } catch { /* the registration error is the one to show */ }
    throw cause;
  }
}
export const removeProof = (id: string) => write<undefined, "marketing_evidence_remove">("marketing_evidence_remove", { p_id: id });
/** A link that opens the file for ten minutes; the database decides who gets its address. */
export async function marketingFileUrl(id: string): Promise<string> {
  const path = await read<string, "marketing_evidence_path">("marketing_evidence_path", { p_id: id });
  const { data, error } = await db().storage.from(BUCKET).createSignedUrl(path, 600);
  if (error) throw new Error(error.message);
  return data.signedUrl;
}
