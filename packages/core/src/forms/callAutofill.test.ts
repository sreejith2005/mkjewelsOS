import { describe, expect, it } from "vitest";
import { callAutofillChoices, callFormSources, parseCallAutofillMapping, suggestCallAutofill } from "./callAutofill";
import { callPhoneAnswer, openingFormAnswers, supportedFormPrefills } from "./prefill";
import type { FormFieldDefinition } from "./types";

const field = (key: string, label: string, type: FormFieldDefinition["type"], extra: Partial<FormFieldDefinition> = {}): FormFieldDefinition =>
  ({ key, label, type, sortOrder: 0, ...extra });
// The owner's Interaction Form, with synthetic keys.
const interaction = [
  field("phone_number", "Phone Number", "phone", { required: true }),
  field("name", "Name", "text"),
  field("store", "Store", "select", { options: [{ value: "BAN", label: "Bandra" }, { value: "AND", label: "Andheri" }] }),
  field("attended_by", "Attended By", "user_dropdown"),
];
const bandra = { id: "b-ban", code: "BAN", name: "Bandra" };
const now = new Date("2026-12-25T09:00:00Z");
const asha = { id: "u-asha", label: "Asha" };

describe("suggestions for the linked form", () => {
  it("finds the four questions of the interaction form", () => {
    expect(suggestCallAutofill(interaction)).toEqual({ call_phone: "phone_number", call_client_name: "name", profile_branch: "store", profile_user: "attended_by" });
  });
  it("suggests nothing when two questions could be meant, or for somebody else's number or name", () => {
    const fields = [
      field("mobile", "Mobile", "phone"), field("alt", "Phone", "phone"),
      field("billing", "Billing phone", "phone"), field("staff_name", "Staff name", "text"),
      field("assigned", "Assigned To", "user_dropdown"),
    ];
    const suggested = suggestCallAutofill(fields);
    expect(suggested.call_phone).toBeUndefined();
    expect(suggested.call_client_name).toBeUndefined();
    expect(suggested.profile_user).toBeUndefined();
    expect(suggestCallAutofill([field("billing", "Billing phone", "phone")]).call_phone).toBeUndefined();
  });
  it("leaves hidden or locked questions alone", () => {
    expect(suggestCallAutofill([field("name", "Name", "text", { shown: false })]).call_client_name).toBeUndefined();
    expect(suggestCallAutofill([field("name", "Name", "text", { editable: false })]).call_client_name).toBeUndefined();
  });
});

describe("what wins", () => {
  it("a question's own setting, then the saved choice, then the suggestion; None opts out", () => {
    const fields = [...interaction, field("customer", "Customer name", "text", { validation: { prefill: "call_client_name" } })];
    const choices = callAutofillChoices(fields, { call_phone: null, profile_branch: "store" });
    expect(choices.find((item) => item.source === "call_client_name")).toMatchObject({ fieldKey: "customer", origin: "form" });
    expect(choices.find((item) => item.source === "call_phone")).toMatchObject({ fieldKey: null, origin: "none" });
    expect(choices.find((item) => item.source === "profile_branch")).toMatchObject({ fieldKey: "store", origin: "saved" });
    expect(choices.find((item) => item.source === "profile_user")).toMatchObject({ fieldKey: "attended_by", origin: "suggested" });
  });
  it("a saved choice that no longer fits falls back to the suggestion and says so", () => {
    const choice = callAutofillChoices(interaction, { call_phone: "removed" }).find((item) => item.source === "call_phone");
    expect(choice).toMatchObject({ fieldKey: "phone_number", origin: "suggested", stale: true });
  });
  it("renamed or reordered questions keep their key", () => {
    const renamed = interaction.map((item) => item.key === "name" ? { ...item, label: "Full name", sortOrder: 9 } : item);
    expect(callFormSources(renamed, { call_client_name: "name" }).name).toBe("call_client_name");
  });
  it("reads saved choices safely", () => {
    expect(parseCallAutofillMapping({ call_phone: "p", profile_user: null, junk: "x", call_client_name: 3 })).toEqual({ call_phone: "p", profile_user: null });
    expect(parseCallAutofillMapping(null)).toEqual({});
  });
});

describe("opening the form from a call", () => {
  const open = (call: { phone: string | null; clientName: string | null }, person = asha) =>
    openingFormAnswers(interaction, {}, [], bandra, now, { call, person, sources: callFormSources(interaction) });

  it("opens with the call's number, the client's name, the person's store and the person", () => {
    expect(open({ phone: "919820052801", clientName: "Ravi Shah" })).toEqual({ phone_number: "+919820052801", name: "Ravi Shah", store: "BAN", attended_by: "u-asha" });
  });
  it("keeps international numbers whole and leaves out masked or missing ones and unknown names", () => {
    expect(callPhoneAnswer("447911123456")).toBe("+447911123456");
    expect(callPhoneAnswer("9820052801")).toBe("+919820052801");
    expect(callPhoneAnswer("••••••2801")).toBeUndefined();
    expect(callPhoneAnswer(null)).toBeUndefined();
    expect(open({ phone: "••••••2801", clientName: null })).toEqual({ store: "BAN", attended_by: "u-asha" });
  });
  it("chooses the store only when exactly one choice is the person's branch", () => {
    const andheri = openingFormAnswers(interaction, {}, [], { id: "b-and", code: "AND", name: "Andheri" }, now, { sources: callFormSources(interaction) });
    expect(andheri.store).toBe("AND");
    const unknown = openingFormAnswers(interaction, {}, [], { id: "b-x", code: "X", name: "Elsewhere" }, now, { sources: callFormSources(interaction) });
    expect(unknown.store).toBeUndefined();
    const twice = [field("store", "Store", "select", { options: [{ value: "BAN", label: "Bandra" }, { value: "ban", label: "Bandra 2" }] })];
    expect(openingFormAnswers(twice, {}, [], bandra, now, { sources: { store: "profile_branch" } }).store).toBeUndefined();
  });
  it("fills a Branch question with the branch when the form lists it", () => {
    const fields = [field("store", "Store", "branch_dropdown")];
    expect(openingFormAnswers(fields, {}, [], bandra, now, { branches: [{ id: "b-ban" }], sources: { store: "profile_branch" } }).store).toBe("b-ban");
    expect(openingFormAnswers(fields, {}, [], bandra, now, { branches: [], sources: { store: "profile_branch" } }).store).toBeUndefined();
  });
  it("fills Attended By only when the person fits the question's list", () => {
    const filtered = interaction.map((item) => item.key === "attended_by" ? { ...item, validation: { userFilter: { match: "all" as const, rules: [{ attribute: "role" as const, operator: "equals" as const, values: ["manager"] }] } } } : item);
    expect(openingFormAnswers(filtered, {}, [], bandra, now, { person: { ...asha, role: "crm" }, sources: callFormSources(filtered) }).attended_by).toBeUndefined();
    expect(openingFormAnswers(filtered, {}, [], bandra, now, { person: { ...asha, role: "manager" }, sources: callFormSources(filtered) }).attended_by).toBe("u-asha");
    expect(openingFormAnswers(interaction, {}, [], bandra, now, { sources: callFormSources(interaction) }).attended_by).toBeUndefined();
  });
  it("a saved answer wins, also a deliberate blank", () => {
    expect(openingFormAnswers(interaction, { name: "" }, [], bandra, now, { call: { phone: "919820052801", clientName: "Ravi" }, sources: callFormSources(interaction) }).name).toBe("");
  });
  it("outside a call, call sources leave the question empty and other forms are unchanged", () => {
    const configured = [field("p", "Phone", "phone", { validation: { prefill: "call_phone" } }), field("when", "When", "datetime", { validation: { prefill: "current_datetime" } })];
    expect(openingFormAnswers(configured, {}, [], bandra, now)).toEqual({ when: "2026-12-25T14:30" });
  });
});

describe("which sources a question takes", () => {
  it("matches the server's rules", () => {
    expect(supportedFormPrefills(field("p", "Phone", "phone"))).toEqual(["call_phone"]);
    expect(supportedFormPrefills(field("m", "Mobile number", "text"))).toEqual(["call_phone", "call_client_name"]);
    expect(supportedFormPrefills(field("n", "Name", "text"))).toEqual(["call_client_name"]);
    expect(supportedFormPrefills(field("s", "Store", "branch_dropdown"))).toEqual(["profile_branch"]);
    expect(supportedFormPrefills(field("a", "Attended", "user_dropdown"))).toEqual(["profile_user"]);
    expect(supportedFormPrefills(field("n", "Count", "number"))).toEqual([]);
  });
});

describe("Form Builder keeps only a source the question can take", () => {
  it("clears Autofill from when the question type changes", async () => {
    const { updateFormField } = await import("./builder");
    const definition = { name: "F", fields: [field("name", "Name", "text", { validation: { prefill: "call_client_name" } })] };
    expect(updateFormField(definition, "name", { label: "Client name" }).fields[0]!.validation?.prefill).toBe("call_client_name");
    expect(updateFormField(definition, "name", { type: "number" }).fields[0]!.validation?.prefill).toBeUndefined();
  });
});
