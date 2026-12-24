/**
 * Marketing (migrations 0573-0611). Every read and write is one of the database's marketing functions, called as the
 * signed-in person; the database checks access and versions, and records the change.
 */
import { getSupabase as db } from "@jewelos/api-client/client";
import { retryInterruptedRead } from "@jewelos/api-client/readRetry";
import type { Json } from "@jewelos/api-client";
import type { MarketingFunctions } from "@jewelos/core/marketing/rpc";
import type { Agency, Campaign, CampaignRow, KindResult, MarketingHome, MarketingStart, ShorterLine, Spend, Work } from "@jewelos/core/marketing";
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
/** "open" is everything not closed; "closed" also has the cancelled ones. A range gives the campaigns that touch it. At most the newest 300. */
export const readCampaigns = (show: "all" | "open" | "closed" = "all", range?: Readonly<{ from: string; to: string }>) => read<readonly CampaignRow[], "marketing_simple_campaigns">("marketing_simple_campaigns", { p_show: show, p_from: range?.from ?? null, p_to: range?.to ?? null });
export const CAMPAIGN_LIMIT = 300;
export const readCampaign = (id: string) => read<Campaign, "marketing_simple_campaign">("marketing_simple_campaign", { p_id: id });
type WorkPage = Readonly<{ total: number; rows: readonly Work[] }>;
/** All the work asked for. The database gives it in parts of 600; nothing is left out without saying so. */
export async function readWork(options: Readonly<{ from?: string; to?: string; mine?: boolean; done?: boolean }>): Promise<WorkPage> {
  const rows = new Map<string, Work>();
  let total = 0;
  for (let part = 0; part < 20; part += 1) {
    const page = await read<WorkPage, "marketing_simple_work">("marketing_simple_work", { p_from: options.from ?? null, p_to: options.to ?? null, p_mine: options.mine ?? false, p_done: options.done ?? false, p_offset: part * 600 });
    total = page.total;
    for (const row of page.rows) rows.set(row.id, row);
    if (!page.rows.length || (part + 1) * 600 >= total) break;
  }
  return { total, rows: [...rows.values()] };
}
export const readAgencies = () => read<readonly Agency[], "marketing_simple_agencies">("marketing_simple_agencies", NONE);
export const readResults = (from: string | null, to: string | null) => read<Readonly<{ campaigns: readonly CampaignRow[]; kinds: readonly KindResult[] }>, "marketing_simple_results">("marketing_simple_results", { p_from: from, p_to: to });
export const readSpend = (campaign: string | null) => read<readonly Spend[], "marketing_simple_spend">("marketing_simple_spend", { p_campaign: campaign });

export type MarketingRecord = "campaign" | "activity" | "item" | "step" | "result" | "spend" | "agency" | "kind" | "reminders";
/** Adds a record, or changes one from the version it was opened at. Returns its id. */
export const saveMarketing = (what: MarketingRecord, row: Readonly<{ id: string; version: number }> | null, data: Readonly<Record<string, unknown>>) => write<string, "marketing_simple_save">("marketing_simple_save", { p_what: what, p_id: row?.id ?? null, p_version: row?.version ?? null, p_data: data as Json });
export const moveItem = (item: Readonly<{ id: string; version: number }>, action: "save" | "done" | "problem" | "solved" | "cancel" | "reopen", data: Readonly<Record<string, unknown>> = {}) => write<number, "marketing_simple_progress">("marketing_simple_progress", { p_id: item.id, p_version: item.version, p_action: action, p_data: data as Json });
/** A checklist entry: done, not needed (with the reason) or open again. */
export const moveStep = (step: Readonly<{ id: string; version: number }>, action: "done" | "skip" | "open", note: string | null = null) => write<undefined, "marketing_simple_step">("marketing_simple_step", { p_id: step.id, p_version: step.version, p_action: action, p_note: note });
export const closeCampaign = (campaign: Readonly<{ id: string; version: number }>, close: boolean, note: string | null = null, noResults: string | null = null) => write<undefined, "marketing_simple_close">("marketing_simple_close", { p_id: campaign.id, p_version: campaign.version, p_close: close, p_note: note, p_no_results: noResults });
/** What the shorter checklist would change; with `apply` it is done. */
export const shortenChecklist = (campaign: Readonly<{ id: string; version: number }>, apply: boolean) => write<readonly ShorterLine[], "marketing_simple_shorten">("marketing_simple_shorten", { p_id: campaign.id, p_version: campaign.version, p_apply: apply });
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

/** Says what is wrong with a file before anything is sent; null when it can be added. */
export function proofFileProblem(file: Readonly<{ name: string; size: number }>): string | null {
  const type = MARKETING_FILE_TYPES[extensionOf(file.name)];
  return !type || file.size < 1 || file.size > MARKETING_FILE_LIMIT ? "Choose a photo, video, PDF, Excel, Word, PowerPoint or CSV file up to 50 MB" : null;
}
const extensionOf = (name: string) => /\.([a-z0-9]+)$/.exec(name.toLowerCase())?.[1] ?? "";
/** Puts a file in its item's private folder. It counts as proof only once a save has registered it. */
async function uploadProof(tenantId: string, itemId: string, file: UploadSource): Promise<string> {
  const problem = proofFileProblem(file);
  if (problem) throw new Error(problem);
  const path = `${tenantId}/activity/${itemId}/${newRequestKey()}.${extensionOf(file.name)}`;
  const { error } = await db().storage.from(BUCKET).upload(path, uploadBody(file), { contentType: MARKETING_FILE_TYPES[extensionOf(file.name)]!, upsert: false });
  if (error) throw new Error(/row-level security/i.test(error.message) ? "You cannot add files here" : `${file.name}: ${error.message}`);
  return path;
}
export type Update = Readonly<{
  outputs: readonly Readonly<{ id: string; done: number }>[]; note: string; on: string; links: readonly string[]; files: readonly UploadSource[];
  /** `finish` confirms the delivery; `short` says that it is closed with less than was promised, and the note says why. */
  finish: boolean; short: boolean; result: Readonly<Record<string, number>> | null;
}>;
/**
 * One update in one save: what came, the proof, the result and, when asked, that it is finished. The files go up first;
 * if one fails, or the save is refused, nothing is recorded and the files are taken away again (the database keeps every
 * file that a save did register, also when its answer was lost on the way).
 */
export async function recordWork(tenantId: string, item: Readonly<{ id: string; version: number }>, update: Update, onProgress?: (done: number, total: number) => void): Promise<number> {
  const uploaded: { path: string; file_name: string }[] = [];
  try {
    for (const [index, file] of update.files.entries()) {
      onProgress?.(index + 1, update.files.length);
      uploaded.push({ path: await uploadProof(tenantId, item.id, file), file_name: file.name.slice(0, 200) });
    }
    return await write<number, "marketing_simple_record">("marketing_simple_record", { p_id: item.id, p_version: item.version, p_data: { outputs: update.outputs.map((output) => ({ ...output })), note: update.note.trim() || null, on: update.on, finish: update.finish, short: update.short, links: [...update.links], files: uploaded, ...(update.result ? { result: { ...update.result } } : {}) } });
  } catch (cause) {
    if (uploaded.length) try { await db().storage.from(BUCKET).remove(uploaded.map((file) => file.path)); } catch { /* the first error is the one to show */ }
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
