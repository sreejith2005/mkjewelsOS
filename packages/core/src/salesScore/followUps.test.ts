import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { followUpPayload, parseFollowUpOptions } from "./followUps";

const migration = readFileSync(new URL("../../../../supabase/migrations/0384_store_intelligence_integration.sql", import.meta.url), "utf8");

describe("follow-ups", () => {
  it("sends only what was chosen", () => {
    expect(followUpPayload({ analysisId: "a", actionIndex: 1, requestKey: "k", title: "  ", note: "", channel: "whatsapp", ownerId: null, supervisorId: null,
      dueDate: "2026-11-07", dueHalf: null, fmsFlowId: null })).toEqual({ analysis_id: "a", action_index: 1, request_key: "k", channel: "whatsapp" });
    expect(followUpPayload({ analysisId: "a", actionIndex: 0, requestKey: "k", title: "Call", note: "Evening", channel: "call", ownerId: "o", supervisorId: "s",
      dueDate: "2026-11-07", dueHalf: "second_half", fmsFlowId: "f" })).toEqual({ analysis_id: "a", action_index: 0, request_key: "k", channel: "call", title: "Call",
      note: "Evening", owner_id: "o", supervisor_id: "s", due_date: "2026-11-07", due_half: "second_half", fms_flow_id: "f" });
  });

  it("has no option that sends a message to the customer", () => {
    expect(migration).not.toMatch(/send_whatsapp|send_message|whatsapp_send/);
    expect(migration).toContain("'analysis_id','action_index','request_key','title','note','channel','owner_id','supervisor_id','due_date','due_half','due_at','fms_flow_id'");
  });

  it("drops people and workflows it cannot name", () => {
    expect(parseFollowUpOptions({ owners: [{ id: "o", name: "Asha", is_salesperson: true }, { id: "x" }], supervisors: [], flows: [{ id: "f", name: "Repair" }] }))
      .toEqual({ owners: [{ id: "o", name: "Asha", is_salesperson: true }], supervisors: [], flows: [{ id: "f", name: "Repair" }] });
  });
});
