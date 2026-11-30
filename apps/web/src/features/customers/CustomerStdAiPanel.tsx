import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  askCustomerStdAi, loadCustomerStdAiSuggestions, reviewCustomerStdAi,
  type CustomerStdAiOutput, type CustomerStdAiSuggestion, type CustomerStdAiSuggestions, type CustomerStdField, type CustomerStdOverview,
} from "./api";

const STATUS_TEXT: Record<string, string> = {
  missing: "Not given (left empty)",
  invalid: "Not a real value",
  ambiguous: "Unclear, a person has to decide",
  other: "Belongs to another field",
};
const FIELD_TEXT: Record<string, string> = { city: "City", state: "State", country: "Country", district: "District", locality: "Area" };

/** What a suggestion means, in words ("Mumbai, Maharashtra, India", "New area: Sion, in Mumbai, ..."). */
export function stdAiMeaning(output: CustomerStdAiOutput, ownField: string): string {
  const moves = FIELD_TEXT[output.field] && output.field !== ownField ? ` (goes to ${FIELD_TEXT[output.field]})` : "";
  if (output.value) return `${output.value.path ?? output.value.label}${moves}`;
  if (output.create) {
    const kind = output.create.kind === "locality" ? "area" : output.create.kind ?? "value";
    return `New ${kind}: ${output.create.label}${output.parent ? `, in ${output.parent.path ?? output.parent.label}` : ""}${moves}`;
  }
  return STATUS_TEXT[output.status ?? ""] ?? "Unclear";
}

type Can = CustomerStdOverview["can"];

/**
 * AI suggestions (migration 0462, owner 2026-11-30): the AI reads the open
 * spellings of this field and suggests what each means; nothing changes until
 * a person approves. Sure ones (90% and above) can be approved together.
 */
export function CustomerStdAiPanel({ field, can, onChanged }: { field: CustomerStdField; can: Can; onChanged: () => void }) {
  const [data, setData] = useState<CustomerStdAiSuggestions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);
  const ownField = field.key;

  const load = useCallback(async () => {
    try { setData(await loadCustomerStdAiSuggestions(field.key)); } catch (reason) { setError(errorMessage(reason)); }
  }, [field.key]);
  useEffect(() => { void load(); return () => { stop.current = true; }; }, [load]);

  const ask = async () => {
    stop.current = false; setError(null); setNotice(null);
    let made = 0;
    try {
      for (let round = 0; round < 25 && !stop.current; round += 1) {
        setAsking(made ? `${made.toLocaleString("en-IN")} suggestions so far…` : "The AI is reading the spellings…");
        const result = await askCustomerStdAi(field.key);
        made += result.proposed;
        await load();
        if (result.done) break;
        setAsking(`${made.toLocaleString("en-IN")} suggestions so far, about ${result.left.toLocaleString("en-IN")} spellings left…`);
      }
      setNotice(made ? `The AI made ${made.toLocaleString("en-IN")} suggestions. Approve them below.` : "Nothing new to suggest: every open spelling has been read in the last week.");
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setAsking(null);
    }
  };

  const review = async (ids: readonly string[], approve: boolean) => {
    if (!ids.length) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await reviewCustomerStdAi(ids, approve);
      const why = Object.keys(result.why_skipped ?? {});
      setNotice(`${approve ? "Approved" : "Rejected"} ${result.done.toLocaleString("en-IN")}.${approve && result.done ? " Customers update in the next few minutes." : ""}${result.skipped ? ` ${result.skipped} not done${why.length ? `: ${why.join("; ")}` : ""}.` : ""}`);
      await load();
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const canAsk = can.suggest || can.approve;
  if (!data && !error) return null;
  return (
    <section aria-label="AI suggestions" className="mb-3 rounded-2xl border border-gold/50 bg-gold/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-task-text"><Sparkles aria-hidden className="h-4 w-4 text-gold" />AI suggestions</h3>
          <p className="text-sm text-task-text-muted">
            The AI reads each spelling (never names or numbers) and suggests what it means. Nothing changes until you approve.
          </p>
        </div>
        {canAsk ? (
          asking ? <Button onClick={() => { stop.current = true; }} variant="secondary">Stop</Button>
            : <Button disabled={busy} onClick={() => void ask()}><Sparkles aria-hidden className="h-4 w-4" />Ask AI to suggest</Button>
        ) : null}
      </div>
      {asking ? <p aria-live="polite" className="mt-2 text-sm text-task-text">{asking}</p> : null}
      {error ? <div className="mt-2"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
      {data && data.total ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-sm text-task-text">
              {data.total.toLocaleString("en-IN")} waiting: {data.sure.toLocaleString("en-IN")} sure, {data.check.toLocaleString("en-IN")} to check.
            </p>
            {can.approve && data.sure ? (
              <Button disabled={busy || Boolean(asking)} onClick={() => void review(data.sure_ids, true)}>
                <Check aria-hidden className="h-4 w-4" />Approve all {data.sure_ids.length.toLocaleString("en-IN")} sure ones
              </Button>
            ) : null}
          </div>
          <ul className="mt-3 space-y-2">
            {data.items.map((item) => <Suggestion busy={busy} canApprove={can.approve} item={item} key={item.id} onReview={(approve) => void review([item.id], approve)} ownField={ownField} />)}
          </ul>
          {data.shown > data.items.length ? <p className="mt-2 text-xs text-task-text-muted">Showing the first {data.items.length}; approve or reject these to see more.</p> : null}
        </>
      ) : data ? <p className="mt-2 text-sm text-task-text-muted">No suggestions waiting.</p> : null}
    </section>
  );
}

function Suggestion({ item, ownField, canApprove, busy, onReview }: {
  item: CustomerStdAiSuggestion; ownField: string; canApprove: boolean; busy: boolean; onReview: (approve: boolean) => void;
}) {
  const percent = Math.round(item.confidence * 100);
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-task-text">
            {item.examples.length ? item.examples.slice(0, 2).map((example) => `"${example}"`).join(" · ") : `"${item.input_key}"`}
            <span className="font-normal text-task-text-muted"> → </span>
            {item.outputs.map((output) => stdAiMeaning(output, ownField)).join("; ")}
          </p>
          <p className="text-xs text-task-text-muted">
            {item.customers.toLocaleString("en-IN")} customers
            {item.reason ? ` · ${item.reason}` : ""}
          </p>
        </div>
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", percent >= 90 ? "bg-gold/20 text-task-text" : "bg-task-border text-task-text-muted")}>{percent}% sure</span>
        {canApprove ? (
          <span className="flex gap-1">
            <Button aria-label={`Approve: ${item.input_key}`} disabled={busy} onClick={() => onReview(true)} className="px-3"><Check aria-hidden className="h-4 w-4" />Approve</Button>
            <Button aria-label={`Reject: ${item.input_key}`} disabled={busy} onClick={() => onReview(false)} className="px-3" variant="secondary"><X aria-hidden className="h-4 w-4" />Reject</Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}
