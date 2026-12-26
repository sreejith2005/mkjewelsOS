import { describe, expect, it } from "vitest";
import { validateFormDefinition } from "../forms";
import { parseFmsUploadSchema, remapFmsStatusMoves, validateFmsStatusMoves, validateFmsUploadSchema } from "./dataUpload";
import { validateFmsDefinition } from "./engine";
import { buildSheetStages, planFmsFromSheet, sheetStepForm, sheetText, SheetWorkflowError } from "./sheetWorkflow";
import type { FmsFlowDefinition } from "./types";

/** An invented order sheet in the owner's layout: What / Who / When rows above PLANNED and ACTUAL columns. */
const STEPS = [["1. ORDER ISSUE TO KARIGAR", "BADRI", "1"], ["2. PROCESS ORDER BY KARIGAR AND QC CHECK", "SUGANDHA SAMPLE", "9"], ["3. PRODUCT RECEIVED TO STORE", "BADRI", "1"],
  ["4. IGI CERTIFICATION", "BADRI", "12"], ["5. UPDATE TO CLIENT", "", "1"], ["6. SEND PRODUCT (IF DELIVERY)", "", "1"], ["7. CLIENT CONFIRMATION PRODUCT RECEIVED STORE", "", "1"], ["8. OLD STEP", "", "2"]] as const;
const SOURCE = ["WORK ORDER NO", "CATEGORY", "KARIGAR", "SALES PERSON NAME", "PHONE NUMBER", "STATUS", "IN STORE OR MAKE NEW?", "BRANCH"];
function sheet(orders = 60): string[][] {
  const width = SOURCE.length + STEPS.length * 6;
  const line = (label: string, cell: (step: number, part: number) => string) => Array.from({ length: width }, (_, column) => column === 0 ? label : column < SOURCE.length ? "" : cell(Math.floor((column - SOURCE.length) / 6), (column - SOURCE.length) % 6));
  const rows = [
    line("What", (step, part) => part === 1 ? STEPS[step]![0] : ""), line("Who", (step, part) => part === 1 ? "CRM" : ""), line("When", (step, part) => part === 1 ? STEPS[step]![2] : ""),
    [...SOURCE, ...STEPS.flatMap(() => ["TAT", "DOER", "PLANNED", "ACTUAL", "UPLOAD", "REMARK"])],
  ];
  for (let n = 0; n < orders; n += 1) {
    const seller = ["ASHA SAMPLE", "RAVI SAMPLE", "MEENA"][n % 3]!; const diamond = n % 10 === 1; const make = n % 2 === 1; const waiting = n >= orders - 8;
    const row = Array.from({ length: width }, () => "");
    [`ORD${1000 + n}`, diamond ? (n % 20 === 1 ? "DIA RING" : "DIA CHAIN") : ["RINGS GOLD", "BANGLE GOLD"][n % 4 > 1 ? 1 : 0]!, make ? "KAR A" : "KAR B", seller, `98200000${10 + n}`, waiting ? "Pending" : make ? "To Karigar" : "In Stock", waiting ? "" : make ? "MAKE NEW" : "IN STORE", ""].forEach((value, column) => { row[column] = value; });
    const put = (step: number, doer: string, done: boolean, upload = "", remark = "", tat: string = STEPS[step]![2]) => [tat, doer, "26/12/2026", done ? "27/12/2026 12:00:00" : "", upload, remark].forEach((value, part) => { row[SOURCE.length + step * 6 + part] = value; });
    put(0, "BADRI", !waiting, "", waiting ? "" : `- KARIGAR NAME: ${make ? "KAR A" : "KAR B"}\n- REMARK: `);
    if (!waiting) {
      if (make) { put(1, "SUGANDHA SAMPLE", true, "file"); put(2, "BADRI", true, "file"); if (diamond) put(3, "BADRI", true, "file", "", "11/01/1900 00:00"); }
      put(4, seller, true, "", n === 0 ? "- HAS THE PRODUCT BEEN RECEIVED AT THE STORE?: YES" : `- DOES THE CUSTOMER WANT A BOX?: YES\n- HOW WAS THE CLIENT TOLD?: ${n % 3 ? "ON CALL" : "MESSAGE"}`);
      if (n === 4) put(5, "", false);
      put(6, "", false);
    }
    rows.push(row);
  }
  if (orders) rows[4]![SOURCE.length + 7 * 6 + 2] = "!=ArrayFormula(IF(A5:A=\"\",\"\",A5:A))"; // a switched-off formula shown as text
  return rows;
}
const plan = planFmsFromSheet(sheet());
const step = (number: string) => plan.steps.find((item) => item.number === number)!;
let ids = 0; const newId = () => `00000000-0000-4000-8000-${String(ids += 1).padStart(12, "0")}`;

describe("an FMS kept in a Google Sheet", () => {
  it("finds the steps, their days and their people", () => {
    expect(plan.steps.map((item) => [item.number, item.name, item.tatDays])).toEqual([["1", "Order issue to karigar", 1], ["2", "Process order by karigar and QC check", 9], ["3", "Product received to store", 1], ["4", "IGI certification", 12],
      ["5", "Update to client", 1], ["6", "Send product (if delivery)", 1], ["7", "Client confirmation product received store", 1]]);
    expect(step("2").person).toEqual({ kind: "name", name: "SUGANDHA SAMPLE" });
    expect(step("5").person).toEqual({ kind: "upload", fieldId: "sales_person_name" });
    expect(step("7").person).toEqual({ kind: "previous" });
    expect(step("2").requiresUpload).toBe(true); expect(step("5").requiresUpload).toBe(false);
    expect(plan.notes.join(" ")).toContain("Step 8, Old step, is not used by any row");
  });
  it("works out the routes from how rows moved", () => {
    expect(step("1").routes).toMatchObject([{ to: step("2").key, source: "question", field: "in_store_or_make_new", values: ["make_new"] }]);
    expect(step("1").next).toBe(step("5").key);
    expect(step("3").routes).toMatchObject([{ to: step("4").key, source: "upload", field: "category", operator: "contains", values: ["DIA"] }]);
    expect(plan.uploadSchema.fields.find((field) => field.id === "category")?.condition).toBe(true);
    // Nothing in the rows says when a delivery is needed, so the step before asks.
    expect(step("5").routes).toMatchObject([{ to: step("6").key, values: ["yes"] }]);
    expect(step("5").together).toEqual([step("6").key]); expect(step("5").next).toBe(step("7").key);
  });
  it("turns recorded answers into questions and keeps a stray answer with its own step", () => {
    expect(step("1").questions.map((field) => [field.label, field.type])).toEqual([["In store or make new?", "radio"], ["Karigar name", "text"], ["Remark", "textarea"]]);
    expect(step("5").questions.find((field) => field.label.includes("box"))?.options?.map((option) => option.value)).toEqual(["yes", "no"]);
    expect(step("7").questions.map((field) => field.label)).toEqual(["Has the product been received at the store?"]);
    for (const item of plan.steps) { const form = sheetStepForm(item, "Orders"); if (form) expect(validateFormDefinition(form)).toEqual([]); }
  });
  it("describes the uploaded file without any row's data", () => {
    expect(validateFmsUploadSchema(plan.uploadSchema)).toEqual([]);
    expect(plan.uploadSchema.fields.map((field) => field.id)).toEqual(["work_order_no", "category", "karigar", "sales_person_name", "phone_number", "status"]);
    expect(plan.uploadSchema.fields[0]).toMatchObject({ unique: true, type: "identifier" });
    expect(plan.uploadSchema.fields.find((field) => field.id === "phone_number")?.type).toBe("phone");
    expect(plan.uploadSchema.fields.find((field) => field.id === "karigar")?.prefillKey).toBe("karigar_name");
    expect(JSON.stringify(plan)).not.toMatch(/ORD10|98200000|RAVI SAMPLE/);
  });
  it("moves orders by the software's status, and closes only delivered ones", () => {
    const moves = plan.uploadSchema.statusMoves!;
    const to = (value: string) => moves.filter((move) => move.values.includes(value) && move.to).map((move) => [move.from, move.to]);
    expect(to("To Karigar")).toEqual([[[step("1").key], step("2").key]]);
    expect(to("In Stock")).toEqual([[[step("2").key], step("3").key]]);
    expect(to("On Approval")).toEqual([]); expect(to("Pending")).toEqual([]);
    expect(to("Sold")).toEqual([[[step("5").key, step("6").key, step("7").key], "closed"]]); expect(to("Issued")).toEqual(to("Sold"));
  });
  it("builds a workflow that is ready to publish", () => {
    const forms = new Map(plan.steps.filter((item) => item.questions.length).map((item) => [item.key, newId()]));
    const stages = buildSheetStages(plan, new Map([["BADRI", newId()], ["SUGANDHA SAMPLE", newId()]]), forms, newId);
    const formFields = Object.fromEntries(plan.steps.flatMap((item) => forms.has(item.key) ? [[forms.get(item.key)!, item.questions.map((field) => ({ key: field.key, label: field.label, type: field.type, required: field.required, options: field.options, optionValues: field.options?.map((option) => option.value) }))]] : []));
    const flow: FmsFlowDefinition = { assignmentVersion: 2, name: "Orders", scope: "tenant", manualTrigger: true, startMode: "data_upload", uploadSchema: plan.uploadSchema, stages };
    expect(validateFmsDefinition(flow, { formFields })).toEqual([]);
    expect(validateFmsStatusMoves(plan.uploadSchema, stages)).toEqual([]);
    expect(stages.find((stage) => stage.key === step("2").key)?.sla).toMatchObject({ timingMethod: "tat_hours", tatHours: 216, tatMinutes: 12960 });
    // A step that only opens others has no due date; the engine cannot read an empty one.
    expect(stages.filter((stage) => stage.type === "parallel_start").map((stage) => stage.sla.deadlineEnabled)).toEqual([false]);
    // A name the author has not matched is asked for before publishing, never guessed.
    expect(validateFmsDefinition({ ...flow, stages: buildSheetStages(plan, new Map(), forms, newId) }, { formFields }).map((issue) => issue.code)).toContain("fixed_owner_required");
  });
  it("reads a sheet with steps but no rows as a straight run", () => {
    const blank = planFmsFromSheet(sheet(0).slice(0, 4));
    expect(blank.steps).toHaveLength(8); expect(blank.steps[0]!.next).toBe(blank.steps[1]!.key); expect(blank.steps[1]!.tatDays).toBe(9);
  });
  it("refuses a sheet without steps in plain words", () => {
    expect(() => planFmsFromSheet([["Name", "Amount"], ["A", "1"]])).toThrow(SheetWorkflowError);
  });
  it("writes capitals as ordinary text and keeps known short forms", () => {
    expect(sheetText("QC CONFIRMATION ON RECEIVED PRODUCT")).toBe("QC confirmation on received product"); expect(sheetText("Send Bill")).toBe("Send Bill");
  });
});

describe("status rules", () => {
  const schema = plan.uploadSchema;
  it("survive saving, and follow steps that get new keys", () => {
    expect(parseFmsUploadSchema(JSON.parse(JSON.stringify(schema)))).toEqual(parseFmsUploadSchema(schema));
    expect(parseFmsUploadSchema(schema)?.statusMoves).toEqual(schema.statusMoves);
    const moved = remapFmsStatusMoves(schema, new Map([[step("2").key, "stage_2"]]))!;
    expect(moved.statusMoves!.find((move) => move.id === "to_karigar")?.to).toBe("stage_2");
  });
  it("refuse a missing step, the same status twice and a move to the same step", () => {
    expect(validateFmsStatusMoves({ ...schema, statusMoves: [{ id: "a", values: ["Sold"], from: ["x"], to: "x" }] }, [])).toHaveLength(2);
    expect(validateFmsStatusMoves({ ...schema, statusMoves: [{ id: "a", values: ["Sold"], from: ["x"] }, { id: "b", values: [" sold "], from: ["x"] }] })).toEqual(["Two status rules cover the same status and step."]);
    expect(validateFmsStatusMoves({ ...schema, statusField: "phone_number" })).toContain("Choose a visible text column as the status.");
  });
});
