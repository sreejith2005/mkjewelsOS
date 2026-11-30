import { assertEquals } from "@std/assert";
import { handleWorker, type Rpc, type WorkerDeps } from "./worker.ts";
import type { StdAiModel } from "../_shared/stdAiModels.ts";

// Synthetic spellings only.
const batch = {
  run_id: "run-1", field: "beverage", label: "Beverage", policy: "reference", multi: true,
  targets: [{ field: "beverage", label: "Beverage", domain: "beverage", policy: "reference", multi: true, sensitive: false, own: true, values: [] }],
  items: ["cold coffee", "tea"].map((key) => ({ input_key: key, customers: 1, answers: 1, status: "unmapped", examples: [key], sheets: [], candidates: [], similar: [] })),
};
const answer = (key: string, label: string) => ({ input_key: key, outputs: [{ field: "beverage", new: { label } }], confidence: 0.97, reason: "" });

function setup(replies: { primary?: (string | Error)[]; secondary?: (string | Error)[] }, check: unknown = []) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  let claims = 0;
  const rpc: Rpc = (fn, args) => {
    calls.push({ fn, args });
    if (fn === "customer_std_ai_claim") return Promise.resolve({ data: claims++ === 0 ? batch : { run_id: null, reason: "empty" }, error: null });
    if (fn === "customer_std_ai_check") return Promise.resolve({ data: check, error: null });
    return Promise.resolve({ data: { applied: 1 }, error: null });
  };
  const model = (provider: string, list: (string | Error)[] = []): StdAiModel => ({
    name: provider, provider,
    complete: () => {
      const next = list.shift() ?? new Error("no more replies");
      return next instanceof Error ? Promise.reject(next) : Promise.resolve({ text: next, provider, model: provider, inputTokens: 1, outputTokens: 1 });
    },
  });
  let clock = 0;
  const deps: WorkerDeps = {
    secret: "s3cret", rpc, primary: model("anthropic", replies.primary), secondary: model("openai", replies.secondary),
    budgetMs: 1000, modelTimeoutMs: 10, now: () => (clock += 1), log: () => undefined,
  };
  return { deps, calls };
}

Deno.test("refuses without the scheduler secret, before any database work", async () => {
  const { deps, calls } = setup({});
  assertEquals((await handleWorker(null, deps)).status, 401);
  assertEquals((await handleWorker("wrong!", deps)).status, 401);
  assertEquals(calls.length, 0);
});

Deno.test("asks again for skipped spellings, gets a second opinion on unsure ones, and completes", async () => {
  const { deps, calls } = setup({
    primary: [JSON.stringify({ answers: [answer("cold coffee", "Cold Coffee")] }), JSON.stringify({ answers: [answer("tea", "Chai")] })],
    secondary: [JSON.stringify({ answers: [answer("tea", "Tea")] })],
  }, ["tea"]);
  const result = await handleWorker("s3cret", deps);
  assertEquals(result.status, 200);
  assertEquals(calls.map((call) => call.fn), ["customer_std_ai_claim", "customer_std_ai_check", "customer_std_ai_complete", "customer_std_ai_claim"]);
  const complete = calls[2]!.args;
  assertEquals((complete.p_primary as unknown[]).length, 2);
  assertEquals(complete.p_secondary, [{ ...answer("tea", "Tea"), outputs: [{ field: "beverage", new: { label: "Tea", kind: null, parent: null } }] }]);
  assertEquals((complete.p_usage as Record<string, unknown>).secondary_provider, "openai");
});

Deno.test("uses OpenAI when Claude is down", async () => {
  const { deps, calls } = setup({ primary: [new Error("down")], secondary: [JSON.stringify({ answers: [answer("cold coffee", "Cold Coffee"), answer("tea", "Tea")] })] });
  await handleWorker("s3cret", deps);
  const complete = calls.find((call) => call.fn === "customer_std_ai_complete")!;
  assertEquals((complete.args.p_secondary as unknown[]).length, 2);
});

Deno.test("gives the batch back when no AI answers", async () => {
  const { deps, calls } = setup({ primary: [new Error("down")], secondary: [new Error("down")] });
  await handleWorker("s3cret", deps);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_abandon"), true);
  assertEquals(calls.some((call) => call.fn === "customer_std_ai_complete"), false);
  const abandon = calls.find((call) => call.fn === "customer_std_ai_abandon")!;
  assertEquals(abandon.args.p_error, "No usable answer from the AI (anthropic: down; openai: down)");
});

Deno.test("asks again at once, naming the words an answer lost", async () => {
  const prompts: string[] = [];
  const { deps, calls } = setup({
    primary: [JSON.stringify({ answers: [answer("cold coffee", "Coffee"), answer("tea", "Tea")] }), JSON.stringify({ answers: [answer("cold coffee", "Cold Coffee")] })],
  }, { second: [], lossy: { "cold coffee": ["cold"] } });
  const recording = { ...deps.primary!, complete: (system: string, user: string, timeout: number) => { prompts.push(user); return deps.primary!.complete(system, user, timeout); } };
  await handleWorker("s3cret", { ...deps, primary: recording });
  if (!prompts[1]!.includes("lost these written words: cold")) throw new Error("the lost word was not named");
  const complete = calls.find((call) => call.fn === "customer_std_ai_complete")!;
  const cold = (complete.args.p_primary as { input_key: string; outputs: { new: { label: string } }[] }[]).find((item) => item.input_key === "cold coffee")!;
  assertEquals(cold.outputs[0]!.new.label, "Cold Coffee");
});
