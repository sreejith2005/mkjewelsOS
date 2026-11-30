import { parseStdAiReplyV2, stdAiSystemPromptV2, stdAiUserPromptV2, type StdAiAnswerV2, type StdAiBatchV2 } from "../../../packages/core/src/customerMaster/stdAi.ts";
import type { StdAiModel, StdAiReply } from "../_shared/stdAiModels.ts";

/**
 * customer-std-ai-worker (migration 0464): the server side of "Clean up all
 * fields with AI". Called every minute by pg_cron with a dedicated
 * x-cron-secret (verify_jwt is off for this function only); the secret is
 * checked before anything else. Each run, until its time budget is used:
 *   1. customer_std_ai_claim hands out up to 25 spellings of one field;
 *   2. the primary model (Claude) answers; spellings it skipped are asked
 *      once more;
 *   3. customer_std_ai_check names the answers without evidence of their own
 *      (and the unanswered spellings): the secondary model (OpenAI) gives a
 *      second opinion on those only;
 *   4. customer_std_ai_complete checks every answer, applies those with
 *      evidence (recorded as automatic), keeps the rest for a person, and
 *      sends unanswered spellings back to the queue with a back-off.
 * A provider outage gives the batch back (customer_std_ai_abandon).
 */

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { code?: string; message: string } | null }>;

export type WorkerDeps = Readonly<{
  secret: string | undefined;
  rpc: Rpc | null;
  primary: StdAiModel | null;
  secondary: StdAiModel | null;
  budgetMs: number;
  modelTimeoutMs: number;
  now(): number;
  log(entry: Record<string, unknown>): void;
}>;

export type WorkerResult = Readonly<{ status: number; body: Record<string, unknown> }>;

function sameSecret(given: string | null, expected: string): boolean {
  if (!given || given.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) diff |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  return diff === 0;
}

async function ask(model: StdAiModel, batch: StdAiBatchV2, keys: readonly string[], timeoutMs: number,
  notes?: Readonly<Record<string, string>>): Promise<{ reply: StdAiReply; answers: StdAiAnswerV2[] }> {
  const reply = await model.complete(stdAiSystemPromptV2(), stdAiUserPromptV2(batch, keys, notes), timeoutMs);
  return { reply, answers: parseStdAiReplyV2(reply.text, keys) };
}

/** One batch, start to finish. */
export async function runBatch(deps: WorkerDeps, rpc: Rpc): Promise<Record<string, unknown> | null> {
  // 25 a batch (0471): each save of AI answers stays well inside its time limit.
  const claimed = await rpc("customer_std_ai_claim", { p_limit: 25 });
  if (claimed.error) throw new Error(`claim ${claimed.error.code ?? ""}`);
  const batch = claimed.data as StdAiBatchV2;
  if (!batch.run_id) return null;
  const keys = (batch.items ?? []).map((item) => item.input_key);
  const usage: Record<string, unknown> = {};

  // 1. Primary answers; Claude first, OpenAI when Claude is not available.
  //    Why a provider gave nothing is kept (short, no data) for the run's error.
  const problems: string[] = [];
  const why = (provider: string, caught: unknown) => `${provider}: ${caught instanceof Error ? caught.message.replace(/\s+/g, " ").slice(0, 60) : "unknown"}`;
  let primary: StdAiAnswerV2[] = [];
  const firstChoice = deps.primary ?? deps.secondary;
  const second = deps.primary ? deps.secondary : null;
  if (!firstChoice) {
    await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: "No AI provider configured" });
    throw new Error("no provider");
  }
  try {
    const first = await ask(firstChoice, batch, keys, deps.modelTimeoutMs);
    primary = first.answers;
    if (!primary.length) problems.push(`${first.reply.provider}: unreadable reply (${first.reply.outputTokens} tokens)`);
    Object.assign(usage, { provider: first.reply.provider, model: first.reply.model, input_tokens: first.reply.inputTokens, output_tokens: first.reply.outputTokens });
    // Spellings the model skipped: asked once more.
    const missing = keys.filter((key) => !primary.some((answer) => answer.input_key === key));
    if (missing.length && missing.length < keys.length) {
      const again = await ask(firstChoice, batch, missing, deps.modelTimeoutMs);
      primary = [...primary, ...again.answers];
      usage.input_tokens = Number(usage.input_tokens) + again.reply.inputTokens;
      usage.output_tokens = Number(usage.output_tokens) + again.reply.outputTokens;
    }
  } catch (caught) {
    deps.log({ event: "std_ai_primary_failed", provider: firstChoice.provider, detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
    problems.push(why(firstChoice.provider, caught));
    if (!second) {
      await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: "The AI provider did not answer" });
      return { run: batch.run_id, abandoned: true };
    }
  }

  // 2. Answers that lost written words: asked again at once, naming the words
  //    (migration 0468). Then a second opinion where there is no evidence.
  let checked = primary.length ? await rpc("customer_std_ai_check", { p_run: batch.run_id, p_answers: primary }) : null;
  const lossy = readCheck(checked).lossy;
  if (Object.keys(lossy).length && deps.primary && firstChoice) {
    const notes = Object.fromEntries(Object.entries(lossy).map(([key, words]) => [key, `Your earlier answer lost these written words: ${words.join(", ")}. Keep every one of them.`]));
    try {
      const again = await ask(firstChoice, batch, Object.keys(lossy), deps.modelTimeoutMs, notes);
      const fixed = new Set(again.answers.map((answer) => answer.input_key));
      primary = [...primary.filter((answer) => !fixed.has(answer.input_key)), ...again.answers];
      checked = await rpc("customer_std_ai_check", { p_run: batch.run_id, p_answers: primary });
    } catch (caught) {
      deps.log({ event: "std_ai_reask_failed", detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
    }
  }
  let secondary: StdAiAnswerV2[] = [];
  if (second) {
    // With no primary answers at all (provider down), the second AI answers everything.
    const read = readCheck(checked);
    const unsure = !checked || checked.error ? keys : [...new Set([...read.second, ...Object.keys(read.lossy)])];
    if (unsure.length) {
      try {
        const other = await ask(second, batch, unsure, deps.modelTimeoutMs);
        secondary = other.answers;
        if (!secondary.length) problems.push(`${other.reply.provider}: unreadable reply (${other.reply.outputTokens} tokens)`);
        Object.assign(usage, { secondary_provider: other.reply.provider, secondary_model: other.reply.model });
        if (!usage.provider) Object.assign(usage, { provider: other.reply.provider, model: other.reply.model });
      } catch (caught) {
        deps.log({ event: "std_ai_secondary_failed", provider: second.provider, detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
        problems.push(why(second.provider, caught));
      }
    }
  }
  if (!primary.length && !secondary.length) {
    await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: `No usable answer from the AI${problems.length ? ` (${problems.join("; ")})` : ""}` });
    return { run: batch.run_id, abandoned: true };
  }

  // 3. The database decides.
  const done = await rpc("customer_std_ai_complete", { p_run: batch.run_id, p_primary: primary, p_secondary: secondary, p_usage: usage });
  if (done.error) {
    await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: `complete ${done.error.code ?? ""}` });
    throw new Error(`complete ${done.error.code ?? ""}`);
  }
  return { run: batch.run_id, field: batch.field, items: keys.length, ...(done.data as Record<string, unknown>) };
}

/** customer_std_ai_check: a list of keys (0464) or {second, lossy} (0468). */
function readCheck(checked: { data: unknown; error: unknown } | null): { second: string[]; lossy: Record<string, string[]> } {
  if (!checked || checked.error) return { second: [], lossy: {} };
  if (Array.isArray(checked.data)) return { second: checked.data as string[], lossy: {} };
  const data = (checked.data ?? {}) as { second?: string[]; lossy?: Record<string, string[]> };
  return { second: data.second ?? [], lossy: data.lossy ?? {} };
}

export async function handleWorker(headerSecret: string | null, deps: WorkerDeps): Promise<WorkerResult> {
  if (!deps.secret || !deps.rpc) return { status: 500, body: { error: "Function secrets are not configured" } };
  if (!sameSecret(headerSecret, deps.secret)) return { status: 401, body: { error: "Scheduler authorization required" } };
  const started = deps.now();
  const batches: Record<string, unknown>[] = [];
  try {
    // Another batch only while there is time for one (about a minute each).
    while (deps.now() - started < deps.budgetMs) {
      const result = await runBatch(deps, deps.rpc);
      if (!result) break;
      batches.push(result);
      if (result.abandoned) break;
    }
  } catch (caught) {
    deps.log({ event: "std_ai_worker_failed", detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
    return { status: 503, body: { error: "The clean-up worker failed; it retries next minute.", batches } };
  }
  deps.log({ event: "std_ai_worker", batches: batches.length });
  return { status: 200, body: { batches } };
}
