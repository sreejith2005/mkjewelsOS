// @vitest-environment node
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { gzipSync } from "node:zlib";
import type ExcelJSType from "exceljs";
import { describe, expect, it } from "vitest";
import { slimExceljs, XML } from "./slimExceljs";

const file = createRequire(import.meta.url).resolve("exceljs/dist/exceljs.bare.min.js");
/** The zip library of ExcelJS itself. */
const JSZip = createRequire(file)("jszip") as { loadAsync(data: ArrayBuffer): Promise<{ files: Record<string, { async(kind: "base64"): Promise<string> }> }> };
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
    expect(original).toContain("REJECTED"); expect(slim).not.toContain("REJECTED");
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

  it("writes the same file as the full build, and opens pictures, notes, links and long sheets the same way", async () => {
    const picture = `data:image/png;base64,${"iVBORw0KGgo".padEnd(40_000, "Ab9+")}`;
    const write = async (code: string) => {
      const book = new (load(code).Workbook)();
      book.created = book.modified = new Date(Date.UTC(2026, 11, 28)); book.creator = "MK";
      const sheet = book.addWorksheet("Long");
      // Far longer than the 16 KB pieces a file is read in, with letters of two, three and four bytes on the seams.
      for (let row = 0; row < 3_000; row += 1) sheet.addRow([`गहने ₹${row} é💎`, row, { text: "Site", hyperlink: `https://example.com/${row}` }, { richText: [{ text: "bold", font: { bold: true } }, { text: ` ${row}` }] }]);
      sheet.getCell("A1").note = "नोट 💎";
      sheet.addImage(book.addImage({ base64: picture, extension: "png" }), "F2:H6");
      sheet.addTable({ name: "T", ref: "J1", columns: [{ name: "One" }, { name: "Two" }], rows: [[1, 2], [3, 4]] });
      book.addWorksheet("Empty");
      return book.xlsx.writeBuffer();
    };
    const parts = async (bytes: unknown) => { const zip = await JSZip.loadAsync(bytes as ArrayBuffer); return Promise.all(Object.keys(zip.files).sort().map(async (name) => [name, await zip.files[name]!.async("base64")])); };
    const [full, small] = [await write(original), await write(slim)];
    expect(await parts(small)).toEqual(await parts(full));
    const read = async (code: string) => {
      const book = new (load(code).Workbook)(); await book.xlsx.load(full);
      const model = book.model as unknown as { media: { buffer: Uint8Array }[]; themes: Record<string, string> };
      return JSON.parse(JSON.stringify({ sheets: book.worksheets.map((sheet) => [sheet.name, sheet.getSheetValues(), sheet.getImages().map((image) => [image.imageId, image.range.tl.nativeCol, image.range.tl.nativeRow])]), note: book.worksheets[0]!.getCell("A1").note, table: book.worksheets[0]!.getTable("T").name, media: model.media.map((item) => Buffer.from(item.buffer).toString("base64")), themes: model.themes }));
    };
    const [before, after] = [await read(original), await read(slim)];
    expect(after).toEqual(before);
    expect(after.media[0].length).toBeGreaterThan(30_000); expect(after.themes.theme1).toContain("Office Theme");
    await expect(new (load(slim).Workbook)().xlsx.load(new ArrayBuffer(10))).rejects.toThrow();
  }, 60_000);

  it("says so when a part that was left out is used", async () => {
    const book = new (load(slim).Workbook)();
    expect(() => book.csv).toThrow("not part of the JewelOS build");
    await expect(book.addWorksheet("A").protect("secret", {})).rejects.toThrow("not part of the JewelOS build");
  });

  it("still makes the ids of coloured cells itself", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const book = new (load(slim).Workbook)();
      const sheet = book.addWorksheet("A"); sheet.addRow([1, 2]);
      sheet.addConditionalFormatting({ ref: "A1:B1", rules: [{ type: "dataBar", priority: 1, cfvo: [{ type: "min" }, { type: "max" }], gradient: false } as never] });
      const again = new (load(original).Workbook)();
      await again.xlsx.load(await book.xlsx.writeBuffer());
      const found = /"x14Id":"\{?([0-9A-Fa-f-]{36})/.exec(JSON.stringify((again.getWorksheet("A") as unknown as { conditionalFormattings: unknown }).conditionalFormattings))?.[1];
      ids.push(found ?? "none");
    }
    expect(ids[0]).toMatch(/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-4[0-9A-Fa-f]{3}-[89ABab][0-9A-Fa-f]{3}-[0-9A-Fa-f]{12}$/);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it("leaves a file it does not recognise alone", () => {
    expect(slimExceljs("export const a = 1;")).toBeNull();
  });
});

describe("the small XML reader", () => {
  type Reader = { on(name: string, act: (value: unknown) => void): void; write(text: string): unknown };
  type Kind = new () => Reader;
  const box = { exports: {} as { SaxesParser: Kind } };
  new Function("module", `(${XML})(null,module)`)(box);
  const library = (createRequire(file)("saxes") as { SaxesParser: Kind }).SaxesParser;
  /** What ExcelJS hears, or that the file was refused. */
  const heard = (Reader: Kind, pieces: readonly string[]) => {
    const said: unknown[] = []; let refused = false; const reader = new Reader();
    reader.on("error", () => { refused = true; });
    reader.on("opentag", (value) => { const tag = value as { name: string; attributes: object }; said.push(["open", tag.name, { ...tag.attributes }]); });
    reader.on("text", (value) => { if (String(value).trim() || said.length) said.push(["text", value]); });
    reader.on("closetag", (value) => said.push(["close", (value as { name: string }).name]));
    for (const piece of pieces) { reader.write(piece); if (refused) return "refused"; }
    // White space after the end is nothing to ExcelJS.
    while (said.length && (said.at(-1) as string[])[0] === "text" && !(said.at(-1) as string[])[1]!.trim()) said.pop();
    return said;
  };
  const same = (text: string) => {
    const wanted = heard(library, [text]);
    expect(heard(box.exports.SaxesParser, [text]), text).toEqual(wanted);
    // In pieces, as an unfinished tag or text may be.
    for (const cut of [1, 2, 5]) expect(heard(box.exports.SaxesParser, text.match(new RegExp(`[^]{1,${cut}}`, "g"))!), `${cut}: ${text}`).toEqual(wanted);
  };

  it("hears the same as the library in what Excel files hold", () => {
    for (const text of [
      '\ufeff<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<a xmlns:x="u"><x:b c="1" d=\'2 "q"\'/><c xml:space="preserve"> t\r\ne\rx </c></a>\n',
      '<a><!-- note <b> --><b>x<!--n-->y</b><![CDATA[<raw> & ]]><?go on?></a>', '<a b="x&#10;y&amp;&lt;&quot;&#x20B9;" c="line\none\ttab"> &gt; &apos;&#128142; </a >',
      '<!DOCTYPE a><a>₹ गहने</a>', '<!DOCTYPE a [<!ELEMENT a ANY>]><a/>', '<a b = "1"   c="a>b"  />', '<a>1</a><!-- end -->', "<a>_x000D_</a>", "<a><b></b><b/></a>", "<a>unfinished", "<a><b c=",
    ]) same(text);
  });

  it("refuses what the library refuses", () => {
    for (const text of ["<a><b></a></b>", "<a></b>", "</a>", "<a>&nope;</a>", "<a b=1/>", '<a b="1"c="2"/>', '<a b="1" b="2"/>', '<a b="<"/>', "<a>&#0;</a>", "<a>\u0001</a>", "text<a/>", "<a/><b/>", "<a/>text<!---->", "< a/>", "<a b/>", "<a>&#xD800;</a>"]) {
      expect(heard(library, [text]), text).toBe("refused"); expect(heard(box.exports.SaxesParser, [text]), text).toBe("refused");
    }
    // The library waits for the end of such a name and quietly loses the rest of the file.
    expect(heard(box.exports.SaxesParser, ["<a>& b</a>"])).toBe("refused");
  });

  it("agrees on two thousand made-up documents", () => {
    let seed = 7; const pick = <T,>(list: readonly T[]): T => { seed = (seed * 1103515245 + 12345) % 2147483648; return list[Math.floor(seed / 65536) % list.length]!; };
    const text = () => pick(["", " ", "x", "1.5", "a &amp; b", "&#65;", "\r\n", "é₹", "]", "'\"", "=>"]);
    const node = (depth: number): string => {
      const name = pick(["c", "row", "x:v", "is"]); const attributes = pick(["", ' r="A1"', " s='2' t=\"s\"", ' v="a>b &lt; c"', "\n  k = \"\""]);
      if (depth > 3 || pick([0, 0, 1])) return `<${name}${attributes}${pick(["/>", " />", `></${name}>`])}`;
      return `<${name}${attributes}>${Array.from({ length: pick([0, 1, 2, 3]) }, () => text() + pick([node(depth + 1), "<!--c-->", "<![CDATA[d>]]>", node(depth + 1)])).join("")}${text()}</${name}>`;
    };
    for (let n = 0; n < 2000; n++) same(`<r>${node(0)}${node(0)}</r>`);
  });
});
