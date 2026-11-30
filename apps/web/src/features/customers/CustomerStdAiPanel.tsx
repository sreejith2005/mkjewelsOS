import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Check, Pause, Pencil, Sparkles, X } from "lucide-react";
import { Button, Notice } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  editCustomerStdAi, loadCustomerStdAiProgress, loadCustomerStdAiSuggestions, reviewCustomerStdAi, setCustomerStdAi,
  type CustomerRefOption, type CustomerStdAiOutput, type CustomerStdAiProgress, type CustomerStdAiSuggestion, type CustomerStdAiSuggestions,
  type CustomerStdDecision, type CustomerStdField, type CustomerStdOverview,
} from "./api";

const STATUS_TEXT: Record<string, string> = {
  missing: "Not given (left empty)",
  invalid: "Not a real value",
  ambiguous: "Unclear, a person has to decide",
  other: "Belongs to another field",
};
const FIELD_TEXT: Record<string, string> = {
  city: "City", state: "State", country: "Country", district: "District", locality: "Area", sugar: "Sugar", beverage: "Beverage",
  occupation: "Occupation", snack: "Snack", acquisition_source: "How they found us", std_details: "Other details",
};
const n = (value: number | undefined | null) => (value ?? 0).toLocaleString("en-IN");
/** The server worker runs every minute; ten quiet minutes with work waiting means it is not scheduled. */
const WORKER_QUIET_MS = 10 * 60 * 1000;
const POLL_MS = 15_000;

/** What a suggestion means, in words ("Mumbai, Maharashtra, India", "New area: Sion, in Mumbai, ..."). */
export function stdAiMeaning(output: CustomerStdAiOutput, ownField: string): string {
  const other = output.field !== ownField && output.field !== "std_details" ? ` (goes to ${FIELD_TEXT[output.field] ?? output.field.replace(/_/g, " ")})` : "";
  if (output.text) return `Kept as a detail: ${output.text}`;
  if (output.value) return `${output.value.path ?? output.value.label}${other}`;
  if (output.create) {
    const kind = output.create.kind === "locality" ? "area" : output.create.kind ?? "value";
    return `New ${kind}: ${output.create.label}${output.parent ? `, under ${output.parent.path ?? output.parent.label}` : ""}${other}`;
  }
  return STATUS_TEXT[output.status ?? ""] ?? "Unclear";
}

type Can = CustomerStdOverview["can"];

/** Progress, polled while the page is open (the work itself runs on the server). */
function useProgress(field: string | null): [CustomerStdAiProgress | null, string | null, () => Promise<void>] {
  const [progress, setProgress] = useState<CustomerStdAiProgress | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setProgress(await loadCustomerStdAiProgress(field)); setFailure(null); } catch (reason) { setFailure(errorMessage(reason)); }
  }, [field]);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { void load(); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  return [progress, failure, load];
}

/** A line under the progress when something needs the owner. */
function workerNotice(progress: CustomerStdAiProgress): string | null {
  if (!progress.enabled) return null;
  if (progress.calls_today >= progress.daily_calls && progress.waiting > 0) {
    return `Today's AI limit (${n(progress.daily_calls)} batches) is used up. It carries on tomorrow.`;
  }
  const quiet = !progress.last_run_at || Date.now() - new Date(progress.last_run_at).getTime() > WORKER_QUIET_MS;
  const startedLongAgo = progress.started_at && Date.now() - new Date(progress.started_at).getTime() > WORKER_QUIET_MS;
  if (progress.waiting > 0 && quiet && startedLongAgo) {
    return "The server has not picked up the work for 10 minutes. The clean-up worker may not be scheduled yet: ask your admin to finish its one-time setup.";
  }
  return progress.last_error && progress.waiting > 0 ? `The last batch failed (${progress.last_error}); it is retried automatically.` : null;
}

const PROVIDER_NAME: Record<string, string> = { anthropic: "Claude", openai: "OpenAI", database: "The database", setup: "Setup" };
const BILLING: Record<string, string> = { anthropic: "console.anthropic.com → Billing", openai: "platform.openai.com → Billing" };
const KEY_SECRET: Record<string, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY" };
const MODEL_SECRET: Record<string, string> = { anthropic: "STD_AI_MODEL", openai: "STD_AI_OPENAI_MODEL" };
const time = (value: string | null | undefined) => value ? new Date(value).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";

/** What a provider's state means and what to do, in plain words (migration 0473). */
export function providerAdvice(provider: string, state: Readonly<{ kind: string; message?: string | null; until?: string | null }>): { text: string; needsYou: boolean } {
  const name = PROVIDER_NAME[provider] ?? provider;
  switch (state.kind) {
    case "credit": return { needsYou: true, text: `${name} has no credit left. Add credit (${BILLING[provider] ?? "the provider's billing page"}), then press Resume.` };
    case "key": return { needsYou: true, text: provider === "setup" ? "No AI key is set for the clean-up worker. Add ANTHROPIC_API_KEY or OPENAI_API_KEY to the Edge Function secrets, then press Resume."
      : `${name} refused the key. Check the Edge Function secret ${KEY_SECRET[provider] ?? ""}, then press Resume.` };
    case "model": return { needsYou: true, text: `${name} refused the model name. Check the secret ${MODEL_SECRET[provider] ?? ""} (or remove it to use the default), then press Resume.` };
    case "rate": return { needsYou: false, text: `${name} says too many requests. Waiting until ${time(state.until)}, then it carries on by itself.` };
    case "busy": return { needsYou: false, text: `${name} is busy right now. Waiting until ${time(state.until)}, then it carries on by itself.` };
    default: return { needsYou: false, text: `${name} gave answers that could not be read. Waiting until ${time(state.until)}, then it tries again.` };
  }
}

const KIND_TEXT: Record<string, string> = {
  credit: "out of credit", key: "key refused", model: "model refused", rate: "too many requests", busy: "busy or timed out",
  too_long: "request too long (split into smaller ones)", unreadable: "answer could not be read", other: "other",
};

function Stat({ label, value, tone }: { label: string; value: string; tone?: "warn" | undefined }) {
  return (
    <div className="rounded-xl border border-task-border bg-task-bg px-3 py-2">
      <p className={cn("font-display text-xl font-semibold tabular-nums", tone === "warn" ? "text-danger" : "text-task-text")}>{value}</p>
      <p className="text-xs text-task-text-muted">{label}</p>
    </div>
  );
}

/**
 * "Clean up all fields with AI" (owner 2026-11-30, migration 0464): the AI
 * cleans every field on the server, every minute, until nothing is left. It
 * applies what has evidence and leaves only real doubts for a person. The page
 * can be closed; it only shows progress.
 */
export function CleanAllWithAi({ can, onChanged }: { can: Can; onChanged: () => void }) {
  const [progress, failure, reload] = useProgress(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const toggle = async (on: boolean) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      await setCustomerStdAi(on);
      setNotice(on ? "Started. The server queues every spelling within a minute and then works through them. You can close this page." : "Paused.");
      await reload();
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  const p = progress;
  const percent = p && p.answers ? Math.floor((p.answers_clean / p.answers) * 100) : 0;
  const shownPercent = p && p.answers_clean < p.answers ? Math.min(percent, 99) : percent;
  const warning = p ? workerNotice(p) : null;
  return (
    <div className="mb-4 rounded-2xl border border-gold/60 bg-gold/10 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-task-text"><Sparkles aria-hidden className="h-5 w-5 text-gold" />Clean up with AI</h2>
          <p className="text-sm text-task-text-muted">
            The AI reads every spelling of every field on the server, fixes it, moves information to the right field and fills what is missing. It applies only what it can prove and leaves real doubts for you. It never reads names or numbers.
          </p>
        </div>
        {can.approve ? (
          p?.enabled
            ? <Button disabled={busy} onClick={() => void toggle(false)} variant="secondary"><Pause aria-hidden className="h-4 w-4" />Pause</Button>
            : <Button disabled={busy} onClick={() => void toggle(true)}><Sparkles aria-hidden className="h-4 w-4" />Clean up all fields with AI</Button>
        ) : null}
      </div>
      {p ? (
        <>
          <p aria-live="polite" className="mt-2 text-sm text-task-text">
            {p.enabled
              ? (p.preparing ? "Starting: the server is queuing every spelling (within a minute)…"
                : p.waiting ? `Running on the server: ${n(p.waiting)} spellings left. You can close this page.` : "Running: everything has been read. New answers from sheets are cleaned as they arrive.")
              : p.paused_at ? "Paused." : "Not started yet."}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label={`of answers clean${p.answers_clean < p.answers ? ` (${n(p.answers - p.answers_clean)} not yet)` : ""}`} value={`${shownPercent}%`} />
            <Stat label="decisions applied by the AI" value={n(p.auto_applied)} />
            <Stat label="customers filled in from other answers" value={n(p.enriched)} />
            <Stat label="customers with information moved to the right field" value={n(p.moved)} />
            <Stat label="waiting for you" value={n(p.review)} tone={p.review ? "warn" : undefined} />
            <Stat label="spellings left for the AI" value={n(p.waiting)} />
            <Stat label="earlier decisions being re-checked" value={n(p.rechecks)} />
            <Stat label="could not be read (retried on next start)" value={n(p.failed)} tone={p.failed ? "warn" : undefined} />
          </div>
          {p.customers_waiting ? <p className="mt-2 text-xs text-task-text-muted">{n(p.customers_waiting)} customers' PIN codes and addresses are still being read.</p> : null}
        </>
      ) : null}
      {p && Object.keys(p.providers ?? {}).length ? (
        <div className="mt-2 space-y-1" role="status">
          {Object.entries(p.providers ?? {}).map(([provider, state]) => {
            const advice = providerAdvice(provider, state);
            return <Notice key={provider} tone={advice.needsYou ? "danger" : "task"}>{advice.text}</Notice>;
          })}
          {can.approve && Object.values(p.providers ?? {}).some((state) => !state.until) ? (
            <Button disabled={busy} onClick={() => void toggle(true)}><Sparkles aria-hidden className="h-4 w-4" />Resume</Button>
          ) : null}
        </div>
      ) : null}
      {p?.problems?.length ? (
        <details className="mt-2 rounded-lg border border-task-border bg-task-bg p-2 text-sm">
          <summary className="cursor-pointer font-semibold text-task-text">Recent problems ({p.problems.length})</summary>
          <ul className="mt-2 space-y-1">
            {p.problems.map((problem) => (
              <li className="text-task-text-muted" key={`${problem.at}-${problem.provider}`}>
                <span className="text-task-text">{time(problem.at)} · {PROVIDER_NAME[problem.provider] ?? problem.provider}: {KIND_TEXT[problem.kind] ?? problem.kind}</span>
                {problem.message ? <span className="block break-words text-xs">{problem.message}</span> : null}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-task-text-muted">Problems are handled by themselves: a busy provider is waited for, a too long request is split. Only those marked in red above need you.</p>
        </details>
      ) : null}
      {warning && !Object.keys(p?.providers ?? {}).length ? <div className="mt-2"><Notice tone="danger">{warning}</Notice></div> : null}
      {failure ?? error ? <div className="mt-2"><Notice tone="danger">{failure ?? error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
    </div>
  );
}

/**
 * One field: what the AI did, and the suggestions it was not sure of, with
 * Yes, No and Edit. `editor` draws a value picker for Edit (Clean up data's
 * own search), so the person can say what it means instead.
 */
export function CustomerStdAiPanel({ field, can, onChanged, editor }: {
  field: CustomerStdField; can: Can; onChanged: () => void;
  editor?: (onPick: (option: CustomerRefOption) => void) => ReactNode;
}) {
  const [data, setData] = useState<CustomerStdAiSuggestions | null>(null);
  const [progress, , reloadProgress] = useProgress(field.key);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setData(await loadCustomerStdAiSuggestions(field.key)); setError(null); } catch (reason) { setError(errorMessage(reason)); }
  }, [field.key]);
  useEffect(() => { void load(); }, [load]);

  const act = async (work: () => Promise<string>) => {
    setBusy(true); setError(null); setNotice(null);
    try {
      setNotice(await work());
      await Promise.all([load(), reloadProgress()]);
      onChanged();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  const review = (ids: readonly string[], approve: boolean) => act(async () => {
    const result = await reviewCustomerStdAi(ids, approve);
    const why = Object.keys(result.why_skipped ?? {});
    return `${approve ? "Approved" : "Rejected"} ${n(result.done)}.${approve && result.done ? " Customers update in the next few minutes." : ""}${result.skipped ? ` ${result.skipped} not done${why.length ? `: ${why.join("; ")}` : ""}.` : ""}`;
  });
  const edit = (id: string, decision: CustomerStdDecision) => act(async () => {
    const result = await editCustomerStdAi(id, decision);
    return result.status === "approved" ? "Saved. Customers update in the next few minutes." : "Saved as a suggestion for someone allowed to approve it.";
  });

  return (
    <section aria-label={`Clean up ${field.label} with AI`} className="mb-3 rounded-2xl border border-gold/50 bg-gold/5 p-4">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-task-text"><Sparkles aria-hidden className="h-4 w-4 text-gold" />{field.label}: what the AI did</h3>
      <p className="text-sm text-task-text-muted">
        {progress
          ? `${n(progress.auto_applied)} decisions applied by the AI · ${n(progress.waiting)} spellings left for it · ${n(data?.total ?? progress.review)} waiting for you${progress.failed ? ` · ${n(progress.failed)} could not be read` : ""}.`
          : "Loading…"}
        {progress && !progress.enabled ? " The AI clean-up is not running: start it with \"Clean up all fields with AI\" above." : ""}
      </p>
      {error ? <div className="mt-2"><Notice tone="danger">{error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
      {data && data.total ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-task-text">The AI was not sure: decide these ({n(data.total)})</p>
            {can.approve && data.sure ? (
              <Button disabled={busy} onClick={() => void review(data.sure_ids, true)} variant="secondary">
                <Check aria-hidden className="h-4 w-4" />Approve all {n(data.sure_ids.length)} sure ones
              </Button>
            ) : null}
          </div>
          <ul className="mt-2 space-y-2">
            {data.items.map((item) => (
              <Suggestion busy={busy} canApprove={can.approve} editor={editor} item={item} key={item.id} ownField={field.key}
                onEdit={(decision) => void edit(item.id, decision)} onReview={(approve) => void review([item.id], approve)} />
            ))}
          </ul>
          {data.shown > data.items.length ? <p className="mt-2 text-xs text-task-text-muted">Showing the first {data.items.length}; decide these to see more.</p> : null}
        </>
      ) : data ? <p className="mt-2 text-sm text-task-text-muted">Nothing waiting for you in {field.label}.</p> : null}
    </section>
  );
}

function Suggestion({ item, ownField, canApprove, busy, onReview, onEdit, editor }: {
  item: CustomerStdAiSuggestion; ownField: string; canApprove: boolean; busy: boolean;
  onReview: (approve: boolean) => void; onEdit: (decision: CustomerStdDecision) => void;
  editor?: ((onPick: (option: CustomerRefOption) => void) => ReactNode) | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const percent = Math.round(item.confidence * 100);
  return (
    <li className="rounded-xl border border-task-border bg-task-bg p-3">
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-task-text">
            {item.examples.length ? item.examples.slice(0, 2).map((example) => `"${example}"`).join(" · ") : `"${item.input_key}"`}
            <span className="font-normal text-task-text-muted"> → AI thinks: </span>
            {item.outputs.map((output) => stdAiMeaning(output, ownField)).join(" + ")}
          </p>
          <p className="text-xs text-task-text-muted">
            {item.customers.toLocaleString("en-IN")} customers
            {item.reason ? ` · ${item.reason}` : ""}
            {item.why_review ? ` · Not applied: ${item.why_review}` : ""}
          </p>
          {item.replaces?.length ? (
            <p className="text-xs text-task-text-muted">Today it means: {item.replaces.map((output) => stdAiMeaning(output, ownField)).join(" + ")}</p>
          ) : null}
        </div>
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", percent >= 90 ? "bg-gold/20 text-task-text" : "bg-task-border text-task-text-muted")}>{percent}% sure</span>
        {canApprove ? (
          <span className="flex flex-wrap gap-1">
            <Button aria-label={`Approve: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => onReview(true)}><Check aria-hidden className="h-4 w-4" />Approve</Button>
            <Button aria-label={`Reject: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => onReview(false)} variant="secondary"><X aria-hidden className="h-4 w-4" />Reject</Button>
            {editor ? (
              <Button aria-expanded={editing} aria-label={`Edit: ${item.input_key}`} className="px-3" disabled={busy} onClick={() => setEditing((value) => !value)} variant="secondary">
                <Pencil aria-hidden className="h-4 w-4" />Edit
              </Button>
            ) : null}
          </span>
        ) : null}
      </div>
      {editing && editor ? (
        <div className="mt-2 rounded-lg border border-task-border p-2">
          <p className="mb-1 text-xs text-task-text-muted">Say what it means instead:</p>
          {editor((option) => { setEditing(false); onEdit({ map: option.code }); })}
          <div className="mt-2 flex flex-wrap gap-1">
            <Button className="px-3" disabled={busy} onClick={() => { setEditing(false); onEdit({ status: "missing" }); }} variant="ghost">Not given</Button>
            <Button className="px-3" disabled={busy} onClick={() => { setEditing(false); onEdit({ status: "invalid" }); }} variant="ghost">Not a real value</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
