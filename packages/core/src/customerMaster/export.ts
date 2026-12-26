/**
 * Exporting the customer master (migration 0480). The server decides who is in
 * an export and sends the chosen columns in batches; this file turns those rows
 * into the file the person asked for. Nothing here reads the database.
 */
import { csvCell, istDateTime } from "../reports/csv";
import { CUSTOMER_DATA_PROBLEM_LABELS, type CustomerDataProblem } from "./list";
import { CUSTOMER_SEARCH_STRENGTH_LABELS, customerSearchField, customerSearchNote, type CustomerSearchProof, type CustomerSearchWhy } from "./search";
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

export const CUSTOMER_EXPORT_MAX_CUSTOMERS = 200_000;
/**
 * The most cells an Excel file may have. Measured with SheetJS on 2026-12-26: 2.2 million cells took 15 s and 0.7 GB,
 * 2.7 million 16 s, and 5.4 million ran out of memory. A CSV of any allowed size takes under a second.
 */
export const CUSTOMER_EXPORT_XLSX_MAX_CELLS = 2_500_000;

/** Whether an Excel file of this size can be made; the columns are the chosen ones (name, phone and Client ID are added). */
export function customerExportFitsExcel(customers: number, chosenColumns: number): boolean {
  return customers * (chosenColumns + 3) <= CUSTOMER_EXPORT_XLSX_MAX_CELLS;
}

/** The most rows read per call to customer_export_rows: fewer when each one carries many columns, or its proof. */
export function customerExportBatch(columns: number, proof: boolean): number {
  return proof ? 500 : columns > 60 ? 1000 : 2000;
}

/**
 * How many rows to ask for first. The database stops a call at 8 seconds, and on live data a proof can take over 10 ms
 * a client while the search index is being refreshed (2026-12-26: batches of 500 timed out), so these start small.
 */
export function customerExportFirstBatch(columns: number, proof: boolean): number {
  return proof ? 100 : customerExportBatch(columns, proof);
}

/** The next batch after one that took `ms`: larger while the answers are quick, smaller well before the limit. */
export function customerExportNextBatch(size: number, ms: number, most: number): number {
  if (ms < 1500) return Math.min(most, size * 2);
  return ms > 4000 ? Math.max(25, Math.floor(size / 2)) : size;
}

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

/** The last column of every Excel and CSV file: the code that finds the client again. */
export const CUSTOMER_EXPORT_ID_LABEL = "Client ID";
/** "Where it was found" (migration 0646): the columns a data search adds to a file. */
export const CUSTOMER_EXPORT_PROOF_LABELS = ["Match", "Found in", "What is written", "Source"] as const;

/** The proof of one client in words, the same as its line on screen. Never empty: a client that changed since says so. */
export function customerExportProof(proof: CustomerSearchProof | undefined): string[] {
  const line = proof?.lines[0];
  if (!line) return ["No longer matches", "Changed since the search", "Changed since the search", "Client record"];
  const from = [line.source?.trim() || null, line.at ? new Date(line.at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : null].filter(Boolean).join(", ");
  return [
    CUSTOMER_SEARCH_STRENGTH_LABELS[line.strength ?? proof?.strength ?? "possible"], customerSearchField(line),
    [line.value?.trim() || null, customerSearchNote(line)].filter(Boolean).join(" · ") || customerSearchField(line), from || "Client record",
  ];
}

/**
 * The table for Excel and CSV: Name, Phone, the chosen columns, where the search was found (when asked), then the
 * Client ID. Name and phone are there whatever was chosen. With "every number" each number gets its own row.
 */
export function customerExportSheet(columns: readonly CustomerMasterExportColumn[], rows: readonly CustomerExportRow[], settings: CustomerExportSettings, proof?: CustomerSearchWhy | null): CustomerExportSheet {
  const chosen = columns.filter((column) => column.key !== "client_code" && column.key !== "name" && column.key !== "phone");
  const header = ["Name", "Phone", ...chosen.map((column) => column.label), ...(proof ? CUSTOMER_EXPORT_PROOF_LABELS : []), CUSTOMER_EXPORT_ID_LABEL];
  const out: string[][] = [];
  for (const row of rows) {
    const main = typeof row.values.phone === "string" && row.values.phone ? row.values.phone : row.phones[0] ?? "";
    const rest = [...chosen.map((column) => customerExportCell(column, row.values[column.key], settings.phoneStyle)), ...(proof ? customerExportProof(proof[row.client_code]) : []), row.client_code];
    for (const number of settings.everyNumber && row.phones.length ? row.phones : [main]) out.push([row.name ?? "", customerExportPhone(number, settings.phoneStyle), ...rest]);
  }
  return { header, rows: out };
}

/** CSV cell: numbers made only of digits, spaces and a leading + are written as they are, so upload tools read them. */
function exportCsvCell(value: string): string {
  return /^\+?[0-9][0-9 ]{5,19}$/.test(value) ? value : csvCell(value);
}

/** Rows as CSV text; a long file is made of many of these, so it never has to be one string. */
export function customerExportCsvLines(rows: readonly (readonly string[])[]): string {
  return rows.length ? `${rows.map((row) => row.map(exportCsvCell).join(",")).join("\r\n")}\r\n` : "";
}

/** CSV text with a byte-order mark, so Excel opens Indian names correctly. */
export function customerExportCsv(sheet: CustomerExportSheet): string {
  return `\uFEFF${customerExportCsvLines([sheet.header, ...sheet.rows])}`;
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
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/-\d{1,2}-[a-z]{3,4}-\d{4}$/, "").slice(0, 60) || "customers";
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  return `${slug}-${day}.${CUSTOMER_EXPORT_FILE_LABELS[fileType].extension}`;
}
