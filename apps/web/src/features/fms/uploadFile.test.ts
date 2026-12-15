import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import type { FmsUploadSchema } from "@jewelos/core";
import { parseFmsUploadCsv, readFmsUploadFile, uploadRows } from "./uploadFile";

const schema: FmsUploadSchema = { fields: [
  { id: "code", label: "Record ID", aliases: ["Code"], type: "identifier", required: true, visible: true, unique: true },
  { id: "name", label: "Record Name", aliases: [], type: "text", required: true, visible: true, unique: false },
] };

describe("FMS spreadsheets", () => {
  it("preserves quoted commas, embedded line breaks, Unicode and blank rows in CSV", () => {
    const rows = parseFmsUploadCsv("\uFEFFRecord Name,Code,Extra\r\n\"भारत, Mumbai\",00012,x\r\n\r\n\"Two\nlines with \"\"quotes\"\"\",00013,z\r\n");
    const mapped = uploadRows({ name: "sample", rows }, 0, schema, {});
    expect(mapped.errors).toEqual([]);
    expect(mapped.extras).toEqual(["Extra"]);
    expect([...mapped.chunks()]).toEqual([{ first: 1, rows: [{ code: "00012", name: "भारत, Mumbai" }, {}, { code: "00013", name: 'Two\nlines with "quotes"' }] }]);
  });

  it("recovers a manually selected column from two matching headers", () => {
    const sheet = { name: "sample", rows: [["Record ID", "Code", "Record Name"], ["bad", "correct", "Synthetic"]] };
    expect(uploadRows(sheet, 0, schema, {}).errors).toHaveLength(1);
    expect([...uploadRows(sheet, 0, schema, { code: 1 }).chunks()][0]?.rows).toEqual([{ code: "correct", name: "Synthetic" }]);
  });

  it("reads XLSX sheets and preserves displayed leading zeros while rejecting formula values", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Example");
    sheet.addRow(["Record Name", "Record ID"]);
    sheet.addRow(["Synthetic", 12]);
    sheet.getCell("B2").numFmt = "00000";
    sheet.addRow([{ formula: "1+1", result: 2 }, "00013"]);
    workbook.addWorksheet("Spare");
    const bytes = await workbook.xlsx.writeBuffer();
    const sheets = await readFmsUploadFile(new File([bytes], "example.xlsx"));
    expect(sheets.map(sheet => sheet.name)).toEqual(["Example", "Spare"]);
    expect([...uploadRows(sheets[0]!, 0, schema, {}).chunks()][0]?.rows).toEqual([
      { code: "00012", name: "Synthetic" }, { code: "00013", name: { invalid: true } },
    ]);
  });

  it.each([10_000, 50_000])("sends %i data rows with bounded chunks", count => {
    const csv = "Record ID,Record Name\n" + Array.from({ length: count }, (_, n) => n + ",Synthetic").join("\n");
    const upload = uploadRows({ name: "scale", rows: parseFmsUploadCsv(csv) }, 0, schema, {});
    const chunks = [...upload.chunks()];
    expect(chunks).toHaveLength(count / 200);
    expect(chunks.at(-1)?.first).toBe(count - 199);
    expect(chunks.at(-1)?.rows.at(-1)).toEqual({ code: String(count - 1), name: "Synthetic" });
  });
});
