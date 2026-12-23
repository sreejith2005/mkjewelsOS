import { useState } from "react";
import { BadgeCheck, CircleAlert, CircleHelp, PhoneOff } from "@/components/icons";
import { Button } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CUSTOMER_NOT_VERIFIED_LABEL, CUSTOMER_VERIFY_EXTRA_FIELDS, CUSTOMER_VERIFY_FIELD_LABELS, CUSTOMER_VERIFY_OUTCOME_HINTS, CUSTOMER_VERIFY_OUTCOME_LABELS,
  CUSTOMER_VERIFY_OUTCOMES, CUSTOMER_VERIFY_STATUS_LABELS, customerVerificationSource, customerVerifyFields, formatPhone,
  type CustomerVerification, type CustomerVerifyField, type CustomerVerifyOutcome, type CustomerVerifyStatus,
} from "@jewelos/core";
import { verifyCustomer, withdrawCustomerVerification } from "./api";
import { invalidateSharedListFilters } from "./crmSession";
import { Disclosure, Panel, Pill, type PillTone } from "./crmUi";
import { formatDate, formatDateTime } from "./format";

const STATUS_TONE: Record<CustomerVerifyStatus, PillTone> = { verified: "success", partial: "success", needs_check: "warning", wrong_number: "danger" };
const OUTCOME_TONE: Record<CustomerVerifyOutcome, PillTone> = { confirmed: "success", partial: "success", needs_check: "warning", wrong_number: "danger" };
const OUTCOME_SHORT: Record<CustomerVerifyOutcome, string> = { confirmed: "Verified", partial: "Number verified", needs_check: "Needs checking", wrong_number: "Wrong number" };

function StatusIcon({ status }: { status: CustomerVerifyStatus | CustomerVerifyOutcome }) {
  if (status === "verified" || status === "confirmed" || status === "partial") return <BadgeCheck />;
  if (status === "wrong_number") return <PhoneOff />;
  return <CircleHelp />;
}

/**
 * A customer's verification as a short word. Nobody having checked shows
 * nothing (or a quiet "Not verified yet" where asked): it is not an error.
 */
export function VerificationBadge({ status, showUnchecked = false, className = "" }: { status: CustomerVerifyStatus | null | undefined; showUnchecked?: boolean; className?: string }) {
  if (!status) return showUnchecked ? <Pill className={className} tone="muted">{CUSTOMER_NOT_VERIFIED_LABEL}</Pill> : null;
  return <Pill className={className} icon={<StatusIcon status={status} />} tone={STATUS_TONE[status]}>{CUSTOMER_VERIFY_STATUS_LABELS[status]}</Pill>;
}

/** Verified, by number, with the checks behind it and a way to record one (customers.verify). */
export function CustomerVerificationPanel({ clientId, phones, value, onChange }: {
  clientId: string;
  phones: readonly Readonly<{ phone: string; kind: string }>[];
  value: CustomerVerification;
  onChange: (next: CustomerVerification) => void;
}) {
  const [open, setOpen] = useState(false);
  const byPhone = new Map(value.phones.map((item) => [item.phone, item]));
  const active = value.evidence.filter((item) => !item.withdrawn_at);
  return (
    <Panel action={value.can_verify && !open ? <Button className="min-h-9" onClick={() => setOpen(true)} variant="secondary">Record a check</Button> : undefined} id="customer-verification" title="Verified">
      <div className="space-y-3 py-2">
        <p className="flex flex-wrap items-center gap-2 text-sm text-task-text">
          <VerificationBadge showUnchecked status={value.status} />
          {value.status === "verified" || value.status === "partial"
            ? <span className="text-task-text-muted">Last confirmed {formatDate(value.verified_at)}</span>
            : !value.status ? <span className="text-task-text-muted">Nobody has checked this customer. That does not mean the details are wrong.</span> : null}
        </p>
        {phones.length ? (
          <ul className="divide-y divide-task-border rounded-lg border border-task-border">
            {phones.map((item) => {
              const check = byPhone.get(item.phone);
              return (
                <li className="flex min-h-11 items-center justify-between gap-3 px-3 py-2" key={item.phone}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium tabular-nums text-task-text">{formatPhone(item.phone)}</span>
                    <span className="block text-xs text-task-text-muted">{item.kind === "primary" ? "Mobile" : item.kind === "billing" ? "Billing phone" : item.kind === "whatsapp" ? "WhatsApp" : "Other phone"}</span>
                  </span>
                  {check
                    ? <Pill icon={<StatusIcon status={check.outcome} />} title={`${check.method === "trusted_source" ? "Trusted sheet" : "Staff check"}, ${formatDate(check.at)}`} tone={OUTCOME_TONE[check.outcome]}>{OUTCOME_SHORT[check.outcome]}</Pill>
                    : <Pill tone="muted">Not checked</Pill>}
                </li>
              );
            })}
          </ul>
        ) : null}
        {open ? <VerifyForm clientId={clientId} onCancel={() => setOpen(false)} onSaved={(next) => { onChange(next); setOpen(false); invalidateSharedListFilters(); }} phones={phones} /> : null}
        {value.evidence.length ? (
          <Disclosure count={value.evidence_total} defaultOpen={active.length > 0 && active.length <= 3} title="Why: the checks">
            <ul className="space-y-2 py-1">
              {value.evidence.map((item) => <EvidenceRow item={item} key={item.id} onChange={onChange} />)}
            </ul>
            {value.evidence_total > value.evidence.length ? <p className="pb-2 text-xs text-task-text-muted">The latest {value.evidence.length} of {value.evidence_total} are shown.</p> : null}
          </Disclosure>
        ) : null}
      </div>
    </Panel>
  );
}

function EvidenceRow({ item, onChange }: { item: CustomerVerification["evidence"][number]; onChange: (next: CustomerVerification) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const withdrawn = Boolean(item.withdrawn_at);
  const confirmed = item.fields.filter((field) => field in CUSTOMER_VERIFY_FIELD_LABELS).map((field) => CUSTOMER_VERIFY_FIELD_LABELS[field as CustomerVerifyField]);
  const withdraw = async () => {
    setSaving(true); setFailure(null);
    try { onChange(await withdrawCustomerVerification(item.id, null)); invalidateSharedListFilters(); }
    catch (reason) { setFailure(errorMessage(reason)); setSaving(false); }
  };
  return (
    <li className={cn("rounded-lg border border-task-border px-3 py-2 text-sm", withdrawn && "opacity-60")}>
      <div className="flex flex-wrap items-center gap-2">
        <Pill icon={<StatusIcon status={item.outcome} />} tone={withdrawn ? "muted" : OUTCOME_TONE[item.outcome]}>{CUSTOMER_VERIFY_OUTCOME_LABELS[item.outcome]}</Pill>
        {item.phone ? <span className="tabular-nums text-task-text">{formatPhone(item.phone)}</span> : null}
        <span className="ml-auto text-xs text-task-text-muted">{formatDateTime(item.at)}</span>
      </div>
      <p className="mt-1 text-xs text-task-text-muted">{customerVerificationSource(item)}{confirmed.length ? ` · Confirmed: ${confirmed.join(", ")}` : ""}</p>
      {item.note ? <p className="mt-1 text-[13px] text-task-text">{item.note}</p> : null}
      {withdrawn ? <p className="mt-1 text-xs text-task-text-muted">Withdrawn {formatDate(item.withdrawn_at)}{item.withdrawn_reason ? `: ${item.withdrawn_reason}` : ""}</p> : null}
      {item.can_withdraw ? (
        confirming ? (
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-xs text-task-text">Withdraw this check? It stays in the history.</span>
            <Button className="min-h-8 px-3 text-xs" disabled={saving} onClick={() => void withdraw()} variant="danger">Withdraw</Button>
            <Button className="min-h-8 px-3 text-xs" disabled={saving} onClick={() => setConfirming(false)} variant="ghost">Keep</Button>
          </span>
        ) : <button className="mt-1 text-xs font-semibold text-gold-secondary hover:underline" onClick={() => setConfirming(true)} type="button">Withdraw</button>
      ) : null}
      {failure ? <p className="mt-1 text-xs text-danger">{failure}</p> : null}
    </li>
  );
}

function VerifyForm({ clientId, phones, onSaved, onCancel }: {
  clientId: string; phones: readonly Readonly<{ phone: string; kind: string }>[]; onSaved: (next: CustomerVerification) => void; onCancel: () => void;
}) {
  const [phone, setPhone] = useState<string | null>(() => phones.find((item) => item.kind === "primary")?.phone ?? phones[0]?.phone ?? null);
  const [outcome, setOutcome] = useState<CustomerVerifyOutcome | null>(null);
  const [ticks, setTicks] = useState<CustomerVerifyField[]>([]);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const confirmsSomething = outcome === "confirmed" || outcome === "partial";
  const recorded = outcome ? customerVerifyFields(outcome, ticks, phone !== null) : [];
  const save = async () => {
    if (!outcome || saving) return;
    setSaving(true); setFailure(null);
    try { onSaved(await verifyCustomer(clientId, phone, outcome, confirmsSomething ? ticks : [], note.trim() || null)); }
    catch (reason) { setFailure(errorMessage(reason)); setSaving(false); }
  };
  return (
    <form className="space-y-3 rounded-lg border border-gold/40 bg-gold/5 p-3" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      {phones.length > 1 ? (
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-task-text">Number you checked</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {phones.map((item) => (
              <label className="flex min-h-11 items-center gap-2 rounded-lg border border-task-border bg-task-bg px-3 text-sm tabular-nums text-task-text" key={item.phone}>
                <input checked={phone === item.phone} className="h-4 w-4" name="verify-phone" onChange={() => setPhone(item.phone)} type="radio" />
                {formatPhone(item.phone)}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-task-text-muted">Only this number is marked. Check each number on its own.</p>
        </fieldset>
      ) : phone ? <p className="text-sm text-task-text">Number: <span className="font-semibold tabular-nums">{formatPhone(phone)}</span></p> : null}
      <fieldset>
        <legend className="mb-1 text-[13px] font-semibold text-task-text">What did you find?</legend>
        <div className="grid gap-1.5">
          {CUSTOMER_VERIFY_OUTCOMES.map((key) => (
            <label className={cn("flex min-h-11 items-start gap-2 rounded-lg border bg-task-bg px-3 py-2 text-sm text-task-text", outcome === key ? "border-gold" : "border-task-border")} key={key}>
              <input checked={outcome === key} className="mt-0.5 h-4 w-4" disabled={key === "wrong_number" && !phone} name="verify-outcome" onChange={() => setOutcome(key)} type="radio" />
              <span><span className="block font-semibold">{CUSTOMER_VERIFY_OUTCOME_LABELS[key]}</span><span className="block text-xs text-task-text-muted">{CUSTOMER_VERIFY_OUTCOME_HINTS[key]}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {confirmsSomething ? (
        <fieldset>
          <legend className="mb-1 text-[13px] font-semibold text-task-text">Also confirmed on this call (optional)</legend>
          <div className="flex flex-wrap gap-1.5">
            {CUSTOMER_VERIFY_EXTRA_FIELDS.map((field) => (
              <label className="flex min-h-10 items-center gap-2 rounded-lg border border-task-border bg-task-bg px-3 text-sm text-task-text" key={field}>
                <input checked={ticks.includes(field)} className="h-4 w-4" onChange={(event) => setTicks((current) => event.target.checked ? [...current, field] : current.filter((item) => item !== field))} type="checkbox" />
                {CUSTOMER_VERIFY_FIELD_LABELS[field]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      <label className="block">
        <span className="mb-1 block text-[13px] font-semibold text-task-text">Note (optional)</span>
        <textarea className="field min-h-16" maxLength={500} onChange={(event) => setNote(event.target.value)} value={note} />
      </label>
      {outcome ? (
        <p className="text-xs text-task-text-muted">
          {recorded.length ? `Recorded as confirmed: ${recorded.map((field) => CUSTOMER_VERIFY_FIELD_LABELS[field]).join(", ")}.` : "Nothing is recorded as confirmed."}
        </p>
      ) : null}
      {failure ? <p className="flex items-center gap-1.5 text-sm text-danger"><CircleAlert aria-hidden className="h-4 w-4" />{failure}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={!outcome || saving} type="submit">{saving ? "Saving…" : "Save check"}</Button>
        <Button disabled={saving} onClick={onCancel} type="button" variant="ghost">Cancel</Button>
      </div>
    </form>
  );
}
