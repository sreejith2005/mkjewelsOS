import { useEffect, useId, useState } from "react";
import { BadgeCheck } from "@/components/icons";
import {
  CUSTOMER_VERIFY_EXTRA_FIELDS, CUSTOMER_VERIFY_FIELD_LABELS, CUSTOMER_VERIFY_STATUS_LABELS, isCompletePhone,
  type CrmStore, type CustomerFormCheck, type CustomerVerifyCandidate, type CustomerVerifyField, type CustomerVerifyOutcome,
} from "@jewelos/core";
import { lookupCustomerForVerify } from "@jewelos/data/customers/api";
import { cn } from "@/lib/utils";
import { KeptOutTag } from "@/features/customers/KeptOutTag";

/**
 * "Verify customer (optional)" under a customer phone question (migration 0529), for people allowed to verify.
 * It names the customer who holds the number, so nobody verifies the wrong person. Two buttons, Verified and Not
 * verified; details open only after one is pressed. Nothing is recorded unless a result is chosen on purpose, and the
 * check is saved only after the form itself is saved (FormRenderer).
 */
export function CustomerVerifyInForm({ phone, value, onChange, disabled = false, store }: {
  phone: string; value: CustomerFormCheck | null; onChange: (next: CustomerFormCheck | null) => void; disabled?: boolean;
  /** The CRM to read (a call's form reads the call's CRM); the page's CRM otherwise. */
  store?: CrmStore | undefined;
}) {
  const typed = phone.trim();
  const ready = isCompletePhone(typed);
  // The candidates and the number they were looked up for: a result for an older number is never shown.
  const [lookup, setLookup] = useState<{ phone: string; found: readonly CustomerVerifyCandidate[] }>({ phone: "", found: [] });
  const [pickedId, setPickedId] = useState<string | null>(null);
  const group = useId();
  useEffect(() => {
    if (!ready) return;
    let current = true;
    const timer = window.setTimeout(() => {
      lookupCustomerForVerify(typed, store).then((list) => { if (current) setLookup({ phone: typed, found: list }); })
        .catch(() => { if (current) setLookup({ phone: typed, found: [] }); });
    }, 400);
    return () => { current = false; window.clearTimeout(timer); };
  }, [typed, ready, store]);
  const found = ready && lookup.phone === typed ? lookup.found : [];
  const chosen = found.length === 1 ? found[0]! : found.find((item) => item.client_id === pickedId) ?? null;

  // A check belongs to the customer and number it was chosen for: another number or customer clears it.
  useEffect(() => {
    if (value && !(chosen && chosen.client_id === value.clientId && chosen.phone === value.phone)) onChange(null);
  }, [chosen, onChange, value]);

  if (!found.length) return null;
  return (
    <fieldset className="mt-3 rounded-lg border border-task-border bg-task-bg p-3" data-testid="customer-verify" disabled={disabled}>
      <legend className="flex items-center gap-1.5 px-1 text-[13px] font-semibold text-task-text"><BadgeCheck aria-hidden className="h-4 w-4 text-success" />Verify customer (optional)</legend>
      {found.length > 1 ? (
        <div className="mb-2 grid gap-1.5" role="radiogroup" aria-label="Customer you spoke to">
          {found.map((item) => (
            <label className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm text-task-text", chosen?.client_id === item.client_id ? "border-gold" : "border-task-border")} key={item.client_id}>
              {/* Choosing the customer is not a check: the result is still asked for. */}
              <input checked={chosen?.client_id === item.client_id} className="h-4 w-4" name={`${group}-customer`} onChange={() => { setPickedId(item.client_id); onChange(null); }} type="radio" />
              <Candidate item={item} />
            </label>
          ))}
        </div>
      ) : chosen ? <div className="mb-2 text-sm text-task-text"><Candidate item={chosen} /></div> : null}
      {chosen ? <VerifyChoice candidate={chosen} group={group} key={`${chosen.client_id}|${chosen.phone}`} onChange={onChange} value={value} /> : null}
    </fieldset>
  );
}

type Choice = null | { kind: "verified"; numberOnly: boolean } | { kind: "not_verified"; reason: "needs_check" | "wrong_number" | null };

/** The two buttons and, once one is pressed, only what that answer needs. Starts empty for every customer and number. */
function VerifyChoice({ candidate, group, value, onChange }: {
  candidate: CustomerVerifyCandidate; group: string; value: CustomerFormCheck | null; onChange: (next: CustomerFormCheck | null) => void;
}) {
  const [choice, setChoice] = useState<Choice>(null);
  const [fields, setFields] = useState<readonly CustomerVerifyField[]>([]);
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);

  const emit = (next: Choice, nextFields: readonly CustomerVerifyField[], nextNote: string) => {
    const outcome: CustomerVerifyOutcome | null = next?.kind === "verified" ? (next.numberOnly ? "partial" : "confirmed") : next?.kind === "not_verified" ? next.reason : null;
    // Extra details count only with a positive result; "Not verified" without a reason records nothing.
    onChange(outcome ? { clientId: candidate.client_id, phone: candidate.phone, outcome, fields: next?.kind === "verified" ? nextFields : [], note: nextNote } : null);
  };
  const choose = (next: Choice) => {
    const keepFields = next?.kind === "verified" ? fields : [];
    setChoice(next); setFields(keepFields);
    if (!next) { setNote(""); setNoteOpen(false); }
    emit(next, keepFields, next ? note : "");
  };
  const toggleField = (field: CustomerVerifyField, on: boolean) => {
    const next = on ? [...fields, field] : fields.filter((item) => item !== field);
    setFields(next); emit(choice, next, note);
  };
  const pressed = (kind: "verified" | "not_verified") => choice?.kind === kind;
  const button = "min-h-11 flex-1 rounded-lg border px-3 text-sm font-semibold transition";

  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <button aria-describedby={`${group}-verified-hint`} aria-pressed={pressed("verified")} className={cn(button, pressed("verified") ? "border-success bg-tint-green text-tint-green-ink" : "border-task-border text-task-text")}
          onClick={() => choose(pressed("verified") ? null : { kind: "verified", numberOnly: false })} type="button">Verified</button>
        <button aria-pressed={pressed("not_verified")} className={cn(button, pressed("not_verified") ? "border-gold bg-gold/10 text-task-text" : "border-task-border text-task-text")}
          onClick={() => choose(pressed("not_verified") ? null : { kind: "not_verified", reason: null })} type="button">Not verified</button>
      </div>
      <span className="sr-only" id={`${group}-verified-hint`}>Name and number confirmed</span>

      {choice?.kind === "verified" ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="What you confirmed">
            {([[false, "Name & number confirmed"], [true, "Number only"]] as const).map(([numberOnly, label]) => (
              <label className={cn("flex min-h-10 items-center gap-2 rounded-full border px-3 text-sm text-task-text", choice.numberOnly === numberOnly ? "border-gold" : "border-task-border")} key={label}>
                <input checked={choice.numberOnly === numberOnly} className="h-4 w-4" name={`${group}-confirmed`} onChange={() => choose({ kind: "verified", numberOnly })} type="radio" />{label}
              </label>
            ))}
          </div>
          <details className="rounded-lg border border-task-border px-3 py-1.5">
            <summary className="flex min-h-9 cursor-pointer items-center text-sm text-task-text">Other details confirmed (optional){fields.length ? ` · ${fields.length}` : ""}</summary>
            <div className="flex flex-wrap gap-1.5 pb-1.5 pt-1">
              {CUSTOMER_VERIFY_EXTRA_FIELDS.map((field) => (
                <label className="flex min-h-10 items-center gap-2 rounded-lg border border-task-border px-3 text-sm text-task-text" key={field}>
                  <input checked={fields.includes(field)} className="h-4 w-4" onChange={(event) => toggleField(field, event.target.checked)} type="checkbox" />
                  {CUSTOMER_VERIFY_FIELD_LABELS[field]}
                </label>
              ))}
            </div>
          </details>
        </div>
      ) : null}

      {choice?.kind === "not_verified" ? (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Why not verified">
          {([["needs_check", "Could not confirm"], ["wrong_number", "Wrong number"]] as const).map(([reason, label]) => (
            <label className={cn("flex min-h-10 items-center gap-2 rounded-full border px-3 text-sm text-task-text", choice.reason === reason ? "border-gold" : "border-task-border")} key={reason}>
              <input checked={choice.reason === reason} className="h-4 w-4" name={`${group}-reason`} onChange={() => choose({ kind: "not_verified", reason })} type="radio" />{label}
            </label>
          ))}
        </div>
      ) : null}

      {choice ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          {noteOpen ? null : <button className="min-h-9 font-semibold text-gold-secondary" onClick={() => setNoteOpen(true)} type="button">Add note</button>}
          <button className="min-h-9 font-semibold text-task-text-muted" onClick={() => choose(null)} type="button">Clear</button>
          {value?.outcome === "wrong_number" && candidate.status && candidate.status !== "wrong_number" ? <span className="text-task-overdue">This number will be marked wrong for {candidate.name ?? "this customer"}.</span> : null}
        </div>
      ) : null}
      {choice && noteOpen ? <input aria-label="Note for the check (optional)" className="field min-h-10" maxLength={500} onChange={(event) => { setNote(event.target.value); emit(choice, fields, event.target.value); }} placeholder="Note (optional)" value={note} /> : null}
    </div>
  );
}

function Candidate({ item }: { item: CustomerVerifyCandidate }) {
  return (
    <span className="min-w-0">
      <span className="font-semibold">{item.name ?? "No name"}</span>
      <span className="text-task-text-muted"> · {item.client_code}{item.franchise ? ` · ${item.franchise}` : ""}</span>
      {item.status ? <span className="ml-1.5 text-xs font-semibold text-success">{CUSTOMER_VERIFY_STATUS_LABELS[item.status]}</span> : null}
      <KeptOutTag className="ml-1.5" code={item.client_code} />
      {item.other_names.length ? <span className="block text-xs text-task-text-muted">Also written as {item.other_names.join(", ")}</span> : null}
    </span>
  );
}
