import type { DayHalf } from "../dayHalfDeadline";

/** Turning a suggested next action into one Task or one FMS run (migration 0384). */
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";

export const FOLLOW_UP_CHANNELS = ["call", "whatsapp", "visit", "other"] as const;
export type FollowUpChannel = (typeof FOLLOW_UP_CHANNELS)[number];
/** Recommendations only: nothing is ever sent to the customer from here. */
export const FOLLOW_UP_CHANNEL_LABEL: Readonly<Record<FollowUpChannel, string>> = {
  call: "Phone call", whatsapp: "WhatsApp message", visit: "Invite for a store visit", other: "Other follow-up",
};

export type FollowUpInput = Readonly<{
  analysisId: string; actionIndex: number; requestKey: string; title: string; note: string; channel: FollowUpChannel;
  ownerId: string | null; supervisorId: string | null; dueDate: string | null; dueHalf: DayHalf | null; fmsFlowId: string | null;
}>;
/** The RPC payload. Empty optional fields are left out so the server applies its defaults. */
export function followUpPayload(input: FollowUpInput): Record<string, string | number> {
  const payload: Record<string, string | number> = { analysis_id: input.analysisId, action_index: input.actionIndex, request_key: input.requestKey, channel: input.channel };
  if (input.title.trim()) payload.title = input.title.trim().slice(0, 200);
  if (input.note.trim()) payload.note = input.note.trim().slice(0, 1000);
  if (input.ownerId) payload.owner_id = input.ownerId;
  if (input.supervisorId) payload.supervisor_id = input.supervisorId;
  if (input.dueDate && input.dueHalf) { payload.due_date = input.dueDate; payload.due_half = input.dueHalf; }
  if (input.fmsFlowId) payload.fms_flow_id = input.fmsFlowId;
  return payload;
}

export type FollowUpOptions = Readonly<{
  owners: readonly Readonly<{ id: string; name: string; is_salesperson: boolean }>[];
  supervisors: readonly Readonly<{ id: string; name: string }>[];
  flows: readonly Readonly<{ id: string; name: string }>[];
}>;
export function parseFollowUpOptions(raw: unknown): FollowUpOptions {
  if (!isObject(raw)) throw new Error("invalid_follow_up_options");
  const people = (value: unknown) => (Array.isArray(value) ? value : []).flatMap((p) => isObject(p) && isString(p.id) && isString(p.name) ? [{ id: p.id, name: p.name, is_salesperson: p.is_salesperson === true }] : []);
  return { owners: people(raw.owners), supervisors: people(raw.supervisors).map(({ id, name }) => ({ id, name })),
    flows: (Array.isArray(raw.flows) ? raw.flows : []).flatMap((f) => isObject(f) && isString(f.id) && isString(f.name) ? [{ id: f.id, name: f.name }] : []) };
}
