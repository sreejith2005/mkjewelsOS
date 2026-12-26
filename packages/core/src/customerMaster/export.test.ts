import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  customerExportCell, customerExportCsv, customerExportFilename, customerExportFirstBatch, customerExportFitsExcel, customerExportNextBatch, customerExportProof, customerExportPhone, customerExportSheet, customerExportXlsx,
  customerVcard, customerWhatsappCsv, DEFAULT_CUSTOMER_EXPORT_SETTINGS, type CustomerMasterExportColumn, type CustomerExportRow,
} from "./export";
import { customerSearchLine, type CustomerSearchWhyLine } from "./search";

const columns: CustomerMasterExportColumn[] = [
  { key: "name", label: "Name", data_type: "text" },
  { key: "phone", label: "Phone", data_type: "text" },
  { key: "data_problems", label: "Data problems", data_type: "list" },
  { key: "do_not_call", label: "Do not call", data_type: "boolean" },
  { key: "last_attempt_at", label: "Last interaction", data_type: "datetime" },
];
const rows: CustomerExportRow[] = [
  { n: 1, client_code: "MKC-100001", name: "Priya, Shah", phones: ["919820012345", "447700900123"],
    values: { name: "Priya, Shah", phone: "919820012345", data_problems: ["employee"], do_not_call: false, last_attempt_at: "2026-11-30T09:15:00+00:00" } },
  { n: 2, client_code: "MKC-100002", name: "=Rakesh", phones: [], values: { name: "=Rakesh", phone: null } },
];

describe("customer export", () => {
  it("writes numbers in each style", () => {
    expect(customerExportPhone("919820012345", "plus")).toBe("+91 98200 12345");
    expect(customerExportPhone("919820012345", "digits")).toBe("919820012345");
    expect(customerExportPhone("919820012345", "local")).toBe("9820012345");
    expect(customerExportPhone("447700900123", "local")).toBe("447700900123");
    expect(customerExportPhone("447700900123", "plus")).toBe("+447700900123");
    expect(customerExportPhone("not a number", "plus")).toBe("not a number");
  });

  it("makes cells readable", () => {
    expect(customerExportCell(columns[2]!, ["employee", "wrong_number"], "plus")).toBe("Staff (in Users); Wrong number (wrong person)");
    expect(customerExportCell(columns[3]!, true, "plus")).toBe("Yes");
    expect(customerExportCell(columns[4]!, "2026-11-30T09:15:00+00:00", "plus")).toBe("2026-11-30 14:45");
    expect(customerExportCell({ key: "other_phones", label: "Other numbers", data_type: "list" }, ["919820012345"], "local")).toBe("9820012345");
  });

  it("puts name and phone first and the Client ID last, one row per client", () => {
    const sheet = customerExportSheet(columns, rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS);
    expect(sheet.header).toEqual(["Name", "Phone", "Data problems", "Do not call", "Last interaction", "Client ID"]);
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[0]).toEqual(["Priya, Shah", "+91 98200 12345", "Staff (in Users)", "No", "2026-11-30 14:45", "MKC-100001"]);
  });

  it("has name and phone whatever was chosen, in any order", () => {
    const other = customerExportSheet([{ key: "client_code", label: "Customer code", data_type: "text" }, columns[3]!, columns[1]!], [{ ...rows[0]!, values: { do_not_call: true } }], DEFAULT_CUSTOMER_EXPORT_SETTINGS);
    expect(other.header).toEqual(["Name", "Phone", "Do not call", "Client ID"]);
    expect(other.rows[0]).toEqual(["Priya, Shah", "+91 98200 12345", "Yes", "MKC-100001"]);
  });

  it("gives every number its own row when asked", () => {
    const sheet = customerExportSheet([columns[0]!], rows, { ...DEFAULT_CUSTOMER_EXPORT_SETTINGS, everyNumber: true, phoneStyle: "digits" });
    expect(sheet.header).toEqual(["Name", "Phone", "Client ID"]);
    expect(sheet.rows.map((row) => row[1])).toEqual(["919820012345", "447700900123", ""]);
  });

  it("writes where the search was found, the same words as on screen, and never an empty cell", () => {
    const line = (extra: object) => ({ scope: "current", field: "City", value: "AHILYANAGAR", marks: [], how: "another_name", of: "Ahmednagar", strength: "other_name", source: null, at: null, ...extra }) as unknown as CustomerSearchWhyLine;
    const proofOf = (extra: object) => customerExportProof({ level: "confirmed", lines: [line(extra)] });
    expect(proofOf({ source: "Walk-in form", at: "2026-11-30T09:15:00Z" })).toEqual(["Another name", "City", "AHILYANAGAR · another name of Ahmednagar", "Walk-in form, 30 Nov 2026"]);
    expect(customerSearchLine(line({}))).toBe(`${proofOf({})[1]}: ${proofOf({})[2]}`);
    for (const cells of [proofOf({}), proofOf({ value: null, how: "refreshing", field: "Sheet row" }), proofOf({ value: null, how: "written" }), customerExportProof(undefined)]) expect(cells.every((cell) => cell.trim() !== "")).toBe(true);
    const sheet = customerExportSheet([columns[3]!], rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS, { "MKC-100001": { level: "confirmed", lines: [line({})] } });
    expect(sheet.header).toEqual(["Name", "Phone", "Do not call", "Match", "Found in", "What is written", "Source", "Client ID"]);
    expect(sheet.rows.every((row) => row.slice(3).every((cell) => cell !== ""))).toBe(true);
  });

  it("starts small with proof, grows while answers are quick and shrinks before the limit", () => {
    expect([customerExportFirstBatch(133, true), customerExportFirstBatch(133, false), customerExportFirstBatch(10, false)]).toEqual([100, 1000, 2000]);
    expect(customerExportNextBatch(100, 700, 500)).toBe(200);
    expect(customerExportNextBatch(400, 700, 500)).toBe(500);
    expect(customerExportNextBatch(200, 2500, 500)).toBe(200);
    expect(customerExportNextBatch(200, 5000, 500)).toBe(100);
  });

  it("knows what Excel can hold", () => {
    expect(customerExportFitsExcel(128_000, 14)).toBe(true);
    expect(customerExportFitsExcel(18_000, 133)).toBe(true);
    expect(customerExportFitsExcel(128_000, 133)).toBe(false);
  });

  it("holds every field of a full catalogue, in Excel and CSV", async () => {
    for (const count of [49, 50, 51, 100, 133]) {
      const many: CustomerMasterExportColumn[] = Array.from({ length: count }, (_, index) => ({ key: `f${index}`, label: `Field ${index}`, data_type: "text" }));
      const sheet = customerExportSheet(many, [{ ...rows[0]!, values: Object.fromEntries(many.map((column, index) => [column.key, `v${index}`])) }], DEFAULT_CUSTOMER_EXPORT_SETTINGS);
      expect(sheet.header).toHaveLength(count + 3);
      expect(customerExportCsv(sheet).split("\r\n")[1]!.split(",")).toHaveLength(count + 4); // the name has a comma of its own
      const book = XLSX.read(await customerExportXlsx(sheet, [["Clients", "1"]]), { type: "array" });
      const cells = XLSX.utils.sheet_to_json<string[]>(book.Sheets.Customers!, { header: 1 });
      expect(cells[0]).toHaveLength(count + 3);
      expect([cells[0]![0], cells[0]![1], cells[1]!.at(-1)]).toEqual(["Name", "Phone", "MKC-100001"]);
    }
  });

  it("writes CSV that keeps numbers and blocks formulas", () => {
    const csv = customerExportCsv(customerExportSheet(columns, rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS));
    expect(csv.startsWith("﻿Name,Phone,Data problems")).toBe(true);
    expect(csv).toContain('"Priya, Shah",+91 98200 12345,');
    expect(csv).toContain("'=Rakesh");
  });

  it("writes a WhatsApp list of numbers with country code", () => {
    expect(customerWhatsappCsv(rows, { everyNumber: false }).split("\r\n").slice(0, 3)).toEqual([
      "﻿Name,Phone,Country code,Number,Customer code",
      '"Priya, Shah",+919820012345,91,9820012345,MKC-100001',
      "",
    ]);
    expect(customerWhatsappCsv(rows, { everyNumber: true })).toContain("+447700900123,,447700900123,MKC-100001");
  });

  it("writes phone contacts", () => {
    const card = customerVcard(rows, { everyNumber: true });
    expect(card).toContain("FN:Priya\\, Shah");
    expect(card).toContain("TEL;TYPE=CELL,PREF:+919820012345");
    expect(card).toContain("TEL;TYPE=CELL:+447700900123");
    expect(card.match(/BEGIN:VCARD/g)).toHaveLength(1);
  });

  it("writes an Excel workbook with the customers and what was exported", async () => {
    const buffer = await customerExportXlsx(customerExportSheet(columns, rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS), [["Customers", "2"]]);
    const book = XLSX.read(buffer, { type: "array" });
    expect(book.SheetNames).toEqual(["Customers", "About this export"]);
    const sheet = XLSX.utils.sheet_to_json<string[]>(book.Sheets.Customers!, { header: 1 });
    expect(sheet[1]?.[1]).toBe("+91 98200 12345");
    expect(sheet[2]?.[0]).toBe("=Rakesh");
    expect(book.Sheets.Customers!.A3?.f).toBeUndefined();
  });

  it("names the file", () => {
    expect(customerExportFilename("Mumbai Gold customers!", "whatsapp", new Date("2026-12-01T10:00:00Z"))).toBe("mumbai-gold-customers-2026-12-01.csv");
    expect(customerExportFilename("Clients 26 Dec 2026", "xlsx", new Date("2026-12-26T10:00:00Z"))).toBe("clients-2026-12-26.xlsx");
    expect(customerExportFilename("", "vcard", new Date("2026-12-01T10:00:00Z"))).toBe("customers-2026-12-01.vcf");
  });
});
