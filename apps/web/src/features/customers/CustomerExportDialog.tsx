import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "@/components/icons";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { customerDataTermLabel, type CustomerListFilters, type CustomerTableField } from "@jewelos/core";
import { customerColumns, withFixedCustomerColumns } from "@jewelos/core/customerColumns";
import { customerListFiltersFromRequest } from "@jewelos/core/customerRequest";
import { customerSearchOffSummary } from "@jewelos/core/customerSearchPlaces";
import {
  CUSTOMER_EXPORT_FILE_LABELS, CUSTOMER_EXPORT_FILE_TYPES, CUSTOMER_EXPORT_PHONE_LABELS, CUSTOMER_EXPORT_PHONE_STYLES, CUSTOMER_EXPORT_PROOF_LABELS,
  customerExportBatch, customerExportFirstBatch, customerExportNextBatch, customerExportCsvLines, customerExportFilename, customerExportFitsExcel, customerExportNeedsPhone, customerExportSheet, customerExportXlsx,
  customerVcard, customerWhatsappCsv, DEFAULT_CUSTOMER_EXPORT_SETTINGS,
  type CustomerExportFileType, type CustomerExportPhoneStyle, type CustomerExportRow, type CustomerExportSettings,
} from "@jewelos/core/customerExport";
import {
  finishCustomerExport, loadCustomerExportHistory, loadCustomerExportRows, prepareCustomerExport, startCustomerExport,
  type CustomerExportHistoryItem, type CustomerExportPick, type CustomerExportRowsPage,
} from "./api";
import { CustomerColumnPicker, useCustomerFieldCounts } from "./CustomerColumnPicker";

/** Clients ticked in the list: none, some by code, or every match except some. */
export type CustomerTick =
  | Readonly<{ mode: "none" }>
  | Readonly<{ mode: "some"; codes: readonly string[] }>
  | Readonly<{ mode: "all"; except: readonly string[] }>;

const STORAGE_KEY = "jewelos.customerExport.phoneStyle";
/** How numbers were written last time, on this device only (a convenience; never customer data). */
function readPhoneStyle(): CustomerExportPhoneStyle {
  try { return CUSTOMER_EXPORT_PHONE_STYLES.find((style) => style === window.localStorage.getItem(STORAGE_KEY)) ?? DEFAULT_CUSTOMER_EXPORT_SETTINGS.phoneStyle; } catch { return DEFAULT_CUSTOMER_EXPORT_SETTINGS.phoneStyle; }
}
function writePhoneStyle(style: CustomerExportPhoneStyle): void {
  try { window.localStorage.setItem(STORAGE_KEY, style); } catch { /* storage may be unavailable */ }
}

function download(contents: BlobPart[], name: string, type: string): void {
  const url = URL.createObjectURL(new Blob(contents, { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const n = (value: number) => value.toLocaleString("en-IN");
const today = () => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date());
const clients = (value: number) => `${n(value)} ${value === 1 ? "client" : "clients"}`;

/** The database's 8-second stop: its code, its own words, or the words databaseFetch puts in their place. */
function tookTooLong(reason: unknown): boolean {
  return (typeof reason === "object" && reason !== null && "code" in reason && reason.code === "57014") || /took too long|statement timeout|canceling statement|timed? ?out/i.test(errorMessage(reason));
}
/** What went wrong, in words a person can act on. */
export function exportErrorText(reason: unknown): string {
  const text = errorMessage(reason);
  if (tookTooLong(reason)) return "The database took too long to answer. Retry; if it happens again, choose fewer columns or narrow the list.";
  if (/failed to fetch|networkerror|load failed|network request/i.test(text)) return "The connection dropped. Check the internet and retry.";
  if (/cannot pass more than|could not find the function/i.test(text)) return "The database is waiting for an update. Ask the person who runs JewelOS updates to apply it.";
  if (/invalid (string|array) length|out of memory|allocation failed/i.test(text)) return "This computer ran out of memory for the file. Choose CSV, or fewer columns.";
  if (/unknown column/i.test(text)) return "One of the columns no longer exists. Take it out under Columns and retry.";
  return text;
}

/** Rows of an export from one place on; a batch the database finds too heavy is asked for again in smaller ones. */
async function readBatch(id: string, after: number, size: number): Promise<{ page: CustomerExportRowsPage; size: number }> {
  try { return { page: await loadCustomerExportRows(id, after, size), size }; } catch (reason: unknown) {
    if (size <= 10 || !tookTooLong(reason)) throw reason;
    return readBatch(id, after, Math.max(10, Math.floor(size / 4)));
  }
}

type Progress = Readonly<{ step: "start" | "prepare" | "read" | "file"; done: number; total: number }>;
type Part = "who" | "file" | "columns" | "phones" | "use" | "history";

/**
 * Export from the Clients list. It opens ready: who the list shows (or the ticked ones), Excel, and the columns on
 * screen; only the reason is asked for. The server decides who is in the file and records every export (migration 0480).
 */
export function CustomerExportDialog({ filters, columns: onScreen, fields, total, tick, savedNames = [], onClose, onFilters }: {
  filters: CustomerListFilters; columns: readonly string[]; fields: readonly CustomerTableField[]; total: number; tick: CustomerTick; /** The saved filters in use, for "About this export". */ savedNames?: readonly string[]; onClose: () => void;
  /** Show the clients an earlier export asked for, with its search and the places that were off. */
  onFilters?: (filters: CustomerListFilters) => void;
}) {
  const known = new Set(fields.map((field) => field.key));
  const [settings, setSettings] = useState<CustomerExportSettings>(() => ({ ...DEFAULT_CUSTOMER_EXPORT_SETTINGS, phoneStyle: readPhoneStyle() }));
  // The Client ID is the last column of every file, so it is not part of the choice.
  const forFile = (keys: readonly string[]) => customerColumns(keys, known).filter((key) => key !== "client_code");
  const [columns, setColumns] = useState<string[]>(() => forFile(onScreen));
  const [onlyTicked, setOnlyTicked] = useState(tick.mode === "some");
  const dataTerms = filters.dataTerms ?? [];
  const [proof, setProof] = useState(true);
  const [name, setName] = useState(`Clients ${today()}`);
  // Every export says why it is needed (migration 0558); kept on the export and in the security events.
  const [reason, setReason] = useState("");
  const [open, setOpen] = useState<Part | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [history, setHistory] = useState<CustomerExportHistoryItem[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const exporter = useOptionalAuth()?.profile?.employee_name ?? null;
  const stopped = useRef(false);
  useEffect(() => { stopped.current = false; return () => { stopped.current = true; }; }, []);
  const readHistory = () => {
    setHistoryError(null);
    loadCustomerExportHistory(20).then(setHistory).catch((failure: unknown) => setHistoryError(exportErrorText(failure)));
  };
  useEffect(readHistory, []);

  const set = (next: Partial<CustomerExportSettings>) => setSettings((value) => ({ ...value, ...next }));
  const needsPhone = customerExportNeedsPhone(settings.fileType);
  const sheetFile = !needsPhone;
  const withProof = proof && dataTerms.length > 0 && sheetFile;
  const fileColumns = columns.length + 3 + (withProof ? CUSTOMER_EXPORT_PROOF_LABELS.length : 0);
  const some = tick.mode === "some" && onlyTicked;
  const pick: CustomerExportPick = some ? { codes: tick.codes } : tick.mode === "all" ? { exceptCodes: tick.except } : {};
  // Counted ones marked Do not call are taken off, so the number promised is the number in the file (ticks: known once it starts).
  const { counts } = useCustomerFieldCounts(filters);
  const leftOut = settings.skipDoNotCall && !some && tick.mode !== "all" && counts?.total === total ? counts.counts.do_not_call ?? 0 : 0;
  const who = some ? tick.codes.length : tick.mode === "all" ? Math.max(0, total - tick.except.length) : total - leftOut;
  const tooBig = settings.fileType === "xlsx" && !customerExportFitsExcel(who, fileColumns - 3);
  const running = progress !== null;
  const reasonOk = reason.trim().length >= 5;
  const reasons = [...new Set((history ?? []).filter((item) => item.mine && item.reason?.trim()).map((item) => item.reason!.trim()))].slice(0, 4);
  const fileLabel = CUSTOMER_EXPORT_FILE_LABELS[settings.fileType].label;

  const reuse = (item: CustomerExportHistoryItem) => {
    const options = item.options as { phone_style?: CustomerExportPhoneStyle; every_number?: boolean; proof?: boolean };
    set({
      fileType: item.file_type, purpose: item.purpose, everyNumber: options.every_number === true,
      ...(options.phone_style && CUSTOMER_EXPORT_PHONE_STYLES.includes(options.phone_style) ? { phoneStyle: options.phone_style } : {}),
      skipDoNotCall: item.request.skip_do_not_call === true, onlyWithPhone: item.request.only_with_phone === true,
    });
    setColumns(forFile(item.columns));
    if (item.mine && item.reason) setReason(item.reason);
    setOpen(null);
  };

  const run = async () => {
    setError(null); setDone(null); stopped.current = false;
    const effective: CustomerExportSettings = { ...settings, onlyWithPhone: settings.onlyWithPhone || needsPhone };
    writePhoneStyle(settings.phoneStyle);
    try {
      setProgress({ step: "start", done: 0, total: who });
      const started = await startCustomerExport({
        // WhatsApp lists and contacts carry name and numbers only; the name column keeps the request valid.
        filters, pick, columns: needsPhone ? ["name"] : withFixedCustomerColumns(columns), settings: effective, name: name.trim() || `Clients ${today()}`, reason: reason.trim(), proof: withProof,
      });
      let prepared = { prepared: 0, total: started.total, done: started.status !== "preparing" };
      while (!prepared.done) {
        if (stopped.current) return;
        setProgress({ step: "prepare", done: prepared.prepared, total: started.total });
        prepared = await prepareCustomerExport(started.id);
      }
      // Each batch becomes finished cells (or CSV text) at once, so the raw rows never pile up in memory.
      const people: CustomerExportRow[] = []; const cells: (readonly string[])[] = []; const csv: string[] = [];
      let header: readonly string[] = customerExportSheet(started.columns, [], effective, withProof ? {} : null).header;
      if (effective.fileType === "csv") csv.push(`\uFEFF${customerExportCsvLines([header])}`);
      let read = 0; let fileRows = 0; let after: number | null = 0; let size = customerExportFirstBatch(started.columns.length, withProof);
      let most = customerExportBatch(started.columns.length, withProof);
      while (after !== null) {
        if (stopped.current) return;
        setProgress({ step: "read", done: read, total: started.total });
        const asked = performance.now();
        const batch = await readBatch(started.id, after, size);
        // A size that timed out once is not tried again in this export.
        if (batch.size < size) { most = batch.size; size = batch.size; }
        else size = customerExportNextBatch(size, performance.now() - asked, most);
        read += batch.page.rows.length; after = batch.page.next;
        if (needsPhone) { people.push(...batch.page.rows); continue; }
        const sheet = customerExportSheet(started.columns, batch.page.rows, effective, withProof ? batch.page.proof ?? {} : null);
        header = sheet.header; fileRows += sheet.rows.length;
        if (effective.fileType === "csv") csv.push(customerExportCsvLines(sheet.rows)); else for (const row of sheet.rows) cells.push(row);
      }
      if (stopped.current) return;
      setProgress({ step: "file", done: read, total: started.total });
      const filename = customerExportFilename(started.name, effective.fileType);
      if (effective.fileType === "whatsapp") {
        const text = customerWhatsappCsv(people, effective);
        fileRows = Math.max(0, text.split("\r\n").length - 2);
        download([text], filename, "text/csv;charset=utf-8");
      } else if (effective.fileType === "vcard") {
        const text = customerVcard(people, effective);
        fileRows = (text.match(/BEGIN:VCARD/g) ?? []).length;
        download([text], filename, "text/vcard;charset=utf-8");
      } else if (effective.fileType === "csv") {
        download(csv, filename, "text/csv;charset=utf-8");
      } else {
        // Let the "Making the file" line show before the browser is busy with it.
        await new Promise((resolve) => window.setTimeout(resolve, 30));
        const about: [string, string][] = [
          ["Export", started.name], ["Made on", new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })],
          ["Exported by", exporter ?? "—"], ["Reason", reason.trim()],
          ["Clients", n(read)], ["Rows in the file", n(fileRows)],
          ...(savedNames.length ? [["Saved filters", savedNames.join(", ")] as [string, string]] : []),
          ["Search", filters.query.trim() || "None"], ["Search all data", dataTerms.map(customerDataTermLabel).join(", ") || "None"],
          ...(customerSearchOffSummary(dataTerms) ? [["Places switched off", customerSearchOffSummary(dataTerms)!] as [string, string]] : []),
          ["Data problems included", filters.includeDataProblems || filters.dataProblem ? "Yes" : "No"],
          ["Do not call left out", effective.skipDoNotCall ? "Yes" : "No"], ["Only clients with a number", effective.onlyWithPhone ? "Yes" : "No"],
          ["Every number on its own row", effective.everyNumber ? "Yes" : "No"],
        ];
        download([await customerExportXlsx({ header, rows: cells }, about)], filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      }
      await finishCustomerExport(started.id, fileRows);
      setDone(`Downloaded ${filename}: ${clients(read)}, ${n(fileRows)} rows.${effective.purpose === "list" ? " It is kept as a list of who was on it." : ""}`);
      readHistory();
    } catch (failure: unknown) {
      setError(exportErrorText(failure));
    } finally {
      setProgress(null);
    }
  };

  const stepText = !progress ? "" : progress.step === "start" ? "Starting…"
    : progress.step === "prepare" ? `Finding the clients… ${n(Math.min(progress.done, progress.total))} of ${n(progress.total)}`
    : progress.step === "read" ? `Reading… ${n(progress.done)} of ${n(progress.total)}` : "Making the file…";
  const percent = progress?.total ? Math.round(((progress.step === "read" ? progress.done : progress.step === "file" ? progress.total : 0) / progress.total) * 100) : 0;
  const part = (id: Part, title: string, value: string, children: ReactNode) => (
    <Change key={id} onToggle={() => setOpen((now) => now === id ? null : id)} open={open === id} title={title} value={value}>{children}</Change>
  );

  return (
    <Modal onClose={running ? () => { stopped.current = true; } : onClose} title="Export clients" wide mobileFullscreen>
      <div className="grid gap-4 text-sm text-task-text">
        <p className="text-lg font-extrabold tracking-[-0.02em]" data-testid="export-summary">
          {some ? `${n(who)} ticked ${who === 1 ? "client" : "clients"}` : clients(who)}{sheetFile ? ` · ${n(fileColumns)} columns` : ""} · {fileLabel}
        </p>

        <div className="grid gap-2">
          <label className="block">
            <span className="mb-1 block font-semibold">Why is this export needed?</span>
            <input className="field" data-autofocus disabled={running} maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="For example: Diwali calling list for Bandra" value={reason} />
          </label>
          {reasons.length ? (
            <div aria-label="Your last reasons" className="flex flex-wrap gap-2" role="group">
              {reasons.map((item) => (
                <button aria-pressed={reason.trim() === item} className={cn("min-h-10 max-w-full truncate rounded-full border px-3 text-[13px] font-semibold", reason.trim() === item ? "border-gold bg-tint-gold text-tint-gold-ink" : "border-task-border hover:border-gold/60")}
                  disabled={running} key={item} onClick={() => setReason(item)} title={item} type="button">{item}</button>
              ))}
            </div>
          ) : null}
        </div>

        {dataTerms.length > 0 && sheetFile ? (
          <Check checked={proof} disabled={running} hint={CUSTOMER_EXPORT_PROOF_LABELS.join(", ")} label="Add where it was found" onChange={setProof} />
        ) : null}

        {tooBig ? (
          <Notice tone="task">
            <span className="block">Excel cannot hold {clients(who)} with {n(fileColumns)} columns. CSV can, and Excel opens it.</span>
            <Button className="mt-2" onClick={() => set({ fileType: "csv" })} variant="secondary">Use CSV</Button>
          </Notice>
        ) : null}

        <fieldset className="grid divide-y divide-task-border border-y border-task-border" disabled={running}>
          {part("columns", "Columns", sheetFile ? `Name, Phone, ${columns.length ? `${n(columns.length)} chosen, ` : ""}Client ID` : "Name and numbers", sheetFile
            ? <CustomerColumnPicker columns={columns} fields={fields} filters={filters} idLast onChange={(next) => setColumns(forFile(next))} />
            : <p>{settings.fileType === "whatsapp" ? "Name, Phone (+ and country code), Country code, Number and Customer code: the columns WhatsApp broadcast tools ask for." : "One contact per client with their name and numbers, and the customer code in the note."}</p>)}
          {part("file", "File", fileLabel, (
            <div className="grid gap-2 sm:grid-cols-2">
              {CUSTOMER_EXPORT_FILE_TYPES.map((type) => (
                <button aria-pressed={settings.fileType === type} className={cn("rounded-xl border px-3 py-2 text-left", settings.fileType === type ? "border-gold bg-gold/10" : "border-task-border hover:border-gold/60")}
                  key={type} onClick={() => set({ fileType: type as CustomerExportFileType })} type="button">
                  <span className="block font-semibold">{CUSTOMER_EXPORT_FILE_LABELS[type].label}</span>
                  <span className="block text-task-text-muted">{CUSTOMER_EXPORT_FILE_LABELS[type].hint}</span>
                </button>
              ))}
            </div>
          ))}
          {part("who", "Who", [some ? "Only the ticked ones" : tick.mode === "all" ? "Everyone ticked" : "Everyone in the list", settings.skipDoNotCall ? `${leftOut ? `${n(leftOut)} marked ` : ""}Do not call left out` : null, settings.onlyWithPhone || needsPhone ? "with a number" : null].filter(Boolean).join(", "), <>
            {tick.mode === "some" ? (
              <div className="grid">
                <Radio checked={onlyTicked} label={`Only the ${n(tick.codes.length)} ticked clients`} onChange={() => setOnlyTicked(true)} />
                <Radio checked={!onlyTicked} label={`All ${clients(total)} in the list`} onChange={() => setOnlyTicked(false)} />
              </div>
            ) : null}
            <Check checked={settings.skipDoNotCall} label="Leave out clients marked Do not call" onChange={(value) => set({ skipDoNotCall: value })} />
            <Check checked={settings.onlyWithPhone || needsPhone} disabled={needsPhone} label={needsPhone ? "Only clients with a phone number (always, for this file)" : "Only clients with a phone number"} onChange={(value) => set({ onlyWithPhone: value })} />
          </>)}
          {part("phones", "Phone numbers", [sheetFile ? CUSTOMER_EXPORT_PHONE_LABELS[settings.phoneStyle] : null, settings.everyNumber ? "every number" : "main number"].filter(Boolean).join(", "), <>
            {sheetFile ? (
              <label className="block max-w-sm">
                <span className="mb-1 block font-medium">Write numbers as</span>
                <select className="field" onChange={(event) => set({ phoneStyle: event.target.value as CustomerExportPhoneStyle })} value={settings.phoneStyle}>
                  {CUSTOMER_EXPORT_PHONE_STYLES.map((style) => <option key={style} value={style}>{CUSTOMER_EXPORT_PHONE_LABELS[style]}</option>)}
                </select>
              </label>
            ) : null}
            <Check checked={settings.everyNumber} label={sheetFile ? "Every number on its own row (a client with 2 numbers gets 2 rows)" : "Every number, not only the main one"} onChange={(value) => set({ everyNumber: value })} />
          </>)}
          {part("use", "Name and use", `${name.trim() || "No name"}${settings.purpose === "list" ? ", kept as a list" : ""}`, <>
            <label className="block max-w-md">
              <span className="mb-1 block font-medium">Name</span>
              <input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
            </label>
            <Check checked={settings.purpose === "list"} label="Keep it as a calling or broadcast list (who was on it is remembered)" onChange={(value) => set({ purpose: value ? "list" : "file" })} />
          </>)}
          {part("history", "Recent exports", history ? n(history.length) : "", historyError ? <p role="alert">{historyError} <button className="font-semibold text-gold-secondary underline underline-offset-2" onClick={readHistory} type="button">Retry</button></p>
            : history === null ? <p className="text-task-text-muted">Loading…</p> : history.length === 0 ? <p className="text-task-text-muted">No exports yet.</p> : (
            <ul className="grid gap-2">
              {history.map((item) => (
                <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-task-border px-3 py-2" key={item.id}>
                  <span className="min-w-0">
                    <span className="block break-words font-semibold">{item.name}</span>
                    <span className="block text-task-text-muted">
                      {CUSTOMER_EXPORT_FILE_LABELS[item.file_type].label} · {clients(item.customers)} · {item.requested_by ?? "Someone"} ·{" "}
                      {new Date(item.requested_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                      {item.purpose === "list" ? " · kept as a list" : ""}{item.status !== "downloaded" ? " · not downloaded" : ""}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    <Button onClick={() => reuse(item)} variant="ghost">Use these settings</Button>
                    {onFilters && Object.keys(item.request).length ? <Button onClick={() => { reuse(item); onFilters(customerListFiltersFromRequest(item.request)); }} variant="ghost">Use its search too</Button> : null}
                  </span>
                </li>
              ))}
            </ul>
          ))}
        </fieldset>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {done ? <Notice tone="success">{done}</Notice> : null}

        <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-end gap-2 border-t border-task-border bg-task-bg px-1 pt-3">
          {running ? (
            <div aria-live="polite" className="min-w-[12rem] flex-1">
              <p className="mb-1 font-medium">{stepText}</p>
              <div aria-hidden className="h-2 overflow-hidden rounded-full bg-task-border"><div className="h-full bg-gold transition-all motion-reduce:transition-none" style={{ width: `${percent}%` }} /></div>
            </div>
          ) : !reasonOk ? <p className="flex-1 text-task-text-muted">Type a reason to export.</p> : null}
          <Button onClick={running ? () => { stopped.current = true; } : onClose} variant="secondary">{running ? "Stop" : done ? "Close" : "Cancel"}</Button>
          {running ? null : <Button disabled={who === 0 || tooBig || !reasonOk} onClick={() => { void run(); }}>{error ? "Retry" : `Export ${clients(who)}`}</Button>}
        </div>
      </div>
    </Modal>
  );
}

/** One line of what is set, with the ways to change it folded away. */
function Change({ title, value, open, onToggle, children }: { title: string; value: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <button aria-expanded={open} aria-label={`Change ${title.toLowerCase()}`} className="flex min-h-12 w-full items-center gap-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold" onClick={onToggle} type="button">
        <span className="w-28 shrink-0 font-semibold">{title}</span>
        <span className="min-w-0 flex-1 truncate text-task-text-muted">{value}</span>
        <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-task-text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {open ? <div className="grid gap-2 pb-4">{children}</div> : null}
    </section>
  );
}

function Radio({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <label className="flex min-h-11 items-center gap-2">
      <input checked={checked} className="h-5 w-5" onChange={onChange} type="radio" />
      <span>{label}</span>
    </label>
  );
}

function Check({ checked, label, hint, disabled, onChange }: { checked: boolean; label: string; hint?: string; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={cn("flex min-h-11 items-center gap-2", disabled && "opacity-70")}>
      <input checked={checked} className="h-5 w-5 shrink-0" disabled={disabled} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span>{label}{hint ? <span className="block text-xs text-task-text-muted">{hint}</span> : null}</span>
    </label>
  );
}
