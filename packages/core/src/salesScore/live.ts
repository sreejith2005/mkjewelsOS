import type { SpeakerRole } from "./analysis";
import type { ChatPeople } from "./people";
import { decidesLabel } from "./people";

/** Shapes of recording_live_now, recording_live_chat and recording_live_settings (migration 0683). */
export type LiveChat = Readonly<{
  id: string; employee_name: string; branch_name: string; started_at: string; state: "live" | "paused" | "ended";
  /** "on" while it is listened to, "off" after that, or why it stopped early. Null: it was never listened to. */
  text: string | null; alerts: number; last_line: Readonly<{ speaker: SpeakerRole; text: string }> | null;
  /** Absent before migration 0686. */ group?: LiveGroup;
}>;
export type LiveNow = Readonly<{ live_on: boolean; chats: readonly LiveChat[] }>;
export type LiveLine = Readonly<{ n: number; start_ms: number; speaker: SpeakerRole; /** Absent before migration 0684. */ person?: number | null; language: string | null; raw_text: string; display_text: string | null; translation_en: string | null }>;
export type LiveAlert = Readonly<{ id: string; title: string; /** The sale may be lost now. Absent before 0686. */ serious?: boolean; at_ms: number; quote: string; advice: string; created_at: string; answer: "taken" | "not_useful" | null; answered_by: string | null }>;
/** The alerts of one running chat (recording_live_group, 0686): open ones first, the most serious first. `going`: who pressed Step in last. */
export type LiveGroup = Readonly<Partial<ChatPeople> & { client: string | null; open: number; at_risk: boolean; going: string | null; list: readonly LiveAlert[] }>;
export type LiveFeed = Readonly<{ chat: LiveChat; rev: number; lines: readonly LiveLine[]; alerts: readonly LiveAlert[] } & Partial<ChatPeople>>;
/** Milliseconds from one step of an alert to the next; no figure under five alerts. */
export type LiveSpeed = Readonly<{ part: "text" | "alert" | "phone" | "all"; n: number; middle_ms: number | null; slow_ms: number | null }>;
export type LiveSettings = Readonly<{
  /** Absent before 0686. */ speed?: readonly LiveSpeed[]; lock_names?: boolean; left_out_on_phone?: boolean;
  can_configure: boolean; live_enabled: boolean; live_alerts: boolean; live_final: boolean; live_to_store: boolean;
  kinds: readonly Readonly<{ kind: string; title: string; on: boolean }>[]; people: readonly Readonly<{ id: string; name: string }>[];
  stores: readonly Readonly<{ name: string; people: readonly string[] }>[]; choices: readonly Readonly<{ id: string; name: string }>[] | null;
}>;

/** Whose alerts these are. Two clients without a name are never mixed up: each is named with the salesperson. */
export const groupName = (chat: LiveChat): string => chat.group?.client ?? `Customer 1 with ${chat.employee_name}`;
export const groupNote = (chat: LiveChat, now = Date.now()): string => [...(chat.group?.client ? [`With ${chat.employee_name}`] : []), chat.branch_name, `${Math.max(1, Math.round((now - Date.parse(chat.started_at)) / 60_000))} min`,
  ...(chat.group?.decides ? [`Decides: ${decidesLabel(chat.group.decides, chat.group.people)}`] : [])].join(" · ");
/** Chats with alerts, those that need somebody first. By salesperson: together, the most urgent salesperson first. */
export function alertGroups(chats: readonly LiveChat[], by: "client" | "person" = "client"): readonly LiveChat[] {
  const weight = (chat: LiveChat) => (chat.group?.at_risk ? 1000 : 0) + (chat.group?.open ?? 0);
  const found = chats.filter((chat) => chat.group?.list.length).sort((a, b) => weight(b) - weight(a) || Date.parse(a.started_at) - Date.parse(b.started_at));
  return by === "client" ? found : [...new Set(found.map((chat) => chat.employee_name))].flatMap((name) => found.filter((chat) => chat.employee_name === name));
}
/** How many running chats wait for somebody: the number on the tab. */
export const chatsInNeed = (chats: readonly LiveChat[]): number => chats.filter((chat) => chat.group?.open).length;

/** A line changes after it is first shown (English and the name come a little later), so the newer one takes its place. */
export function mergeLive(known: LiveFeed | null, next: LiveFeed): LiveFeed {
  const lines = new Map([...(known?.lines ?? []), ...next.lines].map((line) => [line.n, line]));
  return { ...next, lines: [...lines.values()].sort((a, b) => a.n - b.n) };
}
