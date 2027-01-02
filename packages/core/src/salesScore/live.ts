import type { SpeakerRole } from "./analysis";
import type { ChatPeople } from "./people";

/** Shapes of recording_live_now, recording_live_chat and recording_live_settings (migration 0683). */
export type LiveChat = Readonly<{
  id: string; employee_name: string; branch_name: string; started_at: string; state: "live" | "paused" | "ended";
  /** "on" while it is listened to, "off" after that, or why it stopped early. Null: it was never listened to. */
  text: string | null; alerts: number; last_line: Readonly<{ speaker: SpeakerRole; text: string }> | null;
}>;
export type LiveNow = Readonly<{ live_on: boolean; chats: readonly LiveChat[] }>;
export type LiveLine = Readonly<{ n: number; start_ms: number; speaker: SpeakerRole; /** Absent before migration 0684. */ person?: number | null; language: string | null; raw_text: string; display_text: string | null; translation_en: string | null }>;
export type LiveAlert = Readonly<{ id: string; title: string; at_ms: number; quote: string; advice: string; created_at: string; answer: "taken" | "not_useful" | null; answered_by: string | null }>;
export type LiveFeed = Readonly<{ chat: LiveChat; rev: number; lines: readonly LiveLine[]; alerts: readonly LiveAlert[] } & Partial<ChatPeople>>;
export type LiveSettings = Readonly<{
  can_configure: boolean; live_enabled: boolean; live_alerts: boolean; live_final: boolean; live_to_store: boolean;
  kinds: readonly Readonly<{ kind: string; title: string; on: boolean }>[]; people: readonly Readonly<{ id: string; name: string }>[];
  stores: readonly Readonly<{ name: string; people: readonly string[] }>[]; choices: readonly Readonly<{ id: string; name: string }>[] | null;
}>;

/** A line changes after it is first shown (English and the name come a little later), so the newer one takes its place. */
export function mergeLive(known: LiveFeed | null, next: LiveFeed): LiveFeed {
  const lines = new Map([...(known?.lines ?? []), ...next.lines].map((line) => [line.n, line]));
  return { ...next, lines: [...lines.values()].sort((a, b) => a.n - b.n) };
}
