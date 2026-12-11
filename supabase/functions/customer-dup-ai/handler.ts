import { parseDupAiReply, dupAiSystemPrompt, dupAiUserPrompt, type DupAiBatch } from "../../../packages/core/src/customerMaster/dupAi.ts";

/**
 * customer-dup-ai: AI suggestions for Review duplicates, only when a person
 * asks (migration 0538). verify_jwt stays on and every database call runs as
 * the caller (anon key + the caller's JWT): customer_dup_ai_start checks the
 * caller may review duplicates, keeps the daily limit and hands out names and
 * flags only; customer_dup_ai_finish checks every answer again and stores it
 * as a suggestion. Nothing is decided until a person accepts it. This function
 * never reads the service-role key.
 */

export type RpcResult = Readonly<{ data: unknown; error: Readonly<{ code?: string; message: string }> | null }>;
export type DupAiActor = Readonly<{ rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> }>;
export type DupAiReply = Readonly<{ text: string; provider: string; model: string; inputTokens: number; outputTokens: number }>;
export type DupAiModel = Readonly<{ name: string; complete(system: string, user: string, timeoutMs: number): Promise<DupAiReply> }>;

export type DupAiDeps = Readonly<{
  authenticate(token: string): Promise<"ok" | "invalid" | "unavailable">;
  actorFor(token: string): DupAiActor;
  /** Tried in order: Claude first, then OpenAI when Claude fails. */
  models: readonly DupAiModel[];
  timeoutMs: number;
  log(entry: Record<string, unknown>): void;
}>;

export type DupAiResult = Readonly<{ status: number; body: Record<string, unknown> }>;

const fail = (status: number, code: string, error: string): DupAiResult => ({ status, body: { error, code } });
const UNAVAILABLE = "AI suggestions are unavailable right now. You can still decide these cases yourself.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function handleDupAi(token: string | null, rawBody: string, deps: DupAiDeps): Promise<DupAiResult> {
  if (!token) return fail(401, "unauthenticated", "Sign in again to use AI suggestions.");
  if (rawBody.length > 4_000) return fail(413, "invalid_request", "The request was not valid.");
  const auth = await deps.authenticate(token);
  if (auth === "invalid") return fail(401, "unauthenticated", "Sign in again to use AI suggestions.");
  if (auth === "unavailable") return fail(503, "unavailable", UNAVAILABLE);
  let ids: string[];
  try {
    const parsed = JSON.parse(rawBody) as { ids?: unknown };
    ids = Array.isArray(parsed.ids) ? parsed.ids.filter((id): id is string => typeof id === "string" && UUID.test(id)) : [];
  } catch { return fail(400, "invalid_request", "The request was not valid."); }
  if (ids.length === 0 || ids.length > 40) return fail(400, "invalid_request", "Tick between 1 and 40 cases.");
  if (deps.models.length === 0) return fail(503, "unavailable", "AI suggestions are not configured.");

  const actor = deps.actorFor(token);
  const started = await actor.rpc("customer_dup_ai_start", { p_ids: ids });
  if (started.error) {
    if (started.error.code === "42501") return fail(403, "forbidden", "You are not allowed to ask for suggestions.");
    if (started.error.message === "dup_ai_daily_limit_reached") return fail(429, "rate_limited", "Today's AI suggestions are used up. Try again tomorrow.");
    deps.log({ event: "dup_ai_start_failed", code: started.error.code ?? null });
    return fail(503, "unavailable", UNAVAILABLE);
  }
  const batch = started.data as DupAiBatch;
  if (!batch.run_id || batch.items.length === 0) return { status: 200, body: { suggested: 0, cases: 0, left_today: batch.left_today ?? 0 } };

  const caseIds = batch.items.map((item) => item.id);
  let reply: DupAiReply | null = null;
  for (const model of deps.models) {
    try {
      reply = await model.complete(dupAiSystemPrompt(), dupAiUserPrompt(batch), deps.timeoutMs);
      if (parseDupAiReply(reply.text, caseIds).length > 0) break;
      deps.log({ event: "dup_ai_unreadable_reply", provider: reply.provider });
    } catch (caught) {
      deps.log({ event: "dup_ai_model_failed", model: model.name, detail: caught instanceof Error ? caught.message.slice(0, 80) : "unknown" });
      reply = null;
    }
  }
  const answers = reply ? parseDupAiReply(reply.text, caseIds) : [];
  const usage = reply ? { provider: reply.provider, model: reply.model, input_tokens: reply.inputTokens, output_tokens: reply.outputTokens } : null;
  const finished = await actor.rpc("customer_dup_ai_finish", {
    p_run: batch.run_id, p_answers: answers, p_usage: usage, p_error: !reply ? "model unavailable" : answers.length === 0 ? "unreadable reply" : null,
  });
  if (!reply || answers.length === 0) return fail(503, "unavailable", UNAVAILABLE);
  if (finished.error) {
    deps.log({ event: "dup_ai_finish_failed", code: finished.error.code ?? null });
    return fail(503, "unavailable", UNAVAILABLE);
  }
  const result = finished.data as { suggested?: number; cases?: number };
  deps.log({ event: "dup_ai_batch", cases: caseIds.length, suggested: result.suggested ?? 0, provider: reply.provider, model: reply.model });
  return { status: 200, body: { suggested: result.suggested ?? 0, cases: result.cases ?? caseIds.length, left_today: batch.left_today } };
}
