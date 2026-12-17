import { useState } from "react";
import { marketingWrite } from "@jewelos/data/marketing/api";
import type { Json } from "@jewelos/api-client";
import { Button, Modal, Notice } from "@/components/ui";
import { saveFile, useRun, type Any } from "./kit";

const HEADERS = ["Main activity", "Activity", "Deliverable", "Quantity", "Unit", "Start date", "Due date", "Agency", "Owner", "Store", "Workstream", "Activity type", "Budget", "Description", "Remarks"] as const;
const keyOf = (header: string) => header.trim().toLowerCase().replace(/[^a-z]+/g, "_");
const cell = (value: unknown): string => value instanceof Date ? value.toISOString().slice(0, 10) : value && typeof value === "object" ? String((value as { text?: unknown; result?: unknown }).text ?? (value as { result?: unknown }).result ?? "") : String(value ?? "");

/** An agency's plan from Excel. The database checks every row first; nothing is added while any row has a problem. */
export function ImportActivities({ campaignId, mains, onClose }: { campaignId: string; mains: readonly Any[]; onClose: () => void }) {
  const { busy, run } = useRun();
  const [parent, setParent] = useState("");
  const [rows, setRows] = useState<readonly Any[]>([]);
  const [check, setCheck] = useState<Any | null>(null);
  const send = (items: readonly Any[], under: string, commit: boolean) => marketingWrite<Any>("marketing_import_activities", { p_campaign: campaignId, p_parent: under || null, p_rows: items as unknown as Json, p_commit: commit });
  const read = (file: File) => run(async () => {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook();
    try { await book.xlsx.load(await file.arrayBuffer()); } catch { throw new Error("This is not an Excel (.xlsx) file"); }
    const sheet = book.worksheets[0];
    const heads = (sheet?.getRow(1).values as unknown[] | undefined ?? []).map((value) => keyOf(cell(value)));
    const known = new Set(HEADERS.map(keyOf));
    if (!heads.includes("activity")) throw new Error("The first row must have the headings of the template");
    const found: Any[] = [];
    sheet!.eachRow((row, index) => { if (index === 1) return; const item = Object.fromEntries(heads.flatMap((key, column) => known.has(key) ? [[key, cell(row.getCell(column).value).trim()]] : [])); if (Object.values(item).some(Boolean)) found.push(item); });
    if (!found.length) throw new Error("The sheet has no rows");
    setRows(found); setCheck(await send(found, parent, false));
  });
  const template = () => run(async () => {
    const { default: ExcelJS } = await import("exceljs");
    const book = new ExcelJS.Workbook(); const sheet = book.addWorksheet("Activities", { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = HEADERS.map((header) => ({ header, width: Math.max(14, header.length + 4) })); sheet.getRow(1).font = { bold: true };
    saveFile(new Blob([await book.xlsx.writeBuffer() as BlobPart]), "Marketing activities template.xlsx");
  });
  return (
    <Modal onClose={onClose} title="Import activities from Excel" tone="light" wide>
      <div className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2"><label><span className="label">Put them under</span><select className="field" onChange={(event) => { setParent(event.target.value); setCheck(null); }} value={parent}><option value="">The main activity named in each row</option>{mains.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
          <label><span className="label">Excel file</span><input accept=".xlsx" className="field" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void read(file); }} type="file" /></label></div>
        <Button disabled={busy} onClick={() => void template()} variant="ghost">Download the template</Button>
        {check ? check.errors.length ? <Notice tone="danger"><p className="font-semibold">{check.errors.length} of {check.rows} rows need a correction. Nothing was added.</p><ul className="mt-2 max-h-60 list-disc overflow-y-auto pl-5">{check.errors.map((item: Any) => <li key={item.row}>Row {item.row + 1}: {item.problems.join("; ")}</li>)}</ul></Notice> : <Notice tone="success">{check.rows} rows are ready.</Notice> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} variant="ghost">Cancel</Button><Button disabled={busy || !check || check.errors.length > 0} onClick={() => void run(async () => { const result = await send(rows, parent, true); if (result.errors.length) { setCheck(result); throw new Error("Some rows changed since they were checked"); } }, "Activities added").then((ok) => { if (ok) onClose(); })}>Add {check && !check.errors.length ? `${check.rows} rows` : "activities"}</Button></div>
      </div>
    </Modal>
  );
}
