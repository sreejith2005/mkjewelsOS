import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, Search, X } from "@/components/icons";
import { useOptionalAuth } from "@/auth/AuthContext";
import { Button, Modal, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_EXPORT_BATCH, CUSTOMER_EXPORT_FILE_LABELS, CUSTOMER_EXPORT_FILE_TYPES, CUSTOMER_EXPORT_MAX_COLUMNS, CUSTOMER_EXPORT_PHONE_LABELS,
  CUSTOMER_EXPORT_PHONE_STYLES, customerExportCsv, customerExportFilename, customerExportNeedsPhone, customerExportSheet, customerExportXlsx,
  customerVcard, customerWhatsappCsv, DEFAULT_CUSTOMER_EXPORT_SETTINGS,
  type CustomerExportFileType, type CustomerExportPhoneStyle, type CustomerExportRow, type CustomerExportSettings, type CustomerTableField, type CustomerTableState,
} from "@jewelos/core";
import {
  finishCustomerExport, loadCustomerExportHistory, loadCustomerExportRows, prepareCustomerExport, startCustomerExport,
  type CustomerExportHistoryItem, type CustomerExportPick,
} from "./api";

/** Rows ticked in the Customer table: none, some by code, or every match except some. */
export type CustomerTick =
  | Readonly<{ mode: "none" }>
  | Readonly<{ mode: "some"; codes: readonly string[] }>
  | Readonly<{ mode: "all"; except: readonly string[] }>;

type ColumnsMode = "table" | "choose" | "every";
type Remembered = Readonly<{ settings: CustomerExportSettings; columnsMode: ColumnsMode; chosen: readonly string[] }>;
const STORAGE_KEY = "jewelos.customerExport.v1";

/** The last settings used, on this device only (a convenience; never customer data). */
function readRemembered(): Remembered | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<Remembered>;
    return value.settings && value.columnsMode && Array.isArray(value.chosen)
      ? { settings: { ...DEFAULT_CUSTOMER_EXPORT_SETTINGS, ...value.settings }, columnsMode: value.columnsMode, chosen: value.chosen }
      : null;
  } catch { return null; }
}
function writeRemembered(value: Remembered): void {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* storage may be unavailable */ }
}

function download(contents: BlobPart, name: string, type: string): void {
  const url = URL.createObjectURL(new Blob([contents], { type }));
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

type Progress = Readonly<{ step: "start" | "prepare" | "read" | "file"; done: number; total: number }>;

/**
 * Export from the Customer table (migration 0480): who (everything the table
 * matches, or the ticked rows), which file, which columns, how numbers look,
 * and whether to keep it as a calling or broadcast list. The server decides
 * who is in the file and records every export; the file is built here.
 */
export function CustomerExportDialog({ state, fields, total, tick, onClose }: {
  state: CustomerTableState; fields: readonly CustomerTableField[]; total: number; tick: CustomerTick; onClose: () => void;
}) {
  const remembered = useMemo(readRemembered, []);
  const [settings, setSettings] = useState<CustomerExportSettings>(remembered?.settings ?? DEFAULT_CUSTOMER_EXPORT_SETTINGS);
  const [columnsMode, setColumnsMode] = useState<ColumnsMode>(remembered?.columnsMode ?? "table");
  const [chosen, setChosen] = useState<string[]>(() => {
    const known = new Set(fields.map((field) => field.key));
    const previous = (remembered?.chosen ?? []).filter((key) => known.has(key));
    return previous.length ? previous : state.columns.filter((key) => known.has(key));
  });
  const [onlyTicked, setOnlyTicked] = useState(tick.mode === "some");
  const [name, setName] = useState(`Customers ${today()}`);
  // Every export says why it is needed (migration 0558); kept on the export and in the security events.
  const [reason, setReason] = useState("");
  const exporter = useOptionalAuth()?.profile?.employee_name ?? null;
  const reasonOk = reason.trim().length >= 5;
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [history, setHistory] = useState<CustomerExportHistoryItem[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const stopped = useRef(false);
  useEffect(() => () => { stopped.current = true; }, []);

  const set = (next: Partial<CustomerExportSettings>) => setSettings((value) => ({ ...value, ...next }));
  const needsPhone = customerExportNeedsPhone(settings.fileType);
  const sheetFile = settings.fileType === "xlsx" || settings.fileType === "csv";
  const tableColumns = state.columns.filter((key) => fields.some((field) => field.key === key));
  const columns = columnsMode === "every" ? fields.map((field) => field.key) : columnsMode === "choose" ? chosen : tableColumns;
  const pick: CustomerExportPick = tick.mode === "some" && onlyTicked ? { codes: tick.codes } : tick.mode === "all" ? { exceptCodes: tick.except } : {};
  const who = tick.mode === "some" && onlyTicked ? tick.codes.length : tick.mode === "all" ? Math.max(0, total - tick.except.length) : total;
  const running = progress !== null;

  const openHistory = () => {
    setShowHistory((value) => !value);
    if (history === null) loadCustomerExportHistory(15).then(setHistory).catch((reason: unknown) => setError(errorMessage(reason)));
  };
  const reuse = (item: CustomerExportHistoryItem) => {
    const options = item.options as { phone_style?: CustomerExportPhoneStyle; every_number?: boolean };
    setSettings((value) => ({
      ...value, fileType: item.file_type, purpose: item.purpose,
      phoneStyle: options.phone_style && CUSTOMER_EXPORT_PHONE_STYLES.includes(options.phone_style) ? options.phone_style : value.phoneStyle,
      everyNumber: options.every_number === true,
      skipDoNotCall: item.request.skip_do_not_call === true, onlyWithPhone: item.request.only_with_phone === true,
    }));
    const known = new Set(fields.map((field) => field.key));
    setChosen(item.columns.filter((key) => known.has(key)));
    setColumnsMode("choose");
    setShowHistory(false);
  };

  const run = async () => {
    setError(null); setDone(null); stopped.current = false;
    const effective: CustomerExportSettings = { ...settings, onlyWithPhone: settings.onlyWithPhone || needsPhone };
    // WhatsApp lists and contacts carry name and numbers only; the name column keeps the request valid.
    const exportColumns = needsPhone ? ["name"] : columns;
    writeRemembered({ settings, columnsMode, chosen });
    try {
      setProgress({ step: "start", done: 0, total: who });
      const started = await startCustomerExport({ state, pick, columns: exportColumns, settings: effective, name: name.trim() || `Customers ${today()}`, reason: reason.trim() });
      let prepared = { prepared: 0, total: started.total, done: started.status !== "preparing" };
      while (!prepared.done) {
        if (stopped.current) return;
        setProgress({ step: "prepare", done: prepared.prepared, total: started.total });
        prepared = await prepareCustomerExport(started.id);
      }
      const rows: CustomerExportRow[] = [];
      let after: number | null = 0;
      while (after !== null) {
        if (stopped.current) return;
        setProgress({ step: "read", done: rows.length, total: started.total });
        const batch = await loadCustomerExportRows(started.id, after, CUSTOMER_EXPORT_BATCH);
        rows.push(...batch.rows);
        after = batch.next;
      }
      setProgress({ step: "file", done: rows.length, total: started.total });
      const filename = customerExportFilename(started.name, effective.fileType);
      let fileRows = 0;
      if (effective.fileType === "whatsapp") {
        const text = customerWhatsappCsv(rows, effective);
        fileRows = Math.max(0, text.split("\r\n").length - 2);
        download(text, filename, "text/csv;charset=utf-8");
      } else if (effective.fileType === "vcard") {
        const text = customerVcard(rows, effective);
        fileRows = (text.match(/BEGIN:VCARD/g) ?? []).length;
        download(text, filename, "text/vcard;charset=utf-8");
      } else {
        const sheet = customerExportSheet(started.columns, rows, effective);
        fileRows = sheet.rows.length;
        if (effective.fileType === "csv") download(customerExportCsv(sheet), filename, "text/csv;charset=utf-8");
        else {
          const about: [string, string][] = [
            ["Export", started.name], ["Made on", new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })],
            ["Exported by", exporter ?? "—"], ["Reason", reason.trim()],
            ["Customers", n(rows.length)], ["Rows in the file", n(fileRows)],
            ["Search", state.query.trim() || "None"], ["Data problems included", state.includeDataProblems ? "Yes" : "No"],
            ["Do not call left out", effective.skipDoNotCall ? "Yes" : "No"], ["Only customers with a number", effective.onlyWithPhone ? "Yes" : "No"],
            ["Every number on its own row", effective.everyNumber ? "Yes" : "No"],
          ];
          download(await customerExportXlsx(sheet, about), filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        }
      }
      await finishCustomerExport(started.id, fileRows);
      setDone(`Downloaded ${filename}: ${n(rows.length)} customers, ${n(fileRows)} rows.${effective.purpose === "list" ? " It is kept as a list of who was on it." : ""}`);
      setHistory(null);
    } catch (reason: unknown) {
      setError(errorMessage(reason));
    } finally {
      setProgress(null);
    }
  };

  const stepText = progress
    ? progress.step === "start" ? "Starting…"
      : progress.step === "prepare" ? `Finding the customers… ${n(Math.min(progress.done, progress.total))} of ${n(progress.total)}`
      : progress.step === "read" ? `Reading… ${n(progress.done)} of ${n(progress.total)}`
      : "Making the file…"
    : "";
  const percent = progress && progress.total ? Math.round(((progress.step === "read" ? progress.done : progress.step === "file" ? progress.total : 0) / progress.total) * 100) : 0;

  return (
    <Modal onClose={running ? () => { stopped.current = true; } : onClose} title="Export customers" wide mobileFullscreen>
      <div className="grid gap-5 text-sm text-task-text">
        <Section title="Who">
          {tick.mode === "some" ? (
            <div className="grid gap-2">
              <Radio checked={onlyTicked} label={`Only the ${n(tick.codes.length)} ticked customers`} onChange={() => setOnlyTicked(true)} />
              <Radio checked={!onlyTicked} label={`All ${n(total)} customers that match the table`} onChange={() => setOnlyTicked(false)} />
            </div>
          ) : (
            <p className="font-medium">{tick.mode === "all" && tick.except.length ? `All ${n(who)} ticked customers (${n(tick.except.length)} unticked are left out)` : `All ${n(total)} customers that match the table`}</p>
          )}
          <p className="text-task-text-muted">The table's search, filters, franchise and sort decide who is in the file and in what order.</p>
          <Check checked={settings.skipDoNotCall} label="Leave out customers marked Do not call" onChange={(value) => set({ skipDoNotCall: value })} />
          <Check checked={settings.onlyWithPhone || needsPhone} disabled={needsPhone} label={needsPhone ? "Only customers with a phone number (always, for this file)" : "Only customers with a phone number"}
            onChange={(value) => set({ onlyWithPhone: value })} />
        </Section>

        <Section title="File">
          <div className="grid gap-2 sm:grid-cols-2">
            {CUSTOMER_EXPORT_FILE_TYPES.map((type) => (
              <button aria-pressed={settings.fileType === type} className={cn("rounded-xl border px-3 py-2 text-left", settings.fileType === type ? "border-gold bg-gold/10" : "border-task-border hover:border-gold/60")}
                key={type} onClick={() => set({ fileType: type as CustomerExportFileType })} type="button">
                <span className="block font-semibold">{CUSTOMER_EXPORT_FILE_LABELS[type].label}</span>
                <span className="block text-task-text-muted">{CUSTOMER_EXPORT_FILE_LABELS[type].hint}</span>
              </button>
            ))}
          </div>
        </Section>

        {sheetFile ? (
          <Section title="Columns">
            <div className="grid gap-2">
              <Radio checked={columnsMode === "table"} label={`The table's columns (${tableColumns.length})`} onChange={() => setColumnsMode("table")} />
              <Radio checked={columnsMode === "choose"} label={`Choose columns${columnsMode === "choose" ? ` (${chosen.length})` : ""}`} onChange={() => setColumnsMode("choose")} />
              <Radio checked={columnsMode === "every"} label={`Every field (${fields.length})`} onChange={() => setColumnsMode("every")} />
            </div>
            {columnsMode === "choose" ? <ChooseColumns chosen={chosen} fields={fields} onChange={setChosen} /> : null}
            <p className="text-task-text-muted">The customer code is always the first column.</p>
          </Section>
        ) : (
          <Section title="What the file holds">
            <p>{settings.fileType === "whatsapp"
              ? "Name, Phone (+ and country code), Country code, Number and Customer code: the columns WhatsApp broadcast tools ask for."
              : "One contact per customer with their name and numbers, and the customer code in the note."}</p>
          </Section>
        )}

        <Section title="Phone numbers">
          {sheetFile ? (
            <label className="block max-w-sm">
              <span className="mb-1 block font-medium">Write numbers as</span>
              <select className="field" onChange={(event) => set({ phoneStyle: event.target.value as CustomerExportPhoneStyle })} value={settings.phoneStyle}>
                {CUSTOMER_EXPORT_PHONE_STYLES.map((style) => <option key={style} value={style}>{CUSTOMER_EXPORT_PHONE_LABELS[style]}</option>)}
              </select>
            </label>
          ) : null}
          <Check checked={settings.everyNumber} label={sheetFile ? "Every number on its own row (a customer with 2 numbers gets 2 rows)" : "Every number, not only the main one"}
            onChange={(value) => set({ everyNumber: value })} />
        </Section>

        <Section title="Name and use">
          <label className="block max-w-md">
            <span className="mb-1 block font-medium">Name</span>
            <input className="field" maxLength={120} onChange={(event) => setName(event.target.value)} value={name} />
          </label>
          <label className="block max-w-md">
            <span className="mb-1 block font-medium">Why is this export needed?</span>
            <input className="field" maxLength={300} onChange={(event) => setReason(event.target.value)} placeholder="For example: Diwali calling list for Bandra" value={reason} />
            <span className="mt-1 block text-xs text-task-text-muted">Kept with the export and in the security log.</span>
          </label>
          <Check checked={settings.purpose === "list"} label="Keep it as a calling or broadcast list (who was on it is remembered, so later lists can leave them out)"
            onChange={(value) => set({ purpose: value ? "list" : "file" })} />
        </Section>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {done ? <Notice tone="success">{done}</Notice> : null}

        <div className="sticky bottom-0 -mx-1 flex flex-wrap items-center justify-between gap-2 border-t border-task-border bg-task-bg px-1 pt-3">
          {running ? (
            <div aria-live="polite" className="min-w-[12rem] flex-1">
              <p className="mb-1 font-medium">{stepText}</p>
              <div className="h-2 overflow-hidden rounded-full bg-task-border"><div className="h-full bg-gold transition-all" style={{ width: `${percent}%` }} /></div>
            </div>
          ) : (
            <Button onClick={openHistory} variant="ghost">{showHistory ? "Hide recent exports" : "Recent exports"}</Button>
          )}
          <div className="flex gap-2">
            <Button onClick={running ? () => { stopped.current = true; } : onClose} variant="secondary">{running ? "Stop" : done ? "Close" : "Cancel"}</Button>
            {!running ? <Button disabled={who === 0 || (sheetFile && columns.length === 0) || !reasonOk} onClick={() => { void run(); }} title={reasonOk ? undefined : "Say why this export is needed"}>Export {n(who)} customers</Button> : null}
          </div>
        </div>

        {showHistory && !running ? (
          <Section title="Recent exports">
            {history === null ? <p className="text-task-text-muted">Loading…</p> : history.length === 0 ? <p className="text-task-text-muted">No exports yet.</p> : (
              <ul className="grid gap-2">
                {history.map((item) => (
                  <li className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-task-border px-3 py-2" key={item.id}>
                    <span>
                      <span className="block font-semibold">{item.name}</span>
                      <span className="block text-task-text-muted">
                        {CUSTOMER_EXPORT_FILE_LABELS[item.file_type].label} · {n(item.customers)} customers · {item.requested_by ?? "Someone"} ·{" "}
                        {new Date(item.requested_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                        {item.purpose === "list" ? " · kept as a list" : ""}{item.status !== "downloaded" ? " · not downloaded" : ""}
                      </span>
                    </span>
                    <Button onClick={() => reuse(item)} variant="ghost">Use these settings</Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-task-text-muted">"Use these settings" copies the file type, columns and options; who is in the file still comes from the table as it is now.</p>
          </Section>
        ) : null}
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-base font-extrabold tracking-[-0.02em] text-task-text">{title}</h3>
      {children}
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

function Check({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className={cn("flex min-h-11 items-center gap-2", disabled && "opacity-70")}>
      <input checked={checked} className="h-5 w-5" disabled={disabled} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span>{label}</span>
    </label>
  );
}

/** Tick fields by card, find by name, and put the chosen ones in order. */
function ChooseColumns({ fields, chosen, onChange }: { fields: readonly CustomerTableField[]; chosen: readonly string[]; onChange: (keys: string[]) => void }) {
  const [query, setQuery] = useState("");
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const shown = fields.filter((field) => !query.trim() || field.label.toLowerCase().includes(query.trim().toLowerCase()));
  const cards = [...new Set(shown.map((field) => field.card))];
  const toggle = (key: string) => onChange(chosen.includes(key) ? chosen.filter((item) => item !== key) : [...chosen, key].slice(0, CUSTOMER_EXPORT_MAX_COLUMNS));
  const setCard = (card: string, on: boolean) => {
    const keys = shown.filter((field) => field.card === card).map((field) => field.key);
    onChange(on ? [...chosen, ...keys.filter((key) => !chosen.includes(key))].slice(0, CUSTOMER_EXPORT_MAX_COLUMNS) : chosen.filter((key) => !keys.includes(key)));
  };
  const move = (index: number, by: number) => {
    const next = [...chosen];
    const [item] = next.splice(index, 1);
    if (item !== undefined) next.splice(Math.max(0, Math.min(next.length, index + by)), 0, item);
    onChange(next);
  };
  return (
    <div className="grid gap-3 rounded-2xl border border-task-border p-3 md:grid-cols-2">
      <div className="min-w-0">
        <label className="relative mb-2 block">
          <span className="sr-only">Find a field</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-task-text-muted" />
          <input className="field pl-9" onChange={(event) => setQuery(event.target.value)} placeholder="Find a field" value={query} />
        </label>
        <div className="max-h-72 overflow-y-auto pr-1">
          {cards.map((card) => {
            const inCard = shown.filter((field) => field.card === card);
            const all = inCard.every((field) => chosen.includes(field.key));
            return (
              <div className="mb-2" key={card}>
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-task-text-muted">{card}</p>
                  <button className="text-gold-secondary hover:underline" onClick={() => setCard(card, !all)} type="button">{all ? "Untick all" : "Tick all"}</button>
                </div>
                {inCard.map((field) => (
                  <label className="flex min-h-9 items-center gap-2" key={field.key}>
                    <input checked={chosen.includes(field.key)} className="h-4 w-4" onChange={() => toggle(field.key)} type="checkbox" />
                    <span>{field.label}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <div className="min-w-0">
        <p className="mb-2 font-semibold">In the file, in this order ({chosen.length})</p>
        <ol className="max-h-80 overflow-y-auto">
          {chosen.map((key, index) => (
            <li className="flex items-center justify-between gap-2 border-b border-task-border/60 py-1" key={key}>
              <span className="truncate">{byKey.get(key)?.label ?? key}</span>
              <span className="flex shrink-0 gap-1">
                <button aria-label={`Move ${byKey.get(key)?.label ?? key} up`} className="rounded p-1 hover:bg-gold/10" disabled={index === 0} onClick={() => move(index, -1)} type="button"><ArrowUp className="h-4 w-4" /></button>
                <button aria-label={`Move ${byKey.get(key)?.label ?? key} down`} className="rounded p-1 hover:bg-gold/10" disabled={index === chosen.length - 1} onClick={() => move(index, 1)} type="button"><ArrowDown className="h-4 w-4" /></button>
                <button aria-label={`Remove ${byKey.get(key)?.label ?? key}`} className="rounded p-1 hover:bg-gold/10" onClick={() => toggle(key)} type="button"><X className="h-4 w-4" /></button>
              </span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
