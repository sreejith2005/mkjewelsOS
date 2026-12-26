import { useEffect, useMemo, useRef, useState } from "react";
import { History, Undo2 } from "@/components/icons";
import {
  CUSTOMER_PHONE_KIND_LABELS, customerEditDateInput, customerEditSummary, customerTypeLabel, formatPhone,
  type CustomerEditChange, type CustomerEditField, type CustomerEditForm, type CustomerEditHistory, type CustomerEditValue, type CustomerPhoneKind,
} from "@jewelos/core";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { loadCustomerEditForm, loadCustomerEditHistory, loadCustomerEditValues, revertCustomerEdit, saveCustomerEdits } from "./api";
import { Drawer, ErrorPanel, Panel, SkeletonRows } from "./crmUi";
import { formatDateTime } from "./format";

type Draft = { value: string | null; code: string | null };
type OtherKind = Exclude<CustomerPhoneKind, "primary">;
const OTHER_KINDS: OtherKind[] = ["secondary", "billing", "other"];

/**
 * "Edit profile" (migration 0545): every field of the customer with its value now; change any,
 * clear one, add what is missing, then check the summary and save once. Cleaned fields are
 * chosen from their list. A correction stays the value until it is undone.
 */
export function CustomerEditDrawer({ clientCode, onClose, onSaved }: { clientCode: string; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<CustomerEditForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [segment, setSegment] = useState<"keep" | "buyer" | "lead" | "billing">("keep");
  const [name, setName] = useState("");
  const [phoneChanges, setPhoneChanges] = useState<CustomerEditChange[]>([]);
  const [newPhone, setNewPhone] = useState(""); const [newKind, setNewKind] = useState<OtherKind>("secondary");
  const [reason, setReason] = useState("");
  const [find, setFind] = useState("");
  const [step, setStep] = useState<"edit" | "check">("edit");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let current = true;
    loadCustomerEditForm(clientCode).then((value) => { if (current) setForm(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode]);

  const changes = useMemo<CustomerEditChange[]>(() => {
    if (!form) return [];
    const list: CustomerEditChange[] = [];
    if (name.trim() && name.trim() !== form.name) list.push({ type: "name", value: name.trim() });
    for (const field of form.fields) {
      const draft = drafts[field.key];
      if (!draft) continue;
      const value = draft.value?.trim() ? draft.value.trim() : null;
      if (value === (field.value ?? null) && (!field.choose || draft.code === field.code)) continue;
      list.push({ type: "field", key: field.key, value, ...(field.choose && value ? { code: draft.code } : {}) });
    }
    if (segment === "buyer" || segment === "lead") list.push({ type: "segment", value: segment });
    if (segment === "billing") list.push({ type: "segment", value: null });
    return [...list, ...phoneChanges];
  }, [form, drafts, segment, name, phoneChanges]);
  const dirty = changes.length > 0 || reason.trim() !== "";

  // A page reload or close with unsaved changes asks first.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const close = () => { if (!dirty || window.confirm("Leave without saving your changes?")) onClose(); };

  const save = async () => {
    if (!form || saving || !changes.length) return;
    setSaving(true); setError(null);
    try {
      await saveCustomerEdits(form.client_code, form.version, changes, reason);
      onSaved();
    } catch (reason) {
      setError(errorMessage(reason)); setStep("edit");
    } finally { setSaving(false); }
  };

  const set = (key: string, draft: Draft) => setDrafts((value) => ({ ...value, [key]: draft }));
  const byCard = useMemo(() => {
    const groups = new Map<string, CustomerEditField[]>();
    const q = find.trim().toLowerCase();
    for (const field of form?.fields ?? []) {
      if (q && !field.label.toLowerCase().includes(q) && !(field.value ?? "").toLowerCase().includes(q)) continue;
      groups.set(field.card, [...(groups.get(field.card) ?? []), field]);
    }
    return [...groups.entries()];
  }, [form, find]);

  const footer = step === "edit" ? (
    <>
      <Button onClick={close} variant="ghost">Cancel</Button>
      <Button disabled={!changes.length} onClick={() => setStep("check")}>Review {changes.length || ""} change{changes.length === 1 ? "" : "s"}</Button>
    </>
  ) : (
    <>
      <Button disabled={saving} onClick={() => setStep("edit")} variant="ghost">Back to editing</Button>
      <Button disabled={saving} onClick={() => void save()}>{saving ? "Saving…" : "Save changes"}</Button>
    </>
  );

  return (
    <Drawer description="Corrections stay the customer's values even when the sheets are read again. Undo one any time from Edit history." footer={footer} onClose={close} title={step === "edit" ? "Edit profile" : "Check your changes"} width="xl">
      {error ? <div className="mb-3"><ErrorPanel message={error} /></div> : null}
      {!form && !error ? <SkeletonRows label="Loading the fields" rows={8} /> : null}
      {form && step === "check" ? (
        <div className="space-y-3">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-task-border text-xs text-task-text-muted"><th className="py-2 pr-2 font-semibold">Field</th><th className="py-2 pr-2 font-semibold">Now</th><th className="py-2 font-semibold">Corrected to</th></tr></thead>
            <tbody>{customerEditSummary(form, changes).map((row, index) => (
              <tr className="border-b border-task-border/70 align-top" key={`${row.label}:${index}`}>
                <td className="py-2 pr-2 font-medium text-task-text">{row.label}</td>
                <td className="break-words py-2 pr-2 text-task-text-muted">{row.from}</td>
                <td className="break-words py-2 font-semibold text-task-text">{row.to}</td>
              </tr>
            ))}</tbody>
          </table>
          <label className="block text-sm font-medium text-task-text">Why (optional, kept with the change)
            <textarea className="field mt-1 min-h-20" maxLength={500} onChange={(event) => setReason(event.target.value)} value={reason} />
          </label>
        </div>
      ) : null}
      {form && step === "edit" ? (
        <div className="space-y-4">
          {form.can_edit_identity ? (
            <Panel title="Name and numbers">
              <label className="block py-2 text-sm text-task-text">
                <span className="text-[13px] text-task-text-muted">Main name</span>
                <input aria-label="Main name" className="field mt-1" onChange={(event) => setName(event.target.value)} placeholder={form.name ?? ""} value={name} />
                {form.names.length > 1 ? <span className="mt-1 block text-xs text-task-text-muted">Also written as: {form.names.filter((item) => item.name !== form.name).map((item) => item.name).join(", ")}</span> : null}
              </label>
              <ul className="divide-y divide-task-border/70">
                {form.phones.map((item) => {
                  const pendingMain = phoneChanges.some((change) => change.type === "primary_phone" && change.phone === item.phone);
                  const pendingKind = phoneChanges.find((change): change is Extract<CustomerEditChange, { type: "phone_kind" }> => change.type === "phone_kind" && change.phone === item.phone);
                  return (
                    <li className="flex flex-wrap items-center gap-2 py-2" key={item.phone}>
                      <span className="min-w-0 flex-1 text-sm font-medium tabular-nums text-task-text">{formatPhone(item.phone)}</span>
                      {item.kind === "primary" ? <span className="text-xs font-semibold text-gold-secondary">Main number</span> : (
                        <>
                          <select aria-label={`Kind of ${item.phone}`} className="min-h-9 rounded-lg border border-task-border bg-task-bg px-2 text-xs"
                            onChange={(event) => setPhoneChanges((list) => [...list.filter((change) => !(change.type === "phone_kind" && change.phone === item.phone)),
                              ...(event.target.value === item.kind ? [] : [{ type: "phone_kind" as const, phone: item.phone, kind: event.target.value as OtherKind }])])}
                            value={pendingKind?.kind ?? item.kind}>
                            {OTHER_KINDS.map((kind) => <option key={kind} value={kind}>{CUSTOMER_PHONE_KIND_LABELS[kind]}</option>)}
                          </select>
                          <Button className="min-h-9 px-2 text-xs" onClick={() => setPhoneChanges((list) => [...list.filter((change) => change.type !== "primary_phone"), ...(pendingMain ? [] : [{ type: "primary_phone" as const, phone: item.phone }])])} variant={pendingMain ? "primary" : "secondary"}>
                            {pendingMain ? "Will be main" : "Make main"}
                          </Button>
                        </>
                      )}
                    </li>
                  );
                })}
                {phoneChanges.filter((change): change is Extract<CustomerEditChange, { type: "add_phone" }> => change.type === "add_phone").map((change) => (
                  <li className="flex items-center gap-2 py-2 text-sm text-task-text" key={change.phone}>
                    <span className="flex-1">{change.phone} ({CUSTOMER_PHONE_KIND_LABELS[change.kind]}) · to add</span>
                    <Button className="min-h-9 px-2 text-xs" onClick={() => setPhoneChanges((list) => list.filter((item) => item !== change))} variant="ghost">Remove</Button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 py-2">
                <input aria-label="Add a number" className="field min-h-9 max-w-[12rem]" inputMode="tel" onChange={(event) => setNewPhone(event.target.value)} placeholder="Add a number" value={newPhone} />
                <select aria-label="Kind of the new number" className="min-h-9 rounded-lg border border-task-border bg-task-bg px-2 text-xs" onChange={(event) => setNewKind(event.target.value as OtherKind)} value={newKind}>
                  {OTHER_KINDS.map((kind) => <option key={kind} value={kind}>{CUSTOMER_PHONE_KIND_LABELS[kind]}</option>)}
                </select>
                <Button className="min-h-9 px-2 text-xs" disabled={newPhone.replace(/\D/g, "").length < 10} onClick={() => { setPhoneChanges((list) => [...list, { type: "add_phone", phone: newPhone.trim(), kind: newKind }]); setNewPhone(""); }} variant="secondary">Add</Button>
              </div>
            </Panel>
          ) : null}
          <Panel title="Client or lead">
            <p className="py-2 text-xs text-task-text-muted">
              Now: <span className="font-semibold text-task-text">{customerTypeLabel(form.segment, form.probable_buyer)}</span>
              {form.segment_correction ? " (set by a person)" : " (from the billing data)"} ·
              {form.billing_purchase ? " the billing data shows a purchase" : " the billing data shows no purchase"}
              {form.buyer_marks?.length ? ` · marked as buyer in ${form.buyer_marks.join(", ")}` : ""}
            </p>
            <select aria-label="Client or lead" className="mb-2 min-h-10 w-full rounded-lg border border-task-border bg-task-bg px-2 text-sm" onChange={(event) => setSegment(event.target.value as typeof segment)} value={segment}>
              <option value="keep">Keep as it is</option>
              <option value="buyer">Client</option>
              <option value="lead">Lead</option>
              {form.segment_correction ? <option value="billing">As the billing data says</option> : null}
            </select>
          </Panel>
          <input aria-label="Find a field" className="field" onChange={(event) => setFind(event.target.value)} placeholder="Find a field" value={find} />
          {byCard.map(([card, fields]) => (
            <Panel key={card} title={card}>
              <ul className="divide-y divide-task-border/70">
                {fields.map((field) => <FieldEditor draft={drafts[field.key]} field={field} key={field.key} onChange={(draft) => set(field.key, draft)} />)}
              </ul>
            </Panel>
          ))}
        </div>
      ) : null}
    </Drawer>
  );
}

function FieldEditor({ field, draft, onChange }: { field: CustomerEditField; draft: Draft | undefined; onChange: (draft: Draft) => void }) {
  const value = draft ? draft.value : field.value;
  const changed = draft !== undefined && ((draft.value?.trim() || null) !== (field.value ?? null) || (field.choose && draft.code !== field.code));
  const id = `edit-${field.key}`;
  return (
    <li className={cn("py-2", changed && "bg-gold/5")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <label className="text-[13px] font-medium text-task-text" htmlFor={id}>{field.label}</label>
        {field.correction ? <span className="text-xs font-semibold text-gold-secondary">Corrected{field.correction.by ? ` by ${field.correction.by}` : ""}</span> : null}
      </div>
      <div className="mt-1 flex items-center gap-2">
        {field.choose ? <ValuePicker field={field} id={id} label={value} onChange={(next) => onChange(next)} />
          : field.type === "date" ? (
            <input className="field min-h-9" id={id} onChange={(event) => onChange({ value: event.target.value || null, code: null })} type="date" value={customerEditDateInput(value ?? null)} />
          ) : (
            <input className="field min-h-9" id={id} onChange={(event) => onChange({ value: event.target.value, code: null })} value={value ?? ""} />
          )}
        {value ? <Button aria-label={`Clear ${field.label}`} className="min-h-9 px-2 text-xs" onClick={() => onChange({ value: null, code: null })} variant="ghost">Clear</Button> : null}
      </div>
      {changed ? <p className="mt-1 text-xs text-task-text-muted">Now: {field.value ?? "—"}</p> : null}
      {field.sheet_value && field.sheet_value !== field.value ? <p className="mt-1 text-xs text-task-text-muted">The sheets say: {field.sheet_value}</p> : null}
    </li>
  );
}

/** A cleaned field: type to find a value of its list. */
function ValuePicker({ field, id, label, onChange }: { field: CustomerEditField; id: string; label: string | null; onChange: (draft: Draft) => void }) {
  const [text, setText] = useState("");
  const [values, setValues] = useState<CustomerEditValue[] | null>(null);
  const [open, setOpen] = useState(false);
  const request = useRef(0);
  useEffect(() => {
    if (!open) return;
    const mine = ++request.current;
    const timer = window.setTimeout(() => {
      loadCustomerEditValues(field.key, text).then((value) => { if (mine === request.current) setValues(value); }).catch(() => { if (mine === request.current) setValues([]); });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [field.key, text, open]);
  return (
    <div className="relative min-w-0 flex-1">
      <input aria-autocomplete="list" className="field min-h-9" id={id} onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        onChange={(event) => { setText(event.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder={label ?? "Choose a value"} role="combobox" aria-expanded={open} value={text} />
      {open && values ? (
        <ul className="absolute left-0 right-0 z-30 mt-1 max-h-60 overflow-auto rounded-lg border border-task-border bg-task-bg py-1 shadow-lg" role="listbox">
          {values.length === 0 ? <li className="px-3 py-2 text-xs text-task-text-muted">No value of the list matches. New values are added in Clean up data.</li> : null}
          {values.map((value) => (
            <li aria-selected={false} className="cursor-pointer px-3 py-2 text-sm hover:bg-gold/10" key={value.code}
              onMouseDown={(event) => { event.preventDefault(); onChange({ value: value.label, code: value.code }); setText(""); setOpen(false); }} role="option">
              {value.label}{value.parent ? <span className="ml-1 text-xs text-task-text-muted">({value.parent})</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** Every correction made on the page: before, after, who, when, why; undo the ones still in force. */
export function CustomerEditHistoryPanel({ clientCode, refresh, onChanged }: { clientCode: string; refresh: number; onChanged: () => void }) {
  const [history, setHistory] = useState<CustomerEditHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    loadCustomerEditHistory(clientCode).then((value) => { if (current) setHistory(value); }).catch((reason: unknown) => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [clientCode, refresh, attempt]);
  if (error && !history) return <Panel title="Edit history"><ErrorPanel message={error} onRetry={() => { setError(null); setAttempt((value) => value + 1); }} /></Panel>;
  if (!history || history.items.length === 0) return null;
  const undo = async (id: string) => {
    if (busy) return;
    setBusy(id); setError(null);
    try { await revertCustomerEdit(id, history.version); onChanged(); }
    catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(null); }
  };
  return (
    <Panel count={history.items.length} title={<span className="inline-flex items-center gap-1.5"><History aria-hidden className="h-4 w-4" />Edit history</span>}>
      {error ? <div className="py-2"><ErrorPanel message={error} /></div> : null}
      <ul className="divide-y divide-task-border/70">
        {history.items.map((item) => (
          <li className="py-2 text-sm" key={item.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <span className="font-semibold text-task-text">{item.label}</span>
              <span className="text-xs text-task-text-muted">{item.by ?? "Someone"} · {formatDateTime(item.at)}</span>
            </div>
            <p className="break-words text-task-text">
              <span className="text-task-text-muted">{item.from ?? "—"}</span> → <span className="font-medium">{item.cleared ? "Cleared" : item.to ?? "—"}</span>
            </p>
            {item.reason ? <p className="text-xs text-task-text-muted">Why: {item.reason}</p> : null}
            {item.reverted_at ? <p className="text-xs text-task-text-muted">Undone by {item.reverted_by ?? "someone"} on {formatDateTime(item.reverted_at)}</p> : null}
            {item.can_undo ? (
              <Button className="mt-1 min-h-8 px-2 text-xs" disabled={busy !== null} onClick={() => void undo(item.id)} variant="ghost">
                <Undo2 aria-hidden className="h-3.5 w-3.5" />{busy === item.id ? "Undoing…" : item.kind === "classification" ? "Let the billing data decide again" : "Use the sheet value again"}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
