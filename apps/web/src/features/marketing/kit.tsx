import { createContext, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { safeCell, type Choice, type MarketingStart, type Output, type State } from "@jewelos/core/marketing";
import { recordMarketingExport, saveMarketing } from "@jewelos/data/marketing/api";
import { Button, Field, Modal } from "@/components/ui";
import { useAsyncData } from "@/features/analytics/useAsyncData";
import { Drawer, ErrorPanel, Pill, SkeletonRows } from "@/features/customers/crmUi";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The parts every Marketing page is made of. */
type Market = Readonly<{
  start: MarketingStart; tenantId: string; search: URLSearchParams; go: (to: string) => void; stamp: number; refresh: () => void;
  agency: (id: string | null) => string; person: (id: string | null) => string; store: (id: string | null) => string;
}>;
const MarketContext = createContext<Market | null>(null);
export const MarketProvider = MarketContext.Provider;
export function useMarket(): Market {
  const market = useContext(MarketContext);
  if (!market) throw new Error("Marketing is not loaded");
  return market;
}

/** Loads for these dependencies; after any save it refreshes in place, without emptying the page. */
export function useLoad<T>(load: () => Promise<T>, dependencies: readonly unknown[]) {
  const { stamp } = useMarket();
  const state = useAsyncData(load, dependencies);
  const seen = useRef(stamp);
  const retry = state.retry;
  useEffect(() => { if (seen.current !== stamp) { seen.current = stamp; void retry(); } }, [retry, stamp]);
  return state;
}
export function Loaded<T>({ state, children }: { state: Readonly<{ data: T | null; error: string | null; retry: () => Promise<void> }>; children: (data: T) => ReactNode }) {
  if (state.error) return <ErrorPanel message={state.error} onRetry={() => void state.retry()} />;
  return state.data === null ? <SkeletonRows label="Loading" rows={5} /> : <>{children(state.data)}</>;
}
/** Messages at the top: at the bottom they would cover the buttons of a side panel. */
export const say = { done: (text: string) => toast.success(text, { position: "top-center" }), wrong: (text: string) => toast.error(text, { position: "top-center" }) };
/** Runs one change at a time, says what went wrong, and refreshes the page when it worked. */
export function useRun() {
  const { refresh } = useMarket();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = async (work: () => Promise<unknown>, done?: string): Promise<boolean> => {
    if (running.current) return false;
    running.current = true; setBusy(true);
    try { await work(); if (done) say.done(done); refresh(); return true; } catch (cause) { say.wrong(errorMessage(cause)); return false; } finally { running.current = false; setBusy(false); }
  };
  return { busy, run };
}

// Showing values -----------------------------------------------------------------------------------------------------------
const SHORT = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short" });
const LONG = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
export const day = (value: string | null | undefined): string => value ? SHORT.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : "No date";
export const longDay = (value: string | null | undefined): string => value ? LONG.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : "No date";
export const num = (value: number | null | undefined): string => value === null || value === undefined ? "—" : Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const rupees = (value: number | null | undefined): string => value === null || value === undefined ? "—" : `₹${num(value)}`;
export const StatePill = ({ state }: { state: State }) => <Pill tone={state.tone}>{state.text}</Pill>;
/** "Videos 2 of 3 · Reels 2 of 2" */
export const promised = (outputs: readonly Pick<Output, "name" | "qty" | "done">[]): string => outputs.map((output) => `${output.name} ${num(output.done)} of ${num(output.qty)}`).join(" · ");

export function Progress({ done, total, label }: { done: number; total: number; label?: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-2 text-[13px]"><span className="text-task-text-muted">{label ?? "Work done"}</span><span className="font-semibold tabular-nums">{total ? `${num(done)} of ${num(total)}` : "No work yet"}</span></div>
      <div aria-hidden className="h-2 overflow-hidden rounded-full bg-task-muted ring-1 ring-task-border"><div className={cn("h-full rounded-full", total && done === total ? "bg-success" : "bg-gold")} style={{ width: `${total ? (done * 100) / total : 0}%` }} /></div>
    </div>
  );
}
/** A small text button beside a row or a title. */
export function Mini({ children, onClick, danger, disabled, label }: { children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean; label?: string }) {
  return <button aria-label={label} className={cn("inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold hover:bg-task-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold disabled:opacity-50", danger ? "text-danger" : "text-gold-secondary")} disabled={disabled} onClick={onClick} type="button">{children}</button>;
}
export function Tile({ label, value, onClick, danger }: { label: string; value: ReactNode; onClick?: () => void; danger?: boolean }) {
  const body = <><span className="block text-[13px] text-task-text-muted">{label}</span><span className={cn("mt-0.5 block text-[26px] font-bold leading-tight tabular-nums", danger ? "text-danger" : "text-task-text")}>{value}</span></>;
  const box = "ds-card block w-full min-w-0 px-4 py-3.5 text-left";
  return onClick ? <button className={cn(box, "hover:shadow-lift focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold")} onClick={onClick} type="button">{body}</button> : <div className={box}>{body}</div>;
}

/** A table on a computer, cards on a phone. Columns without a value in any row are left out. */
export type Column<T> = Readonly<{ title: string; show: (row: T) => ReactNode; right?: boolean; hide?: boolean }>;
export function Rows<T extends Readonly<{ id?: string }>>({ rows, columns, onOpen, action }: { rows: readonly T[]; columns: readonly Column<T>[]; onOpen?: ((row: T) => void) | undefined; action?: ((row: T) => ReactNode) | undefined }) {
  const [lead, ...rest] = columns.filter((column) => !column.hide) as [Column<T>, ...Column<T>[]];
  const first = (row: T) => onOpen ? <button className="min-h-9 text-left font-semibold underline-offset-2 hover:underline" onClick={() => onOpen(row)} type="button">{lead.show(row)}</button> : <span className="font-semibold">{lead.show(row)}</span>;
  return (
    <>
      <div className="scroll-x hidden rounded-xl border border-task-border md:block">
        <table className="w-full text-sm">
          <thead className="bg-task-muted text-left text-xs text-task-text-muted"><tr>{[lead, ...rest].map((column) => <th className={cn("px-3 py-2 font-semibold", column.right && "text-right")} key={column.title} scope="col">{column.title}</th>)}{action ? <th className="px-3 py-2"><span className="sr-only">Actions</span></th> : null}</tr></thead>
          <tbody>{rows.map((row, index) => <tr className="border-t border-task-border align-middle" key={row.id ?? index}><td className="px-3 py-2">{first(row)}</td>{rest.map((column) => <td className={cn("px-3 py-2", column.right && "text-right tabular-nums")} key={column.title}>{column.show(row)}</td>)}{action ? <td className="whitespace-nowrap px-3 py-1 text-right">{action(row)}</td> : null}</tr>)}</tbody>
        </table>
      </div>
      <ul className="space-y-2 md:hidden">{rows.map((row, index) => (
        <li className="ds-card p-3 text-sm" key={row.id ?? index}>
          {first(row)}
          <dl className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1.5">{rest.map((column) => <div className="min-w-0" key={column.title}><dt className="text-xs text-task-text-muted">{column.title}</dt><dd className="break-words">{column.show(row)}</dd></div>)}</dl>
          {action ? <div className="mt-1 flex flex-wrap">{action(row)}</div> : null}
        </li>
      ))}</ul>
    </>
  );
}

// Forms ----------------------------------------------------------------------------------------------------------------------
/** A side panel with a few fields and one Save button. */
export function FormDrawer({ title, onClose, onSave, children, save = "Save", busy, left }: { title: string; onClose: () => void; onSave: () => void; children: ReactNode; save?: string; busy?: boolean; left?: ReactNode }) {
  const submit = (event: FormEvent) => { event.preventDefault(); event.stopPropagation(); onSave(); };
  return (
    <Drawer footer={<>{left ? <div className="mr-auto">{left}</div> : null}<Button onClick={onClose} variant="ghost">Cancel</Button><Button disabled={busy} form={`marketing-${title}`} type="submit">{busy ? "Saving…" : save}</Button></>} onClose={onClose} title={title} width="lg">
      <form className="space-y-4 pb-4" id={`marketing-${title}`} onSubmit={submit}>{children}</form>
    </Drawer>
  );
}
/** A small question over a side panel. It sits outside the panel's form, and Escape closes only the question. */
function Small({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key !== "Escape") return; event.preventDefault(); event.stopImmediatePropagation(); close.current(); };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(<Modal onClose={onClose} title={title} tone="light">{children}</Modal>, document.body);
}
export const Two = ({ children }: { children: ReactNode }) => <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
export function Text({ label, value, onChange, long, required, placeholder, type = "text" }: { label: string; value: string; onChange: (value: string) => void; long?: boolean; required?: boolean; placeholder?: string; type?: "text" | "tel" | "email" }) {
  const common = { className: cn("field", long && "min-h-20"), required, placeholder, value };
  return <Field label={label}>{long ? <textarea {...common} onChange={(event) => onChange(event.target.value)} /> : <input {...common} onChange={(event) => onChange(event.target.value)} type={type} />}</Field>;
}
export function DateInput({ label, value, onChange, required, min, max }: { label: string; value: string; onChange: (value: string) => void; required?: boolean; min?: string; max?: string }) {
  return <Field label={label}><input className="field" max={max} min={min} onChange={(event) => onChange(event.target.value)} required={required} type="date" value={value} /></Field>;
}
export function NumberInput({ label, value, onChange, required, whole }: { label: string; value: string; onChange: (value: string) => void; required?: boolean; whole?: boolean }) {
  return <Field label={label}><input className="field" inputMode={whole ? "numeric" : "decimal"} min={0} onChange={(event) => onChange(event.target.value)} required={required} step={whole ? 1 : "any"} type="number" value={value} /></Field>;
}
export const toNumber = (value: string): number | null => value.trim() === "" ? null : Number(value);
export function Pick({ label, value, onChange, options, empty, required }: { label: string; value: string | null; onChange: (value: string | null) => void; options: readonly Choice[]; empty?: string; required?: boolean }) {
  return <Field label={label}><select className="field" onChange={(event) => onChange(event.target.value || null)} required={required} value={value ?? ""}>{empty === undefined && value ? null : <option value="">{empty ?? "Choose"}</option>}{options.filter((option) => option.active || option.id === value).map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></Field>;
}
export function PersonPick({ label = "Person in charge", value, onChange, empty }: { label?: string; value: string | null; onChange: (value: string | null) => void; empty?: string }) {
  const { start } = useMarket();
  return <Pick label={label} onChange={onChange} options={start.people} value={value} {...(empty === undefined ? {} : { empty })} />;
}
const NEW = "new";
/** The agency behind the work. One that is not in the list yet is added on the spot. */
export function AgencyPick({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const { start } = useMarket();
  const { busy, run } = useRun();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const add = () => void run(async () => { onChange(await saveMarketing("agency", null, { name, phone })); }, "Agency added").then((ok) => { if (ok) { setAdding(false); setName(""); setPhone(""); } });
  const options = start.agencies.filter((agency) => agency.active || agency.id === value);
  return (
    <>
      <Field label="Agency"><select className="field" onChange={(event) => event.target.value === NEW ? setAdding(true) : onChange(event.target.value || null)} value={value ?? ""}><option value="">No agency yet, or our own team</option>{options.map((agency) => <option key={agency.id} value={agency.id}>{agency.name}</option>)}{start.can.manage ? <option value={NEW}>+ Add a new agency</option> : null}</select></Field>
      {adding ? <Small onClose={() => setAdding(false)} title="New agency"><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); add(); }}><Text label="Name" onChange={setName} required value={name} /><Text label="Phone" onChange={setPhone} type="tel" value={phone} /><div className="flex justify-end gap-2"><Button onClick={() => setAdding(false)} type="button" variant="ghost">Cancel</Button><Button disabled={busy} type="submit">Add</Button></div></form></Small> : null}
    </>
  );
}
/** Only choosing, for a filter: nothing is added here. */
export function AgencyFilter({ value, onChange }: { value: string | null; onChange: (value: string | null) => void }) {
  const { start } = useMarket();
  return <Pick empty="All agencies" label="Agency" onChange={onChange} options={start.agencies} value={value} />;
}
export function StorePick({ value, onChange }: { value: readonly string[]; onChange: (value: readonly string[]) => void }) {
  const { start } = useMarket();
  const stores = start.branches.filter((branch) => branch.active || value.includes(branch.id));
  const all = stores.every((branch) => value.includes(branch.id));
  return (
    <fieldset>
      <legend className="label">Stores</legend>
      <div className="flex flex-wrap gap-2">
        {stores.length > 1 ? <Chip on={all} onClick={() => onChange(all ? [] : stores.map((branch) => branch.id))}>All stores</Chip> : null}
        {stores.map((branch) => <Chip key={branch.id} on={value.includes(branch.id)} onClick={() => onChange(value.includes(branch.id) ? value.filter((id) => id !== branch.id) : [...value, branch.id])}>{branch.name}</Chip>)}
      </div>
    </fieldset>
  );
}
export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return <button aria-pressed={on} className={cn("min-h-10 rounded-full border px-3.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-gold", on ? "border-gold bg-gold/20 text-task-text" : "border-task-border bg-task-bg text-task-text-muted hover:text-task-text")} onClick={onClick} type="button">{children}</button>;
}
export type Question = Readonly<{ title: string; label?: string; text?: string; confirm: string; danger?: boolean; done?: string; run: (note: string) => Promise<unknown>; after?: () => void }>;
/** Asks once before something is removed, or for a reason. */
export function Ask({ question, onClose }: { question: Question; onClose: () => void }) {
  const { busy, run } = useRun();
  const [note, setNote] = useState("");
  return (
    <Small onClose={onClose} title={question.title}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void run(() => question.run(note), question.done).then((ok) => { if (ok) { onClose(); question.after?.(); } }); }}>
        {question.text ? <p className="text-sm text-task-text-muted">{question.text}</p> : null}
        {question.label ? <Text label={question.label} long onChange={setNote} required value={note} /> : null}
        <div className="flex justify-end gap-2"><Button onClick={onClose} type="button" variant="ghost">Go back</Button><Button disabled={busy} type="submit" variant={question.danger ? "danger" : "primary"}>{question.confirm}</Button></div>
      </form>
    </Small>
  );
}

// Files to keep ---------------------------------------------------------------------------------------------------------------
export type Cell = string | number | null;
export type SheetData = Readonly<{ name: string; head: readonly string[]; rows: readonly (readonly Cell[])[] }>;
/** An Excel file of what the page shows. The database checks the permission and records it first. */
export async function saveExcel(what: "campaign" | "results" | "spend", id: string | null, fileName: string, sheets: readonly SheetData[]): Promise<void> {
  await recordMarketingExport(what, id);
  const { default: ExcelJS } = await import("exceljs");
  const book = new ExcelJS.Workbook();
  for (const data of sheets) {
    const sheet = book.addWorksheet(data.name, { views: [{ state: "frozen", ySplit: 1 }] });
    sheet.columns = data.head.map((title, index) => ({ header: title, width: Math.min(44, Math.max(title.length + 3, ...data.rows.slice(0, 200).map((row) => String(row[index] ?? "").length + 2))) }));
    for (const row of data.rows) sheet.addRow(row.map((value) => typeof value === "string" ? safeCell(value) : value));
    sheet.getRow(1).font = { bold: true };
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([await book.xlsx.writeBuffer() as BlobPart]));
  link.download = `${fileName.replace(/[^\w -]/g, "").trim() || "Marketing"}.xlsx`; link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
/** A title as a file name: without the characters Windows and phones refuse. */
export const fileTitle = (title: string) => title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
let endPrint: (() => void) | null = null;
/**
 * Prints one document (or saves it as a PDF from the print window), in the light theme, without the app around it.
 * Browsers name the PDF after the page in the tab, not the frame that is printed, so the tab carries the title until the
 * person is back in the app. `afterprint` is too early for that: on an iPhone it can fire while the print sheet is still open.
 */
export function printDocument(node: HTMLElement | null, title: string, extraRules = "") {
  if (!node) return;
  endPrint?.();
  const frame = document.createElement("iframe");
  frame.className = "fixed size-0 border-0";
  document.body.append(frame);
  const page = frame.contentDocument!;
  const name = fileTitle(title);
  page.title = name;
  const appTitle = document.title;
  const done = () => { window.clearTimeout(late); for (const event of ["pointerdown", "keydown"]) window.removeEventListener(event, done, true); if (document.title === name) document.title = appTitle; frame.remove(); endPrint = null; };
  const late = window.setTimeout(done, 300_000);
  endPrint = done;
  for (const style of document.querySelectorAll('style,link[rel="stylesheet"]')) page.head.append(style.cloneNode(true));
  const rules = page.createElement("style");
  rules.textContent = "@page{size:A4;margin:14mm}html,body{background:#fff!important;min-height:0!important;height:auto!important;font-size:10.5pt}[data-screen]{display:none!important}[data-print]{display:block!important}.scroll-x{overflow:visible!important;border:0!important}table{width:100%;font-size:8.5pt}th,td{padding:3px 5px!important}th{white-space:normal!important}thead{display:table-header-group}tr,figure,li,dl>div{break-inside:avoid}header,h2,h3{break-after:avoid}.md\\:block{display:block!important}.md\\:hidden{display:none!important}.sm\\:grid-cols-4{grid-template-columns:repeat(4,minmax(0,1fr))!important}";
  if (extraRules) rules.textContent += extraRules;
  page.head.append(rules);
  page.body.append(page.importNode(node, true));
  window.setTimeout(() => { if (endPrint !== done) return;
    document.title = name;
    for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, done, true);
    frame.contentWindow!.focus(); frame.contentWindow!.print();
  }, 400);
}
