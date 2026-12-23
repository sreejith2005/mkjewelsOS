import { getSupabase } from "@jewelos/api-client/client";

/** A reminder a Process Coordinator sent me on work that is still open (get_my_pc_reminders_v1, migration 0603). */
export type PcReminder = Readonly<{ id: string; title: string; dueAt: string | null; fromName: string | null; remark: string | null; sentAt: string; link: string }>;

const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value : null;

export function parsePcReminders(value: unknown): PcReminder[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    const row = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
    const id = text(row.id); const title = text(row.title); const sentAt = text(row.sent_at); const link = text(row.link);
    return id && title && sentAt && link?.startsWith("/") ? [{ id, title, sentAt, link, dueAt: text(row.due_at), fromName: text(row.from_name), remark: text(row.remark) }] : [];
  });
}

export async function loadMyPcReminders(signal?: AbortSignal): Promise<PcReminder[]> {
  const request = getSupabase().rpc("get_my_pc_reminders_v1");
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  if (error) throw new Error(error.message);
  return parsePcReminders(data);
}
