import { describe, expect, it } from "vitest";
import { activityBrief, clientBrief, clientBriefReads, visitResultLabel, type ActivityBriefInput } from "./activityBrief";
import type { ActivityAnswerInput } from "./activityRecord";
import { CRM_WALKIN_TARGETS } from "../crmForms";

const visit: ActivityBriefInput = { kind: "visit", purpose: "visit", outcome: "NO", non_contact_reason: null, notes: null, staff: "Neha Jaiswal", recorded_by: "Riya", products: [] };
const ask = (key: string, value: unknown, extra: Partial<ActivityAnswerInput> = {}): ActivityAnswerInput =>
  ({ key, label: key, type: "select", section: null, value, options: null, validation: null, names: {}, ...extra });
const facts = (activity: ActivityBriefInput, answers: readonly ActivityAnswerInput[] = []) =>
  Object.fromEntries(activityBrief(activity, answers).map((row) => [row.key, row.value]));

describe("a CRM V2 entry in short", () => {
  it("keeps what helps to attend the client and leaves out empty and personal answers", () => {
    expect(facts({ ...visit, notes: "Wants a lighter chain", products: [{ code: null, category: "Chain Gold", interest: "seen" }] }, [
      ask("primary_phone", "+919000000001", { type: "phone", label: "Mobile" }), ask("address", "Bandra", { type: "text" }), ask("gender", "male"),
      ask("visit_status", "no"), ask("not_bought_reasons", ["price", "other"], { type: "checkbox", options: [{ value: "price", label: "Price" }, { value: "other", label: "Other" }] }),
      ask("not_bought_other", "Will ask family", { type: "text" }),
      ask("seen_categories", ["chain_gold"], { type: "checkbox", options: [{ value: "chain_gold", label: "Chain Gold" }] }),
      ask("beverage", "masala_tea"), ask("sugar", "less_sugar"), ask("snack", ""), ask("engagement_instagram", "client_already_following_us"),
      ask("engagement_google_review", "no"), ask("engagement_google_review_reason", "In a hurry", { type: "text" }),
      ask("next_visit_date", "2026-12-20", { type: "date" }), ask("budget", "N/A", { type: "text" }),
      ask("remark_photos", { files: [{ fileName: "a.jpg" }] }, { type: "crm_photo" }),
    ])).toEqual({
      remark: "Wants a lighter chain", result: "Did not buy", looking_for: "Chain Gold", not_bought_reason: "Price, Will ask family",
      refreshments: "Masala tea · Less sugar", instagram: "Already follows us", google_review: "Not given (In a hurry)",
      next_visit: "20 Dec 2026", attended_by: "Neha Jaiswal · CRM Riya",
    });
  });

  it("names what was bought, with tags, and gives no reason for not buying", () => {
    const rows = facts({ ...visit, kind: "purchase", purpose: "purchase", outcome: "YES", products: [{ code: "GB-1", category: "Bangles", interest: "bought" }, { code: null, category: "Ring", interest: "seen" }] },
      [ask("bought_categories", ["Bangles"], { type: "checkbox" }), ask("not_bought_reasons", ["price"], { type: "checkbox" })]);
    expect(rows).toMatchObject({ result: "Bought", bought: "Bangles (tag GB-1)", looking_for: "Ring" });
    expect(rows).not.toHaveProperty("not_bought_reason");
  });

  it("reads a Forms Library form by its wording", () => {
    const text = (label: string, value: string, type = "text") => ask(`field_${label.length}_${value.length}`, value, { label, type });
    expect(facts({ ...visit, kind: "other", purpose: "other", outcome: null, staff: "Asha", recorded_by: null }, [
      text("DM RECEIVED DATE", "2026-12-14", "date"), text("SOURCE OF THE LEAD", "direct_message", "select"), text("ASSIGNED TO", "Neha"),
      text("CUSTOMER NAME", "test client"), text("INSTAGRAM ID", "client@123"), text("Did client follow on Instagram?", "Yes", "radio"),
    ])).toEqual({ instagram: "Follows us", instagram_id: "client@123", lead_source: "Direct message", assigned_to: "Neha", attended_by: "Asha" });
  });

  it("says why a call did not reach the client", () => {
    expect(facts({ ...visit, kind: "call", purpose: "follow_up", outcome: null, non_contact_reason: "Busy", staff: null, recorded_by: null })).toEqual({ result: "Not reached (Busy)" });
  });

  it("recognises the walk-in form's own questions by key and by label", () => {
    const wanted: Record<string, string> = {
      remark: "remark", visit_status: "result", product_requirement: "looking_for", seen_categories: "looking_for", came_for_categories: "looking_for", bought_categories: "bought",
      order_categories: "ordered", new_things_categories: "ordered", not_bought_reasons: "not_bought_reason", categories_client_wants_more: "wants_more",
      beverage: "refreshments", sugar: "refreshments", snack: "refreshments", engagement_instagram: "instagram", engagement_google_review: "google_review",
      next_visit_date: "next_visit", communication_preference: "contact_by", client_potential_category: "potential", bridal_or_non_bridal: "occasion", source_of_lead: "lead_source",
    };
    const quiet = { ...visit, kind: "other", outcome: null, staff: null, recorded_by: null };
    const known = CRM_WALKIN_TARGETS.filter((target) => target.key in wanted);
    expect(known).toHaveLength(Object.keys(wanted).length);
    for (const target of known) expect([target.key, Object.keys(facts(quiet, [ask(target.key, "value", { label: "" })]))]).toEqual([target.key, [wanted[target.key]]]);
    // Personal details never reach the summary.
    for (const key of ["primary_phone", "billing_phone", "address", "community", "dob", "reference_phone", "gift", "engagement_testimonial"]) {
      const target = CRM_WALKIN_TARGETS.find((item) => item.key === key)!;
      expect([key, facts(quiet, [ask(key, "value", { label: target.label, type: "text" })])]).toEqual([key, {}]);
    }
  });

  it("reads a visit result in plain words", () => {
    expect(["YES", "NO", "REPAIR_PLACED", "Liked bangles", "", null].map(visitResultLabel)).toEqual(["Bought", "Did not buy", "Repair placed", "Liked bangles", null, null]);
  });
});

describe("the client in short", () => {
  const entry = (at: string, rows: Record<string, string>, extra: { visit?: boolean; purchase?: boolean; date_given?: boolean } = {}) =>
    ({ at, visit: true, purchase: false, ...extra, rows: Object.entries(rows).map(([key, value]) => ({ key: key as "remark", label: key, value })) });

  it("takes each fact from the newest entry that holds it", () => {
    const rows = clientBrief([
      entry("2026-12-15", { remark: "Call after 6", result: "Busy", attended_by: "Caller" }, { visit: false }),
      entry("2026-12-10", { remark: "Old", result: "Did not buy", not_bought_reason: "Price", next_visit: "20 Dec 2026", attended_by: "Salesperson" }),
      entry("2026-11-01", { refreshments: "Coffee", next_visit: "2 Nov 2026", lead_source: "Referral" }, { date_given: false }),
    ]);
    expect(rows.map((row) => [row.label, row.value, row.at])).toEqual([
      ["Last remark", "Call after 6", "2026-12-15"], ["Last visit", "Did not buy", "2026-12-10"], ["not_bought_reason", "Price", "2026-12-10"],
      ["refreshments", "Coffee", null], ["next_visit", "20 Dec 2026", "2026-12-10"], ["Last attended by", "Salesperson", "2026-12-10"],
    ]);
  });

  it("drops an old reason and an old planned visit once the client has come again and bought", () => {
    const rows = clientBrief([
      entry("2026-12-15", { bought: "Ring" }, { purchase: true }),
      entry("2026-12-10", { not_bought_reason: "Price", next_visit: "12 Dec 2026" }),
      entry("2026-10-10", { bought: "Bangles" }, { purchase: true }),
    ]);
    expect(rows.map((row) => [row.key, row.value])).toEqual([["bought", "Ring; Bangles"]]);
  });

  it("opens a few entries only: the newest, then visits", () => {
    const list = ["call", "call", "call", "call", "visit", "message", "purchase", "visit", "visit", "visit"].map((kind, id) => ({ id, kind, purpose: "other" }));
    expect(clientBriefReads(list).map((item) => item.id)).toEqual([0, 1, 2, 4, 6, 7]);
  });
});
