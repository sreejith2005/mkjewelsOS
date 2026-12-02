import { parseStdAiReplyV2, stdAiSystemPromptV2, stdAiUserPromptV2, type StdAiAnswerV2, type StdAiBatchV2 } from "../../../packages/core/src/customerMaster/stdAi.ts";
import { StdAiProviderError, type StdAiModel, type StdAiReply } from "../_shared/stdAiModels.ts";

/**
 * customer-std-ai-worker (migrations 0464, 0473): the server side of "Clean up
 * all fields with AI". Called every minute by pg_cron with a dedicated
 * x-cron-secret (verify_jwt is off for this function only); the secret is
 * checked before anything else.
 *
 * Each run:
 *   0. customer_std_ai_health: providers set aside (out of credit, key or
 *      model refused: until the owner resumes; too many requests or busy:
 *      until a time) are not asked. With no provider left nothing is claimed,
 *      so no batch fails.
 *   1. customer_std_ai_claim hands out up to 25 spellings of one field, and
 *      any answers kept from an earlier batch whose save failed (0483: those
 *      are not asked again);
 *   2. the first provider (Claude) answers; skipped spellings are asked once
 *      more; answers that lost written words are asked again naming them;
 *   3. the second provider (OpenAI) answers only when the first gave nothing
 *      (owner 2026-12-02: AI as little as possible; an unsure answer waits for
 *      a person instead of a second opinion);
 *   4. customer_std_ai_keep keeps the answers, then customer_std_ai_complete
 *      decides and stores.
 * Every provider failure is reported with its kind (customer_std_ai_report):
 * the database keeps the recent problems for the page and sets the provider
 * aside or makes it wait; a later success clears it. A prompt that is too long
 * is retried in smaller groups.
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
  /** Waits between save attempts (tests pass a no-op). */
  sleep?(ms: number): Promise<void>;
}>;

export type WorkerResult = Readonly<{ status: number; body: Record<string, unknown> }>;

type ProviderState = Readonly<{ kind: string; until: string | null }>;
type Health = Readonly<{ enabled?: boolean; providers?: Readonly<Record<string, ProviderState>> }>;

/** Smaller groups when a prompt is too long. */
const SMALL_GROUP = 8;
/** A save that waited for a busy row, ran out of time or collided is tried again before the answers are given back (0481). */
const RETRY_SAVE = new Set(["55P03", "57014", "40P01", "40001"]);
const SAVE_ATTEMPTS = 3;

function sameSecret(given: string | null, expected: string): boolean {
  if (!given || given.length !== expected.length) return false;
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) diff |= given.charCodeAt(index) ^ expected.charCodeAt(index);
  return diff === 0;
}

/** Is a provider usable now (not set aside, or its wait is over)? */
export function providerUsable(state: ProviderState | undefined, now: number): boolean {
  if (!state) return true;
  if (!state.until) return false;
  return new Date(state.until).getTime() <= now;
}

/** One run's view of the providers: asks, reports failures and successes. */
class Providers {
  private readonly out = new Set<string>();
  private readonly reported = new Set<string>();
  constructor(private readonly deps: WorkerDeps, private readonly rpc: Rpc, private readonly health: Health) {}

  usable(model: StdAiModel | null): model is StdAiModel {
    return Boolean(model) && !this.out.has(model!.provider) && providerUsable(this.health.providers?.[model!.provider], this.deps.now());
  }

  /** Ask a model; on failure report it, set it aside for this run, and return null. */
  async ask(model: StdAiModel, batch: StdAiBatchV2, keys: readonly string[], notes?: Readonly<Record<string, string>>):
    Promise<{ reply: StdAiReply; answers: StdAiAnswerV2[] } | null> {
    try {
      const reply = await model.complete(stdAiSystemPromptV2(), stdAiUserPromptV2(batch, keys, notes), this.deps.modelTimeoutMs);
      const answers = parseStdAiReplyV2(reply.text, keys);
      if (!answers.length && keys.length) {
        await this.report(model.provider, "unreadable", null, `no readable answers (${reply.outputTokens} tokens)`, batch.run_id);
      } else if (this.health.providers?.[model.provider] && !this.reported.has(model.provider)) {
        // It works again: clear what was recorded against it.
        await this.report(model.provider, "ok", null, "", batch.run_id);
      }
      return { reply, answers };
    } catch (caught) {
      const failure = caught instanceof StdAiProviderError ? caught : new StdAiProviderError(model.provider, "other", null, caught instanceof Error ? caught.message.slice(0, 200) : "unknown");
      if (failure.kind === "too_long" && keys.length > SMALL_GROUP) return await this.askInGroups(model, batch, keys, notes);
      await this.report(model.provider, failure.kind, failure.status, failure.detail, batch.run_id);
      this.out.add(model.provider);
      return null;
    }
  }

  private async askInGroups(model: StdAiModel, batch: StdAiBatchV2, keys: readonly string[], notes?: Readonly<Record<string, string>>):
    Promise<{ reply: StdAiReply; answers: StdAiAnswerV2[] } | null> {
    let reply: StdAiReply | null = null;
    const answers: StdAiAnswerV2[] = [];
    for (let start = 0; start < keys.length; start += SMALL_GROUP) {
      const part = await this.ask(model, batch, keys.slice(start, start + SMALL_GROUP), notes);
      if (!part) return reply ? { reply, answers } : null;
      reply = reply ? { ...part.reply, inputTokens: reply.inputTokens + part.reply.inputTokens, outputTokens: reply.outputTokens + part.reply.outputTokens } : part.reply;
      answers.push(...part.answers);
    }
    return reply ? { reply, answers } : null;
  }

  async report(provider: string, kind: string, status: number | null, message: string, run: string | null): Promise<void> {
    this.reported.add(provider);
    this.deps.log({ event: "std_ai_provider", provider, kind, status });
    await this.rpc("customer_std_ai_report", { p_provider: provider, p_kind: kind, p_status: status, p_message: message, p_run: run });
  }
}

/** One batch, start to finish. */
export async function runBatch(deps: WorkerDeps, rpc: Rpc, providers: Providers): Promise<Record<string, unknown> | null> {
  const first = providers.usable(deps.primary) ? deps.primary : providers.usable(deps.secondary) ? deps.secondary : null;
  if (!first) return null;
  const claimed = await rpc("customer_std_ai_claim", { p_limit: 25 });
  if (claimed.error) throw new Error(`claim ${claimed.error.code ?? ""}`);
  const batch = claimed.data as StdAiBatchV2;
  if (!batch.run_id) return null;
  const keys = (batch.items ?? []).map((item) => item.input_key);
  const cached = [...(batch.cached ?? [])];
  const usage: Record<string, unknown> = {};
  const note = (reply: StdAiReply, role: "first" | "second") => {
    if (role === "first" || !usage.provider) Object.assign(usage, { provider: reply.provider, model: reply.model });
    if (role === "second") Object.assign(usage, { secondary_provider: reply.provider, secondary_model: reply.model });
    usage.input_tokens = Number(usage.input_tokens ?? 0) + reply.inputTokens;
    usage.output_tokens = Number(usage.output_tokens ?? 0) + reply.outputTokens;
  };

  // 1. First answers, then the skipped spellings once more. Kept answers are not asked again.
  let primary: StdAiAnswerV2[] = cached;
  const asked = keys.length ? await providers.ask(first, batch, keys) : null;
  if (asked) {
    primary = [...cached, ...asked.answers];
    note(asked.reply, "first");
    const missing = keys.filter((key) => !primary.some((answer) => answer.input_key === key));
    if (missing.length && missing.length < keys.length && providers.usable(first)) {
      const again = await providers.ask(first, batch, missing);
      if (again) { primary = [...primary, ...again.answers]; note(again.reply, "first"); }
    }
  }

  // 2. Answers that lost written words: asked again at once, naming them (0468).
  let checked = primary.length ? await rpc("customer_std_ai_check", { p_run: batch.run_id, p_answers: primary }) : null;
  const lossy = readCheck(checked).lossy;
  if (Object.keys(lossy).length && providers.usable(first)) {
    const notes = Object.fromEntries(Object.entries(lossy).map(([key, words]) => [key, `Your earlier answer lost these written words: ${words.join(", ")}. Keep every one of them.`]));
    const again = await providers.ask(first, batch, Object.keys(lossy), notes);
    if (again) {
      const fixed = new Set(again.answers.map((answer) => answer.input_key));
      primary = [...primary.filter((answer) => !fixed.has(answer.input_key)), ...again.answers];
      note(again.reply, "first");
      checked = await rpc("customer_std_ai_check", { p_run: batch.run_id, p_answers: primary });
    }
  }

  // 3. The other provider only when the first gave no answer at all.
  let secondary: StdAiAnswerV2[] = [];
  const other = [deps.primary, deps.secondary].find((model) => model && model !== first && providers.usable(model)) ?? null;
  if (other && keys.length && primary.length === cached.length) {
    const opinion = await providers.ask(other, batch, keys);
    if (opinion) { secondary = opinion.answers; note(opinion.reply, "second"); }
  }
  if (!primary.length && !secondary.length) {
    await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: "No usable answer from the AI (see Recent problems)" });
    return { run: batch.run_id, abandoned: true };
  }

  // 4. Keep the answers first (0483), so a failed save never pays for them twice; then the database decides.
  const paid = [...primary.filter((answer) => !cached.includes(answer)), ...secondary.filter((answer) => !primary.some((item) => item.input_key === answer.input_key))];
  if (paid.length) await rpc("customer_std_ai_keep", { p_run: batch.run_id, p_answers: paid, p_usage: usage });
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let done = await rpc("customer_std_ai_complete", { p_run: batch.run_id, p_primary: primary, p_secondary: secondary, p_usage: usage });
  for (let attempt = 1; done.error && RETRY_SAVE.has(done.error.code ?? "") && attempt < SAVE_ATTEMPTS; attempt += 1) {
    deps.log({ event: "std_ai_save_retry", code: done.error.code, attempt });
    await sleep(attempt * 3000);
    done = await rpc("customer_std_ai_complete", { p_run: batch.run_id, p_primary: primary, p_secondary: secondary, p_usage: usage });
  }
  if (done.error) {
    await rpc("customer_std_ai_abandon", { p_run: batch.run_id, p_error: `complete ${done.error.code ?? ""}` });
    await providers.report("database", "busy", null, `saving the answers failed (${done.error.code ?? ""})`, batch.run_id);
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
  const rpc = deps.rpc;
  if (!deps.primary && !deps.secondary) {
    await rpc("customer_std_ai_report", { p_provider: "setup", p_kind: "key", p_status: null, p_message: "No AI key is set for the worker (ANTHROPIC_API_KEY or OPENAI_API_KEY)", p_run: null });
    return { status: 200, body: { batches: [], waiting: "no provider configured" } };
  }
  const health = await rpc("customer_std_ai_health", {});
  const providers = new Providers(deps, rpc, (health.error ? {} : health.data) as Health);
  const started = deps.now();
  const batches: Record<string, unknown>[] = [];
  try {
    while (deps.now() - started < deps.budgetMs) {
      const result = await runBatch(deps, rpc, providers);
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
