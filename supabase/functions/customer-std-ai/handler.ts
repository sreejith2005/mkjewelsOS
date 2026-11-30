import { parseStdAiReply, stdAiSystemPrompt, stdAiUserPrompt, type StdAiBatch } from "../../../packages/core/src/customerMaster/stdAi.ts";

/**
 * customer-std-ai: one batch of AI suggestions for Clean up data (migration
 * 0462). verify_jwt stays on and every database call runs as the caller
 * (anon key + the caller's JWT): customer_std_ai_start checks the caller may
 * suggest decisions and hands out spellings only, customer_std_ai_finish
 * checks every answer again and stores drafts. Nothing is applied until a
 * person approves. This function never reads the service-role key.
 */

export type RpcResult = Readonly<{ data: unknown; error: Readonly<{ code?: string; message: string }> | null }>;
export type StdAiActor = Readonly<{ rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> }>;
export type StdAiReply = Readonly<{ text: string; provider: string; model: string; inputTokens: number; outputTokens: number }>;
export type StdAiModel = Readonly<{ name: string; complete(system: string, user: string, timeoutMs: number): Promise<StdAiReply> }>;

export type StdAiDeps = Readonly<{
  authenticate(token: string): Promise<"ok" | "invalid" | "unavailable">;
  actorFor(token: string): StdAiActor;
  /** Tried in order: Claude first, then OpenAI when Claude fails. */
  models: readonly StdAiModel[];
  timeoutMs: number;
  log(entry: Record<string, unknown>): void;
}>;

export type StdAiResult = Readonly<{ status: number; body: Record<string, unknown> }>;

const fail = (status: number, code: string, error: string): StdAiResult => ({ status, body: { error, code } });
const UNAVAILABLE = "AI suggestions are unavailable right now. You can still decide spellings yourself.";

export async function handleStdAi(token: string | null, rawBody: string, deps: StdAiDeps): Promise<StdAiResult> {
  if (!token) return fail(401, "unauthenticated", "Sign in again to use AI suggestions.");
  if (rawBody.length > 2_000) return fail(413, "invalid_request", "The request was not valid.");
  const auth = await deps.authenticate(token);
  if (auth === "invalid") return fail(401, "unauthenticated", "Sign in again to use AI suggestions.");
  if (auth === "unavailable") return fail(503, "unavailable", UNAVAILABLE);
  let field: unknown;
  let auto = true;
  try {
    const parsed = JSON.parse(rawBody) as { field?: unknown; auto?: unknown };
    field = parsed.field;
    // Sure answers are applied at once unless the page asks otherwise (migration 0463).
    auto = parsed.auto !== false;
  } catch { return fail(400, "invalid_request", "The request was not valid."); }
  if (typeof field !== "string" || !/^[a-z_]{1,60}$/.test(field)) return fail(400, "invalid_request", "Choose a field.");
  if (deps.models.length === 0) return fail(503, "unavailable", "AI suggestions are not configured.");

  const actor = deps.actorFor(token);
  const started = await actor.rpc("customer_std_ai_start", { p_field: field, p_limit: 40 });
  if (started.error) {
    if (started.error.code === "42501") return fail(403, "forbidden", "You are not allowed to ask for suggestions.");
    if (started.error.code === "22023") return fail(400, "invalid_request", "This field is not cleaned up yet.");
    if (started.error.message === "std_ai_daily_limit_reached") return fail(429, "rate_limited", "Today's AI suggestions are used up. Try again tomorrow.");
    deps.log({ event: "std_ai_start_failed", code: started.error.code ?? null });
    return fail(503, "unavailable", UNAVAILABLE);
  }
  const batch = started.data as StdAiBatch;
  if (!batch.run_id || batch.items.length === 0) return { status: 200, body: { proposed: 0, applied: 0, skipped: 0, left: batch.left ?? 0, done: true } };

  const system = stdAiSystemPrompt();
  const user = stdAiUserPrompt(batch);
  let reply: StdAiReply | null = null;
  for (const model of deps.models) {
    try {
      reply = await model.complete(system, user, deps.timeoutMs);
      if (parseStdAiReply(reply.text, batch.items.map((item) => item.input_key)).length > 0) break;
      deps.log({ event: "std_ai_unreadable_reply", provider: reply.provider });
    } catch (caught) {
      deps.log({ event: "std_ai_model_failed", model: model.name, detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
      reply = null;
    }
  }
  const answers = reply ? parseStdAiReply(reply.text, batch.items.map((item) => item.input_key)) : [];
  const usage = reply ? { provider: reply.provider, model: reply.model, input_tokens: reply.inputTokens, output_tokens: reply.outputTokens } : null;
  if (!reply || answers.length === 0) {
    await actor.rpc("customer_std_ai_finish", { p_run: batch.run_id, p_answers: [], p_usage: usage, p_error: reply ? "unreadable reply" : "model unavailable" });
    return fail(503, "unavailable", UNAVAILABLE);
  }
  const finished = await actor.rpc("customer_std_ai_finish", { p_run: batch.run_id, p_answers: answers, p_usage: usage, p_error: null, p_auto: auto });
  if (finished.error) {
    deps.log({ event: "std_ai_finish_failed", code: finished.error.code ?? null });
    return fail(503, "unavailable", UNAVAILABLE);
  }
  const result = finished.data as { proposed?: number; skipped?: number; applied?: number };
  const left = Math.max((batch.left ?? 0) - batch.items.length, 0);
  deps.log({ event: "std_ai_batch", field, items: batch.items.length, proposed: result.proposed ?? 0, applied: result.applied ?? 0, provider: reply.provider, model: reply.model });
  return { status: 200, body: { proposed: result.proposed ?? 0, applied: result.applied ?? 0, skipped: result.skipped ?? 0, left, done: left === 0 } };
}
