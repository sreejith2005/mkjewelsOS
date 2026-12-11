import { assertEquals } from "@std/assert";
import { handleDupAi, type DupAiActor, type DupAiDeps, type DupAiModel } from "./handler.ts";

// Synthetic names only.
const CASE = "11111111-1111-4111-8111-111111111111";
const batch = {
  run_id: "run-1", left_today: 999,
  items: [{ id: CASE, kind: "one_number", main_name: "Asha Rao", other_name: "Vikram Rao", relation: "same_surname_other_first_name",
            other_name_sheet: "Walk-in", names_on_this_number: 2, client_or_lead: "client", city: "Mumbai" }],
};
const reply = JSON.stringify({ answers: [{ id: CASE, suggestion: "family", confidence: "high", reason: "Same surname" }] });

function deps(options: { start?: { data?: unknown; error?: { code?: string; message: string } }; models?: DupAiModel[] } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const actor: DupAiActor = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      if (fn === "customer_dup_ai_start") return Promise.resolve({ data: options.start?.data ?? batch, error: options.start?.error ?? null });
      return Promise.resolve({ data: { suggested: 1, cases: 1 }, error: null });
    },
  };
  const model = (text: string | Error, provider = "anthropic"): DupAiModel => ({
    name: provider, complete: () => text instanceof Error ? Promise.reject(text) : Promise.resolve({ text, provider, model: provider, inputTokens: 10, outputTokens: 5 }),
  });
  const value: DupAiDeps = {
    authenticate: () => Promise.resolve("ok"), actorFor: () => actor, timeoutMs: 1000, log: () => undefined,
    models: options.models ?? [model(reply)],
  };
  return { value, calls, model };
}

Deno.test("asks as the caller and sends the answers back for checking", async () => {
  const { value, calls } = deps();
  const result = await handleDupAi("jwt", JSON.stringify({ ids: [CASE] }), value);
  assertEquals(result, { status: 200, body: { suggested: 1, cases: 1, left_today: 999 } });
  assertEquals(calls.map((call) => call.fn), ["customer_dup_ai_start", "customer_dup_ai_finish"]);
  assertEquals((calls[1]!.args.p_answers as unknown[]).length, 1);
});

Deno.test("falls back to the second provider and records an unreadable reply", async () => {
  const { value, calls, model } = deps();
  const result = await handleDupAi("jwt", JSON.stringify({ ids: [CASE] }), { ...value, models: [model(new Error("down")), model(reply, "openai")] });
  assertEquals(result.status, 200);
  const broken = deps();
  const failed = await handleDupAi("jwt", JSON.stringify({ ids: [CASE] }), { ...broken.value, models: [broken.model("not json")] });
  assertEquals(failed.status, 503);
  assertEquals(broken.calls[1]!.args.p_error, "unreadable reply");
  assertEquals(calls.length, 2);
});

Deno.test("refuses without a sign-in, bad ids, a denied caller and the daily limit", async () => {
  assertEquals((await handleDupAi(null, "{}", deps().value)).status, 401);
  assertEquals((await handleDupAi("jwt", JSON.stringify({ ids: ["x"] }), deps().value)).status, 400);
  assertEquals((await handleDupAi("jwt", JSON.stringify({ ids: [CASE] }), deps({ start: { error: { code: "42501", message: "denied" } } }).value)).status, 403);
  assertEquals((await handleDupAi("jwt", JSON.stringify({ ids: [CASE] }), deps({ start: { error: { code: "P0001", message: "dup_ai_daily_limit_reached" } } }).value)).status, 429);
});
