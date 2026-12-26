import { type FmsUploadSchema, matchFmsUploadHeaders } from "@jewelos/core";

const MAX_FILE = 20 * 1024 * 1024;
const MAX_EXPANDED = 96 * 1024 * 1024;
const MAX_ROWS = 50_000;
const MAX_COLUMNS = 100;
export type UploadCell = string | Date | null | { readonly invalid: true };
export type UploadSheet = Readonly<{ name: string; rows: readonly (readonly UploadCell[])[] }>;

function verifyDimensions(columns: number, count: number, most = MAX_COLUMNS) {
  if (columns > most || count > MAX_ROWS + 100) throw new Error(`Use up to 50,000 data rows and ${most} columns.`);
}

export function parseFmsUploadCsv(text: string, most = MAX_COLUMNS): UploadCell[][] {
  const rows: UploadCell[][] = [];
  let row: UploadCell[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  const addCell = () => { row.push(cell); cell = ""; closed = false; };
  const addRow = () => { addCell(); verifyDimensions(row.length, rows.length + 1, most); rows.push(row); row = []; };
  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[index + 1] === '"') { cell += '"'; index++; }
      else { quoted = false; closed = true; }
    } else if (char === ",") addCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index++;
      addRow();
    } else if (closed || (char === '"' && cell.length)) {
      throw new Error("CSV contains an invalid quoted field.");
    } else if (char === '"') quoted = true;
    else cell += char;
    if (row.length >= most || cell.length > 32768) throw new Error("A spreadsheet row or cell exceeds the upload limit.");
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field.");
  if (cell.length || row.length || closed) addRow();
  if (rows.length === 0) throw new Error("The spreadsheet is empty.");
  return rows;
}

/** Verify actual inflated sizes before giving the archive to ExcelJS. */
async function inspectXlsxArchive(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const bad = () => new Error("Invalid, encrypted, macro-enabled or oversized Excel workbook.");
  let footer = bytes.length - 22;
  while (footer >= Math.max(0, bytes.length - 65557) && (view.getUint32(footer, true) !== 0x06054b50 ||
    footer + 22 + view.getUint16(footer + 20, true) !== bytes.length)) footer--;
  if (footer < Math.max(0, bytes.length - 65557)) throw bad();
  const count = view.getUint16(footer + 10, true);
  const central = view.getUint32(footer + 16, true);
  if (view.getUint32(footer + 4, true) || count !== view.getUint16(footer + 8, true) ||
    count < 1 || count > 1000 || central + view.getUint32(footer + 12, true) !== footer) throw bad();
  let cursor = central;
  let expanded = 0;
  const entries = new Set<string>();
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > footer || view.getUint32(cursor, true) !== 0x02014b50) throw bad();
    const flags = view.getUint16(cursor + 8, true);
    const method = view.getUint16(cursor + 10, true);
    const compressed = view.getUint32(cursor + 20, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const local = view.getUint32(cursor + 42, true);
    const next = cursor + 46 + nameLength + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
    if (next > footer || (flags & 1) !== 0 || (method !== 0 && method !== 8) || size + expanded > MAX_EXPANDED ||
      local + 30 > central || view.getUint32(local, true) !== 0x04034b50 || view.getUint16(local + 8, true) !== method) throw bad();
    const name = new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    const nameEnd = local + 30 + view.getUint16(local + 26, true);
    const localName = new TextDecoder().decode(bytes.subarray(local + 30, nameEnd));
    const offset = nameEnd + view.getUint16(local + 28, true);
    if (!name || name !== localName || entries.has(name) || /vbaProject|externalLinks|activeX|embeddings|(^|\/)\.\.(\/|$)/i.test(name) ||
      offset + compressed > central) throw bad();
    entries.add(name);
    if (method === 0 && compressed !== size) throw bad();
    if (method === 8) {
      const stream = new Blob([bytes.subarray(offset, offset + compressed)]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      const reader = stream.getReader();
      let verified = 0;
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          verified += chunk.value.byteLength;
          if (verified > size) throw bad();
        }
      } finally {
        await reader.cancel();
      }
      if (verified !== size) throw bad();
    }
    expanded += size;
    cursor = next;
  }
  if (cursor !== footer || !entries.has("xl/workbook.xml")) throw bad();
}

/** An FMS sheet: many more columns than an upload, and mostly formulas, whose last results are read. */
export const readFmsSheetFile = (file: File) => readFmsUploadFile(file, { columns: 500, formulas: true });

export async function readFmsUploadFile(file: File, { columns = MAX_COLUMNS, formulas = false }: Readonly<{ columns?: number; formulas?: boolean }> = {}): Promise<UploadSheet[]> {
  if (!file.size || file.size > MAX_FILE) throw new Error("Choose an Excel or CSV file of up to 20 MB.");
  const extension = file.name.toLowerCase().split(".").at(-1);
  const buffer = await file.arrayBuffer();
  if (extension === "csv") return [{ name: "CSV", rows: parseFmsUploadCsv(new TextDecoder("utf-8", { fatal: true }).decode(buffer), columns) }];
  if (extension !== "xlsx") throw new Error("Choose a .xlsx or .csv file.");
  await inspectXlsxArchive(buffer);
  const excel = await import("exceljs");
  const workbook = new excel.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook.worksheets.map(sheet => {
    verifyDimensions(sheet.columnCount, sheet.rowCount, columns);
    const rows = Array.from({ length: sheet.rowCount }, (_, rowIndex) => {
      const row = sheet.getRow(rowIndex + 1);
      return Array.from({ length: row.cellCount }, (_, index): UploadCell => {
        const cell = row.getCell(index + 1);
        const raw = cell.value;
        const value = formulas && raw !== null && typeof raw === "object" && !(raw instanceof Date) && !("richText" in raw)
          ? "result" in raw ? raw.result : "text" in raw && typeof raw.text === "string" ? raw.text : null : raw;
        if (value == null) return null;
        if (value instanceof Date) return value;
        if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && /^0{2,30}$/.test(cell.numFmt ?? "")) {
          return String(value).padStart(cell.numFmt.length, "0");
        }
        if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
        if ("richText" in value) return value.richText.map(part => part.text).join("");
        return { invalid: true };
      });
    });
    return { name: sheet.name, rows };
  });
}

export function uploadHeaders(sheet: UploadSheet, header: number): string[] {
  return (sheet.rows[header] ?? []).map(value => typeof value === "string" ? value : "");
}

export function detectUploadHeader(sheet: UploadSheet, schema?: FmsUploadSchema): number {
  const first = Math.max(0, sheet.rows.findIndex(row => row.some(value => typeof value === "string" && value.trim())));
  let best = first;
  let bestScore = 0;
  for (let index = first; index < Math.min(first + 30, sheet.rows.length); index++) {
    const headers = uploadHeaders(sheet,index);
    const score = schema ? Object.keys(matchFmsUploadHeaders(schema,headers).columns).length : headers.filter(header => header.trim()).length;
    if (score > bestScore) { best = index; bestScore = score; }
    if (schema && bestScore === schema.fields.length) break;
    if (!schema && bestScore > 1) break;
  }
  return best;
}

export function uploadRows(sheet: UploadSheet, header: number, schema: FmsUploadSchema, overrides: Readonly<Record<string, number>>) {
  const headers = uploadHeaders(sheet, header);
  const matching = matchFmsUploadHeaders(schema, headers, overrides);
  const rows = sheet.rows.slice(header + 1);
  if (!rows.length || !headers.some(value => value.trim())) throw new Error("Select a header row with data below it.");
  if (rows.length > MAX_ROWS) throw new Error("Use up to 50,000 data rows.");
  return {
    ...matching,
    count: rows.length,
    *chunks() {
      let first = 1;
      let chunk: Record<string, string | { readonly invalid: true }>[] = [];
      let size = 0;
      for (const row of rows) {
        const values = schema.fields.flatMap(field => {
          const column = matching.columns[field.id];
          const cell = column === undefined ? null : row[column];
          if (cell == null || cell === "") return [];
          const value = cell instanceof Date ? (field.type === "date" ? cell.toISOString().slice(0, 10) : cell.toISOString().slice(0, -1)) : cell;
          return [[field.id, value]];
        });
        let mapped = Object.fromEntries(values);
        let encodedSize = new TextEncoder().encode(JSON.stringify(mapped)).length;
        if (encodedSize > 30_000) { mapped = { invalid: { invalid: true } }; encodedSize = 30; }
        if (chunk.length >= 200 || size + encodedSize > 900_000) {
          yield { first, rows: chunk }; first += chunk.length; chunk = []; size = 0;
        }
        chunk.push(mapped); size += encodedSize;
      }
      if (chunk.length) yield { first, rows: chunk };
    },
  };
}
