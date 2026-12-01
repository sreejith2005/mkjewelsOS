import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  customerExportCell, customerExportCsv, customerExportFilename, customerExportPhone, customerExportSheet, customerExportXlsx,
  customerVcard, customerWhatsappCsv, DEFAULT_CUSTOMER_EXPORT_SETTINGS, type CustomerMasterExportColumn, type CustomerExportRow,
} from "./export";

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
    expect(customerExportCell(columns[2]!, ["employee", "wrong_number"], "plus")).toBe("Employee of MK Jewels; Wrong number (wrong person)");
    expect(customerExportCell(columns[3]!, true, "plus")).toBe("Yes");
    expect(customerExportCell(columns[4]!, "2026-11-30T09:15:00+00:00", "plus")).toBe("2026-11-30 14:45");
    expect(customerExportCell({ key: "other_phones", label: "Other numbers", data_type: "list" }, ["919820012345"], "local")).toBe("9820012345");
  });

  it("puts the customer code first and one row per customer", () => {
    const sheet = customerExportSheet(columns, rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS);
    expect(sheet.header).toEqual(["Customer code", "Name", "Phone", "Data problems", "Do not call", "Last interaction"]);
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[0]).toEqual(["MKC-100001", "Priya, Shah", "+91 98200 12345", "Employee of MK Jewels", "No", "2026-11-30 14:45"]);
  });

  it("gives every number its own row when asked, adding a Phone column if needed", () => {
    const sheet = customerExportSheet([columns[0]!], rows, { ...DEFAULT_CUSTOMER_EXPORT_SETTINGS, everyNumber: true, phoneStyle: "digits" });
    expect(sheet.header).toEqual(["Customer code", "Phone", "Name"]);
    expect(sheet.rows.map((row) => row[1])).toEqual(["919820012345", "447700900123", ""]);
  });

  it("writes CSV that keeps numbers and blocks formulas", () => {
    const csv = customerExportCsv(customerExportSheet(columns, rows, DEFAULT_CUSTOMER_EXPORT_SETTINGS));
    expect(csv.startsWith("﻿Customer code,Name,Phone")).toBe(true);
    expect(csv).toContain('MKC-100001,"Priya, Shah",+91 98200 12345,');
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
    expect(sheet[1]?.[2]).toBe("+91 98200 12345");
    expect(sheet[2]?.[1]).toBe("=Rakesh");
    expect(book.Sheets.Customers!.B3?.f).toBeUndefined();
  });

  it("names the file", () => {
    expect(customerExportFilename("Mumbai Gold customers!", "whatsapp", new Date("2026-12-01T10:00:00Z"))).toBe("mumbai-gold-customers-2026-12-01.csv");
    expect(customerExportFilename("", "vcard", new Date("2026-12-01T10:00:00Z"))).toBe("customers-2026-12-01.vcf");
  });
});
