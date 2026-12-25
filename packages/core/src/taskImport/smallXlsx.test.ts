import { createRequire } from "node:module";
import * as full from "xlsx";
import { expect, it } from "vitest";

// The web build takes SheetJS's own small build (apps/web/vite.config.ts): .xlsx and .csv only. It has to be the
// version of the full build and give the same result.
const small = createRequire(import.meta.url)("xlsx/dist/xlsx.mini.min.js") as typeof full;
const sample = [["Title", "Due", "Hours", "Phone"], ["Aśha: कार्य", "2026-12-25 10:00", 1.5, "098200 11111"], ["", "", 0, ""]];
const book = (lib: typeof full) => { const result = lib.utils.book_new(); lib.utils.book_append_sheet(result, lib.utils.aoa_to_sheet(sample), "Tasks"); return lib.write(result, { type: "array", bookType: "xlsx" }) as ArrayBuffer; };
const read = (lib: typeof full, data: ArrayBuffer) => { const result = lib.read(data, { type: "array", raw: false, cellFormula: false }); return result.SheetNames.map((name) => lib.utils.sheet_to_json(result.Sheets[name]!, { header: 1, defval: "", raw: false })); };

it("is the same version, and reads and writes the same workbooks", () => {
  expect(small.version).toBe(full.version);
  for (const data of [book(small), book(full)]) expect(read(small, data)).toEqual(read(full, data));
  expect(read(small, book(small))[0]?.[1]).toEqual(["Aśha: कार्य", "2026-12-25 10:00", "1.5", "098200 11111"]);
});

it("reads the same CSV", () => {
  const csv = new TextEncoder().encode("Title,Due,Notes\r\nCount,2026-12-25,\"a, b\"\r\n").buffer as ArrayBuffer;
  expect(read(small, csv)).toEqual(read(full, csv));
});
