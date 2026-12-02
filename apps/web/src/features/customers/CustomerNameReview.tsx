import { useCallback, useEffect, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import { decideCustomerName, loadCustomerNameReview, type CustomerNameReason, type CustomerNameReview, type CustomerNameReviewItem } from "./api";

/** Why a name is listed, in plain words. */
export const NAME_REASON_TEXT: Record<CustomerNameReason, string> = {
  two_people: "Two people?",
  address_or_shop: "Address or shop in the name",
  digits: "Numbers in the name",
  symbols: "Symbols in the name",
  too_long: "More than four words",
  other_script: "Another script",
  nothing_left: "Not a name",
};
const REASONS = Object.keys(NAME_REASON_TEXT) as CustomerNameReason[];
const n = (value: number | undefined) => (value ?? 0).toLocaleString("en-IN");

/**
 * Names to check (migration 0484). Rules already removed dates, INSTA /
 * WALK-IN and repeated names; what is listed here was not changed because a
 * person should look: keep it as written or write the right name, which
 * becomes the main name (what was written is kept).
 */
export function CustomerNameReview({ onOpenClient }: { onOpenClient?: ((code: string) => void) | undefined }) {
  const [reason, setReason] = useState<CustomerNameReason | null>(null);
  const [data, setData] = useState<CustomerNameReview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await loadCustomerNameReview(reason)); setFailure(null); } catch (caught) { setFailure(errorMessage(caught)); }
  }, [reason]);
  useEffect(() => { void load(); }, [load]);
  const decide = async (item: CustomerNameReviewItem, name: string | null) => {
    setBusy(item.id); setFailure(null);
    try { await decideCustomerName(item.id, name); await load(); } catch (caught) { setFailure(errorMessage(caught)); } finally { setBusy(null); }
  };
  const total = REASONS.reduce((sum, key) => sum + (data?.reasons[key] ?? 0), 0);
  return (
    <div>
      <p className="mb-3 text-sm text-task-text-muted">
        {data ? `${n(data.tidied)} names already fixed by rules (dates, INSTA, WALK-IN and repeated names removed). ` : ""}
        These were not changed: check each one. What was written is always kept.
      </p>
      <div className="mb-3 flex flex-wrap gap-2">
        <button className={chip(reason === null)} onClick={() => setReason(null)} type="button">All ({n(total)})</button>
        {REASONS.filter((key) => data?.reasons[key]).map((key) => (
          <button className={chip(reason === key)} key={key} onClick={() => setReason(key)} type="button">{NAME_REASON_TEXT[key]} ({n(data?.reasons[key])})</button>
        ))}
      </div>
      {failure ? <div className="mb-2"><Notice tone="danger">{failure}</Notice></div> : null}
      {!data && !failure ? <p className="text-task-text-muted">Loading…</p> : null}
      {data && !data.items.length ? <p className="text-task-text-muted">No names to check.</p> : null}
      <ul className="space-y-2">
        {data?.items.map((item) => <NameRow busy={busy === item.id} item={item} key={item.id} onDecide={(name) => void decide(item, name)} onOpenClient={onOpenClient} />)}
      </ul>
    </div>
  );
}

function chip(active: boolean): string {
  return cn("min-h-9 rounded-full border px-3 text-sm", active ? "border-gold bg-gold/15 text-task-text" : "border-task-border text-task-text-muted hover:border-gold/50");
}

function NameRow({ item, busy, onDecide, onOpenClient }: {
  item: CustomerNameReviewItem; busy: boolean; onDecide: (name: string | null) => void; onOpenClient?: ((code: string) => void) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.suggestion ?? item.name);
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-semibold text-task-text">{item.name}</span>
        <span className="text-sm text-task-text-muted">{NAME_REASON_TEXT[item.reason]}</span>
      </div>
      <p className="text-xs text-task-text-muted">
        {onOpenClient ? <button className="underline" onClick={() => onOpenClient(item.client_code)} type="button">{item.client_code}</button> : item.client_code}
        {item.other_names.length ? ` · also written: ${item.other_names.join(", ")}` : ""}
      </p>
      {editing ? (
        <form className="mt-2 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) onDecide(text.trim()); }}>
          <input aria-label="Name" className="min-h-10 flex-1 rounded-lg border border-task-border bg-task-bg px-3 text-task-text" onChange={(event) => setText(event.target.value)} value={text} />
          <Button disabled={busy || !text.trim()} type="submit">Save name</Button>
          <Button disabled={busy} onClick={() => setEditing(false)} type="button" variant="ghost">Cancel</Button>
        </form>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          {item.suggestion ? <Button disabled={busy} onClick={() => onDecide(item.suggestion)}><Check aria-hidden className="h-4 w-4" />Use "{item.suggestion}"</Button> : null}
          <Button disabled={busy} onClick={() => onDecide(null)} variant="secondary">Keep as written</Button>
          <Button disabled={busy} onClick={() => setEditing(true)} variant="ghost"><Pencil aria-hidden className="h-4 w-4" />Edit</Button>
        </div>
      )}
    </li>
  );
}
