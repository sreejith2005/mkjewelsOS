/**
 * Exporting the customer master (migration 0480). The server decides who is in
 * an export and sends the chosen columns in batches; this file turns those rows
 * into the file the person asked for. Nothing here reads the database.
 */
import { csvCell, istDateTime } from "../reports/csv";
import { CUSTOMER_DATA_PROBLEM_LABELS, type CustomerDataProblem } from "./list";
import type { CustomerFieldType } from "./table";

/** Excel, plain CSV, a WhatsApp broadcast list, or contacts for a phone. */
export const CUSTOMER_EXPORT_FILE_TYPES = ["xlsx", "csv", "whatsapp", "vcard"] as const;
export type CustomerExportFileType = (typeof CUSTOMER_EXPORT_FILE_TYPES)[number];
export const CUSTOMER_EXPORT_FILE_LABELS: Record<CustomerExportFileType, { label: string; hint: string; extension: string }> = {
  xlsx: { label: "Excel", hint: "A spreadsheet with the columns you choose.", extension: "xlsx" },
  csv: { label: "CSV", hint: "Plain text that any program opens.", extension: "csv" },
  whatsapp: { label: "WhatsApp list", hint: "Name and number with country code, ready to upload for a broadcast.", extension: "csv" },
  vcard: { label: "Phone contacts", hint: "A contacts file (.vcf) to save the numbers on a phone.", extension: "vcf" },
};

/** "+91 98200 12345", "919820012345" or "9820012345" (Indian numbers without 91; others keep it). */
export const CUSTOMER_EXPORT_PHONE_STYLES = ["plus", "digits", "local"] as const;
export type CustomerExportPhoneStyle = (typeof CUSTOMER_EXPORT_PHONE_STYLES)[number];
export const CUSTOMER_EXPORT_PHONE_LABELS: Record<CustomerExportPhoneStyle, string> = {
  plus: "+91 98200 12345",
  digits: "919820012345",
  local: "9820012345 (10 digits for Indian numbers)",
};

/** Who is in the file: what the table matches, or only the ticked rows. */
export type CustomerExportScope = "matching" | "ticked";
/** A one-off file, or a calling / broadcast list that is remembered (who was on it). */
export type CustomerExportPurpose = "file" | "list";

export type CustomerExportSettings = Readonly<{
  fileType: CustomerExportFileType;
  phoneStyle: CustomerExportPhoneStyle;
  /** One row per number, so every number of a customer is in the file. */
  everyNumber: boolean;
  skipDoNotCall: boolean;
  onlyWithPhone: boolean;
  purpose: CustomerExportPurpose;
}>;

export const DEFAULT_CUSTOMER_EXPORT_SETTINGS: CustomerExportSettings = {
  fileType: "xlsx", phoneStyle: "plus", everyNumber: false, skipDoNotCall: true, onlyWithPhone: false, purpose: "file",
};

/** The server allows 250 columns in a file (the table shows up to 60). */
export const CUSTOMER_EXPORT_MAX_COLUMNS = 250;
export const CUSTOMER_EXPORT_MAX_CUSTOMERS = 200_000;
/** Rows read per call to customer_export_rows. */
export const CUSTOMER_EXPORT_BATCH = 2000;

export type CustomerMasterExportColumn = Readonly<{ key: string; label: string; data_type: CustomerFieldType }>;
export type CustomerExportRow = Readonly<{
  n: number;
  client_code: string;
  name: string | null;
  /** Every valid number, the main one first, as stored ("919820012345"). */
  phones: readonly string[];
  values: Readonly<Record<string, unknown>>;
}>;

/** WhatsApp lists and phone contacts need a number; Excel and CSV do not. */
export function customerExportNeedsPhone(fileType: CustomerExportFileType): boolean {
  return fileType === "whatsapp" || fileType === "vcard";
}

const INDIA = "91";

/** A stored number ("919820012345") in the chosen style. Anything that is not digits is returned as it is. */
export function customerExportPhone(stored: string | null | undefined, style: CustomerExportPhoneStyle): string {
  const value = (stored ?? "").trim();
  if (!/^\d{8,15}$/.test(value)) return value;
  const indian = value.startsWith(INDIA) && value.length === 12;
  if (style === "digits") return value;
  if (style === "local") return indian ? value.slice(2) : value;
  if (indian) return `+91 ${value.slice(2, 7)} ${value.slice(7)}`;
  return `+${value}`;
}

/** Country code and the number without it, for upload tools that want them apart. */
export function customerExportPhoneParts(stored: string): { countryCode: string; number: string } {
  if (stored.startsWith(INDIA) && stored.length === 12) return { countryCode: INDIA, number: stored.slice(2) };
  // Other countries: the common one- to three-digit codes are not told apart here, so the whole number stays together.
  return { countryCode: "", number: stored };
}

const PHONE_KEYS = new Set(["phone", "other_phones"]);
const isPhoneKey = (key: string) => PHONE_KEYS.has(key) || /(^|_)(phone|mobile|whatsapp)(_|$)/.test(key);

/** One cell as text: labels for data problems, Yes / No, dates in India time, lists joined by "; ". */
export function customerExportCell(column: CustomerMasterExportColumn, value: unknown, style: CustomerExportPhoneStyle): string {
  if (value === null || value === undefined || value === "") return "";
  if (column.key === "data_problems" && Array.isArray(value)) {
    return value.map((item) => CUSTOMER_DATA_PROBLEM_LABELS[String(item) as CustomerDataProblem] ?? String(item)).join("; ");
  }
  if (Array.isArray(value)) {
    return value.map((item) => (isPhoneKey(column.key) ? customerExportPhone(String(item), style) : typeof item === "object" ? JSON.stringify(item) : String(item))).join("; ");
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (column.data_type === "datetime" && typeof value === "string") return istDateTime(value) ?? value;
  if (column.data_type === "date" && typeof value === "string") return value.slice(0, 10);
  if (typeof value === "object") return JSON.stringify(value);
  const text = String(value);
  return isPhoneKey(column.key) ? customerExportPhone(text, style) : text;
}

export type CustomerExportSheet = Readonly<{ header: readonly string[]; rows: readonly (readonly string[])[] }>;

/**
 * The table for Excel and CSV: Customer code first, then the chosen columns.
 * With "every number" each number gets its own row, in a Phone column (added
 * after the code when it was not chosen).
 */
export function customerExportSheet(columns: readonly CustomerMasterExportColumn[], rows: readonly CustomerExportRow[], settings: CustomerExportSettings): CustomerExportSheet {
  const shown = columns.filter((column) => column.key !== "client_code");
  const phoneAt = shown.findIndex((column) => column.key === "phone");
  const withPhone = settings.everyNumber && phoneAt < 0
    ? [{ key: "phone", label: "Phone", data_type: "text" as const }, ...shown]
    : shown;
  const header = ["Customer code", ...withPhone.map((column) => column.label)];
  const out: string[][] = [];
  for (const row of rows) {
    const numbers = settings.everyNumber && row.phones.length ? row.phones : [null];
    for (const number of numbers) {
      out.push([row.client_code, ...withPhone.map((column) => {
        if (column.key === "phone" && number !== null) return customerExportPhone(number, settings.phoneStyle);
        return customerExportCell(column, row.values[column.key], settings.phoneStyle);
      })]);
    }
  }
  return { header, rows: out };
}

/** CSV cell: numbers made only of digits, spaces and a leading + are written as they are, so upload tools read them. */
function exportCsvCell(value: string): string {
  return /^\+?[0-9][0-9 ]{5,19}$/.test(value) ? value : csvCell(value);
}

/** CSV text with a byte-order mark, so Excel opens Indian names correctly. */
export function customerExportCsv(sheet: CustomerExportSheet): string {
  const lines = [sheet.header.map(exportCsvCell).join(","), ...sheet.rows.map((row) => row.map(exportCsvCell).join(","))];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * A WhatsApp broadcast list: Name, Phone (+ and country code, no spaces, the form
 * most upload tools ask for), Country code and Number apart for tools that want
 * them separately, and the customer code. One row per number when asked,
 * otherwise the main number; customers without a number are left out.
 */
export function customerWhatsappCsv(rows: readonly CustomerExportRow[], settings: Pick<CustomerExportSettings, "everyNumber">): string {
  const lines = ["Name,Phone,Country code,Number,Customer code"];
  for (const row of rows) {
    const numbers = settings.everyNumber ? row.phones : row.phones.slice(0, 1);
    for (const number of numbers) {
      if (!/^\d{8,15}$/.test(number)) continue;
      const parts = customerExportPhoneParts(number);
      lines.push([csvCell(row.name ?? ""), `+${number}`, parts.countryCode, parts.number, csvCell(row.client_code)].join(","));
    }
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

const vcardText = (value: string) => value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Phone contacts (vCard 3.0): one card per customer with every number, the customer code in the note. */
export function customerVcard(rows: readonly CustomerExportRow[], settings: Pick<CustomerExportSettings, "everyNumber">): string {
  const cards: string[] = [];
  for (const row of rows) {
    const numbers = (settings.everyNumber ? row.phones : row.phones.slice(0, 1)).filter((number) => /^\d{8,15}$/.test(number));
    if (!numbers.length) continue;
    const name = vcardText((row.name ?? "").trim() || row.client_code);
    cards.push(["BEGIN:VCARD", "VERSION:3.0", `FN:${name}`, `N:${name};;;;`,
      ...numbers.map((number, index) => `TEL;TYPE=${index === 0 ? "CELL,PREF" : "CELL"}:+${number}`),
      `NOTE:${vcardText(row.client_code)}`, "END:VCARD"].join("\r\n"));
  }
  return cards.length ? `${cards.join("\r\n")}\r\n` : "";
}

// SheetJS is large, so it loads only when someone exports to Excel.
const loadXlsx = () => import("xlsx");

/** An Excel workbook: one sheet of customers (every cell text, so numbers keep their form) and a sheet saying what was exported. */
export async function customerExportXlsx(sheet: CustomerExportSheet, about: readonly (readonly [string, string])[]): Promise<ArrayBuffer> {
  const XLSX = await loadXlsx();
  const book = XLSX.utils.book_new();
  const data = XLSX.utils.aoa_to_sheet([sheet.header as string[], ...(sheet.rows as string[][])]);
  data["!cols"] = sheet.header.map((label, index) => ({
    wch: Math.min(40, Math.max(label.length, ...sheet.rows.slice(0, 200).map((row) => (row[index] ?? "").length)) + 2),
  }));
  XLSX.utils.book_append_sheet(book, data, "Customers");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(about.map(([label, value]) => [label, value])), "About this export");
  return XLSX.write(book, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

/** "mumbai-gold-customers-2026-12-01.xlsx" */
export function customerExportFilename(name: string, fileType: CustomerExportFileType, date: Date = new Date()): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "customers";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  return `${slug}-${day}.${CUSTOMER_EXPORT_FILE_LABELS[fileType].extension}`;
}
