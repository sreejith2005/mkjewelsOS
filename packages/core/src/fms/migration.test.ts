import { describe, expect, it } from "vitest";
import { migrationChain, migrationDate, migrationRuleKey, migrationStatuses, planMigration, suggestMigration, type MigrationSheet, type MigrationStep, type MigrationTarget } from "./migration.ts";

const question = { key: "status", label: "STATUS", type: "select", options: [{ value: "go", label: "INTERESTED PROCEED TO NEXT STEP" }, { value: "again", label: "INTERESTED FOLLOW-UP REQUIRED" }, { value: "no", label: "NOT INTERESTED" }, { value: "missed", label: "CALL NOT CONNECTED" }] };
const step = (key: string, name: string, order: number, patch: Partial<MigrationStep> = {}): MigrationStep => ({ key, name, type: "task", order, formTemplateId: "call", next: null, outcome: null, routes: [], fields: [question], ...patch });
const routes = (go: string, again: string) => [{ field: "status", values: ["go"], to: go }, { field: "status", values: ["again", "missed"], to: again }, { field: "status", values: ["no"], to: "lost" }];
const target: MigrationTarget = { startMode: "form", people: [{ id: "p-asha", name: "ASHA RAO", active: true }, { id: "p-left", name: "MEENA SHAH", active: false }], steps: [
  step("start", "Start form", 0, { type: "form", formTemplateId: "lead", next: "intro", fields: [{ key: "name", label: "CUSTOMER NAME", type: "text", options: [] }, { key: "who", label: "ASSIGNED TO", type: "user_dropdown", options: [] }, { key: "phone", label: "CUSTOMER CONTACT NUMBER", type: "phone", options: [] }] }),
  step("intro", "Introduction", 1, { routes: routes("show", "f1") }), step("f3", "Follow-up 3", 2, { routes: routes("show", "f1") }), step("f2", "Follow-up 2", 3, { routes: routes("show", "f3") }), step("f1", "Follow-up 1", 4, { routes: routes("show", "f2") }),
  step("show", "Product Presentation", 5, { formTemplateId: "show", routes: [{ field: "status", values: ["go"], to: "order" }] }),
  step("order", "Order Confirmation and Payment", 6, { formTemplateId: "order", fields: [], next: "won" }),
  step("won", "Sales Closure", 7, { type: "end", formTemplateId: null, fields: [], outcome: "won" }), step("lost", "Lost Sale", 8, { type: "end", formTemplateId: null, fields: [], outcome: "lost" }),
] };
const day = (text: string) => new Date(`${text}Z`);
const leads: MigrationSheet = { name: "ASSIGNEE FORM", rows: [["note"], ["Email address", "Timestamp", "REFERENCE NUMBER", "ASSIGNED BY", "CUSTOMER NAME", "CUSTOMER CONTACT NUMBER", "CITY"],
  ["a@b.c", day("2026-03-01T10:00:00"), "MK-1", "ASHA RAO", "Zzq One", "9820012345", "SURAT"],
  ["a@b.c", day("2026-03-02T10:00:00"), "MK-10", "MEENA SHAH", "Zzq Two", "971500000000", null],
  ["a@b.c", day("2026-03-03T10:00:00"), "MK-3", "ASHA RAO", "Zzq Three", "9820012347", null],
  [null, null, null, null, null, null, "PUNE"]] };
const log = (at: string, reference: string, stage: string, status: string, extra: readonly (string | Date | null)[] = []) => [day(at), reference, stage, status, ...extra];
const history: MigrationSheet = { name: "WORK", rows: [["Timestamp", "REFERENCE NUMBER", "WORK STAGE", "STATUS", "REMARK", "NAME OF CRM", "IF THE CLIENT REQUESTS A CALL AT A LATER TIME"],
  log("2026-03-05T12:00:00", "MK-1-2. INTRODUCTION CALL-2. INSTAGRAM FOLLOWUP", "2. INTRODUCTION CALL", "BUSY", ["busy twice"]),
  log("2026-03-04T12:00:00", "MK-1-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NO"),
  log("2026-03-06T12:00:00", "MK-1-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NO"), log("2026-03-07T12:00:00", "MK-1-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NO"),
  log("2026-03-08T12:00:00", "MK-1-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NO", ["later", null, day("2026-04-02T02:00:00")]),
  log("2026-03-05T12:00:00", "MK-10-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "YES (INTERESTED)", ["r", "MEENA SHAH"]),
  log("2026-03-06T12:00:00", "MK-10-3. PRODUCT DEMONSTRATION", "3. PROPOSAL PRODUCT DEMONSTRATION", "YES, THE CLIENT BOUGHT THE PRODUCT"),
  log("2026-03-06T13:00:00", "MK-10-5. CLOSER", "5. CLOSER", "ORDER CLOSE"),
  log("2026-03-07T12:00:00", "MK-99-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NO"),
  log("2026-03-05T09:00:00", "MK-3-2. INTRODUCTION CALL", "2. INTRODUCTION CALL", "NOT INTERESTED CLOSE THIS LEAD"), log("2026-03-05T09:10:00", "MK-3-5. CLOSER", "5. CLOSER", "ENQUIRY CLOSE", ["closed"])] };
const sheets = [leads, { name: "COPY", rows: leads.rows.slice(1, 4) }, history]; const now = new Date("2026-04-01T06:00:00Z");

describe("FMS data migration", () => {
  const mapping = { ...suggestMigration(sheets, target), orphans: "keep" as const, afternoon: true }; const plan = planMigration(sheets, target, mapping, now);
  const of = (key: string) => plan.records.find((record) => record.key === key)!;

  it("reads dates as India time, day first", () => {
    expect(migrationDate("02-01-2027 13:05")).toBe("2027-01-02T13:05:00.000+05:30");
    expect(migrationDate("5/3/2026 1:30 pm")).toBe("2026-03-05T13:30:00.000+05:30");
    expect(migrationDate(day("2026-03-01T10:00:00.379"))).toBe("2026-03-01T10:00:00.379+05:30");
    expect(migrationDate("46389.5")).toBe("2027-01-02T12:00:00.000+05:30");
    expect(migrationDate("31/02/2026")).toBeNull(); expect(migrationDate("#REF!")).toBeNull();
  });
  it("finds the records, the history and the follow-up loop by itself", () => {
    expect(mapping.leads).toMatchObject({ sheet: "ASSIGNEE FORM", header: 1, reference: 2, startedAt: 1, title: 4, person: 3 });
    expect(mapping.history).toMatchObject({ kind: "rows", sheet: "WORK", reference: 1, at: 0, stage: 2, status: 3, nextDate: 6 });
    expect(migrationChain(target, "intro")).toEqual({ steps: ["intro", "f1", "f2", "f3"], loop: 1 });
    expect(mapping.rules[migrationRuleKey("5. CLOSER", "ENQUIRY CLOSE")]).toMatchObject({ step: "", then: "end:lost" });
    expect(mapping.rules[migrationRuleKey("2. INTRODUCTION CALL", "NO")]).toMatchObject({ step: "intro", answer: "missed", then: "stay" });
  });
  it("puts every repeated call on the next follow-up, in the order it happened", () => {
    expect(of("MK-1").visits.map((visit) => [visit.step, visit.at.slice(0, 10), visit.outcome])).toEqual([["intro", "2026-03-04", "NO"], ["f1", "2026-03-05", "BUSY"], ["f2", "2026-03-06", "NO"], ["f3", "2026-03-07", "NO"], ["f1", "2026-03-08", "NO"]]);
    expect(of("MK-1").visits[1]!.remark).toContain("busy twice"); expect(of("MK-1").visits[1]!.answers).toMatchObject({ status: "missed" });
    // 2:00 was meant as afternoon.
    expect(of("MK-1").state).toEqual({ kind: "open", step: "f2", person: "p-asha", due: "2026-04-02T14:00:00.000+05:30" });
  });
  it("never confuses MK-1 with MK-10", () => { expect(of("MK-10").visits).toHaveLength(3); expect(of("MK-10").rows).toHaveLength(4); });
  it("closes on the last entry and keeps the words of a closing row", () => {
    expect(of("MK-10").state).toMatchObject({ kind: "ended", step: "won" });
    expect(of("MK-3").state).toMatchObject({ kind: "ended", step: "lost", at: "2026-03-05T09:10:00.000+05:30", remark: expect.stringContaining("closed") as string });
    expect(plan.counts).toMatchObject({ open: 1, won: 1, lost: 1 });
  });
  it("keeps the name of somebody who is not here", () => {
    const gone = planMigration(sheets, target, { ...mapping, people: { "ASHA RAO": "p-asha", "MEENA SHAH": "" } }, now).records.find((record) => record.key === "MK-10")!;
    expect(gone.visits[0]!).toMatchObject({ person: null, remark: expect.stringContaining("Done by MEENA SHAH") as string });
  });
  it("accounts for every row of the file", () => {
    expect(plan.records.reduce((sum, record) => sum + record.rows.length, 0) + plan.leftovers.length).toBe(plan.rowCount);
    expect(plan.leftovers.map((item) => item.reason)).toEqual(["No reference in this row", "MK-99 is not in the records sheet"]);
    const created = planMigration(sheets, target, { ...mapping, orphans: "create" }, now);
    expect(created.records.map((record) => record.key)).toContain("MK-99"); expect(created.leftovers).toHaveLength(1);
    expect(planMigration(sheets, target, { ...mapping, orphans: "" }, now).blockers[0]).toContain("1 entries");
  });
  it("needs an active employee for open records and shares overdue ones out", () => {
    const rows = [leads.rows[0]!, leads.rows[1]!, ...Array.from({ length: 5 }, (_, index) => ["a", day("2026-03-01T10:00:00"), `OP-${index}`, index === 4 ? "MEENA SHAH" : "ASHA RAO", "Zzq", "9820012345", null])];
    const open = [{ name: "ASSIGNEE FORM", rows }]; const choice = { ...suggestMigration(open, target), perDay: 2 };
    expect(planMigration(open, target, choice, now).blockers).toHaveLength(1);
    const spread = planMigration(open, target, { ...choice, openOwner: "p-asha" }, now);
    expect(spread.blockers).toEqual([]); expect(spread.records.map((record) => record.state.kind === "open" && record.state.due?.slice(0, 10))).toEqual(["2026-04-02", "2026-04-02", "2026-04-03", "2026-04-03", "2026-04-04"]);
  });
  it("lists a record with two different endings and lets the page choose", () => {
    const both = [leads, { name: "WORK", rows: [...history.rows, log("2026-03-09T12:00:00", "MK-10-5. CLOSER", "5. CLOSER", "ENQUIRY CLOSE")] }];
    const first = planMigration(both, target, mapping, now); const issue = first.issues.find((item) => item.kind === "endings")!;
    expect(issue).toMatchObject({ key: "MK-10", options: ["won", "lost"] }); expect(first.counts.lost).toBe(2);
    expect(planMigration(both, target, { ...mapping, endings: { "MK-10": "won" } }, now).counts.won).toBe(1);
  });
  it("reads a sheet whose steps stand beside each record", () => {
    const block: MigrationSheet = { name: "FMS", rows: [["What", "", "", "", "2. INTRODUCTION CALL", "", "", "", "3. PRODUCT PRESENTATION", "", "", ""], ["ORDER NO", "DATE", "CUSTOMER NAME", "ASSIGNED TO", "DOER", "PLANNED", "ACTUAL TIME", "STATUS 2", "DOER", "PLANNED", "ACTUAL TIME", "STATUS 3"],
      ["A1", "01/03/2026", "Zzq", "ASHA RAO", "ASHA RAO", "02/03/2026 12:00", "02/03/2026 13:00", "YES (INTERESTED)", "ASHA RAO", "05/04/2026 12:00", "", ""],
      ["A2", "01/03/2026", "Zzq", "ASHA RAO", "ASHA RAO", "02/03/2026 12:00", "02/03/2026 13:00", "NOT INTERESTED", "", "", "", ""]] };
    const choice = suggestMigration([block], target); expect(choice.history).toEqual({ kind: "blocks" });
    expect(migrationStatuses([block], choice)).toHaveLength(2);
    const read = planMigration([block], target, choice, now);
    expect(read.records[0]).toMatchObject({ visits: [{ step: "intro" }], state: { kind: "open", step: "show", due: "2026-04-05T12:00:00.000+05:30" } });
    expect(read.records[1]!.state).toMatchObject({ kind: "ended", step: "lost" });
  });
});
