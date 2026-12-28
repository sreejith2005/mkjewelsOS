// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
import type ExcelJSType from "exceljs";
import { describe, expect, it } from "vitest";
import { slimExceljs } from "./slimExceljs";

const file = createRequire(import.meta.url).resolve("exceljs/dist/exceljs.bare.min.js");
const original = readFileSync(file, "utf8");
const slim = slimExceljs(original)!;
/** Runs a build of ExcelJS the way a browser does: as a script, without Node's require. */
function load(code: string): typeof ExcelJSType {
  const box: Record<string, unknown> = { setTimeout, clearTimeout, setImmediate: (work: () => void) => setTimeout(work, 0), console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Date, Math, Promise, Blob, crypto: globalThis.crypto };
  box.window = box; box.self = box;
  vm.runInNewContext(code, box);
  return box.ExcelJS as typeof ExcelJSType;
}

describe("the slim ExcelJS build", () => {
  it("drops the cryptography and CSV libraries and keeps the rest", () => {
    expect(slim).toBeTruthy();
    expect(slim).not.toContain("secp256k1");
    expect(original).toContain("customParseFormat"); expect(slim).not.toContain("customParseFormat");
    expect(gzipSync(slim).length).toBeLessThan(gzipSync(original).length - 60_000);
  });

  it("writes and reads a workbook like the full build", async () => {
    const results: unknown[] = [];
    for (const [writer, reader] of [[original, slim], [slim, original], [slim, slim]] as const) {
      const Writer = load(writer);
      const book = new Writer.Workbook();
      const sheet = book.addWorksheet("Tasks", { views: [{ state: "frozen", ySplit: 1 }] });
      sheet.columns = [{ header: "Name", key: "name", width: 20 }, { header: "When", key: "when", width: 12 }, { header: "Amount", key: "amount" }, { header: "Total", key: "total" }];
      sheet.addRow({ name: "Ünïcode ₹ गहने", when: new Date(Date.UTC(2026, 11, 17)), amount: 1234.5, total: { formula: "C2*2", result: 2469 } });
      sheet.addRow({ name: "Second", when: null, amount: 0 });
      sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF59E0B" } };
      sheet.getCell("B2").numFmt = "dd/mm/yyyy";
      sheet.getCell("C2").dataValidation = { type: "list", allowBlank: true, formulae: ['"1,2"'] };
      sheet.mergeCells("A4:B4");
      sheet.autoFilter = "A1:D3";
      const bytes = await book.xlsx.writeBuffer();
      const again = new (load(reader).Workbook)();
      await again.xlsx.load(bytes);
      const read = again.getWorksheet("Tasks")!;
      results.push(JSON.parse(JSON.stringify({ rows: [1, 2, 3].map((row) => read.getRow(row).values), font: read.getCell("A1").font, fill: read.getCell("A1").fill, format: read.getCell("B2").numFmt, list: read.getCell("C2").dataValidation, merged: read.getCell("B4").isMerged, filter: read.autoFilter, view: read.views[0] })));
    }
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
    expect((results[0] as { rows: unknown[][] }).rows[1]!.slice(1)).toEqual(["Ünïcode ₹ गहने", "2026-12-17T00:00:00.000Z", 1234.5, { formula: "C2*2", result: 2469 }]);
  });

  it("still makes the random ids ExcelJS needs (a data bar has one)", async () => {
    const book = new (load(slim).Workbook)();
    const sheet = book.addWorksheet("Bars"); sheet.addRow([1]); sheet.addRow([2]);
    sheet.addConditionalFormatting({ ref: "A1:A2", rules: [{ type: "dataBar", priority: 1, gradient: false, cfvo: [{ type: "min" }, { type: "max" }], color: { argb: "FFF59E0B" } } as unknown as ExcelJSType.DataBarRuleType] });
    const again = new (load(original).Workbook)();
    await again.xlsx.load(await book.xlsx.writeBuffer());
    // The rules of a sheet are not in ExcelJS' types.
    const read = again.getWorksheet("Bars") as unknown as { conditionalFormattings: { rules: { type: string; x14Id?: string }[] }[] };
    expect(read.conditionalFormattings[0]!.rules[0]).toMatchObject({ type: "dataBar", x14Id: expect.stringMatching(/^\{[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-/) as unknown });
  });

  it("says so when a part that was left out is used", async () => {
    const book = new (load(slim).Workbook)();
    expect(() => book.csv).toThrow("not part of the JewelOS build");
    await expect(book.addWorksheet("A").protect("secret", {})).rejects.toThrow("not part of the JewelOS build");
  });

  it("leaves a file it does not recognise alone", () => {
    expect(slimExceljs("export const a = 1;")).toBeNull();
  });
});
