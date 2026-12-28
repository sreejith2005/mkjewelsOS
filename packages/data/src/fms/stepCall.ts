import { CALL_INTERESTS, CALL_OUTCOMES, type FmsStepCall } from "@jewelos/core";
import { getSupabase } from "@jewelos/api-client/client";

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null => list.find((item) => item === value) ?? null;
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value : null;

export function parseFmsStepCall(raw: unknown): FmsStepCall | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.at !== "string" || Number.isNaN(Date.parse(row.at))) return null;
  return {
    id: row.id, at: row.at, direction: row.direction === "inbound" ? "inbound" : "outbound", channel: row.channel === "whatsapp" ? "whatsapp" : "phone",
    answered: row.answered === true, durationSeconds: typeof row.duration_seconds === "number" ? row.duration_seconds : null,
    outcome: oneOf(CALL_OUTCOMES, row.outcome), interest: oneOf(CALL_INTERESTS, row.interest), notes: text(row.notes), followUpAt: text(row.follow_up_at),
    staff: row.mine === true ? null : text(row.staff),
    answers: (Array.isArray(row.answers) ? row.answers : []).flatMap((item: unknown) => {
      const answer = item && typeof item === "object" ? item as Record<string, unknown> : {};
      return typeof answer.label === "string" && typeof answer.type === "string" ? [{ label: answer.label, type: answer.type, value: answer.value, text: text(answer.text) }] : [];
    }),
  };
}

/** The newest call with the client of this FMS step, for the step's form (migration 0654); null when there is none. */
export async function loadFmsStepCall(instanceStageId: string): Promise<FmsStepCall | null> {
  const result = await getSupabase().rpc("fms_step_call_v1", { p_instance_stage_id: instanceStageId });
  if (result.error) throw new Error(result.error.message);
  return parseFmsStepCall(result.data);
}
