import { assertEquals } from "@std/assert";
import { handleStdAi, type StdAiActor, type StdAiDeps, type StdAiModel } from "./handler.ts";

// Synthetic spellings only.
const batch = {
  run_id: "run-1", field: "city", label: "City", policy: "place", domain: "place", left: 3,
  values: [{ code: "place:mumbai", label: "Mumbai", kind: "city", path: "Mumbai, Maharashtra, India" }],
  items: [{ input_key: "mumbaii", customers: 3, answers: 3, status: "unmapped", examples: ["MUMBAII"], sheets: [], candidates: [], similar: [] }],
};
const reply = JSON.stringify({ answers: [{ input_key: "mumbaii", action: "map", code: "place:mumbai", confidence: 0.97, reason: "typo" }] });

function deps(options: { start?: { data?: unknown; error?: { code?: string; message: string } }; models?: StdAiModel[] } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const actor: StdAiActor = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      if (fn === "customer_std_ai_start") return Promise.resolve({ data: options.start?.data ?? batch, error: options.start?.error ?? null });
      return Promise.resolve({ data: { proposed: 1, skipped: 0, applied: 1 }, error: null });
    },
  };
  const model = (text: string | Error, provider = "anthropic"): StdAiModel => ({
    name: provider, complete: () => text instanceof Error ? Promise.reject(text) : Promise.resolve({ text, provider, model: provider, inputTokens: 1, outputTokens: 1 }),
  });
  const value: StdAiDeps = {
    authenticate: () => Promise.resolve("ok"), actorFor: () => actor, timeoutMs: 1000, log: () => undefined,
    models: options.models ?? [model(reply)],
  };
  return { value, calls, model };
}

Deno.test("asks as the caller, sends answers back for checking, reports what is left", async () => {
  const { value, calls } = deps();
  const result = await handleStdAi("jwt", JSON.stringify({ field: "city" }), value);
  assertEquals(result, { status: 200, body: { proposed: 1, applied: 1, skipped: 0, left: 2, done: false } });
  assertEquals(calls.map((call) => call.fn), ["customer_std_ai_start", "customer_std_ai_finish"]);
  assertEquals((calls[1]!.args.p_answers as unknown[]).length, 1);
  assertEquals(calls[1]!.args.p_auto, true);
});

Deno.test("falls back to the second provider when the first fails", async () => {
  const { value, calls, model } = deps();
  const result = await handleStdAi("jwt", JSON.stringify({ field: "city" }), { ...value, models: [model(new Error("down")), model(reply, "openai")] });
  assertEquals(result.status, 200);
  assertEquals((calls[1]!.args.p_usage as { provider: string }).provider, "openai");
});

Deno.test("records a failed run when no provider answers", async () => {
  const { value, calls, model } = deps();
  const result = await handleStdAi("jwt", JSON.stringify({ field: "city" }), { ...value, models: [model("not json")] });
  assertEquals(result.status, 503);
  assertEquals(calls[1]!.args.p_error, "unreadable reply");
});

Deno.test("refuses without permission, without sign-in, and for a bad field", async () => {
  const { value } = deps({ start: { error: { code: "42501", message: "Section access denied" } } });
  assertEquals((await handleStdAi("jwt", JSON.stringify({ field: "city" }), value)).status, 403);
  assertEquals((await handleStdAi(null, "{}", value)).status, 401);
  assertEquals((await handleStdAi("jwt", JSON.stringify({ field: "DROP TABLE" }), value)).status, 400);
});

Deno.test("says done when nothing is left", async () => {
  const { value, calls } = deps({ start: { data: { run_id: null, field: "city", items: [], left: 0 } } });
  assertEquals(await handleStdAi("jwt", JSON.stringify({ field: "city" }), value), { status: 200, body: { proposed: 0, applied: 0, skipped: 0, left: 0, done: true } });
  assertEquals(calls.length, 1);
});

Deno.test("leaves everything as suggestions when asked not to apply", async () => {
  const { value, calls } = deps();
  await handleStdAi("jwt", JSON.stringify({ field: "city", auto: false }), value);
  assertEquals(calls[1]!.args.p_auto, false);
});
