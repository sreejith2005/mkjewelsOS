import { useEffect, useState } from "react";
import { BadgeCheck } from "@/components/icons";
import {
  CUSTOMER_VERIFY_EXTRA_FIELDS, CUSTOMER_VERIFY_FIELD_LABELS, CUSTOMER_VERIFY_OUTCOME_HINTS, CUSTOMER_VERIFY_OUTCOME_LABELS, CUSTOMER_VERIFY_OUTCOMES,
  CUSTOMER_VERIFY_STATUS_LABELS, isCompletePhone,
  type CustomerFormCheck, type CustomerVerifyCandidate, type CustomerVerifyField, type CustomerVerifyOutcome,
} from "@jewelos/core";
import { lookupCustomerForVerify } from "@jewelos/data/customers/api";
import { cn } from "@/lib/utils";

/**
 * "Verify this customer" under a customer phone question (migration 0529), for
 * people allowed to verify. It names the customer who holds the number, so
 * nobody verifies the wrong person, and the check is saved after the form.
 * Optional: leaving it on "Not now" records nothing.
 */
export function CustomerVerifyInForm({ phone, value, onChange, disabled = false }: {
  phone: string; value: CustomerFormCheck | null; onChange: (next: CustomerFormCheck | null) => void; disabled?: boolean;
}) {
  const [found, setFound] = useState<readonly CustomerVerifyCandidate[]>([]);
  const ready = isCompletePhone(phone.trim());
  useEffect(() => {
    if (!ready) { setFound([]); return; }
    let current = true;
    const timer = window.setTimeout(() => {
      lookupCustomerForVerify(phone.trim()).then((list) => { if (current) setFound(list); }).catch(() => { if (current) setFound([]); });
    }, 400);
    return () => { current = false; window.clearTimeout(timer); };
  }, [phone, ready]);
  // A check belongs to the number it was chosen for: a changed number clears it.
  useEffect(() => {
    if (value && !found.some((item) => item.client_id === value.clientId && item.phone === value.phone)) onChange(null);
  }, [found, onChange, value]);

  if (!found.length) return null;
  const chosen = found.find((item) => item.client_id === value?.clientId) ?? (found.length === 1 ? found[0]! : null);
  const pick = (client: CustomerVerifyCandidate, outcome: CustomerVerifyOutcome | null) =>
    onChange(outcome ? { clientId: client.client_id, phone: client.phone, outcome, fields: value?.clientId === client.client_id ? value.fields : [], note: value?.note ?? "" } : null);
  const confirms = value?.outcome === "confirmed" || value?.outcome === "partial";

  return (
    <fieldset className="mt-3 rounded-lg border border-task-border bg-task-bg p-3" disabled={disabled}>
      <legend className="flex items-center gap-1.5 px-1 text-[13px] font-semibold text-task-text"><BadgeCheck aria-hidden className="h-4 w-4 text-success" />Verify this customer (optional)</legend>
      {found.length > 1 ? (
        <div className="mb-2 grid gap-1.5">
          <p className="text-xs text-task-text-muted">This number belongs to {found.length} customers. Choose the one you spoke to.</p>
          {found.map((item) => (
            <label className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm text-task-text", chosen?.client_id === item.client_id ? "border-gold" : "border-task-border")} key={item.client_id}>
              <input checked={chosen?.client_id === item.client_id} className="h-4 w-4" name={`verify-client-${phone}`} onChange={() => onChange({ clientId: item.client_id, phone: item.phone, outcome: value?.outcome ?? "confirmed", fields: [], note: value?.note ?? "" })} type="radio" />
              <Candidate item={item} />
            </label>
          ))}
        </div>
      ) : chosen ? <div className="mb-2 text-sm text-task-text"><Candidate item={chosen} /></div> : null}
      {chosen ? (
        <>
          <div className="grid gap-1.5 sm:grid-cols-2">
            <label className={cn("flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm text-task-text", !value ? "border-gold" : "border-task-border")}>
              <input checked={!value} className="h-4 w-4" name={`verify-outcome-${phone}`} onChange={() => pick(chosen, null)} type="radio" />Not now
            </label>
            {CUSTOMER_VERIFY_OUTCOMES.map((key) => (
              <label className={cn("flex min-h-11 items-start gap-2 rounded-lg border px-3 py-2 text-sm text-task-text", value?.outcome === key ? "border-gold" : "border-task-border")} key={key} title={CUSTOMER_VERIFY_OUTCOME_HINTS[key]}>
                <input checked={value?.outcome === key} className="mt-0.5 h-4 w-4" name={`verify-outcome-${phone}`} onChange={() => pick(chosen, key)} type="radio" />
                {CUSTOMER_VERIFY_OUTCOME_LABELS[key]}
              </label>
            ))}
          </div>
          {value && confirms ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {CUSTOMER_VERIFY_EXTRA_FIELDS.map((field) => (
                <label className="flex min-h-10 items-center gap-2 rounded-lg border border-task-border px-3 text-sm text-task-text" key={field}>
                  <input checked={value.fields.includes(field)} className="h-4 w-4" onChange={(event) => onChange({ ...value, fields: event.target.checked ? [...value.fields, field] : value.fields.filter((item): item is CustomerVerifyField => item !== field) })} type="checkbox" />
                  {CUSTOMER_VERIFY_FIELD_LABELS[field]} confirmed
                </label>
              ))}
            </div>
          ) : null}
          {value ? <input aria-label="Note for the check (optional)" className="field mt-2 min-h-10" maxLength={500} onChange={(event) => onChange({ ...value, note: event.target.value })} placeholder="Note for the check (optional)" value={value.note} /> : null}
          <p className="mt-1.5 text-xs text-task-text-muted">Saved with the form. Only this number is marked.</p>
        </>
      ) : null}
    </fieldset>
  );
}

function Candidate({ item }: { item: CustomerVerifyCandidate }) {
  return (
    <span className="min-w-0">
      <span className="font-semibold">{item.name ?? "No name"}</span>
      <span className="text-task-text-muted"> · {item.client_code}{item.franchise ? ` · ${item.franchise}` : ""}</span>
      {item.status ? <span className="ml-1.5 text-xs font-semibold text-success">{CUSTOMER_VERIFY_STATUS_LABELS[item.status]}</span> : null}
      {item.other_names.length ? <span className="block text-xs text-task-text-muted">Also written as {item.other_names.join(", ")}</span> : null}
    </span>
  );
}
