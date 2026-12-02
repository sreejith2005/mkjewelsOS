import { assertEquals } from "@std/assert";
import { handleWorker, providerUsable, type Rpc, type WorkerDeps } from "./worker.ts";
import { classifyFailure, StdAiProviderError, type StdAiModel } from "../_shared/stdAiModels.ts";

// Synthetic spellings only.
const batch = (keys: string[]) => ({
  run_id: "run-1", field: "beverage", label: "Beverage", policy: "reference", multi: true,
  targets: [{ field: "beverage", label: "Beverage", domain: "beverage", policy: "reference", multi: true, sensitive: false, own: true, values: [] }],
  items: keys.map((key) => ({ input_key: key, customers: 1, answers: 1, status: "unmapped", examples: [key], sheets: [], candidates: [], similar: [] })),
});
const answer = (key: string, label: string) => ({ input_key: key, outputs: [{ field: "beverage", new: { label } }], confidence: 0.97, reason: "" });
const reply = (...items: ReturnType<typeof answer>[]) => JSON.stringify({ answers: items });
type Step = string | Error | ((user: string) => string | Error);

function setup(options: { primary?: Step[]; secondary?: Step[]; check?: unknown; health?: unknown; keys?: string[]; completeErrors?: string[]; batch?: unknown } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  let claims = 0;
  const rpc: Rpc = (fn, args) => {
    calls.push({ fn, args });
    if (fn === "customer_std_ai_health") return Promise.resolve({ data: options.health ?? { enabled: true, providers: {} }, error: null });
    if (fn === "customer_std_ai_claim") return Promise.resolve({ data: claims++ === 0 ? options.batch ?? batch(options.keys ?? ["cold coffee", "tea"]) : { run_id: null }, error: null });
    if (fn === "customer_std_ai_check") return Promise.resolve({ data: options.check ?? { second: [], lossy: {} }, error: null });
    if (fn === "customer_std_ai_complete" && options.completeErrors?.length) {
      return Promise.resolve({ data: null, error: { code: options.completeErrors.shift()!, message: "synthetic" } });
    }
    return Promise.resolve({ data: { applied: 1 }, error: null });
  };
  const prompts: Record<string, string[]> = { anthropic: [], openai: [] };
  const model = (provider: string, list: Step[] = []): StdAiModel => ({
    name: provider, provider,
    complete: (_system, user) => {
      prompts[provider]!.push(user);
      const step = list.shift() ?? new StdAiProviderError(provider, "other", null, "no more replies");
      const next = typeof step === "function" ? step(user) : step;
      return next instanceof Error ? Promise.reject(next) : Promise.resolve({ text: next, provider, model: provider, inputTokens: 1, outputTokens: 1 });
    },
  });
  let clock = 0;
  const deps: WorkerDeps = {
    secret: "s3cret", rpc, primary: model("anthropic", options.primary), secondary: model("openai", options.secondary),
    budgetMs: 1000, modelTimeoutMs: 10, now: () => Date.parse("2026-11-30T12:00:00Z") + (clock += 1), log: () => undefined, sleep: () => Promise.resolve(),
  };
  return { deps, calls, prompts };
}
const reports = (calls: { fn: string; args: Record<string, unknown> }[]) =>
  calls.filter((call) => call.fn === "customer_std_ai_report").map((call) => `${call.args.p_provider}:${call.args.p_kind}`);

Deno.test("refuses without the scheduler secret, before any database work", async () => {
  const { deps, calls } = setup();
  assertEquals((await handleWorker(null, deps)).status, 401);
  assertEquals((await handleWorker("wrong!", deps)).status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("asks again for skipped spellings, keeps the answers, and asks no second AI on unsure ones", async () => {
  const { deps, calls, prompts } = setup({
    primary: [reply(answer("cold coffee", "Cold Coffee")), reply(answer("tea", "Chai"))],
    secondary: [reply(answer("tea", "Tea"))],
    check: { second: ["tea"], lossy: {} },
  });
  assertEquals((await handleWorker("s3cret", deps)).status, 200);
  assertEquals(calls.map((call) => call.fn), ["customer_std_ai_health", "customer_std_ai_claim", "customer_std_ai_check", "customer_std_ai_keep", "customer_std_ai_complete", "customer_std_ai_claim"]);
  // An unsure answer waits for a person: the second AI is never asked (owner 2026-12-02).
  assertEquals(prompts.openai.length, 0);
  const complete = calls.find((call) => call.fn === "customer_std_ai_complete")!.args;
  assertEquals((complete.p_primary as unknown[]).length, 2);
  assertEquals((complete.p_secondary as unknown[]).length, 0);
  assertEquals((calls.find((call) => call.fn === "customer_std_ai_keep")!.args.p_answers as unknown[]).length, 2);
});

Deno.test("kept answers from a failed save are applied without asking any AI", async () => {
  const kept = [answer("cold coffee", "Cold Coffee"), answer("tea", "Tea")];
  const { deps, calls, prompts } = setup({ batch: { ...batch([]), cached: kept } });
  await handleWorker("s3cret", deps);
  assertEquals(prompts.anthropic.length + prompts.openai.length, 0);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_keep"), false);
  const complete = calls.find((call) => call.fn === "customer_std_ai_complete")!.args;
  assertEquals((complete.p_primary as { input_key: string }[]).map((item) => item.input_key), ["cold coffee", "tea"]);
});

Deno.test("Claude out of credit: reported, set aside, and OpenAI answers everything", async () => {
  const { deps, calls } = setup({
    primary: [new StdAiProviderError("anthropic", "credit", 400, "Your credit balance is too low to access the Anthropic API.")],
    secondary: [reply(answer("cold coffee", "Cold Coffee"), answer("tea", "Tea"))],
  });
  await handleWorker("s3cret", deps);
  assertEquals(reports(calls), ["anthropic:credit"]);
  const complete = calls.find((call) => call.fn === "customer_std_ai_complete")!.args;
  assertEquals((complete.p_secondary as unknown[]).length, 2);
});

Deno.test("no usable provider: nothing is claimed, so no batch fails", async () => {
  const { deps, calls } = setup({ health: { enabled: true, providers: {
    anthropic: { kind: "credit", until: null }, openai: { kind: "rate", until: "2026-11-30T12:05:00Z" } } } });
  const result = await handleWorker("s3cret", deps);
  assertEquals(result.body, { batches: [] });
  assertEquals(calls.map((call) => call.fn), ["customer_std_ai_health"]);
});

Deno.test("a provider whose wait is over is asked again, and its success clears it", async () => {
  const { deps, calls } = setup({
    health: { enabled: true, providers: { anthropic: { kind: "rate", until: "2026-11-30T11:59:00Z" } } },
    primary: [reply(answer("cold coffee", "Cold Coffee"), answer("tea", "Tea"))],
  });
  await handleWorker("s3cret", deps);
  assertEquals(reports(calls), ["anthropic:ok"]);
  assertEquals(providerUsable({ kind: "credit", until: null }, Date.now()), false);
});

Deno.test("a prompt that is too long is asked again in small groups", async () => {
  const keys = Array.from({ length: 20 }, (_, index) => `drink ${index}`);
  const groups: string[] = [];
  const answerAll = (user: string) => {
    const asked = keys.filter((key) => user.includes(`"input_key":"${key}"`));
    groups.push(String(asked.length));
    return reply(...asked.map((key) => answer(key, key)));
  };
  const { deps, calls } = setup({ keys, primary: [new StdAiProviderError("anthropic", "too_long", 400, "prompt is too long"), answerAll, answerAll, answerAll] });
  await handleWorker("s3cret", deps);
  assertEquals(groups, ["8", "8", "4"]);
  assertEquals(((calls.find((call) => call.fn === "customer_std_ai_complete")!.args.p_primary) as unknown[]).length, 20);
});

Deno.test("both providers failing: both reported, the batch is given back", async () => {
  const { deps, calls } = setup({
    primary: [new StdAiProviderError("anthropic", "busy", 529, "Overloaded")],
    secondary: [new StdAiProviderError("openai", "credit", 429, "insufficient_quota You exceeded your current quota")],
  });
  await handleWorker("s3cret", deps);
  assertEquals(reports(calls), ["anthropic:busy", "openai:credit"]);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_abandon"), true);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_complete"), false);
});

Deno.test("asks again at once, naming the words an answer lost", async () => {
  const { deps, calls, prompts } = setup({
    primary: [reply(answer("cold coffee", "Coffee"), answer("tea", "Tea")), reply(answer("cold coffee", "Cold Coffee"))],
    check: { second: [], lossy: { "cold coffee": ["cold"] } },
  });
  await handleWorker("s3cret", deps);
  if (!prompts.anthropic![1]!.includes("lost these written words: cold")) throw new Error("the lost word was not named");
  const cold = (calls.find((call) => call.fn === "customer_std_ai_complete")!.args.p_primary as { input_key: string; outputs: { new: { label: string } }[] }[])
    .find((item) => item.input_key === "cold coffee")!;
  assertEquals(cold.outputs[0]!.new.label, "Cold Coffee");
});

Deno.test("provider messages are sorted into kinds", () => {
  assertEquals(classifyFailure(400, "invalid_request_error Your credit balance is too low to access the Anthropic API."), "credit");
  assertEquals(classifyFailure(429, "insufficient_quota You exceeded your current quota, please check your plan and billing details."), "credit");
  assertEquals(classifyFailure(429, "rate_limit_exceeded Rate limit reached for gpt-4o"), "rate");
  assertEquals(classifyFailure(529, "overloaded_error Overloaded"), "busy");
  assertEquals(classifyFailure(401, "authentication_error invalid x-api-key"), "key");
  assertEquals(classifyFailure(404, "not_found_error model: claude-x"), "model");
  assertEquals(classifyFailure(400, "invalid_request_error prompt is too long: 210000 tokens > 200000 maximum"), "too_long");
  assertEquals(classifyFailure(null, "timeout The signal has been aborted"), "busy");
});

Deno.test("a save that waits for a busy row is tried again, not paid for twice", async () => {
  const { deps, calls, prompts } = setup({ primary: [reply(answer("cold coffee", "Cold Coffee"), answer("tea", "Tea"))], completeErrors: ["55P03", "57014"] });
  assertEquals((await handleWorker("s3cret", deps)).status, 200);
  assertEquals(calls.filter((call) => call.fn === "customer_std_ai_complete").length, 3);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_abandon"), false);
  assertEquals(reports(calls), []);
  assertEquals(prompts.anthropic!.length, 1);
});

Deno.test("a save that keeps failing gives the spellings back once and says so", async () => {
  const { deps, calls } = setup({ primary: [reply(answer("cold coffee", "Cold Coffee"), answer("tea", "Tea"))], completeErrors: ["55P03", "55P03", "55P03"] });
  assertEquals((await handleWorker("s3cret", deps)).status, 503);
  assertEquals(calls.filter((call) => call.fn === "customer_std_ai_complete").length, 3);
  assertEquals(reports(calls), ["database:busy"]);
});
