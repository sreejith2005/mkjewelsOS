import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { OpenAiRequestError, describeOpenAiFailure, requestOpenAi } from "./openai.ts";

const openAiError = (status: number, error: Record<string, unknown>) =>
  new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

/** Answers each call with the next response (or throws for a network failure). */
function sequence(answers: Array<Response | Error>): { fetch: typeof fetch; calls: () => number } {
  let index = 0;
  const fake = (() => {
    const answer = answers[Math.min(index, answers.length - 1)]!;
    index += 1;
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer.clone());
  }) as typeof fetch;
  return { fetch: fake, calls: () => index };
}

const quiet = { log: () => {}, sleep: () => Promise.resolve() };

Deno.test("describeOpenAiFailure names each common cause exactly", () => {
  const ctx = { step: "transcribe" as const, model: "whisper-1" };
  const reason = (status: number, code: string | null = null, type: string | null = null) => describeOpenAiFailure({ status, code, type }, ctx).reason;
  assertEquals(reason(401, "invalid_api_key"), "openai_key_invalid");
  assertEquals(reason(429, "insufficient_quota", "insufficient_quota"), "openai_no_credit");
  assertEquals(reason(429, "rate_limit_exceeded"), "openai_busy");
  assertEquals(reason(403, "unsupported_country_region_territory"), "openai_region");
  assertEquals(reason(404, "model_not_found"), "openai_model_missing");
  assertEquals(reason(403), "openai_forbidden");
  assertEquals(reason(400, "invalid_value"), "openai_audio_rejected");
  assertEquals(describeOpenAiFailure({ status: 400, code: null, type: null }, { step: "understand", model: "gpt-4o-mini" }).reason, "openai_request_rejected");
  assertEquals(reason(503), "openai_down");
  assertEquals(reason(418), "openai_error");
});

Deno.test("the no-credit message tells the admin where to fix it", () => {
  const failure = describeOpenAiFailure({ status: 429, code: "insufficient_quota", type: null }, { step: "transcribe", model: "whisper-1" });
  assertEquals(failure.retryable, false);
  assertEquals(failure.message.includes("platform.openai.com"), true);
});

Deno.test("requestOpenAi returns the successful response", async () => {
  const fake = sequence([new Response("{}", { status: 200 })]);
  const result = await requestOpenAi("https://api.openai.com/v1/x", { method: "POST" }, { step: "understand", model: "m", fetch: fake.fetch, ...quiet });
  assertEquals(result.status, 200);
  assertEquals(fake.calls(), 1);
});

Deno.test("requestOpenAi does not retry a bad key and never returns OpenAI's own text", async () => {
  const fake = sequence([openAiError(401, { code: "invalid_api_key", type: "invalid_request_error", message: "Incorrect API key provided: sk-abc***xyz" })]);
  const error = await assertRejects(() => requestOpenAi("u", {}, { step: "transcribe", model: "whisper-1", fetch: fake.fetch, ...quiet }), OpenAiRequestError);
  assertEquals([error.status, error.reason, fake.calls()], [502, "openai_key_invalid", 1]);
  assertEquals(error.message.includes("sk-"), false);
});

Deno.test("requestOpenAi retries once after an outage or a network failure", async () => {
  const outage = sequence([openAiError(500, { type: "server_error" }), new Response("{}", { status: 200 })]);
  assertEquals((await requestOpenAi("u", {}, { step: "transcribe", model: "whisper-1", fetch: outage.fetch, ...quiet })).status, 200);
  assertEquals(outage.calls(), 2);
  const offline = sequence([new TypeError("network"), new TypeError("network")]);
  const error = await assertRejects(() => requestOpenAi("u", {}, { step: "transcribe", model: "whisper-1", fetch: offline.fetch, ...quiet }), OpenAiRequestError);
  assertEquals([error.reason, offline.calls()], ["openai_unreachable", 2]);
});

Deno.test("requestOpenAi logs only the status and OpenAI's identifiers", async () => {
  const lines: string[] = [];
  const fake = sequence([openAiError(429, { code: "insufficient_quota", type: "insufficient_quota", message: "echo of the request" })]);
  await assertRejects(() => requestOpenAi("u", {}, { step: "transcribe", model: "whisper-1", fetch: fake.fetch, log: (line) => lines.push(line), sleep: () => Promise.resolve() }), OpenAiRequestError);
  assertEquals(JSON.parse(lines[0]!), { event: "openai_failed", step: "transcribe", model: "whisper-1", status: 429, code: "insufficient_quota", type: "insufficient_quota", reason: "openai_no_credit", attempt: 1 });
  assertEquals(lines.join("").includes("echo"), false);
});

Deno.test("an identifier that is not a plain code is ignored", async () => {
  const fake = sequence([openAiError(429, { code: "<script>", type: "rate limit with spaces" })]);
  const error = await assertRejects(() => requestOpenAi("u", {}, { step: "transcribe", model: "whisper-1", fetch: fake.fetch, ...quiet }), OpenAiRequestError);
  assertEquals(error.reason, "openai_busy");
});
