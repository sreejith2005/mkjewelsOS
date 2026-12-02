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
  // A failed batch is retried by itself and shows under "More details" (owner 2026-12-01: keep it simple).
  return null;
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

/** Recent problems grouped by what happened, newest first, at most three ("The database: busy · 4 times · last 5:01 pm"). */
export function groupStdAiProblems(problems: readonly Readonly<{ at: string; provider: string; kind: string; message?: string | null }>[]) {
  const groups = new Map<string, { provider: string; kind: string; times: number; last: string }>();
  for (const problem of problems) {
    const key = `${problem.provider}:${problem.kind}`;
    const group = groups.get(key);
    if (group) { group.times += 1; if (problem.at > group.last) group.last = problem.at; }
    else groups.set(key, { provider: problem.provider, kind: problem.kind, times: 1, last: problem.at });
  }
  return [...groups.values()].sort((a, b) => b.last.localeCompare(a.last)).slice(0, 3);
}

/**
 * "Finish the rest with AI" (named "Clean up all fields with AI" until 0483; owner 2026-11-30, migration 0464): the AI
 * cleans every field on the server, every minute, until nothing is left. It
 * applies what has evidence and leaves only real doubts for a person. The page
 * can be closed; it only shows progress. Owner 2026-12-01: "keep it simple" —
 * one line, one bar, a red notice only when something needs a person, the rest
 * under "More details".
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
      setNotice(on ? "Started. The AI gets only what rules could not do, and stops by itself when nothing is left. You can close this page." : "Paused.");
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
  const providers = Object.entries(p?.providers ?? {}).map(([provider, state]) => ({ provider, ...providerAdvice(provider, state) }));
  const needsYou = providers.filter((item) => item.needsYou);
  const waiting = providers.filter((item) => !item.needsYou);
  const problems = groupStdAiProblems(p?.problems ?? []);
  const status = !p ? "Loading…"
    : !p.enabled ? (p.finished_at ? "Finished: nothing was left for the AI. It stays off until you press the button again." : p.paused_at ? "Paused." : "Not started.")
    : p.preparing ? "Starting…"
    : p.waiting ? "Running. It stops by itself when done; you can close this page." : "Done. It switches itself off now.";
  return (
    <div className="mb-4 rounded-2xl border border-gold/60 bg-gold/10 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-task-text"><Sparkles aria-hidden className="h-5 w-5 text-gold" />Clean up with AI</h2>
          <p className="text-sm text-task-text-muted">Only for what rules cannot do, and only when you start it. It never reads names or numbers, and leaves doubts for you.</p>
        </div>
        {can.approve ? (
          p?.enabled
            ? <Button disabled={busy} onClick={() => void toggle(false)} variant="secondary"><Pause aria-hidden className="h-4 w-4" />Pause</Button>
            : <Button disabled={busy} onClick={() => void toggle(true)}><Sparkles aria-hidden className="h-4 w-4" />Finish the rest with AI</Button>
        ) : null}
      </div>
      {p ? (
        <div className="mt-3">
          <p aria-live="polite" className="text-sm text-task-text">
            <span className="font-semibold">{shownPercent}% clean</span>
            {` · ${n(p.waiting)} spellings left · `}
            <span className={p.review ? "font-semibold text-danger" : undefined}>{n(p.review)} need you</span>
            {` · ${status}`}
          </p>
          <div aria-hidden className="mt-2 h-2 overflow-hidden rounded-full bg-task-border"><div className="h-full bg-gold" style={{ width: `${shownPercent}%` }} /></div>
        </div>
      ) : null}
      {needsYou.length ? (
        <div className="mt-2 space-y-1" role="status">
          {needsYou.map((item) => <Notice key={item.provider} tone="danger">{item.text}</Notice>)}
          {can.approve ? <Button disabled={busy} onClick={() => void toggle(true)}><Sparkles aria-hidden className="h-4 w-4" />Resume</Button> : null}
        </div>
      ) : null}
      {waiting.length ? <p className="mt-2 text-sm text-task-text-muted" role="status">{waiting.map((item) => item.text).join(" ")}</p> : null}
      {warning && !providers.length ? <div className="mt-2"><Notice tone="danger">{warning}</Notice></div> : null}
      {failure ?? error ? <div className="mt-2"><Notice tone="danger">{failure ?? error}</Notice></div> : null}
      {notice ? <div className="mt-2"><Notice tone="success">{notice}</Notice></div> : null}
      {p ? (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-task-text-muted">More details</summary>
          <ul className="mt-2 space-y-0.5 text-task-text">
            {p.usage ? (
              <li>AI used today: {n(p.usage.today_batches)} batches · {n(p.usage.today_tokens)} tokens; this month: {n(p.usage.month_batches)} batches · {n(p.usage.month_tokens)} tokens</li>
            ) : null}
            <li>{n(p.auto_applied)} decisions applied by the AI</li>
            <li>{n(p.enriched)} customers filled in from other answers · {n(p.moved)} with information moved to the right field</li>
            {p.rechecks ? <li>{n(p.rechecks)} earlier decisions being re-checked</li> : null}
            {p.failed ? <li>{n(p.failed)} spellings could not be read (tried again on the next start)</li> : null}
            {p.customers_waiting ? <li>{n(p.customers_waiting)} customers' PIN codes and addresses still being read</li> : null}
          </ul>
          {problems.length ? (
            <>
              <p className="mt-2 font-semibold text-task-text">Recent problems (handled by themselves)</p>
              <ul className="space-y-0.5 text-task-text-muted">
                {problems.map((problem) => (
                  <li key={`${problem.provider}:${problem.kind}`}>
                    {PROVIDER_NAME[problem.provider] ?? problem.provider}: {KIND_TEXT[problem.kind] ?? problem.kind}
                    {problem.times > 1 ? ` · ${problem.times} times` : ""} · last {time(problem.last)}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </details>
      ) : null}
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
        {progress && !progress.enabled ? " The AI clean-up is not running: start it with \"Finish the rest with AI\" above." : ""}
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
