import { assertEquals } from "@std/assert";
import { handleInsightsRequest, insightsConfig, runInsights, sameSecret, type InsightJob, type InsightResult, type InsightsGateway } from "./worker.ts";

const SECRET = "s".repeat(32);
const job = (id: string, extra: Partial<InsightJob> = {}): InsightJob => ({ call_id: id, recording_path: `t/main/${id}.m4a`, mime: "audio/mp4", bytes: 1000, duration_seconds: 60, ...extra });

function fakeGateway(calls: InsightJob[], openaiToday = 0) {
  const finished: Array<{ id: string; result: InsightResult }> = [];
  let claimed = 0;
  const gateway: InsightsGateway = {
    claim: async () => { claimed += 1; return { calls, openai_seconds_today: openaiToday }; },
    download: async () => new Uint8Array([1, 2, 3]),
    finish: async (id, _worker, result) => { finished.push({ id, result }); },
  };
  return { gateway, finished, claimedCount: () => claimed };
}
function fakeFetch(replies: Record<string, { status: number; text?: string }>) {
  const sent: string[] = [];
  const send = (async (input: string | URL | Request) => {
    const url = String(input);
    sent.push(url);
    const reply = replies[url];
    if (!reply) throw new Error("offline");
    return new Response(JSON.stringify({ text: reply.text ?? "", language: "hi" }), { status: reply.status });
  }) as typeof fetch;
  return { send, sent };
}
const env = (values: Record<string, string>) => (name: string) => values[name];
const OPENAI = "https://api.openai.com/v1/audio/transcriptions";
const OWN = "https://stt.mkjewels.internal/v1/audio/transcriptions";

Deno.test("with no way to turn audio into text it claims nothing", async () => {
  const { gateway, claimedCount } = fakeGateway([job("a")]);
  const summary = await runInsights(gateway, insightsConfig(env({ OPENAI_API_KEY: "sk-x" })), "w", fakeFetch({}).send, () => {});
  assertEquals(summary.skippedRun, "no_transcriber");
  assertEquals(claimedCount(), 0);
});

Deno.test("the company's own Whisper server is used, and the reading is done in code", async () => {
  const { gateway, finished } = fakeGateway([job("a")]);
  const { send, sent } = fakeFetch({ [OWN]: { status: 200, text: "Haan ji, bridal set pasand aaya. Main kal aaunga." } });
  await runInsights(gateway, insightsConfig(env({ CALL_INSIGHTS_STT_URL: OWN, OPENAI_API_KEY: "sk-x", CALL_INSIGHTS_OPENAI_FALLBACK: "on" })), "w", send, () => {});
  assertEquals(sent, [OWN]);
  assertEquals(finished[0]?.result.status, "done");
  assertEquals(finished[0]?.result.engine, "self_hosted");
  assertEquals(finished[0]?.result.interest, "hot");
  assertEquals(finished[0]?.result.visit_when, "kal");
});

Deno.test("OpenAI is used only when switched on, and only within the daily minutes", async () => {
  const config = insightsConfig(env({ OPENAI_API_KEY: "sk-x", CALL_INSIGHTS_OPENAI_FALLBACK: "on", CALL_INSIGHTS_OPENAI_DAILY_MINUTES: "2" }));
  assertEquals(config.openai?.model, "gpt-4o-mini-transcribe");
  const { gateway, finished } = fakeGateway([job("a", { duration_seconds: 60 }), job("b", { duration_seconds: 90 })], 30);
  const { send, sent } = fakeFetch({ [OPENAI]: { status: 200, text: "Not interested, thank you, please don't call again." } });
  await runInsights(gateway, config, "w", send, () => {});
  assertEquals(sent.length, 1);
  assertEquals(finished.map((item) => item.result.status), ["done", "later"]);
  assertEquals(finished[0]?.result.interest, "not_interested");
});

Deno.test("OpenAI stays off unless the owner switches it on", () => {
  assertEquals(insightsConfig(env({ OPENAI_API_KEY: "sk-x" })).openai, null);
});

Deno.test("long calls are not read, and a server error is a failure to try again", async () => {
  const { gateway, finished } = fakeGateway([job("long", { duration_seconds: 1200 }), job("err")]);
  const { send } = fakeFetch({ [OWN]: { status: 500 } });
  await runInsights(gateway, insightsConfig(env({ CALL_INSIGHTS_STT_URL: OWN })), "w", send, () => {});
  assertEquals(finished.map((item) => [item.result.status, item.result.error]), [["skipped", "Too long to read"], ["failed", "self_hosted_http_500"]]);
});

Deno.test("only the scheduler with the secret may run it", async () => {
  const run = async () => ({ claimed: 0, done: 0, skipped: 0, failed: 0, later: 0 });
  assertEquals((await handleInsightsRequest(new Request("https://x/", { method: "POST" }), SECRET, run)).status, 401);
  assertEquals((await handleInsightsRequest(new Request("https://x/", { method: "POST", headers: { "x-cron-secret": SECRET } }), SECRET, run)).status, 200);
  assertEquals((await handleInsightsRequest(new Request("https://x/", { method: "GET" }), SECRET, run)).status, 405);
  assertEquals((await handleInsightsRequest(new Request("https://x/", { method: "POST" }), undefined, run)).status, 503);
  assertEquals(sameSecret("abc", "abd"), false);
});
