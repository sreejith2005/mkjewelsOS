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
const n = (value: number | undefined) => (value ?? 0).toLocaleString("en-IN");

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
type Progress = Readonly<{ applied: number; proposed: number }>;

/**
 * Runs the AI over one field batch by batch until every open spelling is read
 * (or 25 batches, or Stop). Sure answers are applied by the server (migration
 * 0463); the rest stay as suggestions for a person.
 */
async function runAi(field: string, stop: { current: boolean }, onBatch: (progress: Progress & { left: number }) => void | Promise<void>): Promise<Progress> {
  let applied = 0; let proposed = 0;
  for (let round = 0; round < 25 && !stop.current; round += 1) {
    const result = await askCustomerStdAi(field);
    applied += result.applied ?? 0;
    proposed += result.proposed;
    await onBatch({ applied, proposed, left: result.left });
    if (result.done) break;
  }
  return { applied, proposed };
}

const runningText = (label: string, p: Progress & { left: number }) =>
  `${label}: ${n(p.applied)} applied, ${n(p.proposed - p.applied)} for you to check${p.left ? `, about ${n(p.left)} spellings left` : ""}…`;

/**
 * "Clean up all fields with AI" (owner 2026-11-30: AI is the default; people
 * only decide what the AI was not sure of). Goes through every field that
 * clean-up is on for.
 */
export function CleanAllWithAi({ fields, can, onChanged }: { fields: readonly CustomerStdField[]; can: Can; onChanged: () => void }) {
  const [running, setRunning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  if (!(can.suggest || can.approve)) return null;
  const run = async () => {
    stop.current = false; setError(null); setNotice(null);
    let applied = 0; let proposed = 0;
    try {
      for (const field of fields) {
        if (stop.current) break;
        setRunning(`${field.label}: the AI is reading the spellings…`);
        const done = await runAi(field.key, stop, (p) => { setRunning(runningText(field.label, p)); });
        applied += done.applied; proposed += done.proposed;
      }
      setNotice(`Done. The AI applied ${n(applied)} spellings${proposed > applied ? ` and left ${n(proposed - applied)} it was not sure of for you (open each field to decide them)` : ""}.`);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setRunning(null);
      onChanged();
    }
  };
  return (
    <div className="mb-4 rounded-2xl border border-gold/60 bg-gold/10 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-task-text"><Sparkles aria-hidden className="h-5 w-5 text-gold" />Clean up with AI</h2>
          <p className="text-sm text-task-text-muted">
            The AI reads every spelling of every field ({fields.map((field) => field.label).join(", ")}), applies the ones it is sure of and leaves only the unsure ones for you. It never reads names or numbers.
          </p>
        </div>
        {running ? <Button onClick={() => { stop.current = true; }} variant="secondary">Stop</Button>
          : <Button disabled={!fields.length} onClick={() => void run()}><Sparkles aria-hidden className="h-4 w-4" />Clean up all fields with AI</Button>}
      </div>
      {running ? <p aria-live="polite" className="mt-2 text-sm text-task-text">{running} Keep this page open.</p> : null}
      {error ? <div className="mt-2"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
    </div>
  );
}

/**
 * One field with AI (migrations 0462, 0463): run the AI on this field, see
 * what it applied, and decide only what it was not sure of.
 */
export function CustomerStdAiPanel({ field, can, onChanged }: { field: CustomerStdField; can: Can; onChanged: () => void }) {
  const [data, setData] = useState<CustomerStdAiSuggestions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const stop = useRef(false);

  const load = useCallback(async () => {
    try { setData(await loadCustomerStdAiSuggestions(field.key)); setError(null); } catch (reason) { setError(errorMessage(reason)); }
  }, [field.key]);
  useEffect(() => { stop.current = false; void load(); return () => { stop.current = true; }; }, [load]);

  const ask = async () => {
    stop.current = false; setError(null); setNotice(null);
    setAsking(`${field.label}: the AI is reading the spellings…`);
    try {
      const done = await runAi(field.key, stop, async (p) => { setAsking(runningText(field.label, p)); await load(); });
      setNotice(done.proposed
        ? `The AI applied ${n(done.applied)}${done.proposed > done.applied ? ` and left ${n(done.proposed - done.applied)} for you below` : ""}. Customers update in the next few minutes.`
        : "Nothing new: every open spelling has been read by the AI in the last week. Decide the rest yourself below.");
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
      setNotice(`${approve ? "Approved" : "Rejected"} ${n(result.done)}.${approve && result.done ? " Customers update in the next few minutes." : ""}${result.skipped ? ` ${result.skipped} not done${why.length ? `: ${why.join("; ")}` : ""}.` : ""}`);
      await load();
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  const canAsk = can.suggest || can.approve;
  return (
    <section aria-label="Clean up with AI" className="mb-3 rounded-2xl border border-gold/50 bg-gold/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold text-task-text"><Sparkles aria-hidden className="h-4 w-4 text-gold" />Clean up {field.label} with AI</h3>
          <p className="text-sm text-task-text-muted">
            {data
              ? `The AI applied ${n(data.applied)} spellings. ${data.total ? `${n(data.total)} it was not sure of wait for you below.` : "Nothing waits for you."}${data.unread ? ` ${n(data.unread)} spellings not read by the AI yet.` : ""}`
              : "Loading…"}
          </p>
        </div>
        {canAsk ? (
          asking ? <Button onClick={() => { stop.current = true; }} variant="secondary">Stop</Button>
            : <Button disabled={busy} onClick={() => void ask()}><Sparkles aria-hidden className="h-4 w-4" />Clean up {field.label} with AI</Button>
        ) : null}
      </div>
      {asking ? <p aria-live="polite" className="mt-2 text-sm text-task-text">{asking} Keep this page open.</p> : null}
      {error ? <div className="mt-2"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
      {data && data.total ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-task-text">The AI was not sure: decide these ({n(data.total)})</p>
            {can.approve && data.sure ? (
              <Button disabled={busy || Boolean(asking)} onClick={() => void review(data.sure_ids, true)} variant="secondary">
                <Check aria-hidden className="h-4 w-4" />Approve all {n(data.sure_ids.length)} sure ones
              </Button>
            ) : null}
          </div>
          <ul className="mt-2 space-y-2">
            {data.items.map((item) => <Suggestion busy={busy} canApprove={can.approve} item={item} key={item.id} onReview={(approve) => void review([item.id], approve)} ownField={field.key} />)}
          </ul>
          {data.shown > data.items.length ? <p className="mt-2 text-xs text-task-text-muted">Showing the first {data.items.length}; approve or reject these to see more.</p> : null}
        </>
      ) : null}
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
            <span className="font-normal text-task-text-muted"> → AI thinks: </span>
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
            <Button aria-label={`Approve: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => onReview(true)}><Check aria-hidden className="h-4 w-4" />Yes</Button>
            <Button aria-label={`Reject: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => onReview(false)} variant="secondary"><X aria-hidden className="h-4 w-4" />No</Button>
          </span>
        ) : null}
      </div>
    </li>
  );
}
