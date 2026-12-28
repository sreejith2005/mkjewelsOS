import { beforeEach, expect, it, vi } from "vitest";
import type { FmsFlowDefinition } from "@jewelos/core";

const db = vi.hoisted(() => ({ status: "published", saved: [] as string[], revised: [] as string[], refuse: "Only a tenant draft can be saved" }));
vi.mock("@jewelos/api-client", () => ({ supabase: {
  rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === "save_fms_flow_draft_with_audit") {
      if (args.p_flow_id === "live") return { data: null, error: { message: db.refuse } };
      db.saved.push(String(args.p_flow_id)); return { data: args.p_flow_id, error: null };
    }
    if (name === "create_fms_revision_with_audit") { db.revised.push(String(args.p_flow_id)); return { data: "next", error: null }; }
    return { data: null, error: null };
  },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { status: db.status }, error: null }) }) }) }),
} }));
import { saveFmsDraftOrNewVersion } from "./api";

const definition = { name: "Zzq", stages: [], startMode: "manual", scope: "tenant", version: 1, lifecycle: "draft" } as unknown as FmsFlowDefinition;
beforeEach(() => { db.status = "published"; db.saved = []; db.revised = []; db.refuse = "Only a tenant draft can be saved"; });

it("saves a draft as before", async () => {
  expect(await saveFmsDraftOrNewVersion("draft", definition)).toBe("draft");
  expect(db.revised).toEqual([]);
});
it("puts a change made after publishing into a new version", async () => {
  expect(await saveFmsDraftOrNewVersion("live", definition)).toBe("next");
  expect(db.revised).toEqual(["live"]); expect(db.saved).toEqual(["next"]);
});
it("does not overwrite a newer version", async () => {
  db.status = "archived";
  await expect(saveFmsDraftOrNewVersion("live", definition)).rejects.toThrow(/newer version/i);
  expect(db.revised).toEqual([]); expect(db.saved).toEqual([]);
});
it("passes on every other refusal", async () => {
  db.refuse = "FMS builder access denied";
  await expect(saveFmsDraftOrNewVersion("live", definition)).rejects.toThrow(/access denied/);
  expect(db.revised).toEqual([]);
});
